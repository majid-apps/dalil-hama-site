-- دليل حماة — v1.45.0: «اطلب خدمتك» (/khidma/)، برنامج مستقل للعقارات والسفر والتوصيل والنقل والمدرسين والبرمجة والإنترنت (القواعد في docs/PROGRAMS.md).
--
-- الفصل: كل ما يخصه في مخطط khidma ودوال sv_* وkhidma_admin، وصفحته في public/khidma/. لا يعتمد على برنامج آخر ولا يمسّه (التشابه نسخ مقصود).
-- (البادئة kh_ لمزامنة «الياسين» من 0027، فلا تُستعمل هنا.)
-- صلته بالدليل سطر settings.prog_khidma يكتبه khidma.publish() وحده. الحذف: supabase/drop/khidma.sql.
--
-- الفكرة: نموذج قصير تتغير أسئلته حسب المهنة، يصل على واتساب ومعه رابط جواب سريع. ودفتر الطلبات على جهاز صاحب العمل وحده.
-- الخصوصية: الطلب والاسم والرقم والعنوان والجواب والدفتر لا تصل إلى الخادم أبداً. الأسئلة نفسها في public/khidma/catalog.js لا هنا.

create schema if not exists khidma;
revoke all on schema khidma from public;

create table if not exists khidma.config (
  one       boolean primary key default true check (one),
  enabled   boolean not null default true,          -- مفتاح البرنامج كله (من الإدارة)
  max_desks int     not null default 3000,
  cats      bigint[] not null default '{28,31,32,96,97,108}',  -- تصنيفات يُعرض عليها كلها: توصيل، سفر، عقارات، برمجة، إنترنت، صهاريج
  names     jsonb   not null default '{"39": ["معهد", "مركز", "أ.", "ا.", "أستاذ", "الاستاذ", "مدرب", "مدرس", "دورة", "دورات", "تعليم", "لغات", "دروس", "تدريب", "أكاديمية", "رياضيات", "فيزياء", "كيمياء", "academy", "training", "center", "school", "miss", "linguaphone", "skills"],
    "23": ["توصيل", "تكسي", "تاكسي", "نقل", "شحن"]}'  -- ومن غيرها ما في اسمه إحدى هذه الكلمات فقط
);
insert into khidma.config default values on conflict do nothing;

create table if not exists khidma.desks (
  id         serial primary key,
  token_hash text not null unique,
  card_key   text not null unique,                  -- رمز صفحة الطلب (عام)
  card_id    bigint not null references public.listings (id) on update cascade on delete cascade,
  status     text not null default 'sent' check (status in ('sent', 'refused', 'live')),  -- live وحدها تستقبل وتظهر على البطاقة
  phone      text not null check (phone ~ '^09[0-9]{8}$'),
  kind       text not null check (kind in ('estate', 'travel', 'ride', 'cargo', 'tank', 'teach', 'soft', 'net')),  -- يحدد أسئلة النموذج
  brands     text not null default '' check (char_length(brands) <= 160),  -- ماذا يقدّم
  note       text not null default '' check (char_length(note) <= 160),
  paused     boolean not null default false,
  asks       int  not null default 0,               -- كم طلباً فُتحت رسالته، بلا أي تفصيل
  sent_at    timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create unique index if not exists desks_live on khidma.desks (card_id) where status = 'live';

insert into private.rate_limits (kind, max_hits) values
  ('khidma_new', 30),         -- لوحات جديدة في اليوم لكل عنوان (مشتركو سوريا خلف عنوان واحد)
  ('khidma', 3000),           -- طلبات اللوحات في الساعة لكل عنوان
  ('khidma_count', 300)       -- ما يُعدّ من الطلبات في اليوم لكل عنوان
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

create or replace function khidma.new_token()
returns text language sql volatile as $$ select translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_') $$;

create or replace function khidma.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(sha256(convert_to(p_token, 'UTF8')), 'hex') end
$$;

-- النوع المقترح من البطاقة؛ وصاحبها يبدّله عند الاشتراك أو من إعداداته
create or replace function khidma.kind(p_cat bigint, p_name text)
returns text language sql immutable as $$
  select case when p_cat = 32 then 'estate' when p_cat = 39 then 'teach' when p_cat = 96 then 'soft' when p_cat = 97 then 'net'
    when p_cat = 108 or p_name ~ 'صهريج|صهاريج|مازوت' then 'tank'
    when p_cat = 31 then case when p_name ~ 'سفريات|توصيل|سائق|تكسي|تاكسي|ركاب' then 'ride' else 'travel' end
    when p_name ~ 'تكسي|تاكسي|ركاب' then 'ride' else 'cargo' end
$$;

-- نص الزر على البطاقة، واسم النوع عند الإدارة
create or replace function khidma.word(p_kind text, p_open boolean)
returns text language sql immutable as $$
  select case p_kind
    when 'estate' then case when p_open then 'اطلب عقاراً أو اعرض عقارك' else 'عقارات' end
    when 'travel' then case when p_open then 'اطلب حجزاً أو عرض سعر' else 'سياحة وسفر' end
    when 'ride' then case when p_open then 'اطلب توصيلة' else 'توصيل ركاب' end
    when 'cargo' then case when p_open then 'اطلب نقلاً أو توصيلاً' else 'نقل وشحن وتوصيل طلبات' end
    when 'tank' then case when p_open then 'اطلب صهريجاً' else 'صهاريج ماء ومحروقات' end
    when 'teach' then case when p_open then 'اطلب درساً أو دورة' else 'دروس ودورات' end
    when 'soft' then case when p_open then 'اطلب برنامجاً أو موقعاً' else 'برمجة وتسويق' end
    when 'net' then case when p_open then 'اطلب اشتراكاً أو صيانة' else 'إنترنت وشبكات' end end
$$;

create or replace function khidma.fits(p_cat bigint, p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_cat = any(c.cats) or exists (select 1 from jsonb_array_elements_text(coalesce(c.names->p_cat::text, '[]'::jsonb)) w where position(w in lower(p_name)) > 0) from khidma.config c
$$;

create or replace function khidma.tidy(p_text text)
returns text language sql immutable as $$ select btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g')) $$;

create or replace function khidma.desk_of(p_token text)
returns khidma.desks language plpgsql security definer set search_path = public as $$
declare d khidma.desks;
begin
  if not private.allow('khidma', 3000, interval '1 hour') then raise exception using message = 'rate', errcode = 'SV001'; end if;
  if not (select enabled from khidma.config) then raise exception using message = 'off', errcode = 'SV001'; end if;
  select * into d from khidma.desks where token_hash = khidma.hash(p_token) for update;
  if not found then raise exception using message = 'not_found', errcode = 'SV001'; end if;
  return d;
end $$;

create or replace function khidma.state(p_desk int)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true, 'card', l.id, 'name', l.name, 'key', d.card_key, 'status', d.status, 'phone', d.phone, 'kind', d.kind, 'brands', d.brands,
    'note', d.note, 'paused', d.paused, 'asks', d.asks)
  from khidma.desks d join public.listings l on l.id = d.card_id where d.id = p_desk
$$;

-- الصلة الوحيدة بالدليل (docs/PROGRAMS.md). لا يُكتب الصف إلا إن تغيّر
create or replace function khidma.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_khidma', jsonb_build_object('on', c.enabled, 'path', '/khidma/', 'icon', 'list', 'cats', to_jsonb(c.cats), 'names', c.names, 'title', 'اطلب خدمتك',
      'open', 'اطلب هذه الخدمة', 'mine', 'طلبات زبائني', 'ask', 'استقبل طلبات الزبائن من بطاقتك', 'askNote', 'لصاحب العمل: يجيب الزبون على أسئلة قصيرة تناسب مهنتك، ويصلك طلب واضح على واتساب تجيب عنه بضغطات.',
      'invite', 'صار بإمكان زبائنكم إرسال طلب واضح من بطاقتكم في دليل حماة. يصلكم على واتساب ومعه جواب سريع، وتحفظون الطلبات في دفتر على جوالكم.',
      'opens', (select coalesce(jsonb_object_agg(d.card_id::text, khidma.word(d.kind, true)), '{}'::jsonb) from khidma.desks d where c.enabled and d.status = 'live'),
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(d.card_id::text, d.card_key), '{}'::jsonb)
                 from khidma.desks d where d.status = 'live' and not d.paused) else '{}'::jsonb end), true
    from khidma.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function khidma.touch(p_desk int)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  update khidma.desks set updated_at = now() where id = p_desk;
  perform khidma.publish();
  return khidma.state(p_desk);
end $$;

create or replace function khidma.make(p_card bigint, p_phone text, p_brands text, p_kind text, p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare tok text := khidma.new_token(); c khidma.config; v_id int;
begin
  if not private.allow('khidma_new', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from khidma.config for update;
  delete from khidma.desks d where d.status = 'refused' and d.updated_at < now() - interval '90 days';
  if (select count(*) from khidma.desks) >= c.max_desks then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
  insert into khidma.desks (token_hash, card_key, card_id, kind, phone, brands, status, sent_at)
    select khidma.hash(tok), khidma.new_token(), l.id, coalesce(nullif(p_kind, ''), khidma.kind(l.category_id, l.name)), p_phone, left(khidma.tidy(p_brands), 160), p_status, now()
    from public.listings l where l.id = p_card returning id into v_id;
  return khidma.touch(v_id) || jsonb_build_object('token', tok);
exception when check_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

-- ───────────────────────── الزبون ─────────────────────────

create or replace function public.sv_view(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else
      jsonb_build_object('ok', true, 'name', l.name, 'address', l.address, 'card', l.id, 'phone', d.phone, 'note', d.note, 'kind', d.kind, 'brands', d.brands,
        'live', d.status = 'live', 'paused', d.paused) end
    from khidma.desks d join public.listings l on l.id = d.card_id, khidma.config c where d.card_key = p_key and l.status = 'approved'),
    jsonb_build_object('ok', false, 'error', 'gone'))
$$;

-- غيره من النوع نفسه ممن يستقبل الطلبات: التي في الحي نفسه أولاً. بلا رمز: كلها بأنواعها
create or replace function public.sv_near(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  with me as (select d.kind, l.area from khidma.desks d join public.listings l on l.id = d.card_id where d.card_key = p_key)
  select jsonb_build_object('ok', true, 'list', coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'address', x.address, 'key', x.card_key, 'kind', x.kind, 'brands', x.brands) order by x.far, x.name), '[]'::jsonb))
  from (select l.name, l.address, d.card_key, d.kind, d.brands, coalesce(l.area is distinct from me.area or me.area is null, true) far
        from khidma.config c, khidma.desks d join public.listings l on l.id = d.card_id left join me on true
        where c.enabled and d.status = 'live' and not d.paused and l.status = 'approved' and d.card_key is distinct from p_key and (me.kind is null or d.kind = me.kind)
        order by far, l.name limit 200) x
$$;

-- فُتحت رسالة طلب: عدد فقط
create or replace function public.sv_count(p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not private.allow('khidma_count', 300, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  update khidma.desks set asks = asks + 1 where card_key = p_key and status = 'live' and (select enabled from khidma.config);
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── صاحب العمل ─────────────────────────

create or replace function public.sv_me(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d khidma.desks;
begin
  d := khidma.desk_of(p_token);
  return khidma.state(d.id);
exception when sqlstate 'SV001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- من زر البطاقة: من ضغطه قد لا يكون صاحبها، فلا يظهر شيء قبل موافقة الإدارة
create or replace function public.sv_ask(p_card bigint, p_token text default null, p_phone text default '', p_brands text default '', p_kind text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare l public.listings; d khidma.desks; c khidma.config;
begin
  if not private.allow('khidma', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from khidma.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into l from public.listings where id = p_card and status = 'approved' and khidma.fits(category_id, name);
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  select * into d from khidma.desks where token_hash = khidma.hash(p_token) and card_id = l.id;
  if found then return khidma.state(d.id); end if;
  if exists (select 1 from khidma.desks where card_id = l.id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  if not coalesce(p_go, false) then return jsonb_build_object('ok', true, 'mode', 'new', 'name', l.name, 'kind', khidma.kind(l.category_id, l.name)); end if;
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return khidma.make(l.id, p_phone, p_brands, p_kind, 'sent');
end $$;

-- برابط صاحب الرقم الذي ترسله الإدارة: لا يحتاج موافقة ثانية. take: اللوحة على جهاز آخر، فتحها هنا يوقفها هناك
create or replace function public.sv_card(p_owner text, p_token text default null, p_phone text default '', p_brands text default '', p_kind text default '', p_go boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare k public.owner_links; l public.listings; mine khidma.desks; cur khidma.desks; md text; tok text; ph text;
begin
  if not private.allow('khidma', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from khidma.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select * into k from public.owner_links where token = private.tok_hash(p_owner);
  if not found or k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found or not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'owner'); end if;
  select * into cur from khidma.desks where card_id = l.id and status = 'live';
  select * into mine from khidma.desks where token_hash = khidma.hash(p_token) and card_id = l.id;
  if cur.id is not null and cur.id = mine.id then return khidma.state(cur.id); end if;
  md := case when cur.id is not null then 'take' when mine.id is not null then 'link' else 'new' end;
  if not coalesce(p_go, false) then
    return jsonb_build_object('ok', true, 'mode', md, 'name', l.name, 'kind', coalesce(cur.kind, mine.kind, khidma.kind(l.category_id, l.name)), 'phone', case when k.phone ~ '^09[0-9]{8}$' then k.phone else '' end); end if;
  if md = 'take' then
    tok := khidma.new_token();
    update khidma.desks set token_hash = khidma.hash(tok) where id = cur.id;
    return khidma.state(cur.id) || jsonb_build_object('token', tok);
  elsif md = 'link' then
    update khidma.desks set status = 'live' where id = mine.id;
    return khidma.touch(mine.id);
  end if;
  ph := case when coalesce(p_phone, '') <> '' then p_phone else k.phone end;
  if ph !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  return khidma.make(l.id, ph, p_brands, p_kind, 'live');
end $$;

-- إعادة الطلب بعد الرفض
create or replace function public.sv_send(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d khidma.desks;
begin
  d := khidma.desk_of(p_token);
  if d.status <> 'refused' then return khidma.state(d.id); end if;
  if exists (select 1 from khidma.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'has_desk'); end if;
  update khidma.desks set status = 'sent', sent_at = now() where id = d.id;
  return khidma.state(d.id);
exception when sqlstate 'SV001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.sv_set(p_token text, p_phone text, p_kind text, p_brands text, p_note text, p_paused boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d khidma.desks;
begin
  d := khidma.desk_of(p_token);
  if coalesce(p_phone, '') !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  update khidma.desks set phone = p_phone, kind = p_kind, brands = khidma.tidy(p_brands), note = khidma.tidy(p_note), paused = p_paused where id = d.id;
  return khidma.touch(d.id);
exception when sqlstate 'SV001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
  when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
end $$;

create or replace function public.sv_rotate(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d khidma.desks; tok text := khidma.new_token();
begin
  d := khidma.desk_of(p_token);
  update khidma.desks set token_hash = khidma.hash(tok) where id = d.id;
  return khidma.state(d.id) || jsonb_build_object('token', tok);
exception when sqlstate 'SV001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

create or replace function public.sv_delete(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d khidma.desks;
begin
  d := khidma.desk_of(p_token);
  delete from khidma.desks where id = d.id;
  perform khidma.publish();
  return jsonb_build_object('ok', true);
exception when sqlstate 'SV001' then return jsonb_build_object('ok', false, 'error', sqlerrm);
end $$;

-- ───────────────────────── الإدارة (docs/PROGRAMS.md) ─────────────────────────
-- list | decide {id, card, ok} | card {card} | off {card} | power {on}
create or replace function public.khidma_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d khidma.desks;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from khidma.desks where id = (p_arg->>'id')::int and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if (p_arg->>'ok')::boolean then
      if exists (select 1 from khidma.desks where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update khidma.desks set status = 'live' where id = d.id;
    else update khidma.desks set status = 'refused', updated_at = now() where id = d.id; end if;
    perform khidma.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from khidma.desks where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform khidma.publish();
  elsif p_act = 'power' then
    update khidma.config set enabled = (p_arg->>'on')::boolean;
    perform khidma.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from khidma.config),
    'live', (select count(*) from khidma.desks where status = 'live'),
    'card', (select jsonb_build_object('text', case when x.paused then 'الطلبات متوقفة مؤقتاً' else 'تستقبل الطلبات' end || '، ووصلها ' || x.asks || ' طلب', 'at', x.updated_at)
      from khidma.desks x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', khidma.word(x.kind, false) || case when x.brands <> '' then ': ' || x.brands else '' end,
        'taken', exists (select 1 from khidma.desks o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from khidma.desks x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

-- ───────────────────────── المنح ─────────────────────────
do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'khidma'::regnamespace loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in
      ('sv_view', 'sv_near', 'sv_count', 'sv_me', 'sv_ask', 'sv_card', 'sv_send', 'sv_set', 'sv_rotate', 'sv_delete') loop
    execute format('revoke all on function %s from public', f);
    execute format('grant execute on function %s to anon, authenticated', f);
  end loop;
end $$;
revoke all on function public.khidma_admin(text, jsonb) from public, anon;
grant execute on function public.khidma_admin(text, jsonb) to authenticated;

select khidma.publish();
notify pgrst, 'reload schema';
