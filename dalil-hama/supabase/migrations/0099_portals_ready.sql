-- دليل حماة — فحص ما قبل النشر (طلب مجيد 30/12). آمن للإعادة.
-- 1) الإدارة ترى حتى 2000 إعلان في كل بوابة (كانت 200 أو 300، فما زاد لا يُرى ولا يُكشف مكرره في «أضف»).
-- 2) ملاحظة الإعلان حتى 300 حرف في البوابات الأربع: كانت تُقص عند 120 في رفيق الدرب واشحنلي و200 في الوظائف، فيضيع السعر أو الرقم الثاني.
-- 3) إعلانات اليوم الواحد من عنوان إنترنت واحد 100 (كانت 30): مشتركو الجوال في سوريا خلف عناوين مشتركة. الحد لكل رقم جوال باقٍ.

alter table amal.ads  drop constraint if exists ads_note_check, add constraint ads_note_check check (char_length(note) <= 300);
alter table darb.ads  drop constraint if exists ads_note_check, add constraint ads_note_check check (char_length(note) <= 300);
alter table shahn.ads drop constraint if exists ads_note_check, add constraint ads_note_check check (char_length(note) <= 300);

update private.rate_limits set max_hits = 100 where kind in ('amal_post', 'souq_post', 'darb_post', 'shahn_post') and max_hits = 30;
update private.rate_limits set max_hits = 200 where kind = 'souq_pic' and max_hits = 60;

create or replace function public.souq_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p_arg->>'id', '')::bigint; t date := souq.today();
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'power' then
    update souq.config set enabled = (p_arg->>'on')::boolean;
    perform souq.publish();
  elsif p_act = 'ads' then
    return jsonb_build_object('ok', true, 'ads', (select coalesce(jsonb_agg(souq.ad_json(x) || jsonb_build_object('reports', (select count(*) from souq.reports r where r.ad_id = x.id))
        order by (x.status = 'wait') desc, (x.status = 'hidden') desc, x.created_at desc), '[]'::jsonb)
      from (select * from souq.ads where until >= t order by (status in ('wait', 'hidden')) desc, created_at desc limit 2000) x));
  elsif p_act = 'ok' then
    update souq.ads set status = 'live', until = t + 30 where id = v_id and status = 'wait';
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  elsif p_act = 'show' then
    delete from souq.reports where ad_id = v_id;
    update souq.ads set status = 'live' where id = v_id and status = 'hidden';
  elsif p_act = 'drop' then
    delete from souq.ads where id = v_id;
  elsif p_act = 'ban' then
    insert into souq.banned (phone) select phone from souq.ads where id = v_id on conflict do nothing;
    delete from souq.ads where phone in (select phone from souq.ads where id = v_id);
  elsif p_act = 'unban' then
    delete from souq.banned where phone = p_arg->>'phone';
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from souq.config),
    'live', (select count(*) from souq.ads where status = 'live' and until >= t), 'asks', '[]'::jsonb,
    'banned', (select coalesce(jsonb_agg(phone order by at desc), '[]'::jsonb) from souq.banned));
end $$;

create or replace function public.amal_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p_arg->>'id', '')::bigint; t date := amal.today();
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'power' then
    update amal.config set enabled = (p_arg->>'on')::boolean;
    perform amal.publish();
  elsif p_act = 'ads' then
    return jsonb_build_object('ok', true, 'ads', (select coalesce(jsonb_agg(amal.ad_json(x) || jsonb_build_object('reports', (select count(*) from amal.reports r where r.ad_id = x.id))
        order by (x.status = 'wait') desc, (x.status = 'hidden') desc, x.created_at desc), '[]'::jsonb)
      from (select * from amal.ads where until >= t order by (status in ('wait', 'hidden')) desc, created_at desc limit 2000) x));
  elsif p_act = 'ok' then
    update amal.ads set status = 'live', until = t + 30 where id = v_id and status = 'wait';
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  elsif p_act = 'show' then
    delete from amal.reports where ad_id = v_id;
    update amal.ads set status = 'live' where id = v_id and status = 'hidden';
  elsif p_act = 'drop' then
    delete from amal.ads where id = v_id;
  elsif p_act = 'ban' then
    insert into amal.banned (phone) select phone from amal.ads where id = v_id on conflict do nothing;
    delete from amal.ads where phone in (select phone from amal.ads where id = v_id);
  elsif p_act = 'unban' then
    delete from amal.banned where phone = p_arg->>'phone';
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from amal.config),
    'live', (select count(*) from amal.ads where status = 'live' and until >= t), 'asks', '[]'::jsonb,
    'banned', (select coalesce(jsonb_agg(phone order by at desc), '[]'::jsonb) from amal.banned));
end $$;

create or replace function public.darb_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d darb.drivers; v_id bigint := nullif(p_arg->>'id', '')::bigint; yes boolean := coalesce((p_arg->>'ok')::boolean, false); t date := darb.today();
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' and v_id < 0 then
    if yes then update darb.ads set status = 'live', until = t + 90 where id = -v_id and status = 'wait';
    else delete from darb.ads where id = -v_id and status = 'wait'; end if;
    return jsonb_build_object('ok', found, 'error', case when found then null else 'gone' end);
  elsif p_act = 'decide' then
    select * into d from darb.drivers where id = v_id and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if yes then
      if exists (select 1 from darb.drivers where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update darb.drivers set status = 'live' where id = d.id;
    else update darb.drivers set status = 'refused', sent_at = null where id = d.id; end if;
    perform darb.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from darb.drivers where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform darb.publish();
  elsif p_act = 'power' then
    update darb.config set enabled = (p_arg->>'on')::boolean;
    perform darb.publish();
  elsif p_act = 'ads' then
    return jsonb_build_object('ok', true, 'ads', (select coalesce(jsonb_agg(darb.ad_json(x) || jsonb_build_object('reports', (select count(*) from darb.reports r where r.ad_id = x.id))
        order by (x.status = 'hidden') desc, x.created_at desc), '[]'::jsonb)
      from (select * from darb.ads where until >= t order by (status = 'hidden') desc, created_at desc limit 2000) x));
  elsif p_act = 'show' then
    delete from darb.reports where ad_id = v_id;
    update darb.ads set status = 'live' where id = v_id and status = 'hidden';
  elsif p_act = 'drop' then
    delete from darb.ads where id = v_id;
  elsif p_act = 'ban' then
    insert into darb.banned (phone) select phone from darb.ads where id = v_id on conflict do nothing;
    delete from darb.ads where phone in (select phone from darb.ads where id = v_id);
  elsif p_act = 'unban' then
    delete from darb.banned where phone = p_arg->>'phone';
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from darb.config),
    'live', (select count(*) from darb.drivers where status = 'live'),
    'banned', (select coalesce(jsonb_agg(phone order by at desc), '[]'::jsonb) from darb.banned),
    'card', (select jsonb_build_object('text', 'سائق مسجّل، وإعلاناته القائمة ' || (select count(*) from darb.ads a where a.driver_id = x.id and a.until >= t), 'at', x.updated_at)
      from darb.drivers x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(q.j order by q.at), '[]'::jsonb) from (
        select x.sent_at as at, jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
          'text', 'يطلب التسجيل سائقاً', 'taken', exists (select 1 from darb.drivers o where o.card_id = l.id and o.status = 'live')) as j
        from darb.drivers x join public.listings l on l.id = x.card_id where x.status = 'sent'
        union all
        select a.created_at, jsonb_build_object('id', -a.id, 'phone', a.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', a.created_at, 'key', x.card_key,
          'text', 'إعلان توصيل مدارس من ' || a.from_a || ' إلى ' || a.to_a || case when a.note <> '' then ' («' || a.note || '»)' else '' end, 'taken', false)
        from darb.ads a join darb.drivers x on x.id = a.driver_id join public.listings l on l.id = x.card_id where a.status = 'wait') q));
end $$;

create or replace function public.shahn_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d shahn.drivers; v_id bigint := nullif(p_arg->>'id', '')::bigint; yes boolean := coalesce((p_arg->>'ok')::boolean, false); t date := shahn.today();
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'decide' then
    select * into d from shahn.drivers where id = v_id and card_id = (p_arg->>'card')::bigint and status = 'sent' for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
    if yes then
      if exists (select 1 from shahn.drivers where card_id = d.card_id and status = 'live') then return jsonb_build_object('ok', false, 'error', 'taken'); end if;
      update shahn.drivers set status = 'live' where id = d.id;
    else update shahn.drivers set status = 'refused', sent_at = null where id = d.id; end if;
    perform shahn.publish();
    return jsonb_build_object('ok', true);
  elsif p_act = 'off' then
    delete from shahn.drivers where card_id = (p_arg->>'card')::bigint and status = 'live';
    perform shahn.publish();
  elsif p_act = 'power' then
    update shahn.config set enabled = (p_arg->>'on')::boolean;
    perform shahn.publish();
  elsif p_act = 'ads' then
    return jsonb_build_object('ok', true, 'ads', (select coalesce(jsonb_agg(shahn.ad_json(x) || jsonb_build_object('reports', (select count(*) from shahn.reports r where r.ad_id = x.id))
        order by (x.status = 'hidden') desc, x.created_at desc), '[]'::jsonb)
      from (select * from shahn.ads where until >= t order by (status = 'hidden') desc, created_at desc limit 2000) x));
  elsif p_act = 'show' then
    delete from shahn.reports where ad_id = v_id;
    update shahn.ads set status = 'live' where id = v_id and status = 'hidden';
  elsif p_act = 'drop' then
    delete from shahn.ads where id = v_id;
  elsif p_act = 'ban' then
    insert into shahn.banned (phone) select phone from shahn.ads where id = v_id on conflict do nothing;
    delete from shahn.ads where phone in (select phone from shahn.ads where id = v_id);
  elsif p_act = 'unban' then
    delete from shahn.banned where phone = p_arg->>'phone';
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from shahn.config),
    'live', (select count(*) from shahn.drivers where status = 'live'),
    'banned', (select coalesce(jsonb_agg(phone order by at desc), '[]'::jsonb) from shahn.banned),
    'card', (select jsonb_build_object('text', 'سائق مسجّل، وإعلاناته القائمة ' || (select count(*) from shahn.ads a where a.driver_id = x.id and a.until >= t), 'at', x.updated_at)
      from shahn.drivers x where x.status = 'live' and x.card_id = nullif(p_arg->>'card', '')::bigint),
    'asks', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'phone', x.phone, 'card', l.id, 'card_name', l.name, 'card_phones', to_jsonb(l.phones), 'at', x.sent_at, 'key', x.card_key,
        'text', 'يطلب التسجيل صاحبَ سيارة شحن', 'taken', exists (select 1 from shahn.drivers o where o.card_id = l.id and o.status = 'live')) order by x.sent_at, x.id), '[]'::jsonb)
      from shahn.drivers x join public.listings l on l.id = x.card_id where x.status = 'sent'));
end $$;

create or replace function public.amal_add(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  begin
    insert into amal.ads (token_hash, kind, job, title, area, note, name, phone, status, until)
    values (encode(extensions.gen_random_bytes(32), 'hex'), p->>'kind', coalesce(nullif(p->>'job', ''), 'job'), trim(p->>'title'),
      coalesce(nullif(trim(p->>'area'), ''), 'حماة المدينة'), left(trim(coalesce(p->>'note', '')), 300), '', p->>'phone', 'live', amal.today() + 30)
    returning id into v_id;
  exception when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.darb_add(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint; t date := darb.today();
  v_from text := coalesce(nullif(trim(p->>'from'), ''), 'حماة المدينة'); v_to text := coalesce(nullif(trim(p->>'to'), ''), 'حماة المدينة');
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  begin
    insert into darb.ads (token_hash, kind, from_a, to_a, outer_trip, day, at, flex, daily, note, phone, status, until)
    values (encode(extensions.gen_random_bytes(32), 'hex'), p->>'kind', v_from, v_to, darb.outside(v_from) or darb.outside(v_to), t, 720, 1440, true,
      left(trim(coalesce(p->>'note', '')), 300), p->>'phone', 'live', t + 30)
    returning id into v_id;
  exception when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

create or replace function public.shahn_add(p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id bigint; t date := shahn.today();
  v_from text := coalesce(nullif(trim(p->>'from'), ''), 'حماة المدينة'); v_to text := coalesce(nullif(trim(p->>'to'), ''), 'حماة المدينة');
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  begin
    insert into shahn.ads (token_hash, kind, from_a, to_a, outer_trip, day, at, flex, daily, note, phone, status, until)
    values (encode(extensions.gen_random_bytes(32), 'hex'), p->>'kind', v_from, v_to, shahn.outside(v_from) or shahn.outside(v_to), t, 720, 1440, true,
      left(trim(coalesce(p->>'note', '')), 300), p->>'phone', 'live', t + 30)
    returning id into v_id;
  exception when check_violation or not_null_violation then return jsonb_build_object('ok', false, 'error', 'bad');
  end;
  return jsonb_build_object('ok', true, 'id', v_id);
end $$;

notify pgrst, 'reload schema';
