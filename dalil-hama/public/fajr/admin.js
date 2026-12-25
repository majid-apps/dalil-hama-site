// شاشة «الحملة» في إدارة الدليل. البرنامج نفسه في majid-apps/fajr-sahar، ولوحته تُفتح هنا مضمّنة. لا بيانات له في الدليل.
const CSS = `
.tabbar a[data-tab="fajr"] { color: var(--gold); }
.tabbar a[data-tab="fajr"][aria-current="page"]::before { background: var(--gold-2); }
.fj-full { height: calc(100dvh - 62px - 62px - env(safe-area-inset-top) - env(safe-area-inset-bottom)); background: #0b1020; }
.fj-full iframe { display: block; width: 100%; height: 100%; border: 0; background: #0b1020; }
@media (min-width: 1000px) { .fj-full { height: calc(100dvh - 62px - env(safe-area-inset-top)); } }
`;

export function mount(kit) {
document.head.append(Object.assign(document.createElement('style'), { textContent: CSS }));
/** الشاشة الافتراضية (منذ 11/12 مجدداً): لوحة حملة «فرسان الفجر وحور السحر» (برنامج مستقل على majid.cfd) مضمّنة بملء الشاشة بلا أزرار.
 *  الإطار يُنشأ مرة واحدة ويبقى محمّلاً في الخلفية (فيعود إليه فوراً)، ونرسل له أعداد مهام الدليل ليعرضها بعد آخر المنتسبين. */
const FAJR_ADMIN = 'https://majid.cfd/fajr/admin/';
const FAJR_ORIGIN = 'https://majid.cfd';
function postFajr() { const f = document.querySelector('#fj-if'); if (f && f.contentWindow) f.contentWindow.postMessage({ t: 'dalil', ...kit.hubCounts() }, FAJR_ORIGIN); }
window.addEventListener('message', (e) => { if (e.origin === FAJR_ORIGIN && e.data && e.data.t === 'ready') postFajr(); });
function showFajr(on) {
  let w = document.querySelector('#fj-wrap');
  if (!w) {   // يُضاف إلى هيكل الإدارة عند أول فتح (وبعد كل دخول)
    const c = document.querySelector('#content');
    if (!on || !c) return;
    w = Object.assign(document.createElement('div'), { id: 'fj-wrap', className: 'fj-full' });
    c.before(w);
  }
  if (on && !w.querySelector('#fj-if')) w.innerHTML = `<iframe id="fj-if" src="${FAJR_ADMIN}" title="لوحة الحملة" allow="clipboard-write; fullscreen"></iframe>`;
  w.hidden = !on;
}
return {
  view: (el) => { el.innerHTML = ''; showFajr(true); },
  shown: (v) => { if (v !== 'fajr') showFajr(false); },
  ready: () => showFajr(kit.onView('fajr')),
  still: () => kit.onView('fajr'),
  counts: postFajr,
  quick: () => `<a class="btn btn-soft" href="${FAJR_ADMIN}" target="_blank" rel="noopener">🌙 متابعة الحملة (مباشر)</a>`,
};
}
