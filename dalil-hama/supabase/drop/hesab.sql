-- حذف «حسابي للشركات» من القاعدة. لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف.
-- لا يمسّ الدليل: يختفي الزر مع أول مزامنة. بعده يُحذف في إصدار جديد public/hesab/ وسطراه في SITE_FILES.
begin;
delete from public.settings where key = 'prog_hesab';
drop function if exists public.hs_info(bigint);
drop function if exists public.hs_open(text);
drop function if exists public.hesab_admin(text, jsonb);
drop schema if exists hesab cascade;
commit;
notify pgrst, 'reload schema';
