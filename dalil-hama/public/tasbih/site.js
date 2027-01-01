// «المسبحة المليارية» داخل الدليل: زر الرئيسية (في index.html بين علامتي «برنامج: tasbih») يفتح قائمة «المليارية»،
// وزر «المسبحة» في بطاقة كل جامع ومعهد شرعي يفتحها باسم الجامع (مجيد 1/1). المسبحة نفسها في aposamir/ibn-awf-Tasbih.
const URL_ = 'https://aposamir.github.io/ibn-awf-Tasbih/';
const MOSQUE_CAT = /(^|\s)(مساجد|مسجد|جامع)(\s|$)/;
const MOSQUE_NAME = /^(?:ال)?(?:جامع|مسجد|مقام|مصلى|زاوية|ضريح)(?:\s|$)/;   // ما عداه في التصنيف معهد شرعي

export function mount(kit) {
  const btn = (m, n, cls = '') => `<a class="btn btn-masbaha${cls}" href="${URL_}?m=${m}&n=${encodeURIComponent(n)}" target="_blank" rel="noopener" data-act="salawat">📿 المسبحة</a>`;
  const isMosque = (it) => MOSQUE_NAME.test(it.n);
  const extra = (it, cat) => {
    // معهد إناث تابع لجامع (settings.fajr_girls): مسبحة جامعه
    const m = ((kit.settings() || {}).fajr_girls || {})[it.i];
    if (Number.isInteger(m)) return btn(m, (kit.item(m) || {}).n || '', ' btn-block');
    return cat && MOSQUE_CAT.test(cat.n) && !isMosque(it) ? btn(it.i, it.n, ' btn-block') : '';
  };
  const own = (it, cat) => (cat && MOSQUE_CAT.test(cat.n) && isMosque(it) ? btn(it.i, it.n) : '');
  return {
    actions: own,
    line: (it, cat) => { const x = extra(it, cat); return x ? `<div style="margin-top:8px">${x}</div>` : ''; },
    detail: (it, cat) => { const x = own(it, cat) || extra(it, cat); return x ? `<div class="block">${x}</div>` : ''; },
  };
}
