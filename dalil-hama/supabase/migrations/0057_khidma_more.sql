-- دليل حماة — v1.50.0: «اطلب خدمتك» لعشرة مجالات أخرى (طلب مجيد 25/12: «برامج بجميع المجالات»). مخطط khidma وحده، ولا يُحذف شيء ولا يتغير نوع لوحة موجودة.
-- المهندسون، المدارس والجامعات، المشافي، الجمعيات، الرقاة، الحوالات، البيطريون، زيوت وعناية السيارات، المخاتير، و«أخرى». الأسئلة في khidma/catalog.js.
-- الدوائر الحكومية والمساجد والمعالم بلا زر عمداً: لا صاحب لها يجيب، وصفحة باسم دائرة رسمية قد تُستغل لجمع أوراق الناس.

alter table khidma.desks drop constraint if exists desks_kind_check;
alter table khidma.desks add constraint desks_kind_check check (kind in ('estate', 'travel', 'ride', 'cargo', 'tank', 'teach', 'soft', 'net', 'eng', 'school', 'hosp', 'help', 'raqi', 'cash', 'vet', 'care', 'mukhtar', 'other'));

-- تضاف إلى ما في الإعداد، فلا يضيع ما عدّله مجيد
update khidma.config set cats = (select array_agg(distinct x order by x) from unnest(cats || '{1,34,35,38,39,42,45,47,74}'::bigint[]) x),
  names = (names - '39') || '{"22": ["زيوت", "زيت", "شحوم", "عناية", "تلميع", "دوزان", "بلازما", "نانو", "كاربون", "carbon", "care", "detail"], "44": ["بيطر", "vet"]}'::jsonb;

create or replace function khidma.kind(p_cat bigint, p_name text)
returns text language sql immutable as $$
  select case when p_cat = 34 then 'eng' when p_cat = 38 then 'school' when p_cat = 1 then 'hosp' when p_cat = 42 then 'help' when p_cat = 47 then 'raqi' when p_cat = 35 then 'cash'
    when p_cat = 44 then 'vet' when p_cat = 22 then 'care' when p_cat = 74 then 'mukhtar' when p_cat = 45 then 'other'
    when p_cat = 39 and p_name ~ 'جامعة|كلية|مدرسة|مدارس|السكن' then 'school'
    when p_cat = 32 then 'estate' when p_cat = 39 then 'teach' when p_cat = 96 then 'soft' when p_cat = 97 then 'net'
    when p_cat = 108 or p_name ~ 'صهريج|صهاريج|مازوت' then 'tank'
    when p_cat = 31 then case when p_name ~ 'سفريات|توصيل|سائق|تكسي|تاكسي|ركاب' then 'ride' else 'travel' end
    when p_name ~ 'تكسي|تاكسي|ركاب' then 'ride' else 'cargo' end
$$;

create or replace function khidma.word(p_kind text, p_open boolean)
returns text language sql immutable as $$
  select case p_kind
    when 'estate' then case when p_open then 'اطلب عقاراً أو اعرض عقارك' else 'عقارات' end
    when 'travel' then case when p_open then 'اطلب حجزاً أو عرض سعر' else 'سياحة وسفر' end
    when 'ride' then case when p_open then 'اطلب توصيلة' else 'توصيل ركاب' end
    when 'cargo' then case when p_open then 'اطلب نقلاً أو توصيلاً' else 'نقل وشحن وتوصيل طلبات' end
    when 'tank' then case when p_open then 'اطلب صهريجاً' else 'صهاريج ماء ومحروقات' end
    when 'teach' then case when p_open then 'اطلب درساً أو دورة' else 'دروس ودورات' end
    when 'soft' then case when p_open then 'اطلب برنامجاً أو موقعاً' else 'برمجة وتسويق' end
    when 'net' then case when p_open then 'اطلب اشتراكاً أو صيانة' else 'إنترنت وشبكات' end
    when 'eng' then case when p_open then 'اطلب مخططاً أو استشارة' else 'هندسة وتعهدات' end
    when 'school' then case when p_open then 'اسأل عن التسجيل' else 'مدارس وروضات وجامعات' end
    when 'hosp' then case when p_open then 'اسأل المشفى أو احجز' else 'مشافٍ ومستوصفات' end
    when 'help' then case when p_open then 'تبرّع أو تطوّع أو اطلب مساعدة' else 'جمعيات وخدمات عامة' end
    when 'raqi' then case when p_open then 'اطلب موعداً' else 'رقية شرعية' end
    when 'cash' then case when p_open then 'اسأل عن حوالة أو خدمة' else 'بنوك وحوالات' end
    when 'vet' then case when p_open then 'اطلب الطبيب البيطري' else 'طب بيطري' end
    when 'care' then case when p_open then 'احجز لسيارتك' else 'زيوت وعناية بالسيارات' end
    when 'mukhtar' then case when p_open then 'اسأل المختار' else 'مخاتير ولجان أحياء' end
    when 'other' then case when p_open then 'أرسل طلبك' else 'أعمال وخدمات أخرى' end end
$$;

create or replace function khidma.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_khidma', jsonb_build_object('on', c.enabled, 'path', '/khidma/', 'icon', 'list', 'cats', to_jsonb(c.cats), 'names', c.names, 'title', 'اطلب خدمتك',
      'open', 'اطلب هذه الخدمة', 'mine', 'دفتر الطلبات', 'ask', 'استقبل الطلبات من بطاقتك', 'askNote', 'لصاحب البطاقة: يجيب من يطلب عن أسئلة قصيرة تناسب عملك، ويصلك طلب واضح على واتساب تجيب عنه بضغطات.',
      'invite', 'صار بإمكان الناس إرسال طلب واضح من بطاقتكم في دليل حماة. يصلكم على واتساب ومعه جواب سريع، وتحفظون الطلبات في دفتر على جوالكم.',
      'opens', (select coalesce(jsonb_object_agg(d.card_id::text, khidma.word(d.kind, true)), '{}'::jsonb) from khidma.desks d where c.enabled and d.status = 'live'),
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb)
                 from khidma.desks d where d.status = 'live' and not d.paused) else '{}'::jsonb end), true
    from khidma.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

select khidma.publish();
notify pgrst, 'reload schema';
