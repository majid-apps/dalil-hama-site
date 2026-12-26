-- دليل حماة — v1.71.0: تصنيف «الدراجات وصيانتها» (115، الاسم من مجيد 26/12): النارية والكهربائية والهوائية، بيعاً وقطعاً وصيانة.
-- أُنشئ التصنيف ونُقلت البطاقات من الإدارة؛ هذا الملف يضيفه إلى مجموعة أرقام «سيارات وورشات» وإلى البرامج التي كانت تظهر لهذه البطاقات.

insert into public.categories (id, name, icon, sort, keywords)
  overriding system value
  values (115, 'الدراجات وصيانتها', '🏍️', 235, 'دراجة دراجات نارية هوائية موتور متور موتورات متورات موتوسيكل بسكليت بسكليته بسكليتات بسكلات سكوتر motorcycle bicycle bike scooter')
  on conflict (id) do nothing;
select setval(pg_get_serial_sequence('public.categories', 'id'), greatest((select max(id) from public.categories), 115));

update private.card_groups set cats = array_append(cats, 115::smallint) where k = 'craft' and not 115 = any (cats);

-- «اطلب قطعة» لمن في اسمه دراجات أو قطع، و«إصلاح» لمن في اسمه صيانة أو تصليح
update qita.config set names = names || '{"115": ["دراج", "قطع", "زينة", "كماليات", "كسسوار", "بطاريات"]}'::jsonb where not names ? '115';
update islah.config set names = names || '{"115": ["صيان", "تصليح", "إصلاح", "اصلاح", "ورشة", "تنجيد", "workshop"]}'::jsonb where not names ? '115';

create or replace function qita.kind(p_cat bigint, p_name text)
returns text language sql immutable as $$
  select case when p_cat = 95 then 'scrap' when p_cat = 115 or lower(p_name) ~ 'دراج|المتور|متورات|motorcycle' then 'moto' else 'car' end
$$;

create or replace function islah.kind(p_cat bigint, p_name text)
returns text language sql immutable as $$
  select case when p_cat in (22, 23, 115) or p_name ~ 'سيارات|دراجات' then 'car'
    when p_cat in (15, 16, 99, 101) or p_name ~ 'غسالات|غسالة|برادات|موبايل|جوال|أجهزة|الأجهزة|اجهزة|الاجهزة|ماكينات|كترون|كمبيوتر|حاسوب' then 'dev' else 'home' end
$$;

select qita.publish();
select islah.publish();

notify pgrst, 'reload schema';
