-- اختبار «شام كاش» (0056) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL SHAM TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'sm@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'sm@test', 'owner');
insert into public.categories (id, name, icon) values (111, 'غاز', '🔥') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; a jsonb; r jsonb; k text; other jsonb; tk text := 'AAAAAAAAAAAAAAAAAAAAAA'; tk2 text := 'BBBBBBBBBBBBBBBBBBBBBB'; pic text := 'data:image/png;base64,iVBORw0KGgo='; p text;
begin
  select jsonb_object_agg(key, value) into other from public.settings where key <> 'prog_sham';
  insert into public.listings (name, category_id, phones, status) values ('بطاقة تجربة', 111, '{0944000001}', 'approved') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('بطاقة أخرى', 111, '{0944000002}', 'approved') returning id into l2;
  -- لوحة في كل برنامج موجود تُعرف بها البطاقة: يكفي أن تُجرَّب الأعمدة نفسها
  create temp table seen (prog text) on commit drop;
  foreach p in array (select progs from sham.config) loop
    if to_regclass(p || '.desks') is not null then
      if (select count(*) from information_schema.columns where table_schema = p and table_name = 'desks' and column_name in ('token_hash', 'card_id', 'phone', 'status')) <> 4 then raise exception 'FAIL: لوحات % تغيرت', p; end if;
      perform tt.err(public.sm_me(p, tk), 'not_found', 'رمز مختلق في ' || p); insert into seen values (p);
    end if;
  end loop;
  if not exists (select 1 from seen where prog = 'wafir') then return; end if;
  execute $q$ insert into wafir.desks (token_hash, card_key, card_id, status, phone, kind, items) values (sham.hash($1), 'k1', $2, 'live', '0944000001', 'gas', '{home}'), (sham.hash($3), 'k2', $4, 'sent', '0944000002', 'gas', '{home}') $q$ using tk, l1, tk2, l2;
  perform tt.err(public.sm_me('wafir', tk2), 'not_found', 'لوحة لم تُقبل بعد'); perform tt.err(public.sm_me('asaar', tk), 'not_found', 'برنامج خارج القائمة'); perform tt.err(public.sm_me('private', tk), 'not_found', 'مخطط آخر'); perform tt.err(public.sm_me(null, tk), 'not_found', 'بلا برنامج'); perform tt.err(public.sm_me('wafir', null), 'not_found', 'بلا رمز');
  a := public.sm_me('wafir', tk); perform tt.ok(a->>'live' = 'false' and a->'ask' = 'null'::jsonb and a->>'card' = l1::text, 'لا حساب بعد'); perform tt.err(public.sm_of(l1), 'gone', 'ولا زر');
  perform tt.err(public.sm_set('wafir', tk, 'ABCD1234', 'أ'), 'holder', 'الاسم لازم'); perform tt.err(public.sm_set('wafir', tk, 'رمز', 'أحمد تجربة'), 'code', 'رمز بأحرف عربية'); perform tt.err(public.sm_set('wafir', tk, '123', 'أحمد تجربة'), 'code', 'رمز قصير'); perform tt.err(public.sm_set('wafir', tk, '', 'أحمد تجربة'), 'empty', 'لا رمز ولا صورة'); perform tt.err(public.sm_set('wafir', tk, '', 'أحمد تجربة', 'data:text/html;base64,AAAA'), 'bad', 'ليست صورة'); perform tt.err(public.sm_set('wafir', tk2, 'ABCD1234', 'أحمد تجربة'), 'not_found', 'لوحة غير مقبولة');
  a := public.sm_set('wafir', tk, 'abcd 1234 ef', 'أحمد  تجربة', pic); perform tt.ok(a->'ask'->>'code' = 'abcd1234ef' and a->'ask'->>'holder' = 'أحمد تجربة' and a->>'live' = 'false', 'ينتظر الموافقة'); perform tt.err(public.sm_of(l1), 'gone', 'لا يراه الزبائن بعد');
  begin perform public.sham_admin('list'); raise exception 'FAIL: الزائر دخل الإدارة'; exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}', true);
  r := public.sham_admin('list')->'asks'->0; perform tt.ok(r->>'text' like 'حساب جديد: أحمد تجربة، رمزه abcd1234ef، مع صورة الرمز', 'الطلب عند الإدارة'); perform tt.ok(public.sm_view(r->>'key')->>'live' = 'false' and public.sm_view(r->>'key')->>'img' = pic, 'معاينة المدير');
  perform tt.err(public.sham_admin('decide', jsonb_build_object('id', r->'id', 'card', l2, 'ok', true)), 'gone', 'بطاقة غير التي رآها');
  perform public.sham_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', true)); k := public.sm_of(l1)->>'key'; a := public.sm_view(k); perform tt.ok(a->>'live' = 'true' and a->>'code' = 'abcd1234ef' and a->>'phone' = '0944000001', 'صفحة الدفع'); perform tt.err(public.sm_view(r->>'key'), 'gone', 'رابط المعاينة انتهى'); perform tt.ok((select value->'keys'->>l1::text = k and value->'cats' = '[]'::jsonb from public.settings where key = 'prog_sham'), 'الزر على البطاقة');
  perform public.sm_set('wafir', tk, 'QQQQ1111', 'أحمد تجربة'); r := public.sham_admin('list')->'asks'->0; perform public.sm_set('wafir', tk, 'EVIL6666', 'أحمد تجربة'); perform tt.err(public.sham_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', true)), 'gone', 'تغيّر الحساب بعد أن رآه المدير');
  -- التغيير لا يمسّ القديم قبل الموافقة
  a := public.sm_set('wafir', tk, 'ZZZZ9999', 'شخص آخر'); perform tt.ok(public.sm_view(k)->>'code' = 'abcd1234ef' and a->'ask'->>'code' = 'ZZZZ9999' and a->'ask'->>'img' = pic, 'الزبائن يرون القديم حتى الموافقة'); r := public.sham_admin('list')->'asks'->0; perform tt.ok(r->>'text' like 'تغيير الحساب (كان باسم أحمد تجربة) إلى: شخص آخر%', 'والإدارة ترى أنه تغيير');
  perform public.sham_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', false)); a := public.sm_me('wafir', tk); perform tt.ok(a->>'refused' = 'true' and a->>'code' = 'abcd1234ef' and a->>'live' = 'true', 'رُفض التغيير وبقي القديم');
  perform public.sm_set('wafir', tk, 'ZZZZ9999', 'أحمد تجربة', ''); perform public.sm_set('wafir', tk, 'abcd1234ef', 'أحمد تجربة', pic); perform tt.ok(public.sham_admin('list')->'asks' = '[]'::jsonb, 'عاد إلى حسابه نفسه: لا طلب');
  perform tt.ok(public.sham_admin('card', jsonb_build_object('card', l1))->'card'->>'text' = 'حساب شام كاش باسم أحمد تجربة، رمزه abcd1234ef', 'حال البطاقة عند الإدارة');
  update public.listings set id = 987654 where id = l1; perform sham.publish(); perform tt.ok(public.sm_of(987654)->>'key' = k, 'الرقم الجديد للبطاقة');
  perform public.sham_admin('power', '{"on":false}'); perform tt.err(public.sm_of(987654), 'gone', 'إيقاف البرنامج'); perform tt.err(public.sm_view(k), 'off', 'وصفحته'); perform tt.err(public.sm_me('wafir', tk), 'off', 'ولوحته'); perform public.sham_admin('power', '{"on":true}');
  update public.listings set status = 'hidden' where id = 987654; perform tt.err(public.sm_view(k), 'gone', 'بطاقة مخفية'); update public.listings set status = 'approved' where id = 987654;
  a := public.sm_off('wafir', tk); perform tt.ok(a->>'live' = 'false' and not exists (select 1 from sham.accounts), 'أزاله صاحبه'); perform tt.ok(other = (select jsonb_object_agg(key, value) from public.settings where key <> 'prog_sham'), 'لم يتغير أي إعداد آخر');
end $$;
select tt.ok(not exists (select 1 from pg_proc p where p.pronamespace = 'sham'::regnamespace and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) and not has_schema_privilege('anon', 'sham', 'usage'), 'الزائر لا يصل إلى المخطط');
select tt.ok((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'sm\_%' and has_function_privilege('anon', p.oid, 'execute')) = 5 and not has_function_privilege('anon', 'public.sham_admin(text,jsonb)', 'execute'), 'الدوال المفتوحة هي المقصودة وحدها');
select 'ALL SHAM TESTS PASSED' as result;
rollback;
