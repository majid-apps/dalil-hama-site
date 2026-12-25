-- دليل حماة — v1.55.0: «برنامج المدرسة والمعهد» (/madrasa/): دعوة على بطاقات المدارس والمعاهد (طلب مجيد: ربط التكية الهدائية بالمعاهد والمدارس).
-- البرنامج نفسه خارجي (مستودع mnhj-nbwa، ومنه نسخة التكية؛ نسخة لكل مدرسة)، ويربطها madrasa.link. الدليل لا يحفظ منه إلا الرابط.
-- الحذف: supabase/drop/madrasa.sql.

create schema if not exists madrasa;
revoke all on schema madrasa from public;

create table if not exists madrasa.config (
  one     boolean primary key default true check (one),
  enabled boolean not null default true,            -- مفتاحه في الإدارة «البرامج»
  cats    bigint[] not null default '{38}',         -- مدارس وروضات
  names   jsonb not null default '{"39": ["معهد", "أكاديمي", "academy", "مركز"]}',  -- ومن «مدرسون ومعاهد» ما في اسمه إحدى هذه الكلمات (لا المدرّس الخصوصي ولا تعليم القيادة)
  live    jsonb not null default '{}'::jsonb        -- {رقم البطاقة: رابط نسختها}
);
insert into madrasa.config default values on conflict do nothing;

create or replace function madrasa.fits(p_cat bigint, p_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_cat = any (c.cats) or exists (select 1 from jsonb_array_elements_text(coalesce(c.names -> p_cat::text, '[]')) w where position(w in lower(p_name)) > 0)
  from madrasa.config c
$$;

-- صفحة التعريف: اسم المدرسة أو المعهد ورقم واتساب إدارة الدليل
create or replace function public.md_info(p_card bigint default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else jsonb_build_object('ok', true,
    'name', (select l.name from public.listings l where l.id = p_card and l.status = 'approved' and madrasa.fits(l.category_id, l.name)),
    'wa', coalesce((select s.value->>'whatsapp' from public.settings s where s.key = 'contact' and s.is_public), '')) end
  from madrasa.config c
$$;

create or replace function madrasa.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_madrasa', jsonb_build_object('on', c.enabled, 'path', '/madrasa/', 'icon', 'list', 'cats', to_jsonb(c.cats), 'names', c.names, 'title', 'برنامج المدرسة والمعهد',
      'open', 'دخول الطلاب والمعلمين', 'mine', 'مدرستي', 'ask', 'برنامج للحضور والدرجات',
      'askNote', 'لإدارة المدرسة أو المعهد: الحضور والدرجات والجدول، ويراها الطالب من جواله.',
      'invite', 'في دليل حماة برنامج للمدارس والمعاهد: الحضور والدرجات والجداول من الجوال.',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(k, left(md5('madrasa:' || k), 22)), '{}'::jsonb) from jsonb_object_keys(c.live) k)
                   else '{}'::jsonb end), true
    from madrasa.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function madrasa.link(p_card bigint, p_url text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_url !~ '^https://[a-z0-9-]{1,40}(\.madrasa)?\.majid\.cfd/$' then return false; end if;
  if not exists (select 1 from public.listings l where l.id = p_card and l.status = 'approved') then return false; end if;
  perform madrasa.unlink(p_url);
  update madrasa.config set live = live || jsonb_build_object(p_card::text, p_url);
  perform madrasa.publish();
  return true;
end $$;

create or replace function madrasa.unlink(p_url text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update madrasa.config set live = coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each_text(live) e where e.value <> p_url), '{}'::jsonb);
  perform madrasa.publish();
end $$;

-- رابط النسخة لمن فتح الزر
create or replace function public.md_open(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('ok', true, 'url', e.value, 'name', (select l.name from public.listings l where l.id = e.key::bigint and l.status = 'approved'))
      from jsonb_each_text(c.live) e where left(md5('madrasa:' || e.key), 22) = p_key and c.enabled limit 1),
    jsonb_build_object('ok', false, 'error', case when c.enabled then 'gone' else 'off' end))
  from madrasa.config c
$$;

create or replace function public.madrasa_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'power' then
    update madrasa.config set enabled = (p_arg->>'on')::boolean;
    perform madrasa.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from madrasa.config),
    'live', (select count(*) from madrasa.config c, jsonb_object_keys(c.live)), 'card', null, 'asks', '[]'::jsonb);
end $$;

revoke all on function madrasa.fits(bigint, text) from public, anon, authenticated;
revoke all on function madrasa.publish() from public, anon, authenticated;
revoke all on function madrasa.link(bigint, text) from public, anon, authenticated;
revoke all on function madrasa.unlink(text) from public, anon, authenticated;
revoke all on function public.madrasa_admin(text, jsonb) from public, anon;
grant execute on function public.madrasa_admin(text, jsonb) to authenticated;
revoke all on function public.md_open(text) from public;
grant execute on function public.md_open(text) to anon, authenticated;

revoke all on function public.md_info(bigint) from public;
grant execute on function public.md_info(bigint) to anon, authenticated;

select madrasa.publish();
notify pgrst, 'reload schema';
