-- دليل حماة — المسبحة: الأسماء الجديدة عربية مفهومة، وحدّ أشد على إنشائها لكل عنوان (قرار مجيد 11/12).
-- الأسماء الموجودة لا تتأثر، ولا يتأثر من يعيد استعمال اسمه. المدير والاستيراد يتجاوزان القاعدة.
-- لا يُحفظ أي عنوان: الحدّ يعدّ بمفتاح العميل نفسه الذي تعدّ به الحدود الأخرى.

insert into private.rate_limits (kind, max_hits) values
  ('tasbih_newname', 4)      -- أسماء جديدة في كل 10 دقائق لكل عنوان (مشتركو سوريا خلف عنوان واحد، فالعدد ليس صغيراً جداً)
on conflict (kind) do nothing;

-- اسم جديد مقبول: حروف عربية وتشكيل ومسافات فقط، 3 أحرف فأكثر، لا حرف يتكرر 3 مرات متتالية، لا كلمة من حرف واحد
create or replace function tasbih.ok_new_name(p text)
returns boolean language sql immutable as $$
  select p ~ '^[ء-يً-ْـ ]+$'
     and char_length(regexp_replace(p, '[ً-ْـ ]', '', 'g')) >= 3
     and p !~ '(.)\1\1'
     and p !~ '(^| )[ء-ي]( |$)'
$$;

create or replace function public.tasbih_claim(p_device text, p_name text, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ms  text := tasbih.mosque_of(p_mosque);
  dev text := tasbih.device_hash(p_device);
  nm  text;
  cur text;
begin
  if ms is null then return jsonb_build_object('error', 'mosque'); end if;
  nm := tasbih.resolve(ms, tasbih.clean_name(p_name));
  if not tasbih.allow('tasbih_claim', 120) then return jsonb_build_object('error', 'rate'); end if;
  if dev is null then return jsonb_build_object('error', 'device'); end if;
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
