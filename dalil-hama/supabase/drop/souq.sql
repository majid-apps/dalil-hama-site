-- حذف برنامج «سوق حماة» كله من القاعدة. لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف. للإيقاف المؤقت مفتاحه في الإدارة.
-- بعده يُحذف في إصدار جديد: public/souq/ وسطره في programs.js وأسطره في SITE_FILES، ويُضاف هذا الملف migration تالياً.
begin;
delete from public.settings where key = 'prog_souq';
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'sq\_%' or p.proname in ('souq_admin', 'souq_add')) loop
    execute format('drop function %s', f);
  end loop;
end $$;
drop schema if exists souq cascade;
delete from private.rate_limits where kind in ('souq', 'souq_post', 'souq_report', 'souq_pic');
commit;
notify pgrst, 'reload schema';
