-- اختبار «برنامج المدرسة والمعهد» (0068) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL MADRASA TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000ee', 'nv@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000ee', 'nv@test', 'owner');
insert into public.categories (id, name, icon) values (38, 'مدارس وروضات', '🏫'), (39, 'مدرسون ومعاهد', '🎓') on conflict do nothing;
do $$
declare l1 bigint; l2 bigint; l3 bigint; l4 bigint; l5 bigint;
begin
  insert into public.listings (name, category_id, phones, status) values ('مدرسة تجربة', 38, '{0944000001}', 'approved') returning id into l1;
  insert into public.listings (name, category_id, phones, status) values ('أ. مدرّس خصوصي', 39, '{0944000002}', 'approved') returning id into l2;
  insert into public.listings (name, category_id, phones, status) values ('معهد تجربة', 39, '{0944000003}', 'approved') returning id into l3;
  perform madrasa.publish();
  perform tt.ok((select value->'cats' = '[38]' and value->'names' ? '39' and value->>'path' = '/madrasa/' and value->'page' = 'true' and is_public from public.settings where key = 'prog_madrasa'), 'الدعوة على المدارس والمعاهد');
  perform tt.ok(public.md_info(l1)->>'name' = 'مدرسة تجربة' and public.md_info(l2)->>'name' is null, 'المدرّس الخصوصي ليس منه');
  perform tt.ok(public.md_info(l3)->>'name' = 'معهد تجربة', 'المعهد من اسمه');
  -- الثانويات الفنية كالمعاهد (0082)
  insert into public.listings (name, category_id, status) values ('الثانوية الصناعية التجريبية', 39, 'approved') returning id into l4;
  insert into public.listings (name, category_id, status) values ('مدرسة الصناعة التجريبية', 39, 'approved') returning id into l5;
  perform tt.ok(public.md_info(l4)->>'name' is not null and public.md_info(l5)->>'name' is not null and (select value->'names'->'39' ? 'معهد' from public.settings where key = 'prog_madrasa'), 'الدعوة للثانويات الفنية في «مدرسون ومعاهد»');
  -- «مساجد ومعاهد شرعية» (0081): الدعوة للمعهد لا للجامع، والمسبحة للاثنين (الحملة تفتحها)
  insert into public.categories (id, name, icon) values (40, 'مساجد ومعاهد شرعية', '🕌') on conflict (id) do update set name = excluded.name;
  insert into public.listings (name, category_id, status) values ('معهد جامع تجربة', 40, 'approved') returning id into l4;
  insert into public.listings (name, category_id, status) values ('جامع تجربة الفحص', 40, 'approved') returning id into l5;
  perform tt.ok(public.md_info(l4)->>'name' = 'معهد جامع تجربة' and public.md_info(l5)->>'name' is null, 'الدعوة للمعهد الشرعي لا للجامع');
  perform tt.ok(tasbih.mosque_of('d' || l4) = 'd' || l4 and tasbih.mosque_of('d' || l5) = 'd' || l5, 'المسبحة للجامع والمعهد');
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000ee","role":"authenticated"}', true);
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000ee', true);
  perform tt.ok(not madrasa.link(-5, 'https://x.madrasa.majid.cfd/') and not madrasa.link(l1, 'https://evil.example/') and not madrasa.link(l1, 'https://evil.majid.cfd.example/'), 'لا ربط لبطاقة غير منشورة ولا لرابط غريب');
  perform tt.ok(madrasa.link(l1, 'https://x.madrasa.majid.cfd/'), 'ربط البطاقة');
  perform tt.ok((select value->'keys'->>(l1::text) ~ '^[0-9a-f]{22}$' from public.settings where key = 'prog_madrasa'), 'الزر على البطاقة وحدها');
  perform tt.ok((select public.md_open(value->'keys'->>(l1::text))->>'url' from public.settings where key = 'prog_madrasa') = 'https://x.madrasa.majid.cfd/', 'الزر يعطي رابط النسخة');
  perform tt.ok(madrasa.link(l3, 'https://y-z.majid.cfd/'), 'نسخة بنطاق مباشر');
  perform madrasa.unlink('https://y-z.majid.cfd/');
  perform madrasa.unlink('https://x.madrasa.majid.cfd/');
  perform tt.ok((select value->'keys' from public.settings where key = 'prog_madrasa') = '{}', 'فك الربط');
  perform public.madrasa_admin('power', '{"on":false}');
  perform tt.ok(public.md_info(l1)->>'error' = 'off' and (select value->>'on' from public.settings where key = 'prog_madrasa') = 'false', 'الإيقاف العام يخفي الزر');
  perform tt.ok(not has_schema_privilege('anon', 'madrasa', 'usage') and not has_function_privilege('anon', 'public.madrasa_admin(text,jsonb)', 'execute'), 'الزائر لا يصل إلى الإدارة');
end $$;
\echo ALL MADRASA TESTS PASSED
rollback;
