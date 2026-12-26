-- اختبار مهلة الحجز عبر منتصف الليل (0073) على قاعدة تجريبية محلية فقط. الساعة تُثبَّت على 11:50 ليلاً باستبدال today وminute داخل معاملة تُلغى.
-- يطبع «ALL LEAD TESTS PASSED».
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
delete from private.rate_hits;
create or replace function mawaed.minute() returns int language sql stable as $$ select 1430 $$;
create or replace function tahalil.minute() returns int language sql stable as $$ select 1430 $$;
create or replace function dorak.minute() returns int language sql stable as $$ select 1430 $$;
insert into public.categories (id, name) overriding system value values (2, 'عيادات وأطباء'), (5, 'مخابر وتحاليل'), (21, 'حلاقة وتجميل') on conflict do nothing;
insert into public.listings (name, category_id, status, phones) values ('عيادة ليلية', 2, 'approved', '{0999000111}'), ('مخبر ليلي', 5, 'approved', '{0999000112}'), ('صالون ليلي', 21, 'approved', '{0999000113}');
do $$
declare all_day jsonb := (select jsonb_object_agg(g::text, '[[0,1440]]'::jsonb) from generate_series(0, 6) g); j jsonb; k text; d1 date := mawaed.today() + 1; p text;
begin
  j := public.bk_ask((select id from public.listings where name = 'عيادة ليلية'), null, '0999000111', true); perform public.bk_hours(j->>'token', all_day); perform public.bk_set(j->>'token', '0999000111', 10, 14, '', false); update mawaed.desks set status = 'live' where card_key = j->>'key'; k := j->>'key';
  j := (select x from jsonb_array_elements(public.bk_view(k)->'days') x where x->>'d' = d1::text);
  perform tt.ok((j->'t'->>0)::int = 20, 'المواعيد: أول المعروض غداً 12:20 لا 12:00');
  perform tt.ok(public.bk_book(k, d1, 10)->>'error' = 'taken' and (public.bk_book(k, d1, 20)->>'ok')::boolean, 'المواعيد: الخادم يرفض ما يبدأ بعد 20 دقيقة ويقبل بعد نصف ساعة');
  j := public.lb_ask((select id from public.listings where name = 'مخبر ليلي'), null, '0999000112', true); perform public.lb_hours(j->>'token', all_day); update tahalil.desks set status = 'live' where card_key = j->>'key'; k := j->>'key';
  perform tt.ok(public.lb_book(k, d1, 15)->>'error' = 'taken' and (public.lb_book(k, d1, 30)->>'ok')::boolean, 'التحاليل: كذلك');
  j := public.dr_ask((select id from public.listings where name = 'صالون ليلي'), null, '0999000113', true); perform public.dr_hours(j->>'token', all_day); update dorak.desks set status = 'live' where card_key = j->>'key'; k := j->>'key'; p := (select slot_min::text from dorak.desks where card_key = k);
  perform tt.ok(public.dr_book(k, d1, 0)->>'error' = 'taken' and (public.dr_book(k, d1, 2 * p::int)->>'ok')::boolean, 'دورك: كذلك');
  perform tt.ok((public.dr_book(k, d1 + 1, 0)->>'ok')::boolean, 'بعد غد من أول دقيقة');
end $$;
\echo ALL LEAD TESTS PASSED
rollback;
