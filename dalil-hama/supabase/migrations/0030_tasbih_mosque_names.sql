-- دليل حماة — v1.24.2: توحيد أسماء المساجد في المسبحة («جامع» دائماً) ودمج المسجد المكرر باسمه (قرار مجيد 11/12).
--
-- القاعدة: أي مسجد اسمه يبدأ بـ«مسجد» يُسمّى «جامع» (مسجد الزبير بن العوام = جامع الزبير بن العوام)، وإن وُجد مسجد
-- بالاسم نفسه (بعد التوحيد) في المسبحة فبياناته (الأسماء والأسابيع والإجماليات) تُضمّ إليه، ويصير معرّف المسجد المكرر
-- (مثل d10426) اسماً بديلاً (alias) يوصل دائماً إلى الأصل. فلا يتكرر «جامع عبد الرحمن بن عوف» ولا يظهر بصيغتين.
-- الأصل: 'awf' ثم 'zub' ثم أقدم مسجد من الدليل. العدّاد العام لا يتأثر. آمنة للإعادة.

create table if not exists tasbih.mosque_alias (
  alias  text primary key,
  target text not null references tasbih.mosques (id) on delete cascade
);

-- «مسجد X» ← «جامع X» ومسافات موحّدة
create or replace function tasbih.std_mosque_name(p text)
returns text language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(btrim(coalesce(p, '')), '\s+', ' ', 'g'), '^مسجد(\s|$)', 'جامع\1'))
$$;

-- مفتاح المقارنة: الاسم الموحّد بلا فروق همزات وتاء مربوطة وياء
create or replace function tasbih.mosque_key(p text)
returns text language sql immutable as $$
  select translate(lower(tasbih.std_mosque_name(p)), 'إأآىة', 'ااايه')
$$;

-- معرّف المسجد الأصلي لاسم موحّد، إن وُجد مسجد مسجّل به (الأقدم أصلاً: غير الدليل ثم الأقل ترتيباً)
create or replace function tasbih.mosque_by_name(p text)
returns text language sql stable as $$
  select m.id from tasbih.mosques m
   where tasbih.mosque_key(m.name) = tasbih.mosque_key(p)
   order by (m.id ~ '^d[0-9]') , m.sort, m.id limit 1
$$;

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
   where l.id = substr(k, 2)::bigint and l.status = 'approved' and c.name ~ '(^|\s)(مساجد|مسجد|جامع|جوامع)(\s|$)';
  if nm is null or nm = '' then return null; end if;
  t := tasbih.mosque_by_name(nm);
  if t is not null then   -- مسجد بالاسم نفسه موجود: يُوصَل إليه ولا يُنشأ مسجد مكرر
    insert into tasbih.mosque_alias (alias, target) values (k, t) on conflict (alias) do nothing;
    return t;
  end if;
  insert into tasbih.mosques (id, name) values (k, nm) on conflict (id) do nothing;
  return k;
end $$;

-- ضمّ مسجد إلى آخر: ينقل أسماءه وأسابيعه وإجمالياته (والاسم المشترك تُجمع أرقامه) ثم يصير معرّفه اسماً بديلاً
create or replace function tasbih.merge_mosque(p_src text, p_dst text)
returns void language plpgsql as $$
declare r record;
begin
  if p_src = p_dst or not exists (select 1 from tasbih.mosques where id = p_src)
     or not exists (select 1 from tasbih.mosques where id = p_dst) then return; end if;
  -- الأسماء المشتركة: تُجمع أرقام المصدر في الهدف (جوال الهدف يبقى)
  for r in select s.name from tasbih.names s join tasbih.names d on d.mosque = p_dst and d.name = s.name where s.mosque = p_src loop
    insert into tasbih.weeks as x (week, mosque, name, n, manual)
      select week, p_dst, name, n, manual from tasbih.weeks where mosque = p_src and name = r.name
      on conflict (week, mosque, name) do update set n = x.n + excluded.n, manual = x.manual + excluded.manual;
    insert into tasbih.totals as t (mosque, name, n, manual)
      select p_dst, name, n, manual from tasbih.totals where mosque = p_src and name = r.name
      on conflict (mosque, name) do update set n = t.n + excluded.n, manual = t.manual + excluded.manual;
    update tasbih.names d
       set device = coalesce(d.device, s.device),
           last_active = greatest(d.last_active, s.last_active),
           created_at = least(d.created_at, s.created_at)
      from tasbih.names s where s.mosque = p_src and s.name = r.name and d.mosque = p_dst and d.name = r.name;
    insert into tasbih.renamed (mosque, old, new)
      select p_dst, old, new from tasbih.renamed where mosque = p_src and new = r.name
      on conflict (mosque, old) do nothing;
    delete from tasbih.names where mosque = p_src and name = r.name;   -- أسابيعه وإجمالياته وتحويلاته تُحذف معه (cascade)
  end loop;
  -- الباقي ينتقل كما هو (المفتاح الأجنبي يحرّك الأسابيع والإجماليات والتحويلات)
  update tasbih.names set mosque = p_dst where mosque = p_src;
  insert into tasbih.mosque_alias (alias, target) values (p_src, p_dst)
    on conflict (alias) do update set target = excluded.target;
  update tasbih.mosque_alias set target = p_dst where target = p_src;
  delete from tasbih.mosques where id = p_src;
end $$;

-- توحيد ما هو موجود الآن: الأسماء بـ«جامع»، ثم ضمّ المكرر إلى الأصل
do $mig$
declare r record; t text;
begin
  update tasbih.mosques set name = tasbih.std_mosque_name(name) where name is distinct from tasbih.std_mosque_name(name);
  for r in select id from tasbih.mosques order by (id ~ '^d[0-9]') desc, sort desc, id desc loop
    -- المكرر هو غير الأصل بالاسم نفسه
    t := (select m.id from tasbih.mosques m
           where tasbih.mosque_key(m.name) = tasbih.mosque_key((select name from tasbih.mosques where id = r.id))
           order by (m.id ~ '^d[0-9]'), m.sort, m.id limit 1);
    if t is not null and t <> r.id then perform tasbih.merge_mosque(r.id, t); end if;
  end loop;
end
$mig$;

-- ضمّ يدوي من الإدارة (للاستعمال عبر REST؛ لا واجهة له)
create or replace function public.admin_tasbih_merge_mosque(p_src text, p_dst text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform tasbih.merge_mosque(tasbih.mosque_of(p_src), tasbih.mosque_of(p_dst));
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.admin_tasbih_merge_mosque(text, text) from public, anon;
grant execute on function public.admin_tasbih_merge_mosque(text, text) to authenticated;

notify pgrst, 'reload schema';
