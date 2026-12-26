-- دليل حماة — v1.60.0: «متوفر الآن» وحده. زر «اتصال» في القائمة يتبع قواعد ظهور الأرقام في الدليل (private.sync_impl).

create or replace function public.wf_list(p_key text default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
    jsonb_build_object('ok', true, 'today', wafir.today(), 'list', (select coalesce(jsonb_agg(wafir.face(d) || jsonb_build_object('key', d.card_key, 'card', l.id, 'name', l.name, 'area', l.area, 'address', l.address,
        'tel', (select x from unnest(l.phones) with ordinality u(x, n)
          where not exists (select 1 from public.held_phones h where h.phone = u.x and h.created_at > now() - interval '7 days') order by u.n limit 1), 'lat', l.lat, 'lng', l.lng, 'map', l.map_url, 'live', d.status = 'live', 'paused', d.paused) order by d.id), '[]'::jsonb)
      from wafir.desks d join public.listings l on l.id = d.card_id
      where l.status = 'approved' and ((d.status = 'live' and not d.paused) or d.card_key = p_key))) end
  from wafir.config c
$$;
notify pgrst, 'reload schema';
