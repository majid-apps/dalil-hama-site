-- دليل حماة — «اشحنلي/صندوقي فاضي» (/shahn/): برنامج مستقل (طلب مجيد 28/12، قواعد فصله في docs/PROGRAMS.md). آمن للإعادة.
-- لوحة شحن: «عندي بضاعة» أو «صندوقي فاضي»، داخل حماة وريفها أو إلى محافظة. يعلن أي شخص وينشر فوراً؛ صاحب البطاقة بموافقة أولى.
-- يُنشر: الحي أو القرية، والوقت، ورقم المعلن. الموقع اختياري مقرّب ولا يخرج من القاعدة. حذفه: supabase/drop/shahn.sql.

create schema if not exists shahn;
revoke all on schema shahn from public;

create table if not exists shahn.config (
  one     boolean primary key default true check (one),
  enabled boolean not null default true,
  -- من يُدعى من بطاقته إلى التسجيل سائقاً: من تصنيف «سيارات ومواصلات» ما في اسمه نقل ركاب
  names   jsonb   not null default '{"23": ["سوزوكي", "بيك", "شاحنة", "شاحنات", "شحن", "نقل", "توصيل", "عفش", "بضائع", "قلاب", "براد"]}',
  max_ads int     not null default 5000
);
insert into shahn.config default values on conflict do nothing;

create table if not exists shahn.drivers (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,
  card_id    bigint not null references public.listings (id) on delete cascade,
  status     text not null check (status in ('sent', 'refused', 'live')),
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  sent_at    timestamptz,
  updated_at timestamptz not null default now()
);
create unique index if not exists drivers_live on shahn.drivers (card_id) where status = 'live';

create table if not exists shahn.ads (
  id         bigserial primary key,
  token_hash text not null unique,
  driver_id  int references shahn.drivers (id) on delete cascade,
  kind       text not null check (kind in ('truck', 'load')),
  from_a     text not null check (char_length(from_a) between 2 and 60),
  to_a       text not null check (char_length(to_a) between 2 and 60),
  outer_trip boolean not null,
  day        date not null,
  at         int  not null check (at between 0 and 1439),
  flex       int  not null check (flex in (15, 30, 60, 180, 360, 1440)),
  daily      boolean not null default false,          -- يتكرر كل يوم شهراً
  goods      text not null default '' check (char_length(goods) <= 60),
  kg         int check (kg between 1 and 100000),
  vehicle    text not null default '' check (vehicle in ('', 'suzuki', 'pickup', 'truck', 'big')),
  fragile    boolean not null default false,
  helpers    boolean not null default false,          -- يحتاج عتالة، أو معه عتالة
  fare       int check (fare between 0 and 100000000),
  note       text not null default '' check (char_length(note) <= 120),
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  status     text not null check (status in ('live', 'wait', 'full', 'hidden')),
  until      date not null,                           -- آخر يوم يظهر فيه
  lat        float8 check (lat between 32 and 38),     -- مقرّب إلى نحو 300 م، لا يخرج من القاعدة
  lng        float8 check (lng between 35 and 43),
  rad        int check (rad in (500, 1000, 2000, 5000)),
  created_at timestamptz not null default now()
);
create index if not exists ads_until on shahn.ads (until, status);

create table if not exists shahn.reports (
  ad_id bigint not null references shahn.ads (id) on delete cascade,
  who   text not null,
  primary key (ad_id, who)
);
create table if not exists shahn.banned (phone text primary key, at timestamptz not null default now());

insert into private.rate_limits (kind, max_hits) values
  ('shahn', 3000),        -- عرض اللوحة وإدارة الإعلان في الساعة لكل عنوان
  ('shahn_post', 30),     -- إعلانات جديدة وطلبات سائقين في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('shahn_report', 20)    -- بلاغات في اليوم لكل عنوان
on conflict (kind) do nothing;

create or replace function shahn.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;
create or replace function shahn.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;
create or replace function shahn.today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Damascus')::date $$;
create or replace function shahn.outside(p text)
returns boolean language sql immutable as $$
  select p = any (array['دمشق', 'ريف دمشق', 'حلب', 'حمص', 'اللاذقية', 'طرطوس', 'إدلب', 'درعا', 'السويداء', 'القنيطرة', 'دير الزور', 'الرقة', 'الحسكة'])
$$;
create or replace function shahn.place(p text)
returns boolean language sql stable security definer set search_path = public as $$
  select shahn.outside(p) or p = 'حماة المدينة' or exists (select 1 from public.areas a where a.name = p)
$$;

-- المسافة بالأمتار مقرّبة إلى مئة، أو null إن غاب أحد الموقعين
create or replace function shahn.dist(a float8, b float8, c float8, d float8)
returns int language sql immutable as $$
  select (round(2 * 6371000 * asin(least(1, sqrt(power(sin(radians(c - a) / 2), 2) + cos(radians(a)) * cos(radians(c)) * power(sin(radians(d - b) / 2), 2)))) / 100) * 100)::int
$$;
revoke all on function shahn.dist(float8, float8, float8, float8) from public, anon, authenticated;

create or replace function shahn.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_shahn', jsonb_build_object('on', c.enabled, 'path', '/shahn/', 'icon', 'tag', 'cats', '[]'::jsonb, 'names', c.names, 'title', 'اشحنلي/صندوقي فاضي',
      'open', 'إعلاناته في اشحنلي', 'mine', 'إعلاناتي في اشحنلي', 'ask', 'سجّل سيارتك في اشحنلي', 'askNote', 'لصاحب سيارة الشحن: تعلن صندوقك الفاضي باسم بطاقتك.',
      'invite', 'صار بإمكانكم إعلان سيارتكم الفاضية من بطاقتكم في دليل حماة ضمن «اشحنلي/صندوقي فاضي»، ويتصل بكم أصحاب البضاعة مباشرة.',
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb) from shahn.drivers d where d.status = 'live') else '{}'::jsonb end), true
    from shahn.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function shahn.ad_json(a shahn.ads)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', a.id, 'kind', a.kind, 'from', a.from_a, 'to', a.to_a, 'outer', a.outer_trip, 'day', a.day, 'at', a.at, 'flex', a.flex,
    'daily', a.daily, 'until', a.until, 'goods', a.goods, 'kg', a.kg, 'vehicle', a.vehicle, 'fragile', a.fragile, 'helpers', a.helpers, 'fare', a.fare, 'note', a.note,
    'phone', a.phone, 'status', a.status,
    'driver', (select jsonb_build_object('key', d.card_key, 'card', l.id, 'name', l.name) from shahn.drivers d join public.listings l on l.id = d.card_id
               where d.id = a.driver_id and d.status = 'live' and l.status = 'approved'))
$$;

create or replace function public.sn_view(p_lat float8 default null, p_lng float8 default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := shahn.today(); m int := extract(hour from now() at time zone 'Asia/Damascus')::int * 60 + extract(minute from now() at time zone 'Asia/Damascus')::int;
begin
  if not private.allow('shahn', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from shahn.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if random() < 0.02 then delete from shahn.ads where until < t - 7; end if;
  return jsonb_build_object('ok', true, 'today', t,
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('n', name, 'r', rural) order by rural, sort, name), '[]'::jsonb) from public.areas),
    'ads', (select coalesce(jsonb_agg(shahn.ad_json(x) || jsonb_build_object('dist', shahn.dist(p_lat, p_lng, x.lat, x.lng), 'rad', x.rad) order by x.day, x.at, x.id), '[]'::jsonb) from (
       select * from shahn.ads a where a.status = 'live' and a.until >= t
         -- رحلة اليوم التي مضى وقتها لا تظهر، والمتكررة تبقى
         and (a.daily or a.day > t or least(a.at + a.flex, 1439) >= m)
       order by a.created_at desc limit 500) x));
end $$;

create or replace function public.sn_post(p jsonb, p_driver text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := shahn.today(); d shahn.drivers; a shahn.ads; tok text := shahn.new_token(); err text := '';
  v_kind text := p->>'kind'; v_from text := p->>'from'; v_to text := p->>'to'; v_phone text := coalesce(p->>'phone', ''); v_day date; v_daily boolean;
  v_lat float8; v_lng float8; v_rad int;
begin
  if not (select enabled from shahn.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if v_phone !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  if v_kind is null or v_kind not in ('truck', 'load') or v_from is null or v_to is null or not shahn.place(v_from) or not shahn.place(v_to)
     or (v_from = v_to and shahn.outside(v_from)) then return jsonb_build_object('ok', false, 'error', 'place'); end if;
  if (p->>'adult') is distinct from 'true' then return jsonb_build_object('ok', false, 'error', 'adult'); end if;
  if p_driver is not null then select * into d from shahn.drivers where token_hash = shahn.hash(p_driver) and status = 'live'; end if;
  if exists (select 1 from shahn.banned b where b.phone = v_phone) then return jsonb_build_object('ok', false, 'error', 'banned'); end if;
  begin
    -- الموقع اختياري، ويُحفظ مقرّباً (نحو 300 م) فلا يدل على بيت
    v_lat := round((p->>'lat')::numeric / 0.003) * 0.003; v_lng := round((p->>'lng')::numeric / 0.003) * 0.003;
    if v_lat is null or v_lng is null then v_lat := null; v_lng := null; else v_rad := coalesce((p->>'rad')::int, 1000); end if;
    v_day := (p->>'day')::date;
    v_daily := coalesce((p->>'daily')::boolean, false);
    if v_day is null or v_day < t or v_day > t + 60 then return jsonb_build_object('ok', false, 'error', 'day'); end if;
    if not v_daily and v_day = t and least((p->>'at')::int + (p->>'flex')::int, 1439) < extract(epoch from (now() at time zone 'Asia/Damascus')::time)::int / 60
      then return jsonb_build_object('ok', false, 'error', 'past'); end if;
    if not private.allow('shahn_post', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
    perform pg_advisory_xact_lock(hashtext('shahn:' || v_phone));
    if (select count(*) from shahn.ads x where x.phone = v_phone and x.until >= t and x.status = 'live') >= (case when d.id is null then 3 else 10 end)
       then return jsonb_build_object('ok', false, 'error', 'many'); end if;
    if (select count(*) from shahn.ads where until >= t) >= (select max_ads from shahn.config) then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
    insert into shahn.ads (token_hash, driver_id, kind, from_a, to_a, outer_trip, day, at, flex, daily, goods, kg, vehicle, fragile, helpers, fare, note, phone, status, until, lat, lng, rad)
    values (shahn.hash(tok), d.id, v_kind, v_from, v_to, shahn.outside(v_from) or shahn.outside(v_to), v_day, (p->>'at')::int, (p->>'flex')::int, v_daily,
      trim(regexp_replace(coalesce(p->>'goods', ''), '\s+', ' ', 'g')), nullif(p->>'kg', '')::int, coalesce(p->>'vehicle', ''),
      coalesce((p->>'fragile')::boolean, false), coalesce((p->>'helpers')::boolean, false),
      nullif(p->>'fare', '')::int, trim(regexp_replace(coalesce(p->>'note', ''), '\s+', ' ', 'g')), v_phone,
      'live', case when v_daily then v_day + 30 else v_day end, v_lat, v_lng, v_rad)
    returning * into a;
  exception when check_violation or not_null_violation or invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true, 'id', a.id, 'token', tok, 'status', a.status);
end $$;

create or replace function public.sn_mine(p_tokens text[])
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('shahn', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  return jsonb_build_object('ok', true, 'ads', (select coalesce(jsonb_agg(shahn.ad_json(a) || jsonb_build_object('token', k) order by a.day, a.at), '[]'::jsonb)
    from unnest(p_tokens[1:20]) k join shahn.ads a on a.token_hash = shahn.hash(k)));
end $$;

create or replace function public.sn_done(p_token text, p_act text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('shahn', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if p_act = 'delete' then delete from shahn.ads where token_hash = shahn.hash(p_token);
  elsif p_act = 'full' then update shahn.ads set status = 'full' where token_hash = shahn.hash(p_token) and status = 'live';
  elsif p_act = 'open' then update shahn.ads set status = 'live' where token_hash = shahn.hash(p_token) and status = 'full';
  end if;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ثلاثة بلاغات من عناوين مختلفة تخفي الإعلان حتى تراجعه
create or replace function public.sn_report(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('shahn_report', 20, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not exists (select 1 from shahn.ads where id = p_id) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  insert into shahn.reports values (p_id, private.client_key()) on conflict do nothing;
  update shahn.ads set status = 'hidden' where id = p_id and status in ('live', 'full') and (select count(*) from shahn.reports where ad_id = p_id) >= 3;
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── السائق صاحب البطاقة ─────────────────────────

create or replace function shahn.driver_json(p_id int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'status', d.status, 'phone', d.phone, 'card', l.id, 'name', l.name, 'key', d.card_key)
  from shahn.drivers d join public.listings l on l.id = d.card_id where d.id = p_id
$$;

create or replace function shahn.make(p_card bigint, p_phone text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := shahn.new_token(); v_id int;
begin
  if not private.allow('shahn_post', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if (select count(*) from shahn.drivers where card_id = p_card and status = 'sent') >= 3 then return jsonb_build_object('ok', false, 'error', 'many'); end if;
  insert into shahn.drivers (token_hash, card_key, card_id, phone, status, sent_at)
    values (shahn.hash(tok), shahn.new_token(), p_card, p_phone, p_status, case when p_status = 'sent' then now() end) returning id into v_id;
  perform shahn.publish();
  return shahn.driver_json(v_id) || jsonb_build_object('token', tok);
end $$;

create or replace function public.sn_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id int;
begin
  if not private.allow('shahn', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select id into v_id from shahn.drivers where token_hash = shahn.hash(p_token);
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return shahn.driver_json(v_id);
end $$;

-- من ضغط زر البطاقة قد لا يكون صاحبها: لا شيء قبل موافقة الإدارة
create or replace function public.sn_ask(p_card bigint, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; c shahn.config;
begin
  if not private.allow('shahn', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from shahn.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved'
    and exists (select 1 from jsonb_array_elements_text(coalesce(c.names->category_id::text, '[]'::jsonb)) w where position(w in lower(name)) > 0);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if exists (select 1 from shahn.drivers where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return shahn.make(l.id, p_phone, 'sent');
end $$;

-- رابط صاحب الرقم من الإدارة: بلا موافقة ثانية، ولأي بطاقة أرسلته لصاحبها
create or replace function public.sn_card(p_owner text, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; cur shahn.drivers; tok text; ph text;
begin
  if not private.allow('shahn', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from shahn.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from shahn.drivers where card_id = l.id and status = 'live';
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', case when cur.id is null then 'new' else 'take' end, 'name', l.name,
      'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if cur.id is not null then
    tok := shahn.new_token();
    update shahn.drivers set token_hash = shahn.hash(tok), updated_at = now() where id = cur.id;
    return shahn.driver_json(cur.id) || jsonb_build_object('token', tok);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return shahn.make(l.id, ph, 'live');
end $$;

-- ───────────────────────── الإدارة ─────────────────────────
-- طلبات الموافقة: السائق برقم موجب، وإعلان المدرسة برقم سالب
create or replace function public.shahn_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d shahn.drivers; v_id bigint := nullif(p_arg->>'id', '')::bigint; yes boolean := coalesce((p_arg->>'ok')::boolean, false); t date := shahn.today();
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from shahn.drivers where id = v_id and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if yes then
      if exists (select 1 from shahn.drivers where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update shahn.drivers set status = 'live' where id = d.id;
    else update shahn.drivers set status = 'refused', sent_at = null where id = d.id; end if;
    perform shahn.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from shahn.drivers where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform shahn.publish();
  elsif p_act = 'power' then
    update shahn.config set enabled = (p_arg->>'on')::boolean;
    perform shahn.publish();
  elsif p_act = 'ads' then
    return jsonb_build_object('ok', true, 'ads', (select coalesce(jsonb_agg(shahn.ad_json(x) || jsonb_build_object('reports', (select count(*) from shahn.reports r where r.ad_id = x.id))
        order by (x.status = 'hidden') desc, x.created_at desc), '[]'::jsonb)
      from (select * from shahn.ads where until >= t order by (status = 'hidden') desc, created_at desc limit 200) x));
  elsif p_act = 'show' then
    delete from shahn.reports where ad_id = v_id;
    update shahn.ads set status = 'live' where id = v_id and status = 'hidden';
  elsif p_act = 'drop' then
    delete from shahn.ads where id = v_id;
  elsif p_act = 'ban' then
    insert into shahn.banned (phone) select phone from shahn.ads where id = v_id on conflict do nothing;
    delete from shahn.ads where phone in (select phone from shahn.ads where id = v_id);
  elsif p_act = 'unban' then
    delete from shahn.banned where phone = p_arg->>'phone';
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from shahn.config),
    'live', (select count(*) from shahn.drivers where status = 'live'),
    'banned', (select coalesce(jsonb_agg(phone order by at desc), '[]'::jsonb) from shahn.banned),
    'card', (select jsonb_build_object('text', 'سائق مسجّل، وإعلاناته القائمة ' || (select count(*) from shahn.ads a where a.driver_id = x.id and a.until >= t), 'at', x.updated_at)
      from shahn.drivers x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', 'يطلب التسجيل صاحبَ سيارة شحن', 'taken', exists (select 1 from shahn.drivers o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from shahn.drivers x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'shahn'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'sn\_%' loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.shahn_admin(text, jsonb) from public, anon;
grant execute on function public.shahn_admin(text, jsonb) to authenticated;

revoke all on function public.sn_view(float8, float8) from public;
grant execute on function public.sn_view(float8, float8) to anon, authenticated;
select shahn.publish();
notify pgrst, 'reload schema';
