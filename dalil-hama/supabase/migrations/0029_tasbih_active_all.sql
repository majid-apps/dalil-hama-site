-- 0029: «يسبّح الآن» يشمل كل المساجد (قرار مجيد 11/12). الحقل active يبقى مصفوفة أسماء كما كان (فتعمل النسخ القديمة)،
-- وactive_m مصفوفة [الاسم، اسم المسجد] للنسخ الجديدة. قائمة الأوائل والأسماء لكل مسجد وحده، والعدّاد العام واحد.
-- (الدالة كما في 0028 مع تعديل active)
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
    'active', coalesce((select jsonb_agg(d.name order by d.last_active desc)
                          from (select u.name, u.last_active
                                  from (select distinct on (x.name) x.name, x.last_active from tasbih.names x
                                         where x.last_active > now() - interval '40 seconds'
                                           and not (x.mosque = ms and x.name is not distinct from nm)
                                         order by x.name, x.last_active desc) u
                                 order by u.last_active desc limit 8) d), '[]'::jsonb),
    'active_m', coalesce((select jsonb_agg(jsonb_build_array(a.name, a.mname) order by a.last_active desc)
                          from (select x.name, m.name as mname, x.last_active from tasbih.names x
                                  join tasbih.mosques m on m.id = x.mosque
                                 where x.last_active > now() - interval '40 seconds'
                                   and not (x.mosque = ms and x.name is not distinct from nm)
                                 order by x.last_active desc limit 8) a), '[]'::jsonb),
    'claim', claim,
    'renamed', renamed,
    'done', done,
    'bad', bad);
end $$;
