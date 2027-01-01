-- دليل حماة — (طلب مجيد 1/1) 1) كل ما يُنشر من بطاقة صاحبها يظهر في «🔥 عروض» أيضاً.
-- 2) أي شخص يضيف عرضاً عاماً بلا بطاقة: لا يظهر قبل موافقة الإدارة، ولا يُربط ببطاقة ولو تطابق الرقم (الرقم المكتوب لا يثبت شيئاً).

create or replace function public.owner_posts(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record; t date := (now() at time zone 'Asia/Damascus')::date;
begin
  select * into o from private.owner_card(p_token);
  if o.err is not null then return jsonb_build_object('ok', false, 'error', o.err); end if;
  return jsonb_build_object('ok', true, 'posts', (
    select coalesce(jsonb_agg(q), '[]'::jsonb) from (
      select 'offer' as board, x->>'id' as id, x->>'t' as title from public.settings s, jsonb_array_elements(s.value->'items') x
        where s.key = 'offers' and x->>'c' = o.card::text and x->>'u' >= t::text and x->>'b' is null
      union all select 'souq', a.id::text, a.title from souq.ads a where a.phone = o.phone and a.status = 'live' and a.until >= t
        and not exists (select 1 from public.settings s, jsonb_array_elements(s.value->'items') x where s.key = 'offers' and x->>'b' is null and coalesce(x->>'s', x->>'a') = a.id::text)
      union all select 'amal', a.id::text, a.title from amal.ads a where a.phone = o.phone and a.status = 'live' and a.until >= t
      union all select 'darb', a.id::text, a.from_a || ' ← ' || a.to_a || ' ' || left(a.note, 40) from darb.ads a where a.phone = o.phone and a.status = 'live' and a.until >= t
      union all select 'shahn', a.id::text, a.from_a || ' ← ' || a.to_a || ' ' || left(a.note, 40) from shahn.ads a where a.phone = o.phone and a.status = 'live' and a.until >= t
    ) q));
end $$;

create or replace function public.owner_post(p_token text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  o record; v_board text := p->>'board'; v_id bigint; v_n int; v_days int; v_items jsonb; v_item jsonb;
  v_title text := left(btrim(regexp_replace(coalesce(p->>'title', ''), '\s+', ' ', 'g')), 80);
  v_note text := left(btrim(coalesce(p->>'note', '')), 300);
  v_pic text := coalesce(p->>'pic', '');
  v_from text := left(coalesce(nullif(btrim(p->>'from'), ''), 'حماة المدينة'), 60);
  v_to text := left(coalesce(nullif(btrim(p->>'to'), ''), 'حماة المدينة'), 60);
  t date := (now() at time zone 'Asia/Damascus')::date;
begin
  select * into o from private.owner_card(p_token);
  if o.err is not null then return jsonb_build_object('ok', false, 'error', o.err); end if;
  if v_board is null or v_board not in ('offer', 'souq', 'amal', 'darb', 'shahn') then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  if not private.allow('owner_post', 20, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if (v_board = 'souq' and exists (select 1 from souq.banned b where b.phone = o.phone))
     or (v_board = 'offer' and exists (select 1 from souq.banned b where b.phone = o.phone))
     or (v_board = 'darb' and exists (select 1 from darb.banned b where b.phone = o.phone))
     or (v_board = 'shahn' and exists (select 1 from shahn.banned b where b.phone = o.phone))
     or (v_board = 'amal' and exists (select 1 from amal.banned b where b.phone = o.phone)) then
    return jsonb_build_object('ok', false, 'error', 'banned');
  end if;
  -- قفل صف العروض: يمنع تجاوز الحد بطلبين معاً ولا يضيع عرض
  insert into public.settings (key, value, is_public) values ('offers', '{"items": []}'::jsonb, true) on conflict (key) do nothing;
  select coalesce(value->'items', '[]'::jsonb) into v_items from public.settings where key = 'offers' for update;

  if v_board = 'offer' then
    select count(*) into v_n from jsonb_array_elements(v_items) x where x->>'c' = o.card::text and x->>'u' >= t::text and x->>'b' is null;
    if v_n >= 3 then return jsonb_build_object('ok', false, 'error', 'max'); end if;
    if char_length(v_title) < 2 then return jsonb_build_object('ok', false, 'error', 'title'); end if;
  else
    execute format('select count(*) from %I.ads where phone = $1 and status = ''live'' and until >= $2', v_board) into v_n using o.phone, t;
    if v_n >= (case when v_board = 'souq' then 20 else 5 end) then return jsonb_build_object('ok', false, 'error', 'max'); end if;
  end if;

  begin
    if v_board = 'offer' then
      v_days := greatest(1, least(14, coalesce((p->>'days')::int, 7)));
      v_item := jsonb_build_object('id', 'w' || replace(gen_random_uuid()::text, '-', ''), 'c', o.card, 't', v_title, 'd', v_note, 'u', (t + v_days)::text);
      if v_pic <> '' then   -- الصورة يحملها إعلان سوق لا يظهر في قائمة السوق، ويُحذف مع العرض (x)
        insert into souq.ads (token_hash, kind, deal, cat, title, area, note, name, phone, status, until)
        values (encode(extensions.gen_random_bytes(32), 'hex'), 'offer', 'sale', 'other', left(v_title, 60), o.area, v_note, '', o.phone, 'live', t + v_days)
        returning id into v_id;
        insert into souq.pics values (v_id, 0, v_pic);
        v_item := v_item || jsonb_build_object('s', v_id, 'x', true);
      end if;
      update public.settings set value = jsonb_set(value, '{items}', v_items || v_item) where key = 'offers';
      return jsonb_build_object('ok', true);
    elsif v_board = 'souq' then
      insert into souq.ads (token_hash, kind, deal, cat, title, area, note, name, phone, status, until)
      values (encode(extensions.gen_random_bytes(32), 'hex'), p->>'kind', coalesce(nullif(p->>'deal', ''), 'sale'), coalesce(nullif(p->>'cat', ''), 'other'),
        left(v_title, 60), o.area, v_note, '', o.phone, 'live', t + 30)
      returning id into v_id;
      if v_pic <> '' then insert into souq.pics values (v_id, 0, v_pic); end if;
    elsif v_board = 'amal' then
      insert into amal.ads (token_hash, kind, job, title, area, note, name, phone, status, until)
      values (encode(extensions.gen_random_bytes(32), 'hex'), p->>'kind', 'job', v_title, o.area, v_note, '', o.phone, 'live', t + 30)
      returning id into v_id;
    else
      execute format('insert into %1$I.ads (token_hash, kind, from_a, to_a, outer_trip, day, at, flex, daily, note, phone, status, until)
        values (encode(extensions.gen_random_bytes(32), ''hex''), $1, $2, $3, %1$I.outside($2) or %1$I.outside($3), $4, 720, 1440, true, $5, $6, ''live'', $4 + 30) returning id', v_board)
        into v_id using p->>'kind', v_from, v_to, t, v_note, o.phone;
    end if;
  exception when check_violation or not_null_violation or invalid_text_representation then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  -- ما يُنشر من البطاقة يظهر في «عروض» أيضاً (مجيد 1/1). b وr: بوابته ورقمه؛ يزول من «عروض» حين يزول من بوابته
  v_item := jsonb_build_object('id', 'b' || v_board || v_id, 'c', o.card, 'd', v_note, 'u', (t + 14)::text, 'b', v_board, 'r', v_id,
    't', left(case
      when v_board = 'darb' then '🚗 ' || v_from || ' ← ' || v_to
      when v_board = 'shahn' then '📦 ' || v_from || ' ← ' || v_to
      when p->>'kind' = 'want' then 'مطلوب: ' || v_title
      when p->>'kind' = 'need' then 'مطلوب للعمل: ' || v_title
      else v_title end, 80));
  if v_board = 'souq' and v_pic <> '' then v_item := v_item || jsonb_build_object('s', v_id); end if;
  update public.settings set value = jsonb_set(value, '{items}', v_items || v_item) where key = 'offers';
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function private.unmirror_offer()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if new.status = 'live' then return new; end if;
  end if;
  update public.settings set value = jsonb_set(value, '{items}',
      (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(value->'items') x
        where x->>'b' is distinct from tg_table_schema::text or x->>'r' is distinct from old.id::text))
    where key = 'offers' and value->'items' @> jsonb_build_array(jsonb_build_object('b', tg_table_schema::text, 'r', old.id));
  return null;
end $$;
do $$
declare s text;
begin
  foreach s in array array['souq', 'amal', 'darb', 'shahn'] loop
    execute format('drop trigger if exists unmirror on %I.ads', s);
    execute format('create trigger unmirror after delete or update of status on %I.ads for each row execute function private.unmirror_offer()', s);
  end loop;
end $$;

-- العروض العامة المنتظرة: فيها أرقام، فلا تُكتب في settings العامة قبل الموافقة
create table if not exists public.offer_requests (
  id         bigserial primary key,
  name       text not null check (char_length(name) between 2 and 40),
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  title      text not null check (char_length(title) between 2 and 80),
  note       text not null default '' check (char_length(note) <= 300),
  days       int  not null default 7 check (days between 1 and 7),
  pic        text not null default '' check (char_length(pic) <= 65000 and (pic = '' or pic ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$')),
  created_at timestamptz not null default now()
);
alter table public.offer_requests enable row level security;
revoke all on public.offer_requests from anon, authenticated;
drop policy if exists "admins read offer requests" on public.offer_requests;
create policy "admins read offer requests" on public.offer_requests for select to authenticated using (public.is_admin());
grant select on public.offer_requests to authenticated;

insert into private.rate_limits (kind, max_hits) values ('offer_add', 5) on conflict (kind) do nothing;

create or replace function public.offer_add(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_phone text := public.normalize_phone(p->>'phone');
begin
  if not private.allow('offer_add', 5, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if exists (select 1 from souq.banned b where b.phone = v_phone) or exists (select 1 from public.excluded_phones e where e.phone = v_phone) then
    return jsonb_build_object('ok', false, 'error', 'banned');
  end if;
  if (select count(*) from public.offer_requests where phone = v_phone) >= 2 or (select count(*) from public.offer_requests) >= 300 then
    return jsonb_build_object('ok', false, 'error', 'max');
  end if;
  begin
    insert into public.offer_requests (name, phone, title, note, days, pic)
    values (btrim(coalesce(p->>'name', '')), v_phone, btrim(coalesce(p->>'title', '')), left(btrim(coalesce(p->>'note', '')), 300),
      greatest(1, least(7, coalesce((p->>'days')::int, 7))), coalesce(p->>'pic', ''));
  exception when check_violation or not_null_violation or invalid_text_representation then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.offer_admin(p_act text, p_id bigint default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.offer_requests; v_ad bigint; v_item jsonb; t date := (now() at time zone 'Asia/Damascus')::date;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'list' then
    return jsonb_build_object('ok', true, 'items', (select coalesce(jsonb_agg(to_jsonb(q) order by q.id), '[]'::jsonb) from public.offer_requests q));
  end if;
  select * into r from public.offer_requests where id = p_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if p_act = 'ban' then
    insert into souq.banned (phone) values (r.phone) on conflict do nothing;
  elsif p_act = 'ok' then
    v_item := jsonb_build_object('id', 'p' || r.id, 'n', r.name, 'p', r.phone, 't', r.title, 'd', r.note, 'u', (t + r.days)::text);
    if r.pic <> '' then
      insert into souq.ads (token_hash, kind, deal, cat, title, area, note, name, phone, status, until)
      values (encode(extensions.gen_random_bytes(32), 'hex'), 'offer', 'sale', 'other', left(r.title, 60), 'حماة المدينة', r.note, '', r.phone, 'live', t + r.days)
      returning id into v_ad;
      insert into souq.pics values (v_ad, 0, r.pic);
      v_item := v_item || jsonb_build_object('s', v_ad, 'x', true);
    end if;
    insert into public.settings (key, value, is_public) values ('offers', '{"items": []}'::jsonb, true) on conflict (key) do nothing;
    update public.settings set value = jsonb_set(value, '{items}', coalesce(value->'items', '[]'::jsonb) || v_item) where key = 'offers';
  elsif p_act <> 'no' then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end if;
  delete from public.offer_requests where id = r.id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.offer_add(jsonb), public.offer_admin(text, bigint) from public, anon, authenticated;
grant execute on function public.offer_add(jsonb) to anon, authenticated;
grant execute on function public.offer_admin(text, bigint) to authenticated;
notify pgrst, 'reload schema';
