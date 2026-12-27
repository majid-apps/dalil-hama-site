// «سيارات للبيع» (v1.50.0، migration 0058): برنامج مستقل لمعارض السيارات، قواعد فصله في docs/PROGRAMS.md.
//   /sayara/#رمز        سيارات معرض البطاقة، ثم كل المعارض بالبحث والسعر
//   /sayara/#رمز.رقم    سيارة بعينها    /sayara/#all   كل السيارات
//   /sayara/            لوحة صاحب المعرض المحفوظة على هذا الجهاز، وإلا فكل السيارات
//   /sayara/#n=رقم      من بطاقة: لا يظهر شيء قبل موافقة الإدارة    #c=رمز برابط صاحب الرقم    #a=رمز جهاز آخر
// لا يُحفظ عن الزائر شيء. لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, telHref, isMobile, normalizePhone, waHref } from '/assets/js/core.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const box = $('#box');
const dlg = $('#dlg');
const DESKS = 'dh:sayara';          // {رقم البطاقة: رمز اللوحة} على جهاز صاحبها
const CARDS = 'dh:sayara-cards';    // أرقام بطاقاته: يظهر له فيها زر لوحته في الدليل (app.js)
const KEPT = 'dh:sayara-kept';
const KEYS = 'dh:sayara-keys';      // {رمز صفحة البطاقة: رمز اللوحة}. به لا برقم البطاقة، فالرقم قد يتغير (0050)

const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً، أو اتصل به.',
  not_found: 'هذا الرابط لم يعد يعمل.',
  off: 'هذه الخدمة متوقفة حالياً. حاول لاحقاً.',
  gone: 'لا تعمل هذه الخدمة على هذه البطاقة.',
  closed: 'اكتمل عدد المشتركين المسموح حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09.',
  has_desk: 'لهذه البطاقة لوحة من جهاز آخر. إن كنت صاحبها فاطلب من إدارة الدليل رابطك الخاص.',
  owner: 'هذا الرابط لم يعد يعمل. اطلب من إدارة الدليل رابطاً جديداً.',
  expired: 'انتهت مدة هذا الرابط. اطلب من إدارة الدليل رابطاً جديداً.',
  bad: 'تحقق من المعلومات المكتوبة.',
  pics: 'وصل البرنامج إلى أقصى عدد من الصور. احفظ السيارة بلا صورة.',
  many: 'وصلت إلى أقصى عدد من السيارات المعروضة. احذف المباعة أولاً.',
  no_car: 'هذه السيارة حُذفت من جهاز آخر.',
};
const errText = (e) => ERR[e] || 'تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.';
const call = (fn, args = {}, opts) => rpc(fn, args, opts).catch(() => ({ ok: false }));
const amount = (s) => { const raw = toLatinDigits(s).replace(/[\s,٬.]/g, ''); return !raw ? 0 : /^[1-9]\d{0,11}$/.test(raw) ? Number(raw) : false; };

// الدفع بشام كاش: برنامج مستقل (/sham/) يُسأل برقم البطاقة. إن غاب أو لم يكن لصاحبها حساب فلا زر
const PAY = {};
const fillPay = () => document.querySelectorAll('[data-pay]:empty').forEach(async (n) => {
  const c = n.dataset.pay; PAY[c] ??= call('sm_of', { p_card: Number(c) }); const r = await PAY[c];
  if (!r.ok) { if (!r.error) delete PAY[c]; return; }
  if (!n.firstChild && /^[\w-]{22}$/.test(r.key)) n.innerHTML = `<a class="b full" style="margin-top:10px" href="/sham/#${r.key}${n.dataset.sum ? `=${n.dataset.sum}` : ''}">ادفع بشام كاش</a>`;
});
/** مكان الزر؛ sum المبلغ وno رقم الحجز يصلان إلى صفحة الدفع بعد # */
const payHtml = (card, sum = '', no = '') => { queueMicrotask(fillPay); return `<div data-pay="${Number(card)}" data-sum="${sum || no ? `${sum || ''}.${no}` : ''}"></div>`; };

let sayT;
function say(t) { const n = $('#say'); n.textContent = t; n.classList.add('on'); clearTimeout(sayT); sayT = setTimeout(() => n.classList.remove('on'), 2800); }
function open(title, html, onSubmit) {
  if (dlg.open) dlg.close();
  dlg.innerHTML = `<form><h2>${title}</h2>${html}<p class="err" role="alert"></p></form>`;
  dlg.onclick = (e) => { if (e.target.closest('[data-x]')) dlg.close(); };
  $('form', dlg).onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter || $('.main', dlg);
    $('.err', dlg).textContent = '';
    if (b) b.disabled = true;
    try { await onSubmit(e.target); } finally { if (b) b.disabled = false; }
  };
  dlg.showModal();
}
const formErr = (t) => { const n = $('.err', dlg); n.textContent = t; n.scrollIntoView({ block: 'nearest' }); };
const ask = (title, text, ok, bad = false) => new Promise((res) => {
  let yes = false;
  open(title, `<p>${text}</p><div class="acts"><button class="b ${bad ? 'bad' : 'main'}">${ok}</button><button class="b" type="button" data-x>رجوع</button></div>`, () => { yes = true; dlg.close(); });
  const done = () => { if (dlg.open) return; dlg.removeEventListener('close', done); res(yes); };   // إغلاق النافذة السابقة يصل متأخراً
  dlg.addEventListener('close', done);
});
async function copy(t, msg) {
  try { await navigator.clipboard.writeText(t); say(msg); } catch {
    open('انسخ الرابط', `<label>اضغط مطولاً على الرابط ثم «نسخ»<input dir="ltr" readonly value="${esc(t)}"></label><button class="b" type="button" data-x>إغلاق</button>`, () => {});
    $('input', dlg).select();
  }
}
const failBox = (title, text, again) => {
  box.innerHTML = `<div class="card stack"><h2>${title}</h2><p class="mut">${esc(text)}</p><div class="acts">${again ? '<button class="b main" type="button" id="again">إعادة المحاولة</button>' : ''}<a class="b" href="/">دليل حماة</a></div></div>`;
  if (again) $('#again').onclick = again;
};
const loading = () => { box.innerHTML = '<p class="mut">جارٍ التحميل…</p>'; };
const clean = (s, n = 80) => toLatinDigits(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const desks = () => { const d = store.get(DESKS); return d && typeof d === 'object' ? d : {}; };
const keys = () => { const d = store.get(KEYS); return d && typeof d === 'object' ? d : {}; };
/** بلا رمز: يحذف اللوحة. ورقم قديم للبطاقة نفسها يُحذف */
const setDesk = (card, tok, key) => {
  const d = desks(); const old = d[card]; Object.keys(d).forEach((c) => { if (tok && d[c] === tok) delete d[c]; }); if (tok) d[card] = tok; else delete d[card];
  const k = Object.fromEntries(Object.entries(keys()).filter(([, t]) => t !== (tok || old))); if (tok) k[key] = tok;
  store.set(DESKS, d); store.set(KEYS, k); store.set(CARDS, Object.keys(d).map(Number));
};

// ─────────────── السيارة ───────────────

const GEAR = { auto: 'أوتوماتيك', manual: 'عادي' };
const FUEL = { petrol: 'بنزين', diesel: 'مازوت', hybrid: 'هجين', electric: 'كهرباء', gas: 'غاز' };
const MAKES = ['كيا', 'هيونداي', 'تويوتا', 'نيسان', 'مازدا', 'ميتسوبيشي', 'هوندا', 'سوزوكي', 'شيفروليه', 'فورد', 'مرسيدس', 'BMW', 'أودي', 'فولكس فاجن', 'بيجو', 'رينو', 'سيتروين', 'فيات', 'أوبل', 'دايو', 'إيسوزو', 'لادا', 'سابا', 'شيري', 'جيلي', 'إم جي', 'دراجة نارية', 'شاحنة', 'ميكرو', 'بيك أب'];
const carName = (c) => [c.make, c.model, c.year].filter(Boolean).join(' ');
const priceText = (c) => (c.price ? `${fmtNum(c.price)} ل.س` : 'السعر عند السؤال');
const factsText = (c) => [c.km === null ? '' : `${fmtNum(c.km)} كم`, GEAR[c.gear], FUEL[c.fuel], c.color].filter(Boolean).join('، ');
const opts = (map, v, none) => `<option value="">${none}</option>${Object.entries(map).map(([k, t]) => `<option value="${k}"${k === v ? ' selected' : ''}>${t}</option>`).join('')}`;

// الصور تأتي واحدة واحدة عند ظهورها، وتبقى في الذاكرة
const PICS = new Map();
const picOf = (id, v, p_key) => { const k = `${id}.${v}`; if (!PICS.has(k)) PICS.set(k, call('cr_pic', { p_id: id, p_key }).then((r) => { if (!r.ok) PICS.delete(k); return r.ok && /^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(r.pic) ? r.pic : ''; })); return PICS.get(k); };
let eye;
function loadPics() {
  if (eye) eye.disconnect();
  const show = async (n) => { const d = await picOf(Number(n.dataset.pic), n.dataset.v, n.dataset.k); if (d) n.src = d; };
  if (!('IntersectionObserver' in window)) { $$('img[data-pic]').forEach(show); return; }
  eye = new IntersectionObserver((list) => list.forEach((x) => { if (x.isIntersecting) { eye.unobserve(x.target); show(x.target); } }), { rootMargin: '600px' });
  $$('img[data-pic]').forEach((n) => eye.observe(n));
}
/** key رمز صفحة المعرض: للمعاينة */
const picHtml = (c, key = c.key) => (c.pic ? `<img class="ph" alt="${esc(carName(c))}" data-pic="${Number(c.id)}" data-v="${esc(c.pic)}" data-k="${esc(key)}">` : '');
const carsWord = (n) => (n === 1 ? 'سيارة واحدة' : n === 2 ? 'سيارتان' : `${fmtNum(n)} ${n <= 10 ? 'سيارات' : 'سيارة'}`);

// ─────────────── الناس ───────────────

const F = { q: '', max: '', year: '', gear: '', sort: 'new' };

function people(key = '', id = 0) {
  let live = true; let R = null; let shown = 30; stop = () => { live = false; if (eye) eye.disconnect(); };
  const hay = (c) => `${carName(c)} ${c.shop} ${c.note} ${c.color}`.toLowerCase();
  const found = () => {
    const words = clean(F.q, 60).toLowerCase().split(' ').filter(Boolean); const max = amount(F.max); const year = Number(toLatinDigits(F.year));
    let l = R.list.filter((c) => words.every((w) => hay(c).includes(w)) && (!max || (c.price && c.price <= max)) && (!year || (c.year && c.year >= year)) && (!F.gear || c.gear === F.gear));
    if (F.sort === 'cheap') l = [...l].sort((a, b) => (a.price || 1e15) - (b.price || 1e15));
    else l = [...l].sort((a, b) => (b.key === key) - (a.key === key) || b.id - a.id);   // معرض البطاقة أولاً
    if (id) l = [...l].sort((a, b) => (b.id === id) - (a.id === id));
    return l;
  };
  const carHtml = (c) => {
    const link = `${location.origin}/sayara/#${c.key}.${c.id}`; const facts = factsText(c);
    return `<article class="card car${c.id === id ? ' hot' : ''}" data-car="${Number(c.id)}">${picHtml(c)}<div class="in"><b class="t1">${esc(carName(c))}</b><p class="price">${esc(priceText(c))}</p>${facts ? `<p>${esc(facts)}</p>` : ''}${c.note ? `<p class="mut">${esc(c.note)}</p>` : ''}
      ${c.state === 'held' ? '<span class="st wait">محجوزة</span>' : ''}<p class="mut">${esc([c.shop, c.area].filter(Boolean).join('، '))}</p>
      <div class="acts"><a class="b sm wa" target="_blank" rel="noopener" href="${esc(waHref(c.phone, `السلام عليكم، أسأل عن السيارة المعروضة في دليل حماة: ${carName(c)}، ${priceText(c)}\n${link}`))}">اسأل على واتساب</a><a class="b sm" href="${telHref(c.phone)}">اتصال</a><a class="b sm" target="_blank" rel="noopener" href="${esc(`https://wa.me/?text=${encodeURIComponent(`${carName(c)}، ${priceText(c)}\n${link}`)}`)}">مشاركة</a></div></div></article>`;
  };
  const list = () => {
    const l = found(); const n = $('#list'); if (!n) return;
    n.innerHTML = l.length ? `<p class="mut" style="margin-bottom:8px">${carsWord(l.length)}</p>${l.slice(0, shown).map(carHtml).join('')}${l.length > shown ? '<button class="b full" type="button" id="more">المزيد</button>' : ''}`
      : `<div class="card"><p>${R.list.length ? 'لا توجد سيارة بهذه المواصفات. خفّف البحث.' : 'لم تُعرض سيارات بعد.'}</p></div>`;
    loadPics();
  };
  const draw = () => {
    const s = R.shop; document.title = s ? `سيارات ${s.name}` : 'سيارات للبيع في حماة';
    box.innerHTML = `<div class="head"><div><h1>${s ? esc(s.name) : 'سيارات للبيع'}</h1><p class="mut">${s ? `${esc(s.address || '')}` : 'من معارض حماة المشتركة في الدليل'}</p></div>${s ? `<a class="b sm" href="${telHref(s.phone)}">اتصال</a>` : ''}</div>
      ${s && !s.live ? '<div class="note"><b>معاينة</b><p>لا يرى الناس هذه السيارات قبل موافقة إدارة الدليل.</p></div>' : ''}${s && s.paused ? '<div class="note"><p>العرض متوقف مؤقتاً. اتصل بصاحب المعرض.</p></div>' : ''}${s && s.note ? `<div class="note">${esc(s.note)}</div>` : ''}
      <div class="card"><div class="filters"><label class="wide">ابحث<input id="fq" autocomplete="off" placeholder="مثال: كيا ريو" value="${esc(F.q)}"></label><label>أعلى سعر (ل.س)<input id="fmax" inputmode="numeric" dir="ltr" value="${esc(F.max)}"></label><label>من سنة<input id="fyear" inputmode="numeric" dir="ltr" maxlength="4" value="${esc(F.year)}"></label>
        <label>ناقل الحركة<select id="fgear">${opts(GEAR, F.gear, 'الكل')}</select></label><label>الترتيب<select id="fsort"><option value="new"${F.sort === 'new' ? ' selected' : ''}>الأحدث</option><option value="cheap"${F.sort === 'cheap' ? ' selected' : ''}>الأرخص</option></select></label></div></div>
      <div id="list"></div>
      <p class="mut">السعر والمواصفات كما كتبها صاحب المعرض. عاين السيارة وأوراقها قبل أن تدفع أي مبلغ.</p>
      ${s ? `${payHtml(s.card)}<div class="acts" style="margin-top:12px"><a class="b" href="#all">كل المعارض</a><a class="b" href="/?l=${s.card}">البطاقة في دليل حماة</a></div>` : ''}`;
    list();
  };
  box.oninput = box.onchange = (e) => {
    const k = { fq: 'q', fmax: 'max', fyear: 'year', fgear: 'gear', fsort: 'sort' }[e.target.id]; if (!k) return;
    if (F[k] === e.target.value) return; F[k] = e.target.value; shown = 30; id = 0; list();
  };
  box.onclick = (e) => { if (e.target.id === 'more') { shown += 30; list(); } };
  const load = async () => {
    const r = await call('cr_list', { p_key: key || null, p_car: id || null }); if (!live) return;
    if (!r.ok) { failBox('تعذّر فتح الصفحة', errText(r.error), () => { loading(); load(); }); return; }
    R = r; if (key && !r.shop) { R.shop = null; say(ERR.gone); }
    draw(); if (id && !R.list.some((c) => c.id === id)) say('هذه السيارة لم تعد معروضة');
  };
  loading(); load();
}

// ─────────────── صاحب المعرض ───────────────

const setShrink = async (file) => {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    for (const [max, qual] of [[800, 0.72], [800, 0.55], [640, 0.55], [520, 0.5], [420, 0.45]]) {
      const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
      const d = c.toDataURL('image/jpeg', qual);
      if (d.length <= 45000) return d;
    }
  } catch { /* ليست صورة يفتحها المتصفح */ } finally { URL.revokeObjectURL(url); }
  return '';
};
const newCid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
const START = (r) => `<h1>اعرض سياراتك للبيع</h1><p>لبطاقة «${esc(r.name)}» في دليل حماة:</p><p>1. تضيف كل سيارة بصورة وسعر بالليرة ومواصفات.<br>2. يراها من يبحث في حماة كلها، ويسألك على واتساب.<br>3. تضغط «بيعت» فتختفي.</p>`;

function desk(tok, S = null) {
  let live = true; stop = () => { live = false; if (eye) eye.disconnect(); };
  const act = async (fn, args = {}) => {
    const r = await call(fn, { p_token: tok, ...args });
    if (!live) return '';
    if (!r.ok) {
      if (r.error === 'not_found') {
        live = false; if (dlg.open) dlg.close();
        const c = Object.keys(desks()).find((k) => desks()[k] === tok); if (c) setDesk(c);
        failBox('هذه اللوحة لم تعد تعمل هنا', 'تغيّر رابطها من جهاز آخر أو حُذفت. اطلب من إدارة الدليل رابطاً جديداً.');
      }
      return errText(r.error);
    }
    if (r.token) tok = r.token;
    if (r.key) { S = r; setDesk(S.card, tok, S.key); draw(); }
    return '';
  };
  const run = async (fn, args, msg) => { const er = await act(fn, args); if (er) say(er); else if (live && msg) say(msg); };
  const stale = () => S.cars.filter((c) => c.state !== 'sold' && c.days >= S.fresh - 5);
  const mineHtml = (c) => `<div class="card car" data-id="${Number(c.id)}">${picHtml(c, S.key)}<div class="in"><b class="t1">${esc(carName(c))}</b><p class="price">${esc(priceText(c))}</p>${factsText(c) ? `<p>${esc(factsText(c))}</p>` : ''}
    ${c.state === 'sold' ? '<span class="st no">بيعت</span>' : c.state === 'held' ? '<span class="st wait">محجوزة</span>' : c.days >= S.fresh ? '<span class="st no">مخفية: لم تؤكدها منذ مدة</span>' : '<span class="st">معروضة</span>'}
    <div class="acts">${c.state === 'sold' ? '<button class="b sm" type="button" data-do="on">أعدها للعرض</button>' : `<button class="b sm main" type="button" data-do="edit">تعديل</button><button class="b sm" type="button" data-do="${c.state === 'held' ? 'on' : 'held'}">${c.state === 'held' ? 'ألغِ الحجز' : 'محجوزة'}</button><button class="b sm" type="button" data-do="sold">بيعت</button>`}<button class="b sm bad" type="button" data-do="rm">حذف</button></div></div></div>`;
  const draw = () => {
    document.title = `سيارات ${S.name}`;
    const on = S.cars.filter((c) => c.state !== 'sold'); const sold = S.cars.filter((c) => c.state === 'sold');
    box.innerHTML = `${headHtml(S, 'معرض سيارات')}
      ${statusHtml(S, '', 'العرض متوقف مؤقتاً')}
      ${stale().length ? `<div class="note"><b>هل ما زالت كلها موجودة؟</b><p>السيارة التي لا تؤكدها ${fmtNum(S.fresh)} يوماً تختفي عن الناس.</p><div class="acts"><button class="b main" type="button" data-do="fresh">نعم، كلها موجودة</button></div></div>` : ''}
      <button class="b main full" type="button" data-do="add" style="margin-bottom:14px">أضف سيارة</button>
      ${on.map(mineHtml).join('') || '<div class="card"><p class="mut">لا سيارات معروضة بعد. اضغط «أضف سيارة».</p></div>'}
      ${sold.length ? `<details class="card"><summary>المباعة (${sold.length})</summary>${sold.map(mineHtml).join('')}</details>` : ''}
      ${S.status === 'sent' || S.status === 'refused' || S.paused ? '' : `<div class="note"><b>سياراتك تظهر للناس</b><p>المعروضة: ${fmtNum(on.filter((c) => c.days < S.fresh).length)}.</p></div>`}
      ${accountHtml(S, 'سياراتنا المعروضة للبيع')}`;
    loadPics();
  };
  const carOf = (el) => S.cars.find((c) => c.id === Number(el.closest('[data-id]').dataset.id));
  const edit = (c) => {
    const cid = c ? c.cid : newCid(); let pic; let busy = null; const had = !!(c && c.pic);
    open(c ? 'تعديل السيارة' : 'سيارة جديدة', `<div id="pv"></div><input type="file" accept="image/*" id="pic-in" hidden><div class="acts" style="margin-bottom:12px"><button class="b sm" type="button" id="pic-add"></button><button class="b sm bad" type="button" id="pic-del">إزالة الصورة</button></div>
      <label>الماركة<input name="make" maxlength="40" list="dl_make" autocomplete="off" value="${esc(c ? c.make : '')}"></label><datalist id="dl_make">${MAKES.map((m) => `<option value="${m}">`).join('')}</datalist>
      <label>الموديل (اختياري)<input name="model" maxlength="60" autocomplete="off" placeholder="ريو، أكسنت…" value="${esc(c ? c.model : '')}"></label>
      <div class="two"><label>سنة الصنع<input name="year" inputmode="numeric" dir="ltr" maxlength="4" value="${esc((c && c.year) || '')}"></label><label>العداد (كم)<input name="km" inputmode="numeric" dir="ltr" maxlength="9" value="${esc(c && c.km !== null ? c.km : '')}"></label></div>
      <div class="two"><label>ناقل الحركة<select name="gear">${opts(GEAR, c && c.gear, 'غير محدد')}</select></label><label>الوقود<select name="fuel">${opts(FUEL, c && c.fuel, 'غير محدد')}</select></label></div>
      <label>اللون (اختياري)<input name="color" maxlength="30" value="${esc(c ? c.color : '')}"></label>
      <label>السعر بالليرة السورية (اتركه فارغاً ليُسأل عنه)<input name="price" inputmode="numeric" dir="ltr" maxlength="17" value="${esc((c && c.price) || '')}"></label>
      <label>ملاحظة (اختياري)<textarea name="note" maxlength="200" placeholder="فحص كامل، بخ رش، فتحة سقف">${esc(c ? c.note : '')}</textarea></label>
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      if (busy && !(await busy)) { formErr('تعذّرت قراءة الصورة. جرّب صورة أخرى.'); busy = null; return; }   // صورة كبيرة ما زالت تُصغَّر
      const make = clean(f.make.value, 40); if (make.length < 2) { formErr('اكتب ماركة السيارة.'); f.make.focus(); return; }
      const num = (el, min, max, msg) => { const raw = toLatinDigits(el.value).replace(/[\s,٬.]/g, ''); if (!raw) return ''; const n = Number(raw); if (!/^\d+$/.test(raw) || n < min || n > max) { formErr(msg); el.focus(); return null; } return n; };
      const year = num(f.year, 1940, new Date().getFullYear() + 1, 'سنة الصنع غير صحيحة.'); if (year === null) return;
      const km = num(f.km, 0, 3000000, 'رقم العداد غير صحيح.'); if (km === null) return;
      const price = num(f.price, 1, 9999999999999, 'السعر غير صحيح.'); if (price === null) return;
      const p = { cid, make, model: clean(f.model.value, 60), year: String(year), km: String(km), gear: f.gear.value, fuel: f.fuel.value, color: clean(f.color.value, 30), price: String(price), note: clean(f.note.value, 200), ...(pic === undefined ? {} : { pic }) };
      const er = await act('cr_put', { p }); if (er) formErr(er); else if (live) { dlg.close(); say('حُفظت السيارة'); }
    });
    const pv = () => {
      const has = pic === undefined ? had : !!pic;
      $('#pv', dlg).innerHTML = !has ? '' : pic ? `<img alt="" src="${pic}">` : picHtml(c, S.key);
      if (has && !pic) loadPics();
      $('#pic-add', dlg).textContent = has ? 'غيّر الصورة' : 'أضف صورة'; $('#pic-del', dlg).hidden = !has;
    };
    $('#pic-add', dlg).onclick = () => $('#pic-in', dlg).click();
    $('#pic-del', dlg).onclick = () => { pic = ''; pv(); };
    $('#pic-in', dlg).onchange = async (e) => { const file = e.target.files[0]; if (!file) return; busy = setShrink(file); const d = await busy; if (!d) { busy = null; formErr('تعذّرت قراءة الصورة. جرّب صورة أخرى.'); return; } pic = d; $('.err', dlg).textContent = ''; pv(); };
    pv();
  };
  const ACT = {
    add: () => edit(null),
    edit: (el) => edit(carOf(el)),
    on: (el) => run('cr_do', { p_id: carOf(el).id, p_do: 'on' }, 'معروضة'),
    held: (el) => run('cr_do', { p_id: carOf(el).id, p_do: 'held' }, 'علّمتها محجوزة'),
    sold: async (el) => { const c = carOf(el); if (await ask('بيعت', `تختفي «${esc(carName(c))}» عن الناس وتُحذف صورتها.`, 'بيعت')) run('cr_do', { p_id: c.id, p_do: 'sold' }, 'مبروك البيع'); },
    rm: async (el) => { const c = carOf(el); if (await ask('حذف السيارة', `تُحذف «${esc(carName(c))}» نهائياً.`, 'حذف', true)) run('cr_do', { p_id: c.id, p_do: 'del' }, 'حُذفت'); },
    fresh: () => run('cr_fresh', {}, 'تأكدت كلها'),
    set: () => open('الإعدادات', `<label>جوال واتساب المعرض<input name="phone" type="tel" dir="ltr" maxlength="20" value="${esc(S.phone)}"></label>
      <label>ملاحظة للزبائن (اختياري)<input name="note" maxlength="160" placeholder="مثال: يمكن المعاينة بعد العصر" value="${esc(S.note)}"></label>
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="paused"${S.paused ? ' checked' : ''}><span>إيقاف العرض مؤقتاً<small>تختفي سياراتك والزر حتى تعيده</small></span></label>
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const p_phone = normalizePhone(f.phone.value);
      if (!isMobile(p_phone)) { formErr(ERR.mobile); return; }
      const er = await act('cr_set', { p_phone, p_note: toLatinDigits(f.note.value), p_paused: f.paused.checked });
      if (er) formErr(er); else if (live) { dlg.close(); say('حُفظت الإعدادات'); }
    }),
    ...panelActs({ S: () => S, tok: () => tok, act, run, draw: () => draw(), gone: () => {}, delText: 'يختفي الزر وتُحذف سياراتك وصورها نهائياً. بطاقتك في الدليل تبقى كما هي.' }),
  };
  box.onclick = (e) => { const b = live && e.target.closest('[data-do]'); if (b) { e.preventDefault(); ACT[b.dataset.do](b); } };
  if (S) { setDesk(S.card, tok, S.key); draw(); return; }
  loading();
  act('cr_me').then((er) => { if (er && live) failBox('تعذّر فتح لوحتك', er, () => { stop(); desk(tok); }); });
}

/** لوحة هذا الجهاز، وإلا فكل السيارات. all: قائمة اللوحات */
function home(all = false) {
  history.replaceState(null, '', location.pathname); clear();
  const ds = Object.entries(desks());
  if (ds.length === 1 && !all) { desk(ds[0][1]); return; }
  if (!ds.length) { people(); return; }
  let live = true; stop = () => { live = false; };
  document.title = 'لوحاتي';
  box.innerHTML = `<div class="head"><h1>لوحاتي</h1></div>${ds.map(([c, t]) => `<div class="card head"><h2 data-n="${esc(c)}">معرضي</h2><a class="b main" href="#a=${esc(t)}">افتح</a></div>`).join('')}<a class="b full" href="#all">كل السيارات المعروضة</a>`;
  ds.forEach(([c, t]) => call('cr_me', { p_token: t }).then((r) => { const n = live && box.querySelector(`[data-n="${c}"]`); if (r.ok && n) n.textContent = r.name; else if (r.error === 'not_found') setDesk(c); }));
}

// ─────────────── البداية ───────────────

/** من بطاقة الدليل: n رقم البطاقة (بموافقة الإدارة)، أو c رمز صاحب الرقم */
function enter({ card, owner }) {
  let live = true; stop = () => { live = false; };
  const fn = owner ? 'cr_card' : 'cr_ask';
  const go = async (p_go, p_phone = '') => {
    let r = null;
    // رابط صاحب الرقم لا يقول أي بطاقة: تُجرَّب لوحات هذا الجهاز ليعرف إن كانت لوحتها هنا
    for (const t of owner && !p_go ? [...Object.values(desks()), null] : [owner ? null : desks()[card] || null]) {
      r = await call(fn, { ...(owner ? { p_owner: owner } : { p_card: card }), p_token: t, p_phone, p_go });
      if (r.key && !r.token) r.token = t;
      if (r.mode === 'link') r = await call(fn, { p_owner: owner, p_token: t, p_go: true }).then((x) => (x.ok ? { ...x, token: t } : x));
      if (r.key || !r.ok) break;
    }
    if (!live) return '';
    if (r.ok && r.key) { history.replaceState(null, '', location.pathname); stop(); clear(); desk(r.token, r); return ''; }
    if (!r.ok) return r;
    form(r); return '';
  };
  const first = async () => { loading(); const r = await go(false); if (r) failBox('سيارات للبيع', errText(r.error), r.error && !['rate', 'off'].includes(r.error) ? null : first); };
  const form = (r) => {
    box.innerHTML = r.mode === 'take' ? `<form class="card stack"><h1>لوحتك مفتوحة على جهاز آخر</h1><p>لبطاقة «${esc(r.name)}» لوحة. فتحها هنا يوقفها على الجهاز الآخر. ما حُفظ على ذلك الجهاز وحده يبقى فيه.</p><p class="err" role="alert"></p><button class="b main full">افتحها هنا</button></form>`
      : `<form class="card stack">${START(r)}<label>جوال واتساب العمل<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(r.phone || '')}"></label>${owner ? '' : '<p class="mut">يظهر الزر على البطاقة بعد موافقة إدارة الدليل.</p>'}<p class="err" role="alert"></p><button class="b main full">${owner ? 'ابدأ' : 'أرسل الطلب'}</button></form>`;
    $('form', box).onsubmit = async (e) => {
      e.preventDefault(); const f = e.target; const err = $('.err', f); const b = $('button', f); err.textContent = '';
      const ph = f.phone ? normalizePhone(f.phone.value) : '';
      if (f.phone && !isMobile(ph)) { err.textContent = ERR.mobile; f.phone.focus(); return; }
      b.disabled = true; const x = await go(true, ph); b.disabled = false; if (x) err.textContent = errText(x.error);
    };
  };
  first();
}

/** أزرار مشتركة في اللوحة: نسخ الرابط وتغييره وحذف الزر */
const panelActs = (ctx) => ({
  send: () => ctx.run('cr_send', {}, 'وصل طلبك إلى الإدارة'),
  link: () => copy(`${location.origin}/sayara/#${ctx.S().key}`, 'نُسخ رابط صفحتك'),
  keep: () => copy(`${location.origin}/sayara/#a=${ctx.tok()}`, 'نُسخ رابط لوحتك. احفظه ولا ترسله لأحد'),
  kept: () => { store.set(KEPT, 1); ctx.draw(); },
  all: () => { stop(); home(true); },
  rotate: async () => { if (await ask('تغيير رابط لوحتك', 'القديم يتوقف على كل الأجهزة، ورابط صفحتك للناس يبقى يعمل.', 'تغيير')) { store.del(KEPT); ctx.run('cr_rotate', {}, 'تغيّر الرابط. انسخ الجديد واحفظه'); } },
  del: async () => {
    if (!(await ask('حذف الزر من بطاقتي', ctx.delText, 'حذف نهائي', true))) return;
    const er = await ctx.act('cr_delete'); if (er) { say(er); return; }
    const S = ctx.S(); stop(); ctx.gone(S); setDesk(S.card); store.del(KEPT); home(true); say('حُذف الزر من بطاقتك');
  },
});
/** حال الاشتراك في أعلى اللوحة، ورابط النسخ قبل أن يُحفظ */
const statusHtml = (S, live, paused) => `${S.status === 'sent' ? '<div class="note"><b>وصل طلبك إلى إدارة الدليل</b><p>جهّز لوحتك الآن. يظهر الزر على بطاقتك بعد الموافقة، وقد نتصل بك للتأكد.</p></div>'
  : S.status === 'refused' ? '<div class="note"><b>لم يُفعَّل الزر</b><p>لم توافق الإدارة. تواصل معها إن كنت صاحب العمل، أو أرسل من جديد.</p><div class="acts"><button class="b main" type="button" data-do="send">أرسل من جديد</button></div></div>'
    : S.paused ? `<div class="note"><b>${paused}</b><p>الزر مخفي عن الناس. شغّله من الإعدادات.</p></div>` : live}
  ${store.get(KEPT) ? '' : '<div class="note"><b>احفظ رابط لوحتك</b><p>لا توجد كلمة مرور. هذا الرابط وحده يعيد لك لوحتك إن غيّرت جوالك. لا ترسله لأحد.</p><div class="acts"><button class="b sm main" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="kept">حفظته</button></div></div>'}`;
const headHtml = (S, sub) => `<div class="head"><div><h1>${esc(S.name)}</h1><p class="mut">${sub}. <a href="/?l=${S.card}">البطاقة</a>، <a href="/sham/#s=${S.card}">شام كاش</a>${Object.keys(desks()).length > 1 ? '، <a href="#" data-do="all">لوحاتي</a>' : ''}</p></div><button class="b sm" type="button" data-do="set">إعدادات</button></div>`;
const accountHtml = (S, shareWord) => `${S.status === 'live' ? `<div class="card stack"><h2>رابط صفحتك لزبائنك</h2><div class="acts"><button class="b sm main" type="button" data-do="link">نسخ الرابط</button><a class="b sm wa" target="_blank" rel="noopener" href="${esc(`https://wa.me/?text=${encodeURIComponent(`${shareWord}، ${S.name}:\n${location.origin}/sayara/#${S.key}`)}`)}">واتساب</a></div></div>` : ''}
  <details class="card"><summary>حسابي</summary><div class="acts"><button class="b sm" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="rotate">تغيير رابط لوحتي</button><button class="b sm bad" type="button" data-do="del">حذف الزر من بطاقتي</button></div></details>`;

let stop = () => {};
function clear() { box.onclick = null; box.oninput = null; box.onsubmit = null; box.onchange = null; }
function route() {
  stop(); stop = () => {}; clear(); if (dlg.open) dlg.close(); window.scrollTo(0, 0);
  const h = location.hash.slice(1); const m = h.match(/^([ancrs])=([\w-]+)$/);
  if (m && m[1] === 'n' && /^\d+$/.test(m[2])) enter({ card: Number(m[2]) });
  else if (m && m[1] === 'c') enter({ owner: m[2] });
  else if (m && m[1] === 'a') { history.replaceState(null, '', location.pathname); desk(m[2]); }
  else if (/^[\w-]{22}(\.\d{1,9})?$/.test(h)) people(h.slice(0, 22), Number(h.slice(23)) || 0);
  else if (h === 'all') people();
  else home();
}
window.addEventListener('hashchange', route);
route();
