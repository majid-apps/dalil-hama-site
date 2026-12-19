-- لجان الأحياء: lj_info كانت stable فيشغّلها PostgREST في معاملة للقراءة فقط، وهي تسجّل حدّ المعدل (INSERT) فتفشل.
-- تصبح volatile (الافتراضي). فُحصت على السيرفر الحي: «cannot execute INSERT in a read-only transaction».
create or replace function public.lj_info(p_slug text, p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare c lajna.committees; k lajna.campaigns;
begin
  if not private.allow('lajna_key', 60, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from lajna.committees where slug = p_slug and active and reg_key = p_key;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into k from lajna.campaigns where committee_id = c.id and kind = 'mazout';
  return jsonb_build_object('ok', true, 'name', c.name, 'open', coalesce(k.open, false));
end $$;
grant execute on function public.lj_info(text, text) to anon, authenticated;
notify pgrst, 'reload schema';
