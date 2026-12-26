-- حذف برنامج «لجان الأحياء» كله من القاعدة (أسماء المسجّلين وأرقامهم الوطنية والدفعات واللجان ودواله). لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف.
-- لا رجوع عن الحذف: خذ نسخة قبله (sudo dalil-hama-site backup).
-- فيه بيانات أهل الأحياء: يصدّر رئيس كل لجنة قائمته من لوحته أولاً. لا يمسّ الدليل.
-- بعده يُحذف في إصدار جديد: public/lajna/ وسطره في SITE_FILES، ويُضاف هذا الملف نفسه migration تالياً ليبقى المحذوف محذوفاً عند إعادة البناء.
begin;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'lj\_%' or p.proname = 'lajna_admin') loop
    execute format('drop function %s', f);
  end loop;
end $$;
drop schema if exists lajna cascade;
delete from private.rate_limits where kind like 'lajna%';
delete from public.settings where key = 'prog_lajna';
commit;
notify pgrst, 'reload schema';
