-- اختبار «رفيق الدرب» (0088) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL DARB TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'dr@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'dr@test', 'owner');
insert into public.categories (id, name, icon) values (23, 'سيارات ومواصلات', '🚗') on conflict do nothing;
insert into public.areas (name) values ('حي تجربة أ'), ('حي تجربة ب') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; base jsonb; r jsonb; t1 text; dt text; id1 bigint; sid bigint; day date := darb.today() + 2;
  adm text := '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}';
begin
  insert into public.listings (name, category_id, phones, status) values ('تكسي تجربة', 23, '{0944000001}', 'approved') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('قطع تبديل تجربة', 23, '{0944000002}', 'approved') returning id into l2;
  base := jsonb_build_object('kind', 'offer', 'from', 'حي تجربة أ', 'to', 'دمشق', 'day', day, 'at', 480, 'flex', 60, 'phone', '0944111111', 'adult', true);

  perform tt.err(public.rf_post(base || '{"phone":"013222222"}'), 'mobile', 'الرقم الأرضي مرفوض');
  perform tt.err(public.rf_post(base || '{"to":"مكان وهمي"}'), 'place', 'مكان غير معروف');
  perform tt.err(public.rf_post(base || '{"adult":false}'), 'adult', 'دون 18');
  perform tt.err(public.rf_post(base || '{"flex":7}'), 'bad', 'هامش غير معروف');
  perform tt.err(public.rf_post(base || '{"day":"كلام"}'), 'bad', 'تاريخ تالف');
  perform tt.err(public.rf_post(base || jsonb_build_object('day', darb.today() - 1)), 'day', 'يوم مضى');
  perform tt.err(public.rf_post(base || '{"kind":"school","to":"حي تجربة ب"}'), 'school', 'المدارس لسائق مسجّل وحده');
  perform tt.err(public.rf_post(base || jsonb_build_object('day', darb.today(), 'at', 0, 'flex', 15)), case when (now() at time zone 'Asia/Damascus')::time > '00:15' then 'past' else 'many' end, 'ساعة مضت');
  r := public.rf_post(base); t1 := r->>'token'; id1 := (r->>'id')::bigint;
  perform tt.ok(r->>'status' = 'live', 'ينشر فوراً');
  perform tt.ok((public.rf_view()->'ads'->0->>'outer')::boolean, 'دمشق خارجي');
  perform tt.ok(not exists (select 1 from darb.ads a where to_jsonb(a)::text like '%' || t1 || '%'), 'الرمز مجزّأ');
  perform public.rf_post(base); perform public.rf_post(base);
  perform tt.err(public.rf_post(base), 'many', 'ثلاثة إعلانات للرقم');
  perform tt.ok(public.rf_done(t1, 'full')->>'ok' = 'true' and jsonb_array_length(public.rf_view()->'ads') = 2, 'المكتمل يختفي');
  perform tt.ok(jsonb_array_length(public.rf_mine(array[t1])->'ads') = 1, 'صاحبه يراه');
  perform tt.ok(public.rf_done(t1, 'delete')->>'ok' = 'true', 'الحذف'); perform tt.err(public.rf_done(t1, 'delete'), 'not_found', 'الحذف مرة واحدة');

  perform tt.err(public.rf_ask(l2), 'gone', 'قطع التبديل لا تُدعى سائقاً');
  r := public.rf_ask(l1, '0944000001', true); dt := r->>'token';
  perform tt.ok(r->>'status' = 'sent' and public.rf_view() is not null and not (select value->'keys' ? l1::text from public.settings where key = 'prog_darb'), 'لا شيء على البطاقة قبل الموافقة');
  perform tt.err(public.rf_post(base || '{"kind":"school","to":"حي تجربة ب","phone":"0944000001"}', dt), 'school', 'سائق ينتظر الموافقة لا يعلن للمدارس');

  perform set_config('request.jwt.claims', adm, true);
  sid := (public.darb_admin('list')->'asks'->0->>'id')::bigint;
  perform tt.ok(public.darb_admin('decide', jsonb_build_object('id', sid, 'card', l1, 'ok', true))->>'ok' = 'true', 'الموافقة على السائق');
  perform tt.ok((select value->'keys' ? l1::text from public.settings where key = 'prog_darb'), 'زره على بطاقته');
  r := public.rf_post(base || '{"kind":"school","to":"حي تجربة ب","phone":"0944000001"}', dt);
  perform tt.ok(r->>'status' = 'wait' and not exists (select 1 from jsonb_array_elements(public.rf_view()->'ads') x where x->>'kind' = 'school'), 'إعلان المدرسة ينتظر');
  sid := (public.darb_admin('list')->'asks'->0->>'id')::bigint;
  perform tt.ok(sid < 0 and public.darb_admin('decide', jsonb_build_object('id', sid, 'card', l1, 'ok', true))->>'ok' = 'true', 'الموافقة على إعلان المدرسة');
  perform tt.ok(exists (select 1 from jsonb_array_elements(public.rf_view()->'ads') x where x->>'kind' = 'school' and x->'driver'->>'name' = 'تكسي تجربة'), 'يظهر باسم البطاقة');

  delete from private.rate_hits;
  r := public.rf_post(base || '{"phone":"0944222222","lat":35.13181,"lng":36.75781,"rad":1000}');
  perform tt.ok((select lat <> 35.13181 and abs(lat - 35.13181) < 0.002 and rad = 1000 from darb.ads where id = (r->>'id')::bigint), 'الموقع يُحفظ مقرّباً');
  perform tt.ok((select (x->>'dist')::int < 400 and not x ? 'lat' from jsonb_array_elements(public.rf_view(35.1318, 36.7578)->'ads') x where x->>'id' = r->>'id'), 'المسافة وحدها');
  perform tt.ok((select (x->>'dist')::int > 5000 from jsonb_array_elements(public.rf_view(35.2, 36.7578)->'ads') x where x->>'id' = r->>'id'), 'بعيد');
  perform tt.err(public.rf_post(base || '{"phone":"0944333333","lat":35.13,"lng":36.75,"rad":9000}'), 'bad', 'دائرة غير معروفة');

  select id into id1 from darb.ads where phone = '0944111111' limit 1;
  insert into darb.reports values (id1, 'a'), (id1, 'b');
  r := public.rf_report(id1);
  perform tt.ok(r->>'ok' = 'true' and (select status from darb.ads where id = id1) = 'hidden', 'ثلاثة بلاغات تخفي');
  perform public.darb_admin('ban', jsonb_build_object('id', id1));
  perform tt.ok(not exists (select 1 from darb.ads where phone = '0944111111'), 'الحظر يحذف إعلاناته');
  perform tt.err(public.rf_post(base), 'banned', 'المحظور لا يعلن');
  perform public.darb_admin('power', '{"on":false}');
  perform tt.err(public.rf_view(), 'off', 'الإيقاف');
  raise notice 'ALL DARB TESTS PASSED';
end $$;
rollback;
