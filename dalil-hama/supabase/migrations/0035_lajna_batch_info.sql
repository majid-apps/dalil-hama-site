-- لجان الأحياء: مصدر الدفعة (صهريج/كازية…) وتاريخها لتظهر في ورقة التوزيع المطبوعة.
alter table lajna.batches add column if not exists source text not null default '';
alter table lajna.batches add column if not exists day date not null default ((now() at time zone 'Asia/Damascus')::date);

drop function if exists public.lj_batch_create(text, text, int, int, text);
create or replace function public.lj_batch_create(p_token text, p_title text, p_liters int, p_count int, p_sort text default 'time',
                                                 p_source text default '', p_day date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; k lajna.campaigns; b lajna.batches; n int;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_count is null or p_count not between 1 and 1000 then return jsonb_build_object('ok', false, 'error', 'count'); end if;
  select * into k from lajna.campaigns where committee_id = m.committee_id and kind = 'mazout';
  insert into lajna.batches (campaign_id, title, liters, source, day)
    values (k.id, left(btrim(coalesce(p_title, '')), 80), nullif(p_liters, 0), left(btrim(coalesce(p_source, '')), 30),
            coalesce(p_day, (now() at time zone 'Asia/Damascus')::date))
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
    'batches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'liters', b.liters, 'source', b.source, 'day', b.day,
                  'created', b.created_at, 'n', (select count(*) from lajna.regs r where r.batch_id = b.id),
                  'done', (select count(*) from lajna.regs r where r.batch_id = b.id and r.status = 'delivered'))
                  order by b.id desc), '[]'::jsonb) from lajna.batches b where b.campaign_id = k.id));
end $$;

grant execute on function public.lj_batch_create(text, text, int, int, text, text, date) to anon, authenticated;
grant execute on function public.lj_me(text) to anon, authenticated;
notify pgrst, 'reload schema';
