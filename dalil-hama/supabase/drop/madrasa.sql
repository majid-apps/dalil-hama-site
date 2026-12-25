-- حذف «برنامج المدرسة والمعهد» من القاعدة. لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف.
-- لا يمسّ الدليل: يختفي الزر مع أول مزامنة. بعده يُحذف في إصدار جديد public/madrasa/ وسطراه في SITE_FILES.
begin;
delete from public.settings where key = 'prog_madrasa';
drop function if exists public.md_info(bigint);
drop function if exists public.md_open(text);
drop function if exists public.madrasa_admin(text, jsonb);
drop schema if exists madrasa cascade;
commit;
notify pgrst, 'reload schema';
