-- دليل حماة — v1.28.0: إصلاحات الفحص الشامل للقاعدة (23/12/2026)
-- 1) لجان الأحياء: اسم يعود إلى «منتظر» أو يدخل دفعة جديدة يبدأ من جديد. كان يبقى عليه «أكّد الاستلام» و«أُبلغ» من دفعته السابقة،
--    فلا يظهر للجنة زر «📲 أبلغه بدوره» في الدفعة الجديدة.
-- 2) لجان الأحياء: علامة ✓ على «📲 اطلب تأكيد الاستلام» لرسالة أُرسلت بعد الاستلام فقط (كانت تظهر من رسالة الدور التي سبقته).
-- 3) حذف دالتين لا يستعملهما شيء: admin_create_user (الإدارة لمستخدم واحد؛ وكانت تتيح إنشاء مشرف برمز دخول مؤقت)،
--    وtasbih.fb_backfill (عملها مرة واحدة في 0025 وانتهى).
-- 4) owner_delete: حُذف متغيّر لا يُقرأ؛ السلوك نفسه.
-- التواقيع والصلاحيات كما هي (create or replace): آمنة للإعادة.

create or replace function public.lj_mark(p_token text, p_ids bigint[], p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; n int;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_status not in ('delivered', 'batch', 'waiting') then return jsonb_build_object('ok', false, 'error', 'status'); end if;
  update lajna.regs r set status = p_status,
      delivered_at = case when p_status = 'delivered' then now() end,
      batch_id     = case when p_status <> 'waiting' then r.batch_id end,
      confirmed_at = case when p_status <> 'waiting' then r.confirmed_at end,
      notified_at  = case when p_status <> 'waiting' then r.notified_at end
    from lajna.campaigns k
    where r.id = any(p_ids) and r.campaign_id = k.id and k.committee_id = m.committee_id
      and (p_status <> 'batch' or r.batch_id is not null);
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'n', n);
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
  select * into k from lajna.campaigns where committee_id = m.committee_id and kind = 'mazout';
  insert into lajna.batches (campaign_id, title, liters, source, day, place, when_text, qty)
    values (k.id, left(btrim(coalesce(p_title, '')), 80), nullif(p_liters, 0), left(btrim(coalesce(p_source, '')), 30),
            coalesce(p_day, (now() at time zone 'Asia/Damascus')::date),
            left(btrim(coalesce(p_place, '')), 100), left(btrim(coalesce(p_when, '')), 100), left(btrim(coalesce(p_qty, '')), 100))
    returning * into b;
  with pick as (
    select r.id from lajna.regs r where r.campaign_id = k.id and r.status = 'waiting'
    order by case when p_sort = 'street' then r.street end, case when p_sort = 'street' then r.bldg end,
             case when p_sort = 'bldg' then r.bldg end, case when p_sort = 'bldg' then r.street end,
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
             case when p_sort = 'street' then r.street end, case when p_sort = 'street' then r.bldg end,
             case when p_sort = 'bldg' then r.bldg end, case when p_sort = 'bldg' then r.street end,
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

-- من عاد إلى الانتظار قبل هذا الإصدار
update lajna.regs set confirmed_at = null, notified_at = null
 where status = 'waiting' and (confirmed_at is not null or notified_at is not null);

create or replace function public.owner_delete(p_token text, p_card boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  k public.owner_links;
  th text := private.tok_hash(p_token);
  v_status public.listing_status;
begin
  if not private.allow('owner', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into k from public.owner_links where token = th for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select status into v_status from public.listings where id = k.listing_id for update;
  if k.action = 'reject' then return jsonb_build_object('ok', true, 'already', true, 'card_live', coalesce(v_status in ('approved', 'pending'), false)); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  if v_status is null then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  perform private.exclude_phone(k.phone, 'حذف صاحبه رقمه من رابطه', true, 'حذف صاحبه رقمه من رابطه');
  if p_card then
    update public.listings set status = 'rejected',
           admin_note = btrim(coalesce(admin_note, '') || E'\n🗑 حذف صاحب الرقم بطاقته كاملة من رابطه ' || current_date, E'\n')
     where id = k.listing_id and status <> 'rejected';
  end if;
  update public.owner_links set used_at = now(), action = 'reject' where token = th;
  select status into v_status from public.listings where id = k.listing_id;
  return jsonb_build_object('ok', true, 'action', 'reject', 'card_live', coalesce(v_status in ('approved', 'pending'), false));
end $$;

drop function if exists public.admin_create_user(text, text, text);
drop function if exists tasbih.fb_backfill();

notify pgrst, 'reload schema';
