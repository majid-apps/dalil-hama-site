-- دليل حماة — غرفة تحكم المسبحة: نقل أو نسخ اسم بأرصدته من مسجد إلى آخر، وإضافة اسم جديد يدوياً.
-- بلا تغيير في العدّاد العام (النقل لا يغيّره، والنسخ لا يضيف إليه). آمنة للإعادة.

-- نقل (p_copy = false) أو نسخ (true) اسم بأسابيعه وإجماليه من مسجد إلى آخر؛ إن وُجد الاسم في الهدف تُجمع الأرقام عليه.
create or replace function public.admin_tasbih_transfer(p_name text, p_from text, p_to text, p_copy boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare fm text := tasbih.mosque_of(p_from);
        tm text := tasbih.mosque_of(p_to);
        merged boolean;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if fm is null or tm is null then raise exception 'مسجد غير معروف'; end if;
  if fm = tm then raise exception 'المسجدان واحد'; end if;
  if not exists (select 1 from tasbih.names where mosque = fm and name = p_name) then raise exception 'الاسم غير موجود'; end if;
  merged := exists (select 1 from tasbih.names where mosque = tm and name = p_name);
  if not merged then
    insert into tasbih.names (mosque, name, device, created_at, last_active)
      select tm, name, case when p_copy then null else device end, created_at, last_active
        from tasbih.names where mosque = fm and name = p_name;
  else
    update tasbih.names d
       set last_active = greatest(d.last_active, s.last_active), created_at = least(d.created_at, s.created_at)
      from tasbih.names s where s.mosque = fm and s.name = p_name and d.mosque = tm and d.name = p_name;
  end if;
  insert into tasbih.weeks as x (week, mosque, name, n, manual)
    select week, tm, name, n, manual from tasbih.weeks where mosque = fm and name = p_name
    on conflict (week, mosque, name) do update set n = x.n + excluded.n, manual = x.manual + excluded.manual;
  insert into tasbih.totals as t (mosque, name, n, manual)
    select tm, name, n, manual from tasbih.totals where mosque = fm and name = p_name
    on conflict (mosque, name) do update set n = t.n + excluded.n, manual = t.manual + excluded.manual;
  if not p_copy then delete from tasbih.names where mosque = fm and name = p_name; end if;
  return jsonb_build_object('ok', true, 'merged', merged, 'copy', p_copy);
end $$;

-- اسم جديد يدوياً (بلا جوال: أول جهاز يكتبه يأخذه برصيده)
create or replace function public.admin_tasbih_create(p_name text, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare nm text := tasbih.clean_name(p_name);
        ms text := tasbih.mosque_of(p_mosque);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if ms is null then raise exception 'مسجد غير معروف'; end if;
  if nm is null or char_length(nm) > 30 then raise exception 'اسم غير صالح'; end if;
  if exists (select 1 from tasbih.names where mosque = ms and name = nm) then raise exception 'الاسم موجود'; end if;
  insert into tasbih.names (mosque, name) values (ms, nm);
  insert into tasbih.totals (mosque, name) values (ms, nm) on conflict do nothing;
  return jsonb_build_object('ok', true, 'name', nm);
end $$;

revoke execute on function public.admin_tasbih_transfer(text, text, text, boolean) from public, anon;
revoke execute on function public.admin_tasbih_create(text, text) from public, anon;
grant execute on function public.admin_tasbih_transfer(text, text, text, boolean) to authenticated;
grant execute on function public.admin_tasbih_create(text, text) to authenticated;
notify pgrst, 'reload schema';
