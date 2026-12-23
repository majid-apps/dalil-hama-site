-- اختبار لجان الأحياء (0033…0040) وowner_delete على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى (rollback)،
-- ويطبع «ALL LAJNA TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
delete from private.rate_hits;

do $$
declare tk text; mt text := 'member_token_0123456789'; key text; r jsonb; ids bigint[]; i int; ref1 text; b1 int; b2 int; cid int;
begin
  insert into lajna.committees (slug, name) values ('tst-1', 'لجنة اختبار') returning id into cid;
  insert into lajna.campaigns (committee_id, kind, title) values (cid, 'mazout', 'مازوت');
  tk := split_part(lajna.new_chair('tst-1', 'رئيس'), '#a=', 2);
  select reg_key into key from lajna.committees where id = cid;
  perform tt.ok((public.lj_me(tk) ->> 'role') = 'chair' and (public.lj_me(tk) ->> 'open')::boolean, 'رابط الرئيس');
  perform tt.ok(public.lj_info('tst-1', 'خطأ') ->> 'error' = 'not_found' and public.lj_info('tst-1', key) ->> 'name' = 'لجنة اختبار', 'رابط التسجيل بالسرّ وحده');
  for i in 1..5 loop
    r := public.lj_register('tst-1', key, 'اسم ثلاثي رقم' || i, '0301000000' || i, '094400000' || i, i, 'بناء ' || i, 'شارع');
    perform tt.ok((r ->> 'ok')::boolean, 'تسجيل ' || i);
  end loop;
  perform tt.ok(public.lj_register('tst-1', key, 'اسم ثلاثي مكرر', '٠٣٠١٠٠٠٠٠٠١', '0944000001', 2, 'بناء', '') ->> 'error' = 'dup', 'الرقم الوطني المكرر مرفوض (بأرقام هندية)');
  perform tt.ok(public.lj_register('tst-1', key, 'اسم ناقص', '03010000009', '0944000001', 2, 'بناء', '') ->> 'error' = 'name', 'الاسم الثلاثي إلزامي');

  -- الدفعة الأولى: اسمان، إبلاغ وتأكيد
  r := public.lj_batch_create(tk, '', 100, 2, 'time', 'صهريج', null, 'مكان', 'غداً', '50 ليتراً');
  b1 := (r ->> 'batch')::int;
  perform tt.ok((r ->> 'n')::int = 2, 'دفعة من اسمين');
  select array_agg(id order by id), min(ref) filter (where nid = '03010000001') into ids, ref1 from lajna.regs where batch_id = b1;
  perform public.lj_notified(tk, ids);
  perform tt.ok((select bool_and((x ->> 'notified')::boolean) from jsonb_array_elements(public.lj_list(tk, 'batch') -> 'rows') x), 'أُبلغوا');
  perform tt.ok((public.lj_my_confirm('tst-1', key, ref1) ->> 'ok')::boolean and (public.lj_my('tst-1', key, ref1) ->> 'confirmed')::boolean, 'أكّد من رابطه');

  -- الاستلام: رسالة الدور لا تُحسب طلباً للتأكيد
  update lajna.regs set notified_at = now() - interval '1 hour' where id = any(ids);
  perform public.lj_mark(tk, ids, 'delivered');
  perform tt.ok((select bool_and(not (x ->> 'notified')::boolean) from jsonb_array_elements(public.lj_list(tk, 'delivered') -> 'rows') x), 'بعد الاستلام: لم يُطلب التأكيد بعد');
  update lajna.regs set notified_at = delivered_at + interval '1 minute' where id = any(ids);
  perform tt.ok((select bool_and((x ->> 'notified')::boolean) from jsonb_array_elements(public.lj_list(tk, 'delivered') -> 'rows') x), 'طُلب التأكيد');
  perform public.lj_mark(tk, ids, 'batch');
  perform tt.ok((select bool_and((x ->> 'notified')::boolean and x ->> 'batch_id' = b1::text) from jsonb_array_elements(public.lj_list(tk, 'batch') -> 'rows') x)
                and (public.lj_my('tst-1', key, ref1) ->> 'confirmed')::boolean, 'التراجع عن الاستلام يُبقي الدفعة والتأكيد');

  -- العودة إلى الانتظار ثم دفعة جديدة: بداية جديدة
  perform public.lj_mark(tk, ids, 'waiting');
  perform tt.ok((select count(*) = 5 and bool_and(not (x ->> 'confirmed')::boolean and not (x ->> 'notified')::boolean and x ->> 'batch_id' is null)
                   from jsonb_array_elements(public.lj_list(tk, 'waiting') -> 'rows') x), 'العائد إلى الانتظار بلا تأكيد ولا إبلاغ');
  update lajna.regs set notified_at = now() where id = ids[1];   -- صفحة قديمة عند عضو آخر
  r := public.lj_batch_create(tk, '', null, 5, 'family');
  b2 := (r ->> 'batch')::int;
  perform tt.ok((r ->> 'n')::int = 5 and (select bool_and(not (x ->> 'confirmed')::boolean and not (x ->> 'notified')::boolean and x ->> 'batch_id' = b2::text)
                   from jsonb_array_elements(public.lj_list(tk, 'batch') -> 'rows') x), 'الدفعة الجديدة تبدأ بلا تأكيد ولا إبلاغ');
  perform tt.ok(public.lj_batch_create(tk, '', null, 5) ->> 'error' = 'empty', 'لا دفعة فارغة');
  perform tt.ok((public.lj_status('tst-1', key, '03010000001') ->> 'status') = 'batch' and not (public.lj_status('tst-1', key, '03010000001') ->> 'confirmed')::boolean, 'المستفيد يرى دوره الجديد');

  -- الترتيب والبحث والاستيراد
  perform tt.ok((select array_agg((x ->> 'family')::int) = '{5,4,3,2,1}' from jsonb_array_elements(public.lj_list(tk, 'all', 'family') -> 'rows') x), 'الترتيب بعدد الأفراد');
  perform tt.ok(jsonb_array_length(public.lj_list(tk, 'all', 'time', null, '٠٣٠١٠٠٠٠٠٠٣') -> 'rows') = 1, 'بحث بالرقم الوطني');
  r := public.lj_import(tk, '[{"name":"مستورد أول","nid":"03010000011","phone":"0944111111","family":"3","bldg":"ب","street":""},{"name":"س","nid":"1"},{"name":"مكرر","nid":"03010000001","family":"2"}]');
  perform tt.ok(r @> '{"ok":true,"total":3,"added":1,"bad":[2]}', 'الاستيراد: ' || r::text);

  -- الصلاحيات
  r := public.lj_member_add(tk, substr(mt, 1, 22), 'مشرف');
  perform tt.ok((r ->> 'ok')::boolean and public.lj_me(substr(mt, 1, 22)) ->> 'role' = 'member', 'رابط عضو');
  perform public.lj_campaign_open(tk, false);
  perform tt.ok(public.lj_register('tst-1', key, 'اسم ثلاثي جديد', '03010000020', '0944000001', 2, 'بناء', '') ->> 'error' = 'closed', 'التسجيل مغلق');
  perform tt.ok((public.lj_status('tst-1', key, '03010000001') ->> 'found')::boolean, 'والاستعلام يبقى مفتوحاً');
  perform tt.ok(public.lj_list('رمز خاطئ') ->> 'error' = 'not_found' and public.lj_mark('رمز خاطئ', ids, 'waiting') ->> 'error' = 'not_found', 'لا قراءة ولا تعديل بلا رمز');
end $$;

-- owner_delete: حذف الرقم وحده، ثم البطاقة كلها، والرابط المستعمل والمنتهي
do $$
declare a bigint; b bigint; t1 text := repeat('a', 22); t2 text := repeat('b', 22); t3 text := repeat('c', 22); r jsonb;
begin
  insert into public.listings (name, phones, address, status) values ('بطاقة رقمين', array['0944777001', '0944777002'], 'عنوان', 'approved') returning id into a;
  insert into public.listings (name, phones, address, status) values ('بطاقة رقم', array['0944777003'], 'عنوان', 'approved') returning id into b;
  insert into public.owner_links (token, listing_id, phone, expires_at) values
    (private.tok_hash(t1), a, '0944777001', now() + interval '1 day'), (private.tok_hash(t2), b, '0944777003', now() + interval '1 day'),
    (private.tok_hash(t3), a, '0944777002', now() - interval '1 day');
  r := public.owner_delete(t1);
  perform tt.ok(r @> '{"ok":true,"action":"reject","card_live":true}' and (select phones from public.listings where id = a) = array['0944777002'], 'حذف رقم من رقمين يُبقي البطاقة');
  perform tt.ok(public.owner_delete(t1) @> '{"ok":true,"already":true,"card_live":true}', 'الرابط المستعمل');
  r := public.owner_delete(t2, true);
  perform tt.ok(r @> '{"ok":true,"card_live":false}' and (select status = 'rejected' and phones = '{}' from public.listings where id = b), 'حذف البطاقة كاملة');
  perform tt.ok(public.owner_delete(t3) ->> 'error' = 'expired' and public.owner_delete(repeat('z', 22)) ->> 'error' = 'not_found', 'المنتهي والمجهول');
  perform tt.ok((select count(*) from public.excluded_phones where phone in ('0944777001', '0944777003')) = 2, 'الرقمان في المستبعدة');
end $$;
rollback;
\echo ALL LAJNA TESTS PASSED
