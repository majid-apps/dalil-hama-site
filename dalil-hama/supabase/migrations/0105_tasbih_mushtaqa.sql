-- دليل حماة — المسبحة: صاحب رقم «مشتاق للحبيب NN» يغيّر اسمه إلى «مشتاقة للحبيب NN» (والعكس) من خانة الاسم (طلب مجيد 2/1).
-- الرقم رقمه وحده (الجوال نفسه في المسجد نفسه)، وتنتقل معه صلواته. لا يُكتب رقم لغير صاحبه. آمنة للإعادة.

create or replace function public.tasbih_claim(p_device text, p_name text, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ms  text := tasbih.mosque_of(p_mosque);
  dev text := tasbih.device_hash(p_device);
  nm  text;
  cur text;
  n   bigint;
  alt text;
begin
  if ms is null then return jsonb_build_object('error', 'mosque'); end if;
  if not tasbih.allow('tasbih_claim', 120) then return jsonb_build_object('error', 'rate'); end if;
  if dev is null then return jsonb_build_object('error', 'device'); end if;

  if p_name = 'محب النبي #' then
    perform pg_advisory_xact_lock(hashtext('tasbih_guest:' || dev));   -- ضغطتان متزامنتان من الجوال نفسه: رقم واحد
    select x.name into nm from tasbih.names x
     where x.mosque = ms and x.device = dev and x.name ~ '^(مشتاقة? للحبيب|محب النبي) [0-9]+$' order by x.last_active desc nulls last limit 1;
    if nm is null then
      if not tasbih.allow('tasbih_guest', 40) then return jsonb_build_object('error', 'rate'); end if;
      loop   -- يتخطى رقماً أنشأه المدير أو الاستيراد في أي مسجد
        n := nextval('tasbih.lover_no');
        nm := 'مشتاق للحبيب ' || case when n < 10 then '0' else '' end || n;
        alt := replace(nm, 'مشتاق ', 'مشتاقة ');
        exit when not exists (select 1 from tasbih.names x where x.name in (nm, alt))
              and not exists (select 1 from tasbih.renamed r where r.old in (nm, alt));
      end loop;
      insert into tasbih.names (mosque, name, device) values (ms, nm, dev);
    end if;
    return jsonb_build_object('ok', true, 'name', nm, 'mosque', ms, 'guest', true);
  end if;

  -- رقمه بالصيغة الأخرى: يُعاد تسمية سجله فتتبعه الأسابيع والإجمالي (on update cascade)
  nm := tasbih.clean_name(p_name);
  if nm ~ '^مشتاقة? للحبيب [0-9]+$' then
    alt := case when nm like 'مشتاقة %' then replace(nm, 'مشتاقة ', 'مشتاق ') else replace(nm, 'مشتاق ', 'مشتاقة ') end;
    if exists (select 1 from tasbih.names x where x.mosque = ms and x.name = alt and x.device = dev)
       and not exists (select 1 from tasbih.names x where x.mosque = ms and x.name = nm) then
      delete from tasbih.renamed where mosque = ms and old = nm;
      update tasbih.names set name = nm where mosque = ms and name = alt;
      insert into tasbih.renamed (mosque, old, new) values (ms, alt, nm)
        on conflict (mosque, old) do update set new = excluded.new, at = now();
      return jsonb_build_object('ok', true, 'name', nm, 'mosque', ms);
    end if;
  end if;

  nm := tasbih.resolve(ms, nm);
  if nm is null or char_length(nm) > 30 then return jsonb_build_object('error', 'name'); end if;
  if not exists (select 1 from tasbih.names where mosque = ms and name = nm) then
    if not tasbih.ok_new_name(nm) then return jsonb_build_object('error', 'name'); end if;
    if not tasbih.allow('tasbih_newname', 4) then return jsonb_build_object('error', 'rate'); end if;
  end if;
  insert into tasbih.names as x (mosque, name, device) values (ms, nm, dev)
    on conflict (mosque, name) do update set device = excluded.device
      where x.device is null or x.device = excluded.device
    returning x.device into cur;
  if cur is null then return jsonb_build_object('error', 'taken', 'name', nm); end if;
  return jsonb_build_object('ok', true, 'name', nm, 'mosque', ms);
end $$;
revoke execute on function public.tasbih_claim(text, text, text) from public;
grant execute on function public.tasbih_claim(text, text, text) to anon, authenticated;
notify pgrst, 'reload schema';
