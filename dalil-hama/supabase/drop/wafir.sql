-- حذف برنامج «متوفر الآن» كله من القاعدة (جداوله ودواله). لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف.
-- لا يمسّ الدليل: يختفي زر البرنامج مع أول مزامنة. للإيقاف المؤقت استعمل مفتاحه في الإدارة «البرامج».
-- بعده يُحذف في إصدار جديد: public/wafir/ وسطراه في SITE_FILES، ويُضاف هذا الملف نفسه migration تالياً ليبقى المحذوف محذوفاً عند إعادة البناء.
begin;
delete from public.settings where key = 'prog_wafir';
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'wf\_%' or p.proname = 'wafir_admin') loop
    execute format('drop function %s', f);
  end loop;
end $$;
drop schema if exists wafir cascade;
delete from private.rate_limits where kind like 'wafir%';
commit;
notify pgrst, 'reload schema';
