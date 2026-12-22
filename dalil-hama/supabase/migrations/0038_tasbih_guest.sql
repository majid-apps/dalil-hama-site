-- دليل حماة — المسبحة: تجاوز المسجد وتجاوز الاسم (قرار مجيد 22/12).
--  1) «محبّو النبي ﷺ» (المعرّف gen): قائمة من لم يختر مسجداً، فلا تختلط أسماؤهم بأوائل مسجد بعينه. العدّاد العام واحد كما هو.
--  2) من تجاوز كتابة اسمه يُسجَّل باسم «محب النبي 1» ثم 2 ثم 3…: الاسم مربوط بجوال واحد (tasbih.names.device) فلكل جوال رقمه،
--     والرقم عام لكل المساجد فلا يلتبس اثنان في «يسبّح الآن». الجوال نفسه يستعيد رقمه في المسجد نفسه.
-- الصفحة تطلبه بـ tasbih_claim باسم 'محب النبي #': الرمز # لا يصل أبداً من اسم مكتوب (الصفحة تبدّله)، والسيرفر القديم يردّه بـname.
-- آمنة للإعادة.

insert into tasbih.mosques (id, name, sort) values ('gen', 'محبّو النبي ﷺ', 90) on conflict (id) do nothing;

create sequence if not exists tasbih.guest_no;

insert into private.rate_limits (kind, max_hits) values
  ('tasbih_guest', 40)       -- أرقام جديدة في كل 10 دقائق لكل عنوان (مشتركو سوريا خلف عنوان واحد)
on conflict (kind) do nothing;

create or replace function public.tasbih_claim(p_device text, p_name text, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ms  text := tasbih.mosque_of(p_mosque);
  dev text := tasbih.device_hash(p_device);
  nm  text;
  cur text;
begin
  if ms is null then return jsonb_build_object('error', 'mosque'); end if;
  if not tasbih.allow('tasbih_claim', 120) then return jsonb_build_object('error', 'rate'); end if;
  if dev is null then return jsonb_build_object('error', 'device'); end if;

  if p_name = 'محب النبي #' then
    perform pg_advisory_xact_lock(hashtext('tasbih_guest:' || dev));   -- ضغطتان متزامنتان من الجوال نفسه: رقم واحد
    select x.name into nm from tasbih.names x
     where x.mosque = ms and x.device = dev and x.name ~ '^محب النبي [0-9]+$' order by x.last_active desc nulls last limit 1;
    if nm is null then
      if not tasbih.allow('tasbih_guest', 40) then return jsonb_build_object('error', 'rate'); end if;
      loop   -- يتخطى رقماً أنشأه المدير أو الاستيراد في أي مسجد
        nm := 'محب النبي ' || nextval('tasbih.guest_no');
        exit when not exists (select 1 from tasbih.names x where x.name = nm)
              and not exists (select 1 from tasbih.renamed r where r.old = nm);
      end loop;
      insert into tasbih.names (mosque, name, device) values (ms, nm, dev);
    end if;
    return jsonb_build_object('ok', true, 'name', nm, 'mosque', ms, 'guest', true);
  end if;

  nm := tasbih.resolve(ms, tasbih.clean_name(p_name));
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
