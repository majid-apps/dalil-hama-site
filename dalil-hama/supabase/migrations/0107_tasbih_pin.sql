-- دليل حماة — المسبحة: من غيّر جواله يسترجع اسمه بنفسه برمز من 4 أرقام (طلب مجيد 2/1).
-- دالة واحدة: صاحب الاسم (جواله) يضع الرمز أو يغيّره، وغيره يُدخله فينتقل الاسم بصلواته إلى جواله.
-- الرمز يُحفظ مبصوماً (bcrypt) في جدول لا تصله الواجهة ولا التصدير. 5 محاولات خاطئة تقفل الاسم يوماً. آمنة للإعادة.

create table if not exists tasbih.pins (
  mosque text not null,
  name   text not null,
  hash   text not null,
  fails  int  not null default 0,
  until  timestamptz,
  primary key (mosque, name),
  foreign key (mosque, name) references tasbih.names (mosque, name) on update cascade on delete cascade
);
alter table tasbih.pins enable row level security;
revoke all on tasbih.pins from public, anon, authenticated;

insert into private.rate_limits (kind, max_hits) values
  ('tasbih_pin', 40)        -- في كل 10 دقائق لكل عنوان (مشتركو سوريا خلف عنوان واحد)
on conflict (kind) do nothing;

create or replace function public.tasbih_pin(p_device text, p_name text, p_pin text, p_mosque text default 'awf')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  ms  text := tasbih.mosque_of(p_mosque);
  dev text := tasbih.device_hash(p_device);
  pin text := translate(coalesce(p_pin, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789');
  nm  text;
  cur text;
  k   tasbih.pins;
begin
  if ms is null then return jsonb_build_object('error', 'mosque'); end if;
  if not tasbih.allow('tasbih_pin', 40) then return jsonb_build_object('error', 'rate'); end if;
  if dev is null then return jsonb_build_object('error', 'device'); end if;
  if pin !~ '^[0-9]{4}$' then return jsonb_build_object('error', 'pin'); end if;
  nm := tasbih.resolve(ms, tasbih.clean_name(translate(p_name, '٠١٢٣٤٥٦٧٨٩', '0123456789')));
  select x.device into cur from tasbih.names x where x.mosque = ms and x.name = nm for update;
  if not found then return jsonb_build_object('error', 'name'); end if;

  if cur = dev then
    insert into tasbih.pins (mosque, name, hash) values (ms, nm, extensions.crypt(pin, extensions.gen_salt('bf', 8)))
      on conflict (mosque, name) do update set hash = excluded.hash, fails = 0, until = null;
    return jsonb_build_object('ok', true, 'name', nm, 'set', true);
  end if;

  select * into k from tasbih.pins x where x.mosque = ms and x.name = nm for update;
  if not found then return jsonb_build_object('error', 'nopin'); end if;
  if k.until > now() then return jsonb_build_object('error', 'locked'); end if;
  if extensions.crypt(pin, k.hash) <> k.hash then
    update tasbih.pins x set fails = case when x.fails >= 4 then 0 else x.fails + 1 end,
           until = case when x.fails >= 4 then now() + interval '1 day' end
     where x.mosque = ms and x.name = nm;
    return jsonb_build_object('error', case when k.fails >= 4 then 'locked' else 'wrong' end, 'left', greatest(4 - k.fails, 0));
  end if;
  update tasbih.names x set device = dev where x.mosque = ms and x.name = nm;
  update tasbih.pins x set fails = 0, until = null where x.mosque = ms and x.name = nm;
  return jsonb_build_object('ok', true, 'name', nm);
end $$;
revoke execute on function public.tasbih_pin(text, text, text, text) from public;
grant execute on function public.tasbih_pin(text, text, text, text) to anon, authenticated;
notify pgrst, 'reload schema';
