-- 0069: owner_edit لا يحوّل رقم البطاقة إلى رقم بطاقة أخرى حيّة.
-- كان صاحب رابطٍ واحد يستطيع تغيير رقم بطاقته إلى رقم بطاقة غيره عبر owner_edit،
-- ثم حذفه عبر owner_delete/owner_action فيُستبعد الرقم من كل البطاقات. الآن يُرفض التحويل
-- إلى رقم موجود في بطاقة أخرى منشورة أو مرشّحة (phone_in_use)، فيبقى الحذف محصوراً برقم البطاقة نفسها.
-- تغيير صاحبها رقمَه إلى رقم جديد غير مسجّل في الدليل يبقى كما هو.

create or replace function public.owner_edit(p_token text, p_name text default null, p_address text default null,
                                             p_description text default null, p_phone text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  k public.owner_links;
  l record;
  th text := private.tok_hash(p_token);
  v_name text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
  v_addr text := nullif(btrim(p_address), '');
  v_desc text := nullif(btrim(p_description), '');
  v_phone text := public.normalize_phone(p_phone);
  v_note text := '';
begin
  if not private.allow('owner', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into k from public.owner_links where token = th for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'removed'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'phone_gone'); end if;
  if v_name is not null and (char_length(v_name) < 2 or char_length(v_name) > 160) then return jsonb_build_object('ok', false, 'error', 'name'); end if;
  -- حدّ العنوان 400 كما في الجدول والإدارة (كان 300 هنا فيُرفض ما تقبله الإدارة)
  if v_addr is not null and char_length(v_addr) > 400 then return jsonb_build_object('ok', false, 'error', 'address'); end if;
  if v_desc is not null and char_length(v_desc) > 600 then return jsonb_build_object('ok', false, 'error', 'description'); end if;
  if p_phone is not null and btrim(p_phone) <> '' then
    if length(regexp_replace(coalesce(v_phone, ''), '\D', '', 'g')) < 7 then return jsonb_build_object('ok', false, 'error', 'phone'); end if;
    if exists (select 1 from public.excluded_phones where phone = v_phone) then return jsonb_build_object('ok', false, 'error', 'phone_excluded'); end if;
    if v_phone <> k.phone then
      -- لا يُحوَّل رقم البطاقة إلى رقم مسجّل في بطاقة أخرى حيّة (منع إسناد رقم الغير ثم استبعاده)
      if exists (select 1 from public.listings o where o.id <> l.id and v_phone = any(o.phones) and o.status in ('approved', 'pending')) then
        return jsonb_build_object('ok', false, 'error', 'phone_in_use');
      end if;
      -- الترتيب يبقى كما هو (الرقم الأول هو الظاهر أولاً)، ورقم واتساب يتبدّل معه إن كان هو الرقم القديم نفسه
      update public.listings
         set phones = array(select q from (
               select case when p = k.phone then v_phone else p end as q, min(n) as n
                 from unnest(phones) with ordinality u(p, n) group by 1) z order by n),
             whatsapp = case when public.normalize_phone(whatsapp) = k.phone then v_phone else whatsapp end
       where id = l.id;
      update public.owner_links set phone = v_phone where token = th;
      v_note := v_note || ' الرقم: ' || k.phone || ' ← ' || v_phone || '.';
    end if;
  else
    v_phone := k.phone;
  end if;
  update public.listings
     set name = coalesce(v_name, name),
         address = case when p_address is null then address else v_addr end,
         description = case when p_description is null then description else v_desc end,
         admin_note = btrim(coalesce(admin_note, '') || E'\n✏️ عدّل صاحب الرقم بطاقته من رابطه ' || current_date || v_note, E'\n')
   where id = l.id;
  return jsonb_build_object('ok', true, 'phone', v_phone);
end $$;

revoke execute on function public.owner_edit(text, text, text, text, text) from public;
grant execute on function public.owner_edit(text, text, text, text, text) to anon, authenticated;
