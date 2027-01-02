// «رفيق الدرب/السفر» (migration 0088): برنامج مستقل، قواعد فصله في docs/PROGRAMS.md.
//   /darb/            اللوحة: بحث وإعلان، وإعلانات هذا الجهاز
//   /darb/#رمز        مشاوير سائق من بطاقته
//   /darb/#n=رقم      «سجّل سائقاً» من بطاقة: لا شيء قبل موافقة الإدارة
//   /darb/#c=رمز      صاحب البطاقة برابط صاحب الرقم من الإدارة: بلا موافقة ثانية
//   /darb/#a=رمز      فتح تسجيل السائق على جهاز آخر
// العنوان الدقيق والموقع لا يصلان إلى الخادم: على الجهاز وفي رسالة واتساب فقط. لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, telHref, isMobile, normalizePhone, waHref, formatPhone } from '/assets/js/core.js';

const $ = (s, r = document) => r.querySelector(s);
const box = $('#box');
const dlg = $('#dlg');
const ADS = 'dh:darb-ads';       // {رقم الإعلان: رمزه} على جهاز صاحبه
const DRV = 'dh:darb';           // {رقم البطاقة: رمز السائق}
const CARDS = 'dh:darb-cards';   // أرقام بطاقاته: يظهر له فيها زر «إعلاناتي» في الدليل
const ME = 'dh:darb-me';         // رقمه وعنوانه وموقعه
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً.',
  off: 'رفيق الدرب متوقف حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09.',
  place: 'اختر «من» و«إلى» من القائمة.',
  adult: 'لا يُنشر إعلان لمن هم دون 18.',
  school: 'توصيل المدارس داخل حماة وريفها، ولسائق مسجّل ببطاقته.',
  banned: 'هذا الرقم موقوف عن الإعلان. راسل إدارة الدليل.',
  day: 'اختر يوماً من اليوم إلى شهرين.',
  past: 'هذه الساعة مضت اليوم. اختر ساعة لاحقة أو يوماً آخر.',
  many: 'لهذا الرقم إعلانات قائمة كثيرة. احذف واحداً أولاً.',
  closed: 'اللوحة ممتلئة الآن. حاول لاحقاً.',
  bad: 'تحقق من المعلومات المكتوبة.',
  not_found: 'لم يعد موجوداً.',
  gone: 'لا يمكن التسجيل من هذه البطاقة.',
  has_desk: 'لهذه البطاقة سائق مسجّل. إن كنت صاحبها فاطلب من إدارة الدليل رابطك الخاص.',
  owner: 'هذا الرابط لم يعد يعمل. اطلب من إدارة الدليل رابطاً جديداً.',
  expired: 'انتهت مدة هذا الرابط. اطلب من إدارة الدليل رابطاً جديداً.',
};
const errText = (e) => ERR[e] || 'تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.';
const call = (fn, args = {}) => rpc(fn, args).catch(() => ({ ok: false }));

const OUT = ['دمشق', 'ريف دمشق', 'حلب', 'حمص', 'اللاذقية', 'طرطوس', 'إدلب', 'درعا', 'السويداء', 'القنيطرة', 'دير الزور', 'الرقة', 'الحسكة'];
const CITY = 'حماة المدينة';
const DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const FLEX = { 15: '15 دقيقة', 30: 'نصف ساعة', 60: 'ساعة', 180: '3 ساعات', 360: '6 ساعات', 1440: 'أي وقت في اليوم' };
const KIND = { offer: 'معي سيارة', want: 'أبحث عن سيارة', school: 'توصيل مدارس' };

let turn = 0;   // رقم آخر شاشة طُلبت: ما يصل متأخراً على شبكة بطيئة لا يكتب فوق ما فُتح بعده (استمارة يملؤها الزائر)
let data = null;   // {today, areas, ads}
const me = () => store.get(ME) || {};
const keepMe = (x) => store.set(ME, { ...me(), ...x });
const outer = (a, b) => OUT.includes(a) || OUT.includes(b);
const flexOf = (out) => (out ? [60, 180, 360, 1440] : [15, 30, 60]);

const utc = (d) => new Date(`${d}T00:00:00Z`);
const dayName = (d) => { const n = Math.round((utc(d) - utc(data.today)) / 864e5); const [, m, x] = d.split('-'); return n === 0 ? 'اليوم' : n === 1 ? 'غداً' : `${DAYS[utc(d).getUTCDay()]} ${Number(x)}/${Number(m)}`; };
/** قائمة أيام بدل خانة التاريخ: خانة المتصفح تعرض العربية مقلوبة على بعض الجوالات */
const dayOptions = (sel, any = '') => `${any ? `<option value="">${any}</option>` : ''}${Array.from({ length: 61 }, (_, i) => {
  const d = new Date(utc(data.today).getTime() + i * 864e5).toISOString().slice(0, 10); const [, m, x] = d.split('-');
  const name = i < 2 ? `${dayName(d)} ${Number(x)}/${Number(m)}` : dayName(d);
  return `<option value="${d}"${d === sel ? ' selected' : ''}>${name}</option>`;
}).join('')}`;
const time = (m) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m < 720 ? 'صباحاً' : m < 780 ? 'ظهراً' : 'مساءً'}`;
const mins = (v) => { const [h, m] = v.split(':').map(Number); return h * 60 + m; };
/** قائمة ساعات كل نصف ساعة: أسهل على الجوال من خانة الوقت */
const timeOptions = (sel, first = 'اختر…') => {
  const list = Array.from({ length: 48 }, (_, i) => (360 + i * 30) % 1440);
  if (sel && !list.includes(mins(sel))) list.unshift(mins(sel));
  return `<option value="">${first}</option>${list.map((m) => { const v = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; return `<option value="${v}"${v === sel ? ' selected' : ''}>${time(m)}</option>`; }).join('')}`;
};
// لمس خانة مكتوبة يحدد نصها كله ليسهل تعديله
document.addEventListener('focusin', (e) => {
  const x = e.target;
  if (x.matches?.('input:not([type=checkbox]):not([type=radio]), textarea')) setTimeout(() => x.select(), 50);
});

let sayT;
function say(t) { const n = $('#say'); n.textContent = t; n.classList.add('on'); clearTimeout(sayT); sayT = setTimeout(() => n.classList.remove('on'), 2800); }
function open(title, html, onSubmit) {
  if (dlg.open) dlg.close();
  dlg.innerHTML = `<form><h2 style="margin-bottom:12px">${title}</h2>${html}</form>`;
  dlg.onclick = (e) => { if (e.target.closest('[data-x]')) dlg.close(); };
  $('form', dlg).onsubmit = async (e) => { e.preventDefault(); await onSubmit(e.target); };
  dlg.showModal();
}
const ask = (title, text, ok, fn) => open(title, `<p>${text}</p><div class="acts"><button class="b bad">${ok}</button><button class="b" type="button" data-x>رجوع</button></div>`, async () => { dlg.close(); await fn(); });
const head = (title, back = true) => `<div class="head"><h1>${title}</h1><a class="b sm" href="${back ? '#' : '/'}"${back ? ' data-home' : ''}>${back ? 'رجوع' : 'دليل حماة'}</a></div>`;
const failBox = (title, text, again) => {
  box.innerHTML = `${head(title, false)}<div class="card"><p class="mut">${esc(text)}</p>${again ? '<div class="acts"><button class="b main" type="button" id="again">إعادة المحاولة</button></div>' : ''}</div>`;
  if (again) $('#again').onclick = again;
};

// ─────────────── الأماكن والموقع ───────────────

function places(sel, any = '') {
  const opt = (n) => `<option${n === sel ? ' selected' : ''}>${esc(n)}</option>`;
  const group = (label, list) => (list.length ? `<optgroup label="${label}">${list.map(opt).join('')}</optgroup>` : '');
  return `<option value="">${any || 'اختر…'}</option>${opt(CITY)}${group('أحياء حماة', data.areas.filter((a) => !a.r).map((a) => a.n))}${group('الريف', data.areas.filter((a) => a.r).map((a) => a.n))}${group('المحافظات', OUT)}`;
}
const RADII = { 500: '500 م', 1000: '1 كم', 2000: '2 كم', 5000: '5 كم' };
const radOptions = (sel) => Object.entries(RADII).map(([v, t]) => `<option value="${v}"${Number(v) === Number(sel) ? ' selected' : ''}>ضمن ${t}</option>`).join('');
const far = (m) => (m < 100 ? 'قريب جداً' : m < 1000 ? `يبعد ${fmtNum(m)} م` : `يبعد ${fmtNum(Math.round(m / 100) / 10)} كم`);
// موقع هذه الزيارة وحدها، مقرّباً (نحو 300 م): ما يُرسل إلى الخادم. الدقيق يبقى في me.geo لرسالة واتساب
let here = null;
const snap = (x) => Math.round(Math.round(x / 0.003) * 3) / 1000;
/** «موقعي»: رابط خرائط يبقى على الجهاز ويُرسل في رسالة واتساب وحدها */
const geoHtml = () => `<button class="b sm" type="button" data-geo>📍 ${me().geo ? 'حُدّد موقعي (تحديث)' : 'موقعي'}</button>`;
function locate(btn, done = () => {}) {
  if (!navigator.geolocation) { say('المتصفح لا يدعم تحديد الموقع'); return; }
  btn.disabled = true;
  navigator.geolocation.getCurrentPosition((p) => {
    keepMe({ geo: `https://maps.google.com/?q=${p.coords.latitude.toFixed(6)},${p.coords.longitude.toFixed(6)}` });
    here = { lat: snap(p.coords.latitude), lng: snap(p.coords.longitude) };
    btn.disabled = false; btn.textContent = '📍 حُدّد موقعي';
    done();
  }, () => { btn.disabled = false; say('تعذّر تحديد الموقع'); }, { enableHighAccuracy: true, timeout: 15000 });
}
document.addEventListener('click', (e) => { const g = e.target.closest('[data-geo]'); if (g) locate(g, () => { const r = $('#ad [data-rad]'); if (r) r.hidden = false; }); });

// ─────────────── البطاقات ───────────────

const when = (a) => (a.kind === 'school' ? `كل يوم، الساعة ${time(a.at)}` : `${a.daily ? `كل يوم حتى ${dayName(a.until)}` : dayName(a.day)}، ${a.flex === 1440 ? 'أي وقت' : `${time(a.at)} ± ${FLEX[a.flex]}`}`);
function details(a) {
  const out = [];
  if (a.kind !== 'school') out.push(a.kind === 'offer' ? `المقاعد: ${fmtNum(a.seats)}` : `الركاب: ${fmtNum(a.seats)}`);
  if (a.kind !== 'school') out.push(a.bags ? 'مع حقائب' : 'بلا حقائب');
  if (a.gender) out.push(a.gender === 'm' ? 'المعلن ذكر' : 'المعلن أنثى');
  if (a.age) out.push({ 18: 'العمر 18–30', 30: 'العمر 30–50', 50: 'فوق 50' }[a.age]);
  if (a.only) out.push(a.only === 'women' ? 'للنساء فقط' : 'للعائلات فقط');
  if (a.kind !== 'school') out.push(a.fare ? `الأجرة ${fmtNum(a.fare)} ل.س` : 'الأجرة بالاتفاق');
  return out.join(' · ');
}
const adHtml = (a, mine = false) => `<div class="card" data-id="${a.id}"><span class="tag ${a.kind === 'want' ? 'want' : ''}">${KIND[a.kind]}</span>${mine && a.status !== 'live' ? ` <span class="tag want">${{ wait: 'ينتظر موافقة الإدارة', full: 'اكتمل', hidden: 'أُخفي بعد بلاغات' }[a.status]}</span>` : ''}
  <p class="way">${esc(a.from)} ← ${esc(a.to)}</p><p><b>${esc(when(a))}</b></p>${!mine && a.dist != null && a.dist < 2e6 ? `<p>📍 ${far(a.dist)}</p>` : ''}<p class="mut">${esc(details(a))}</p>${a.note ? `<p>${esc(a.note)}</p>` : ''}
  ${a.driver ? `<p class="mut">✔️ له بطاقة في الدليل: <a href="/?l=${Number(a.driver.card)}">${esc(a.driver.name)}</a></p>` : ''}
  <div class="acts">${mine
    ? `${a.status === 'live' && a.kind !== 'school' ? '<button class="b main sm" type="button" data-do="full">اكتمل</button>' : ''}${a.status === 'full' ? '<button class="b main sm" type="button" data-do="open">أعد نشره</button>' : ''}<button class="b sm" type="button" data-do="match">من يطابقه؟</button><button class="b bad sm" type="button" data-do="delete">حذف</button>`
    : `<button class="b wa" type="button" data-do="wa">واتساب</button><a class="b" href="${telHref(a.phone)}">اتصال</a><button class="b sm" type="button" data-do="report">إبلاغ</button>`}</div></div>`;

function contact(a) {
  const m = me();
  open('رسالة واتساب', `<label>عنوانك الدقيق (اختياري، يصله وحده)<input name="addr" maxlength="120" value="${esc(m.addr || '')}" placeholder="الشارع، جانب…"></label>
    <div class="acts" style="margin:0 0 12px">${geoHtml()}${m.geo ? '<label class="opt"><input type="checkbox" name="geo" checked>أرفق موقعي</label>' : ''}</div>
    <div class="acts"><button class="b wa">أرسل</button><button class="b" type="button" data-x>رجوع</button></div>`, (f) => {
    const addr = f.addr.value.trim(); keepMe({ addr });
    const geo = (!f.geo || f.geo.checked) && me().geo;
    const text = [`السلام عليكم، رأيت إعلانك في «رفيق الدرب» بدليل حماة:`, `${KIND[a.kind]}: من ${a.from} إلى ${a.to}`, when(a), addr ? `عنواني: ${addr}` : '', geo ? `موقعي: ${geo}` : ''].filter(Boolean).join('\n');
    dlg.close();
    location.href = waHref(a.phone, toLatinDigits(text));
  });
}

// ─────────────── اللوحة ───────────────

let want = { kind: '', from: '', to: '', day: '', at: '', flex: '', near: 0 };   // البحث
// التصفية مطوية تحت زرها حتى تظهر الإعلانات مباشرة؛ العدد على الزر يذكّر بتصفية مفعّلة
let filt = false;
const filtText = () => { const n = [want.kind, want.from, want.to, want.day, want.at, want.near].filter(Boolean).length; return `⚙️ تصفية وبحث${n ? ` (${n})` : ''}`; };
let card = '';   // رمز سائق: إعلاناته وحده

// مكان الإعلان يناسب المطلوب: «حماة المدينة» تشمل أحياءها، ومكاتب السفر والشحن تكتب «جميع المحافظات» أو «المطارات والمعابر»
const hood = (n) => n === CITY || n === 'حماة' || data.areas.some((a) => !a.r && a.n === n);
const fits = (at, w) => !w || at === w || (hood(at) && hood(w) && (w === CITY || at === CITY || at === 'حماة'))
  || /جميع|كل\s/.test(at) || (OUT.includes(w) && (/مطار|معابر|محافظات/.test(at) || at.includes(w)));
const exact = (a) => (a.from === want.from ? 1 : 0) + (a.to === want.to ? 1 : 0);
function matches() {
  // «الأقرب إليّ»: ضمن دائرتي وضمن دائرة المعلن، من الأقرب
  const list = data.ads.filter((a) => !want.near || (a.dist != null && a.dist < 2e6 && a.dist <= want.near && a.dist <= (a.rad || 5000))).sort((a, b) => (want.near ? a.dist - b.dist : exact(b) - exact(a))).filter((a) => (!card || (a.driver && a.driver.key === card)) && (!want.kind || a.kind === want.kind)
    && fits(a.from, want.from) && fits(a.to, want.to)
    && (!want.day || (a.daily ? a.day <= want.day && want.day <= a.until : a.day === want.day)));
  if (!want.at) return { list };
  const t = mins(want.at); const w = Number(want.flex) || (outer(want.from, want.to) ? 180 : 30);
  const near = list.filter((a) => a.flex === 1440 || Math.abs(a.at - t) <= Math.max(w, a.flex));
  return near.length || !list.length ? { list: near } : { list: [...list].sort((a, b) => Math.abs(a.at - t) - Math.abs(b.at - t)).slice(0, 10), far: true };
}
function drawList() {
  const n = $('#list'); if (!n) return;
  const { list, far: other } = matches();
  n.innerHTML = `${other ? '<p class="note">لا إعلان في وقتك تماماً. هذه أقرب المواعيد.</p>' : ''}${list.slice(0, 100).map((a) => adHtml(a)).join('') || '<div class="card"><p class="mut">لا إعلانات مطابقة الآن. أعلن مشوارك ليصلك من يناسبه.</p></div>'}`;
}
const flexOptions = (out, sel) => flexOf(out).map((v) => `<option value="${v}"${Number(sel) === v ? ' selected' : ''}>± ${FLEX[v]}</option>`).join('');
const chips = (name, list, sel) => `<div class="chips">${list.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}"${v === sel ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>`;

let mineAds = [];
async function loadMine() {
  const toks = Object.values(store.get(ADS) || {});
  if (!toks.length) { mineAds = []; return; }
  const r = await call('rf_mine', { p_tokens: toks.slice(-20) });
  if (!r.ok) return;
  mineAds = r.ads;
  store.set(ADS, Object.fromEntries(r.ads.map((a) => [a.id, a.token])));
}
function drawMine() {
  const n = $('#mine'); if (!n) return;
  n.innerHTML = mineAds.length && !card ? `<details class="card"><summary>إعلاناتي (${fmtNum(mineAds.length)})</summary>${mineAds.map((a) => adHtml(a, true)).join('')}</details>` : '';
}

/** إن كان إذن الموقع ممنوحاً من قبل: تظهر المسافة دون ضغط. لا يطلب الإذن من تلقاء نفسه */
function autoHere() {
  if (here || !navigator.geolocation) return;
  navigator.permissions?.query({ name: 'geolocation' }).then((s) => {
    if (s.state !== 'granted') return;
    navigator.geolocation.getCurrentPosition((p) => {
      if (here || !$('#find')) return;
      here = { lat: snap(p.coords.latitude), lng: snap(p.coords.longitude) };
      home();
    }, () => {}, { timeout: 15000, maximumAge: 600000 });
  }).catch(() => {});
}

async function home() {
  if (!data) box.innerHTML = '<p class="mut">جارٍ التحميل…</p>';
  const my = ++turn; const r = await call('rf_view', here ? { p_lat: here.lat, p_lng: here.lng } : {});
  if (my !== turn) return;
  if (!r.ok) { failBox('رفيق الدرب/السفر', errText(r.error), home); return; }
  if (!here) want.near = 0;
  data = r;
  const sel = (k, label) => `<label>${label}<select name="${k}">${places(want[k], 'الكل')}</select></label>`;
  box.innerHTML = `${head('رفيق الدرب/السفر', false)}
    <div class="two" style="margin-bottom:12px"><a class="b main" href="#new=offer">🚗 معي سيارة</a><a class="b main" href="#new=want">🙋 أبحث عن سيارة</a></div>
    <div class="bar"><a class="b sm" href="#dir">📒 مكاتب السفر والتكاسي</a><button class="b sm" type="button" id="filt" aria-controls="find" aria-expanded="${filt}">${filtText()}</button></div>
    ${Object.keys(store.get(DRV) || {}).length ? '<a class="b full" style="margin-bottom:12px" href="#new=school">🎒 أعلن توصيل مدارس</a>' : ''}
    <div id="mine"></div>
    <form class="card" id="find"${filt ? '' : ' hidden'}>${chips('kind', [['', 'الكل'], ['offer', 'سيارات'], ['want', 'ركاب'], ['school', 'مدارس']], want.kind)}
      <div class="two" style="margin-bottom:12px"><button class="b" type="button" id="near-btn" aria-pressed="${!!want.near}">📍 الأقرب إليّ</button>
        <select name="near" style="margin:0" aria-label="الدائرة">${radOptions(want.near || 2000)}</select></div>
      ${want.near ? `<p class="mut" style="margin-bottom:10px">من ${RADII[want.near]} حولك. <button class="b sm" type="button" id="nonear">إلغاء</button></p>` : ''}
      <div class="two">${sel('from', 'من')}${sel('to', 'إلى')}</div>
      <div class="two"><label>اليوم<select name="day">${dayOptions(want.day, 'كل الأيام')}</select></label><label>الساعة<select name="at">${timeOptions(want.at, 'أي ساعة')}</select></label></div>
      <label data-flex${want.at ? '' : ' hidden'}>التقريب<select name="flex">${flexOptions(outer(want.from, want.to), want.flex)}</select></label></form>
    <div id="list"></div>`;
  const f = $('#find');
  f.onsubmit = (e) => e.preventDefault();
  $('#filt').onclick = (e) => { filt = !filt; f.hidden = !filt; e.currentTarget.setAttribute('aria-expanded', filt); };
  $('#near-btn', f).onclick = (e) => locate(e.target, () => { want.near = Number(f.elements.near.value); home(); });
  if (want.near) $('#nonear', f).onclick = () => { want.near = 0; home(); };
  f.oninput = (e) => {
    if (e.target.name === 'near') { if (want.near) { want.near = Number(e.target.value); home(); } return; }
    want = { near: want.near, ...Object.fromEntries(['kind', 'from', 'to', 'day', 'at', 'flex'].map((k) => [k, f.elements[k].value])) };
    if (['from', 'to'].includes(e.target.name)) { f.flex.innerHTML = flexOptions(outer(want.from, want.to), want.flex); want.flex = f.flex.value; }
    $('[data-flex]', f).hidden = !want.at;
    $('#filt').textContent = filtText();
    drawList();
  };
  drawList(); drawMine(); autoHere();
  await loadMine(); drawMine();
}

async function act(btn) {
  const id = Number(btn.closest('[data-id]').dataset.id); const what = btn.dataset.do;
  const a = [...mineAds, ...data.ads].find((x) => x.id === id && (what === 'wa' || what === 'report' || x.token));
  if (!a) return;
  if (what === 'wa') contact(a);
  else if (what === 'report') ask('إبلاغ عن الإعلان', 'أبلغ إن كان الإعلان مزعجاً أو ليس لصاحب الرقم.', 'أبلغ', async () => { const r = await call('rf_report', { p_id: id }); say(r.ok ? 'وصل بلاغك' : errText(r.error)); });
  else if (what === 'match') { want = { kind: a.kind === 'offer' ? 'want' : 'offer', from: a.from, to: a.to, day: a.daily ? '' : a.day, at: a.flex === 1440 ? '' : toClock(a.at), flex: String(a.flex), near: 0 }; home(); }
  else {
    const go = async () => { btn.disabled = true; const r = await call('rf_done', { p_token: a.token, p_act: what }); if (!r.ok && r.error !== 'not_found') { btn.disabled = false; say(errText(r.error)); return; } await home(); };
    if (what === 'delete') ask('حذف الإعلان', `من ${esc(a.from)} إلى ${esc(a.to)}`, 'احذف', go); else await go();
  }
}
const toClock = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
box.addEventListener('click', (e) => {
  const d = e.target.closest('[data-do]'); if (d) act(d);
  if (e.target.closest('[data-home]')) { e.preventDefault(); location.hash = ''; }
});

// ─────────────── الإعلان ───────────────

async function form(kind) {
  const my = ++turn;
  if (!data) { const r = await call('rf_view'); if (my !== turn) return; if (!r.ok) { failBox('رفيق الدرب/السفر', errText(r.error), () => form(kind)); return; } data = r; }
  const m = me(); const school = kind === 'school';
  const drivers = Object.entries(store.get(DRV) || {});
  if (school && !drivers.length) { location.hash = ''; return; }
  here = null;   // الإعلان يأخذ موقعاً حُدّد فيه وحده
  box.innerHTML = `${head(KIND[kind])}<form class="card" id="ad">
    ${school ? '<p class="note">لا تكتب اسم طفل ولا عمره ولا عنوان بيت. ولي الأمر يراسلك على واتساب. يظهر الإعلان بعد موافقة الإدارة.</p>' : ''}
    <label>من<select name="from" required>${places(want.from)}</select></label>
    <label>إلى<select name="to" required>${places(want.to)}</select></label>
    <label>عنوانك الدقيق (لا يُنشر)<input name="addr" maxlength="120" value="${esc(m.addr || '')}"></label>
    <div class="acts" style="margin:-4px 0 12px">${geoHtml()}</div>
    <label data-rad hidden>أقبل من هو<select name="rad">${radOptions(1000)}</select></label>
    ${school ? '<label>ساعة الذهاب<select name="at" required>${timeOptions()}</select></label>' : `<div class="two"><label>اليوم<select name="day">${dayOptions(data.today)}</select></label><label>من الساعة<select name="at" required>${timeOptions()}</select></label></div>
    <label>التقريب<select name="flex">${flexOptions(false)}</select></label>
    <label class="opt"><input type="checkbox" name="daily">يتكرر كل يوم (لمدة شهر)</label>
    <div class="two"><label>${kind === 'offer' ? 'المقاعد' : 'الركاب'}<input type="number" name="seats" min="1" max="50" value="1" inputmode="numeric"></label>
      <label>الأجرة ل.س (اختياري)<input name="fare" inputmode="numeric" maxlength="11" placeholder="بالاتفاق"></label></div>
    <label class="opt"><input type="checkbox" name="bags">مع حقائب</label>
    <b style="font-size:14px">أنا</b>${chips('gender', [['m', 'ذكر'], ['f', 'أنثى'], ['', 'لا أذكر']], m.gender || '')}
    <div class="two"><label>العمر (اختياري)<select name="age"><option value="">—</option><option value="18">18–30</option><option value="30">30–50</option><option value="50">فوق 50</option></select></label>
      <label>المشوار لـ<select name="only"><option value="">الجميع</option><option value="women">النساء فقط</option><option value="family">العائلات فقط</option></select></label></div>`}
    <label>ملاحظة (اختياري)<input name="note" maxlength="120"></label>
    <label>رقم واتساب (يظهر في الإعلان)<input name="phone" type="tel" dir="ltr" maxlength="20" required autocomplete="tel" value="${esc(m.phone || '')}"></label>
    <label class="opt"><input type="checkbox" name="adult" required>عمري 18 سنة أو أكثر</label>
    <p class="mut" style="margin-bottom:12px">الدليل يعرّف الطرفين فقط، ولا يضمن الأشخاص. تحقق قبل المشوار.</p>
    <p class="err" role="alert"></p><button class="b main full">انشر</button></form>`;
  const f = $('#ad');
  if (!school) f.onchange = (e) => { if (['from', 'to'].includes(e.target.name)) f.flex.innerHTML = flexOptions(outer(f.from.value, f.to.value), f.flex.value); };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = $('.err', f); const b = $('.main', f); const phone = normalizePhone(toLatinDigits(f.phone.value));
    err.textContent = '';
    if (!isMobile(phone)) { err.textContent = ERR.mobile; f.phone.focus(); return; }
    const fare = school ? '' : toLatinDigits(f.fare.value).replace(/[.,،٬\s]/g, '');
    if (fare && !/^\d{1,9}$/.test(fare)) { err.textContent = 'اكتب الأجرة أرقاماً فقط.'; return; }
    keepMe({ phone, addr: f.addr.value.trim(), ...(school ? {} : { gender: f.elements.gender.value }) });
    const p = { kind, from: f.from.value, to: f.to.value, at: mins(f.elements.at.value), note: f.note.value, phone, adult: true, ...(here ? { ...here, rad: Number(f.rad.value) } : {}),
      ...(school ? { flex: 30 } : { day: f.day.value, flex: Number(f.flex.value), daily: f.daily.checked, seats: Number(f.seats.value) || 1, fare, bags: f.bags.checked, gender: f.elements.gender.value, age: f.age.value, only: f.only.value }) };
    b.disabled = true;
    const r = await call('rf_post', { p, p_driver: drivers.length ? drivers[0][1] : null });
    b.disabled = false;
    if (!r.ok) { err.textContent = errText(r.error); return; }
    store.set(ADS, { ...(store.get(ADS) || {}), [r.id]: r.token });
    say(r.status === 'wait' ? 'أُرسل، وينتظر موافقة الإدارة' : 'نُشر إعلانك');
    // بعد النشر: من يطابقه
    want = school ? { kind: 'school', from: p.from, to: p.to, day: '', at: '', flex: '', near: 0 }
      // بموقع: الجار من حي مجاور يطابق أيضاً
      : { kind: kind === 'offer' ? 'want' : 'offer', from: here ? '' : p.from, to: p.to, near: here ? p.rad : 0, day: p.daily ? '' : p.day, at: p.flex === 1440 ? '' : f.elements.at.value, flex: String(p.flex) };
    location.hash = '';
  };
}

// ─────────────── السائق من بطاقته ───────────────

const saveDriver = (r, tok) => {
  store.set(DRV, { ...(store.get(DRV) || {}), [r.card]: tok });
  store.set(CARDS, [...new Set([...(store.get(CARDS) || []), r.card])]);
};
function driverBox(r, tok) {
  const t = { live: ['أنت سائق مسجّل', 'إعلاناتك من هذا الجهاز تظهر باسم بطاقتك.'], sent: ['وصل طلبك', 'تظهر بطاقتك مع إعلاناتك بعد موافقة الإدارة.'], refused: ['لم تتم الموافقة', 'راسل إدارة الدليل.'] }[r.status];
  box.innerHTML = `${head('رفيق الدرب/السفر')}<div class="card"><h2>${t[0]}</h2><p><b>${esc(r.name)}</b> <bdi dir="ltr">${esc(formatPhone(r.phone))}</bdi></p><p class="mut">${t[1]}</p>
    <div class="acts"><a class="b main" href="#new=offer">أعلن مشواراً</a>${r.status === 'live' ? '<a class="b" href="#new=school">توصيل مدارس</a>' : ''}<button class="b sm" type="button" id="cp">رابطي لجهاز آخر</button></div></div>`;
  $('#cp').onclick = async () => {
    const u = `${location.origin}/darb/#a=${tok}`;
    try { await navigator.clipboard.writeText(u); say('نُسخ الرابط. لا ترسله لأحد'); } catch { open('انسخ الرابط', `<input dir="ltr" readonly value="${esc(u)}"><div class="acts"><button class="b" type="button" data-x>إغلاق</button></div>`, () => {}); }
  };
}
async function openDriver(tok) {
  const my = ++turn; const r = await call('rf_me', { p_token: tok });
  if (my !== turn) return;
  if (!r.ok) { failBox('رفيق الدرب/السفر', errText(r.error), () => openDriver(tok)); return; }
  saveDriver(r, tok); driverBox(r, tok);
}
async function enter(args, fn) {
  const my = ++turn;
  box.innerHTML = '<p class="mut">جارٍ التحميل…</p>';
  if (fn === 'rf_ask') {
    const mine = (store.get(DRV) || {})[args.p_card];
    if (mine) { const r = await call('rf_me', { p_token: mine }); if (my !== turn) return; if (r.ok && r.status !== 'refused') { driverBox(r, mine); return; } }
  }
  const r = await call(fn, { ...args, p_go: false });
  if (my !== turn) return;
  if (!r.ok) { failBox('رفيق الدرب/السفر', errText(r.error), ['rate', 'off'].includes(r.error) || !r.error ? () => enter(args, fn) : null); return; }
  box.innerHTML = `${head('رفيق الدرب/السفر')}<form class="card"><h2>${r.mode === 'take' ? 'التسجيل على جهاز آخر' : 'سجّل سائقاً'}</h2>
    <p style="margin:6px 0 12px">لبطاقة «${esc(r.name)}»${r.mode === 'take' ? ': فتحه هنا يغلقه هناك.' : ': تنشر مشاويرك باسمها، ويتصل بك الركاب مباشرة.'}</p>
    ${r.mode === 'take' ? '' : `<label>جوال واتساب<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(r.phone || '')}"></label>`}
    <p class="err" role="alert"></p><button class="b main full">${r.mode === 'take' ? 'افتحه هنا' : fn === 'rf_ask' ? 'أرسل الطلب' : 'سجّلني'}</button></form>`;
  const f = $('form', box);
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = $('.err', f); const b = $('button', f); const phone = f.phone ? normalizePhone(toLatinDigits(f.phone.value)) : '';
    if (f.phone && !isMobile(phone)) { err.textContent = ERR.mobile; return; }
    b.disabled = true;
    const x = await call(fn, { ...args, p_phone: phone, p_go: true });
    b.disabled = false;
    if (!x.ok) { err.textContent = errText(x.error); return; }
    saveDriver(x, x.token); history.replaceState(null, '', location.pathname); driverBox(x, x.token);
  };
}

function route() {
  if (dlg.open) dlg.close();
  if (location.hash === '#dir') { turn += 1; import('./places.js?v=2').then((x) => x.show(box)).catch(() => failBox('رفيق الدرب/السفر', errText(''), route)); scrollTo(0, 0); return; }
  const h = location.hash.slice(1); const m = h.match(/^(n|c|a|new)=([\w-]+)$/);
  card = /^[\w-]{22}$/.test(h) ? h : '';
  if (m && m[1] === 'new' && KIND[m[2]]) form(m[2]);
  else if (m && m[1] === 'n' && /^\d+$/.test(m[2])) enter({ p_card: Number(m[2]) }, 'rf_ask');
  else if (m && m[1] === 'c') enter({ p_owner: m[2] }, 'rf_card');
  else if (m && m[1] === 'a') { history.replaceState(null, '', location.pathname); openDriver(m[2]); }
  else home();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
route();
