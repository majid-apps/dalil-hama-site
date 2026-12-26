-- اختبار «خدمات أهل الحي» (0087) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; end $$;
delete from private.rate_hits;
insert into public.categories (id, name) overriding system value values (74, 'مخاتير') on conflict do nothing;
do $$
declare c bigint; v int; t text := 'device_token_aaaaaaaaa'; sl text; k text; r jsonb; g text;
begin
  insert into public.listings (name, category_id, phones, status) values ('لجنة تجربة', 74, '{0944000001}', 'approved') returning id into c;
  v := lajna.make(c);
  insert into lajna.members (committee_id, token_hash, role) values (v, lajna.hash(t), 'chair');
  perform lajna.publish();
  select slug, reg_key into sl, k from lajna.committees where id = v;
  perform tt.ok(public.lj_me(t)->>'kind' is null and public.lj_me(t)->'services' = '[]', 'لا خدمة تلقائية');
  perform tt.ok((select value->'keys'->>c::text is null and (value->>'idle')::boolean and value->>'ask' = 'تفعيل برنامج الخدمات لأهل الحي' from public.settings where key = 'prog_lajna'), 'الزر خامل');
  perform tt.ok(public.lj_register(sl, k, 'اسم ثلاثي كامل', '03010000001', '0944000001', 2, 'بناء')->>'error' = 'not_found', 'لا تسجيل قبل التفعيل');
  perform tt.ok(public.lj_batch_create(t, '', null, 5)->>'error' = 'no_service', 'لا دفعة قبل التفعيل');
  perform tt.ok((public.lj_service(t, true, 'mazout')->>'ok')::boolean, 'تفعيل المازوت');
  g := public.lj_service(t, true, '', 'أوكسجين')->>'kind';
  perform tt.ok((select value->'keys'->>c::text is not null from public.settings where key = 'prog_lajna'), 'الزر مفعّل');
  perform tt.ok(jsonb_array_length(public.lj_info(sl, k)->'services') = 2 and public.lj_info(sl, k)->>'kind' = 'mazout', 'خدمتان');
  r := public.lj_register(sl, k, 'اسم ثلاثي كامل', '03010000001', '0944000001', 2, 'بناء', '', g);
  perform tt.ok((r->>'ok')::boolean, 'تسجيل في خدمة مخصصة');
  perform tt.ok(public.lj_my(sl, k, r->>'ref')->>'title' = 'أوكسجين', 'الرابط الشخصي بعنوان خدمته');
  perform tt.ok((public.lj_me(t, g)->>'waiting')::int = 1 and (public.lj_me(t, 'mazout')->>'waiting')::int = 0, 'قوائم منفصلة');
  perform tt.ok((public.lj_batch_create(t, '', null, 5, p_kind => g)->>'n')::int = 1, 'دفعة');
  perform tt.ok((public.lj_my_confirm(sl, k, r->>'ref')->>'ok')::boolean, 'تأكيد');
  perform tt.ok(public.lj_service(t, false, g)->>'error' = 'busy', 'لا تُزال خدمة فيها أسماء');
  perform tt.ok((public.lj_service(t, false, 'mazout')->>'ok')::boolean and jsonb_array_length(public.lj_me(t)->'services') = 1, 'إيقاف الفارغة');
end $$;
select 'ALL SERVICES TESTS PASSED';
rollback;
