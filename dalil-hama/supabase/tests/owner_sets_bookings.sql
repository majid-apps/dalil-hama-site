-- اختبار «عدد الحجوزات يحدده صاحب العمل» (0074) على قاعدة تجريبية محلية فقط: يوم كامل يُحجز من عنوان إنترنت واحد حتى يمتلئ. معاملة تُلغى.
-- يطبع «ALL OWNER-SETS-BOOKINGS TESTS PASSED».
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
delete from private.rate_hits;
insert into public.categories (id, name) overriding system value values (2, 'عيادات وأطباء'), (5, 'مخابر وتحاليل'), (21, 'حلاقة وتجميل'), (30, 'فنادق وإقامة') on conflict do nothing;
insert into public.listings (name, category_id, status, phones) values ('عيادة مزدحمة', 2, 'approved', '{0999000111}'), ('مخبر مزدحم', 5, 'approved', '{0999000112}'), ('صالون مزدحم', 21, 'approved', '{0999000113}'), ('فندق مزدحم', 30, 'approved', '{0999000114}');
do $$
declare h jsonb := (select jsonb_object_agg(g::text, '[[540,1140]]'::jsonb) from generate_series(0, 6) g); j jsonb; k text; d date := mawaed.today() + 2; n int; r jsonb; u int;
begin
  j := public.bk_ask((select id from public.listings where name = 'عيادة مزدحمة'), null, '0999000111', true); perform public.bk_hours(j->>'token', h); perform public.bk_set(j->>'token', '0999000111', 10, 14, '', false); update mawaed.desks set status = 'live' where card_key = j->>'key'; k := j->>'key';
  select count(*) filter (where (public.bk_book(k, d, t)->>'ok')::boolean) into n from generate_series(540, 1130, 10) t;
  perform tt.ok(n = 60 and public.bk_book(k, d, 540)->>'error' = 'taken', 'المواعيد: 60 موعداً كلها من عنوان واحد، ثم امتلأ اليوم: ' || n);
  j := public.lb_ask((select id from public.listings where name = 'مخبر مزدحم'), null, '0999000112', true); perform public.lb_hours(j->>'token', h); perform public.lb_set(j->>'token', '0999000112', 30, 4, 14, false, '', false); update tahalil.desks set status = 'live' where card_key = j->>'key'; k := j->>'key';
  select count(*) filter (where (public.lb_book(k, d, t)->>'ok')::boolean) into n from generate_series(540, 1110, 30) t, generate_series(1, 5);
  perform tt.ok(n = 80, 'التحاليل: 20 وقتاً × 4 أشخاص كما كتب المخبر، والخامس مرفوض: ' || n);
  j := public.dr_ask((select id from public.listings where name = 'صالون مزدحم'), null, '0999000113', true); perform public.dr_hours(j->>'token', h); perform public.dr_staff(j->>'token', '[{"i":1,"n":"أ","o":[]},{"n":"ب","o":[]}]'); perform public.dr_set(j->>'token', '0999000113', 30, 14, false, '', false); update dorak.desks set status = 'live' where card_key = j->>'key'; k := j->>'key';
  select count(*) filter (where (public.dr_book(k, d, t, 30)->>'ok')::boolean) into n from generate_series(540, 1110, 30) t, generate_series(1, 3);
  perform tt.ok(n = 40, 'دورك: 20 وقتاً × من يعملان، والثالث مرفوض: ' || n);
  j := public.hj_ask((select id from public.listings where name = 'فندق مزدحم'), null, '0999000114', 'hotel', true);
  j := j || public.hj_set(j->>'token', '{"phone":"0999000114","kind":"hotel","units":[{"n":"غرفة","q":50,"p":null}],"parts":[],"off":[],"ahead":180,"note":"","paused":false}'); update hajz.desks set status = 'live' where card_key = j->>'key'; k := j->>'key'; u := (j->'units'->0->>'i')::int;
  select count(*) filter (where (public.hj_book(k, u, d, d + 1)->>'ok')::boolean) into n from generate_series(1, 52);
  perform tt.ok(n = 50, 'احجز يومك: 50 غرفة كما كتب الفندق، وما بعدها مرفوض: ' || n);
  perform tt.ok(not exists (select 1 from private.rate_hits where bucket ~ '_book_[0-9]'), 'لا حدّ لكل محل');
end $$;
\echo ALL OWNER-SETS-BOOKINGS TESTS PASSED
rollback;
