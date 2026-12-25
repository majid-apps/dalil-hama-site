-- حذف «نوفا للمطاعم» من القاعدة. لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف.
-- لا يمسّ الدليل: يختفي الزر مع أول مزامنة. بعده يُحذف في إصدار جديد public/nova/ وسطراه في SITE_FILES.
begin;
delete from public.settings where key = 'prog_nova';
drop function if exists public.nv_info(bigint);
drop function if exists public.nv_open(text);
drop function if exists public.nova_admin(text, jsonb);
drop schema if exists nova cascade;
commit;
notify pgrst, 'reload schema';
