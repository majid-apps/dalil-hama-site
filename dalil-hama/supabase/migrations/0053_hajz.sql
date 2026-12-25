-- دليل حماة — v1.47.0: «احجز يومك» (/hajz/)، برنامج مستقل للصالات والمزارع والفنادق وتأجير السيارات والملاعب والتصوير والمناسبات (القواعد في docs/PROGRAMS.md).
--
-- الفصل: كل ما يخصه في مخطط hajz ودوال hj_* وhajz_admin، وصفحته في public/hajz/. لا يعتمد على برنامج آخر ولا يمسّه (التشابه نسخ مقصود).
-- صلته بالدليل سطر settings.prog_hajz يكتبه hajz.publish() وحده. الحذف: supabase/drop/hajz.sql.
--
-- الفكرة: صاحب المكان يكتب ما يُحجز عنده (صالة، غرفة مزدوجة ×5، سيارة…)، فيرى الزبون تقويماً بالأيام المتاحة. النمط من النوع:
--   فترات في اليوم (hall, farm, pitch, event)، أو من يوم إلى يوم (hotel, car).
-- كل حجز مدى بالدقائق منذ 2020-01-01 [s, e)، فالتداخل حساب واحد للنمطين، ومنه «يوم كامل» مع «مساءً»، وما يمتد بعد منتصف الليل.
-- الخصوصية: اسم الزبون ورقمه ومناسبته والعربون لا تصل إلى الخادم أبداً: ما حُجز ومتى، ورقم الحجز فقط.

create schema if not exists hajz;
revoke all on schema hajz from public;

create table if not exists hajz.config (
  one        boolean primary key default true check (one),
  enabled    boolean not null default true,         -- مفتاح البرنامج كله (من الإدارة)
  max_desks  int     not null default 3000,
  cats       bigint[] not null default '{29,30,113}',  -- تصنيفات يُعرض عليها كلها: صالات ومناسبات، فنادق وإقامة، تصوير واستديوهات
  names      jsonb   not null default '{"23": ["تأجير", "تاجير", "rent"], "43": ["ملعب", "ملاعب"], "45": ["مزرعة"]}',  -- ومن غيرها ما في اسمه إحدى هذه الكلمات فقط
  lead_min   int     not null default 60,           -- لا تُحجز فترة تبدأ خلال هذه الدقائق
  keep_hours int     not null default 48            -- طلب لم يؤكده صاحب المكان يترك يومه لغيره بعدها
);
insert into hajz.config default values on conflict do nothing;

create table if not exists hajz.desks (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,                  -- رمز صفحة الحجز (عام)
  card_id    bigint not null references public.listings (id) on update cascade on delete cascade,
  status     text not null default 'draft' check (status in ('draft', 'sent', 'refused', 'live')),  -- live وحدها تُحجز وتظهر على البطاقة
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  kind       text not null check (kind in ('hall', 'farm', 'hotel', 'car', 'pitch', 'event')),
  units      jsonb not null default '[]',           -- [{i رقم لا يتكرر، n الاسم، q العدد، p السعر بالليرة أو null}]
  parts      jsonb not null default '[]',           -- [{n الاسم، a من، b إلى}] دقائق من أول اليوم، وb قد يتجاوز 1440
  off        int[] not null default '{}',           -- أيام العطلة الأسبوعية (0 الأحد)
  ahead      int  not null default 365 check (ahead between 7 and 400),
  note       text not null default '' check (char_length(note) <= 200),
  paused     boolean not null default false,
  sent_at    timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists desks_live on hajz.desks (card_id) where status = 'live';

create table if not exists hajz.bookings (
  id         bigserial primary key,
  desk_id    int  not null references hajz.desks (id) on delete cascade,
  unit       int,                                    -- units.i؛ فارغ = المكان كله مغلق
  s          int  not null,
  e          int  not null,
  part       text not null default '',               -- اسم الفترة وقت الحجز
  qty        int  not null default 1 check (qty between 1 and 200),
  no         int  not null,                          -- رقم الحجز في رسالة الزبون: به يعرف صاحب المكان صاحب الحجز
  code_hash  text unique,                            -- رمز الزبون لمتابعة حجزه؛ فارغ لما كتبه صاحب المكان
  status     text not null check (status in ('hold', 'new', 'ok', 'no', 'own')),
  at         timestamptz not null default now(),     -- وقت آخر تغيير للحالة: hold يسقط بعد 15 دقيقة، وnew بعد keep_hours
  check (e > s)
);
create index if not exists bookings_desk on hajz.bookings (desk_id, e);

insert into private.rate_limits (kind, max_hits) values
  ('hajz_new', 30),       -- لوحات جديدة في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('hajz', 3000),         -- طلبات اللوحات والمتابعة في الساعة لكل عنوان
  ('hajz_book', 60)       -- حجوزات في اليوم لكل عنوان (ومعه 40 لكل مكان في اليوم)
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

create or replace function hajz.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function hajz.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

create or replace function hajz.tidy(p_text text)
returns text language sql immutable as $$ select btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')) $$;

create or replace function hajz.today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Damascus')::date $$;

create or replace function hajz.minute()
returns int language sql stable as $$ select extract(hour from t)::int * 60 + extract(minute from t)::int from (select now() at time zone 'Asia/Damascus' t) x $$;

-- أول دقيقة من اليوم في المقياس الواحد
create or replace function hajz.abs(p_day date)
returns int language sql immutable as $$ select (p_day - date '2020-01-01') * 1440 $$;

create or replace function hajz.nights(p_kind text)
returns boolean language sql immutable as $$ select p_kind in ('hotel', 'car') $$;

-- النوع المقترح من البطاقة؛ وصاحبها يبدّله
create or replace function hajz.kind(p_cat bigint, p_name text)
returns text language sql immutable as $$
  select case when p_cat = 23 then 'car' when p_cat = 43 then 'pitch' when p_cat = 113 then 'event'
    when p_name ~ 'مزرع|مزارع|شاليه|استراح' then 'farm' when p_cat = 30 then 'hotel'
    when p_name ~* 'صال[ةه]|قاع[ةه]|قصر|أفراح|افراح|بالاس|palace|hall' then 'hall' else 'event' end
$$;

create or replace function hajz.word(p_kind text, p_open boolean)
returns text language sql immutable as $$
  select case p_kind
    when 'hall' then case when p_open then 'احجز الصالة' else 'صالة مناسبات' end
    when 'farm' then case when p_open then 'احجز المزرعة' else 'مزرعة أو استراحة' end
    when 'hotel' then case when p_open then 'احجز إقامتك' else 'فندق أو شقق يومية' end
    when 'car' then case when p_open then 'احجز سيارة' else 'تأجير سيارات' end
    when 'pitch' then case when p_open then 'احجز الملعب' else 'ملعب' end
    when 'event' then case when p_open then 'احجز ليوم مناسبتك' else 'تصوير وتجهيز مناسبات' end end
$$;

create or replace function hajz.fits(p_cat bigint, p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_cat = any(c.cats) or exists (select 1 from jsonb_array_elements_text(coalesce(c.names->p_cat::text, '[]'::jsonb)) w where position(w in lower(p_name)) > 0) from hajz.config c
$$;

-- هل الحجز يشغل وقته؟ ما لم يُرسل يسقط بعد ربع ساعة، وما لم يُؤكَّد بعد keep_hours
create or replace function hajz.busy(b hajz.bookings)
returns boolean language sql stable security definer set search_path = public as $$
  select b.status in ('ok', 'own') or (b.status = 'hold' and b.at > now() - interval '15 minutes')
    or (b.status = 'new' and b.at > now() - make_interval(hours => (select keep_hours from hajz.config)))
$$;

-- كم يبقى من هذا الصنف طوال المدى؟ أشد لحظة ازدحام عند بداية المدى أو بداية حجز داخله. p_not: حجز لا يُحسب
create or replace function hajz.free(d hajz.desks, p_unit int, p_s int, p_e int, p_not bigint default 0)
returns int language sql stable security definer set search_path = public as $$
  with x as (select b.unit, b.s, b.e, b.qty from hajz.bookings b where b.desk_id = d.id and b.id <> p_not and b.e > p_s and b.s < p_e and (b.unit is null or b.unit = p_unit) and hajz.busy(b))
  select case when exists (select 1 from x where unit is null) then 0 else
    coalesce((select (u->>'q')::int from jsonb_array_elements(d.units) u where (u->>'i')::int = p_unit), 0)
    - coalesce((select max(n) from (select (select sum(y.qty) from x y where y.s <= p.t and y.e > p.t) n from (select p_s t union select s from x where s > p_s) p) z), 0)::int end
$$;

create or replace function hajz.ready(d hajz.desks)
returns boolean language sql immutable as $$ select jsonb_array_length(d.units) > 0 and (hajz.nights(d.kind) or jsonb_array_length(d.parts) > 0) $$;

create or replace function hajz.desk_of(p_token text)
returns hajz.desks language plpgsql security definer set search_path = public as $$
declare d hajz.desks;
begin
  if not private.allow('hajz', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'HJ001'; end if;
  if not (select enabled from hajz.config) then raise exception using message = 'off', errcode = 'HJ001'; end if;
  select * into d from hajz.desks where token_hash = hajz.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'HJ001'; end if;
  return d;
end $$;

-- ما يُحجز، نظيفاً: 1–40، واسم لا يتكرر. الجديد (بلا i) يأخذ رقماً لم يُستعمل، فلا يرث حجوزات غيره
create or replace function hajz.clean_units(d hajz.desks, p jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare x jsonb; nm text; id int; top int; ids int[] := '{}'; seen text[] := '{}'; out jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' then raise exception using message = 'units', errcode = 'HJ001'; end if;
  if jsonb_array_length(p) not between 1 and 40 then raise exception using message = 'units', errcode = 'HJ001'; end if;
  select greatest((select coalesce(max((u->>'i')::int), 0) from jsonb_array_elements(d.units) u), (select coalesce(max(b.unit), 0) from hajz.bookings b where b.desk_id = d.id)) into top;
  for x in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(x) <> 'object' then raise exception using message = 'units', errcode = 'HJ001'; end if;
    nm := hajz.tidy(x->>'n');
    if char_length(nm) not between 2 and 60 or nm = any(seen) or coalesce(x->>'q', '') !~ '^[1-9][0-9]{0,2}$' or coalesce(x->>'p', '1') !~ '^[1-9][0-9]{0,9}$' then
      raise exception using message = 'units', errcode = 'HJ001'; end if;
    if (x->>'q')::int > 200 then raise exception using message = 'units', errcode = 'HJ001'; end if;
    if x->>'i' is null then top := top + 1; id := top;
    else
      select (u->>'i')::int into id from jsonb_array_elements(d.units) u where u->>'i' = x->>'i';
      if id is null or id = any(ids) then raise exception using message = 'units', errcode = 'HJ001'; end if;
    end if;
    ids := ids || id; seen := seen || nm;
    out := out || jsonb_build_array(jsonb_build_object('i', id, 'n', nm, 'q', (x->>'q')::int, 'p', (x->>'p')::bigint));
  end loop;
  -- ما له حجوزات قادمة لا يُحذف حتى تُلغى
  if exists (select 1 from hajz.bookings b where b.desk_id = d.id and b.e > hajz.abs(hajz.today()) and hajz.busy(b) and b.unit <> all(ids)) then
    raise exception using message = 'unit_busy', errcode = 'HJ001'; end if;
  return out;
end $$;

-- فترات اليوم مرتبة: حتى 30، كل واحدة لا تزيد على 24 ساعة، ولا تتكرر بالوقت نفسه. التداخل مقبول («يوم كامل» مع «مساءً»)
create or replace function hajz.clean_parts(p jsonb)
returns jsonb language plpgsql immutable as $$
declare x jsonb; a int; b int; seen text[] := '{}'; out jsonb;
begin
  if jsonb_typeof(p) is distinct from 'array' then raise exception using message = 'parts', errcode = 'HJ001'; end if;
  if jsonb_array_length(p) > 30 then raise exception using message = 'parts', errcode = 'HJ001'; end if;
  for x in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(x) <> 'object' or coalesce(x->>'a', '') !~ '^[0-9]{1,4}$' or coalesce(x->>'b', '') !~ '^[0-9]{1,4}$' or char_length(hajz.tidy(x->>'n')) > 40 then
      raise exception using message = 'parts', errcode = 'HJ001'; end if;
    a := (x->>'a')::int; b := (x->>'b')::int;
    if a > 1439 or b <= a or b - a > 1440 or (a || '-' || b) = any(seen) then raise exception using message = 'parts', errcode = 'HJ001'; end if;
    seen := seen || (a || '-' || b);
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('n', hajz.tidy(e->>'n'), 'a', (e->>'a')::int, 'b', (e->>'b')::int) order by (e->>'a')::int, (e->>'b')::int), '[]'::jsonb) into out from jsonb_array_elements(p) e;
  return out;
end $$;

-- لوحة صاحب المكان كاملة. الأوقات بالدقائق من أول اليوم الحالي
create or replace function hajz.state(p_desk int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'key', d.card_key, 'status', d.status, 'phone', d.phone, 'kind', d.kind, 'units', d.units, 'parts', d.parts,
    'off', to_jsonb(d.off), 'ahead', d.ahead, 'note', d.note, 'paused', d.paused, 'ready', hajz.ready(d), 'today', hajz.today(), 'minute', hajz.minute(),
    'bookings', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'u', b.unit, 's', b.s - z.t, 'e', b.e - z.t, 'part', b.part, 'q', b.qty, 'no', b.no, 'st', b.status, 'late', not hajz.busy(b)) order by b.s, b.id), '[]'::jsonb)
             from hajz.bookings b where b.desk_id = d.id and b.e > z.t and (b.status = 'new' or hajz.busy(b))))
  from hajz.desks d join public.listings l on l.id = d.card_id, (select hajz.abs(hajz.today()) t) z where d.id = p_desk
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md). لا يُكتب الصف إلا إن تغيّر
create or replace function hajz.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_hajz', jsonb_build_object('on', c.enabled, 'path', '/hajz/', 'icon', 'clock', 'cats', to_jsonb(c.cats), 'names', c.names, 'title', 'احجز يومك',
      'open', 'احجز يومك', 'mine', 'حجوزات زبائني', 'ask', 'استقبل الحجوزات من بطاقتك', 'askNote', 'لصاحب المكان: يرى الزبون تقويماً بالأيام المتاحة، ويصلك حجزه على واتساب لتؤكده.',
      'invite', 'صار بإمكان زبائنكم رؤية الأيام المتاحة عندكم والحجز من بطاقتكم في دليل حماة. يصلكم الحجز على واتساب، ولا يثبت حتى تؤكدوه.',
      'opens', (select coalesce(jsonb_object_agg(d.card_id::text, hajz.word(d.kind, true)), '{}'::jsonb) from hajz.desks d where c.enabled and d.status = 'live'),
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb)
                 from hajz.desks d where d.status = 'live' and not d.paused and hajz.ready(d)) else '{}'::jsonb end), true
    from hajz.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function hajz.touch(p_desk int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update hajz.desks set updated_at = now() where id = p_desk;
  perform hajz.publish();
  return hajz.state(p_desk);
end $$;

create or replace function hajz.make(p_card bigint, p_phone text, p_kind text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := hajz.new_token(); c hajz.config; v_id int; k text;
begin
  if not private.allow('hajz_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from hajz.config for update;
  -- لوحة لم تُجهَّز خلال شهر، أو رُفضت منذ 90 يوماً، لا تحجز مكاناً
  delete from hajz.desks d where (d.status = 'draft' and d.updated_at < now() - interval '30 days' and not hajz.ready(d)) or (d.status = 'refused' and d.updated_at < now() - interval '90 days');
  if (select count(*) from hajz.desks) >= c.max_desks then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into hajz.desks (token_hash, card_key, card_id, kind, phone, status, ahead)
    select hajz.hash(tok), hajz.new_token(), l.id, k.k, p_phone, p_status, case k.k when 'pitch' then 30 when 'car' then 90 when 'hotel' then 180 else 365 end
    from public.listings l, lateral (select coalesce(nullif(p_kind, ''), hajz.kind(l.category_id, l.name)) k) k where l.id = p_card returning id into v_id;
  return hajz.touch(v_id) || jsonb_build_object('token', tok);
exception when check_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- ───────────────────────── الزبون ─────────────────────────

-- المشغول يصل بلا أصحابه [الصنف أو 0 للكل، من، إلى، العدد]، فيُرسم التقويم دون طلب جديد مع كل اختيار. الخادم يفحص من جديد عند الحجز
create or replace function public.hj_view(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
      jsonb_build_object('ok', true, 'name', l.name, 'address', l.address, 'card', l.id, 'phone', d.phone, 'kind', d.kind, 'note', d.note, 'units', d.units, 'parts', d.parts, 'off', to_jsonb(d.off), 'ahead', d.ahead,
        'live', d.status = 'live' and hajz.ready(d), 'paused', d.paused, 'today', hajz.today(), 'from', hajz.minute() + c.lead_min, 'keep', c.keep_hours,
        'busy', (select coalesce(jsonb_agg(jsonb_build_array(coalesce(b.unit, 0), b.s - z.t, b.e - z.t, b.qty)), '[]'::jsonb) from hajz.bookings b where b.desk_id = d.id and b.e > z.t and hajz.busy(b))) end
    from hajz.desks d join public.listings l on l.id = d.card_id, hajz.config c, (select hajz.abs(hajz.today()) t) z where d.card_key = p_key and l.status = 'approved'),
    jsonb_build_object('ok', false, 'error', 'gone'))
$$;

create or replace function hajz.mine(b hajz.bookings)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'no', b.no, 'day', date '2020-01-01' + b.s / 1440, 'till', date '2020-01-01' + b.e / 1440, 'a', b.s % 1440, 'b', b.e - b.s / 1440 * 1440, 'part', b.part, 'qty', b.qty,
    'unit', coalesce((select u->>'n' from jsonb_array_elements(d.units) u where (u->>'i')::int = b.unit), ''), 'many', jsonb_array_length(d.units) > 1,
    'name', l.name, 'kind', d.kind, 'key', d.card_key, 'phone', d.phone, 'address', l.address, 'st', case when b.status in ('hold', 'new') and not hajz.busy(b) then 'gone' else b.status end)
  from hajz.desks d join public.listings l on l.id = d.card_id where d.id = b.desk_id
$$;

-- المدى المطلوب في المقياس الواحد، بعد التأكد أنه معروض. فارغ = غير معروض
create or replace function hajz.span(d hajz.desks, p_day date, p_till date, p_a int, p_b int)
returns int[] language sql stable security definer set search_path = public as $$
  select case when p_day is null or p_day not between hajz.today() and hajz.today() + d.ahead - 1 then null
    when hajz.nights(d.kind) then case when p_till between p_day + 1 and p_day + 90 then array[hajz.abs(p_day), hajz.abs(p_till)] end
    when extract(dow from p_day)::int = any(d.off) then null
    when exists (select 1 from jsonb_array_elements(d.parts) x where (x->>'a')::int = p_a and (x->>'b')::int = p_b) then array[hajz.abs(p_day) + p_a, hajz.abs(p_day) + p_b] end
$$;

create or replace function hajz.new_no(p_desk int)
returns int language plpgsql volatile security definer set search_path = public as $$
declare n int;
begin
  loop
    n := 10000 + floor(random() * 90000)::int;
    exit when not exists (select 1 from hajz.bookings x where x.desk_id = p_desk and x.no = n);
  end loop;
  return n;
end $$;

-- يمسك الحجز 15 دقيقة. لا يصل إلى صاحب المكان حتى يضغط الزبون «أرسل على واتساب» (hj_sent)
create or replace function public.hj_book(p_key text, p_unit int, p_day date, p_till date default null, p_a int default null, p_b int default null, p_qty int default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d hajz.desks; c hajz.config; code text := hajz.new_token(); r int[]; b hajz.bookings;
begin
  select * into c from hajz.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select x.* into d from hajz.desks x join public.listings l on l.id = x.card_id and l.status = 'approved' where x.card_key = p_key for update of x;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if d.status <> 'live' or not hajz.ready(d) then return jsonb_build_object('ok', false, 'error', 'not_yet'); end if;
  if d.paused then return jsonb_build_object('ok', false, 'error', 'paused'); end if;
  r := hajz.span(d, p_day, p_till, p_a, p_b);
  if r is null or p_qty is null or p_qty not between 1 and 200 or (not hajz.nights(d.kind) and r[1] < hajz.abs(hajz.today()) + hajz.minute() + c.lead_min) or hajz.free(d, p_unit, r[1], r[2]) < p_qty then
    return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if not private.allow('hajz_book', 60, interval '1 day') or not private.allow('hajz_book_' || d.id, 40, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from hajz.bookings x where x.desk_id = d.id and (x.e < hajz.abs(hajz.today() - 30) or (x.status = 'hold' and x.at < now() - interval '1 day'));
  insert into hajz.bookings (desk_id, unit, s, e, part, qty, no, code_hash, status) values (d.id, p_unit, r[1], r[2],
    coalesce((select x->>'n' from jsonb_array_elements(d.parts) x where not hajz.nights(d.kind) and (x->>'a')::int = p_a and (x->>'b')::int = p_b), ''), p_qty, hajz.new_no(d.id), hajz.hash(code), 'hold') returning * into b;
  return hajz.mine(b) || jsonb_build_object('code', code);
end $$;

create or replace function public.hj_mine(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select hajz.mine(b) from hajz.bookings b where b.code_hash = hajz.hash(p_code)), jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

-- فتح رسالة واتساب: صار طلباً ينتظر التأكيد. إن سقط الإمساك ولم يأخذه غيره يعود له
create or replace function public.hj_sent(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b hajz.bookings; d hajz.desks;
begin
  if not private.allow('hajz', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select x.* into d from hajz.desks x join hajz.bookings y on y.desk_id = x.id where y.code_hash = hajz.hash(p_code) for update of x;
  select * into b from hajz.bookings where code_hash = hajz.hash(p_code);
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if b.status = 'hold' then
    if hajz.free(d, b.unit, b.s, b.e, b.id) < b.qty then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
    update hajz.bookings set status = 'new', at = now() where id = b.id returning * into b;
  end if;
  return hajz.mine(b);
end $$;

create or replace function public.hj_cancel(p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('hajz', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from hajz.bookings where code_hash = hajz.hash(p_code);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── صاحب المكان ─────────────────────────

create or replace function public.hj_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d hajz.desks;
begin
  d := hajz.desk_of(p_token);
  return hajz.state(d.id);
exception when sqlstate 'HJ001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- من زر البطاقة: من ضغطه قد لا يكون صاحبها، فلا يظهر شيء ولا يُحجز قبل موافقة الإدارة
create or replace function public.hj_ask(p_card bigint, p_token text default null, p_phone text default '', p_kind text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; d hajz.desks; c hajz.config;
begin
  if not private.allow('hajz', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from hajz.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved' and hajz.fits(category_id, name);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into d from hajz.desks where token_hash = hajz.hash(p_token) and card_id = l.id;
  if found then return hajz.state(d.id); end if;
  if exists (select 1 from hajz.desks where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name, 'kind', hajz.kind(l.category_id, l.name)); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return hajz.make(l.id, p_phone, p_kind, 'draft');
end $$;

-- برابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. take: اللوحة على جهاز آخر، فتحها هنا يوقفها هناك
create or replace function public.hj_card(p_owner text, p_token text default null, p_phone text default '', p_kind text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine hajz.desks; cur hajz.desks; md text; tok text; ph text;
begin
  if not private.allow('hajz', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from hajz.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from hajz.desks where card_id = l.id and status = 'live';
  select * into mine from hajz.desks where token_hash = hajz.hash(p_token) and card_id = l.id;
  if cur.id is not null and cur.id = mine.id then return hajz.state(cur.id); end if;
  md := case when cur.id is not null then 'take' when mine.id is not null then 'link' else 'new' end;
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', md, 'name', l.name, 'kind', coalesce(cur.kind, mine.kind, hajz.kind(l.category_id, l.name)), 'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if md = 'take' then
    tok := hajz.new_token();
    update hajz.desks set token_hash = hajz.hash(tok) where id = cur.id;
    return hajz.state(cur.id) || jsonb_build_object('token', tok);
  elsif md = 'link' then
    update hajz.desks set status = 'live' where id = mine.id;
    return hajz.touch(mine.id);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return hajz.make(l.id, ph, p_kind, 'live');
end $$;

create or replace function public.hj_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d hajz.desks;
begin
  d := hajz.desk_of(p_token);
  if d.status in ('live', 'sent') then return hajz.state(d.id); end if;
  if exists (select 1 from hajz.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not hajz.ready(d) then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  update hajz.desks set status = 'sent', sent_at = now() where id = d.id;
  return hajz.state(d.id);
exception when sqlstate 'HJ001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- الإعدادات كلها: {phone, kind, units, parts, off, ahead, note, paused}
create or replace function public.hj_set(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d hajz.desks; v_off int[];
begin
  d := hajz.desk_of(p_token);
  if coalesce(p->>'phone', '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  -- من فترات إلى ليالٍ أو العكس: الحجوزات القادمة تفقد معناها
  if hajz.nights(p->>'kind') <> hajz.nights(d.kind) and exists (select 1 from hajz.bookings b where b.desk_id = d.id and b.e > hajz.abs(hajz.today()) and hajz.busy(b) and b.unit is not null) then
    return jsonb_build_object('ok', false, 'error', 'kind_busy'); end if;
  if jsonb_typeof(p->'off') is distinct from 'array' or exists (select 1 from jsonb_array_elements_text(p->'off') x where x is null or x !~ '^[0-6]$') or coalesce(p->>'ahead', '') !~ '^[0-9]{1,3}$' then
    return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  select coalesce(array_agg(distinct x::int order by x::int), '{}') into v_off from jsonb_array_elements_text(p->'off') x;
  if cardinality(v_off) > 6 then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  update hajz.desks set phone = p->>'phone', kind = p->>'kind', units = hajz.clean_units(d, p->'units'), parts = case when hajz.nights(p->>'kind') then '[]'::jsonb else hajz.clean_parts(p->'parts') end,
    off = v_off, ahead = (p->>'ahead')::int, note = hajz.tidy(p->>'note'), paused = (p->>'paused')::boolean where id = d.id;
  return hajz.touch(d.id);
exception when sqlstate 'HJ001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation or invalid_text_representation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- ok: تأكيد طلب، أو طلب انتهت مهلته إن بقي مكانه خالياً | no: اعتذار، ويراه الزبون | del: حذف ما كتبه صاحب المكان
create or replace function public.hj_act(p_token text, p_id bigint, p_do text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d hajz.desks; b hajz.bookings;
begin
  d := hajz.desk_of(p_token);
  select * into b from hajz.bookings where id = p_id and desk_id = d.id and status <> 'hold';
  if not found then return jsonb_build_object('ok', false, 'error', 'no_booking'); end if;
  if p_do = 'ok' and b.status = 'new' then
    if hajz.free(d, b.unit, b.s, b.e, b.id) < b.qty then return jsonb_build_object('ok', false, 'error', 'full'); end if;
    update hajz.bookings set status = 'ok', at = now() where id = b.id;
  elsif p_do = 'no' and b.status in ('new', 'ok') then update hajz.bookings set status = 'no', at = now() where id = b.id;
  elsif p_do = 'del' and b.status = 'own' then delete from hajz.bookings where id = b.id;
  end if;
  return hajz.state(d.id);
exception when sqlstate 'HJ001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- حجز كتبه صاحب المكان (اتصال هاتفي)، أو بلا صنف: إغلاق المكان كله من يوم إلى يوم شاملاً
create or replace function public.hj_own(p_token text, p_unit int, p_day date, p_till date default null, p_a int default null, p_b int default null, p_qty int default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d hajz.desks; r int[]; n int;
begin
  d := hajz.desk_of(p_token);
  if p_unit is null then
    if p_day is null or p_day < hajz.today() or coalesce(p_till, p_day) not between p_day and p_day + 366 or p_day > hajz.today() + 400 then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
    r := array[hajz.abs(p_day), hajz.abs(coalesce(p_till, p_day) + 1)];
  else
    -- يوم العطلة مغلق على الزبون وحده
    d.off := '{}'; d.ahead := 400;
    r := hajz.span(d, p_day, p_till, p_a, p_b);
    if r is null or coalesce(p_qty, 0) not between 1 and 200 then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
    if hajz.free(d, p_unit, r[1], r[2]) < p_qty then return jsonb_build_object('ok', false, 'error', 'full'); end if;
  end if;
  if (select count(*) from hajz.bookings b where b.desk_id = d.id and b.e > hajz.abs(hajz.today())) >= 5000 then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  n := hajz.new_no(d.id);
  insert into hajz.bookings (desk_id, unit, s, e, part, qty, no, status) values (d.id, p_unit, r[1], r[2],
    coalesce((select x->>'n' from jsonb_array_elements(d.parts) x where p_unit is not null and (x->>'a')::int = p_a and (x->>'b')::int = p_b), ''), case when p_unit is null then 1 else p_qty end, n, 'own');
  return hajz.state(d.id) || jsonb_build_object('made', n);
exception when sqlstate 'HJ001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.hj_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d hajz.desks; tok text := hajz.new_token();
begin
  d := hajz.desk_of(p_token);
  update hajz.desks set token_hash = hajz.hash(tok) where id = d.id;
  return hajz.state(d.id) || jsonb_build_object('token', tok);
exception when sqlstate 'HJ001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.hj_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d hajz.desks;
begin
  d := hajz.desk_of(p_token);
  delete from hajz.desks where id = d.id;
  perform hajz.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'HJ001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── الإدارة (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.hajz_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d hajz.desks;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from hajz.desks where id = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from hajz.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update hajz.desks set status = 'live' where id = d.id;
    else update hajz.desks set status = 'refused', updated_at = now() where id = d.id; end if;
    perform hajz.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from hajz.desks where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform hajz.publish();
  elsif p_act = 'power' then
    update hajz.config set enabled = (p_arg->>'on')::boolean;
    perform hajz.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from hajz.config),
    'live', (select count(*) from hajz.desks where status = 'live'),
    'card', (select jsonb_build_object('text', case when x.paused then 'الحجز متوقف مؤقتاً' when not hajz.ready(x) then 'لم يُكمل صاحبها الإعداد' else 'تستقبل الحجوزات' end || '، والقادم منها '
        || (select count(*) from hajz.bookings b where b.desk_id = x.id and b.status in ('ok', 'own') and b.unit is not null and b.e > hajz.abs(hajz.today())) || ' حجز', 'at', x.updated_at)
      from hajz.desks x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', hajz.word(x.kind, false) || ': ' || (select string_agg(u->>'n', '، ') from jsonb_array_elements(x.units) u),
        'taken', exists (select 1 from hajz.desks o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from hajz.desks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'hajz'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
      ('sv_view', 'sv_near', 'sv_count', 'sv_me', 'sv_ask', 'sv_card', 'sv_send', 'sv_set', 'sv_rotate', 'sv_delete') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.hajz_admin(text, jsonb) from public, anon;
grant execute on function public.hajz_admin(text, jsonb) to authenticated;

select hajz.publish();
notify pgrst, 'reload schema';
