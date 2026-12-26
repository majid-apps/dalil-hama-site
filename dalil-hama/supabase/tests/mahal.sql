-- اختبار «دفتر محل الكهرباء» (0067) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL MAHAL TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000ee', 'nv@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000ee', 'nv@test', 'owner');
insert into public.categories (id, name, icon) values (105, 'كهرباء وطاقة شمسية', '⚡'), (114, 'مطاعم سفري', '🌯') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint;
begin
  insert into public.listings (name, category_id, phones, status) values ('محل تجربة', 105, '{0944000001}', 'approved') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('فلافل تجربة', 114, '{0944000002}', 'approved') returning id into l2;
  perform mahal.publish();
  perform tt.ok((select value->'cats' = '[105]' and value->>'path' = '/mahal/' and value->'page' = 'true' and is_public from public.settings where key = 'prog_mahal'), 'الدعوة على الكهرباء وحدها');
  perform tt.ok(public.mh_info(l1)->>'name' = 'محل تجربة' and public.mh_info(l2)->>'name' is null, 'غير محل الكهرباء ليس منه');
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000ee","role":"authenticated"}', true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000ee', true);
  perform public.mahal_admin('power', '{"on":false}');
  perform tt.ok(public.mh_info(l1)->>'error' = 'off' and (select value->>'on' from public.settings where key = 'prog_mahal') = 'false', 'الإيقاف العام يخفي الزر');
  perform tt.ok(not has_schema_privilege('anon', 'mahal', 'usage') and not has_function_privilege('anon', 'public.mahal_admin(text,jsonb)', 'execute'), 'الزائر لا يصل إلى الإدارة');
end $$;
\echo ALL MAHAL TESTS PASSED
rollback;
