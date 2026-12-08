-- اختبار migration 0027 (مزامنة دفتر محل الكهرباء) على قاعدة تجريبية محلية فقط، لا على السيرفر.
-- كل شيء داخل معاملة تُلغى في آخره (rollback)، ويطبع «ALL KAHRABA TESTS PASSED» إن نجح.
-- التشغيل (بعد تطبيق الـmigrations كلها على قاعدة dh_test):
--   runuser -u postgres -- psql -X -q -d dh_test -f - < dalil-hama/supabase/tests/kahraba.sql
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
truncate kahraba.shops, kahraba.recs, kahraba.hits cascade;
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
create table tt.v (k text primary key, j jsonb);
create view tt.recs as select * from kahraba.recs;
create view tt.shops as select * from kahraba.shops;
grant usage on schema tt to anon;
grant all on tt.v to anon;
grant select on tt.recs, tt.shops to anon;
grant execute on all functions in schema tt to anon;
-- قيمة مشفّرة وهمية بطول معقول (التطبيق يرسل base64url)
create function tt.enc(s text) returns text language sql immutable as $$ select rpad(replace(s, ' ', '_'), 40, 'x') $$;
grant execute on function tt.enc(text) to anon;

-- رموز دخول كما يشتقها التطبيق (43 حرفاً)
\set A '''AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'''
\set B '''BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'''
\o /dev/null
select set_config('request.headers', '{"x-forwarded-for":"10.0.0.1"}', true);
\o
set local role anon;

-- ───── الوجود والفتح ─────
select tt.ok(public.kh_hello() = '{"v":1}', 'kh_hello');
select tt.ok(public.kh_open('short', true) ->> 'err' = 'key', 'رمز قصير مرفوض');
select tt.ok(public.kh_open('ab$cd' || repeat('x', 40), true) ->> 'err' = 'key', 'رمز بحروف غير مسموحة مرفوض');
select tt.ok(public.kh_open(:A, false) ->> 'err' = 'none', 'ربط جهاز بمحل غير موجود: none (لا يُنشأ محل من رابط مقطوع)');
select tt.ok(public.kh_open(:A) ->> 'err' = 'none', 'الافتراضي لا ينشئ');
select tt.ok((public.kh_open(:A, true) ->> 'created')::boolean, 'تشغيل المزامنة ينشئ المحل');
select tt.ok(not (public.kh_open(:A, true) ->> 'created')::boolean and public.kh_open(:A, false) ->> 'ok' = 'true', 'الفتح ثانية لا ينشئ جديداً');
select tt.ok((select count(*) from tt.shops) = 1, 'محل واحد');
select tt.ok((select id from tt.shops) = encode(sha256(convert_to(:A, 'UTF8')), 'hex'), 'المحل يُعرف بـSHA-256 للرمز، والرمز لا يُحفظ');

-- ───── الإرسال والسحب ─────
insert into tt.v values ('p1', public.kh_push(:A, jsonb_build_array(
  jsonb_build_array('cat/b3', 'i', 'I1', tt.enc('item one'), 1000),
  jsonb_build_array('ppl/b1', 'p', 'P1', tt.enc('party one'), 1000),
  jsonb_build_array('days/2026-12-08', 't', 'T1', tt.enc('sale one'), 1000))));
select tt.ok((select j ->> 'ok' = 'true' and (j ->> 'n')::int = 3 and (j ->> 'prev')::bigint = 0 and (j ->> 'rev')::bigint > 0
                     and j -> 'bad' = '[]' and j -> 'lost' = '[]' from tt.v where k = 'p1'), 'إرسال 3 سجلات');
insert into tt.v values ('pull1', public.kh_pull(:A, 0));
select tt.ok((select jsonb_array_length(j -> 'r') = 3 and j ->> 'more' = 'false'
                     and (j ->> 'rev')::bigint = (select (j ->> 'rev')::bigint from tt.v where k = 'p1') from tt.v where k = 'pull1'), 'سحب كل شيء');
select tt.ok((select j -> 'r' -> 0 ->> 2 = 'I1' and j -> 'r' -> 0 ->> 3 = tt.enc('item one') and (j -> 'r' -> 0 ->> 4)::bigint = 1000
              from tt.v where k = 'pull1'), 'السجل كما أُرسل [path, f, k, v, t]');
select tt.ok((select jsonb_array_length(j -> 'r') = 0 and (j ->> 'rev')::bigint = (select (j ->> 'rev')::bigint from tt.v where k = 'p1')
              from (select public.kh_pull(:A, (select (j ->> 'rev')::bigint from tt.v where k = 'p1')) as j) x), 'لا جديد بعد آخر rev');

-- الأقدم يخسر ويأخذ نسخة السيرفر؛ والأحدث يفوز
insert into tt.v values ('old', public.kh_push(:A, jsonb_build_array(jsonb_build_array('cat/b3', 'i', 'I1', tt.enc('stale edit'), 500))));
select tt.ok((select (j ->> 'n')::int = 0 and j -> 'lost' -> 0 ->> 3 = tt.enc('item one') and (j -> 'lost' -> 0 ->> 4)::bigint = 1000
              from tt.v where k = 'old'), 'تعديل أقدم: لا يُطبَّق ويعود ما عند السيرفر');
select tt.ok((select v from tt.recs where k = 'I1') = tt.enc('item one'), 'السجل لم يتغير');
insert into tt.v values ('new', public.kh_push(:A, jsonb_build_array(jsonb_build_array('cat/b3', 'i', 'I1', tt.enc('newer edit'), 2000))));
select tt.ok((select (j ->> 'n')::int = 1 and j -> 'lost' = '[]' from tt.v where k = 'new'), 'تعديل أحدث يُطبَّق');
select tt.ok((select jsonb_array_length(x.j -> 'r') = 1 and x.j -> 'r' -> 0 ->> 3 = tt.enc('newer edit')
              from (select public.kh_pull(:A, (select (j ->> 'rev')::bigint from tt.v where k = 'p1')) as j) x), 'السحب التالي فيه التعديل وحده');
insert into tt.v values ('tie', public.kh_push(:A, jsonb_build_array(jsonb_build_array('cat/b3', 'i', 'I1', tt.enc('same time'), 2000))));
select tt.ok((select (j ->> 'n')::int = 1 from tt.v where k = 'tie') and (select v from tt.recs where k = 'I1') = tt.enc('same time'), 'الوقت نفسه: الأخير يفوز');

-- مفتاح مكرر في الدفعة: الأخير فيها
insert into tt.v values ('dup', public.kh_push(:A, jsonb_build_array(
  jsonb_build_array('ppl/b1', 'p', 'P2', tt.enc('first'), 3000),
  jsonb_build_array('ppl/b1', 'p', 'P2', tt.enc('second'), 3000))));
select tt.ok((select (j ->> 'n')::int = 1 from tt.v where k = 'dup') and (select v from tt.recs where k = 'P2') = tt.enc('second'), 'المكرر في الدفعة: آخره');

-- العمليات المعيبة تُرفض وحدها
insert into tt.v values ('bad', public.kh_push(:A, jsonb_build_array(
  jsonb_build_array('cat/b3', 'i', 'I9', tt.enc('good one'), 4000),
  jsonb_build_array('../etc', 'i', 'I8', tt.enc('bad path'), 4000),
  jsonb_build_array('cat/b3', 'i', 'I7', 123, 4000),
  jsonb_build_array('cat/b3', 'i', 'I6', tt.enc('no time')),
  jsonb_build_object('path', 'cat/b3'),
  'scalar',
  jsonb_build_array('cat/b3', 'i', 'I5', 'short', 4000),
  jsonb_build_array('cat/b3', 'i', 'I4', 'has space in it xxxxxxxxxxxx', 4000),
  jsonb_build_array('cat/b3', 'i', '', tt.enc('empty key'), 4000))));
select tt.ok((select (j ->> 'n')::int = 1 and j -> 'bad' = '[1,2,3,4,5,6,7,8]' from tt.v where k = 'bad'), 'المعيب يُرفض بأرقامه والصالح يُطبَّق');
select tt.ok(public.kh_push(:A, '{"a":1}') ->> 'err' = 'ops' and public.kh_push(:A, null) ->> 'err' = 'ops', 'دفعة ليست قائمة');

-- الوقت في المستقبل يُقصّ إلى دقيقة بعد الآن
\o /dev/null
select public.kh_push(:A, jsonb_build_array(jsonb_build_array('meta/settings', 's', 'name', tt.enc('future'), 99999999999999)));
\o
select tt.ok((select t from tt.recs where k = 'name') <= (extract(epoch from clock_timestamp()) * 1000)::bigint + 61000, 'وقت المستقبل مقصوص');

-- العدّادات تطابق الجدول
select tt.ok((select recs = (select count(*) from tt.recs) and bytes = (select sum(octet_length(v)) from tt.recs) from tt.shops),
             'عدد السجلات والحجم صحيحان بعد إضافات وتعديلات');

-- ───── الحدود ─────
reset role;
update kahraba.settings set v = 7 where k = 'recs_max';
set local role anon;
insert into tt.v values ('full', public.kh_push(:A, jsonb_build_array(
  jsonb_build_array('jobs/b0', 'j', 'J1', tt.enc('job'), 5000),
  jsonb_build_array('jobs/b0', 'j', 'J2', tt.enc('job'), 5000))));
select tt.ok((select j ->> 'err' = 'full' from tt.v where k = 'full') and not exists (select from tt.recs where k in ('J1', 'J2')), 'تجاوز عدد السجلات: لا يُكتب شيء');
select tt.ok((public.kh_push(:A, jsonb_build_array(jsonb_build_array('cat/b3', 'i', 'I1', tt.enc('edit at limit'), 6000))) ->> 'n')::int = 1,
             'تعديل سجل موجود عند الحد مسموح');
reset role;
update kahraba.settings set v = 300000 where k = 'recs_max';
update kahraba.settings set v = (select bytes + 10 from kahraba.shops) where k = 'bytes_max';
set local role anon;
select tt.ok(public.kh_push(:A, jsonb_build_array(jsonb_build_array('jobs/b0', 'j', 'J1', tt.enc('job'), 5000))) ->> 'err' = 'full', 'تجاوز الحجم مرفوض');
reset role;
update kahraba.settings set v = 60000000 where k = 'bytes_max';
update kahraba.settings set v = 2 where k = 'ops_max';
set local role anon;
select tt.ok(public.kh_push(:A, '[[],[],[]]') ->> 'err' = 'ops', 'دفعة أكبر من الحد مرفوضة');
reset role;
update kahraba.settings set v = 1000 where k = 'ops_max';
update kahraba.settings set v = 2 where k = 'pull_max';
set local role anon;
select tt.ok((select x.j ->> 'more' = 'true' and jsonb_array_length(x.j -> 'r') = 2 from (select public.kh_pull(:A, 0) as j) x), 'السحب على دفعات: more');
select tt.ok((with recursive pg(n, since, more, got) as (
                select 0, 0::bigint, true, 0
                union all
                select n + 1, (x.j ->> 'rev')::bigint, (x.j ->> 'more')::boolean, got + jsonb_array_length(x.j -> 'r')
                from pg, lateral (select public.kh_pull(:A, pg.since) as j) x where pg.more and n < 20)
              select max(got) from pg) = (select count(*) from tt.recs), 'السحب على دفعات يجمع كل السجلات مرة واحدة');
reset role;
update kahraba.settings set v = 1000 where k = 'pull_max';

-- ───── العزل والصلاحيات ─────
set local role anon;
select tt.ok((public.kh_open(:B, true) ->> 'created')::boolean, 'محل ثانٍ');
select tt.ok(jsonb_array_length(public.kh_pull(:B, 0) -> 'r') = 0, 'المحل الثاني لا يرى سجلات الأول');
\o /dev/null
select public.kh_push(:B, jsonb_build_array(jsonb_build_array('cat/b3', 'i', 'I1', tt.enc('B item'), 1)));
\o
select tt.ok((select v from tt.recs r join tt.shops s on s.id = r.shop where r.k = 'I1' and s.id = encode(sha256(convert_to(:A, 'UTF8')), 'hex'))
             = tt.enc('edit at limit'), 'كتابة المحل الثاني لا تمس الأول');
select tt.ok(tt.denied('select * from kahraba.recs'), 'الزائر لا يقرأ الجدول مباشرة');
select tt.ok(tt.denied('select kahraba.allow(''kahraba'', 1)'), 'الزائر لا يستدعي الأدوات الداخلية');
select tt.ok(tt.denied('select kahraba.shop_of(''x'')'), 'ولا shop_of');
select tt.ok(tt.denied('insert into kahraba.shops (id) values (repeat(''a'', 64))'), 'ولا يكتب في الجداول');

-- ───── الحذف ─────
select tt.ok(public.kh_drop(:B) ->> 'ok' = 'true', 'حذف المحل الثاني');
select tt.ok(public.kh_pull(:B, 0) ->> 'err' = 'none' and public.kh_push(:B, '[]') ->> 'err' = 'none', 'بعد الحذف: none');
select tt.ok((select count(*) from tt.shops) = 1 and not exists (select from tt.recs where v = tt.enc('B item')), 'سجلاته حُذفت معه');
select tt.ok(public.kh_drop(:B) ->> 'ok' = 'false', 'حذف غير الموجود');

-- ───── حد المعدل ─────
reset role;
update private.rate_limits set max_hits = 3 where kind = 'kahraba';
truncate kahraba.hits;
\o /dev/null
select set_config('request.headers', '{"x-forwarded-for":"10.0.0.9"}', true);
\o
set local role anon;
\o /dev/null
select public.kh_pull(:A, 0), public.kh_pull(:A, 0), public.kh_pull(:A, 0);
\o
select tt.ok(public.kh_pull(:A, 0) ->> 'err' = 'rate', 'حد المعدل: الطلب الرابع مرفوض');
select tt.ok(public.kh_push(:A, '[]') ->> 'err' = 'rate', 'والإرسال كذلك');
\o /dev/null
select set_config('request.headers', '{"x-forwarded-for":"10.0.0.10"}', true);
\o
select tt.ok(public.kh_pull(:A, 0) ? 'r', 'عنوان آخر لا يتأثر');
select tt.ok(public.kh_pull(:A, 0) ->> 'err' is null, 'والطلب المرفوض بخطأ يُعدّ أيضاً (لا استثناء يلغيه)');
\o /dev/null
select set_config('request.headers', '{"x-forwarded-for":"10.0.0.11"}', true);
\o
\o /dev/null
select public.kh_pull('bad', 0), public.kh_pull('bad', 0), public.kh_pull('bad', 0);
\o
select tt.ok(public.kh_pull('bad', 0) ->> 'err' = 'rate', 'الرموز الخاطئة تُحسب في الحد');
reset role;

do $$ begin raise notice 'ALL KAHRABA TESTS PASSED'; end $$;
rollback;
