-- اختبار «إصلاح» (0049) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL ISLAH TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'fx@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'fx@test', 'owner');
insert into public.categories (id, name, icon) values (22, 'صيانة سيارات', '🔧'), (23, 'سيارات', '🚗'), (25, 'ورشات', '🛠'), (15, 'موبايلات', '📱'), (10, 'بقاليات', '🛒') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; l3 bigint; l4 bigint; l5 bigint; l6 bigint; l7 bigint; a jsonb; b jsonb; ta text; tb text; ka text; kb text; r jsonb; v jsonb; other jsonb; own text := 'AAAAAAAAAAAAAAAAAAAAAA'; c1 text; c2 text; j1 int;
begin
  select jsonb_object_agg(key, value) into other from public.settings where key <> 'prog_islah';
  insert into public.listings (name, category_id, phones, status, area) values ('مركز تجربة لصيانة السيارات', 22, '{0944000001}', 'approved', 'الشريعة') returning id into l1;
  insert into public.listings (name, category_id, phones, status, area) values ('كراج تجربة', 22, '{0944000002}', 'approved', 'الدباغة') returning id into l2;
  insert into public.listings (name, category_id, phones, status) values ('بقالية تجربة', 10, '{0944000003}', 'approved') returning id into l3;
  perform tt.err(public.fx_ask(l3), 'gone', 'بقالية ليست من تصنيفات البرنامج');
  insert into public.listings (name, category_id, phones, status) values ('معرض تجربة لتجارة السيارات', 23, '{0944000004}', 'approved') returning id into l4;
  insert into public.listings (name, category_id, phones, status) values ('تجربة لصيانة الموبايل', 15, '{0944000005}', 'approved') returning id into l5;
  insert into public.listings (name, category_id, phones, status) values ('معلم تجربة', 25, '{0944000006}', 'approved') returning id into l6;
  insert into public.listings (name, category_id, phones, status) values ('مغسل تجربة وغيار زيت', 22, '{0944000007}', 'approved') returning id into l7;
  perform tt.err(public.fx_ask(l4), 'gone', 'معرض سيارات'); perform tt.err(public.fx_ask(l7), 'gone', 'مغسل');
  perform tt.ok(islah.fits(22, 'تجربة للراديتيرات') and islah.fits(23, 'تجربة تجليس سيارات') and not islah.fits(23, 'كراج تومين'), 'ورشات بأسمائها');
  perform tt.ok(public.fx_ask(l1)->>'kind' = 'car' and public.fx_ask(l5)->>'kind' = 'dev' and public.fx_ask(l6)->>'kind' = 'home', 'النوع من البطاقة');
  perform tt.ok(public.fx_ask(l1)->>'mode' = 'new' and not exists (select 1 from islah.desks), 'السؤال وحده لا ينشئ شيئاً');
  perform tt.err(public.fx_ask(l1, null, '0132222222', '', false, true), 'mobile', 'الأرضي مرفوض');
  a := public.fx_ask(l1, null, '0944000001', '  كوري   وياباني ', true, true); ta := a->>'token'; ka := a->>'key';
  perform tt.ok(a->>'status' = 'sent' and a->>'visit' = 'true' and a->>'brands' = 'كوري وياباني', 'طلب بانتظار الإدارة');
  perform tt.ok(not exists (select 1 from islah.desks d where to_jsonb(d)::text like '%' || ta || '%'), 'الرمز مخزَّن مجزّأً فقط');
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_islah') = '{}'::jsonb and public.fx_view(ka)->>'live' = 'false', 'لا زر قبل الموافقة');
  perform public.fx_count(ka); perform tt.ok((select asks from islah.desks where card_id = l1) = 0, 'ولا يُعدّ طلب');
  begin perform public.islah_admin('list'); raise exception 'FAIL: الزائر دخل الإدارة'; exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}', true);
  r := public.islah_admin('list')->'asks'->0; perform tt.ok(r->>'phone' = '0944000001', 'الطلب عند الإدارة');
  perform tt.err(public.islah_admin('decide', jsonb_build_object('id', r->'id', 'card', l2, 'ok', true)), 'gone', 'لا موافقة على بطاقة غير التي رآها');
  perform public.islah_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', false)); perform tt.ok(public.fx_me(ta)->>'status' = 'refused', 'رفض');
  perform tt.ok(public.fx_send(ta)->>'status' = 'sent', 'وإعادة الطلب');
  perform tt.ok((public.islah_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', true))->>'ok')::boolean, 'موافقة');
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_islah') = jsonb_build_object(l1::text, ka), 'الزر على بطاقتها وحدها');
  perform public.fx_count(ka); perform public.fx_count(ta); perform tt.ok((public.fx_me(ta)->>'asks')::int = 1, 'عدد الطلبات');
  perform tt.err(public.fx_me(ka), 'not_found', 'رمز الصفحة لا يفتح اللوحة'); perform tt.err(public.fx_view(ta), 'gone', 'ورمز اللوحة لا يفتح الصفحة');
  perform tt.err(public.fx_ask(l1, null, '0944000009', '', false, true), 'has_desk', 'بطاقة مفعّلة لا يأخذها غيره');
  perform tt.err(public.fx_set(ta, '013', 'car', '', true, '', false), 'mobile', 'رقم خاطئ'); perform tt.err(public.fx_set(ta, '0944000001', 'car', '', null, '', false), 'bad', 'ناقص');
  perform tt.err(public.fx_set(ta, '0944000001', 'car', '', true, repeat('س', 161), false), 'bad', 'ملاحظة طويلة');
  perform tt.err(public.fx_set(ta, '0944000001', 'x', '', true, '', false), 'bad', 'نوع غير معروف'); perform tt.err(public.fx_set(ta, '0944000001', null, '', true, '', false), 'bad', 'بلا نوع');

  -- الإيصالات
  c1 := 'CCCCCCCCCCCCCCCCCCCCC1'; c2 := 'CCCCCCCCCCCCCCCCCCCCC2';
  v := public.fx_add(ta, c1, islah.today() + 2, 150000); j1 := (v->>'job')::int; perform tt.ok(jsonb_array_length(v->'jobs') = 1 and v->'jobs'->0->>'no' = '101', 'إيصال جديد');
  v := public.fx_add(ta, c1, islah.today() + 2, 150000); perform tt.ok((v->>'job')::int = j1 and jsonb_array_length(v->'jobs') = 1, 'إعادة المحاولة لا تكرره');
  perform tt.ok(public.fx_add(ta, c2)->'jobs'->0->>'no' = '102', 'والتالي برقم تالٍ');
  perform tt.err(public.fx_add(ta, 'x'), 'bad', 'رمز تالف'); perform tt.err(public.fx_add(ta, 'CCCCCCCCCCCCCCCCCCCCC3', islah.today() - 1), 'due', 'موعد مضى'); perform tt.err(public.fx_add(ta, 'CCCCCCCCCCCCCCCCCCCCC3', null, 0), 'bad', 'سعر صفر');
  v := public.fx_job(c1); perform tt.ok(v->>'st' = 'got' and v->>'cost' = '150000' and not v ? 'id' and not v ? 'key', 'صفحة المتابعة');
  perform tt.ok(not exists (select 1 from islah.jobs x where to_jsonb(x)::text like '%' || c1 || '%'), 'رمزه مجزّأ');
  perform tt.err(public.fx_move(ta, j1, 'xx', null, null, 0), 'bad', 'حالة غير معروفة'); perform tt.err(public.fx_move(ta, j1, 'done', null, null, 5), 'bad', 'ضمان غير معروف'); perform tt.err(public.fx_move(ta, 0, 'ready', null, null, 0), 'no_job', 'إيصال غير موجود');
  perform public.fx_move(ta, j1, 'ready', null, 175000, 90); v := public.fx_job(c1); perform tt.ok(v->>'st' = 'ready' and v->>'cost' = '175000' and v->>'days' = '0' and v->>'closed' is null, 'جاهز، ولا ضمان قبل التسليم');
  perform public.fx_move(ta, j1, 'done', null, 175000, 90); v := public.fx_job(c1); perform tt.ok(v->>'days' = '90' and (v->>'closed')::date = islah.today(), 'سُلّم بضمان');
  update islah.jobs set closed_on = closed_on - 80 where id = j1; perform public.fx_move(ta, j1, 'done', null, 170000, 90); perform tt.ok((public.fx_job(c1)->>'closed')::date = islah.today() - 80, 'تعديل السعر لا يمدّد الضمان');
  perform public.fx_add(ta, 'CCCCCCCCCCCCCCCCCCCCC4'); perform tt.ok((public.fx_job(c1)->>'ok')::boolean, 'يبقى ما دام في الضمان');
  update islah.jobs set closed_on = closed_on - 20 where id = j1; perform public.fx_add(ta, 'CCCCCCCCCCCCCCCCCCCCC5'); perform tt.err(public.fx_job(c1), 'no_job', 'ويُحذف بعده');

  insert into public.owner_links (listing_id, phone, token, expires_at) values (l2, '0944000002', private.tok_hash(own), now() + interval '1 day');
  perform tt.ok(public.fx_card(own)->>'mode' = 'new', 'رابط صاحب الرقم'); b := public.fx_card(own, null, '', '', false, true); tb := b->>'token'; kb := b->>'key';
  perform tt.ok(b->>'status' = 'live', 'يعمل بلا موافقة ثانية'); perform tt.ok(public.fx_card(own)->>'mode' = 'take', 'وعلى جهاز آخر');
  tb := public.fx_card(own, null, '', '', false, true)->>'token'; perform tt.err(public.fx_me(b->>'token'), 'not_found', 'القديم توقف'); perform tt.ok(public.fx_me(tb)->>'key' = kb, 'والصفحة نفسها');
  perform tt.err(public.fx_card('BBBBBBBBBBBBBBBBBBBBBB'), 'owner', 'رمز غير موجود');
  j1 := (public.fx_me(ta)->'jobs'->0->>'id')::int; perform tt.err(public.fx_move(tb, j1, 'ready', null, null, 0), 'no_job', 'ورشة لا تمسّ إيصال غيرها'); perform public.fx_drop(tb, j1); perform tt.err(public.fx_add(tb, c2), 'bad', 'ولا رمزه');
  perform tt.ok(jsonb_array_length(public.fx_me(ta)->'jobs') = 3 and jsonb_array_length(public.fx_drop(ta, j1)->'jobs') = 2, 'وصاحبها يحذفه');
  v := public.fx_near(ka)->'list'; perform tt.ok(jsonb_array_length(v) = 1 and v->0->>'key' = kb and not v->0 ? 'phone', 'محل آخر، بلا صفحته هو');
  update public.listings set area = 'الشريعة' where id = l2; perform tt.ok(jsonb_array_length(public.fx_near(null)->'list') = 2, 'وبلا رمز: كلها');
  v := public.fx_ask(l6, null, '0944000006', '', true, true); update islah.desks set status = 'live' where card_id = l6; perform islah.publish();
  perform tt.ok((select value->'opens' from public.settings where key = 'prog_islah') = jsonb_build_object(l6::text, 'اطلب زيارة أو سعراً'), 'نص زر أعمال البيت');
  perform tt.ok(jsonb_array_length(public.fx_near(ka)->'list') = 1 and public.fx_near(v->>'key')->'list' = '[]'::jsonb and jsonb_array_length(public.fx_near(null)->'list') = 3, 'محل آخر من النوع نفسه فقط');
  perform public.fx_set(tb, '0944000002', 'dev', '', false, '', false); perform tt.ok(public.fx_near(ka)->'list' = '[]'::jsonb and public.fx_view(kb)->>'kind' = 'dev', 'تبديل النوع'); perform public.fx_set(tb, '0944000002', 'car', '', false, '', false);
  perform public.fx_delete(v->>'token');
  perform public.fx_set(tb, '0944000002', 'car', '', false, '', true); perform tt.ok(public.fx_near(ka)->'list' = '[]'::jsonb and not (select value->'keys' from public.settings where key = 'prog_islah') ? l2::text, 'المتوقفة لا تظهر');
  update public.listings set status = 'hidden' where id = l1; perform tt.err(public.fx_view(ka), 'gone', 'بطاقة مخفية'); update public.listings set status = 'approved' where id = l1;
  perform public.islah_admin('power', '{"on":false}'); select value into v from public.settings where key = 'prog_islah';
  perform tt.ok(v->>'on' = 'false' and v->'keys' = '{}'::jsonb and public.fx_near(ka)->'list' = '[]'::jsonb, 'إيقاف البرنامج'); perform tt.err(public.fx_view(ka), 'off', 'وصفحته'); perform tt.err(public.fx_job(c2), 'off', 'ومتابعته'); perform tt.err(public.fx_me(ta), 'off', 'ولوحته');
  perform public.islah_admin('power', '{"on":true}'); perform tt.ok((public.fx_view(ka)->>'ok')::boolean, 'وتشغيله');
  perform public.islah_admin('off', jsonb_build_object('card', l1)); perform tt.err(public.fx_view(ka), 'gone', 'أزالته الإدارة');
  r := public.fx_delete(tb); perform tt.ok((r->>'ok')::boolean and not exists (select 1 from islah.desks), 'حذف صاحبها');
  perform tt.ok((select jsonb_object_agg(key, value) from public.settings where key <> 'prog_islah') is not distinct from other, 'لم يُمسّ أي إعداد آخر في الدليل');
end $$;
do $$ begin
  perform tt.ok(not has_schema_privilege('anon', 'islah', 'usage') and not has_function_privilege('anon', 'public.islah_admin(text,jsonb)', 'execute') and has_function_privilege('anon', 'public.fx_view(text)', 'execute'), 'صلاحيات الزائر');
end $$;
\echo ALL ISLAH TESTS PASSED
rollback;
