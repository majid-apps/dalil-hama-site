-- دليل حماة — العنوان لا يكرر اسم الحي (طلب مجيد 26/12)
-- الحي يظهر وحده على البطاقة، فيُحذف اسمه من العنوان إن كان جزءاً مستقلاً («القصور، جانب…») أو بادئاً قبل علاقة أو شارع («القصور خلف…»).
-- ما كان من اسم شارع أو معلم يبقى («شارع المرابط»، «دوار الأربعين»، «الحاضر الصغير»). وما بعد «؛» (فرع ثانٍ) لا يُمسّ.
-- ولا يُفرَّغ عنوان بطاقة لا رقم لها ولا موقع ولا رابط. آمنة للإعادة.

create or replace function private.addr_norm(t text) returns text language sql immutable as $$
  select btrim(regexp_replace(regexp_replace(translate(coalesce(t, ''), 'أإآةى', 'اااهي'), '[ً-ْـ«»()]', '', 'g'), '\s+', ' ', 'g'))
$$;

create or replace function private.address_no_area(p_address text, p_area text) returns text language plpgsql immutable as $$
declare
  head text; tail text := ''; area text := private.addr_norm(p_area); seg text; s text; n int; k int;
  keep text[] := '{}'; dropped boolean := false;
begin
  if p_address is null then return p_address; end if;
  k := position('؛' in p_address);
  head := case when k > 0 then left(p_address, k - 1) else p_address end;
  if k > 0 then tail := substr(p_address, k); end if;
  foreach seg in array regexp_split_to_array(head, '\s*[،,]\s*|\s+[-–—]\s+|\s*/\s*') loop
    s := btrim(seg, E' \t\n-–—.:_');
    continue when s = '';
    -- «حماة» و«حي» قبل اسم الحي من التكرار نفسه
    s := regexp_replace(s, '^((مدينة\s+)?(حماة|حماه)\s+|حي\s+)(?=\S)', '');
    -- «حماة» و«سوريا» وحدهما ليسا عنواناً: الدليل كله لحماة
    if private.addr_norm(s) ~ '^(حماه|سوريا|سوريه|مدينه حماه)$' then dropped := true; continue; end if;
    if area = '' then keep := keep || s; continue; end if;
    n := array_length(string_to_array(area, ' '), 1);
    if private.addr_norm(s) = area or private.addr_norm(btrim(seg)) = area or (area = 'الحاضر' and private.addr_norm(s) = 'الحاضر الكبير') then
      dropped := true; continue;
    end if;
    if private.addr_norm(array_to_string((regexp_split_to_array(s, '\s+'))[1:n], ' ')) = area
       and private.addr_norm((regexp_split_to_array(s, '\s+'))[n + 1]) ~
           '^(جانب|بجانب|مقابل|خلف|قرب|فوق|تحت|بعد|قبل|عند|شارع|الشارع|طلعه|نزله|دخله|سوق|ساحه|دوار|بناء|برج|مجمع|سنتر|اول|اخر|نهايه|بدايه|مدخل|مفرق|موقف|جوار|كورنيش|عباره|زقاق|تقاطع|شمال|جنوب|شرق|غرب|موقع)$' then
      s := btrim(array_to_string((regexp_split_to_array(s, '\s+'))[n + 1:], ' '), '() ');
      dropped := true;
    end if;
    keep := keep || s;
  end loop;
  if not dropped then return p_address; end if;
  s := array_to_string(keep, '، ') || tail;
  return nullif(btrim(s, '؛ '), '');
end $$;

create or replace function private.listing_address() returns trigger language plpgsql as $$
declare v text := private.address_no_area(new.address, new.area);
begin
  if v is null and coalesce(cardinality(new.phones), 0) = 0 and new.lat is null and coalesce(new.map_url, '') = '' then return new; end if;
  new.address := v;
  return new;
end $$;

drop trigger if exists listings_address on public.listings;
create trigger listings_address before insert or update of address, area on public.listings
  for each row execute function private.listing_address();

update public.listings set address = address
 where address is not null and private.address_no_area(address, area) is distinct from address;

-- فحص التصنيفات (26/12): أيقونة وكلمات بحث لما نقص، وإملاء «أدوات منزلية»
update public.categories set icon = '🧴' where id = 107 and icon = '📍';
update public.categories set icon = '🍳', name = 'أدوات منزلية' where id = 109 and icon = '📍';
update public.categories set icon = '🫘', keywords = 'بن قهوة محمصة محامص موالح مكسرات سكاكر ضيافة' where id = 62 and coalesce(keywords, '') = '';
update public.categories set icon = '🪪', keywords = 'مختار مخاتير لجنة حي' where id = 74 and coalesce(keywords, '') = '';
