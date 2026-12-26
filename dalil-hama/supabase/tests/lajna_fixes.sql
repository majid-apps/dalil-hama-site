-- اختبار إصلاحات اللجان (0072) على قاعدة تجريبية محلية فقط. داخل معاملة تُلغى، ويطبع «ALL LAJNA FIXES TESTS PASSED».
\set ON_ERROR_STOP 1
set client_min_messages = notice;
begin;
create schema tt;
create function tt.ok(b boolean, what text) returns void language plpgsql as $$
begin if b is distinct from true then raise exception 'FAIL: %', what; end if; raise notice 'ok: %', what; end $$;
delete from private.rate_hits;
insert into lajna.committees (slug, name) values ('tt-fix', 'اختبار');
insert into lajna.campaigns (committee_id, kind, title) select id, 'mazout', 'x' from lajna.committees where slug = 'tt-fix';
do $$
declare tok text := split_part(lajna.new_chair('tt-fix', 'ر'), 'a=', 2); k text; cid int; r jsonb; s text;
begin
  select c.reg_key, k2.id into k, cid from lajna.committees c join lajna.campaigns k2 on k2.committee_id = c.id where c.slug = 'tt-fix';
  perform tt.ok(lajna.natural('بناء ١٢، شقة 5') = lajna.natural('بناء 012، شقة ٥') and lajna.natural('بناء 2') < lajna.natural('بناء 10') and lajna.natural(null) = '' and lajna.natural('أ') = 'أ', 'مفتاح الترتيب');
  r := public.lj_register('tt-fix', k, 'أول ثان ثالث', '٠٥٠١٠٢٠٣٠٤٠', '٠٩٤٤١٢٣١٢٣', 4, 'بناء ١٢', 'شارع ٨');
  perform tt.ok((r->>'ok')::boolean and exists (select 1 from lajna.regs where campaign_id = cid and nid = '05010203040' and bldg = 'بناء 12' and street = 'شارع 8'), 'البناء والشارع بأرقام غربية');
  r := public.lj_import(tok, '[{"name":"ب ب ب","nid":"05010203041","phone":"0944","family":"9","bldg":"بناء 2"},{"name":"ج ج ج","nid":"05010203042","family":"2","bldg":"بناء ١٠"},{"name":"د د د","nid":"05010203043","family":"3","bldg":"بناء 1"},{"name":"مكرر","nid":"05010203040","family":"3","bldg":"1"},{"name":"ناقص","nid":"12","family":"3","bldg":"1"}]');
  perform tt.ok((r->>'added')::int = 3 and (r->>'total')::int = 5 and r->'bad' = '[5]'::jsonb, 'الاستيراد: المضاف والمكرر والناقص');
  select string_agg(x->>'bldg', ',' order by o) into s from jsonb_array_elements(public.lj_list(tok, 'all', 'bldg')->'rows') with ordinality t(x, o);
  perform tt.ok(s = 'بناء 1,بناء 2,بناء 10,بناء 12', 'القائمة مرتبة عددياً: ' || s);
  r := public.lj_batch_create(tok, '', 1500, 2, 'bldg');
  select string_agg(bldg, ',' order by bldg) into s from lajna.regs where batch_id = (r->>'batch')::int;
  perform tt.ok((r->>'n')::int = 2 and s = 'بناء 1,بناء 2', 'الدفعة تأخذ أول الأبنية عددياً: ' || s);
  r := public.lj_batch_create(tok, '', 0, 5, 'time');
  perform tt.ok((r->>'n')::int = 2 and not exists (select 1 from lajna.regs where campaign_id = cid and batch_id is null), 'الدفعة التالية تأخذ الباقي ولا يتكرر اسم');
  perform tt.ok(public.lj_batch_create(tok, '', 0, 5, 'time')->>'error' = 'empty', 'لا منتظر: لا دفعة فارغة');
  r := public.lj_me(tok);
  perform tt.ok((r->>'waiting')::int + (r->>'batch')::int + (r->>'delivered')::int = (select count(*) from lajna.regs where campaign_id = cid), 'مجموع الأعداد = عدد المسجَّلين');
  perform tt.ok((select max_hits from private.rate_limits where kind = 'lajna_chk') >= 600, 'حد الاستعلام والتأكيد');
  perform tt.ok(not has_function_privilege('anon', 'lajna.natural(text)', 'execute') and not has_function_privilege('anon', 'lajna.west(text)', 'execute')
    and has_function_privilege('anon', 'public.lj_register(text,text,text,text,text,int,text,text,text)', 'execute') and has_function_privilege('anon', 'public.lj_batch_create(text,text,int,int,text,text,date,text,text,text,text)', 'execute'), 'الصلاحيات كما كانت');
end $$;
\echo ALL LAJNA FIXES TESTS PASSED
rollback;
