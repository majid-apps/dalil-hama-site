// حملة «فرسان الفجر وحور السحر» داخل الدليل: برنامج مستقل تماماً (majid-apps/fajr-sahar). في بطاقة المسجد يحلّ زرّاها محل «اتصال» و«واتساب».
// لافتة الرئيسية في index.html بين علامتي «برنامج: fajr»، وتنسيقها في site.css.
const URL_ = 'https://majid.cfd/fajr/';
const MOSQUE_CAT = /(^|\s)(مساجد|مسجد|جامع)(\s|$)/;
// التصنيف «مساجد ومعاهد شرعية» (مجيد 26/12): ما اسمه لا يبدأ بهذه الكلمات معهد شرعي
const MOSQUE_NAME = /^(?:ال)?(?:جامع|مسجد|مقام|مصلى|زاوية|ضريح)(?:\s|$)/;

export function mount(kit) {
  // بطاقة ليست مسجداً (معهد إناث تابع لجامع) تأخذ زر «حور السحر» وحده: settings.fajr_girls = {رقم البطاقة: رقم بطاقة الجامع}
  const girls = (it) => {
    const m = ((kit.settings() || {}).fajr_girls || {})[it.i];
    return Number.isInteger(m) ? `<a class="btn btn-sahar btn-block" href="${URL_}?m=${m}&c=girls&src=dalil" target="_blank" rel="noopener" data-act="sahar">حُورُ السَّحَر 🌙</a>` : '';
  };
  const pair = (it, cat) => {
    if (!cat || !MOSQUE_CAT.test(cat.n)) return '';
    const u = (c) => `${URL_}?m=${it.i}&c=${c}&src=dalil`;   // src=dalil: الحملة تعدّ من انضمّ من الدليل
    return `<a class="btn btn-fajr" href="${u('boys')}" target="_blank" rel="noopener" data-act="fajr">💪 فرسان الفجر</a><a class="btn btn-sahar" href="${u('girls')}" target="_blank" rel="noopener" data-act="sahar">حُورُ السَّحَر 🌙</a>`;
  };
  // المسجد: الزرّان مكان «اتصال» و«واتساب». المعهد الشرعي: الزرّان في سطر تحت أزراره، فيبقى رقمه ظاهراً
  const isMosque = (it) => MOSQUE_NAME.test(it.n);
  const extra = (it, cat) => { const g = girls(it); if (g) return g; const p = isMosque(it) ? '' : pair(it, cat); return p && `<div style="display:flex;gap:8px">${p}</div>`; };
  return {
    actions: (it, cat) => (isMosque(it) ? pair(it, cat) : ''),
    line: (it, cat) => { const x = extra(it, cat); return x ? `<div style="margin-top:8px">${x}</div>` : ''; },
    // زرّا الحملة في نافذة البطاقة أيضاً (من رابط مشارَك أو نتيجة بحث)
    detail: (it, cat) => { const x = isMosque(it) ? pair(it, cat) : extra(it, cat);
      return x ? `<div class="block"><p class="block-title">${isMosque(it) ? 'حملة الفجر في هذا المسجد' : 'حملة الفجر في هذا المعهد'}</p>${isMosque(it) ? `<div style="display:flex;gap:8px">${x}</div>` : x}</div>` : ''; },
  };
}
