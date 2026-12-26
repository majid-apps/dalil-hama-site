-- حذف برنامج «اطلب بضاعتك» كله من القاعدة (قوائم المحلات وأسعارها ودواله). لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف.
-- لا رجوع عن الحذف: خذ نسخة قبله (sudo dalil-hama-site backup).
-- لا يمسّ الدليل ولا البطاقات: يختفي زر الشراء مع أول مزامنة.
-- بعده يُحذف في إصدار جديد: public/asaar/ وسطره في assets/js/programs.js وسطره في SITE_FILES، ويُضاف هذا الملف نفسه migration تالياً ليبقى المحذوف محذوفاً عند إعادة البناء.
begin;
delete from public.settings where key in ('prices', 'prices_off');
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'pr\_%' or p.proname in ('admin_prices', 'admin_goods', 'admin_goods_decide', 'admin_goods_power')) loop
    execute format('drop function %s', f);
  end loop;
end $$;
drop schema if exists asaar cascade;
delete from private.rate_limits where kind like 'asaar%';
commit;
notify pgrst, 'reload schema';
