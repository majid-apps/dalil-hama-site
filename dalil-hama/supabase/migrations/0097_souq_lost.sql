-- سوق حماة: «مفقودات وموجودات» (طلب مجيد 29/12): نوع ثالث lost، وحالته مفقود أو موجود. آمن للإعادة.
alter table souq.ads drop constraint if exists ads_kind_check, drop constraint if exists ads_deal_check, drop constraint if exists ads_lost_check;
alter table souq.ads
  add constraint ads_kind_check check (kind in ('offer', 'want', 'lost')),
  add constraint ads_deal_check check (deal in ('sale', 'rent', 'free', 'swap', 'loan', 'lost', 'found')),
  add constraint ads_lost_check check ((kind = 'lost') = (deal in ('lost', 'found')));
