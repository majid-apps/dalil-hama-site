-- دليل حماة — v1.61.0: مفتاح إيقاف «اطلب بضاعتك» في الإدارة «البرامج» (طلب مجيد 26/12)، كبقية البرامج.
-- إيقافه يخفي أزرار الطلب والدعوات من البطاقات ويوقف صفحات الزبائن ولوحات المحلات، ولا يحذف شيئاً. تشغيله يعيدها كما كانت.
-- الدليل يعرفه من settings.prices (تفرغ) وsettings.prices_off (لا دعوات). التواقيع والصلاحيات كما هي.

alter table asaar.config add column if not exists enabled boolean not null default true;   -- مفتاح البرنامج كله (من الإدارة)

create or replace function asaar.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prices', coalesce((select jsonb_object_agg(s.listing_id::text, s.card_key) from asaar.shops s where c.enabled and s.listing_id is not null and asaar.ready(s.id)), '{}'::jsonb), true
    from asaar.config c
    union all select 'prices_off', to_jsonb(not c.enabled), true from asaar.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function asaar.shop_of(p_token text)
returns asaar.shops language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  if not private.allow('asaar', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'AS001'; end if;
  if not (select enabled from asaar.config) then raise exception using message = 'off', errcode = 'AS001'; end if;
  select * into s from asaar.shops where token_hash = asaar.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'AS001'; end if;
  return s;
end $$;

create or replace function public.pr_view(p_key text, p_ver bigint default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when not (select enabled from asaar.config) then jsonb_build_object('ok', false, 'error', 'off') when s.ver = p_ver then jsonb_build_object('ok', true, 'same', true)
      else jsonb_build_object('ok', true, 'ver', s.ver, 'name', s.name, 'phone', s.phone, 'cur', s.cur, 'at', s.updated_at,
        'ready', asaar.ready(s.id), 'deliver', s.deliver, 'deliver_note', s.deliver_note, 'sham', s.sham, 'sham_name', s.sham_name, 'sham_pic', asaar.pic(s.sham_img),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'sect', i.sect, 'syp', i.lira) order by i.id), '[]'::jsonb)
             from asaar.items i where i.shop_id = s.id and i.lira is not null)) end
    from asaar.shops s
    where s.id = coalesce((select l.shop_id from asaar.links l where l.token = p_key), (select k.id from asaar.shops k where k.card_key = p_key))), jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

create or replace function public.pr_sham(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('ok', true, 'img', s.sham_img) from asaar.shops s
    where s.sham_img <> '' and (select enabled from asaar.config) and s.id = coalesce((select l.shop_id from asaar.links l where l.token = p_key), (select k.id from asaar.shops k where k.card_key = p_key))),
    jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

create or replace function public.pr_new(p_name text, p_phone text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := asaar.new_token(); c asaar.config; v_id int; nm text := asaar.clean(p_name);
begin
  if not (select enabled from asaar.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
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

create or replace function public.pr_card(p_owner text, p_token text default null, p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine asaar.shops; cur asaar.shops; md text; r jsonb; v_id int; tok text;
begin
  if not private.allow('asaar', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from asaar.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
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

create or replace function public.pr_ask(p_listing bigint, p_token text default null, p_go boolean default false, p_phone text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; mine asaar.shops; r jsonb; v_id int; md text;
begin
  if not private.allow('asaar', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from asaar.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_listing and status = 'approved';
  if not found then return jsonb_build_object('ok', false, 'error', 'card_gone'); end if;
  select * into mine from asaar.shops where token_hash = asaar.hash(p_token);
  if mine.listing_id = l.id or (mine.listing_id is null and mine.want_id = l.id) then return asaar.state(mine.id); end if;
  if exists (select 1 from asaar.shops where listing_id = l.id) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  md := case when mine.id is not null and mine.listing_id is null then 'use' else 'new' end;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', md, 'card', l.name, 'shop', mine.name, 'kind', asaar.kind(l.category_id)); end if;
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

-- الإدارة: حال البرنامج، وp_on يشغّله أو يوقفه
create or replace function public.admin_goods_power(p_on boolean default null)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_on is not null then update asaar.config set enabled = p_on; perform asaar.publish(); end if;
  return (select jsonb_build_object('ok', true, 'on', c.enabled,
    'live', (select count(*) from asaar.shops s where s.listing_id is not null and asaar.ready(s.id)),
    'asks', (select count(*) from asaar.shops s where s.sent_at is not null and s.listing_id is null)) from asaar.config c);
end $$;
revoke all on function public.admin_goods_power(boolean) from public, anon;
grant execute on function public.admin_goods_power(boolean) to authenticated;

select asaar.publish();
notify pgrst, 'reload schema';
