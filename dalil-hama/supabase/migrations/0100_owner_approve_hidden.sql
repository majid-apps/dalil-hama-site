-- 0100: موافقة صاحب الرقم من رابطه تُظهر بطاقته ولو كانت مخفية أو في «قائمة البحث» (طلب مجيد 31/12).
-- كانت الموافقة تنشر «المرشحة» وحدها، فتبقى المخفية مخفية.
create or replace function public.owner_action(p_token text, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  k public.owner_links;
  l record;
  th text := private.tok_hash(p_token);
begin
  if not private.allow('owner', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if p_action is null or p_action not in ('approve', 'reject') then return jsonb_build_object('ok', false, 'error', 'bad_action'); end if;
  select * into k from public.owner_links where token = th for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if k.action = 'reject' or (k.action = 'approve' and p_action = 'approve') then
    return jsonb_build_object('ok', true, 'action', k.action, 'already', true);
  end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select id, status, phones into l from public.listings where id = k.listing_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'phone_gone'); end if;
  if p_action = 'approve' then
    update public.listings
       set status = case when status in ('pending', 'hidden') then 'approved' else status end,
           tags = array_remove(tags, 'قائمة-بحث'),
           admin_note = btrim(coalesce(admin_note, '') || E'\n✅ وافق صاحب الرقم ' || k.phone || ' على النشر من رابط الموافقة ' || current_date, E'\n')
     where id = l.id;
  else
    perform private.exclude_phone(k.phone, 'استبعده صاحبه من رابط الموافقة', true, 'استبعده صاحبه من رابط الموافقة');
  end if;
  update public.owner_links set used_at = now(), action = p_action where token = th;
  return jsonb_build_object('ok', true, 'action', p_action, 'id', l.id);
end $$;

notify pgrst, 'reload schema';
