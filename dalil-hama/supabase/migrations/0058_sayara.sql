-- دليل حماة — v1.50.0: «سيارات للبيع» (/sayara/)، برنامج مستقل لمعارض السيارات (القواعد في docs/PROGRAMS.md).
--
-- الفصل: كل ما يخصه في مخطط sayara ودوال cr_* وsayara_admin، وصفحته في public/sayara/. الحذف: supabase/drop/sayara.sql.
-- الفكرة: كل معرض يضيف سياراته، والناس يبحثون فيها كلها في صفحة واحدة بالنوع والسعر والسنة، ثم يسألون المعرض على واتساب.
-- سيارة لم يؤكدها صاحبها fresh_days يوماً تختفي عن الناس، فلا تمتلئ الصفحة بما بيع. زر واحد يؤكد الكل.
-- الحجم: صورة واحدة لكل سيارة، 45 ألف حرف، وعدد الصور كلها محدود (max_pics) لأن القاعدة تُنسخ احتياطياً كل يوم. باقي الصور على واتساب.

create schema if not exists sayara;
revoke all on schema sayara from public;

create table if not exists sayara.config (
  one       boolean primary key default true check (one),
  enabled   boolean not null default true,         -- مفتاح البرنامج كله (من الإدارة)
  max_desks int     not null default 600,
  max_cars  int     not null default 80,            -- لكل معرض
  max_pics  int     not null default 600,           -- في البرنامج كله
  fresh_days int    not null default 30 check (fresh_days between 3 and 365),
  cats      bigint[] not null default '{}',
  names     jsonb   not null default '{"23": ["سيارات", "سيارة", "للسيار", "معرض", "auto", "car", "motor", "موتور", "تجارة"]}'  -- سيارات ومواصلات: المعارض لا مواقف الباصات

);
insert into sayara.config default values on conflict do nothing;

create table if not exists sayara.desks (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,                  -- رمز صفحة البطاقة (عام)
  card_id    bigint not null references public.listings (id) on update cascade on delete cascade,
  status     text not null default 'sent' check (status in ('sent', 'refused', 'live')),  -- live وحدها تظهر
  phone      text not null check (phone ~ '^09[0-9]{8}$'),  -- واتساب المعرض
  note       text not null default '' check (char_length(note) <= 160),
  paused     boolean not null default false,
  sent_at    timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists desks_live on sayara.desks (card_id) where status = 'live';

create table if not exists sayara.cars (
  id         serial primary key,                    -- عام: في رابط السيارة
  desk_id    int  not null references sayara.desks (id) on delete cascade,
  cid        text not null check (cid ~ '^[a-z0-9]{8,24}$'),  -- رقم يولّده الجهاز: إعادة الإرسال بعد انقطاع لا تكرر السيارة
  make       text not null check (char_length(make) between 2 and 40),
  model      text not null default '' check (char_length(model) <= 60),
  year       int  check (year between 1940 and 2100),
  km         int  check (km between 0 and 3000000),
  gear       text not null default '' check (gear in ('', 'auto', 'manual')),
  fuel       text not null default '' check (fuel in ('', 'petrol', 'diesel', 'hybrid', 'electric', 'gas')),
  color      text not null default '' check (char_length(color) <= 30),
  price      bigint check (price between 1 and 9999999999999),  -- بالليرة. فارغ = يُسأل عنه
  note       text not null default '' check (char_length(note) <= 200),
  pic        text not null default '' check (pic = '' or (char_length(pic) <= 45000 and pic ~ '^data:image/(jpeg|webp);base64,[A-Za-z0-9+/]+=*$')),
  state      text not null default 'on' check (state in ('on', 'held', 'sold')),
  seen_at    timestamptz not null default now(),    -- آخر مرة أكد صاحبها أنها موجودة
  sold_at    timestamptz,
  created_at timestamptz not null default now(),
  unique (desk_id, cid)
);

insert into private.rate_limits (kind, max_hits) values ('sayara_new', 30), ('sayara', 3000) on conflict (kind) do nothing;

create or replace function sayara.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function sayara.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

create or replace function sayara.today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Damascus')::date $$;

create or replace function sayara.tidy(p_text text)
returns text language sql immutable as $$ select btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')) $$;

create or replace function sayara.fits(p_cat bigint, p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_cat = any(c.cats) or exists (select 1 from jsonb_array_elements_text(coalesce(c.names->p_cat::text, '[]'::jsonb)) w where position(w in lower(p_name)) > 0) from sayara.config c
$$;

-- لوحة الرمز مقفلةً، فتغييران من جهازين لا يتداخلان
create or replace function sayara.desk_of(p_token text)
returns sayara.desks language plpgsql security definer set search_path = public as $$
declare d sayara.desks;
begin
  if not private.allow('sayara', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'CR001'; end if;
  if not (select enabled from sayara.config) then raise exception using message = 'off', errcode = 'CR001'; end if;
  select * into d from sayara.desks where token_hash = sayara.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'CR001'; end if;
  return d;
end $$;

create or replace function sayara.face(k sayara.cars)
returns jsonb language sql stable as $$
  select jsonb_build_object('id', k.id, 'make', k.make, 'model', k.model, 'year', k.year, 'km', k.km, 'gear', k.gear, 'fuel', k.fuel, 'color', k.color, 'price', k.price, 'note', k.note,
    'pic', case when k.pic = '' then '' else left(md5(k.pic), 8) end, 'state', k.state, 'days', floor(extract(epoch from now() - k.seen_at) / 86400)::int)
$$;

create or replace function sayara.state(p_desk int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'key', d.card_key, 'status', d.status, 'phone', d.phone, 'note', d.note, 'paused', d.paused, 'fresh', (select fresh_days from sayara.config),
    'cars', (select coalesce(jsonb_agg(sayara.face(k) || jsonb_build_object('cid', k.cid) order by k.state = 'sold', k.id desc), '[]'::jsonb) from sayara.cars k where k.desk_id = d.id))
  from sayara.desks d join public.listings l on l.id = d.card_id where d.id = p_desk
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md)
create or replace function sayara.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_sayara', jsonb_build_object('on', c.enabled, 'path', '/sayara/', 'icon', 'tag', 'cats', to_jsonb(c.cats), 'names', c.names, 'title', 'سيارات للبيع',
      'open', 'السيارات المعروضة', 'mine', 'سياراتي', 'ask', 'اعرض سياراتك للبيع هنا', 'askNote', 'لصاحب المعرض: أضف كل سيارة بصورتها وسعرها، فيراها من يبحث في حماة كلها ويسألك على واتساب.',
      'invite', 'صار بإمكانكم عرض سياراتكم للبيع على بطاقتكم في دليل حماة: صورة وسعر ومواصفات، ومن يبحث يجدها بين كل المعارض ويسألكم على واتساب.',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb)
                 from sayara.desks d where d.status = 'live' and not d.paused) else '{}'::jsonb end), true
    from sayara.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function sayara.touch(p_desk int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update sayara.desks set updated_at = now() where id = p_desk;
  perform sayara.publish();
  return sayara.state(p_desk);
end $$;

create or replace function sayara.make(p_card bigint, p_phone text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := sayara.new_token(); c sayara.config; v_id int;
begin
  if not private.allow('sayara_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from sayara.config for update;
  delete from sayara.desks d where d.status = 'refused' and d.updated_at < now() - interval '90 days';
  if (select count(*) from sayara.desks) >= c.max_desks then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into sayara.desks (token_hash, card_key, card_id, phone, status, sent_at) values (sayara.hash(tok), sayara.new_token(), p_card, p_phone, p_status, now()) returning id into v_id;
  return sayara.touch(v_id) || jsonb_build_object('token', tok);
end $$;

-- ───────────────────────── الناس ─────────────────────────

-- كل السيارات المعروضة، ومحل الرمز ولو لم يُقبل بعد (معاينة). الصور لا تأتي هنا بل واحدة واحدة عند ظهورها
create or replace function public.cr_list(p_key text default null, p_car int default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else jsonb_build_object('ok', true,
    'shop', (select jsonb_build_object('key', d.card_key, 'card', l.id, 'name', l.name, 'address', l.address, 'phone', d.phone, 'note', d.note, 'live', d.status = 'live', 'paused', d.paused)
      from sayara.desks d join public.listings l on l.id = d.card_id where d.card_key = p_key and l.status = 'approved'),
    'list', (select coalesce(jsonb_agg(sayara.face(x.k) || jsonb_build_object('key', x.card_key, 'card', x.lid, 'shop', x.name, 'area', x.area, 'phone', x.phone) order by x.o, x.id desc), '[]'::jsonb) from (
      select k, k.id, d.card_key, d.phone, l.id lid, l.name, l.area, case when k.id = p_car then 0 when d.card_key = p_key then 1 else 2 end o
      from sayara.cars k join sayara.desks d on d.id = k.desk_id join public.listings l on l.id = d.card_id
      where l.status = 'approved' and not d.paused and k.state <> 'sold' and k.seen_at > now() - make_interval(days => c.fresh_days) and (d.status = 'live' or d.card_key = p_key)
      order by o, k.id desc limit 1500) x)) end
  from sayara.config c
$$;

create or replace function public.cr_pic(p_id int)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('ok', true, 'pic', k.pic) from sayara.cars k where k.id = p_id and k.pic <> ''), jsonb_build_object('ok', false, 'error', 'gone'))
$$;

-- ───────────────────────── صاحب البطاقة ─────────────────────────

create or replace function public.cr_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return sayara.state((sayara.desk_of(p_token)).id);
exception when sqlstate 'CR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- من زر البطاقة: من ضغطه قد لا يكون صاحبها، فلا يظهر شيء قبل موافقة الإدارة
create or replace function public.cr_ask(p_card bigint, p_token text default null, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; d sayara.desks;
begin
  if not private.allow('sayara', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from sayara.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved' and sayara.fits(category_id, name);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into d from sayara.desks where token_hash = sayara.hash(p_token) and card_id = l.id;
  if found then return sayara.state(d.id); end if;
  if exists (select 1 from sayara.desks where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return sayara.make(l.id, p_phone, 'sent');
end $$;

-- برابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. take: اللوحة على جهاز آخر، فتحها هنا يوقفها هناك
create or replace function public.cr_card(p_owner text, p_token text default null, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine sayara.desks; cur sayara.desks; md text; tok text; ph text;
begin
  if not private.allow('sayara', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from sayara.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from sayara.desks where card_id = l.id and status = 'live';
  select * into mine from sayara.desks where token_hash = sayara.hash(p_token) and card_id = l.id;
  if cur.id is not null and cur.id = mine.id then return sayara.state(cur.id); end if;
  md := case when cur.id is not null then 'take' when mine.id is not null then 'link' else 'new' end;
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', md, 'name', l.name, 'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if md = 'take' then
    tok := sayara.new_token();
    update sayara.desks set token_hash = sayara.hash(tok) where id = cur.id;
    return sayara.state(cur.id) || jsonb_build_object('token', tok);
  elsif md = 'link' then
    update sayara.desks set status = 'live' where id = mine.id;
    return sayara.touch(mine.id);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return sayara.make(l.id, ph, 'live');
end $$;

create or replace function public.cr_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d sayara.desks;
begin
  d := sayara.desk_of(p_token);
  if d.status <> 'refused' then return sayara.state(d.id); end if;
  if exists (select 1 from sayara.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  update sayara.desks set status = 'sent', sent_at = now() where id = d.id;
  return sayara.state(d.id);
exception when sqlstate 'CR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.cr_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d sayara.desks; tok text := sayara.new_token();
begin
  d := sayara.desk_of(p_token);
  update sayara.desks set token_hash = sayara.hash(tok) where id = d.id;
  return sayara.state(d.id) || jsonb_build_object('token', tok);
exception when sqlstate 'CR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.cr_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d sayara.desks;
begin
  d := sayara.desk_of(p_token);
  delete from sayara.desks where id = d.id;
  perform sayara.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'CR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.cr_set(p_token text, p_phone text, p_note text, p_paused boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d sayara.desks;
begin
  d := sayara.desk_of(p_token);
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  update sayara.desks set phone = p_phone, note = sayara.tidy(p_note), paused = p_paused where id = d.id;
  return sayara.touch(d.id);
exception when sqlstate 'CR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format or invalid_parameter_value then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- سيارة جديدة أو تعديل بـcid نفسه. pic غائبة = الصورة كما هي، وفارغة = بلا صورة
create or replace function public.cr_put(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d sayara.desks; c sayara.config; old sayara.cars; v_pic text;
begin
  d := sayara.desk_of(p_token);
  select * into old from sayara.cars where desk_id = d.id and cid = p->>'cid';
  v_pic := case when p ? 'pic' then coalesce(p->>'pic', '') else coalesce(old.pic, '') end;
  if v_pic <> '' and coalesce(old.pic, '') = '' then
    select * into c from sayara.config for update;   -- صف واحد، فلا يتجاوز معرضان الحد معاً
    if (select count(*) from sayara.cars where pic <> '') >= c.max_pics then return jsonb_build_object('ok', false, 'error', 'pics'); end if;
  end if;
  if old.id is null then
    delete from sayara.cars where desk_id = d.id and state = 'sold' and sold_at < now() - interval '30 days';
    if (select count(*) from sayara.cars where desk_id = d.id and state <> 'sold') >= (select max_cars from sayara.config) then return jsonb_build_object('ok', false, 'error', 'many'); end if;
    insert into sayara.cars (desk_id, cid, make) values (d.id, p->>'cid', sayara.tidy(p->>'make'));
  end if;
  update sayara.cars set make = sayara.tidy(p->>'make'), model = sayara.tidy(p->>'model'), year = nullif(p->>'year', '')::int, km = nullif(p->>'km', '')::int, gear = coalesce(p->>'gear', ''), fuel = coalesce(p->>'fuel', ''),
    color = sayara.tidy(p->>'color'), price = nullif(p->>'price', '')::bigint, note = sayara.tidy(p->>'note'), pic = v_pic, seen_at = now() where desk_id = d.id and cid = p->>'cid';
  return sayara.state(d.id);
exception when sqlstate 'CR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format or invalid_parameter_value then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- p_do: on | held | sold | del
create or replace function public.cr_do(p_token text, p_id int, p_do text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d sayara.desks;
begin
  d := sayara.desk_of(p_token);
  if p_do = 'del' then delete from sayara.cars where id = p_id and desk_id = d.id;
  else
    update sayara.cars set state = p_do, seen_at = now(), sold_at = case when p_do = 'sold' then now() end, pic = case when p_do = 'sold' then '' else pic end where id = p_id and desk_id = d.id;
    if not found then return jsonb_build_object('ok', false, 'error', 'no_car'); end if;
  end if;
  return sayara.state(d.id);
exception when sqlstate 'CR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format or invalid_parameter_value then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- «ما زالت كلها موجودة»
create or replace function public.cr_fresh(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d sayara.desks;
begin
  d := sayara.desk_of(p_token);
  update sayara.cars set seen_at = now() where desk_id = d.id and state <> 'sold';
  return sayara.state(d.id);
exception when sqlstate 'CR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── الإدارة (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.sayara_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d sayara.desks;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from sayara.desks where id = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from sayara.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update sayara.desks set status = 'live' where id = d.id;
    else update sayara.desks set status = 'refused', updated_at = now() where id = d.id; end if;
    perform sayara.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from sayara.desks where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform sayara.publish();
  elsif p_act = 'power' then
    update sayara.config set enabled = (p_arg->>'on')::boolean;
    perform sayara.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from sayara.config),
    'live', (select count(*) from sayara.desks where status = 'live'),
    'card', (select jsonb_build_object('text', case when x.paused then 'متوقف مؤقتاً، ' else '' end || (select count(*) from sayara.cars k where k.desk_id = x.id and k.state <> 'sold') || ' سيارة معروضة', 'at', x.updated_at)
      from sayara.desks x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', 'يريد عرض سياراته للبيع، وأضاف ' || (select count(*) from sayara.cars k where k.desk_id = x.id) || ' حتى الآن',
        'taken', exists (select 1 from sayara.desks o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from sayara.desks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'sayara'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('cr_list', 'cr_pic', 'cr_me', 'cr_ask', 'cr_card', 'cr_send', 'cr_rotate', 'cr_delete', 'cr_set', 'cr_put', 'cr_do', 'cr_fresh') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.sayara_admin(text, jsonb) from public, anon;
grant execute on function public.sayara_admin(text, jsonb) to authenticated;

select sayara.publish();
notify pgrst, 'reload schema';
