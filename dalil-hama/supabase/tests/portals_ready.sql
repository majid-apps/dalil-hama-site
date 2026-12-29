-- اختبار 0099: حدود البوابات قبل النشر. يُشغَّل داخل معاملة تُلغى.
begin;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000099aa', 't99@local.test');
insert into public.admins (user_id, email, role) values ('00000000-0000-0000-0000-0000000099aa', 't99@local.test', 'owner');
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000099aa', true),
       set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-0000000099aa","role":"authenticated"}', true);
do $$
declare r jsonb; long text := repeat('ملاحظة ', 40); n int;
begin
  for i in 1..310 loop
    perform public.darb_add(jsonb_build_object('kind', 'offer', 'phone', '0944' || lpad(i::text, 6, '0'), 'to', 'دمشق', 'note', 'x'));
  end loop;
  select jsonb_array_length(public.darb_admin('ads', '{}') -> 'ads') into n;
  if n < 310 then raise exception 'FAIL: الإدارة ترى % إعلاناً فقط', n; end if;
  foreach r in array array[public.darb_add(jsonb_build_object('kind', 'offer', 'phone', '0933000001', 'to', 'دمشق', 'note', long)),
    public.shahn_add(jsonb_build_object('kind', 'truck', 'phone', '0933000001', 'to', 'حلب', 'note', long)),
    public.amal_add(jsonb_build_object('kind', 'need', 'phone', '0933000001', 'title', 'تجربة', 'note', long))] loop
    if not (r->>'ok')::boolean then raise exception 'FAIL: ملاحظة طويلة رُفضت %', r; end if;
  end loop;
  select min(char_length(note)) into n from (select note from darb.ads where phone = '0933000001' union all select note from shahn.ads where phone = '0933000001' union all select note from amal.ads where phone = '0933000001') x;
  if n < 270 then raise exception 'FAIL: الملاحظة قُصّت عند %', n; end if;
  if exists (select 1 from private.rate_limits where kind in ('amal_post', 'souq_post', 'darb_post', 'shahn_post') and max_hits < 100) then raise exception 'FAIL: حد النشر اليومي'; end if;
  raise notice 'ALL PORTALS_READY TESTS PASSED';
end $$;
rollback;
