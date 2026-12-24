-- اختبار «أسعار المحل» (0041) و«اطلب بضاعتك» (0042) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى (rollback)،
-- ويطبع «ALL ASAAR TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
delete from private.rate_hits;
update asaar.config set max_items = 50;
do $$
declare a jsonb; b jsonb; ta text; tb text; ka text; r jsonb; v jsonb; id1 bigint; old text; l1 bigint;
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
  perform tt.ok((public.pr_view(a->>'key')->>'ok')::boolean and public.pr_me(a->>'key')->>'error' = 'not_found', 'رمز البطاقة يعرض ولا يفتح اللوحة');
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

  -- بطاقة الدليل
  update asaar.config set open = true;
  insert into public.listings (name, phones, status) values ('بطاقة تجربة', '{0944000009}', 'approved') returning id into l1;
  insert into public.owner_links (token, listing_id, phone) values (private.tok_hash('AAAAAAAAAAAAAAAAAAAAAA'), l1, '0944000009');
  perform tt.ok(public.pr_card('BBBBBBBBBBBBBBBBBBBBBB')->>'error' = 'owner' and public.pr_card(null)->>'error' = 'owner', 'رمز صاحب رقم خاطئ مرفوض');
  r := public.pr_card('AAAAAAAAAAAAAAAAAAAAAA', tb); perform tt.ok(r->>'mode' = 'link' and (select count(*) from asaar.shops where listing_id = l1) = 0, 'وصف الربط دون تنفيذه');
  r := public.pr_card('AAAAAAAAAAAAAAAAAAAAAA', tb, true); perform tt.ok((r->>'listing')::bigint = l1 and not (coalesce((select value from public.settings where key = 'prices'), '{}') ? l1::text), 'رُبط، ولا زر قبل وجود أسعار');
  perform public.pr_items(tb, '[{"name":"سكر","usd":"1"}]'); r := public.pr_rate(tb, 10000);
  perform tt.ok((select value->>l1::text from public.settings where key = 'prices' and is_public) = r->>'key', 'الزر يصل الزوار مع أول أسعار');
  perform tt.ok((public.pr_view(r->>'key')->'items'->0->>'syp')::numeric = 10000, 'زر البطاقة يعرض الليرة');
  perform tt.ok(public.pr_card('AAAAAAAAAAAAAAAAAAAAAA')->>'mode' = 'take' and public.pr_card('AAAAAAAAAAAAAAAAAAAAAA', tb)->>'mode' is null, 'جهاز آخر: يُسأل، وجهازه: يفتح مباشرة');
  old := tb; tb := public.pr_card('AAAAAAAAAAAAAAAAAAAAAA', null, true)->>'token';
  perform tt.ok(public.pr_me(old)->>'error' = 'not_found' and jsonb_array_length(public.pr_me(tb)->'items') = 1, 'استعادة اللوحة برابط صاحب الرقم مع موادها');
  perform public.pr_card_off(tb); perform tt.ok(not ((select value from public.settings where key = 'prices') ? l1::text), 'إزالة الزر من البطاقة');
  r := public.pr_card('AAAAAAAAAAAAAAAAAAAAAA', null, true); perform tt.ok(r->>'name' = 'بطاقة تجربة' and r->>'phone' = '0944000009' and (r->>'token') is not null, 'لوحة جديدة باسم البطاقة ورقمها');
  update public.owner_links set expires_at = now() - interval '1 day' where listing_id = l1; perform tt.ok(public.pr_card('AAAAAAAAAAAAAAAAAAAAAA')->>'error' = 'expired', 'رابط منتهٍ');
  begin perform public.admin_prices(l1, true); raise exception 'FAIL: admin_prices بلا إدارة'; exception when insufficient_privilege then null; end;
  delete from public.listings where id = l1; perform tt.ok((public.pr_me(r->>'token')->>'ok')::boolean, 'حذف البطاقة لا يحذف اللوحة');

  set local role anon;
  begin perform 1 from asaar.shops; raise exception 'FAIL: anon قرأ الجدول'; exception when insufficient_privilege then null; end;
  begin perform asaar.state(1); raise exception 'FAIL: anon استدعى state'; exception when insufficient_privilege then null; end;
  reset role; perform tt.ok(true, 'الزائر لا يصل إلى الجداول ولا الدوال الداخلية');
end $$;
-- «اطلب بضاعتك» (0042)
do $$
declare l1 bigint; l2 bigint; r jsonb; v jsonb; t1 text; t2 text; adm uuid := gen_random_uuid(); sid int; pr jsonb;
begin
  delete from private.rate_hits;
  insert into public.categories (id, name, icon) values (7, 'مطاعم', '🍽') on conflict do nothing;
  insert into public.listings (name, phones, status, category_id) values ('مطعم تجربة', '{0944000021}', 'approved', 7) returning id into l2;
  perform tt.ok(public.pr_ask(l2)->>'kind' = 'meal' and public.pr_ask(l2, null, true, '0944000021')->>'kind' = 'meal' and asaar.kind(9) = 'food' and asaar.kind(null) = 'goods', 'نوع البطاقة');
  insert into public.listings (name, phones, status) values ('بقالية تجربة', '{0944000011}', 'approved') returning id into l1;
  insert into public.listings (name, phones, status) values ('بطاقة مرشحة', '{0944000012}', 'pending') returning id into l2;
  insert into auth.users (id, email) values (adm, 't@example.com'); insert into public.admins (user_id, email, role) values (adm, 't@example.com', 'owner');
  perform tt.ok(public.pr_ask(l2)->>'error' = 'card_gone', 'بطاقة غير منشورة لا تُطلب');
  r := public.pr_ask(l1); perform tt.ok(r->>'mode' = 'new' and not exists (select 1 from asaar.shops where want_id = l1), 'وصف الطلب دون إنشاء');
  perform tt.ok(public.pr_ask(l1, null, true, '013222')->>'error' = 'mobile', 'رقم الجوال لازم');
  t1 := public.pr_ask(l1, null, true, '0944000011')->>'token'; t2 := public.pr_ask(l1, null, true, '0999999999')->>'token';
  perform tt.ok(public.pr_send(t1)->>'error' = 'empty', 'لا يُرسل بلا بضاعة');
  r := public.pr_items(t1, '[{"name":"رز","unit":"كيلو","lira":"18500"},{"name":"زيت","usd":"2"}]');
  perform tt.ok((r->'items'->0->>'syp')::numeric = 18500 and r->'items'->1->'syp' = 'null'::jsonb, 'سعر بالليرة مباشرة بلا سعر صرف');
  v := public.pr_view(r->>'key'); perform tt.ok(jsonb_array_length(v->'items') = 1 and (v->>'ready')::boolean, 'مادة الدولار بلا سعر صرف لا تظهر للزبون');
  perform public.pr_rate(t1, 13500); perform public.pr_shop(t1, 'بقالية تجربة', '0944000011', 1000, 'ل.س'); v := public.pr_view(r->>'key');
  perform tt.ok((v->'items'->0->>'syp')::numeric = 18500 and (v->'items'->1->>'syp')::numeric = 27000, 'سعر الصرف والتقريب لا يغيّران سعر الليرة');
  perform tt.ok((v - 'at')::text !~ 'usd|lira|rate|step|13500|want|token', 'لا دولار ولا بيانات داخلية في جواب الزبون');
  perform tt.ok(public.pr_items(t1, '[{"name":"س","lira":"0"}]')->>'error' = 'usd' and public.pr_items(t1, '[{"name":"س","lira":"-5"}]')->>'error' = 'usd', 'سعر ليرة خاطئ');
  r := public.pr_items(t1, '[{"name":"زيت","lira":"30000"}]'); perform tt.ok(r->'items'->1->'usd' = 'null'::jsonb and (r->'items'->1->>'syp')::numeric = 30000, 'تحويل مادة من الدولار إلى الليرة');
  perform tt.ok(public.pr_order(t1, true, ' داخل  المدينة ', 'ab12 cd34', 'أحمد')->>'sham' = 'ab12cd34' and public.pr_order(t1, true, '', '<b>', '')->>'error' = 'order_bad', 'التوصيل وشام كاش');
  v := public.pr_view(r->>'key'); perform tt.ok((v->>'deliver')::boolean and v->>'deliver_note' = 'داخل المدينة' and v->>'sham' = 'ab12cd34', 'يصلان إلى الزبون');
  -- صورة شام كاش (0043)
  perform tt.ok(v->'sham_pic' = 'null'::jsonb and public.pr_sham(r->>'key')->>'error' = 'not_found', 'لا صورة بعد');
  perform tt.ok(public.pr_sham_set(t1, 'data:image/svg+xml;base64,AAAA')->>'error' = 'pic' and public.pr_sham_set(t1, 'data:image/png;base64,AA"onerror=')->>'error' = 'pic'
    and public.pr_sham_set(t1, 'https://example.com/x.png')->>'error' = 'pic' and public.pr_sham_set(t1, 'data:image/png;base64,' || repeat('A', 200000))->>'error' = 'pic'
    and public.pr_sham_set('AAAAAAAAAAAAAAAAAAAAAA', '')->>'error' = 'not_found', 'صورة غير صالحة أو كبيرة أو بلا رمز صاحبها');
  perform tt.ok((public.pr_sham_set(t1, 'data:image/png;base64,AAAA')->>'ok')::boolean, 'حفظ الصورة');
  perform tt.ok(public.pr_sham(r->>'key')->>'img' = 'data:image/png;base64,AAAA', 'الصورة تصل إلى الزبون');
  v := public.pr_view(r->>'key'); perform tt.ok(length(v->>'sham_pic') = 12 and v::text !~ 'base64' and public.pr_me(t1)::text !~ 'base64', 'لا تُرسل مع قائمة الأسعار');
  perform tt.ok(public.pr_items(t1, '[{"name":"رز","sect":" حبوب ","lira":"18500"}]')->'items'->0->>'sect' = 'حبوب', 'قسم الصنف');
  perform tt.ok(public.pr_items(t1, '[{"name":"رز","lira":"18500"}]')->'items'->0->>'sect' = 'حبوب' and public.pr_view(r->>'key')->'items'->0->>'sect' = 'حبوب', 'قائمة بلا قسم لا تمسحه، ويصل إلى الزبون');
  perform tt.ok(public.pr_items(t1, jsonb_build_array(jsonb_build_object('name', 'س', 'lira', '5', 'sect', repeat('س', 31))))->>'error' = 'item_name', 'قسم طويل');
  perform tt.ok(public.pr_sham_set(t1, '')->'sham_pic' = 'null'::jsonb, 'إزالة الصورة');
  perform tt.ok(public.pr_sham(r->>'key')->>'error' = 'not_found', 'ولا تصل بعدها');

  pr := (select value from public.settings where key = 'prices');
  r := public.pr_send(t1); perform tt.ok(r->>'sent_at' is not null and r->'listing' = 'null'::jsonb, 'أُرسل للإدارة');
  perform tt.ok(not (coalesce((select value from public.settings where key = 'prices'), '{}') ? l1::text), 'لا يظهر على البطاقة قبل الموافقة');
  begin perform public.admin_goods(); raise exception 'FAIL: admin_goods بلا إدارة'; exception when insufficient_privilege then null; end;
  begin perform public.admin_goods_decide(1, l1, true); raise exception 'FAIL: decide بلا إدارة'; exception when insufficient_privilege then null; end;
  perform public.pr_items(t2, '[{"name":"غش","lira":"1"}]'); perform public.pr_send(t2);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', adm, 'role', 'authenticated')::text, true);
  v := public.admin_goods(); perform tt.ok(jsonb_array_length(v) = 2 and v->0->>'phone' = '0944000011' and v->0->'card_phones' ? '0944000011' and (v->0->>'items')::int = 2, 'الإدارة ترى الطلبين والرقمين');
  sid := (v->0->>'id')::int;
  perform tt.ok(public.admin_goods_decide(sid, l2, true)->>'error' = 'gone', 'بطاقة غير التي رآها مجيد مرفوضة');
  r := public.admin_goods_decide(sid, l1, true); perform tt.ok((r->>'ok')::boolean and (select value->>l1::text from public.settings where key = 'prices') = public.pr_me(t1)->>'key', 'بعد الموافقة يظهر الزر');
  perform tt.ok(public.pr_me(t1)->'want' = 'null'::jsonb and (public.pr_me(t1)->>'listing')::bigint = l1, 'والطلب انتهى');
  perform tt.ok(public.admin_goods_decide((v->1->>'id')::int, l1, true)->>'error' = 'taken' and (public.admin_goods()->0->>'taken')::boolean, 'لوحة ثانية للبطاقة نفسها لا تُنشر');
  r := public.admin_goods_decide((v->1->>'id')::int, l1, false); perform tt.ok((r->>'ok')::boolean and (public.pr_me(t2)->>'refused')::boolean and jsonb_array_length(public.admin_goods()) = 0, 'الرفض يصل إلى صاحب الطلب');
  perform tt.ok(public.pr_ask(l1)->>'error' = 'taken' and public.pr_send(t2)->>'error' = 'taken' and (public.pr_ask(l1, t1)->>'listing')::bigint = l1, 'بطاقة لها بضاعة: صاحبها يفتحها وغيره لا');
end $$;
\echo ALL ASAAR TESTS PASSED
rollback;
