-- دليل حماة — v1.39.0: «اطلب دواءك» (/dawa/)، برنامج مستقل للصيدليات (القواعد في docs/PROGRAMS.md).
--
-- الفصل: كل ما يخصه في مخطط dawa ودوال ph_* وdawa_admin، وصفحته في public/dawa/. لا يعتمد على برنامج آخر ولا يمسّه.
-- صلته بالدليل سطر settings.prog_dawa يكتبه dawa.publish() وحده. الحذف: supabase/drop/dawa.sql.
--
-- الفكرة: المريض يكتب أدويته (أو «معي راشيتا») ويرسلها على واتساب إلى الصيدلية، ومعها رابط يفتح للصيدلي صفحة جواب سريعة.
-- الخصوصية: الأدوية والاسم والرقم والعنوان لا تصل إلى الخادم أبداً، ولا الجواب: الرابط يحملها بعد # فلا يرسلها المتصفح.
-- لا يُحفظ هنا إلا وصف الصيدلية وعدد الطلبات.

create schema if not exists dawa;
revoke all on schema dawa from public;

create table if not exists dawa.config (
  one       boolean primary key default true check (one),
  enabled   boolean not null default true,          -- مفتاح البرنامج كله (من الإدارة)
  max_desks int     not null default 3000,
  cats      bigint[] not null default '{4}'         -- تصنيفات يُعرض عليها: صيدليات
);
insert into dawa.config default values on conflict do nothing;

create table if not exists dawa.desks (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,                  -- رمز صفحة الطلب (عام)
  card_id    bigint not null references public.listings (id) on delete cascade,
  status     text not null default 'sent' check (status in ('sent', 'refused', 'live')),  -- live وحدها تستقبل وتظهر على البطاقة
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  deliver    boolean not null default false,        -- توصيل إلى المنزل
  note       text not null default '' check (char_length(note) <= 160),
  paused     boolean not null default false,
  asks       int  not null default 0,               -- كم طلباً فُتحت رسالته، بلا أي تفصيل
  sent_at    timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists desks_live on dawa.desks (card_id) where status = 'live';

insert into private.rate_limits (kind, max_hits) values
  ('dawa_new', 30),         -- صيدليات جديدة في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('dawa', 3000),           -- طلبات اللوحات في الساعة لكل عنوان
  ('dawa_count', 300)       -- ما يُعدّ من الطلبات في اليوم لكل عنوان
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

create or replace function dawa.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function dawa.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

create or replace function dawa.desk_of(p_token text)
returns dawa.desks language plpgsql security definer set search_path = public as $$
declare d dawa.desks;
begin
  if not private.allow('dawa', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'DW001'; end if;
  if not (select enabled from dawa.config) then raise exception using message = 'off', errcode = 'DW001'; end if;
  select * into d from dawa.desks where token_hash = dawa.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'DW001'; end if;
  return d;
end $$;

create or replace function dawa.state(p_desk int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'key', d.card_key, 'status', d.status, 'phone', d.phone,
    'deliver', d.deliver, 'note', d.note, 'paused', d.paused, 'asks', d.asks)
  from dawa.desks d join public.listings l on l.id = d.card_id where d.id = p_desk
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md). لا يُكتب الصف إلا إن تغيّر
create or replace function dawa.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_dawa', jsonb_build_object('on', c.enabled, 'path', '/dawa/', 'icon', 'plus', 'cats', to_jsonb(c.cats), 'title', 'طلب الدواء',
      'open', 'اطلب دواءك', 'mine', 'طلبات صيدليتي', 'ask', 'استقبل طلبات الدواء', 'askNote', 'لصاحب الصيدلية: يسألك المريض عن دوائه من بطاقتك، وتجيبه على واتساب.',
      'invite', 'صار بإمكان مرضاكم السؤال عن الدواء من بطاقتكم في دليل حماة. يكتب المريض أدويته أو يخبركم أن معه راشيتا، وتصلكم رسالته على واتساب ومعها صفحة جواب سريعة.',
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb)
                 from dawa.desks d where d.status = 'live' and not d.paused) else '{}'::jsonb end), true
    from dawa.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function dawa.touch(p_desk int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update dawa.desks set updated_at = now() where id = p_desk;
  perform dawa.publish();
  return dawa.state(p_desk);
end $$;

create or replace function dawa.make(p_card bigint, p_phone text, p_deliver boolean, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := dawa.new_token(); c dawa.config; v_id int;
begin
  if not private.allow('dawa_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from dawa.config for update;
  delete from dawa.desks d where d.status = 'refused' and d.updated_at < now() - interval '90 days';
  if (select count(*) from dawa.desks) >= c.max_desks then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into dawa.desks (token_hash, card_key, card_id, phone, deliver, status, sent_at)
    values (dawa.hash(tok), dawa.new_token(), p_card, p_phone, coalesce(p_deliver, false), p_status, now()) returning id into v_id;
  return dawa.touch(v_id) || jsonb_build_object('token', tok);
end $$;

-- ───────────────────────── المريض ─────────────────────────

create or replace function public.ph_view(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
      jsonb_build_object('ok', true, 'name', l.name, 'address', l.address, 'card', l.id, 'phone', d.phone, 'note', d.note, 'deliver', d.deliver,
        'live', d.status = 'live', 'paused', d.paused) end
    from dawa.desks d join public.listings l on l.id = d.card_id, dawa.config c where d.card_key = p_key and l.status = 'approved'),
    jsonb_build_object('ok', false, 'error', 'gone'))
$$;

-- صيدليات أخرى تستقبل الطلبات: التي في الحي نفسه أولاً
create or replace function public.ph_near(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'list', coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'address', x.address, 'key', x.card_key, 'deliver', x.deliver) order by x.far, x.name), '[]'::jsonb))
  from (select l.name, l.address, d.card_key, d.deliver, coalesce(l.area is distinct from me.area or me.area is null, true) far
        from dawa.config c, dawa.desks d join public.listings l on l.id = d.card_id
          left join (select l2.area from dawa.desks d2 join public.listings l2 on l2.id = d2.card_id where d2.card_key = p_key) me on true
        where c.enabled and d.status = 'live' and not d.paused and l.status = 'approved' and d.card_key is distinct from p_key
        order by far, l.name limit 60) x
$$;

-- فُتحت رسالة طلب: عدد فقط
create or replace function public.ph_count(p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('dawa_count', 300, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  update dawa.desks set asks = asks + 1 where card_key = p_key and status = 'live' and (select enabled from dawa.config);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── الصيدلية ─────────────────────────

create or replace function public.ph_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dawa.desks;
begin
  d := dawa.desk_of(p_token);
  return dawa.state(d.id);
exception when sqlstate 'DW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- من زر البطاقة: من ضغطه قد لا يكون صاحبها، فلا يظهر شيء قبل موافقة الإدارة
create or replace function public.ph_ask(p_card bigint, p_token text default null, p_phone text default '', p_deliver boolean default false, p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; d dawa.desks; c dawa.config;
begin
  if not private.allow('dawa', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from dawa.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved' and category_id = any(c.cats);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into d from dawa.desks where token_hash = dawa.hash(p_token) and card_id = l.id;
  if found then return dawa.state(d.id); end if;
  if exists (select 1 from dawa.desks where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return dawa.make(l.id, p_phone, p_deliver, 'sent');
end $$;

-- برابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. take: اللوحة على جهاز آخر، فتحها هنا يوقفها هناك
create or replace function public.ph_card(p_owner text, p_token text default null, p_phone text default '', p_deliver boolean default false, p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine dawa.desks; cur dawa.desks; md text; tok text; ph text;
begin
  if not private.allow('dawa', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from dawa.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from dawa.desks where card_id = l.id and status = 'live';
  select * into mine from dawa.desks where token_hash = dawa.hash(p_token) and card_id = l.id;
  if cur.id is not null and cur.id = mine.id then return dawa.state(cur.id); end if;
  md := case when cur.id is not null then 'take' when mine.id is not null then 'link' else 'new' end;
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', md, 'name', l.name, 'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if md = 'take' then
    tok := dawa.new_token();
    update dawa.desks set token_hash = dawa.hash(tok) where id = cur.id;
    return dawa.state(cur.id) || jsonb_build_object('token', tok);
  elsif md = 'link' then
    update dawa.desks set status = 'live' where id = mine.id;
    return dawa.touch(mine.id);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return dawa.make(l.id, ph, p_deliver, 'live');
end $$;

-- إعادة الطلب بعد الرفض
create or replace function public.ph_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dawa.desks;
begin
  d := dawa.desk_of(p_token);
  if d.status <> 'refused' then return dawa.state(d.id); end if;
  if exists (select 1 from dawa.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  update dawa.desks set status = 'sent', sent_at = now() where id = d.id;
  return dawa.state(d.id);
exception when sqlstate 'DW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.ph_set(p_token text, p_phone text, p_deliver boolean, p_note text, p_paused boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dawa.desks;
begin
  d := dawa.desk_of(p_token);
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  update dawa.desks set phone = p_phone, deliver = p_deliver, note = btrim(regexp_replace(coalesce(p_note, ''), '\s+', ' ', 'g')), paused = p_paused where id = d.id;
  return dawa.touch(d.id);
exception when sqlstate 'DW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

create or replace function public.ph_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dawa.desks; tok text := dawa.new_token();
begin
  d := dawa.desk_of(p_token);
  update dawa.desks set token_hash = dawa.hash(tok) where id = d.id;
  return dawa.state(d.id) || jsonb_build_object('token', tok);
exception when sqlstate 'DW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.ph_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dawa.desks;
begin
  d := dawa.desk_of(p_token);
  delete from dawa.desks where id = d.id;
  perform dawa.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'DW001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── الإدارة (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.dawa_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dawa.desks;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from dawa.desks where id = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from dawa.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update dawa.desks set status = 'live' where id = d.id;
    else update dawa.desks set status = 'refused', updated_at = now() where id = d.id; end if;
    perform dawa.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from dawa.desks where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform dawa.publish();
  elsif p_act = 'power' then
    update dawa.config set enabled = (p_arg->>'on')::boolean;
    perform dawa.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from dawa.config),
    'live', (select count(*) from dawa.desks where status = 'live'),
    'card', (select jsonb_build_object('text', case when x.paused then 'الطلبات متوقفة مؤقتاً' else 'تستقبل الطلبات' end || '، ووصلها ' || x.asks || ' طلب', 'at', x.updated_at)
      from dawa.desks x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', case when x.deliver then 'مع توصيل إلى المنزل' else 'بلا توصيل' end,
        'taken', exists (select 1 from dawa.desks o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from dawa.desks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'dawa'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
      ('ph_view', 'ph_near', 'ph_count', 'ph_me', 'ph_ask', 'ph_card', 'ph_send', 'ph_set', 'ph_rotate', 'ph_delete') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.dawa_admin(text, jsonb) from public, anon;
grant execute on function public.dawa_admin(text, jsonb) to authenticated;

select dawa.publish();
notify pgrst, 'reload schema';
