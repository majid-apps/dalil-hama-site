-- دليل حماة — إصلاح 0084: مشغّل العنوان ينادي دوالّ private، والمدير (authenticated) لا يصل إلى ذلك المخطط،
-- فكان كل حفظ فيه address أو area يُرفض «permission denied for schema private» (403). المشغّل يعمل بصلاحية مالكه. آمنة للإعادة.
alter function private.listing_address() security definer;
alter function private.listing_address() set search_path = public;
