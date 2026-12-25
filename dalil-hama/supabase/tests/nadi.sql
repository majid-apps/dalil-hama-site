-- اختبار «اشترك بالنادي» (0059) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL NADI TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.err(r jsonb, e text, what text) returns void language sql as $$ select tt.ok(r->>'ok' = 'false' and r->>'error' = e, what || ' (' || coalesce(r->>'error', 'بلا خطأ') || ')') $$;
delete from private.rate_hits;
delete from nadi.desks;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000dd', 'nd@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000dd', 'nd@test', 'owner');
insert into public.categories (id, name, icon) values (43, 'نوادٍ', '🏋'), (10, 'بقاليات', '🛒') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; a jsonb; ta text; ka text; r jsonb; s jsonb; other jsonb; t date := nadi.today(); c1 text := 'code000000000000000001'; c2 text := 'code000000000000000002'; i1 int; i2 int;
  set1 jsonb := '{"phone":"0944000001","plans":[{"n":" شهري ","d":30,"p":50000,"v":""},{"n":"12 حصة","d":45,"p":null,"v":12}],"hours":"السبت والاثنين","note":"","paused":false}';
begin
  select jsonb_object_agg(key, value) into other from public.settings where key <> 'prog_nadi';
  insert into public.listings (name, category_id, phones, status, address) values ('نادي تجربة', 43, '{0944000001}', 'approved', 'الشريعة') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('بقالية', 10, '{0944000002}', 'approved') returning id into l2;
  perform tt.err(public.nd_ask(l2), 'gone', 'بقالية ليست منه');
  a := public.nd_ask(l1, null, '0944000001', true); ta := a->>'token'; ka := a->>'key';
  perform tt.ok(a->>'status' = 'sent' and a->'plans' = '[]'::jsonb and a->'subs' = '[]'::jsonb, 'طلب بانتظار الإدارة');
  a := public.nd_set(ta, set1); perform tt.ok(a->'plans'->0->>'n' = 'شهري' and a->'plans'->0->>'v' = '0' and a->'plans'->1->'p' = 'null'::jsonb and a->>'hours' = 'السبت والاثنين', 'الاشتراكات والمواعيد');
  perform tt.err(public.nd_set(ta, set1 || '{"plans":[{"n":"x","d":30}]}'), 'plans', 'اسم قصير'); perform tt.err(public.nd_set(ta, set1 || '{"plans":[{"n":"شهري","d":0}]}'), 'plans', 'أيام صفر');
  perform tt.err(public.nd_set(ta, set1 || '{"plans":{}}'), 'plans', 'ليست قائمة'); perform tt.err(public.nd_set(ta, set1 || '{"plans":[{"n":"شهري","d":"x"}]}'), 'bad', 'أيام نص');
  perform tt.err(public.nd_set(ta, set1 || '{"phone":"013"}'), 'mobile', 'رقم خاطئ');
  perform tt.ok(public.nd_view(ka)->>'live' = 'false', 'معاينة قبل الموافقة');
  r := public.nd_add(ta, jsonb_build_object('code', c1, 'plan', 'شهري', 'd0', t, 'days', 30, 'visits', 0, 'due', 0)); s := r->'sub'; i1 := (s->>'id')::int;
  perform tt.ok(s->>'left' = '30' and (s->>'d1')::date = t + 29 and (s->>'no')::int between 1000 and 99999, 'مشترك جديد قبل الموافقة');
  perform tt.ok(public.nd_add(ta, jsonb_build_object('code', c1, 'plan', 'شهري', 'd0', t, 'days', 30))->'sub'->>'id' = i1::text and (select count(*) from nadi.subs) = 1, 'إعادة الإرسال لا تكرره');
  perform tt.ok(not exists (select 1 from nadi.subs x where to_jsonb(x)::text like '%' || c1 || '%'), 'رمز البطاقة مجزّأ');
  perform tt.err(public.nd_add(ta, jsonb_build_object('code', 'x', 'plan', 'شهري', 'd0', t, 'days', 30)), 'bad', 'رمز قصير');
  perform tt.err(public.nd_add(ta, jsonb_build_object('code', c2, 'plan', 'شهري', 'd0', t + 400, 'days', 30)), 'day', 'تاريخ بعيد');
  perform tt.err(public.nd_add(ta, jsonb_build_object('code', c2, 'plan', 'شهري', 'd0', t, 'days', 0)), 'bad', 'مدة صفر');
  s := public.nd_add(ta, jsonb_build_object('code', c2, 'plan', '12 حصة', 'd0', t - 40, 'days', 30, 'visits', 12, 'due', 5000))->'sub'; i2 := (s->>'id')::int;
  begin perform public.nadi_admin('list'); raise exception 'FAIL: الزائر دخل الإدارة'; exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000dd","role":"authenticated"}', true);
  r := public.nadi_admin('list')->'asks'->0; perform public.nadi_admin('decide', jsonb_build_object('id', r->'id', 'card', l1, 'ok', true));
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_nadi') = jsonb_build_object(l1::text, ka), 'الزر على بطاقته');
  r := public.nd_view(ka); perform tt.ok(r->>'name' = 'نادي تجربة' and jsonb_array_length(r->'plans') = 2 and not r ? 'subs', 'الصفحة العامة بلا مشتركين');
  r := public.nd_sub(c1); perform tt.ok(r->>'club' = 'نادي تجربة' and r->>'left' = '30' and r->>'key' = ka, 'بطاقة المشترك'); perform tt.err(public.nd_sub('code999999999999999999'), 'gone', 'رمز غير موجود');
  -- الدخول
  perform tt.ok(public.nd_do(ta, i1, 'in')->'sub'->>'used' = '1', 'دخل'); perform tt.err(public.nd_do(ta, i1, 'in'), 'again', 'مرتين في اليوم');
  perform tt.ok(public.nd_do(ta, i1, 'in', '{"force":true}')->'sub'->>'used' = '2', 'إلا بتأكيده'); perform tt.ok(public.nd_do(ta, i1, 'out')->'sub'->>'used' = '1', 'إلغاء الدخول');
  perform tt.err(public.nd_do(ta, i2, 'in'), 'ended', 'المنتهي لا يدخل');
  -- التجديد
  s := public.nd_do(ta, i1, 'renew', jsonb_build_object('was', t + 29, 'plan', 'شهري', 'days', 30, 'visits', 0, 'due', 0))->'sub';
  perform tt.ok((s->>'d1')::date = t + 59 and (s->>'left')::int = 60, 'الجاري يُمدَّد');
  r := public.nd_do(ta, i1, 'renew', jsonb_build_object('was', t + 29, 'plan', 'شهري', 'days', 30, 'visits', 0, 'due', 0));
  perform tt.ok(r->>'error' = 'changed' and (select d1 from nadi.subs where id = i1) = t + 59, 'الإعادة بعد انقطاع لا تجدد مرتين');
  s := public.nd_do(ta, i2, 'renew', jsonb_build_object('was', t - 11, 'plan', '12 حصة', 'days', 45, 'visits', 12, 'due', 0))->'sub';
  perform tt.ok((s->>'d0')::date = t and (s->>'d1')::date = t + 44 and s->>'used' = '0' and s->>'visits' = '12', 'المنتهي يبدأ من اليوم');
  update nadi.subs set used = 12, last_in = null where id = i2; perform tt.err(public.nd_do(ta, i2, 'in'), 'used', 'انتهت الزيارات');
  -- الإيقاف المؤقت
  update nadi.subs set d0 = t - 10, d1 = t + 9, frozen = null where id = i1;
  perform public.nd_do(ta, i1, 'ice'); update nadi.subs set frozen = t - 5 where id = i1;
  perform tt.ok((select (nadi.face(x)->>'left')::int from nadi.subs x where id = i1) = 15, 'الموقوف لا ينقص'); perform tt.err(public.nd_do(ta, i1, 'in'), 'frozen', 'ولا يدخل');
  s := public.nd_do(ta, i1, 'melt')->'sub'; perform tt.ok((s->>'d1')::date = t + 14 and s->'frozen' = 'null'::jsonb and s->>'left' = '15', 'إلغاء الإيقاف يمدّ المدة');
  perform tt.ok(public.nd_do(ta, i1, 'melt')->'sub'->>'d1' = (t + 14)::text, 'مرتين لا تمدّ ثانية');
  perform tt.ok(public.nd_do(ta, i1, 'due', '{"due":7000}')->'sub'->>'due' = '7000', 'الباقي'); perform tt.err(public.nd_do(ta, i1, 'due', '{"due":-1}'), 'bad', 'باقٍ سالب');
  perform tt.err(public.nd_do(ta, i1, 'link', jsonb_build_object('code', c2)), 'bad', 'رمز مستعمل');
  perform public.nd_do(ta, i1, 'link', '{"code":"code000000000000000003"}'); perform tt.err(public.nd_sub(c1), 'gone', 'رابط البطاقة القديم توقف');
  perform tt.err(public.nd_do(ta, i1, 'x'), 'bad', 'فعل غير معروف');
  perform tt.ok(public.nd_do(ta, i2, 'del')->>'gone' = i2::text and public.nd_do(ta, i2, 'del')->>'ok' = 'true', 'الحذف، وإعادته بلا خطأ'); perform tt.err(public.nd_do(ta, i2, 'in'), 'no_sub', 'المحذوف');
  update nadi.config set max_subs = 1; perform tt.err(public.nd_add(ta, jsonb_build_object('code', c2, 'plan', 'شهري', 'd0', t, 'days', 30)), 'many', 'حد المشتركين'); update nadi.config set max_subs = 3000;
  perform public.nd_set(ta, set1 || '{"paused":true}'); perform tt.ok((select value->'keys' from public.settings where key = 'prog_nadi') = '{}'::jsonb and public.nd_sub('code000000000000000003')->>'ok' = 'true' and public.nd_sub('code000000000000000003')->'key' = 'null'::jsonb, 'الإيقاف يخفي الزر وتبقى البطاقة');
  perform public.nadi_admin('power', '{"on":false}'); perform tt.err(public.nd_view(ka), 'off', 'الإيقاف العام'); perform tt.err(public.nd_me(ta), 'off', 'واللوحة');
  perform public.nadi_admin('power', '{"on":true}'); perform public.nd_delete(ta);
  perform tt.ok(not exists (select 1 from nadi.subs), 'حذف الزر يحذف المشتركين');
  perform tt.ok((select jsonb_object_agg(key, value) from public.settings where key <> 'prog_nadi') is not distinct from other, 'لم يمسّ إعداداً غير إعداده');
end $$;
select tt.ok(not has_schema_privilege('anon', 'nadi', 'usage') and not has_schema_privilege('authenticated', 'nadi', 'usage'), 'الزائر لا يصل إلى الجداول');
\echo ALL NADI TESTS PASSED
rollback;
