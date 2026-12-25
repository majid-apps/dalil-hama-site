-- حذف برنامج «إصلاح» كله من القاعدة (جداوله ودواله). لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف.
-- لا يمسّ الدليل: يختفي زر البرنامج مع أول مزامنة. للإيقاف المؤقت استعمل مفتاحه في الإدارة «البرامج».
-- بعده يُحذف في إصدار جديد: public/islah/ وسطراه في SITE_FILES، ويُضاف هذا الملف نفسه migration تالياً ليبقى المحذوف محذوفاً عند إعادة البناء.
begin;
delete from public.settings where key = 'prog_islah';
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'fx\_%' or p.proname = 'islah_admin') loop
    execute format('drop function %s', f);
  end loop;
end $$;
drop schema if exists islah cascade;
delete from private.rate_limits where kind like 'islah%';
commit;
notify pgrst, 'reload schema';
