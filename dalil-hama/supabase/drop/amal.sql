-- حذف برنامج «وظائف وأعمال» كله من القاعدة. لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف. للإيقاف المؤقت مفتاحه في الإدارة.
-- بعده يُحذف في إصدار جديد: public/amal/ وسطره في programs.js وأسطره في SITE_FILES، ويُضاف هذا الملف migration تالياً.
begin;
delete from public.settings where key = 'prog_amal';
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'am\_%' or p.proname in ('amal_admin', 'amal_add')) loop
    execute format('drop function %s', f);
  end loop;
end $$;
drop schema if exists amal cascade;
delete from private.rate_limits where kind in ('amal', 'amal_post', 'amal_report');
commit;
notify pgrst, 'reload schema';
