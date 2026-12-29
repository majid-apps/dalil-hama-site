-- دليل حماة — بطاقات الدليل داخل البوابات (طلب مجيد 29/12): رفيق الدرب (مكاتب السفر والتكاسي)، شحنلي (الشحن والنقل والتوصيل)،
-- سوق حماة (المكاتب العقارية ومعارض السيارات). قراءة فقط من البطاقات المنشورة، و«الأقرب» يُحسب على جهاز الزائر فلا يُرسل موقعه. آمن للإعادة.

create or replace function public.rf_places()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('darb', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from darb.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  return jsonb_build_object('ok', true, 'places', (select coalesce(jsonb_agg(jsonb_build_object(
      'g', x.g, 'n', x.name, 'p', x.phones, 'a', x.area, 'd', x.address, 'lat', x.lat, 'lng', x.lng) order by x.name), '[]'::jsonb)
    from (select l.name, l.phones, l.area, l.address, l.lat, l.lng, case
        when l.category_id = 31 or (l.category_id = 23 and l.name ~ 'تكسي|تكسى|تاكسي|سرفيس|سرافيس|سفريات|للسفر|رحلات|مشاوير|ركاب|(^|\s)(ال)?(سفر|باص|باصات|فان|فانات|سائق)($|\s)' and l.name !~ 'شحن|شاحن|نقليات|سوزوكي|قلاب|ترحيل|بضائع|بضاعة|عفش|[أا]ثاث') then 'ride'
      end as g
      from public.listings l where l.status = 'approved' and cardinality(l.phones) > 0 and l.category_id in (23, 28, 31, 32, 108)) x
    where x.g is not null));
end $$;
revoke all on function public.rf_places() from public;
grant execute on function public.rf_places() to anon, authenticated;

create or replace function public.sn_places()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('shahn', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from shahn.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  return jsonb_build_object('ok', true, 'places', (select coalesce(jsonb_agg(jsonb_build_object(
      'g', x.g, 'n', x.name, 'p', x.phones, 'a', x.area, 'd', x.address, 'lat', x.lat, 'lng', x.lng) order by x.name), '[]'::jsonb)
    from (select l.name, l.phones, l.area, l.address, l.lat, l.lng, case
        when l.category_id in (28, 108) or (l.category_id = 23 and l.name ~ 'شحن|شاحن|نقليات|سوزوكي|قلاب|ترحيل|بضائع|بضاعة|عفش|[أا]ثاث' and l.name !~ 'قطع') then 'cargo'
      end as g
      from public.listings l where l.status = 'approved' and cardinality(l.phones) > 0 and l.category_id in (23, 28, 31, 32, 108)) x
    where x.g is not null));
end $$;
revoke all on function public.sn_places() from public;
grant execute on function public.sn_places() to anon, authenticated;

create or replace function public.sq_places()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('souq', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from souq.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  return jsonb_build_object('ok', true, 'places', (select coalesce(jsonb_agg(jsonb_build_object(
      'g', x.g, 'n', x.name, 'p', x.phones, 'a', x.area, 'd', x.address, 'lat', x.lat, 'lng', x.lng) order by x.name), '[]'::jsonb)
    from (select l.name, l.phones, l.area, l.address, l.lat, l.lng, case
        when l.category_id = 32 then 'estate'
        when l.category_id = 23 and l.name ~ 'معرض|معارض|مكتب.*سيارات|تأجير السيارات|تجارة السيارات' and l.name !~ 'قطع|زينة' then 'cars'
      end as g
      from public.listings l where l.status = 'approved' and cardinality(l.phones) > 0 and l.category_id in (23, 28, 31, 32, 108)) x
    where x.g is not null));
end $$;
revoke all on function public.sq_places() from public;
grant execute on function public.sq_places() to anon, authenticated;
-- «الأقرب إليّ» للإعلانات: مركز كل حي أو قرية (وسيط مواقع بطاقاته)، والترتيب على جهاز الزائر
create or replace function public.sq_spots()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('souq', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  return jsonb_build_object('ok', true, 'spots', (select coalesce(jsonb_object_agg(x.area, jsonb_build_array(x.lat, x.lng)), '{}'::jsonb)
    from (select l.area, percentile_cont(0.5) within group (order by l.lat) as lat, percentile_cont(0.5) within group (order by l.lng) as lng
      from public.listings l where l.status = 'approved' and coalesce(l.area, '') <> '' and l.lat is not null and l.lng is not null group by l.area) x));
end $$;
revoke all on function public.sq_spots() from public;
grant execute on function public.sq_spots() to anon, authenticated;
-- «الأقرب إليّ» للإعلانات: مركز كل حي أو قرية (وسيط مواقع بطاقاته)، والترتيب على جهاز الزائر
create or replace function public.am_spots()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('amal', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  return jsonb_build_object('ok', true, 'spots', (select coalesce(jsonb_object_agg(x.area, jsonb_build_array(x.lat, x.lng)), '{}'::jsonb)
    from (select l.area, percentile_cont(0.5) within group (order by l.lat) as lat, percentile_cont(0.5) within group (order by l.lng) as lng
      from public.listings l where l.status = 'approved' and coalesce(l.area, '') <> '' and l.lat is not null and l.lng is not null group by l.area) x));
end $$;
revoke all on function public.am_spots() from public;
grant execute on function public.am_spots() to anon, authenticated;
notify pgrst, 'reload schema';
