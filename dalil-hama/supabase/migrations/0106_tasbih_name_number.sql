-- دليل حماة — المسبحة: الاسم المكتوب يُقبل وفي آخره رقم حتى 4 خانات («أحمد 5»، «مشتاقة للحبيب 02»؛ طلب مجيد 2/1).
-- الأرقام الهندية تُحفظ غربية. الاسم المأخوذ يبقى لجواله. آمنة للإعادة.

create or replace function public.tasbih_claim(p_device text, p_name text, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ms  text := tasbih.mosque_of(p_mosque);
  dev text := tasbih.device_hash(p_device);
  nm  text;
  cur text;
  n   bigint;
  her boolean := p_name = 'مشتاقة للحبيب #';
begin
  if ms is null then return jsonb_build_object('error', 'mosque'); end if;
  if not tasbih.allow('tasbih_claim', 120) then return jsonb_build_object('error', 'rate'); end if;
  if dev is null then return jsonb_build_object('error', 'device'); end if;

  if p_name = 'محب النبي #' or her then
    perform pg_advisory_xact_lock(hashtext('tasbih_guest:' || dev));   -- ضغطتان متزامنتان من الجوال نفسه: رقم واحد
    select x.name into nm from tasbih.names x
     where x.mosque = ms and x.device = dev and x.name ~ case when her then '^مشتاقة للحبيب [0-9]+$' else '^(مشتاق للحبيب|محب النبي) [0-9]+$' end order by x.last_active desc nulls last limit 1;
    if nm is null then
      if not tasbih.allow('tasbih_guest', 40) then return jsonb_build_object('error', 'rate'); end if;
      loop   -- يتخطى رقماً أنشأه المدير أو الاستيراد في أي مسجد
        n := nextval('tasbih.lover_no');
        nm := case when her then 'مشتاقة' else 'مشتاق' end || ' للحبيب ' || case when n < 10 then '0' else '' end || n;
        exit when not exists (select 1 from tasbih.names x where x.name = nm)
              and not exists (select 1 from tasbih.renamed r where r.old = nm);
      end loop;
      insert into tasbih.names (mosque, name, device) values (ms, nm, dev);
    end if;
    return jsonb_build_object('ok', true, 'name', nm, 'mosque', ms, 'guest', true);
  end if;

  nm := tasbih.resolve(ms, tasbih.clean_name(translate(p_name, '٠١٢٣٤٥٦٧٨٩', '0123456789')));
  if nm is null or char_length(nm) > 30 then return jsonb_build_object('error', 'name'); end if;
  if not exists (select 1 from tasbih.names where mosque = ms and name = nm) then
    if not tasbih.ok_new_name(regexp_replace(nm, ' ?[0-9]{1,4}$', '')) then return jsonb_build_object('error', 'name'); end if;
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
