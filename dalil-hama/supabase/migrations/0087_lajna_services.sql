-- دليل حماة — «خدمات أهل الحي» (طلب مجيد 26/12): برنامج عام، ولا خدمة مفعّلة حتى تفعّلها اللجنة (المازوت والغاز والخبز والمساعدات أو خدمة باسم تكتبه).
-- كل خدمة حملة في lajna.campaigns بقائمتها ودفعاتها. حملات المازوت الفارغة التي أُنشئت تلقائياً تُزال. آمنة للإعادة.

-- الحملة المقصودة: بنوعها، وبلا نوع أولى خدمات اللجنة (المازوت إن وُجد)
create or replace function lajna.svc(p_committee int, p_kind text default '')
returns int language sql stable security definer set search_path = public as $$
  select id from lajna.campaigns where committee_id = p_committee and (coalesce(p_kind, '') = '' or kind = p_kind)
  order by (kind <> 'mazout'), id limit 1
$$;
create or replace function lajna.services(p_committee int)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'title', title, 'open', open) order by (kind <> 'mazout'), id), '[]'::jsonb)
  from lajna.campaigns where committee_id = p_committee
$$;
revoke all on function lajna.svc(int, text) from public, anon, authenticated;
revoke all on function lajna.services(int) from public, anon, authenticated;

drop function if exists public.lj_register(text,text,text,text,text,integer,text,text);
drop function if exists public.lj_status(text,text,text);
drop function if exists public.lj_confirm(text,text,text);
drop function if exists public.lj_list(text,text,text,integer,text,integer);
drop function if exists public.lj_import(text,jsonb);
drop function if exists public.lj_batch_create(text,text,integer,integer,text,text,date,text,text,text);
drop function if exists public.lj_campaign_open(text,boolean);
drop function if exists public.lj_me(text);
drop function if exists public.lj_info(text,text);

CREATE OR REPLACE FUNCTION public.lj_register(p_slug text, p_key text, p_name text, p_nid text, p_phone text, p_family integer, p_bldg text, p_street text DEFAULT ''::text, p_kind text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  rf text;
  k  lajna.campaigns;
  nm text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  nd text := lajna.digits(p_nid);
  ph text := lajna.digits(p_phone);
  bl text := btrim(lajna.west(p_bldg));
  st text := btrim(lajna.west(p_street));
begin
  if not private.allow('lajna', 300, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into k from lajna.campaigns where id = (select lajna.svc(c.id, p_kind) from lajna.committees c
    where c.slug = p_slug and c.reg_key = p_key and c.active);
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not k.open then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  if char_length(nm) not between 5 and 80 or array_length(string_to_array(nm, ' '), 1) < 3 then
    return jsonb_build_object('ok', false, 'error', 'name'); end if;
  if nd !~ '^[0-9]{11}$' then return jsonb_build_object('ok', false, 'error', 'nid'); end if;
  if char_length(ph) not between 9 and 15 then return jsonb_build_object('ok', false, 'error', 'phone'); end if;
  if p_family is null or p_family not between 1 and 40 then return jsonb_build_object('ok', false, 'error', 'family'); end if;
  if char_length(bl) not between 1 and 60 then return jsonb_build_object('ok', false, 'error', 'bldg'); end if;
  if char_length(st) > 80 then return jsonb_build_object('ok', false, 'error', 'street'); end if;
  insert into lajna.regs (campaign_id, full_name, nid, phone, family, bldg, street)
    values (k.id, nm, nd, ph, p_family, bl, st)
    on conflict (campaign_id, nid) do nothing
    returning ref into rf;
  if not found then return jsonb_build_object('ok', false, 'error', 'dup'); end if;
  return jsonb_build_object('ok', true, 'ref', rf);
end $function$
;;

CREATE OR REPLACE FUNCTION public.lj_status(p_slug text, p_key text, p_nid text, p_kind text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k lajna.campaigns; r lajna.regs; nd text := lajna.digits(p_nid);
begin
  if not private.allow('lajna_chk', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into k from lajna.campaigns where id = (select lajna.svc(c.id, p_kind) from lajna.committees c
    where c.slug = p_slug and c.reg_key = p_key and c.active);
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into r from lajna.regs where campaign_id = k.id and nid = nd;
  if not found then return jsonb_build_object('ok', true, 'found', false); end if;
  return lajna.status_json(r);
end $function$
;;

CREATE OR REPLACE FUNCTION public.lj_confirm(p_slug text, p_key text, p_nid text, p_kind text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k lajna.campaigns; nd text := lajna.digits(p_nid);
begin
  if not private.allow('lajna_chk', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into k from lajna.campaigns where id = (select lajna.svc(c.id, p_kind) from lajna.committees c
    where c.slug = p_slug and c.reg_key = p_key and c.active);
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update lajna.regs set confirmed_at = coalesce(confirmed_at, now())
    where campaign_id = k.id and nid = nd and status in ('batch', 'delivered');
  if not found then return jsonb_build_object('ok', false, 'error', 'not_eligible'); end if;
  return jsonb_build_object('ok', true);
end $function$
;;

CREATE OR REPLACE FUNCTION public.lj_my(p_slug text, p_key text, p_ref text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k lajna.campaigns; r lajna.regs;
begin
  if not private.allow('lajna_chk', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select k2.* into k from lajna.campaigns k2 join lajna.committees c on c.id = k2.committee_id join lajna.regs g on g.campaign_id = k2.id
    where c.slug = p_slug and c.reg_key = p_key and c.active and g.ref = coalesce(p_ref, '');
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into r from lajna.regs where campaign_id = k.id and ref = coalesce(p_ref, '');
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return lajna.status_json(r) || jsonb_build_object('kind', k.kind, 'title', k.title);
end $function$
;;

CREATE OR REPLACE FUNCTION public.lj_my_confirm(p_slug text, p_key text, p_ref text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare k lajna.campaigns;
begin
  if not private.allow('lajna_chk', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select k2.* into k from lajna.campaigns k2 join lajna.committees c on c.id = k2.committee_id join lajna.regs g on g.campaign_id = k2.id
    where c.slug = p_slug and c.reg_key = p_key and c.active and g.ref = coalesce(p_ref, '');
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update lajna.regs set confirmed_at = coalesce(confirmed_at, now())
    where campaign_id = k.id and ref = coalesce(p_ref, '') and status in ('batch', 'delivered');
  if not found then return jsonb_build_object('ok', false, 'error', 'not_eligible'); end if;
  return jsonb_build_object('ok', true);
end $function$
;;

CREATE OR REPLACE FUNCTION public.lj_list(p_token text, p_status text DEFAULT 'waiting'::text, p_sort text DEFAULT 'time'::text, p_batch integer DEFAULT NULL::integer, p_q text DEFAULT ''::text, p_limit integer DEFAULT 500, p_kind text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m lajna.members; k lajna.campaigns; q text := btrim(coalesce(p_q, '')); out jsonb;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into k from lajna.campaigns where id = lajna.svc(m.committee_id, p_kind);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.ord), '[]'::jsonb) into out from (
    select r.id, r.full_name as name, r.nid, r.phone, r.family, r.bldg, r.street, r.status, r.batch_id,
           r.created_at as at, r.note, (r.confirmed_at is not null) as confirmed, r.ref,
           (r.notified_at is not null and (r.delivered_at is null or r.notified_at > r.delivered_at)) as notified,
           row_number() over (order by
             case when p_sort = 'street' then lajna.natural(r.street) end, case when p_sort = 'street' then lajna.natural(r.bldg) end,
             case when p_sort = 'bldg' then lajna.natural(r.bldg) end, case when p_sort = 'bldg' then lajna.natural(r.street) end,
             case when p_sort = 'family' then -r.family end, r.created_at, r.id) as ord
    from lajna.regs r
    where r.campaign_id = k.id
      and (p_status = 'all' or r.status = p_status)
      and (p_batch is null or r.batch_id = p_batch)
      and (q = '' or r.full_name ilike '%' || q || '%' or r.nid like '%' || lajna.digits(q) || '%' and lajna.digits(q) <> ''
           or r.bldg ilike '%' || q || '%' or r.street ilike '%' || q || '%' or r.phone like '%' || lajna.digits(q) || '%' and lajna.digits(q) <> '')
    order by ord
    limit least(greatest(coalesce(p_limit, 500), 1), 1000)
  ) x;
  return jsonb_build_object('ok', true, 'rows', out);
end $function$
;;

CREATE OR REPLACE FUNCTION public.lj_import(p_token text, p_rows jsonb, p_kind text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m lajna.members; k lajna.campaigns; ins int; tot int; bad jsonb;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 2000 then
    return jsonb_build_object('ok', false, 'error', 'rows'); end if;
  select * into k from lajna.campaigns where id = lajna.svc(m.committee_id, p_kind);
  if k.id is null then return jsonb_build_object('ok', false, 'error', 'no_service'); end if;
  create temp table _lj on commit drop as
    select e.i, btrim(regexp_replace(coalesce(x.name, ''), '\s+', ' ', 'g')) as name, lajna.digits(x.nid) as nid,
           lajna.digits(x.phone) as phone, case when lajna.digits(x.family) ~ '^[0-9]{1,2}$' then lajna.digits(x.family)::int end as family,
           btrim(lajna.west(x.bldg)) as bldg, btrim(lajna.west(x.street)) as street
    from jsonb_array_elements(p_rows) with ordinality as e(x, i),
         jsonb_to_record(e.x) as x(name text, nid text, phone text, family text, bldg text, street text);
  select count(*), coalesce(jsonb_agg(i order by i) filter (where not ok), '[]'::jsonb) into tot, bad from (
    select i, (char_length(name) >= 3 and nid ~ '^[0-9]{11}$' and family between 1 and 40) as ok from _lj) q;
  insert into lajna.regs (campaign_id, full_name, nid, phone, family, bldg, street, source)
    select k.id, left(name, 80), nid, left(phone, 15), family, left(bldg, 60), left(street, 80), 'import' from _lj
    where char_length(name) >= 3 and nid ~ '^[0-9]{11}$' and family between 1 and 40
    on conflict (campaign_id, nid) do nothing;
  get diagnostics ins = row_count;
  return jsonb_build_object('ok', true, 'total', tot, 'added', ins, 'bad', bad);
end $function$
;;

CREATE OR REPLACE FUNCTION public.lj_batch_create(p_token text, p_title text, p_liters integer, p_count integer, p_sort text DEFAULT 'time'::text, p_source text DEFAULT ''::text, p_day date DEFAULT NULL::date, p_place text DEFAULT ''::text, p_when text DEFAULT ''::text, p_qty text DEFAULT ''::text, p_kind text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m lajna.members; k lajna.campaigns; b lajna.batches; n int;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_count is null or p_count not between 1 and 1000 then return jsonb_build_object('ok', false, 'error', 'count'); end if;
  select * into k from lajna.campaigns where id = lajna.svc(m.committee_id, p_kind) for update;   -- عضوان ينشئان دفعتين معاً: الثانية تأخذ من بعد الأولى
  if k.id is null then return jsonb_build_object('ok', false, 'error', 'no_service'); end if;
  insert into lajna.batches (campaign_id, title, liters, source, day, place, when_text, qty)
    values (k.id, left(btrim(coalesce(p_title, '')), 80), nullif(p_liters, 0), left(btrim(coalesce(p_source, '')), 30),
            coalesce(p_day, (now() at time zone 'Asia/Damascus')::date),
            left(btrim(coalesce(p_place, '')), 100), left(btrim(coalesce(p_when, '')), 100), left(btrim(coalesce(p_qty, '')), 100))
    returning * into b;
  with pick as (
    select r.id from lajna.regs r where r.campaign_id = k.id and r.status = 'waiting'
    order by case when p_sort = 'street' then lajna.natural(r.street) end, case when p_sort = 'street' then lajna.natural(r.bldg) end,
             case when p_sort = 'bldg' then lajna.natural(r.bldg) end, case when p_sort = 'bldg' then lajna.natural(r.street) end,
             case when p_sort = 'family' then -r.family end, r.created_at, r.id
    limit p_count for update)
  update lajna.regs r set status = 'batch', batch_id = b.id, confirmed_at = null, notified_at = null from pick where r.id = pick.id;
  get diagnostics n = row_count;
  if n = 0 then delete from lajna.batches where id = b.id; return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  return jsonb_build_object('ok', true, 'batch', b.id, 'n', n);
end $function$
;;

CREATE OR REPLACE FUNCTION public.lj_campaign_open(p_token text, p_open boolean, p_kind text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m lajna.members;
begin
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update lajna.campaigns set open = coalesce(p_open, true) where id = lajna.svc(m.committee_id, p_kind);
  return jsonb_build_object('ok', true);
end $function$
;;

CREATE OR REPLACE FUNCTION public.lj_me(p_token text, p_kind text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare m lajna.members; c lajna.committees; k lajna.campaigns;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into c from lajna.committees where id = m.committee_id;
  select * into k from lajna.campaigns where id = lajna.svc(c.id, p_kind);
  return jsonb_build_object('ok', true, 'role', m.role, 'label', m.label, 'committee', c.name, 'slug', c.slug,
    'open', coalesce(k.open, false), 'reg_key', c.reg_key, 'kind', k.kind, 'title', k.title, 'services', lajna.services(c.id),
    'waiting',   (select count(*) from lajna.regs where campaign_id = k.id and status = 'waiting'),
    'batch',     (select count(*) from lajna.regs where campaign_id = k.id and status = 'batch'),
    'delivered', (select count(*) from lajna.regs where campaign_id = k.id and status = 'delivered'),
    'confirmed', (select count(*) from lajna.regs where campaign_id = k.id and confirmed_at is not null),
    'batches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'liters', b.liters, 'source', b.source, 'place', b.place, 'when', b.when_text, 'qty', b.qty, 'day', b.day,
                  'created', b.created_at, 'n', (select count(*) from lajna.regs r where r.batch_id = b.id),
                  'done', (select count(*) from lajna.regs r where r.batch_id = b.id and r.status = 'delivered'))
                  order by b.id desc), '[]'::jsonb) from lajna.batches b where b.campaign_id = k.id));
end $function$
;;

CREATE OR REPLACE FUNCTION public.lj_info(p_slug text, p_key text, p_kind text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c lajna.committees; k lajna.campaigns;
begin
  if not private.allow('lajna_key', 60, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from lajna.committees where slug = p_slug and active and reg_key = p_key;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into k from lajna.campaigns where id = lajna.svc(c.id, p_kind);
  return jsonb_build_object('ok', true, 'name', c.name, 'open', coalesce(k.open, false),
    'kind', k.kind, 'title', k.title, 'services', lajna.services(c.id));
end $function$
;;

CREATE OR REPLACE FUNCTION public.lj_page(p_card bigint DEFAULT NULL::bigint, p_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare g lajna.config; m lajna.committees; l public.listings; cid bigint;
begin
  if not private.allow('lajna_chk', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into g from lajna.config;
  if not g.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if p_key is not null then
    select * into m from lajna.committees where card_key = p_key and active;
    if not found then   -- رمز بطاقة ثانية للجنة نفسها
      select c.* into m from lajna.cards x join lajna.committees c on c.id = x.committee_id where x.card_key = p_key and c.active;
      if found then select card_id into cid from lajna.cards where card_key = p_key; end if;
    else cid := m.card_id;
    end if;
    if m.id is null then   -- معاينة طلب لم يُقبل بعد
      select l2.* into l from lajna.asks a join public.listings l2 on l2.id = a.card_id where a.card_key = p_key and l2.status = 'approved';
      if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    else
      select * into l from public.listings where id = cid and status = 'approved';
      if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    end if;
  else
    select * into l from public.listings where id = p_card and status = 'approved' and category_id = any (g.cats);
    select * into m from lajna.committees where id = lajna.committee_of(p_card) and active;
    if l.id is null and m.id is not null then select * into l from public.listings where id = p_card and status = 'approved'; end if;
    if l.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  end if;
  return jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'phones', to_jsonb(l.phones), 'committee', m.id is not null, 'services', lajna.services(m.id),
    'reg', case when m.public_reg then m.slug || '.' || m.reg_key end);
end $function$
;;

CREATE OR REPLACE FUNCTION lajna.make(p_card bigint, p_key text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v int; slg text := 'c' || p_card || '-' || substr(md5(gen_random_uuid()::text), 1, 6);
begin
  insert into lajna.committees (slug, name, card_id) select slg, l.name, l.id from public.listings l where l.id = p_card returning id into v;
  if p_key is not null then update lajna.committees set card_key = p_key where id = v; end if;
  return v;
end $function$
;;

create or replace function lajna.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_lajna', jsonb_build_object('on', c.enabled, 'path', '/lajna/', 'icon', 'list', 'cats', to_jsonb(c.cats), 'names', '{}'::jsonb,
      'title', 'لجان الأحياء والمخاتير', 'open', 'خدمات أهل الحي', 'mine', 'لوحة اللجنة', 'ask', 'تفعيل برنامج الخدمات لأهل الحي', 'idle', true,
      'askNote', 'للجنة الحي أو المختار: يسجّل الأهالي من جوالاتهم، وتُرتَّب الدفعات وتُطبع أوراق الاستلام.',
      'invite', 'في دليل حماة برنامج للجان الأحياء والمخاتير: تسجيل الأهالي وتوزيع المازوت أو الغاز أو المساعدات بالدفعات من الجوال، واللجنة تفعّل ما تريد.',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(q.card_id::text, q.card_key), '{}'::jsonb)
                                          from (select m.card_id, m.card_key from lajna.committees m where m.card_id is not null and m.active and exists (select 1 from lajna.campaigns s where s.committee_id = m.id)
                                                union all
                                                select x.card_id, x.card_key from lajna.cards x join lajna.committees m on m.id = x.committee_id where m.active and exists (select 1 from lajna.campaigns s where s.committee_id = m.id)) q) else '{}'::jsonb end), true
    from lajna.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function public.lajna_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a lajna.asks; v int; cid bigint := nullif(p_arg->>'card', '')::bigint;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into a from lajna.asks where id = (p_arg->>'id')::int and card_id = cid and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if lajna.committee_of(a.card_id) is not null then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      v := lajna.make(a.card_id, a.card_key);
      insert into lajna.members (committee_id, token_hash, role) values (v, a.token_hash, 'chair');
      update lajna.asks set status = 'live' where id = a.id;
    else update lajna.asks set status = 'refused' where id = a.id; end if;
    perform lajna.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    -- يزيل الزر فقط: أسماء الأهالي المسجَّلين ولوحة اللجنة تبقى
    update lajna.committees set card_id = null where card_id = cid;
    delete from lajna.cards where card_id = cid;
    perform lajna.publish();
  elsif p_act = 'power' then
    update lajna.config set enabled = (p_arg->>'on')::boolean;
    perform lajna.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from lajna.config),
    'live', (select count(*) from lajna.committees where card_id is not null and active) + (select count(*) from lajna.cards),
    'card', (select jsonb_build_object('text', 'مربوط ببرنامج اللجنة (إزالته تخفي الزر وتبقي الأسماء)', 'at', x.created_at) from lajna.committees x where x.id = lajna.committee_of(cid)),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', 'برنامج خدمات أهل الحي', 'taken', lajna.committee_of(l.id) is not null) order by x.sent_at, x.id), '[]'::jsonb)
      from lajna.asks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- الرئيس وحده يفعّل خدمة أو يوقفها. الإيقاف يزيل الخدمة إن كانت فارغة، ولا يمسّ قائمة فيها أسماء (يُغلق تسجيلها من زر الإغلاق)
create or replace function public.lj_service(p_token text, p_on boolean, p_kind text default '', p_title text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; kd text := coalesce(p_kind, ''); nm text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g')); v int;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null or m.role <> 'chair' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not coalesce(p_on, false) then
    select id into v from lajna.campaigns where committee_id = m.committee_id and kind = kd for update;
    if v is null then return jsonb_build_object('ok', true); end if;
    if exists (select 1 from lajna.regs where campaign_id = v) or exists (select 1 from lajna.batches where campaign_id = v) then
      return jsonb_build_object('ok', false, 'error', 'busy'); end if;
    delete from lajna.campaigns where id = v;
    perform lajna.publish();
    return jsonb_build_object('ok', true);
  end if;
  nm := case kd when 'mazout' then 'المازوت' when 'gas' then 'الغاز' when 'bread' then 'الخبز' when 'aid' then 'المساعدات' else nm end;
  if kd not in ('mazout', 'gas', 'bread', 'aid') then
    if char_length(nm) not between 2 and 30 then return jsonb_build_object('ok', false, 'error', 'svc_name'); end if;
    select kind into kd from lajna.campaigns where committee_id = m.committee_id and title = nm;
    kd := coalesce(kd, 'x' || substr(md5(gen_random_uuid()::text), 1, 8));
  end if;
  if (select count(*) from lajna.campaigns where committee_id = m.committee_id and kind <> kd) >= 12 then
    return jsonb_build_object('ok', false, 'error', 'full'); end if;
  insert into lajna.campaigns (committee_id, kind, title) values (m.committee_id, kd, nm) on conflict (committee_id, kind) do nothing;
  perform lajna.publish();
  return jsonb_build_object('ok', true, 'kind', kd);
end $$;

revoke all on function public.lj_register(text,text,text,text,text,integer,text,text,text) from public;
grant execute on function public.lj_register(text,text,text,text,text,integer,text,text,text) to anon, authenticated;
revoke all on function public.lj_status(text,text,text,text) from public;
grant execute on function public.lj_status(text,text,text,text) to anon, authenticated;
revoke all on function public.lj_confirm(text,text,text,text) from public;
grant execute on function public.lj_confirm(text,text,text,text) to anon, authenticated;
revoke all on function public.lj_list(text,text,text,integer,text,integer,text) from public;
grant execute on function public.lj_list(text,text,text,integer,text,integer,text) to anon, authenticated;
revoke all on function public.lj_import(text,jsonb,text) from public;
grant execute on function public.lj_import(text,jsonb,text) to anon, authenticated;
revoke all on function public.lj_batch_create(text,text,integer,integer,text,text,date,text,text,text,text) from public;
grant execute on function public.lj_batch_create(text,text,integer,integer,text,text,date,text,text,text,text) to anon, authenticated;
revoke all on function public.lj_campaign_open(text,boolean,text) from public;
grant execute on function public.lj_campaign_open(text,boolean,text) to anon, authenticated;
revoke all on function public.lj_me(text,text) from public;
grant execute on function public.lj_me(text,text) to anon, authenticated;
revoke all on function public.lj_info(text,text,text) from public;
grant execute on function public.lj_info(text,text,text) to anon, authenticated;
revoke all on function public.lj_service(text,boolean,text,text) from public;
grant execute on function public.lj_service(text,boolean,text,text) to anon, authenticated;

-- حملات المازوت التلقائية الفارغة: تُزال فتصير الخدمة خاملة حتى تفعّلها اللجنة
delete from lajna.campaigns k where k.kind = 'mazout'
  and not exists (select 1 from lajna.regs r where r.campaign_id = k.id)
  and not exists (select 1 from lajna.batches b where b.campaign_id = k.id);
update lajna.campaigns set title = 'المازوت' where kind = 'mazout';

select lajna.publish();

-- «استقبل الطلبات من بطاقتك» لا يُعرض على المخاتير ولجان الأحياء (طلب مجيد 26/12)
update khidma.config set cats = array_remove(cats, 74::bigint);
select khidma.publish();
notify pgrst, 'reload schema';
