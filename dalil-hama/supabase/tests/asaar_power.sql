-- اختبار مفتاح إيقاف «اطلب بضاعتك» (0075) على قاعدة تجريبية محلية فقط. معاملة تُلغى. يطبع «ALL ASAAR POWER TESTS PASSED».
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt; grant usage on schema tt to public;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
delete from private.rate_hits;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000ab', 'ap@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000ab', 'ap@test', 'owner');
insert into public.categories (id, name) overriding system value values (10, 'بقاليات') on conflict do nothing;
insert into public.listings (name, category_id, status, phones) values ('بقالية المفتاح', 10, 'approved', '{0999000221}'), ('بقالية ثانية', 10, 'approved', '{0999000222}');
do $$
declare l bigint := (select id from public.listings where name = 'بقالية المفتاح'); l2 bigint := (select id from public.listings where name = 'بقالية ثانية'); r jsonb; t text; k text; before text; pr jsonb; f text;
begin
  r := public.pr_ask(l, null, true, '0999000221'); t := r->>'token'; k := r->>'key';
  perform public.pr_items(t, '[{"name":"سكر","lira":"14300"}]'); perform public.pr_send(t);
  begin perform public.admin_goods_power(false); perform tt.ok(false, 'زائر أوقف البرنامج'); exception when insufficient_privilege then perform tt.ok(true, 'المفتاح للمدير وحده'); end;
  perform tt.ok(not has_function_privilege('anon', 'public.admin_goods_power(boolean)', 'execute'), 'ولا يصل إليه الزائر');
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000ab","role":"authenticated"}', true);
  perform public.admin_goods_decide((select id from asaar.shops where card_key = k), l, true);
  r := public.admin_goods_power(); perform tt.ok((r->>'on')::boolean and (r->>'live')::int >= 1, 'الحال قبل الإيقاف: يعمل');
  select value into pr from public.settings where key = 'prices'; perform tt.ok(pr ? l::text and (select value from public.settings where key = 'prices_off') = 'false'::jsonb, 'الزر منشور');
  select md5(string_agg(to_jsonb(s)::text, '' order by s.id)) || (select count(*) from asaar.items) into before from asaar.shops s;
  r := public.admin_goods_power(false);
  perform tt.ok(not (r->>'on')::boolean and (select value from public.settings where key = 'prices') = '{}'::jsonb and (select value from public.settings where key = 'prices_off') = 'true'::jsonb, 'الإيقاف: لا أزرار ولا دعوات');
  perform tt.ok((select bool_and(is_public) from public.settings where key in ('prices', 'prices_off')), 'والدليل يقرأ الحال');
  perform tt.ok(public.pr_view(k)->>'error' = 'off' and public.pr_view(k, 999)->>'error' = 'off', 'صفحة الزبون متوقفة');
  perform tt.ok(public.pr_me(t)->>'error' = 'off' and public.pr_items(t, '[{"name":"x","lira":"1"}]')->>'error' = 'off' and public.pr_rotate(t)->>'error' = 'off' and public.pr_delete(t)->>'error' = 'off', 'لوحة المحل متوقفة، ولا يُحذف منها شيء');
  perform tt.ok(public.pr_ask(l2)->>'error' = 'off' and public.pr_new('جديد')->>'error' = 'off' and public.pr_card('x')->>'error' = 'off', 'لا محل جديد');
  perform tt.ok(before = (select md5(string_agg(to_jsonb(s)::text, '' order by s.id)) || (select count(*) from asaar.items) from asaar.shops s), 'البيانات كما هي حرفياً');
  r := public.admin_goods_power(true);
  perform tt.ok((r->>'on')::boolean and (select value from public.settings where key = 'prices') = pr and (select value from public.settings where key = 'prices_off') = 'false'::jsonb, 'التشغيل يعيد الأزرار نفسها');
  perform tt.ok((public.pr_view(k)->'items'->0->>'syp')::numeric = 14300 and (public.pr_me(t)->>'ok')::boolean, 'والصفحة واللوحة تعملان');
  foreach f in array array['shop_of(text)', 'publish()'] loop perform tt.ok(not has_function_privilege('anon', 'asaar.' || f, 'execute'), 'لا وصول للزائر: ' || f); end loop;
end $$;
\echo ALL ASAAR POWER TESTS PASSED
rollback;
