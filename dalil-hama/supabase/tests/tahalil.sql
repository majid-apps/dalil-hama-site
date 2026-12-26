-- اختبار «طلب التحاليل» (0045) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL TAHALIL TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'tl@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'tl@test', 'owner');
insert into public.categories (id, name, icon) values (5, 'مخابر', '🧪'), (10, 'بقاليات', '🛒') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; l3 bigint; a jsonb; b jsonb; ta text; tb text; ka text; r jsonb; v jsonb; day date := tahalil.today() + 2; c1 text; c2 text; dw text; id1 bigint; adm text := '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}'; keys jsonb; other jsonb;
begin
  select jsonb_object_agg(key, value) into other from public.settings where key <> 'prog_tahalil';
  dw := extract(dow from day)::int::text;
  insert into public.listings (name, category_id, phones, status) values ('مخبر تجربة أ', 5, '{0944000001}', 'approved') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('مركز تجربة للتصوير الشعاعي', 5, '{0944000002}', 'approved') returning id into l2;
  insert into public.listings (name, category_id, phones, status) values ('بقالية تجربة', 10, '{0944000003}', 'approved') returning id into l3;

  perform tt.err(public.lb_ask(l3), 'gone', 'بقالية ليست من تصنيفات البرنامج');
  perform tt.ok(public.lb_ask(l1)->>'mode' = 'new' and not exists (select 1 from tahalil.desks), 'السؤال وحده لا ينشئ شيئاً');
  perform tt.err(public.lb_ask(l1, null, '0132222222', true), 'mobile', 'الرقم الأرضي مرفوض');
  a := public.lb_ask(l1, null, '0944000001', true); ta := a->>'token'; ka := a->>'key';
  b := public.lb_ask(l2, null, '0944000002', true); tb := b->>'token';
  perform tt.ok(a->>'status' = 'draft' and jsonb_array_length(a->'days') = 7, 'لوحة جديدة مسودة');
  perform tt.ok(not exists (select 1 from tahalil.desks d where to_jsonb(d)::text like '%' || ta || '%'), 'رمز المخبر مخزَّن مجزّأً فقط');
  perform tt.err(public.lb_send(ta), 'empty', 'لا نشر بلا دوام');

  perform tt.ok(a->>'img' = 'false' and b->>'img' = 'true', 'مركز الأشعة يُعرف من اسمه');
  perform tt.ok(public.lb_set(ta, '0944000001', 20, 1, 14, false, '', false)->>'cap' = '1', 'الإعدادات');
  perform tt.err(public.lb_hours(ta, '{"0":[[600,500]]}'), 'hours', 'نهاية قبل البداية');
  perform tt.err(public.lb_hours(ta, '{"0":[[600,700],[650,800]]}'), 'hours', 'فترتان متداخلتان');
  perform tt.err(public.lb_hours(ta, '{"7":[[600,700]]}'), 'hours', 'يوم غير موجود');
  perform tt.err(public.lb_hours(ta, '{"0":[["a",700]]}'), 'hours', 'نص بدل الوقت');
  perform tt.err(public.lb_hours(ta, '{"0":[[600,1500]]}'), 'hours', 'بعد منتصف الليل');
  r := public.lb_hours(ta, jsonb_build_object(dw, '[[1020,1080],[600,665]]'::jsonb));
  perform tt.ok(r->'hours'->dw = '[[600,665],[1020,1080]]'::jsonb, 'الفترات تُرتَّب');
  v := public.lb_view(ka);
  perform tt.ok((select x->'t' from jsonb_array_elements(v->'days') x where x->>'d' = day::text) = '[600,620,640,1020,1040,1060]'::jsonb, 'مواعيد كل 20 دقيقة، ولا موعد يتجاوز نهاية الدوام');
  perform tt.ok(v->>'live' = 'false', 'المسودة غير منشورة'); perform tt.err(public.lb_book(ka, day, 600), 'not_yet', 'لا حجز قبل الموافقة');
  select value->'keys' into keys from public.settings where key = 'prog_tahalil'; perform tt.ok(keys = '{}'::jsonb, 'لا زر على البطاقة قبل الموافقة');

  perform tt.ok(public.lb_send(ta)->>'status' = 'sent', 'طلب النشر');
  begin perform public.tahalil_admin('list'); perform tt.ok(false, 'الزائر دخل الإدارة'); exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;
  perform set_config('request.jwt.claims', adm, true);
  r := public.tahalil_admin('list'); perform tt.ok(jsonb_array_length(r->'asks') = 1 and r->'asks'->0->>'phone' = '0944000001', 'الطلب عند الإدارة');
  perform tt.err(public.tahalil_admin('decide', jsonb_build_object('id', r->'asks'->0->'id', 'card', l2, 'ok', true)), 'gone', 'لا موافقة على بطاقة غير التي رآها');
  perform tt.ok((public.tahalil_admin('decide', jsonb_build_object('id', r->'asks'->0->'id', 'card', l1, 'ok', true))->>'ok')::boolean, 'موافقة');
  select value->'keys' into keys from public.settings where key = 'prog_tahalil'; perform tt.ok(keys = jsonb_build_object(l1::text, ka), 'الزر على بطاقته وحدها');

  perform tt.err(public.lb_book(ka, day, 610), 'taken', 'وقت ليس من المواعيد'); perform tt.err(public.lb_book(ka, day + 1, 600), 'taken', 'يوم بلا دوام');
  perform tt.err(public.lb_book(ka, day + 70, 600), 'taken', 'يوم بعيد'); perform tt.err(public.lb_book(ka, null, null), 'taken', 'فارغ');
  perform tt.err(public.lb_book(ta, day, 600), 'gone', 'رمز المخبر ليس رمز الحجز'); perform tt.err(public.lb_me(ka), 'not_found', 'رمز الحجز لا يفتح لوحة المخبر');
  r := public.lb_book(ka, day, 600); c1 := r->>'code';
  perform tt.ok((r->>'no')::int between 1000 and 9999 and public.lb_mine(c1)->>'st' = 'hold', 'أمسك الموعد');
  perform tt.err(public.lb_book(ka, day, 600), 'taken', 'المحجوز لا يُحجز مرتين');
  perform tt.ok(not (select x->'t' from jsonb_array_elements(public.lb_view(ka)->'days') x where x->>'d' = day::text) @> '600', 'واختفى عن غيره');
  perform tt.ok(jsonb_array_length(public.lb_me(ta)->'bookings') = 0, 'لا يظهر للطبيب قبل إرسال الرسالة');
  update tahalil.bookings set created_at = now() - interval '20 minutes';
  perform tt.ok(public.lb_mine(c1)->>'st' = 'gone', 'سقط الإمساك بعد 15 دقيقة');
  r := public.lb_book(ka, day, 600); c2 := r->>'code'; perform tt.ok(c2 is not null, 'وعاد متاحاً');
  perform tt.err(public.lb_sent(c1), 'taken', 'صاحب الإمساك الساقط لا يأخذ موعد غيره');
  perform tt.ok(public.lb_sent(c2)->>'st' = 'new', 'أرسل فصار حجزاً');
  update tahalil.bookings set created_at = now() - interval '2 days'; perform tt.err(public.lb_book(ka, day, 600), 'taken', 'الحجز المرسل لا يسقط');
  r := public.lb_me(ta); id1 := (r->'bookings'->0->>'id')::bigint; perform tt.ok(jsonb_array_length(r->'bookings') = 1, 'يظهر للطبيب');
  perform tt.err(public.lb_decide(tb, id1, false), 'cancelled', 'مخبر آخر لا يلغيه');
  perform public.lb_decide(ta, id1, true); perform tt.ok(public.lb_mine(c2)->>'st' = 'ok', 'المريض يرى التأكيد');

  perform public.lb_set(ta, '0944000001', 45, 1, 14, false, 'ملاحظة', false);
  perform tt.err(public.lb_book(ka, day, 600), 'taken', 'تغيير المدة لا يسمح بالتداخل مع حجز قائم');
  perform tt.err(public.lb_set(ta, '0944000001', 7, 1, 14, false, '', false), 'bad', 'مدة غير مسموحة'); perform public.lb_set(ta, '0944000001', 20, 1, 14, false, '', false);
  perform public.lb_decide(ta, id1, false); perform tt.ok(public.lb_mine(c2)->>'st' = 'no' and (public.lb_book(ka, day, 600)->>'ok')::boolean, 'ألغاه المخبر: يراه المريض ويعود الوقت متاحاً');
  r := public.lb_book(ka, day, 640); perform public.lb_sent(r->>'code'); perform public.lb_cancel(r->>'code');
  perform tt.ok((public.lb_book(ka, day, 640)->>'ok')::boolean, 'إلغاء المريض يعيد الوقت');
  r := public.lb_own(ta, day, 1020); perform tt.err(public.lb_book(ka, day, 1020), 'taken', 'ما أغلقه المخبر لا يُحجز');
  id1 := (select x->>'id' from jsonb_array_elements(r->'bookings') x where x->>'st' = 'own'); perform public.lb_decide(ta, id1, false);
  perform tt.ok((select x->'t' from jsonb_array_elements(public.lb_view(ka)->'days') x where x->>'d' = day::text) @> '1020', 'وفتحه من جديد');

  perform public.lb_day(ta, day, '[]'); perform tt.ok(not exists (select 1 from jsonb_array_elements(public.lb_view(ka)->'days') x where x->>'d' = day::text), 'يوم عطلة');
  perform public.lb_day(ta, day + 1, '[[720,760]]'); perform tt.ok((select x->'t' from jsonb_array_elements(public.lb_view(ka)->'days') x where x->>'d' = (day + 1)::text) = '[720,740]'::jsonb, 'دوام خاص ليوم واحد');
  perform public.lb_day(ta, day); perform tt.ok(exists (select 1 from jsonb_array_elements(public.lb_view(ka)->'days') x where x->>'d' = day::text), 'عودة إلى دوام الأسبوع');
  perform tt.err(public.lb_day(ta, tahalil.today() - 1, '[]'), 'bad', 'يوم مضى');
  perform public.lb_set(ta, '0944000001', 20, 1, 14, false, '', true); perform tt.err(public.lb_book(ka, day, 1040), 'paused', 'إيقاف مؤقت');
  select value->'keys' into keys from public.settings where key = 'prog_tahalil'; perform tt.ok(keys = '{}'::jsonb, 'والزر يختفي'); perform public.lb_set(ta, '0944000001', 20, 1, 14, false, '', false);

  perform public.lb_hours(ta, '{"0":[[0,1440]],"1":[[0,1440]],"2":[[0,1440]],"3":[[0,1440]],"4":[[0,1440]],"5":[[0,1440]],"6":[[0,1440]]}');
  v := public.lb_view(ka)->'days'->0; perform tt.ok(v->>'d' = tahalil.today()::text and not exists (select 1 from jsonb_array_elements(v->'t') t where t::int < tahalil.minute() + 30), 'لا موعد مضى ولا خلال نصف ساعة');

  delete from private.rate_hits where bucket like 'tahalil_book%';
  for i in 0..11 loop perform tt.ok((public.lb_book(ka, day + 3, i * 20)->>'ok')::boolean, 'حجز ' || i); end loop;
  perform tt.ok((public.lb_book(ka, day + 3, 400)->>'ok')::boolean, 'والثالث عشر من العنوان نفسه: العدد يحدده المخبر (0074)');

  delete from private.rate_hits; perform public.lb_set(ta, '0944000001', 20, 2, 14, true, '', false); day := day + 2;
  c1 := public.lb_book(ka, day, 600)->>'code'; perform tt.ok((public.lb_book(ka, day, 600)->>'ok')::boolean, 'شخصان في الوقت نفسه'); perform tt.err(public.lb_book(ka, day, 600), 'taken', 'ولا ثالث');
  perform tt.ok(public.lb_sent(c1)->>'st' = 'new', 'رسالة الأول مقبولة مع وجود الثاني');
  r := public.lb_own(ta, day, 640); perform tt.err(public.lb_book(ka, day, 640), 'taken', 'الوقت المغلق مغلق كله');
  perform public.lb_own(ta, day, 700); perform tt.err(public.lb_own(ta, day, 700), 'taken', 'لا يُغلق مرتين');
  r := public.lb_tests(ta, '[{"n":"  سكر   صيامي ","p":15000,"f":8},{"n":"سكر صيامي"},{"n":"صورة دم","p":null}]');
  perform tt.ok(r->'tests' = '[{"n":"سكر صيامي","p":15000,"f":8},{"n":"صورة دم","p":null,"f":0}]'::jsonb and public.lb_view(ka)->'tests' = r->'tests' and public.lb_view(ka)->>'home' = 'true', 'القائمة مرتبة ونظيفة وتصل المريض');
  perform tt.err(public.lb_tests(ta, '[{"n":"س","p":1}]'), 'tests', 'اسم قصير'); perform tt.err(public.lb_tests(ta, '[{"n":"سكر","p":-5}]'), 'tests', 'سعر سالب');
  perform tt.err(public.lb_tests(ta, '[{"n":"سكر","f":30}]'), 'tests', 'صيام غير معقول'); perform tt.err(public.lb_tests(ta, '["سكر"]'), 'tests', 'نص بدل صف'); perform tt.err(public.lb_tests(ta, '{}'), 'tests', 'ليست قائمة');
  perform public.lb_hours(tb, '{"1":[[600,700]]}'); update tahalil.desks set status = 'live' where card_id = l2; perform tahalil.publish();
  perform tt.ok((select value->'opens' from public.settings where key = 'prog_tahalil') = jsonb_build_object(l2::text, 'احجز موعد تصوير'), 'زر مركز الأشعة باسم مناسب');
  perform tt.err(public.lb_ask(l1, null, '0944000009', true), 'has_desk', 'بطاقة لها حجز لا يأخذها غيره');
  insert into public.owner_links (listing_id, phone, token, expires_at) values (l1, '0944000001', private.tok_hash('AAAAAAAAAAAAAAAAAAAAAA'), now() + interval '1 day');
  perform tt.ok(public.lb_card('AAAAAAAAAAAAAAAAAAAAAA')->>'mode' = 'take', 'رابط صاحب الرقم يعرف اللوحة'); r := public.lb_card('AAAAAAAAAAAAAAAAAAAAAA', null, '', true);
  perform tt.err(public.lb_me(ta), 'not_found', 'الجهاز القديم توقف'); ta := r->>'token'; perform tt.ok(r->>'key' = ka and (public.lb_me(ta)->>'ok')::boolean, 'واللوحة نفسها على الجديد');
  perform tt.err(public.lb_card('BBBBBBBBBBBBBBBBBBBBBB'), 'owner', 'رمز غير موجود');

  update public.listings set status = 'hidden' where id = l1; perform tt.err(public.lb_view(ka), 'gone', 'بطاقة مخفية: لا حجز'); update public.listings set status = 'approved' where id = l1;
  perform public.tahalil_admin('power', '{"on":false}'); select value into v from public.settings where key = 'prog_tahalil';
  perform tt.ok(v->>'on' = 'false' and v->'keys' = '{}'::jsonb, 'إيقاف البرنامج يزيل كل أزراره'); perform tt.err(public.lb_view(ka), 'off', 'وصفحة الحجز'); perform tt.err(public.lb_me(ta), 'off', 'واللوحة');
  perform public.tahalil_admin('power', '{"on":true}'); perform tt.ok((public.lb_view(ka)->>'ok')::boolean, 'وتشغيله يعيد كل شيء');
  perform public.tahalil_admin('off', jsonb_build_object('card', l1)); perform tt.err(public.lb_view(ka), 'gone', 'الإدارة أزالت الحجز من البطاقة');
  perform tt.ok((select jsonb_object_agg(key, value) from public.settings where key <> 'prog_tahalil') is not distinct from other, 'لم يُمسّ أي إعداد آخر في الدليل');
  perform tt.ok((select count(*) from information_schema.columns where table_schema = 'tahalil' and table_name = 'bookings' and column_name ~ 'name|phone|note|test') = 0, 'لا مكان لبيانات المريض');
end $$;
do $$ begin
  perform tt.ok(not has_schema_privilege('anon', 'tahalil', 'usage') and not has_function_privilege('anon', 'public.tahalil_admin(text,jsonb)', 'execute') and has_function_privilege('anon', 'public.lb_view(text)', 'execute'), 'صلاحيات الزائر');
end $$;
\echo ALL TAHALIL TESTS PASSED
rollback;
