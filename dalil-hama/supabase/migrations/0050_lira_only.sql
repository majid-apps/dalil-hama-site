-- دليل حماة — v1.44.0: الليرة السورية وحدها (قرار مجيد 25/12، تنفيذاً للقانون الجديد). يُحذف الدولار وسعر الصرف من «اطلب بضاعتك».
--  • مادة كانت بالدولار تأخذ سعرها بالليرة كما كان يراه الزبون لحظة التحويل (سعر الصرف والتقريب المكتوبان في لوحتها)، ثم تُحذف خانة الدولار.
--  • مادة بالدولار لم يكتب صاحبها سعر صرف تبقى في لوحته «بلا سعر» حتى يكتبه بالليرة، ولا تظهر للزبون (ولم تكن تظهر).
-- يُشغَّل مرتين بلا ضرر.

alter table asaar.items drop constraint if exists items_one_price;

do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'asaar' and table_name = 'items' and column_name = 'usd') then
    execute 'update asaar.items i set lira = asaar.syp(i.usd, s.rate, s.step) from asaar.shops s where s.id = i.shop_id and i.lira is null';
  end if;
end $$;

create or replace function asaar.ready(p_shop int)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from asaar.items i where i.shop_id = p_shop and i.lira is not null)
$$;

create or replace function asaar.state(p_shop int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'name', s.name, 'phone', s.phone,
    'key', s.card_key, 'listing', s.listing_id, 'listing_name', (select l.name from public.listings l where l.id = s.listing_id),
    'kind', asaar.kind((select l.category_id from public.listings l where l.id = coalesce(s.listing_id, s.want_id))),
    'want', s.want_id, 'want_name', (select l.name from public.listings l where l.id = s.want_id), 'sent_at', s.sent_at, 'refused', s.refused,
    'deliver', s.deliver, 'deliver_note', s.deliver_note, 'sham', s.sham, 'sham_name', s.sham_name, 'sham_pic', asaar.pic(s.sham_img),
    'step', s.step, 'cur', s.cur, 'max_items', c.max_items, 'max_links', c.max_links,
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'unit', i.unit, 'sect', i.sect, 'syp', i.lira) order by i.id), '[]'::jsonb)
              from asaar.items i where i.shop_id = s.id),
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
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', i.name, 'unit', i.unit, 'sect', i.sect, 'syp', i.lira) order by i.id), '[]'::jsonb)
             from asaar.items i where i.shop_id = s.id and i.lira is not null)) end
    from asaar.shops s
    where s.id = coalesce((select l.shop_id from asaar.links l where l.token = p_key), (select k.id from asaar.shops k where k.card_key = p_key))), jsonb_build_object('ok', false, 'error', 'not_found'))
$$;

-- إضافة وتعديل: [{id?, name, unit, sect, lira}]. كلها تُحفظ أو لا شيء. صفحة قديمة ترسل usd تُرفض، فلا يُقرأ الدولار ليرة
create or replace function public.pr_items(p_token text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s asaar.shops; r jsonb; nm text; un text; sc text; li numeric; lim int := (select max_items from asaar.config);
begin
  s := asaar.shop_of(p_token);
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 500 then
    return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    nm := asaar.clean(r->>'name'); un := asaar.clean(r->>'unit'); sc := asaar.clean(r->>'sect');
    if char_length(nm) not between 1 and 80 or char_length(un) > 30 or char_length(sc) > 30 then raise exception using message = 'item_name', errcode = 'AS001'; end if;
    if coalesce(r->>'lira', '') !~ '^[0-9]{1,11}(\.[0-9]{1,6})?$' then raise exception using message = 'price', errcode = 'AS001'; end if;
    li := round((r->>'lira')::numeric, 2);
    if li <= 0 then raise exception using message = 'price', errcode = 'AS001'; end if;
    if coalesce(r->>'id', '') ~ '^[0-9]{1,15}$' then
      update asaar.items set name = nm, unit = un, sect = sc, lira = li where id = (r->>'id')::bigint and shop_id = s.id;
      if not found then raise exception using message = 'gone', errcode = 'AS001'; end if;
    else
      insert into asaar.items (shop_id, name, unit, sect, lira) values (s.id, nm, un, sc, li)
        on conflict (shop_id, name) do update set lira = excluded.lira, unit = case when excluded.unit = '' then items.unit else excluded.unit end,
          sect = case when excluded.sect = '' then items.sect else excluded.sect end;
    end if;
  end loop;
  if (select count(*) from asaar.items where shop_id = s.id) > lim then raise exception using message = 'items_full', errcode = 'AS001'; end if;
  return asaar.touch(s.id);
exception when sqlstate 'AS001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when unique_violation then return jsonb_build_object('ok', false, 'error', 'dup');
end $$;

drop function if exists public.pr_rate(text, numeric);
drop function if exists asaar.price(asaar.items, asaar.shops);
drop function if exists asaar.syp(numeric, numeric, int);
alter table asaar.items drop column if exists usd;
alter table asaar.shops drop column if exists rate, drop column if exists rate_at;

notify pgrst, 'reload schema';
