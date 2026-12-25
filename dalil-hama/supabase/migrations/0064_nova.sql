-- دليل حماة — v1.51.0: «نوفا للمطاعم» (/nova/): دعوة على بطاقات «مطاعم مع خدمة» وحدها (طلب مجيد).
-- البرنامج نفسه خارجي (مستودع nova-restaurant-os، نسخة لكل مطعم). هنا صفحة تعريف وطلب على واتساب، بلا حساب ولا بيانات زبائن.
-- الحذف: supabase/drop/nova.sql.

create schema if not exists nova;
revoke all on schema nova from public;

create table if not exists nova.config (
  one     boolean primary key default true check (one),
  enabled boolean not null default true,            -- مفتاحه في الإدارة «البرامج»
  cats    bigint[] not null default '{7}'           -- مطاعم مع خدمة
);
insert into nova.config default values on conflict do nothing;

create or replace function nova.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_nova', jsonb_build_object('on', c.enabled, 'path', '/nova/', 'icon', 'tag', 'cats', to_jsonb(c.cats), 'names', '{}'::jsonb, 'title', 'نوفا للمطاعم',
      'open', 'برنامج المطعم', 'mine', 'برنامج مطعمي', 'ask', 'برنامج لطاولاتك وكرسوناتك',
      'askNote', 'لصاحب المطعم: الكرسون يأخذ الطلب من جواله، فيصل المطبخ فوراً، وتُحسب فاتورة الطاولة.',
      'invite', 'في دليل حماة برنامج لمطاعم الصالة: طلبات الطاولات من جوال الكرسون إلى المطبخ والمحاسب.',
      'opens', '{}'::jsonb, 'keys', '{}'::jsonb), true
    from nova.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

-- صفحة التعريف: اسم المطعم ورقم واتساب إدارة الدليل
create or replace function public.nv_info(p_card bigint default null)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not c.enabled then jsonb_build_object('ok', false, 'error', 'off') else jsonb_build_object('ok', true,
    'name', (select l.name from public.listings l where l.id = p_card and l.status = 'approved' and l.category_id = any (c.cats)),
    'wa', coalesce((select s.value->>'whatsapp' from public.settings s where s.key = 'contact' and s.is_public), '')) end
  from nova.config c
$$;

create or replace function public.nova_admin(p_act text, p_arg jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_act = 'power' then
    update nova.config set enabled = (p_arg->>'on')::boolean;
    perform nova.publish();
  end if;
  return jsonb_build_object('ok', true, 'on', (select enabled from nova.config), 'live', 0, 'card', null, 'asks', '[]'::jsonb);
end $$;

revoke all on function nova.publish() from public, anon, authenticated;
revoke all on function public.nv_info(bigint) from public;
grant execute on function public.nv_info(bigint) to anon, authenticated;
revoke all on function public.nova_admin(text, jsonb) from public, anon;
grant execute on function public.nova_admin(text, jsonb) to authenticated;

select nova.publish();
notify pgrst, 'reload schema';
