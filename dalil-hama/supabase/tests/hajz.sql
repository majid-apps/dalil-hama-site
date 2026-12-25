-- اختبار «احجز يومك» (0053) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL HAJZ TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'hj@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'hj@test', 'owner');
insert into public.categories (id, name, icon) values (29, 'صالات', '🎉'), (30, 'فنادق', '🏨'), (113, 'تصوير', '📷'), (23, 'سيارات', '🚗'), (43, 'نواد', '⚽'), (10, 'بقاليات', '🛒') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; l3 bigint; l4 bigint; l5 bigint; a jsonb; b jsonb; h jsonb; ta text; tb text; th text; ka text; kh text; r jsonb; x jsonb; other jsonb; own text := 'AAAAAAAAAAAAAAAAAAAAAA';
  t date := hajz.today(); base jsonb; hb jsonb; c1 text; c2 text; v_id bigint; d hajz.desks; u int;
begin
  select jsonb_object_agg(key, value) into other from public.settings where key <> 'prog_hajz';
  insert into public.listings (name, category_id, phones, status) values ('صالة تجربة للأفراح', 29, '{0944000001}', 'approved') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('فندق تجربة', 30, '{0944000002}', 'approved') returning id into l2;
  insert into public.listings (name, category_id, phones, status) values ('بقالية تجربة', 10, '{0944000003}', 'approved') returning id into l3;
  insert into public.listings (name, category_id, phones, status) values ('معرض تجربة لتجارة السيارات', 23, '{0944000004}', 'approved') returning id into l4;
  insert into public.listings (name, category_id, phones, status) values ('تجربة لتأجير السيارات', 23, '{0944000005}', 'approved') returning id into l5;
  perform tt.err(public.hj_ask(l3), 'gone', 'بقالية'); perform tt.err(public.hj_ask(l4), 'gone', 'معرض بلا تأجير');
  perform tt.ok(public.hj_ask(l1)->>'kind' = 'hall' and public.hj_ask(l2)->>'kind' = 'hotel' and public.hj_ask(l5)->>'kind' = 'car', 'النوع من البطاقة');
  perform tt.ok(hajz.kind(29, 'مزرعة كذا') = 'farm' and hajz.kind(30, 'استراحة كذا') = 'farm' and hajz.kind(43, 'ملعب كذا') = 'pitch' and hajz.kind(113, 'استديو كذا') = 'event' and hajz.kind(29, 'فرقة كذا') = 'event' and hajz.kind(29, 'Golden Palace') = 'hall', 'وبقية الأنواع');
  perform tt.ok(not exists (select 1 from unnest(array['hall','farm','hotel','car','pitch','event']) k where hajz.word(k, true) is null or hajz.word(k, false) is null), 'لكل نوع نص');
  perform tt.err(public.hj_ask(l1, null, '0944000001', 'x', true), 'bad', 'نوع غير معروف'); perform tt.err(public.hj_ask(l1, null, '0132222222', '', true), 'mobile', 'الأرضي مرفوض');
  a := public.hj_ask(l1, null, '0944000001', '', true); ta := a->>'token'; ka := a->>'key';
  perform tt.ok(a->>'status' = 'draft' and a->>'ready' = 'false', 'مسودة'); perform tt.err(public.hj_send(ta), 'empty', 'لا إرسال قبل الإعداد');
  perform tt.ok(not exists (select 1 from hajz.desks z where to_jsonb(z)::text like '%' || ta || '%'), 'الرمز مخزَّن مجزّأً فقط');
  base := '{"phone":"0944000001","kind":"hall","units":[{"n":"الصالة","q":1,"p":3000000}],"parts":[{"n":"مساءً","a":1140,"b":1500},{"n":"ظهراً","a":720,"b":960},{"n":"يوم كامل","a":720,"b":1500}],"off":[],"ahead":365,"note":"","paused":false}';
  perform tt.err(public.hj_set(ta, base || '{"units":[]}'), 'units', 'بلا أصناف'); perform tt.err(public.hj_set(ta, base || '{"units":[{"n":"أ أ","q":1},{"n":"أ  أ","q":2}]}'), 'units', 'اسم مكرر');
  perform tt.err(public.hj_set(ta, base || '{"units":[{"n":"صالة","q":0}]}'), 'units', 'عدد صفر'); perform tt.err(public.hj_set(ta, base || '{"units":[{"n":"صالة","q":1,"p":-5}]}'), 'units', 'سعر سالب');
  perform tt.err(public.hj_set(ta, base || '{"units":[{"i":9,"n":"صالة","q":1}]}'), 'units', 'رقم صنف مختلق'); perform tt.err(public.hj_set(ta, base || '{"units":5}'), 'units', 'ليست قائمة');
  perform tt.err(public.hj_set(ta, base || '{"parts":[{"n":"","a":900,"b":900}]}'), 'parts', 'فترة بلا مدة'); perform tt.err(public.hj_set(ta, base || '{"parts":[{"n":"","a":900,"b":2400}]}'), 'parts', 'أطول من يوم');
  perform tt.err(public.hj_set(ta, base || '{"off":[0,1,2,3,4,5,6]}'), 'bad', 'كل الأيام عطلة'); perform tt.err(public.hj_set(ta, base || '{"ahead":999}'), 'bad', 'مدى بعيد'); perform tt.err(public.hj_set(ta, base || '{"kind":null}'), 'bad', 'بلا نوع'); perform tt.err(public.hj_set(ta, base - 'paused'), 'bad', 'بلا حال');
  a := public.hj_set(ta, base); u := (a->'units'->0->>'i')::int;
  perform tt.ok(a->>'ready' = 'true' and a->'parts'->0->>'a' = '720' and u = 1, 'أُعدّت، والفترات مرتبة'); base := base || jsonb_build_object('units', a->'units');
  perform tt.err(public.hj_book(ka, u, t + 5, null, 1140, 1500), 'not_yet', 'لا حجز قبل الموافقة');
  perform tt.ok(public.hj_send(ta)->>'status' = 'sent', 'أُرسل الطلب');
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_hajz') = '{}'::jsonb and public.hj_view(ka)->>'live' = 'false', 'لا زر قبل الموافقة');
  begin perform public.hajz_admin('list'); raise exception 'FAIL: الزائر دخل الإدارة'; exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}', true);
  r := public.hajz_admin('list')->'asks'->0; perform tt.ok(r->>'phone' = '0944000001' and r->>'text' = 'صالة مناسبات: الصالة', 'الطلب عند الإدارة');
  perform tt.err(public.hajz_admin('decide', jsonb_build_object('id', r->'id', 'card', l2, 'ok', true)), 'gone', 'لا موافقة على بطاقة غير التي رآها');
  perform public.hajz_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', false)); perform tt.ok(public.hj_me(ta)->>'status' = 'refused', 'رفض');
  perform tt.ok(public.hj_send(ta)->>'status' = 'sent', 'إعادة الطلب'); perform public.hajz_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', true));
  perform tt.ok((select value->'keys'->>l1::text = ka and value->'opens'->>l1::text = 'احجز الصالة' from public.settings where key = 'prog_hajz'), 'الزر على البطاقة');
  -- الفترات والتداخل
  x := public.hj_book(ka, u, t + 5, null, 1140, 1500); c1 := x->>'code';
  perform tt.ok(x->>'st' = 'hold' and x->>'part' = 'مساءً' and x->>'day' = (t + 5)::text and x->>'a' = '1140' and x->>'b' = '1500', 'إمساك مساءً'); perform tt.err(public.hj_book(ka, u, t + 5, null, 1140, 1500), 'taken', 'الفترة نفسها');
  perform tt.err(public.hj_book(ka, u, t + 5, null, 720, 1500), 'taken', 'يوم كامل يتداخل مع مساءً'); x := public.hj_book(ka, u, t + 5, null, 720, 960); c2 := x->>'code'; perform tt.ok(x->>'ok' = 'true', 'ظهراً ما زال خالياً');
  perform tt.err(public.hj_book(ka, u, t + 6, null, 1000, 1100), 'taken', 'فترة غير معروضة'); perform tt.err(public.hj_book(ka, u, t - 1, null, 1140, 1500), 'taken', 'أمس'); perform tt.err(public.hj_book(ka, u, t + 365, null, 1140, 1500), 'taken', 'بعد المدى'); perform tt.err(public.hj_book(ka, 7, t + 6, null, 1140, 1500), 'taken', 'صنف غير موجود');
  perform tt.err(public.hj_book(ka, u, t + 6, null, 1140, 1500, 2), 'taken', 'أكثر من العدد'); perform tt.err(public.hj_book(ka, u, t + 6, null, 1140, 1500, null), 'taken', 'عدد فارغ'); perform tt.err(public.hj_book(ka, u, t, null, 720, 960), case when hajz.minute() + 60 > 720 then 'taken' end, 'فترة اليوم الماضية') where hajz.minute() + 60 > 720;
  perform tt.ok(jsonb_array_length(public.hj_me(ta)->'bookings') = 2 and public.hj_view(ka)->'busy' @> jsonb_build_array(jsonb_build_array(u, 5 * 1440 + 1140, 5 * 1440 + 1500, 1)), 'المشغول يصل بلا أصحابه');
  update hajz.bookings set at = now() - interval '20 minutes' where code_hash = hajz.hash(c1);
  perform tt.ok(public.hj_mine(c1)->>'st' = 'gone' and jsonb_array_length(public.hj_view(ka)->'busy') = 1, 'الإمساك يسقط بعد ربع ساعة'); perform tt.ok(public.hj_sent(c1)->>'st' = 'new', 'ويعود إن لم يأخذه أحد');
  update hajz.bookings set at = now() - interval '20 minutes' where code_hash = hajz.hash(c2); x := public.hj_book(ka, u, t + 5, null, 720, 960); perform tt.err(public.hj_sent(c2), 'taken', 'أخذه غيره'); perform public.hj_cancel(x->>'code'); perform public.hj_cancel(c2);
  select (e->>'id')::bigint into v_id from jsonb_array_elements(public.hj_me(ta)->'bookings') e where e->>'st' = 'new';
  update hajz.bookings set at = now() - interval '49 hours' where id = v_id; perform tt.ok(public.hj_mine(c1)->>'st' = 'gone' and public.hj_me(ta)->'bookings'->0->>'late' = 'true', 'مهلة التأكيد انتهت، وصاحب المكان يراه');
  x := public.hj_own(ta, u, t + 5, null, 1140, 1500); perform tt.ok((x->>'made')::int between 10000 and 99999, 'حجز هاتفي مكانه'); perform tt.err(public.hj_act(ta, v_id, 'ok'), 'full', 'لا تأكيد فوق حجز');
  perform public.hj_act(ta, (select id from hajz.bookings where status = 'own'), 'del'); x := public.hj_act(ta, v_id, 'ok'); perform tt.ok(public.hj_mine(c1)->>'st' = 'ok', 'أكّده بعد أن خلا المكان');
  -- الحماية
  b := public.hj_ask(l2, null, '0944000002', '', true); tb := b->>'token'; perform tt.err(public.hj_act(tb, v_id, 'no'), 'no_booking', 'لوحة أخرى لا تمسّ حجزي'); perform tt.err(public.hj_act(own, v_id, 'no'), 'not_found', 'رمز مختلق');
  perform public.hj_act(ta, v_id, 'del'); perform tt.ok(public.hj_mine(c1)->>'st' = 'ok', 'الحذف لما كتبه بنفسه فقط'); perform tt.err(public.hj_set(ta, base || '{"units":[{"n":"غيرها","q":1}]}'), 'unit_busy', 'لا يُحذف صنف محجوز'); perform tt.err(public.hj_set(ta, base || '{"kind":"hotel"}'), 'kind_busy', 'ولا يتغير النمط');
  perform tt.ok(public.hj_set(ta, base || '{"kind":"farm"}')->>'kind' = 'farm', 'نوع من النمط نفسه'); perform public.hj_set(ta, base);
  perform public.hj_act(ta, v_id, 'no'); perform tt.ok(public.hj_mine(c1)->>'st' = 'no' and jsonb_array_length(public.hj_view(ka)->'busy') = 0, 'اعتذر: يراه الزبون ويخلو اليوم');
  -- منتصف الليل: «يوم كامل» ينتهي بعد منتصف الليل فيمنع فترة فجر اليوم التالي
  perform public.hj_set(ta, base || '{"parts":[{"n":"ليلاً","a":1200,"b":1920},{"n":"فجراً","a":300,"b":600}]}'); x := public.hj_book(ka, u, t + 9, null, 1200, 1920); perform tt.ok(x->>'b' = '1920', 'ليلة تمتد'); perform tt.err(public.hj_book(ka, u, t + 10, null, 300, 600), 'taken', 'فجر اليوم التالي مشغول'); perform tt.ok(public.hj_book(ka, u, t + 9, null, 300, 600)->>'ok' = 'true', 'وفجر اليوم نفسه خالٍ');
  delete from hajz.bookings; perform public.hj_set(ta, base || jsonb_build_object('off', jsonb_build_array(extract(dow from t + 12)::int))); perform tt.err(public.hj_book(ka, u, t + 12, null, 1140, 1500), 'taken', 'يوم عطلة'); perform tt.ok(public.hj_own(ta, u, t + 12, null, 1140, 1500)->>'ok' = 'true', 'وصاحبه يحجز فيه'); perform public.hj_set(ta, base);
  -- الإغلاق
  perform public.hj_own(ta, null, t + 20, t + 22); perform tt.err(public.hj_book(ka, u, t + 22, null, 720, 960), 'taken', 'آخر يوم مغلق'); perform tt.ok(public.hj_book(ka, u, t + 23, null, 720, 960)->>'ok' = 'true', 'وما بعده مفتوح'); perform tt.err(public.hj_own(ta, null, t - 1), 'bad', 'إغلاق أمس'); perform tt.err(public.hj_own(ta, null, null), 'bad', 'إغلاق بلا يوم');
  perform tt.err(public.hj_set(ta, base || '{"phone":"013"}'), 'mobile', 'جوال'); perform public.hj_set(ta, base || '{"paused":true}'); perform tt.err(public.hj_book(ka, u, t + 30, null, 720, 960), 'paused', 'متوقف'); perform tt.ok((select value->'keys' = '{}'::jsonb and value->'opens' ? l1::text from public.settings where key = 'prog_hajz'), 'يختفي الزر'); perform public.hj_set(ta, base);
  -- الفندق: ليالٍ وأعداد
  hb := '{"phone":"0944000002","kind":"hotel","units":[{"n":"غرفة مزدوجة","q":2,"p":200000},{"n":"جناح","q":1}],"parts":[],"off":[],"ahead":180,"note":"","paused":false}';
  h := public.hj_set(tb, hb); kh := b->>'key'; update hajz.desks set status = 'live' where card_id = l2;
  perform tt.ok(public.hj_book(kh, 1, t, t + 3)->>'till' = (t + 3)::text, 'ثلاث ليالٍ من اليوم'); perform tt.ok(public.hj_book(kh, 1, t + 2, t + 5)->>'ok' = 'true', 'الغرفة الثانية'); perform tt.err(public.hj_book(kh, 1, t + 1, t + 3), 'taken', 'ليلة فيها الغرفتان مشغولتان'); perform tt.ok(public.hj_book(kh, 1, t + 3, t + 6)->>'ok' = 'true', 'الدخول يوم خروج غيره');
  perform tt.err(public.hj_book(kh, 1, t + 10, t + 10), 'taken', 'صفر ليالٍ'); perform tt.err(public.hj_book(kh, 1, t + 10, t + 101), 'taken', 'أكثر من 90'); perform tt.err(public.hj_book(kh, 1, t + 10, null), 'taken', 'بلا خروج'); perform tt.ok(public.hj_book(kh, 1, t + 10, t + 12, null, null, 2)->>'qty' = '2', 'غرفتان معاً'); perform tt.err(public.hj_book(kh, 1, t + 11, t + 13), 'taken', 'امتلأت'); perform tt.ok(public.hj_book(kh, 2, t + 11, t + 13)->>'unit' = 'جناح', 'والجناح خالٍ');
  -- ازدحام غير متزامن: حجزان متتاليان لا يُجمعان
  delete from hajz.bookings; perform public.hj_own(tb, 1, t + 30, t + 32); perform public.hj_own(tb, 1, t + 32, t + 34); select z.* into d from hajz.desks z where card_id = l2; perform tt.ok(hajz.free(d, 1, hajz.abs(t + 30), hajz.abs(t + 34)) = 1, 'المتتاليان يشغلان غرفة واحدة');
  perform tt.err(public.hj_card(own), 'owner', 'رابط صاحب رقم مختلق'); insert into public.owner_links (token, listing_id, phone, expires_at) values (private.tok_hash(own), l1, '0944000001', now() + interval '1 day');
  perform tt.ok(public.hj_card(own)->>'mode' = 'take', 'لوحة قائمة'); r := public.hj_card(own, null, '', '', true); perform tt.ok(r->>'key' = ka, 'انتقلت'); perform tt.err(public.hj_me(ta), 'not_found', 'القديم توقف'); ta := r->>'token';
  r := public.hj_rotate(ta); perform tt.err(public.hj_me(ta), 'not_found', 'تغيّر الرابط'); ta := r->>'token';
  perform tt.ok(public.hajz_admin('card', jsonb_build_object('card', l1))->'card'->>'text' like 'تستقبل الحجوزات، والقادم منها % حجز', 'حال البطاقة عند الإدارة');
  -- ترقيم البطاقات (0050): كل شيء يتبع
  update public.listings set id = 987654 where id = l1; perform hajz.publish(); perform tt.ok(public.hj_me(ta)->>'card' = '987654' and (select value->'keys'->>'987654' = ka from public.settings where key = 'prog_hajz'), 'الرقم الجديد للبطاقة');
  perform public.hajz_admin('power', '{"on":false}'); perform tt.err(public.hj_view(ka), 'off', 'إيقاف البرنامج'); perform tt.ok((select value->'keys' = '{}'::jsonb and value->>'on' = 'false' from public.settings where key = 'prog_hajz'), 'والأزرار تختفي'); perform public.hajz_admin('power', '{"on":true}');
  perform public.hj_delete(ta); perform tt.ok(not exists (select 1 from hajz.desks where card_id = 987654) and not (select value->'keys' ? '987654' from public.settings where key = 'prog_hajz'), 'الحذف يزيل كل شيء');
  perform tt.ok(other = (select jsonb_object_agg(key, value) from public.settings where key <> 'prog_hajz'), 'لم يتغير أي إعداد آخر');
end $$;
select tt.ok(not exists (select 1 from pg_proc p where p.pronamespace = 'hajz'::regnamespace and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'))) and not has_schema_privilege('anon', 'hajz', 'usage'), 'الزائر لا يصل إلى المخطط');
select tt.ok((select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'hj\_%' and has_function_privilege('anon', p.oid, 'execute')) = 14 and not has_function_privilege('anon', 'public.hajz_admin(text,jsonb)', 'execute'), 'الدوال المفتوحة هي المقصودة وحدها');
select 'ALL HAJZ TESTS PASSED' as result;
rollback;
