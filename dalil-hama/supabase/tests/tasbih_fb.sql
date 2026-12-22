-- اختبار migration 0025 (Firebase نسخة احتياطية للمسبحة) على قاعدة تجريبية محلية فقط، لا على السيرفر.
-- Firebase هنا جدول وهمي (tt.fb: مسار ← رقم): الدفع يطبّق عليه أجسام PATCH كما يفعل Firebase (.sv increment وقواعده)،
-- والنسخ القديمة تكتب فيه كما كان التطبيق القديم يكتب، والسحب يقرأ منه ما يقرؤه الأمر tasbih-sync.
-- كل شيء داخل معاملة تُلغى في آخره، ويطبع «ALL TASBIH FIREBASE TESTS PASSED» إن نجح.
-- التشغيل (بعد تطبيق الـmigrations كلها على قاعدة dh_test):
--   runuser -u postgres -- psql -X -q -d dh_test -f - < dalil-hama/supabase/tests/tasbih_fb.sql
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
truncate tasbih.names, tasbih.weeks, tasbih.totals, tasbih.ops, tasbih.hits, tasbih.fb_base, tasbih.similar_ok, tasbih.renamed,
         tasbih.fb_mirror, tasbih.fb_inflight;
update tasbih.counter set n = 0;
update tasbih.fb_state set pulled_at = null, pushed_at = null, pulled = 0, pushed = 0, dropped = 0, capped = 0, err = null, err_at = null;
update tasbih.settings set v = case k when 'manual_week' then 99999 when 'op_max' then 20000 when 'taps_day' then 200000 else v end;
insert into auth.users (id, email) values ('11111111-1111-1111-1111-111111111111', 'a@x');
insert into public.admins (user_id, email, role) values ('11111111-1111-1111-1111-111111111111', 'a@x', 'owner');

create schema tt;
create function tt.ok(c boolean, m text) returns void language plpgsql as $$
begin
  if c is not true then raise exception 'FAIL: %', m; end if;
  raise notice 'ok: %', m;
end $$;
create table tt.k as select tasbih.fb_week_key(tasbih.week_of()) as wk, tasbih.fb_week_key(tasbih.week_of() + 7) as wk2;
create table tt.v (k text primary key, j jsonb);
create table tt.fb (path text primary key, n bigint not null);       -- Firebase الوهمي
create table tt.sent (seq serial, body jsonb, res text);            -- ما أُرسل إليه

create function tt.inc(p text, d bigint) returns void language sql as $$
  insert into tt.fb as f (path, n) values (p, d) on conflict (path) do update set n = f.n + excluded.n
$$;
-- كتابة التطبيق القديم: زيادة واحدة على الأسبوع والإجمالي والعدّاد (واليدوي)، في مفتاح أسبوعه هو
create function tt.old(p_name text, p_n bigint, p_manual boolean default false, p_key text default null) returns void language plpgsql as $$
declare kk text := coalesce(p_key, (select wk from tt.k));
begin
  perform tt.inc('leaderboard/' || kk || '/' || p_name, p_n);
  perform tt.inc('allTimeTotals/' || p_name, p_n);
  perform tt.inc('totalCount', p_n);
  if p_manual then
    perform tt.inc('weeklyManualAdditions/' || kk || '/' || p_name, p_n);
    perform tt.inc('allTimeManualTotals/' || p_name, p_n);
  end if;
end $$;
-- PATCH على الجذر بقواعد Firebase: كل زيادة ≤ 99999، واليدوي الأسبوعي ≤ 99999؛ مخالفة واحدة ترفض الطلب كله
create function tt.patch(b jsonb) returns text language plpgsql as $$
declare e record;
begin
  for e in select key, value from jsonb_each(b) loop
    if (e.value #>> '{.sv,increment}')::bigint > 99999
       or (e.key like 'weeklyManualAdditions/%'
           and coalesce((select f.n from tt.fb f where f.path = e.key), 0) + (e.value #>> '{.sv,increment}')::bigint > 99999) then
      return 'drop';
    end if;
  end loop;
  for e in select key, value from jsonb_each(b) loop
    perform tt.inc(e.key, (e.value #>> '{.sv,increment}')::bigint);
  end loop;
  return 'ok';
end $$;
create function tt.node(prefix text) returns jsonb language sql as $$
  select coalesce(jsonb_object_agg(substr(f.path, char_length(prefix) + 1), f.n), 'null'::jsonb)
    from tt.fb f where starts_with(f.path, prefix)
$$;
-- ما يقرؤه الأمر: مفتاحا الأسبوع في العقدتين، والعدّاد العام
create function tt.data() returns jsonb language sql as $$
  select jsonb_build_object(
    'leaderboard', jsonb_build_object(k.wk, tt.node('leaderboard/' || k.wk || '/'), k.wk2, tt.node('leaderboard/' || k.wk2 || '/')),
    'weeklyManualAdditions', jsonb_build_object(k.wk, tt.node('weeklyManualAdditions/' || k.wk || '/'),
                                                k.wk2, tt.node('weeklyManualAdditions/' || k.wk2 || '/')),
    'totalCount', coalesce((select to_jsonb(f.n) from tt.fb f where f.path = 'totalCount'), 'null'::jsonb))
  from tt.k k
$$;
-- جولة الأمر: سحب ثم دفع. p_mode: ok (ردّ Firebase الحقيقي) | lost (وصل وانقطع الأمر قبل الردّ) | retry | drop
create function tt.run(p_mode text default 'ok') returns jsonb language plpgsql as $$
declare r jsonb; b record; res text; nb int := 0;
begin
  r := tasbih.fb_pull(tt.data());
  for b in select * from tasbih.fb_batch() loop
    nb := nb + 1;
    if p_mode in ('ok', 'lost') then res := tt.patch(b.body::jsonb); else res := p_mode; end if;
    insert into tt.sent (body, res) values (b.body::jsonb, res);
    continue when p_mode = 'lost';
    perform tasbih.fb_settle(b.id, res, case when res <> 'ok' then 'HTTP test' end);
  end loop;
  return r || jsonb_build_object('batches', nb);
end $$;
-- النظامان متطابقان: العدّاد مع totalCount، وأسبوع كل اسم (يقبله Firebase) مع مفتاحي أسبوعه، بأسمائه في Firebase بعد التنظيف والتحويل
create function tt.same() returns boolean language sql as $$
  select (select c.n from tasbih.counter c) = coalesce((select f.n from tt.fb f where f.path = 'totalCount'), 0)
     and not exists (
       select 1 from tasbih.weeks x, tt.k k
        where x.week = tasbih.week_of() and tasbih.fb_key_ok(x.name)
          and x.n <> coalesce((select sum(f.n) from tt.fb f
                                where (starts_with(f.path, 'leaderboard/' || k.wk || '/') or starts_with(f.path, 'leaderboard/' || k.wk2 || '/'))
                                  and tasbih.resolve(tasbih.clean_name(split_part(f.path, '/', 3))) = x.name), 0))
$$;
create function tt.fbn(p text) returns bigint language sql as $$ select f.n from tt.fb f where f.path = p $$;
create function tt.todo(p text) returns bigint language sql as $$ select m.todo from tasbih.fb_mirror m where m.k = p $$;
grant usage on schema tt to authenticated;
grant all on all tables in schema tt to authenticated;
grant all on all sequences in schema tt to authenticated;
grant execute on all functions in schema tt to authenticated;

-- ───── مفتاح Firebase ─────
select tt.ok(tasbih.fb_key_ok('أحمد') and tasbih.fb_key_ok(repeat('ا', 30)) and tasbih.fb_key_ok('a_b c'), 'fb_key_ok: اسم صالح');
select tt.ok(not tasbih.fb_key_ok(repeat('ا', 31)) and not tasbih.fb_key_ok('') and not tasbih.fb_key_ok(null), 'fb_key_ok: الطول');
select tt.ok(not tasbih.fb_key_ok('a.b') and not tasbih.fb_key_ok('a/b') and not tasbih.fb_key_ok('a#b') and not tasbih.fb_key_ok('a$b')
             and not tasbih.fb_key_ok('a[b') and not tasbih.fb_key_ok('a]b') and not tasbih.fb_key_ok(E'a\tb') and not tasbih.fb_key_ok(E'a\x7fb'),
             'fb_key_ok: رموز المفاتيح ومحارف التحكم');
select tt.ok(tasbih.fb_key_ok(repeat('😀', 15)) and not tasbih.fb_key_ok(repeat('😀', 16)), 'fb_key_ok: الطول بـUTF-16 كقواعد Firebase');

-- ───── قبل أول استيراد: يُسجَّل ولا يُرسل ─────
select public.tasbih_claim('dev_new0001', 'جديد');
select public.tasbih_sync('dev_new0001', 'جديد', '[{"id":"a1","n":100},{"id":"a2","n":40,"m":1}]');
select tt.ok(tt.todo('total') = 140 and tt.todo('week:' || wk || ':جديد') = 140 and tt.todo('wman:' || wk || ':جديد') = 40, 'tasbih_sync يسجّل الأسبوع واليدوي والعدّاد للدفع') from tt.k;
insert into tasbih.names (mosque, name, device) values ('awf', repeat('😀', 16), tasbih.device_hash('dev_emoji01'));   -- اسم قديم: tasbih_claim لا يقبله جديداً منذ 0032
select public.tasbih_sync('dev_emoji01', repeat('😀', 16), '[{"id":"e1","n":2}]');
select tt.ok(tt.todo('total') = 142 and not exists (select 1 from tasbih.fb_mirror where k like '%😀%'), 'اسم لا يقبله Firebase: العدّاد العام وحده');
insert into tt.fb (path, n)
  select x.p, x.n from tt.k, lateral (values ('totalCount', 1000::bigint), ('leaderboard/' || wk || '/قديم', 300), ('leaderboard/' || wk2 || '/قديم', 10),
                                             ('weeklyManualAdditions/' || wk || '/قديم', 20), ('allTimeTotals/قديم', 900), ('allTimeManualTotals/قديم', 50)) x (p, n);
select tt.ok(tasbih.fb_pull(tt.data()) = '{"skipped": "import"}' and not exists (select 1 from tasbih.fb_batch()) and not exists (select 1 from tasbih.fb_base),
             'لا سحب ولا دفع قبل أول استيراد');

-- ───── الاستيراد الأول من الإدارة ─────
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
set role authenticated;
insert into tt.v select 'i1', public.admin_tasbih_import(tt.data() || jsonb_build_object(
  'allTimeTotals', jsonb_build_object('قديم', 900), 'allTimeManualTotals', jsonb_build_object('قديم', 50),
  'nameOwners', jsonb_build_object('قديم', jsonb_build_object('deviceId', 'dev_old0001'))));
select tt.ok(j @> '{"first":true,"names_new":1,"all_added":900,"week_added":310,"total_added":1000}', 'الاستيراد الأول') from tt.v where k = 'i1';
select tt.ok(public.admin_tasbih_overview() -> 'fb' @> '{"ready":true,"todo":142,"inflight":0,"pulled":0,"pushed":0}', 'حالة Firebase في الإدارة');
reset role;
select tt.ok((select n from tasbih.counter) = 1142 and (select n from tasbih.totals where name = 'قديم') = 900
             and (select n from tasbih.weeks where name = 'قديم') = 310 and (select manual from tasbih.weeks where name = 'قديم') = 20
             and (select manual from tasbih.totals where name = 'قديم') = 50, 'العدّاد = Firebase + ما حُسب قبل الاستيراد');

-- ───── الجولة الأولى: يُدفع ما انتظر ─────
insert into tt.v select 'r1', tt.run();
select tt.ok(j @> '{"week_added":0,"total_added":0,"batches":3}', 'الجولة الأولى: لا جديد من Firebase، وثلاث دفعات') from tt.v where k = 'r1';
select tt.ok((select body from tt.sent order by seq limit 1) = '{"totalCount": {".sv": {"increment": 142}}}', 'العدّاد العام أولاً بزيادة .sv');
select tt.ok(exists (select 1 from tt.sent, tt.k where body = jsonb_build_object(
               'leaderboard/' || wk || '/جديد', '{".sv":{"increment":140}}'::jsonb, 'allTimeTotals/جديد', '{".sv":{"increment":140}}'::jsonb))
             and exists (select 1 from tt.sent, tt.k where body = jsonb_build_object(
               'weeklyManualAdditions/' || wk || '/جديد', '{".sv":{"increment":40}}'::jsonb, 'allTimeManualTotals/جديد', '{".sv":{"increment":40}}'::jsonb)),
             'الاسم: قائمة الأسبوع والإجمالي معاً، واليدوي في مساريه');
select tt.ok(tt.same() and tt.fbn('allTimeTotals/جديد') = 140 and tt.fbn('allTimeManualTotals/جديد') = 40, 'بعد الجولة الأولى: النظامان متطابقان');
select tt.ok((select pushed from tasbih.fb_state) = 142 and (select pushed_at from tasbih.fb_state) is not null
             and tt.todo('total') = 0 and (select sent from tasbih.fb_mirror where k = 'total') = 142, 'pushed وsent');

-- ───── النسخ القديمة والجديدة معاً ─────
select tt.old('قديم', 25);                                   -- نسخة السبت
select tt.old('قديم', 5, true, (select wk2 from tt.k));       -- نسخة الاثنين: مفتاح الأسبوع التالي، يدوي
select public.tasbih_sync('dev_new0001', 'جديد', '[{"id":"a3","n":7}]');
insert into tt.v select 'r2', tt.run();
select tt.ok(j @> '{"week_added":30,"total_added":30,"batches":2}', 'الجولة الثانية: زيادات النسخ القديمة وحدها') from tt.v where k = 'r2';
select tt.ok(tt.same(), 'متطابقان: لا عدّ مكرر لما دفعناه');
select tt.ok((select n from tasbih.totals where name = 'قديم') = 930 and (select manual from tasbih.weeks where name = 'قديم') = 25
             and (select manual from tasbih.totals where name = 'قديم') = 55, 'زيادات النسخ القديمة وصلت الإجمالي واليدوي');
select tt.ok((select pulled from tasbih.fb_state) = 30 and (select pushed from tasbih.fb_state) = 149
             and (select taps_today from tasbih.totals where name = 'قديم') = 30, 'الإحصاء وعدّاد اليوم');

-- ───── دفعة وصلت وانقطع الأمر قبل الردّ ─────
select public.tasbih_sync('dev_new0001', 'جديد', '[{"id":"a4","n":9}]');
select tt.run('lost');
select tt.ok((select count(*) from tasbih.fb_inflight) = 2, 'دفعتان بلا ردّ');
select tt.old('قديم', 4);
select tt.run();
select tt.ok(tt.same() and (select count(*) from tasbih.fb_inflight) = 0 and (select n from tasbih.counter) = 1192, 'الدفعة بلا ردّ تُعدّ واصلة فلا تُحسب مرتين');

-- ───── خطأ الشبكة ─────
select public.tasbih_sync('dev_new0001', 'جديد', '[{"id":"a5","n":3}]');
select tt.run('retry');
select tt.ok(tt.todo('total') = 3 and tt.todo('week:' || wk || ':جديد') = 3 and (select count(*) from tasbih.fb_inflight) = 0
             and (select err from tasbih.fb_state) = 'HTTP test', 'خطأ الشبكة: تعود الدفعات إلى الانتظار') from tt.k;
select tt.run();
select tt.ok(tt.same() and tt.todo('total') = 0, 'وتصل في الجولة التالية');

-- ───── أكثر من 99999 في الجولة ─────
select public.tasbih_claim('dev_big0001', 'كبير');
select public.tasbih_sync('dev_big0001', 'كبير', (select jsonb_agg(jsonb_build_object('id', 'b' || i, 'n', 20000)) from generate_series(1, 6) i));
select tt.ok(tt.todo('total') = 120000, '120000 تنتظر');
insert into tt.v select 'b1', jsonb_agg(jsonb_build_object('id', id, 'body', body::jsonb)) from tasbih.fb_batch(1);
select tt.ok(jsonb_array_length(j) = 1 and j #> '{0,body}' = '{"totalCount": {".sv": {"increment": 99999}}}' and tt.todo('total') = 20001,
             'fb_batch(p_max) يقف عند الحد ويبقي الباقي') from tt.v where k = 'b1';
select tt.patch(e -> 'body'), tasbih.fb_settle((e ->> 'id')::bigint, 'ok') from tt.v, jsonb_array_elements(j) e where k = 'b1';
insert into tt.v select 'r3', tt.run();
select tt.ok(j @> '{"batches":3}' and tt.same() and tt.fbn('allTimeTotals/كبير') = 120000, 'الباقي يُقسم دفعات ≤ 99999 ويصل كله') from tt.v where k = 'r3';
select tt.ok(not exists (select 1 from tt.sent where res = 'drop'), 'لا دفعة رفضتها قواعد Firebase');

-- ───── اسمان في Firebase يصيران اسماً واحداً هنا ─────
select tt.old('س<ص', 10);
select tt.old('س_ص', 5);
select tt.run();
select tt.old('س<ص', 1);
select tt.run();
select tt.ok((select n from tasbih.weeks where name = 'س_ص') = 16 and (select n from tasbih.fb_base, tt.k where k = 'week:' || wk || ':س_ص') = 16,
             'يُجمعان بأساس واحد ولا يتأرجح');

-- ───── ملف قديم في الإدارة لا يرجع بالأساس، والجديد يضيف ما لم يُسحب بعد ─────
insert into tt.v select 'old_file', tt.data();
select tt.old('قديم', 11);
select tt.run();
select tt.old('قديم', 6);
set role authenticated;
insert into tt.v select 'i2', public.admin_tasbih_import((select j from tt.v where k = 'old_file'));
select tt.ok(j @> '{"first":false,"all_added":0,"week_added":0,"total_added":0}', 'الملف الأقدم من آخر سحب لا يضيف شيئاً') from tt.v where k = 'i2';
reset role;
select tt.ok((select n from tasbih.fb_base where k = 'total') = tt.fbn('totalCount') - 6, 'ولا يرجع بالأساس');
set role authenticated;
insert into tt.v select 'i3', public.admin_tasbih_import(tt.data());
select tt.ok(j @> '{"first":false,"all_added":6,"week_added":6,"total_added":6}', 'الملف الجديد يضيف ما لم يُسحب بعد') from tt.v where k = 'i3';
reset role;
select tt.run();
select tt.ok(tt.same(), 'والجولة بعده لا تكرره');

-- ───── إعادة التسمية: ما يكتبه الاسم القديم في Firebase يذهب إلى الجديد ─────
set role authenticated;
select public.admin_tasbih_rename('قديم', 'قديم جداً');
reset role;
create temp table b4 as select (select n from tasbih.totals where name = 'قديم جداً') as t, (select n from tasbih.counter) as c;
select tt.old('قديم', 8);
select tt.run();
select tt.ok((select n from tasbih.totals where name = 'قديم جداً') = (select t from b4) + 8 and (select n from tasbih.counter) = (select c from b4) + 8
             and not exists (select 1 from tasbih.names where name = 'قديم'), 'زيادة الاسم القديم للجديد');

-- ───── حذف من لوحة Firebase: الأساس ينزل ولا يُطرح شيء ─────
create temp table b5 as select (select n from tasbih.weeks where name = 'جديد') as w;
update tt.fb set n = 0 where path = 'leaderboard/' || (select wk from tt.k) || '/جديد';
select tt.run();
select tt.ok((select n from tasbih.weeks where name = 'جديد') = (select w from b5)
             and (select n from tasbih.fb_base, tt.k where k = 'week:' || wk || ':جديد') = 0, 'نقصان Firebase لا يُطرح من عندنا');
select tt.old('جديد', 6);
select tt.run();
select tt.ok((select n from tasbih.weeks where name = 'جديد') = (select w from b5) + 6, 'وما يُكتب بعده يُحسب');

-- ───── Firebase مفتوح للكتابة: حدود ما يُقبل منه ─────
create temp table b6 as select (select n from tasbih.counter) as c, (select n from tt.fb where path = 'totalCount') as f;
select tt.inc('totalCount', 5000);
insert into tt.v select 'r4', tt.run();
select tt.ok(j @> '{"week_added":0,"total_added":0}' and (select n from tasbih.counter) = (select c from b6), 'زيادة في العدّاد العام وحده لا تُقبل') from tt.v where k = 'r4';
update tasbih.settings set v = 100 where k = 'taps_day';
update tasbih.settings set v = 50 where k = 'manual_week';
select public.tasbih_claim('dev_cap0001', 'حد');
select tt.old('حد', 400);
insert into tt.v select 'r5', tt.run();
select tt.ok(j @> '{"week_added":150,"total_added":150,"capped":250}' and (select n from tasbih.totals where name = 'حد') = 150
             and (select n from tasbih.counter) = (select c from b6) + 150 and (select capped from tasbih.fb_state) = 250,
             'ما زاد على حد اليوم (الضغطات + اليدوي) لا يُحسب') from tt.v where k = 'r5';
select tt.old('حد', 30);
insert into tt.v select 'r6', tt.run();
select tt.ok(j @> '{"week_added":0,"capped":30}', 'وحتى نهاية اليوم') from tt.v where k = 'r6';
update tasbih.settings set v = case k when 'manual_week' then 99999 when 'taps_day' then 200000 else v end;

-- ───── رفض نهائي من قواعد Firebase ─────
select tasbih.fb_queue(tasbih.week_of(), 'جديد', 0, 99990);
select tt.run();
select tt.ok(tt.todo('wman:' || wk || ':جديد') = 0 and (select count(*) from tasbih.fb_inflight) = 0 and (select err from tasbih.fb_state) = 'HTTP test'
             and (select res from tt.sent order by seq desc limit 1) = 'drop', 'الرفض النهائي يُسقط الدفعة ويسجّل الخطأ') from tt.k;
select public.tasbih_sync('dev_new0001', 'جديد', '[{"id":"a6","n":2}]');
select tt.run('drop');
select tt.ok((select dropped from tasbih.fb_state) = 2 and tt.todo('total') = 0, 'dropped يعدّ ما لم يصل العدّاد العام');
select tasbih.fb_settle(999999, 'ok');
select tt.ok(true, 'fb_settle لمعرّف غير موجود لا يفعل شيئاً');

-- ───── دفعة لأسبوع مضى، وتنظيف المنتهي ─────
select tasbih.fb_queue(tasbih.week_of() - 7, 'جديد', 4);
select tt.run();
select tt.ok(tt.fbn('leaderboard/' || tasbih.fb_week_key(tasbih.week_of() - 7) || '/جديد') = 4, 'ما حُسب قبل نهاية الأسبوع يُدفع إلى مفتاحه');
update tasbih.fb_mirror set at = now() - interval '22 days' where k like 'week:' || tasbih.fb_week_key(tasbih.week_of() - 7) || ':%';
update tasbih.fb_mirror set at = now() - interval '2 days' where k = 'wman:' || (select wk from tt.k) || ':جديد';
select count(*) from tasbih.fb_batch();
select tt.ok(not exists (select 1 from tasbih.fb_mirror where k like 'week:' || tasbih.fb_week_key(tasbih.week_of() - 7) || ':%')
             and not exists (select 1 from tasbih.fb_mirror, tt.k where k = 'wman:' || wk || ':جديد'), 'تنظيف ما انتهى');

-- ───── الصلاحيات ─────
select tt.ok(not has_schema_privilege('anon', 'tasbih', 'usage') and not has_schema_privilege('authenticated', 'tasbih', 'usage')
             and not has_table_privilege('authenticated', 'tasbih.fb_mirror', 'select')
             and not has_function_privilege('anon', 'tasbih.fb_pull(jsonb)', 'execute')
             and not has_function_privilege('authenticated', 'tasbih.fb_batch(integer)', 'execute'), 'الزائر والمسجّل لا يصلان إلى المزامنة');

-- ───── حذف Firebase كله: «مجرد نسخة احتياطية، إذا حُذفت فلن تؤثر على بياناتنا» (مجيد 5/12) ─────
create temp table b7 as select (select n from tasbih.counter) as c, (select sum(n) from tasbih.weeks) as w, (select sum(manual) from tasbih.weeks) as wm,
                               (select sum(n) from tasbih.totals) as t, (select sum(manual) from tasbih.totals) as tm, (select count(*) from tasbih.names) as nm;
delete from tt.fb;
insert into tt.v select 'wipe', tt.run();
select tt.ok(j @> '{"week_added":0,"total_added":0}' and (select n from tasbih.counter) = c and (select sum(n) from tasbih.weeks) = w
             and (select sum(manual) from tasbih.weeks) = wm and (select sum(n) from tasbih.totals) = t and (select sum(manual) from tasbih.totals) = tm
             and (select count(*) from tasbih.names) = nm, 'حذف Firebase كله لا يغيّر عندنا شيئاً') from tt.v, b7 where k = 'wipe';
select public.tasbih_sync('dev_new0001', 'جديد', '[{"id":"w1","n":5}]');
select tt.run();
select tt.run();
select tt.ok((select n from tasbih.counter) = c + 5 and tt.fbn('totalCount') = 5 and tt.fbn('leaderboard/' || (select wk from tt.k) || '/جديد') = 5
             and (select sum(n) from tasbih.totals) = t + 5, 'والتطبيق الجديد يعدّ عندنا كالمعتاد، ويصل Firebase الجديدُ وحده') from b7;

-- ───── ما حسبه التطبيق الجديد قبل هذا الإصدار (fb_backfill) ─────
truncate tasbih.names, tasbih.weeks, tasbih.totals, tasbih.fb_base, tasbih.renamed, tasbih.fb_mirror, tasbih.fb_inflight;
select tt.ok(tasbih.fb_backfill() = '{"skipped": true}', 'بلا استيراد سابق: لا شيء');
insert into tasbih.names (name) values ('ب1'), ('ب2'), ('ب3'), ('ب4');
insert into tasbih.weeks (week, name, n, manual) values (tasbih.week_of(), 'ب1', 1000, 300), (tasbih.week_of(), 'ب2', 50, 0),
                                                        (tasbih.week_of(), 'ب3', 10, 0), (tasbih.week_of(), 'ب4', 100, 0),
                                                        (tasbih.week_of() - 7, 'ب1', 77, 0);
insert into tasbih.renamed (old, new) values ('ب4 قديم', 'ب4');
update tasbih.counter set n = 5000;
insert into tasbih.fb_base (k, n) select x.k, x.n from tt.k, lateral (values
  ('total', 4500::bigint), ('week:' || wk || ':ب1', 600), ('week:' || wk2 || ':ب1', 100), ('wman:' || wk || ':ب1', 250),
  ('week:' || wk || ':ب3', 10), ('week:' || wk || ':ب4 قديم', 70), ('all:ب1', 99999)) x (k, n);
select tt.ok(tasbih.fb_backfill() = '{"keys": 4, "total": 500}', 'fb_backfill');
select tt.ok(tt.todo('week:' || wk || ':ب1') = 300 and tt.todo('wman:' || wk || ':ب1') = 50 and tt.todo('week:' || wk || ':ب2') = 50
             and tt.todo('week:' || wk || ':ب4') = 30 and tt.todo('week:' || wk || ':ب3') is null, 'لكل اسم ما زاد على ما استُورد له (ومن اسمه القديم)') from tt.k;
select tt.ok(tasbih.fb_backfill() = '{"skipped": true}', 'ولا يُعاد');

rollback;
\echo ALL TASBIH FIREBASE TESTS PASSED
