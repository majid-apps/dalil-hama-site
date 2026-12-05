-- دليل حماة — v1.19.0: «أنصح به» (توصية بضغطة واحدة بلا حساب ولا تعليق).
--
-- • listing_stats.recs: عدد التوصيات. توصية واحدة لكل جهاز لكل نشاط للأبد (private.recs، المفتاح client_key كالتتبع).
-- • public.recommend(lid): تُرجع { ok, recs, dup }. حدّ 60 توصية في الساعة لكل عنوان (private.allow)، ولا تُقبل إلا لنشاط منشور.
-- • sync_impl: حقل 'r' = عدد التوصيات (يصل بالمزامنة الكاملة؛ الزائر يرى زيادته فوراً محلياً).
-- آمنة للإعادة.

alter table public.listing_stats add column if not exists recs integer not null default 0;

create table if not exists private.recs (
  client     text   not null,
  listing_id bigint not null references public.listings(id) on delete cascade,
  at         timestamptz not null default now(),
  primary key (client, listing_id)
);

create or replace function public.recommend(lid bigint)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare n int;
begin
  if lid is null or not exists (select 1 from public.listings where id = lid and status = 'approved') then
    return jsonb_build_object('ok', false, 'error', 'gone');
  end if;
  if not private.allow('recommend', 60, interval '1 hour') then
    return jsonb_build_object('ok', false, 'error', 'rate');
  end if;
  insert into private.recs (client, listing_id) values (private.client_key(), lid) on conflict do nothing;
  if not found then
    select coalesce(recs, 0) into n from public.listing_stats where listing_id = lid;
    return jsonb_build_object('ok', true, 'dup', true, 'recs', coalesce(n, 0));
  end if;
  insert into public.listing_stats as s (listing_id, recs) values (lid, 1)
    on conflict (listing_id) do update set recs = s.recs + 1, last_at = now()
    returning s.recs into n;
  return jsonb_build_object('ok', true, 'dup', false, 'recs', n);
end $$;
insert into private.rate_limits (kind, max_hits) values ('recommend', 200) on conflict (kind) do nothing;

revoke execute on function public.recommend(bigint) from public;
grant execute on function public.recommend(bigint) to anon, authenticated;

create or replace function private.sync_impl(since timestamptz default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'now', now(),
    'full', since is null,
    'items', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'i', l.id,
        'n', l.name,
        'c', l.category_id,
        'p', case when cardinality(vp.ph) > 0 then to_jsonb(vp.ph) end,
        'w', case when exists (select 1 from public.held_phones h where h.phone = public.normalize_phone(l.whatsapp) and h.created_at > now() - interval '7 days') then null else l.whatsapp end,
        'nw', case when l.no_whatsapp then 1 end,
        'a', l.area,
        'd', nullif(l.address, ''),
        -- روابط بحث Google التي تحوي place_id تُرسل مختصرة (g) وتُعاد بناؤها في المتصفح
        'm', case when pid is null then nullif(l.map_url, '') end,
        'g', pid,
        'y', round(l.lat::numeric, 6),
        'x', round(l.lng::numeric, 6),
        's', nullif(l.website, ''),
        'e', nullif(l.description, ''),
        't', case when cardinality(l.tags) > 0 then to_jsonb(l.tags) end,
        'f', case when l.featured then 1 end,
        'v', case when l.verified then 1 end,
        'k', nullif(coalesce(st.calls + st.whatsapp, 0), 0),
        'r', nullif(coalesce(st.recs, 0), 0)
      )) order by l.id)
      from public.listings l
      left join public.listing_stats st on st.listing_id = l.id
      -- الأرقام الموقوفة مؤقتاً بطلب «الرقم خطأ» (7 أيام كحد أقصى أو حتى يؤكد المدير) لا تُرسل للزوار
      cross join lateral (
        select coalesce(array(select u.q from unnest(l.phones) with ordinality u(q, n)
                              where not exists (select 1 from public.held_phones h where h.phone = u.q and h.created_at > now() - interval '7 days')
                              order by u.n), '{}'::text[]) as ph
      ) vp
      cross join lateral (
        select substring(l.map_url from '^https://www\.google\.com/maps/search/\?api=1&query=[^&]*&query_place_id=([A-Za-z0-9_-]+)$') as pid
      ) g
      where l.status = 'approved'
        and (since is null or l.updated_at > since
             -- انتهى إخفاء رقم من أرقامها (أو رقم واتسابها) بعد آخر مزامنة: تعود البطاقة بأرقامها كاملة دون تغيير updated_at
             or exists (select 1 from public.held_phones h
                         where (h.phone = any(l.phones) or h.phone = public.normalize_phone(l.whatsapp))
                           and h.created_at + interval '7 days' > since
                           and h.created_at + interval '7 days' <= now()))
        -- الإخفاء التام: بطاقة حُجبت كل أرقامها تختفي من الزوار حتى يقرر المدير أو ينتهي الأسبوع
        and not (cardinality(l.phones) > 0 and cardinality(vp.ph) = 0)
    ), '[]'::jsonb),
    'removed', case when since is null then '[]'::jsonb else coalesce((
      select jsonb_agg(id) from (
        select id from public.listings where status <> 'approved' and updated_at > since
        union
        select listing_id from private.tombstones where deleted_at > since
        union
        select l.id from public.listings l
         where l.status = 'approved' and l.updated_at > since and cardinality(l.phones) > 0
           and not exists (select 1 from unnest(l.phones) q
                            where not exists (select 1 from public.held_phones h where h.phone = q and h.created_at > now() - interval '7 days'))
      ) r
    ), '[]'::jsonb) end,
    'cats', coalesce((
      select jsonb_agg(jsonb_build_object('i', id, 'n', name, 'ic', icon, 'o', sort, 'k', keywords) order by sort, name)
      from public.categories
    ), '[]'::jsonb),
    'areas', coalesce((
      -- 'r' = 1 لبلدات ريف حماة (بوابة «ريف حماة»): نشاط مكانه بلدة ريفية يخرج من قوائم المدينة
      select jsonb_agg(jsonb_build_object('n', name, 'k', keywords)
                       || case when rural then jsonb_build_object('r', 1) else '{}'::jsonb end order by sort, name)
      from public.areas
    ), '[]'::jsonb),
    'settings', coalesce((select jsonb_object_agg(key, value) from public.settings where is_public), '{}'::jsonb)
  );
$$;
revoke execute on function private.sync_impl(timestamptz) from public, anon, authenticated;
