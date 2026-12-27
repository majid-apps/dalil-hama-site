// «احجز يومك» (v1.47.0، migration 0053): برنامج مستقل للصالات والمزارع والفنادق وتأجير السيارات والملاعب والتصوير والمناسبات، قواعد فصله في docs/PROGRAMS.md.
//   /hajz/#رمز      الزبون: تقويم بالأيام المتاحة، ثم رسالة واتساب
//   /hajz/#r=…      صاحب المكان: الرابط داخل رسالة الزبون، يفتح حجزه في اللوحة ومعه اسمه ورقمه. ما بعد # لا يصل إلى أي خادم
//   /hajz/          لوحة صاحب المكان المحفوظة على هذا الجهاز، أو حجوزات الزبون
//   /hajz/#n=رقم    «استقبل الحجوزات» من بطاقة: لا يظهر شيء قبل موافقة الإدارة
//   /hajz/#c=رمز    صاحب البطاقة برابط صاحب الرقم من الإدارة: بلا موافقة ثانية
//   /hajz/#a=رمز    فتح اللوحة على جهاز آخر
// الاسم والرقم والمناسبة والعربون لا تصل إلى الخادم. لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, telHref, isMobile, normalizePhone, waHref } from '/assets/js/core.js';
import { KINDS } from './catalog.js?v=1';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const box = $('#box');
const dlg = $('#dlg');
const DESKS = 'dh:hajz';          // {رقم البطاقة: رمز اللوحة} على جهاز صاحب المكان
const CARDS = 'dh:hajz-cards';    // أرقام بطاقاته: يظهر له فيها زر لوحته في الدليل (app.js)
const KEYS = 'dh:hajz-keys';      // {رمز صفحة البطاقة: رمز اللوحة}. الجواب به لا برقم البطاقة، فالرقم قد يتغير (0050)
const WHO = 'dh:hajz-who';        // {رمز الصفحة:رقم الحجز: {n، p، t، e}} أسماء الزبائن على جهاز صاحب المكان وحده
const KEPT = 'dh:hajz-kept';
const MY = 'dh:hajz-my';          // حجوزات الزبون على جهازه
const ME = 'dh:hajz-me';          // اسمه ورقمه
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً، أو اتصل به.',
  not_found: 'هذا الرابط لم يعد يعمل.',
  off: 'هذه الخدمة متوقفة حالياً. حاول لاحقاً أو اتصل به.',
  gone: 'لا تستقبل هذه البطاقة الحجوزات.',
  closed: 'اكتمل عدد المشتركين المسموح حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09. تصل إليه الحجوزات على واتساب.',
  has_desk: 'لهذه البطاقة لوحة من جهاز آخر. إن كنت صاحبها فاطلب من إدارة الدليل رابطك الخاص.',
  not_yet: 'لم يبدأ صاحب البطاقة استقبال الحجوزات بعد.',
  paused: 'الحجز من هنا متوقف مؤقتاً. اتصل به.',
  taken: 'لم يعد هذا الموعد متاحاً. اختر غيره.',
  full: 'هذا الموعد محجوز.',
  bad: 'تحقق من المعلومات المكتوبة.',
  units: 'تحقق من القائمة: لكل سطر اسم لا يتكرر، وعدد من 1 إلى 200، وسعر بالأرقام أو فارغ.',
  parts: 'تحقق من الفترات: لا تتكرر، ولا تزيد الواحدة على 24 ساعة.',
  unit_busy: 'حذفت ما له حجوزات قادمة. اعتذر عنها أولاً، أو أبقه في القائمة.',
  kind_busy: 'لا يتغير هذا النوع وعندك حجوزات قادمة.',
  no_booking: 'هذا الحجز لم يعد موجوداً. ألغاه الزبون.',
  empty: 'أكمل الإعداد أولاً.',
  owner: 'هذا الرابط لم يعد يعمل. اطلب من إدارة الدليل رابطاً جديداً.',
  expired: 'انتهت مدة هذا الرابط. اطلب من إدارة الدليل رابطاً جديداً.',
};
const errText = (e) => ERR[e] || 'تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.';
const call = (fn, args = {}, opts) => rpc(fn, args, opts).catch(() => ({ ok: false }));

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
const clean = (s, n = 80) => toLatinDigits(s).replace(/\s+/g, ' ').trim().slice(0, n);
const kindOf = (k) => (Object.hasOwn(KINDS, k) ? KINDS[k] : KINDS.hall);
/** مبلغ مكتوب بأي صيغة ← أرقام فقط. النقطة والفاصلة تفصلان الآلاف وحدها («25.000»)، فالكسر («12.5») يُرفض ولا يصير 125 */
const whole = (s) => { const t = toLatinDigits(s).replace(/[\s٬\u200e\u200f]/g, ''); return /^\d{1,3}([.,،٫]\d{3})+$/.test(t) ? t.replace(/[.,،٫]/g, '') : t; };
/** سعر مكتوب: رقم، أو null إن كان فارغاً، أو false إن كان خطأ */
const amount = (s) => { const raw = whole(s); return !raw ? null : /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : false; };
const cash = (x) => `${fmtNum(x)} ل.س`;
/** يفتح واتساب من ضغطة المستخدم نفسها؛ وإن منع المتصفح النافذة ففي الصفحة نفسها */
const goWa = (phone, text) => { const u = waHref(phone, text); const w = window.open(u, '_blank'); if (w) w.opener = null; else location.href = u; };

dlg.addEventListener('input', () => { const x = $('.err', dlg); if (x) x.textContent = ''; });

// ─────────────── الأيام والأوقات ───────────────

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const utc = (d) => new Date(`${d}T00:00:00Z`);
const isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(+utc(d));
const dayText = (d) => (isDay(d) ? new Intl.DateTimeFormat('ar-SY-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(utc(d)).replace(/\u200f/g, '') : '');
const addDays = (d, n) => { const x = utc(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const near = (d) => (d === today() ? `اليوم ${dayText(d)}` : d === addDays(today(), 1) ? `غداً ${dayText(d)}` : dayText(d));
const between = (a, b) => Math.round((utc(b) - utc(a)) / 864e5);
const monthName = (d) => new Intl.DateTimeFormat('ar-SY-u-nu-latn', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utc(d)).replace(/\u200f/g, '');
const clock = (m) => { const h = Math.floor(m / 60) % 24; const x = m % 60; return `${h % 12 || 12}${x ? `:${String(x).padStart(2, '0')}` : ''} ${h < 4 ? 'ليلاً' : h < 12 ? 'صباحاً' : h < 15 ? 'ظهراً' : h < 18 ? 'عصراً' : h < 24 ? 'مساءً' : ''}`; };
const hours = (a, b) => (b - a === 1440 ? `24 ساعة من ${clock(a)}` : `${clock(a)} إلى ${b === 1440 ? '12 ليلاً' : clock(b)}${b >= 1680 ? ' من اليوم التالي' : ''}`);   // «9 صباحاً إلى 8 صباحاً» وحدها تُقرأ خطأ
const partText = (p) => (p.n ? `${p.n}، ${hours(p.a, p.b)}` : hours(p.a, p.b));
/** «3 ليالٍ» حسب النوع */
const span = (K, n) => (n === 1 ? K.one[0] : n === 2 ? K.one[1] : n <= 10 ? `${n} ${K.one[2]}` : `${n} ${K.one[3]}`);
const whenText = (K, x) => (K.nights ? `${dayText(x.day)} إلى ${dayText(x.till)}، ${span(K, between(x.day, x.till))}` : `${dayText(x.day)}، ${partText({ n: x.part, a: x.a, b: x.b })}`);

/** كم يبقى من صنف طوال مدى؟ مثل hajz.free في القاعدة. busy: [الصنف أو 0، من، إلى، العدد] بالدقائق من أول اليوم الحالي */
function freeOf(busy, u, s, e) {
  const x = busy.filter((b) => b[2] > s && b[1] < e && (!b[0] || b[0] === u.i));
  if (x.some((b) => !b[0])) return 0;
  return u.q - Math.max(0, ...[s, ...x.map((b) => b[1]).filter((t) => t > s)].map((t) => x.reduce((n, b) => n + (b[1] <= t && b[2] > t ? b[3] : 0), 0)));
}
/** شهر واحد، يبدأ أسبوعه السبت. at(يوم): {c صنف اللون، off لا يُضغط، t نص قارئ الشاشة، n ما يُكتب تحت الرقم} */
function monthHtml(first, min, max, at) {
  const y = utc(first); const days = new Date(Date.UTC(y.getUTCFullYear(), y.getUTCMonth() + 1, 0)).getUTCDate(); const lead = (y.getUTCDay() + 1) % 7;
  const cells = Array.from({ length: days }, (_, i) => { const d = addDays(first, i); const x = at(d); return `<button type="button" class="d ${x.c || ''}" data-day="${d}"${x.off ? ' disabled' : ''} aria-label="${esc(`${dayText(d)}${x.t ? `، ${x.t}` : ''}`)}">${i + 1}${x.n ? `<small>${x.n}</small>` : ''}</button>`; });
  return `<div class="bar"><button class="b sm" type="button" data-mon="-1" aria-label="الشهر السابق"${first <= min ? ' disabled' : ''}>السابق</button><b>${esc(monthName(first))}</b><button class="b sm" type="button" data-mon="1" aria-label="الشهر التالي"${addDays(first, days) > max ? ' disabled' : ''}>التالي</button></div>
    <div class="cal">${['سبت', 'أحد', 'اثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة'].map((x) => `<span>${x}</span>`).join('')}${lead ? `<i style="grid-column:span ${lead}"></i>` : ''}${cells.join('')}</div>`;
}
const monthOf = (d) => `${d.slice(0, 7)}-01`;
const moveMonth = (first, n) => { const x = utc(first); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10); };

// ─────────────── الرابط داخل الرسالة: ما بعد # لا يصل إلى أي خادم ───────────────

const pack = (o) => { let s = ''; new TextEncoder().encode(JSON.stringify(o)).forEach((b) => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
/** كتبه غيرنا: يُقبل بشكله فقط، ويُهرَّب عند العرض */
function unpack(t) {
  try {
    const [key, no, n, p, x] = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    return /^[\w-]{22}$/.test(key) && /^\d{5}$/.test(no) && /^\+?\d{9,15}$/.test(p) ? { key, no: Number(no), n: clean(n, 60), p, t: clean(x, 300) } : null;
  } catch { return null; }
}

// ─────────────── الزبون ───────────────

const myList = () => (Array.isArray(store.get(MY)) ? store.get(MY).filter((b) => b && b.code && Object.hasOwn(KINDS, b.kind)) : []);
const saveMine = (b) => store.set(MY, [b, ...myList().filter((x) => x.code !== b.code)].slice(0, 20));
const dropMine = (code) => store.set(MY, myList().filter((x) => x.code !== code));
const past = (b) => (kindOf(b.kind).nights ? b.till : b.day) < today();
const ST = { hold: ['لم يُرسل بعد', 'wait'], new: ['بانتظار التأكيد', 'wait'], ok: ['مؤكد', ''], no: ['اعتذر صاحب المكان', 'no'], gone: ['انتهت المهلة', 'no'], lost: ['لم يعد موجوداً', 'no'] };
const whatOf = (b) => [b.many || kindOf(b.kind).nights ? `${b.unit}${b.qty > 1 ? ` (${b.qty})` : ''}` : '', whenText(kindOf(b.kind), b)].filter(Boolean);
const mineHtml = (b) => {
  const [t, c] = ST[b.st] || ST.lost; const K = kindOf(b.kind);
  return `<div class="card" data-code="${esc(b.code)}"><h2>${esc(b.name)}</h2><span class="st ${c}">${t}</span>${whatOf(b).map((x) => `<p>${esc(x)}</p>`).join('')}<p class="mut">رقم الحجز <bdi dir="ltr">${b.no}</bdi></p>
    ${b.st === 'hold' ? '<p style="margin-top:8px">بقيت خطوة: أرسل الرسالة خلال ربع ساعة ليصل حجزك.</p>' : b.st === 'new' ? '<p class="mut" style="margin-top:4px">يصلك التأكيد على واتساب، وتجده هنا أيضاً.</p>' : b.st === 'gone' ? '<p class="mut" style="margin-top:4px">لم يصل تأكيد، فصار الموعد متاحاً لغيرك.</p>' : ''}
    ${b.st === 'ok' && b.cost && b.card ? payHtml(b.card, b.cost, b.no) : ''}
    <div class="acts" style="margin-top:12px">${b.st === 'hold' ? '<button class="b main full" type="button" data-m="send">أرسل على واتساب</button>' : ''}${b.st === 'gone' || b.st === 'no' || b.st === 'lost' ? `<a class="b main" href="#${esc(b.key)}" data-m="hide">اختر موعداً آخر</a>` : `${b.st === 'hold' ? '' : `<a class="b wa" target="_blank" rel="noopener" href="${esc(waHref(b.phone, `السلام عليكم، بخصوص الحجز رقم ${b.no}، ${whenText(K, b)}:`))}">واتساب</a>`}<button class="b" type="button" data-m="cancel">إلغاء الحجز</button>`}${['ok', 'hold', 'new'].includes(b.st) && !past(b) ? '' : '<button class="b" type="button" data-m="hide">إخفاء</button>'}</div></div>`;
};
/** حال حجوزاتي من الخادم. بلا إنترنت: كما كانت */
const freshMine = async (key = null) => {
  await Promise.all(myList().filter((b) => (!key || b.key === key) && !['no', 'lost'].includes(b.st)).map(async (b) => {
    const r = await call('hj_mine', { p_code: b.code });
    const cur = myList().find((x) => x.code === b.code); if (!cur) return;
    const st = r.ok ? r.st : r.error === 'not_found' ? 'lost' : cur.st;
    if (st !== cur.st) store.set(MY, myList().map((x) => (x.code === b.code ? { ...x, st } : x)));
  }));
  return myList().filter((b) => !key || b.key === key);
};
/** أزرار بطاقة الحجز. after(): يعيد رسم الصفحة */
async function mineClick(e, after) {
  const el = e.target.closest('[data-m]'); if (!el) return;
  const code = el.closest('[data-code]').dataset.code; const b = myList().find((x) => x.code === code); if (!b) return;
  if (el.dataset.m === 'hide') { dropMine(code); after(); return; }
  if (el.dataset.m === 'send') {
    const me = store.get(ME) || {}; const K = kindOf(b.kind); const w = whatOf(b);
    goWa(b.phone, [`السلام عليكم، أريد الحجز في ${b.name}:`, ...w, ...(b.ask || []), b.cost ? `السعر المكتوب: ${cash(b.cost)}` : '', `الاسم: ${me.name}`, `الهاتف: ${me.phone}`, `رقم الحجز: ${b.no}`, '', `من دليل حماة. لصاحب ${K.nights ? 'العمل' : 'المكان'}، للتأكيد أو الاعتذار:`,
      `${location.origin}/hajz/#r=${pack([b.key, b.no, me.name, me.phone, (b.ask || []).join('، ')])}`].filter((x, i, l) => x || l[i - 1]).join('\n'));
    el.disabled = true; const r = await call('hj_sent', { p_code: code }); el.disabled = false;
    if (r.ok) saveMine({ ...b, st: r.st }); else if (r.error === 'taken' || r.error === 'not_found') { saveMine({ ...b, st: 'gone' }); say(ERR.taken); } else say('إن وصلت الرسالة فاضغط الإرسال ثانية بعد عودة الإنترنت');
    after(); return;
  }
  if (el.dataset.m === 'cancel') {
    if (!(await ask('إلغاء الحجز', 'يصير الموعد متاحاً لغيرك.', 'إلغاء الحجز', true))) return;
    const r = await call('hj_cancel', { p_code: code }); if (!r.ok) { say(errText(r.error)); return; }
    dropMine(code); after();
    if (b.st === 'hold') say('أُلغي الحجز');
    else open('أُلغي الحجز', `<p>أخبر صاحب المكان حتى لا ينتظرك.</p><div class="acts"><a class="b wa" target="_blank" rel="noopener" data-x href="${esc(waHref(b.phone, `السلام عليكم، ألغيت الحجز رقم ${b.no}، ${whenText(kindOf(b.kind), b)}. شكراً لكم.`))}">أخبره على واتساب</a><button class="b" type="button" data-x>إغلاق</button></div>`, () => {});
  }
}

function customer(key) {
  let live = true; let v = null; let K = null; let mine = []; let unit = 0; let mon = ''; let from = ''; let till = ''; let part = null; let qty = 1;
  stop = () => { live = false; };
  const U = () => v.units.find((u) => u.i === unit) || v.units[0];
  const di = (d) => between(v.today, d) * 1440;
  const last = () => addDays(v.today, v.ahead - 1);
  const freeNight = (d) => freeOf(v.busy, U(), di(d), di(d) + 1440);
  const freePart = (d, p) => (di(d) + p.a < v.from ? 0 : freeOf(v.busy, U(), di(d) + p.a, di(d) + p.b));
  const closed = (d) => d < v.today || d > last() || (!K.nights && v.off.includes(utc(d).getUTCDay()));
  const left = (d) => (closed(d) ? 0 : K.nights ? freeNight(d) : v.parts.filter((p) => freePart(d, p) > 0).length);
  const rangeFree = () => (from && till ? freeOf(v.busy, U(), di(from), di(till)) : 0);
  const cell = (d) => {
    const n = left(d); const sel = d === from || d === till || (from && till && d > from && d < till);
    // يوم خروج: يكفي أن تكون الليالي قبله خالية
    const out = K.nights && from && !till && d > from && between(from, d) <= 90 && d <= addDays(last(), 1) && freeOf(v.busy, U(), di(from), di(d)) > 0;
    const total = K.nights ? 1 : v.parts.length;
    return { c: `${sel ? 'on' : closed(d) && !out ? 'out' : !n && !out ? 'full' : !K.nights && n < total ? 'some' : 'ok'}`, off: !n && !out, t: sel ? 'مختار' : closed(d) ? 'غير متاح' : !n ? 'محجوز' : 'متاح' };
  };
  const cost = () => (U().p ? U().p * (K.nights ? between(from, till) * qty : 1) : 0);
  const drawPick = () => {
    const u = U(); const max = rangeFree(); qty = Math.max(1, Math.min(qty, max || 1));
    $('#pick').innerHTML = `${v.units.length > 1 ? `<div class="card"><h2 style="margin-bottom:10px">${K.what}</h2><div class="chips">${v.units.map((x) => `<label><input type="radio" name="unit" value="${x.i}"${x.i === u.i ? ' checked' : ''}><span>${esc(x.n)}${x.p ? `<small>${cash(x.p)} ${K.per}</small>` : ''}</span></label>`).join('')}</div></div>` : ''}
      <div class="card"><h2 style="margin-bottom:10px">${K.nights ? (from && !till ? `اختر يوم ${K.to}` : `اختر يوم ${K.from}`) : 'اختر اليوم'}</h2>${monthHtml(mon, monthOf(v.today), last(), cell)}
        <p class="key"><span class="ok">متاح</span>${K.nights ? '' : '<span class="some">بقي بعضه</span>'}<span class="full">محجوز</span></p>
        ${from && !K.nights ? `<h3>${esc(near(from))}</h3><div class="times">${v.parts.map((p, i) => { const f = freePart(from, p) > 0; return `<button class="t" type="button" data-part="${i}" aria-pressed="${part === i}"${f ? '' : ' disabled'}><b>${esc(p.n || hours(p.a, p.b))}</b><small>${f ? (p.n ? hours(p.a, p.b) : 'متاح') : di(from) + p.a < v.from ? 'مضى وقته' : 'محجوز'}</small></button>`; }).join('')}</div>` : ''}
        ${K.nights && from && till ? `<h3>${span(K, between(from, till))}</h3><p>${K.from} ${esc(dayText(from))}<br>${K.to} ${esc(dayText(till))}</p>${max > 1 ? `<label style="margin-top:12px">${K.many}<select name="qty">${Array.from({ length: Math.min(max, 10) }, (_, i) => `<option${i + 1 === qty ? ' selected' : ''}>${i + 1}</option>`).join('')}</select></label>` : ''}` : ''}
        ${(K.nights ? from && till : part !== null) ? `${u.p ? `<p style="margin-top:12px"><b>${cash(cost())}</b> <span class="mut">السعر كما كتبه صاحب المكان، ويؤكده لك.</span></p>` : ''}<button class="b main full" type="button" id="go" style="margin-top:12px">احجز</button>` : ''}</div>`;
  };
  const draw = () => {
    const y = window.scrollY; document.title = `${K.open}، ${v.name}`;
    box.innerHTML = `<div class="head"><div><h1>${esc(v.name)}</h1>${v.address ? `<p class="mut">${esc(v.address)}</p>` : ''}</div><a class="b sm" href="${telHref(v.phone)}">اتصال</a></div>
      ${mine.map(mineHtml).join('')}${v.live ? '' : `<div class="note"><b>معاينة</b><p>${ERR.not_yet}</p></div>`}${v.note ? `<div class="note">${esc(v.note)}</div>` : ''}
      ${v.paused ? `<div class="card"><p>${ERR.paused}</p></div>` : !v.units.length || (!K.nights && !v.parts.length) ? '' : `<div id="pick"></div>${v.units.length === 1 && U().p ? `<p class="mut" style="margin:0 2px 12px">السعر: ${cash(U().p)} ${K.per}</p>` : ''}`}
      ${payHtml(v.card)}
      <p class="mut" style="text-align:center"><a href="/?l=${v.card}">البطاقة في دليل حماة</a></p>`;
    if ($('#pick')) drawPick();
    window.scrollTo(0, y);
  };
  const load = async (quiet = false) => {
    const [r, m] = await Promise.all([call('hj_view', { p_key: key }), freshMine(key)]); if (!live) return;
    if (!r.ok) { if (!quiet || r.error) { if (dlg.open) dlg.close(); failBox('تعذّر فتح الصفحة', errText(r.error), () => { loading(); load(); }); } return; }
    v = r; K = kindOf(v.kind); mine = m; if (!mon) mon = monthOf(v.today);
    if (!v.units.some((u) => u.i === unit)) unit = v.units[0] ? v.units[0].i : 0;
    // ما اختاره وأُخذ أثناء ذلك يُلغى
    if (from && (K.nights ? till && rangeFree() < 1 : closed(from))) { from = ''; till = ''; }
    if (part !== null && (!from || !v.parts[part] || freePart(from, v.parts[part]) < 1)) part = null;
    draw();
  };
  const book = () => {
    const me = store.get(ME) || {}; const u = U(); const p = K.nights ? null : v.parts[part];
    const args = { p_key: key, p_unit: u.i, p_day: from, p_till: K.nights ? till : null, p_a: p ? p.a : null, p_b: p ? p.b : null, p_qty: K.nights ? qty : 1 }; const price = cost();
    open('تأكيد الحجز', `<p class="when">${v.units.length > 1 || K.nights ? `${esc(u.n)}${args.p_qty > 1 ? ` (${args.p_qty})` : ''}<br>` : ''}${esc(whenText(K, { day: from, till, part: p && p.n, a: p && p.a, b: p && p.b }))}${price ? `<br>${cash(price)}` : ''}</p>
      ${K.ask.map((q) => `<label>${q.l}${q.o ? `<select name="q_${q.k}">${q.o.map((x) => `<option>${x}</option>`).join('')}</select>` : `<input name="q_${q.k}" maxlength="120" autocomplete="off" placeholder="${esc(q.ph)}">`}</label>`).join('')}
      <label>الاسم<input name="name" maxlength="60" autocomplete="name" value="${esc(me.name || '')}"></label><label>رقم الجوال<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(me.phone || '')}"></label>
      <p class="mut">${K.tip} اسمك ورقمك لا يُحفظان في الدليل.</p><div class="acts"><button class="b main">احجز</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const name = clean(f.name.value, 60); const phone = normalizePhone(f.phone.value);
      if (name.length < 2) { formErr('اكتب اسمك.'); f.name.focus(); return; }
      if (!/^\+?\d{9,15}$/.test(phone)) { formErr('اكتب رقم جوال صحيحاً ليصلك التأكيد.'); f.phone.focus(); return; }
      store.set(ME, { name, phone });
      const said = K.ask.map((q) => { const x = clean(f[`q_${q.k}`].value, 120); return x ? `${q.l.replace(/ \(اختياري\)|؟/g, '')}: ${x}` : ''; }).filter(Boolean);
      const r = await call('hj_book', args); if (!live) return;
      if (!r.ok) { if (r.error === 'taken') { dlg.close(); say(ERR.taken); load(true); } else formErr(errText(r.error)); return; }
      saveMine({ ...r, ok: undefined, ask: said, cost: price, card: v.card }); dlg.close(); from = ''; till = ''; part = null; qty = 1;
      mine = myList().filter((b) => b.key === key); draw(); window.scrollTo(0, 0); load(true);
    });
  };
  box.onchange = (e) => {
    if (e.target.name === 'unit') { unit = Number(e.target.value); if (K.nights ? from && ((till && rangeFree() < 1) || freeNight(from) < 1) : from && !left(from)) { from = ''; till = ''; } part = null; drawPick(); $(`[name=unit][value="${unit}"]`).focus(); }
    if (e.target.name === 'qty') { qty = Number(e.target.value); drawPick(); }
  };
  box.onclick = (e) => {
    const m = e.target.closest('[data-mon]'); if (m) { mon = moveMonth(mon, Number(m.dataset.mon)); drawPick(); return; }
    const d = e.target.closest('[data-day]');
    if (d) {
      const x = d.dataset.day;
      if (!K.nights) { from = x; part = null; const l = v.parts.map((p, i) => (freePart(x, p) > 0 ? i : -1)).filter((i) => i >= 0); if (l.length === 1) [part] = l; }
      else if (from && !till && x > from && freeOf(v.busy, U(), di(from), di(x)) > 0 && between(from, x) <= 90) till = x;
      else if (left(x)) { from = x; till = ''; }
      drawPick(); const n = $(`[data-day="${x}"]`); if (n) n.focus({ preventScroll: true });
      return;
    }
    const p = e.target.closest('[data-part]'); if (p) { part = Number(p.dataset.part); drawPick(); $(`[data-part="${part}"]`).focus({ preventScroll: true }); return; }
    if (e.target.id === 'go') { if (v.live) book(); else say(ERR.not_yet); return; }
    mineClick(e, () => { if (!live) return; mine = myList().filter((b) => b.key === key); draw(); load(true); });
  };
  loading(); load(); onBack = () => { if (live && v && !dlg.open) load(true); };
}

// ─────────────── صاحب المكان ───────────────

const desks = () => { const d = store.get(DESKS); return d && typeof d === 'object' ? d : {}; };
const keys = () => { const d = store.get(KEYS); return d && typeof d === 'object' ? d : {}; };
/** بلا رمز: يحذف اللوحة. ورقم قديم للبطاقة نفسها يُحذف */
const setDesk = (card, tok, key) => {
  const d = desks(); const old = d[card]; Object.keys(d).forEach((c) => { if (tok && d[c] === tok) delete d[c]; }); if (tok) d[card] = tok; else delete d[card];
  const k = Object.fromEntries(Object.entries(keys()).filter(([, t]) => t !== (tok || old))); if (tok) k[key] = tok;
  store.set(DESKS, d); store.set(KEYS, k); store.set(CARDS, Object.keys(d).map(Number));
};

const whoAll = () => { const d = store.get(WHO); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; };
const whoOf = (key, no) => whoAll()[`${key}:${no}`] || {};
/** أسماء الزبائن على هذا الجهاز. ما انتهى منذ شهرين يُحذف عند الامتلاء. يعيد false إن رفض المتصفح الحفظ */
function keepWho(key, no, x) {
  const all = whoAll(); const k = `${key}:${no}`; all[k] = { ...all[k], ...x, at: Date.now() };
  const old = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 800);
  return store.set(WHO, Object.fromEntries(old));
}
const NOKEEP = 'لم يُحفظ الاسم. ذاكرة المتصفح ممتلئة أو التصفح خفي.';
const toTime = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fromTime = (s) => { const m = /^(\d\d):(\d\d)/.exec(s); return m ? Number(m[1]) * 60 + Number(m[2]) : NaN; };

function desk(tok, S = null, focus = null) {
  let live = true; let mon = ''; let day = ''; stop = () => { live = false; };
  const act = async (fn, args = {}) => {
    const r = await call(fn, { p_token: tok, ...args });
    if (!live) return { error: '' };
    if (!r.ok) {
      if (r.error === 'not_found') {
        live = false; if (dlg.open) dlg.close();
        const c = Object.keys(desks()).find((k) => desks()[k] === tok); if (c) setDesk(c);
        failBox('هذه اللوحة لم تعد تعمل هنا', 'تغيّر رابطها من جهاز آخر أو حُذفت. اطلب من إدارة الدليل رابطاً جديداً.');
      }
      return { error: errText(r.error), code: r.error };
    }
    if (r.token) tok = r.token;
    if (r.key) { S = r; setDesk(S.card, tok, S.key); draw(); }
    return r;
  };
  const K = () => kindOf(S.kind);
  const di = (d) => between(S.today, d) * 1440;
  const unitOf = (i) => S.units.find((u) => u.i === i) || { n: 'محذوف من القائمة' };
  /** الحجز بصيغة whenText */
  const whenOf = (b) => { const day0 = addDays(S.today, Math.floor(b.s / 1440)); return whenText(K(), { day: day0, till: addDays(S.today, Math.floor(b.e / 1440)), part: b.part, a: b.s - di(day0), b: b.e - di(day0) }); };
  const shut = (b) => { const a = addDays(S.today, Math.floor(b.s / 1440)); const z = addDays(S.today, b.e / 1440 - 1); return a === z ? dayText(a) : `${dayText(a)} إلى ${dayText(z)}`; };
  const isOn = (b, d) => b.s < di(d) + 1440 && b.e > di(d) && (K().nights || !b.u || Math.floor(b.s / 1440) * 1440 === di(d));
  const itemHtml = (b) => {
    const w = whoOf(S.key, b.no); const wait = b.st === 'new';
    if (!b.u) return `<div class="job" data-b="${b.id}"><b>مغلق</b><p>${esc(shut(b))}</p><div class="acts"><button class="b sm" type="button" data-do="undo">افتحه</button></div></div>`;
    return `<div class="job${focus === b.no ? ' hot' : ''}" data-b="${b.id}"><b>${esc(w.n || `حجز رقم ${b.no}`)}</b><p>${S.units.length > 1 || K().nights ? `${esc(unitOf(b.u).n)}${b.q > 1 ? ` (${b.q})` : ''}<br>` : ''}${esc(whenOf(b))}</p>
      ${wait ? `<span class="st ${b.late ? 'no' : 'wait'}">${b.late ? 'انتهت مهلته، ويراه الزبائن متاحاً' : 'ينتظر تأكيدك'}</span>` : ''}
      <p class="mut">${w.n ? `رقم ${b.no}${w.p ? `، <bdi dir="ltr">${esc(w.p)}</bdi>` : ''}` : b.st === 'own' ? '' : 'اسمه في رسالته على واتساب. افتح الرابط الذي فيها ليُحفظ هنا.'}</p>${w.t ? `<p class="mut">${esc(w.t)}</p>` : ''}${w.d ? `<p><b>العربون:</b> ${esc(w.d)}</p>` : ''}
      <div class="acts">${wait ? '<button class="b main sm" type="button" data-do="yes">تأكيد</button><button class="b sm" type="button" data-do="no">اعتذار</button>' : ''}${w.p ? `<a class="b wa sm" target="_blank" rel="noopener" href="${esc(waHref(w.p, `السلام عليكم${w.n ? ` ${w.n}` : ''}، بخصوص الحجز في ${S.name}، ${whenOf(b)}:`))}">واتساب</a><a class="b sm" href="${telHref(w.p)}">اتصال</a>` : ''}<button class="b sm" type="button" data-do="who">${w.n ? 'الاسم والعربون' : 'اكتب الاسم'}</button>${wait ? '' : `<button class="b sm" type="button" data-do="${b.st === 'own' ? 'undo' : 'no'}">إلغاء</button>`}</div></div>`;
  };
  const cell = (d) => {
    if (d < S.today) return { c: 'out', off: true };
    const l = S.bookings.filter((b) => isOn(b, d)); const zip = l.some((b) => !b.u); const n = l.filter((b) => b.u && !b.late).length;
    return { c: `${d === day ? 'on' : zip || (!K().nights && S.off.includes(utc(d).getUTCDay())) ? 'out' : l.some((b) => b.st === 'new') ? 'some' : n ? 'full' : 'ok'}`, n: zip ? 'مغلق' : n || '', t: zip ? 'مغلق' : n ? `${n} حجز` : 'لا حجوزات' };
  };
  const max = () => addDays(S.today, 399);
  const draw = () => {
    if (!live) return;
    const k = K(); document.title = S.name; if (!mon) mon = monthOf(S.today); const y = window.scrollY;
    const wait = S.bookings.filter((b) => b.st === 'new'); const next = S.bookings.filter((b) => b.st !== 'new'); const list = day ? S.bookings.filter((b) => isOn(b, day)) : next.slice(0, 20);
    box.innerHTML = `<div class="head"><div><h1>${esc(S.name)}</h1><p class="mut">${k.of}. <a href="/?l=${S.card}">البطاقة</a>، <a href="/sham/#s=${S.card}">شام كاش</a>${Object.keys(desks()).length > 1 || myList().length ? '، <a href="#" data-do="all">كل لوحاتي</a>' : ''}</p></div>${S.ready ? '<button class="b sm" type="button" data-do="set">إعدادات</button>' : ''}</div>
      ${S.ready && wait.length ? `<div class="card" id="wait"><h2>طلبات تنتظرك (${wait.length})</h2>${wait.map(itemHtml).join('')}</div>` : ''}
      ${!S.ready ? `<div class="card stack"><h2>أكمل الإعداد</h2><p>اكتب ما يُحجز عندك${k.nights ? '' : ' وفترات اليوم'}، وتجده معبأً بمثال تعدّله.</p><button class="b main full" type="button" data-do="setup">ابدأ الإعداد</button></div>`
    : S.status === 'live' ? (S.paused ? '<div class="note"><b>الحجز متوقف مؤقتاً</b><p>لا يظهر الزر على بطاقتك حتى تعيد تشغيله من الإعدادات.</p></div>' : '')
      : S.status === 'sent' ? '<div class="note"><b>طلبك عند إدارة الدليل</b><p>يظهر زر الحجز على بطاقتك بعد الموافقة. يمكنك تسجيل حجوزاتك الآن.</p></div>'
        : `<div class="note"><b>${S.status === 'refused' ? 'لم توافق الإدارة على الطلب' : 'بقيت خطوة واحدة'}</b><p>${S.status === 'refused' ? 'إن كنت صاحب البطاقة فأعد الطلب أو اتصل بإدارة الدليل.' : 'أرسل الطلب ليظهر زر الحجز على بطاقتك بعد موافقة الإدارة.'}</p><button class="b main" type="button" data-do="send">أرسل الطلب</button></div>`}
      ${store.get(KEPT) || !S.ready ? '' : '<div class="note"><b>احفظ رابط لوحتك</b><p>لا توجد كلمة مرور. هذا الرابط وحده يعيد لك لوحتك إن غيّرت جوالك. لا ترسله لزبون.</p><div class="acts"><button class="b main" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b" type="button" data-do="kept">حفظته</button></div></div>'}
      ${S.ready ? `
      <div class="card">${monthHtml(mon, monthOf(S.today), max(), cell)}<div class="acts" style="margin-top:14px"><button class="b main" type="button" data-do="add">أضف حجزاً</button><button class="b" type="button" data-do="shut">أغلق أياماً</button></div>
        <h3 id="lh">${day ? esc(near(day)) : 'القادمة'}</h3>${list.map(itemHtml).join('') || `<p class="mut">${day ? 'لا حجوزات في هذا اليوم.' : 'لا حجوزات قادمة. اكتب هنا ما اتفقت عليه بالهاتف، فلا يحجزه غيره.'}</p>`}${!day && next.length > 20 ? `<p class="mut">و${next.length - 20} بعدها. اضغط أي يوم لترى حجوزاته.</p>` : ''}</div>
      <div class="card"><h2>صفحتك للزبائن</h2><p class="mut" style="margin:4px 0 12px">أرسلها لمن يسألك: ما المتاح؟</p><div class="acts"><button class="b main" type="button" data-do="link">نسخ الرابط</button><a class="b wa" target="_blank" rel="noopener" href="${esc(waHref('', `الأيام المتاحة والحجز في ${S.name}:\n${location.origin}/hajz/#${S.key}`))}">واتساب</a><a class="b" href="#${S.key}">معاينة</a></div></div>
      <div class="card"><details><summary>كيف يصلك الحجز؟</summary><p>يختار الزبون اليوم، ويصلك طلبه على واتساب وفيه رابط. افتح الرابط على هذا الجهاز، فيظهر حجزه هنا مع اسمه، وتضغط «تأكيد» أو «اعتذار».</p><p style="margin-top:8px">الطلب يمسك اليوم 48 ساعة. إن لم تؤكده صار متاحاً لغيره.</p><p style="margin-top:8px">الأسماء والأرقام والعربون على هذا الجهاز وحده، ولا تصل إلى الدليل.</p></details></div>
      <div class="card"><details><summary>حسابي</summary><div class="acts"><button class="b" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b" type="button" data-do="copy">نسخ حجوزاتي</button><button class="b" type="button" data-do="rotate">تغيير الرابط</button><button class="b bad" type="button" data-do="del">حذف من بطاقتي</button></div></details></div>` : ''}`;
    window.scrollTo(0, y);
  };
  const run = async (fn, args, msg) => { const r = await act(fn, args); if (r.error) say(r.error); else if (msg && live) say(msg); return r; };
  const find = (el) => S.bookings.find((b) => String(b.id) === el.closest('[data-b]').dataset.b);
  const setAll = (x) => act('hj_set', { p: { phone: S.phone, kind: S.kind, units: S.units, parts: S.parts, off: S.off, ahead: S.ahead, note: S.note, paused: S.paused, ...x } });

  // ───── الإعداد: ما يُحجز، والفترات
  const unitRow = (u = {}) => `<div class="item" data-u="${u.i || ''}"><label>الاسم<input name="un" maxlength="60" placeholder="${K().uph}" value="${esc(u.n || '')}"></label><div class="three"><label>العدد<input name="uq" inputmode="numeric" dir="ltr" maxlength="3" value="${u.q || 1}"></label><label>السعر ${K().per} بالليرة (اختياري)<input name="up" inputmode="numeric" dir="ltr" maxlength="14" value="${u.p ? fmtNum(u.p) : ''}"></label><button class="b bad sm" type="button" data-rm aria-label="حذف">حذف</button></div></div>`;
  const partRow = (p = { n: '', a: 1080, b: 1200 }) => `<div class="item" data-p><div class="name"><label>الاسم (اختياري)<input name="pn" maxlength="40" value="${esc(p.n)}"></label><button class="b bad sm" type="button" data-rm aria-label="حذف">حذف</button></div><div class="two"><label>من<input name="pa" type="time" value="${toTime(p.a)}"></label><label>إلى<input name="pb" type="time" value="${toTime(p.b)}"></label></div></div>`;
  const setup = () => {
    const k = K(); const us = S.units.length ? S.units : k.units.map(([n, q]) => ({ n, q })); const ps = S.parts.length ? S.parts : (k.parts || []).map(([n, a, b]) => ({ n, a, b }));
    const g = k.gen;
    open(S.ready ? 'ما يُحجز والأسعار' : 'إعداد الحجز', `<h3 style="margin-top:0">ما يُحجز عندك</h3><div id="us">${(us.length ? us : [{}]).map(unitRow).join('')}</div><button class="b sm" type="button" id="au">${k.add}</button>
      ${k.nights ? '' : `<h3>فترات اليوم</h3>${g ? `<div class="note"><b>أنشئ الفترات تلقائياً</b><div class="two" style="margin-top:8px"><label>من<input id="ga" type="time" value="${toTime(g[0])}"></label><label>إلى<input id="gb" type="time" value="${toTime(g[1])}"></label></div><label>مدة الفترة<select id="gm">${[60, 90, 120].map((m) => `<option value="${m}">${m === 90 ? 'ساعة ونصف' : m === 60 ? 'ساعة' : 'ساعتين'}</option>`).join('')}</select></label><button class="b sm" type="button" id="gen">أنشئها</button></div>` : ''}<div id="ps">${ps.map(partRow).join('')}</div><button class="b sm" type="button" id="ap">أضف فترة</button><p class="mut" style="margin-top:10px">فترة تنتهي بعد منتصف الليل: اكتب ساعة انتهائها كما هي.</p>`}
      <div class="acts" style="margin-top:14px"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const units = []; const parts = [];
      for (const n of $$('[data-u]', f)) {
        const q = Number(toLatinDigits($('[name=uq]', n).value)); const p = amount($('[name=up]', n).value); const nm = clean($('[name=un]', n).value, 60);
        if (nm.length < 2 || !(Number.isInteger(q) && q >= 1 && q <= 200) || p === false || units.some((u) => u.n === nm)) { formErr(ERR.units); $('[name=un]', n).focus(); return; }
        units.push({ ...(n.dataset.u ? { i: Number(n.dataset.u) } : {}), n: nm, q, p });
      }
      for (const n of $$('[data-p]', f)) {
        const a = fromTime($('[name=pa]', n).value); let b = fromTime($('[name=pb]', n).value); if (b <= a) b += 1440;
        if (Number.isNaN(a) || Number.isNaN(b)) { formErr('اكتب وقت البداية والنهاية لكل فترة.'); return; }
        parts.push({ n: clean($('[name=pn]', n).value, 40), a, b });
      }
      if (!units.length) { formErr('أضف شيئاً يُحجز.'); return; }
      if (!k.nights && !parts.length) { formErr('أضف فترة واحدة على الأقل.'); return; }
      const r = await setAll({ units, parts }); if (r.error) formErr(r.error); else if (live) { dlg.close(); say('حُفظ'); }
    });
    $('form', dlg).addEventListener('click', (e) => {
      if (e.target.closest('[data-rm]')) e.target.closest('.item').remove();
      if (e.target.id === 'au') { $('#us').insertAdjacentHTML('beforeend', unitRow()); $('#us').lastElementChild.querySelector('input').focus(); }
      if (e.target.id === 'ap') $('#ps').insertAdjacentHTML('beforeend', partRow());
      if (e.target.id === 'gen') {
        const a = fromTime($('#ga').value); let b = fromTime($('#gb').value); if (b <= a) b += 1440; const m = Number($('#gm').value); const l = [];
        for (let t = a; t + m <= b && l.length < 30; t += m) l.push({ n: '', a: t % 1440, b: (t % 1440) + m });
        if (l.length) { $('#ps').innerHTML = l.map(partRow).join(''); say(`عدد الفترات: ${l.length}`); } else formErr('الوقت لا يتسع لفترة واحدة.');
      }
    });
  };

  // ───── حجز يكتبه صاحب المكان بنفسه
  const add = () => {
    const k = K(); const d0 = day || S.today;
    open('أضف حجزاً', `${S.units.length > 1 ? `<label>${k.what}<select name="u">${S.units.map((u) => `<option value="${u.i}">${esc(u.n)}</option>`).join('')}</select></label>` : ''}
      ${k.nights ? `<div class="two"><label>${k.from}<input name="d" type="date" min="${S.today}" max="${max()}" value="${d0}"></label><label>${k.to}<input name="t" type="date" min="${addDays(S.today, 1)}" value="${addDays(d0, 1)}"></label></div>${S.units.some((u) => u.q > 1) ? `<label>${k.many}<input name="q" inputmode="numeric" dir="ltr" maxlength="3" value="1"></label>` : ''}`
    : `<label>اليوم<input name="d" type="date" min="${S.today}" max="${max()}" value="${d0}"></label><label>الفترة<select name="p">${S.parts.map((p, i) => `<option value="${i}">${esc(partText(p))}</option>`).join('')}</select></label>`}
      <label>اسم الزبون (اختياري)<input name="n" maxlength="60"></label><label>جواله (اختياري)<input name="ph" type="tel" dir="ltr" maxlength="20"></label><label>العربون أو ملاحظة (اختياري)<input name="dep" maxlength="120"></label>
      <p class="mut">الاسم والرقم والعربون على هذا الجهاز وحده.</p><div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const ph = f.ph.value.trim() ? normalizePhone(f.ph.value) : ''; const p = k.nights ? null : S.parts[f.p.value]; const q = f.q ? Number(toLatinDigits(f.q.value)) : 1;
      if (!isDay(f.d.value) || f.d.value < S.today) { formErr('اختر يوماً قادماً.'); return; }
      if (k.nights && (!isDay(f.t.value) || f.t.value <= f.d.value || between(f.d.value, f.t.value) > 90)) { formErr(`يوم ${k.to} بعد يوم ${k.from}، وحتى 90 يوماً.`); return; }
      if (ph && !/^\+?\d{9,15}$/.test(ph)) { formErr('رقم الجوال غير صحيح.'); f.ph.focus(); return; }
      if (!(Number.isInteger(q) && q >= 1 && q <= 200)) { formErr('العدد غير صحيح.'); return; }
      const who = { n: clean(f.n.value, 60), p: ph, d: clean(f.dep.value, 120) };
      const r = await act('hj_own', { p_unit: f.u ? Number(f.u.value) : S.units[0].i, p_day: f.d.value, p_till: k.nights ? f.t.value : null, p_a: p ? p.a : null, p_b: p ? p.b : null, p_qty: q });
      if (r.error) { formErr(r.error); return; } if (!live) return;
      const kept = who.n || who.p || who.d ? keepWho(S.key, r.made, who) : true;
      dlg.close(); day = f.d.value; mon = monthOf(day); draw(); say(kept ? 'سُجّل الحجز' : NOKEEP);
    });
  };
  const shutDays = () => open('أغلق أياماً', `<p>لعطلة أو صيانة. لا يحجز أحد فيها، والحجوزات الموجودة تبقى.</p><div class="two"><label>من يوم<input name="d" type="date" min="${S.today}" max="${max()}" value="${day || S.today}"></label><label>إلى يوم<input name="t" type="date" min="${S.today}" value="${day || S.today}"></label></div><div class="acts"><button class="b main">أغلق</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
    if (!isDay(f.d.value) || !isDay(f.t.value) || f.d.value < S.today || f.t.value < f.d.value) { formErr('تحقق من اليومين.'); return; }
    const r = await act('hj_own', { p_unit: null, p_day: f.d.value, p_till: f.t.value }); if (r.error) formErr(r.error); else if (live) { dlg.close(); say('أُغلقت'); }
  });
  /** بعد التأكيد أو الاعتذار: رسالة جاهزة للزبون إن كان رقمه محفوظاً */
  const tell = (w, title, text) => (w.p ? open(title, `<p>أخبر ${esc(w.n || 'الزبون')} على واتساب.</p><div class="acts"><a class="b wa" target="_blank" rel="noopener" data-x href="${esc(waHref(w.p, text))}">أرسل على واتساب</a><button class="b" type="button" data-x>لاحقاً</button></div>`, () => {}) : say(title));
  const hello = (w) => `السلام عليكم${w.n ? ` ${w.n}` : ''}،`;
  const ACT = {
    setup, add, shut: shutDays,
    yes: async (el) => { const b = find(el); const w = whoOf(S.key, b.no); const t = whenOf(b); const u = S.units.length > 1 || K().nights ? `${unitOf(b.u).n}${b.q > 1 ? ` (${b.q})` : ''}، ` : ''; const r = await run('hj_act', { p_id: b.id, p_do: 'ok' }); if (r.ok && live) tell(w, 'تأكد الحجز', `${hello(w)} ✅ تأكد حجزكم في ${S.name}:\n${u}${t}\nرقم الحجز: ${b.no}`); else if (r.code === 'no_booking') act('hj_me'); },
    no: async (el) => {
      const b = find(el); const w = whoOf(S.key, b.no); const t = whenOf(b); const was = b.st === 'ok';
      if (!(await ask(was ? 'إلغاء حجز مؤكد' : 'الاعتذار عن الحجز', `${esc(t)}. يصير الموعد متاحاً لغيره.`, was ? 'إلغاء الحجز' : 'اعتذار', true))) return;
      const r = await run('hj_act', { p_id: b.id, p_do: 'no' }); if (r.ok && live) tell(w, was ? 'أُلغي الحجز' : 'سُجّل الاعتذار', `${hello(w)} ❌ نعتذر عن الحجز رقم ${b.no} في ${S.name}، ${t}.\nالأيام المتاحة: ${location.origin}/hajz/#${S.key}`); else if (r.code === 'no_booking') act('hj_me');
    },
    undo: async (el) => { const b = find(el); if (await ask(b.u ? 'إلغاء الحجز' : 'فتح الأيام', b.u ? `${esc(whenOf(b))}. يصير الموعد متاحاً.` : `${esc(shut(b))}. تصير متاحة للحجز.`, b.u ? 'إلغاء الحجز' : 'افتحها', !!b.u)) run('hj_act', { p_id: b.id, p_do: 'del' }, 'تم'); },
    who: (el) => {
      const b = find(el); const w = whoOf(S.key, b.no);
      open(`حجز رقم ${b.no}`, `<label>اسم الزبون<input name="n" maxlength="60" value="${esc(w.n || '')}"></label><label>جواله<input name="ph" type="tel" dir="ltr" maxlength="20" value="${esc(w.p || '')}"></label><label>العربون<input name="d" maxlength="120" placeholder="مثال: دفع 500 ألف" value="${esc(w.d || '')}"></label><label>ملاحظة<input name="t" maxlength="300" value="${esc(w.t || '')}"></label><p class="mut">تُحفظ على هذا الجهاز وحده.</p><div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
        const p = f.ph.value.trim() ? normalizePhone(f.ph.value) : ''; if (p && !/^\+?\d{9,15}$/.test(p)) { formErr('رقم الجوال غير صحيح.'); return; }
        const ok = keepWho(S.key, b.no, { n: clean(f.n.value, 60), p, d: clean(f.d.value, 120), t: clean(f.t.value, 300) }); dlg.close(); draw(); say(ok ? 'حُفظ' : NOKEEP);
      });
    },
    set: () => {
      const k = K();
      open('الإعدادات', `<button class="b full" type="button" id="st" style="margin-bottom:14px">${k.nights ? 'ما يُحجز والأسعار' : 'ما يُحجز والأسعار والفترات'}</button><label>جوال واتساب الحجز<input name="phone" type="tel" dir="ltr" maxlength="20" value="${esc(S.phone)}"></label><label>نوع العمل<select name="kind">${Object.entries(KINDS).filter(([, x]) => !!x.nights === !!k.nights || !S.bookings.some((b) => b.u)).map(([i, x]) => `<option value="${i}"${i === S.kind ? ' selected' : ''}>${x.of}</option>`).join('')}</select></label>
        ${k.nights ? '' : `<p style="margin-bottom:4px"><b>أيام العطلة كل أسبوع</b></p><div class="chips">${[[6, 'السبت'], [0, 'الأحد'], [1, 'الاثنين'], [2, 'الثلاثاء'], [3, 'الأربعاء'], [4, 'الخميس'], [5, 'الجمعة']].map(([i, x]) => `<label><input type="checkbox" name="off" value="${i}"${S.off.includes(i) ? ' checked' : ''}><span>${x}</span></label>`).join('')}</div>`}
        <label>يحجز الزبون حتى<select name="ahead">${[...new Set([14, 30, 60, 90, 180, 365, S.ahead])].sort((a, b) => a - b).map((n) => `<option value="${n}"${n === S.ahead ? ' selected' : ''}>${n === 365 ? 'سنة' : n === 180 ? '6 أشهر' : n === 90 ? '3 أشهر' : n === 60 ? 'شهرين' : n === 30 ? 'شهر' : n === 14 ? 'أسبوعين' : `${n} يوماً`}</option>`).join('')}</select></label>
        <label>ملاحظة للزبائن (اختياري)<input name="note" maxlength="200" placeholder="مثال: الضيافة على الزبون" value="${esc(S.note)}"></label><label class="opt" style="margin-bottom:12px"><input type="checkbox" name="paused"${S.paused ? ' checked' : ''}><span>أوقف الحجز مؤقتاً<small>يختفي الزر من بطاقتك، وحجوزاتك تبقى</small></span></label>
        <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
        const phone = normalizePhone(f.phone.value); if (!isMobile(phone)) { formErr(ERR.mobile); f.phone.focus(); return; }
        const off = $$('[name=off]:checked', f).map((x) => Number(x.value)); if (off.length > 6) { formErr('اترك يوماً واحداً للحجز على الأقل.'); return; }
        const turn = !!kindOf(f.kind.value).nights !== !!k.nights;
        const r = await setAll({ phone, kind: f.kind.value, off, ahead: Number(f.ahead.value), note: f.note.value, paused: f.paused.checked });
        if (r.error) formErr(r.error); else if (live) { dlg.close(); if (turn && !S.ready) setup(); else say('حُفظت الإعدادات'); }
      });
      $('#st').onclick = setup;
    },
    send: () => run('hj_send', {}, 'وصل طلبك إلى الإدارة'),
    link: () => copy(`${location.origin}/hajz/#${S.key}`, 'نُسخ رابط صفحتك'),
    keep: () => copy(`${location.origin}/hajz/#a=${tok}`, 'نُسخ رابط لوحتك. احفظه ولا ترسله لأحد'),
    kept: () => { store.set(KEPT, 1); draw(); },
    copy: () => { const l = S.bookings.filter((b) => b.u).map((b) => { const w = whoOf(S.key, b.no); return [unitOf(b.u).n, whenOf(b), `رقم ${b.no}`, w.n, w.p, w.d && `العربون: ${w.d}`, w.t, b.st === 'new' ? 'لم يؤكد' : ''].filter(Boolean).join('، '); }); if (l.length) copy(`حجوزات ${S.name}\n${l.join('\n')}`, 'نُسخت حجوزاتك. ألصقها حيث تريد'); else say('لا حجوزات قادمة'); },
    all: () => { stop(); home(); },
    rotate: async () => { if (await ask('تغيير رابط لوحتك', 'استعمله إن وصل رابط لوحتك إلى غيرك. القديم يتوقف على كل الأجهزة، ورابط صفحتك للزبائن يبقى يعمل.', 'تغيير')) { store.del(KEPT); run('hj_rotate', {}, 'تغيّر الرابط. انسخ الجديد واحفظه'); } },
    del: async () => {
      if (!(await ask('حذف الحجز من بطاقتي', 'يختفي الزر وتُحذف كل الحجوزات والأسماء نهائياً. بطاقتك في الدليل تبقى كما هي.', 'حذف نهائي', true))) return;
      const key = S.key; const r = await act('hj_delete'); if (r.error) { say(r.error); return; }
      store.set(WHO, Object.fromEntries(Object.entries(whoAll()).filter(([k]) => !k.startsWith(`${key}:`)))); stop(); setDesk(S.card); store.del(KEPT); home(); say('حُذف الحجز من بطاقتك');
    },
  };
  box.onclick = (e) => {
    if (!live) return;
    const m = e.target.closest('[data-mon]'); if (m) { mon = moveMonth(mon, Number(m.dataset.mon)); draw(); return; }
    const d = e.target.closest('[data-day]'); if (d) { day = day === d.dataset.day ? '' : d.dataset.day; draw(); $(`[data-day="${d.dataset.day}"]`).focus({ preventScroll: true }); return; }
    const b = e.target.closest('[data-do]'); if (b) { e.preventDefault(); ACT[b.dataset.do](b); }
  };
  onBack = () => { if (live && S && !dlg.open) act('hj_me'); };
  const show = () => { if (focus && $('.hot')) $('.hot').scrollIntoView({ block: 'center' }); else if (focus) say('هذا الحجز لم يعد موجوداً. ربما ألغاه الزبون.'); };
  if (S) { setDesk(S.card, tok, S.key); draw(); return; }
  loading();
  act('hj_me').then((r) => { if (r.error && live) failBox('تعذّر فتح لوحتك', r.error, () => { stop(); desk(tok, null, focus); }); else if (live) show(); });
}

/** الرابط داخل رسالة الزبون: يُحفظ اسمه على هذا الجهاز ويُفتح حجزه */
function reply(t) {
  stop = () => {}; const o = unpack(t); document.title = 'حجز جديد';
  if (!o) { failBox('هذا الرابط غير مكتمل', 'افتحه من رسالة الزبون نفسها، أو أجبه على واتساب مباشرة.'); return; }
  const tok = Object.hasOwn(keys(), o.key) ? keys()[o.key] : null;
  if (!tok) {
    box.innerHTML = `<div class="card stack"><h2>حجز رقم ${o.no}</h2><p>${esc(o.n)}، <bdi dir="ltr">${esc(o.p)}</bdi></p>${o.t ? `<p class="mut">${esc(o.t)}</p>` : ''}<p>هذا الرابط لصاحب المكان، ولوحته ليست على هذا الجهاز. افتح رابط لوحتك الذي حفظته، ثم افتح رابط الحجز ثانية.</p><div class="acts"><a class="b wa" target="_blank" rel="noopener" href="${esc(waHref(o.p, ''))}">واتساب</a><a class="b" href="/">دليل حماة</a></div></div>`;
    return;
  }
  // الرابط قد يُفتح ثانية بعد أن عدّل صاحب المكان الاسم: ما كتبه يبقى
  const w = whoOf(o.key, o.no); const ok = w.n || w.p ? true : keepWho(o.key, o.no, { n: o.n, p: o.p, t: o.t });
  history.replaceState(null, '', location.pathname); clear(); desk(tok, null, o.no); if (!ok) say(NOKEEP);
}

// ─────────────── البداية ───────────────

/** لوحات هذا الجهاز وحجوزاته */
function home() {
  history.replaceState(null, '', location.pathname); clear();
  const ds = Object.entries(desks());
  if (ds.length === 1 && !myList().length) { desk(ds[0][1]); return; }
  let live = true; stop = () => { live = false; };
  document.title = 'احجز يومك';
  const draw = () => {
    const mine = myList();
    box.innerHTML = `<div class="head"><h1>${ds.length ? 'الحجوزات' : 'حجوزاتي'}</h1></div>${ds.map(([c, t]) => `<div class="card bar"><h2 data-n="${esc(c)}">لوحة عملي</h2><a class="b main" href="#a=${esc(t)}">افتح</a></div>`).join('')}${mine.map(mineHtml).join('')}
      ${ds.length || mine.length ? '' : '<div class="card stack"><p>لا حجوزات محفوظة على هذا الجهاز.</p><p class="mut">للحجز افتح بطاقة الصالة أو الفندق أو مكتب السيارات في الدليل واضغط زر الحجز. وإن كنت صاحب المكان فافتح بطاقتك واضغط «استقبل الحجوزات من بطاقتك»، أو افتح رابط لوحتك الذي حفظته.</p></div>'}
      <div class="acts" style="margin-top:12px"><a class="b" href="/?c=29">صالات ومناسبات</a><a class="b" href="/?c=30">فنادق</a><a class="b" href="/?c=113">تصوير</a></div>`;
  };
  draw();
  box.onclick = (e) => { mineClick(e, () => { if (live) draw(); }); };
  const load = () => freshMine().then(() => { if (live && !dlg.open) draw(); }); load(); onBack = load;
  ds.forEach(([c, t]) => call('hj_me', { p_token: t }).then((r) => { const n = live && box.querySelector(`[data-n="${c}"]`); if (r.ok && n) { n.textContent = r.name; ds.find((x) => x[0] === c).push(r.name); } else if (r.error === 'not_found') setDesk(c); }));
}

/** من بطاقة الدليل: n رقم البطاقة (بموافقة الإدارة)، أو c رمز صاحب الرقم */
function enter({ card, owner }) {
  let live = true; stop = () => { live = false; };
  const fn = owner ? 'hj_card' : 'hj_ask';
  const go = async (p_go, p_phone = '', p_kind = '') => {
    let r = null;
    // رابط صاحب الرقم لا يقول أي بطاقة: تُجرَّب لوحات هذا الجهاز ليعرف إن كانت لوحتها هنا
    for (const t of owner && !p_go ? [...Object.values(desks()), null] : [owner ? null : desks()[card] || null]) {
      r = await call(fn, { ...(owner ? { p_owner: owner } : { p_card: card }), p_token: t, p_phone, p_kind, p_go });
      if (r.key && !r.token) r.token = t;
      if (r.mode === 'link') r = await call(fn, { p_owner: owner, p_token: t, p_go: true }).then((x) => (x.ok ? { ...x, token: t } : x));
      if (r.key || !r.ok) break;
    }
    if (!live) return '';
    if (r.ok && r.key) { history.replaceState(null, '', location.pathname); stop(); clear(); desk(r.token, r); return ''; }
    if (!r.ok) return r;
    form(r); return '';
  };
  const first = async () => { loading(); const r = await go(false); if (r) failBox('استقبال الحجوزات', errText(r.error), r.error && !['rate', 'off'].includes(r.error) ? null : first); };
  const form = (r) => {
    box.innerHTML = r.mode === 'take' ? `<form class="card stack"><h1>لوحتك مفتوحة على جهاز آخر</h1><p>لبطاقة «${esc(r.name)}» لوحة حجوزات. فتحها هنا يوقفها على الجهاز الآخر، وتبقى الحجوزات. الأسماء والعربون تبقى على الجهاز القديم، فانسخ حجوزاتك منه أولاً.</p><p class="err" role="alert"></p><button class="b main full">افتحها هنا</button></form>`
      : `<form class="card stack"><h1>استقبل الحجوزات من بطاقتك</h1><p>لبطاقة «${esc(r.name)}» في دليل حماة:</p><p>1. يرى الزبون تقويماً بالأيام المتاحة ويختار.<br>2. يصلك طلبه على واتساب، وتؤكده أو تعتذر بضغطة.<br>3. تسجل فيه حجوزات الهاتف أيضاً، فلا يتكرر حجز.</p>
        <label>جوال واتساب الحجز<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(r.phone || '')}"></label><label>نوع العمل<select name="kind">${Object.entries(KINDS).map(([k, x]) => `<option value="${k}"${k === r.kind ? ' selected' : ''}>${x.of}</option>`).join('')}</select></label>${owner ? '' : '<p class="mut">يظهر الزر على البطاقة بعد الإعداد وموافقة إدارة الدليل.</p>'}<p class="err" role="alert"></p><button class="b main full">ابدأ</button></form>`;
    $('form', box).onsubmit = async (e) => {
      e.preventDefault(); const f = e.target; const err = $('.err', f); const b = $('button', f); err.textContent = '';
      const ph = f.phone ? normalizePhone(f.phone.value) : '';
      if (f.phone && !isMobile(ph)) { err.textContent = ERR.mobile; f.phone.focus(); return; }
      b.disabled = true; const x = await go(true, ph, f.kind ? f.kind.value : ''); b.disabled = false; if (x) err.textContent = errText(x.error);
    };
  };
  first();
}

let stop = () => {};
/** العودة إلى الصفحة (من واتساب مثلاً): الحال قد تغيّرت */
let onBack = () => {};
function clear() { box.onclick = null; box.oninput = null; box.onsubmit = null; box.onchange = null; onBack = () => {}; }
function route() {
  stop(); stop = () => {}; clear(); if (dlg.open) dlg.close(); window.scrollTo(0, 0);
  const h = location.hash.slice(1); const m = h.match(/^([ancr])=([\w-]+)$/);
  if (m && m[1] === 'n' && /^\d+$/.test(m[2])) enter({ card: Number(m[2]) });
  else if (m && m[1] === 'c') enter({ owner: m[2] });
  else if (m && m[1] === 'a') { history.replaceState(null, '', location.pathname); desk(m[2]); }
  else if (m && m[1] === 'r') reply(m[2]);
  else if (/^[\w-]{22}$/.test(h)) customer(h);
  else home();
}
window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden) onBack(); });
route();
