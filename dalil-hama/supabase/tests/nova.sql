-- اختبار «نوفا للمطاعم» (0064) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL NOVA TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000ee', 'nv@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000ee', 'nv@test', 'owner');
insert into public.categories (id, name, icon) values (7, 'مطاعم مع خدمة', '🍽️'), (114, 'مطاعم سفري', '🌯') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint;
begin
  insert into public.listings (name, category_id, phones, status) values ('مطعم صالة تجربة', 7, '{0944000001}', 'approved') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('فلافل تجربة', 114, '{0944000002}', 'approved') returning id into l2;
  perform nova.publish();
  perform tt.ok((select value->'cats' = '[7]' and value->>'path' = '/nova/' and value->'page' = 'true' and is_public from public.settings where key = 'prog_nova'), 'الدعوة على «مع خدمة» وحدها');
  perform tt.ok(public.nv_info(l1)->>'name' = 'مطعم صالة تجربة' and public.nv_info(l2)->>'name' is null, 'السفري ليس منه');
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000ee","role":"authenticated"}', true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000ee', true);
  perform tt.ok(not nova.link(l2, 'https://x.mataam.majid.cfd/') and not nova.link(l1, 'https://evil.example/'), 'لا ربط لسفري ولا لرابط غريب');
  perform tt.ok(nova.link(l1, 'https://x.mataam.majid.cfd/'), 'ربط البطاقة');
  perform tt.ok((select value->'keys'->>(l1::text) ~ '^[0-9a-f]{22}$' from public.settings where key = 'prog_nova'), 'الزر على البطاقة وحدها');
  perform tt.ok((select public.nv_open(value->'keys'->>(l1::text))->>'url' from public.settings where key = 'prog_nova') = 'https://x.mataam.majid.cfd/', 'الزر يعطي رابط النسخة');
  perform nova.unlink('https://x.mataam.majid.cfd/');
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_nova') = '{}', 'فك الربط');
  perform public.nova_admin('power', '{"on":false}');
  perform tt.ok(public.nv_info(l1)->>'error' = 'off' and (select value->>'on' from public.settings where key = 'prog_nova') = 'false', 'الإيقاف العام يخفي الزر');
  perform tt.ok(not has_schema_privilege('anon', 'nova', 'usage') and not has_function_privilege('anon', 'public.nova_admin(text,jsonb)', 'execute'), 'الزائر لا يصل إلى الإدارة');
end $$;
\echo ALL NOVA TESTS PASSED
rollback;
