-- دليل حماة — v1.69.0: الثانويات الفنية والمهنية (صناعية، زراعية، تجارية…) تُعامل معاملة المعاهد في «مدرسون ومعاهد» (طلب مجيد 26/12).
-- تبقى لها دعوة «برنامج المدرسة والمعهد» بعد نقلها من «مدارس وروضات». نقل البطاقات من الإدارة لا من هنا.

update madrasa.config set names = names || jsonb_build_object('39', coalesce(names -> '39', '[]'::jsonb)
  || (select coalesce(jsonb_agg(w), '[]'::jsonb) from unnest(array['ثانوية', 'مدرسة الصناعة']) w where not coalesce(names -> '39', '[]'::jsonb) ? w));
select madrasa.publish();

notify pgrst, 'reload schema';
