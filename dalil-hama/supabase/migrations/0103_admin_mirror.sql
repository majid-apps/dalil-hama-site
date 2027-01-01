-- دليل حماة — (طلب مجيد 1/1) ما يضيفه المشرف في السوق أو العمل أو رفيق الدرب أو اشحنلي، من أي شاشة أو أداة:
-- يُنشر في بوابته وفي «🔥 عروض» وعلى بطاقة صاحب الرقم معاً، ومن لا بطاقة له تُنشأ له مرشحة. ما ينشره الزوار لا يدخل هنا.

create or replace function private.mirror_admin_ad()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  j jsonb := to_jsonb(new); b text := tg_table_schema; card record; v_title text; v_items jsonb; t date := (now() at time zone 'Asia/Damascus')::date;
begin
  if not public.is_admin() or current_setting('dh.nomirror', true) = '1' or new.status <> 'live' then return null; end if;
  v_title := left(case
    when b = 'darb' then '🚗 ' || (j->>'from_a') || ' ← ' || (j->>'to_a')
    when b = 'shahn' then '📦 ' || (j->>'from_a') || ' ← ' || (j->>'to_a')
    when j->>'kind' = 'want' then 'مطلوب: ' || (j->>'title')
    when j->>'kind' = 'need' then 'مطلوب للعمل: ' || (j->>'title')
    else j->>'title' end, 80);
  select x.id, x.name into card from public.listings x
    where new.phone = any(x.phones) and x.status <> 'rejected' order by (x.status = 'approved') desc, x.id limit 1;
  if not found then
    if exists (select 1 from public.excluded_phones e where e.phone = new.phone) then return null; end if;
    insert into public.listings (name, phones, area, status, source, admin_note)
    values (left(coalesce(nullif(j->>'title', ''), 'صاحب إعلان ' || new.phone), 160), array[new.phone], nullif(coalesce(j->>'area', j->>'from_a'), ''), 'pending', 'admin',
      '➕ من إعلان أضافته الإدارة')
    returning id, name into card;
  end if;
  insert into public.settings (key, value, is_public) values ('offers', '{"items": []}'::jsonb, true) on conflict (key) do nothing;
  select coalesce(value->'items', '[]'::jsonb) into v_items from public.settings where key = 'offers' for update;
  -- النص نفسه للبطاقة نفسها لا يتكرر
  if exists (select 1 from jsonb_array_elements(v_items) x where x->>'c' = card.id::text and x->>'t' = v_title and x->>'d' = coalesce(j->>'note', '')) then return null; end if;
  update public.settings set value = jsonb_set(value, '{items}', v_items || jsonb_build_object(
      'id', 'b' || b || new.id, 'c', card.id, 'n', card.name, 'p', new.phone, 't', v_title, 'd', coalesce(j->>'note', ''), 'u', (t + 14)::text, 'b', b, 'r', new.id))
    where key = 'offers';
  return null;
exception when others then return null;   -- تعذّر العرض أو البطاقة لا يمنع نشر الإعلان
end $$;
do $$
declare s text;
begin
  foreach s in array array['souq', 'amal', 'darb', 'shahn'] loop
    execute format('drop trigger if exists mirror_admin on %I.ads', s);
    execute format('create trigger mirror_admin after insert on %I.ads for each row execute function private.mirror_admin_ad()', s);
  end loop;
end $$;

-- صورة إعلان السوق المرفوعة بعده تظهر على عرضه
create or replace function private.mirror_pic()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.settings set value = jsonb_set(value, '{items}',
      (select jsonb_agg(case when x->>'b' = 'souq' and x->>'r' = new.ad_id::text then x || jsonb_build_object('s', new.ad_id) else x end)
         from jsonb_array_elements(value->'items') x))
    where key = 'offers' and value->'items' @> jsonb_build_array(jsonb_build_object('b', 'souq', 'r', new.ad_id));
  return null;
end $$;
drop trigger if exists mirror_pic on souq.pics;
create trigger mirror_pic after insert on souq.pics for each row execute function private.mirror_pic();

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
      perform set_config('dh.nomirror', '1', true);   -- حامل صورة عرض عام: لا بطاقة ولا عرض ثانٍ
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
notify pgrst, 'reload schema';
