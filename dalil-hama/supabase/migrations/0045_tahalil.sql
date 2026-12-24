-- دليل حماة — v1.38.0: «طلب التحاليل» (/tahalil/)، برنامج مستقل للمخابر ومراكز الأشعة (القواعد في docs/PROGRAMS.md).
--
-- الفصل: كل ما يخصه في مخطط tahalil ودوال lb_* وtahalil_admin، وصفحته في public/tahalil/. لا يعتمد على برنامج المواعيد ولا يمسّه
-- (التشابه بينهما نسخ مقصود). صلته بالدليل سطر settings.prog_tahalil يكتبه tahalil.publish() وحده. الحذف: supabase/drop/tahalil.sql.
--
-- الفكرة: المخبر يعلّم التحاليل التي يجريها (مع السعر وساعات الصيام إن شاء) ويكتب دوامه وكم شخصاً يستقبل في الوقت نفسه،
-- فيختار المريض تحاليله ووقتاً، ويرسل الطلب على واتساب.
-- الخصوصية: التحاليل التي طلبها المريض واسمه ورقمه وعنوانه وراشيتته لا تصل إلى الخادم أبداً: الوقت ورقم الحجز فقط.

create schema if not exists tahalil;
revoke all on schema tahalil from public;

create table if not exists tahalil.config (
  one       boolean primary key default true check (one),
  enabled   boolean not null default true,          -- مفتاح البرنامج كله (من الإدارة)
  max_desks int     not null default 3000,
  cats      bigint[] not null default '{5}',        -- تصنيفات يُعرض عليها: مخابر وتحاليل
  lead_min  int     not null default 30             -- لا يُحجز موعد يبدأ خلال هذه الدقائق
);
insert into tahalil.config default values on conflict do nothing;

create table if not exists tahalil.desks (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,                  -- رمز صفحة الحجز (عام)
  card_id    bigint not null references public.listings (id) on delete cascade,
  status     text not null default 'draft' check (status in ('draft', 'sent', 'refused', 'live')),  -- live وحدها تُحجز وتظهر على البطاقة
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  slot_min   int  not null default 15 check (slot_min in (10, 15, 20, 30, 45, 60)),
  cap        int  not null default 3 check (cap between 1 and 20),       -- كم مريضاً في الوقت نفسه
  ahead      int  not null default 7 check (ahead between 3 and 30),
  home       boolean not null default false,        -- يسحب العينات من المنزل
  tests      jsonb not null default '[]'::jsonb,    -- [{"n": الاسم, "p": السعر بالليرة أو null, "f": ساعات الصيام}]
  note       text not null default '' check (char_length(note) <= 160),
  paused     boolean not null default false,
  hours      jsonb not null default '{}'::jsonb,    -- {"0": [[600,840],[1020,1200]], …} الأحد 0 … السبت 6
  sent_at    timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists desks_live on tahalil.desks (card_id) where status = 'live';

-- يوم بعينه يخالف الأسبوع: [] عطلة، وغيرها دوام خاص
create table if not exists tahalil.days (
  desk_id int  not null references tahalil.desks (id) on delete cascade,
  day     date not null,
  hours   jsonb not null,
  primary key (desk_id, day)
);

create table if not exists tahalil.bookings (
  id         bigserial primary key,
  desk_id    int  not null references tahalil.desks (id) on delete cascade,
  day        date not null,
  at         int  not null check (at between 0 and 1439),
  mins       int  not null,
  no         int  not null,                          -- رقم الحجز في رسالة المريض: به يعرف المخبر صاحب الموعد
  code_hash  text unique,                            -- رمز المريض لمتابعة موعده وإلغائه؛ فارغ لما أغلقه المخبر بنفسه
  status     text not null check (status in ('hold', 'new', 'ok', 'no', 'own')),  -- no ألغاه المخبر، وown وقت أغلقه كله
  created_at timestamptz not null default now()      -- hold: اختاره ولم يرسل الرسالة، ويسقط بعد 15 دقيقة
);
create index if not exists bookings_desk on tahalil.bookings (desk_id, day);

insert into private.rate_limits (kind, max_hits) values
  ('tahalil_new', 30),       -- لوحات جديدة في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('tahalil', 3000),         -- طلبات اللوحات والمتابعة في الساعة لكل عنوان
  ('tahalil_book', 60)       -- حجوزات في اليوم لكل عنوان (ومعه 12 لكل مخبر في اليوم)
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

create or replace function tahalil.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function tahalil.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

create or replace function tahalil.today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Damascus')::date $$;

create or replace function tahalil.minute()
returns int language sql stable as $$ select extract(hour from t)::int * 60 + extract(minute from t)::int from (select now() at time zone 'Asia/Damascus' t) x $$;

-- فترات يوم واحد مرتبة، أو خطأ hours: كل فترة [من، إلى] دقائق، حتى 4 فترات لا تتداخل
create or replace function tahalil.periods(p jsonb)
returns jsonb language plpgsql immutable as $$
declare r jsonb; e jsonb; last int := -1; out jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) > 4 then raise exception using message = 'hours', errcode = 'TL001'; end if;
  for e in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(e) <> 'array' or jsonb_array_length(e) <> 2 or e->>0 !~ '^[0-9]{1,4}$' or e->>1 !~ '^[0-9]{1,4}$' then
      raise exception using message = 'hours', errcode = 'TL001'; end if;
  end loop;
  for r in select x from jsonb_array_elements(p) x order by (x->>0)::int loop
    if (r->>0)::int < last or (r->>1)::int <= (r->>0)::int or (r->>1)::int > 1440 then raise exception using message = 'hours', errcode = 'TL001'; end if;
    last := (r->>1)::int;
    out := out || jsonb_build_array(jsonb_build_array((r->>0)::int, (r->>1)::int));
  end loop;
  return out;
end $$;

create or replace function tahalil.hours_of(d tahalil.desks, p_day date)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select x.hours from tahalil.days x where x.desk_id = d.id and x.day = p_day), d.hours->(extract(dow from p_day)::int::text), '[]'::jsonb)
$$;

-- هل الحجز يشغل وقته؟ (ما اختاره مريض ولم يرسل رسالته يسقط وحده)
create or replace function tahalil.busy(b tahalil.bookings)
returns boolean language sql stable as $$
  select b.status in ('new', 'ok', 'own') or (b.status = 'hold' and b.created_at > now() - interval '15 minutes')
$$;

-- هل بقي مكان في هذا الوقت؟ يُعدّ كل حجز يتداخل معه، ولو تغيّرت مدة الموعد بعده. وما أغلقه المخبر مغلق كله. p_not: حجز لا يُحسب
create or replace function tahalil.room(d tahalil.desks, p_day date, p_at int, p_mins int, p_not bigint default 0)
returns boolean language sql stable security definer set search_path = public as $$
  select count(*) < d.cap and coalesce(bool_and(b.status <> 'own'), true) from tahalil.bookings b
  where b.desk_id = d.id and b.day = p_day and b.id <> p_not and tahalil.busy(b) and b.at < p_at + p_mins and b.at + b.mins > p_at
$$;

-- كل أوقات اليوم مع حالها
create or replace function tahalil.slots(d tahalil.desks, p_day date)
returns table (at int, free boolean) language sql stable security definer set search_path = public as $$
  select s, tahalil.room(d, p_day, s, d.slot_min)
  from jsonb_array_elements(tahalil.hours_of(d, p_day)) h, generate_series((h->>0)::int, (h->>1)::int - d.slot_min, d.slot_min) s
$$;

-- ما يستطيع المريض حجزه الآن
create or replace function tahalil.open_at(d tahalil.desks, p_day date)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(s.at order by s.at), '[]'::jsonb) from tahalil.slots(d, p_day) s, tahalil.config c
  where s.free and p_day between tahalil.today() and tahalil.today() + d.ahead - 1 and (p_day > tahalil.today() or s.at >= tahalil.minute() + c.lead_min)
$$;

create or replace function tahalil.ready(d tahalil.desks)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from jsonb_each(d.hours) h where jsonb_array_length(h.value) > 0)
    or exists (select 1 from tahalil.days x where x.desk_id = d.id and x.day >= tahalil.today() and jsonb_array_length(x.hours) > 0)
$$;

create or replace function tahalil.desk_of(p_token text)
returns tahalil.desks language plpgsql security definer set search_path = public as $$
declare d tahalil.desks;
begin
  if not private.allow('tahalil', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'TL001'; end if;
  if not (select enabled from tahalil.config) then raise exception using message = 'off', errcode = 'TL001'; end if;
  select * into d from tahalil.desks where token_hash = tahalil.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'TL001'; end if;
  return d;
end $$;

-- مركز تصوير لا مخبر: تتغيّر الكلمات (تصوير بدل تحاليل) والقائمة الجاهزة، ولا شيء غيرها
create or replace function tahalil.img(p_name text)
returns boolean language sql immutable as $$ select coalesce(p_name, '') ~ 'شعاع|أشع|اشع|تصوير|إيكو|ايكو|رنين' $$;

-- قائمة التحاليل نظيفة، أو خطأ tests: اسم لا يتكرر، وسعر موجب أو فارغ، وصيام 0–24 ساعة
create or replace function tahalil.clean(p jsonb)
returns jsonb language plpgsql immutable as $$
declare e jsonb; nm text; seen text[] := '{}'; out jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) > 300 then raise exception using message = 'tests', errcode = 'TL001'; end if;
  for e in select * from jsonb_array_elements(p) loop
    nm := btrim(regexp_replace(coalesce(e->>'n', ''), '\s+', ' ', 'g'));
    if jsonb_typeof(e) <> 'object' or char_length(nm) not between 2 and 80 or coalesce(e->>'p', '1') !~ '^[1-9][0-9]{0,8}$' or coalesce(e->>'f', '0') !~ '^([0-9]|1[0-9]|2[0-4])$' then
      raise exception using message = 'tests', errcode = 'TL001'; end if;
    continue when nm = any(seen);
    seen := seen || nm;
    out := out || jsonb_build_array(jsonb_build_object('n', nm, 'p', (e->>'p')::int, 'f', coalesce(e->>'f', '0')::int));
  end loop;
  return out;
end $$;

-- لوحة المخبر كاملة
create or replace function tahalil.state(p_desk int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'key', d.card_key, 'status', d.status, 'phone', d.phone, 'slot', d.slot_min,
    'ahead', d.ahead, 'cap', d.cap, 'home', d.home, 'tests', d.tests, 'img', tahalil.img(l.name), 'note', d.note, 'paused', d.paused, 'hours', d.hours, 'ready', tahalil.ready(d), 'today', tahalil.today(), 'minute', tahalil.minute(),
    'days', (select jsonb_agg(jsonb_build_object('d', g::date, 'own', exists (select 1 from tahalil.days x where x.desk_id = d.id and x.day = g::date),
                'h', tahalil.hours_of(d, g::date), 's', (select coalesce(jsonb_agg(jsonb_build_array(s.at, s.free) order by s.at), '[]'::jsonb) from tahalil.slots(d, g::date) s)) order by g)
             from generate_series(tahalil.today(), tahalil.today() + d.ahead - 1, interval '1 day') g),
    'bookings', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'd', b.day, 'at', b.at, 'no', b.no, 'st', b.status) order by b.day, b.at), '[]'::jsonb)
             from tahalil.bookings b where b.desk_id = d.id and b.day >= tahalil.today() and b.status in ('new', 'ok', 'own')))
  from tahalil.desks d join public.listings l on l.id = d.card_id where d.id = p_desk
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md). لا يُكتب الصف إلا إن تغيّر
create or replace function tahalil.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_tahalil', jsonb_build_object('on', c.enabled, 'path', '/tahalil/', 'icon', 'list', 'cats', to_jsonb(c.cats), 'title', 'طلب التحاليل',
      'open', 'اطلب تحاليلك واحجز موعداً', 'mine', 'طلبات مخبري', 'ask', 'استقبل طلبات المرضى', 'askNote', 'لصاحب المخبر أو مركز الأشعة: يختار المريض ما يحتاجه ووقتاً يناسبك.',
      'invite', 'صار بإمكان مرضاكم إرسال طلباتهم وحجز موعد من بطاقتكم في دليل حماة. تعلّمون ما تجرونه وتحددون دوامكم، ويختار المريض ما يحتاجه ووقتاً، وتصلكم رسالته على واتساب.',
      'opens', (select coalesce(jsonb_object_agg(d.card_id::text, 'احجز موعد تصوير'), '{}'::jsonb) from tahalil.desks d join public.listings l on l.id = d.card_id
                 where c.enabled and d.status = 'live' and tahalil.img(l.name)),
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb)
                 from tahalil.desks d where d.status = 'live' and not d.paused and tahalil.ready(d)) else '{}'::jsonb end), true
    from tahalil.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function tahalil.touch(p_desk int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update tahalil.desks set updated_at = now() where id = p_desk;
  perform tahalil.publish();
  return tahalil.state(p_desk);
end $$;

create or replace function tahalil.make(p_card bigint, p_phone text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := tahalil.new_token(); c tahalil.config; v_id int;
begin
  if not private.allow('tahalil_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from tahalil.config for update;
  -- لوحة لم تُنشر ولم يُكتب فيها دوام خلال شهر لا تحجز مكاناً
  delete from tahalil.desks d where d.status = 'draft' and d.updated_at < now() - interval '30 days' and not tahalil.ready(d);
  if (select count(*) from tahalil.desks) >= c.max_desks then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into tahalil.desks (token_hash, card_key, card_id, phone, status) values (tahalil.hash(tok), tahalil.new_token(), p_card, p_phone, p_status) returning id into v_id;
  return tahalil.touch(v_id) || jsonb_build_object('token', tok);
end $$;

-- ───────────────────────── المريض ─────────────────────────

create or replace function public.lb_view(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
      jsonb_build_object('ok', true, 'name', l.name, 'address', l.address, 'card', l.id, 'phone', d.phone, 'note', d.note, 'slot', d.slot_min, 'home', d.home, 'tests', d.tests, 'img', tahalil.img(l.name),
        'live', d.status = 'live', 'paused', d.paused, 'today', tahalil.today(),
        'days', case when d.paused then '[]'::jsonb else (select coalesce(jsonb_agg(jsonb_build_object('d', g::date, 't', tahalil.open_at(d, g::date)) order by g), '[]'::jsonb)
                 from generate_series(tahalil.today(), tahalil.today() + d.ahead - 1, interval '1 day') g where jsonb_array_length(tahalil.hours_of(d, g::date)) > 0) end) end
    from tahalil.desks d join public.listings l on l.id = d.card_id, tahalil.config c where d.card_key = p_key and l.status = 'approved'),
    jsonb_build_object('ok', false, 'error', 'gone'))
$$;

-- يمسك الموعد 15 دقيقة. لا يصير حجزاً حتى يضغط المريض «أرسل على واتساب» (lb_sent)
create or replace function public.lb_book(p_key text, p_day date, p_at int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks; code text := tahalil.new_token(); n int; b tahalil.bookings;
begin
  if not (select enabled from tahalil.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select x.* into d from tahalil.desks x join public.listings l on l.id = x.card_id and l.status = 'approved' where x.card_key = p_key for update of x;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if d.status <> 'live' then return jsonb_build_object('ok', false, 'error', 'not_yet'); end if;
  if d.paused then return jsonb_build_object('ok', false, 'error', 'paused'); end if;
  if p_at is null or p_day is null or not tahalil.open_at(d, p_day) @> to_jsonb(p_at) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if not private.allow('tahalil_book', 60, interval '1 day') or not private.allow('tahalil_book_' || d.id, 12, interval '1 day') then
    return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from tahalil.bookings x where x.desk_id = d.id and (x.day < tahalil.today() - 30 or (x.status = 'hold' and x.created_at < now() - interval '1 day'));
  loop
    n := 1000 + floor(random() * 9000)::int;
    exit when not exists (select 1 from tahalil.bookings x where x.desk_id = d.id and x.no = n);
  end loop;
  insert into tahalil.bookings (desk_id, day, at, mins, no, code_hash, status) values (d.id, p_day, p_at, d.slot_min, n, tahalil.hash(code), 'hold') returning * into b;
  return jsonb_build_object('ok', true, 'code', code, 'no', b.no, 'd', b.day, 'at', b.at);
end $$;

create or replace function tahalil.mine(b tahalil.bookings)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'no', b.no, 'd', b.day, 'at', b.at, 'name', l.name, 'key', d.card_key, 'phone', d.phone, 'address', l.address,
    'st', case when b.status = 'hold' and not tahalil.busy(b) then 'gone' else b.status end)
  from tahalil.desks d join public.listings l on l.id = d.card_id where d.id = b.desk_id
$$;

create or replace function public.lb_mine(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select tahalil.mine(b) from tahalil.bookings b where b.code_hash = tahalil.hash(p_code)), jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

-- فتح رسالة واتساب: صار حجزاً. إن سقط الإمساك ولم يأخذه غيره يعود له
create or replace function public.lb_sent(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b tahalil.bookings; d tahalil.desks;
begin
  if not private.allow('tahalil', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select x.* into d from tahalil.desks x join tahalil.bookings y on y.desk_id = x.id where y.code_hash = tahalil.hash(p_code) for update of x;
  select * into b from tahalil.bookings where code_hash = tahalil.hash(p_code);
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if b.status = 'hold' then
    if not tahalil.room(d, b.day, b.at, b.mins, b.id) then
      return jsonb_build_object('ok', false, 'error', 'taken'); end if;
    update tahalil.bookings set status = 'new' where id = b.id returning * into b;
  end if;
  return tahalil.mine(b);
end $$;

create or replace function public.lb_cancel(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('tahalil', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from tahalil.bookings where code_hash = tahalil.hash(p_code);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── المخبر ─────────────────────────

create or replace function public.lb_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks;
begin
  d := tahalil.desk_of(p_token);
  return tahalil.state(d.id);
exception when sqlstate 'TL001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- من زر البطاقة: من ضغطه قد لا يكون صاحبها، فلا يُنشر ولا يُحجز شيء قبل موافقة الإدارة
create or replace function public.lb_ask(p_card bigint, p_token text default null, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; d tahalil.desks; c tahalil.config;
begin
  if not private.allow('tahalil', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from tahalil.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved' and category_id = any(c.cats);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into d from tahalil.desks where token_hash = tahalil.hash(p_token) and card_id = l.id;
  if found then return tahalil.state(d.id); end if;
  if exists (select 1 from tahalil.desks where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return tahalil.make(l.id, p_phone, 'draft');
end $$;

-- برابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. take: اللوحة على جهاز آخر، فتحها هنا يوقفها هناك
create or replace function public.lb_card(p_owner text, p_token text default null, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine tahalil.desks; cur tahalil.desks; md text; tok text; ph text;
begin
  if not private.allow('tahalil', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from tahalil.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from tahalil.desks where card_id = l.id and status = 'live';
  select * into mine from tahalil.desks where token_hash = tahalil.hash(p_token) and card_id = l.id;
  if cur.id is not null and cur.id = mine.id then return tahalil.state(cur.id); end if;
  md := case when cur.id is not null then 'take' when mine.id is not null then 'link' else 'new' end;
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', md, 'name', l.name, 'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if md = 'take' then
    tok := tahalil.new_token();
    update tahalil.desks set token_hash = tahalil.hash(tok) where id = cur.id;
    return tahalil.state(cur.id) || jsonb_build_object('token', tok);
  elsif md = 'link' then
    update tahalil.desks set status = 'live', sent_at = null where id = mine.id;
    return tahalil.touch(mine.id);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return tahalil.make(l.id, ph, 'live');
end $$;

create or replace function public.lb_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks;
begin
  d := tahalil.desk_of(p_token);
  if d.status = 'live' then return tahalil.state(d.id); end if;
  if exists (select 1 from tahalil.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not tahalil.ready(d) then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  update tahalil.desks set status = 'sent', sent_at = coalesce(sent_at, now()) where id = d.id;
  return tahalil.state(d.id);
exception when sqlstate 'TL001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.lb_set(p_token text, p_phone text, p_slot int, p_cap int, p_ahead int, p_home boolean, p_note text, p_paused boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks;
begin
  d := tahalil.desk_of(p_token);
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  update tahalil.desks set phone = p_phone, slot_min = p_slot, cap = p_cap, ahead = p_ahead, home = p_home, note = btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), paused = p_paused where id = d.id;
  return tahalil.touch(d.id);
exception when sqlstate 'TL001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

create or replace function public.lb_tests(p_token text, p_tests jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks;
begin
  d := tahalil.desk_of(p_token);
  update tahalil.desks set tests = tahalil.clean(p_tests) where id = d.id;
  return tahalil.touch(d.id);
exception when sqlstate 'TL001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- دوام الأسبوع كله دفعة واحدة. الحجوزات الموجودة تبقى
create or replace function public.lb_hours(p_token text, p_hours jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks; r record; h jsonb := '{}'::jsonb;
begin
  d := tahalil.desk_of(p_token);
  if jsonb_typeof(p_hours) is distinct from 'object' then return jsonb_build_object('ok', false, 'error', 'hours'); end if;
  for r in select * from jsonb_each(p_hours) loop
    if r.key !~ '^[0-6]$' then return jsonb_build_object('ok', false, 'error', 'hours'); end if;
    if tahalil.periods(r.value) <> '[]'::jsonb then h := h || jsonb_build_object(r.key, tahalil.periods(r.value)); end if;
  end loop;
  update tahalil.desks set hours = h where id = d.id;
  return tahalil.touch(d.id);
exception when sqlstate 'TL001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- يوم بعينه: [] عطلة، وفترات = دوام خاص، وnull = عودة إلى دوام الأسبوع
create or replace function public.lb_day(p_token text, p_day date, p_hours jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks;
begin
  d := tahalil.desk_of(p_token);
  if p_day is null or p_day not between tahalil.today() and tahalil.today() + 60 then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  delete from tahalil.days where desk_id = d.id and (day = p_day or day < tahalil.today());
  if p_hours is not null and p_hours <> 'null'::jsonb then insert into tahalil.days (desk_id, day, hours) values (d.id, p_day, tahalil.periods(p_hours)); end if;
  return tahalil.touch(d.id);
exception when sqlstate 'TL001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- وقت لا يستقبل فيه المخبر أحداً غير من حجز: يُغلق كله عن الموقع
create or replace function public.lb_own(p_token text, p_day date, p_at int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks;
begin
  d := tahalil.desk_of(p_token);
  if not exists (select 1 from tahalil.slots(d, p_day) s where s.at = p_at and s.free) or p_day not between tahalil.today() and tahalil.today() + 60 then
    return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  insert into tahalil.bookings (desk_id, day, at, mins, no, status) values (d.id, p_day, p_at, d.slot_min, 0, 'own');
  return tahalil.state(d.id);
exception when sqlstate 'TL001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- تأكيد حجز أو إلغاؤه. الملغى يبقى ليراه المريض، وما أغلقه المخبر بنفسه يُحذف
create or replace function public.lb_decide(p_token text, p_id bigint, p_ok boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks; n int;
begin
  d := tahalil.desk_of(p_token);
  delete from tahalil.bookings where id = p_id and desk_id = d.id and status = 'own' and not p_ok;
  get diagnostics n = row_count;
  if n = 0 then
    update tahalil.bookings set status = case when p_ok then 'ok' else 'no' end where id = p_id and desk_id = d.id and status in ('new', 'ok');
    if not found then return jsonb_build_object('ok', false, 'error', 'cancelled'); end if;
  end if;
  return tahalil.state(d.id);
exception when sqlstate 'TL001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.lb_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks; tok text := tahalil.new_token();
begin
  d := tahalil.desk_of(p_token);
  update tahalil.desks set token_hash = tahalil.hash(tok) where id = d.id;
  return tahalil.state(d.id) || jsonb_build_object('token', tok);
exception when sqlstate 'TL001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.lb_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks;
begin
  d := tahalil.desk_of(p_token);
  delete from tahalil.desks where id = d.id;
  perform tahalil.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'TL001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── الإدارة: دالة واحدة لكل برنامج، اسمها <البرنامج>_admin (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.tahalil_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from tahalil.desks where id = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from tahalil.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update tahalil.desks set status = 'live' where id = d.id;
    else update tahalil.desks set status = 'refused', sent_at = null where id = d.id; end if;
    perform tahalil.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from tahalil.desks where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform tahalil.publish();
  elsif p_act = 'power' then
    update tahalil.config set enabled = (p_arg->>'on')::boolean;
    perform tahalil.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from tahalil.config),
    'live', (select count(*) from tahalil.desks where status = 'live'),
    'card', (select jsonb_build_object('text', case when tahalil.ready(x) then case when x.paused then 'الطلبات متوقفة مؤقتاً' else 'يستقبل الطلبات' end else 'لم يُكتب الدوام بعد' end
        || '، وحجوزاته القادمة ' || (select count(*) from tahalil.bookings b where b.desk_id = x.id and b.day >= tahalil.today() and b.status in ('new', 'ok')), 'at', x.updated_at)
      from tahalil.desks x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', 'عدد التحاليل أو الصور ' || jsonb_array_length(x.tests) || '، وأيام الدوام ' || (select count(*) from jsonb_object_keys(x.hours)),
        'taken', exists (select 1 from tahalil.desks o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from tahalil.desks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'tahalil'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
      ('lb_view', 'lb_book', 'lb_mine', 'lb_sent', 'lb_cancel', 'lb_me', 'lb_ask', 'lb_card', 'lb_send', 'lb_set', 'lb_hours', 'lb_tests', 'lb_day', 'lb_own', 'lb_decide', 'lb_rotate', 'lb_delete') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.tahalil_admin(text, jsonb) from public, anon;
grant execute on function public.tahalil_admin(text, jsonb) to authenticated;

select tahalil.publish();
notify pgrst, 'reload schema';
