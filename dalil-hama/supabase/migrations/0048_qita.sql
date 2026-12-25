-- دليل حماة — v1.42.0: «اطلب قطعة» (/qita/)، برنامج مستقل لقطع السيارات والدراجات والزينة والإطارات، ولمن يشتري الخردة والمستعمل (القواعد في docs/PROGRAMS.md).
--
-- الفصل: كل ما يخصه في مخطط qita ودوال qt_* وqita_admin، وصفحته في public/qita/. لا يعتمد على «اطلب دواءك» ولا يمسّه (التشابه نسخ مقصود).
-- صلته بالدليل سطر settings.prog_qita يكتبه qita.publish() وحده. الحذف: supabase/drop/qita.sql.
--
-- الفكرة: يكتب الزبون سيارته والقطعة ويرسلها على واتساب إلى المحل، ومعها رابط يفتح له صفحة جواب سريعة. وعند مشتري الخردة الزبون هو البائع.
-- الخصوصية: السيارة ورقم هيكلها والقطع والاسم والرقم والعنوان والجواب لا تصل إلى الخادم أبداً: الرابط يحملها بعد # فلا يرسلها المتصفح.
-- لا يُحفظ هنا إلا وصف المحل وعدد الطلبات.

create schema if not exists qita;
revoke all on schema qita from public;

create table if not exists qita.config (
  one       boolean primary key default true check (one),
  enabled   boolean not null default true,          -- مفتاح البرنامج كله (من الإدارة)
  max_desks int     not null default 3000,
  cats      bigint[] not null default '{95}',       -- تصنيفات يُعرض عليها كلها: شراء الخردة والمستعمل
  names     jsonb   not null default '{"23": ["قطع", "دراج", "زينة", "كماليات", "كسسوار", "بطاريات", "رداتير"], "22": ["قطع", "زينة", "كسسوار", "كماليات", "اطارا", "إطارا", "بطاريات", "جنوط", "بلور"]}'  -- ومن السيارات ما في اسمه إحدى هذه الكلمات فقط
);
insert into qita.config default values on conflict do nothing;

create table if not exists qita.desks (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,                  -- رمز صفحة الطلب (عام)
  card_id    bigint not null references public.listings (id) on delete cascade,
  status     text not null default 'sent' check (status in ('sent', 'refused', 'live')),  -- live وحدها تستقبل وتظهر على البطاقة
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  kind       text not null check (kind in ('car', 'moto', 'scrap')),  -- قطع سيارات، قطع دراجات، شراء خردة ومستعمل
  brands     text not null default '' check (char_length(brands) <= 160),  -- السيارات التي لديه قطعها، أو ما يشتريه
  deliver    boolean not null default false,        -- يوصل أو يشحن القطعة؛ وعند مشتري الخردة: يأتي إلى البيت
  note       text not null default '' check (char_length(note) <= 160),
  paused     boolean not null default false,
  asks       int  not null default 0,               -- كم طلباً فُتحت رسالته، بلا أي تفصيل
  sent_at    timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists desks_live on qita.desks (card_id) where status = 'live';

insert into private.rate_limits (kind, max_hits) values
  ('qita_new', 30),         -- محلات جديدة في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('qita', 3000),           -- طلبات اللوحات في الساعة لكل عنوان
  ('qita_count', 300)       -- ما يُعدّ من الطلبات في اليوم لكل عنوان
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

create or replace function qita.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function qita.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

-- النوع المقترح من البطاقة؛ وصاحب المحل يبدّل بين السيارات والدراجات من إعداداته
create or replace function qita.kind(p_cat bigint, p_name text)
returns text language sql immutable as $$
  select case when p_cat = 95 then 'scrap' when lower(p_name) ~ 'دراج|المتور|متورات|motorcycle' then 'moto' else 'car' end
$$;

create or replace function qita.fits(p_cat bigint, p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_cat = any(c.cats) or exists (select 1 from jsonb_array_elements_text(coalesce(c.names->p_cat::text, '[]'::jsonb)) w where position(w in lower(p_name)) > 0) from qita.config c
$$;

create or replace function qita.tidy(p_text text)
returns text language sql immutable as $$ select btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')) $$;

create or replace function qita.desk_of(p_token text)
returns qita.desks language plpgsql security definer set search_path = public as $$
declare d qita.desks;
begin
  if not private.allow('qita', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'QT001'; end if;
  if not (select enabled from qita.config) then raise exception using message = 'off', errcode = 'QT001'; end if;
  select * into d from qita.desks where token_hash = qita.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'QT001'; end if;
  return d;
end $$;

create or replace function qita.state(p_desk int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'key', d.card_key, 'status', d.status, 'phone', d.phone, 'kind', d.kind, 'brands', d.brands,
    'deliver', d.deliver, 'note', d.note, 'paused', d.paused, 'asks', d.asks)
  from qita.desks d join public.listings l on l.id = d.card_id where d.id = p_desk
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md). لا يُكتب الصف إلا إن تغيّر
create or replace function qita.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_qita', jsonb_build_object('on', c.enabled, 'path', '/qita/', 'icon', 'tag', 'cats', to_jsonb(c.cats), 'names', c.names, 'title', 'اطلب قطعة',
      'open', 'اطلب قطعة', 'mine', 'طلبات محلي', 'ask', 'استقبل الطلبات من بطاقتك', 'askNote', 'لصاحب المحل: يكتب لك الزبون ما يريده من بطاقتك، وتجيبه على واتساب بضغطات.',
      'invite', 'صار بإمكان زبائنكم الطلب من بطاقتكم في دليل حماة. يكتب الزبون طلبه بتفاصيله، وتصلكم رسالته على واتساب ومعها صفحة جواب سريعة.',
      'opens', (select coalesce(jsonb_object_agg(d.card_id::text, 'اعرض ما عندك للبيع'), '{}'::jsonb) from qita.desks d where c.enabled and d.status = 'live' and d.kind = 'scrap'),
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb)
                 from qita.desks d where d.status = 'live' and not d.paused) else '{}'::jsonb end), true
    from qita.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function qita.touch(p_desk int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update qita.desks set updated_at = now() where id = p_desk;
  perform qita.publish();
  return qita.state(p_desk);
end $$;

create or replace function qita.make(p_card bigint, p_phone text, p_brands text, p_deliver boolean, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := qita.new_token(); c qita.config; v_id int;
begin
  if not private.allow('qita_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from qita.config for update;
  delete from qita.desks d where d.status = 'refused' and d.updated_at < now() - interval '90 days';
  if (select count(*) from qita.desks) >= c.max_desks then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into qita.desks (token_hash, card_key, card_id, kind, phone, brands, deliver, status, sent_at)
    select qita.hash(tok), qita.new_token(), l.id, qita.kind(l.category_id, l.name), p_phone, left(qita.tidy(p_brands), 160), coalesce(p_deliver, false), p_status, now()
    from public.listings l where l.id = p_card returning id into v_id;
  return qita.touch(v_id) || jsonb_build_object('token', tok);
end $$;

-- ───────────────────────── الزبون ─────────────────────────

create or replace function public.qt_view(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
      jsonb_build_object('ok', true, 'name', l.name, 'address', l.address, 'card', l.id, 'phone', d.phone, 'note', d.note, 'deliver', d.deliver, 'kind', d.kind, 'brands', d.brands,
        'live', d.status = 'live', 'paused', d.paused) end
    from qita.desks d join public.listings l on l.id = d.card_id, qita.config c where d.card_key = p_key and l.status = 'approved'),
    jsonb_build_object('ok', false, 'error', 'gone'))
$$;

-- محلات أخرى من النوع نفسه تستقبل الطلبات: التي في الحي نفسه أولاً. بلا رمز: كلها بأنواعها
create or replace function public.qt_near(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (select d.kind, l.area from qita.desks d join public.listings l on l.id = d.card_id where d.card_key = p_key)
  select jsonb_build_object('ok', true, 'list', coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'address', x.address, 'key', x.card_key, 'kind', x.kind, 'brands', x.brands, 'deliver', x.deliver) order by x.far, x.name), '[]'::jsonb))
  from (select l.name, l.address, d.card_key, d.kind, d.brands, d.deliver, coalesce(l.area is distinct from me.area or me.area is null, true) far
        from qita.config c, qita.desks d join public.listings l on l.id = d.card_id left join me on true
        where c.enabled and d.status = 'live' and not d.paused and l.status = 'approved' and d.card_key is distinct from p_key and (me.kind is null or d.kind = me.kind)
        order by far, l.name limit 200) x
$$;

-- فُتحت رسالة طلب: عدد فقط
create or replace function public.qt_count(p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('qita_count', 300, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  update qita.desks set asks = asks + 1 where card_key = p_key and status = 'live' and (select enabled from qita.config);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── المحل ─────────────────────────

create or replace function public.qt_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d qita.desks;
begin
  d := qita.desk_of(p_token);
  return qita.state(d.id);
exception when sqlstate 'QT001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- من زر البطاقة: من ضغطه قد لا يكون صاحبها، فلا يظهر شيء قبل موافقة الإدارة
create or replace function public.qt_ask(p_card bigint, p_token text default null, p_phone text default '', p_brands text default '', p_deliver boolean default false, p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; d qita.desks; c qita.config;
begin
  if not private.allow('qita', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from qita.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved' and qita.fits(category_id, name);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into d from qita.desks where token_hash = qita.hash(p_token) and card_id = l.id;
  if found then return qita.state(d.id); end if;
  if exists (select 1 from qita.desks where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name, 'kind', qita.kind(l.category_id, l.name)); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return qita.make(l.id, p_phone, p_brands, p_deliver, 'sent');
end $$;

-- برابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. take: اللوحة على جهاز آخر، فتحها هنا يوقفها هناك
create or replace function public.qt_card(p_owner text, p_token text default null, p_phone text default '', p_brands text default '', p_deliver boolean default false, p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine qita.desks; cur qita.desks; md text; tok text; ph text;
begin
  if not private.allow('qita', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from qita.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from qita.desks where card_id = l.id and status = 'live';
  select * into mine from qita.desks where token_hash = qita.hash(p_token) and card_id = l.id;
  if cur.id is not null and cur.id = mine.id then return qita.state(cur.id); end if;
  md := case when cur.id is not null then 'take' when mine.id is not null then 'link' else 'new' end;
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', md, 'name', l.name, 'kind', coalesce(cur.kind, mine.kind, qita.kind(l.category_id, l.name)), 'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if md = 'take' then
    tok := qita.new_token();
    update qita.desks set token_hash = qita.hash(tok) where id = cur.id;
    return qita.state(cur.id) || jsonb_build_object('token', tok);
  elsif md = 'link' then
    update qita.desks set status = 'live' where id = mine.id;
    return qita.touch(mine.id);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return qita.make(l.id, ph, p_brands, p_deliver, 'live');
end $$;

-- إعادة الطلب بعد الرفض
create or replace function public.qt_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d qita.desks;
begin
  d := qita.desk_of(p_token);
  if d.status <> 'refused' then return qita.state(d.id); end if;
  if exists (select 1 from qita.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  update qita.desks set status = 'sent', sent_at = now() where id = d.id;
  return qita.state(d.id);
exception when sqlstate 'QT001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.qt_set(p_token text, p_phone text, p_kind text, p_brands text, p_deliver boolean, p_note text, p_paused boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d qita.desks;
begin
  d := qita.desk_of(p_token);
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  if (p_kind = 'scrap') is distinct from (d.kind = 'scrap') then return jsonb_build_object('ok', false, 'error', 'bad'); end if;  -- البائع لا يصير مشترياً
  update qita.desks set phone = p_phone, kind = p_kind, brands = qita.tidy(p_brands), deliver = p_deliver, note = qita.tidy(p_note), paused = p_paused where id = d.id;
  return qita.touch(d.id);
exception when sqlstate 'QT001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

create or replace function public.qt_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d qita.desks; tok text := qita.new_token();
begin
  d := qita.desk_of(p_token);
  update qita.desks set token_hash = qita.hash(tok) where id = d.id;
  return qita.state(d.id) || jsonb_build_object('token', tok);
exception when sqlstate 'QT001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.qt_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d qita.desks;
begin
  d := qita.desk_of(p_token);
  delete from qita.desks where id = d.id;
  perform qita.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'QT001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── الإدارة (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.qita_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d qita.desks;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from qita.desks where id = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from qita.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update qita.desks set status = 'live' where id = d.id;
    else update qita.desks set status = 'refused', updated_at = now() where id = d.id; end if;
    perform qita.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from qita.desks where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform qita.publish();
  elsif p_act = 'power' then
    update qita.config set enabled = (p_arg->>'on')::boolean;
    perform qita.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from qita.config),
    'live', (select count(*) from qita.desks where status = 'live'),
    'card', (select jsonb_build_object('text', case when x.paused then 'الطلبات متوقفة مؤقتاً' else 'تستقبل الطلبات' end || '، ووصلها ' || x.asks || ' طلب', 'at', x.updated_at)
      from qita.desks x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', case x.kind when 'car' then 'قطع سيارات' when 'moto' then 'قطع دراجات' else 'شراء خردة ومستعمل' end || case when x.brands <> '' then ': ' || x.brands else '' end,
        'taken', exists (select 1 from qita.desks o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from qita.desks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'qita'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
      ('qt_view', 'qt_near', 'qt_count', 'qt_me', 'qt_ask', 'qt_card', 'qt_send', 'qt_set', 'qt_rotate', 'qt_delete') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.qita_admin(text, jsonb) from public, anon;
grant execute on function public.qita_admin(text, jsonb) to authenticated;

select qita.publish();
notify pgrst, 'reload schema';
