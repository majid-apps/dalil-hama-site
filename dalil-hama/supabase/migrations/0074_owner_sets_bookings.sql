-- دليل حماة — v1.59.0: عدد الحجوزات يحدده صاحب العمل وحده (قول مجيد 26/12): دوامه ومدة الموعد وكم شخصاً في الوقت نفسه.
-- يُزال حدّ الدليل لكل محل (8 للعيادة، و12 للمخبر ولـ«دورك»، و40 في «احجز يومك» في اليوم من عنوان إنترنت واحد): مشتركو الجوال خلف عنوان مشترك،
-- فكان يُرفض زبائن ومواعيد صاحب العمل خالية. ويبقى سقف عام بعيد (2000 في اليوم لكل عنوان) يمنع إغراق الخادم آلياً فقط.
-- التواقيع والصلاحيات كما هي.

create or replace function public.bk_book(p_key text, p_day date, p_at int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d mawaed.desks; code text := mawaed.new_token(); n int; b mawaed.bookings;
begin
  if not (select enabled from mawaed.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select x.* into d from mawaed.desks x join public.listings l on l.id = x.card_id and l.status = 'approved' where x.card_key = p_key for update of x;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if d.status <> 'live' then return jsonb_build_object('ok', false, 'error', 'not_yet'); end if;
  if d.paused then return jsonb_build_object('ok', false, 'error', 'paused'); end if;
  if p_at is null or p_day is null or not mawaed.open_at(d, p_day) @> to_jsonb(p_at) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if not private.allow('mawaed_book', 2000, interval '1 day') then
    return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from mawaed.bookings x where x.desk_id = d.id and (x.day < mawaed.today() - 30 or (x.status = 'hold' and x.created_at < now() - interval '1 day'));
  loop
    n := 1000 + floor(random() * 9000)::int;
    exit when not exists (select 1 from mawaed.bookings x where x.desk_id = d.id and x.no = n);
  end loop;
  insert into mawaed.bookings (desk_id, day, at, mins, no, code_hash, status) values (d.id, p_day, p_at, d.slot_min, n, mawaed.hash(code), 'hold') returning * into b;
  return jsonb_build_object('ok', true, 'code', code, 'no', b.no, 'd', b.day, 'at', b.at);
end $$;

create or replace function public.lb_book(p_key text, p_day date, p_at int)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d tahalil.desks; code text := tahalil.new_token(); n int; b tahalil.bookings;
begin
  if not (select enabled from tahalil.config) then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select x.* into d from tahalil.desks x join public.listings l on l.id = x.card_id and l.status = 'approved' where x.card_key = p_key for update of x;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if d.status <> 'live' then return jsonb_build_object('ok', false, 'error', 'not_yet'); end if;
  if d.paused then return jsonb_build_object('ok', false, 'error', 'paused'); end if;
  if p_at is null or p_day is null or not tahalil.open_at(d, p_day) @> to_jsonb(p_at) then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if not private.allow('tahalil_book', 2000, interval '1 day') then
    return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from tahalil.bookings x where x.desk_id = d.id and (x.day < tahalil.today() - 30 or (x.status = 'hold' and x.created_at < now() - interval '1 day'));
  loop
    n := 1000 + floor(random() * 9000)::int;
    exit when not exists (select 1 from tahalil.bookings x where x.desk_id = d.id and x.no = n);
  end loop;
  insert into tahalil.bookings (desk_id, day, at, mins, no, code_hash, status) values (d.id, p_day, p_at, d.slot_min, n, tahalil.hash(code), 'hold') returning * into b;
  return jsonb_build_object('ok', true, 'code', code, 'no', b.no, 'd', b.day, 'at', b.at);
end $$;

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
  if not private.allow('dorak_book', 2000, interval '1 day') then
    return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from dorak.bookings x where x.desk_id = d.id and (x.day < dorak.today() - 30 or (x.status = 'hold' and x.created_at < now() - interval '1 day'));
  loop
    n := 1000 + floor(random() * 9000)::int;
    exit when not exists (select 1 from dorak.bookings x where x.desk_id = d.id and x.no = n);
  end loop;
  insert into dorak.bookings (desk_id, day, at, mins, who, no, code_hash, status) values (d.id, p_day, v_at, v_mins, v_who, n, dorak.hash(code), 'hold') returning * into b;
  return dorak.mine(b) || jsonb_build_object('code', code);
end $$;

create or replace function public.hj_book(p_key text, p_unit int, p_day date, p_till date default null, p_a int default null, p_b int default null, p_qty int default 1)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d hajz.desks; c hajz.config; code text := hajz.new_token(); r int[]; b hajz.bookings;
begin
  select * into c from hajz.config;
  if not c.enabled then return jsonb_build_object('ok', false, 'error', 'off'); end if;
  select x.* into d from hajz.desks x join public.listings l on l.id = x.card_id and l.status = 'approved' where x.card_key = p_key for update of x;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if d.status <> 'live' or not hajz.ready(d) then return jsonb_build_object('ok', false, 'error', 'not_yet'); end if;
  if d.paused then return jsonb_build_object('ok', false, 'error', 'paused'); end if;
  r := hajz.span(d, p_day, p_till, p_a, p_b);
  if r is null or p_qty is null or p_qty not between 1 and 200 or (not hajz.nights(d.kind) and r[1] < hajz.abs(hajz.today()) + hajz.minute() + c.lead_min) or hajz.free(d, p_unit, r[1], r[2]) < p_qty then
    return jsonb_build_object('ok', false, 'error', 'taken'); end if;
  if not private.allow('hajz_book', 2000, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  delete from hajz.bookings x where x.desk_id = d.id and (x.e < hajz.abs(hajz.today() - 30) or (x.status = 'hold' and x.at < now() - interval '1 day'));
  insert into hajz.bookings (desk_id, unit, s, e, part, qty, no, code_hash, status) values (d.id, p_unit, r[1], r[2],
    coalesce((select x->>'n' from jsonb_array_elements(d.parts) x where not hajz.nights(d.kind) and (x->>'a')::int = p_a and (x->>'b')::int = p_b), ''), p_qty, hajz.new_no(d.id), hajz.hash(code), 'hold') returning * into b;
  return hajz.mine(b) || jsonb_build_object('code', code);
end $$;

insert into private.rate_limits (kind, max_hits) values ('mawaed_book', 2000), ('tahalil_book', 2000), ('dorak_book', 2000), ('hajz_book', 2000)
  on conflict (kind) do update set max_hits = greatest(private.rate_limits.max_hits, excluded.max_hits);

notify pgrst, 'reload schema';
