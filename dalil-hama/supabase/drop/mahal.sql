-- حذف «دفتر محل الكهرباء» من القاعدة. لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف.
-- لا يمسّ الدليل: يختفي الزر مع أول مزامنة. بعده يُحذف في إصدار جديد public/mahal/ وسطراه في SITE_FILES.
begin;
delete from public.settings where key = 'prog_mahal';
drop function if exists public.mh_info(bigint);
drop function if exists public.mahal_admin(text, jsonb);
drop schema if exists mahal cascade;
commit;
notify pgrst, 'reload schema';
