-- اختبار «سوق حماة» (0095) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL SOUQ TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000cd', 'sq@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000cd', 'sq@test', 'owner');
insert into public.areas (name) values ('حي تجربة أ') on conflict do nothing;
do $$
declare base jsonb; r jsonb; tok text; v_id bigint;
  adm text := '{"sub":"00000000-0000-0000-0000-0000000000cd","role":"authenticated"}';
begin
  base := jsonb_build_object('kind', 'offer', 'deal', 'sale', 'cat', 'home', 'title', 'براد مستعمل', 'area', 'حي تجربة أ', 'price', '1500000', 'phone', '0944111111', 'adult', true);
  perform tt.err(public.sq_post(base || '{"phone":"123"}'), 'mobile', 'رقم ناقص');
  perform tt.err(public.sq_post(base || '{"area":"لا مكان"}'), 'area', 'حي غير معروف');
  perform tt.err(public.sq_post(base || '{"price":"12.5"}'), 'price', 'سعر بكسر');
  perform tt.err(public.sq_post(base - 'adult'), 'adult', 'بلا إقرار العمر');
  perform tt.err(public.sq_post(base || '{"deal":"x"}'), 'bad', 'نوع خاطئ');
  r := public.sq_post(base); tok := r->>'token'; v_id := (r->>'id')::bigint;
  perform tt.ok(r->>'ok' = 'true' and jsonb_array_length(public.sq_view()->'ads') = 0, 'لا يظهر قبل الموافقة');
  perform tt.err(public.sq_done(tok, 'renew'), 'not_found', 'لا يُنشر بالتجديد قبل الموافقة');
  begin perform public.souq_admin('list'); raise exception 'FAIL: الإدارة مفتوحة'; exception when insufficient_privilege then null; end;
  begin perform public.souq_add(base); raise exception 'FAIL: إضافة الإدارة مفتوحة'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', adm, true);
  perform tt.ok(public.souq_admin('ok', jsonb_build_object('id', v_id))->>'ok' = 'true' and public.sq_view()->'ads'->0->>'price' = '1500000', 'يظهر بعد الموافقة بسعره');
  perform public.sq_report(v_id);
  insert into souq.reports values (v_id, 'b'), (v_id, 'c');
  perform public.sq_report(v_id);
  perform tt.ok(jsonb_array_length(public.sq_view()->'ads') = 0, 'ثلاثة بلاغات تخفيه');
  perform public.souq_admin('show', jsonb_build_object('id', v_id));
  perform public.sq_done(tok, 'done');
  perform tt.ok(jsonb_array_length(public.sq_view()->'ads') = 0, '«تم» يخفيه');
  perform public.sq_done(tok, 'renew');
  perform tt.ok(jsonb_array_length(public.sq_view()->'ads') = 1, 'التجديد يعيده');
  update souq.ads set until = souq.today() - 1 where id = v_id;
  perform tt.ok(jsonb_array_length(public.sq_view()->'ads') = 0, 'المنتهي لا يظهر');
  r := public.sq_post(base || '{"deal":"free"}');
  perform tt.ok((select price is null from souq.ads where id = (r->>'id')::bigint), 'المجاني بلا سعر');
  for i in 1..4 loop perform public.sq_post(base); end loop;
  perform tt.err(public.sq_post(base), 'many', 'خمسة إعلانات لكل رقم');
  perform tt.ok(public.souq_add('{"kind":"want","title":"بيت","phone":"0944222222"}')->>'ok' = 'true' and jsonb_array_length(public.sq_view()->'ads') = 1, 'إضافة الإدارة تُنشر فوراً');
  perform tt.ok(public.souq_add('{"kind":"lost","deal":"lost","title":"طوق ذهب","phone":"0944333333"}')->>'ok' = 'true', 'مفقود');
  perform tt.err(public.souq_add('{"kind":"offer","deal":"found","title":"خطأ","phone":"0944333333"}'), 'bad', 'موجود ليس من المعروض');
  select id into v_id from souq.ads where status = 'live' limit 1;
  perform tt.ok(public.sq_pic_put(jsonb_build_object('id', v_id, 'n', 0, 'pic', 'data:image/jpeg;base64,AAAA'))->>'ok' = 'true', 'صورة من الإدارة');
  perform tt.ok(public.sq_pic(v_id, 0)->>'pic' = 'data:image/jpeg;base64,AAAA', 'قراءة الصورة');
  perform tt.err(public.sq_pic_put(jsonb_build_object('id', v_id, 'n', 1, 'pic', 'javascript:x')), 'bad', 'ليست صورة');
  select id into v_id from souq.ads where kind = 'want' limit 1;
  perform tt.err(public.sq_pic_put(jsonb_build_object('id', v_id, 'n', 1, 'pic', 'data:image/jpeg;base64,AAAA')), 'bad', 'المطلوب صورة واحدة');
  select id into v_id from souq.ads where status = 'wait' limit 1;
  perform public.souq_admin('ban', jsonb_build_object('id', v_id));
  perform tt.err(public.sq_post(base), 'banned', 'المحظور لا يعلن');
  perform public.souq_admin('power', '{"on":false}');
  perform tt.err(public.sq_view(), 'off', 'الإيقاف');
  perform tt.ok((select value->>'on' = 'false' from public.settings where key = 'prog_souq'), 'زره يختفي');
end $$;
\echo ALL SOUQ TESTS PASSED
rollback;
