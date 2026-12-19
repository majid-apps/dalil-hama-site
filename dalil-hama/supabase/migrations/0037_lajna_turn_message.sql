-- لجان الأحياء: رسالة «حان دوركم» (كمية ومكان وموعد) ورابط شخصي لكل مسجَّل.
--  • للدفعة: مكان الاستلام وموعده وكمية الأسرة (نصوص حرة تكتبها اللجنة).
--  • لكل تسجيل رمز شخصي ref (8 أحرف) يفتح حالته مباشرة دون رقم وطني: يصله عند التسجيل، وتضعه اللجنة في رسالة واتساب «حان دوركم».
--  • notified_at: متى ضغطت اللجنة زر الإشعار لهذا الاسم.
alter table lajna.batches add column if not exists place     text not null default '';
alter table lajna.batches add column if not exists when_text text not null default '';
alter table lajna.batches add column if not exists qty       text not null default '';
alter table lajna.regs    add column if not exists ref text not null default translate(encode(extensions.gen_random_bytes(6), 'base64'), '+/=', '-_');
alter table lajna.regs    add column if not exists notified_at timestamptz;
create unique index if not exists regs_ref on lajna.regs (ref);

-- JSON حالة تسجيل (يُستعمل من الاستعلام بالرقم الوطني أو بالرمز الشخصي)
create or replace function lajna.status_json(r lajna.regs)
returns jsonb language plpgsql stable set search_path = public as $$
declare b lajna.batches;
begin
  select * into b from lajna.batches where id = r.batch_id;
  return jsonb_build_object('ok', true, 'found', true, 'first', split_part(r.full_name, ' ', 1), 'status', r.status,
    'confirmed', r.confirmed_at is not null,
    'batch', case when b.id is null then null else jsonb_build_object('id', b.id, 'day', b.day, 'source', b.source,
      'liters', b.liters, 'place', b.place, 'when', b.when_text, 'qty', b.qty) end);
end $$;
revoke all on function lajna.status_json(lajna.regs) from public, anon, authenticated;

create or replace function public.lj_status(p_slug text, p_key text, p_nid text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k lajna.campaigns; r lajna.regs; nd text := lajna.digits(p_nid);
begin
  if not private.allow('lajna_chk', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select k2.* into k from lajna.campaigns k2 join lajna.committees c on c.id = k2.committee_id
    where c.slug = p_slug and c.reg_key = p_key and c.active and k2.kind = 'mazout';
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into r from lajna.regs where campaign_id = k.id and nid = nd;
  if not found then return jsonb_build_object('ok', true, 'found', false); end if;
  return lajna.status_json(r);
end $$;

-- الحالة بالرمز الشخصي (رابط واتساب «حان دوركم»)
create or replace function public.lj_my(p_slug text, p_key text, p_ref text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k lajna.campaigns; r lajna.regs;
begin
  if not private.allow('lajna_chk', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select k2.* into k from lajna.campaigns k2 join lajna.committees c on c.id = k2.committee_id
    where c.slug = p_slug and c.reg_key = p_key and c.active and k2.kind = 'mazout';
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into r from lajna.regs where campaign_id = k.id and ref = coalesce(p_ref, '');
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return lajna.status_json(r);
end $$;

create or replace function public.lj_my_confirm(p_slug text, p_key text, p_ref text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k lajna.campaigns;
begin
  if not private.allow('lajna_chk', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select k2.* into k from lajna.campaigns k2 join lajna.committees c on c.id = k2.committee_id
    where c.slug = p_slug and c.reg_key = p_key and c.active and k2.kind = 'mazout';
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update lajna.regs set confirmed_at = coalesce(confirmed_at, now())
    where campaign_id = k.id and ref = coalesce(p_ref, '') and status in ('batch', 'delivered');
  if not found then return jsonb_build_object('ok', false, 'error', 'not_eligible'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- اللجنة: علّمت أنها أرسلت إشعاراً لهذه الأسماء
create or replace function public.lj_notified(p_token text, p_ids bigint[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members;
begin
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update lajna.regs r set notified_at = now() from lajna.campaigns k
    where r.id = any(p_ids) and r.campaign_id = k.id and k.committee_id = m.committee_id;
  return jsonb_build_object('ok', true);
end $$;

drop function if exists public.lj_batch_create(text, text, int, int, text, text, date);
create or replace function public.lj_register(p_slug text, p_key text, p_name text, p_nid text, p_phone text,
                                              p_family int, p_bldg text, p_street text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  rf text;
  k  lajna.campaigns;
  nm text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  nd text := lajna.digits(p_nid);
  ph text := lajna.digits(p_phone);
  bl text := btrim(coalesce(p_bldg, ''));
  st text := btrim(coalesce(p_street, ''));
begin
  if not private.allow('lajna', 300, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select k2.* into k from lajna.campaigns k2 join lajna.committees c on c.id = k2.committee_id
    where c.slug = p_slug and c.reg_key = p_key and c.active and k2.kind = 'mazout';
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not k.open then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  if char_length(nm) not between 5 and 80 or array_length(string_to_array(nm, ' '), 1) < 3 then
    return jsonb_build_object('ok', false, 'error', 'name'); end if;
  if nd !~ '^[0-9]{11}$' then return jsonb_build_object('ok', false, 'error', 'nid'); end if;
  if char_length(ph) not between 9 and 15 then return jsonb_build_object('ok', false, 'error', 'phone'); end if;
  if p_family is null or p_family not between 1 and 40 then return jsonb_build_object('ok', false, 'error', 'family'); end if;
  if char_length(bl) not between 1 and 60 then return jsonb_build_object('ok', false, 'error', 'bldg'); end if;
  if char_length(st) > 80 then return jsonb_build_object('ok', false, 'error', 'street'); end if;
  insert into lajna.regs (campaign_id, full_name, nid, phone, family, bldg, street)
    values (k.id, nm, nd, ph, p_family, bl, st)
    on conflict (campaign_id, nid) do nothing
    returning ref into rf;
  if not found then return jsonb_build_object('ok', false, 'error', 'dup'); end if;
  return jsonb_build_object('ok', true, 'ref', rf);
end $$;

create or replace function public.lj_batch_create(p_token text, p_title text, p_liters int, p_count int, p_sort text default 'time',
                                                 p_source text default '', p_day date default null,
                                                 p_place text default '', p_when text default '', p_qty text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; k lajna.campaigns; b lajna.batches; n int;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_count is null or p_count not between 1 and 1000 then return jsonb_build_object('ok', false, 'error', 'count'); end if;
  select * into k from lajna.campaigns where committee_id = m.committee_id and kind = 'mazout';
  insert into lajna.batches (campaign_id, title, liters, source, day, place, when_text, qty)
    values (k.id, left(btrim(coalesce(p_title, '')), 80), nullif(p_liters, 0), left(btrim(coalesce(p_source, '')), 30),
            coalesce(p_day, (now() at time zone 'Asia/Damascus')::date),
            left(btrim(coalesce(p_place, '')), 100), left(btrim(coalesce(p_when, '')), 100), left(btrim(coalesce(p_qty, '')), 100))
    returning * into b;
  with pick as (
    select r.id from lajna.regs r where r.campaign_id = k.id and r.status = 'waiting'
    order by case when p_sort = 'street' then r.street end, case when p_sort = 'street' then r.bldg end,
             case when p_sort = 'bldg' then r.bldg end, case when p_sort = 'bldg' then r.street end,
             case when p_sort = 'family' then -r.family end, r.created_at, r.id
    limit p_count for update)
  update lajna.regs r set status = 'batch', batch_id = b.id from pick where r.id = pick.id;
  get diagnostics n = row_count;
  if n = 0 then delete from lajna.batches where id = b.id; return jsonb_build_object('ok', false, 'error', 'empty'); end if;
  return jsonb_build_object('ok', true, 'batch', b.id, 'n', n);
end $$;

create or replace function public.lj_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; c lajna.committees; k lajna.campaigns;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into c from lajna.committees where id = m.committee_id;
  select * into k from lajna.campaigns where committee_id = c.id and kind = 'mazout';
  return jsonb_build_object('ok', true, 'role', m.role, 'label', m.label, 'committee', c.name, 'slug', c.slug,
    'open', k.open, 'reg_key', c.reg_key,
    'waiting',   (select count(*) from lajna.regs where campaign_id = k.id and status = 'waiting'),
    'batch',     (select count(*) from lajna.regs where campaign_id = k.id and status = 'batch'),
    'delivered', (select count(*) from lajna.regs where campaign_id = k.id and status = 'delivered'),
    'confirmed', (select count(*) from lajna.regs where campaign_id = k.id and confirmed_at is not null),
    'batches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'liters', b.liters, 'source', b.source, 'place', b.place, 'when', b.when_text, 'qty', b.qty, 'day', b.day,
                  'created', b.created_at, 'n', (select count(*) from lajna.regs r where r.batch_id = b.id),
                  'done', (select count(*) from lajna.regs r where r.batch_id = b.id and r.status = 'delivered'))
                  order by b.id desc), '[]'::jsonb) from lajna.batches b where b.campaign_id = k.id));
end $$;

create or replace function public.lj_list(p_token text, p_status text default 'waiting', p_sort text default 'time',
                                          p_batch int default null, p_q text default '', p_limit int default 500)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; k lajna.campaigns; q text := btrim(coalesce(p_q, '')); out jsonb;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into k from lajna.campaigns where committee_id = m.committee_id and kind = 'mazout';
  select coalesce(jsonb_agg(to_jsonb(x) order by x.ord), '[]'::jsonb) into out from (
    select r.id, r.full_name as name, r.nid, r.phone, r.family, r.bldg, r.street, r.status, r.batch_id,
           r.created_at as at, r.note, (r.confirmed_at is not null) as confirmed, r.ref, (r.notified_at is not null) as notified,
           row_number() over (order by
             case when p_sort = 'street' then r.street end, case when p_sort = 'street' then r.bldg end,
             case when p_sort = 'bldg' then r.bldg end, case when p_sort = 'bldg' then r.street end,
             case when p_sort = 'family' then -r.family end, r.created_at, r.id) as ord
    from lajna.regs r
    where r.campaign_id = k.id
      and (p_status = 'all' or r.status = p_status)
      and (p_batch is null or r.batch_id = p_batch)
      and (q = '' or r.full_name ilike '%' || q || '%' or r.nid like '%' || lajna.digits(q) || '%' and lajna.digits(q) <> ''
           or r.bldg ilike '%' || q || '%' or r.street ilike '%' || q || '%' or r.phone like '%' || lajna.digits(q) || '%' and lajna.digits(q) <> '')
    order by ord
    limit least(greatest(coalesce(p_limit, 500), 1), 1000)
  ) x;
  return jsonb_build_object('ok', true, 'rows', out);
end $$;

do $$
declare f text;
begin
  foreach f in array array['lj_status(text,text,text)', 'lj_my(text,text,text)', 'lj_my_confirm(text,text,text)', 'lj_notified(text,bigint[])',
    'lj_register(text,text,text,text,text,int,text,text)', 'lj_batch_create(text,text,int,int,text,text,date,text,text,text)',
    'lj_me(text)', 'lj_list(text,text,text,int,text,int)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
