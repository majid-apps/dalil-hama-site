-- اختبار migration 0039 على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى (rollback)، ويطبع «ALL AUDIT-FIX TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
do $$
declare c bigint; a bigint; t text := repeat('k', 40); r jsonb; l record; n int := 0; i int;
begin
  delete from private.rate_hits;
  insert into public.categories (name, icon) values ('تصنيف اختبار 0039', 'x') returning id into c;
  insert into public.listings (name, category_id, phones, whatsapp, status)
    values ('بطاقة اختبار', c, array['0900000002','0900000009','0900000001'], '0900000009', 'approved') returning id into a;
  insert into public.owner_links (token, listing_id, phone, expires_at) values (private.tok_hash(t), a, '0900000009', now() + interval '1 day');
  r := public.owner_edit(t, null, null, null, '0900000005');
  select phones, whatsapp into l from public.listings where id = a;
  if l.phones <> array['0900000002','0900000005','0900000001'] or l.whatsapp <> '0900000005' then raise exception 'FAIL owner_edit % % %', r, l.phones, l.whatsapp; end if;
  r := public.owner_edit(t, null, null, null, '0900000001'); -- رقم موجود: لا تكرار
  select phones, whatsapp into l from public.listings where id = a;
  if l.phones <> array['0900000002','0900000001'] or l.whatsapp <> '0900000001' then raise exception 'FAIL owner_edit dup % %', l.phones, l.whatsapp; end if;
  -- التاريخ القديم يُعدّ مزامنة كاملة، والحديث لا
  for i in 1..40 loop begin perform public.sync('1970-01-01'); n := n + 1; exception when others then null; end; end loop;
  if n <> 30 then raise exception 'FAIL sync old: %', n; end if;
  for i in 1..5 loop perform public.sync(now() - interval '7 days'); end loop;
  -- سقف الإيقاف لكل مصدر
  n := 0;
  for i in 1..6 loop
    insert into public.listings (name, category_id, phones, status) values ('إيقاف ' || i, c, array['091111111' || i], 'approved') returning id into a;
    r := public.flag_phone(a, '091111111' || i, false);
    if (r ->> 'held')::boolean then n := n + 1; end if;
  end loop;
  if n <> 3 then raise exception 'FAIL flag: %', n; end if;
  if (select max_hits from private.rate_limits where kind = 'lajna_key') <> 600 then raise exception 'FAIL lajna'; end if;
  raise notice 'ALL AUDIT-FIX TESTS PASSED';
end $$;
rollback;
