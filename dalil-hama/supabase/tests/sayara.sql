-- اختبار «سيارات للبيع» (0058) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL SAYARA TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
delete from sayara.desks;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000cc', 'cr@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000cc', 'cr@test', 'owner');
insert into public.categories (id, name, icon) values (23, 'سيارات', '🚗'), (10, 'بقاليات', '🛒') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; l3 bigint; a jsonb; b jsonb; ta text; ka text; tb text; r jsonb; other jsonb; own text := 'CCCCCCCCCCCCCCCCCCCCCC';
  pic text := 'data:image/jpeg;base64,' || repeat('A', 100); id1 int; car jsonb := '{"cid":"aaaaaaaa1","make":"  كيا ","model":"ريو","year":"2010","km":"150000","gear":"manual","fuel":"petrol","color":"أبيض","price":"85000000","note":"نظيفة"}';
begin
  select jsonb_object_agg(key, value) into other from public.settings where key <> 'prog_sayara';
  perform tt.ok((select bool_and(sayara.fits(23, n)) from unnest(array['فلان — تجارة سيارات وقطع غيار', 'معرض الخواجة للسيارات', 'معرض الاصدقاء لبيع وتأجير السيارات', 'سيارات للبيع في حماة', 'Hama Cars', 'Trust Auto']) n), 'من يبيع سيارات يُدعى');
  perform tt.ok(not exists (select 1 from unnest(array['معرض لتأجير السيارات', 'البحر لغسيل السيارات', 'معرض القدح لزينة السيارات', 'معرض الأمير للدراجات النارية', 'شركة لقطع غيار السيارات', 'ورشة دهان سيارات', 'Motorcycle Workshop', 'Ali car rental']) n where sayara.fits(23, n)), 'والتأجير والغسيل والزينة والقطع وحدها لا');
  insert into public.listings (name, category_id, phones, status, area, address) values ('معرض تجربة للسيارات', 23, '{0944000001}', 'approved', 'طريق حلب', 'طريق حلب، جانب دوار تجربة') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('موقف باصات تجربة', 23, '{0944000002}', 'approved') returning id into l2;
  insert into public.listings (name, category_id, phones, status) values ('بقالية سيارات', 10, '{0944000003}', 'approved') returning id into l3;
  perform tt.err(public.cr_ask(l2), 'gone', 'موقف الباصات ليس معرضاً'); perform tt.err(public.cr_ask(l3), 'gone', 'بقالية ليست منه');
  perform tt.ok(public.cr_ask(l1)->>'mode' = 'new' and not exists (select 1 from sayara.desks), 'السؤال وحده لا ينشئ شيئاً');
  perform tt.err(public.cr_ask(l1, null, '0132222222', true), 'mobile', 'الأرضي مرفوض');
  a := public.cr_ask(l1, null, '0944000001', true); ta := a->>'token'; ka := a->>'key';
  perform tt.ok(a->>'status' = 'sent' and a->'cars' = '[]'::jsonb and a->>'fresh' = '30', 'طلب بانتظار الإدارة');
  perform tt.ok(not exists (select 1 from sayara.desks d where to_jsonb(d)::text like '%' || ta || '%'), 'الرمز مجزّأ');
  b := public.cr_put(ta, car || jsonb_build_object('pic', pic)); id1 := (b->'cars'->0->>'id')::int;
  perform tt.ok(b->'cars'->0->>'make' = 'كيا' and b->'cars'->0->>'price' = '85000000' and b->'cars'->0->>'pic' <> '' and b->'cars'->0->>'cid' = 'aaaaaaaa1', 'أضاف سيارة قبل الموافقة');
  perform tt.ok(jsonb_array_length(public.cr_put(ta, car)->'cars') = 1 and (select c.pic from sayara.cars c where c.id = id1) = pic, 'الإعادة لا تكررها، وبلا pic تبقى الصورة');
  perform tt.ok(public.cr_list()->'list' = '[]'::jsonb and public.cr_list(ka)->'list'->0->>'make' = 'كيا' and public.cr_list(ka)->'shop'->>'live' = 'false', 'لا تظهر للناس، والمعاينة برمز الصفحة');
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_sayara') = '{}'::jsonb, 'ولا زر');
  perform tt.err(public.cr_put(ta, car - 'make' || '{"cid":"aaaaaaaa2"}'), 'bad', 'بلا ماركة'); perform tt.err(public.cr_put(ta, car || '{"cid":"aaaaaaaa2","year":"1800"}'), 'bad', 'سنة قديمة جداً');
  perform tt.err(public.cr_put(ta, car || '{"cid":"aaaaaaaa2","price":"0"}'), 'bad', 'سعر صفر'); perform tt.err(public.cr_put(ta, car || '{"cid":"aaaaaaaa2","price":"abc"}'), 'bad', 'سعر نص');
  perform tt.err(public.cr_put(ta, car || '{"cid":"aaaaaaaa2","pic":"data:text/html;base64,AAAA"}'), 'bad', 'صورة ليست صورة'); perform tt.err(public.cr_put(ta, car || jsonb_build_object('cid', 'aaaaaaaa2', 'pic', 'data:image/jpeg;base64,' || repeat('A', 45000))), 'bad', 'صورة كبيرة');
  perform tt.err(public.cr_put(ta, car - 'cid'), 'bad', 'بلا رقم من الجهاز');
  perform tt.ok((select count(*) from sayara.cars) = 1, 'الإضافة المرفوضة لا تترك صفاً');
  perform tt.err(public.cr_pic(id1), 'gone', 'الصورة تتبع حال معرضها (0076)'); perform tt.err(public.cr_pic(id1, repeat('x', 22)), 'gone', 'ولا برمز آخر'); perform tt.ok(public.cr_pic(id1, ka)->>'pic' = pic, 'والمعاينة برمز الصفحة');
  begin perform public.sayara_admin('list'); raise exception 'FAIL: الزائر دخل الإدارة'; exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000cc","role":"authenticated"}', true);
  r := public.sayara_admin('list')->'asks'->0; perform tt.ok(r->>'phone' = '0944000001' and r->>'text' like '%1%', 'الطلب عند الإدارة');
  perform public.sayara_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', true));
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_sayara') = jsonb_build_object(l1::text, ka), 'الزر على بطاقتها');
  r := public.cr_list()->'list'->0; perform tt.ok(r->>'shop' = 'معرض تجربة للسيارات' and r->>'phone' = '0944000001' and r->>'area' = 'طريق حلب' and not r ? 'cid' and not r::text like '%base64%', 'يراها الناس بلا رقم الجهاز ولا الصورة');
  perform tt.ok(public.cr_pic(id1)->>'pic' = pic, 'الصورة وحدها'); perform tt.err(public.cr_pic(-1), 'gone', 'صورة غير موجودة');
  update sayara.config set enabled = false; perform tt.err(public.cr_pic(id1, ka), 'gone', 'الصورة تتوقف مع البرنامج'); update sayara.config set enabled = true;
  update public.listings set status = 'hidden' where id = l1; perform tt.err(public.cr_pic(id1), 'gone', 'وبطاقة أُخفيت'); update public.listings set status = 'approved' where id = l1;
  update sayara.cars set seen_at = now() - interval '31 days' where id = id1;
  perform tt.ok(public.cr_list()->'list' = '[]'::jsonb and (public.cr_me(ta)->'cars'->0->>'days')::int = 31, 'غير المؤكدة تختفي'); perform public.cr_fresh(ta);
  perform tt.ok(jsonb_array_length(public.cr_list()->'list') = 1, 'تأكيدها يعيدها');
  r := public.cr_do(ta, id1, 'held');
  perform tt.ok(r->'cars'->0->>'state' = 'held' and public.cr_list()->'list'->0->>'state' = 'held', 'محجوزة وتظهر');
  r := public.cr_do(ta, id1, 'sold');
  perform tt.ok(r->'cars'->0->>'pic' = '' and public.cr_list()->'list' = '[]'::jsonb, 'المباعة تختفي وصورتها تُحذف');
  perform tt.err(public.cr_do(ta, id1, 'x'), 'bad', 'فعل غير معروف'); perform tt.err(public.cr_do(ta, 999999, 'on'), 'no_car', 'سيارة غير موجودة');
  perform public.cr_do(ta, id1, 'on'); perform public.cr_set(ta, '0944000001', '', true); perform tt.ok(public.cr_list()->'list' = '[]'::jsonb and public.cr_list(ka)->'shop'->>'paused' = 'true', 'الإيقاف يخفيها');
  perform tt.err(public.cr_set(ta, '013', '', false), 'mobile', 'رقم خاطئ'); perform public.cr_set(ta, '0944000001', 'بعد العصر', false);
  update sayara.config set max_pics = 0; perform tt.err(public.cr_put(ta, car || jsonb_build_object('cid', 'aaaaaaaa3', 'pic', pic)), 'pics', 'حد الصور'); update sayara.config set max_pics = 600, max_cars = 1;
  perform tt.err(public.cr_put(ta, car || '{"cid":"aaaaaaaa3"}'), 'many', 'حد السيارات'); update sayara.config set max_cars = 80;
  -- برابط صاحب الرقم، وجهاز آخر
  insert into public.owner_links (listing_id, phone, token, expires_at) values (l1, '0944000001', private.tok_hash(own), now() + interval '1 day');
  perform tt.ok(public.cr_card(own)->>'mode' = 'take', 'على جهاز آخر'); tb := public.cr_card(own, null, '', true)->>'token';
  perform tt.err(public.cr_me(ta), 'not_found', 'القديم توقف'); perform tt.ok(jsonb_array_length(public.cr_me(tb)->'cars') = 1, 'والسيارات بقيت');
  perform tt.ok(public.cr_rotate(tb)->>'token' <> tb, 'تغيير الرابط'); perform tt.err(public.cr_me(tb), 'not_found', 'القديم لا يعمل');
  perform tt.ok((public.sayara_admin('card', jsonb_build_object('card', l1))->'card'->>'text') like '1 %', 'حال البطاقة في الإدارة');
  perform public.sayara_admin('power', '{"on":false}'); perform tt.err(public.cr_list(), 'off', 'الإيقاف العام'); perform tt.ok((select value->'keys' from public.settings where key = 'prog_sayara') = '{}'::jsonb, 'تختفي الأزرار');
  perform public.sayara_admin('power', '{"on":true}'); perform public.sayara_admin('off', jsonb_build_object('card', l1));
  perform tt.ok(not exists (select 1 from sayara.cars) and not exists (select 1 from sayara.desks), 'إزالة اللوحة تحذف سياراتها');
  perform tt.ok((select jsonb_object_agg(key, value) from public.settings where key <> 'prog_sayara') is not distinct from other, 'لم يمسّ إعداداً غير إعداده');
end $$;
select tt.ok(not has_schema_privilege('anon', 'sayara', 'usage') and not has_schema_privilege('authenticated', 'sayara', 'usage'), 'الزائر لا يصل إلى الجداول');
\echo ALL SAYARA TESTS PASSED
rollback;
