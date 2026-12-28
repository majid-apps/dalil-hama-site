-- دليل حماة — «رفيق الدرب»: «الأقرب إليّ» بدائرة حتى 5 كم (طلب مجيد 28/12). آمن للإعادة.
-- الموقع اختياري، ومقرّب إلى نحو 300 م، ولا يخرج من القاعدة: تُرسل المسافة وحدها. rad: «أقبل من هو ضمن» بالأمتار.

alter table darb.ads add column if not exists lat float8 check (lat between 32 and 38);
alter table darb.ads add column if not exists lng float8 check (lng between 35 and 43);
alter table darb.ads add column if not exists rad int check (rad in (500, 1000, 2000, 5000));

-- المسافة بالأمتار مقرّبة إلى مئة، أو null إن غاب أحد الموقعين
create or replace function darb.dist(a float8, b float8, c float8, d float8)
returns int language sql immutable as $$
  select (round(2 * 6371000 * asin(least(1, sqrt(power(sin(radians(c - a) / 2), 2) + cos(radians(a)) * cos(radians(c)) * power(sin(radians(d - b) / 2), 2)))) / 100) * 100)::int
$$;
revoke all on function darb.dist(float8, float8, float8, float8) from public, anon, authenticated;

drop function if exists public.rf_view();
create or replace function public.rf_view(p_lat float8 default null, p_lng float8 default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := darb.today(); m int := extract(hour from now() at time zone 'Asia/Damascus')::int * 60 + extract(minute from now() at time zone 'Asia/Damascus')::int;
begin
  if not private.allow('darb', 3000, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  if not (select enabled from darb.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if random() < 0.02 then delete from darb.ads where until < t - 7; end if;
  return jsonb_build_object('ok', true, 'today', t,
    'areas', (select coalesce(jsonb_agg(jsonb_build_object('n', name, 'r', rural) order by rural, sort, name), '[]'::jsonb) from public.areas),
    'ads', (select coalesce(jsonb_agg(darb.ad_json(x) || jsonb_build_object('dist', darb.dist(p_lat, p_lng, x.lat, x.lng), 'rad', x.rad) order by x.day, x.at, x.id), '[]'::jsonb) from (
       select * from darb.ads a where a.status = 'live' and a.until >= t
         -- رحلة اليوم التي مضى وقتها لا تظهر، والمتكررة وإعلان المدرسة يبقيان
         and (a.daily or a.day > t or least(a.at + a.flex, 1439) >= m)
       order by a.created_at desc limit 500) x));
end $$;

create or replace function public.rf_post(p jsonb, p_driver text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t date := darb.today(); d darb.drivers; a darb.ads; tok text := darb.new_token(); err text := '';
  v_kind text := p->>'kind'; v_from text := p->>'from'; v_to text := p->>'to'; v_phone text := coalesce(p->>'phone', ''); v_day date; v_daily boolean;
  v_lat float8; v_lng float8; v_rad int;
begin
  if not (select enabled from darb.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  if v_phone !~ '^09[0-9]{8}$' then return jsonb_build_object('ok', false, 'error', 'mobile'); end if;
  if v_kind is null or v_kind not in ('offer', 'want', 'school') or v_from is null or v_to is null or not darb.place(v_from) or not darb.place(v_to)
     or (v_from = v_to and darb.outside(v_from)) then return jsonb_build_object('ok', false, 'error', 'place'); end if;
  if (p->>'adult') is distinct from 'true' then return jsonb_build_object('ok', false, 'error', 'adult'); end if;
  if p_driver is not null then select * into d from darb.drivers where token_hash = darb.hash(p_driver) and status = 'live'; end if;
  if v_kind = 'school' and (d.id is null or darb.outside(v_from) or darb.outside(v_to)) then return jsonb_build_object('ok', false, 'error', 'school'); end if;
  if exists (select 1 from darb.banned b where b.phone = v_phone) then return jsonb_build_object('ok', false, 'error', 'banned'); end if;
  begin
    -- الموقع اختياري، ويُحفظ مقرّباً (نحو 300 م) فلا يدل على بيت
    v_lat := round((p->>'lat')::numeric / 0.003) * 0.003; v_lng := round((p->>'lng')::numeric / 0.003) * 0.003;
    if v_lat is null or v_lng is null then v_lat := null; v_lng := null; else v_rad := coalesce((p->>'rad')::int, 1000); end if;
    v_day := case when v_kind = 'school' then t else (p->>'day')::date end;
    v_daily := v_kind = 'school' or coalesce((p->>'daily')::boolean, false);
    if v_day is null or v_day < t or v_day > t + 60 then return jsonb_build_object('ok', false, 'error', 'day'); end if;
    if not v_daily and v_day = t and least((p->>'at')::int + (p->>'flex')::int, 1439) < extract(epoch from (now() at time zone 'Asia/Damascus')::time)::int / 60
      then return jsonb_build_object('ok', false, 'error', 'past'); end if;
    if not private.allow('darb_post', 30, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
    perform pg_advisory_xact_lock(hashtext('darb:' || v_phone));
    if (select count(*) from darb.ads x where x.phone = v_phone and x.until >= t and x.status in ('live', 'wait')) >= (case when d.id is null then 3 else 10 end)
       then return jsonb_build_object('ok', false, 'error', 'many'); end if;
    if (select count(*) from darb.ads where until >= t) >= (select max_ads from darb.config) then return jsonb_build_object('ok', false, 'error', 'closed'); end if;
    insert into darb.ads (token_hash, driver_id, kind, from_a, to_a, outer_trip, day, at, flex, daily, seats, bags, gender, age, only_for, fare, note, phone, status, until, lat, lng, rad)
    values (darb.hash(tok), d.id, v_kind, v_from, v_to, darb.outside(v_from) or darb.outside(v_to), v_day, (p->>'at')::int, (p->>'flex')::int, v_daily,
      coalesce((p->>'seats')::int, 1), coalesce((p->>'bags')::boolean, false), coalesce(p->>'gender', ''), coalesce(p->>'age', ''), coalesce(p->>'only', ''),
      nullif(p->>'fare', '')::int, trim(regexp_replace(coalesce(p->>'note', ''), '\s+', ' ', 'g')), v_phone,
      case when v_kind = 'school' then 'wait' else 'live' end,
      case when v_kind = 'school' then t + 90 when v_daily then v_day + 30 else v_day end, v_lat, v_lng, v_rad)
    returning * into a;
  exception when check_violation or not_null_violation or invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true, 'id', a.id, 'token', tok, 'status', a.status);
end $$;

revoke all on function public.rf_view(float8, float8) from public;
grant execute on function public.rf_view(float8, float8) to anon, authenticated;
revoke all on function public.rf_post(jsonb, text) from public;
grant execute on function public.rf_post(jsonb, text) to anon, authenticated;
notify pgrst, 'reload schema';
