-- دليل حماة — v1.36.0: فوق «اطلب بضاعتك» (0042):
--  • صورة رمز شام كاش يضعها صاحب المحل، ويراها الزبون حين يختار الدفع بشام كاش. تُصغَّر على جهاز صاحب المحل قبل الرفع،
--    ولا تُرسل مع قائمة الأسعار (تتحدّث كل 45 ثانية) بل بصمتها فقط، وتُطلب وحدها من pr_sham.
--  • kind بدل food: مطعم meal، ومحلات الطعام الأخرى food، والباقي goods. تتبعه تسميات الأزرار في app.js وasaar.js.
--  • أقسام داخل القائمة (sect): ملحمة تبيع مشاوي جاهزة ولحماً نيئاً ببطاقة واحدة وطلب واحد.

alter table asaar.shops add column if not exists sham_img text not null default '';
alter table asaar.shops drop constraint if exists shops_sham_img;
alter table asaar.shops add constraint shops_sham_img
  check (sham_img = '' or (char_length(sham_img) <= 200000 and sham_img ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$'));

alter table asaar.items add column if not exists sect text not null default '' check (char_length(sect) <= 30);

-- كافيهات، مخابز وحلويات، لحوم ودواجن، بن وضيافة، أجبان وألبان (مثلها FOODS في app.js)
create or replace function asaar.kind(p_cat bigint)
returns text language sql immutable as $$
  select case when p_cat = 7 then 'meal' when p_cat in (8, 9, 11, 62, 104) then 'food' else 'goods' end
$$;

create or replace function asaar.pic(p_img text)
returns text language sql immutable as $$ select case when p_img <> '' then left(md5(p_img), 12) end $$;

create or replace function asaar.state(p_shop int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'name', s.name, 'phone', s.phone, 'rate', s.rate, 'rate_at', s.rate_at,
    'key', s.card_key, 'listing', s.listing_id, 'listing_name', (select l.name from public.listings l where l.id = s.listing_id),
    'kind', asaar.kind((select l.category_id from public.listings l where l.id = coalesce(s.listing_id, s.want_id))),
    'want', s.want_id, 'want_name', (select l.name from public.listings l where l.id = s.want_id), 'sent_at', s.sent_at, 'refused', s.refused,
    'deliver', s.deliver, 'deliver_note', s.deliver_note, 'sham', s.sham, 'sham_name', s.sham_name, 'sham_pic', asaar.pic(s.sham_img),
    'step', s.step, 'cur', s.cur, 'max_items', c.max_items, 'max_links', c.max_links,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'unit', i.unit, 'sect', i.sect, 'usd', i.usd, 'lira', i.lira,
                'syp', asaar.price(i, s)) order by i.id), '[]'::jsonb) from asaar.items i where i.shop_id = s.id),
    'links', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'token', l.token, 'label', l.label) order by l.id), '[]'::jsonb)
              from asaar.links l where l.shop_id = s.id))
  from asaar.shops s, asaar.config c where s.id = p_shop
$$;

create or replace function public.pr_view(p_key text, p_ver bigint default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when s.ver = p_ver then jsonb_build_object('ok', true, 'same', true)
      else jsonb_build_object('ok', true, 'ver', s.ver, 'name', s.name, 'phone', s.phone, 'cur', s.cur, 'at', s.updated_at,
        'ready', asaar.ready(s.id), 'deliver', s.deliver, 'deliver_note', s.deliver_note, 'sham', s.sham, 'sham_name', s.sham_name, 'sham_pic', asaar.pic(s.sham_img),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'sect', i.sect, 'syp', asaar.price(i, s)) order by i.id), '[]'::jsonb)
             from asaar.items i where i.shop_id = s.id and asaar.price(i, s) is not null)) end
    from asaar.shops s
    where s.id = coalesce((select l.shop_id from asaar.links l where l.token = p_key), (select k.id from asaar.shops k where k.card_key = p_key))), jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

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

-- إضافة وتعديل: [{id?, name, unit, sect, usd | lira}]. كلها تُحفظ أو لا شيء
create or replace function public.pr_items(p_token text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops; r jsonb; nm text; un text; sc text; us numeric; li numeric; lim int := (select max_items from asaar.config);
begin
  s := asaar.shop_of(p_token);
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    nm := asaar.clean(r->>'name'); un := asaar.clean(r->>'unit'); sc := asaar.clean(r->>'sect'); us := null; li := null;
    if char_length(nm) not between 1 and 80 or char_length(un) > 30 or char_length(sc) > 30 then raise exception using message = 'item_name', errcode = 'AS001'; end if;
    if coalesce(r->>'lira', '') <> '' then
      if r->>'lira' !~ '^[0-9]{1,11}(\.[0-9]{1,6})?$' then raise exception using message = 'usd', errcode = 'AS001'; end if;
      li := round((r->>'lira')::numeric, 2);
    else
      if coalesce(r->>'usd', '') !~ '^[0-9]{1,7}(\.[0-9]{1,6})?$' then raise exception using message = 'usd', errcode = 'AS001'; end if;
      us := round((r->>'usd')::numeric, 4);
    end if;
    if coalesce(us, li) <= 0 then raise exception using message = 'usd', errcode = 'AS001'; end if;
    if coalesce(r->>'id', '') ~ '^[0-9]{1,15}$' then
      update asaar.items set name = nm, unit = un, sect = sc, usd = us, lira = li where id = (r->>'id')::bigint and shop_id = s.id;
      if not found then raise exception using message = 'gone', errcode = 'AS001'; end if;
    else
      insert into asaar.items (shop_id, name, unit, sect, usd, lira) values (s.id, nm, un, sc, us, li)
        on conflict (shop_id, name) do update set usd = excluded.usd, lira = excluded.lira, unit = case when excluded.unit = '' then items.unit else excluded.unit end,
          sect = case when excluded.sect = '' then items.sect else excluded.sect end;
    end if;
  end loop;
  if (select count(*) from asaar.items where shop_id = s.id) > lim then raise exception using message = 'items_full', errcode = 'AS001'; end if;
  return asaar.touch(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when unique_violation then return jsonb_build_object('ok', false, 'error', 'dup');
end $$;

-- صورة شام كاش لمن معه رابط الأسعار
create or replace function public.pr_sham(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('ok', true, 'img', s.sham_img) from asaar.shops s
    where s.sham_img <> '' and s.id = coalesce((select l.shop_id from asaar.links l where l.token = p_key), (select k.id from asaar.shops k where k.card_key = p_key))),
    jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

-- صاحب المحل يضعها أو يزيلها ('')
create or replace function public.pr_sham_set(p_token text, p_img text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops;
begin
  s := asaar.shop_of(p_token);
  update asaar.shops set sham_img = coalesce(p_img, '') where id = s.id;
  return asaar.touch(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation then return jsonb_build_object('ok', false, 'error', 'pic');
end $$;

do $$
declare f text;
begin
  foreach f in array array['kind(bigint)', 'pic(text)'] loop
    execute format('revoke all on function asaar.%s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['pr_sham(text)', 'pr_sham_set(text,text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
