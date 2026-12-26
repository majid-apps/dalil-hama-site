-- دليل حماة — بطاقتان للجنة واحدة (طلب مجيد 26/12: المختار ورئيس لجنة الحي قائمة أهالٍ واحدة).
-- لكل بطاقة إضافية سطر في lajna.cards برمزها العام؛ الأعضاء والتسجيلات في اللجنة نفسها. آمنة للإعادة. الحذف مع المخطط (drop/lajna.sql).

create table if not exists lajna.cards (
  card_id      bigint primary key references public.listings (id) on update cascade on delete cascade,
  committee_id int not null references lajna.committees (id) on delete cascade,
  card_key     text not null unique
);
alter table lajna.cards enable row level security;

create or replace function lajna.committee_of(p_card bigint)
returns int language sql stable security definer set search_path = public as $$
  select id from lajna.committees where card_id = p_card
  union all select committee_id from lajna.cards where card_id = p_card
  limit 1
$$;
revoke all on function lajna.committee_of(bigint) from public, anon, authenticated;

create or replace function lajna.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_lajna', jsonb_build_object('on', c.enabled, 'path', '/lajna/', 'icon', 'list', 'cats', to_jsonb(c.cats), 'names', '{}'::jsonb,
      'title', 'لجان الأحياء والمخاتير', 'open', 'توزيع المازوت على أهل الحي', 'mine', 'لوحة اللجنة', 'ask', 'برنامج توزيع المازوت على أهل الحي',
      'askNote', 'للجنة الحي أو المختار: يسجّل الأهالي من جوالاتهم، وتُرتَّب الدفعات وتُطبع أوراق الاستلام.',
      'invite', 'في دليل حماة برنامج للجان الأحياء والمخاتير: تسجيل الأهالي على المازوت وتوزيعه بالدفعات من الجوال.',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(q.card_id::text, q.card_key), '{}'::jsonb)
                                          from (select m.card_id, m.card_key from lajna.committees m where m.card_id is not null and m.active
                                                union all
                                                select x.card_id, x.card_key from lajna.cards x join lajna.committees m on m.id = x.committee_id where m.active) q) else '{}'::jsonb end), true
    from lajna.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function public.lj_page(p_card bigint default null, p_key text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g lajna.config; m lajna.committees; l public.listings; cid bigint;
begin
  if not private.allow('lajna_chk', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into g from lajna.config;
  if not g.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if p_key is not null then
    select * into m from lajna.committees where card_key = p_key and active;
    if not found then   -- رمز بطاقة ثانية للجنة نفسها
      select c.* into m from lajna.cards x join lajna.committees c on c.id = x.committee_id where x.card_key = p_key and c.active;
      if found then select card_id into cid from lajna.cards where card_key = p_key; end if;
    else cid := m.card_id;
    end if;
    if m.id is null then   -- معاينة طلب لم يُقبل بعد
      select l2.* into l from lajna.asks a join public.listings l2 on l2.id = a.card_id where a.card_key = p_key and l2.status = 'approved';
      if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    else
      select * into l from public.listings where id = cid and status = 'approved';
      if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
    end if;
  else
    select * into l from public.listings where id = p_card and status = 'approved' and category_id = any (g.cats);
    select * into m from lajna.committees where id = lajna.committee_of(p_card) and active;
    if l.id is null and m.id is not null then select * into l from public.listings where id = p_card and status = 'approved'; end if;
    if l.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  end if;
  return jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'phones', to_jsonb(l.phones), 'committee', m.id is not null,
    'reg', case when m.public_reg then m.slug || '.' || m.reg_key end);
end $$;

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
  if lajna.committee_of(p_card) is not null then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if (select count(*) from lajna.asks where status = 'sent') >= 200
     or (select count(*) from lajna.asks where status = 'sent' and card_id = p_card) >= 5 then
    return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  insert into lajna.asks (card_id, phone, token_hash) values (p_card, ph, lajna.hash(p_token)) on conflict (token_hash) do nothing;
  return jsonb_build_object('ok', true);
end $$;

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
  v := lajna.committee_of(l.id);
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

create or replace function public.lajna_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a lajna.asks; v int; cid bigint := nullif(p_arg->>'card', '')::bigint;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into a from lajna.asks where id = (p_arg->>'id')::int and card_id = cid and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if lajna.committee_of(a.card_id) is not null then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      v := lajna.make(a.card_id, a.card_key);
      insert into lajna.members (committee_id, token_hash, role) values (v, a.token_hash, 'chair');
      update lajna.asks set status = 'live' where id = a.id;
    else update lajna.asks set status = 'refused' where id = a.id; end if;
    perform lajna.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    -- يزيل الزر فقط: أسماء الأهالي المسجَّلين ولوحة اللجنة تبقى
    update lajna.committees set card_id = null where card_id = cid;
    delete from lajna.cards where card_id = cid;
    perform lajna.publish();
  elsif p_act = 'power' then
    update lajna.config set enabled = (p_arg->>'on')::boolean;
    perform lajna.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from lajna.config),
    'live', (select count(*) from lajna.committees where card_id is not null and active) + (select count(*) from lajna.cards),
    'card', (select jsonb_build_object('text', 'مربوط ببرنامج اللجنة (إزالته تخفي الزر وتبقي الأسماء)', 'at', x.created_at) from lajna.committees x where x.id = lajna.committee_of(cid)),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', 'برنامج توزيع المازوت على أهل الحي', 'taken', lajna.committee_of(l.id) is not null) order by x.sent_at, x.id), '[]'::jsonb)
      from lajna.asks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- غرناطة 1: المختار (#39204) على لجنة رئيس اللجنة (#39202). تُنقل رموز لوحته إلى اللجنة نفسها فيبقى رابطه المرسَل صالحاً،
-- وتُحذف لجنته المنفصلة إن كانت بلا تسجيلات.
do $$
declare main int; other lajna.committees;
begin
  select id into main from lajna.committees where card_id = 39202;
  select * into other from lajna.committees where card_id = 39204;
  if main is null or other.id is null or main = other.id then return; end if;
  if exists (select 1 from lajna.regs r join lajna.campaigns c on c.id = r.campaign_id where c.committee_id = other.id) then return; end if;
  update lajna.members set committee_id = main where committee_id = other.id;
  delete from lajna.committees where id = other.id;
  insert into lajna.cards (card_id, committee_id, card_key) values (39204, main, other.card_key);
  update lajna.committees set name = 'لجنة حي غرناطة 1' where id = main;
end $$;

select lajna.publish();
notify pgrst, 'reload schema';
