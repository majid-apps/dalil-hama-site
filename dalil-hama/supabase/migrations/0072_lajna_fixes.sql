-- دليل حماة — v1.59.0: لجان الأحياء، إصلاحات الفحص النهائي (26/12/2026). التواقيع والصلاحيات كما هي، ويُشغَّل مرتين بلا ضرر.
-- 1) ترتيب «البناء» و«الشارع» عددي: بناء 2 قبل بناء 10 (كان أبجدياً: 1، 10، 11، 2)، في القائمة والورقة المطبوعة واختيار أسماء الدفعة.
-- 2) الأرقام الهندية في البناء والشارع تُحفظ غربية («بناء ١٢» و«بناء 12» بناء واحد في الترتيب والبحث).
-- 3) إنشاء دفعتين في اللحظة نفسها من جهازين: كل واحدة تأخذ عددها كاملاً ولا يتكرر اسم.
-- 4) حدّ الاستعلام وتأكيد الاستلام 600 في الساعة لكل عنوان (كان 120): أهل الحي خلف عنوان إنترنت واحد، ويوم التوزيع يؤكدون معاً.

create or replace function lajna.west(p text)
returns text language sql immutable as $$ select translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789') $$;

-- مفتاح ترتيب: كل عدد داخل النص يُمدّ بالأصفار إلى عشر خانات
create or replace function lajna.natural(p text)
returns text language sql immutable as $$
  select regexp_replace(regexp_replace(lajna.west(p), '([0-9]+)', '0000000000\1', 'g'), '[0-9]*([0-9]{10})', '\1', 'g')
$$;
revoke all on function lajna.west(text) from public, anon, authenticated;
revoke all on function lajna.natural(text) from public, anon, authenticated;

create or replace function public.lj_register(p_slug text, p_key text, p_name text, p_nid text, p_phone text,
                                              p_family int, p_bldg text, p_street text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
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
  select k2.* into k from lajna.campaigns k2 join lajna.committees c on c.id = k2.committee_id
    where c.slug = p_slug and c.reg_key = p_key and c.active and k2.kind = 'mazout';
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
end $$;

create or replace function public.lj_import(p_token text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; k lajna.campaigns; ins int; tot int; bad jsonb;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 2000 then
    return jsonb_build_object('ok', false, 'error', 'rows'); end if;
  select * into k from lajna.campaigns where committee_id = m.committee_id and kind = 'mazout';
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
end $$;

create or replace function public.lj_batch_create(p_token text, p_title text, p_liters int, p_count int, p_sort text default 'time',
                                                 p_source text default '', p_day date default null,
                                                 p_place text default '', p_when text default '', p_qty text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; k lajna.campaigns; b lajna.batches; n int;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_count is null or p_count not between 1 and 1000 then return jsonb_build_object('ok', false, 'error', 'count'); end if;
  select * into k from lajna.campaigns where committee_id = m.committee_id and kind = 'mazout' for update;   -- عضوان ينشئان دفعتين معاً: الثانية تأخذ من بعد الأولى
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
end $$;

create or replace function public.lj_list(p_token text, p_status text default 'waiting', p_sort text default 'time',
                                          p_batch int default null, p_q text default '', p_limit int default 500)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; k lajna.campaigns; q text := btrim(coalesce(p_q, '')); out jsonb;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into k from lajna.campaigns where committee_id = m.committee_id and kind = 'mazout';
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
end $$;

update lajna.regs set bldg = lajna.west(bldg), street = lajna.west(street) where bldg ~ '[٠-٩۰-۹]' or street ~ '[٠-٩۰-۹]';

insert into private.rate_limits (kind, max_hits) values ('lajna_chk', 600) on conflict (kind) do update set max_hits = greatest(private.rate_limits.max_hits, excluded.max_hits);

notify pgrst, 'reload schema';
