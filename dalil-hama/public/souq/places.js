// بطاقات الدليل داخل «سوق حماة» (migration 0096): قائمة اتصال مباشر مرتبة بالأقرب. «الأقرب» يُحسب على الجهاز، فلا يُرسل الموقع.
import { rpc, esc, telHref, isMobile, waHref, formatPhone, normalize } from '/assets/js/core.js';

const GROUPS = { estate: 'المكاتب العقارية', cars: 'معارض السيارات' };
let all = null; let here = null; let group = ''; let q = ''; let shown = 30;

const km = (a) => {
  if (!here || a.lat == null) return null;
  const r = Math.PI / 180; const x = (a.lng - here.lng) * r * Math.cos(here.lat * r); const y = (a.lat - here.lat) * r;
  return Math.hypot(x, y) * 6371;
};
const far = (d) => (d == null ? '' : d < 1 ? ` · يبعد ${Math.max(1, Math.round(d * 10)) * 100} م` : ` · يبعد ${d.toFixed(1)} كم`);

function card(a) {
  const mobile = a.p.find((p) => isMobile(p));
  return `<div class="card"><p class="way">${esc(a.n)}</p><p class="mut">${esc(a.a || '')}${far(km(a))}</p>${a.d ? `<p class="mut">${esc(a.d)}</p>` : ''}
    <div class="acts"><a class="b main sm" href="${esc(telHref(a.p[0]))}">اتصال <bdi dir="ltr">${esc(formatPhone(a.p[0]))}</bdi></a>${mobile ? `<a class="b wa sm" target="_blank" rel="noopener" href="${esc(waHref(mobile, 'السلام عليكم، وصلت إليكم من دليل حماة، أسأل عن المعروض لديكم.'))}">واتساب</a>` : ''}</div></div>`;
}

export async function show(box) {
  box.innerHTML = '<p class="mut">جارٍ التحميل…</p>';
  if (!all) {
    const r = await rpc('sq_places', {}).catch(() => ({ ok: false }));
    if (location.hash !== '#dir') return;
    if (!r.ok) { box.innerHTML = '<div class="card"><p>تعذّر التحميل. حاول لاحقاً.</p><div class="acts"><a class="b" href="#">رجوع</a></div></div>'; return; }
    all = r.places;
  }
  const keys = Object.keys(GROUPS);
  group = group || keys[0]; shown = 30;
  box.innerHTML = `<div class="head"><h1>العقارات والسيارات</h1><a class="b sm" href="#">رجوع</a></div>
    ${keys.length > 1 ? `<div class="two" style="margin-bottom:12px">${keys.map((k) => `<button class="b" type="button" data-g="${k}">${GROUPS[k]}</button>`).join('')}</div>` : ''}
    <button class="b main full" type="button" id="dir-near" style="margin-bottom:12px">📍 الأقرب إليّ</button>
    <div class="card"><label style="margin:0">بحث<input type="search" id="dir-q" maxlength="40" placeholder="اسم أو حي…" value="${esc(q)}"></label></div>
    <div id="dir-list"></div>`;
  const $ = (s) => box.querySelector(s);
  const draw = () => {
    box.querySelectorAll('[data-g]').forEach((b) => b.classList.toggle('main', b.dataset.g === group));
    const list = all.filter((a) => a.g === group && (!q || normalize(`${a.n} ${a.a || ''} ${a.d || ''}`).includes(normalize(q))));
    if (here) list.sort((a, b) => (km(a) ?? 1e9) - (km(b) ?? 1e9));
    $('#dir-list').innerHTML = (list.length ? list.slice(0, shown).map(card).join('') : '<div class="card"><p class="mut">لا نتائج.</p></div>')
      + (list.length > shown ? '<button class="b full" type="button" id="dir-more">المزيد</button>' : '');
    const m = $('#dir-more'); if (m) m.onclick = () => { shown += 30; draw(); };
  };
  box.querySelectorAll('[data-g]').forEach((b) => { b.onclick = () => { group = b.dataset.g; shown = 30; draw(); }; });
  $('#dir-q').oninput = (e) => { q = e.target.value; shown = 30; draw(); };
  $('#dir-near').onclick = (e) => {
    const b = e.currentTarget;
    if (!navigator.geolocation) { b.textContent = 'المتصفح لا يدعم تحديد الموقع'; return; }
    b.disabled = true; b.textContent = '📍 جارٍ تحديد موقعك…';
    navigator.geolocation.getCurrentPosition((p) => {
      here = { lat: p.coords.latitude, lng: p.coords.longitude };
      b.disabled = false; b.textContent = '📍 مرتبة من الأقرب إليك'; draw();
    }, () => { b.disabled = false; b.textContent = '📍 تعذّر تحديد الموقع، اضغط للمحاولة'; }, { enableHighAccuracy: true, timeout: 15000 });
  };
  draw();
}
