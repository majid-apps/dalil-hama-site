-- اختبار «اطلب قطعة» (0048) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL QITA TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'qt@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'qt@test', 'owner');
insert into public.categories (id, name, icon) values (22, 'صيانة سيارات', '🔧'), (23, 'سيارات', '🚗'), (95, 'خردة', '♻️'), (10, 'بقاليات', '🛒') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; l3 bigint; l4 bigint; l5 bigint; l6 bigint; l7 bigint; a jsonb; b jsonb; ta text; tb text; ka text; kb text; r jsonb; v jsonb; other jsonb; own text := 'AAAAAAAAAAAAAAAAAAAAAA';
begin
  select jsonb_object_agg(key, value) into other from public.settings where key <> 'prog_qita';
  insert into public.listings (name, category_id, phones, status, area) values ('مركز تجربة لقطع السيارات', 23, '{0944000001}', 'approved', 'الشريعة') returning id into l1;
  insert into public.listings (name, category_id, phones, status, area) values ('وكالة تجربة لقطع الغيار', 23, '{0944000002}', 'approved', 'الدباغة') returning id into l2;
  insert into public.listings (name, category_id, phones, status) values ('بقالية تجربة', 10, '{0944000003}', 'approved') returning id into l3;
  perform tt.err(public.qt_ask(l3), 'gone', 'بقالية ليست من تصنيفات البرنامج');
  insert into public.listings (name, category_id, phones, status) values ('معرض تجربة لتجارة السيارات', 23, '{0944000004}', 'approved') returning id into l4;
  insert into public.listings (name, category_id, phones, status) values ('تجربة لقطع الدراجات النارية', 23, '{0944000005}', 'approved') returning id into l5;
  insert into public.listings (name, category_id, phones, status) values ('شراء تجربة', 95, '{0944000006}', 'approved') returning id into l6;
  insert into public.listings (name, category_id, phones, status) values ('مغسل تجربة وغيار زيت', 22, '{0944000007}', 'approved') returning id into l7;
  perform tt.err(public.qt_ask(l4), 'gone', 'معرض سيارات بلا قطع'); perform tt.err(public.qt_ask(l7), 'gone', 'مغسل');
  perform tt.ok(public.qt_ask(l1)->>'kind' = 'car' and public.qt_ask(l5)->>'kind' = 'moto' and public.qt_ask(l6)->>'kind' = 'scrap', 'النوع من البطاقة');
  perform tt.ok(public.qt_ask(l1)->>'mode' = 'new' and not exists (select 1 from qita.desks), 'السؤال وحده لا ينشئ شيئاً');
  perform tt.err(public.qt_ask(l1, null, '0132222222', '', false, true), 'mobile', 'الأرضي مرفوض');
  a := public.qt_ask(l1, null, '0944000001', '  كوري   وياباني ', true, true); ta := a->>'token'; ka := a->>'key';
  perform tt.ok(a->>'status' = 'sent' and a->>'deliver' = 'true' and a->>'brands' = 'كوري وياباني', 'طلب بانتظار الإدارة');
  perform tt.ok(not exists (select 1 from qita.desks d where to_jsonb(d)::text like '%' || ta || '%'), 'الرمز مخزَّن مجزّأً فقط');
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_qita') = '{}'::jsonb and public.qt_view(ka)->>'live' = 'false', 'لا زر قبل الموافقة');
  perform public.qt_count(ka); perform tt.ok((select asks from qita.desks where card_id = l1) = 0, 'ولا يُعدّ طلب');
  begin perform public.qita_admin('list'); raise exception 'FAIL: الزائر دخل الإدارة'; exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}', true);
  r := public.qita_admin('list')->'asks'->0; perform tt.ok(r->>'phone' = '0944000001', 'الطلب عند الإدارة');
  perform tt.err(public.qita_admin('decide', jsonb_build_object('id', r->'id', 'card', l2, 'ok', true)), 'gone', 'لا موافقة على بطاقة غير التي رآها');
  perform public.qita_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', false)); perform tt.ok(public.qt_me(ta)->>'status' = 'refused', 'رفض');
  perform tt.ok(public.qt_send(ta)->>'status' = 'sent', 'وإعادة الطلب');
  perform tt.ok((public.qita_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', true))->>'ok')::boolean, 'موافقة');
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_qita') = jsonb_build_object(l1::text, ka), 'الزر على بطاقتها وحدها');
  perform public.qt_count(ka); perform public.qt_count(ta); perform tt.ok((public.qt_me(ta)->>'asks')::int = 1, 'عدد الطلبات');
  perform tt.err(public.qt_me(ka), 'not_found', 'رمز الصفحة لا يفتح اللوحة'); perform tt.err(public.qt_view(ta), 'gone', 'ورمز اللوحة لا يفتح الصفحة');
  perform tt.err(public.qt_ask(l1, null, '0944000009', '', false, true), 'has_desk', 'بطاقة مفعّلة لا يأخذها غيره');
  perform tt.err(public.qt_set(ta, '013', 'car', '', true, '', false), 'mobile', 'رقم خاطئ'); perform tt.err(public.qt_set(ta, '0944000001', 'car', '', null, '', false), 'bad', 'ناقص');
  perform tt.err(public.qt_set(ta, '0944000001', 'car', '', true, repeat('س', 161), false), 'bad', 'ملاحظة طويلة');
  perform tt.err(public.qt_set(ta, '0944000001', 'scrap', '', true, '', false), 'bad', 'محل القطع لا يصير مشتري خردة'); perform tt.err(public.qt_set(ta, '0944000001', 'x', '', true, '', false), 'bad', 'نوع غير معروف'); perform tt.err(public.qt_set(ta, '0944000001', null, '', true, '', false), 'bad', 'بلا نوع');

  insert into public.owner_links (listing_id, phone, token, expires_at) values (l2, '0944000002', private.tok_hash(own), now() + interval '1 day');
  perform tt.ok(public.qt_card(own)->>'mode' = 'new', 'رابط صاحب الرقم'); b := public.qt_card(own, null, '', '', false, true); tb := b->>'token'; kb := b->>'key';
  perform tt.ok(b->>'status' = 'live', 'يعمل بلا موافقة ثانية'); perform tt.ok(public.qt_card(own)->>'mode' = 'take', 'وعلى جهاز آخر');
  tb := public.qt_card(own, null, '', '', false, true)->>'token'; perform tt.err(public.qt_me(b->>'token'), 'not_found', 'القديم توقف'); perform tt.ok(public.qt_me(tb)->>'key' = kb, 'والصفحة نفسها');
  perform tt.err(public.qt_card('BBBBBBBBBBBBBBBBBBBBBB'), 'owner', 'رمز غير موجود');
  v := public.qt_near(ka)->'list'; perform tt.ok(jsonb_array_length(v) = 1 and v->0->>'key' = kb and not v->0 ? 'phone', 'محل آخر، بلا صفحته هو');
  update public.listings set area = 'الشريعة' where id = l2; perform tt.ok(jsonb_array_length(public.qt_near(null)->'list') = 2, 'وبلا رمز: كلها');
  v := public.qt_ask(l6, null, '0944000006', '', true, true); update qita.desks set status = 'live' where card_id = l6; perform qita.publish();
  perform tt.ok((select value->'opens' from public.settings where key = 'prog_qita') = jsonb_build_object(l6::text, 'اعرض ما عندك للبيع'), 'نص زر مشتري الخردة');
  perform tt.ok(jsonb_array_length(public.qt_near(ka)->'list') = 1 and public.qt_near(v->>'key')->'list' = '[]'::jsonb and jsonb_array_length(public.qt_near(null)->'list') = 3, 'محل آخر من النوع نفسه فقط');
  perform public.qt_set(tb, '0944000002', 'moto', '', false, '', false); perform tt.ok(public.qt_near(ka)->'list' = '[]'::jsonb and public.qt_view(kb)->>'kind' = 'moto', 'تبديل النوع إلى الدراجات'); perform public.qt_set(tb, '0944000002', 'car', '', false, '', false);
  perform public.qt_delete(v->>'token');
  perform public.qt_set(tb, '0944000002', 'car', '', false, '', true); perform tt.ok(public.qt_near(ka)->'list' = '[]'::jsonb and not (select value->'keys' from public.settings where key = 'prog_qita') ? l2::text, 'المتوقفة لا تظهر');
  update public.listings set status = 'hidden' where id = l1; perform tt.err(public.qt_view(ka), 'gone', 'بطاقة مخفية'); update public.listings set status = 'approved' where id = l1;
  perform public.qita_admin('power', '{"on":false}'); select value into v from public.settings where key = 'prog_qita';
  perform tt.ok(v->>'on' = 'false' and v->'keys' = '{}'::jsonb and public.qt_near(ka)->'list' = '[]'::jsonb, 'إيقاف البرنامج'); perform tt.err(public.qt_view(ka), 'off', 'وصفحته'); perform tt.err(public.qt_me(ta), 'off', 'ولوحته');
  perform public.qita_admin('power', '{"on":true}'); perform tt.ok((public.qt_view(ka)->>'ok')::boolean, 'وتشغيله');
  perform public.qita_admin('off', jsonb_build_object('card', l1)); perform tt.err(public.qt_view(ka), 'gone', 'أزالته الإدارة');
  r := public.qt_delete(tb); perform tt.ok((r->>'ok')::boolean and not exists (select 1 from qita.desks), 'حذف صاحبها');
  perform tt.ok((select jsonb_object_agg(key, value) from public.settings where key <> 'prog_qita') is not distinct from other, 'لم يُمسّ أي إعداد آخر في الدليل');
end $$;
do $$ begin
  perform tt.ok(not has_schema_privilege('anon', 'qita', 'usage') and not has_function_privilege('anon', 'public.qita_admin(text,jsonb)', 'execute') and has_function_privilege('anon', 'public.qt_view(text)', 'execute'), 'صلاحيات الزائر');
end $$;
\echo ALL QITA TESTS PASSED
rollback;
