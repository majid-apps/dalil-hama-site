-- دليل حماة — v1.53.0: «حسابي للشركات» (/hesab/): دعوة على بطاقات «شركات ومكاتب» (طلب مجيد).
-- البرنامج نفسه خارجي (مستودع hesab، نسخة لكل شركة)، ويربطها أمر السيرفر `hesab link`. الدليل لا يحفظ منه إلا الرابط.
-- الحذف: supabase/drop/hesab.sql.

create schema if not exists hesab;
revoke all on schema hesab from public;

create table if not exists hesab.config (
  one     boolean primary key default true check (one),
  enabled boolean not null default true,            -- مفتاحه في الإدارة «البرامج»
  cats    bigint[] not null default '{36}',         -- شركات ومكاتب
  live    jsonb not null default '{}'::jsonb        -- {رقم البطاقة: رابط نسختها}
);
insert into hesab.config default values on conflict do nothing;

-- صفحة التعريف: اسم المطعم ورقم واتساب إدارة الدليل
create or replace function public.hs_info(p_card bigint default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else jsonb_build_object('ok', true,
    'name', (select l.name from public.listings l where l.id = p_card and l.status = 'approved' and l.category_id = any (c.cats)),
    'wa', coalesce((select s.value->>'whatsapp' from public.settings s where s.key = 'contact' and s.is_public), '')) end
  from hesab.config c
$$;

create or replace function hesab.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_hesab', jsonb_build_object('on', c.enabled, 'path', '/hesab/', 'icon', 'tag', 'cats', to_jsonb(c.cats), 'names', '{}'::jsonb, 'title', 'حسابي للشركات',
      'open', 'بوابة طلبيات الشركة', 'mine', 'حسابي', 'ask', 'برنامج طلبيات وحسابات لشركتك',
      'askNote', 'لصاحب الشركة: الزبون يطلب من جواله، وتُحسب الفواتير والدفعات والأرصدة.',
      'invite', 'في دليل حماة برنامج للشركات: طلبيات الزبائن وفواتيرهم وحساباتهم من الجوال.',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(k, left(md5('hesab:' || k), 22)), '{}'::jsonb) from jsonb_object_keys(c.live) k)
                   else '{}'::jsonb end), true
    from hesab.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function hesab.link(p_card bigint, p_url text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_url !~ '^https://[a-z0-9-]{1,30}\.hesab\.majid\.cfd/$' then return false; end if;
  if not exists (select 1 from public.listings l, hesab.config c where l.id = p_card and l.status = 'approved' and l.category_id = any (c.cats)) then return false; end if;
  perform hesab.unlink(p_url);
  update hesab.config set live = live || jsonb_build_object(p_card::text, p_url);
  perform hesab.publish();
  return true;
end $$;

create or replace function hesab.unlink(p_url text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update hesab.config set live = coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each_text(live) e where e.value <> p_url), '{}'::jsonb);
  perform hesab.publish();
end $$;

-- رابط النسخة لمن فتح الزر
create or replace function public.hs_open(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('ok', true, 'url', e.value, 'name', (select l.name from public.listings l where l.id = e.key::bigint and l.status = 'approved'))
      from jsonb_each_text(c.live) e where left(md5('hesab:' || e.key), 22) = p_key and c.enabled limit 1),
    jsonb_build_object('ok', false, 'error', case when c.enabled then 'gone' else 'off' end))
  from hesab.config c
$$;

create or replace function public.hesab_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'power' then
    update hesab.config set enabled = (p_arg->>'on')::boolean;
    perform hesab.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from hesab.config),
    'live', (select count(*) from hesab.config c, jsonb_object_keys(c.live)), 'card', null, 'asks', '[]'::jsonb);
end $$;

revoke all on function hesab.publish() from public, anon, authenticated;
revoke all on function hesab.link(bigint, text) from public, anon, authenticated;
revoke all on function hesab.unlink(text) from public, anon, authenticated;
revoke all on function public.hesab_admin(text, jsonb) from public, anon;
grant execute on function public.hesab_admin(text, jsonb) to authenticated;
revoke all on function public.hs_open(text) from public;
grant execute on function public.hs_open(text) to anon, authenticated;

revoke all on function public.hs_info(bigint) from public;
grant execute on function public.hs_info(bigint) to anon, authenticated;

select hesab.publish();
notify pgrst, 'reload schema';
