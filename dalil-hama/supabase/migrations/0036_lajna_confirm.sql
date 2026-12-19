-- لجان الأحياء: تأكيد الاستلام من المستفيد عبر رابط التسجيل نفسه.
-- المستفيد يدخل رقمه الوطني فيرى حالته (بلا بيانات سوى اسمه الأول)، وإن كان اسمه في دفعة أو مُعلَّماً «استلم» يضغط «أؤكد الاستلام».
-- التأكيد لا يغيّر حالة الاسم؛ يسجَّل وقته (confirmed_at) فيظهر للجنة «✔ أكّد» ويبقى التعليم بيد اللجنة.
alter table lajna.regs add column if not exists confirmed_at timestamptz;

-- حالة مسجَّل برقمه الوطني (تحتاج رمز رابط التسجيل)
create or replace function public.lj_status(p_slug text, p_key text, p_nid text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k lajna.campaigns; r lajna.regs; b lajna.batches; nd text := lajna.digits(p_nid);
begin
  if not private.allow('lajna_chk', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select k2.* into k from lajna.campaigns k2 join lajna.committees c on c.id = k2.committee_id
    where c.slug = p_slug and c.reg_key = p_key and c.active and k2.kind = 'mazout';
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into r from lajna.regs where campaign_id = k.id and nid = nd;
  if not found then return jsonb_build_object('ok', true, 'found', false); end if;
  select * into b from lajna.batches where id = r.batch_id;
  return jsonb_build_object('ok', true, 'found', true, 'first', split_part(r.full_name, ' ', 1), 'status', r.status,
    'confirmed', r.confirmed_at is not null,
    'batch', case when b.id is null then null else jsonb_build_object('id', b.id, 'day', b.day, 'source', b.source, 'liters', b.liters) end);
end $$;

-- «أؤكد الاستلام»: ممكن لمن اسمه في دفعة أو مُعلَّم «استلم»
create or replace function public.lj_confirm(p_slug text, p_key text, p_nid text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k lajna.campaigns; nd text := lajna.digits(p_nid);
begin
  if not private.allow('lajna_chk', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select k2.* into k from lajna.campaigns k2 join lajna.committees c on c.id = k2.committee_id
    where c.slug = p_slug and c.reg_key = p_key and c.active and k2.kind = 'mazout';
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update lajna.regs set confirmed_at = coalesce(confirmed_at, now())
    where campaign_id = k.id and nid = nd and status in ('batch', 'delivered');
  if not found then return jsonb_build_object('ok', false, 'error', 'not_eligible'); end if;
  return jsonb_build_object('ok', true);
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
           r.created_at as at, r.note, (r.confirmed_at is not null) as confirmed,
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
    'batches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'liters', b.liters, 'source', b.source, 'day', b.day,
                  'created', b.created_at, 'n', (select count(*) from lajna.regs r where r.batch_id = b.id),
                  'done', (select count(*) from lajna.regs r where r.batch_id = b.id and r.status = 'delivered'))
                  order by b.id desc), '[]'::jsonb) from lajna.batches b where b.campaign_id = k.id));
end $$;

do $$
declare f text;
begin
  foreach f in array array['lj_status(text,text,text)', 'lj_confirm(text,text,text)', 'lj_list(text,text,text,int,text,int)', 'lj_me(text)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;
notify pgrst, 'reload schema';
