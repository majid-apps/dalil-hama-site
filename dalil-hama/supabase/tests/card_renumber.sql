-- اختبار «تغيير رقم بطاقة» (0053) على قاعدة تجريبية محلية فقط. كل شيء داخل معاملة تُلغى.
\set ON_ERROR_STOP 1
begin;
create schema tt; grant usage on schema tt to public;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
create function tt.id(t text) returns bigint language sql as $$ select id from public.listings where name = t $$;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'cr@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'cr@test', 'owner');
insert into public.categories (id, name, icon) values (4, 'صيدليات', '💊'), (34, 'مهندسون', '📐') on conflict do nothing;
do $$ begin
  begin perform public.admin_card_renumber(1, 2); perform tt.ok(false, 'زائر'); exception when insufficient_privilege then perform tt.ok(true, 'الزائر ممنوع'); end;
end $$;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}', true);
insert into public.listings (name, category_id, status) values ('تجربة أ', 4, 'approved'), ('تجربة ب', 34, 'approved');
select tt.ok(public.admin_card_renumber(tt.id('تجربة أ'), 700) ->> 'error' = 'first', 'قبل ترقيم الدليل: يرفض');
select public.admin_card_numbers(true) - 'groups';
delete from public.settings where key in ('duty', 'hours', 'card_moves');
select tt.id('تجربة أ') a, tt.id('تجربة ب') b \gset
insert into public.settings (key, value) values ('hours', jsonb_build_object(:'a', '24')), ('duty', jsonb_build_object('ids', jsonb_build_array(:a, :b), 'days', '{}'::jsonb));
insert into public.listing_stats (listing_id, calls) values (:a, 5), (:b, 9) on conflict (listing_id) do update set calls = excluded.calls;
insert into public.listings (name, category_id, admin_note) values ('جارتهما', 4, format('جانب #%s وقرب #%s و#%s0 وبلاغ #%s', :a, :b, :a, :a));
select tt.ok(public.admin_card_renumber(:a, 700) @> '{"ok": true, "id": 700}', 'إلى رقم فارغ');
select tt.ok(tt.id('تجربة أ') = 700 and (select calls from public.listing_stats where listing_id = 700) = 5, 'البطاقة وإحصاءاتها');
select tt.ok((select value from public.settings where key = 'hours') = '{"700": "24"}' and (select value -> 'ids' from public.settings where key = 'duty') = jsonb_build_array(700, :b), 'الإعدادات تتبع');
select tt.ok((select admin_note from public.listings where name = 'جارتهما') = format('جانب #700 وقرب #%s و#%s0 وبلاغ #%s', :b, :a, :a), 'الملاحظات تتبع بلا خلط');
select tt.ok(public.cards_moved(array[:a]) = jsonb_build_object(:'a', 700), 'الرابط القديم');
select tt.ok(exists (select 1 from private.tombstones where listing_id = :a) and not exists (select 1 from private.tombstones where listing_id = 700), 'مزامنة الزوار');
select public.admin_card_renumber(700, :b) r \gset
select tt.ok(:'r'::jsonb ->> 'error' = 'taken' and :'r'::jsonb ->> 'name' = 'تجربة ب' and tt.id('تجربة أ') = 700, 'رقم مأخوذ: يسأل ولا يغيّر');
select tt.ok((public.admin_card_renumber(700, :b, true) ->> 'ok')::boolean, 'تبادل');
select tt.ok(tt.id('تجربة أ') = :b and tt.id('تجربة ب') = 700, 'تبادلتا الرقمين');
select tt.ok((select array_agg(calls order by listing_id) from public.listing_stats where listing_id in (700, :b)) = array[9, 5], 'إحصاءات كلٍّ معها');
select tt.ok((select value ->> 'seq' from public.settings where key = 'card_moves') = '2', 'سجل التبديلات للزوار');
select public.admin_card_renumber(:b) ->> 'id' as nx \gset
select tt.ok(:nx between 4000 and 5999 and tt.id('تجربة أ') = :nx, 'التالي في مجموعتها');
select tt.ok(public.admin_card_renumber(700, 0) ->> 'error' = 'range' and public.admin_card_renumber(700, 2000000) ->> 'error' = 'range' and public.admin_card_renumber(700, 700) ->> 'error' = 'same'
  and public.admin_card_renumber(99999999, 5) ->> 'error' = 'gone', 'أرقام غير صالحة');
select tt.ok((select changes from public.audit_log where listing_name = 'تجربة ب' and changes ? 'id' order by id desc limit 1) = jsonb_build_object('id', jsonb_build_array(:b, 700)), 'السجل');
select tt.ok(not exists (select 1 from pg_trigger where tgrelid = 'public.listings'::regclass and tgenabled = 'D'), 'المشغّلات عادت');
select 'ALL CARD RENUMBER TESTS PASSED' as result;
rollback;
