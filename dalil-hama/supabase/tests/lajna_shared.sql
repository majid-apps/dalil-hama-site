-- اختبار بطاقتين للجنة واحدة (0086) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
delete from private.rate_hits;
insert into public.categories (id, name) overriding system value values (74, 'مخاتير') on conflict do nothing;
insert into public.listings (id, name, category_id, phones, status) overriding system value values
  (39202, 'رئيس لجنة', 74, '{0944000002}', 'approved'), (39204, 'مختار', 74, '{0944000004}', 'approved');
select lajna.make(39202), lajna.make(39204);
insert into lajna.members (committee_id, token_hash, role)
  select id, lajna.hash(case card_id when 39202 then 'device_token_aaaaaaaaa' else 'device_token_bbbbbbbbb' end), 'chair' from lajna.committees where card_id in (39202, 39204);
create temp table k as select card_id, card_key from lajna.committees where card_id in (39202, 39204);
\i migrations/0086_lajna_shared.sql
select tt.ok((select count(*) from lajna.committees where card_id in (39202, 39204)) = 1, 'لجنة واحدة');
select tt.ok((lajna.who('device_token_aaaaaaaaa')).committee_id = (lajna.who('device_token_bbbbbbbbb')).committee_id, 'الرابطان يفتحان القائمة نفسها');
select tt.ok((public.lj_page(null, card_key))->>'card' = card_id::text and (public.lj_page(null, card_key))->>'committee' = 'true', 'رمز كل بطاقة') from k;
select tt.ok((public.lj_page(39204))->>'committee' = 'true', 'صفحة البطاقة الثانية');
select tt.ok((select value->'keys'->>card_id::text from public.settings where key = 'prog_lajna') = card_key, 'الزر على البطاقتين') from k;
select tt.ok((public.lj_ask(39204, '0944000004', 'device_token_ccccccccc'))->>'error' = 'taken', 'لا لجنة ثانية للبطاقة');
select 'ALL SHARED TESTS PASSED';
rollback;
