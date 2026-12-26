-- اختبار «متوفر الآن» (0055) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL WAFIR TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'wf@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'wf@test', 'owner');
insert into public.categories (id, name, icon) values (24, 'محطات وقود', '⛽'), (111, 'غاز', '🔥'), (10, 'بقاليات', '🛒') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; l3 bigint; a jsonb; r jsonb; x jsonb; ta text; tb text; ka text; other jsonb; st0 jsonb; own text := 'AAAAAAAAAAAAAAAAAAAAAA'; t date := wafir.today(); base jsonb; rd int; c1 text; c2 text; v bigint; f jsonb;
begin
  select jsonb_object_agg(key, value) into other from public.settings where key <> 'prog_wafir';
  insert into public.listings (name, category_id, phones, status, area, lat, lng) values ('مركز غاز تجربة', 111, '{0944000001}', 'approved', 'القصور', 35.14, 36.77) returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('محطة وقود تجربة', 24, '{}', 'approved') returning id into l2;
  insert into public.listings (name, category_id, phones, status) values ('بقالية تجربة', 10, '{0944000003}', 'approved') returning id into l3;
  perform tt.err(public.wf_ask(l3), 'gone', 'بقالية'); perform tt.ok(public.wf_ask(l1)->>'kind' = 'gas' and public.wf_ask(l2)->>'kind' = 'fuel', 'النوع من البطاقة');
  perform tt.err(public.wf_ask(l1, null, '0132222222', '', true), 'mobile', 'الأرضي مرفوض'); perform tt.err(public.wf_ask(l1, null, '0944000001', 'x', true), 'bad', 'نوع غير معروف');
  a := public.wf_ask(l1, null, '0944000001', '', true); ta := a->>'token'; ka := a->>'key';
  perform tt.ok(a->>'status' = 'sent' and a->'items' = '["home"]' and a->'st' = '{}'::jsonb, 'طلب جاهز بلا إعداد'); perform tt.ok(not exists (select 1 from wafir.desks z where to_jsonb(z)::text like '%' || ta || '%'), 'الرمز مخزَّن مجزّأً فقط');
  perform tt.ok(public.wf_list()->'list' = '[]'::jsonb and public.wf_list(ka)->'list'->0->>'live' = 'false', 'لا يظهر قبل الموافقة، وصاحبه يعاين'); perform tt.ok((select value->'keys' from public.settings where key = 'prog_wafir') = '{}'::jsonb, 'لا زر');
  begin perform public.wafir_admin('list'); raise exception 'FAIL: الزائر دخل الإدارة'; exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}', true);
  r := public.wafir_admin('list')->'asks'->0; perform tt.ok(r->>'text' = 'معتمد غاز: غاز منزلي', 'الطلب عند الإدارة');
  perform public.wafir_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', false)); perform tt.ok(public.wf_me(ta)->>'status' = 'refused', 'رفض'); perform tt.ok(public.wf_send(ta)->>'status' = 'sent', 'إعادة الطلب');
  perform public.wafir_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', true)); perform tt.ok((select value->'keys'->>l1::text = ka and value->'opens' ? l1::text from public.settings where key = 'prog_wafir'), 'الزر على البطاقة');
  -- الخبر وعمره
  select value into st0 from public.settings where key = 'prog_wafir';
  perform tt.err(public.wf_say(ta, '{"st":{"petrol":"yes"}}'), 'bad', 'مادة ليست عنده'); perform tt.err(public.wf_say(ta, '{"st":{"home":"x"}}'), 'bad', 'حال غير معروف'); perform tt.err(public.wf_say(ta, '{"st":{"home":null}}'), 'bad', 'حال فارغ'); perform tt.err(public.wf_say(ta, '5'), 'bad', 'ليس كائناً');
  a := public.wf_say(ta, '{"st":{"home":"yes"}}'); perform tt.ok(a->'st'->'home'->>'s' = 'yes' and (a->'st'->'home'->>'a')::int < 5, 'متوفر');
  update wafir.desks set state = jsonb_set(state, '{home,at}', to_jsonb(extract(epoch from now())::bigint - 50000)) where card_id = l1; f := public.wf_list()->'list'->0;
  perform tt.ok((f->'st'->'home'->>'a')::int >= 50000 and (f->>'fresh')::int = 43200, 'خبر قديم يصل بعمره'); perform tt.ok((public.wf_say(ta, '{"same":true}')->'st'->'home'->>'a')::int < 5, 'ما زال كما هو: يتجدد');
  perform tt.ok(public.wf_say(ta, '{"crowd":2}')->>'crowd' = '2', 'ازدحام'); perform tt.err(public.wf_say(ta, '{"crowd":7}'), 'bad', 'ازدحام خطأ'); update wafir.desks set crowd_at = now() - interval '3 hours' where card_id = l1; perform tt.ok(public.wf_me(ta)->'crowd' = 'null'::jsonb, 'خبر الازدحام ساعتان');
  perform tt.err(public.wf_say(ta, jsonb_build_object('day', t - 1)), 'day', 'وصول أمس'); perform tt.err(public.wf_say(ta, '{"day":"x"}'), 'bad', 'يوم معطوب'); perform tt.err(public.wf_say(ta, jsonb_build_object('day', t, 'note', repeat('أ', 121))), 'bad', 'ملاحظة طويلة');
  a := public.wf_say(ta, jsonb_build_object('day', t + 1, 'part', 'am', 'note', 'أحضر الأسطوانة الفارغة')); perform tt.ok(a->>'day' = (t + 1)::text and a->>'part' = 'am', 'الوصول المتوقع'); perform tt.ok(public.wf_say(ta, '{"st":{"home":"yes"}}')->>'day' = (t + 1)::text, 'وصول الغد يبقى');
  perform public.wf_say(ta, jsonb_build_object('day', t)); perform tt.ok(public.wf_say(ta, '{"st":{"home":"yes"}}')->'day' = 'null'::jsonb, 'ووصول اليوم يزول حين تصل');
  perform tt.ok(st0 = (select value from public.settings where key = 'prog_wafir'), 'تغيير الحال لا يمسّ الإعدادات العامة');
  f := public.wf_list()->'list'->0; perform tt.ok(f->>'tel' = '0944000001' and f->>'area' = 'القصور' and f->>'lat' = '35.14' and not f ? 'phone', 'ما يراه الناس، بلا جوال اللوحة');
  -- الأرقام كما في الدليل (0077)
  update public.listings set phones = '{0944000001,0944000091}' where id = l1; insert into public.held_phones (phone, listing_id) values ('0944000001', l1) on conflict (phone) do update set created_at = now();
  perform tt.ok(public.wf_list()->'list'->0->>'tel' = '0944000091', 'رقم موقوف مؤقتاً'); update public.held_phones set created_at = now() - interval '8 days' where phone = '0944000001'; perform tt.ok(public.wf_list()->'list'->0->>'tel' = '0944000001', 'ويعود بعد أسبوع');
  delete from public.held_phones where phone = '0944000001'; update public.listings set phones = '{0944000001}' where id = l1;
  -- الحجز
  base := jsonb_build_object('item', 'home', 'total', 5, 'per', 2, 'price', 150000, 'day', t + 1, 'hours', '10 صباحاً إلى 2 ظهراً', 'deliver', false);
  perform tt.err(public.wf_open(ta, base || '{"total":0}'), 'bad', 'كمية صفر'); perform tt.err(public.wf_open(ta, base || '{"per":9}'), 'bad', 'حصة أكبر من الكمية'); perform tt.err(public.wf_open(ta, base || '{"price":0}'), 'bad', 'سعر صفر'); perform tt.err(public.wf_open(ta, base || '{"item":"ind"}'), 'bad', 'مادة ليست عنده'); perform tt.err(public.wf_open(ta, base || jsonb_build_object('day', t - 1)), 'day', 'يوم مضى'); perform tt.err(public.wf_open(ta, base - 'day'), 'day', 'بلا يوم'); perform tt.err(public.wf_open(own, base), 'not_found', 'رمز مختلق');
  a := public.wf_open(ta, base); rd := (a->'mine'->0->>'id')::int; f := public.wf_list()->'list'->0->'rounds'->0; perform tt.ok(f->>'left' = '5' and f->>'price' = '150000', 'فُتح الحجز ويراه الناس');
  perform tt.err(public.wf_book(ka, rd, 3), 'bad', 'أكثر من الحصة'); perform tt.err(public.wf_book(ka, rd, null), 'bad', 'بلا عدد'); perform tt.err(public.wf_book(ka, rd, 0), 'bad', 'صفر'); perform tt.err(public.wf_book(own, rd, 1), 'gone', 'صفحة مختلقة'); perform tt.err(public.wf_book(ka, rd + 99, 1), 'shut', 'كمية غير موجودة');
  x := public.wf_book(ka, rd, 2); c1 := x->>'code'; perform tt.ok(x->>'st' = 'hold' and (x->>'no')::int between 10000 and 99999, 'أمسك أسطوانتين'); perform tt.ok(jsonb_array_length(public.wf_me(ta)->'mine'->0->'list') = 0, 'لا يراه صاحبه قبل الإرسال'); perform tt.ok(public.wf_sent(c1)->>'st' = 'new', 'أرسل');
  x := public.wf_book(ka, rd, 2); c2 := x->>'code'; perform tt.ok(public.wf_book(ka, rd, 2)->>'left' = '1', 'بقيت واحدة'); perform tt.err(public.wf_book(ka, rd, 2), 'full', 'لا يتجاوز الكمية');
  update wafir.bookings set at = now() - interval '20 minutes' where code_hash = wafir.hash(c2); perform tt.ok(public.wf_mine(c2)->>'st' = 'gone' and public.wf_list()->'list'->0->'rounds'->0->>'left' = '3', 'ما لم يُرسل يسقط بعد ربع ساعة');
  x := public.wf_book(ka, rd, 2); perform public.wf_sent(x->>'code'); perform tt.err(public.wf_sent(c2), 'full', 'المتأخر لا يأخذ حصة غيره'); perform public.wf_cancel(x->>'code'); perform tt.ok(public.wf_sent(c2)->>'st' = 'new', 'ويأخذها إن خلت');
  perform tt.err(public.wf_open(ta, base || '{"total":3}'), 'less', 'أقل من المحجوز'); perform tt.err(public.wf_open(ta, base || '{"price":200000}'), 'fixed', 'السعر لا يتغير على من حجز'); perform tt.err(public.wf_open(ta, base || jsonb_build_object('day', t + 2)), 'fixed', 'ولا اليوم'); a := public.wf_open(ta, base || '{"total":10}'); perform tt.ok(a->'mine'->0->>'total' = '10' and jsonb_array_length(a->'mine') = 1, 'زيادة الكمية');
  v := (a->'mine'->0->'list'->0->>'id')::bigint; tb := public.wf_ask(l2, null, '0944000002', '', true)->>'token'; perform tt.err(public.wf_act(tb, v, 'done'), 'no_booking', 'لوحة أخرى لا تمسّ حجزي'); perform tt.err(public.wf_act(ta, v, 'hold'), 'no_booking', 'فعل غير معروف'); perform tt.err(public.wf_act(ta, v, null), 'no_booking', 'فعل فارغ');
  perform public.wf_act(ta, v, 'done'); perform tt.ok(public.wf_mine(c1)->>'st' = 'done', 'استلم'); perform public.wf_cancel(c1); perform tt.ok(public.wf_mine(c1)->>'st' = 'done', 'لا يُلغى بعد الاستلام'); perform public.wf_act(ta, v, 'new'); perform public.wf_act(ta, v, 'no'); perform tt.ok(public.wf_mine(c1)->>'st' = 'no' and public.wf_list()->'list'->0->'rounds'->0->>'left' = '8', 'ألغاه صاحب المحطة فعادت الحصة');
  perform tt.err(public.wf_set(ta, '{"phone":"0944000001","kind":"gas","items":["ind"],"paused":false}'), 'item_busy', 'لا تُزال مادة حجزها مفتوح'); perform tt.err(public.wf_shut(own, rd), 'not_found', 'إغلاق برمز مختلق');
  a := public.wf_shut(ta, rd); perform tt.err(public.wf_book(ka, rd, 1), 'shut', 'أُغلق الحجز'); perform tt.ok(jsonb_array_length(a->'mine'->0->'list') = 1 and public.wf_mine(c2)->>'st' = 'new', 'والمحجوز يبقى');
  a := public.wf_open(ta, base || jsonb_build_object('day', t, 'price', null)); perform tt.ok(jsonb_array_length(a->'mine') = 2, 'كمية جديدة'); update wafir.rounds set day = t - 1 where desk_id = (select id from wafir.desks where card_id = l1); perform tt.ok(public.wf_mine(c2)->>'st' = 'past' and public.wf_me(ta)->'mine' = '[]'::jsonb and public.wf_list()->'list'->0->'rounds' = '[]'::jsonb, 'مضى يومها'); perform tt.ok(jsonb_array_length(public.wf_open(ta, base)->'mine') = 1, 'ولا تمنع كمية جديدة');
  -- الإعدادات
  perform tt.err(public.wf_set(ta, '{"phone":"0944000001","kind":"gas","items":[],"paused":false}'), 'items', 'بلا مواد'); perform tt.err(public.wf_set(ta, '{"phone":"0944000001","kind":"gas","items":["home","x"],"paused":false}'), 'bad', 'مادة مختلقة'); perform tt.err(public.wf_set(ta, '{"phone":"0944000001","kind":"gas","items":["home"]}'), 'bad', 'بلا حال'); perform tt.err(public.wf_set(ta, '{"phone":"013","kind":"gas","items":["home"],"paused":false}'), 'mobile', 'جوال');
  a := public.wf_set(ta, '{"phone":"0944000001","kind":"gas","items":["ind","home","home"],"paused":true}'); perform tt.ok(a->'items' = '["home", "ind"]'::jsonb and public.wf_list()->'list' = '[]'::jsonb and (select value->'keys' = '{}'::jsonb from public.settings where key = 'prog_wafir'), 'إيقاف مؤقت'); rd := (a->'mine'->0->>'id')::int; perform tt.err(public.wf_book(ka, rd, 1), 'gone', 'ولا حجز وهو متوقف'); perform public.wf_set(ta, '{"phone":"0944000001","kind":"gas","items":["home"],"paused":false}');
  perform tt.err(public.wf_card(own), 'owner', 'رابط صاحب رقم مختلق'); insert into public.owner_links (token, listing_id, phone, expires_at) values (private.tok_hash(own), l1, '0944000001', now() + interval '1 day'); r := public.wf_card(own, null, '', '', true); perform tt.ok(r->>'key' = ka, 'انتقلت اللوحة'); perform tt.err(public.wf_me(ta), 'not_found', 'القديم توقف'); ta := r->>'token'; r := public.wf_rotate(ta); perform tt.err(public.wf_me(ta), 'not_found', 'تغيّر الرابط'); ta := r->>'token';
  perform tt.ok(public.wafir_admin('card', jsonb_build_object('card', l1))->'card'->>'text' = 'آخر خبر: غاز منزلي متوفر', 'حال البطاقة عند الإدارة');
  update public.listings set id = 987654 where id = l1; perform wafir.publish(); perform tt.ok(public.wf_me(ta)->>'card' = '987654' and (select value->'keys'->>'987654' = ka from public.settings where key = 'prog_wafir'), 'الرقم الجديد للبطاقة');
  perform public.wafir_admin('power', '{"on":false}'); perform tt.err(public.wf_list(), 'off', 'إيقاف البرنامج'); perform tt.err(public.wf_book(ka, rd, 1), 'off', 'ولا حجز'); perform public.wafir_admin('power', '{"on":true}');
  perform public.wf_delete(ta); perform tt.ok(not exists (select 1 from wafir.desks where card_id = 987654) and not exists (select 1 from wafir.bookings), 'الحذف يزيل كل شيء'); perform tt.ok(other = (select jsonb_object_agg(key, value) from public.settings where key <> 'prog_wafir'), 'لم يتغير أي إعداد آخر');
end $$;
select tt.ok(not exists (select 1 from pg_proc p where p.pronamespace = 'wafir'::regnamespace and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) and not has_schema_privilege('anon', 'wafir', 'usage'), 'الزائر لا يصل إلى المخطط');
select tt.ok((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'wf\_%' and has_function_privilege('anon', p.oid, 'execute')) = 16 and not has_function_privilege('anon', 'public.wafir_admin(text,jsonb)', 'execute'), 'الدوال المفتوحة هي المقصودة وحدها');
select 'ALL WAFIR TESTS PASSED' as result;
rollback;
