-- دليل حماة — v1.60.0: صفحات التعريف بالبرامج الخارجية (مطعم، الشركات، محل الكهرباء، المدرسة) تحمل page: true في وصفها.
-- بها يعرف الدليل والإدارة أنها صفحة تعريف: نص دعوتها لها وحدها، ورابطها برقم البطاقة لا برمز صاحب الرقم. لا يتغير شيء غير ذلك.

create or replace function nova.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_nova', jsonb_build_object('on', c.enabled, 'path', '/nova/', 'page', true, 'icon', 'tag', 'cats', to_jsonb(c.cats), 'names', '{}'::jsonb, 'title', 'برنامج مطعم',
      'open', 'دخول موظفي المطعم', 'mine', 'برنامج مطعمي', 'ask', 'برنامج لطاولاتك وكرسوناتك',
      'askNote', 'لصاحب المطعم: الكرسون يأخذ الطلب من جواله، فيصل المطبخ فوراً، وتُحسب فاتورة الطاولة.',
      'invite', 'في دليل حماة برنامج لمطاعم الصالة: طلبات الطاولات من جوال الكرسون إلى المطبخ والمحاسب.',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(k, left(md5('nova:' || k), 22)), '{}'::jsonb) from jsonb_object_keys(c.live) k)
                   else '{}'::jsonb end), true
    from nova.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function hesab.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_hesab', jsonb_build_object('on', c.enabled, 'path', '/hesab/', 'page', true, 'icon', 'tag', 'cats', to_jsonb(c.cats), 'names', '{}'::jsonb, 'title', 'حسابي للشركات',
      'open', 'بوابة طلبيات الشركة', 'mine', 'حسابي', 'ask', 'برنامج طلبيات وحسابات لشركتك',
      'askNote', 'لصاحب الشركة: الزبون يطلب من جواله، وتُحسب الفواتير والدفعات والأرصدة.',
      'invite', 'في دليل حماة برنامج للشركات: طلبيات الزبائن وفواتيرهم وحساباتهم من الجوال.',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(k, left(md5('hesab:' || k), 22)), '{}'::jsonb) from jsonb_object_keys(c.live) k)
                   else '{}'::jsonb end), true
    from hesab.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function mahal.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_mahal', jsonb_build_object('on', c.enabled, 'path', '/mahal/', 'page', true, 'icon', 'tag', 'cats', to_jsonb(c.cats), 'names', '{}'::jsonb, 'title', 'دفتر محل الكهرباء',
      'open', 'دفتر محل الكهرباء', 'mine', 'محلي', 'ask', 'برنامج لمحل الكهرباء',
      'askNote', 'لصاحب المحل: بيع ومخزون وحسابات، ورابط يطلب منه زبائنك المواد.',
      'invite', 'في دليل حماة برنامج لمحلات الكهرباء: البيع والمخزون والحسابات وطلبات الزبائن من الجوال.',
      'opens', '{}'::jsonb, 'keys', '{}'::jsonb), true
    from mahal.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function madrasa.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_madrasa', jsonb_build_object('on', c.enabled, 'path', '/madrasa/', 'page', true, 'icon', 'list', 'cats', to_jsonb(c.cats), 'names', c.names, 'title', 'برنامج المدرسة والمعهد',
      'open', 'دخول الطلاب والمعلمين', 'mine', 'مدرستي', 'ask', 'برنامج للحضور والدرجات',
      'askNote', 'لإدارة المدرسة أو المعهد: الحضور والدرجات والجدول، ويراها الطالب من جواله.',
      'invite', 'في دليل حماة برنامج للمدارس والمعاهد: الحضور والدرجات والجداول من الجوال.',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(k, left(md5('madrasa:' || k), 22)), '{}'::jsonb) from jsonb_object_keys(c.live) k)
                   else '{}'::jsonb end), true
    from madrasa.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

select nova.publish();
select hesab.publish();
select mahal.publish();
select madrasa.publish();
