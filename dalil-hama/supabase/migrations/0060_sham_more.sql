-- دليل حماة — v1.50.0: «شام كاش» يعرف لوحتي «سيارات للبيع» و«اشترك بالنادي». مخطط sham وحده.
alter table sham.config alter column progs set default '{mawaed,tahalil,dawa,dorak,qita,islah,khidma,hajz,wafir,sayara,nadi}';
update sham.config set progs = progs || array(select x from unnest('{sayara,nadi}'::text[]) x where x <> all(progs));
