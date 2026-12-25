-- دليل حماة — v1.41.0: «دورك» (/dorak/)، برنامج مستقل لحجز الدور عند الحلاقة والتجميل والمحامين والمحاسبين والمراكز الطبية ومغاسل السيارات (القواعد في docs/PROGRAMS.md).
--
-- الفصل: كل ما يخصه في مخطط dorak ودوال dr_* وdorak_admin، وصفحته في public/dorak/. لا يعتمد على برنامج المواعيد ولا يمسّه
-- (التشابه بينهما نسخ مقصود). صلته بالدليل سطر settings.prog_dorak يكتبه dorak.publish() وحده. الحذف: supabase/drop/dorak.sql.
--
-- الفكرة: لكل خدمة مدتها، ولكل من يعمل في المحل دوره. يختار الزبون خدماته ومن يريد، فتظهر الأوقات التي تتسع لها، ويرسل الحجز على واتساب.
-- الخصوصية: الخدمة المطلوبة وموضوع الاستشارة واسم الزبون ورقمه وعنوانه لا تصل إلى الخادم أبداً: اليوم والوقت والمدة وعند من، ورقم الحجز فقط.

create schema if not exists dorak;
revoke all on schema dorak from public;

create table if not exists dorak.config (
  one       boolean primary key default true check (one),
  enabled   boolean not null default true,          -- مفتاح البرنامج كله (من الإدارة)
  max_desks int     not null default 3000,
  cats      bigint[] not null default '{21,33,98,102}',  -- تصنيفات يُعرض عليها: تجميل وحلاقة، محامون، محاسبون، مراكز طبية
  names     jsonb   not null default '{"22": ["مغسل", "غسيل", "wash"]}',  -- ومن تصنيف «صيانة سيارات» ما في اسمه إحدى هذه الكلمات فقط
  lead_min  int     not null default 30             -- لا يُحجز موعد يبدأ خلال هذه الدقائق
);
insert into dorak.config default values on conflict do nothing;

create table if not exists dorak.desks (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,                  -- رمز صفحة الحجز (عام)
  card_id    bigint not null references public.listings (id) on delete cascade,
  status     text not null default 'draft' check (status in ('draft', 'sent', 'refused', 'live')),  -- live وحدها تُحجز وتظهر على البطاقة
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  slot_min   int  not null default 30 check (slot_min in (10, 15, 20, 30, 45, 60)),  -- الأوقات المعروضة كل كم دقيقة، ومدة ما لا خدمة له
  staff      jsonb not null default '[{"i": 1, "n": "", "o": []}]'::jsonb,  -- من يعمل: i رقم ثابت، وn الاسم (قد يفرغ)، وo أيام غيابه. عددهم = كم زبوناً في الوقت نفسه
  ahead      int  not null default 14 check (ahead between 3 and 90),
  away       boolean not null default false,        -- يخدم خارج المحل (منزل الزبون، أو بالهاتف للمحامي)
  services   jsonb not null default '[]'::jsonb,    -- [{"n": الاسم, "p": السعر بالليرة أو null, "m": المدة بالدقائق, "a": تأخذ اليوم كله}]
  note       text not null default '' check (char_length(note) <= 160),
  paused     boolean not null default false,
  hours      jsonb not null default '{}'::jsonb,    -- {"0": [[600,840],[1020,1200]], …} الأحد 0 … السبت 6
  sent_at    timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists desks_live on dorak.desks (card_id) where status = 'live';

-- يوم بعينه يخالف الأسبوع: [] عطلة، وغيرها دوام خاص
create table if not exists dorak.days (
  desk_id int  not null references dorak.desks (id) on delete cascade,
  day     date not null,
  hours   jsonb not null,
  primary key (desk_id, day)
);

create table if not exists dorak.bookings (
  id         bigserial primary key,
  desk_id    int  not null references dorak.desks (id) on delete cascade,
  day        date not null,
  at         int  not null check (at between 0 and 1439),
  mins       int  not null check (mins between 5 and 1440),
  who        int,                                    -- رقم من يعمل (staff.i)؛ فارغ = المحل كله
  no         int  not null,                          -- رقم الحجز في رسالة الزبون: به يعرف صاحب العمل صاحب الموعد
  code_hash  text unique,                            -- رمز الزبون لمتابعة موعده وإلغائه؛ فارغ لما أغلقه صاحب العمل بنفسه
  status     text not null check (status in ('hold', 'new', 'ok', 'no', 'own')),  -- no ألغاه صاحب العمل، وown وقت أغلقه بنفسه
  created_at timestamptz not null default now()      -- hold: اختاره ولم يرسل الرسالة، ويسقط بعد 15 دقيقة
);
create index if not exists bookings_desk on dorak.bookings (desk_id, day);

insert into private.rate_limits (kind, max_hits) values
  ('dorak_new', 30),       -- لوحات جديدة في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('dorak', 3000),         -- طلبات اللوحات والمتابعة في الساعة لكل عنوان
  ('dorak_book', 60)       -- حجوزات في اليوم لكل عنوان (ومعه 12 لكل محل في اليوم)
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

create or replace function dorak.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function dorak.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

create or replace function dorak.today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Damascus')::date $$;

create or replace function dorak.minute()
returns int language sql stable as $$ select extract(hour from t)::int * 60 + extract(minute from t)::int from (select now() at time zone 'Asia/Damascus' t) x $$;

-- فترات يوم واحد مرتبة، أو خطأ hours: كل فترة [من، إلى] دقائق، حتى 4 فترات لا تتداخل
create or replace function dorak.periods(p jsonb)
returns jsonb language plpgsql immutable as $$
declare r jsonb; e jsonb; last int := -1; out jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) > 4 then raise exception using message = 'hours', errcode = 'DR001'; end if;
  for e in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(e) <> 'array' or jsonb_array_length(e) <> 2 or e->>0 !~ '^[0-9]{1,4}$' or e->>1 !~ '^[0-9]{1,4}$' then
      raise exception using message = 'hours', errcode = 'DR001'; end if;
  end loop;
  for r in select x from jsonb_array_elements(p) x order by (x->>0)::int loop
    if (r->>0)::int < last or (r->>1)::int <= (r->>0)::int or (r->>1)::int > 1440 then raise exception using message = 'hours', errcode = 'DR001'; end if;
    last := (r->>1)::int;
    out := out || jsonb_build_array(jsonb_build_array((r->>0)::int, (r->>1)::int));
  end loop;
  return out;
end $$;

create or replace function dorak.hours_of(d dorak.desks, p_day date)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select x.hours from dorak.days x where x.desk_id = d.id and x.day = p_day), d.hours->(extract(dow from p_day)::int::text), '[]'::jsonb)
$$;

-- هل الحجز يشغل وقته؟ (ما اختاره زبون ولم يرسل رسالته يسقط وحده)
create or replace function dorak.busy(b dorak.bookings)
returns boolean language sql stable as $$
  select b.status in ('new', 'ok', 'own') or (b.status = 'hold' and b.created_at > now() - interval '15 minutes')
$$;

-- حجز قائم يتداخل مع هذا الوقت عند هذا الشخص (أو أُغلق فيه المحل كله). p_not: حجز لا يُحسب
create or replace function dorak.clash(d dorak.desks, p_day date, p_at int, p_mins int, p_who int, p_not bigint default 0)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from dorak.bookings b where b.desk_id = d.id and b.day = p_day and b.id <> p_not and dorak.busy(b)
    and (b.who is null or b.who = p_who) and b.at < p_at + p_mins and b.at + b.mins > p_at)
$$;

-- من يستطيع أخذ هذا الوقت؟ المطلوب نفسه، أو أقلهم حجوزات في ذلك اليوم. فارغ = لا أحد
create or replace function dorak.seat(d dorak.desks, p_day date, p_at int, p_mins int, p_who int)
returns int language sql stable security definer set search_path = public as $$
  select (s->>'i')::int from jsonb_array_elements(d.staff) s
  where (p_who is null or (s->>'i')::int = p_who) and not s->'o' @> to_jsonb(extract(dow from p_day)::int) and not dorak.clash(d, p_day, p_at, p_mins, (s->>'i')::int)
  order by (select count(*) from dorak.bookings b where b.desk_id = d.id and b.day = p_day and b.who = (s->>'i')::int and dorak.busy(b)), (s->>'i')::int limit 1
$$;

-- هل هذا وقت بداية معروض، وتنتهي المدة قبل نهاية الفترة نفسها؟
create or replace function dorak.fits(d dorak.desks, p_day date, p_at int, p_mins int)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from jsonb_array_elements(dorak.hours_of(d, p_day)) h
    where p_at >= (h->>0)::int and p_at + p_mins <= (h->>1)::int and (p_at - (h->>0)::int) % d.slot_min = 0)
$$;

create or replace function dorak.ready(d dorak.desks)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from jsonb_each(d.hours) h where jsonb_array_length(h.value) > 0)
    or exists (select 1 from dorak.days x where x.desk_id = d.id and x.day >= dorak.today() and jsonb_array_length(x.hours) > 0)
$$;

create or replace function dorak.desk_of(p_token text)
returns dorak.desks language plpgsql security definer set search_path = public as $$
declare d dorak.desks;
begin
  if not private.allow('dorak', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'DR001'; end if;
  if not (select enabled from dorak.config) then raise exception using message = 'off', errcode = 'DR001'; end if;
  select * into d from dorak.desks where token_hash = dorak.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'DR001'; end if;
  return d;
end $$;

-- نوع العمل: تتغيّر به الكلمات والقائمة الجاهزة فقط
create or replace function dorak.kind(p_cat bigint)
returns text language sql immutable as $$ select case when p_cat in (33, 98) then 'law' when p_cat = 102 then 'clinic' when p_cat = 22 then 'wash' else 'salon' end $$;

-- هل يُعرض البرنامج على هذه البطاقة؟
create or replace function dorak.suits(p_cat bigint, p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_cat = any(c.cats) or exists (select 1 from jsonb_array_elements_text(coalesce(c.names->p_cat::text, '[]'::jsonb)) w where position(w in lower(p_name)) > 0) from dorak.config c
$$;

-- قائمة الخدمات نظيفة، أو خطأ services: اسم لا يتكرر، وسعر موجب أو فارغ، ومدة 5–600 دقيقة
create or replace function dorak.clean(p jsonb)
returns jsonb language plpgsql immutable as $$
declare e jsonb; nm text; seen text[] := '{}'; out jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) > 100 then raise exception using message = 'services', errcode = 'DR001'; end if;
  for e in select * from jsonb_array_elements(p) loop
    nm := btrim(regexp_replace(coalesce(e->>'n', ''), '\s+', ' ', 'g'));
    if jsonb_typeof(e) <> 'object' or char_length(nm) not between 2 and 80 or coalesce(e->>'p', '1') !~ '^[1-9][0-9]{0,8}$' or coalesce(e->>'m', '') !~ '^[1-9][0-9]{0,2}$'
      or coalesce(e->>'a', 'false') not in ('true', 'false') then raise exception using message = 'services', errcode = 'DR001'; end if;
    if (e->>'m')::int not between 5 and 600 then raise exception using message = 'services', errcode = 'DR001'; end if;
    continue when nm = any(seen);
    seen := seen || nm;
    out := out || jsonb_build_array(jsonb_build_object('n', nm, 'p', (e->>'p')::int, 'm', (e->>'m')::int, 'a', coalesce(e->>'a', 'false')::boolean));
  end loop;
  return out;
end $$;

-- من يعمل، نظيفاً: 1–8، واسم لا يتكرر، وأيام غياب أقل من سبعة. الجديد (بلا i) يأخذ رقماً لم يُستعمل، فلا يرث حجوزات غيره
create or replace function dorak.crew(d dorak.desks, p jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e jsonb; nm text; id int; offs jsonb; top int; ids int[] := '{}'; seen text[] := '{}'; out jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) not between 1 and 8 then raise exception using message = 'staff', errcode = 'DR001'; end if;
  select greatest((select max((s->>'i')::int) from jsonb_array_elements(d.staff) s), (select coalesce(max(b.who), 0) from dorak.bookings b where b.desk_id = d.id)) into top;
  for e in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(e) <> 'object' then raise exception using message = 'staff', errcode = 'DR001'; end if;
    nm := btrim(regexp_replace(coalesce(e->>'n', ''), '\s+', ' ', 'g'));
    if char_length(nm) > 40 or (nm <> '' and nm = any(seen)) or jsonb_typeof(coalesce(e->'o', '[]'::jsonb)) <> 'array' then raise exception using message = 'staff', errcode = 'DR001'; end if;
    if exists (select 1 from jsonb_array_elements_text(coalesce(e->'o', '[]'::jsonb)) x where x is null or x !~ '^[0-6]$') then raise exception using message = 'staff', errcode = 'DR001'; end if;
    select coalesce(jsonb_agg(distinct x::int), '[]'::jsonb) into offs from jsonb_array_elements_text(coalesce(e->'o', '[]'::jsonb)) x;
    if jsonb_array_length(offs) > 6 then raise exception using message = 'staff', errcode = 'DR001'; end if;
    if e->>'i' is null then top := top + 1; id := top;
    else
      select (s->>'i')::int into id from jsonb_array_elements(d.staff) s where s->>'i' = e->>'i';
      if id is null or id = any(ids) then raise exception using message = 'staff', errcode = 'DR001'; end if;
    end if;
    ids := ids || id; seen := seen || nm;
    out := out || jsonb_build_array(jsonb_build_object('i', id, 'n', nm, 'o', offs));
  end loop;
  -- من له حجوزات قادمة لا يُحذف حتى تُلغى
  if exists (select 1 from dorak.bookings b where b.desk_id = d.id and b.day >= dorak.today() and b.who is not null and b.status <> 'own' and dorak.busy(b) and b.who <> all(ids)) then
    raise exception using message = 'staff_busy', errcode = 'DR001'; end if;
  return out;
end $$;

-- لوحة صاحب العمل كاملة
create or replace function dorak.state(p_desk int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'kind', dorak.kind(l.category_id), 'key', d.card_key, 'status', d.status, 'phone', d.phone, 'slot', d.slot_min,
    'ahead', d.ahead, 'staff', d.staff, 'away', d.away, 'services', d.services, 'note', d.note, 'paused', d.paused, 'hours', d.hours, 'ready', dorak.ready(d), 'today', dorak.today(), 'minute', dorak.minute(),
    'days', (select jsonb_agg(jsonb_build_object('d', g::date, 'own', exists (select 1 from dorak.days x where x.desk_id = d.id and x.day = g::date), 'h', dorak.hours_of(d, g::date)) order by g)
             from generate_series(dorak.today(), dorak.today() + d.ahead - 1, interval '1 day') g),
    'bookings', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'd', b.day, 'at', b.at, 'm', b.mins, 'who', b.who, 'no', b.no, 'st', b.status) order by b.day, b.at, b.id), '[]'::jsonb)
             from dorak.bookings b where b.desk_id = d.id and b.day >= dorak.today() and dorak.busy(b)))
  from dorak.desks d join public.listings l on l.id = d.card_id where d.id = p_desk
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md). لا يُكتب الصف إلا إن تغيّر
create or replace function dorak.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_dorak', jsonb_build_object('on', c.enabled, 'path', '/dorak/', 'icon', 'clock', 'cats', to_jsonb(c.cats), 'names', c.names, 'title', 'دورك',
      'open', 'احجز دورك', 'mine', 'حجوزاتي', 'ask', 'استقبل الحجوزات من بطاقتك', 'askNote', 'لصاحب العمل: تحدد خدماتك ودوامك، ويختار الزبون وقتاً يناسبك.',
      'invite', 'صار بإمكان زبائنكم حجز دورهم من بطاقتكم في دليل حماة. تحددون خدماتكم ودوامكم مرة واحدة، ويختار الزبون الوقت المناسب، وتصلكم رسالته على واتساب.',
      'opens', (select coalesce(jsonb_object_agg(d.card_id::text, case dorak.kind(l.category_id) when 'law' then 'احجز موعد استشارة' when 'clinic' then 'احجز موعداً' else 'احجز موعد غسيل' end), '{}'::jsonb)
                 from dorak.desks d join public.listings l on l.id = d.card_id where c.enabled and d.status = 'live' and dorak.kind(l.category_id) <> 'salon'),
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb)
                 from dorak.desks d where d.status = 'live' and not d.paused and dorak.ready(d)) else '{}'::jsonb end), true
    from dorak.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function dorak.touch(p_desk int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update dorak.desks set updated_at = now() where id = p_desk;
  perform dorak.publish();
  return dorak.state(p_desk);
end $$;

create or replace function dorak.make(p_card bigint, p_phone text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := dorak.new_token(); c dorak.config; v_id int;
begin
  if not private.allow('dorak_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from dorak.config for update;
  -- لوحة لم تُنشر ولم يُكتب فيها دوام خلال شهر لا تحجز مكاناً
  delete from dorak.desks d where d.status = 'draft' and d.updated_at < now() - interval '30 days' and not dorak.ready(d);
  if (select count(*) from dorak.desks) >= c.max_desks then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into dorak.desks (token_hash, card_key, card_id, phone, status) values (dorak.hash(tok), dorak.new_token(), p_card, p_phone, p_status) returning id into v_id;
  return dorak.touch(v_id) || jsonb_build_object('token', tok);
end $$;

-- ───────────────────────── الزبون ─────────────────────────

-- الأوقات المشغولة تصل الواجهة بلا أصحابها، فتحسب ما يتسع للخدمات المختارة دون طلب جديد مع كل اختيار. الخادم يفحصها من جديد عند الحجز
create or replace function public.dr_view(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
      jsonb_build_object('ok', true, 'name', l.name, 'kind', dorak.kind(l.category_id), 'address', l.address, 'card', l.id, 'phone', d.phone, 'note', d.note, 'slot', d.slot_min, 'away', d.away, 'services', d.services, 'staff', d.staff,
        'live', d.status = 'live', 'paused', d.paused, 'today', dorak.today(), 'from', dorak.minute() + c.lead_min,
        'days', case when d.paused then '[]'::jsonb else (select coalesce(jsonb_agg(jsonb_build_object('d', g::date, 'h', dorak.hours_of(d, g::date),
                   'b', (select coalesce(jsonb_agg(jsonb_build_array(b.who, b.at, b.mins)), '[]'::jsonb) from dorak.bookings b where b.desk_id = d.id and b.day = g::date and dorak.busy(b))) order by g), '[]'::jsonb)
                 from generate_series(dorak.today(), dorak.today() + d.ahead - 1, interval '1 day') g where jsonb_array_length(dorak.hours_of(d, g::date)) > 0) end) end
    from dorak.desks d join public.listings l on l.id = d.card_id, dorak.config c where d.card_key = p_key and l.status = 'approved'),
    jsonb_build_object('ok', false, 'error', 'gone'))
$$;

-- يمسك الموعد 15 دقيقة. لا يصير حجزاً حتى يضغط الزبون «أرسل على واتساب» (dr_sent).
-- p_mins مجموع مدد ما اختاره، وp_who فارغ = أي واحد، وp_full = اليوم كله (عروس مثلاً)
create or replace function public.dr_book(p_key text, p_day date, p_at int, p_mins int default null, p_who int default null, p_full boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks; code text := dorak.new_token(); n int; b dorak.bookings; h jsonb; v_at int := p_at; v_mins int; v_who int; low int;
begin
  if not (select enabled from dorak.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select x.* into d from dorak.desks x join public.listings l on l.id = x.card_id and l.status = 'approved' where x.card_key = p_key for update of x;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if d.status <> 'live' then return jsonb_build_object('ok', false, 'error', 'not_yet'); end if;
  if d.paused then return jsonb_build_object('ok', false, 'error', 'paused'); end if;
  if p_day is null or p_day not between dorak.today() and dorak.today() + d.ahead - 1 then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if coalesce(p_full, false) then
    h := dorak.hours_of(d, p_day);
    if jsonb_array_length(h) = 0 or not exists (select 1 from jsonb_array_elements(d.services) s where (s->>'a')::boolean) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
    v_at := (h->0->>0)::int; v_mins := (h->-1->>1)::int - v_at;
  else
    -- لا أقصر من أقصر خدمة، فلا يُحجز وقت لا يكفي لشيء
    select least(d.slot_min, min((s->>'m')::int)) into low from jsonb_array_elements(d.services) s;
    v_mins := coalesce(p_mins, d.slot_min);
    if v_at is null or v_mins < coalesce(low, d.slot_min) or v_mins > 1440 or not dorak.fits(d, p_day, v_at, v_mins) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  end if;
  if p_day = dorak.today() and v_at < dorak.minute() + (select lead_min from dorak.config) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  v_who := dorak.seat(d, p_day, v_at, v_mins, p_who);
  if v_who is null then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if not private.allow('dorak_book', 60, interval '1 day') or not private.allow('dorak_book_' || d.id, 12, interval '1 day') then
    return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from dorak.bookings x where x.desk_id = d.id and (x.day < dorak.today() - 30 or (x.status = 'hold' and x.created_at < now() - interval '1 day'));
  loop
    n := 1000 + floor(random() * 9000)::int;
    exit when not exists (select 1 from dorak.bookings x where x.desk_id = d.id and x.no = n);
  end loop;
  insert into dorak.bookings (desk_id, day, at, mins, who, no, code_hash, status) values (d.id, p_day, v_at, v_mins, v_who, n, dorak.hash(code), 'hold') returning * into b;
  return dorak.mine(b) || jsonb_build_object('code', code);
end $$;

create or replace function dorak.mine(b dorak.bookings)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'no', b.no, 'd', b.day, 'at', b.at, 'm', b.mins, 'name', l.name, 'kind', dorak.kind(l.category_id), 'key', d.card_key, 'phone', d.phone, 'address', l.address,
    'with', coalesce((select s->>'n' from jsonb_array_elements(d.staff) s where (s->>'i')::int = b.who), ''),
    'st', case when b.status = 'hold' and not dorak.busy(b) then 'gone' else b.status end)
  from dorak.desks d join public.listings l on l.id = d.card_id where d.id = b.desk_id
$$;

create or replace function public.dr_mine(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select dorak.mine(b) from dorak.bookings b where b.code_hash = dorak.hash(p_code)), jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

-- فتح رسالة واتساب: صار حجزاً. إن سقط الإمساك ولم يأخذه غيره يعود له
create or replace function public.dr_sent(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b dorak.bookings; d dorak.desks;
begin
  if not private.allow('dorak', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select x.* into d from dorak.desks x join dorak.bookings y on y.desk_id = x.id where y.code_hash = dorak.hash(p_code) for update of x;
  select * into b from dorak.bookings where code_hash = dorak.hash(p_code);
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if b.status = 'hold' then
    if dorak.clash(d, b.day, b.at, b.mins, b.who, b.id) then
      return jsonb_build_object('ok', false, 'error', 'taken'); end if;
    update dorak.bookings set status = 'new' where id = b.id returning * into b;
  end if;
  return dorak.mine(b);
end $$;

create or replace function public.dr_cancel(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('dorak', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from dorak.bookings where code_hash = dorak.hash(p_code);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── صاحب العمل ─────────────────────────

create or replace function public.dr_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks;
begin
  d := dorak.desk_of(p_token);
  return dorak.state(d.id);
exception when sqlstate 'DR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- من زر البطاقة: من ضغطه قد لا يكون صاحبها، فلا يُنشر ولا يُحجز شيء قبل موافقة الإدارة
create or replace function public.dr_ask(p_card bigint, p_token text default null, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; d dorak.desks; c dorak.config;
begin
  if not private.allow('dorak', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from dorak.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved' and dorak.suits(category_id, name);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into d from dorak.desks where token_hash = dorak.hash(p_token) and card_id = l.id;
  if found then return dorak.state(d.id); end if;
  if exists (select 1 from dorak.desks where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return dorak.make(l.id, p_phone, 'draft');
end $$;

-- برابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. take: اللوحة على جهاز آخر، فتحها هنا يوقفها هناك
create or replace function public.dr_card(p_owner text, p_token text default null, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine dorak.desks; cur dorak.desks; md text; tok text; ph text;
begin
  if not private.allow('dorak', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from dorak.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from dorak.desks where card_id = l.id and status = 'live';
  select * into mine from dorak.desks where token_hash = dorak.hash(p_token) and card_id = l.id;
  if cur.id is not null and cur.id = mine.id then return dorak.state(cur.id); end if;
  md := case when cur.id is not null then 'take' when mine.id is not null then 'link' else 'new' end;
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', md, 'name', l.name, 'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if md = 'take' then
    tok := dorak.new_token();
    update dorak.desks set token_hash = dorak.hash(tok) where id = cur.id;
    return dorak.state(cur.id) || jsonb_build_object('token', tok);
  elsif md = 'link' then
    update dorak.desks set status = 'live', sent_at = null where id = mine.id;
    return dorak.touch(mine.id);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return dorak.make(l.id, ph, 'live');
end $$;

create or replace function public.dr_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks;
begin
  d := dorak.desk_of(p_token);
  if d.status = 'live' then return dorak.state(d.id); end if;
  if exists (select 1 from dorak.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not dorak.ready(d) then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  update dorak.desks set status = 'sent', sent_at = coalesce(sent_at, now()) where id = d.id;
  return dorak.state(d.id);
exception when sqlstate 'DR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.dr_set(p_token text, p_phone text, p_slot int, p_ahead int, p_away boolean, p_note text, p_paused boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks;
begin
  d := dorak.desk_of(p_token);
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  update dorak.desks set phone = p_phone, slot_min = p_slot, ahead = p_ahead, away = p_away, note = btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), paused = p_paused where id = d.id;
  return dorak.touch(d.id);
exception when sqlstate 'DR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

create or replace function public.dr_services(p_token text, p_services jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks;
begin
  d := dorak.desk_of(p_token);
  update dorak.desks set services = dorak.clean(p_services) where id = d.id;
  return dorak.touch(d.id);
exception when sqlstate 'DR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.dr_staff(p_token text, p_staff jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks;
begin
  d := dorak.desk_of(p_token);
  update dorak.desks set staff = dorak.crew(d, p_staff) where id = d.id;
  return dorak.touch(d.id);
exception when sqlstate 'DR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- دوام الأسبوع كله دفعة واحدة. الحجوزات الموجودة تبقى
create or replace function public.dr_hours(p_token text, p_hours jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks; r record; h jsonb := '{}'::jsonb;
begin
  d := dorak.desk_of(p_token);
  if jsonb_typeof(p_hours) is distinct from 'object' then return jsonb_build_object('ok', false, 'error', 'hours'); end if;
  for r in select * from jsonb_each(p_hours) loop
    if r.key !~ '^[0-6]$' then return jsonb_build_object('ok', false, 'error', 'hours'); end if;
    if dorak.periods(r.value) <> '[]'::jsonb then h := h || jsonb_build_object(r.key, dorak.periods(r.value)); end if;
  end loop;
  update dorak.desks set hours = h where id = d.id;
  return dorak.touch(d.id);
exception when sqlstate 'DR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- يوم بعينه: [] عطلة، وفترات = دوام خاص، وnull = عودة إلى دوام الأسبوع
create or replace function public.dr_day(p_token text, p_day date, p_hours jsonb default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks;
begin
  d := dorak.desk_of(p_token);
  if p_day is null or p_day not between dorak.today() and dorak.today() + 90 then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  delete from dorak.days where desk_id = d.id and (day = p_day or day < dorak.today());
  if p_hours is not null and p_hours <> 'null'::jsonb then insert into dorak.days (desk_id, day, hours) values (d.id, p_day, dorak.periods(p_hours)); end if;
  return dorak.touch(d.id);
exception when sqlstate 'DR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- زبون حجز بالهاتف، أو استراحة: يُغلق الوقت عند واحد، أو في المحل كله (p_who فارغ). الحجوزات القائمة تبقى
create or replace function public.dr_own(p_token text, p_day date, p_at int, p_mins int, p_who int default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks;
begin
  d := dorak.desk_of(p_token);
  if p_day is null or p_at is null or p_mins is null or p_day not between dorak.today() and dorak.today() + 90 or p_at not between 0 and 1439 or p_mins not between 5 and 1440 - p_at then
    return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  if p_who is not null and not exists (select 1 from jsonb_array_elements(d.staff) s where (s->>'i')::int = p_who) then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  if dorak.seat(d, p_day, p_at, p_mins, p_who) is null and (p_who is not null or not exists (select 1 from jsonb_array_elements(d.staff) s where not dorak.clash(d, p_day, p_at, 1, (s->>'i')::int))) then
    return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  insert into dorak.bookings (desk_id, day, at, mins, who, no, status) values (d.id, p_day, p_at, p_mins, p_who, 0, 'own');
  return dorak.state(d.id);
exception when sqlstate 'DR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- تأكيد حجز أو إلغاؤه. الملغى يبقى ليراه الزبون، وما أغلقه صاحب العمل بنفسه يُحذف
create or replace function public.dr_decide(p_token text, p_id bigint, p_ok boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks; n int;
begin
  d := dorak.desk_of(p_token);
  delete from dorak.bookings where id = p_id and desk_id = d.id and status = 'own' and not p_ok;
  get diagnostics n = row_count;
  if n = 0 then
    update dorak.bookings set status = case when p_ok then 'ok' else 'no' end where id = p_id and desk_id = d.id and status in ('new', 'ok');
    if not found then return jsonb_build_object('ok', false, 'error', 'cancelled'); end if;
  end if;
  return dorak.state(d.id);
exception when sqlstate 'DR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.dr_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks; tok text := dorak.new_token();
begin
  d := dorak.desk_of(p_token);
  update dorak.desks set token_hash = dorak.hash(tok) where id = d.id;
  return dorak.state(d.id) || jsonb_build_object('token', tok);
exception when sqlstate 'DR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.dr_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks;
begin
  d := dorak.desk_of(p_token);
  delete from dorak.desks where id = d.id;
  perform dorak.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'DR001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── الإدارة: دالة واحدة لكل برنامج، اسمها <البرنامج>_admin (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.dorak_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from dorak.desks where id = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from dorak.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update dorak.desks set status = 'live' where id = d.id;
    else update dorak.desks set status = 'refused', sent_at = null where id = d.id; end if;
    perform dorak.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from dorak.desks where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform dorak.publish();
  elsif p_act = 'power' then
    update dorak.config set enabled = (p_arg->>'on')::boolean;
    perform dorak.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from dorak.config),
    'live', (select count(*) from dorak.desks where status = 'live'),
    'card', (select jsonb_build_object('text', case when dorak.ready(x) then case when x.paused then 'الحجز متوقف مؤقتاً' else 'يستقبل الحجوزات' end else 'لم يُكتب الدوام بعد' end
        || '، وحجوزاته القادمة ' || (select count(*) from dorak.bookings b where b.desk_id = x.id and b.day >= dorak.today() and b.status in ('new', 'ok')), 'at', x.updated_at)
      from dorak.desks x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', 'عدد الخدمات ' || jsonb_array_length(x.services) || '، وأيام الدوام ' || (select count(*) from jsonb_object_keys(x.hours)),
        'taken', exists (select 1 from dorak.desks o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from dorak.desks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'dorak'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
      ('dr_view', 'dr_book', 'dr_mine', 'dr_sent', 'dr_cancel', 'dr_me', 'dr_ask', 'dr_card', 'dr_send', 'dr_set', 'dr_hours', 'dr_services', 'dr_staff', 'dr_day', 'dr_own', 'dr_decide', 'dr_rotate', 'dr_delete') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.dorak_admin(text, jsonb) from public, anon;
grant execute on function public.dorak_admin(text, jsonb) to authenticated;

select dorak.publish();
notify pgrst, 'reload schema';
