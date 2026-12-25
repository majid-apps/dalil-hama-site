// حملة «فرسان الفجر وحور السحر» داخل الدليل: برنامج مستقل تماماً (majid-apps/fajr-sahar). في بطاقة المسجد يحلّ زرّاها محل «اتصال» و«واتساب».
// لافتة الرئيسية في index.html بين علامتي «برنامج: fajr»، وتنسيقها في site.css.
const URL_ = 'https://majid.cfd/fajr/';
const MOSQUE_CAT = /(^|\s)(مساجد|مسجد|جامع)(\s|$)/;

export function mount() {
  const buttons = (it, cat) => {
    if (!cat || !MOSQUE_CAT.test(cat.n)) return '';
    const u = (c) => `${URL_}?m=${it.i}&c=${c}&src=dalil`;   // src=dalil: الحملة تعدّ من انضمّ من الدليل
    return `<a class="btn btn-fajr" href="${u('boys')}" target="_blank" rel="noopener" data-act="fajr">💪 فرسان الفجر</a><a class="btn btn-sahar" href="${u('girls')}" target="_blank" rel="noopener" data-act="sahar">حُورُ السَّحَر 🌙</a>`;
  };
  return {
    actions: buttons,
    // المسجد: زرّا الحملة في نافذته أيضاً (من رابط مشارَك أو نتيجة بحث)
    detail: (it, cat) => { const b = buttons(it, cat); return b ? `<div class="block"><p class="block-title">حملة الفجر في هذا المسجد</p><div style="display:flex;gap:8px">${b}</div></div>` : ''; },
  };
}
