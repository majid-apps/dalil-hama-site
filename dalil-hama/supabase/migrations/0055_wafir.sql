-- دليل حماة — v1.49.0: «متوفر الآن» (/wafir/)، برنامج مستقل لمحطات الوقود ومعتمدي الغاز (القواعد في docs/PROGRAMS.md).
--
-- الفصل: كل ما يخصه في مخطط wafir ودوال wf_* وwafir_admin، وصفحته في public/wafir/. لا يعتمد على برنامج آخر ولا يمسّه (التشابه نسخ مقصود).
-- صلته بالدليل سطر settings.prog_wafir يكتبه wafir.publish() وحده. الحذف: supabase/drop/wafir.sql.
--
-- الفكرة: صاحب المحطة يضغط «متوفر» أو «قليل» أو «نفد» لكل مادة، فيرى الناس في صفحة واحدة أين توجد قبل أن يذهبوا.
-- لكل مادة وقت خبرها: بعد fresh_hours يصير «غير مؤكد» ولا يُعرض متوفراً. الازدحام خبره ساعتان.
-- تغيير الحال لا يمسّ settings، فلا يُعاد تنزيل شيء على أجهزة الزوار.
-- الحجز (طلب مجيد 25/12، وخصوصاً الغاز): صاحب المحطة يفتح حجز كمية ليوم («50 أسطوانة غداً»)، فيحجز الزبون حصته ويستلمها برقم الحجز، ولا يتجاوز المحجوز الكمية.
-- الخصوصية: اسم الزبون ورقمه وعنوانه لا تصل إلى الخادم أبداً (في رسالة واتساب)، ولا موقع الزائر.

create schema if not exists wafir;
revoke all on schema wafir from public;

create table if not exists wafir.config (
  one         boolean primary key default true check (one),
  enabled     boolean not null default true,       -- مفتاح البرنامج كله (من الإدارة)
  max_desks   int     not null default 1000,
  cats        bigint[] not null default '{24,111}',  -- محطات وقود، مركز ومعتمد غاز
  names       jsonb   not null default '{}',
  fresh_hours int     not null default 12 check (fresh_hours between 1 and 72)
);
insert into wafir.config default values on conflict do nothing;

create table if not exists wafir.desks (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,                  -- رمز صفحة البطاقة (عام)
  card_id    bigint not null references public.listings (id) on update cascade on delete cascade,
  status     text not null default 'sent' check (status in ('sent', 'refused', 'live')),  -- live وحدها تظهر
  phone      text not null check (phone ~ '^09[0-9]{8}$'),  -- لتتأكد منه الإدارة، ولا يراه الزوار
  kind       text not null check (kind in ('fuel', 'gas')),
  items      text[] not null check (cardinality(items) between 1 and 7 and items <@ array['petrol', 'octane', 'diesel', 'kero', 'lpg', 'home', 'ind']),
  state      jsonb not null default '{}',           -- {المادة: {s: yes|low|no, at: ثوانٍ}}
  crowd      int check (crowd between 0 and 2),     -- 0 بلا انتظار، 1 قصير، 2 ازدحام
  crowd_at   timestamptz,
  next_day   date,                                  -- الوصول المتوقع
  next_part  text not null default '' check (next_part in ('', 'am', 'pm')),
  note       text not null default '' check (char_length(note) <= 120),
  paused     boolean not null default false,
  sent_at    timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists desks_live on wafir.desks (card_id) where status = 'live';

-- كمية مفتوحة للحجز في يوم. لكل مادة واحدة مفتوحة على الأكثر
create table if not exists wafir.rounds (
  id         serial primary key,
  desk_id    int  not null references wafir.desks (id) on delete cascade,
  item       text not null,
  total      int  not null check (total between 1 and 100000),
  per        int  not null check (per between 1 and 1000),   -- أكثر ما يحجزه الواحد
  price      bigint check (price between 1 and 9999999999),  -- سعر الوحدة بالليرة، أو فارغ
  day        date not null,                                  -- يوم الاستلام
  hours      text not null default '' check (char_length(hours) <= 60),
  deliver    boolean not null default false,                 -- يوصلها هو
  open       boolean not null default true,
  created_at timestamptz not null default now(),
  check (per <= total)
);
create unique index if not exists rounds_open on wafir.rounds (desk_id, item) where open;

create table if not exists wafir.bookings (
  id         bigserial primary key,
  round_id   int  not null references wafir.rounds (id) on delete cascade,
  qty        int  not null check (qty between 1 and 1000),
  no         int  not null,                          -- رقم الحجز: به يستلم الزبون
  code_hash  text not null unique,                   -- رمز الزبون لمتابعة حجزه
  status     text not null default 'hold' check (status in ('hold', 'new', 'done', 'no')),  -- hold يسقط بعد ربع ساعة إن لم يرسل رسالته
  at         timestamptz not null default now()
);
create index if not exists bookings_round on wafir.bookings (round_id);

insert into private.rate_limits (kind, max_hits) values
  ('wafir_new', 30),      -- لوحات جديدة في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('wafir', 3000),        -- طلبات اللوحات في الساعة لكل عنوان
  ('wafir_book', 300)     -- حجوزات في اليوم لكل عنوان
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

create or replace function wafir.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function wafir.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

create or replace function wafir.tidy(p_text text)
returns text language sql immutable as $$ select btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')) $$;

create or replace function wafir.today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Damascus')::date $$;

-- النوع من البطاقة؛ وصاحبها يبدّله
create or replace function wafir.kind(p_cat bigint)
returns text language sql immutable as $$ select case when p_cat = 111 then 'gas' else 'fuel' end $$;

create or replace function wafir.word(p_item text)
returns text language sql immutable as $$
  select case p_item when 'petrol' then 'بنزين' when 'octane' then 'أوكتان 95' when 'diesel' then 'مازوت' when 'kero' then 'كاز' when 'lpg' then 'غاز سيارات' when 'home' then 'غاز منزلي' when 'ind' then 'غاز صناعي' end
$$;

create or replace function wafir.fits(p_cat bigint, p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_cat = any(c.cats) or exists (select 1 from jsonb_array_elements_text(coalesce(c.names->p_cat::text, '[]'::jsonb)) w where position(w in lower(p_name)) > 0) from wafir.config c
$$;

create or replace function wafir.desk_of(p_token text)
returns wafir.desks language plpgsql security definer set search_path = public as $$
declare d wafir.desks;
begin
  if not private.allow('wafir', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'WF001'; end if;
  if not (select enabled from wafir.config) then raise exception using message = 'off', errcode = 'WF001'; end if;
  select * into d from wafir.desks where token_hash = wafir.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'WF001'; end if;
  return d;
end $$;

-- المحجوز من كمية. p_not: حجز لا يُحسب
create or replace function wafir.taken(p_round int, p_not bigint default 0)
returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum(b.qty), 0)::int from wafir.bookings b where b.round_id = p_round and b.id <> p_not
    and (b.status in ('new', 'done') or (b.status = 'hold' and b.at > now() - interval '15 minutes'))
$$;

-- ما يراه الناس من لوحة. a: عمر الخبر بالثواني، فلا يؤثر خطأ ساعة الجوال. ok: ما زال خبراً جديداً
create or replace function wafir.face(d wafir.desks)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('kind', d.kind, 'items', to_jsonb(d.items), 'note', d.note, 'fresh', c.fresh_hours * 3600,
    'st', (select coalesce(jsonb_object_agg(i, jsonb_build_object('s', d.state->i->>'s', 'a', greatest(0, extract(epoch from now())::bigint - (d.state->i->>'at')::bigint))), '{}'::jsonb) from unnest(d.items) i where d.state ? i),
    'crowd', case when d.crowd_at > now() - interval '2 hours' then d.crowd end,
    'day', case when d.next_day >= wafir.today() then d.next_day end, 'part', case when d.next_day >= wafir.today() then d.next_part else '' end,
    'rounds', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'item', r.item, 'left', greatest(0, r.total - wafir.taken(r.id)), 'per', r.per, 'price', r.price, 'day', r.day, 'hours', r.hours, 'deliver', r.deliver) order by r.id), '[]'::jsonb)
      from wafir.rounds r where r.desk_id = d.id and r.open and r.day >= wafir.today()))
  from wafir.config c
$$;

create or replace function wafir.state(p_desk int)
returns jsonb language sql stable security definer set search_path = public as $$
  select wafir.face(d) || jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'key', d.card_key, 'status', d.status, 'phone', d.phone, 'paused', d.paused, 'today', wafir.today(),
    'mine', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'item', r.item, 'total', r.total, 'taken', wafir.taken(r.id), 'per', r.per, 'price', r.price, 'day', r.day, 'hours', r.hours, 'deliver', r.deliver, 'open', r.open,
        'list', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'no', b.no, 'q', b.qty, 'st', b.status) order by b.id), '[]'::jsonb) from wafir.bookings b where b.round_id = r.id and b.status in ('new', 'done'))) order by r.day, r.id), '[]'::jsonb)
      from wafir.rounds r where r.desk_id = d.id and r.day >= wafir.today() and (r.open or exists (select 1 from wafir.bookings b where b.round_id = r.id and b.status in ('new', 'done')))))
  from wafir.desks d join public.listings l on l.id = d.card_id where d.id = p_desk
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md). لا يُكتب الصف إلا إن تغيّر
create or replace function wafir.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_wafir', jsonb_build_object('on', c.enabled, 'path', '/wafir/', 'icon', 'check', 'cats', to_jsonb(c.cats), 'names', c.names, 'title', 'متوفر الآن',
      'open', 'ما المتوفر الآن؟', 'mine', 'حدّث المتوفر عندي', 'ask', 'أخبر الناس بما هو متوفر عندك', 'askNote', 'لصاحب المحطة أو معتمد الغاز: تضغط «متوفر» أو «نفد»، فيعرف الناس قبل أن يأتوا، ويحجزون حصتهم إن فتحت الحجز.',
      'invite', 'صار بإمكان الناس معرفة ما هو متوفر عندكم الآن من بطاقتكم في دليل حماة. تحدّثونه بضغطة واحدة من الجوال.',
      'opens', (select coalesce(jsonb_object_agg(d.card_id::text, case d.kind when 'gas' then 'الغاز: هل هو متوفر؟ واحجز' else 'ما الوقود المتوفر الآن؟' end), '{}'::jsonb) from wafir.desks d where c.enabled and d.status = 'live'),
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb) from wafir.desks d where d.status = 'live' and not d.paused) else '{}'::jsonb end), true
    from wafir.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function wafir.touch(p_desk int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update wafir.desks set updated_at = now() where id = p_desk;
  perform wafir.publish();
  return wafir.state(p_desk);
end $$;

create or replace function wafir.make(p_card bigint, p_phone text, p_kind text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := wafir.new_token(); c wafir.config; v_id int;
begin
  if not private.allow('wafir_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from wafir.config for update;
  delete from wafir.desks d where d.status = 'refused' and d.updated_at < now() - interval '90 days';
  if (select count(*) from wafir.desks) >= c.max_desks then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into wafir.desks (token_hash, card_key, card_id, kind, items, phone, status, sent_at)
    select wafir.hash(tok), wafir.new_token(), l.id, k.k, case k.k when 'gas' then array['home'] else array['petrol', 'diesel'] end, p_phone, p_status, now()
    from public.listings l, lateral (select coalesce(nullif(p_kind, ''), wafir.kind(l.category_id)) k) k where l.id = p_card returning id into v_id;
  return wafir.touch(v_id) || jsonb_build_object('token', tok);
exception when check_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- ───────────────────────── الناس ─────────────────────────

-- كل المحطات المشتركة وحالها. p_key: لوحة تُضاف ولو لم تُنشر بعد (معاينة صاحبها)
create or replace function public.wf_list(p_key text default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
    jsonb_build_object('ok', true, 'today', wafir.today(), 'list', (select coalesce(jsonb_agg(wafir.face(d) || jsonb_build_object('key', d.card_key, 'card', l.id, 'name', l.name, 'area', l.area, 'address', l.address,
        'tel', (select x from unnest(l.phones) x limit 1), 'lat', l.lat, 'lng', l.lng, 'map', l.map_url, 'live', d.status = 'live', 'paused', d.paused) order by d.id), '[]'::jsonb)
      from wafir.desks d join public.listings l on l.id = d.card_id
      where l.status = 'approved' and ((d.status = 'live' and not d.paused) or d.card_key = p_key))) end
  from wafir.config c
$$;

create or replace function wafir.mine(b wafir.bookings)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'no', b.no, 'qty', b.qty, 'item', r.item, 'price', r.price, 'day', r.day, 'hours', r.hours, 'deliver', r.deliver, 'name', l.name, 'card', l.id, 'key', d.card_key, 'phone', d.phone,
    'st', case when b.status = 'hold' and b.at < now() - interval '15 minutes' then 'gone' when b.status = 'new' and r.day < wafir.today() then 'past' else b.status end)
  from wafir.rounds r join wafir.desks d on d.id = r.desk_id join public.listings l on l.id = d.card_id where r.id = b.round_id
$$;

-- يمسك الحصة ربع ساعة حتى يرسل الزبون رسالته (wf_sent). قفل اللوحة يمنع أن يأخذ اثنان آخر أسطوانة
create or replace function public.wf_book(p_key text, p_round int, p_qty int default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks; r wafir.rounds; b wafir.bookings; code text := wafir.new_token(); n int; k int;
begin
  if not (select enabled from wafir.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select x.* into d from wafir.desks x join public.listings l on l.id = x.card_id and l.status = 'approved' where x.card_key = p_key for update of x;
  if not found or d.status <> 'live' or d.paused then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into r from wafir.rounds where id = p_round and desk_id = d.id and open and day >= wafir.today();
  if not found then return jsonb_build_object('ok', false, 'error', 'shut'); end if;
  if coalesce(p_qty, 0) not between 1 and r.per then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  n := r.total - wafir.taken(r.id);
  if n < p_qty then return jsonb_build_object('ok', false, 'error', 'full', 'left', greatest(n, 0)); end if;
  if not private.allow('wafir_book', 300, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  loop
    k := 10000 + floor(random() * 90000)::int;
    exit when not exists (select 1 from wafir.bookings x join wafir.rounds y on y.id = x.round_id where y.desk_id = d.id and x.no = k);
  end loop;
  -- ما مضى يومه منذ شهر يُحذف
  delete from wafir.rounds where desk_id = d.id and day < wafir.today() - 30;
  insert into wafir.bookings (round_id, qty, no, code_hash) values (r.id, p_qty, k, wafir.hash(code)) returning * into b;
  return wafir.mine(b) || jsonb_build_object('code', code);
end $$;

-- أرسل رسالته: يثبت الحجز. إن مضت ربع ساعة يثبت فقط إن بقيت كمية
create or replace function public.wf_sent(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks; b wafir.bookings; r wafir.rounds;
begin
  select x.* into d from wafir.desks x join wafir.rounds y on y.desk_id = x.id join wafir.bookings z on z.round_id = y.id where z.code_hash = wafir.hash(p_code) for update of x;
  select * into b from wafir.bookings where code_hash = wafir.hash(p_code);
  if d.id is null or b.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if b.status = 'hold' then
    select * into r from wafir.rounds where id = b.round_id;
    if r.day < wafir.today() or (b.at < now() - interval '15 minutes' and (not r.open or r.total - wafir.taken(r.id, b.id) < b.qty)) then return jsonb_build_object('ok', false, 'error', 'full'); end if;
    update wafir.bookings set status = 'new', at = now() where id = b.id returning * into b;
  end if;
  return wafir.mine(b);
end $$;

create or replace function public.wf_mine(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select wafir.mine(b) from wafir.bookings b where b.code_hash = wafir.hash(p_code)), jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

create or replace function public.wf_cancel(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  delete from wafir.bookings where code_hash = wafir.hash(p_code) and status in ('hold', 'new');
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── صاحب المحطة ─────────────────────────

create or replace function public.wf_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks;
begin
  d := wafir.desk_of(p_token);
  return wafir.state(d.id);
exception when sqlstate 'WF001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- من زر البطاقة: من ضغطه قد لا يكون صاحبها، فلا يظهر شيء ولا يُحجز قبل موافقة الإدارة
create or replace function public.wf_ask(p_card bigint, p_token text default null, p_phone text default '', p_kind text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; d wafir.desks; c wafir.config;
begin
  if not private.allow('wafir', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from wafir.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved' and wafir.fits(category_id, name);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into d from wafir.desks where token_hash = wafir.hash(p_token) and card_id = l.id;
  if found then return wafir.state(d.id); end if;
  if exists (select 1 from wafir.desks where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name, 'kind', wafir.kind(l.category_id)); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return wafir.make(l.id, p_phone, p_kind, 'sent');
end $$;

-- برابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. take: اللوحة على جهاز آخر، فتحها هنا يوقفها هناك
create or replace function public.wf_card(p_owner text, p_token text default null, p_phone text default '', p_kind text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine wafir.desks; cur wafir.desks; md text; tok text; ph text;
begin
  if not private.allow('wafir', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from wafir.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from wafir.desks where card_id = l.id and status = 'live';
  select * into mine from wafir.desks where token_hash = wafir.hash(p_token) and card_id = l.id;
  if cur.id is not null and cur.id = mine.id then return wafir.state(cur.id); end if;
  md := case when cur.id is not null then 'take' when mine.id is not null then 'link' else 'new' end;
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', md, 'name', l.name, 'kind', coalesce(cur.kind, mine.kind, wafir.kind(l.category_id)), 'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if md = 'take' then
    tok := wafir.new_token();
    update wafir.desks set token_hash = wafir.hash(tok) where id = cur.id;
    return wafir.state(cur.id) || jsonb_build_object('token', tok);
  elsif md = 'link' then
    update wafir.desks set status = 'live' where id = mine.id;
    return wafir.touch(mine.id);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return wafir.make(l.id, ph, p_kind, 'live');
end $$;

-- إعادة الطلب بعد الرفض
create or replace function public.wf_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks;
begin
  d := wafir.desk_of(p_token);
  if d.status in ('live', 'sent') then return wafir.state(d.id); end if;
  if exists (select 1 from wafir.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  update wafir.desks set status = 'sent', sent_at = now() where id = d.id;
  return wafir.touch(d.id);
exception when sqlstate 'WF001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- الإعدادات: {phone, kind, items, paused}. مادة أزالها وأعادها لا يعود خبرها القديم
create or replace function public.wf_set(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks; v text[];
begin
  d := wafir.desk_of(p_token);
  if coalesce(p->>'phone', '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  if jsonb_typeof(p->'items') is distinct from 'array' then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  select array_agg(i order by array_position(array['petrol', 'octane', 'diesel', 'kero', 'lpg', 'home', 'ind'], i)) into v from (select distinct jsonb_array_elements_text(p->'items') i) x;
  if v is null then return jsonb_build_object('ok', false, 'error', 'items'); end if;
  if exists (select 1 from wafir.rounds r where r.desk_id = d.id and r.open and r.day >= wafir.today() and r.item <> all(v)) then return jsonb_build_object('ok', false, 'error', 'item_busy'); end if;
  update wafir.desks set phone = p->>'phone', kind = p->>'kind', items = v, paused = (p->>'paused')::boolean,
    state = (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(state) where key = any(v)) where id = d.id;
  return wafir.touch(d.id);
exception when sqlstate 'WF001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation or invalid_text_representation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- الخبر. يُغيَّر المذكور وحده: {st: {المادة: yes|low|no}} | {same: true} كل المواد كما هي الآن | {crowd: 0|1|2|null} | {day, part, note} الوصول المتوقع والملاحظة معاً
create or replace function public.wf_say(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks; t bigint := extract(epoch from now())::bigint; k text; v text;
begin
  d := wafir.desk_of(p_token);
  if jsonb_typeof(p) is distinct from 'object' then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  if p ? 'st' then
    if jsonb_typeof(p->'st') <> 'object' then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
    for k, v in select * from jsonb_each_text(p->'st') loop
      if k <> all(d.items) or coalesce(v, '') not in ('yes', 'low', 'no') then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
      d.state := d.state || jsonb_build_object(k, jsonb_build_object('s', v, 'at', t));
      -- وصلت المادة: لم يعد «الوصول المتوقع» صحيحاً
      if v = 'yes' and d.next_day <= wafir.today() then d.next_day := null; d.next_part := ''; end if;
    end loop;
  end if;
  if p->>'same' = 'true' then
    select coalesce(jsonb_object_agg(key, value || jsonb_build_object('at', t)), '{}'::jsonb) into d.state from jsonb_each(d.state);
  end if;
  if p ? 'crowd' then d.crowd := (p->>'crowd')::int; d.crowd_at := case when d.crowd is null then null else now() end; end if;
  if p ? 'day' then
    d.next_day := nullif(p->>'day', '')::date; d.next_part := case when d.next_day is null then '' else coalesce(p->>'part', '') end; d.note := wafir.tidy(p->>'note');
    if d.next_day not between wafir.today() and wafir.today() + 30 then return jsonb_build_object('ok', false, 'error', 'day'); end if;
  end if;
  update wafir.desks set state = d.state, crowd = d.crowd, crowd_at = d.crowd_at, next_day = d.next_day, next_part = d.next_part, note = d.note, updated_at = now() where id = d.id;
  return wafir.state(d.id);
exception when sqlstate 'WF001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- يفتح حجز مادة أو يعدّل المفتوح لها: {item, total, per, price, day, hours, deliver}. السعر واليوم لا يتغيران على من حجز
create or replace function public.wf_open(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks; r wafir.rounds; v_day date;
begin
  d := wafir.desk_of(p_token);
  if coalesce(p->>'item', '') <> all(d.items) or coalesce(p->>'total', '') !~ '^[0-9]{1,6}$' or coalesce(p->>'per', '') !~ '^[0-9]{1,4}$' then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  v_day := (p->>'day')::date;
  if v_day is null or v_day not between wafir.today() and wafir.today() + 30 then return jsonb_build_object('ok', false, 'error', 'day'); end if;
  -- كمية مضى يومها ولم تُغلق
  update wafir.rounds set open = false where desk_id = d.id and open and day < wafir.today();
  select * into r from wafir.rounds where desk_id = d.id and item = p->>'item' and open;
  if found then
    if (p->>'total')::int < wafir.taken(r.id) then return jsonb_build_object('ok', false, 'error', 'less'); end if;
    if wafir.taken(r.id) > 0 and (v_day <> r.day or (p->>'price')::bigint is distinct from r.price) then return jsonb_build_object('ok', false, 'error', 'fixed'); end if;
    update wafir.rounds set total = (p->>'total')::int, per = (p->>'per')::int, price = (p->>'price')::bigint, day = v_day, hours = wafir.tidy(p->>'hours'), deliver = coalesce((p->>'deliver')::boolean, false) where id = r.id;
  else
    insert into wafir.rounds (desk_id, item, total, per, price, day, hours, deliver)
      values (d.id, p->>'item', (p->>'total')::int, (p->>'per')::int, (p->>'price')::bigint, v_day, wafir.tidy(p->>'hours'), coalesce((p->>'deliver')::boolean, false));
  end if;
  return wafir.state(d.id);
exception when sqlstate 'WF001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation or invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- يوقف الحجز الجديد، وما حُجز يبقى لأصحابه
create or replace function public.wf_shut(p_token text, p_round int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks;
begin
  d := wafir.desk_of(p_token);
  update wafir.rounds set open = false where id = p_round and desk_id = d.id;
  return wafir.state(d.id);
exception when sqlstate 'WF001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- done: استلم | new: لم يستلم (تراجع) | no: ألغاه صاحب المحطة فتعود حصته
create or replace function public.wf_act(p_token text, p_id bigint, p_do text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks;
begin
  d := wafir.desk_of(p_token);
  update wafir.bookings b set status = p_do, at = now() from wafir.rounds r where b.id = p_id and r.id = b.round_id and r.desk_id = d.id and b.status in ('new', 'done') and p_do in ('new', 'done', 'no');
  if not found then return jsonb_build_object('ok', false, 'error', 'no_booking'); end if;
  return wafir.state(d.id);
exception when sqlstate 'WF001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.wf_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks; tok text := wafir.new_token();
begin
  d := wafir.desk_of(p_token);
  update wafir.desks set token_hash = wafir.hash(tok) where id = d.id;
  return wafir.state(d.id) || jsonb_build_object('token', tok);
exception when sqlstate 'WF001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.wf_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks;
begin
  d := wafir.desk_of(p_token);
  delete from wafir.desks where id = d.id;
  perform wafir.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'WF001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── الإدارة (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.wafir_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d wafir.desks;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from wafir.desks where id = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from wafir.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update wafir.desks set status = 'live' where id = d.id;
    else update wafir.desks set status = 'refused', updated_at = now() where id = d.id; end if;
    perform wafir.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from wafir.desks where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform wafir.publish();
  elsif p_act = 'power' then
    update wafir.config set enabled = (p_arg->>'on')::boolean;
    perform wafir.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from wafir.config),
    'live', (select count(*) from wafir.desks where status = 'live'),
    'card', (select jsonb_build_object('text', case when x.paused then 'متوقف مؤقتاً' when x.state = '{}'::jsonb then 'لم يكتب صاحبها أي خبر بعد' else 'آخر خبر: '
        || (select string_agg(wafir.word(e.key) || case e.value->>'s' when 'yes' then ' متوفر' when 'low' then ' قليل' else ' نفد' end, '، ') from jsonb_each(x.state) e) end, 'at', x.updated_at)
      from wafir.desks x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', case x.kind when 'gas' then 'معتمد غاز' else 'محطة وقود' end || ': ' || (select string_agg(wafir.word(u), '، ') from unnest(x.items) u),
        'taken', exists (select 1 from wafir.desks o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from wafir.desks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'wafir'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
      ('wf_list', 'wf_book', 'wf_sent', 'wf_mine', 'wf_cancel', 'wf_open', 'wf_shut', 'wf_act', 'wf_me', 'wf_ask', 'wf_card', 'wf_send', 'wf_set', 'wf_say', 'wf_rotate', 'wf_delete') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.wafir_admin(text, jsonb) from public, anon;
grant execute on function public.wafir_admin(text, jsonb) to authenticated;

select wafir.publish();
notify pgrst, 'reload schema';
