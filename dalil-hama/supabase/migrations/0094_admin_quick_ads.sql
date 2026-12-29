-- إضافة الإدارة للإعلانات الواردة على واتساب (طلب مجيد 29/12): بلا شرط عمر ولا حد ولا انتظار موافقة، وشروط الزوار كما هي. آمن للإعادة.
-- لكل برنامج دالته (يحذفها ملف drop الخاص به). يبقى شرط الجوال 09xxxxxxxx وأطوال الحقول.

create or replace function public.amal_add(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  begin
    insert into amal.ads (token_hash, kind, job, title, area, note, name, phone, status, until)
    values (encode(extensions.gen_random_bytes(32), 'hex'), p->>'kind', coalesce(nullif(p->>'job', ''), 'job'), trim(p->>'title'),
      coalesce(nullif(trim(p->>'area'), ''), 'حماة المدينة'), left(trim(coalesce(p->>'note', '')), 200), '', p->>'phone', 'live', amal.today() + 30)
    returning id into v_id;
  exception when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

-- مشوار يومي «أي وقت» لشهر
create or replace function public.darb_add(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint; t date := darb.today();
  v_from text := coalesce(nullif(trim(p->>'from'), ''), 'حماة المدينة'); v_to text := coalesce(nullif(trim(p->>'to'), ''), 'حماة المدينة');
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  begin
    insert into darb.ads (token_hash, kind, from_a, to_a, outer_trip, day, at, flex, daily, note, phone, status, until)
    values (encode(extensions.gen_random_bytes(32), 'hex'), p->>'kind', v_from, v_to, darb.outside(v_from) or darb.outside(v_to), t, 720, 1440, true,
      left(trim(coalesce(p->>'note', '')), 120), p->>'phone', 'live', t + 30)
    returning id into v_id;
  exception when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.shahn_add(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint; t date := shahn.today();
  v_from text := coalesce(nullif(trim(p->>'from'), ''), 'حماة المدينة'); v_to text := coalesce(nullif(trim(p->>'to'), ''), 'حماة المدينة');
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  begin
    insert into shahn.ads (token_hash, kind, from_a, to_a, outer_trip, day, at, flex, daily, note, phone, status, until)
    values (encode(extensions.gen_random_bytes(32), 'hex'), p->>'kind', v_from, v_to, shahn.outside(v_from) or shahn.outside(v_to), t, 720, 1440, true,
      left(trim(coalesce(p->>'note', '')), 120), p->>'phone', 'live', t + 30)
    returning id into v_id;
  exception when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

revoke all on function public.amal_add(jsonb), public.darb_add(jsonb), public.shahn_add(jsonb) from public, anon;
grant execute on function public.amal_add(jsonb), public.darb_add(jsonb), public.shahn_add(jsonb) to authenticated;
notify pgrst, 'reload schema';
