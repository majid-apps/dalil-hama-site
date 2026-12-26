-- دليل حماة — v1.66.0: «لجان الأحياء والمخاتير» على البطاقات (طلب مجيد 26/12): زر على بطاقة اللجنة أو المختار،
-- ودعوة على بقية بطاقات «مخاتير»، واسم اللجنة هو اسم بطاقتها (لا «لجنة» مضافة قبله).
-- يبقى التسجيل برابط سرّي، إلا إن فعّل رئيس اللجنة «التسجيل من البطاقة» بنفسه. الحذف: supabase/drop/lajna.sql.

create table if not exists lajna.config (
  one     boolean primary key default true check (one),
  enabled boolean not null default true,            -- مفتاحه في الإدارة «البرامج»: يخفي الأزرار ويوقف الطلبات الجديدة
  cats    bigint[] not null default '{74}'          -- مخاتير ولجان أحياء
);
insert into lajna.config default values on conflict do nothing;

alter table lajna.committees add column if not exists card_id bigint references public.listings (id) on update cascade on delete set null;
alter table lajna.committees add column if not exists card_key text not null default translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_');
alter table lajna.committees add column if not exists public_reg boolean not null default false;
create unique index if not exists committees_card on lajna.committees (card_id);
create unique index if not exists committees_card_key on lajna.committees (card_key);

create table if not exists lajna.asks (
  id         serial primary key,
  card_id    bigint not null references public.listings (id) on update cascade on delete cascade,
  phone      text not null,
  token_hash text not null unique,
  card_key   text not null default translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_'),
  status     text not null default 'sent' check (status in ('sent', 'live', 'refused')),
  sent_at    timestamptz not null default now()
);

create or replace function lajna.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_lajna', jsonb_build_object('on', c.enabled, 'path', '/lajna/', 'icon', 'list', 'cats', to_jsonb(c.cats), 'names', '{}'::jsonb,
      'title', 'لجان الأحياء والمخاتير', 'open', 'توزيع المازوت على أهل الحي', 'mine', 'لوحة اللجنة', 'ask', 'برنامج توزيع المازوت على أهل الحي',
      'askNote', 'للجنة الحي أو المختار: يسجّل الأهالي من جوالاتهم، وتُرتَّب الدفعات وتُطبع أوراق الاستلام.',
      'invite', 'في دليل حماة برنامج للجان الأحياء والمخاتير: تسجيل الأهالي على المازوت وتوزيعه بالدفعات من الجوال.',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(m.card_id::text, m.card_key), '{}'::jsonb)
                                          from lajna.committees m where m.card_id is not null and m.active) else '{}'::jsonb end), true
    from lajna.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

-- لجنة لبطاقة ليس لها لجنة: اسمها اسم البطاقة
create or replace function lajna.make(p_card bigint, p_key text default null)
returns int language plpgsql security definer set search_path = public as $$
declare v int; slg text := 'c' || p_card || '-' || substr(md5(gen_random_uuid()::text), 1, 6);
begin
  insert into lajna.committees (slug, name, card_id) select slg, l.name, l.id from public.listings l where l.id = p_card returning id into v;
  if p_key is not null then update lajna.committees set card_key = p_key where id = v; end if;
  insert into lajna.campaigns (committee_id, kind, title) values (v, 'mazout', 'تسجيل المازوت');
  return v;
end $$;

-- صفحة البطاقة: برقمها (#n=) أو برمزها العام (#رمز). رابط التسجيل لا يظهر إلا إن فعّله رئيس اللجنة
create or replace function public.lj_page(p_card bigint default null, p_key text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g lajna.config; m lajna.committees; l public.listings;
begin
  if not private.allow('lajna_chk', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into g from lajna.config;
  if not g.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if p_key is not null then
    select * into m from lajna.committees where card_key = p_key and active;
    if not found then   -- معاينة طلب لم يُقبل بعد
      select l2.* into l from lajna.asks a join public.listings l2 on l2.id = a.card_id where a.card_key = p_key and l2.status = 'approved';
      if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    else
      select * into l from public.listings where id = m.card_id and status = 'approved';
      if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    end if;
  else
    select * into l from public.listings where id = p_card and status = 'approved' and category_id = any (g.cats);
    select * into m from lajna.committees where card_id = p_card and active;
    if l.id is null and m.id is not null then select * into l from public.listings where id = p_card and status = 'approved'; end if;
    if l.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  end if;
  return jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'phones', to_jsonb(l.phones), 'committee', m.id is not null,
    'reg', case when m.public_reg then m.slug || '.' || m.reg_key end);
end $$;

-- طلب من زر الدعوة: جوال الطالب يولّد رمز لوحته، ويصير رمز الرئيس حين يوافق مدير الدليل
create or replace function public.lj_ask(p_card bigint, p_phone text, p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g lajna.config; ph text := lajna.digits(p_phone);
begin
  if not private.allow('lajna_key', 60, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into g from lajna.config;
  if not g.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if ph !~ '^(09[0-9]{8}|9639[0-9]{8}|0?1[1-9][0-9]{6,7})$' then return jsonb_build_object('ok', false, 'error', 'phone'); end if;
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{22}$' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not exists (select 1 from public.listings where id = p_card and status = 'approved' and category_id = any (g.cats)) then
    return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if exists (select 1 from lajna.committees where card_id = p_card) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if (select count(*) from lajna.asks where status = 'sent') >= 200 then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  insert into lajna.asks (card_id, phone, token_hash) values (p_card, ph, lajna.hash(p_token)) on conflict (token_hash) do nothing;
  return jsonb_build_object('ok', true);
end $$;

-- حال طلب هذا الجوال
create or replace function public.lj_state(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s text;
begin
  if not private.allow('lajna_chk', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if (lajna.who(p_token)).id is not null then return jsonb_build_object('ok', true, 'state', 'live'); end if;
  select status into s from lajna.asks where token_hash = lajna.hash(p_token);
  return jsonb_build_object('ok', true, 'state', case s when 'sent' then 'wait' when 'refused' then 'refused' else 'none' end);
end $$;

-- رابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. لجنة لها رئيس لا يأخذها رابط
create or replace function public.lj_card(p_owner text, p_token text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; v int;
begin
  if not private.allow('lajna_key', 60, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from lajna.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or l.status <> 'approved' or not (k.phone = any (l.phones)) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{22}$' then return jsonb_build_object('ok', true, 'name', l.name, 'card', l.id); end if;
  select id into v from lajna.committees where card_id = l.id;
  if v is null then
    if not (l.category_id = any ((select cats from lajna.config)::bigint[])) then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    v := lajna.make(l.id);
  end if;
  if exists (select 1 from lajna.members where committee_id = v and role = 'chair' and revoked_at is null and token_hash <> lajna.hash(p_token)) then
    return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  insert into lajna.members (committee_id, token_hash, role) values (v, lajna.hash(p_token), 'chair') on conflict (token_hash) do nothing;
  perform lajna.publish();
  return jsonb_build_object('ok', true, 'name', l.name, 'card', l.id);
end $$;

-- الرئيس وحده: زر تسجيل على البطاقة لكل الناس، أو الرابط السرّي وحده (الأصل)
create or replace function public.lj_public(p_token text, p_on boolean default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; c lajna.committees;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null or m.role <> 'chair' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_on is not null then update lajna.committees set public_reg = p_on where id = m.committee_id; end if;
  select * into c from lajna.committees where id = m.committee_id;
  return jsonb_build_object('ok', true, 'on', c.public_reg, 'card', c.card_id);
end $$;

create or replace function public.lajna_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a lajna.asks; v int; cid bigint := nullif(p_arg->>'card', '')::bigint;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into a from lajna.asks where id = (p_arg->>'id')::int and card_id = cid and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from lajna.committees where card_id = a.card_id) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      v := lajna.make(a.card_id, a.card_key);
      insert into lajna.members (committee_id, token_hash, role) values (v, a.token_hash, 'chair');
      update lajna.asks set status = 'live' where id = a.id;
    else update lajna.asks set status = 'refused' where id = a.id; end if;
    perform lajna.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    -- يزيل الزر فقط: أسماء الأهالي المسجَّلين ولوحة اللجنة تبقى
    update lajna.committees set card_id = null where card_id = cid;
    perform lajna.publish();
  elsif p_act = 'power' then
    update lajna.config set enabled = (p_arg->>'on')::boolean;
    perform lajna.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from lajna.config),
    'live', (select count(*) from lajna.committees where card_id is not null and active),
    'card', (select jsonb_build_object('text', 'مربوط ببرنامج اللجنة (إزالته تخفي الزر وتبقي الأسماء)', 'at', x.created_at) from lajna.committees x where x.card_id = cid),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', 'برنامج توزيع المازوت على أهل الحي', 'taken', exists (select 1 from lajna.committees o where o.card_id = l.id)) order by x.sent_at, x.id), '[]'::jsonb)
      from lajna.asks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

revoke all on function lajna.publish() from public, anon, authenticated;
revoke all on function lajna.make(bigint, text) from public, anon, authenticated;
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('lj_page', 'lj_ask', 'lj_state', 'lj_card', 'lj_public') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.lajna_admin(text, jsonb) from public, anon;
grant execute on function public.lajna_admin(text, jsonb) to authenticated;

-- لجنة غرناطة 2: اسمها كاملاً، وربطها ببطاقتها
update lajna.committees set name = 'لجنة حي غرناطة 2' where slug = 'gharnata2' and name = 'غرناطة 2';
update lajna.committees c set card_id = l.id from public.listings l where c.slug = 'gharnata2' and c.card_id is null and l.id = 39203;

select lajna.publish();
notify pgrst, 'reload schema';
