-- اختبار «حجز المواعيد» (0044) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL MAWAED TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'mw@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'mw@test', 'owner');
insert into public.categories (id, name, icon) values (2, 'عيادات', '🩺'), (3, 'أسنان', '🦷'), (10, 'بقاليات', '🛒') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; l3 bigint; a jsonb; b jsonb; ta text; tb text; ka text; r jsonb; v jsonb; day date := mawaed.today() + 2; c1 text; c2 text; dw text; id1 bigint; adm text := '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}'; keys jsonb; other jsonb;
begin
  select jsonb_object_agg(key, value) into other from public.settings where key <> 'prog_mawaed';
  dw := extract(dow from day)::int::text;
  insert into public.listings (name, category_id, phones, status) values ('د. تجربة أ', 3, '{0944000001}', 'approved') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('د. تجربة ب', 2, '{0944000002}', 'approved') returning id into l2;
  insert into public.listings (name, category_id, phones, status) values ('بقالية تجربة', 10, '{0944000003}', 'approved') returning id into l3;

  perform tt.err(public.bk_ask(l3), 'gone', 'بقالية ليست من تصنيفات البرنامج');
  perform tt.ok(public.bk_ask(l1)->>'mode' = 'new' and not exists (select 1 from mawaed.desks), 'السؤال وحده لا ينشئ شيئاً');
  perform tt.err(public.bk_ask(l1, null, '0132222222', true), 'mobile', 'الرقم الأرضي مرفوض');
  a := public.bk_ask(l1, null, '0944000001', true); ta := a->>'token'; ka := a->>'key';
  b := public.bk_ask(l2, null, '0944000002', true); tb := b->>'token';
  perform tt.ok(a->>'status' = 'draft' and jsonb_array_length(a->'days') = 14, 'لوحة جديدة مسودة');
  perform tt.ok(not exists (select 1 from mawaed.desks d where to_jsonb(d)::text like '%' || ta || '%'), 'رمز الطبيب مخزَّن مجزّأً فقط');
  perform tt.err(public.bk_send(ta), 'empty', 'لا نشر بلا دوام');

  perform tt.err(public.bk_hours(ta, '{"0":[[600,500]]}'), 'hours', 'نهاية قبل البداية');
  perform tt.err(public.bk_hours(ta, '{"0":[[600,700],[650,800]]}'), 'hours', 'فترتان متداخلتان');
  perform tt.err(public.bk_hours(ta, '{"7":[[600,700]]}'), 'hours', 'يوم غير موجود');
  perform tt.err(public.bk_hours(ta, '{"0":[["a",700]]}'), 'hours', 'نص بدل الوقت');
  perform tt.err(public.bk_hours(ta, '{"0":[[600,1500]]}'), 'hours', 'بعد منتصف الليل');
  r := public.bk_hours(ta, jsonb_build_object(dw, '[[1020,1080],[600,665]]'::jsonb));
  perform tt.ok(r->'hours'->dw = '[[600,665],[1020,1080]]'::jsonb, 'الفترات تُرتَّب');
  v := public.bk_view(ka);
  perform tt.ok((select x->'t' from jsonb_array_elements(v->'days') x where x->>'d' = day::text) = '[600,620,640,1020,1040,1060]'::jsonb, 'مواعيد كل 20 دقيقة، ولا موعد يتجاوز نهاية الدوام');
  perform tt.ok(v->>'live' = 'false', 'المسودة غير منشورة'); perform tt.err(public.bk_book(ka, day, 600), 'not_yet', 'لا حجز قبل الموافقة');
  select value->'keys' into keys from public.settings where key = 'prog_mawaed'; perform tt.ok(keys = '{}'::jsonb, 'لا زر على البطاقة قبل الموافقة');

  perform tt.ok(public.bk_send(ta)->>'status' = 'sent', 'طلب النشر');
  begin perform public.mawaed_admin('list'); perform tt.ok(false, 'الزائر دخل الإدارة'); exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;
  perform set_config('request.jwt.claims', adm, true);
  r := public.mawaed_admin('list'); perform tt.ok(jsonb_array_length(r->'asks') = 1 and r->'asks'->0->>'phone' = '0944000001', 'الطلب عند الإدارة');
  perform tt.err(public.mawaed_admin('decide', jsonb_build_object('id', r->'asks'->0->'id', 'card', l2, 'ok', true)), 'gone', 'لا موافقة على بطاقة غير التي رآها');
  perform tt.ok((public.mawaed_admin('decide', jsonb_build_object('id', r->'asks'->0->'id', 'card', l1, 'ok', true))->>'ok')::boolean, 'موافقة');
  select value->'keys' into keys from public.settings where key = 'prog_mawaed'; perform tt.ok(keys = jsonb_build_object(l1::text, ka), 'الزر على بطاقته وحدها');

  perform tt.err(public.bk_book(ka, day, 610), 'taken', 'وقت ليس من المواعيد'); perform tt.err(public.bk_book(ka, day + 1, 600), 'taken', 'يوم بلا دوام');
  perform tt.err(public.bk_book(ka, day + 70, 600), 'taken', 'يوم بعيد'); perform tt.err(public.bk_book(ka, null, null), 'taken', 'فارغ');
  perform tt.err(public.bk_book(ta, day, 600), 'gone', 'رمز الطبيب ليس رمز الحجز'); perform tt.err(public.bk_me(ka), 'not_found', 'رمز الحجز لا يفتح لوحة الطبيب');
  r := public.bk_book(ka, day, 600); c1 := r->>'code';
  perform tt.ok((r->>'no')::int between 1000 and 9999 and public.bk_mine(c1)->>'st' = 'hold', 'أمسك الموعد');
  perform tt.err(public.bk_book(ka, day, 600), 'taken', 'المحجوز لا يُحجز مرتين');
  perform tt.ok(not (select x->'t' from jsonb_array_elements(public.bk_view(ka)->'days') x where x->>'d' = day::text) @> '600', 'واختفى عن غيره');
  perform tt.ok(jsonb_array_length(public.bk_me(ta)->'bookings') = 0, 'لا يظهر للطبيب قبل إرسال الرسالة');
  update mawaed.bookings set created_at = now() - interval '20 minutes';
  perform tt.ok(public.bk_mine(c1)->>'st' = 'gone', 'سقط الإمساك بعد 15 دقيقة');
  r := public.bk_book(ka, day, 600); c2 := r->>'code'; perform tt.ok(c2 is not null, 'وعاد متاحاً');
  perform tt.err(public.bk_sent(c1), 'taken', 'صاحب الإمساك الساقط لا يأخذ موعد غيره');
  perform tt.ok(public.bk_sent(c2)->>'st' = 'new', 'أرسل فصار حجزاً');
  update mawaed.bookings set created_at = now() - interval '2 days'; perform tt.err(public.bk_book(ka, day, 600), 'taken', 'الحجز المرسل لا يسقط');
  r := public.bk_me(ta); id1 := (r->'bookings'->0->>'id')::bigint; perform tt.ok(jsonb_array_length(r->'bookings') = 1, 'يظهر للطبيب');
  perform tt.err(public.bk_decide(tb, id1, false), 'cancelled', 'طبيب آخر لا يلغيه');
  perform public.bk_decide(ta, id1, true); perform tt.ok(public.bk_mine(c2)->>'st' = 'ok', 'المريض يرى التأكيد');

  perform public.bk_set(ta, '0944000001', 45, 14, 'ملاحظة', false);
  perform tt.err(public.bk_book(ka, day, 600), 'taken', 'تغيير المدة لا يسمح بالتداخل مع حجز قائم');
  perform tt.err(public.bk_set(ta, '0944000001', 7, 14, '', false), 'bad', 'مدة غير مسموحة'); perform public.bk_set(ta, '0944000001', 20, 14, '', false);
  perform public.bk_decide(ta, id1, false); perform tt.ok(public.bk_mine(c2)->>'st' = 'no' and (public.bk_book(ka, day, 600)->>'ok')::boolean, 'ألغاه الطبيب: يراه المريض ويعود الوقت متاحاً');
  r := public.bk_book(ka, day, 640); perform public.bk_sent(r->>'code'); perform public.bk_cancel(r->>'code');
  perform tt.ok((public.bk_book(ka, day, 640)->>'ok')::boolean, 'إلغاء المريض يعيد الوقت');
  r := public.bk_own(ta, day, 1020); perform tt.err(public.bk_book(ka, day, 1020), 'taken', 'ما أغلقه الطبيب لا يُحجز');
  id1 := (select x->>'id' from jsonb_array_elements(r->'bookings') x where x->>'st' = 'own'); perform public.bk_decide(ta, id1, false);
  perform tt.ok((select x->'t' from jsonb_array_elements(public.bk_view(ka)->'days') x where x->>'d' = day::text) @> '1020', 'وفتحه من جديد');

  perform public.bk_day(ta, day, '[]'); perform tt.ok(not exists (select 1 from jsonb_array_elements(public.bk_view(ka)->'days') x where x->>'d' = day::text), 'يوم عطلة');
  perform public.bk_day(ta, day + 1, '[[720,760]]'); perform tt.ok((select x->'t' from jsonb_array_elements(public.bk_view(ka)->'days') x where x->>'d' = (day + 1)::text) = '[720,740]'::jsonb, 'دوام خاص ليوم واحد');
  perform public.bk_day(ta, day); perform tt.ok(exists (select 1 from jsonb_array_elements(public.bk_view(ka)->'days') x where x->>'d' = day::text), 'عودة إلى دوام الأسبوع');
  perform tt.err(public.bk_day(ta, mawaed.today() - 1, '[]'), 'bad', 'يوم مضى');
  perform public.bk_set(ta, '0944000001', 20, 14, '', true); perform tt.err(public.bk_book(ka, day, 1040), 'paused', 'إيقاف مؤقت');
  select value->'keys' into keys from public.settings where key = 'prog_mawaed'; perform tt.ok(keys = '{}'::jsonb, 'والزر يختفي'); perform public.bk_set(ta, '0944000001', 20, 14, '', false);

  perform public.bk_hours(ta, '{"0":[[0,1440]],"1":[[0,1440]],"2":[[0,1440]],"3":[[0,1440]],"4":[[0,1440]],"5":[[0,1440]],"6":[[0,1440]]}');
  v := public.bk_view(ka)->'days'->0; perform tt.ok(v->>'d' = mawaed.today()::text and not exists (select 1 from jsonb_array_elements(v->'t') t where t::int < mawaed.minute() + 30), 'لا موعد مضى ولا خلال نصف ساعة');

  delete from private.rate_hits where bucket like 'mawaed_book%';
  for i in 0..7 loop perform tt.ok((public.bk_book(ka, day + 3, i * 20)->>'ok')::boolean, 'حجز ' || i); end loop;
  perform tt.ok((public.bk_book(ka, day + 3, 400)->>'ok')::boolean, 'والتاسع من العنوان نفسه: العدد يحدده الطبيب (0074)');

  perform tt.err(public.bk_ask(l1, null, '0944000009', true), 'has_desk', 'بطاقة لها حجز لا يأخذها غيره');
  insert into public.owner_links (listing_id, phone, token, expires_at) values (l1, '0944000001', private.tok_hash('AAAAAAAAAAAAAAAAAAAAAA'), now() + interval '1 day');
  perform tt.ok(public.bk_card('AAAAAAAAAAAAAAAAAAAAAA')->>'mode' = 'take', 'رابط صاحب الرقم يعرف اللوحة'); r := public.bk_card('AAAAAAAAAAAAAAAAAAAAAA', null, '', true);
  perform tt.err(public.bk_me(ta), 'not_found', 'الجهاز القديم توقف'); ta := r->>'token'; perform tt.ok(r->>'key' = ka and (public.bk_me(ta)->>'ok')::boolean, 'واللوحة نفسها على الجديد');
  perform tt.err(public.bk_card('BBBBBBBBBBBBBBBBBBBBBB'), 'owner', 'رمز غير موجود');

  update public.listings set status = 'hidden' where id = l1; perform tt.err(public.bk_view(ka), 'gone', 'بطاقة مخفية: لا حجز'); update public.listings set status = 'approved' where id = l1;
  perform public.mawaed_admin('power', '{"on":false}'); select value into v from public.settings where key = 'prog_mawaed';
  perform tt.ok(v->>'on' = 'false' and v->'keys' = '{}'::jsonb, 'إيقاف البرنامج يزيل كل أزراره'); perform tt.err(public.bk_view(ka), 'off', 'وصفحة الحجز'); perform tt.err(public.bk_me(ta), 'off', 'واللوحة');
  perform public.mawaed_admin('power', '{"on":true}'); perform tt.ok((public.bk_view(ka)->>'ok')::boolean, 'وتشغيله يعيد كل شيء');
  perform public.mawaed_admin('off', jsonb_build_object('card', l1)); perform tt.err(public.bk_view(ka), 'gone', 'الإدارة أزالت الحجز من البطاقة');
  perform tt.ok((select jsonb_object_agg(key, value) from public.settings where key <> 'prog_mawaed') is not distinct from other, 'لم يُمسّ أي إعداد آخر في الدليل');
  perform tt.ok((select count(*) from information_schema.columns where table_schema = 'mawaed' and table_name = 'bookings' and column_name ~ 'name|phone|note') = 0, 'لا مكان لبيانات المريض');
end $$;
do $$ begin
  perform tt.ok(not has_schema_privilege('anon', 'mawaed', 'usage') and not has_function_privilege('anon', 'public.mawaed_admin(text,jsonb)', 'execute') and has_function_privilege('anon', 'public.bk_view(text)', 'execute'), 'صلاحيات الزائر');
end $$;
\echo ALL MAWAED TESTS PASSED
rollback;
