-- دليل حماة — v1.52.0: ربط بطاقة المطعم بنسخته من «برنامج مطعم» (اسمه من مجيد؛ المعرّف الداخلي nova). يربطها أمر السيرفر `mataam link` (مستودع nova-restaurant-os)،
-- فيظهر على البطاقة وحدها زر «دخول موظفي المطعم». الدليل لا يحفظ منه إلا الرابط.
alter table nova.config add column if not exists live jsonb not null default '{}'::jsonb;   -- {رقم البطاقة: رابط نسخته}

create or replace function nova.publish()
returns void language sql security definer set search_path = public as $$
  insert into public.settings as t (key, value, is_public)
    select 'prog_nova', jsonb_build_object('on', c.enabled, 'path', '/nova/', 'icon', 'tag', 'cats', to_jsonb(c.cats), 'names', '{}'::jsonb, 'title', 'برنامج مطعم',
      'open', 'دخول موظفي المطعم', 'mine', 'برنامج مطعمي', 'ask', 'برنامج لطاولاتك وكرسوناتك',
      'askNote', 'لصاحب المطعم: الكرسون يأخذ الطلب من جواله، فيصل المطبخ فوراً، وتُحسب فاتورة الطاولة.',
      'invite', 'في دليل حماة برنامج لمطاعم الصالة: طلبات الطاولات من جوال الكرسون إلى المطبخ والمحاسب.',
      'opens', '{}'::jsonb,
      'keys', case when c.enabled then (select coalesce(jsonb_object_agg(k, left(md5('nova:' || k), 22)), '{}'::jsonb) from jsonb_object_keys(c.live) k)
                   else '{}'::jsonb end), true
    from nova.config c
  on conflict (key) do update set value = excluded.value, is_public = true
    where t.value is distinct from excluded.value or not t.is_public
$$;

create or replace function nova.link(p_card bigint, p_url text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_url !~ '^https://[a-z0-9-]{1,30}\.mataam\.majid\.cfd/$' then return false; end if;
  if not exists (select 1 from public.listings l, nova.config c where l.id = p_card and l.status = 'approved' and l.category_id = any (c.cats)) then return false; end if;
  perform nova.unlink(p_url);
  update nova.config set live = live || jsonb_build_object(p_card::text, p_url);
  perform nova.publish();
  return true;
end $$;

create or replace function nova.unlink(p_url text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update nova.config set live = coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each_text(live) e where e.value <> p_url), '{}'::jsonb);
  perform nova.publish();
end $$;

-- رابط النسخة لمن فتح الزر
create or replace function public.nv_open(p_key text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((select jsonb_build_object('ok', true, 'url', e.value, 'name', (select l.name from public.listings l where l.id = e.key::bigint and l.status = 'approved'))
      from jsonb_each_text(c.live) e where left(md5('nova:' || e.key), 22) = p_key and c.enabled limit 1),
    jsonb_build_object('ok', false, 'error', case when c.enabled then 'gone' else 'off' end))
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
  return jsonb_build_object('ok', true, 'on', (select enabled from nova.config),
    'live', (select count(*) from nova.config c, jsonb_object_keys(c.live)), 'card', null, 'asks', '[]'::jsonb);
end $$;

revoke all on function nova.publish() from public, anon, authenticated;
revoke all on function nova.link(bigint, text) from public, anon, authenticated;
revoke all on function nova.unlink(text) from public, anon, authenticated;
revoke all on function public.nv_open(text) from public;
grant execute on function public.nv_open(text) to anon, authenticated;

select nova.publish();
notify pgrst, 'reload schema';
