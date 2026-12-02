-- دليل حماة — رابط إدارة بطاقة بصلاحية أطول ودون حذف البطاقة (مدير مساعد لنشاط واحد، مثل مسجد).
-- يعمل بصفحة صاحب الرقم نفسها (/r/#رمز): تعديل وإبلاغ، ويحذف صاحبه رقمه هو فقط، ولا يستطيع حذف البطاقة كاملة
-- ولا حذف رقمها الوحيد (فتبقى البطاقة). يولّده المدير من نافذة تعديل النشاط.
alter table public.owner_links add column if not exists keep_card boolean not null default false;

drop function if exists public.admin_owner_link(bigint, text, text);
create or replace function public.admin_owner_link(p_listing bigint, p_phone text, p_token text, p_days int default null, p_keep boolean default false)
returns boolean language plpgsql security definer set search_path = public as $$
declare n text := public.normalize_phone(p_phone);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(p_token, '') !~ '^[A-Za-z0-9_-]{22}$' then raise exception 'رمز غير صالح'; end if;
  if p_days is not null and (p_days < 1 or p_days > 3650) then raise exception 'مدة غير صالحة'; end if;
  if not exists (select 1 from public.listings where id = p_listing and n = any(phones)) then
    raise exception 'الرقم ليس في هذه البطاقة';
  end if;
  insert into public.owner_links (token, listing_id, phone, keep_card, expires_at)
  values (private.tok_hash(p_token), p_listing, n, coalesce(p_keep, false), now() + make_interval(days => coalesce(p_days, 60)))
  on conflict (token) do nothing;
  return true;
end $$;
revoke execute on function public.admin_owner_link(bigint, text, text, int, boolean) from public, anon;
grant execute on function public.admin_owner_link(bigint, text, text, int, boolean) to authenticated;

-- معلومات الرابط (كما في 0020) مع علامة keep
create or replace function public.owner_link_info(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  k public.owner_links;
  l record;
begin
  if not private.allow('owner', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_token);
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select x.id, x.name, x.status, x.phones, x.address, x.description, c.name as cat into l
    from public.listings x left join public.categories c on c.id = x.category_id where x.id = k.listing_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  return jsonb_build_object('ok', true, 'id', l.id, 'name', l.name, 'category', l.cat, 'phone', k.phone,
    'address', l.address, 'description', l.description,
    'published', l.status = 'approved', 'card_live', l.status in ('approved', 'pending'),
    'in_card', k.phone = any(l.phones),
    'others', cardinality(l.phones) - case when k.phone = any(l.phones) then 1 else 0 end,
    'keep', k.keep_card,
    'action', k.action, 'expired', k.expires_at < now());
end $$;
grant execute on function public.owner_link_info(text) to anon, authenticated;

-- الحذف (كما في 0020): رابط keep لا يحذف البطاقة ولا رقمها الوحيد
create or replace function public.owner_delete(p_token text, p_card boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  k public.owner_links;
  l record;
  th text := private.tok_hash(p_token);
  v_status public.listing_status;
begin
  if not private.allow('owner', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into k from public.owner_links where token = th for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select status into v_status from public.listings where id = k.listing_id;
  if k.action = 'reject' then return jsonb_build_object('ok', true, 'already', true, 'card_live', coalesce(v_status in ('approved', 'pending'), false)); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select id, phones into l from public.listings where id = k.listing_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if k.keep_card and (p_card or cardinality(l.phones) <= 1) then return jsonb_build_object('ok', false, 'error', 'keep_card'); end if;
  perform private.exclude_phone(k.phone, 'حذف صاحبه رقمه من رابطه', true, 'حذف صاحبه رقمه من رابطه');
  if p_card then
    update public.listings set status = 'rejected',
           admin_note = btrim(coalesce(admin_note, '') || E'\n🗑 حذف صاحب الرقم بطاقته كاملة من رابطه ' || current_date, E'\n')
     where id = k.listing_id and status <> 'rejected';
  end if;
  update public.owner_links set used_at = now(), action = 'reject' where token = th;
  select status into v_status from public.listings where id = k.listing_id;
  return jsonb_build_object('ok', true, 'action', 'reject', 'card_live', coalesce(v_status in ('approved', 'pending'), false));
end $$;
revoke execute on function public.owner_delete(text, boolean) from public;
grant execute on function public.owner_delete(text, boolean) to anon, authenticated;
