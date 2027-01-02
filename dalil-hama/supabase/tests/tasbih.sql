-- اختبار migration 0024 (المسبحة، مع تعديل 0025 للاستيراد) على قاعدة تجريبية محلية فقط، لا على السيرفر.
-- كل شيء داخل معاملة تُلغى في آخره (rollback)، ويطبع «ALL TASBIH TESTS PASSED» إن نجح.
-- التشغيل (بعد تطبيق الـmigrations كلها على قاعدة dh_test):
--   runuser -u postgres -- psql -X -q -d dh_test -f - < dalil-hama/supabase/tests/tasbih.sql
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
-- يبدأ من مسبحة فارغة (داخل المعاملة، فلا يمسّ ما في القاعدة)
truncate tasbih.names, tasbih.weeks, tasbih.totals, tasbih.ops, tasbih.hits, tasbih.fb_base, tasbih.similar_ok, tasbih.renamed,
         tasbih.fb_mirror, tasbih.fb_inflight, tasbih.pins;
update tasbih.counter set n = 0;
update tasbih.settings set v = case k when 'manual_week' then 99999 when 'op_max' then 20000 when 'taps_day' then 200000 else v end;
create schema tt;
create function tt.ok(c boolean, m text) returns void language plpgsql as $$
begin
  if c is not true then raise exception 'FAIL: %', m; end if;
  raise notice 'ok: %', m;
end $$;
create function tt.denied(q text) returns boolean language plpgsql as $$
begin
  execute q;
  return false;
exception when insufficient_privilege then return true;
end $$;
grant usage on schema tt to anon, authenticated;
grant execute on all functions in schema tt to anon, authenticated;
create table tt.v (k text primary key, j jsonb);
grant all on tt.v to anon, authenticated;
create view tt.weeks as select * from tasbih.weeks;
create view tt.totals as select * from tasbih.totals;
create view tt.names as select * from tasbih.names;
create view tt.counter as select * from tasbih.counter;
create view tt.similar_ok as select * from tasbih.similar_ok;
create view tt.renamed as select * from tasbih.renamed;
create function tt.dh(p text) returns text language sql security definer as $$ select tasbih.device_hash(p) $$;
grant select on all tables in schema tt to anon, authenticated;
grant execute on all functions in schema tt to anon, authenticated;

-- ───── الأسبوع ─────
select tt.ok(tasbih.week_of('2026-12-04 20:59:00+00') = '2026-11-28', 'الجمعة 23:59 دمشق في أسبوع السبت السابق');
select tt.ok(tasbih.week_of('2026-12-04 21:00:00+00') = '2026-12-05', 'منتصف ليل السبت بدمشق يبدأ أسبوعاً جديداً');
select tt.ok(tasbih.saturday('2026-12-10') = '2026-12-05', 'saturday() للخميس');
select tt.ok(tasbih.saturday('2026-12-05') = '2026-12-05', 'saturday() للسبت نفسه');
select tt.ok(tasbih.fb_week_key('2026-01-03') = 'week_1_2026', 'أول سبت في السنة = الأسبوع 1');
select tt.ok(tasbih.fb_week_key('2027-01-02') = 'week_1_2027', 'سبت 2/1/2027');

-- ───── تنظيف الاسم والجهاز ─────
select tt.ok(tasbih.clean_name(E'  أحمد\u200B\u200F\uFEFF  ') = 'أحمد', 'clean_name يحذف المحارف الخفية والمسافات');
select tt.ok(tasbih.clean_name('a.b#c$d[e]f/g<h>"i''j`k&l') = 'a_b_c_d_e_f_g_h__i_j_k_l', 'clean_name يستبدل رموز المفاتيح وHTML');
select tt.ok(tasbih.clean_name(E'\u200B ') is null, 'clean_name الفارغ = null');
select tt.ok(tasbih.clean_name(E'a\tb') = 'ab', 'clean_name يحذف محارف التحكم');
select tt.ok(tasbih.device_hash('dev_abc123') ~ '^[0-9a-f]{64}$', 'device_hash = sha256');
select tt.ok(tasbih.device_hash('x') is null and tasbih.device_hash('a b c d e f') is null and tasbih.device_hash(null) is null, 'device_hash يرفض المعرّف غير الصالح');

-- ───── الزائر (anon) ─────
set role anon;
select tt.ok(tt.denied('select 1 from tasbih.names'), 'anon لا يقرأ جداول المسبحة');
select tt.ok(tt.denied('select tasbih.week_of()'), 'anon لا يستدعي دوال المخطط');
select tt.ok(tt.denied('select public.admin_tasbih_overview(null)'), 'anon لا يستدعي دوال الإدارة');
select tt.ok(tt.denied('select public.admin_tasbih_import(''{}'')'), 'anon لا يستورد');
select tt.ok(tt.denied('select public.admin_tasbih_export()'), 'anon لا يصدّر');

insert into tt.v select 'r0', public.tasbih_sync();
select tt.ok(extract(isodow from (j #>> '{week,start}')::date) = 6, 'الأسبوع يبدأ السبت') from tt.v where k = 'r0';
select tt.ok((j #>> '{week,end}')::date = (j #>> '{week,start}')::date + 6, 'وينتهي الجمعة') from tt.v where k = 'r0';
select tt.ok(j -> 'me' = 'null'::jsonb and j -> 'board' = 'null'::jsonb and j -> 'claim' = 'false'::jsonb and (j ->> 'total')::bigint = 0, 'نداء فارغ') from tt.v where k = 'r0';
select tt.ok(abs((j ->> 'now')::bigint - floor(extract(epoch from clock_timestamp()) * 1000)) < 60000, 'now بالملي ثانية') from tt.v where k = 'r0';

select tt.ok(public.tasbih_claim('dev_aaaaaa1', 'أحمد') = '{"ok": true, "name": "أحمد", "mosque": "awf"}', 'تسجيل اسم جديد');
select tt.ok(public.tasbih_sync() -> 'active' = '[]', 'التسجيل وحده لا يجعل الاسم نشطاً');
select tt.ok(public.tasbih_claim('dev_aaaaaa1', E'أحمد\u200B') = '{"ok": true, "name": "أحمد", "mosque": "awf"}', 'الجهاز نفسه يعيد تسجيله (ولو بمحرف خفي)');
select tt.ok(public.tasbih_claim('dev_bbbbbb2', 'أحمد') ->> 'error' = 'taken', 'جهاز آخر: الاسم محجوز');
select tt.ok(public.tasbih_claim('x', 'خالد') ->> 'error' = 'device', 'جهاز غير صالح');
select tt.ok(public.tasbih_claim('dev_bbbbbb2', ' ') ->> 'error' = 'name', 'اسم فارغ');
select tt.ok(public.tasbih_claim('dev_bbbbbb2', repeat('ا', 31)) ->> 'error' = 'name', 'اسم أطول من 30');

-- اسم غير مسجل مع عمليات: يطلب التسجيل ولا يحسب شيئاً
insert into tt.v select 'r1', public.tasbih_sync('dev_cccccc3', 'سعيد', '[{"id":"s1","n":5}]');
select tt.ok(j -> 'claim' = 'true'::jsonb and j -> 'done' = '[]'::jsonb and (j ->> 'total')::bigint = 0, 'claim:true قبل التسجيل') from tt.v where k = 'r1';

-- العمليات وتكرارها
insert into tt.v select 'r2', public.tasbih_sync('dev_aaaaaa1', 'أحمد', '[{"id":"a1","n":10},{"id":"a2","n":5,"m":1}]', true);
select tt.ok(j -> 'done' = '["a1","a2"]' and j -> 'bad' = '[]', 'حُسبت العمليتان') from tt.v where k = 'r2';
select tt.ok(j -> 'me' @> '{"name":"أحمد","own":true,"week":15,"manual":5,"all":15}' and (j ->> 'total')::bigint = 15, 'الرصيد بعد العمليات') from tt.v where k = 'r2';
select tt.ok(j -> 'board' = '[["أحمد",15]]', 'قائمة الأوائل') from tt.v where k = 'r2';
select tt.ok(j -> 'active' = '[]', 'active لا يذكر صاحب الطلب') from tt.v where k = 'r2';
select tt.ok(public.tasbih_sync('dev_cccccc3', 'سعيد') -> 'active' = '["أحمد"]', 'active: من حُسبت له عملية الآن');
select tt.ok(public.tasbih_sync() -> 'active' = '["أحمد"]', 'active للزائر بلا اسم');
insert into tt.v select 'r3', public.tasbih_sync('dev_aaaaaa1', 'أحمد', '[{"id":"a1","n":10},{"id":"a2","n":5,"m":1}]');
select tt.ok(j -> 'done' = '["a1","a2"]' and (j ->> 'total')::bigint = 15 and (j #>> '{me,week}')::int = 15 and j -> 'board' = 'null', 'إعادة الإرسال لا تكرر الحساب') from tt.v where k = 'r3';

-- جهاز آخر يكتب باسم محجوز
insert into tt.v select 'r4', public.tasbih_sync('dev_bbbbbb2', 'أحمد', '[{"id":"b1","n":7},{"id":"b2","n":1}]');
select tt.ok(j -> 'bad' = '[{"id":"b1","why":"owner"},{"id":"b2","why":"owner"}]' and j #> '{me,own}' = 'false' and (j ->> 'total')::bigint = 15, 'المالك فقط يكتب') from tt.v where k = 'r4';

-- غير صالحة
insert into tt.v select 'r5', public.tasbih_sync('dev_aaaaaa1', 'أحمد', '[{"id":"i1","n":-1},{"id":"i2","n":"abc"},{"n":3},{"id":"i3","n":0},{"id":"i4","n":1.5}]');
select tt.ok(jsonb_array_length(j -> 'bad') = 5 and not exists (select 1 from jsonb_array_elements(j -> 'bad') e where e ->> 'why' <> 'invalid') and (j ->> 'total')::bigint = 15, 'العمليات غير الصالحة تُرفض') from tt.v where k = 'r5';
select tt.ok((public.tasbih_sync('dev_aaaaaa1', 'أحمد', '{"id":"x"}') ->> 'total')::bigint = 15, 'p_ops ليست مصفوفة: لا خطأ');

-- الحد اليدوي الأسبوعي (99999)
insert into tt.v select 'r6', public.tasbih_sync('dev_aaaaaa1', 'أحمد', '[{"id":"m1","n":99995,"m":1}]');
select tt.ok(j -> 'bad' = '[{"id":"m1","why":"limit","left":99994}]', 'تجاوز الحد اليدوي مع المتبقي') from tt.v where k = 'r6';
insert into tt.v select 'r7', public.tasbih_sync('dev_aaaaaa1', 'أحمد', '[{"id":"m2","n":99994,"m":true},{"id":"m3","n":1,"m":1}]');
select tt.ok(j -> 'done' = '["m2"]' and j -> 'bad' = '[{"id":"m3","why":"limit","left":0}]' and (j #>> '{me,manual}')::bigint = 99999, 'الحد اليدوي بالضبط') from tt.v where k = 'r7';

-- أكبر عملية وحد اليوم
insert into tt.v select 'r8', public.tasbih_sync('dev_aaaaaa1', 'أحمد', '[{"id":"t0","n":20001}]');
select tt.ok(j -> 'bad' = '[{"id":"t0","why":"limit"}]', 'op_max') from tt.v where k = 'r8';
insert into tt.v select 'r9', public.tasbih_sync('dev_aaaaaa1', 'أحمد',
  (select jsonb_agg(jsonb_build_object('id', 'd' || i, 'n', 20000)) from generate_series(1, 10) i));
select tt.ok(jsonb_array_length(j -> 'done') = 9 and j -> 'bad' = '[{"id":"d10","why":"limit"}]', 'حد الضغطات اليومي 200000') from tt.v where k = 'r9';
select tt.ok((public.tasbih_sync('dev_aaaaaa1', 'أحمد', '[{"id":"d11","n":5,"m":1}]') -> 'done') = '["d11"]', 'اليدوي لا يدخل في حد الضغطات')
  where false;   -- (اليدوي بلغ حده أعلاه؛ يُفحص بعد تغيير الحد من الإدارة)

-- 300 عملية على الأكثر في النداء
select public.tasbih_claim('dev_dddddd4', 'كثير');
insert into tt.v select 'r10', public.tasbih_sync('dev_dddddd4', 'كثير',
  (select jsonb_agg(jsonb_build_object('id', 'k' || i, 'n', 1)) from generate_series(1, 305) i));
select tt.ok(jsonb_array_length(j -> 'done') = 300 and (j #>> '{me,week}')::int = 300, '300 عملية في النداء الواحد') from tt.v where k = 'r10';

-- ترتيب الأوائل
select public.tasbih_claim('dev_cccccc3', 'سعيد');
insert into tt.v select 'r11', public.tasbih_sync('dev_cccccc3', 'سعيد', '[{"id":"s1","n":5},{"id":"s2","n":295}]', true);
select tt.ok(j -> 'board' -> 0 ->> 0 = 'أحمد' and j -> 'board' -> 1 = '["سعيد",300]' and j -> 'board' -> 2 = '["كثير",300]', 'الأوائل بالعدد ثم الاسم') from tt.v where k = 'r11';
reset role;
select tt.ok((select n from tasbih.counter) = 15 + 99994 + 180000 + 300 + 300, 'العدّاد العام = مجموع المقبول');
select tt.ok((select taps_today from tasbih.totals where name = 'أحمد') = 180010, 'عدّاد ضغطات اليوم');

-- ───── مستخدم مسجّل غير مدير ─────
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'a@x'), ('22222222-2222-2222-2222-222222222222', 'b@x');
insert into public.admins (user_id, email, role) values ('11111111-1111-1111-1111-111111111111', 'a@x', 'owner');
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
set role authenticated;
select tt.ok(not tt.denied('select 1') , 'جاهز');
do $$ begin perform public.admin_tasbih_overview(null); raise exception 'FAIL: غير المدير دخل'; exception when insufficient_privilege then raise notice 'ok: غير المدير ممنوع'; end $$;
select tt.ok(tt.denied('select 1 from tasbih.names'), 'authenticated لا يقرأ الجداول');
reset role;

-- ───── المدير ─────
create temp table fb as select tasbih.fb_week_key(tasbih.week_of()) as wk, tasbih.fb_week_key(tasbih.week_of() + 7) as wk2;
grant select on fb to authenticated;
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
set role authenticated;
insert into tt.v select 'o1', public.admin_tasbih_overview(null);
select tt.ok(jsonb_array_length(j -> 'names') = 3 and j -> 'names' -> 0 ->> 'name' = 'أحمد' and (j -> 'names' -> 0 -> 'bound')::boolean
             and (j -> 'names' -> 0 ->> 'week_manual')::bigint = 99999 and j -> 'week' = j -> 'current'
             and jsonb_array_length(j -> 'weeks') = 1 and (j -> 'weeks' -> 0 ->> 'people')::int = 3
             and j -> 'settings' = '{"op_max": 20000, "taps_day": 200000, "manual_week": 99999}', 'نظرة عامة') from tt.v where k = 'o1';
select tt.ok((public.admin_tasbih_overview('2020-01-01') #>> '{week,start}') = '2019-12-28', 'نظرة على أسبوع قديم (السبت)');

select public.admin_tasbih_adjust('سعيد', 100);
select tt.ok((select n from tt.weeks where name = 'سعيد') = 400 and (select n from tt.totals where name = 'سعيد') = 400, 'إضافة من الإدارة');
select public.admin_tasbih_adjust('أحمد', -300000, true, false, false);
select tt.ok((select n from tt.weeks where name = 'أحمد') = 0 and (select manual from tt.weeks where name = 'أحمد') = 0
             and (select n from tt.totals where name = 'أحمد') = 280009, 'الخصم لا ينزل تحت الصفر، وعلى الأسبوع وحده');
do $$ begin perform public.admin_tasbih_adjust('مجهول', 5); raise exception 'FAIL'; exception when raise_exception then raise notice 'ok: اسم غير موجود'; end $$;

select public.admin_tasbih_setting('manual_week', 500000);
select tt.ok((public.tasbih_sync('dev_aaaaaa1', 'أحمد', '[{"id":"d11","n":5,"m":1}]') -> 'done') = '["d11"]', 'اليدوي لا يدخل في حد الضغطات');
do $$ begin perform public.admin_tasbih_setting('manual_week', 0); raise exception 'FAIL'; exception when raise_exception then raise notice 'ok: قيمة صفر مرفوضة'; end $$;
do $$ begin perform public.admin_tasbih_setting('wat', 5); raise exception 'FAIL'; exception when raise_exception then raise notice 'ok: إعداد مجهول'; end $$;

select public.admin_tasbih_set_total(1000000);
select tt.ok((select n from tt.counter) = 1000000, 'تعيين العدّاد العام');

select tt.ok(public.admin_tasbih_rename('سعيد', 'سعيد أحمد') @> '{"merged":false}', 'إعادة تسمية');
select tt.ok((select n from tt.weeks where name = 'سعيد أحمد') = 400 and not exists (select 1 from tt.names where name = 'سعيد'), 'الأرصدة تتبع الاسم');
select tt.ok(public.admin_tasbih_rename('كثير', 'سعيد أحمد') @> '{"merged":true}', 'ضمّ اسم إلى موجود');
select tt.ok((select n from tt.weeks where name = 'سعيد أحمد') = 700 and (select n from tt.totals where name = 'سعيد أحمد') = 700
             and not exists (select 1 from tt.names where name = 'كثير'), 'الضم يجمع الأرصدة ويحذف القديم');

-- ───── التحويل: جوال الاسم القديم يكمل على الجديد ولا يعيد إنشاء القديم ─────
select tt.ok((select jsonb_object_agg(old, new) from tt.renamed) = '{"سعيد": "سعيد أحمد", "كثير": "سعيد أحمد"}', 'تحويلان: إعادة التسمية والضم');
insert into tt.v select 'rn1', public.tasbih_sync('dev_cccccc3', 'سعيد', '[{"id":"rn1","n":4}]');
select tt.ok(j -> 'renamed' = 'true' and j -> 'me' @> '{"name":"سعيد أحمد","own":true,"week":704}' and j -> 'done' = '["rn1"]' and j -> 'claim' = 'false', 'جوال الاسم القديم يكتب في الجديد') from tt.v where k = 'rn1';
select tt.ok(not exists (select 1 from tt.names where name = 'سعيد'), 'ولا يعيد إنشاء القديم');
insert into tt.v select 'rn2', public.tasbih_sync('dev_dddddd4', 'كثير', '[{"id":"rn2","n":1}]');
select tt.ok(j -> 'renamed' = 'true' and j #> '{me,own}' = 'false' and j -> 'bad' = '[{"id":"rn2","why":"owner"}]', 'المضموم من جوال آخر: الاسم لجهاز الهدف') from tt.v where k = 'rn2';
select tt.ok(public.tasbih_claim('dev_cccccc3', 'كثير') = '{"ok": true, "name": "سعيد أحمد", "mosque": "awf"}', 'تسجيل اسم محوَّل يعطي الجديد');
select tt.ok(public.tasbih_claim('dev_dddddd4', 'كثير') ->> 'error' = 'taken' and not exists (select 1 from tt.names where name = 'كثير'), 'ولا يُنشئ القديم لجهاز آخر');
select tt.ok(public.tasbih_sync('dev_bbbbbb2', 'أحمد') -> 'renamed' = 'false', 'الاسم العادي: renamed=false');
select tt.ok(public.admin_tasbih_rename('سعيد أحمد', 'سعيد') @> '{"merged":false}', 'رجوع إلى الاسم القديم');
select tt.ok((select jsonb_object_agg(old, new) from tt.renamed) = '{"كثير": "سعيد", "سعيد أحمد": "سعيد"}', 'التحويلات تتبع الاسم، ولا تحويل لاسم موجود');
select tt.ok(public.tasbih_sync('dev_cccccc3', 'سعيد أحمد') -> 'me' @> '{"name":"سعيد","own":true}', 'والجوال على الاسم الأحدث يتحول');
select public.admin_tasbih_rename('سعيد', 'سعيد أحمد');

select public.admin_tasbih_release('أحمد');
reset role;
select tt.ok(public.tasbih_claim('dev_bbbbbb2', 'أحمد') = '{"ok": true, "name": "أحمد", "mosque": "awf"}', 'بعد التحرير يأخذه الجهاز الجديد');
select tt.ok(public.tasbih_sync('dev_aaaaaa1', 'أحمد') #> '{me,own}' = 'false', 'والجهاز القديم لم يعد مالكاً');
set role authenticated;

select public.admin_tasbih_similar_ok('أحمد|احمد');
select tt.ok(public.admin_tasbih_overview() -> 'similar_ok' = '["أحمد|احمد"]', 'استثناء التشابه');
select public.admin_tasbih_similar_ok('أحمد|احمد', false);
select tt.ok(public.admin_tasbih_overview() -> 'similar_ok' = '[]', 'إلغاء الاستثناء');

select public.admin_tasbih_delete('سعيد أحمد', true);
select tt.ok((select n from tt.counter) = 1000000 - 700 and not exists (select 1 from tt.weeks where name = 'سعيد أحمد'), 'الحذف مع الخصم من العدّاد');
select tt.ok(not exists (select 1 from tt.renamed), 'حذف الاسم يحذف التحويلات إليه');

-- ───── الاستيراد من Firebase (بالفرق) ─────
insert into tt.v select 'fb1', jsonb_build_object(
  'nameOwners', jsonb_build_object('عمر', jsonb_build_object('deviceId', 'dev_ffffff9', 'lastActive', 1764800000000), 'a.b', jsonb_build_object('deviceId', 'dev_gggggg0')),
  'allTimeTotals', '{"عمر": 1000, "يوسف": 50, "a.b": 3}'::jsonb,
  'allTimeManualTotals', '{"عمر": 200}'::jsonb,
  'leaderboard', jsonb_build_object(wk, '{"عمر": 300, "يوسف": 20}'::jsonb, wk2, '{"عمر": 7}'::jsonb, 'week_1_1999', '{"عمر": 999999}'::jsonb),
  'weeklyManualAdditions', jsonb_build_object(wk, '{"عمر": 100}'::jsonb),
  'totalCount', 5000,
  'similarityExceptions', '{"x|y": true, "z|w": false}'::jsonb) from fb;
insert into tt.v select 'i1', public.admin_tasbih_import((select j from tt.v where k = 'fb1'));
select tt.ok(j @> '{"names_new":2,"all_added":1053,"week_added":327,"total_added":5000}', 'الاستيراد الأول (مفتاحا الأسبوع)') from tt.v where k = 'i1';
select tt.ok((select n from tt.totals where name = 'عمر') = 1000 and (select manual from tt.totals where name = 'عمر') = 200
             and (select n from tt.weeks where name = 'عمر') = 307 and (select manual from tt.weeks where name = 'عمر') = 100
             and exists (select 1 from tt.names where name = 'a_b' and device = tt.dh('dev_gggggg0'))
             and (select last_active from tt.names where name = 'عمر') = to_timestamp(1764800000)
             and exists (select 1 from tt.similar_ok where k = 'x|y') and not exists (select 1 from tt.similar_ok where k = 'z|w'), 'ما استُورد');
insert into tt.v select 'i2', public.admin_tasbih_import((select j from tt.v where k = 'fb1'));
select tt.ok(j @> '{"names_new":0,"all_added":0,"week_added":0,"total_added":0}', 'الاستيراد الثاني لا يكرر') from tt.v where k = 'i2';
-- بعد الاستيراد الأول (0025): allTimeTotals لا تُقرأ، والإجمالي والعدّاد من فرق الأسبوع (tasbih_fb.sql يفصّل)
insert into tt.v select 'i3', public.admin_tasbih_import(jsonb_set(jsonb_set(jsonb_set((select j from tt.v where k = 'fb1'),
  '{allTimeTotals,عمر}', '1100'), '{totalCount}', '5100'), array['leaderboard', (select wk from fb), 'عمر'], '400'));
select tt.ok(j @> '{"first":false,"all_added":100,"week_added":100,"total_added":100}', 'الاستيراد الثالث يضيف الفرق فقط') from tt.v where k = 'i3';
select public.admin_tasbih_rename('يوسف', 'يوسف أحمد');
insert into tt.v select 'i4', public.admin_tasbih_import(jsonb_set(jsonb_set(jsonb_set(jsonb_set((select j from tt.v where k = 'fb1'),
  array['leaderboard', (select wk from fb), 'عمر'], '400'), '{totalCount}', '5110'), array['leaderboard', (select wk from fb), 'يوسف'], '30'), '{nameOwners,يوسف}', '{"deviceId":"dev_jjjjjj1"}'));
select tt.ok(j @> '{"names_new":0,"all_added":10,"week_added":10,"total_added":10}', 'الاستيراد بعد التحويل') from tt.v where k = 'i4';
select tt.ok((select n from tt.totals where name = 'يوسف أحمد') = 60 and not exists (select 1 from tt.names where name = 'يوسف'), 'رصيد الاسم القديم في Firebase يذهب إلى الجديد');
reset role;
select tt.ok((select n from tt.totals where name = 'عمر') = 1100, 'الفرق أُضيف');
-- عمر مربوط بجهازه القديم: يكتب من التطبيق الجديد بالمعرّف نفسه
select tt.ok(public.tasbih_sync('dev_ffffff9', 'عمر') #> '{me,own}' = 'true', 'الاسم المستورد لجهازه');
set role authenticated;
do $$ begin perform public.admin_tasbih_import('[]'); raise exception 'FAIL'; exception when raise_exception then raise notice 'ok: ملف غير صالح'; end $$;
insert into tt.v select 'x1', public.admin_tasbih_export();
select tt.ok(jsonb_array_length(j -> 'names') = (select count(*) from tt.names) and jsonb_array_length(j -> 'weeks') = (select count(*) from tt.weeks)
             and (j ->> 'counter')::bigint = (select n from tt.counter) and j -> 'settings' ? 'manual_week'
             and j -> 'renamed' @> '[{"old":"يوسف","new":"يوسف أحمد"}]' and jsonb_array_length(j -> 'fb_base') > 0
             and j #>> '{names,0,device}' is not null and not (j ? 'ops'), 'التصدير للنسخة الكاملة') from tt.v where k = 'x1';
reset role;

-- ───── المساجد (0028): أسماء وأسابيع لكل مسجد، والعدّاد العام واحد ─────
delete from tasbih.hits;
update private.rate_limits set max_hits = 30000 where kind = 'tasbih';
update private.rate_limits set max_hits = 120 where kind = 'tasbih_claim';
select public.tasbih_claim('dev_awfm001', 'علي');
select public.tasbih_sync('dev_awfm001', 'علي', '[{"id":"a-1","n":7}]');
create temp table m0 as select (select n from tasbih.counter) as c,
  (select coalesce(sum(n), 0) from tasbih.weeks where mosque = 'awf') as awf_week;
grant select on m0 to authenticated;
-- اسم «علي» موجود في ابن عوف لجهاز dev_awfm001؛ جهاز آخر يأخذ الاسم نفسه في الزبير
select tt.ok(public.tasbih_claim('dev_zzzzzz1', 'علي', 'zub') = '{"ok": true, "name": "علي", "mosque": "zub"}', 'الاسم نفسه يسجَّل في مسجد آخر لجهاز آخر');
select tt.ok(public.tasbih_claim('dev_zzzzzz2', 'علي', 'zub') ->> 'error' = 'taken', 'وفي المسجد نفسه محجوز');
select tt.ok(public.tasbih_claim('dev_zzzzzz1', 'x', 'nope') ->> 'error' = 'mosque', 'مسجد غير معروف يُرفض');
select tt.ok(public.tasbih_sync('dev_zzzzzz1', 'علي', '[]', false, 'nope') ->> 'error' = 'mosque', 'ومثله في المزامنة');
select tt.ok(public.tasbih_claim('dev_awfm001', 'علي') ->> 'mosque' = 'awf', 'بلا p_mosque: ابن عوف (النسخ القديمة)');
select tt.ok((public.tasbih_sync('dev_zzzzzz1', 'علي', '[{"id":"z-1","n":40}]', true, 'zub') #>> '{me,week}')::bigint = 40, 'تسبيح في الزبير');
select tt.ok((public.tasbih_sync('dev_zzzzzz1', 'علي', '[{"id":"z-2","n":5}]', false, 'zub') ->> 'total')::bigint = (select c from m0) + 45,
             'العدّاد العام يجمع المسجدين');
select tt.ok((public.tasbih_sync('dev_awfm001', 'علي', '[]', false) ->> 'total')::bigint = (select c from m0) + 45, 'ابن عوف يرى العدّاد العام نفسه');
select tt.ok((select awf_week from m0) = (select coalesce(sum(n), 0) from tasbih.weeks where mosque = 'awf'), 'أسبوع ابن عوف لم يتغير بتسبيح الزبير');
select tt.ok(public.tasbih_sync('dev_zzzzzz1', 'علي', '[]', true, 'zub') -> 'board' = '[["علي", 45]]', 'قائمة الأوائل في الزبير: أهله فقط');
select tt.ok(not (public.tasbih_sync('dev_awfm001', 'علي', '[]', true) -> 'board') @> '[["علي", 45]]', 'وقائمة ابن عوف بلا أرقام الزبير');
select tt.ok((public.tasbih_sync('dev_zzzzzz1', 'علي', '[]', false, 'zub') #>> '{me,all}')::bigint = 45
             and (public.tasbih_sync('dev_awfm001', 'علي', '[]', false) #>> '{me,all}')::bigint <> 45, 'الإجمالي لكل اسم في مسجده');
select tt.ok(public.tasbih_sync('dev_awfm001', 'علي', '[{"id":"z-3","n":5}]', false, 'zub') -> 'bad' = '[{"id":"z-3","why":"owner"}]'
             or public.tasbih_sync('dev_awfm001', 'علي', '[{"id":"z-3","n":5}]', false, 'zub') ->> 'claim' = 'true', 'جهاز ابن عوف لا يكتب باسم الزبير');
insert into tasbih.names (mosque, name, last_active) values ('zub', 'نشط', now()), ('awf', 'نشط2', now());
select tt.ok(public.tasbih_sync('dev_zzzzzz1', 'علي', '[]', false, 'zub') -> 'active' @> '["نشط","نشط2"]', '«يسبّح الآن» يشمل كل المساجد (0029)');
select tt.ok(public.tasbih_sync('dev_zzzzzz1', 'علي', '[]', false, 'zub') -> 'active_m' @> '[["نشط2","جامع عبد الرحمن بن عوف"]]', 'active_m فيه اسم المسجد');
-- Firebase نسخة احتياطية لأسماء كل المساجد (بالاسم وحده) وللعدّاد العام
select tt.ok((select todo from tasbih.fb_mirror where k = 'week:' || tasbih.fb_week_key(tasbih.week_of()) || ':علي') >= 45, 'اسم الزبير يُنسخ إلى Firebase');
select tt.ok((select todo from tasbih.fb_mirror where k = 'total') >= 45, 'والعدّاد العام يصل totalCount');
-- مساجد الدليل (حملة الفجر): 'd' + رقم النشاط المنشور المصنَّف مسجداً يُنشأ عند أول طلب
reset role;
insert into public.categories (name) values ('مساجد') on conflict (name) do nothing;
insert into public.categories (name) values ('صيدليات') on conflict (name) do nothing;
insert into public.listings (id, name, category_id, status) values
  (900001, 'جامع النور', (select id from public.categories where name = 'مساجد'), 'approved'),
  (900002, 'صيدلية الشفاء', (select id from public.categories where name = 'صيدليات'), 'approved'),
  (900003, 'جامع قيد المراجعة', (select id from public.categories where name = 'مساجد'), 'pending');
select tt.ok(public.tasbih_claim('dev_dirm001', 'سارة', 'd900001') = '{"ok": true, "name": "سارة", "mosque": "d900001"}', 'مسجد من الدليل يُنشأ عند أول طلب');
select tt.ok((select name from tasbih.mosques where id = 'd900001') = 'جامع النور', 'باسمه من الدليل');
select tt.ok(public.tasbih_claim('dev_dirm001', 'سارة', 'd900002') ->> 'error' = 'mosque', 'نشاط ليس مسجداً يُرفض');
select tt.ok(public.tasbih_claim('dev_dirm001', 'سارة', 'd900003') ->> 'error' = 'mosque', 'ولا غير المنشور');
select tt.ok(public.tasbih_claim('dev_dirm001', 'سارة', 'd999999') ->> 'error' = 'mosque', 'ولا غير الموجود');
select tt.ok(public.tasbih_claim('dev_dirm001', 'سارة', 'D1; drop') ->> 'error' = 'mosque', 'ولا معرّف مشوّه');
create temp table dm as select (select n from tasbih.counter) as c0;
select public.tasbih_sync('dev_dirm001', 'سارة', '[{"id":"d-1","n":9}]', true, 'd900001');
select tt.ok((select n from tasbih.counter) = (select c0 from dm) + 9, 'تسبيحه في العدّاد العام');
select tt.ok(public.tasbih_sync('dev_dirm001', 'سارة', '[]', true, 'd900001') -> 'board' = '[["سارة", 9]]', 'تنافسه داخل مسجده');
select tt.ok(not (public.tasbih_sync('dev_zzzzzz1', 'علي', '[]', true, 'zub') -> 'board') @> '[["سارة", 9]]', 'ولا يظهر في مسجد آخر');
-- المدير
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
set role authenticated;
insert into tt.v select 'mo1', public.admin_tasbih_overview(null, 'zub');
select tt.ok(j ->> 'mosque' = 'zub' and jsonb_array_length(j -> 'names') = 2 and j -> 'names' -> 0 ->> 'name' = 'علي'
             and (j -> 'names' -> 0 ->> 'week')::bigint = 45 and jsonb_array_length(j -> 'mosques') = 4   -- ابن عوف والزبير ومسجد الدليل و«محبّو النبي»
             and (j -> 'weeks' -> 0 ->> 'sum')::bigint = 45, 'نظرة على الزبير') from tt.v where k = 'mo1';
select tt.ok((public.admin_tasbih_overview() ->> 'mosque') = 'awf' and (public.admin_tasbih_overview() -> 'names') @> '[{"name":"علي"}]'
             and not (public.admin_tasbih_overview() -> 'names') @> '[{"name":"نشط"}]', 'الافتراضي ابن عوف');
select tt.ok((public.admin_tasbih_overview(null, 'zub') -> 'mosques' -> 1 ->> 'all')::bigint = 45, 'مجموع الزبير في قائمة المساجد');
do $$ begin perform public.admin_tasbih_delete('x', false, 'nope'); raise exception 'FAIL: مسجد غير معروف قُبل'; exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok: مسجد غير معروف يرفضه المدير'; end $$;
select public.admin_tasbih_adjust('علي', 5, true, true, true, 'zub');
select tt.ok((select n from tt.totals where mosque = 'zub' and name = 'علي') = 50 and (select n from tt.totals where mosque = 'awf' and name = 'علي') is distinct from 50
             and (select n from tt.counter) = (select c from m0) + 59, 'الإضافة من الإدارة في مسجدها والعدّاد العام');
select public.admin_tasbih_rename('علي', 'علي الزبيري', 'zub');
select tt.ok(exists (select 1 from tt.names where mosque = 'zub' and name = 'علي الزبيري') and exists (select 1 from tt.names where mosque = 'awf' and name = 'علي'), 'تغيير الاسم داخل مسجده فقط');
select tt.ok(public.tasbih_sync('dev_zzzzzz1', 'علي', '[]', false, 'zub') #>> '{me,name}' = 'علي الزبيري'
             and public.tasbih_sync('dev_zzzzzz1', 'علي', '[]', false, 'zub') ->> 'renamed' = 'true', 'جوال الزبير يتبع الاسم الجديد');
select tt.ok(public.tasbih_sync('dev_awfm001', 'علي', '[]', false) ->> 'renamed' = 'false', 'ولا يتأثر اسم ابن عوف');
select public.admin_tasbih_release('علي الزبيري', 'zub');
select tt.ok((select device from tt.names where mosque = 'zub' and name = 'علي الزبيري') is null and (select device from tt.names where mosque = 'awf' and name = 'علي') is not null, 'فكّ الربط في مسجده');
do $$ begin perform public.admin_tasbih_delete('علي', false, 'zub'); raise exception 'FAIL: حذف اسماً ليس في الزبير'; exception when raise_exception then
  if sqlerrm like 'FAIL%' then raise; end if; raise notice 'ok: الحذف لا يتجاوز المسجد'; end $$;
select public.admin_tasbih_delete('علي الزبيري', true, 'zub');
select tt.ok((select n from tt.counter) = (select c from m0) + 9 and exists (select 1 from tt.names where mosque = 'awf' and name = 'علي'), 'حذف اسم الزبير بخصمه من العدّاد العام، وابن عوف سليم');
insert into tt.v select 'mo2', public.admin_tasbih_export();
select tt.ok(jsonb_array_length(j -> 'mosques') = 4 and j #>> '{names,0,mosque}' is not null, 'التصدير فيه المساجد') from tt.v where k = 'mo2';
reset role;

-- ───── حد المعدل ─────
delete from tasbih.hits;
update private.rate_limits set max_hits = 2 where kind = 'tasbih_claim';
create temp table st as select coalesce((select count from public.daily_stats where day = current_date and kind = 'rate'), 0) as c;
select public.tasbih_claim('dev_hhhhhh1', 'ح1'), public.tasbih_claim('dev_hhhhhh1', 'ح1');
select tt.ok(public.tasbih_claim('dev_hhhhhh1', 'ح1') = '{"error": "rate"}', 'الحد يرفض الطلب الثالث');
select tt.ok(public.tasbih_claim('dev_hhhhhh1', 'ح1') = '{"error": "rate"}', 'والرابع');
select tt.ok((select count from public.daily_stats where day = current_date and kind = 'rate') = (select c from st) + 1, 'يُعدّ المرفوض مرة في النافذة');
select tt.ok(public.tasbih_sync() ? 'week', 'حد المزامنة مستقل');

-- ───── توحيد أسماء المساجد ودمج المكرر (0030) ─────
select tt.ok(tasbih.std_mosque_name('مسجد النور') = 'جامع النور' and tasbih.std_mosque_name('  مسجد   النور ') = 'جامع النور'
             and tasbih.std_mosque_name('مسجدي') = 'مسجدي' and tasbih.std_mosque_name('جامع مسجد') = 'جامع مسجد', 'مسجد ← جامع في أول الاسم فقط');
insert into public.listings (id, name, category_id, status) values
  (900004, 'مسجد الزبير بن العوام', (select id from public.categories where name = 'مساجد'), 'approved'),
  (900005, 'جامع عبد الرحمن بن عوف', (select id from public.categories where name = 'مساجد'), 'approved'),
  (900006, 'مسجد الرحمة', (select id from public.categories where name = 'مساجد'), 'approved');
select tt.ok(tasbih.mosque_of('d900004') = 'zub' and tasbih.mosque_of('d900005') = 'awf', 'مسجد الدليل بالاسم نفسه يصل إلى الأصل');
select tt.ok(not exists (select 1 from tasbih.mosques where id in ('d900004', 'd900005'))
             and (select target from tasbih.mosque_alias where alias = 'd900004') = 'zub', 'ولا يُنشأ مسجد مكرر (بديل فقط)');
select tasbih.mosque_of('d900006');
select tt.ok((select name from tasbih.mosques where id = 'd900006') = 'جامع الرحمة', 'اسم جديد يُنشأ بـ«جامع»');
delete from tasbih.hits;
select tt.ok(public.tasbih_claim('dev_alias01', 'نور', 'd900004') = '{"ok": true, "name": "نور", "mosque": "zub"}', 'الطلب بمعرّف البديل يسجّل في الأصل');
insert into tasbih.mosques (id, name) values ('d900099', 'جامع الرحمه');
insert into tasbih.names (mosque, name, device) values ('d900099', 'سعد', 'devB'), ('d900099', 'هدى', 'devC'), ('d900006', 'سعد', 'devA');
insert into tasbih.weeks (week, mosque, name, n, manual) values (tasbih.week_of(), 'd900099', 'سعد', 10, 4), (tasbih.week_of(), 'd900006', 'سعد', 5, 1), (tasbih.week_of(), 'd900099', 'هدى', 7, 0);
insert into tasbih.totals (mosque, name, n, manual) values ('d900099', 'سعد', 100, 40), ('d900006', 'سعد', 50, 10), ('d900099', 'هدى', 70, 0);
select tt.ok(tasbih.mosque_by_name('جامع الرحمة') = 'd900006', 'المطابقة تتجاوز التاء المربوطة');
select tasbih.merge_mosque('d900099', 'd900006');
select tt.ok((select n from tasbih.totals where mosque = 'd900006' and name = 'سعد') = 150 and (select manual from tasbih.totals where mosque = 'd900006' and name = 'سعد') = 50
             and (select n from tasbih.weeks where mosque = 'd900006' and name = 'سعد') = 15, 'الاسم المشترك تُجمع أرقامه');
select tt.ok((select device from tasbih.names where mosque = 'd900006' and name = 'سعد') = 'devA'
             and (select n from tasbih.totals where mosque = 'd900006' and name = 'هدى') = 70, 'جوال الهدف يبقى، والاسم الجديد ينتقل');
select tt.ok(not exists (select 1 from tasbih.mosques where id = 'd900099') and tasbih.mosque_of('d900099') = 'd900006', 'المسجد المكرر يصير بديلاً');

-- ───── الضيف والتجاوز (0038) ─────
delete from tasbih.hits;
update private.rate_limits set max_hits = 120 where kind = 'tasbih_claim';
alter sequence tasbih.lover_no restart;
insert into tasbih.names (mosque, name) values ('awf', 'مشتاق للحبيب 02');
select tt.ok(public.tasbih_claim('dev_guest01', 'محب النبي #', 'gen') @> '{"ok": true, "name": "مشتاق للحبيب 01", "mosque": "gen"}', 'أول من تجاوز اسمه: محب النبي 1');
select tt.ok(public.tasbih_claim('dev_guest01', 'محب النبي #', 'gen') ->> 'name' = 'مشتاق للحبيب 01', 'الجوال نفسه يستعيد رقمه');
select tt.ok(public.tasbih_claim('dev_guest02', 'محب النبي #', 'zub') ->> 'name' = 'مشتاق للحبيب 03', 'جوال آخر رقم جديد يتخطى الموجود في أي مسجد');
select tt.ok(public.tasbih_claim('dev_guest02', 'مشتاق للحبيب 01', 'gen') ->> 'error' = 'taken', 'رقم غيره محجوز');
select tt.ok(public.tasbih_claim('dev_guest02', 'مشتاق للحبيب ٧٧', 'gen') ->> 'name' = 'مشتاق للحبيب 77', 'يُقبل اسم برقم');
select tt.ok(public.tasbih_claim('dev_guest02', '12345', 'gen') ->> 'error' = 'name', 'ولا يُقبل رقم وحده');
select tt.ok(public.tasbih_claim('x', 'محب النبي #', 'gen') ->> 'error' = 'device', 'ضيف بلا جوال صالح يُرفض');
select tt.ok(public.tasbih_sync('dev_guest01', 'محب النبي #', '[{"id":"g-0","n":3}]', false, 'gen') ->> 'claim' = 'true', 'قبل الترقيم تبقى عملياته عند الجوال');
select tt.ok((public.tasbih_sync('dev_guest01', 'مشتاق للحبيب 01', '[{"id":"g-1","n":33}]', true, 'gen') #>> '{me,week}')::bigint = 33, 'صلوات الضيف تُسجَّل باسمه');
select tt.ok(public.tasbih_sync('dev_guest01', 'مشتاق للحبيب 01', '[]', true, 'gen') -> 'board' = '[["مشتاق للحبيب 01", 33]]', 'وقائمة «محبّو النبي» مستقلة');
update private.rate_limits set max_hits = 1 where kind = 'tasbih_guest';
select tt.ok(public.tasbih_claim('dev_guest03', 'محب النبي #', 'gen') ->> 'error' = 'rate', 'حدّ الأرقام الجديدة');
select tt.ok(public.tasbih_claim('dev_guest01', 'محب النبي #', 'gen') ->> 'ok' = 'true', 'ولا يشمل من له رقم');
-- 0105: أخت على جوال أخيها: اسم ورقم مستقلان
update tasbih.hits set n = 0;
alter sequence tasbih.lover_no restart with 20;
select tt.ok(public.tasbih_claim('dev_guest01', 'مشتاقة للحبيب #', 'gen') ->> 'name' = 'مشتاقة للحبيب 20', 'الأخت تأخذ اسمها على الجوال نفسه');
select tt.ok(public.tasbih_claim('dev_guest01', 'محب النبي #', 'gen') ->> 'name' = 'مشتاق للحبيب 01', 'ويبقى اسم أخيها');
select tt.ok(public.tasbih_claim('dev_guest01', 'مشتاقة للحبيب #', 'gen') ->> 'name' = 'مشتاقة للحبيب 20', 'وتستعيد رقمها');
-- 0107: رمز استرجاع الاسم من جوال آخر
update tasbih.hits set n = 0;
select public.tasbih_claim('dev_old0001', 'سمير شعيرة', 'gen');
select tt.ok(public.tasbih_pin('dev_new0009', 'سمير شعيرة', '1234', 'gen') ->> 'error' = 'nopin', 'لا يُسترجع اسم بلا رمز');
select tt.ok(public.tasbih_pin('dev_old0001', 'سمير شعيرة', '12', 'gen') ->> 'error' = 'pin', 'الرمز 4 أرقام');
select tt.ok(public.tasbih_pin('dev_old0001', 'سمير شعيرة', '١٢٣٤', 'gen') ->> 'set' = 'true', 'صاحب الاسم يضع رمزه');
select tt.ok(public.tasbih_pin('dev_new0009', 'سمير شعيرة', '0000', 'gen') = '{"error": "wrong", "left": 4}', 'رمز خاطئ');
select tt.ok(public.tasbih_pin('dev_new0009', 'سمير شعيرة', '1234', 'gen') ->> 'ok' = 'true', 'الرمز الصحيح ينقل الاسم');
select tt.ok(public.tasbih_claim('dev_new0009', 'سمير شعيرة', 'gen') ->> 'ok' = 'true' and public.tasbih_claim('dev_old0001', 'سمير شعيرة', 'gen') ->> 'error' = 'taken', 'صار للجوال الجديد');
select public.tasbih_pin('dev_bad0001', 'سمير شعيرة', '0000', 'gen') from generate_series(1, 5);
select tt.ok(public.tasbih_pin('dev_bad0001', 'سمير شعيرة', '1234', 'gen') ->> 'error' = 'locked', 'خمس محاولات خاطئة تقفل');

select tt.ok((select count(*) from pg_proc p join pg_namespace s on s.oid = p.pronamespace
               where s.nspname = 'public' and p.proname like '%tasbih%' and has_function_privilege('anon', p.oid, 'execute')) = 3, 'anon ينفّذ ثلاث دوال فقط');
rollback;
\echo ALL TASBIH TESTS PASSED
