-- دليل حماة — v1.32.0: «أسعار المحل» (/asaar/): صاحب المحل يكتب منتجاته بالدولار وسعر الصرف، وزبائنه يرون السعر بالليرة فقط من رابط.
--
-- الخصوصية:
--  • مخطط asaar مستقل لا يعرضه PostgREST ولا سياسة قراءة لأحد. كل محل يُفتح برمز في رابط صاحبه (يُخزَّن SHA-256 له).
--  • رابط الزبون لا يعيد الدولار ولا سعر الصرف: التحويل يجري هنا لا في الصفحة. رمزه محفوظ كما هو ليعيد صاحبه نسخه (قراءة فقط).
--  • ربط المحل ببطاقته في الدليل: لا يتم إلا برابط صاحب الرقم (owner_links) الذي ترسله الإدارة. بعدها يصل إلى الزوار في
--    settings.prices = {رقم البطاقة: رمز عرضها} مع المزامنة المعتادة، فيظهر زر «أسعار المحل» في البطاقة.
--  • الجداول خارج نسخة الإدارة الكاملة. الحدود (عدد المحلات والمواد والروابط) في asaar.config وتُعدَّل بأمر واحد (docs/HANDBOOK.md 7-س).

create schema if not exists asaar;
revoke all on schema asaar from public;

create table if not exists asaar.config (
  one       boolean primary key default true check (one),
  open      boolean not null default true,   -- قبول محلات جديدة
  max_shops int not null default 300,
  max_items int not null default 50,
  max_links int not null default 20
);
insert into asaar.config default values on conflict do nothing;

create table if not exists asaar.shops (
  id         serial primary key,
  token_hash text not null unique,
  name       text not null check (char_length(name) between 2 and 60),
  phone      text not null default '' check (phone ~ '^[0-9]{0,15}$'),
  rate       numeric(14, 4) check (rate > 0),
  rate_at    timestamptz,
  step       int  not null default 1 check (step in (1, 5, 10, 25, 50, 100, 500, 1000)),
  cur        text not null default 'ل.س' check (cur in ('ل.س', 'ل.س قديمة', 'ل.س جديدة')),
  card_key   text not null unique,           -- رمز عرض ثابت (قراءة فقط) لبطاقة الدليل وفاتورة صاحب المحل؛ لا يُحسب من الروابط
  listing_id bigint unique references public.listings (id) on delete set null,
  ver        bigint not null default 1,      -- يزيد مع كل تغيير يراه الزبون: صفحته لا تنزّل القائمة إلا إن تغيّر
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists asaar.items (
  id      bigserial primary key,
  shop_id int not null references asaar.shops (id) on delete cascade,
  name    text not null check (char_length(name) between 1 and 80),
  unit    text not null default '' check (char_length(unit) <= 30),
  usd     numeric(12, 4) not null check (usd > 0),
  unique (shop_id, name)
);

create table if not exists asaar.links (
  id         bigserial primary key,
  shop_id    int  not null references asaar.shops (id) on delete cascade,
  token      text not null unique,
  label      text not null check (char_length(label) between 1 and 40),
  created_at timestamptz not null default now()
);
create index if not exists links_shop on asaar.links (shop_id);

insert into private.rate_limits (kind, max_hits) values
  ('asaar_new', 30),       -- محلات جديدة في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('asaar', 3000)          -- طلبات أصحاب المحلات في الساعة لكل عنوان
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

create or replace function asaar.new_token()
returns text language sql volatile as $$
  select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_')
$$;

create or replace function asaar.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

-- السعر بالليرة مقرّباً لأقرب خطوة، ولا ينزل إلى الصفر
create or replace function asaar.syp(p_usd numeric, p_rate numeric, p_step int)
returns numeric language sql immutable as $$
  select case when p_rate is not null then greatest(p_step, round(p_usd * p_rate / p_step) * p_step) end
$$;

create or replace function asaar.clean(p text)
returns text language sql immutable as $$ select btrim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')) $$;

-- المحل من رمز صاحبه، مقفلاً حتى نهاية الطلب (جهازان يكتبان معاً لا يتجاوزان الحد)
create or replace function asaar.shop_of(p_token text)
returns asaar.shops language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  if not private.allow('asaar', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'AS001'; end if;
  select * into s from asaar.shops where token_hash = asaar.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'AS001'; end if;
  return s;
end $$;

create or replace function asaar.state(p_shop int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'name', s.name, 'phone', s.phone, 'rate', s.rate, 'rate_at', s.rate_at,
    'key', s.card_key, 'listing', s.listing_id, 'listing_name', (select l.name from public.listings l where l.id = s.listing_id),
    'step', s.step, 'cur', s.cur, 'max_items', c.max_items, 'max_links', c.max_links,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'unit', i.unit, 'usd', i.usd,
                'syp', asaar.syp(i.usd, s.rate, s.step)) order by i.id), '[]'::jsonb) from asaar.items i where i.shop_id = s.id),
    'links', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'token', l.token, 'label', l.label) order by l.id), '[]'::jsonb)
              from asaar.links l where l.shop_id = s.id))
  from asaar.shops s, asaar.config c where s.id = p_shop
$$;

-- بطاقات لها أسعار جاهزة ← settings.prices (تصل مع المزامنة). لا يُكتب الصف إلا إن تغيّر
create or replace function asaar.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prices', coalesce(jsonb_object_agg(s.listing_id::text, s.card_key), '{}'::jsonb), true
    from asaar.shops s where s.listing_id is not null and s.rate is not null and exists (select 1 from asaar.items i where i.shop_id = s.id)
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function asaar.touch(p_shop int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update asaar.shops set ver = ver + 1, updated_at = now() where id = p_shop;
  perform asaar.publish();
  return asaar.state(p_shop);
end $$;

-- ───────────────────────── الزبون ─────────────────────────

-- الأسعار بالليرة وحدها. stable بلا حدّ معدل (لا تكتب شيئاً)؛ p_ver نسخة ما عند الزبون: إن لم يتغير شيء فالجواب بضعة أحرف
create or replace function public.pr_view(p_key text, p_ver bigint default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when s.ver = p_ver then jsonb_build_object('ok', true, 'same', true)
      else jsonb_build_object('ok', true, 'ver', s.ver, 'name', s.name, 'phone', s.phone, 'cur', s.cur, 'at', s.updated_at,
        'ready', s.rate is not null,
        'items', case when s.rate is null then '[]'::jsonb else
          (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'syp', asaar.syp(i.usd, s.rate, s.step)) order by i.id), '[]'::jsonb)
             from asaar.items i where i.shop_id = s.id) end) end
    from asaar.shops s
    where s.id = coalesce((select l.shop_id from asaar.links l where l.token = p_key), (select k.id from asaar.shops k where k.card_key = p_key))), jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

-- ───────────────────────── صاحب المحل ─────────────────────────

-- حساب جديد: يعيد رمز صاحبه مرة واحدة، ومعه أول رابط للزبائن
create or replace function public.pr_new(p_name text, p_phone text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := asaar.new_token(); c asaar.config; v_id int; nm text := asaar.clean(p_name);
begin
  if char_length(nm) not between 2 and 60 then return jsonb_build_object('ok', false, 'error', 'name'); end if;
  if coalesce(p_phone, '') !~ '^[0-9]{0,15}$' then return jsonb_build_object('ok', false, 'error', 'phone'); end if;
  if not private.allow('asaar_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from asaar.config for update;
  -- حساب فُتح ولم تُكتب فيه مادة خلال شهر لا يحجز مكاناً
  delete from asaar.shops s where s.updated_at < now() - interval '30 days' and not exists (select 1 from asaar.items i where i.shop_id = s.id);
  if not c.open or (select count(*) from asaar.shops) >= c.max_shops then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into asaar.shops (token_hash, card_key, name, phone) values (asaar.hash(tok), asaar.new_token(), nm, coalesce(p_phone, '')) returning id into v_id;
  insert into asaar.links (shop_id, token, label) values (v_id, asaar.new_token(), 'الزبائن');
  return asaar.state(v_id) || jsonb_build_object('token', tok);
end $$;

create or replace function public.pr_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  s := asaar.shop_of(p_token);
  return asaar.state(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.pr_rate(p_token text, p_rate numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  s := asaar.shop_of(p_token);
  if p_rate is null or p_rate = 'NaN' or p_rate < 0.01 or p_rate > 10000000 then return jsonb_build_object('ok', false, 'error', 'rate_bad'); end if;
  update asaar.shops set rate = p_rate, rate_at = now() where id = s.id;
  return asaar.touch(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.pr_shop(p_token text, p_name text, p_phone text, p_step int, p_cur text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  s := asaar.shop_of(p_token);
  if char_length(asaar.clean(p_name)) not between 2 and 60 then return jsonb_build_object('ok', false, 'error', 'name'); end if;
  if coalesce(p_phone, '') !~ '^[0-9]{0,15}$' then return jsonb_build_object('ok', false, 'error', 'phone'); end if;
  update asaar.shops set name = asaar.clean(p_name), phone = coalesce(p_phone, ''), step = p_step, cur = p_cur where id = s.id;
  return asaar.touch(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- إضافة وتعديل: [{id?, name, unit, usd}]. بلا id واسمها موجود: يُحدَّث سعرها. كلها تُحفظ أو لا شيء
create or replace function public.pr_items(p_token text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops; r jsonb; nm text; un text; us numeric; lim int := (select max_items from asaar.config);
begin
  s := asaar.shop_of(p_token);
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    nm := asaar.clean(r->>'name'); un := asaar.clean(r->>'unit');
    if char_length(nm) not between 1 and 80 or char_length(un) > 30 then raise exception using message = 'item_name', errcode = 'AS001'; end if;
    if coalesce(r->>'usd', '') !~ '^[0-9]{1,7}(\.[0-9]{1,6})?$' then raise exception using message = 'usd', errcode = 'AS001'; end if;
    us := round((r->>'usd')::numeric, 4);
    if us <= 0 then raise exception using message = 'usd', errcode = 'AS001'; end if;
    if coalesce(r->>'id', '') ~ '^[0-9]{1,15}$' then
      update asaar.items set name = nm, unit = un, usd = us where id = (r->>'id')::bigint and shop_id = s.id;
      if not found then raise exception using message = 'gone', errcode = 'AS001'; end if;
    else
      insert into asaar.items (shop_id, name, unit, usd) values (s.id, nm, un, us)
        on conflict (shop_id, name) do update set usd = excluded.usd, unit = case when excluded.unit = '' then items.unit else excluded.unit end;
    end if;
  end loop;
  if (select count(*) from asaar.items where shop_id = s.id) > lim then raise exception using message = 'items_full', errcode = 'AS001'; end if;
  return asaar.touch(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when unique_violation then return jsonb_build_object('ok', false, 'error', 'dup');
end $$;

create or replace function public.pr_item_del(p_token text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  s := asaar.shop_of(p_token);
  delete from asaar.items where id = p_id and shop_id = s.id;
  return asaar.touch(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.pr_link_add(p_token text, p_label text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  s := asaar.shop_of(p_token);
  if char_length(asaar.clean(p_label)) not between 1 and 40 then return jsonb_build_object('ok', false, 'error', 'label'); end if;
  if (select count(*) from asaar.links where shop_id = s.id) >= (select max_links from asaar.config) then
    return jsonb_build_object('ok', false, 'error', 'links_full'); end if;
  insert into asaar.links (shop_id, token, label) values (s.id, asaar.new_token(), asaar.clean(p_label));
  return asaar.state(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.pr_link_del(p_token text, p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  s := asaar.shop_of(p_token);
  delete from asaar.links where id = p_id and shop_id = s.id;
  return asaar.state(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- رابط صاحب المحل وصل إلى غيره: رمز جديد يبطل القديم
create or replace function public.pr_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops; tok text := asaar.new_token();
begin
  s := asaar.shop_of(p_token);
  update asaar.shops set token_hash = asaar.hash(tok) where id = s.id;
  return asaar.state(s.id) || jsonb_build_object('token', tok);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.pr_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  s := asaar.shop_of(p_token);
  delete from asaar.shops where id = s.id;
  perform asaar.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── بطاقة الدليل ─────────────────────────

-- p_owner رمز صاحب الرقم من الإدارة، وp_token لوحة محفوظة على الجهاز إن وُجدت. دون p_go يصف ما سيحدث فقط:
--   open لوحة هذه البطاقة نفسها | link ربط لوحة الجهاز بالبطاقة | new لوحة جديدة باسم البطاقة | take للبطاقة لوحة على جهاز آخر (رمز جديد يوقفه)
create or replace function public.pr_card(p_owner text, p_token text default null, p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine asaar.shops; cur asaar.shops; md text; r jsonb; v_id int; tok text;
begin
  if not private.allow('asaar', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;   -- جهازان معاً لا ينشئان لوحتين
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from asaar.shops where listing_id = l.id;
  select * into mine from asaar.shops where token_hash = asaar.hash(p_token);
  md := case when cur.id is not null and cur.id = mine.id then 'open' when cur.id is not null then 'take'
             when mine.id is not null and mine.listing_id is null then 'link' else 'new' end;
  if not coalesce(p_go, false) and md <> 'open' then
    return jsonb_build_object('ok', true, 'mode', md, 'card', l.name, 'shop', mine.name); end if;
  if md = 'open' then return asaar.state(cur.id);
  elsif md = 'link' then
    update asaar.shops set listing_id = l.id where id = mine.id;
    return asaar.touch(mine.id);
  elsif md = 'take' then
    tok := asaar.new_token();
    update asaar.shops set token_hash = asaar.hash(tok) where id = cur.id;
    return asaar.state(cur.id) || jsonb_build_object('token', tok);
  end if;
  r := public.pr_new(left(l.name, 60), case when k.phone ~ '^[0-9]{1,15}$' then k.phone else '' end);
  if not (r->>'ok')::boolean then return r; end if;
  update asaar.shops set listing_id = l.id where token_hash = asaar.hash(r->>'token') returning id into v_id;
  return asaar.touch(v_id) || jsonb_build_object('token', r->>'token');
end $$;

-- صاحب المحل يزيل الزر من بطاقته (لوحته وروابطه تبقى)
create or replace function public.pr_card_off(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  s := asaar.shop_of(p_token);
  update asaar.shops set listing_id = null where id = s.id;
  return asaar.touch(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- الإدارة: هل للبطاقة لوحة أسعار؟ وp_off يفصلها
create or replace function public.admin_prices(p_listing bigint, p_off boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_off then update asaar.shops set listing_id = null where listing_id = p_listing; perform asaar.publish(); end if;
  select jsonb_build_object('name', s.name, 'items', (select count(*) from asaar.items i where i.shop_id = s.id), 'at', s.updated_at) into r
    from asaar.shops s where s.listing_id = p_listing;
  return coalesce(r, '{}'::jsonb);
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f text;
begin
  foreach f in array array['new_token()', 'hash(text)', 'syp(numeric,numeric,int)', 'clean(text)', 'shop_of(text)', 'state(int)', 'touch(int)', 'publish()'] loop
    execute format('revoke all on function asaar.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['pr_view(text,bigint)', 'pr_new(text,text)', 'pr_me(text)', 'pr_rate(text,numeric)', 'pr_shop(text,text,text,int,text)',
    'pr_items(text,jsonb)', 'pr_item_del(text,bigint)', 'pr_link_add(text,text)', 'pr_link_del(text,bigint)', 'pr_rotate(text)', 'pr_delete(text)', 'pr_card(text,text,boolean)', 'pr_card_off(text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

revoke all on function public.admin_prices(bigint, boolean) from public, anon;
grant execute on function public.admin_prices(bigint, boolean) to authenticated;

notify pgrst, 'reload schema';
