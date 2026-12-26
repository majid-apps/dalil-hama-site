-- دليل حماة — v1.59.0: «لا يُحجز موعد يبدأ خلال نصف ساعة» يسري عبر منتصف الليل أيضاً (المواعيد والتحاليل ودورك).
-- كانت المهلة تُفحص لمواعيد اليوم وحده، فيُحجز في 11:50 ليلاً موعد يبدأ 12:00 (محل دوامه بعد منتصف الليل). التواقيع والصلاحيات كما هي.

create or replace function mawaed.open_at(d mawaed.desks, p_day date)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(s.at order by s.at), '[]'::jsonb) from mawaed.slots(d, p_day) s, mawaed.config c
  where s.free and p_day between mawaed.today() and mawaed.today() + d.ahead - 1 and (p_day - mawaed.today()) * 1440 + s.at >= mawaed.minute() + c.lead_min
$$;

create or replace function tahalil.open_at(d tahalil.desks, p_day date)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(s.at order by s.at), '[]'::jsonb) from tahalil.slots(d, p_day) s, tahalil.config c
  where s.free and p_day between tahalil.today() and tahalil.today() + d.ahead - 1 and (p_day - tahalil.today()) * 1440 + s.at >= tahalil.minute() + c.lead_min
$$;

create or replace function public.dr_book(p_key text, p_day date, p_at int, p_mins int default null, p_who int default null, p_full boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d dorak.desks; code text := dorak.new_token(); n int; b dorak.bookings; h jsonb; v_at int := p_at; v_mins int; v_who int; low int;
begin
  if not (select enabled from dorak.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select x.* into d from dorak.desks x join public.listings l on l.id = x.card_id and l.status = 'approved' where x.card_key = p_key for update of x;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if d.status <> 'live' then return jsonb_build_object('ok', false, 'error', 'not_yet'); end if;
  if d.paused then return jsonb_build_object('ok', false, 'error', 'paused'); end if;
  if p_day is null or p_day not between dorak.today() and dorak.today() + d.ahead - 1 then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if coalesce(p_full, false) then
    h := dorak.hours_of(d, p_day);
    if jsonb_array_length(h) = 0 or not exists (select 1 from jsonb_array_elements(d.services) s where (s->>'a')::boolean) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
    v_at := (h->0->>0)::int; v_mins := (h->-1->>1)::int - v_at;
  else
    -- لا أقصر من أقصر خدمة، فلا يُحجز وقت لا يكفي لشيء
    select least(d.slot_min, min((s->>'m')::int)) into low from jsonb_array_elements(d.services) s;
    v_mins := coalesce(p_mins, d.slot_min);
    if v_at is null or v_mins < coalesce(low, d.slot_min) or v_mins > 1440 or not dorak.fits(d, p_day, v_at, v_mins) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  end if;
  if (p_day - dorak.today()) * 1440 + v_at < dorak.minute() + (select lead_min from dorak.config) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  v_who := dorak.seat(d, p_day, v_at, v_mins, p_who);
  if v_who is null then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if not private.allow('dorak_book', 60, interval '1 day') or not private.allow('dorak_book_' || d.id, 12, interval '1 day') then
    return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from dorak.bookings x where x.desk_id = d.id and (x.day < dorak.today() - 30 or (x.status = 'hold' and x.created_at < now() - interval '1 day'));
  loop
    n := 1000 + floor(random() * 9000)::int;
    exit when not exists (select 1 from dorak.bookings x where x.desk_id = d.id and x.no = n);
  end loop;
  insert into dorak.bookings (desk_id, day, at, mins, who, no, code_hash, status) values (d.id, p_day, v_at, v_mins, v_who, n, dorak.hash(code), 'hold') returning * into b;
  return dorak.mine(b) || jsonb_build_object('code', code);
end $$;

notify pgrst, 'reload schema';
