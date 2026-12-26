-- أرقام البطاقات في النسخة الكاملة (ZIP): الرقم القديم لكل بطاقة، وأين وصل كل مجال، والتسلسل المؤقت.
-- دونها لا يفتح رابط قديم بعد الاستعادة، وتأخذ البطاقات الجديدة أرقاماً مؤقتة. قراءة للإدارة وحدها، والاستعادة من السيرفر وحده.

create or replace function public.admin_card_numbers_export()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'old', coalesce((select jsonb_agg(jsonb_build_array(o.old, o.id) order by o.old) from private.card_old o), '[]'::jsonb),
    'next', (select jsonb_object_agg(g.k, g.next) from private.card_groups g),
    'seq', (select s.last_value from public.listings_id_seq s));
end $$;
revoke execute on function public.admin_card_numbers_export() from public, anon;
grant execute on function public.admin_card_numbers_export() to authenticated;

/* بعد إعادة البطاقات: select private.card_numbers_restore('محتوى cards.json'). تُعاد بأمان، ولا ترجع بأي عدّاد إلى الوراء.
   رقم قديم لبطاقة لم تعد موجودة يُتجاوز. تعيد عدد الأرقام القديمة التي أُعيدت. */
create or replace function private.card_numbers_restore(p jsonb)
returns int language plpgsql set search_path = public as $$
declare n int;
begin
  insert into private.card_old (old, id)
    select (e ->> 0)::bigint, (e ->> 1)::bigint from jsonb_array_elements(p -> 'old') e
     where exists (select 1 from public.listings l where l.id = (e ->> 1)::bigint)
    on conflict (old) do nothing;
  get diagnostics n = row_count;
  update private.card_groups g set next = greatest(g.next, (p -> 'next' ->> g.k)::bigint) where p -> 'next' ? g.k;
  perform setval('public.listings_id_seq', greatest((select s.last_value from public.listings_id_seq s), coalesce((p ->> 'seq')::bigint, 0),
    (select coalesce(max(l.id), 0) from public.listings l where l.id >= 1000000)));
  return n;
end $$;
revoke execute on function private.card_numbers_restore(jsonb) from public, anon, authenticated;

notify pgrst, 'reload schema';
