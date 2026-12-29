-- دليل حماة — «سوق حماة: معروض ومطلوب» (/souq/): برنامج مستقل (طلب مجيد 29/12، قواعد فصله في docs/PROGRAMS.md). آمن للإعادة.
-- المعروض: للبيع، للإيجار، مجاناً، للتبديل، للإعارة؛ والمطلوب مثلها. لا يظهر إعلان قبل موافقة الإدارة، ويختفي بعد 30 يوماً ما لم يُجدَّد.
-- حذفه: supabase/drop/souq.sql.

create schema if not exists souq;
revoke all on schema souq from public;

create table if not exists souq.config (
  one     boolean primary key default true check (one),
  enabled boolean not null default true,
  max_ads int     not null default 5000
);
insert into souq.config default values on conflict do nothing;

create table if not exists souq.ads (
  id         bigserial primary key,
  token_hash text not null unique,
  kind       text not null check (kind in ('offer', 'want')),
  deal       text not null check (deal in ('sale', 'rent', 'free', 'swap', 'loan')),
  cat        text not null check (cat in ('estate', 'car', 'device', 'home', 'work', 'medical', 'other')),
  title      text not null check (char_length(title) between 2 and 60),
  area       text not null check (char_length(area) between 2 and 60),
  note       text not null default '' check (char_length(note) <= 300),
  price      bigint check (price between 1 and 1000000000000),  -- بالليرة، اختياري، للبيع والإيجار وحدهما
  name       text not null default '' check (char_length(name) <= 40),
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  status     text not null check (status in ('wait', 'live', 'done', 'hidden')),
  until      date not null,
  created_at timestamptz not null default now()
);
create index if not exists ads_until on souq.ads (until, status);

create table if not exists souq.reports (
  ad_id bigint not null references souq.ads (id) on delete cascade,
  who   text not null,
  primary key (ad_id, who)
);
create table if not exists souq.banned (phone text primary key, at timestamptz not null default now());

insert into private.rate_limits (kind, max_hits) values
  ('souq', 3000),        -- العرض وإدارة الإعلان في الساعة لكل عنوان
  ('souq_post', 30),     -- إعلانات جديدة في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('souq_report', 20)    -- بلاغات في اليوم لكل عنوان
on conflict (kind) do nothing;

create or replace function souq.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;
create or replace function souq.today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Damascus')::date $$;
create or replace function souq.clean(p text)
returns text language sql immutable as $$ select trim(regexp_replace(coalesce(p, ''), '\s+', ' ', 'g')) $$;
create or replace function souq.ad_json(a souq.ads)
returns jsonb language sql stable as $$
  select jsonb_build_object('id', a.id, 'kind', a.kind, 'deal', a.deal, 'cat', a.cat, 'title', a.title, 'area', a.area, 'note', a.note,
    'price', a.price, 'name', a.name, 'phone', a.phone, 'status', a.status, 'until', a.until, 'at', a.created_at)
$$;

-- cats وkeys فارغان: لا زر له على البطاقات
create or replace function souq.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_souq', jsonb_build_object('on', c.enabled, 'path', '/souq/', 'icon', 'tag', 'cats', '[]'::jsonb, 'title', 'سوق حماة',
      'keys', '{}'::jsonb), true
    from souq.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function public.sq_view()
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := souq.today();
begin
  if not private.allow('souq', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from souq.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if random() < 0.02 then delete from souq.ads where until < t - 7; end if;
  return jsonb_build_object('ok', true,
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('n', name, 'r', rural) order by rural, sort, name), '[]'::jsonb) from public.areas),
    'ads', (select coalesce(jsonb_agg(souq.ad_json(x) order by x.created_at desc), '[]'::jsonb)
      from (select * from souq.ads a where a.status = 'live' and a.until >= t order by a.created_at desc limit 1000) x));
end $$;

create or replace function public.sq_post(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := souq.today(); v_id bigint; tok text := translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_');
  v_phone text := coalesce(p->>'phone', ''); v_area text := coalesce(p->>'area', ''); v_price text := coalesce(p->>'price', '');
begin
  if not (select enabled from souq.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if v_phone !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  if v_area <> 'حماة المدينة' and not exists (select 1 from public.areas where name = v_area) then return jsonb_build_object('ok', false, 'error', 'area'); end if;
  if v_price <> '' and v_price !~ '^[1-9][0-9]{0,11}$' then return jsonb_build_object('ok', false, 'error', 'price'); end if;
  if (p->>'adult') is distinct from 'true' then return jsonb_build_object('ok', false, 'error', 'adult'); end if;
  if exists (select 1 from souq.banned b where b.phone = v_phone) then return jsonb_build_object('ok', false, 'error', 'banned'); end if;
  if not private.allow('souq_post', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  perform pg_advisory_xact_lock(hashtext('souq:' || v_phone));
  if (select count(*) from souq.ads x where x.phone = v_phone and x.until >= t and x.status in ('wait', 'live')) >= 5
     then return jsonb_build_object('ok', false, 'error', 'many'); end if;
  if (select count(*) from souq.ads where until >= t) >= (select max_ads from souq.config) then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  begin
    insert into souq.ads (token_hash, kind, deal, cat, title, area, note, price, name, phone, status, until)
    values (souq.hash(tok), p->>'kind', p->>'deal', p->>'cat', souq.clean(p->>'title'), v_area, souq.clean(p->>'note'),
      case when p->>'deal' in ('sale', 'rent') then nullif(v_price, '')::bigint end, souq.clean(p->>'name'), v_phone, 'wait', t + 30)
    returning id into v_id;
  exception when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true, 'id', v_id, 'token', tok);
end $$;

create or replace function public.sq_mine(p_tokens text[])
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('souq', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  return jsonb_build_object('ok', true, 'ads', (select coalesce(jsonb_agg(souq.ad_json(a) || jsonb_build_object('token', k) order by a.created_at desc), '[]'::jsonb)
    from unnest(p_tokens[1:20]) k join souq.ads a on a.token_hash = souq.hash(k)));
end $$;

-- صاحب الإعلان: delete، وdone (تم)، وrenew (30 يوماً من اليوم لإعلان وافقت عليه الإدارة)
create or replace function public.sq_done(p_token text, p_act text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('souq', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if p_act = 'delete' then delete from souq.ads where token_hash = souq.hash(p_token);
  elsif p_act = 'done' then update souq.ads set status = 'done' where token_hash = souq.hash(p_token) and status = 'live';
  elsif p_act = 'renew' then update souq.ads set status = 'live', until = souq.today() + 30 where token_hash = souq.hash(p_token) and status in ('live', 'done');
  end if;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ثلاثة بلاغات من عناوين مختلفة تخفي الإعلان حتى تراجعه الإدارة
create or replace function public.sq_report(p_id bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('souq_report', 20, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not exists (select 1 from souq.ads where id = p_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  insert into souq.reports values (p_id, private.client_key()) on conflict do nothing;
  update souq.ads set status = 'hidden' where id = p_id and (select count(*) from souq.reports where ad_id = p_id) >= 3;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.souq_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p_arg->>'id', '')::bigint; t date := souq.today();
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'power' then
    update souq.config set enabled = (p_arg->>'on')::boolean;
    perform souq.publish();
  elsif p_act = 'ads' then
    return jsonb_build_object('ok', true, 'ads', (select coalesce(jsonb_agg(souq.ad_json(x) || jsonb_build_object('reports', (select count(*) from souq.reports r where r.ad_id = x.id))
        order by (x.status = 'wait') desc, (x.status = 'hidden') desc, x.created_at desc), '[]'::jsonb)
      from (select * from souq.ads where until >= t order by (status in ('wait', 'hidden')) desc, created_at desc limit 300) x));
  elsif p_act = 'ok' then
    update souq.ads set status = 'live', until = t + 30 where id = v_id and status = 'wait';
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  elsif p_act = 'show' then
    delete from souq.reports where ad_id = v_id;
    update souq.ads set status = 'live' where id = v_id and status = 'hidden';
  elsif p_act = 'drop' then
    delete from souq.ads where id = v_id;
  elsif p_act = 'ban' then
    insert into souq.banned (phone) select phone from souq.ads where id = v_id on conflict do nothing;
    delete from souq.ads where phone in (select phone from souq.ads where id = v_id);
  elsif p_act = 'unban' then
    delete from souq.banned where phone = p_arg->>'phone';
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from souq.config),
    'live', (select count(*) from souq.ads where status = 'live' and until >= t), 'asks', '[]'::jsonb,
    'banned', (select coalesce(jsonb_agg(phone order by at desc), '[]'::jsonb) from souq.banned));
end $$;

-- إضافة الإدارة لإعلان وصل على واتساب (كما في 0094): يُنشر فوراً
create or replace function public.souq_add(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  begin
    insert into souq.ads (token_hash, kind, deal, cat, title, area, note, name, phone, status, until)
    values (encode(extensions.gen_random_bytes(32), 'hex'), p->>'kind', coalesce(nullif(p->>'deal', ''), 'sale'), coalesce(nullif(p->>'cat', ''), 'other'),
      souq.clean(p->>'title'), coalesce(nullif(souq.clean(p->>'area'), ''), 'حماة المدينة'), left(souq.clean(p->>'note'), 300), '', p->>'phone', 'live', souq.today() + 30)
    returning id into v_id;
  exception when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'souq'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'sq\_%' loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.souq_admin(text, jsonb), public.souq_add(jsonb) from public, anon;
grant execute on function public.souq_admin(text, jsonb), public.souq_add(jsonb) to authenticated;
select souq.publish();
notify pgrst, 'reload schema';
