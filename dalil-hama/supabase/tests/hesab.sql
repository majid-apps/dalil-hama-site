-- اختبار «حسابي للشركات» (0066) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL HESAB TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000ee', 'nv@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000ee', 'nv@test', 'owner');
insert into public.categories (id, name, icon) values (36, 'شركات ومكاتب', '🏢'), (114, 'مطاعم سفري', '🌯') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint;
begin
  insert into public.listings (name, category_id, phones, status) values ('شركة تجربة', 36, '{0944000001}', 'approved') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('فلافل تجربة', 114, '{0944000002}', 'approved') returning id into l2;
  perform hesab.publish();
  perform tt.ok((select value->'cats' = '[36]' and value->>'path' = '/hesab/' and value->'page' = 'true' and is_public from public.settings where key = 'prog_hesab'), 'الدعوة على الشركات وحدها');
  perform tt.ok(public.hs_info(l1)->>'name' = 'شركة تجربة' and public.hs_info(l2)->>'name' is null, 'غير الشركة ليس منه');
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000ee","role":"authenticated"}', true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000ee', true);
  perform tt.ok(not hesab.link(l2, 'https://x.hesab.majid.cfd/') and not hesab.link(l1, 'https://evil.example/'), 'لا ربط لغير شركة ولا لرابط غريب');
  perform tt.ok(hesab.link(l1, 'https://x.hesab.majid.cfd/'), 'ربط البطاقة');
  perform tt.ok((select value->'keys'->>(l1::text) ~ '^[0-9a-f]{22}$' from public.settings where key = 'prog_hesab'), 'الزر على البطاقة وحدها');
  perform tt.ok((select public.hs_open(value->'keys'->>(l1::text))->>'url' from public.settings where key = 'prog_hesab') = 'https://x.hesab.majid.cfd/', 'الزر يعطي رابط النسخة');
  perform hesab.unlink('https://x.hesab.majid.cfd/');
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_hesab') = '{}', 'فك الربط');
  perform public.hesab_admin('power', '{"on":false}');
  perform tt.ok(public.hs_info(l1)->>'error' = 'off' and (select value->>'on' from public.settings where key = 'prog_hesab') = 'false', 'الإيقاف العام يخفي الزر');
  perform tt.ok(not has_schema_privilege('anon', 'hesab', 'usage') and not has_function_privilege('anon', 'public.hesab_admin(text,jsonb)', 'execute'), 'الزائر لا يصل إلى الإدارة');
end $$;
\echo ALL HESAB TESTS PASSED
rollback;
