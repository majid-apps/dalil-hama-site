-- اختبار «أسعار المحل» (0041) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى (rollback)،
-- ويطبع «ALL ASAAR TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
delete from private.rate_hits;
do $$
declare a jsonb; b jsonb; ta text; tb text; ka text; r jsonb; v jsonb; id1 bigint; old text;
begin
  a := public.pr_new('  محل   أ ', '0944000001'); b := public.pr_new('محل ب'); ta := a->>'token'; tb := b->>'token';
  perform tt.ok(a->>'name' = 'محل أ' and ta ~ '^[A-Za-z0-9_-]{22}$' and jsonb_array_length(a->'links') = 1, 'حساب جديد ومعه رابط زبائن');
  perform tt.ok(not exists (select 1 from asaar.shops s where s.token_hash = ta or to_jsonb(s)::text like '%' || ta || '%'), 'رمز صاحب المحل مخزَّن مجزّأً فقط');
  ka := a->'links'->0->>'token';
  r := public.pr_items(ta, '[{"name":"سكر","usd":"1.1","unit":"كيلو"},{"name":"شاي","usd":"2.55"}]');
  perform tt.ok(jsonb_array_length(r->'items') = 2 and r->'items'->0->'syp' = 'null'::jsonb, 'مواد بلا سعر صرف: بلا ليرة');
  v := public.pr_view(ka); perform tt.ok(not (v->>'ready')::boolean and v->'items' = '[]'::jsonb, 'الزبون لا يرى مواد قبل سعر الصرف');
  r := public.pr_rate(ta, 13000); perform tt.ok((r->'items'->0->>'syp')::numeric = 14300 and (r->'items'->1->>'syp')::numeric = 33150, 'الحساب 1.1×13000 و2.55×13000');
  v := public.pr_view(ka);
  perform tt.ok((v->'items'->0->>'syp')::numeric = 14300, 'الزبون يرى الليرة');
  perform tt.ok((v - 'at')::text !~ 'usd|rate|13000|1\.1|2\.55|step', 'لا دولار ولا سعر صرف في جواب الزبون');
  perform tt.ok(public.pr_view(ka, (v->>'ver')::bigint) = '{"ok":true,"same":true}'::jsonb, 'لا تغيير: جواب قصير');
  perform public.pr_rate(ta, 13500);
  perform tt.ok((public.pr_view(ka, (v->>'ver')::bigint)->'items'->0->>'syp')::numeric = 14850, 'سعر الصرف الجديد يصل إلى الرابط نفسه');
  perform public.pr_shop(ta, 'محل أ', '', 500, 'ل.س'); perform tt.ok((public.pr_view(ka)->'items'->0->>'syp')::numeric = 15000, 'التقريب لأقرب 500');
  perform tt.ok(asaar.syp(0.001, 130, 100) = 100, 'التقريب لا ينزل إلى الصفر');
  perform tt.ok(public.pr_shop(ta, 'محل أ', '', 7, 'ل.س')->>'error' = 'bad', 'تقريب غير مسموح مرفوض');

  id1 := (r->'items'->0->>'id')::bigint;
  perform tt.ok(public.pr_items(tb, jsonb_build_array(jsonb_build_object('id', id1, 'name', 'x', 'usd', '9')))->>'error' = 'gone', 'محل ب لا يعدّل مادة محل أ');
  perform public.pr_item_del(tb, id1); perform public.pr_link_del(tb, (a->'links'->0->>'id')::bigint);
  perform tt.ok(jsonb_array_length(public.pr_me(ta)->'items') = 2 and (public.pr_view(ka)->>'ok')::boolean, 'ولا يحذف منه');
  perform tt.ok(jsonb_array_length(public.pr_me(tb)->'items') = 0, 'ولا يرى مواده');
  perform tt.ok(public.pr_me(ka)->>'error' = 'not_found' and public.pr_rate(ka, 1)->>'error' = 'not_found', 'رمز الزبون لا يفتح اللوحة');
  perform tt.ok(public.pr_view(ta)->>'error' = 'not_found' and public.pr_me(null)->>'error' = 'not_found', 'رمز المالك ليس رابط زبون، والفارغ مرفوض');

  perform tt.ok(public.pr_items(ta, '[{"name":"جديد","usd":"3"},{"name":"خطأ","usd":"-3"}]')->>'error' = 'usd'
    and jsonb_array_length(public.pr_me(ta)->'items') = 2, 'سطر خاطئ: لا يُحفظ شيء');
  perform tt.ok(public.pr_items(ta, jsonb_build_array(jsonb_build_object('id', id1, 'name', 'شاي', 'usd', '1')))->>'error' = 'dup', 'اسم مكرر عند التعديل');
  r := public.pr_items(ta, '[{"name":"سكر","usd":"1.2"}]');
  perform tt.ok(jsonb_array_length(r->'items') = 2 and (r->'items'->0->>'usd')::numeric = 1.2 and r->'items'->0->>'unit' = 'كيلو', 'اللصق يحدّث الموجود ويُبقي وحدته');
  perform tt.ok(public.pr_rate(ta, 0)->>'error' = 'rate_bad' and public.pr_rate(ta, 'NaN')->>'error' = 'rate_bad' and public.pr_rate(ta, null)->>'error' = 'rate_bad', 'سعر صرف خاطئ');

  r := public.pr_items(ta, (select jsonb_agg(jsonb_build_object('name', 'م' || g, 'usd', '1')) from generate_series(1, 48) g));
  perform tt.ok(jsonb_array_length(r->'items') = 50, '50 مادة');
  perform tt.ok(public.pr_items(ta, '[{"name":"زائدة","usd":"1"}]')->>'error' = 'items_full' and jsonb_array_length(public.pr_me(ta)->'items') = 50, 'الحادية والخمسون مرفوضة');
  for i in 1..19 loop r := public.pr_link_add(ta, 'رابط ' || i); end loop;
  perform tt.ok(jsonb_array_length(r->'links') = 20 and public.pr_link_add(ta, 'زائد')->>'error' = 'links_full', '20 رابطاً لا أكثر');
  update asaar.config set max_items = 60; perform tt.ok((public.pr_items(ta, '[{"name":"زائدة","usd":"1"}]')->>'ok')::boolean, 'الحد يتغير من config');

  perform public.pr_link_del(ta, (a->'links'->0->>'id')::bigint); perform tt.ok(public.pr_view(ka)->>'error' = 'not_found', 'الرابط المحذوف يتوقف');
  old := ta; ta := public.pr_rotate(ta)->>'token';
  perform tt.ok(public.pr_me(old)->>'error' = 'not_found' and (public.pr_me(ta)->>'ok')::boolean, 'تغيير رابط اللوحة');
  perform public.pr_delete(ta); perform tt.ok(not exists (select 1 from asaar.items where name = 'زائدة') and public.pr_me(ta)->>'error' = 'not_found', 'حذف الحساب يحذف مواده');
  update asaar.config set open = false; perform tt.ok(public.pr_new('ثالث')->>'error' = 'closed', 'إيقاف المحلات الجديدة');

  set local role anon;
  begin perform 1 from asaar.shops; raise exception 'FAIL: anon قرأ الجدول'; exception when insufficient_privilege then null; end;
  begin perform asaar.state(1); raise exception 'FAIL: anon استدعى state'; exception when insufficient_privilege then null; end;
  reset role; perform tt.ok(true, 'الزائر لا يصل إلى الجداول ولا الدوال الداخلية');
end $$;
\echo ALL ASAAR TESTS PASSED
rollback;
