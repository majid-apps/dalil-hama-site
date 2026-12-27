-- دليل حماة — رقم الواتساب هو الأساسي والأول (طلب مجيد 27/12)
-- الترتيب: رقم الواتساب المختلف إن كان ضمن الأرقام، ثم الجوالات، ثم الباقي؛ ويبقى ترتيب كل فئة كما أُدخل.
-- البطاقة الموسومة «لا يملك واتساب» لا تتغير. آمنة للإعادة.

create or replace function private.phones_wa_first() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(new.no_whatsapp, false) and coalesce(cardinality(new.phones), 0) > 1 then
    new.phones := array(
      select p from unnest(new.phones) with ordinality as t(p, i)
       order by case when public.normalize_phone(p) = public.normalize_phone(new.whatsapp) then 0
                     when public.normalize_phone(p) ~ '^09[0-9]{8}$' then 1
                     else 2 end, i);
  end if;
  return new;
end $$;

drop trigger if exists listings_phone_order on public.listings;
create trigger listings_phone_order before insert or update of phones, whatsapp, no_whatsapp on public.listings
  for each row execute function private.phones_wa_first();

-- البطاقات الموجودة. ما فيه رقم مستبعد يُترك حتى لا يغيّر الحارس حالته.
update public.listings l set whatsapp = l.whatsapp
 where cardinality(l.phones) > 1 and not coalesce(l.no_whatsapp, false)
   and not exists (select 1 from unnest(l.phones) p join public.excluded_phones e on e.phone = public.normalize_phone(p));
