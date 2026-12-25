-- اختبار «ترقيم البطاقات» (0050) على قاعدة تجريبية محلية فقط، والأفضل على نسخة من بيانات الدليل. كل شيء داخل معاملة تُلغى.
\set ON_ERROR_STOP 1
\timing on
begin;
create schema tt; grant usage on schema tt to public;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000aa', 'cn@test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000000aa', 'cn@test', 'owner');
create table tt.b as select id, name, phones, status, category_id, admin_note from public.listings;
create table tt.s as select * from public.listing_stats;
create table tt.set as select * from public.settings;
do $$ begin
  begin perform public.admin_card_numbers(true); perform tt.ok(false, 'زائر ينفّذ'); exception when insufficient_privilege then perform tt.ok(true, 'الزائر ممنوع'); end;
end $$;
-- قبل التنفيذ: بطاقة جديدة تأخذ رقماً مؤقتاً كالسابق
insert into public.listings (name, category_id) values ('قبل الترقيم', 4);
select tt.ok((select id from public.listings where name = 'قبل الترقيم') >= 1000000, 'قبل التنفيذ: فوق المليون');
insert into tt.b select id, name, phones, status, category_id, admin_note from public.listings where name = 'قبل الترقيم';
select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000000aa","role":"authenticated"}', true);
set local role authenticated;
select jsonb_pretty(public.admin_card_numbers() - 'groups');
reset role;
select tt.ok((select count(*) from private.card_old) = 0, 'المعاينة لا تغيّر شيئاً');
set local role authenticated;
select public.admin_card_numbers(true) - 'groups';
reset role;
create table tt.m as select b.*, coalesce(o.id, b.id) nid from tt.b b left join private.card_old o on o.old = b.id;
alter table tt.m add primary key (id); create unique index on tt.m (nid); analyze tt.m; analyze public.listings;
select tt.ok((select count(*) from public.listings) = (select count(*) from tt.b), 'العدد نفسه');
select tt.ok(not exists (select 1 from tt.m left join public.listings l on l.id = m.nid where (l.name, l.phones, l.status) is distinct from (m.name, m.phones, m.status)), 'كل بطاقة باسمها وأرقامها وحالتها');
select tt.ok(not exists (select 1 from tt.s s join tt.m on m.id = s.listing_id left join public.listing_stats n on n.listing_id = m.nid where n.calls is distinct from s.calls), 'الإحصاءات تبعت بطاقاتها');
select tt.ok(not exists (select 1 from public.listings l left join private.card_groups g on l.id between g.lo and g.hi where l.status in ('approved', 'pending') and l.category_id is not null
  and (g.k is null or (g.k <> 'own' and g.k <> private.card_group(l.category_id)))), 'كل بطاقة في مجموعتها');
select tt.ok(not exists (select 1 from public.listings where status not in ('approved', 'pending') and id < 1000000 and id not in (select new from private.card_own)), 'المخفي خارج المجموعات');
select tt.ok(not exists (select 1 from private.card_own o join tt.m on m.id = o.old where m.status in ('approved', 'pending') and m.nid <> o.new), 'الأرقام الخاصة كما طُلبت');
select tt.ok(not exists (select 1 from private.tombstones t join public.listings l on l.id = t.listing_id), 'لا بطاقة موجودة في المحذوفات');
select tt.ok(not exists (select 1 from pg_trigger where tgrelid = 'public.listings'::regclass and tgenabled = 'D'), 'المشغّلات عادت');
select tt.ok((select count(*) from tt.set s cross join lateral jsonb_array_elements(s.value -> 'items') with ordinality x(e, n) join tt.m on m.id = (e ->> 1)::bigint
  join public.settings p on p.key = 'landmarks' where s.key = 'landmarks' and (p.value -> 'items' -> (n::int - 1) ->> 1)::bigint <> m.nid) = 0, 'المعالم تتبع');
select tt.ok(not exists (select 1 from tt.set s cross join lateral jsonb_array_elements_text(s.value -> 'ids') with ordinality x(e, n) join tt.m on m.id = e::bigint
  join public.settings p on p.key = 'duty' where s.key = 'duty' and (p.value -> 'ids' ->> (n::int - 1))::bigint <> m.nid), 'المناوبة تتبع');
select tt.ok(not exists (select 1 from tt.m join public.listings l on l.id = m.nid where m.admin_note ~ 'بلاغ #12' and l.admin_note !~ 'بلاغ #12'), '«بلاغ #» لا يُمس');
select tt.ok(not exists (select 1 from tt.m join public.listings l on l.id = m.nid join tt.m t on t.id = substring(m.admin_note from '^جانب #([0-9]+)')::bigint
  where substring(l.admin_note from '^جانب #([0-9]+)')::bigint <> t.nid), 'ملاحظة «جانب #» تتبع');
-- بعد التنفيذ
insert into public.listings (name, category_id) values ('صيدلية بعد', 4), ('صيدلية بعد ٢', 4), ('بلا تصنيف', null);
select tt.ok((select array_agg(id order by id) from public.listings where name like 'صيدلية بعد%') = (select array[next - 2, next - 1] from private.card_groups where k = 'pharm'), 'الجديدة تأخذ التالي في مجموعتها');
select tt.ok((select id from public.listings where name = 'بلا تصنيف') >= 1000000, 'بلا تصنيف: رقم مؤقت');
select next as before_del from private.card_groups where k = 'pharm' \gset
delete from public.listings where name = 'صيدلية بعد ٢';
insert into public.listings (name, category_id) values ('صيدلية ثالثة', 4);
select tt.ok((select id from public.listings where name = 'صيدلية ثالثة') = :before_del, 'رقم المحذوفة لا يُعطى لغيرها');
update public.listings set category_id = 34 where name = 'بلا تصنيف';
create table tt.c as select id, name from public.listings;
select tt.ok((public.admin_card_numbers(true) ->> 'first')::boolean = false, 'المرة الثانية ليست أولى');
select tt.ok((select id from public.listings where name = 'بلا تصنيف') between 11000 and 11999, 'صار لها تصنيف: أخذت رقماً');
select tt.ok((select count(*) from tt.c join public.listings l using (id) where l.name = c.name) = (select count(*) - 1 from tt.c), 'المرة الثانية لا تمس غيرها');
insert into public.listings (id, name, category_id) values (555, 'رقم صريح', 4);
select tt.ok(exists (select 1 from public.listings where id = 555), 'الرقم الصريح يبقى (استيراد وتحديث)');
set local role anon;
select tt.ok(public.cards_moved(array[7, 6, 1011280, 1011410, 1011243]) = '{"7": 2, "6": 3, "1011280": 4, "1011410": 5, "1011243": 6}', 'الزائر: القديم ← الجديد');
select length(public.sync(now() - interval '1 minute')::text) as delta_bytes;
reset role;
select 'ALL CARD NUMBER TESTS PASSED' as result;
rollback;
