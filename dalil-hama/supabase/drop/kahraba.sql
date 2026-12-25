-- حذف برنامج «الياسين» كله من القاعدة (النسخة المشفّرة لمزامنة المحلات ودوالها). لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف.
-- لا رجوع عن الحذف: خذ نسخة قبله (sudo dalil-hama-site backup).
-- يوقف المزامنة بين الجوالات وحدها، والبرنامج يبقى يعمل على كل جوال (مستودعه majid-apps/kahraba). لا يمسّ الدليل.
-- بعده يُحذف في إصدار جديد: سطر KAHRABA_ORIGINS وسطر الحالة في سكربت السيرفر؛ لا ملفات له في public/، ويُضاف هذا الملف نفسه migration تالياً ليبقى المحذوف محذوفاً عند إعادة البناء.
begin;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'kh\_%') loop
    execute format('drop function %s', f);
  end loop;
end $$;
drop schema if exists kahraba cascade;
delete from private.rate_limits where kind like 'kahraba%';
commit;
notify pgrst, 'reload schema';
