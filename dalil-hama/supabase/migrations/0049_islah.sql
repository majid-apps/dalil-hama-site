-- دليل حماة — v1.43.0: «إصلاح» (/islah/)، برنامج مستقل لورشات السيارات والأجهزة ومعلمي البيوت (القواعد في docs/PROGRAMS.md).
--
-- الفصل: كل ما يخصه في مخطط islah ودوال fx_* وislah_admin، وصفحته في public/islah/. لا يعتمد على برنامج آخر ولا يمسّه (التشابه نسخ مقصود).
-- صلته بالدليل سطر settings.prog_islah يكتبه islah.publish() وحده. الحذف: supabase/drop/islah.sql.
--
-- الفكرة: (1) يصف الزبون العطل أو العمل على واتساب، ومعه رابط جواب سريع. (2) حين تستلم الورشة تفتح «إيصالاً» له رقم، فيتابع الزبون حالته برابط.
-- الخصوصية: العطل والجهاز والاسم والرقم والعنوان والجواب لا تصل إلى الخادم أبداً. الإيصال هنا رقم وحالة وموعد وسعر وضمان فقط؛
-- واسم صاحبه وجهازه على جهاز الورشة وحده.

create schema if not exists islah;
revoke all on schema islah from public;

create table if not exists islah.config (
  one       boolean primary key default true check (one),
  enabled   boolean not null default true,          -- مفتاح البرنامج كله (من الإدارة)
  max_desks int     not null default 3000,
  cats      bigint[] not null default '{25,26,27}',  -- تصنيفات يُعرض عليها كلها: ورشات وحرفيون، كهربائيون وسباكون، خدمات منزلية
  names     jsonb   not null default '{"22": ["صيان", "ميكانيك", "mechanic", "كهرباء", "كراج", "ورشة", "إصلاح", "اصلاح", "تصليح", "كومجي", "تكييف", "كولاس", "تنجيد", "للبخ", "هياكل", "تصويج", "تجليس", "فحص", "تشخيص", "بنشر"],
    "23": ["صيان", "ورشة", "دهان سيارات"], "15": ["صيان", "تصليح"], "16": ["صيان", "تصليح"], "99": ["صيان", "تصليح"], "101": ["صيان", "تصليح"], "97": ["صيان"], "17": ["تنجيد"], "19": ["ورشة"], "105": ["صيان", "شمسي", "طاقة"]}'  -- ومن غيرها ما في اسمه إحدى هذه الكلمات فقط
);
insert into islah.config default values on conflict do nothing;

create table if not exists islah.desks (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,                  -- رمز صفحة الطلب (عام)
  card_id    bigint not null references public.listings (id) on delete cascade,
  status     text not null default 'sent' check (status in ('sent', 'refused', 'live')),  -- live وحدها تستقبل وتظهر على البطاقة
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  kind       text not null check (kind in ('car', 'dev', 'home')),  -- سيارات، أجهزة، أعمال في البيت
  brands     text not null default '' check (char_length(brands) <= 160),  -- ماذا يصلح أو يعمل
  visit      boolean not null default false,        -- يأتي إلى الزبون
  next_no    int  not null default 101,             -- رقم الإيصال التالي
  note       text not null default '' check (char_length(note) <= 160),
  paused     boolean not null default false,
  asks       int  not null default 0,               -- كم طلباً فُتحت رسالته، بلا أي تفصيل
  sent_at    timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists desks_live on islah.desks (card_id) where status = 'live';

-- الإيصالات. لا اسم ولا رقم ولا وصف: الورشة تعرف صاحبه برقمه المكتوب على الجهاز
create table if not exists islah.jobs (
  id         serial primary key,
  desk_id    int  not null references islah.desks (id) on delete cascade,
  no         int  not null,
  code_hash  text not null unique,                  -- رمز صفحة المتابعة عند الزبون، يولّده جهاز الورشة فلا تتكرر الإضافة إن انقطع الاتصال
  st         text not null default 'got' check (st in ('got', 'work', 'wait', 'ready', 'done', 'no')),
  due        date,                                  -- الموعد المتوقع
  cost       bigint check (cost between 1 and 999999999999),
  days       int  not null default 0 check (days in (0, 7, 15, 30, 90, 180, 365)),  -- الضمان بعد التسليم
  closed_on  date,                                  -- يوم التسليم أو الإلغاء
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (desk_id, no)
);

insert into private.rate_limits (kind, max_hits) values
  ('islah_new', 30),         -- ورشات جديدة في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('islah', 3000),           -- طلبات اللوحات في الساعة لكل عنوان
  ('islah_count', 300)       -- ما يُعدّ من الطلبات في اليوم لكل عنوان
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

create or replace function islah.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function islah.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

create or replace function islah.today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Damascus')::date $$;

-- النوع المقترح من البطاقة؛ وصاحب الورشة يبدّله من إعداداته
create or replace function islah.kind(p_cat bigint, p_name text)
returns text language sql immutable as $$
  select case when p_cat in (22, 23) or p_name ~ 'سيارات|دراجات' then 'car'
    when p_cat in (15, 16, 99, 101) or p_name ~ 'غسالات|غسالة|برادات|موبايل|جوال|أجهزة|الأجهزة|اجهزة|الاجهزة|ماكينات|كترون|كمبيوتر|حاسوب' then 'dev' else 'home' end
$$;

create or replace function islah.fits(p_cat bigint, p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_cat = any(c.cats) or exists (select 1 from jsonb_array_elements_text(coalesce(c.names->p_cat::text, '[]'::jsonb)) w where position(w in lower(p_name)) > 0) from islah.config c
$$;

create or replace function islah.tidy(p_text text)
returns text language sql immutable as $$ select btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')) $$;

create or replace function islah.desk_of(p_token text)
returns islah.desks language plpgsql security definer set search_path = public as $$
declare d islah.desks;
begin
  if not private.allow('islah', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'FX001'; end if;
  if not (select enabled from islah.config) then raise exception using message = 'off', errcode = 'FX001'; end if;
  select * into d from islah.desks where token_hash = islah.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'FX001'; end if;
  return d;
end $$;

create or replace function islah.job(j islah.jobs)
returns jsonb language sql stable as $$
  select jsonb_build_object('no', j.no, 'st', j.st, 'due', j.due, 'cost', j.cost, 'days', j.days, 'closed', j.closed_on, 'from', (j.created_at at time zone 'Asia/Damascus')::date)
$$;

create or replace function islah.state(p_desk int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'key', d.card_key, 'status', d.status, 'phone', d.phone, 'kind', d.kind, 'brands', d.brands,
    'visit', d.visit, 'note', d.note, 'paused', d.paused, 'asks', d.asks, 'today', islah.today(),
    'jobs', (select coalesce(jsonb_agg(islah.job(x) || jsonb_build_object('id', x.id) order by x.no desc), '[]'::jsonb)
             from (select * from islah.jobs j where j.desk_id = d.id order by (j.closed_on is null) desc, j.no desc limit 400) x))
  from islah.desks d join public.listings l on l.id = d.card_id where d.id = p_desk
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md). لا يُكتب الصف إلا إن تغيّر
create or replace function islah.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_islah', jsonb_build_object('on', c.enabled, 'path', '/islah/', 'icon', 'settings', 'cats', to_jsonb(c.cats), 'names', c.names, 'title', 'إصلاح',
      'open', 'اطلب إصلاحاً', 'mine', 'ورشتي', 'ask', 'استقبل طلبات العمل من بطاقتك', 'askNote', 'لصاحب المهنة: يصف لك الزبون العطل أو العمل، وتجيبه بضغطات، ويتابع حالته برقم إيصال.',
      'invite', 'صار بإمكان زبائنكم وصف العطل أو العمل المطلوب من بطاقتكم في دليل حماة. تصلكم رسالتهم على واتساب ومعها جواب سريع، وتفتحون لكل زبون إيصالاً يتابع به متى يجهز.',
      'opens', (select coalesce(jsonb_object_agg(d.card_id::text, 'اطلب زيارة أو سعراً'), '{}'::jsonb) from islah.desks d where c.enabled and d.status = 'live' and d.kind = 'home'),
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb)
                 from islah.desks d where d.status = 'live' and not d.paused) else '{}'::jsonb end), true
    from islah.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function islah.touch(p_desk int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update islah.desks set updated_at = now() where id = p_desk;
  perform islah.publish();
  return islah.state(p_desk);
end $$;

create or replace function islah.make(p_card bigint, p_phone text, p_brands text, p_visit boolean, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := islah.new_token(); c islah.config; v_id int;
begin
  if not private.allow('islah_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from islah.config for update;
  delete from islah.desks d where d.status = 'refused' and d.updated_at < now() - interval '90 days';
  if (select count(*) from islah.desks) >= c.max_desks then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into islah.desks (token_hash, card_key, card_id, kind, phone, brands, visit, status, sent_at)
    select islah.hash(tok), islah.new_token(), l.id, islah.kind(l.category_id, l.name), p_phone, left(islah.tidy(p_brands), 160), coalesce(p_visit, false), p_status, now()
    from public.listings l where l.id = p_card returning id into v_id;
  return islah.touch(v_id) || jsonb_build_object('token', tok);
end $$;

-- ───────────────────────── الزبون ─────────────────────────

create or replace function public.fx_view(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
      jsonb_build_object('ok', true, 'name', l.name, 'address', l.address, 'card', l.id, 'phone', d.phone, 'note', d.note, 'visit', d.visit, 'kind', d.kind, 'brands', d.brands,
        'live', d.status = 'live', 'paused', d.paused) end
    from islah.desks d join public.listings l on l.id = d.card_id, islah.config c where d.card_key = p_key and l.status = 'approved'),
    jsonb_build_object('ok', false, 'error', 'gone'))
$$;

-- محلات أخرى من النوع نفسه تستقبل الطلبات: التي في الحي نفسه أولاً. بلا رمز: كلها بأنواعها
create or replace function public.fx_near(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (select d.kind, l.area from islah.desks d join public.listings l on l.id = d.card_id where d.card_key = p_key)
  select jsonb_build_object('ok', true, 'list', coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'address', x.address, 'key', x.card_key, 'kind', x.kind, 'brands', x.brands, 'visit', x.visit) order by x.far, x.name), '[]'::jsonb))
  from (select l.name, l.address, d.card_key, d.kind, d.brands, d.visit, coalesce(l.area is distinct from me.area or me.area is null, true) far
        from islah.config c, islah.desks d join public.listings l on l.id = d.card_id left join me on true
        where c.enabled and d.status = 'live' and not d.paused and l.status = 'approved' and d.card_key is distinct from p_key and (me.kind is null or d.kind = me.kind)
        order by far, l.name limit 200) x
$$;

-- فُتحت رسالة طلب: عدد فقط
create or replace function public.fx_count(p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('islah_count', 300, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  update islah.desks set asks = asks + 1 where card_key = p_key and status = 'live' and (select enabled from islah.config);
  return jsonb_build_object('ok', true);
end $$;

-- صفحة المتابعة. تبقى تعمل وإن أُوقف استقبال الطلبات مؤقتاً
create or replace function public.fx_job(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
      islah.job(j) || jsonb_build_object('ok', true, 'name', l.name, 'address', l.address, 'card', l.id, 'phone', d.phone, 'kind', d.kind, 'today', islah.today()) end
    from islah.jobs j join islah.desks d on d.id = j.desk_id join public.listings l on l.id = d.card_id, islah.config c where j.code_hash = islah.hash(p_code)),
    jsonb_build_object('ok', false, 'error', 'no_job'))
$$;

-- ───────────────────────── المحل ─────────────────────────

create or replace function public.fx_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d islah.desks;
begin
  d := islah.desk_of(p_token);
  return islah.state(d.id);
exception when sqlstate 'FX001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- من زر البطاقة: من ضغطه قد لا يكون صاحبها، فلا يظهر شيء قبل موافقة الإدارة
create or replace function public.fx_ask(p_card bigint, p_token text default null, p_phone text default '', p_brands text default '', p_visit boolean default false, p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; d islah.desks; c islah.config;
begin
  if not private.allow('islah', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from islah.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved' and islah.fits(category_id, name);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into d from islah.desks where token_hash = islah.hash(p_token) and card_id = l.id;
  if found then return islah.state(d.id); end if;
  if exists (select 1 from islah.desks where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name, 'kind', islah.kind(l.category_id, l.name)); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return islah.make(l.id, p_phone, p_brands, p_visit, 'sent');
end $$;

-- برابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. take: اللوحة على جهاز آخر، فتحها هنا يوقفها هناك
create or replace function public.fx_card(p_owner text, p_token text default null, p_phone text default '', p_brands text default '', p_visit boolean default false, p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine islah.desks; cur islah.desks; md text; tok text; ph text;
begin
  if not private.allow('islah', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from islah.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from islah.desks where card_id = l.id and status = 'live';
  select * into mine from islah.desks where token_hash = islah.hash(p_token) and card_id = l.id;
  if cur.id is not null and cur.id = mine.id then return islah.state(cur.id); end if;
  md := case when cur.id is not null then 'take' when mine.id is not null then 'link' else 'new' end;
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', md, 'name', l.name, 'kind', coalesce(cur.kind, mine.kind, islah.kind(l.category_id, l.name)), 'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if md = 'take' then
    tok := islah.new_token();
    update islah.desks set token_hash = islah.hash(tok) where id = cur.id;
    return islah.state(cur.id) || jsonb_build_object('token', tok);
  elsif md = 'link' then
    update islah.desks set status = 'live' where id = mine.id;
    return islah.touch(mine.id);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return islah.make(l.id, ph, p_brands, p_visit, 'live');
end $$;

-- إيصال جديد. الرمز من جهاز الورشة: إعادة المحاولة بالرمز نفسه تعيد الإيصال نفسه
create or replace function public.fx_add(p_token text, p_code text, p_due date default null, p_cost bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d islah.desks; j islah.jobs;
begin
  d := islah.desk_of(p_token);
  if islah.hash(p_code) is null then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  select * into j from islah.jobs where code_hash = islah.hash(p_code);
  if found and j.desk_id <> d.id then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  if not found then
    if d.status <> 'live' then return jsonb_build_object('ok', false, 'error', 'not_live'); end if;
    if p_due < islah.today() or p_due > islah.today() + 365 then return jsonb_build_object('ok', false, 'error', 'due'); end if;
    delete from islah.jobs x where x.desk_id = d.id and (x.closed_on + greatest(x.days, 90) < islah.today() or x.updated_at < now() - interval '1 year');
    if (select count(*) from islah.jobs x where x.desk_id = d.id and x.closed_on is null) >= 300 then return jsonb_build_object('ok', false, 'error', 'full'); end if;
    insert into islah.jobs (desk_id, no, code_hash, due, cost) values (d.id, d.next_no, islah.hash(p_code), p_due, p_cost) returning * into j;
    update islah.desks set next_no = next_no + 1 where id = d.id;
  end if;
  return islah.state(d.id) || jsonb_build_object('job', j.id);
exception when sqlstate 'FX001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

create or replace function public.fx_move(p_token text, p_id int, p_st text, p_due date, p_cost bigint, p_days int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d islah.desks;
begin
  d := islah.desk_of(p_token);
  update islah.jobs set st = p_st, due = p_due, cost = p_cost, days = case when p_st = 'done' then p_days else 0 end, updated_at = now(),
    closed_on = case when p_st in ('done', 'no') then coalesce(closed_on, islah.today()) end where id = p_id and desk_id = d.id;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_job'); end if;
  return islah.state(d.id) || jsonb_build_object('job', p_id);
exception when sqlstate 'FX001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

create or replace function public.fx_drop(p_token text, p_id int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d islah.desks;
begin
  d := islah.desk_of(p_token);
  delete from islah.jobs where id = p_id and desk_id = d.id;
  return islah.state(d.id);
exception when sqlstate 'FX001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- إعادة الطلب بعد الرفض
create or replace function public.fx_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d islah.desks;
begin
  d := islah.desk_of(p_token);
  if d.status <> 'refused' then return islah.state(d.id); end if;
  if exists (select 1 from islah.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  update islah.desks set status = 'sent', sent_at = now() where id = d.id;
  return islah.state(d.id);
exception when sqlstate 'FX001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.fx_set(p_token text, p_phone text, p_kind text, p_brands text, p_visit boolean, p_note text, p_paused boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d islah.desks;
begin
  d := islah.desk_of(p_token);
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  update islah.desks set phone = p_phone, kind = p_kind, brands = islah.tidy(p_brands), visit = p_visit, note = islah.tidy(p_note), paused = p_paused where id = d.id;
  return islah.touch(d.id);
exception when sqlstate 'FX001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

create or replace function public.fx_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d islah.desks; tok text := islah.new_token();
begin
  d := islah.desk_of(p_token);
  update islah.desks set token_hash = islah.hash(tok) where id = d.id;
  return islah.state(d.id) || jsonb_build_object('token', tok);
exception when sqlstate 'FX001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.fx_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d islah.desks;
begin
  d := islah.desk_of(p_token);
  delete from islah.desks where id = d.id;
  perform islah.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'FX001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── الإدارة (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.islah_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d islah.desks;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from islah.desks where id = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from islah.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update islah.desks set status = 'live' where id = d.id;
    else update islah.desks set status = 'refused', updated_at = now() where id = d.id; end if;
    perform islah.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from islah.desks where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform islah.publish();
  elsif p_act = 'power' then
    update islah.config set enabled = (p_arg->>'on')::boolean;
    perform islah.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from islah.config),
    'live', (select count(*) from islah.desks where status = 'live'),
    'card', (select jsonb_build_object('text', case when x.paused then 'الطلبات متوقفة مؤقتاً' else 'تستقبل الطلبات' end || '، ووصلها ' || x.asks || ' طلب، وإيصالاتها المفتوحة ' || (select count(*) from islah.jobs j where j.desk_id = x.id and j.closed_on is null), 'at', x.updated_at)
      from islah.desks x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', case x.kind when 'car' then 'إصلاح سيارات' when 'dev' then 'إصلاح أجهزة' else 'أعمال في البيت' end || case when x.brands <> '' then ': ' || x.brands else '' end,
        'taken', exists (select 1 from islah.desks o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from islah.desks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'islah'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
      ('fx_view', 'fx_near', 'fx_count', 'fx_me', 'fx_ask', 'fx_card', 'fx_send', 'fx_set', 'fx_rotate', 'fx_delete', 'fx_add', 'fx_move', 'fx_drop', 'fx_job') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.islah_admin(text, jsonb) from public, anon;
grant execute on function public.islah_admin(text, jsonb) to authenticated;

select islah.publish();
notify pgrst, 'reload schema';
