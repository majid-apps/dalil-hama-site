-- دليل حماة — v1.24.0: مسبحة ثانية «جامع الزبير بن العوام» على مخطط المسبحة نفسه، وتنافس أسبوعي لكل مسجد.
--
-- بطلب مجيد (10/12): الأسماء المسجلة باسم المسجد نفسه، والتنافس الأسبوعي (قائمة الأوائل) محصور ضمن كل مسجد،
-- أما العدّاد العام فواحد للجميع (يجمع ما يُسبَّح في كل المساجد). ومسبحة «منهاج النبوة» ملغاة (لا شيء منها هنا).
--
-- كيف: عمود mosque في names وweeks وtotals وrenamed، والمفتاح الأساسي (mosque, name) فيصح الاسم نفسه في مسجدين
-- لشخصين مختلفين، ولكل مسجد أسبوعه وأوائله. العدّاد tasbih.counter صف واحد للجميع كما كان.
-- كل ما كان قبل هذا (207 أسماء ابن عوف) يصير mosque = 'awf' تلقائياً، وسلوك التطبيق الحالي لا يتغير:
-- tasbih_sync وtasbih_claim يأخذان p_mosque الاختياري وافتراضه 'awf'، فالنسخ المنشورة من تطبيق ابن عوف تعمل كما هي.
-- Firebase (النسخة الاحتياطية) يحفظ أسماء كل المساجد وعدّاداتها بالاسم وحده (لا يهم من أي مسجد وصلت)، والعدّاد العام يجمعها؛
-- أما السحب منه والاستيراد فلمسجد ابن عوف (النسخ القديمة من التطبيق تكتب فيه) ولا يمسّ غيره.
-- الإدارة: دوال admin_tasbih_* تأخذ p_mosque (الافتراضي 'awf')، وشاشة «المسبحة» فيها اختيار المسجد.
-- آمنة للإعادة.

create table if not exists tasbih.mosques (
  id   text primary key,
  name text not null,
  sort smallint not null default 100
);
-- معرّف المسجد: 'awf' و'zub' ثابتان، وكل مسجد من الدليل 'd' + رقم نشاطه (يُنشأ تلقائياً، انظر mosque_of)
alter table tasbih.mosques drop constraint if exists mosques_id_check;
alter table tasbih.mosques add constraint mosques_id_check check (id ~ '^[a-z][a-z0-9]{1,15}$');
insert into tasbih.mosques (id, name, sort) values
  ('awf', 'جامع عبد الرحمن بن عوف', 1),
  ('zub', 'جامع الزبير بن العوام', 2)
on conflict (id) do nothing;

do $mig$
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'tasbih' and table_name = 'names' and column_name = 'mosque') then
    return;   -- طُبّقت من قبل
  end if;

  alter table tasbih.weeks   drop constraint weeks_name_fkey;
  alter table tasbih.totals  drop constraint totals_name_fkey;
  alter table tasbih.renamed drop constraint renamed_new_fkey;
  alter table tasbih.weeks   drop constraint weeks_pkey;
  alter table tasbih.totals  drop constraint totals_pkey;
  alter table tasbih.renamed drop constraint renamed_pkey;
  alter table tasbih.names   drop constraint names_pkey;

  alter table tasbih.names   add column mosque text not null default 'awf' references tasbih.mosques (id);
  alter table tasbih.weeks   add column mosque text not null default 'awf';
  alter table tasbih.totals  add column mosque text not null default 'awf';
  alter table tasbih.renamed add column mosque text not null default 'awf';

  alter table tasbih.names   add primary key (mosque, name);
  alter table tasbih.weeks   add primary key (week, mosque, name);
  alter table tasbih.totals  add primary key (mosque, name);
  alter table tasbih.renamed add primary key (mosque, old);
  alter table tasbih.weeks   add foreign key (mosque, name) references tasbih.names (mosque, name) on update cascade on delete cascade;
  alter table tasbih.totals  add foreign key (mosque, name) references tasbih.names (mosque, name) on update cascade on delete cascade;
  alter table tasbih.renamed add foreign key (mosque, new)  references tasbih.names (mosque, name) on update cascade on delete cascade;
end
$mig$;

drop index if exists tasbih.weeks_board;
create index if not exists weeks_board on tasbih.weeks (week, mosque, n desc);
drop index if exists tasbih.names_active;
create index if not exists names_active on tasbih.names (mosque, last_active desc);

-- معرّف مسجد صالح (أو null): الفراغ = ابن عوف، وهو افتراض النسخ القديمة من التطبيق.
-- 'd123' = مسجد الدليل رقم 123 (حملة «فرسان الفجر» تفتح المسبحة بمسجد المنتسب): يُنشأ صفه عند أول طلب من اسم نشاطه المنشور
-- في الدليل إن كان تصنيفه مسجداً/جامعاً (كما في MOSQUE_CAT بالواجهة)، فلا تنشئ الطلبات العشوائية مساجد وهمية.
create or replace function tasbih.mosque_of(p text)
returns text language plpgsql volatile as $$
declare
  k text := coalesce(nullif(btrim(lower(p)), ''), 'awf');
  nm text;
begin
  if exists (select 1 from tasbih.mosques m where m.id = k) then return k; end if;
  if k !~ '^d[0-9]{1,9}$' then return null; end if;
  select left(l.name, 80) into nm
    from public.listings l join public.categories c on c.id = l.category_id
   where l.id = substr(k, 2)::bigint and l.status = 'approved' and c.name ~ '(^|\s)(مساجد|مسجد|جامع|جوامع)(\s|$)';
  if nm is null then return null; end if;
  insert into tasbih.mosques (id, name) values (k, nm) on conflict (id) do nothing;
  return k;
end $$;

-- الاسم بعد تحويلات المدير داخل المسجد نفسه
create or replace function tasbih.resolve(p_mosque text, p text)
returns text language sql stable as $$
  select coalesce((select r.new from tasbih.renamed r
                    where r.mosque = p_mosque and r.old = p
                      and not exists (select 1 from tasbih.names x where x.mosque = p_mosque and x.name = p)), p)
$$;
-- مسجد ابن عوف (استيراد Firebase ومزامنته)
create or replace function tasbih.resolve(p text)
returns text language sql stable as $$ select tasbih.resolve('awf', p) $$;

-- ───────────────────────── الزائر ─────────────────────────

drop function if exists public.tasbih_sync(text, text, jsonb, boolean);
drop function if exists public.tasbih_claim(text, text);

-- كما في 0025، لكل مسجد أسماؤه وأسبوعه وأوائله، والعدّاد العام واحد. Firebase لابن عوف وحده (مع totalCount لغيره).
create or replace function public.tasbih_sync(p_device text default null, p_name text default null,
                                              p_ops jsonb default '[]'::jsonb, p_board boolean default false,
                                              p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ms    text := tasbih.mosque_of(p_mosque);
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
  madd  bigint := 0;   -- اليدوي منه (لـweeklyManualAdditions في Firebase)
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
  if ms is null then return jsonb_build_object('error', 'mosque'); end if;
  if not tasbih.allow('tasbih', 30000) then return jsonb_build_object('error', 'rate'); end if;
  if nm is not null then
    rn := tasbih.resolve(ms, nm);
    if rn <> nm then nm := rn; renamed := true; end if;   -- غيّره المدير أو ضمّه: يكمل الجوال على الجديد ويُبلَّغ به
    select (x.device = dev) into own from tasbih.names x where x.mosque = ms and x.name = nm;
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
          select coalesce(max(x.manual), 0) into wm from tasbih.weeks x where x.week = w and x.mosque = ms and x.name = nm;
          if wm + n > lim_m then
            bad := bad || jsonb_build_array(jsonb_build_object('id', oid, 'why', 'limit', 'left', greatest(0, lim_m - wm)));
            continue;
          end if;
        else
          select t.taps_day, t.taps_today into td, tt from tasbih.totals t where t.mosque = ms and t.name = nm;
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
        insert into tasbih.weeks as x (week, mosque, name, n, manual) values (w, ms, nm, n, case when is_m then n else 0 end)
          on conflict (week, mosque, name) do update set n = x.n + excluded.n, manual = x.manual + excluded.manual;
        insert into tasbih.totals as t (mosque, name, n, manual, taps_day, taps_today)
          values (ms, nm, n, case when is_m then n else 0 end, today, case when is_m then 0 else n end)
          on conflict (mosque, name) do update
            set n = t.n + excluded.n,
                manual = t.manual + excluded.manual,
                taps_today = case when t.taps_day = excluded.taps_day then t.taps_today else 0 end + excluded.taps_today,
                taps_day = excluded.taps_day;
        added := added + n;
        if is_m then madd := madd + n; end if;
        done := done || to_jsonb(oid);
      end loop;
      if added > 0 then
        update tasbih.counter c set n = c.n + added where c.id = 1;   -- العدّاد العام: مجموع كل المساجد
        update tasbih.names set last_active = now() where mosque = ms and name = nm;
        -- نسخة احتياطية في Firebase (الأمر tasbih-sync) لأسماء كل المساجد: مفاتيح Firebase بالاسم وحده فيجتمع
        -- الاسم المشترك بين مسجدين في مفتاح واحد (قرار مجيد: المهم الأسماء ولا يهم من أي مسجد وصلت). الأصل عندنا بالمسجد.
        perform tasbih.fb_queue(w, nm, added, madd);
      end if;
      if random() < 0.01 then delete from tasbih.ops where at < now() - interval '60 days'; end if;
    end if;
  end if;

  return jsonb_build_object(
    'now', floor(extract(epoch from now()) * 1000)::bigint,
    'mosque', ms,
    'week', tasbih.week_json(w),
    'total', (select c.n from tasbih.counter c where c.id = 1),
    'limit', lim_m,
    'me', case when nm is null then null else jsonb_build_object(
            'name', nm,
            'own', own,
            'week', coalesce((select x.n from tasbih.weeks x where x.week = w and x.mosque = ms and x.name = nm), 0),
            'manual', coalesce((select x.manual from tasbih.weeks x where x.week = w and x.mosque = ms and x.name = nm), 0),
            'all', coalesce((select t.n from tasbih.totals t where t.mosque = ms and t.name = nm), 0)) end,
    'board', case when p_board then coalesce((
               select jsonb_agg(jsonb_build_array(b.name, b.n) order by b.n desc, b.name)
                 from (select x.name, x.n from tasbih.weeks x where x.week = w and x.mosque = ms and x.n > 0
                        order by x.n desc, x.name limit 200) b), '[]'::jsonb) end,
    'active', coalesce((select jsonb_agg(a.name order by a.last_active desc)
                          from (select x.name, x.last_active from tasbih.names x
                                 where x.mosque = ms and x.last_active > now() - interval '40 seconds' and x.name is distinct from nm
                                 order by x.last_active desc limit 8) a), '[]'::jsonb),
    'claim', claim,
    'renamed', renamed,
    'done', done,
    'bad', bad);
end $$;

-- تسجيل الاسم لهذا الجهاز في هذا المسجد: يُقبل إن كان جديداً فيه أو مسجلاً للجهاز نفسه أو حرّره المدير
create or replace function public.tasbih_claim(p_device text, p_name text, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ms  text := tasbih.mosque_of(p_mosque);
  dev text := tasbih.device_hash(p_device);
  nm  text;
  cur text;
begin
  if ms is null then return jsonb_build_object('error', 'mosque'); end if;
  nm := tasbih.resolve(ms, tasbih.clean_name(p_name));
  if not tasbih.allow('tasbih_claim', 120) then return jsonb_build_object('error', 'rate'); end if;
  if dev is null then return jsonb_build_object('error', 'device'); end if;
  if nm is null or char_length(nm) > 30 then return jsonb_build_object('error', 'name'); end if;
  insert into tasbih.names as x (mosque, name, device) values (ms, nm, dev)
    on conflict (mosque, name) do update set device = excluded.device
      where x.device is null or x.device = excluded.device
    returning x.device into cur;
  if cur is null then return jsonb_build_object('error', 'taken', 'name', nm); end if;
  return jsonb_build_object('ok', true, 'name', nm, 'mosque', ms);
end $$;

-- ───────────────────────── المدير (مجيد) ─────────────────────────

drop function if exists public.admin_tasbih_overview(date);
drop function if exists public.admin_tasbih_adjust(text, bigint, boolean, boolean, boolean);
drop function if exists public.admin_tasbih_rename(text, text);
drop function if exists public.admin_tasbih_delete(text, boolean);
drop function if exists public.admin_tasbih_release(text);

-- كما في 0025 لمسجد واحد (p_mosque)، ومعها قائمة المساجد وأرقام كلٍّ منها (mosques)؛ العدّاد العام واحد
create or replace function public.admin_tasbih_overview(p_week date default null, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  cw date := tasbih.week_of();
  w  date := coalesce(tasbih.saturday(p_week), cw);
  ms text := coalesce(tasbih.mosque_of(p_mosque), 'awf');
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'mosque', ms,
    'mosques', (select jsonb_agg(jsonb_build_object(
                  'id', m.id, 'name', m.name,
                  'names', (select count(*) from tasbih.names x where x.mosque = m.id),
                  'week', coalesce((select sum(x.n) from tasbih.weeks x where x.week = cw and x.mosque = m.id), 0),
                  'all', coalesce((select sum(t.n) from tasbih.totals t where t.mosque = m.id), 0)) order by m.sort, m.id)
                  from tasbih.mosques m
                 where m.sort < 100 or m.id = ms or exists (select 1 from tasbih.names x where x.mosque = m.id)),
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
        left join tasbih.weeks wk on wk.week = w and wk.mosque = x.mosque and wk.name = x.name
        left join tasbih.totals t on t.mosque = x.mosque and t.name = x.name
       where x.mosque = ms), '[]'::jsonb),
    'weeks', coalesce((
      select jsonb_agg(jsonb_build_object('start', s.week, 'sum', s.sum, 'people', s.people) order by s.week desc)
        from (select week, sum(n) as sum, count(*) filter (where n > 0) as people
                from tasbih.weeks where mosque = ms group by week order by week desc limit 12) s), '[]'::jsonb),
    'similar_ok', coalesce((select jsonb_agg(k order by k) from tasbih.similar_ok), '[]'::jsonb),
    'fb', (select to_jsonb(s) - 'id' || jsonb_build_object(
             'todo', coalesce((select m.todo from tasbih.fb_mirror m where m.k = 'total'), 0),
             'inflight', (select count(*) from tasbih.fb_inflight),
             'ready', exists (select 1 from tasbih.fb_base b where b.k = 'total'))
             from tasbih.fb_state s where s.id = 1));
end $$;

-- إضافة أو خصم (p_delta بالسالب) على رصيد اسم في مسجده: هذا الأسبوع و/أو الإجمالي و/أو العدّاد العام
create or replace function public.admin_tasbih_adjust(p_name text, p_delta bigint,
                                                      p_week boolean default true, p_all boolean default true,
                                                      p_total boolean default true, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare w date := tasbih.week_of();
        ms text := tasbih.mosque_of(p_mosque);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if ms is null then raise exception 'مسجد غير معروف'; end if;
  if not exists (select 1 from tasbih.names where mosque = ms and name = p_name) then raise exception 'الاسم غير موجود'; end if;
  if coalesce(p_delta, 0) = 0 then return jsonb_build_object('ok', true); end if;
  if p_week then
    insert into tasbih.weeks as x (week, mosque, name, n) values (w, ms, p_name, greatest(p_delta, 0))
      on conflict (week, mosque, name) do update set n = greatest(x.n + p_delta, 0), manual = least(x.manual, greatest(x.n + p_delta, 0));
  end if;
  if p_all then
    insert into tasbih.totals as t (mosque, name, n) values (ms, p_name, greatest(p_delta, 0))
      on conflict (mosque, name) do update set n = greatest(t.n + p_delta, 0), manual = least(t.manual, greatest(t.n + p_delta, 0));
  end if;
  if p_total then update tasbih.counter set n = greatest(n + p_delta, 0) where id = 1; end if;
  return jsonb_build_object('ok', true);
end $$;

-- إعادة تسمية داخل المسجد؛ وإن كان الاسم الجديد موجوداً فيه يُضمّ إليه (تُجمع الأسابيع والإجمالي) ويُحذف القديم
create or replace function public.admin_tasbih_rename(p_old text, p_new text, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare nm text := tasbih.clean_name(p_new);
        ms text := tasbih.mosque_of(p_mosque);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if ms is null then raise exception 'مسجد غير معروف'; end if;
  if not exists (select 1 from tasbih.names where mosque = ms and name = p_old) then raise exception 'الاسم غير موجود'; end if;
  if nm is null or char_length(nm) > 30 then raise exception 'اسم غير صالح'; end if;
  if nm = p_old then return jsonb_build_object('ok', true, 'name', nm); end if;
  delete from tasbih.renamed where mosque = ms and old = nm;
  if not exists (select 1 from tasbih.names where mosque = ms and name = nm) then
    update tasbih.names set name = nm where mosque = ms and name = p_old;   -- الأسابيع والإجمالي والتحويلات إليه تتبعه (on update cascade)
    insert into tasbih.renamed (mosque, old, new) values (ms, p_old, nm)
      on conflict (mosque, old) do update set new = excluded.new, at = now();
    return jsonb_build_object('ok', true, 'name', nm, 'merged', false);
  end if;
  insert into tasbih.weeks as x (week, mosque, name, n, manual)
    select week, ms, nm, n, manual from tasbih.weeks where mosque = ms and name = p_old
    on conflict (week, mosque, name) do update set n = x.n + excluded.n, manual = x.manual + excluded.manual;
  insert into tasbih.totals as t (mosque, name, n, manual)
    select ms, nm, n, manual from tasbih.totals where mosque = ms and name = p_old
    on conflict (mosque, name) do update set n = t.n + excluded.n, manual = t.manual + excluded.manual;
  update tasbih.names x
     set device = coalesce(x.device, o.device),
         last_active = greatest(x.last_active, o.last_active),
         created_at = least(x.created_at, o.created_at)
    from tasbih.names o where o.mosque = ms and o.name = p_old and x.mosque = ms and x.name = nm;
  update tasbih.renamed set new = nm where mosque = ms and new = p_old;
  delete from tasbih.names where mosque = ms and name = p_old;
  insert into tasbih.renamed (mosque, old, new) values (ms, p_old, nm)
    on conflict (mosque, old) do update set new = excluded.new, at = now();
  return jsonb_build_object('ok', true, 'name', nm, 'merged', true);
end $$;

-- حذف اسم وأرصدته من مسجده. العدّاد العام لا يتغير إلا بطلب (ما قيل من صلاة قد قيل)
create or replace function public.admin_tasbih_delete(p_name text, p_from_total boolean default false, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare a bigint;
        ms text := tasbih.mosque_of(p_mosque);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if ms is null then raise exception 'مسجد غير معروف'; end if;
  select coalesce(max(n), 0) into a from tasbih.totals where mosque = ms and name = p_name;
  delete from tasbih.names where mosque = ms and name = p_name;
  if not found then raise exception 'الاسم غير موجود'; end if;
  if p_from_total then update tasbih.counter set n = greatest(n - a, 0) where id = 1; end if;
  return jsonb_build_object('ok', true);
end $$;

-- فكّ ربط الاسم بجهازه: أول جهاز يكتبه بعدها في المسجد نفسه يأخذه (لمن غيّر جواله)
create or replace function public.admin_tasbih_release(p_name text, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare ms text := tasbih.mosque_of(p_mosque);
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if ms is null then raise exception 'مسجد غير معروف'; end if;
  update tasbih.names set device = null where mosque = ms and name = p_name;
  if not found then raise exception 'الاسم غير موجود'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- النسخة الكاملة: صفوف الأسماء والأسابيع والإجماليات والتحويلات فيها mosque، ومعها قائمة المساجد
create or replace function public.admin_tasbih_export()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  return jsonb_build_object(
    'counter', (select c.n from tasbih.counter c where c.id = 1),
    'settings', (select jsonb_object_agg(s.k, s.v) from tasbih.settings s),
    'mosques', coalesce((select jsonb_agg(to_jsonb(x) order by x.sort, x.id) from tasbih.mosques x), '[]'::jsonb),
    'names', coalesce((select jsonb_agg(to_jsonb(x) order by x.mosque, x.name) from tasbih.names x), '[]'::jsonb),
    'weeks', coalesce((select jsonb_agg(to_jsonb(x) order by x.week, x.mosque, x.name) from tasbih.weeks x), '[]'::jsonb),
    'totals', coalesce((select jsonb_agg(to_jsonb(x) order by x.mosque, x.name) from tasbih.totals x), '[]'::jsonb),
    'similar_ok', coalesce((select jsonb_agg(to_jsonb(x) order by x.k) from tasbih.similar_ok x), '[]'::jsonb),
    'renamed', coalesce((select jsonb_agg(to_jsonb(x) order by x.mosque, x.old) from tasbih.renamed x), '[]'::jsonb),
    'fb_base', coalesce((select jsonb_agg(to_jsonb(x) order by x.k) from tasbih.fb_base x), '[]'::jsonb));
end $$;

-- ما يأتي من Firebase لمسجد ابن عوف وحده (mosque = 'awf' هو الافتراضي في الإدراج).
-- قائمة الأوائل والإضافات اليدوية لهذا الأسبوع (مفتاحه، ومفتاح التالي الذي تكتب فيه نسخ الاثنين القديمة) والعدّاد العام.
-- الأسماء تُجمع بعد التنظيف (clean_name) فاسمان في Firebase يصيران اسماً واحداً هنا لهما أساس واحد.
-- p_first: أول استيراد على قاعدة جديدة: الأسبوع كما هو بلا حد، والإجمالي من allTimeTotals لا من هنا، والعدّاد كله من totalCount
create or replace function tasbih.fb_apply(p_data jsonb, p_first boolean default false, p_down boolean default true)
returns jsonb language plpgsql as $$
declare
  w      date := tasbih.week_of();
  wks    text[] := array[tasbih.fb_week_key(tasbih.week_of()), tasbih.fb_week_key(tasbih.week_of() + 7)];
  today  date := (now() at time zone 'Asia/Damascus')::date;
  day_mx bigint := tasbih.setting('taps_day') + tasbih.setting('manual_week');
  wk     text;
  node   text;
  r      record;
  rn     text;
  x      bigint;
  used   bigint;
  week_add bigint := 0;
  tot_add  bigint := 0;
  capped   bigint := 0;
begin
  perform pg_advisory_xact_lock(860025);   -- السحب الدوري والاستيراد من الإدارة لا يتداخلان
  foreach wk in array wks loop
    foreach node in array array['leaderboard', 'weeklyManualAdditions'] loop
      for r in select q.nm, sum(q.v)::bigint as v
                 from (select tasbih.clean_name(e.key) as nm, e.value::text::numeric as v
                         from jsonb_each(case when jsonb_typeof(p_data -> node -> wk) = 'object'
                                              then p_data -> node -> wk else '{}'::jsonb end) e
                        where jsonb_typeof(e.value) = 'number') q
                where q.nm is not null and char_length(q.nm) <= 30
                group by q.nm order by q.nm loop
        x := tasbih.fb_take(case node when 'leaderboard' then 'week:' else 'wman:' end || wk || ':' || r.nm, r.v, p_down);
        continue when x <= 0;
        rn := tasbih.resolve(r.nm);
        insert into tasbih.names (name) values (rn) on conflict (mosque, name) do nothing;
        if node = 'leaderboard' then
          if not p_first then
            select case when t.taps_day = today then t.taps_today else 0 end into used from tasbih.totals t where t.mosque = 'awf' and t.name = rn;
            if x > day_mx - coalesce(used, 0) then
              capped := capped + x - greatest(day_mx - coalesce(used, 0), 0);
              x := greatest(day_mx - coalesce(used, 0), 0);
              continue when x = 0;
            end if;
            insert into tasbih.totals as t (name, n, taps_day, taps_today) values (rn, x, today, x)
              on conflict (mosque, name) do update
                set n = t.n + excluded.n,
                    taps_today = case when t.taps_day = excluded.taps_day then t.taps_today else 0 end + excluded.taps_today,
                    taps_day = excluded.taps_day;
          end if;
          insert into tasbih.weeks as t (week, name, n) values (w, rn, x)
            on conflict (week, mosque, name) do update set n = t.n + excluded.n;
          week_add := week_add + x;
        else
          insert into tasbih.weeks as t (week, name) values (w, rn)
            on conflict (week, mosque, name) do update set manual = least(t.manual + x, t.n);
          if not p_first then
            insert into tasbih.totals as t (name) values (rn)
              on conflict (mosque, name) do update set manual = least(t.manual + x, t.n);
          end if;
        end if;
      end loop;
    end loop;
  end loop;

  if jsonb_typeof(p_data -> 'totalCount') = 'number' then
    x := tasbih.fb_take('total', (p_data ->> 'totalCount')::numeric::bigint, p_down);
    -- النسخ القديمة تزيد الاسم والعدّاد معاً؛ زيادة في العدّاد وحده لا تُقبل
    tot_add := case when p_first then x else least(x, week_add) end;
    if tot_add > 0 then update tasbih.counter c set n = c.n + tot_add where c.id = 1; end if;
  end if;
  return jsonb_build_object('week_key', array_to_string(wks, ' + '), 'week_added', week_add,
                            'total_added', tot_add, 'capped', capped);
end $$;

-- ما حسبه التطبيق الجديد بعد الاستيراد (دمج المسبحة 5/12) وقبل هذا الإصدار يُدفع إلى Firebase مرة واحدة:
--  • العدّاد العام: كل ما زاد عندنا على آخر totalCount استُورد (كان صفراً قبل أول استيراد).
--  • لكل اسم في هذا الأسبوع: ما زاد على ما استُورد له من مفتاحي الأسبوع (ومن أسمائه القديمة إن غيّرها المدير).
--    ما حُسب في أسبوع مضى قبل هذا الإصدار يصل العدّادَ العام وحده.
create or replace function tasbih.fb_backfill()
returns jsonb language plpgsql as $$
declare
  w     date := tasbih.week_of();
  wk    text := tasbih.fb_week_key(tasbih.week_of());
  wk2   text := tasbih.fb_week_key(tasbih.week_of() + 7);
  btot  bigint := (select b.n from tasbih.fb_base b where b.k = 'total');
  r     record;
begin
  if btot is null or exists (select 1 from tasbih.fb_mirror) then   -- لا استيراد بعد، أو أُجري من قبل
    return jsonb_build_object('skipped', true);
  end if;
  for r in
    with b as (
      select split_part(b.k, ':', 1) as kind,
             tasbih.resolve(substr(b.k, char_length(split_part(b.k, ':', 1) || ':' || split_part(b.k, ':', 2) || ':') + 1)) as name,
             sum(b.n)::bigint as n
        from tasbih.fb_base b
       where split_part(b.k, ':', 1) in ('week', 'wman') and split_part(b.k, ':', 2) in (wk, wk2)
       group by 1, 2)
    select x.name, x.n - coalesce(bw.n, 0) as a, x.manual - coalesce(bm.n, 0) as m
      from tasbih.weeks x
      left join b bw on bw.kind = 'week' and bw.name = x.name
      left join b bm on bm.kind = 'wman' and bm.name = x.name
     where x.week = w and x.mosque = 'awf'
  loop
    perform tasbih.fb_queue(w, r.name, greatest(r.a, 0), greatest(least(r.m, r.a), 0));
  end loop;
  insert into tasbih.fb_mirror as f (k, todo)
    values ('total', greatest((select c.n from tasbih.counter c where c.id = 1) - btot, 0))
    on conflict (k) do update set todo = excluded.todo;
  return jsonb_build_object('total', (select m.todo from tasbih.fb_mirror m where m.k = 'total'),
                            'keys', (select count(*) from tasbih.fb_mirror m where m.k <> 'total'));
end $$;

-- الاستيراد من Firebase لمسجد ابن عوف وحده (كما في 0025).
-- الاستيراد اليدوي من ملف Firebase (الإدارة): الأسماء وأجهزتها، ثم الحساب نفسه الذي يجريه السحب الدوري.
-- allTimeTotals وallTimeManualTotals تُقرأ في أول استيراد على قاعدة بلا أي سحب سابق فقط؛ بعده يأتي الإجمالي من فرق الأسبوع.
create or replace function public.admin_tasbih_import(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  first boolean := not exists (select 1 from tasbih.fb_base b where b.k = 'total' or b.k like 'week:%');
  r     record;
  nm    text;
  rn    text;
  d     bigint;
  names_new int := 0;
  all_add bigint := 0;
  res   jsonb;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'ملف غير صالح'; end if;

  -- الأسماء وأجهزتها (المعرّف الخام يُجزّأ هنا فيبقى الاسم لجهازه بعد التحديث)
  for r in select key, value from jsonb_each(coalesce(p_data -> 'nameOwners', '{}'::jsonb)) loop
    nm := tasbih.clean_name(r.key);
    continue when nm is null or char_length(nm) > 30;
    insert into tasbih.names (name, device, last_active)
      values (tasbih.resolve(nm), tasbih.device_hash(r.value ->> 'deviceId'),
              case when (r.value ->> 'lastActive') ~ '^[0-9]{10,13}$' then to_timestamp((r.value ->> 'lastActive')::bigint / 1000.0) end)
      on conflict (mosque, name) do nothing;
    if found then names_new := names_new + 1; end if;
  end loop;

  if first then
    for r in select key, value from jsonb_each(coalesce(p_data -> 'allTimeTotals', '{}'::jsonb)) loop
      nm := tasbih.clean_name(r.key);
      continue when nm is null or char_length(nm) > 30 or jsonb_typeof(r.value) <> 'number';
      d := r.value::text::numeric::bigint - coalesce((select n from tasbih.fb_base where k = 'all:' || nm), 0);
      insert into tasbih.fb_base (k, n) values ('all:' || nm, r.value::text::numeric::bigint)
        on conflict (k) do update set n = excluded.n;
      continue when d <= 0;
      rn := tasbih.resolve(nm);
      insert into tasbih.names (name) values (rn) on conflict (mosque, name) do nothing;
      insert into tasbih.totals as t (name, n) values (rn, d) on conflict (mosque, name) do update set n = t.n + excluded.n;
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
      insert into tasbih.names (name) values (rn) on conflict (mosque, name) do nothing;
      insert into tasbih.totals as t (name, manual) values (rn, d)
        on conflict (mosque, name) do update set manual = least(t.manual + excluded.manual, t.n);
    end loop;
  end if;

  res := tasbih.fb_apply(p_data, first, false);
  if not first then
    all_add := (res ->> 'week_added')::bigint;
    update tasbih.fb_state set pulled = pulled + (res ->> 'total_added')::bigint,
                               capped = capped + (res ->> 'capped')::bigint where id = 1;
  end if;

  -- الأسماء المتشابهة المقبولة من لوحة Firebase
  insert into tasbih.similar_ok (k)
    select key from jsonb_each(coalesce(p_data -> 'similarityExceptions', '{}'::jsonb)) where value = 'true'::jsonb
    on conflict (k) do nothing;

  return jsonb_build_object('ok', true, 'first', first, 'week_key', res ->> 'week_key', 'names_new', names_new,
                            'all_added', all_add, 'week_added', (res ->> 'week_added')::bigint,
                            'total_added', (res ->> 'total_added')::bigint,
                            'total', (select c.n from tasbih.counter c where c.id = 1));
end $$;

-- ───────────────────────── الصلاحيات ─────────────────────────

revoke all on all tables in schema tasbih from public, anon, authenticated;
revoke all on all sequences in schema tasbih from public, anon, authenticated;
revoke execute on all functions in schema tasbih from public, anon, authenticated;

revoke execute on function public.tasbih_sync(text, text, jsonb, boolean, text) from public;
revoke execute on function public.tasbih_claim(text, text, text) from public;
grant execute on function public.tasbih_sync(text, text, jsonb, boolean, text) to anon, authenticated;
grant execute on function public.tasbih_claim(text, text, text) to anon, authenticated;

revoke execute on function public.admin_tasbih_overview(date, text) from public, anon;
revoke execute on function public.admin_tasbih_adjust(text, bigint, boolean, boolean, boolean, text) from public, anon;
revoke execute on function public.admin_tasbih_rename(text, text, text) from public, anon;
revoke execute on function public.admin_tasbih_delete(text, boolean, text) from public, anon;
revoke execute on function public.admin_tasbih_release(text, text) from public, anon;
revoke execute on function public.admin_tasbih_export() from public, anon;
revoke execute on function public.admin_tasbih_import(jsonb) from public, anon;
grant execute on function public.admin_tasbih_overview(date, text) to authenticated;
grant execute on function public.admin_tasbih_adjust(text, bigint, boolean, boolean, boolean, text) to authenticated;
grant execute on function public.admin_tasbih_rename(text, text, text) to authenticated;
grant execute on function public.admin_tasbih_delete(text, boolean, text) to authenticated;
grant execute on function public.admin_tasbih_release(text, text) to authenticated;
grant execute on function public.admin_tasbih_export() to authenticated;
grant execute on function public.admin_tasbih_import(jsonb) to authenticated;

notify pgrst, 'reload schema';
