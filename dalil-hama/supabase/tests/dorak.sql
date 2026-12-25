-- اختبار «دورك» (0047) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL DORAK TESTS PASSED» إن نجح.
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
insert into public.categories (id, name, icon) values (21, 'حلاقة', '💈'), (33, 'محامون', '⚖️'), (102, 'مراكز', '🏥'), (22, 'صيانة', '🔧'), (10, 'بقاليات', '🛒') on conflict do nothing;
create function tt.times(k text, dd date) returns jsonb language sql as $$ select x from jsonb_array_elements(public.dr_view(k)->'days') x where x->>'d' = dd::text $$;
do $$
declare l1 bigint; l2 bigint; l3 bigint; l4 bigint; l5 bigint; a jsonb; b jsonb; ta text; tb text; ka text; r jsonb; v jsonb; day date := dorak.today() + 2; c1 text; c2 text; dw int; id1 bigint; s1 int; s2 int; s3 int; adm text := '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}'; keys jsonb; other jsonb;
begin
  select jsonb_object_agg(key, value) into other from public.settings where key <> 'prog_dorak';
  dw := extract(dow from day)::int;
  insert into public.listings (name, category_id, phones, status) values ('صالون تجربة', 21, '{0944000001}', 'approved') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('المحامي تجربة', 33, '{0944000002}', 'approved') returning id into l2;
  insert into public.listings (name, category_id, phones, status) values ('بقالية تجربة', 10, '{0944000003}', 'approved') returning id into l3;
  insert into public.listings (name, category_id, phones, status) values ('ورشة ميكانيك تجربة', 22, '{0944000004}', 'approved') returning id into l4;
  insert into public.listings (name, category_id, phones, status) values ('تجربة Car WASH', 22, '{0944000005}', 'approved') returning id into l5;

  perform tt.err(public.dr_ask(l3), 'gone', 'بقالية ليست من تصنيفات البرنامج'); perform tt.err(public.dr_ask(l4), 'gone', 'ورشة صيانة ليست مغسلاً');
  perform tt.ok(public.dr_ask(l5)->>'mode' = 'new', 'المغسل يُعرف من اسمه بأي حالة أحرف');
  perform tt.ok(dorak.suits(23, 'البحر لغسيل السيارات') and dorak.suits(22, 'Clean vip car') and not dorak.suits(23, 'كراج تومين') and dorak.kind(23) = 'wash', 'مغاسل «سيارات ومواصلات» وحدها، ونوعها مغسل');
  perform tt.ok(public.dr_ask(l1)->>'mode' = 'new' and not exists (select 1 from dorak.desks), 'السؤال وحده لا ينشئ شيئاً');
  perform tt.err(public.dr_ask(l1, null, '0132222222', true), 'mobile', 'الرقم الأرضي مرفوض');
  a := public.dr_ask(l1, null, '0944000001', true); ta := a->>'token'; ka := a->>'key'; b := public.dr_ask(l2, null, '0944000002', true); tb := b->>'token';
  perform tt.ok(a->>'status' = 'draft' and jsonb_array_length(a->'days') = 14 and a->>'kind' = 'salon' and b->>'kind' = 'law', 'لوحة جديدة مسودة، ونوع العمل من التصنيف');
  perform tt.ok(not exists (select 1 from dorak.desks d where to_jsonb(d)::text like '%' || ta || '%'), 'رمز صاحب العمل مخزَّن مجزّأً فقط');
  perform tt.err(public.dr_send(ta), 'empty', 'لا نشر بلا دوام');

  perform tt.err(public.dr_hours(ta, '{"0":[[600,500]]}'), 'hours', 'نهاية قبل البداية'); perform tt.err(public.dr_hours(ta, '{"0":[[600,700],[650,800]]}'), 'hours', 'فترتان متداخلتان');
  perform tt.err(public.dr_hours(ta, '{"7":[[600,700]]}'), 'hours', 'يوم غير موجود'); perform tt.err(public.dr_hours(ta, '{"0":[["a",700]]}'), 'hours', 'نص بدل الوقت'); perform tt.err(public.dr_hours(ta, '{"0":[[600,1500]]}'), 'hours', 'بعد منتصف الليل');
  r := public.dr_hours(ta, jsonb_build_object(dw::text, '[[1020,1200],[600,780]]'::jsonb)); perform tt.ok(r->'hours'->dw::text = '[[600,780],[1020,1200]]'::jsonb, 'الفترات تُرتَّب');

  r := public.dr_services(ta, '[{"n":"  قص   شعر ","p":25000,"m":30},{"n":"قص شعر","m":10},{"n":"صبغة","p":null,"m":90},{"n":"عروس","m":300,"a":true}]');
  perform tt.ok(r->'services' = '[{"n":"قص شعر","p":25000,"m":30,"a":false},{"n":"صبغة","p":null,"m":90,"a":false},{"n":"عروس","p":null,"m":300,"a":true}]'::jsonb and public.dr_view(ka)->'services' = r->'services', 'الخدمات مرتبة ونظيفة وتصل الزبون');
  perform tt.err(public.dr_services(ta, '[{"n":"ق","m":30}]'), 'services', 'اسم قصير'); perform tt.err(public.dr_services(ta, '[{"n":"قص"}]'), 'services', 'بلا مدة'); perform tt.err(public.dr_services(ta, '[{"n":"قص","m":601}]'), 'services', 'مدة طويلة');
  perform tt.err(public.dr_services(ta, '[{"n":"قص","m":2}]'), 'services', 'مدة قصيرة'); perform tt.err(public.dr_services(ta, '[{"n":"قص","m":30,"p":-5}]'), 'services', 'سعر سالب'); perform tt.err(public.dr_services(ta, '[{"n":"قص","m":30,"a":"نعم"}]'), 'services', 'قيمة غريبة');
  perform tt.err(public.dr_services(ta, '["قص"]'), 'services', 'نص بدل صف'); perform tt.err(public.dr_services(ta, '{}'), 'services', 'ليست قائمة'); perform tt.err(public.dr_services(ta, null), 'services', 'فارغة');

  r := public.dr_staff(ta, '[{"i":1,"n":"أحمد"},{"n":" سامر ","o":[]}]'); perform tt.ok(r->'staff' = '[{"i":1,"n":"أحمد","o":[]},{"i":2,"n":"سامر","o":[]}]'::jsonb, 'من يعمل'); s1 := 1; s2 := 2;
  perform tt.err(public.dr_staff(ta, '[]'), 'staff', 'لا أحد'); perform tt.err(public.dr_staff(ta, '[{"n":"أ"},{"n":"أ"}]'), 'staff', 'اسم مكرر'); perform tt.err(public.dr_staff(ta, '[{"i":9,"n":"أ"}]'), 'staff', 'رقم غير موجود');
  perform tt.err(public.dr_staff(ta, '[{"i":1},{"i":1}]'), 'staff', 'رقم مكرر'); perform tt.err(public.dr_staff(ta, '[{"n":"أ","o":[0,1,2,3,4,5,6]}]'), 'staff', 'غائب كل الأسبوع'); perform tt.err(public.dr_staff(ta, '[{"n":"أ","o":[8]}]'), 'staff', 'يوم غير موجود');
  perform tt.err(public.dr_staff(ta, '[{"n":"أ","o":[null]}]'), 'staff', 'يوم فارغ'); perform tt.err(public.dr_staff(ta, '[1]'), 'staff', 'ليس صفاً'); perform tt.err(public.dr_staff(ta, '[{},{},{},{},{},{},{},{},{}]'), 'staff', 'أكثر من ثمانية');

  v := public.dr_view(ka); perform tt.ok(v->>'live' = 'false' and tt.times(ka, day)->'h' = '[[600,780],[1020,1200]]'::jsonb, 'المسودة غير منشورة');
  perform tt.err(public.dr_book(ka, day, 600, 30), 'not_yet', 'لا حجز قبل الموافقة'); select value->'keys' into keys from public.settings where key = 'prog_dorak'; perform tt.ok(keys = '{}'::jsonb, 'لا زر على البطاقة قبل الموافقة');
  perform tt.ok(public.dr_send(ta)->>'status' = 'sent', 'طلب النشر');
  begin perform public.dorak_admin('list'); perform tt.ok(false, 'الزائر دخل الإدارة'); exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;
  perform set_config('request.jwt.claims', adm, true);
  r := public.dorak_admin('list'); perform tt.ok(jsonb_array_length(r->'asks') = 1 and r->'asks'->0->>'phone' = '0944000001' and r->'asks'->0->>'text' = 'عدد الخدمات 3، وأيام الدوام 1', 'الطلب عند الإدارة');
  perform tt.err(public.dorak_admin('decide', jsonb_build_object('id', r->'asks'->0->'id', 'card', l2, 'ok', true)), 'gone', 'لا موافقة على بطاقة غير التي رآها');
  perform tt.ok((public.dorak_admin('decide', jsonb_build_object('id', r->'asks'->0->'id', 'card', l1, 'ok', true))->>'ok')::boolean, 'موافقة');
  select value->'keys' into keys from public.settings where key = 'prog_dorak'; perform tt.ok(keys = jsonb_build_object(l1::text, ka), 'الزر على بطاقته وحدها');

  perform tt.err(public.dr_book(ka, day, 610, 30), 'taken', 'وقت ليس من المواعيد'); perform tt.err(public.dr_book(ka, day + 1, 600, 30), 'taken', 'يوم بلا دوام'); perform tt.err(public.dr_book(ka, day + 70, 600, 30), 'taken', 'يوم بعيد');
  perform tt.err(public.dr_book(ka, null, null, null), 'taken', 'فارغ'); perform tt.err(public.dr_book(ka, day, 600, 5), 'taken', 'أقصر من أقصر خدمة'); perform tt.err(public.dr_book(ka, day, 600, -30), 'taken', 'مدة سالبة');
  perform tt.err(public.dr_book(ka, day, 750, 90), 'taken', 'لا تتسع قبل نهاية الفترة'); perform tt.err(public.dr_book(ka, day, 600, 500), 'taken', 'لا تعبر الاستراحة'); perform tt.err(public.dr_book(ka, day, 600, 30, 7), 'taken', 'شخص غير موجود');
  perform tt.err(public.dr_book(ta, day, 600, 30), 'gone', 'رمز اللوحة ليس رمز الحجز'); perform tt.err(public.dr_me(ka), 'not_found', 'رمز الحجز لا يفتح اللوحة');

  r := public.dr_book(ka, day, 600, 90, s1); c1 := r->>'code'; perform tt.ok((r->>'no')::int between 1000 and 9999 and r->>'with' = 'أحمد' and r->>'m' = '90' and public.dr_mine(c1)->>'st' = 'hold', 'أمسك الموعد عند من اختاره وبمدته');
  perform tt.err(public.dr_book(ka, day, 660, 30, s1), 'taken', 'لا يتداخل مع مدته كلها'); perform tt.ok(tt.times(ka, day)->'b' = jsonb_build_array(jsonb_build_array(1, 600, 90)), 'والمشغول يصل بلا صاحبه');
  r := public.dr_book(ka, day, 660, 30); perform tt.ok(r->>'with' = 'سامر', 'أي واحد: يأخذه الفارغ'); perform tt.err(public.dr_book(ka, day, 660, 30), 'taken', 'ولا ثالث');
  perform tt.ok(public.dr_book(ka, day, 690, 30, s1)->>'ok' = 'true', 'ويبدأ غيره عند نهاية المدة تماماً');
  perform tt.ok(not exists (select 1 from jsonb_array_elements(public.dr_me(ta)->'bookings') x where x->>'st' <> 'hold'), 'لا يظهر حجزاً قبل إرسال الرسالة');
  update dorak.bookings set created_at = now() - interval '20 minutes'; perform tt.ok(public.dr_mine(c1)->>'st' = 'gone' and jsonb_array_length(tt.times(ka, day)->'b') = 0, 'سقط الإمساك بعد 15 دقيقة');
  c2 := public.dr_book(ka, day, 630, 30, s1)->>'code'; perform tt.err(public.dr_sent(c1), 'taken', 'صاحب الإمساك الساقط لا يأخذ موعد غيره'); perform tt.ok(public.dr_sent(c2)->>'st' = 'new', 'أرسل فصار حجزاً');
  update dorak.bookings set created_at = now() - interval '2 days'; perform tt.err(public.dr_book(ka, day, 630, 30, s1), 'taken', 'الحجز المرسل لا يسقط');
  r := public.dr_me(ta); id1 := (r->'bookings'->0->>'id')::bigint; perform tt.ok(jsonb_array_length(r->'bookings') = 1 and r->'bookings'->0->>'who' = '1', 'يظهر لصاحب العمل');
  perform tt.err(public.dr_decide(tb, id1, false), 'cancelled', 'محل آخر لا يلغيه'); perform public.dr_decide(ta, id1, true); perform tt.ok(public.dr_mine(c2)->>'st' = 'ok', 'الزبون يرى التأكيد');
  perform tt.err(public.dr_staff(ta, '[{"i":2,"n":"سامر"}]'), 'staff_busy', 'من له حجز قادم لا يُحذف');
  r := public.dr_staff(ta, '[{"i":2,"n":"سامر"},{"i":1,"n":"أبو أحمد"}]'); perform tt.ok(r->>'ok' = 'true' and public.dr_mine(c2)->>'with' = 'أبو أحمد', 'تغيير الاسم والترتيب لا يخلط الحجوزات');
  perform public.dr_decide(ta, id1, false); perform tt.ok(public.dr_mine(c2)->>'st' = 'no' and (public.dr_book(ka, day, 630, 30, s1)->>'ok')::boolean, 'ألغاه صاحب العمل: يراه الزبون ويعود الوقت متاحاً');
  delete from dorak.bookings; r := public.dr_book(ka, day, 600, 30, s2); perform public.dr_sent(r->>'code'); perform public.dr_cancel(r->>'code'); perform tt.ok((public.dr_book(ka, day, 600, 30, s2)->>'ok')::boolean, 'إلغاء الزبون يعيد الوقت'); delete from dorak.bookings;

  perform public.dr_staff(ta, jsonb_build_array('{"i":1,"n":"أحمد"}'::jsonb, jsonb_build_object('i', 2, 'n', 'سامر', 'o', jsonb_build_array(dw))));
  perform tt.err(public.dr_book(ka, day, 600, 30, s2), 'taken', 'لا يُحجز عنده يوم غيابه'); perform tt.ok(public.dr_book(ka, day, 600, 30)->>'with' = 'أحمد', 'ويأخذه الحاضر'); perform tt.err(public.dr_book(ka, day, 600, 30), 'taken', 'ولا مكان لثانٍ');
  delete from dorak.bookings; r := public.dr_staff(ta, '[{"i":1,"n":"أحمد"}]'); r := public.dr_staff(ta, '[{"i":1,"n":"أحمد"},{"n":"علي"}]'); s2 := (r->'staff'->1->>'i')::int;

  r := public.dr_book(ka, day, null, null, null, true); perform tt.ok(r->>'at' = '600' and r->>'m' = '600' and r->>'with' = 'أحمد', 'اليوم كله من أول الدوام إلى آخره'); perform tt.err(public.dr_book(ka, day, 1020, 30, s1), 'taken', 'ولا حجز عنده بعدها');
  perform tt.ok(public.dr_book(ka, day, 1020, 30)->>'with' = 'علي', 'والآخر يبقى يستقبل'); perform tt.err(public.dr_book(ka, day, null, null, null, true), 'taken', 'لا يوم كامل لمن له حجز');
  delete from dorak.bookings; perform public.dr_services(ta, '[{"n":"قص شعر","m":30}]'); perform tt.err(public.dr_book(ka, day, null, null, null, true), 'taken', 'لا يوم كامل بلا خدمة كهذه');

  r := public.dr_own(ta, day, 1020, 60, s1); perform tt.err(public.dr_book(ka, day, 1050, 30, s1), 'taken', 'ما أغلقه عند واحد لا يُحجز عنده'); perform tt.ok((public.dr_book(ka, day, 1050, 30, s2)->>'ok')::boolean, 'ويبقى عند غيره');
  perform tt.err(public.dr_own(ta, day, 1020, 30, s1), 'taken', 'لا يُغلق مرتين'); perform tt.err(public.dr_own(ta, day, 1020, 30, 99), 'bad', 'شخص غير موجود'); perform tt.err(public.dr_own(ta, day, 1430, 60), 'bad', 'بعد منتصف الليل'); perform tt.err(public.dr_own(ta, day, null, 60), 'bad', 'وقت فارغ');
  r := public.dr_own(ta, day, 600, 60); perform tt.err(public.dr_book(ka, day, 630, 30), 'taken', 'إغلاق المحل كله');
  id1 := (select x->>'id' from jsonb_array_elements(r->'bookings') x where x->>'st' = 'own' and x->>'at' = '600'); perform public.dr_decide(ta, id1, false); perform tt.ok((public.dr_book(ka, day, 630, 30)->>'ok')::boolean, 'وفتحه من جديد'); delete from dorak.bookings;

  delete from private.rate_hits; perform public.dr_day(ta, day, '[]'); perform tt.ok(tt.times(ka, day) is null, 'يوم عطلة'); perform tt.err(public.dr_book(ka, day, 600, 30), 'taken', 'ولا حجز فيه');
  perform public.dr_day(ta, day + 1, '[[720,780]]'); perform tt.ok((public.dr_book(ka, day + 1, 750, 30)->>'ok')::boolean, 'دوام خاص ليوم واحد'); perform public.dr_day(ta, day); perform tt.ok(tt.times(ka, day) is not null, 'عودة إلى دوام الأسبوع'); perform tt.err(public.dr_day(ta, dorak.today() - 1, '[]'), 'bad', 'يوم مضى');
  perform tt.err(public.dr_set(ta, '0944000001', 7, 14, false, '', false), 'bad', 'مدة غير مسموحة'); perform tt.err(public.dr_set(ta, '0944000001', 30, 200, false, '', false), 'bad', 'أبعد من المسموح'); perform tt.err(public.dr_set(ta, '013222', 30, 14, false, '', false), 'mobile', 'رقم غير صحيح');
  perform public.dr_set(ta, '0944000001', 30, 14, true, 'ملاحظة', true); perform tt.err(public.dr_book(ka, day, 1050, 30), 'paused', 'إيقاف مؤقت'); select value->'keys' into keys from public.settings where key = 'prog_dorak'; perform tt.ok(keys = '{}'::jsonb, 'والزر يختفي');
  r := public.dr_set(ta, '0944000001', 30, 90, true, '', false); perform tt.ok(r->>'away' = 'true' and public.dr_view(ka)->>'away' = 'true', 'الإعدادات');

  perform public.dr_hours(ta, '{"0":[[0,1440]],"1":[[0,1440]],"2":[[0,1440]],"3":[[0,1440]],"4":[[0,1440]],"5":[[0,1440]],"6":[[0,1440]]}');
  if dorak.minute() > 30 then perform tt.err(public.dr_book(ka, dorak.today(), (dorak.minute() / 30) * 30, 30), 'taken', 'لا موعد مضى ولا خلال نصف ساعة'); perform tt.err(public.dr_book(ka, dorak.today(), 0, 30), 'taken', 'أول اليوم مضى'); end if;
  delete from dorak.bookings; delete from private.rate_hits where bucket like 'dorak_book%';
  for i in 0..11 loop perform tt.ok((public.dr_book(ka, day + 3, i * 30, 30)->>'ok')::boolean, 'حجز ' || i); end loop; perform tt.err(public.dr_book(ka, day + 3, 600, 30), 'rate', '12 حجزاً لكل محل من العنوان نفسه في اليوم');
  perform tt.ok((select count(distinct who) from dorak.bookings) = 2 and (select max(n) - min(n) from (select count(*) n from dorak.bookings group by who) q) = 0, '«أي واحد» يوزَّع بالتساوي');

  delete from private.rate_hits; delete from dorak.bookings; perform public.dr_services(tb, '[]'); perform public.dr_hours(tb, '{"1":[[600,700]]}'); update dorak.desks set status = 'live' where card_id = l2; perform dorak.publish();
  perform tt.ok((select value->'opens' from public.settings where key = 'prog_dorak') = jsonb_build_object(l2::text, 'احجز موعد استشارة'), 'زر المحامي باسم مناسب');
  perform tt.err(public.dr_ask(l1, null, '0944000009', true), 'has_desk', 'بطاقة لها حجز لا يأخذها غيره');
  insert into public.owner_links (listing_id, phone, token, expires_at) values (l1, '0944000001', private.tok_hash('AAAAAAAAAAAAAAAAAAAAAA'), now() + interval '1 day');
  perform tt.ok(public.dr_card('AAAAAAAAAAAAAAAAAAAAAA')->>'mode' = 'take', 'رابط صاحب الرقم يعرف اللوحة'); r := public.dr_card('AAAAAAAAAAAAAAAAAAAAAA', null, '', true);
  perform tt.err(public.dr_me(ta), 'not_found', 'الجهاز القديم توقف'); ta := r->>'token'; perform tt.ok(r->>'key' = ka and (public.dr_me(ta)->>'ok')::boolean, 'واللوحة نفسها على الجديد');
  perform tt.err(public.dr_card('BBBBBBBBBBBBBBBBBBBBBB'), 'owner', 'رمز غير موجود');
  r := public.dr_rotate(ta); perform tt.err(public.dr_me(ta), 'not_found', 'تغيير الرابط يوقف القديم'); ta := r->>'token';

  update public.listings set status = 'hidden' where id = l1; perform tt.err(public.dr_view(ka), 'gone', 'بطاقة مخفية: لا حجز'); update public.listings set status = 'approved' where id = l1;
  perform public.dorak_admin('power', '{"on":false}'); select value into v from public.settings where key = 'prog_dorak';
  perform tt.ok(v->>'on' = 'false' and v->'keys' = '{}'::jsonb, 'إيقاف البرنامج يزيل كل أزراره'); perform tt.err(public.dr_view(ka), 'off', 'وصفحة الحجز'); perform tt.err(public.dr_me(ta), 'off', 'واللوحة');
  perform public.dorak_admin('power', '{"on":true}'); perform tt.ok((public.dr_view(ka)->>'ok')::boolean, 'وتشغيله يعيد كل شيء');
  perform public.dorak_admin('off', jsonb_build_object('card', l1)); perform tt.err(public.dr_view(ka), 'gone', 'الإدارة أزالت الحجز من البطاقة');
  r := public.dr_delete(tb); perform tt.ok((r->>'ok')::boolean and not exists (select 1 from dorak.desks), 'صاحب العمل يحذف صفحته');
  perform tt.ok((select jsonb_object_agg(key, value) from public.settings where key <> 'prog_dorak') is not distinct from other, 'لم يُمسّ أي إعداد آخر في الدليل');
  perform tt.ok((select count(*) from information_schema.columns where table_schema = 'dorak' and table_name = 'bookings' and column_name ~ 'name|phone|note|serv|topic|addr') = 0, 'لا مكان لبيانات الزبون ولا لما طلبه');
end $$;
do $$ begin
  perform tt.ok(not has_schema_privilege('anon', 'dorak', 'usage') and not has_function_privilege('anon', 'public.dorak_admin(text,jsonb)', 'execute') and has_function_privilege('anon', 'public.dr_view(text)', 'execute')
    and not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'dr\_%' and not has_function_privilege('anon', p.oid, 'execute')), 'صلاحيات الزائر');
end $$;
\echo ALL DORAK TESTS PASSED
rollback;
