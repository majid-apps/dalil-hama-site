-- دليل حماة — v1.33.0: «اطلب بضاعتك». فوق «أسعار المحل» (0041):
--  • المادة تُسعَّر بالليرة مباشرة أو بالدولار (يُحوَّل بسعر الصرف كما كان).
--  • صاحب بطاقة يفتح لوحته من بطاقته نفسها ويضيف بضاعته ثم يطلب نشرها. لا يظهر شيء على البطاقة قبل موافقة الإدارة:
--    من يفتح البطاقة قد لا يكون صاحبها. الربط برابط صاحب الرقم (pr_card) يبقى كما هو بلا موافقة ثانية.
--  • التوصيل وحساب شام كاش يكتبهما صاحب المحل ليراهما الزبون. الطلب نفسه يُرسل بواتساب ولا يُحفظ هنا، والدليل لا يستلم مالاً.

alter table asaar.items alter column usd drop not null;
alter table asaar.items add column if not exists lira numeric(14, 2) check (lira > 0);
alter table asaar.items drop constraint if exists items_one_price;
alter table asaar.items add constraint items_one_price check (num_nonnulls(usd, lira) = 1);

alter table asaar.shops
  add column if not exists deliver      boolean not null default false,
  add column if not exists deliver_note text not null default '' check (char_length(deliver_note) <= 80),
  add column if not exists sham         text not null default '' check (sham ~ '^[A-Za-z0-9]{0,64}$'),
  add column if not exists sham_name    text not null default '' check (char_length(sham_name) <= 60),
  add column if not exists want_id      bigint references public.listings (id) on delete set null,  -- بطاقة يطلب صاحبها النشر عليها
  add column if not exists sent_at      timestamptz,                                               -- ضغط «انشر»: بانتظار الإدارة
  add column if not exists refused      boolean not null default false;

-- بقالية لا تكفيها 50 مادة. لا يُمسّ حدّ عدّلته الإدارة
alter table asaar.config alter column max_items set default 200;
update asaar.config set max_items = 200 where max_items = 50;

-- سعر المادة عند الزبون: الليرة كما كُتبت، أو تحويل الدولار، أو فارغ إن لم يُكتب سعر الصرف
create or replace function asaar.price(i asaar.items, s asaar.shops)
returns numeric language sql immutable as $$ select coalesce(i.lira, asaar.syp(i.usd, s.rate, s.step)) $$;

create or replace function asaar.ready(p_shop int)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from asaar.items i join asaar.shops s on s.id = i.shop_id where s.id = p_shop and (i.lira is not null or s.rate is not null))
$$;

create or replace function asaar.state(p_shop int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'name', s.name, 'phone', s.phone, 'rate', s.rate, 'rate_at', s.rate_at,
    'key', s.card_key, 'listing', s.listing_id, 'listing_name', (select l.name from public.listings l where l.id = s.listing_id),
    'food', coalesce((select l.category_id = 7 from public.listings l where l.id = coalesce(s.listing_id, s.want_id)), false),
    'want', s.want_id, 'want_name', (select l.name from public.listings l where l.id = s.want_id), 'sent_at', s.sent_at, 'refused', s.refused,
    'deliver', s.deliver, 'deliver_note', s.deliver_note, 'sham', s.sham, 'sham_name', s.sham_name,
    'step', s.step, 'cur', s.cur, 'max_items', c.max_items, 'max_links', c.max_links,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'unit', i.unit, 'usd', i.usd, 'lira', i.lira,
                'syp', asaar.price(i, s)) order by i.id), '[]'::jsonb) from asaar.items i where i.shop_id = s.id),
    'links', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'token', l.token, 'label', l.label) order by l.id), '[]'::jsonb)
              from asaar.links l where l.shop_id = s.id))
  from asaar.shops s, asaar.config c where s.id = p_shop
$$;

create or replace function asaar.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prices', coalesce(jsonb_object_agg(s.listing_id::text, s.card_key), '{}'::jsonb), true
    from asaar.shops s where s.listing_id is not null and asaar.ready(s.id)
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

-- الزبون: الليرة وحدها، ومعها طريقة الاستلام والدفع. مادة بالدولار بلا سعر صرف لا تظهر
create or replace function public.pr_view(p_key text, p_ver bigint default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when s.ver = p_ver then jsonb_build_object('ok', true, 'same', true)
      else jsonb_build_object('ok', true, 'ver', s.ver, 'name', s.name, 'phone', s.phone, 'cur', s.cur, 'at', s.updated_at,
        'ready', asaar.ready(s.id), 'deliver', s.deliver, 'deliver_note', s.deliver_note, 'sham', s.sham, 'sham_name', s.sham_name,
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'syp', asaar.price(i, s)) order by i.id), '[]'::jsonb)
             from asaar.items i where i.shop_id = s.id and asaar.price(i, s) is not null)) end
    from asaar.shops s
    where s.id = coalesce((select l.shop_id from asaar.links l where l.token = p_key), (select k.id from asaar.shops k where k.card_key = p_key))), jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

-- إضافة وتعديل: [{id?, name, unit, usd | lira}]. كلها تُحفظ أو لا شيء
create or replace function public.pr_items(p_token text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops; r jsonb; nm text; un text; us numeric; li numeric; lim int := (select max_items from asaar.config);
begin
  s := asaar.shop_of(p_token);
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    nm := asaar.clean(r->>'name'); un := asaar.clean(r->>'unit'); us := null; li := null;
    if char_length(nm) not between 1 and 80 or char_length(un) > 30 then raise exception using message = 'item_name', errcode = 'AS001'; end if;
    if coalesce(r->>'lira', '') <> '' then
      if r->>'lira' !~ '^[0-9]{1,11}(\.[0-9]{1,6})?$' then raise exception using message = 'usd', errcode = 'AS001'; end if;
      li := round((r->>'lira')::numeric, 2);
    else
      if coalesce(r->>'usd', '') !~ '^[0-9]{1,7}(\.[0-9]{1,6})?$' then raise exception using message = 'usd', errcode = 'AS001'; end if;
      us := round((r->>'usd')::numeric, 4);
    end if;
    if coalesce(us, li) <= 0 then raise exception using message = 'usd', errcode = 'AS001'; end if;
    if coalesce(r->>'id', '') ~ '^[0-9]{1,15}$' then
      update asaar.items set name = nm, unit = un, usd = us, lira = li where id = (r->>'id')::bigint and shop_id = s.id;
      if not found then raise exception using message = 'gone', errcode = 'AS001'; end if;
    else
      insert into asaar.items (shop_id, name, unit, usd, lira) values (s.id, nm, un, us, li)
        on conflict (shop_id, name) do update set usd = excluded.usd, lira = excluded.lira, unit = case when excluded.unit = '' then items.unit else excluded.unit end;
    end if;
  end loop;
  if (select count(*) from asaar.items where shop_id = s.id) > lim then raise exception using message = 'items_full', errcode = 'AS001'; end if;
  return asaar.touch(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when unique_violation then return jsonb_build_object('ok', false, 'error', 'dup');
end $$;

-- التوصيل وشام كاش
create or replace function public.pr_order(p_token text, p_deliver boolean, p_note text, p_sham text, p_sham_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  s := asaar.shop_of(p_token);
  update asaar.shops set deliver = p_deliver, deliver_note = asaar.clean(p_note), sham = regexp_replace(coalesce(p_sham, ''), '\s', '', 'g'),
    sham_name = asaar.clean(p_sham_name) where id = s.id;
  return asaar.touch(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'order_bad');
end $$;

-- «هل تريد إضافة بضاعتك؟» من البطاقة. دون p_go يصف ما سيحدث فقط:
--   open لوحة هذا الجهاز لهذه البطاقة | use لوحة الجهاز (غير المربوطة) تُطلب للبطاقة | new لوحة جديدة باسمها
create or replace function public.pr_ask(p_listing bigint, p_token text default null, p_go boolean default false, p_phone text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; mine asaar.shops; r jsonb; v_id int; md text;
begin
  if not private.allow('asaar', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into l from public.listings where id = p_listing and status = 'approved';
  if not found then return jsonb_build_object('ok', false, 'error', 'card_gone'); end if;
  select * into mine from asaar.shops where token_hash = asaar.hash(p_token);
  if mine.listing_id = l.id or (mine.listing_id is null and mine.want_id = l.id) then return asaar.state(mine.id); end if;
  if exists (select 1 from asaar.shops where listing_id = l.id) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  md := case when mine.id is not null and mine.listing_id is null then 'use' else 'new' end;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', md, 'card', l.name, 'shop', mine.name, 'food', coalesce(l.category_id = 7, false)); end if;
  if md = 'use' then
    update asaar.shops set want_id = l.id, sent_at = null, refused = false where id = mine.id;
    return asaar.state(mine.id);
  end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  r := public.pr_new(left(l.name, 60), p_phone);
  if not (r->>'ok')::boolean then return r; end if;
  update asaar.shops set want_id = l.id where token_hash = asaar.hash(r->>'token') returning id into v_id;
  return asaar.state(v_id) || jsonb_build_object('token', r->>'token');
end $$;

-- انتهى من بضاعته: تصل إلى الإدارة
create or replace function public.pr_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  s := asaar.shop_of(p_token);
  if s.want_id is null or s.listing_id is not null then return jsonb_build_object('ok', false, 'error', 'card_gone'); end if;
  if exists (select 1 from asaar.shops where listing_id = s.want_id) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if s.phone !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  if not asaar.ready(s.id) then return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  update asaar.shops set sent_at = coalesce(sent_at, now()), refused = false where id = s.id;
  return asaar.state(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- الربط برابط صاحب الرقم يغني عن الطلب
create or replace function asaar.linked()
returns trigger language plpgsql as $$
begin
  if new.listing_id is not null then new.want_id := null; new.sent_at := null; new.refused := false; end if;
  return new;
end $$;
drop trigger if exists shops_linked on asaar.shops;
create trigger shops_linked before update of listing_id on asaar.shops for each row execute function asaar.linked();

-- ───────────────────────── الإدارة ─────────────────────────
create or replace function public.admin_goods()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'phone', s.phone, 'card', l.id, 'card_name', l.name,
      'card_phones', to_jsonb(l.phones), 'items', (select count(*) from asaar.items i where i.shop_id = s.id), 'at', s.sent_at, 'key', s.card_key,
      'taken', exists (select 1 from asaar.shops o where o.listing_id = l.id)) order by s.sent_at, s.id), '[]'::jsonb)
    from asaar.shops s join public.listings l on l.id = s.want_id where s.sent_at is not null and s.listing_id is null);
end $$;

-- p_card البطاقة التي رآها مجيد: إن غيّرها صاحب الطلب بعدها لا تُنشر على غيرها
create or replace function public.admin_goods_decide(p_shop int, p_card bigint, p_ok boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into s from asaar.shops where id = p_shop and want_id = p_card and sent_at is not null and listing_id is null for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if p_ok then
    if exists (select 1 from asaar.shops where listing_id = p_card) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
    update asaar.shops set listing_id = p_card where id = s.id;
    perform asaar.touch(s.id);
  else
    update asaar.shops set sent_at = null, refused = true where id = s.id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

do $$
declare f text;
begin
  foreach f in array array['price(asaar.items,asaar.shops)', 'ready(int)', 'linked()'] loop
    execute format('revoke all on function asaar.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['pr_order(text,boolean,text,text,text)', 'pr_ask(bigint,text,boolean,text)', 'pr_send(text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
  foreach f in array array['admin_goods()', 'admin_goods_decide(int,bigint,boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
