-- دليل حماة — v1.17.0: Firebase نسخة احتياطية حيّة لمسبحة ابن عوف، بطلب مجيد (5/12):
-- «أريد أن يكتب الجديد عندنا وفي Firebase، ونتركها احتياطية».
--
-- السيرفر وحده يكلّم Firebase (الأمر `dalil-hama-site tasbih-sync` كل 10 دقائق)، والتطبيق لا يتغير:
--  • الدفع: ما يحسبه tasbih_sync يُسجَّل في tasbih.fb_mirror.todo بمفاتيح Firebase نفسها، ثم يُرسَل زيادةً (increment)
--    إلى leaderboard وallTimeTotals وtotalCount (واليدوي إلى weeklyManualAdditions وallTimeManualTotals)، كما كان التطبيق القديم يكتب.
--  • السحب: ما تكتبه النسخ القديمة في Firebase يصل من فرق مفتاحي الأسبوع وtotalCount عن آخر سحب (fb_base)،
--    بعد طرح ما دفعناه نحن (fb_mirror.sent)، فلا يُحسب شيء مرتين. ولأن Firebase مفتوح للكتابة، ما يصل منه لكل اسم
--    محدود بحد الضغطات اليومي (مع اليدوي الأسبوعي)، والعدّاد العام لا يزيد بأكثر مما قُبل للأسماء.
--  • لا مزامنة قبل أول استيراد من الإدارة (هو الذي يحدد الأساس). الاستيراد بعده يمر بالحساب نفسه ولا يرجع بالأساس
--    إن كان الملف أقدم من آخر سحب؛ وallTimeTotals لا تُقرأ إلا في أول استيراد.
-- آمنة للإعادة.

-- ما ينتظر الدفع (todo) وما دُفع ولم يره سحب بعد (sent). المفاتيح بصيغة fb_base:
-- week:<مفتاح الأسبوع>:<الاسم> | wman:<مفتاح الأسبوع>:<الاسم> | total
create table if not exists tasbih.fb_mirror (
  k    text primary key,
  todo bigint not null default 0 check (todo >= 0),
  sent bigint not null default 0 check (sent >= 0),
  at   timestamptz not null default now()
);
-- دفعة أُرسلت ولم يُعرف ردّها بعد (جسم PATCH على جذر Firebase، والمقدار لكل مفتاح)
create table if not exists tasbih.fb_inflight (
  id   bigserial primary key,
  at   timestamptz not null default now(),
  body jsonb not null,
  keys jsonb not null
);
-- حالة المزامنة كما تعرضها الإدارة: pulled ما وصل من النسخ القديمة إلى العدّاد، pushed ما وصل Firebase منا،
-- dropped ما رفضه Firebase نهائياً (قواعده)، capped ما زاد على الحد اليومي فلم يُحسب، وآخر خطأ
create table if not exists tasbih.fb_state (
  id        smallint primary key default 1 check (id = 1),
  pulled_at timestamptz,
  pushed_at timestamptz,
  pulled    bigint not null default 0,
  pushed    bigint not null default 0,
  dropped   bigint not null default 0,
  capped    bigint not null default 0,
  err       text,
  err_at    timestamptz
);
insert into tasbih.fb_state (id) values (1) on conflict (id) do nothing;

-- اسم يصلح مفتاحاً في Firebase وفي قواعده: 1–30 بطول UTF-16 (كما تعدّه القواعد)، بلا . # $ [ ] / ولا محارف تحكم
create or replace function tasbih.fb_key_ok(p text)
returns boolean language sql immutable as $$
  select p is not null and p <> ''
     and char_length(p) + char_length(regexp_replace(p, '[\u0001-￿]', '', 'g')) <= 30
     and p !~ '[.#$\[\]/[:cntrl:]]'
$$;

-- يسجّل ما حُسب هنا ليُدفع إلى Firebase: الأسبوع والإجمالي للاسم (إن صلح مفتاحاً) والعدّاد العام دائماً
create or replace function tasbih.fb_queue(p_week date, p_name text, p_n bigint, p_manual bigint default 0)
returns void language sql as $$
  insert into tasbih.fb_mirror as f (k, todo)
    select x.k, x.a
      from (values ('week:' || tasbih.fb_week_key(p_week) || ':' || p_name, p_n, true),
                   ('wman:' || tasbih.fb_week_key(p_week) || ':' || p_name, p_manual, true),
                   ('total', p_n, false)) x (k, a, named)
     where x.a > 0 and (not x.named or tasbih.fb_key_ok(p_name))
  on conflict (k) do update set todo = f.todo + excluded.todo, at = now()
$$;

-- قيمة جديدة من Firebase لمفتاح: يُرجع ما زاد فيه من غيرنا (الفرق عن آخر سحب ناقص ما دفعناه نحن).
-- p_down = false (الاستيراد من ملف): قيمة أقل من الأساس تعني ملفاً أقدم من آخر سحب، فلا تمسّ شيئاً
create or replace function tasbih.fb_take(p_k text, p_f bigint, p_down boolean default true)
returns bigint language plpgsql as $$
declare
  base bigint;
  s    bigint;
  x    bigint;
begin
  select b.n into base from tasbih.fb_base b where b.k = p_k for update;
  if not p_down and p_f < base then return 0; end if;
  insert into tasbih.fb_base as b (k, n) values (p_k, p_f) on conflict (k) do update set n = excluded.n;
  select m.sent into s from tasbih.fb_mirror m where m.k = p_k for update;
  x := greatest(p_f - coalesce(base, 0), 0) - coalesce(s, 0);   -- نقصانٌ في Firebase (حُذف من لوحته) لا يُطرح من عندنا
  if coalesce(s, 0) > 0 then
    update tasbih.fb_mirror m set sent = greatest(-x, 0), at = now() where m.k = p_k;   -- دفعٌ لم يظهر بعد: يُطرح من التالي
  end if;
  return greatest(x, 0);
end $$;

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
        insert into tasbih.names (name) values (rn) on conflict (name) do nothing;
        if node = 'leaderboard' then
          if not p_first then
            select case when t.taps_day = today then t.taps_today else 0 end into used from tasbih.totals t where t.name = rn;
            if x > day_mx - coalesce(used, 0) then
              capped := capped + x - greatest(day_mx - coalesce(used, 0), 0);
              x := greatest(day_mx - coalesce(used, 0), 0);
              continue when x = 0;
            end if;
            insert into tasbih.totals as t (name, n, taps_day, taps_today) values (rn, x, today, x)
              on conflict (name) do update
                set n = t.n + excluded.n,
                    taps_today = case when t.taps_day = excluded.taps_day then t.taps_today else 0 end + excluded.taps_today,
                    taps_day = excluded.taps_day;
          end if;
          insert into tasbih.weeks as t (week, name, n) values (w, rn, x)
            on conflict (week, name) do update set n = t.n + excluded.n;
          week_add := week_add + x;
        else
          insert into tasbih.weeks as t (week, name) values (w, rn)
            on conflict (week, name) do update set manual = least(t.manual + x, t.n);
          if not p_first then
            insert into tasbih.totals as t (name) values (rn)
              on conflict (name) do update set manual = least(t.manual + x, t.n);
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

-- ردّ Firebase على دفعة: ok تُحسب مرسلة (sent)، drop رفضها نهائياً، retry تعود إلى الانتظار
create or replace function tasbih.fb_settle(p_id bigint, p_result text, p_err text default null)
returns void language plpgsql as $$
declare
  f record;
  e record;
  n bigint := 0;
begin
  delete from tasbih.fb_inflight i where i.id = p_id returning i.* into f;
  if not found then return; end if;
  for e in select key as k, value::text::bigint as a from jsonb_each(f.keys) loop
    if e.k = 'total' then n := n + e.a; end if;
    if p_result = 'ok' then
      insert into tasbih.fb_mirror as m (k, sent) values (e.k, e.a)
        on conflict (k) do update set sent = m.sent + excluded.sent, at = now();
    elsif p_result = 'retry' then
      insert into tasbih.fb_mirror as m (k, todo) values (e.k, e.a)
        on conflict (k) do update set todo = m.todo + excluded.todo, at = now();
    end if;
  end loop;
  if p_result = 'ok' then
    update tasbih.fb_state set pushed_at = now(), pushed = pushed + n where id = 1;
  elsif p_result = 'drop' then
    update tasbih.fb_state set dropped = dropped + n where id = 1;
  end if;
  if p_err is not null then
    update tasbih.fb_state set err = left(p_err, 300), err_at = now() where id = 1;
  end if;
end $$;

-- خطأ في السحب أو الشبكة يسجّله الأمر للإدارة
create or replace function tasbih.fb_note(p_err text)
returns void language sql as $$
  update tasbih.fb_state set err = left(p_err, 300), err_at = now() where id = 1
$$;

-- السحب الدوري (الأمر tasbih-sync): ما كتبته النسخ القديمة منذ آخر سحب
create or replace function tasbih.fb_pull(p_data jsonb)
returns jsonb language plpgsql as $$
declare
  r jsonb;
  i bigint;
begin
  if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'بيانات Firebase غير صالحة'; end if;
  if not exists (select 1 from tasbih.fb_base b where b.k = 'total') then
    return jsonb_build_object('skipped', 'import');   -- لم يُستورد من Firebase بعد: أول استيراد من الإدارة يحدد الأساس
  end if;
  -- دفعات جولة سابقة انقطعت قبل ردّ Firebase تُعدّ واصلة: الأسوأ نقصٌ في الاحتياطي، لا عدٌّ مكرر هنا
  for i in select f.id from tasbih.fb_inflight f order by f.id loop
    perform tasbih.fb_settle(i, 'ok');
  end loop;
  r := tasbih.fb_apply(p_data, false, true);
  update tasbih.fb_state set pulled_at = now(), pulled = pulled + (r ->> 'total_added')::bigint,
                             capped = capped + (r ->> 'capped')::bigint where id = 1;
  return r;
end $$;

-- دفعات هذه الجولة: كل مفتاح بزيادات حتى 99999 (حد قواعد Firebase للكتابة الواحدة)، والعدّاد العام أولاً.
-- لا دفع قبل أول استيراد (يبقى في todo): وإلا حُسب ما دفعناه مرتين حين يقرأ الاستيراد allTimeTotals وtotalCount
create or replace function tasbih.fb_batch(p_max int default 300)
returns table (id bigint, body text) language plpgsql as $$
declare
  r     record;
  a     bigint;
  rest  bigint;
  b     jsonb;
  wk    text;
  nm    text;
  cnt   int := 0;
begin
  if not exists (select 1 from tasbih.fb_base x where x.k = 'total') then return; end if;
  delete from tasbih.fb_mirror m where m.todo = 0 and m.sent = 0 and m.at < now() - interval '1 day';
  delete from tasbih.fb_mirror m where m.todo = 0 and m.at < now() - interval '21 days';   -- أسابيع مضت
  for r in select m.k, m.todo from tasbih.fb_mirror m where m.todo > 0
            order by (m.k = 'total') desc, m.at, m.k for update loop
    exit when cnt >= p_max;
    if r.k <> 'total' then
      wk := split_part(r.k, ':', 2);
      nm := substr(r.k, char_length(split_part(r.k, ':', 1) || ':' || wk || ':') + 1);
      if split_part(r.k, ':', 1) not in ('week', 'wman') or not tasbih.fb_key_ok(nm)
         or wk !~ '^week_[0-9]{1,2}_20[0-9]{2}$' then
        update tasbih.fb_mirror m set todo = 0, at = now() where m.k = r.k;
        continue;
      end if;
    end if;
    rest := r.todo;
    while rest > 0 and cnt < p_max loop
      a := least(rest, 99999);
      b := case when r.k = 'total' then jsonb_build_object('totalCount', jsonb_build_object('.sv', jsonb_build_object('increment', a)))
                when r.k like 'week:%' then jsonb_build_object(
                  'leaderboard/' || wk || '/' || nm, jsonb_build_object('.sv', jsonb_build_object('increment', a)),
                  'allTimeTotals/' || nm, jsonb_build_object('.sv', jsonb_build_object('increment', a)))
                else jsonb_build_object(
                  'weeklyManualAdditions/' || wk || '/' || nm, jsonb_build_object('.sv', jsonb_build_object('increment', a)),
                  'allTimeManualTotals/' || nm, jsonb_build_object('.sv', jsonb_build_object('increment', a))) end;
      insert into tasbih.fb_inflight as f (body, keys) values (b, jsonb_build_object(r.k, a)) returning f.id into id;
      body := b::text;
      rest := rest - a;
      cnt := cnt + 1;
      return next;
    end loop;
    update tasbih.fb_mirror m set todo = rest, at = now() where m.k = r.k;
  end loop;
end $$;

-- tasbih_sync كما في 0024، ومعها تسجيل ما حُسب للدفع إلى Firebase (fb_queue)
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
        if is_m then madd := madd + n; end if;
        done := done || to_jsonb(oid);
      end loop;
      if added > 0 then
        update tasbih.counter c set n = c.n + added where c.id = 1;
        update tasbih.names set last_active = now() where name = nm;
        perform tasbih.fb_queue(w, nm, added, madd);   -- نسخة احتياطية في Firebase (الأمر tasbih-sync)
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

-- كما في 0024، ومعها حالة المزامنة مع Firebase (fb)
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
    'similar_ok', coalesce((select jsonb_agg(k order by k) from tasbih.similar_ok), '[]'::jsonb),
    'fb', (select to_jsonb(s) - 'id' || jsonb_build_object(
             'todo', coalesce((select m.todo from tasbih.fb_mirror m where m.k = 'total'), 0),
             'inflight', (select count(*) from tasbih.fb_inflight),
             'ready', exists (select 1 from tasbih.fb_base b where b.k = 'total'))
             from tasbih.fb_state s where s.id = 1));
end $$;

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
      on conflict (name) do nothing;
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
     where x.week = w
  loop
    perform tasbih.fb_queue(w, r.name, greatest(r.a, 0), greatest(least(r.m, r.a), 0));
  end loop;
  insert into tasbih.fb_mirror as f (k, todo)
    values ('total', greatest((select c.n from tasbih.counter c where c.id = 1) - btot, 0))
    on conflict (k) do update set todo = excluded.todo;
  return jsonb_build_object('total', (select m.todo from tasbih.fb_mirror m where m.k = 'total'),
                            'keys', (select count(*) from tasbih.fb_mirror m where m.k <> 'total'));
end $$;
select tasbih.fb_backfill();

-- الصلاحيات كما في 0024: لا شيء في المخطط للزائر
revoke all on all tables in schema tasbih from public, anon, authenticated;
revoke all on all sequences in schema tasbih from public, anon, authenticated;
revoke execute on all functions in schema tasbih from public, anon, authenticated;
revoke execute on function public.admin_tasbih_import(jsonb) from public, anon;
grant execute on function public.admin_tasbih_import(jsonb) to authenticated;
