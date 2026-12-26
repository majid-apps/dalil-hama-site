// دليل حماة — زر «المليارية بالصلاة على خير البرية ﷺ»: يختار الزائر أقرب مسجد إليه ثم تُفتح المسبحة الموجودة
// (https://aposamir.github.io/ibn-awf-Tasbih/) بالرابط ?m=رقم_المسجد&n=اسمه، فتُحسب صلاته في قائمة مسجده الأسبوعية
// وفي العدّاد العام، وتطلب المسبحة اسمه بنفسها. تُعرض هذه النافذة مرة واحدة: الاختيار (أو التجاوز) يُحفظ فيفتح زر الرئيسية
// المسبحة مباشرة، ولا تعود إلا من «تغيير المسجد» (مجيد 22/12). التجاوز ?m=0: مسجد الجهاز المعروف للمسبحة إن وُجد، وإلا «محبّو النبي ﷺ».
// لا شيء من المسبحة هنا ولا في القاعدة.
import { esc, store, distance, fmtDistance, normalize } from '/assets/js/core.js';

const KEY = 'dh:salawat';

export function mountSalawat(root, { mosques = [], geo = null, masbaha = '', onChange = () => {}, onOpen = () => {} } = {}) {
  const href = (m) => `${masbaha}?m=${m.i}&n=${encodeURIComponent(m.n)}`;
  const saved = store.get(KEY, null) || {};
  let picked = mosques.find((m) => m.i === saved.mid) || null;
  const nz = (t) => normalize(t).replace(/(^| )ابن( |$)/g, '$1بن$2');
  const list = mosques.map((m) => ({ ...m, k: nz(`${m.n} ${m.a || ''}`) }));
  let pos = geo;

  root.innerHTML = `<div class="sal-setup">
    <p class="sal-lead">اختر مسجدك الأقرب إليك، فتُحسب صلاتك على النبي ﷺ في قائمة مسجدك هذا الأسبوع وفي عدّاد المسبحة المليارية. يُحفظ اختيارك فلا نسألك عنه مرة أخرى.</p>
    <a class="sal-skip" id="sal-skip" href="${masbaha}?m=0" target="_blank" rel="noopener">تجاوز وافتح المسبحة مباشرة ←<small>بلا اختيار مسجد</small></a>
    <div class="sal-f">أقرب مسجد إليك<div class="sal-pick" id="sal-picked" hidden></div>
      <input id="sal-q" type="search" autocomplete="off" aria-label="ابحث باسم الجامع أو الحي" placeholder="ابحث باسم الجامع أو الحي…">
      <button class="sal-near" id="sal-near" type="button">📍 الأقرب إليّ</button>
      <div class="sal-list" id="sal-list"></div></div>
    <p class="sal-err" id="sal-err" role="alert"></p>
    <a class="sal-go" id="sal-go" target="_blank" rel="noopener">افتح المسبحة المليارية ﷺ</a></div>`;
  const $ = (s) => root.querySelector(s);

  const drawPicked = () => {
    const b = $('#sal-picked'); const go = $('#sal-go');
    b.hidden = !picked;
    if (picked) { b.innerHTML = `🕌 ${esc(picked.n)} <button type="button" aria-label="تغيير المسجد">✕</button>`; go.href = href(picked); go.removeAttribute('aria-disabled'); }
    else { go.removeAttribute('href'); go.setAttribute('aria-disabled', 'true'); }
  };
  const draw = () => {
    const q = nz($('#sal-q').value.trim()).split(' ').filter(Boolean);
    let rows = q.length ? list.filter((m) => q.every((t) => m.k.includes(t))) : list.slice();
    if (pos) rows.forEach((m) => { m.d = m.y && m.x ? distance(pos.lat, pos.lng, m.y, m.x) : 1e9; });
    rows.sort((a, b) => (pos ? a.d - b.d : a.n.localeCompare(b.n, 'ar')));
    rows = rows.slice(0, 40);
    $('#sal-list').innerHTML = rows.length
      ? rows.map((m) => `<button type="button" class="sal-row${picked && picked.i === m.i ? ' on' : ''}" data-i="${m.i}"><b>${esc(m.n)}</b><small>${esc(m.a || '')}${pos && m.d < 1e8 ? ` · ${fmtDistance(m.d)}` : ''}</small></button>`).join('')
      : '<p class="sal-none">لا مسجد بهذا الاسم.</p>';
  };
  drawPicked(); draw();

  $('#sal-q').addEventListener('input', draw);
  $('#sal-list').addEventListener('click', (e) => {
    const r = e.target.closest('[data-i]'); if (!r) return;
    picked = mosques.find((x) => x.i === Number(r.dataset.i)); store.set(KEY, { mid: picked.i, n: picked.n }); onChange(); $('#sal-err').textContent = ''; drawPicked(); draw();
  });
  // ✕ وحده يبدأ التغيير (كان لمس اسم المسجد نفسه يمسح الاختيار)، والمحفوظ يبقى حتى يُختار غيره
  $('#sal-picked').addEventListener('click', (e) => { if (!e.target.closest('button')) return; picked = null; drawPicked(); draw(); $('#sal-q').focus(); });
  $('#sal-skip').addEventListener('click', () => { store.set(KEY, { skip: 1 }); onChange(); onOpen(); });
  $('#sal-go').addEventListener('click', (e) => { if (!picked) { e.preventDefault(); $('#sal-err').textContent = 'اختر مسجدك الأقرب من القائمة أولاً.'; } else onOpen(); });
  $('#sal-near').addEventListener('click', () => {
    if (!navigator.geolocation) { $('#sal-err').textContent = 'متصفحك لا يدعم تحديد الموقع.'; return; }
    $('#sal-near').textContent = '… جارٍ التحديد';
    navigator.geolocation.getCurrentPosition((p) => {
      pos = { lat: p.coords.latitude, lng: p.coords.longitude }; $('#sal-near').textContent = '📍 الأقرب إليّ'; draw();
      const f = $('.sal-row'); if (f && !picked) f.click();
    }, () => { $('#sal-near').textContent = '📍 الأقرب إليّ'; $('#sal-err').textContent = 'لم نستطع تحديد موقعك، ابحث باسم الجامع.'; }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 120000 });
  });
}
