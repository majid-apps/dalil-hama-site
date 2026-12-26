-- اختبار إيقاف JIT (0071) على قاعدة تجريبية محلية فقط. يطبع «ALL JIT TESTS PASSED». شغّله باتصال جديد: الإعداد يسري على الاتصالات الجديدة.
\set ON_ERROR_STOP 1
do $$
declare t timestamptz := clock_timestamp(); j jsonb; tok text; ms numeric;
begin
  if current_setting('jit') <> 'off' then raise exception 'FAIL: JIT ما زال يعمل'; end if;
  if not exists (select 1 from pg_db_role_setting s join pg_database d on d.oid = s.setdatabase where d.datname = current_database() and s.setrole = 0 and 'jit=off' = any (s.setconfig)) then
    raise exception 'FAIL: ليس محفوظاً في القاعدة'; end if;
  -- أثقل لوحة مواعيد: شهر كامل، 24 ساعة، موعد كل 10 دقائق. كانت 2.5 ثانية ومهلة الزائر 3
  delete from private.rate_hits;
  insert into public.categories (id, name) overriding system value values (2, 'عيادات وأطباء') on conflict do nothing;
  insert into public.listings (name, category_id, status, phones) values ('عيادة اختبار السرعة', 2, 'approved', '{0999000111}');
  j := public.bk_ask((select id from public.listings where name = 'عيادة اختبار السرعة'), null, '0999000111', true); tok := j->>'token';
  perform public.bk_hours(tok, (select jsonb_object_agg(g::text, '[[0,1440]]'::jsonb) from generate_series(0, 6) g));
  t := clock_timestamp(); j := public.bk_set(tok, '0999000111', 10, 30, '', false); ms := extract(epoch from clock_timestamp() - t) * 1000;
  if jsonb_array_length(j->'days') <> 30 or ms > 1000 then raise exception 'FAIL: لوحة الشهر أخذت % ms', round(ms); end if;
  raise notice 'ok: لوحة شهر كامل في % ms', round(ms);
  raise exception 'ROLLBACK_OK';
exception when others then
  if sqlerrm <> 'ROLLBACK_OK' then raise; end if;
end $$;
\echo ALL JIT TESTS PASSED
