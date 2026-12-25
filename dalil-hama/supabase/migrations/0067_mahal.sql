-- دليل حماة — v1.54.0: «دفتر محل الكهرباء» (/mahal/): دعوة على بطاقات «كهرباء وطاقة شمسية» (طلب مجيد).
-- البرنامج نفسه خارجي (مستودع kahraba-mahal، وبيانات كل محل على جواله). الدليل لا يحفظ منه شيئاً.
-- الحذف: supabase/drop/mahal.sql.

create schema if not exists mahal;
revoke all on schema mahal from public;

create table if not exists mahal.config (
  one     boolean primary key default true check (one),
  enabled boolean not null default true,            -- مفتاحه في الإدارة «البرامج»
  cats    bigint[] not null default '{105}'          -- كهرباء وطاقة شمسية
);
insert into mahal.config default values on conflict do nothing;

-- صفحة التعريف: اسم المحل ورقم واتساب إدارة الدليل
create or replace function public.mh_info(p_card bigint default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else jsonb_build_object('ok', true,
    'name', (select l.name from public.listings l where l.id = p_card and l.status = 'approved' and l.category_id = any (c.cats)),
    'wa', coalesce((select s.value->>'whatsapp' from public.settings s where s.key = 'contact' and s.is_public), '')) end
  from mahal.config c
$$;

create or replace function mahal.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_mahal', jsonb_build_object('on', c.enabled, 'path', '/mahal/', 'icon', 'tag', 'cats', to_jsonb(c.cats), 'names', '{}'::jsonb, 'title', 'دفتر محل الكهرباء',
      'open', 'دفتر محل الكهرباء', 'mine', 'محلي', 'ask', 'برنامج لمحل الكهرباء',
      'askNote', 'لصاحب المحل: بيع ومخزون وحسابات، ورابط يطلب منه زبائنك المواد.',
      'invite', 'في دليل حماة برنامج لمحلات الكهرباء: البيع والمخزون والحسابات وطلبات الزبائن من الجوال.',
      'opens', '{}'::jsonb, 'keys', '{}'::jsonb), true
    from mahal.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function public.mahal_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'power' then
    update mahal.config set enabled = (p_arg->>'on')::boolean;
    perform mahal.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from mahal.config), 'live', 0, 'card', null, 'asks', '[]'::jsonb);
end $$;

revoke all on function mahal.publish() from public, anon, authenticated;
revoke all on function public.mahal_admin(text, jsonb) from public, anon;
grant execute on function public.mahal_admin(text, jsonb) to authenticated;
revoke all on function public.mh_info(bigint) from public;
grant execute on function public.mh_info(bigint) to anon, authenticated;

select mahal.publish();
notify pgrst, 'reload schema';
