-- دليل حماة — v1.23.0: مزامنة «دفتر محل الكهرباء» بين أجهزة المحل الواحد.
-- برنامج مستقل تماماً عن الدليل (majid-apps/kahraba على GitHub Pages)، يستعمل هذا السيرفر مخزناً فقط، كالمسبحة.
--
-- الخصوصية: البيانات تُشفَّر على جوال المحل قبل إرسالها (AES-GCM بمفتاح مشتق من رمز لا يغادر أجهزة المحل)،
-- فلا يرى السيرفر ولا من يملكه أسماء الزبائن ولا الأرقام ولا الديون: يحفظ نصوصاً مشفّرة فقط.
-- والمحل يُعرف بـSHA-256 لرمز دخول مشتق آخر (p_key)، لا يُشتق منه مفتاح التشفير.
--
-- كل سجل = مادة أو حساب أو مشروع أو حركة أو إعداد (path وf وk كما في التطبيق). الأحدث بوقت التعديل t يفوز،
-- وكل كتابة تأخذ رقماً متزايداً rev يسحب به كل جهاز ما تغيّر منذ آخر سحب. كتابات المحل الواحد متتالية (قفل لكل محل)
-- فلا يفوت جهازاً سجل التُزم قبل سجل أصغر منه.
--
-- مخطط مستقل kahraba لا يعرضه PostgREST. الدوال العامة: kh_hello وkh_open وkh_push وkh_pull وkh_drop.
-- الأخطاء تُرجَع {"err": …} لا استثناءات، فيُحسب الطلب المرفوض في حد المعدل. آمنة للإعادة.

create schema if not exists kahraba;
revoke all on schema kahraba from public;

create table if not exists kahraba.shops (
  id         text primary key check (id ~ '^[0-9a-f]{64}$'),   -- SHA-256 لرمز الدخول
  created_at timestamptz not null default now(),
  seen_at    timestamptz not null default now(),                -- آخر استعمال (يُحدَّث مرة في الساعة على الأكثر)
  recs       int    not null default 0 check (recs >= 0),
  bytes      bigint not null default 0 check (bytes >= 0)
);

create sequence if not exists kahraba.rev_seq;

create table if not exists kahraba.recs (
  shop text   not null references kahraba.shops (id) on delete cascade,
  path text   not null,     -- مثل cat/b3 أو days/2026-12-08
  f    text   not null,
  k    text   not null,     -- معرّف السجل
  v    text   not null,     -- القيمة مشفّرة (base64url)
  t    bigint not null,     -- وقت التعديل على الجهاز (ملي ثانية؛ 0 = ما كان قبل تشغيل المزامنة)
  rev  bigint not null,
  primary key (shop, path, f, k)
);
create index if not exists recs_rev on kahraba.recs (shop, rev);

create table if not exists kahraba.hits (k text not null, win bigint not null, n int not null default 0, primary key (k, win));

create table if not exists kahraba.settings (k text primary key, v bigint not null check (v > 0));
insert into kahraba.settings (k, v) values
  ('shops_max', 200),          -- عدد المحلات على السيرفر
  ('recs_max', 300000),        -- سجلات المحل الواحد
  ('bytes_max', 60000000),     -- حجم المحل الواحد (60 MB؛ سنة في محل مزدحم نحو 10 MB)
  ('ops_max', 1000),           -- سجلات الدفعة الواحدة
  ('v_max', 300000),           -- حجم السجل الواحد مشفّراً
  ('pull_max', 1000)           -- سجلات السحب الواحد
on conflict (k) do nothing;

insert into private.rate_limits (kind, max_hits) values
  ('kahraba', 3000),           -- في كل 10 دقائق لكل عنوان: مشتركو سوريا خلف عنوان واحد
  ('kahraba_open', 30)         -- تشغيل المزامنة أو ربط جهاز أو حذفها
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

-- حدّ بنافذة 10 دقائق في صف واحد لكل عنوان (كـtasbih.allow)
create or replace function kahraba.allow(p_kind text, p_max int)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  w bigint := floor(extract(epoch from now()) / 600);
  key text := p_kind || ':' || private.client_key();
  lim int := coalesce((select r.max_hits from private.rate_limits r where r.kind = p_kind), p_max);
  c int;
begin
  insert into kahraba.hits as h (k, win, n) values (key, w, 1)
    on conflict (k, win) do update set n = h.n + 1
    returning h.n into c;
  if random() < 0.01 then delete from kahraba.hits where win < w - 1; end if;
  if c > lim then
    if c = lim + 1 then   -- يُعدّ العنوان المرفوض مرة في كل نافذة، ويظهر في لوحة الإدارة
      insert into public.daily_stats as ds (kind, count) values ('rate', 1)
        on conflict on constraint daily_stats_pkey do update set count = ds.count + 1;
    end if;
    return false;
  end if;
  return true;
end $$;

create or replace function kahraba.setting(p_k text)
returns bigint language sql stable as $$ select v from kahraba.settings where k = p_k $$;

-- المحل من رمز الدخول (43 حرفاً base64url يشتقها التطبيق)؛ null لرمز غير صالح
create or replace function kahraba.shop_of(p_key text)
returns text language sql immutable as $$
  select case when p_key ~ '^[A-Za-z0-9_-]{40,64}$' then encode(sha256(convert_to(p_key, 'UTF8')), 'hex') end
$$;

-- ───────────────────────── الدوال العامة ─────────────────────────

-- وجود المزامنة على السيرفر (التطبيق يُظهر قسمها عند نجاح هذا الطلب)
create or replace function public.kh_hello()
returns jsonb language sql stable as $$ select jsonb_build_object('v', 1) $$;

-- تشغيل المزامنة (p_create) أو ربط جهاز بمحل موجود: {ok, created, recs, bytes, rev} أو {err: key|none|shops|rate}
create or replace function public.kh_open(p_key text, p_create boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sh text := kahraba.shop_of(p_key);
  s  kahraba.shops;
  created boolean := false;
begin
  if not kahraba.allow('kahraba_open', 30) then return jsonb_build_object('err', 'rate'); end if;
  if sh is null then return jsonb_build_object('err', 'key'); end if;
  select * into s from kahraba.shops where id = sh;
  if not found then
    if not coalesce(p_create, false) then return jsonb_build_object('err', 'none'); end if;
    if (select count(*) from kahraba.shops) >= kahraba.setting('shops_max') then
      return jsonb_build_object('err', 'shops');
    end if;
    insert into kahraba.shops (id) values (sh) on conflict (id) do nothing;
    select * into s from kahraba.shops where id = sh;
    created := true;
  else
    update kahraba.shops set seen_at = now() where id = sh;
  end if;
  return jsonb_build_object('ok', true, 'created', created, 'recs', s.recs, 'bytes', s.bytes,
                            'rev', (select coalesce(max(rev), 0) from kahraba.recs where shop = sh));
end $$;

-- إرسال تعديلات: p_ops = [[path, f, k, v, t], …]. يُطبَّق ما وقته أحدث من الموجود أو يساويه.
-- الرد: {ok, n (ما طُبّق), prev (أكبر rev قبل الدفعة), rev (بعدها), bad: [أرقام العمليات المرفوضة لعيب فيها],
--        lost: [[path, f, k, v, t], …] ما عند السيرفر أحدث منه فيأخذه الجهاز} أو {err: key|none|ops|full|rate}
create or replace function public.kh_push(p_key text, p_ops jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sh     text := kahraba.shop_of(p_key);
  now_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
  vmax   bigint := kahraba.setting('v_max');
  s      kahraba.shops;
  prev   bigint;
  top    bigint;
  good   jsonb;
  bad    jsonb;
  lost   jsonb;
  add_n  int;
  add_b  bigint;
  done   int;
begin
  if not kahraba.allow('kahraba', 3000) then return jsonb_build_object('err', 'rate'); end if;
  if sh is null then return jsonb_build_object('err', 'key'); end if;
  if jsonb_typeof(p_ops) is distinct from 'array' or jsonb_array_length(p_ops) > kahraba.setting('ops_max') then
    return jsonb_build_object('err', 'ops');
  end if;
  -- كتابات المحل الواحد واحدة بعد الأخرى: أرقام rev تُلتزم بترتيبها فلا يتخطاها سحب جارٍ
  perform pg_advisory_xact_lock(hashtextextended('kahraba:' || sh, 0));
  select * into s from kahraba.shops where id = sh for update;
  if not found then return jsonb_build_object('err', 'none'); end if;
  select coalesce(max(rev), 0) into prev from kahraba.recs where shop = sh;

  -- الصالح من العمليات (آخر عملية لكل مفتاح داخل الدفعة)، وأرقام المعيبة
  select coalesce(jsonb_agg(q.i order by q.i) filter (where not q.ok), '[]'::jsonb),
         coalesce(jsonb_agg(jsonb_build_object('path', q.path, 'f', q.f, 'k', q.k, 'v', q.v, 't', q.t))
                    filter (where q.ok and q.last), '[]'::jsonb)
    into bad, good
  from (
    select p.*, coalesce(p.path ~ '^[a-z]{1,10}/[A-Za-z0-9_.-]{1,40}$' and p.f ~ '^[a-z]{1,4}$'
                         and char_length(p.k) between 1 and 100 and p.v ~ '^[A-Za-z0-9_-]{16,}$'
                         and octet_length(p.v) <= vmax and p.t is not null, false) as ok,
           row_number() over (partition by p.path, p.f, p.k order by p.i desc) = 1 as last
    from (
      select e.i - 1 as i,
             case when jsonb_typeof(e.x) = 'array' then e.x ->> 0 end as path,
             case when jsonb_typeof(e.x) = 'array' then e.x ->> 1 end as f,
             case when jsonb_typeof(e.x) = 'array' then e.x ->> 2 end as k,
             case when jsonb_typeof(e.x) = 'array' and jsonb_typeof(e.x -> 3) = 'string' then e.x ->> 3 end as v,
             case when jsonb_typeof(e.x) = 'array' and jsonb_typeof(e.x -> 4) = 'number'
                  then least(greatest((e.x ->> 4)::numeric, 0), now_ms + 60000)::bigint end as t
      from jsonb_array_elements(p_ops) with ordinality as e(x, i)
    ) p
  ) q;

  -- ما سيُطبَّق، وحجمه الجديد قبل الكتابة (الحدود تُفحص قبل أي تغيير)
  select count(*) filter (where c.t is null),
         coalesce(sum(octet_length(o.v)), 0) - coalesce(sum(octet_length(c.v)), 0)
    into add_n, add_b
  from jsonb_to_recordset(good) as o(path text, f text, k text, v text, t bigint)
  left join kahraba.recs c on c.shop = sh and c.path = o.path and c.f = o.f and c.k = o.k
  where c.t is null or o.t >= c.t;
  if s.recs + add_n > kahraba.setting('recs_max') or s.bytes + add_b > kahraba.setting('bytes_max') then
    return jsonb_build_object('err', 'full', 'recs', s.recs, 'bytes', s.bytes);
  end if;

  -- ما عند السيرفر أحدث منه: يُعاد إلى الجهاز ليأخذه
  select coalesce(jsonb_agg(jsonb_build_array(c.path, c.f, c.k, c.v, c.t)), '[]'::jsonb) into lost
  from jsonb_to_recordset(good) as o(path text, f text, k text, v text, t bigint)
  join kahraba.recs c on c.shop = sh and c.path = o.path and c.f = o.f and c.k = o.k
  where o.t < c.t;

  insert into kahraba.recs as r (shop, path, f, k, v, t, rev)
  select sh, o.path, o.f, o.k, o.v, o.t, nextval('kahraba.rev_seq')
  from jsonb_to_recordset(good) as o(path text, f text, k text, v text, t bigint)
  on conflict (shop, path, f, k) do update set v = excluded.v, t = excluded.t, rev = excluded.rev
    where excluded.t >= r.t;
  get diagnostics done = row_count;

  update kahraba.shops set recs = recs + add_n, bytes = bytes + add_b, seen_at = now() where id = sh;
  select coalesce(max(rev), 0) into top from kahraba.recs where shop = sh;
  return jsonb_build_object('ok', true, 'n', done, 'prev', prev, 'rev', top, 'bad', bad, 'lost', lost);
end $$;

-- سحب ما تغيّر بعد p_since: {r: [[path, f, k, v, t], …] بترتيب rev، rev: آخر ما في الرد، more} أو {err: …}
create or replace function public.kh_pull(p_key text, p_since bigint default 0)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  sh  text := kahraba.shop_of(p_key);
  lim int := kahraba.setting('pull_max');
  r   jsonb;
  top bigint;
  cnt int;
begin
  if not kahraba.allow('kahraba', 3000) then return jsonb_build_object('err', 'rate'); end if;
  if sh is null then return jsonb_build_object('err', 'key'); end if;
  if not exists (select from kahraba.shops where id = sh) then return jsonb_build_object('err', 'none'); end if;
  select coalesce(jsonb_agg(jsonb_build_array(q.path, q.f, q.k, q.v, q.t) order by q.rev), '[]'::jsonb), max(q.rev), count(*)
    into r, top, cnt
  from (select path, f, k, v, t, rev from kahraba.recs
         where shop = sh and rev > greatest(coalesce(p_since, 0), 0) order by rev limit lim) q;
  update kahraba.shops set seen_at = now() where id = sh and seen_at < now() - interval '1 hour';
  return jsonb_build_object('r', r, 'rev', coalesce(top, greatest(coalesce(p_since, 0), 0)), 'more', cnt >= lim);
end $$;

-- إيقاف المزامنة وحذف بيانات المحل من السيرفر (تبقى على أجهزته)
create or replace function public.kh_drop(p_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare sh text := kahraba.shop_of(p_key);
begin
  if not kahraba.allow('kahraba_open', 30) then return jsonb_build_object('err', 'rate'); end if;
  if sh is null then return jsonb_build_object('err', 'key'); end if;
  perform pg_advisory_xact_lock(hashtextextended('kahraba:' || sh, 0));
  delete from kahraba.shops where id = sh;
  return jsonb_build_object('ok', found);
end $$;

-- ───────────────────────── الصلاحيات ─────────────────────────

revoke all on all tables in schema kahraba from public, anon, authenticated;
revoke all on all sequences in schema kahraba from public, anon, authenticated;
revoke execute on all functions in schema kahraba from public, anon, authenticated;

revoke execute on function public.kh_hello() from public;
revoke execute on function public.kh_open(text, boolean) from public;
revoke execute on function public.kh_push(text, jsonb) from public;
revoke execute on function public.kh_pull(text, bigint) from public;
revoke execute on function public.kh_drop(text) from public;
grant execute on function public.kh_hello() to anon, authenticated;
grant execute on function public.kh_open(text, boolean) to anon, authenticated;
grant execute on function public.kh_push(text, jsonb) to anon, authenticated;
grant execute on function public.kh_pull(text, bigint) to anon, authenticated;
grant execute on function public.kh_drop(text) to anon, authenticated;
