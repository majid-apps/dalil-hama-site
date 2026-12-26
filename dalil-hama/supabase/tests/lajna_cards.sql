-- اختبار ربط لجان الأحياء بالبطاقات (0079) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
delete from private.rate_hits;
insert into public.categories (id, name) overriding system value values (74, 'مخاتير'), (10, 'بقاليات') on conflict do nothing;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'lj@test') on conflict do nothing;
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'lj@test', 'owner') on conflict do nothing;

do $$
declare c1 bigint; c2 bigint; c3 bigint; r jsonb; k text; own text := 'owner_token_abcdefghij';
  t1 text := 'device_token_aaaaaaaaa'; t2 text := 'device_token_bbbbbbbbb';
begin
  insert into public.listings (name, category_id, phones, status) values ('لجنة حي تجربة', 74, '{0944000001}', 'approved') returning id into c1;
  insert into public.listings (name, category_id, phones, status) values ('مختار تجربة', 74, '{0944000002}', 'approved') returning id into c2;
  insert into public.listings (name, category_id, phones, status) values ('بقالية تجربة', 10, '{0944000003}', 'approved') returning id into c3;

  r := public.lj_page(c1); perform tt.ok((r->>'ok')::boolean and not (r->>'committee')::boolean and r->>'reg' is null, 'صفحة بطاقة بلا لجنة');
  perform tt.ok(public.lj_page(c3)->>'error' = 'not_found', 'بطاقة من تصنيف آخر لا صفحة لها');
  perform tt.ok(public.lj_ask(c3, '0944000003', t1)->>'error' = 'not_found', 'لا طلب من تصنيف آخر');
  perform tt.ok(public.lj_ask(c1, '123', t1)->>'error' = 'phone', 'رقم خاطئ');
  perform tt.ok((public.lj_ask(c1, '0944000001', t1)->>'ok')::boolean and public.lj_state(t1)->>'state' = 'wait', 'طلب بانتظار الموافقة');
  begin perform public.lajna_admin('list'); raise exception 'FAIL: الزائر دخل الإدارة'; exception when insufficient_privilege then perform tt.ok(true, 'الزائر لا يدخل الإدارة'); end;

  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000aa', true);
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated","email":"lj@test"}', true);
  r := public.lajna_admin('list')->'asks'->0;
  perform tt.ok((r->>'card')::bigint = c1 and not (r->>'taken')::boolean, 'الطلب عند الإدارة');
  perform tt.ok((public.lj_page(null, r->>'key')->>'ok')::boolean, 'معاينة الطلب');
  perform public.lajna_admin('decide', jsonb_build_object('id', r->'id', 'card', c1, 'ok', true));
  perform tt.ok(public.lj_state(t1)->>'state' = 'live' and public.lj_me(t1)->>'committee' = 'لجنة حي تجربة' and public.lj_me(t1)->>'role' = 'chair', 'الموافقة: رمز الجوال صار الرئيس، واسم اللجنة اسم البطاقة');
  -- الزر خامل حتى تفعّل اللجنة خدمة (0087)
  perform tt.ok((select value->'keys'->>c1::text from public.settings where key = 'prog_lajna') is null, 'الزر خامل قبل التفعيل');
  perform public.lj_service(t1, true, 'mazout');
  select value->'keys'->>c1::text into k from public.settings where key = 'prog_lajna';
  perform tt.ok(k = r->>'key', 'زر البطاقة');
  r := public.lj_page(null, k); perform tt.ok((r->>'committee')::boolean and r->>'reg' is null, 'التسجيل برابط سرّي في الأصل');
  perform tt.ok((public.lj_public(t1, true)->>'on')::boolean and public.lj_page(c1)->>'reg' is not null, 'الرئيس يفعّل التسجيل من البطاقة');
  perform tt.ok((public.lj_public(t1, false)->>'on')::boolean = false and public.lj_page(c1)->>'reg' is null, 'ويوقفه');
  perform tt.ok(public.lj_ask(c1, '0944000009', t2)->>'error' = 'taken', 'لا طلب ثانٍ على لجنة قائمة');

  -- رابط صاحب الرقم
  insert into public.owner_links (listing_id, phone, token, expires_at) values (c2, '0944000002', private.tok_hash(own), now() + interval '1 day');
  perform tt.ok((public.lj_card(own)->>'card')::bigint = c2 and not exists (select 1 from lajna.committees where card_id = c2), 'فتح الرابط وحده لا ينشئ شيئاً');
  perform tt.ok((public.lj_card(own, t2)->>'ok')::boolean and public.lj_me(t2)->>'committee' = 'مختار تجربة', 'رابط صاحب الرقم ينشئ لوحته');
  perform tt.ok((public.lj_card(own, t2)->>'ok')::boolean, 'الجوال نفسه يعيده');
  perform tt.ok(public.lj_card(own, 'device_token_ccccccccc')->>'error' = 'taken', 'لا يأخذ لجنة لها رئيس');
  perform tt.ok((public.lajna_admin('list', jsonb_build_object('card', c2))->'card'->>'text') is not null, 'حال البطاقة');
  perform public.lajna_admin('off', jsonb_build_object('card', c2));
  perform tt.ok(public.lj_me(t2)->>'role' = 'chair' and (select value->'keys'->>c2::text from public.settings where key = 'prog_lajna') is null, 'الإزالة تخفي الزر وتبقي اللوحة');
  perform public.lajna_admin('power', '{"on":false}');
  perform tt.ok(public.lj_page(c1)->>'error' = 'off' and (select value->>'on' from public.settings where key = 'prog_lajna') = 'false', 'إيقاف البرنامج');
  -- 0080: رابط رئيس جديد يلغي القديم، وحدّ طلبات البطاقة الواحدة
  perform public.lajna_admin('power', '{"on":true}');
  k := split_part(lajna.new_chair(c1::text), '#a=', 2);
  perform tt.ok(public.lj_me(t1)->>'error' = 'not_found' and public.lj_me(k)->>'role' = 'chair', 'رابط رئيس جديد يلغي السابق');
  delete from private.rate_hits;
  for i in 1..5 loop perform public.lj_ask(c1 + 0, '0944000001', 'device_token_ddddddd' || lpad(i::text, 2, '0')); end loop;
  insert into public.listings (name, category_id, phones, status) values ('مختار ثالث', 74, '{0944000004}', 'approved') returning id into c3;
  for i in 1..5 loop r := public.lj_ask(c3, '0944000004', 'device_token_eeeeeee' || lpad(i::text, 2, '0')); end loop;
  delete from private.rate_hits;
  perform tt.ok(public.lj_ask(c3, '0944000004', 'device_token_fffffffff')->>'error' = 'rate', 'خمسة طلبات منتظرة للبطاقة');
  create temp table card_map (old bigint primary key, new bigint not null unique) on commit drop;
  insert into card_map values (36786, 114);
  perform tt.ok(private.map_setting('fajr_girls', '{"36786":1056}') = '{"114":1056}'::jsonb, 'fajr_girls ينتقل مع رقم البطاقة');
  raise notice 'ALL LAJNA CARD TESTS PASSED';
end $$;
rollback;
