-- دليل حماة — v1.16.0: مسبحة جامع عبد الرحمن بن عوف على سيرفرنا بدل Firebase.
--
-- السبب: أول نسخة من تطبيق المسبحة (6/9) تحسب الأسبوع من الاثنين، والنسخ بعدها من السبت، وكلها تكتب في سجلات
-- Firebase نفسها فتختلط قائمة الأوائل (الفحص 4/12، م8). هنا السيرفر وحده يحدد الأسبوع (السبت–الجمعة بتوقيت دمشق)،
-- ويتحقق من صاحب الاسم ومن الحدود، فلا تضخيم للعدّاد. النسخ القديمة تبقى على Firebase ولا تصل هذه البيانات.
--
-- مخطط مستقل tasbih لا يعرضه PostgREST. الزائر: public.tasbih_sync وpublic.tasbih_claim. مجيد: public.admin_tasbih_*.
-- معرّف الجهاز لا يُحفظ خاماً (SHA-256). الاستيراد من Firebase بالفرق، فيُعاد بأمان طوال فترة الانتقال.
-- آمنة للإعادة.

create schema if not exists tasbih;
revoke all on schema tasbih from public;

create table if not exists tasbih.names (
  name        text primary key check (char_length(name) between 1 and 30),
  device      text,                      -- SHA-256 لمعرّف الجهاز؛ null: حرّره المدير فيأخذه أول جهاز يطلبه
  created_at  timestamptz not null default now(),
  last_active timestamptz                -- آخر عملية حُسبت له (لا التسجيل)
);
create index if not exists names_active on tasbih.names (last_active desc);

create table if not exists tasbih.weeks (
  week   date   not null,                -- سبت بداية الأسبوع بتوقيت دمشق
  name   text   not null references tasbih.names (name) on update cascade on delete cascade,
  n      bigint not null default 0 check (n >= 0),        -- كل ما أُضيف في الأسبوع (ضغطات + يدوي)
  manual bigint not null default 0 check (manual >= 0),   -- اليدوي وحده (له حد أسبوعي)
  primary key (week, name)
);
create index if not exists weeks_board on tasbih.weeks (week, n desc);

create table if not exists tasbih.totals (
  name       text   primary key references tasbih.names (name) on update cascade on delete cascade,
  n          bigint not null default 0 check (n >= 0),
  manual     bigint not null default 0 check (manual >= 0),
  taps_day   date,                       -- يوم عدّاد الضغطات اليومي (دمشق)
  taps_today bigint not null default 0
);

create table if not exists tasbih.counter (   -- العدّاد العام نحو المليار
  id smallint primary key default 1 check (id = 1),
  n  bigint not null default 0 check (n >= 0)
);
insert into tasbih.counter (id, n) values (1, 0) on conflict (id) do nothing;

create table if not exists tasbih.ops (op text primary key, at timestamptz not null default now());   -- كل عملية تُحسب مرة واحدة
create table if not exists tasbih.similar_ok (k text primary key, at timestamptz not null default now());  -- أسماء متشابهة أقرّ المدير أنها لأشخاص مختلفين
-- اسم غيّره المدير أو ضمّه إلى آخر (القديم ← الجديد): جوال صاحب القديم يكمل على الجديد ولا يعيد إنشاء القديم
create table if not exists tasbih.renamed (
  old text primary key,
  new text not null references tasbih.names (name) on update cascade on delete cascade,
  at  timestamptz not null default now()
);
create table if not exists tasbih.fb_base (k text primary key, n bigint not null);   -- آخر ما استُورد من Firebase لكل رقم
create table if not exists tasbih.hits (k text not null, win bigint not null, n int not null default 0, primary key (k, win));

create table if not exists tasbih.settings (k text primary key, v bigint not null check (v > 0));
insert into tasbih.settings (k, v) values
  ('manual_week', 99999),    -- الحد الأسبوعي للإضافة اليدوية لكل اسم (كما كان في Firebase)
  ('op_max', 20000),         -- أكبر عدد ضغطات في عملية واحدة (الفقاعة تجمع ما ضُغط والتطبيق مغلق)
  ('taps_day', 200000)       -- حد الضغطات اليومي لكل اسم: يمنع التضخيم الآلي ولا يبلغه إنسان
on conflict (k) do nothing;

insert into private.rate_limits (kind, max_hits) values
  ('tasbih', 30000),         -- في كل 10 دقائق لكل عنوان: مشتركو سوريا خلف عنوان واحد، والصفحة تستطلع كل 12–25 ثانية وترسل كل ثانيتين أثناء الضغط
  ('tasbih_claim', 120)
on conflict (kind) do nothing;

-- ───────────────────────── أدوات ─────────────────────────

-- حدّ بنافذة 10 دقائق في صف واحد لكل عنوان (private.allow تكتب صفاً لكل طلب، والمسبحة تستطلع كثيراً)
create or replace function tasbih.allow(p_kind text, p_max int)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  w bigint := floor(extract(epoch from now()) / 600);
  key text := p_kind || ':' || private.client_key();
  lim int := coalesce((select r.max_hits from private.rate_limits r where r.kind = p_kind), p_max);
  c int;
begin
  insert into tasbih.hits as h (k, win, n) values (key, w, 1)
    on conflict (k, win) do update set n = h.n + 1
    returning h.n into c;
  if random() < 0.01 then delete from tasbih.hits where win < w - 1; end if;
  if c > lim then
    if c = lim + 1 then   -- يُعدّ العنوان المرفوض مرة في كل نافذة، ويظهر في لوحة الإدارة
      insert into public.daily_stats as ds (kind, count) values ('rate', 1)
        on conflict on constraint daily_stats_pkey do update set count = ds.count + 1;
    end if;
    return false;
  end if;
  return true;
end $$;

-- سبت الأسبوع الذي فيه اللحظة t بتوقيت دمشق
create or replace function tasbih.week_of(t timestamptz default now())
returns date language sql stable as $$
  select d - ((extract(isodow from d)::int + 1) % 7)
    from (select (t at time zone 'Asia/Damascus')::date as d) x
$$;

create or replace function tasbih.saturday(d date)
returns date language sql immutable as $$
  select d - ((extract(isodow from d)::int + 1) % 7)
$$;

-- رقم الأسبوع كما تعرضه الصفحة: من أول سبت في السنة
create or replace function tasbih.week_json(w date)
returns jsonb language sql immutable as $$
  select jsonb_build_object('start', w, 'end', w + 6, 'year', extract(year from w)::int,
                            'num', greatest(1, (w - fs) / 7 + 1))
    from (select make_date(extract(year from w)::int, 1, 1) as j) a,
         lateral (select a.j + ((6 - extract(dow from a.j)::int + 7) % 7) as fs) b
$$;

-- مفتاح الأسبوع نفسه في Firebase (week_رقم_السنة) للاستيراد
create or replace function tasbih.fb_week_key(w date)
returns text language sql immutable as $$
  select 'week_' || (tasbih.week_json(w) ->> 'num') || '_' || extract(year from w)::int
$$;

-- كما تنظّفه الصفحة (sanitizeKey): بلا محارف خفية، وبلا رموز مفاتيح Firebase وHTML
create or replace function tasbih.clean_name(p text)
returns text language sql immutable as $$
  select nullif(btrim(regexp_replace(regexp_replace(coalesce(p, ''),
           '[\u0001-\u001F\u007F\u200B-\u200F\u202A-\u202E\uFEFF]', '', 'g'),
           '[.#$\[\]/<>"''`&]', '_', 'g')), '')
$$;

create or replace function tasbih.device_hash(p text)
returns text language sql immutable as $$
  select case when coalesce(p, '') ~ '^[\x21-\x7E]{6,64}$'
              then encode(extensions.digest(p, 'sha256'), 'hex') end
$$;

create or replace function tasbih.setting(p_k text)
returns bigint language sql stable as $$
  select v from tasbih.settings where k = p_k
$$;

-- الاسم بعد تحويلات المدير: القديم الذي لم يعد موجوداً ← الاسم الذي غُيّر أو ضُمّ إليه
create or replace function tasbih.resolve(p text)
returns text language sql stable as $$
  select coalesce((select r.new from tasbih.renamed r
                    where r.old = p and not exists (select 1 from tasbih.names x where x.name = p)), p)
$$;

-- ───────────────────────── الزائر ─────────────────────────

-- نداء واحد لكل شيء: يرسل الجوال عملياته المعلقة (إن وُجدت) ويأخذ الأسبوع والعدّاد العام ورصيده والأوائل.
-- p_ops: [{"id": "معرّف فريد", "n": العدد, "m": 1 للإضافة اليدوية}]؛ العملية تُحسب مرة واحدة ولو أُرسلت مرتين.
-- done: ما حُسب (أو حُسب من قبل) فيحذفه الجوال. bad: ما رُفض نهائياً مع السبب (owner/limit/invalid).
-- active: من حُسبت له عملية في آخر 40 ثانية («يصلي على النبي الآن»)؛ board (عند الطلب): أوائل الأسبوع.
-- إن لم يكن الاسم مسجلاً (claim) تبقى العمليات عند الجوال حتى يسجله.
create or replace function public.tasbih_sync(p_device text default null, p_name text default null,
                                              p_ops jsonb default '[]'::jsonb, p_board boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  w     date := tasbih.week_of();
  today date := (now() at time zone 'Asia/Damascus')::date;
  dev   text := tasbih.device_hash(p_device);
  nm    text := tasbih.clean_name(p_name);
  lim_m bigint := tasbih.setting('manual_week');
  op_mx bigint := tasbih.setting('op_max');
  day_mx bigint := tasbih.setting('taps_day');
  own   boolean;
  claim boolean := false;
  done  jsonb := '[]'::jsonb;
  bad   jsonb := '[]'::jsonb;
  added bigint := 0;
  op    jsonb;
  oid   text;
  n     bigint;
  is_m  boolean;
  wm    bigint;
  td    date;
  tt    bigint;
  rn    text;
  renamed boolean := false;
begin
  if not tasbih.allow('tasbih', 30000) then return jsonb_build_object('error', 'rate'); end if;
  if nm is not null then
    rn := tasbih.resolve(nm);
    if rn <> nm then nm := rn; renamed := true; end if;   -- غيّره المدير أو ضمّه: يكمل الجوال على الجديد ويُبلَّغ به
    select (x.device = dev) into own from tasbih.names x where x.name = nm;
  end if;

  if jsonb_typeof(p_ops) = 'array' and jsonb_array_length(p_ops) > 0 and nm is not null then
    if own is null then
      claim := true;   -- الاسم غير مسجل لهذا الجهاز بعد (أو حرّره المدير): يسجله الجوال ثم يعيد الإرسال
    elsif own is false then
      select coalesce(jsonb_agg(jsonb_build_object('id', left(x ->> 'id', 64), 'why', 'owner')), '[]'::jsonb)
        into bad from jsonb_array_elements(p_ops) x;
    else
      for op in select x from jsonb_array_elements(p_ops) x limit 300 loop
        oid := left(op ->> 'id', 64);
        n := case when (op ->> 'n') ~ '^[0-9]{1,9}$' then (op ->> 'n')::bigint end;
        is_m := coalesce(op ->> 'm', '') in ('1', 'true');
        if coalesce(oid, '') = '' or n is null or n <= 0 then
          bad := bad || jsonb_build_array(jsonb_build_object('id', oid, 'why', 'invalid'));
          continue;
        end if;
        if exists (select 1 from tasbih.ops o where o.op = oid) then
          done := done || to_jsonb(oid);
          continue;
        end if;
        if is_m then
          select coalesce(max(x.manual), 0) into wm from tasbih.weeks x where x.week = w and x.name = nm;
          if wm + n > lim_m then
            bad := bad || jsonb_build_array(jsonb_build_object('id', oid, 'why', 'limit', 'left', greatest(0, lim_m - wm)));
            continue;
          end if;
        else
          select t.taps_day, t.taps_today into td, tt from tasbih.totals t where t.name = nm;
          if td is distinct from today then tt := 0; end if;
          if n > op_mx or coalesce(tt, 0) + n > day_mx then
            bad := bad || jsonb_build_array(jsonb_build_object('id', oid, 'why', 'limit'));
            continue;
          end if;
        end if;
        insert into tasbih.ops (op) values (oid) on conflict on constraint ops_pkey do nothing;
        if not found then   -- نداءان متزامنان بالعملية نفسها: يحسبها الأول وحده
          done := done || to_jsonb(oid);
          continue;
        end if;
        insert into tasbih.weeks as x (week, name, n, manual) values (w, nm, n, case when is_m then n else 0 end)
          on conflict (week, name) do update set n = x.n + excluded.n, manual = x.manual + excluded.manual;
        insert into tasbih.totals as t (name, n, manual, taps_day, taps_today)
          values (nm, n, case when is_m then n else 0 end, today, case when is_m then 0 else n end)
          on conflict (name) do update
            set n = t.n + excluded.n,
                manual = t.manual + excluded.manual,
                taps_today = case when t.taps_day = excluded.taps_day then t.taps_today else 0 end + excluded.taps_today,
                taps_day = excluded.taps_day;
        added := added + n;
        done := done || to_jsonb(oid);
      end loop;
      if added > 0 then
        update tasbih.counter c set n = c.n + added where c.id = 1;
        update tasbih.names set last_active = now() where name = nm;
      end if;
      if random() < 0.01 then delete from tasbih.ops where at < now() - interval '60 days'; end if;
    end if;
  end if;

  return jsonb_build_object(
    'now', floor(extract(epoch from now()) * 1000)::bigint,
    'week', tasbih.week_json(w),
    'total', (select c.n from tasbih.counter c where c.id = 1),
    'limit', lim_m,
    'me', case when nm is null then null else jsonb_build_object(
            'name', nm,
            'own', own,
            'week', coalesce((select x.n from tasbih.weeks x where x.week = w and x.name = nm), 0),
            'manual', coalesce((select x.manual from tasbih.weeks x where x.week = w and x.name = nm), 0),
            'all', coalesce((select t.n from tasbih.totals t where t.name = nm), 0)) end,
    'board', case when p_board then coalesce((
               select jsonb_agg(jsonb_build_array(b.name, b.n) order by b.n desc, b.name)
                 from (select x.name, x.n from tasbih.weeks x where x.week = w and x.n > 0
                        order by x.n desc, x.name limit 200) b), '[]'::jsonb) end,
    'active', coalesce((select jsonb_agg(a.name order by a.last_active desc)
                          from (select x.name, x.last_active from tasbih.names x
                                 where x.last_active > now() - interval '40 seconds' and x.name is distinct from nm
                                 order by x.last_active desc limit 8) a), '[]'::jsonb),
    'claim', claim,
    'renamed', renamed,
    'done', done,
    'bad', bad);
end $$;

-- تسجيل الاسم لهذا الجهاز: يُقبل إن كان جديداً أو مسجلاً للجهاز نفسه أو حرّره المدير
create or replace function public.tasbih_claim(p_device text, p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  dev text := tasbih.device_hash(p_device);
  nm  text := tasbih.resolve(tasbih.clean_name(p_name));
  cur text;
begin
  if not tasbih.allow('tasbih_claim', 120) then return jsonb_build_object('error', 'rate'); end if;
  if dev is null then return jsonb_build_object('error', 'device'); end if;
  if nm is null or char_length(nm) > 30 then return jsonb_build_object('error', 'name'); end if;
  insert into tasbih.names as x (name, device) values (nm, dev)
    on conflict (name) do update set device = excluded.device
      where x.device is null or x.device = excluded.device
    returning x.device into cur;
  if cur is null then return jsonb_build_object('error', 'taken', 'name', nm); end if;
  return jsonb_build_object('ok', true, 'name', nm);
end $$;

-- ───────────────────────── المدير (مجيد) ─────────────────────────

create or replace function public.admin_tasbih_overview(p_week date default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  cw date := tasbih.week_of();
  w  date := coalesce(tasbih.saturday(p_week), cw);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'week', tasbih.week_json(w),
    'current', tasbih.week_json(cw),
    'total', (select c.n from tasbih.counter c where c.id = 1),
    'settings', (select jsonb_object_agg(s.k, s.v) from tasbih.settings s),
    'names', coalesce((
      select jsonb_agg(jsonb_build_object(
               'name', x.name, 'bound', x.device is not null,
               'created', x.created_at, 'last', x.last_active,
               'week', coalesce(wk.n, 0), 'week_manual', coalesce(wk.manual, 0),
               'all', coalesce(t.n, 0), 'all_manual', coalesce(t.manual, 0))
             order by coalesce(wk.n, 0) desc, coalesce(t.n, 0) desc, x.name)
        from tasbih.names x
        left join tasbih.weeks wk on wk.week = w and wk.name = x.name
        left join tasbih.totals t on t.name = x.name), '[]'::jsonb),
    'weeks', coalesce((
      select jsonb_agg(jsonb_build_object('start', s.week, 'sum', s.sum, 'people', s.people) order by s.week desc)
        from (select week, sum(n) as sum, count(*) filter (where n > 0) as people
                from tasbih.weeks group by week order by week desc limit 12) s), '[]'::jsonb),
    'similar_ok', coalesce((select jsonb_agg(k order by k) from tasbih.similar_ok), '[]'::jsonb));
end $$;

-- إضافة أو خصم (p_delta بالسالب) على رصيد اسم: هذا الأسبوع و/أو الإجمالي و/أو العدّاد العام (لا ينزل أي منها تحت الصفر)
create or replace function public.admin_tasbih_adjust(p_name text, p_delta bigint,
                                                      p_week boolean default true, p_all boolean default true,
                                                      p_total boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
declare w date := tasbih.week_of();
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from tasbih.names where name = p_name) then raise exception 'الاسم غير موجود'; end if;
  if coalesce(p_delta, 0) = 0 then return jsonb_build_object('ok', true); end if;
  if p_week then
    insert into tasbih.weeks as x (week, name, n) values (w, p_name, greatest(p_delta, 0))
      on conflict (week, name) do update set n = greatest(x.n + p_delta, 0), manual = least(x.manual, greatest(x.n + p_delta, 0));
  end if;
  if p_all then
    insert into tasbih.totals as t (name, n) values (p_name, greatest(p_delta, 0))
      on conflict (name) do update set n = greatest(t.n + p_delta, 0), manual = least(t.manual, greatest(t.n + p_delta, 0));
  end if;
  if p_total then update tasbih.counter set n = greatest(n + p_delta, 0) where id = 1; end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_tasbih_set_total(p_n bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_n is null or p_n < 0 then raise exception 'عدد غير صالح'; end if;
  update tasbih.counter set n = p_n where id = 1;
  return jsonb_build_object('ok', true, 'total', p_n);
end $$;

-- إعادة تسمية؛ وإن كان الاسم الجديد موجوداً يُضمّ إليه (تُجمع الأسابيع والإجمالي) ويُحذف القديم
create or replace function public.admin_tasbih_rename(p_old text, p_new text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare nm text := tasbih.clean_name(p_new);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if not exists (select 1 from tasbih.names where name = p_old) then raise exception 'الاسم غير موجود'; end if;
  if nm is null or char_length(nm) > 30 then raise exception 'اسم غير صالح'; end if;
  if nm = p_old then return jsonb_build_object('ok', true, 'name', nm); end if;
  delete from tasbih.renamed where old = nm;
  if not exists (select 1 from tasbih.names where name = nm) then
    update tasbih.names set name = nm where name = p_old;   -- الأسابيع والإجمالي والتحويلات إليه تتبعه (on update cascade)
    insert into tasbih.renamed (old, new) values (p_old, nm) on conflict (old) do update set new = excluded.new, at = now();
    return jsonb_build_object('ok', true, 'name', nm, 'merged', false);
  end if;
  insert into tasbih.weeks as x (week, name, n, manual)
    select week, nm, n, manual from tasbih.weeks where name = p_old
    on conflict (week, name) do update set n = x.n + excluded.n, manual = x.manual + excluded.manual;
  insert into tasbih.totals as t (name, n, manual)
    select nm, n, manual from tasbih.totals where name = p_old
    on conflict (name) do update set n = t.n + excluded.n, manual = t.manual + excluded.manual;
  update tasbih.names x
     set device = coalesce(x.device, o.device),
         last_active = greatest(x.last_active, o.last_active),
         created_at = least(x.created_at, o.created_at)
    from tasbih.names o where o.name = p_old and x.name = nm;
  update tasbih.renamed set new = nm where new = p_old;
  delete from tasbih.names where name = p_old;
  insert into tasbih.renamed (old, new) values (p_old, nm) on conflict (old) do update set new = excluded.new, at = now();
  return jsonb_build_object('ok', true, 'name', nm, 'merged', true);
end $$;

-- حذف اسم وأرصدته. العدّاد العام لا يتغير إلا بطلب (ما قيل من صلاة قد قيل)
create or replace function public.admin_tasbih_delete(p_name text, p_from_total boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare a bigint;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  select coalesce(max(n), 0) into a from tasbih.totals where name = p_name;
  delete from tasbih.names where name = p_name;
  if not found then raise exception 'الاسم غير موجود'; end if;
  if p_from_total then update tasbih.counter set n = greatest(n - a, 0) where id = 1; end if;
  return jsonb_build_object('ok', true);
end $$;

-- فكّ ربط الاسم بجهازه: أول جهاز يكتبه بعدها يأخذه (لمن غيّر جواله)
create or replace function public.admin_tasbih_release(p_name text)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  update tasbih.names set device = null where name = p_name;
  if not found then raise exception 'الاسم غير موجود'; end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_tasbih_similar_ok(p_key text, p_ok boolean default true)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if coalesce(p_key, '') = '' then raise exception 'مفتاح فارغ'; end if;
  if p_ok then insert into tasbih.similar_ok (k) values (p_key) on conflict (k) do nothing;
  else delete from tasbih.similar_ok where k = p_key; end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.admin_tasbih_setting(p_k text, p_v bigint)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  update tasbih.settings set v = p_v where k = p_k and p_v > 0;
  if not found then raise exception 'إعداد غير معروف أو قيمة غير صالحة'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- الاستيراد من ملف JSON صدّره المدير من Firebase (Realtime Database ← ⋮ ← Export JSON).
-- بالفرق: يُضاف ما زاد في Firebase منذ آخر استيراد فقط، فيُعاد بأمان أثناء الانتقال (النسخ القديمة تكتب هناك).
-- قائمة الأوائل: من مفتاح الأسبوع الحالي في Firebase (week_رقم_السنة بالسبت) ومن مفتاح الأسبوع التالي، لأن النسخ
-- القديمة (أسبوعها من الاثنين) تكتب فيه من الاثنين إلى الجمعة؛ كلاهما يُحسب في الأسبوع الحالي هنا.
create or replace function public.admin_tasbih_import(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  w     date := tasbih.week_of();
  wks   text[] := array[tasbih.fb_week_key(tasbih.week_of()), tasbih.fb_week_key(tasbih.week_of() + 7)];
  wk    text;
  r     record;
  nm    text;
  rn    text;
  d     bigint;
  names_new int := 0;
  all_add bigint := 0;
  week_add bigint := 0;
  tot_add bigint := 0;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if jsonb_typeof(p_data) <> 'object' then raise exception 'ملف غير صالح'; end if;

  -- الأسماء وأجهزتها (المعرّف الخام يُجزّأ هنا فيبقى الاسم لجهازه بعد التحديث)
  for r in select key, value from jsonb_each(coalesce(p_data -> 'nameOwners', '{}'::jsonb)) loop
    nm := tasbih.clean_name(r.key);
    continue when nm is null or char_length(nm) > 30;
    insert into tasbih.names (name, device, last_active)
      values (tasbih.resolve(nm), tasbih.device_hash(r.value ->> 'deviceId'),
              case when (r.value ->> 'lastActive') ~ '^[0-9]{10,13}$' then to_timestamp((r.value ->> 'lastActive')::bigint / 1000.0) end)
      on conflict (name) do nothing;
    if found then names_new := names_new + 1; end if;
  end loop;

  -- الإجمالي لكل اسم، واليدوي منه
  for r in select key, value from jsonb_each(coalesce(p_data -> 'allTimeTotals', '{}'::jsonb)) loop
    nm := tasbih.clean_name(r.key);
    continue when nm is null or char_length(nm) > 30 or jsonb_typeof(r.value) <> 'number';
    d := r.value::text::numeric::bigint - coalesce((select n from tasbih.fb_base where k = 'all:' || nm), 0);
    insert into tasbih.fb_base (k, n) values ('all:' || nm, r.value::text::numeric::bigint)
      on conflict (k) do update set n = excluded.n;
    continue when d <= 0;
    rn := tasbih.resolve(nm);
    insert into tasbih.names (name) values (rn) on conflict (name) do nothing;
    insert into tasbih.totals as t (name, n) values (rn, d) on conflict (name) do update set n = t.n + excluded.n;
    all_add := all_add + d;
  end loop;
  for r in select key, value from jsonb_each(coalesce(p_data -> 'allTimeManualTotals', '{}'::jsonb)) loop
    nm := tasbih.clean_name(r.key);
    continue when nm is null or char_length(nm) > 30 or jsonb_typeof(r.value) <> 'number';
    d := r.value::text::numeric::bigint - coalesce((select n from tasbih.fb_base where k = 'allm:' || nm), 0);
    insert into tasbih.fb_base (k, n) values ('allm:' || nm, r.value::text::numeric::bigint)
      on conflict (k) do update set n = excluded.n;
    continue when d <= 0;
    rn := tasbih.resolve(nm);
    insert into tasbih.names (name) values (rn) on conflict (name) do nothing;
    insert into tasbih.totals as t (name, manual) values (rn, d)
      on conflict (name) do update set manual = least(t.manual + excluded.manual, t.n);
  end loop;

  -- الأسبوع الحالي: قائمة الأوائل والإضافات اليدوية (المفتاحان)
  foreach wk in array wks loop
    for r in select key, value from jsonb_each(coalesce(p_data -> 'leaderboard' -> wk, '{}'::jsonb)) loop
      nm := tasbih.clean_name(r.key);
      continue when nm is null or char_length(nm) > 30 or jsonb_typeof(r.value) <> 'number';
      d := r.value::text::numeric::bigint - coalesce((select n from tasbih.fb_base where k = 'week:' || wk || ':' || nm), 0);
      insert into tasbih.fb_base (k, n) values ('week:' || wk || ':' || nm, r.value::text::numeric::bigint)
        on conflict (k) do update set n = excluded.n;
      continue when d <= 0;
      rn := tasbih.resolve(nm);
      insert into tasbih.names (name) values (rn) on conflict (name) do nothing;
      insert into tasbih.weeks as x (week, name, n) values (w, rn, d) on conflict (week, name) do update set n = x.n + excluded.n;
      week_add := week_add + d;
    end loop;
    for r in select key, value from jsonb_each(coalesce(p_data -> 'weeklyManualAdditions' -> wk, '{}'::jsonb)) loop
      nm := tasbih.clean_name(r.key);
      continue when nm is null or char_length(nm) > 30 or jsonb_typeof(r.value) <> 'number';
      d := r.value::text::numeric::bigint - coalesce((select n from tasbih.fb_base where k = 'wman:' || wk || ':' || nm), 0);
      insert into tasbih.fb_base (k, n) values ('wman:' || wk || ':' || nm, r.value::text::numeric::bigint)
        on conflict (k) do update set n = excluded.n;
      continue when d <= 0;
      rn := tasbih.resolve(nm);
      insert into tasbih.names (name) values (rn) on conflict (name) do nothing;
      insert into tasbih.weeks as x (week, name, manual) values (w, rn, 0)
        on conflict (week, name) do update set manual = least(x.manual + d, x.n);
    end loop;
  end loop;

  -- العدّاد العام
  if jsonb_typeof(p_data -> 'totalCount') = 'number' then
    d := (p_data ->> 'totalCount')::numeric::bigint - coalesce((select n from tasbih.fb_base where k = 'total'), 0);
    insert into tasbih.fb_base (k, n) values ('total', (p_data ->> 'totalCount')::numeric::bigint)
      on conflict (k) do update set n = excluded.n;
    if d > 0 then
      update tasbih.counter set n = n + d where id = 1;
      tot_add := d;
    end if;
  end if;

  -- الأسماء المتشابهة المقبولة من لوحة Firebase
  insert into tasbih.similar_ok (k)
    select key from jsonb_each(coalesce(p_data -> 'similarityExceptions', '{}'::jsonb)) where value = 'true'::jsonb
    on conflict (k) do nothing;

  return jsonb_build_object('ok', true, 'week_key', array_to_string(wks, ' + '), 'names_new', names_new,
                            'all_added', all_add, 'week_added', week_add, 'total_added', tot_add,
                            'total', (select c.n from tasbih.counter c where c.id = 1));
end $$;

-- كل بيانات المسبحة للنسخة الكاملة على جوال المدير (tasbih.json في ملف ZIP). fb_base معها كي لا يتكرر الاستيراد بعد استرجاع؛
-- ops وhits تشغيلية فلا تُصدَّر. device مجزّأ (SHA-256) ولا يكفي لأخذ الاسم.
create or replace function public.admin_tasbih_export()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'counter', (select c.n from tasbih.counter c where c.id = 1),
    'settings', (select jsonb_object_agg(s.k, s.v) from tasbih.settings s),
    'names', coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from tasbih.names x), '[]'::jsonb),
    'weeks', coalesce((select jsonb_agg(to_jsonb(x) order by x.week, x.name) from tasbih.weeks x), '[]'::jsonb),
    'totals', coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from tasbih.totals x), '[]'::jsonb),
    'similar_ok', coalesce((select jsonb_agg(to_jsonb(x) order by x.k) from tasbih.similar_ok x), '[]'::jsonb),
    'renamed', coalesce((select jsonb_agg(to_jsonb(x) order by x.old) from tasbih.renamed x), '[]'::jsonb),
    'fb_base', coalesce((select jsonb_agg(to_jsonb(x) order by x.k) from tasbih.fb_base x), '[]'::jsonb));
end $$;

-- ───────────────────────── الصلاحيات ─────────────────────────

revoke all on all tables in schema tasbih from public, anon, authenticated;
revoke execute on all functions in schema tasbih from public, anon, authenticated;

revoke execute on function public.tasbih_sync(text, text, jsonb, boolean) from public;
revoke execute on function public.tasbih_claim(text, text) from public;
grant execute on function public.tasbih_sync(text, text, jsonb, boolean) to anon, authenticated;
grant execute on function public.tasbih_claim(text, text) to anon, authenticated;

revoke execute on function public.admin_tasbih_overview(date) from public, anon;
revoke execute on function public.admin_tasbih_adjust(text, bigint, boolean, boolean, boolean) from public, anon;
revoke execute on function public.admin_tasbih_set_total(bigint) from public, anon;
revoke execute on function public.admin_tasbih_rename(text, text) from public, anon;
revoke execute on function public.admin_tasbih_delete(text, boolean) from public, anon;
revoke execute on function public.admin_tasbih_release(text) from public, anon;
revoke execute on function public.admin_tasbih_similar_ok(text, boolean) from public, anon;
revoke execute on function public.admin_tasbih_setting(text, bigint) from public, anon;
revoke execute on function public.admin_tasbih_import(jsonb) from public, anon;
revoke execute on function public.admin_tasbih_export() from public, anon;
grant execute on function public.admin_tasbih_overview(date) to authenticated;
grant execute on function public.admin_tasbih_adjust(text, bigint, boolean, boolean, boolean) to authenticated;
grant execute on function public.admin_tasbih_set_total(bigint) to authenticated;
grant execute on function public.admin_tasbih_rename(text, text) to authenticated;
grant execute on function public.admin_tasbih_delete(text, boolean) to authenticated;
grant execute on function public.admin_tasbih_release(text) to authenticated;
grant execute on function public.admin_tasbih_similar_ok(text, boolean) to authenticated;
grant execute on function public.admin_tasbih_setting(text, bigint) to authenticated;
grant execute on function public.admin_tasbih_import(jsonb) to authenticated;
grant execute on function public.admin_tasbih_export() to authenticated;
