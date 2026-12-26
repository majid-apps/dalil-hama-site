-- دليل حماة — v1.68.0: المعاهد الشرعية مع المساجد في تصنيف واحد «مساجد ومعاهد شرعية» (طلب مجيد 26/12).
-- المعهد ليس جامعاً: لا تُنشأ له مسبحة، وتبقى له دعوة «برنامج المدرسة والمعهد». اسم التصنيف ونقل البطاقات من الإدارة لا من هنا.

create or replace function tasbih.mosque_of(p text)
returns text language plpgsql volatile as $$
declare
  k  text := coalesce(nullif(btrim(lower(p)), ''), 'awf');
  nm text;
  t  text;
begin
  if exists (select 1 from tasbih.mosques m where m.id = k) then return k; end if;
  select a.target into t from tasbih.mosque_alias a where a.alias = k;
  if t is not null then return t; end if;
  if k !~ '^d[0-9]{1,9}$' then return null; end if;
  select tasbih.std_mosque_name(left(l.name, 80)) into nm
    from public.listings l join public.categories c on c.id = l.category_id
   where l.id = substr(k, 2)::bigint and l.status = 'approved' and c.name ~ '(^|\s)(مساجد|مسجد|جامع|جوامع)(\s|$)'
     and l.name ~ '^(ال)?(جامع|مسجد|مقام|مصلى|زاوية|ضريح)(\s|$)';   -- لا المعاهد الشرعية التي في التصنيف نفسه
  if nm is null or nm = '' then return null; end if;
  t := tasbih.mosque_by_name(nm);
  if t is not null then   -- مسجد بالاسم نفسه موجود: يُوصَل إليه ولا يُنشأ مسجد مكرر
    insert into tasbih.mosque_alias (alias, target) values (k, t) on conflict (alias) do nothing;
    return t;
  end if;
  insert into tasbih.mosques (id, name) values (k, nm) on conflict (id) do nothing;
  return k;
end $$;

update madrasa.config set names = names || '{"40": ["معهد", "الشرعية", "تحفيظ", "قرآن"]}'::jsonb;
select madrasa.publish();

notify pgrst, 'reload schema';
