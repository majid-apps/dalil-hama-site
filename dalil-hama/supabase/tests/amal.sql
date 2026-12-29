-- اختبار «وظائف وأعمال» (0093) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL AMAL TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000ab', 'am@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000ab', 'am@test', 'owner');
insert into public.areas (name) values ('حي تجربة أ') on conflict do nothing;
do $$
declare base jsonb; r jsonb; tok text; v_id bigint;
  adm text := '{"sub":"00000000-0000-0000-0000-0000000000ab","role":"authenticated"}';
begin
  base := jsonb_build_object('kind', 'need', 'job', 'day', 'title', 'عامل تحميل', 'area', 'حي تجربة أ', 'phone', '0944111111', 'adult', true);
  perform tt.err(public.am_post(base || '{"phone":"123"}'), 'mobile', 'رقم ناقص');
  perform tt.err(public.am_post(base || '{"area":"لا مكان"}'), 'area', 'حي غير معروف');
  perform tt.err(public.am_post(base - 'adult'), 'adult', 'بلا إقرار العمر');
  perform tt.err(public.am_post(base || '{"kind":"x"}'), 'bad', 'نوع خاطئ');
  r := public.am_post(base); tok := r->>'token'; v_id := (r->>'id')::bigint;
  perform tt.ok(r->>'ok' = 'true' and jsonb_array_length(public.am_view()->'ads') = 0, 'لا يظهر قبل الموافقة');
  perform tt.err(public.am_done(tok, 'renew'), 'not_found', 'لا يُنشر بالتجديد قبل الموافقة');
  begin perform public.amal_admin('list'); raise exception 'FAIL: الإدارة مفتوحة'; exception when insufficient_privilege then null; end;
  perform set_config('request.jwt.claims', adm, true);
  perform tt.ok(public.amal_admin('ok', jsonb_build_object('id', v_id))->>'ok' = 'true' and jsonb_array_length(public.am_view()->'ads') = 1, 'يظهر بعد الموافقة');
  perform public.am_report(v_id);
  insert into amal.reports values (v_id, 'b'), (v_id, 'c');
  perform public.am_report(v_id);
  perform tt.ok(jsonb_array_length(public.am_view()->'ads') = 0, 'ثلاثة بلاغات تخفيه');
  perform public.amal_admin('show', jsonb_build_object('id', v_id));
  perform public.am_done(tok, 'done');
  perform tt.ok(jsonb_array_length(public.am_view()->'ads') = 0, '«تم» يخفيه');
  perform public.am_done(tok, 'renew');
  perform tt.ok(jsonb_array_length(public.am_view()->'ads') = 1, 'التجديد يعيده');
  update amal.ads set until = amal.today() - 1 where id = v_id;
  perform tt.ok(jsonb_array_length(public.am_view()->'ads') = 0, 'المنتهي لا يظهر');
  perform public.am_post(base); perform public.am_post(base); perform public.am_post(base);
  perform tt.err(public.am_post(base), 'many', 'ثلاثة إعلانات لكل رقم');
  select id into v_id from amal.ads where status = 'wait' limit 1;
  perform public.amal_admin('ban', jsonb_build_object('id', v_id));
  perform tt.err(public.am_post(base), 'banned', 'المحظور لا يعلن');
  perform public.amal_admin('power', '{"on":false}');
  perform tt.err(public.am_view(), 'off', 'الإيقاف');
  perform tt.ok((select value->>'on' = 'false' from public.settings where key = 'prog_amal'), 'زره يختفي');
end $$;
\echo ALL AMAL TESTS PASSED
rollback;
