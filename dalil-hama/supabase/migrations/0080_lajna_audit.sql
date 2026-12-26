-- دليل حماة — v1.67.0: فحص برنامج «لجان الأحياء» (26/12). التواقيع والصلاحيات كما هي، ويُشغَّل مرتين بلا ضرر.
-- 1) رابط رئيس جديد من السيرفر يُلغي روابط الرئيس السابقة (جوال ضائع أو رابط تسرّب)، ويقبل رقم البطاقة بدل اسم اللجنة.
-- 2) طلب البرنامج من البطاقة: حدّ خاص له (10 في الساعة لكل عنوان)، وخمسة طلبات منتظرة للبطاقة الواحدة.
-- 3) تبديل رقم بطاقة ينقل معه عدد طالبات برنامج «الحور» (fajr_girls).

create or replace function lajna.new_chair(p_slug text, p_label text default '')
returns text language plpgsql security definer set search_path = public as $$
declare tok text := translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'); v int;
begin
  select id into v from lajna.committees where slug = p_slug or card_id::text = p_slug;
  if v is null then raise exception 'لجنة غير موجودة'; end if;
  update lajna.members set revoked_at = now() where committee_id = v and role = 'chair' and revoked_at is null;
  insert into lajna.members (committee_id, token_hash, role, label) values (v, lajna.hash(tok), 'chair', coalesce(p_label, ''));
  return '/lajna/#a=' || tok;
end $$;
revoke all on function lajna.new_chair(text, text) from public, anon, authenticated;

create or replace function public.lj_ask(p_card bigint, p_phone text, p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g lajna.config; ph text := lajna.digits(p_phone);
begin
  if not private.allow('lajna_ask', 10, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into g from lajna.config;
  if not g.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if ph !~ '^(09[0-9]{8}|9639[0-9]{8}|0?1[1-9][0-9]{6,7})$' then return jsonb_build_object('ok', false, 'error', 'phone'); end if;
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{22}$' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not exists (select 1 from public.listings where id = p_card and status = 'approved' and category_id = any (g.cats)) then
    return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if exists (select 1 from lajna.committees where card_id = p_card) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if (select count(*) from lajna.asks where status = 'sent') >= 200
     or (select count(*) from lajna.asks where status = 'sent' and card_id = p_card) >= 5 then
    return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  insert into lajna.asks (card_id, phone, token_hash) values (p_card, ph, lajna.hash(p_token)) on conflict (token_hash) do nothing;
  return jsonb_build_object('ok', true);
end $$;
insert into private.rate_limits (kind, max_hits) values ('lajna_ask', 10) on conflict (kind) do nothing;

create or replace function private.map_setting(p_key text, v jsonb)
returns jsonb language plpgsql stable as $$
declare f text;
begin
  if p_key in ('apps', 'hours', 'prices', 'fajr_girls') then return private.map_keys(v); end if;
  if p_key = 'duty' then
    if v ? 'ids' then v := jsonb_set(v, '{ids}', private.map_list(v -> 'ids')); end if;
    if jsonb_typeof(v -> 'days') = 'object' then
      v := jsonb_set(v, '{days}', coalesce((select jsonb_object_agg(key, private.map_list(value)) from jsonb_each(v -> 'days')), '{}'::jsonb));
    end if;
    return v;
  end if;
  if p_key = 'landmarks' and jsonb_typeof(v -> 'items') = 'array' then
    return jsonb_set(v, '{items}', coalesce((select jsonb_agg(case when jsonb_typeof(e -> 1) = 'number' then jsonb_set(e, '{1}', private.map_id(e ->> 1)::jsonb) else e end order by n)
      from jsonb_array_elements(v -> 'items') with ordinality x(e, n)), '[]'::jsonb));
  end if;
  if p_key = 'dup_ok' and jsonb_typeof(v) = 'array' then   -- «رقم,رقم» مرتبة تصاعدياً
    return coalesce((select jsonb_agg((select string_agg(i::text, ',' order by i) from (select private.map_id(p)::bigint i from unnest(string_to_array(e, ',')) p) q) order by n)
      from jsonb_array_elements_text(v) with ordinality x(e, n)), '[]'::jsonb);
  end if;
  if p_key like 'prog\_%' then
    foreach f in array array['keys', 'opens'] loop
      if v ? f then v := jsonb_set(v, array[f], private.map_keys(v -> f)); end if;
    end loop;
  end if;
  return v;
end $$;

notify pgrst, 'reload schema';
