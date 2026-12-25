-- دليل حماة — v1.50.2: ورشات السيارات ومغاسلها التي لم تلتقطها كلمات أسمائها: «إصلاح» و«دورك».
-- تُضاف الكلمات إلى الموجود ولا تُحذف منه. ومغسل من تصنيف «سيارات ومواصلات» نوعه مغسل لا صالون.

update islah.config set names = names || jsonb_build_object(
  '22', coalesce(names->'22', '[]'::jsonb) || '["ميتور", "دهان", "صواج", "راديتير", "مسيونات", "برمجة مفاتيح", "مكانيك"]'::jsonb,
  '23', coalesce(names->'23', '[]'::jsonb) || '["تصويج", "تجليس", "دهان", "workshop"]'::jsonb);

update dorak.config set names = names || jsonb_build_object(
  '22', coalesce(names->'22', '[]'::jsonb) || '["clean", "ستيم"]'::jsonb,
  '23', coalesce(names->'23', '[]'::jsonb) || '["غسيل", "مغسل", "wash", "كلين", "ستيم"]'::jsonb);

create or replace function dorak.kind(p_cat bigint)
returns text language sql immutable as $$ select case when p_cat in (33, 98) then 'law' when p_cat = 102 then 'clinic' when p_cat in (22, 23) then 'wash' else 'salon' end $$;

select islah.publish();
select dorak.publish();
