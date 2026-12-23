-- دليل حماة — v1.27.14: إصلاحات الفحص الشامل (23/12/2026)
-- 1) sync: طلب بتاريخ قديم (أكثر من 8 أيام) يعيد الدليل كله تقريباً، فيُعدّ مزامنة كاملة ويخضع لحدّها. المتصفح يطلب نسخة كاملة كل 7 أيام على الأكثر.
-- 2) owner_edit: تبديل الرقم يبدّل رقم واتساب معه ويحفظ ترتيب الأرقام.
-- 3) flag_phone: سقف الإيقاف اليومي لكل مصدر، لا سقف واحد يستهلكه زائر.
-- 4) lj_info: فتح رابط التسجيل حتى 600 في الساعة (أهل الحي يخرجون غالباً من عنوان إنترنت واحد؛ سرّ الرابط 72 بتاً عشوائياً).
-- كلها create or replace بالتواقيع والصلاحيات نفسها: آمنة للإعادة.

create or replace function public.sync(since timestamptz default null)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
begin
  if (since is null or since < now() - interval '8 days') and not private.allow('sync_full', 30, interval '1 hour') then
    raise exception 'rate' using errcode = 'P0001';
  end if;
  return private.sync_impl(since);
end $$;

create or replace function public.owner_edit(p_token text, p_name text default null, p_address text default null,
                                             p_description text default null, p_phone text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  k public.owner_links;
  l record;
  th text := private.tok_hash(p_token);
  v_name text := nullif(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), '');
  v_addr text := nullif(btrim(p_address), '');
  v_desc text := nullif(btrim(p_description), '');
  v_phone text := public.normalize_phone(p_phone);
  v_note text := '';
begin
  if not private.allow('owner', 120, interval '1 hour') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select * into k from public.owner_links where token = th for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if k.action = 'reject' then return jsonb_build_object('ok', false, 'error', 'removed'); end if;
  if k.expires_at < now() then return jsonb_build_object('ok', false, 'error', 'expired'); end if;
  select * into l from public.listings where id = k.listing_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if not (k.phone = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'phone_gone'); end if;
  if v_name is not null and (char_length(v_name) < 2 or char_length(v_name) > 160) then return jsonb_build_object('ok', false, 'error', 'name'); end if;
  -- حدّ العنوان 400 كما في الجدول والإدارة (كان 300 هنا فيُرفض ما تقبله الإدارة)
  if v_addr is not null and char_length(v_addr) > 400 then return jsonb_build_object('ok', false, 'error', 'address'); end if;
  if v_desc is not null and char_length(v_desc) > 600 then return jsonb_build_object('ok', false, 'error', 'description'); end if;
  if p_phone is not null and btrim(p_phone) <> '' then
    if length(regexp_replace(coalesce(v_phone, ''), '\D', '', 'g')) < 7 then return jsonb_build_object('ok', false, 'error', 'phone'); end if;
    if exists (select 1 from public.excluded_phones where phone = v_phone) then return jsonb_build_object('ok', false, 'error', 'phone_excluded'); end if;
    if v_phone <> k.phone then
      -- الترتيب يبقى كما هو (الرقم الأول هو الظاهر أولاً)، ورقم واتساب يتبدّل معه إن كان هو الرقم القديم نفسه
      update public.listings
         set phones = array(select q from (
               select case when p = k.phone then v_phone else p end as q, min(n) as n
                 from unnest(phones) with ordinality u(p, n) group by 1) z order by n),
             whatsapp = case when public.normalize_phone(whatsapp) = k.phone then v_phone else whatsapp end
       where id = l.id;
      update public.owner_links set phone = v_phone where token = th;
      v_note := v_note || ' الرقم: ' || k.phone || ' ← ' || v_phone || '.';
    end if;
  else
    v_phone := k.phone;
  end if;
  update public.listings
     set name = coalesce(v_name, name),
         address = case when p_address is null then address else v_addr end,
         description = case when p_description is null then description else v_desc end,
         admin_note = btrim(coalesce(admin_note, '') || E'\n✏️ عدّل صاحب الرقم بطاقته من رابطه ' || current_date || v_note, E'\n')
   where id = l.id;
  return jsonb_build_object('ok', true, 'phone', v_phone);
end $$;

create or replace function public.flag_phone(p_listing bigint, p_phone text, p_sender boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  n text := public.normalize_phone(p_phone);
  l record;
  v_cfg jsonb;
  v_hold boolean;
  v_sender boolean := coalesce(p_sender, false);
  v_src text := private.src_key();
begin
  if n is null or n = '' then return jsonb_build_object('ok', false, 'error', 'phone'); end if;
  if not private.allow('flag', 6, interval '1 day') then return jsonb_build_object('ok', false, 'error', 'rate'); end if;
  select id, name, phones, status into l from public.listings where id = p_listing for update;
  if not found or l.status <> 'approved' then return jsonb_build_object('ok', false, 'error', 'gone'); end if;
  if not (n = any(l.phones)) then return jsonb_build_object('ok', false, 'error', 'phone_gone'); end if;
  -- المكرر: المصدر نفسه له بلاغ «الرقم خطأ» مفتوح على الرقم نفسه (لا بلاغ ثانياً منه)، أو بلغ الرقم 10 بلاغات مفتوحة
  -- من غير جهاز المرسل (سقف للإغراق). مصدر مختلف (صاحب الرقم مثلاً) لا يُمنع بسبب بلاغات غيره.
  if exists (select 1 from public.reports where phone = n and status = 'open' and kind = 'wrong_number' and src = v_src)
     or (select count(*) from public.reports where phone = n and status = 'open' and kind = 'wrong_number' and not by_sender) >= 10 then
    return jsonb_build_object('ok', true, 'dup', true);
  end if;
  select value into v_cfg from public.settings where key = 'flag';
  -- الإخفاء التام (ولو كان الرقم الوحيد) إلا: طلب من جهاز المرسل، أو رقم أُكّد خلال 30 يوماً، أو إيقاف من الإعدادات، أو تجاوز سقف المصدر أو السقف العام
  v_hold := coalesce((v_cfg ->> 'hold')::boolean, true)
        and not v_sender
        and not exists (select 1 from private.phone_ok where phone = n and at > now() - interval '30 days')
        -- سقف لكل مصدر وحده (3 إيقافات في اليوم): كان السقف العام 20 يستهلكه زائر واحد فتتوقف الميزة على أصحاب الأرقام الآخرين
        and (select count(*) from public.reports where src = v_src and held and kind = 'wrong_number' and created_at > now() - interval '1 day') < 3
        and (select count(*) from public.held_phones where created_at > now() - interval '1 day') < 100;
  insert into public.reports (listing_id, listing_name, kind, details, phone, held, by_sender, src)
  values (l.id, l.name, 'wrong_number',
          '⛔ طلب حذف الرقم ' || n || ' (من رابط رسالة واتساب)'
            || case when v_sender then E'\n⚠️ جاء الطلب من الجهاز الذي أُرسلت منه رسالة التوثيق (المرسل، لا صاحب الرقم) فلم يُخفَ الرقم' else '' end
            || case when v_hold then E'\n⏸ أُخفي الرقم عن الزوار أسبوعاً بانتظار تأكيدك' else '' end,
          n, v_hold, v_sender, v_src);
  insert into public.daily_stats (kind, count) values ('report', 1)
    on conflict (day, kind) do update set count = daily_stats.count + 1;
  if v_hold then
    insert into public.held_phones (phone, listing_id) values (n, l.id)
      on conflict (phone) do update set created_at = now(), listing_id = excluded.listing_id;
    -- تحديث البطاقة يرفع updated_at فتصل المزامنة التفاضلية بإخفاء الرقم (أو البطاقة إن كان رقمها الوحيد)
    update public.listings
       set admin_note = btrim(coalesce(admin_note, '') || E'\n⏸ أُخفي رقم أسبوعاً بطلب «الرقم خطأ» ' || current_date, E'\n')
     where id = l.id;
  end if;
  return jsonb_build_object('ok', true, 'held', v_hold);
end $$;

insert into private.rate_limits (kind, max_hits) values ('lajna_key', 600) on conflict (kind) do nothing;

notify pgrst, 'reload schema';
