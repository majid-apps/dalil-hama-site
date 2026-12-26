-- دليل حماة — v1.60.0: «سيارات للبيع» وحده. صورة السيارة تتبع حال معرضها كما تتبعه القائمة، والمعاينة برمز صفحة المعرض (p_key).

drop function if exists public.cr_pic(int);
create or replace function public.cr_pic(p_id int, p_key text default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('ok', true, 'pic', k.pic)
    from sayara.cars k join sayara.desks d on d.id = k.desk_id join public.listings l on l.id = d.card_id, sayara.config c
    where k.id = p_id and k.pic <> '' and c.enabled and ((d.status = 'live' and not d.paused and l.status = 'approved') or d.card_key = p_key)), jsonb_build_object('ok', false, 'error', 'gone'))
$$;
revoke all on function public.cr_pic(int, text) from public;
grant execute on function public.cr_pic(int, text) to anon, authenticated;
notify pgrst, 'reload schema';
