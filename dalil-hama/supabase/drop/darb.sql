-- حذف برنامج «رفيق الدرب أو السفر» كله من القاعدة. لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف. للإيقاف المؤقت مفتاحه في الإدارة.
-- بعده يُحذف في إصدار جديد: public/darb/ وسطره في programs.js وأسطره في SITE_FILES، ويُضاف هذا الملف migration تالياً.
begin;
delete from public.settings where key = 'prog_darb';
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'rf\_%' or p.proname in ('darb_admin', 'darb_add')) loop
    execute format('drop function %s', f);
  end loop;
end $$;
drop schema if exists darb cascade;
delete from private.rate_limits where kind like 'darb%';
commit;
notify pgrst, 'reload schema';
