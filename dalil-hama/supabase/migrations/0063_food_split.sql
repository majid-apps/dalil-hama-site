-- دليل حماة — v1.51.0: فصل المطاعم (طلب مجيد): «مطاعم مع خدمة صالة ومائدة»، و«مطاعم وجبات سريعة وسفري» (الاسمان من مجيد).
-- ينتقل ما يدل اسمه صراحة على الشعبي وحده؛ ما لا يدل اسمه يبقى في الأول حتى يفرزه مجيد من الإدارة. رقم البطاقة لا يتغير.

insert into public.categories (id, name, icon, sort, keywords)
  overriding system value
  values (114, 'مطاعم وجبات سريعة وسفري', '🌯', 71, 'مطعم اكل وجبات سريعه سفري شعبي سندويش شاورما فلافل فول فته مسبحه بروستد بيتزا برغر معجنات فطائر')
  on conflict (id) do nothing;
update public.categories set name = 'مطاعم مع خدمة صالة ومائدة', keywords = keywords || ' صاله مائده طاولات كرسون خدمه' where id = 7 and name = 'مطاعم';
select setval(pg_get_serial_sequence('public.categories', 'id'), greatest((select max(id) from public.categories), 114));

update private.card_groups set cats = array_append(cats, 114::smallint) where k = 'food' and not 114 = any (cats);

update public.listings set category_id = 114
 where category_id = 7
   and lower(name) ~ '(سندويش|سندويتش|ساندويش|ساندويتش|شاورما|شاورمه|فلافل|(^| )(ال)?فول( |$)|فتة|فته|مسبحة|وجبات سريعة|بروستد|بروستيد|كريسبي|بيتزا|برغر|burger|pizza|shawarma|معجنات|فطائر|بطاطا)'
   and lower(name) !~ '(مناسف|منتزه|صالة|كافيتيريا|كافتيريا|ريستو|restaurant|مشاوي|مشويات|كباب)';

-- «اطلب بضاعتك» يسمّي قائمة القسمين «وجبات»
create or replace function asaar.kind(p_cat bigint)
returns text language sql immutable as $$
  select case when p_cat in (7, 114) then 'meal' when p_cat in (8, 9, 11, 62, 104) then 'food' else 'goods' end
$$;
