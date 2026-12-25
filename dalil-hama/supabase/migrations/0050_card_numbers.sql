-- أرقام البطاقات حسب المجال (طلب مجيد 25/12): 1–999 خاص، ثم مجموعة لكل مجال.
-- هذا الملف يجهّز الترقيم ولا يغيّر رقم أي بطاقة: التنفيذ من الإدارة «ترقيم البطاقات» (admin_card_numbers) بعد المعاينة.

-- ───────── المجموعات ─────────
create table if not exists private.card_groups (
  k     text primary key,
  ord   smallint not null,
  title text not null,
  lo    bigint not null,
  hi    bigint not null,
  next  bigint not null,             -- الرقم التالي؛ لا يرجع إلى الوراء فلا يُعطى رقم بطاقة محذوفة لغيرها
  cats  smallint[] not null default '{}'  -- تصنيفات المجموعة بترتيب ظهورها فيها
);
insert into private.card_groups (k, ord, title, lo, hi, next, cats) values
  ('own',     1, 'خاص',                          1,     999,   1,     '{}'),
  ('mosque',  2, 'مساجد وشؤون دينية',            1000,  1999,  1000,  '{40,47}'),
  ('health',  3, 'مشافٍ ومخابر',                 2000,  3999,  2000,  '{1,102,5,6,103}'),
  ('pharm',   4, 'صيدليات',                      4000,  5999,  4000,  '{4}'),
  ('doctor',  5, 'أطباء وأسنان',                 6000,  9999,  6000,  '{2,3}'),
  ('law',     6, 'محامون ومحاسبون',              10000, 10999, 10000, '{33,98}'),
  ('eng',     7, 'مهندسون',                      11000, 11999, 11000, '{34}'),
  ('company', 8, 'شركات ومعامل',                 12000, 18999, 12000, '{36,37}'),
  ('food',    9, 'أغذية ومطاعم',                 19000, 23999, 19000, '{7,8,9,10,11,104,62,112}'),
  ('shop',   10, 'محلات',                        24000, 30999, 24000, '{20,12,13,14,15,16,17,18,99,101,109,107,44}'),
  ('craft',  11, 'سيارات وورشات وبناء',          31000, 34999, 31000, '{23,22,95,19,25,26,27,105,106,108,97}'),
  ('service',12, 'خدمات وتعليم وتجميل',          35000, 38999, 35000, '{21,38,39,31,32,113,96,28,29,30,43,46,45}'),
  ('public', 13, 'حكومة وجمعيات وبنوك ووقود',    39000, 39999, 39000, '{41,42,74,35,24,111}'),
  ('extra',  14, 'احتياط',                       40000, 999999, 40000, '{}')
on conflict (k) do nothing;

-- الأرقام الخاصة: القديم ← الجديد (بلا أسماء). تُستعمل في التنفيذ الأول وحده
create table if not exists private.card_own (old bigint primary key, new bigint not null unique);
insert into private.card_own (old, new) values
  (1, 1), (7, 2), (6, 3), (1011280, 4), (1011410, 5), (1011243, 6),
  (364, 20), (1026, 21), (3981, 22), (1001438, 23), (1001469, 24), (1003941, 25), (1004969, 26), (1011208, 27),
  (1011235, 28), (1011289, 29), (1011291, 30), (1011301, 31), (1011302, 32), (1011310, 33), (1011315, 34), (1014269, 35)
on conflict do nothing;

-- الرقم القديم ← البطاقة: لتبقى الروابط القديمة والمفضلة تعمل
create table if not exists private.card_old (
  old bigint primary key,
  id  bigint not null references public.listings (id) on update cascade on delete cascade
);
create index if not exists card_old_id_idx on private.card_old (id);

-- ───────── كل جدول يشير إلى بطاقة يتبع رقمها ─────────
do $$
declare c record;
begin
  for c in select conname, conrelid::regclass as t, pg_get_constraintdef(oid) as def from pg_constraint
            where contype = 'f' and confrelid = 'public.listings'::regclass and confupdtype <> 'c' loop
    execute format('alter table %s drop constraint %I, add constraint %I %s on update cascade', c.t, c.conname, c.conname, c.def);
  end loop;
end $$;

-- ───────── رقم البطاقة الجديدة ─────────
-- 0 = «أعطها رقماً»؛ والتسلسل القديم (فوق المليون) يبقى للرقم المؤقت: بطاقة بلا تصنيف، أو قبل التنفيذ
do $$
declare n bigint;
begin
  if (select attidentity from pg_attribute where attrelid = 'public.listings'::regclass and attname = 'id') <> '' then
    select nextval(pg_get_serial_sequence('public.listings', 'id')) into n;
    alter table public.listings alter column id drop identity;
    create sequence public.listings_id_seq owned by public.listings.id;
    perform setval('public.listings_id_seq', greatest(n, 1000000));
    alter table public.listings alter column id set default 0;
  end if;
end $$;
revoke all on sequence public.listings_id_seq from anon, authenticated;

create or replace function private.card_group(p_cat bigint)
returns text language sql stable set search_path = private as $$
  select coalesce((select k from private.card_groups where p_cat = any (cats)), 'service');
$$;

create or replace function private.next_card(p_cat bigint)
returns bigint language plpgsql security definer set search_path = private as $$
declare n bigint; g text;
begin
  if p_cat is null or not exists (select 1 from private.card_old) then return nextval('public.listings_id_seq'); end if;
  foreach g in array array[private.card_group(p_cat), 'extra'] loop
    -- تحديث الصف يقفله: إضافتان في اللحظة نفسها لا تأخذان رقماً واحداً
    loop
      update private.card_groups set next = next + 1 where k = g and next <= hi returning next - 1 into n;
      exit when n is null or not exists (select 1 from public.listings where id = n);
    end loop;
    if n is not null then return n; end if;
  end loop;
  return nextval('public.listings_id_seq');
end $$;
revoke execute on function private.next_card(bigint), private.card_group(bigint) from public, anon, authenticated;

create or replace function private.card_number()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.id, 0) = 0 then new.id := private.next_card(new.category_id); end if;
  return new;
end $$;
drop trigger if exists listings_number on public.listings;
create trigger listings_number before insert on public.listings for each row execute function private.card_number();

-- ───────── أدوات تبديل الأرقام داخل الإعدادات (تقرأ الجدول المؤقت card_map) ─────────
create or replace function private.map_id(p text)
returns text language plpgsql stable as $$
begin
  if p !~ '^[0-9]{1,18}$' then return p; end if;
  return coalesce((select m.new::text from pg_temp.card_map m where m.old = p::bigint), p);
end $$;
create or replace function private.map_keys(j jsonb)
returns jsonb language sql stable as $$
  select case when jsonb_typeof(j) = 'object' then coalesce((select jsonb_object_agg(private.map_id(key), value) from jsonb_each(j)), '{}'::jsonb) else j end;
$$;
create or replace function private.map_list(j jsonb)
returns jsonb language sql stable as $$
  select case when jsonb_typeof(j) = 'array' then coalesce((select jsonb_agg(case when jsonb_typeof(v) = 'number' then private.map_id(v #>> '{}')::bigint::text::jsonb else v end order by n)
                                                              from jsonb_array_elements(j) with ordinality x(v, n)), '[]'::jsonb) else j end;
$$;
create or replace function private.map_setting(p_key text, v jsonb)
returns jsonb language plpgsql stable as $$
declare f text;
begin
  if p_key in ('apps', 'hours', 'prices') then return private.map_keys(v); end if;
  if p_key = 'duty' then
    if v ? 'ids' then v := jsonb_set(v, '{ids}', private.map_list(v -> 'ids')); end if;
    if jsonb_typeof(v -> 'days') = 'object' then
      v := jsonb_set(v, '{days}', coalesce((select jsonb_object_agg(key, private.map_list(value)) from jsonb_each(v -> 'days')), '{}'::jsonb));
    end if;
    return v;
  end if;
  if p_key = 'landmarks' and jsonb_typeof(v -> 'items') = 'array' then
    return jsonb_set(v, '{items}', coalesce((select jsonb_agg(case when jsonb_typeof(e -> 1) = 'number' then jsonb_set(e, '{1}', private.map_id(e ->> 1)::jsonb) else e end order by n)
      from jsonb_array_elements(v -> 'items') with ordinality x(e, n)), '[]'::jsonb));
  end if;
  if p_key = 'dup_ok' and jsonb_typeof(v) = 'array' then   -- «رقم,رقم» مرتبة تصاعدياً
    return coalesce((select jsonb_agg((select string_agg(i::text, ',' order by i) from (select private.map_id(p)::bigint i from unnest(string_to_array(e, ',')) p) q) order by n)
      from jsonb_array_elements_text(v) with ordinality x(e, n)), '[]'::jsonb);
  end if;
  if p_key like 'prog\_%' then
    foreach f in array array['keys', 'opens'] loop
      if v ? f then v := jsonb_set(v, array[f], private.map_keys(v -> f)); end if;
    end loop;
  end if;
  return v;
end $$;
-- «#رقم» في ملاحظات الإدارة، إلا «بلاغ #…» فذلك رقم بلاغ
create or replace function private.map_note(p text)
returns text language sql stable as $$
  select string_agg(case when s ~ '^#[0-9]+$' and coalesce(prev, '') !~ 'بلاغ\s*$' then '#' || private.map_id(substr(s, 2)) else s end, '' order by n)
  from (select s, n, lag(s) over (order by n) prev
          from unnest(string_to_array(regexp_replace(p, '#([0-9]{1,7})(?![0-9])', E'\x01#\\1\x01', 'g'), E'\x01')) with ordinality x(s, n)) q;
$$;
revoke execute on function private.map_id(text), private.map_keys(jsonb), private.map_list(jsonb), private.map_setting(text, jsonb), private.map_note(text) from public, anon, authenticated;

-- ───────── المعاينة والتنفيذ ─────────
-- أول مرة: كل المنشور والمرشح. بعدها: البطاقات ذات الرقم المؤقت (فوق المليون) التي صار لها تصنيف، وحدها.
-- المخفي والمرفوض لا يأخذ رقماً من المجموعات؛ وإن كان رقمه القديم داخلها انتقل إلى ما فوق المليون.
create or replace function public.admin_card_numbers(p_apply boolean default false)
returns jsonb language plpgsql security definer set search_path = public set statement_timeout = '120s' as $$
declare first boolean; res jsonb; bad text; n int; r jsonb; s record;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(49001);
  first := not exists (select 1 from private.card_old);
  if p_apply then lock table public.listings in share row exclusive mode; end if;

  drop table if exists pg_temp.card_plan;
  create temp table card_plan on commit drop as
    select l.id, l.status, case when first and o.new is not null then 'own' else private.card_group(l.category_id) end as k,
           case when first then o.new end as own, l.category_id, l.area, l.name
      from public.listings l left join private.card_own o on o.old = l.id
     where l.status in ('approved', 'pending') and (first or (l.id >= 1000000 and l.category_id is not null));

  select jsonb_agg(jsonb_build_object('title', g.title, 'lo', g.lo, 'hi', g.hi, 'approved', coalesce(c.a, 0), 'pending', coalesce(c.p, 0),
           'used', coalesce(u.n, 0), 'free', g.hi - g.next + 1 - coalesce(c.a, 0) - coalesce(c.p, 0)) order by g.ord),
         string_agg(g.title, '، ') filter (where g.k <> 'own' and coalesce(c.a, 0) + coalesce(c.p, 0) > g.hi - g.next + 1)
    into r, bad
    from private.card_groups g
    left join (select k, count(*) filter (where status = 'approved') a, count(*) filter (where status = 'pending') p from card_plan group by k) c on c.k = g.k
    left join lateral (select count(*) n from public.listings l where not first and l.id between g.lo and g.hi) u on true;
  select count(*) into n from card_plan;
  res := jsonb_build_object('ok', true, 'first', first, 'cards', n, 'groups', r, 'full', bad, 'applied', false);
  if not p_apply or n = 0 then return res; end if;
  if bad is not null then return res || jsonb_build_object('ok', false, 'error', 'full'); end if;

  drop table if exists pg_temp.card_map;
  create temp table card_map (old bigint primary key, new bigint not null unique) on commit drop;
  insert into card_map
    select p.id, coalesce(p.own, g.next - 1 + row_number() over (partition by p.k, p.own is null order by array_position(g.cats, p.category_id) nulls last, p.category_id, p.area nulls last, p.name, p.id))
      from card_plan p join private.card_groups g on g.k = p.k;
  update private.card_groups g set next = greatest(g.next, m.x + 1)
    from (select p.k, max(m.new) x from card_plan p join card_map m on m.old = p.id where p.k <> 'own' group by p.k) m where m.k = g.k;
  if first then
    insert into card_map select l.id, nextval('public.listings_id_seq') from public.listings l
      where l.id < 1000000 and not exists (select 1 from card_map m where m.old = l.id) order by l.id;
  end if;
  analyze card_map;

  -- الملاحظات قبل تبديل الأرقام، والمشغّلات موقوفة: تغيير الرقم ليس تعديلاً في سجل كل بطاقة
  alter table public.listings disable trigger user;
  update public.listings set admin_note = private.map_note(admin_note) where admin_note ~ '#[0-9]';
  -- على مرحلتين حتى لا يصطدم رقم جديد برقم قديم لم يُبدَّل بعد؛ والجداول المرتبطة تتبع وحدها
  update public.listings l set id = -m.new from card_map m where m.old = l.id and m.old <> m.new;
  update public.listings set id = -id, updated_at = now() where id < 0;
  update public.listings l set updated_at = now() from card_map m where m.old = m.new and l.id = m.old;
  alter table public.listings enable trigger user;

  update public.audit_log a set listing_id = m.new from card_map m where a.listing_id = m.old and m.old <> m.new;
  delete from private.track_seen;
  for s in select key, value from public.settings loop
    update public.settings set value = private.map_setting(s.key, s.value) where key = s.key and value is distinct from private.map_setting(s.key, s.value);
  end loop;

  -- ما حُذف رقمه من نسخ الزوار: القديم الذي لم يأخذه أحد؛ ورقم محذوف قديماً صار لبطاقة لا يُحذف من عندهم
  insert into private.tombstones (listing_id) select m.old from card_map m where not exists (select 1 from public.listings l where l.id = m.old)
    on conflict (listing_id) do update set deleted_at = now();
  delete from private.tombstones t where exists (select 1 from public.listings l where l.id = t.listing_id);
  insert into private.card_old (old, id) select old, new from card_map on conflict (old) do nothing;
  if first then
    insert into public.settings (key, value, is_public) values ('card_rev', to_jsonb(1), true) on conflict (key) do update set value = excluded.value, is_public = true;
  end if;
  insert into public.audit_log (user_id, action, listing_name, changes) values (auth.uid(), 'update', 'ترقيم البطاقات', jsonb_build_object('cards', n));
  return res || jsonb_build_object('applied', true);
end $$;
revoke execute on function public.admin_card_numbers(boolean) from public, anon;
grant execute on function public.admin_card_numbers(boolean) to authenticated;

-- الأرقام القديمة ← الجديدة لما على جهاز الزائر (رابط، مفضلة، بطاقات صاحب العمل): المنشور وحده
create or replace function public.cards_moved(p_ids bigint[])
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(o.old, o.id), '{}'::jsonb)
    from private.card_old o join public.listings l on l.id = o.id and l.status = 'approved'
   where o.old = any (p_ids[1:300]);
$$;
revoke execute on function public.cards_moved(bigint[]) from public;
grant execute on function public.cards_moved(bigint[]) to anon, authenticated;

notify pgrst, 'reload schema';
