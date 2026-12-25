-- دليل حماة — v1.50.0: «اشترك بالنادي» (/nadi/)، برنامج مستقل للنوادي والمسابح والمراكز الرياضية (القواعد في docs/PROGRAMS.md).
--
-- الفصل: كل ما يخصه في مخطط nadi ودوال nd_* وnadi_admin، وصفحته في public/nadi/. الحذف: supabase/drop/nadi.sql.
-- الفكرة: النادي يكتب اشتراكاته ومواعيده، والزبون يطلب الاشتراك برسالة واتساب، ثم لكل مشترك رقم وبطاقة على جواله: كم بقي، وكم زيارة، وكم عليه.
-- الخصوصية: اسم المشترك ورقمه لا يصلان إلى الخادم أبداً. القاعدة تعرف رقم الاشتراك وتواريخه فقط، والأسماء على جهاز النادي.

create schema if not exists nadi;
revoke all on schema nadi from public;

create table if not exists nadi.config (
  one       boolean primary key default true check (one),
  enabled   boolean not null default true,         -- مفتاح البرنامج كله (من الإدارة)
  max_desks int     not null default 300,
  max_subs  int     not null default 3000,          -- لكل نادٍ
  cats      bigint[] not null default '{43}',        -- نوادٍ رياضية
  names     jsonb   not null default '{}'

);
insert into nadi.config default values on conflict do nothing;

create table if not exists nadi.desks (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,                  -- رمز صفحة البطاقة (عام)
  card_id    bigint not null references public.listings (id) on update cascade on delete cascade,
  status     text not null default 'sent' check (status in ('sent', 'refused', 'live')),  -- live وحدها تظهر
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  plans      jsonb not null default '[]' check (jsonb_typeof(plans) = 'array' and jsonb_array_length(plans) <= 15),  -- [{n الاسم، d الأيام، p السعر، v الزيارات (0 = بلا عدد)}]
  hours      text  not null default '' check (char_length(hours) <= 400),
  note       text not null default '' check (char_length(note) <= 160),
  paused     boolean not null default false,
  sent_at    timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists desks_live on nadi.desks (card_id) where status = 'live';

create table if not exists nadi.subs (
  id         serial primary key,
  desk_id    int  not null references nadi.desks (id) on delete cascade,
  no         int  not null,                         -- رقم المشترك في ناديه
  code_hash  text not null unique,                  -- رابط بطاقته. الرمز يولّده جهاز النادي: إعادة المحاولة لا تكرره
  plan       text not null check (char_length(plan) between 2 and 60),
  d0         date not null,
  d1         date not null,                         -- آخر يوم
  visits     int  not null default 0 check (visits between 0 and 2000),   -- 0 = بلا عدد
  used       int  not null default 0 check (used >= 0),
  due        bigint not null default 0 check (due between 0 and 9999999999),  -- الباقي عليه بالليرة
  frozen     date,                                  -- موقوف منذ
  last_in    date,
  created_at timestamptz not null default now(),
  check (d1 >= d0 and d1 - d0 <= 1500),
  unique (desk_id, no)
);

insert into private.rate_limits (kind, max_hits) values ('nadi_new', 30), ('nadi', 3000) on conflict (kind) do nothing;

create or replace function nadi.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function nadi.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

create or replace function nadi.today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Damascus')::date $$;

create or replace function nadi.tidy(p_text text)
returns text language sql immutable as $$ select btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')) $$;

create or replace function nadi.fits(p_cat bigint, p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_cat = any(c.cats) or exists (select 1 from jsonb_array_elements_text(coalesce(c.names->p_cat::text, '[]'::jsonb)) w where position(w in lower(p_name)) > 0) from nadi.config c
$$;

-- لوحة الرمز مقفلةً، فتغييران من جهازين لا يتداخلان
create or replace function nadi.desk_of(p_token text)
returns nadi.desks language plpgsql security definer set search_path = public as $$
declare d nadi.desks;
begin
  if not private.allow('nadi', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'ND001'; end if;
  if not (select enabled from nadi.config) then raise exception using message = 'off', errcode = 'ND001'; end if;
  select * into d from nadi.desks where token_hash = nadi.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'ND001'; end if;
  return d;
end $$;

create or replace function nadi.face(s nadi.subs)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', s.id, 'no', s.no, 'plan', s.plan, 'd0', s.d0, 'd1', s.d1, 'visits', s.visits, 'used', s.used, 'due', s.due, 'frozen', s.frozen, 'last', s.last_in, 'today', nadi.today(),
    'left', s.d1 - coalesce(s.frozen, greatest(nadi.today(), s.d0)) + 1)
$$;

-- الأسعار والأيام كما يقبلها النموذج، وإلا فـnull
create or replace function nadi.plans(p jsonb)
returns jsonb language plpgsql immutable as $$
declare x jsonb; o jsonb := '[]'; n text; d int; v int; m bigint;
begin
  if jsonb_typeof(p) <> 'array' then return null; end if;
  for x in select * from jsonb_array_elements(p) loop
    n := nadi.tidy(x->>'n'); d := (x->>'d')::int; v := coalesce(nullif(x->>'v', '')::int, 0); m := nullif(x->>'p', '')::bigint;
    if char_length(n) not between 2 and 60 or d is null or d not between 1 and 730 or v not between 0 and 1000 or (m is not null and m not between 1 and 9999999999) then return null; end if;
    o := o || jsonb_build_object('n', n, 'd', d, 'v', v, 'p', m);
  end loop;
  return o;
end $$;

create or replace function nadi.state(p_desk int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'key', d.card_key, 'status', d.status, 'phone', d.phone, 'note', d.note, 'hours', d.hours, 'plans', d.plans, 'paused', d.paused, 'today', nadi.today(),
    'subs', (select coalesce(jsonb_agg(nadi.face(s) - 'today' order by s.id desc), '[]'::jsonb) from nadi.subs s where s.desk_id = d.id))
  from nadi.desks d join public.listings l on l.id = d.card_id where d.id = p_desk
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md)
create or replace function nadi.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_nadi', jsonb_build_object('on', c.enabled, 'path', '/nadi/', 'icon', 'calendar', 'cats', to_jsonb(c.cats), 'names', c.names, 'title', 'اشترك بالنادي',
      'open', 'الاشتراكات والمواعيد', 'mine', 'اشتراكات النادي', 'ask', 'استقبل الاشتراكات من بطاقتك', 'askNote', 'لصاحب النادي: اكتب اشتراكاتك وأسعارها، وتابع من انتهى اشتراكه، ولكل مشترك بطاقة على جواله.',
      'invite', 'صار بإمكان الناس رؤية اشتراكاتكم ومواعيدكم وطلب الاشتراك من بطاقتكم في دليل حماة، ولكم لوحة تذكّركم بمن انتهى اشتراكه.',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb)
                 from nadi.desks d where d.status = 'live' and not d.paused) else '{}'::jsonb end), true
    from nadi.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function nadi.touch(p_desk int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update nadi.desks set updated_at = now() where id = p_desk;
  perform nadi.publish();
  return nadi.state(p_desk);
end $$;

create or replace function nadi.make(p_card bigint, p_phone text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := nadi.new_token(); c nadi.config; v_id int;
begin
  if not private.allow('nadi_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from nadi.config for update;
  delete from nadi.desks d where d.status = 'refused' and d.updated_at < now() - interval '90 days';
  if (select count(*) from nadi.desks) >= c.max_desks then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into nadi.desks (token_hash, card_key, card_id, phone, status, sent_at) values (nadi.hash(tok), nadi.new_token(), p_card, p_phone, p_status, now()) returning id into v_id;
  return nadi.touch(v_id) || jsonb_build_object('token', tok);
end $$;

-- ───────────────────────── الناس ─────────────────────────

create or replace function public.nd_view(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
      jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'address', l.address, 'phone', d.phone, 'note', d.note, 'hours', d.hours, 'plans', d.plans, 'live', d.status = 'live', 'paused', d.paused) end
    from nadi.desks d join public.listings l on l.id = d.card_id, nadi.config c where d.card_key = p_key and l.status = 'approved'), jsonb_build_object('ok', false, 'error', 'gone'))
$$;

-- بطاقة المشترك على جواله. لا اسم فيها: القاعدة لا تعرفه
create or replace function public.nd_sub(p_code text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
      nadi.face(s) || jsonb_build_object('ok', true, 'card', l.id, 'club', l.name, 'phone', d.phone, 'hours', d.hours, 'key', case when d.status = 'live' and not d.paused then d.card_key end) end
    from nadi.subs s join nadi.desks d on d.id = s.desk_id join public.listings l on l.id = d.card_id, nadi.config c where s.code_hash = nadi.hash(p_code)), jsonb_build_object('ok', false, 'error', 'gone'))
$$;

-- ───────────────────────── صاحب البطاقة ─────────────────────────

create or replace function public.nd_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return nadi.state((nadi.desk_of(p_token)).id);
exception when sqlstate 'ND001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- من زر البطاقة: من ضغطه قد لا يكون صاحبها، فلا يظهر شيء قبل موافقة الإدارة
create or replace function public.nd_ask(p_card bigint, p_token text default null, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; d nadi.desks;
begin
  if not private.allow('nadi', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from nadi.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved' and nadi.fits(category_id, name);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into d from nadi.desks where token_hash = nadi.hash(p_token) and card_id = l.id;
  if found then return nadi.state(d.id); end if;
  if exists (select 1 from nadi.desks where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return nadi.make(l.id, p_phone, 'sent');
end $$;

-- برابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. take: اللوحة على جهاز آخر، فتحها هنا يوقفها هناك
create or replace function public.nd_card(p_owner text, p_token text default null, p_phone text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine nadi.desks; cur nadi.desks; md text; tok text; ph text;
begin
  if not private.allow('nadi', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from nadi.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from nadi.desks where card_id = l.id and status = 'live';
  select * into mine from nadi.desks where token_hash = nadi.hash(p_token) and card_id = l.id;
  if cur.id is not null and cur.id = mine.id then return nadi.state(cur.id); end if;
  md := case when cur.id is not null then 'take' when mine.id is not null then 'link' else 'new' end;
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', md, 'name', l.name, 'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if md = 'take' then
    tok := nadi.new_token();
    update nadi.desks set token_hash = nadi.hash(tok) where id = cur.id;
    return nadi.state(cur.id) || jsonb_build_object('token', tok);
  elsif md = 'link' then
    update nadi.desks set status = 'live' where id = mine.id;
    return nadi.touch(mine.id);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return nadi.make(l.id, ph, 'live');
end $$;

create or replace function public.nd_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d nadi.desks;
begin
  d := nadi.desk_of(p_token);
  if d.status <> 'refused' then return nadi.state(d.id); end if;
  if exists (select 1 from nadi.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  update nadi.desks set status = 'sent', sent_at = now() where id = d.id;
  return nadi.state(d.id);
exception when sqlstate 'ND001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.nd_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d nadi.desks; tok text := nadi.new_token();
begin
  d := nadi.desk_of(p_token);
  update nadi.desks set token_hash = nadi.hash(tok) where id = d.id;
  return nadi.state(d.id) || jsonb_build_object('token', tok);
exception when sqlstate 'ND001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.nd_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d nadi.desks;
begin
  d := nadi.desk_of(p_token);
  delete from nadi.desks where id = d.id;
  perform nadi.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'ND001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.nd_set(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d nadi.desks; v jsonb;
begin
  d := nadi.desk_of(p_token);
  if coalesce(p->>'phone', '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  v := nadi.plans(p->'plans'); if v is null then return jsonb_build_object('ok', false, 'error', 'plans'); end if;
  update nadi.desks set phone = p->>'phone', plans = v, hours = btrim(coalesce(p->>'hours', '')), note = nadi.tidy(p->>'note'), paused = coalesce((p->>'paused')::boolean, false) where id = d.id;
  return nadi.touch(d.id);
exception when sqlstate 'ND001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format or invalid_parameter_value then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- مشترك جديد: {code, plan, d0, days, visits, due}. تعيد المشترك وحده، فاللوحة قد تكون كبيرة
create or replace function public.nd_add(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d nadi.desks; s nadi.subs; v_no int; i int := 0;
begin
  d := nadi.desk_of(p_token);
  if nadi.hash(p->>'code') is null then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  select * into s from nadi.subs where code_hash = nadi.hash(p->>'code');
  if found then return case when s.desk_id = d.id then jsonb_build_object('ok', true, 'sub', nadi.face(s)) else jsonb_build_object('ok', false, 'error', 'bad') end; end if;
  if (p->>'d0')::date not between nadi.today() - 400 and nadi.today() + 90 then return jsonb_build_object('ok', false, 'error', 'day'); end if;
  delete from nadi.subs where desk_id = d.id and d1 < nadi.today() - 365 and due = 0 and frozen is null;
  if (select count(*) from nadi.subs where desk_id = d.id) >= (select max_subs from nadi.config) then return jsonb_build_object('ok', false, 'error', 'many'); end if;
  loop
    v_no := 1000 + floor(random() * 9000)::int + case when i > 40 then 10000 + floor(random() * 80000)::int else 0 end; i := i + 1;
    exit when not exists (select 1 from nadi.subs where desk_id = d.id and no = v_no);
  end loop;
  insert into nadi.subs (desk_id, no, code_hash, plan, d0, d1, visits, due) values (d.id, v_no, nadi.hash(p->>'code'), nadi.tidy(p->>'plan'), (p->>'d0')::date, (p->>'d0')::date + (p->>'days')::int - 1, coalesce((p->>'visits')::int, 0), coalesce((p->>'due')::bigint, 0)) returning * into s;
  return jsonb_build_object('ok', true, 'sub', nadi.face(s));
exception when sqlstate 'ND001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format or invalid_parameter_value then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- p_do: in {force} | out | renew {was, plan, days, visits, due} | ice | melt | due {due} | edit {plan, d0, d1, visits, used} | link {code} | del
create or replace function public.nd_do(p_token text, p_id int, p_do text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d nadi.desks; s nadi.subs; t date := nadi.today();
begin
  d := nadi.desk_of(p_token);
  select * into s from nadi.subs where id = p_id and desk_id = d.id for update;
  if not found then return case when p_do = 'del' then jsonb_build_object('ok', true, 'gone', p_id) else jsonb_build_object('ok', false, 'error', 'no_sub') end; end if;
  if p_do = 'in' then
    if s.frozen is not null then return jsonb_build_object('ok', false, 'error', 'frozen'); end if;
    if s.d1 < t then return jsonb_build_object('ok', false, 'error', 'ended'); end if;
    if s.d0 > t then return jsonb_build_object('ok', false, 'error', 'early'); end if;
    if s.visits > 0 and s.used >= s.visits then return jsonb_build_object('ok', false, 'error', 'used'); end if;
    if s.last_in = t and not coalesce((p->>'force')::boolean, false) then return jsonb_build_object('ok', false, 'error', 'again'); end if;
    update nadi.subs set used = used + 1, last_in = t where id = s.id returning * into s;
  elsif p_do = 'out' then
    update nadi.subs set used = greatest(used - 1, 0), last_in = null where id = s.id returning * into s;
  elsif p_do = 'renew' then
    -- was: آخر يوم كما يراه الجهاز. إعادة الإرسال بعد انقطاع لا تجدد مرتين
    if (p->>'was')::date is distinct from s.d1 then return jsonb_build_object('ok', false, 'error', 'changed') || jsonb_build_object('sub', nadi.face(s)); end if;
    if (p->>'days')::int not between 1 and 730 then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
    if s.d1 >= t or s.frozen is not null then   -- ما زال جارياً: تُضاف المدة والزيارات إلى ما بقي
      update nadi.subs set plan = nadi.tidy(p->>'plan'), d1 = coalesce(d1, t) + (p->>'days')::int, visits = case when (p->>'visits')::int = 0 then 0 when visits = 0 then used + (p->>'visits')::int else visits + (p->>'visits')::int end, due = (p->>'due')::bigint where id = s.id returning * into s;
    else
      update nadi.subs set plan = nadi.tidy(p->>'plan'), d0 = t, d1 = t + (p->>'days')::int - 1, visits = (p->>'visits')::int, used = 0, due = (p->>'due')::bigint where id = s.id returning * into s;
    end if;
  elsif p_do = 'ice' then
    if s.d1 < t then return jsonb_build_object('ok', false, 'error', 'ended'); end if;
    update nadi.subs set frozen = coalesce(frozen, greatest(t, d0)) where id = s.id returning * into s;
  elsif p_do = 'melt' then
    update nadi.subs set d1 = d1 + greatest(t - frozen, 0), frozen = null where id = s.id and frozen is not null;
    select * into s from nadi.subs where id = s.id;
  elsif p_do = 'due' then update nadi.subs set due = (p->>'due')::bigint where id = s.id returning * into s;
  elsif p_do = 'edit' then update nadi.subs set plan = nadi.tidy(p->>'plan'), d0 = (p->>'d0')::date, d1 = (p->>'d1')::date, visits = (p->>'visits')::int, used = (p->>'used')::int where id = s.id returning * into s;
  elsif p_do = 'link' then
    if nadi.hash(p->>'code') is null then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
    update nadi.subs set code_hash = nadi.hash(p->>'code') where id = s.id returning * into s;
  elsif p_do = 'del' then delete from nadi.subs where id = s.id; return jsonb_build_object('ok', true, 'gone', p_id);
  else return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  return jsonb_build_object('ok', true, 'sub', nadi.face(s));
exception when sqlstate 'ND001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when unique_violation or check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range or datetime_field_overflow or invalid_datetime_format or invalid_parameter_value then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- ───────────────────────── الإدارة (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.nadi_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d nadi.desks;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from nadi.desks where id = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from nadi.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update nadi.desks set status = 'live' where id = d.id;
    else update nadi.desks set status = 'refused', updated_at = now() where id = d.id; end if;
    perform nadi.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from nadi.desks where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform nadi.publish();
  elsif p_act = 'power' then
    update nadi.config set enabled = (p_arg->>'on')::boolean;
    perform nadi.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from nadi.config),
    'live', (select count(*) from nadi.desks where status = 'live'),
    'card', (select jsonb_build_object('text', case when x.paused then 'متوقف مؤقتاً، ' else '' end || (select count(*) from nadi.subs s where s.desk_id = x.id and s.d1 >= nadi.today()) || ' اشتراك جارٍ', 'at', x.updated_at)
      from nadi.desks x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', 'يريد استقبال الاشتراكات، وكتب ' || jsonb_array_length(x.plans) || ' منها',
        'taken', exists (select 1 from nadi.desks o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from nadi.desks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'nadi'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('nd_view', 'nd_sub', 'nd_me', 'nd_ask', 'nd_card', 'nd_send', 'nd_rotate', 'nd_delete', 'nd_set', 'nd_add', 'nd_do') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.nadi_admin(text, jsonb) from public, anon;
grant execute on function public.nadi_admin(text, jsonb) to authenticated;

select nadi.publish();
notify pgrst, 'reload schema';
