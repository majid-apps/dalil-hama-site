-- اختبار «اطلب خدمتك» (0051) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL KHIDMA TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'sv@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'sv@test', 'owner');
insert into public.categories (id, name, icon) values (32, 'عقارات', '🏠'), (31, 'سفر', '✈️'), (28, 'توصيل', '🛵'), (39, 'مدرسون', '📚'), (23, 'سيارات', '🚗'), (108, 'صهاريج', '🚚'), (96, 'برمجة', '💻'), (97, 'إنترنت', '📡'), (10, 'بقاليات', '🛒') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; l3 bigint; l4 bigint; l5 bigint; l6 bigint; l7 bigint; a jsonb; b jsonb; ta text; tb text; ka text; kb text; r jsonb; v jsonb; other jsonb; own text := 'AAAAAAAAAAAAAAAAAAAAAA'; 
begin
  select jsonb_object_agg(key, value) into other from public.settings where key <> 'prog_khidma';
  insert into public.listings (name, category_id, phones, status, area) values ('مكتب تجربة العقاري', 32, '{0944000001}', 'approved', 'الشريعة') returning id into l1;
  insert into public.listings (name, category_id, phones, status, area) values ('عقارات تجربة', 32, '{0944000002}', 'approved', 'الدباغة') returning id into l2;
  insert into public.listings (name, category_id, phones, status) values ('بقالية تجربة', 10, '{0944000003}', 'approved') returning id into l3;
  perform tt.err(public.sv_ask(l3), 'gone', 'بقالية ليست من تصنيفات البرنامج');
  insert into public.listings (name, category_id, phones, status) values ('معرض تجربة لتجارة السيارات', 23, '{0944000004}', 'approved') returning id into l4;
  insert into public.listings (name, category_id, phones, status) values ('تكسي تجربة', 23, '{0944000005}', 'approved') returning id into l5;
  insert into public.listings (name, category_id, phones, status) values ('معهد تجربة', 39, '{0944000006}', 'approved') returning id into l6;
  insert into public.listings (name, category_id, phones, status) values ('كلية تجربة', 39, '{0944000007}', 'approved') returning id into l7;
  perform tt.err(public.sv_ask(l4), 'gone', 'معرض سيارات'); perform tt.ok(public.sv_ask(l7)->>'kind' = 'school', 'الكلية صارت «مدارس وجامعات» (0057)');
  perform tt.ok(public.sv_ask(l1)->>'kind' = 'estate' and public.sv_ask(l5)->>'kind' = 'ride' and public.sv_ask(l6)->>'kind' = 'teach', 'النوع من البطاقة');
  perform tt.ok(khidma.kind(31, 'مكتب كذا للسياحة') = 'travel' and khidma.kind(31, 'سفريات كذا') = 'ride' and khidma.kind(28, 'كذا للشحن') = 'cargo' and khidma.kind(108, 'كذا') = 'tank' and khidma.kind(96, 'كذا') = 'soft' and khidma.kind(97, 'كذا') = 'net', 'وبقية الأنواع');
  perform tt.ok(not exists (select 1 from unnest(array['estate','travel','ride','cargo','tank','teach','soft','net']) k where khidma.word(k, true) is null or khidma.word(k, false) is null), 'لكل نوع نص');
  -- 0057: المجالات العشرة
  perform tt.ok((select bool_and(khidma.kind(c, n) = k and khidma.fits(c, n)) from (values (34, 'مكتب هندسي', 'eng'), (38, 'مدرسة كذا', 'school'), (1, 'مشفى كذا', 'hosp'), (42, 'جمعية كذا', 'help'), (47, 'الشيخ كذا', 'raqi'), (35, 'حوالات كذا', 'cash'), (45, 'كذا', 'other'), (44, 'عيادة بيطرية', 'vet'), (22, 'مغسل وزيوت كذا', 'care'), (39, 'معهد كذا', 'teach')) v(c, n, k)), 'المجالات العشرة من تصنيفها');
  perform tt.ok(not khidma.fits(74, 'مختار كذا'), 'لا يُعرض على المخاتير ولجان الأحياء (0087)');
  perform tt.ok(not khidma.fits(44, 'محل عصافير') and not khidma.fits(40, 'جامع كذا') and not khidma.fits(41, 'مديرية كذا') and not khidma.fits(46, 'ساحة كذا'), 'ولا زر لمحل حيوانات بلا طب، ولا لمسجد ودائرة ومعلم');
  perform tt.ok((select count(*) from unnest(array['estate','travel','ride','cargo','tank','teach','soft','net','eng','school','hosp','help','raqi','cash','vet','care','mukhtar','other']) k where khidma.word(k, true) is not null and khidma.word(k, false) is not null) = 18, 'ولكل منها نص');
  perform tt.ok(public.sv_ask(l1)->>'mode' = 'new' and not exists (select 1 from khidma.desks), 'السؤال وحده لا ينشئ شيئاً');
  perform tt.err(public.sv_ask(l1, null, '0944000001', '', 'x', true), 'bad', 'نوع غير معروف عند الاشتراك'); perform tt.err(public.sv_ask(l1, null, '0132222222', '', '', true), 'mobile', 'الأرضي مرفوض');
  a := public.sv_ask(l1, null, '0944000001', '  شقق   وأراضٍ ', 'estate', true); ta := a->>'token'; ka := a->>'key';
  perform tt.ok(a->>'status' = 'sent' and a->>'kind' = 'estate' and a->>'brands' = 'شقق وأراضٍ', 'طلب بانتظار الإدارة');
  perform tt.ok(not exists (select 1 from khidma.desks d where to_jsonb(d)::text like '%' || ta || '%'), 'الرمز مخزَّن مجزّأً فقط');
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_khidma') = '{}'::jsonb and public.sv_view(ka)->>'live' = 'false', 'لا زر قبل الموافقة');
  perform public.sv_count(ka); perform tt.ok((select asks from khidma.desks where card_id = l1) = 0, 'ولا يُعدّ طلب');
  begin perform public.khidma_admin('list'); raise exception 'FAIL: الزائر دخل الإدارة'; exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}', true);
  r := public.khidma_admin('list')->'asks'->0; perform tt.ok(r->>'phone' = '0944000001', 'الطلب عند الإدارة');
  perform tt.err(public.khidma_admin('decide', jsonb_build_object('id', r->'id', 'card', l2, 'ok', true)), 'gone', 'لا موافقة على بطاقة غير التي رآها');
  perform public.khidma_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', false)); perform tt.ok(public.sv_me(ta)->>'status' = 'refused', 'رفض');
  perform tt.ok(public.sv_send(ta)->>'status' = 'sent', 'وإعادة الطلب');
  perform tt.ok((public.khidma_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', true))->>'ok')::boolean, 'موافقة');
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_khidma') = jsonb_build_object(l1::text, ka), 'الزر على بطاقتها وحدها');
  perform public.sv_count(ka); perform public.sv_count(ta); perform tt.ok((public.sv_me(ta)->>'asks')::int = 1, 'عدد الطلبات');
  perform tt.err(public.sv_me(ka), 'not_found', 'رمز الصفحة لا يفتح اللوحة'); perform tt.err(public.sv_view(ta), 'gone', 'ورمز اللوحة لا يفتح الصفحة');
  perform tt.err(public.sv_ask(l1, null, '0944000009', '', '', true), 'has_desk', 'بطاقة مفعّلة لا يأخذها غيره');
  perform tt.err(public.sv_set(ta, '013', 'estate', '', '', false), 'mobile', 'رقم خاطئ'); perform tt.err(public.sv_set(ta, '0944000001', 'estate', '', '', null), 'bad', 'ناقص');
  perform tt.err(public.sv_set(ta, '0944000001', 'estate', '', repeat('س', 161), false), 'bad', 'ملاحظة طويلة');
  perform tt.err(public.sv_set(ta, '0944000001', 'x', '', '', false), 'bad', 'نوع غير معروف'); perform tt.err(public.sv_set(ta, '0944000001', null, '', '', false), 'bad', 'بلا نوع');

  insert into public.owner_links (listing_id, phone, token, expires_at) values (l2, '0944000002', private.tok_hash(own), now() + interval '1 day');
  perform tt.ok(public.sv_card(own)->>'mode' = 'new', 'رابط صاحب الرقم'); b := public.sv_card(own, null, '', '', '', true); tb := b->>'token'; kb := b->>'key';
  perform tt.ok(b->>'status' = 'live', 'يعمل بلا موافقة ثانية'); perform tt.ok(public.sv_card(own)->>'mode' = 'take', 'وعلى جهاز آخر');
  tb := public.sv_card(own, null, '', '', '', true)->>'token'; perform tt.err(public.sv_me(b->>'token'), 'not_found', 'القديم توقف'); perform tt.ok(public.sv_me(tb)->>'key' = kb, 'والصفحة نفسها');
  perform tt.err(public.sv_card('BBBBBBBBBBBBBBBBBBBBBB'), 'owner', 'رمز غير موجود');
  v := public.sv_near(ka)->'list'; perform tt.ok(jsonb_array_length(v) = 1 and v->0->>'key' = kb and not v->0 ? 'phone', 'محل آخر، بلا صفحته هو');
  update public.listings set area = 'الشريعة' where id = l2; perform tt.ok(jsonb_array_length(public.sv_near(null)->'list') = 2, 'وبلا رمز: كلها');
  v := public.sv_ask(l6, null, '0944000006', '', '', true); update khidma.desks set status = 'live' where card_id = l6; perform khidma.publish();
  perform tt.ok((select value->'opens' from public.settings where key = 'prog_khidma') = jsonb_build_object(l6::text, 'اطلب درساً أو دورة', l1::text, 'اطلب عقاراً أو اعرض عقارك', l2::text, 'اطلب عقاراً أو اعرض عقارك'), 'نص كل زر من نوعه');
  perform tt.ok(jsonb_array_length(public.sv_near(ka)->'list') = 1 and public.sv_near(v->>'key')->'list' = '[]'::jsonb and jsonb_array_length(public.sv_near(null)->'list') = 3, 'محل آخر من النوع نفسه فقط');
  perform public.sv_set(tb, '0944000002', 'soft', '', '', false); perform tt.ok(public.sv_near(ka)->'list' = '[]'::jsonb and public.sv_view(kb)->>'kind' = 'soft', 'تبديل النوع'); perform public.sv_set(tb, '0944000002', 'estate', '', '', false);
  perform public.sv_delete(v->>'token');
  perform public.sv_set(tb, '0944000002', 'estate', '', '', true); perform tt.ok(public.sv_near(ka)->'list' = '[]'::jsonb and not (select value->'keys' from public.settings where key = 'prog_khidma') ? l2::text, 'المتوقفة لا تظهر');
  update public.listings set status = 'hidden' where id = l1; perform tt.err(public.sv_view(ka), 'gone', 'بطاقة مخفية'); update public.listings set status = 'approved' where id = l1;
  perform public.khidma_admin('power', '{"on":false}'); select value into v from public.settings where key = 'prog_khidma';
  perform tt.ok(v->>'on' = 'false' and v->'keys' = '{}'::jsonb and public.sv_near(ka)->'list' = '[]'::jsonb, 'إيقاف البرنامج'); perform tt.err(public.sv_view(ka), 'off', 'وصفحته'); perform tt.err(public.sv_me(ta), 'off', 'ولوحته');
  perform public.khidma_admin('power', '{"on":true}'); perform tt.ok((public.sv_view(ka)->>'ok')::boolean, 'وتشغيله');
  perform public.khidma_admin('off', jsonb_build_object('card', l1)); perform tt.err(public.sv_view(ka), 'gone', 'أزالته الإدارة');
  r := public.sv_delete(tb); perform tt.ok((r->>'ok')::boolean and not exists (select 1 from khidma.desks), 'حذف صاحبها');
  perform tt.ok((select jsonb_object_agg(key, value) from public.settings where key <> 'prog_khidma') is not distinct from other, 'لم يُمسّ أي إعداد آخر في الدليل');
end $$;
do $$ begin
  perform tt.ok(not has_schema_privilege('anon', 'khidma', 'usage') and not has_function_privilege('anon', 'public.khidma_admin(text,jsonb)', 'execute') and has_function_privilege('anon', 'public.sv_view(text)', 'execute'), 'صلاحيات الزائر');
end $$;
\echo ALL KHIDMA TESTS PASSED
rollback;
