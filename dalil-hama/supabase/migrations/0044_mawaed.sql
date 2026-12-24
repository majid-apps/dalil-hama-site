-- دليل حماة — v1.37.0: «حجز المواعيد» (/mawaed/)، أول «برنامج مستقل» (القواعد في docs/PROGRAMS.md).
--
-- الفصل: كل ما يخص البرنامج في مخطط mawaed ودوال bk_* وmawaed_admin، وصفحته في public/mawaed/. صلته بالدليل سطر واحد
-- settings.prog_mawaed يكتبه mawaed.publish() وحده، ومنه يعرف الدليل والإدارة أي بطاقة لها زر وما نصه. حذف البرنامج كله:
-- ملف supabase/drop/mawaed.sql.
--
-- الفكرة: الطبيب يكتب أيام دوامه وساعاته ومدة الموعد، فتخرج منها مواعيد يختار المريض واحداً منها، والمحجوز يختفي عن غيره.
-- الخصوصية: لا يُحفظ عن المريض شيء (لا اسم ولا رقم ولا سبب): الوقت ورقم الحجز فقط، والباقي في رسالة واتساب من جواله إلى العيادة.
-- الأوقات دقائق من منتصف الليل بتوقيت دمشق، والأيام تواريخ دمشق.

create schema if not exists mawaed;
revoke all on schema mawaed from public;

create table if not exists mawaed.config (
  one       boolean primary key default true check (one),
  enabled   boolean not null default true,          -- مفتاح البرنامج كله (من الإدارة)
  max_desks int     not null default 3000,
  cats      bigint[] not null default '{2,3}',      -- تصنيفات يُعرض عليها: عيادات وأطباء، عيادات أسنان
  lead_min  int     not null default 30             -- لا يُحجز موعد يبدأ خلال هذه الدقائق
);
insert into mawaed.config default values on conflict do nothing;

create table if not exists mawaed.desks (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,                  -- رمز صفحة الحجز (عام)
  card_id    bigint not null references public.listings (id) on delete cascade,
  status     text not null default 'draft' check (status in ('draft', 'sent', 'refused', 'live')),  -- live وحدها تُحجز وتظهر على البطاقة
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  slot_min   int  not null default 20 check (slot_min in (10, 15, 20, 30, 45, 60)),
  ahead      int  not null default 14 check (ahead between 3 and 30),
  note       text not null default '' check (char_length(note) <= 160),
  paused     boolean not null default false,
  hours      jsonb not null default '{}'::jsonb,    -- {"0": [[600,840],[1020,1200]], …} الأحد 0 … السبت 6
  sent_at    timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists desks_live on mawaed.desks (card_id) where status = 'live';

-- يوم بعينه يخالف الأسبوع: [] عطلة، وغيرها دوام خاص
create table if not exists mawaed.days (
  desk_id int  not null references mawaed.desks (id) on delete cascade,
  day     date not null,
  hours   jsonb not null,
  primary key (desk_id, day)
);

create table if not exists mawaed.bookings (
  id         bigserial primary key,
  desk_id    int  not null references mawaed.desks (id) on delete cascade,
  day        date not null,
  at         int  not null check (at between 0 and 1439),
  mins       int  not null,
  no         int  not null,                          -- رقم الحجز في رسالة المريض: به يعرف الطبيب صاحب الموعد
  code_hash  text unique,                            -- رمز المريض لمتابعة موعده وإلغائه؛ فارغ لما أغلقه الطبيب بنفسه
  status     text not null check (status in ('hold', 'new', 'ok', 'no', 'own')),  -- no ألغاه الطبيب، وown حجزه الطبيب بنفسه
  created_at timestamptz not null default now()      -- hold: اختاره ولم يرسل الرسالة، ويسقط بعد 15 دقيقة
);
create index if not exists bookings_desk on mawaed.bookings (desk_id, day);

insert into private.rate_limits (kind, max_hits) values
  ('mawaed_new', 30),       -- لوحات جديدة في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('mawaed', 3000),         -- طلبات اللوحات والمتابعة في الساعة لكل عنوان
  ('mawaed_book', 60)       -- حجوزات في اليوم لكل عنوان (ومعه 8 لكل عيادة في اليوم)
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

create or replace function mawaed.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function mawaed.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

create or replace function mawaed.today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Damascus')::date $$;

create or replace function mawaed.minute()
returns int language sql stable as $$ select extract(hour from t)::int * 60 + extract(minute from t)::int from (select now() at time zone 'Asia/Damascus' t) x $$;

-- فترات يوم واحد مرتبة، أو خطأ hours: كل فترة [من، إلى] دقائق، حتى 4 فترات لا تتداخل
create or replace function mawaed.periods(p jsonb)
returns jsonb language plpgsql immutable as $$
declare r jsonb; e jsonb; last int := -1; out jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) > 4 then raise exception using message = 'hours', errcode = 'MW001'; end if;
  for e in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(e) <> 'array' or jsonb_array_length(e) <> 2 or e->>0 !~ '^[0-9]{1,4}$' or e->>1 !~ '^[0-9]{1,4}$' then
      raise exception using message = 'hours', errcode = 'MW001'; end if;
  end loop;
  for r in select x from jsonb_array_elements(p) x order by (x->>0)::int loop
    if (r->>0)::int < last or (r->>1)::int <= (r->>0)::int or (r->>1)::int > 1440 then raise exception using message = 'hours', errcode = 'MW001'; end if;
    last := (r->>1)::int;
    out := out || jsonb_build_array(jsonb_build_array((r->>0)::int, (r->>1)::int));
  end loop;
  return out;
end $$;

create or replace function mawaed.hours_of(d mawaed.desks, p_day date)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select x.hours from mawaed.days x where x.desk_id = d.id and x.day = p_day), d.hours->(extract(dow from p_day)::int::text), '[]'::jsonb)
$$;

-- هل الحجز يشغل وقته؟ (ما اختاره مريض ولم يرسل رسالته يسقط وحده)
create or replace function mawaed.busy(b mawaed.bookings)
returns boolean language sql stable as $$
  select b.status in ('new', 'ok', 'own') or (b.status = 'hold' and b.created_at > now() - interval '15 minutes')
$$;

-- كل مواعيد اليوم مع حالها: مشغول إن تداخل مع أي حجز، ولو تغيّرت مدة الموعد بعده
create or replace function mawaed.slots(d mawaed.desks, p_day date)
returns table (at int, free boolean) language sql stable security definer set search_path = public as $$
  select s, not exists (select 1 from mawaed.bookings b where b.desk_id = d.id and b.day = p_day and mawaed.busy(b) and b.at < s + d.slot_min and b.at + b.mins > s)
  from jsonb_array_elements(mawaed.hours_of(d, p_day)) h, generate_series((h->>0)::int, (h->>1)::int - d.slot_min, d.slot_min) s
$$;

-- ما يستطيع المريض حجزه الآن
create or replace function mawaed.open_at(d mawaed.desks, p_day date)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(s.at order by s.at), '[]'::jsonb) from mawaed.slots(d, p_day) s, mawaed.config c
  where s.free and p_day between mawaed.today() and mawaed.today() + d.ahead - 1 and (p_day > mawaed.today() or s.at >= mawaed.minute() + c.lead_min)
$$;

create or replace function mawaed.ready(d mawaed.desks)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from jsonb_each(d.hours) h where jsonb_array_length(h.value) > 0)
    or exists (select 1 from mawaed.days x where x.desk_id = d.id and x.day >= mawaed.today() and jsonb_array_length(x.hours) > 0)
$$;

create or replace function mawaed.desk_of(p_token text)
returns mawaed.desks language plpgsql security definer set search_path = public as $$
declare d mawaed.desks;
begin
  if not private.allow('mawaed', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'MW001'; end if;
  if not (select enabled from mawaed.config) then raise exception using message = 'off', errcode = 'MW001'; end if;
  select * into d from mawaed.desks where token_hash = mawaed.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'MW001'; end if;
  return d;
end $$;

-- لوحة الطبيب كاملة
create or replace function mawaed.state(p_desk int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'key', d.card_key, 'status', d.status, 'phone', d.phone, 'slot', d.slot_min,
    'ahead', d.ahead, 'note', d.note, 'paused', d.paused, 'hours', d.hours, 'ready', mawaed.ready(d), 'today', mawaed.today(), 'minute', mawaed.minute(),
    'days', (select jsonb_agg(jsonb_build_object('d', g::date, 'own', exists (select 1 from mawaed.days x where x.desk_id = d.id and x.day = g::date),
                'h', mawaed.hours_of(d, g::date), 's', (select coalesce(jsonb_agg(jsonb_build_array(s.at, s.free) order by s.at), '[]'::jsonb) from mawaed.slots(d, g::date) s)) order by g)
             from generate_series(mawaed.today(), mawaed.today() + d.ahead - 1, interval '1 day') g),
    'bookings', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'd', b.day, 'at', b.at, 'no', b.no, 'st', b.status) order by b.day, b.at), '[]'::jsonb)
             from mawaed.bookings b where b.desk_id = d.id and b.day >= mawaed.today() and b.status in ('new', 'ok', 'own')))
  from mawaed.desks d join public.listings l on l.id = d.card_id where d.id = p_desk
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md). لا يُكتب الصف إلا إن تغيّر
create or replace function mawaed.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_mawaed', jsonb_build_object('on', c.enabled, 'path', '/mawaed/', 'icon', 'clock', 'cats', to_jsonb(c.cats), 'title', 'حجز المواعيد',
      'open', 'احجز موعدك', 'mine', 'مواعيد عيادتي', 'ask', 'استقبل حجوزات المواعيد', 'askNote', 'لصاحب العيادة: تحدد أوقاتك، ويختار المريض موعداً منها.',
      'invite', 'صار بإمكان مرضاكم حجز موعد من بطاقتكم في دليل حماة. تحددون أيام دوامكم وساعاته، ويختار المريض موعداً منها، وتصلكم رسالته على واتساب.',
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb)
                 from mawaed.desks d where d.status = 'live' and not d.paused and mawaed.ready(d)) else '{}'::jsonb end), true
    from mawaed.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function mawaed.touch(p_desk int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update mawaed.desks set updated_at = now() where id = p_desk;
  perform mawaed.publish();
  return mawaed.state(p_desk);
end $$;

create or replace function mawaed.make(p_card bigint, p_phone text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := mawaed.new_token(); c mawaed.config; v_id int;
begin
  if not private.allow('mawaed_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from mawaed.config for update;
  -- لوحة لم تُنشر ولم يُكتب فيها دوام خلال شهر لا تحجز مكاناً
  delete from mawaed.desks d where d.status = 'draft' and d.updated_at < now() - interval '30 days' and not mawaed.ready(d);
  if (select count(*) from mawaed.desks) >= c.max_desks then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into mawaed.desks (token_hash, card_key, card_id, phone, status) values (mawaed.hash(tok), mawaed.new_token(), p_card, p_phone, p_status) returning id into v_id;
  return mawaed.touch(v_id) || jsonb_build_object('token', tok);
end $$;

-- ───────────────────────── المريض ─────────────────────────

create or replace function public.bk_view(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
      jsonb_build_object('ok', true, 'name', l.name, 'address', l.address, 'card', l.id, 'phone', d.phone, 'note', d.note, 'slot', d.slot_min,
        'live', d.status = 'live', 'paused', d.paused, 'today', mawaed.today(),
        'days', case when d.paused then '[]'::jsonb else (select coalesce(jsonb_agg(jsonb_build_object('d', g::date, 't', mawaed.open_at(d, g::date)) order by g), '[]'::jsonb)
                 from generate_series(mawaed.today(), mawaed.today() + d.ahead - 1, interval '1 day') g where jsonb_array_length(mawaed.hours_of(d, g::date)) > 0) end) end
    from mawaed.desks d join public.listings l on l.id = d.card_id, mawaed.config c where d.card_key = p_key and l.status = 'approved'),
    jsonb_build_object('ok', false, 'error', 'gone'))
$$;

-- يمسك الموعد 15 دقيقة. لا يصير حجزاً حتى يضغط المريض «أرسل على واتساب» (bk_sent)
create or replace function public.bk_book(p_key text, p_day date, p_at int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks; code text := mawaed.new_token(); n int; b mawaed.bookings;
begin
  if not (select enabled from mawaed.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select x.* into d from mawaed.desks x join public.listings l on l.id = x.card_id and l.status = 'approved' where x.card_key = p_key for update of x;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if d.status <> 'live' then return jsonb_build_object('ok', false, 'error', 'not_yet'); end if;
  if d.paused then return jsonb_build_object('ok', false, 'error', 'paused'); end if;
  if p_at is null or p_day is null or not mawaed.open_at(d, p_day) @> to_jsonb(p_at) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if not private.allow('mawaed_book', 60, interval '1 day') or not private.allow('mawaed_book_' || d.id, 8, interval '1 day') then
    return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from mawaed.bookings x where x.desk_id = d.id and (x.day < mawaed.today() - 30 or (x.status = 'hold' and x.created_at < now() - interval '1 day'));
  loop
    n := 1000 + floor(random() * 9000)::int;
    exit when not exists (select 1 from mawaed.bookings x where x.desk_id = d.id and x.no = n);
  end loop;
  insert into mawaed.bookings (desk_id, day, at, mins, no, code_hash, status) values (d.id, p_day, p_at, d.slot_min, n, mawaed.hash(code), 'hold') returning * into b;
  return jsonb_build_object('ok', true, 'code', code, 'no', b.no, 'd', b.day, 'at', b.at);
end $$;

create or replace function mawaed.mine(b mawaed.bookings)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'no', b.no, 'd', b.day, 'at', b.at, 'name', l.name, 'key', d.card_key, 'phone', d.phone, 'address', l.address,
    'st', case when b.status = 'hold' and not mawaed.busy(b) then 'gone' else b.status end)
  from mawaed.desks d join public.listings l on l.id = d.card_id where d.id = b.desk_id
$$;

create or replace function public.bk_mine(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select mawaed.mine(b) from mawaed.bookings b where b.code_hash = mawaed.hash(p_code)), jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

-- فتح رسالة واتساب: صار حجزاً. إن سقط الإمساك ولم يأخذه غيره يعود له
create or replace function public.bk_sent(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b mawaed.bookings; d mawaed.desks;
begin
  if not private.allow('mawaed', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select x.* into d from mawaed.desks x join mawaed.bookings y on y.desk_id = x.id where y.code_hash = mawaed.hash(p_code) for update of x;
  select * into b from mawaed.bookings where code_hash = mawaed.hash(p_code);
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if b.status = 'hold' then
    if exists (select 1 from mawaed.bookings o where o.desk_id = d.id and o.id <> b.id and o.day = b.day and mawaed.busy(o) and o.at < b.at + b.mins and o.at + o.mins > b.at) then
      return jsonb_build_object('ok', false, 'error', 'taken'); end if;
    update mawaed.bookings set status = 'new' where id = b.id returning * into b;
  end if;
  return mawaed.mine(b);
end $$;

create or replace function public.bk_cancel(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('mawaed', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from mawaed.bookings where code_hash = mawaed.hash(p_code);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── الطبيب ─────────────────────────

create or replace function public.bk_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks;
begin
  d := mawaed.desk_of(p_token);
  return mawaed.state(d.id);
exception when sqlstate 'MW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- من زر البطاقة: من ضغطه قد لا يكون صاحبها، فلا يُنشر ولا يُحجز شيء قبل موافقة الإدارة
create or replace function public.bk_ask(p_card bigint, p_token text default null, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; d mawaed.desks; c mawaed.config;
begin
  if not private.allow('mawaed', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from mawaed.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved' and category_id = any(c.cats);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into d from mawaed.desks where token_hash = mawaed.hash(p_token) and card_id = l.id;
  if found then return mawaed.state(d.id); end if;
  if exists (select 1 from mawaed.desks where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return mawaed.make(l.id, p_phone, 'draft');
end $$;

-- برابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. take: اللوحة على جهاز آخر، فتحها هنا يوقفها هناك
create or replace function public.bk_card(p_owner text, p_token text default null, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine mawaed.desks; cur mawaed.desks; md text; tok text; ph text;
begin
  if not private.allow('mawaed', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from mawaed.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from mawaed.desks where card_id = l.id and status = 'live';
  select * into mine from mawaed.desks where token_hash = mawaed.hash(p_token) and card_id = l.id;
  if cur.id is not null and cur.id = mine.id then return mawaed.state(cur.id); end if;
  md := case when cur.id is not null then 'take' when mine.id is not null then 'link' else 'new' end;
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', md, 'name', l.name, 'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if md = 'take' then
    tok := mawaed.new_token();
    update mawaed.desks set token_hash = mawaed.hash(tok) where id = cur.id;
    return mawaed.state(cur.id) || jsonb_build_object('token', tok);
  elsif md = 'link' then
    update mawaed.desks set status = 'live', sent_at = null where id = mine.id;
    return mawaed.touch(mine.id);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return mawaed.make(l.id, ph, 'live');
end $$;

create or replace function public.bk_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks;
begin
  d := mawaed.desk_of(p_token);
  if d.status = 'live' then return mawaed.state(d.id); end if;
  if exists (select 1 from mawaed.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not mawaed.ready(d) then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  update mawaed.desks set status = 'sent', sent_at = coalesce(sent_at, now()) where id = d.id;
  return mawaed.state(d.id);
exception when sqlstate 'MW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.bk_set(p_token text, p_phone text, p_slot int, p_ahead int, p_note text, p_paused boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks;
begin
  d := mawaed.desk_of(p_token);
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  update mawaed.desks set phone = p_phone, slot_min = p_slot, ahead = p_ahead, note = btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), paused = p_paused where id = d.id;
  return mawaed.touch(d.id);
exception when sqlstate 'MW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- دوام الأسبوع كله دفعة واحدة. الحجوزات الموجودة تبقى
create or replace function public.bk_hours(p_token text, p_hours jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks; r record; h jsonb := '{}'::jsonb;
begin
  d := mawaed.desk_of(p_token);
  if jsonb_typeof(p_hours) is distinct from 'object' then return jsonb_build_object('ok', false, 'error', 'hours'); end if;
  for r in select * from jsonb_each(p_hours) loop
    if r.key !~ '^[0-6]$' then return jsonb_build_object('ok', false, 'error', 'hours'); end if;
    if mawaed.periods(r.value) <> '[]'::jsonb then h := h || jsonb_build_object(r.key, mawaed.periods(r.value)); end if;
  end loop;
  update mawaed.desks set hours = h where id = d.id;
  return mawaed.touch(d.id);
exception when sqlstate 'MW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- يوم بعينه: [] عطلة، وفترات = دوام خاص، وnull = عودة إلى دوام الأسبوع
create or replace function public.bk_day(p_token text, p_day date, p_hours jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks;
begin
  d := mawaed.desk_of(p_token);
  if p_day is null or p_day not between mawaed.today() and mawaed.today() + 60 then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  delete from mawaed.days where desk_id = d.id and (day = p_day or day < mawaed.today());
  if p_hours is not null and p_hours <> 'null'::jsonb then insert into mawaed.days (desk_id, day, hours) values (d.id, p_day, mawaed.periods(p_hours)); end if;
  return mawaed.touch(d.id);
exception when sqlstate 'MW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- موعد أخذه مريض بالهاتف أو في العيادة: يغلقه الطبيب عن الموقع
create or replace function public.bk_own(p_token text, p_day date, p_at int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks;
begin
  d := mawaed.desk_of(p_token);
  if not exists (select 1 from mawaed.slots(d, p_day) s where s.at = p_at and s.free) or p_day not between mawaed.today() and mawaed.today() + 60 then
    return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  insert into mawaed.bookings (desk_id, day, at, mins, no, status) values (d.id, p_day, p_at, d.slot_min, 0, 'own');
  return mawaed.state(d.id);
exception when sqlstate 'MW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- تأكيد حجز أو إلغاؤه. الملغى يبقى ليراه المريض، وما أغلقه الطبيب بنفسه يُحذف
create or replace function public.bk_decide(p_token text, p_id bigint, p_ok boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks; n int;
begin
  d := mawaed.desk_of(p_token);
  delete from mawaed.bookings where id = p_id and desk_id = d.id and status = 'own' and not p_ok;
  get diagnostics n = row_count;
  if n = 0 then
    update mawaed.bookings set status = case when p_ok then 'ok' else 'no' end where id = p_id and desk_id = d.id and status in ('new', 'ok');
    if not found then return jsonb_build_object('ok', false, 'error', 'cancelled'); end if;
  end if;
  return mawaed.state(d.id);
exception when sqlstate 'MW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.bk_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks; tok text := mawaed.new_token();
begin
  d := mawaed.desk_of(p_token);
  update mawaed.desks set token_hash = mawaed.hash(tok) where id = d.id;
  return mawaed.state(d.id) || jsonb_build_object('token', tok);
exception when sqlstate 'MW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.bk_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks;
begin
  d := mawaed.desk_of(p_token);
  delete from mawaed.desks where id = d.id;
  perform mawaed.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'MW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── الإدارة: دالة واحدة لكل برنامج، اسمها <البرنامج>_admin (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.mawaed_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from mawaed.desks where id = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from mawaed.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update mawaed.desks set status = 'live' where id = d.id;
    else update mawaed.desks set status = 'refused', sent_at = null where id = d.id; end if;
    perform mawaed.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from mawaed.desks where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform mawaed.publish();
  elsif p_act = 'power' then
    update mawaed.config set enabled = (p_arg->>'on')::boolean;
    perform mawaed.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from mawaed.config),
    'live', (select count(*) from mawaed.desks where status = 'live'),
    'card', (select jsonb_build_object('text', case when mawaed.ready(x) then case when x.paused then 'الحجز متوقف مؤقتاً' else 'الحجز يعمل' end else 'لم يُكتب الدوام بعد' end
        || '، وحجوزاته القادمة ' || (select count(*) from mawaed.bookings b where b.desk_id = x.id and b.day >= mawaed.today() and b.status in ('new', 'ok')), 'at', x.updated_at)
      from mawaed.desks x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', 'مدة الموعد ' || x.slot_min || ' دقيقة، وأيام الدوام ' || (select count(*) from jsonb_object_keys(x.hours)),
        'taken', exists (select 1 from mawaed.desks o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from mawaed.desks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'mawaed'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
      ('bk_view', 'bk_book', 'bk_mine', 'bk_sent', 'bk_cancel', 'bk_me', 'bk_ask', 'bk_card', 'bk_send', 'bk_set', 'bk_hours', 'bk_day', 'bk_own', 'bk_decide', 'bk_rotate', 'bk_delete') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.mawaed_admin(text, jsonb) from public, anon;
grant execute on function public.mawaed_admin(text, jsonb) to authenticated;

select mawaed.publish();
notify pgrst, 'reload schema';
