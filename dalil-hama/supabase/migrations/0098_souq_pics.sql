-- سوق حماة: صور الإعلان، 3 للمعروض والمفقودات وواحدة للمطلوب (طلب مجيد 29/12). تُطلب الصورة عند ضغط «الصور» وحده. آمن للإعادة.
create table if not exists souq.pics (
  ad_id bigint   not null references souq.ads (id) on delete cascade,
  n     smallint not null check (n between 0 and 2),
  pic   text     not null check (char_length(pic) <= 65000 and pic ~ '^data:image/jpeg;base64,[A-Za-z0-9+/]+=*$'),
  primary key (ad_id, n)
);

insert into private.rate_limits (kind, max_hits) values ('souq_pic', 60)   -- صور يرفعها زائر في اليوم لكل عنوان
on conflict (kind) do nothing;

create or replace function souq.ad_json(a souq.ads)
returns jsonb language sql stable as $$
  select jsonb_build_object('id', a.id, 'kind', a.kind, 'deal', a.deal, 'cat', a.cat, 'title', a.title, 'area', a.area, 'note', a.note,
    'price', a.price, 'name', a.name, 'phone', a.phone, 'status', a.status, 'until', a.until, 'at', a.created_at,
    'pics', (select coalesce(jsonb_agg(p.n order by p.n), '[]'::jsonb) from souq.pics p where p.ad_id = a.id))
$$;
revoke all on function souq.ad_json(souq.ads) from public, anon, authenticated;

-- صورة إعلان منشور للجميع، وصورة غير المنشور للإدارة وحدها
create or replace function public.sq_pic(p_id bigint, p_n int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if not private.allow('souq', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select p.pic into v from souq.pics p join souq.ads a on a.id = p.ad_id
    where p.ad_id = p_id and p.n = p_n and ((a.status = 'live' and a.until >= souq.today()) or public.is_admin());
  if v is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'pic', v);
end $$;

-- {token أو id (للإدارة)، n، pic}. صورة من صاحب إعلان منشور تعيده للمراجعة. pic فارغ = حذف.
create or replace function public.sq_pic_put(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_n int := coalesce(p->>'n', '0')::int; v_pic text := coalesce(p->>'pic', ''); v_admin boolean := coalesce(p->>'token', '') = '';
begin
  if v_admin then
    if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
    select id into v_id from souq.ads where id = (p->>'id')::bigint;
  else
    if not private.allow('souq_pic', 60, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
    select id into v_id from souq.ads where token_hash = souq.hash(p->>'token');
  end if;
  if v_id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if v_pic <> '' and v_n > 0 and (select kind from souq.ads where id = v_id) = 'want' then return jsonb_build_object('ok', false, 'error', 'bad'); end if;
  if v_pic = '' then delete from souq.pics where ad_id = v_id and n = v_n;
  else
    begin
      insert into souq.pics values (v_id, v_n, v_pic) on conflict (ad_id, n) do update set pic = excluded.pic;
    exception when check_violation then return jsonb_build_object('ok', false, 'error', 'bad');
    end;
    if not v_admin then update souq.ads set status = 'wait' where id = v_id and status in ('live', 'done'); end if;
  end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.sq_pic(bigint, int), public.sq_pic_put(jsonb) from public;
grant execute on function public.sq_pic(bigint, int), public.sq_pic_put(jsonb) to anon, authenticated;
notify pgrst, 'reload schema';
