-- تغيير رقم بطاقة واحدة من الإدارة (طلب مجيد 25/12): إلى رقم فارغ، أو تبادل مع بطاقة تحمله، أو الرقم التالي في مجموعتها.
-- p_new فارغ = التالي في مجموعة تصنيفها. الرقم المأخوذ لا يتغير إلا بـp_swap بعد أن يرى المدير صاحبته.
create or replace function public.admin_card_renumber(p_id bigint, p_new bigint default null, p_swap boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a public.listings; b public.listings; n bigint; s record; mv jsonb; sq int;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(49001);
  lock table public.listings in share row exclusive mode;
  select * into a from public.listings where id = p_id;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if not exists (select 1 from private.card_old) then return jsonb_build_object('ok', false, 'error', 'first'); end if;
  if p_new is null and a.category_id is null then return jsonb_build_object('ok', false, 'error', 'nocat'); end if;
  if p_new is not null and p_new not between 1 and 999999 then return jsonb_build_object('ok', false, 'error', 'range'); end if;
  if p_new = p_id then return jsonb_build_object('ok', false, 'error', 'same'); end if;
  n := coalesce(p_new, private.next_card(a.category_id));
  select * into b from public.listings where id = n;
  if found and not coalesce(p_swap, false) then
    return jsonb_build_object('ok', false, 'error', 'taken', 'id', b.id, 'name', b.name, 'status', b.status);
  end if;

  drop table if exists pg_temp.card_map;
  create temp table card_map (old bigint primary key, new bigint not null unique) on commit drop;
  insert into card_map values (a.id, n);
  if b.id is not null then insert into card_map values (n, a.id); end if;

  alter table public.listings disable trigger user;
  update public.listings set admin_note = private.map_note(admin_note), updated_at = now()
    where admin_note ~ format('#(%s|%s)(?![0-9])', a.id, n) and admin_note is distinct from private.map_note(admin_note);
  update public.listings l set id = -m.new from card_map m where l.id = m.old;
  update public.listings set id = -id, updated_at = now() where id < 0;
  alter table public.listings enable trigger user;

  update public.audit_log g set listing_id = m.new from card_map m where g.listing_id = m.old;
  delete from private.track_seen t using card_map m where t.listing_id = m.old;
  for s in select key, value from public.settings where key <> 'card_moves' loop
    update public.settings set value = private.map_setting(s.key, s.value) where key = s.key and value is distinct from private.map_setting(s.key, s.value);
  end loop;
  insert into private.tombstones (listing_id) select m.old from card_map m where not exists (select 1 from public.listings l where l.id = m.old)
    on conflict (listing_id) do update set deleted_at = now();
  delete from private.tombstones t using card_map m where t.listing_id = m.new;
  insert into private.card_old (old, id) select old, new from card_map on conflict (old) do update set id = excluded.id;

  -- آخر 200 تبديل يقرؤها جهاز الزائر لينقل مفضلته (الأرقام وحدها)
  select value into mv from public.settings where key = 'card_moves';
  sq := coalesce((mv ->> 'seq')::int, 0) + 1;
  mv := coalesce(mv -> 'm', '[]'::jsonb) || jsonb_build_array(jsonb_build_array(sq, (select jsonb_object_agg(old, new) from card_map)));
  if jsonb_array_length(mv) > 200 then mv := mv - 0; end if;
  insert into public.settings (key, value, is_public) values ('card_moves', jsonb_build_object('seq', sq, 'm', mv), true)
    on conflict (key) do update set value = excluded.value, is_public = true;

  insert into public.audit_log (user_id, action, listing_id, listing_name, changes)
    select auth.uid(), 'update', l.id, l.name, jsonb_build_object('id', jsonb_build_array(m.old, m.new)) from card_map m join public.listings l on l.id = m.new;
  return jsonb_build_object('ok', true, 'id', n, 'name', a.name, 'swapped', case when b.id is not null then jsonb_build_object('id', a.id, 'name', b.name) end);
end $$;
revoke execute on function public.admin_card_renumber(bigint, bigint, boolean) from public, anon;
grant execute on function public.admin_card_renumber(bigint, bigint, boolean) to authenticated;

-- صيغة قيد «ترقيم البطاقات» في السجل: عدد، لا حقل تغيّر
update public.audit_log set action = 'import', changes = jsonb_build_object('count', changes -> 'cards')
  where listing_name = 'ترقيم البطاقات' and action = 'update' and changes ? 'cards';

notify pgrst, 'reload schema';
