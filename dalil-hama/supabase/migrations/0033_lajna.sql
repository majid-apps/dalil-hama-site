-- دليل حماة — v1.27.0: «لجان الأحياء» (تسجيل أهل الحي على المازوت، وتوزيع المازوت بالدفعات).
-- البداية: لجنة «غرناطة 2»، والحملة الأولى «مازوت». الأساس عام (لجنة ← حملات ← تسجيلات) لتُضاف الغاز والخبز لاحقاً.
--
-- الخصوصية (الرقم الوطني حساس):
--  • مخطط lajna مستقل لا يعرضه PostgREST، ولا سياسة قراءة لأحد: الزائر يرسل بدالة واحدة ولا يقرأ شيئاً.
--  • القراءة لرئيس اللجنة وأعضائها فقط برمز في الرابط (يُخزَّن SHA-256 له كروابط أصحاب الأرقام).
--  • التسجيل برابط سرّي (slug + reg_key) يوزّعه الرئيس وحده؛ لا قائمة عامة باللجان ولا زر في الدليل. تجديد السرّ يبطل الرابط القديم.
--  • الجداول خارج نسخة الإدارة الكاملة، ولا بيانات هنا (المستودع عام): الأسماء تدخل من الصفحة أو الاستيراد.
-- رابط الرئيس الأول يُولَّد على السيرفر بـ lajna.new_chair (انظر docs/HANDBOOK.md 7-ي).

create schema if not exists lajna;
revoke all on schema lajna from public;

create table if not exists lajna.committees (
  id         serial primary key,
  slug       text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name       text not null,
  active     boolean not null default true,
  reg_key    text not null default translate(encode(extensions.gen_random_bytes(9), 'base64'), '+/=', '-_'),  -- سرّ رابط التسجيل (12 حرفاً)
  created_at timestamptz not null default now()
);

create table if not exists lajna.members (
  id           serial primary key,
  committee_id int  not null references lajna.committees (id) on delete cascade,
  token_hash   text not null unique,
  role         text not null check (role in ('chair', 'member')),
  label        text not null default '',
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz
);

create table if not exists lajna.campaigns (
  id           serial primary key,
  committee_id int  not null references lajna.committees (id) on delete cascade,
  kind         text not null default 'mazout',
  title        text not null,
  open         boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (committee_id, kind)
);

create table if not exists lajna.batches (
  id          serial primary key,
  campaign_id int  not null references lajna.campaigns (id) on delete cascade,
  title       text not null default '',
  liters      int,
  created_at  timestamptz not null default now()
);

create table if not exists lajna.regs (
  id          bigserial primary key,
  campaign_id int  not null references lajna.campaigns (id) on delete cascade,
  full_name   text not null,
  nid         text not null check (nid ~ '^[0-9]{11}$'),
  phone       text not null default '',
  family      int  not null check (family between 1 and 40),
  bldg        text not null default '',
  street      text not null default '',
  status      text not null default 'waiting' check (status in ('waiting', 'batch', 'delivered')),
  batch_id    int  references lajna.batches (id) on delete set null,
  delivered_at timestamptz,
  note        text not null default '',
  source      text not null default 'form' check (source in ('form', 'import')),
  created_at  timestamptz not null default now(),
  unique (campaign_id, nid)
);
create index if not exists regs_campaign on lajna.regs (campaign_id, status);

insert into lajna.committees (slug, name) values ('gharnata2', 'غرناطة 2') on conflict (slug) do nothing;
insert into lajna.campaigns (committee_id, kind, title)
  select id, 'mazout', 'تسجيل المازوت' from lajna.committees where slug = 'gharnata2'
  on conflict (committee_id, kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

create or replace function lajna.hash(p_token text)
returns text language sql immutable as $$
  select case when p_token ~ '^[A-Za-z0-9_-]{22}$' then encode(extensions.digest(p_token, 'sha256'), 'hex') end
$$;

-- العضو من الرمز (غير الملغى)، وإلا null
create or replace function lajna.who(p_token text)
returns lajna.members language sql stable security definer set search_path = public as $$
  select m.* from lajna.members m where m.token_hash = lajna.hash(p_token) and m.revoked_at is null
$$;

create or replace function lajna.digits(p text)
returns text language sql immutable as $$
  select regexp_replace(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '\D', '', 'g')
$$;

-- يُشغَّل على السيرفر وحده (لا منح لأحد): ينشئ رمزاً جديداً لرئيس اللجنة ويعيد مسار رابطه
create or replace function lajna.new_chair(p_slug text, p_label text default '')
returns text language plpgsql security definer set search_path = public as $$
declare tok text := translate(encode(extensions.gen_random_bytes(16), 'base64'), '+/=', '-_');
begin
  insert into lajna.members (committee_id, token_hash, role, label)
    select id, lajna.hash(tok), 'chair', coalesce(p_label, '') from lajna.committees where slug = p_slug;
  if not found then raise exception 'لجنة غير موجودة'; end if;
  return '/lajna/#a=' || tok;
end $$;
revoke all on function lajna.new_chair(text, text) from public;

-- ───────────────────────── الزائر ─────────────────────────

-- صفحة التسجيل: اسم اللجنة وهل التسجيل مفتوح (لا تُعطى إلا لمن معه رمز الرابط الذي يوزّعه الرئيس)
create or replace function public.lj_info(p_slug text, p_key text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c lajna.committees; k lajna.campaigns;
begin
  if not private.allow('lajna_key', 60, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into c from lajna.committees where slug = p_slug and active and reg_key = p_key;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into k from lajna.campaigns where committee_id = c.id and kind = 'mazout';
  return jsonb_build_object('ok', true, 'name', c.name, 'open', coalesce(k.open, false));
end $$;

-- تسجيل مستفيد: لا يعيد بيانات أحد (المكرر يُقال له «مسجَّل مسبقاً» فقط)
create or replace function public.lj_register(p_slug text, p_key text, p_name text, p_nid text, p_phone text,
                                              p_family int, p_bldg text, p_street text default '')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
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
    on conflict (campaign_id, nid) do nothing;
  if not found then return jsonb_build_object('ok', false, 'error', 'dup'); end if;
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── الرئيس والأعضاء ─────────────────────────

-- هوية الرابط وأعداد اللجنة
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
    'batches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'liters', b.liters,
                  'created', b.created_at, 'n', (select count(*) from lajna.regs r where r.batch_id = b.id),
                  'done', (select count(*) from lajna.regs r where r.batch_id = b.id and r.status = 'delivered'))
                  order by b.id desc), '[]'::jsonb) from lajna.batches b where b.campaign_id = k.id));
end $$;

-- القائمة: p_status = waiting|batch|delivered|all؛ p_sort = time|street|bldg|family؛ p_batch اختياري؛ p_q بحث بالاسم/الرقم/البناء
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
           r.created_at as at, r.note,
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
    order by 12
    limit least(greatest(coalesce(p_limit, 500), 1), 1000)
  ) x;
  return jsonb_build_object('ok', true, 'rows', out);
end $$;

-- دفعة توزيع: أول p_count اسماً من المنتظرين بالترتيب المطلوب
create or replace function public.lj_batch_create(p_token text, p_title text, p_liters int, p_count int, p_sort text default 'time')
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; k lajna.campaigns; b lajna.batches; n int;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_count is null or p_count not between 1 and 1000 then return jsonb_build_object('ok', false, 'error', 'count'); end if;
  select * into k from lajna.campaigns where committee_id = m.committee_id and kind = 'mazout';
  insert into lajna.batches (campaign_id, title, liters) values (k.id, left(btrim(coalesce(p_title, '')), 80), nullif(p_liters, 0))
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

-- تعليم أسماء: delivered (استلم) | batch (في الدفعة، تراجع) | waiting (يعود للانتظار ويخرج من دفعته)
create or replace function public.lj_mark(p_token text, p_ids bigint[], p_status text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; n int;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if p_status not in ('delivered', 'batch', 'waiting') then return jsonb_build_object('ok', false, 'error', 'status'); end if;
  update lajna.regs r set status = p_status,
      delivered_at = case when p_status = 'delivered' then now() end,
      batch_id = case when p_status = 'waiting' then null else r.batch_id end
    from lajna.campaigns k
    where r.id = any(p_ids) and r.campaign_id = k.id and k.committee_id = m.committee_id
      and (p_status <> 'batch' or r.batch_id is not null);
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'n', n);
end $$;

create or replace function public.lj_reg_delete(p_token text, p_ids bigint[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; n int;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  delete from lajna.regs r using lajna.campaigns k
    where r.id = any(p_ids) and r.campaign_id = k.id and k.committee_id = m.committee_id;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'n', n);
end $$;

-- استيراد لوائح جاهزة: p_rows = [{name, nid, phone, family, bldg, street}, …] (حتى 2000)؛ المكرر (الرقم الوطني) يُتجاهل
create or replace function public.lj_import(p_token text, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; k lajna.campaigns; ins int; tot int; bad jsonb;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 2000 then
    return jsonb_build_object('ok', false, 'error', 'rows'); end if;
  select * into k from lajna.campaigns where committee_id = m.committee_id and kind = 'mazout';
  create temp table _lj on commit drop as
    select e.i, btrim(regexp_replace(coalesce(x.name, ''), '\s+', ' ', 'g')) as name, lajna.digits(x.nid) as nid,
           lajna.digits(x.phone) as phone, case when lajna.digits(x.family) ~ '^[0-9]{1,2}$' then lajna.digits(x.family)::int end as family,
           btrim(coalesce(x.bldg, '')) as bldg, btrim(coalesce(x.street, '')) as street
    from jsonb_array_elements(p_rows) with ordinality as e(x, i),
         jsonb_to_record(e.x) as x(name text, nid text, phone text, family text, bldg text, street text);
  select count(*), coalesce(jsonb_agg(i order by i) filter (where not ok), '[]'::jsonb) into tot, bad from (
    select i, (char_length(name) >= 3 and nid ~ '^[0-9]{11}$' and family between 1 and 40) as ok from _lj) q;
  insert into lajna.regs (campaign_id, full_name, nid, phone, family, bldg, street, source)
    select k.id, left(name, 80), nid, left(phone, 15), family, left(bldg, 60), left(street, 80), 'import' from _lj
    where char_length(name) >= 3 and nid ~ '^[0-9]{11}$' and family between 1 and 40
    on conflict (campaign_id, nid) do nothing;
  get diagnostics ins = row_count;
  return jsonb_build_object('ok', true, 'total', tot, 'added', ins, 'bad', bad);
end $$;

create or replace function public.lj_campaign_open(p_token text, p_open boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members;
begin
  m := lajna.who(p_token);
  if m.id is null then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update lajna.campaigns set open = coalesce(p_open, true) where committee_id = m.committee_id and kind = 'mazout';
  return jsonb_build_object('ok', true);
end $$;

-- ───────────────────────── أعضاء اللجنة (الرئيس وحده) ─────────────────────────

create or replace function public.lj_members(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members;
begin
  m := lajna.who(p_token);
  if m.id is null or m.role <> 'chair' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'members', (select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id, 'label', x.label, 'role', x.role, 'at', x.created_at, 'revoked', x.revoked_at is not null) order by x.id), '[]'::jsonb)
    from lajna.members x where x.committee_id = m.committee_id));
end $$;

-- الرمز يولّده المتصفح (22 حرفاً) ويصل مجزّأً
create or replace function public.lj_member_add(p_token text, p_new_token text, p_label text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members;
begin
  if not private.allow('lajna_adm', 600, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  m := lajna.who(p_token);
  if m.id is null or m.role <> 'chair' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if lajna.hash(p_new_token) is null then return jsonb_build_object('ok', false, 'error', 'token'); end if;
  if (select count(*) from lajna.members where committee_id = m.committee_id and revoked_at is null) >= 30 then
    return jsonb_build_object('ok', false, 'error', 'full'); end if;
  insert into lajna.members (committee_id, token_hash, role, label)
    values (m.committee_id, lajna.hash(p_new_token), 'member', left(btrim(coalesce(p_label, '')), 40))
    on conflict (token_hash) do nothing;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.lj_member_revoke(p_token text, p_id int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members;
begin
  m := lajna.who(p_token);
  if m.id is null or m.role <> 'chair' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update lajna.members set revoked_at = now()
    where id = p_id and committee_id = m.committee_id and role = 'member' and revoked_at is null;
  return jsonb_build_object('ok', true);
end $$;

-- تجديد سرّ رابط التسجيل (إن تسرّب الرابط): يبطل القديم فوراً (الرئيس وحده)
create or replace function public.lj_rotate_key(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare m lajna.members; nk text := translate(encode(extensions.gen_random_bytes(9), 'base64'), '+/=', '-_');
begin
  m := lajna.who(p_token);
  if m.id is null or m.role <> 'chair' then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  update lajna.committees set reg_key = nk where id = m.committee_id;
  return jsonb_build_object('ok', true, 'reg_key', nk);
end $$;

-- ───────────────────────── المنح ─────────────────────────
-- المنح الافتراضي لكل دالة عام، فيُسحب صراحةً من الجميع ثم يُمنح للمقصود (كما في migration 0012)
revoke all on function lajna.who(text) from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'lj_info(text,text)', 'lj_register(text,text,text,text,text,int,text,text)', 'lj_me(text)', 'lj_rotate_key(text)',
    'lj_list(text,text,text,int,text,int)', 'lj_batch_create(text,text,int,int,text)', 'lj_mark(text,bigint[],text)',
    'lj_reg_delete(text,bigint[])', 'lj_import(text,jsonb)', 'lj_campaign_open(text,boolean)', 'lj_members(text)',
    'lj_member_add(text,text,text)', 'lj_member_revoke(text,int)'] loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to anon, authenticated', f);
  end loop;
end $$;

-- ملاحظة: القيم الافتراضية لحدود المعدل قابلة للتعديل من private.rate_limits إن لزم (انظر 0020)

notify pgrst, 'reload schema';
