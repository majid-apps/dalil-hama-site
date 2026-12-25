-- حذف برنامج «المسبحة» كله من القاعدة (الأسماء والأسابيع والعدّاد العام وحالة مزامنة Firebase ودواله). لا يشغّله أي سكربت: يُلصق يدوياً حين يقرر مجيد الحذف.
-- لا رجوع عن الحذف: خذ نسخة قبله (sudo dalil-hama-site backup).
-- فيه أسماء المسبّحين وأرصدتهم، وتتوقف مسبحة الجوال عن الحفظ (مستودعها aposamir/ibn-awf-Tasbih). لا يمسّ الدليل.
-- وقبله على السيرفر: sudo systemctl disable --now dalil-hama-site-tasbih.timer
-- بعده يُحذف في إصدار جديد: public/tasbih/ وسطره في assets/js/programs.js وما بين علامتي «برنامج: tasbih» في index.html وسطره في SITE_FILES، ومن سكربت السيرفر tasbih-sync ومؤقته، ويُضاف هذا الملف نفسه migration تالياً ليبقى المحذوف محذوفاً عند إعادة البناء.
begin;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and (p.proname like 'tasbih\_%' or p.proname like 'admin\_tasbih\_%') loop
    execute format('drop function %s', f);
  end loop;
end $$;
drop schema if exists tasbih cascade;
delete from private.rate_limits where kind like 'tasbih%';
commit;
notify pgrst, 'reload schema';
