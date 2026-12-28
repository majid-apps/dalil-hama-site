-- «رفيق الدرب/السفر»: الاسم الجديد (طلب مجيد 28/12). آمن للإعادة.
create or replace function darb.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_darb', jsonb_build_object('on', c.enabled, 'path', '/darb/', 'icon', 'pin', 'cats', '[]'::jsonb, 'names', c.names, 'title', 'رفيق الدرب/السفر',
      'open', 'مشاويره في رفيق الدرب', 'mine', 'إعلاناتي في رفيق الدرب', 'ask', 'سجّل سائقاً في رفيق الدرب', 'askNote', 'لصاحب السيارة: تنشر مشاويرك باسم بطاقتك.',
      'invite', 'صار بإمكانكم نشر مشاويركم من بطاقتكم في دليل حماة ضمن «رفيق الدرب/السفر»، ويتصل بكم الركاب مباشرة.',
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb) from darb.drivers d where d.status = 'live') else '{}'::jsonb end), true
    from darb.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;
select darb.publish();
