-- اختبار 0070 على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL CARD-NUMBERS-BACKUP TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
do $$
declare c smallint; a bigint; b bigint; u uuid := gen_random_uuid(); d jsonb; n int; nx bigint; sq bigint;
begin
  if has_function_privilege('anon', 'public.admin_card_numbers_export()', 'execute') then raise exception 'FAIL: anon can export'; end if;
  if has_function_privilege('authenticated', 'private.card_numbers_restore(jsonb)', 'execute') then raise exception 'FAIL: restore exposed'; end if;
  begin
    perform public.admin_card_numbers_export(); raise exception 'FAIL: export without admin';
  exception when insufficient_privilege then null; end;

  delete from private.card_old;
  insert into public.categories (name, icon) values ('تصنيف اختبار 0070', 'x') returning id into c;
  insert into public.listings (id, name, category_id, phones, status, source) values (999001, 'بطاقة أ', c, array['0933000011'], 'approved', 'admin') returning id into a;
  insert into public.listings (id, name, category_id, phones, status, source) values (1500000, 'بطاقة ب', c, array['0933000012'], 'approved', 'admin') returning id into b;
  insert into private.card_old values (888001, a), (888002, b);
  update private.card_groups set next = 35777 where k = 'service';

  insert into auth.users (id, email) values (u, 'cards-test@example.test');
  insert into public.admins (user_id, email, role) values (u, 'cards-test@example.test', 'owner');
  perform set_config('request.jwt.claims', jsonb_build_object('sub', u, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', u::text, true);
  d := public.admin_card_numbers_export();
  if jsonb_array_length(d -> 'old') <> 2 or (d -> 'next' ->> 'service')::bigint <> 35777 then raise exception 'FAIL: export %', d; end if;

  -- قاعدة مستعادة من ZIP: البطاقات موجودة بلا أرقام قديمة وبعدّادات البداية
  delete from private.card_old; update private.card_groups set next = lo; perform setval('public.listings_id_seq', 1000000);
  delete from public.listings where id = a;
  n := private.card_numbers_restore(d);
  if n <> 1 or (select id from private.card_old where old = 888002) is distinct from b then raise exception 'FAIL: restore old (%)', n; end if;
  select next into nx from private.card_groups where k = 'service'; select last_value into sq from public.listings_id_seq;
  if nx <> 35777 then raise exception 'FAIL: next %', nx; end if;
  if sq < 1500000 then raise exception 'FAIL: seq % would collide', sq; end if;
  if private.next_card(c) <> 35777 then raise exception 'FAIL: new card number'; end if;
  -- الإعادة لا تكرر ولا ترجع بالعدّاد
  if private.card_numbers_restore(d) <> 0 or (select next from private.card_groups where k = 'service') <> 35778 then raise exception 'FAIL: second restore'; end if;
  raise notice 'ALL CARD-NUMBERS-BACKUP TESTS PASSED';
end $$;
rollback;
