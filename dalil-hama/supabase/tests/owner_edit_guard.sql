-- اختبار 0069 على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى، ويطبع «ALL OWNER-EDIT-GUARD TESTS PASSED» إن نجح.
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
do $$
declare
  c bigint; att bigint; vic bigint; vic2 bigint; t text := repeat('e', 40); th text; r jsonb;
begin
  delete from private.rate_hits;
  insert into public.categories (name, icon) values ('تصنيف اختبار 0069', 'x') returning id into c;
  insert into public.listings (name, category_id, phones, status, source)
    values ('محل المهاجم', c, array['0933000001'], 'approved', 'admin') returning id into att;
  insert into public.listings (name, category_id, phones, status, source)
    values ('ضحية وحيدة الرقم', c, array['0933000002'], 'approved', 'admin') returning id into vic;
  insert into public.listings (name, category_id, phones, status, source)
    values ('ضحية برقمين', c, array['0933000003', '0933000004'], 'approved', 'admin') returning id into vic2;
  th := private.tok_hash(t);
  insert into public.owner_links (token, listing_id, phone, expires_at) values (th, att, '0933000001', now() + interval '1 day');

  -- الهجوم: تحويل رقم بطاقة المهاجم إلى رقم ضحية حيّة — يجب أن يُرفض
  r := public.owner_edit(t, null, null, null, '0933000002');
  if coalesce(r ->> 'error', '') <> 'phone_in_use' then raise exception 'FAIL: rebind to victim allowed: %', r; end if;
  if (select phones from public.listings where id = att) <> array['0933000001'] then raise exception 'FAIL: attacker card changed'; end if;
  if (select phones from public.listings where id = vic) <> array['0933000002'] then raise exception 'FAIL: victim card changed'; end if;

  -- الهجوم على رقم من بطاقة متعددة الأرقام — يُرفض أيضاً
  r := public.owner_edit(t, null, null, null, '0933000003');
  if coalesce(r ->> 'error', '') <> 'phone_in_use' then raise exception 'FAIL: rebind to multi-phone victim allowed: %', r; end if;

  -- بعد الرفض: الحذف لا يمسّ إلا رقم بطاقة المهاجم نفسها
  r := public.owner_delete(t, false);
  if not (r ->> 'ok')::boolean then raise exception 'FAIL: owner_delete: %', r; end if;
  if (select status from public.listings where id = vic) <> 'approved'
     or (select status from public.listings where id = vic2) <> 'approved'
     or (select phones from public.listings where id = vic) <> array['0933000002']
     or (select phones from public.listings where id = vic2) <> array['0933000003', '0933000004'] then
    raise exception 'FAIL: victims affected by delete';
  end if;
  if exists (select 1 from public.excluded_phones where phone in ('0933000002', '0933000003')) then
    raise exception 'FAIL: victim number excluded';
  end if;
  if not exists (select 1 from public.excluded_phones where phone = '0933000001') then
    raise exception 'FAIL: attacker own number not excluded on delete';
  end if;

  -- السلوك الطبيعي: صاحبها يغيّر رقمه إلى رقم جديد غير مسجّل — يُقبل
  delete from private.rate_hits;
  insert into public.listings (name, category_id, phones, status, source)
    values ('محل شرعي', c, array['0933000050'], 'approved', 'admin') returning id into att;
  th := private.tok_hash('legit-edit-token-aaaaaaaa');
  insert into public.owner_links (token, listing_id, phone, expires_at) values (th, att, '0933000050', now() + interval '1 day');
  r := public.owner_edit('legit-edit-token-aaaaaaaa', null, null, null, '0933000099');
  if not (r ->> 'ok')::boolean or r ->> 'phone' <> '0933000099' then raise exception 'FAIL: legit phone change rejected: %', r; end if;
  if (select phones from public.listings where id = att) <> array['0933000099'] then raise exception 'FAIL: legit change not applied'; end if;

  -- السلوك الطبيعي: تعديل الاسم والعنوان بلا تغيير رقم
  r := public.owner_edit('legit-edit-token-aaaaaaaa', 'اسم جديد', 'عنوان جديد', null, null);
  if not (r ->> 'ok')::boolean then raise exception 'FAIL: name/address edit: %', r; end if;
  if (select name from public.listings where id = att) <> 'اسم جديد' then raise exception 'FAIL: name not saved'; end if;

  raise notice 'ALL OWNER-EDIT-GUARD TESTS PASSED';
end $$;
rollback;
