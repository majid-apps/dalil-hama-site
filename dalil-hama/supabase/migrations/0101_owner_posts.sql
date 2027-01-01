-- دليل حماة — صاحب البطاقة ينشر من رابطه (طلب مجيد 1/1): عرض في «🔥 عروض»، أو إعلان في السوق ورفيق الدرب واشحنلي والعمل.
-- الإثبات هو رابط صاحب الرقم (0012): لا يصل إلا إلى رقم البطاقة. يُنشر فوراً، ويحذفه صاحبه من الرابط نفسه أو الإدارة من شاشاتها.
-- الرقم رقم البطاقة دائماً، ولا يختاره المتصل. الحدود: 3 عروض سارية للبطاقة ومدتها 14 يوماً على الأكثر، و5 إعلانات سارية لكل بوابة.

create or replace function private.owner_card(p_token text, out err text, out card bigint, out phone text, out area text)
language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l record;
begin
  if not private.allow('owner', 120, interval '1 hour') then err := 'rate'; return; end if;
  select * into k from public.owner_links where token = private.tok_hash(p_token);
  if not found then err := 'not_found'; return; end if;
  if k.action = 'reject' then err := 'removed'; return; end if;
  if k.expires_at < now() then err := 'expired'; return; end if;
  select x.id, x.status, x.phones, x.area into l from public.listings x where x.id = k.listing_id;
  if not found or l.status <> 'approved' then err := 'gone'; return; end if;
  if not (k.phone = any(l.phones)) then err := 'phone_gone'; return; end if;
  if k.phone !~ '^09[0-9]{8}$' then err := 'mobile'; return; end if;
  card := l.id; phone := k.phone; area := coalesce(nullif(l.area, ''), 'حماة المدينة');
end $$;
revoke all on function private.owner_card(text) from public, anon, authenticated;

-- ما نشره هذا الرقم وما زال سارياً
create or replace function public.owner_posts(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record; t date := (now() at time zone 'Asia/Damascus')::date;
begin
  select * into o from private.owner_card(p_token);
  if o.err is not null then return jsonb_build_object('ok', false, 'error', o.err); end if;
  return jsonb_build_object('ok', true, 'posts', (
    select coalesce(jsonb_agg(q), '[]'::jsonb) from (
      select 'offer' as board, x->>'id' as id, x->>'t' as title from public.settings s, jsonb_array_elements(s.value->'items') x
        where s.key = 'offers' and x->>'c' = o.card::text and x->>'u' >= t::text
      union all select 'souq', a.id::text, a.title from souq.ads a where a.phone = o.phone and a.status = 'live' and a.until >= t
        and not exists (select 1 from public.settings s, jsonb_array_elements(s.value->'items') x where s.key = 'offers' and coalesce(x->>'s', x->>'a') = a.id::text)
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
    select count(*) into v_n from jsonb_array_elements(v_items) x where x->>'c' = o.card::text and x->>'u' >= t::text;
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
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.owner_unpost(p_token text, p_board text, p_id text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record; v_item jsonb; v_n int;
begin
  select * into o from private.owner_card(p_token);
  if o.err is not null then return jsonb_build_object('ok', false, 'error', o.err); end if;
  if p_board = 'offer' then
    select x into v_item from public.settings s, jsonb_array_elements(s.value->'items') x
      where s.key = 'offers' and x->>'id' = p_id and x->>'c' = o.card::text for update of s;
    if v_item is null then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    update public.settings set value = jsonb_set(value, '{items}',
      (select coalesce(jsonb_agg(x), '[]'::jsonb) from jsonb_array_elements(value->'items') x where x->>'id' <> p_id)) where key = 'offers';
    if v_item->>'x' = 'true' then delete from souq.ads where id = coalesce(v_item->>'s', v_item->>'a')::bigint and phone = o.phone; end if;
    return jsonb_build_object('ok', true);
  end if;
  if p_board is null or p_board not in ('souq', 'amal', 'darb', 'shahn') or coalesce(p_id, '') !~ '^[0-9]{1,18}$' then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end if;
  execute format('delete from %I.ads where id = $1 and phone = $2', p_board) using p_id::bigint, o.phone;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', v_n > 0, 'error', case when v_n = 0 then 'gone' end);
end $$;

revoke all on function public.owner_posts(text), public.owner_post(text, jsonb), public.owner_unpost(text, text, text) from public;
grant execute on function public.owner_posts(text), public.owner_post(text, jsonb), public.owner_unpost(text, text, text) to anon, authenticated;
notify pgrst, 'reload schema';
