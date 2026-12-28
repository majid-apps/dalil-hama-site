-- دليل حماة — «رفيق الدرب أو السفر» (/darb/): برنامج مستقل (القواعد في docs/PROGRAMS.md، طلب مجيد 28/12). آمن للإعادة.
--
-- لوحة إعلانات مشاوير: «معي سيارة» أو «أبحث عن سيارة»، من حي أو قرية إلى آخر (داخلي) أو إلى محافظة (خارجي). يعلن أي شخص وينشر فوراً.
-- «توصيل مدارس» وحده: لسائق له بطاقة وافقتَ عليه، ولا يظهر إعلانه قبل موافقتك، ولا يُكتب فيه شيء عن طفل.
-- ما يُحفظ ويُنشر: الحي أو القرية، والوقت، ورقم المعلن. العنوان الدقيق لا يصل إلى الخادم (يرسله صاحبه في واتساب).
-- الرموز مجزّأة، والأيام والأوقات بتوقيت دمشق. حذف البرنامج: supabase/drop/darb.sql.

create schema if not exists darb;
revoke all on schema darb from public;

create table if not exists darb.config (
  one     boolean primary key default true check (one),
  enabled boolean not null default true,
  -- من يُدعى من بطاقته إلى التسجيل سائقاً: من تصنيف «سيارات ومواصلات» ما في اسمه نقل ركاب
  names   jsonb   not null default '{"23": ["تكسي", "تكسى", "تاكسي", "سرفيس", "سرافيس", "باص", "فان", "توصيل", "نقل", "سائق", "سفر", "رحلات", "مشاوير"]}',
  max_ads int     not null default 5000
);
insert into darb.config default values on conflict do nothing;

create table if not exists darb.drivers (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,
  card_id    bigint not null references public.listings (id) on delete cascade,
  status     text not null check (status in ('sent', 'refused', 'live')),
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  sent_at    timestamptz,
  updated_at timestamptz not null default now()
);
create unique index if not exists drivers_live on darb.drivers (card_id) where status = 'live';

create table if not exists darb.ads (
  id         bigserial primary key,
  token_hash text not null unique,
  driver_id  int references darb.drivers (id) on delete cascade,
  kind       text not null check (kind in ('offer', 'want', 'school')),
  from_a     text not null check (char_length(from_a) between 2 and 60),
  to_a       text not null check (char_length(to_a) between 2 and 60),
  outer_trip boolean not null,
  day        date not null,
  at         int  not null check (at between 0 and 1439),
  flex       int  not null check (flex in (15, 30, 60, 180, 360, 1440)),
  daily      boolean not null default false,          -- يتكرر كل يوم شهراً
  seats      int  not null default 1 check (seats between 1 and 50),
  bags       boolean not null default false,
  gender     text not null default '' check (gender in ('', 'm', 'f')),
  age        text not null default '' check (age in ('', '18', '30', '50')),
  only_for   text not null default '' check (only_for in ('', 'women', 'family')),
  fare       int check (fare between 0 and 100000000),
  note       text not null default '' check (char_length(note) <= 120),
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  status     text not null check (status in ('live', 'wait', 'full', 'hidden')),
  until      date not null,                           -- آخر يوم يظهر فيه
  created_at timestamptz not null default now()
);
create index if not exists ads_until on darb.ads (until, status);

create table if not exists darb.reports (
  ad_id bigint not null references darb.ads (id) on delete cascade,
  who   text not null,
  primary key (ad_id, who)
);
create table if not exists darb.banned (phone text primary key, at timestamptz not null default now());

insert into private.rate_limits (kind, max_hits) values
  ('darb', 3000),        -- عرض اللوحة وإدارة الإعلان في الساعة لكل عنوان
  ('darb_post', 30),     -- إعلانات جديدة وطلبات سائقين في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('darb_report', 20)    -- بلاغات في اليوم لكل عنوان
on conflict (kind) do nothing;

create or replace function darb.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;
create or replace function darb.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;
create or replace function darb.today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Damascus')::date $$;
create or replace function darb.outside(p text)
returns boolean language sql immutable as $$
  select p = any (array['دمشق', 'ريف دمشق', 'حلب', 'حمص', 'اللاذقية', 'طرطوس', 'إدلب', 'درعا', 'السويداء', 'القنيطرة', 'دير الزور', 'الرقة', 'الحسكة'])
$$;
create or replace function darb.place(p text)
returns boolean language sql stable security definer set search_path = public as $$
  select darb.outside(p) or p = 'حماة المدينة' or exists (select 1 from public.areas a where a.name = p)
$$;

create or replace function darb.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_darb', jsonb_build_object('on', c.enabled, 'path', '/darb/', 'icon', 'pin', 'cats', '[]'::jsonb, 'names', c.names, 'title', 'رفيق الدرب أو السفر',
      'open', 'مشاويره في رفيق الدرب', 'mine', 'إعلاناتي في رفيق الدرب', 'ask', 'سجّل سائقاً في رفيق الدرب', 'askNote', 'لصاحب السيارة: تنشر مشاويرك باسم بطاقتك.',
      'invite', 'صار بإمكانكم نشر مشاويركم من بطاقتكم في دليل حماة ضمن «رفيق الدرب أو السفر»، ويتصل بكم الركاب مباشرة.',
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb) from darb.drivers d where d.status = 'live') else '{}'::jsonb end), true
    from darb.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function darb.ad_json(a darb.ads)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', a.id, 'kind', a.kind, 'from', a.from_a, 'to', a.to_a, 'outer', a.outer_trip, 'day', a.day, 'at', a.at, 'flex', a.flex,
    'daily', a.daily, 'until', a.until, 'seats', a.seats, 'bags', a.bags, 'gender', a.gender, 'age', a.age, 'only', a.only_for, 'fare', a.fare, 'note', a.note,
    'phone', a.phone, 'status', a.status,
    'driver', (select jsonb_build_object('key', d.card_key, 'card', l.id, 'name', l.name) from darb.drivers d join public.listings l on l.id = d.card_id
               where d.id = a.driver_id and d.status = 'live' and l.status = 'approved'))
$$;

create or replace function public.rf_view()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := darb.today(); m int := extract(hour from now() at time zone 'Asia/Damascus')::int * 60 + extract(minute from now() at time zone 'Asia/Damascus')::int;
begin
  if not private.allow('darb', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from darb.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if random() < 0.02 then delete from darb.ads where until < t - 7; end if;
  return jsonb_build_object('ok', true, 'today', t,
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('n', name, 'r', rural) order by rural, sort, name), '[]'::jsonb) from public.areas),
    'ads', (select coalesce(jsonb_agg(darb.ad_json(x) order by x.day, x.at, x.id), '[]'::jsonb) from (
       select * from darb.ads a where a.status = 'live' and a.until >= t
         -- رحلة اليوم التي مضى وقتها لا تظهر، والمتكررة وإعلان المدرسة يبقيان
         and (a.daily or a.day > t or least(a.at + a.flex, 1439) >= m)
       order by a.created_at desc limit 500) x));
end $$;

create or replace function public.rf_post(p jsonb, p_driver text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := darb.today(); d darb.drivers; a darb.ads; tok text := darb.new_token(); err text := '';
  v_kind text := p->>'kind'; v_from text := p->>'from'; v_to text := p->>'to'; v_phone text := coalesce(p->>'phone', ''); v_day date; v_daily boolean;
begin
  if not (select enabled from darb.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if v_phone !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  if v_kind is null or v_kind not in ('offer', 'want', 'school') or v_from is null or v_to is null or not darb.place(v_from) or not darb.place(v_to)
     or (v_from = v_to and darb.outside(v_from)) then return jsonb_build_object('ok', false, 'error', 'place'); end if;
  if (p->>'adult') is distinct from 'true' then return jsonb_build_object('ok', false, 'error', 'adult'); end if;
  if p_driver is not null then select * into d from darb.drivers where token_hash = darb.hash(p_driver) and status = 'live'; end if;
  if v_kind = 'school' and (d.id is null or darb.outside(v_from) or darb.outside(v_to)) then return jsonb_build_object('ok', false, 'error', 'school'); end if;
  if exists (select 1 from darb.banned b where b.phone = v_phone) then return jsonb_build_object('ok', false, 'error', 'banned'); end if;
  begin
    v_day := case when v_kind = 'school' then t else (p->>'day')::date end;
    v_daily := v_kind = 'school' or coalesce((p->>'daily')::boolean, false);
    if v_day is null or v_day < t or v_day > t + 60 then return jsonb_build_object('ok', false, 'error', 'day'); end if;
    if not v_daily and v_day = t and least((p->>'at')::int + (p->>'flex')::int, 1439) < extract(epoch from (now() at time zone 'Asia/Damascus')::time)::int / 60
      then return jsonb_build_object('ok', false, 'error', 'past'); end if;
    if not private.allow('darb_post', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
    perform pg_advisory_xact_lock(hashtext('darb:' || v_phone));
    if (select count(*) from darb.ads x where x.phone = v_phone and x.until >= t and x.status in ('live', 'wait')) >= (case when d.id is null then 3 else 10 end)
       then return jsonb_build_object('ok', false, 'error', 'many'); end if;
    if (select count(*) from darb.ads where until >= t) >= (select max_ads from darb.config) then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
    insert into darb.ads (token_hash, driver_id, kind, from_a, to_a, outer_trip, day, at, flex, daily, seats, bags, gender, age, only_for, fare, note, phone, status, until)
    values (darb.hash(tok), d.id, v_kind, v_from, v_to, darb.outside(v_from) or darb.outside(v_to), v_day, (p->>'at')::int, (p->>'flex')::int, v_daily,
      coalesce((p->>'seats')::int, 1), coalesce((p->>'bags')::boolean, false), coalesce(p->>'gender', ''), coalesce(p->>'age', ''), coalesce(p->>'only', ''),
      nullif(p->>'fare', '')::int, trim(regexp_replace(coalesce(p->>'note', ''), '\s+', ' ', 'g')), v_phone,
      case when v_kind = 'school' then 'wait' else 'live' end,
      case when v_kind = 'school' then t + 90 when v_daily then v_day + 30 else v_day end)
    returning * into a;
  exception when check_violation or not_null_violation or invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true, 'id', a.id, 'token', tok, 'status', a.status);
end $$;

create or replace function public.rf_mine(p_tokens text[])
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('darb', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  return jsonb_build_object('ok', true, 'ads', (select coalesce(jsonb_agg(darb.ad_json(a) || jsonb_build_object('token', k) order by a.day, a.at), '[]'::jsonb)
    from unnest(p_tokens[1:20]) k join darb.ads a on a.token_hash = darb.hash(k)));
end $$;

create or replace function public.rf_done(p_token text, p_act text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('darb', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if p_act = 'delete' then delete from darb.ads where token_hash = darb.hash(p_token);
  elsif p_act = 'full' then update darb.ads set status = 'full' where token_hash = darb.hash(p_token) and status = 'live';
  elsif p_act = 'open' then update darb.ads set status = 'live' where token_hash = darb.hash(p_token) and status = 'full';
  end if;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ثلاثة بلاغات من عناوين مختلفة تخفي الإعلان حتى تراجعه
create or replace function public.rf_report(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('darb_report', 20, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not exists (select 1 from darb.ads where id = p_id) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  insert into darb.reports values (p_id, private.client_key()) on conflict do nothing;
  update darb.ads set status = 'hidden' where id = p_id and status in ('live', 'full') and (select count(*) from darb.reports where ad_id = p_id) >= 3;
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── السائق صاحب البطاقة ─────────────────────────

create or replace function darb.driver_json(p_id int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'status', d.status, 'phone', d.phone, 'card', l.id, 'name', l.name, 'key', d.card_key)
  from darb.drivers d join public.listings l on l.id = d.card_id where d.id = p_id
$$;

create or replace function darb.make(p_card bigint, p_phone text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := darb.new_token(); v_id int;
begin
  if not private.allow('darb_post', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if (select count(*) from darb.drivers where card_id = p_card and status = 'sent') >= 3 then return jsonb_build_object('ok', false, 'error', 'many'); end if;
  insert into darb.drivers (token_hash, card_key, card_id, phone, status, sent_at)
    values (darb.hash(tok), darb.new_token(), p_card, p_phone, p_status, case when p_status = 'sent' then now() end) returning id into v_id;
  perform darb.publish();
  return darb.driver_json(v_id) || jsonb_build_object('token', tok);
end $$;

create or replace function public.rf_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id int;
begin
  if not private.allow('darb', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select id into v_id from darb.drivers where token_hash = darb.hash(p_token);
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return darb.driver_json(v_id);
end $$;

-- من ضغط زر البطاقة قد لا يكون صاحبها: لا شيء قبل موافقة الإدارة
create or replace function public.rf_ask(p_card bigint, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; c darb.config;
begin
  if not private.allow('darb', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from darb.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved'
    and exists (select 1 from jsonb_array_elements_text(coalesce(c.names->category_id::text, '[]'::jsonb)) w where position(w in lower(name)) > 0);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if exists (select 1 from darb.drivers where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return darb.make(l.id, p_phone, 'sent');
end $$;

-- رابط صاحب الرقم من الإدارة: بلا موافقة ثانية، ولأي بطاقة أرسلته لصاحبها
create or replace function public.rf_card(p_owner text, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; cur darb.drivers; tok text; ph text;
begin
  if not private.allow('darb', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from darb.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from darb.drivers where card_id = l.id and status = 'live';
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', case when cur.id is null then 'new' else 'take' end, 'name', l.name,
      'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if cur.id is not null then
    tok := darb.new_token();
    update darb.drivers set token_hash = darb.hash(tok), updated_at = now() where id = cur.id;
    return darb.driver_json(cur.id) || jsonb_build_object('token', tok);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return darb.make(l.id, ph, 'live');
end $$;

-- ───────────────────────── الإدارة ─────────────────────────
-- طلبات الموافقة: السائق برقم موجب، وإعلان المدرسة برقم سالب
create or replace function public.darb_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d darb.drivers; v_id bigint := nullif(p_arg->>'id', '')::bigint; yes boolean := coalesce((p_arg->>'ok')::boolean, false); t date := darb.today();
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' and v_id < 0 then
    if yes then update darb.ads set status = 'live', until = t + 90 where id = -v_id and status = 'wait';
    else delete from darb.ads where id = -v_id and status = 'wait'; end if;
    return jsonb_build_object('ok', found, 'error', case when found then null else 'gone' end);
  elsif p_act = 'decide' then
    select * into d from darb.drivers where id = v_id and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if yes then
      if exists (select 1 from darb.drivers where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update darb.drivers set status = 'live' where id = d.id;
    else update darb.drivers set status = 'refused', sent_at = null where id = d.id; end if;
    perform darb.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from darb.drivers where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform darb.publish();
  elsif p_act = 'power' then
    update darb.config set enabled = (p_arg->>'on')::boolean;
    perform darb.publish();
  elsif p_act = 'ads' then
    return jsonb_build_object('ok', true, 'ads', (select coalesce(jsonb_agg(darb.ad_json(x) || jsonb_build_object('reports', (select count(*) from darb.reports r where r.ad_id = x.id))
        order by (x.status = 'hidden') desc, x.created_at desc), '[]'::jsonb)
      from (select * from darb.ads where until >= t order by (status = 'hidden') desc, created_at desc limit 200) x));
  elsif p_act = 'show' then
    delete from darb.reports where ad_id = v_id;
    update darb.ads set status = 'live' where id = v_id and status = 'hidden';
  elsif p_act = 'drop' then
    delete from darb.ads where id = v_id;
  elsif p_act = 'ban' then
    insert into darb.banned (phone) select phone from darb.ads where id = v_id on conflict do nothing;
    delete from darb.ads where phone in (select phone from darb.ads where id = v_id);
  elsif p_act = 'unban' then
    delete from darb.banned where phone = p_arg->>'phone';
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from darb.config),
    'live', (select count(*) from darb.drivers where status = 'live'),
    'banned', (select coalesce(jsonb_agg(phone order by at desc), '[]'::jsonb) from darb.banned),
    'card', (select jsonb_build_object('text', 'سائق مسجّل، وإعلاناته القائمة ' || (select count(*) from darb.ads a where a.driver_id = x.id and a.until >= t), 'at', x.updated_at)
      from darb.drivers x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(q.j order by q.at), '[]'::jsonb) from (
        select x.sent_at as at, jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
          'text', 'يطلب التسجيل سائقاً', 'taken', exists (select 1 from darb.drivers o where o.card_id = l.id and o.status = 'live')) as j
        from darb.drivers x join public.listings l on l.id = x.card_id where x.status = 'sent'
        union all
        select a.created_at, jsonb_build_object('id', -a.id, 'phone', a.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', a.created_at, 'key', x.card_key,
          'text', 'إعلان توصيل مدارس من ' || a.from_a || ' إلى ' || a.to_a || case when a.note <> '' then ' («' || a.note || '»)' else '' end, 'taken', false)
        from darb.ads a join darb.drivers x on x.id = a.driver_id join public.listings l on l.id = x.card_id where a.status = 'wait') q));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'darb'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'rf\_%' loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.darb_admin(text, jsonb) from public, anon;
grant execute on function public.darb_admin(text, jsonb) to authenticated;

select darb.publish();
notify pgrst, 'reload schema';
