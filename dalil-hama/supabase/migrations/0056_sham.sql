-- دليل حماة — v1.49.0: «شام كاش» (/sham/)، برنامج مستقل: صاحب البطاقة يكتب حسابه مرة واحدة، فيستطيع زبائن كل البرامج التحويل إليه (طلب مجيد 25/12).
--
-- الدليل لا يستلم مالاً ولا يعرف من دفع: التحويل في تطبيق شام كاش من الزبون إلى صاحب البطاقة مباشرة، ثم إشعار على واتساب.
-- الفصل: كل ما يخصه في مخطط sham ودوال sm_* وsham_admin، وصفحته في public/sham/. الحذف: supabase/drop/sham.sql.
--   الدليل: سطر settings.prog_sham. البرامج الأخرى: تسأل sm_of(رقم البطاقة)، وإن غاب البرنامج فلا زر.
--   صاحب البطاقة يُعرف بلوحته في أي برنامج (sham.owner)، ولا يُكتب في مخطط برنامج آخر شيء، وبرنامج محذوف يُتجاوز.
-- الأمان: حساب جديد أو مغيَّر لا يظهر للزبائن قبل موافقة الإدارة، ويبقى القديم حتى الموافقة. فمن وصل إليه رابط لوحة لا يحوّل المال إلى نفسه.
-- «اطلب بضاعتك» فيه شام كاش خاص به من قبل (0042، 0043) ولا يتغير.

create schema if not exists sham;
revoke all on schema sham from public;

create table if not exists sham.config (
  one      boolean primary key default true check (one),
  enabled  boolean not null default true,
  progs    text[]  not null default '{mawaed,tahalil,dawa,dorak,qita,islah,khidma,hajz,wafir}'  -- برامج تُعرف بها لوحة صاحب البطاقة
);
insert into sham.config default values on conflict do nothing;

-- code رمز الحساب، holder الاسم كما يظهر في شام كاش، img صورة الرمز (مصغّرة على جهازه). ask_*: ما ينتظر الموافقة
create sequence if not exists sham.asks as int;
create table if not exists sham.accounts (
  id         serial primary key,
  card_id    bigint not null unique references public.listings (id) on update cascade on delete cascade,
  key        text not null unique,                   -- صفحة الدفع
  code       text not null default '',
  holder     text not null default '',
  img        text not null default '',
  phone      text not null default '',               -- واتساب إشعارات الدفع
  live       boolean not null default false,
  ask_key    text not null unique,                   -- معاينة ما ينتظر الموافقة
  ask_code   text not null default '' check (ask_code ~ '^[A-Za-z0-9]{0,64}$'),
  ask_holder text not null default '' check (char_length(ask_holder) <= 60),
  ask_img    text not null default '' check (ask_img = '' or (char_length(ask_img) <= 200000 and ask_img ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$')),
  ask_phone  text not null default '',
  ask_no     int  not null default nextval('sham.asks'),  -- يتغير مع كل طلب: الموافقة على ما رآه المدير بعينه
  asked_at   timestamptz,                            -- فارغ = لا شيء ينتظر
  refused    boolean not null default false,
  updated_at timestamptz not null default now()
);

insert into private.rate_limits (kind, max_hits) values ('sham', 3000), ('sham_new', 60) on conflict (kind) do nothing;

create or replace function sham.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function sham.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

create or replace function sham.tidy(p_text text)
returns text language sql immutable as $$ select btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')) $$;

-- بطاقة صاحب هذه اللوحة، وجواله فيها. لوحة وافقت عليها الإدارة فقط
create or replace function sham.owner(p_prog text, p_token text, out card bigint, out phone text)
language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('sham', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'SM001'; end if;
  if not (select enabled from sham.config) then raise exception using message = 'off', errcode = 'SM001'; end if;
  if p_prog = any((select progs from sham.config)::text[]) and to_regclass(p_prog || '.desks') is not null and sham.hash(p_token) is not null then
    execute format('select d.card_id, d.phone from %I.desks d where d.token_hash = $1 and d.status = ''live''', p_prog) into card, phone using sham.hash(p_token);
  end if;
  if card is null then raise exception using message = 'not_found', errcode = 'SM001'; end if;
end $$;

create or replace function sham.state(p_card bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'live', coalesce(a.live, false), 'key', a.key, 'code', a.code, 'holder', a.holder, 'img', a.img, 'refused', coalesce(a.refused, false),
    'ask', case when a.asked_at is not null then jsonb_build_object('code', a.ask_code, 'holder', a.ask_holder, 'img', a.ask_img, 'at', a.asked_at) end)
  from public.listings l left join sham.accounts a on a.card_id = l.id where l.id = p_card
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md). cats فارغة: لا يُعرض على بطاقة لا حساب لها
create or replace function sham.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_sham', jsonb_build_object('on', c.enabled, 'path', '/sham/', 'icon', 'verified', 'cats', '[]'::jsonb, 'names', '{}'::jsonb, 'title', 'شام كاش',
      'open', 'ادفع بشام كاش', 'mine', 'حساب شام كاش', 'ask', 'أضف حساب شام كاش', 'askNote', '', 'invite', '',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(a.card_id::text, a.key), '{}'::jsonb) from sham.accounts a where a.live) else '{}'::jsonb end), true
    from sham.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

-- ───────────────────────── الزبون ─────────────────────────

-- هل لهذه البطاقة حساب؟ تسأله صفحات البرامج الأخرى
create or replace function public.sm_of(p_card bigint)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('ok', true, 'key', a.key) from sham.accounts a join public.listings l on l.id = a.card_id, sham.config c
    where a.card_id = p_card and a.live and c.enabled and l.status = 'approved'), jsonb_build_object('ok', false, 'error', 'gone'))
$$;

create or replace function public.sm_view(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else coalesce(
    (select jsonb_build_object('ok', true, 'live', true, 'card', l.id, 'name', l.name, 'code', a.code, 'holder', a.holder, 'img', a.img, 'phone', a.phone)
      from sham.accounts a join public.listings l on l.id = a.card_id where a.key = p_key and a.live and l.status = 'approved'),
    (select jsonb_build_object('ok', true, 'live', false, 'card', l.id, 'name', l.name, 'code', a.ask_code, 'holder', a.ask_holder, 'img', a.ask_img, 'phone', a.ask_phone)
      from sham.accounts a join public.listings l on l.id = a.card_id where a.ask_key = p_key and a.asked_at is not null),
    jsonb_build_object('ok', false, 'error', 'gone')) end
  from sham.config c
$$;

-- ───────────────────────── صاحب البطاقة ─────────────────────────

create or replace function public.sm_me(p_prog text, p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  return sham.state((select card from sham.owner(p_prog, p_token)));
exception when sqlstate 'SM001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- يكتب حسابه أو يغيّره: ينتظر الموافقة. p_img فارغ (null) = الصورة الحالية، ونص خالٍ = بلا صورة
create or replace function public.sm_set(p_prog text, p_token text, p_code text, p_holder text, p_img text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record; a sham.accounts; v_code text := regexp_replace(coalesce(p_code, ''), '\s', '', 'g'); v_name text := sham.tidy(p_holder); v_img text; prev text;
begin
  select * into o from sham.owner(p_prog, p_token);
  if char_length(v_name) < 3 then return jsonb_build_object('ok', false, 'error', 'holder'); end if;
  if v_code <> '' and v_code !~ '^[A-Za-z0-9]{8,64}$' then return jsonb_build_object('ok', false, 'error', 'code'); end if;
  if not private.allow('sham_new', 60, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  insert into sham.accounts (card_id, key, ask_key) values (o.card, sham.new_token(), sham.new_token()) on conflict (card_id) do nothing;
  select * into a from sham.accounts where card_id = o.card for update;
  prev := case when a.asked_at is not null then a.ask_img else a.img end;
  v_img := coalesce(p_img, prev);
  if v_code = '' and v_img = '' then raise exception using message = 'empty', errcode = 'SM001'; end if;
  if a.live and a.code = v_code and a.holder = v_name and a.img = v_img and a.phone = o.phone then
    update sham.accounts set asked_at = null, refused = false where id = a.id;
  else
    update sham.accounts set ask_code = v_code, ask_holder = v_name, ask_img = v_img, ask_phone = o.phone, asked_at = now(), ask_no = nextval('sham.asks'), ask_key = sham.new_token(), refused = false, updated_at = now() where id = a.id;
  end if;
  return sham.state(o.card);
exception when sqlstate 'SM001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

create or replace function public.sm_off(p_prog text, p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record;
begin
  select * into o from sham.owner(p_prog, p_token);
  delete from sham.accounts where card_id = o.card;
  perform sham.publish();
  return sham.state(o.card);
exception when sqlstate 'SM001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── الإدارة (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.sham_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a sham.accounts;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into a from sham.accounts where ask_no = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and asked_at is not null for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      update sham.accounts set code = ask_code, holder = ask_holder, img = ask_img, phone = ask_phone, live = true, refused = false, asked_at = null, ask_img = '', ask_key = sham.new_token(), updated_at = now() where id = a.id;
    else update sham.accounts set refused = true, asked_at = null, ask_img = '', ask_key = sham.new_token(), updated_at = now() where id = a.id; end if;
    perform sham.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from sham.accounts where card_id = (p_arg->>'card')::bigint;
    perform sham.publish();
  elsif p_act = 'power' then
    update sham.config set enabled = (p_arg->>'on')::boolean;
    perform sham.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from sham.config), 'live', (select count(*) from sham.accounts where live),
    'card', (select jsonb_build_object('text', 'حساب شام كاش باسم ' || x.holder || case when x.code <> '' then '، رمزه ' || x.code else '، بصورة الرمز' end, 'at', x.updated_at)
      from sham.accounts x where x.live and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.ask_no, 'phone', x.ask_phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.asked_at, 'key', x.ask_key,
        'text', case when x.live then 'تغيير الحساب (كان باسم ' || x.holder || ') إلى: ' else 'حساب جديد: ' end || x.ask_holder || case when x.ask_code <> '' then '، رمزه ' || x.ask_code else '' end || case when x.ask_img <> '' then '، مع صورة الرمز' else '' end,
        'taken', false) order by x.asked_at, x.id), '[]'::jsonb)
      from sham.accounts x join public.listings l on l.id = x.card_id where x.asked_at is not null));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'sham'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('sm_of', 'sm_view', 'sm_me', 'sm_set', 'sm_off') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.sham_admin(text, jsonb) from public, anon;
grant execute on function public.sham_admin(text, jsonb) to authenticated;

select sham.publish();
notify pgrst, 'reload schema';
