// «متوفر الآن» (v1.49.0، migration 0055): برنامج مستقل لمحطات الوقود ومعتمدي الغاز، قواعد فصله في docs/PROGRAMS.md.
//   /wafir/#رمز     الناس: محطة البطاقة ثم كل المحطات المشتركة وما فيها الآن، والحجز
//   /wafir/#all     القائمة كلها
//   /wafir/#r=…     صاحب المحطة: الرابط داخل رسالة الزبون، يحفظ اسمه مع حجزه على هذا الجهاز. ما بعد # لا يصل إلى أي خادم
//   /wafir/         لوحة صاحب المحطة المحفوظة على هذا الجهاز، وإلا فالقائمة
//   /wafir/#n=رقم   «أخبر الناس بما هو متوفر عندك» من بطاقة: لا يظهر شيء قبل موافقة الإدارة
//   /wafir/#c=رمز   صاحب البطاقة برابط صاحب الرقم من الإدارة: بلا موافقة ثانية
//   /wafir/#a=رمز   فتح اللوحة على جهاز آخر
// اسم الزبون ورقمه وعنوانه لا تصل إلى الخادم، ولا موقع الزائر (المسافة تُحسب على جهازه). لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, telHref, isMobile, normalizePhone, waHref, distance, fmtDistance, mapHref } from '/assets/js/core.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const box = $('#box');
const dlg = $('#dlg');
const DESKS = 'dh:wafir';          // {رقم البطاقة: رمز اللوحة} على جهاز صاحب المحطة
const CARDS = 'dh:wafir-cards';    // أرقام بطاقاته: يظهر له فيها زر لوحته في الدليل (app.js)
const KEYS = 'dh:wafir-keys';      // {رمز صفحة البطاقة: رمز اللوحة}
const WHO = 'dh:wafir-who';        // {رمز الصفحة:رقم الحجز: {n، p، t}} أسماء الزبائن على جهاز صاحب المحطة وحده
const KEPT = 'dh:wafir-kept';
const MY = 'dh:wafir-my';          // حجوزات الزبون على جهازه
const ME = 'dh:wafir-me';
const LAST = 'dh:wafir-list';      // آخر قائمة وصلت: تظهر بلا إنترنت، ويكبر عمر أخبارها
const PICK = 'dh:wafir-pick';      // المادة التي يبحث عنها
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً، أو اتصل به.',
  not_found: 'هذا الرابط لم يعد يعمل.',
  off: 'هذه الخدمة متوقفة حالياً. حاول لاحقاً.',
  gone: 'لا تعمل هذه الخدمة على هذه البطاقة.',
  closed: 'اكتمل عدد المشتركين المسموح حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09.',
  has_desk: 'لهذه البطاقة لوحة من جهاز آخر. إن كنت صاحبها فاطلب من إدارة الدليل رابطك الخاص.',
  shut: 'أُغلق هذا الحجز.',
  full: 'لم تبقَ كمية تكفي حجزك.',
  bad: 'تحقق من المعلومات المكتوبة.',
  day: 'اختر يوماً من اليوم حتى شهر.',
  items: 'اختر مادة واحدة على الأقل.',
  item_busy: 'أزلت مادة حجزها مفتوح. أوقف حجزها أولاً.',
  less: 'الكمية أقل مما حُجز حتى الآن.',
  fixed: 'حجز بعضهم على هذا السعر واليوم فلا يتغيران. أوقف هذا الحجز وافتح غيره.',
  no_booking: 'هذا الحجز لم يعد موجوداً. ألغاه الزبون.',
  owner: 'هذا الرابط لم يعد يعمل. اطلب من إدارة الدليل رابطاً جديداً.',
  expired: 'انتهت مدة هذا الرابط. اطلب من إدارة الدليل رابطاً جديداً.',
};
const errText = (e) => ERR[e] || 'تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.';
const call = (fn, args = {}, opts) => rpc(fn, args, opts).catch(() => ({ ok: false }));
// المواد: [الاسم، هل تُعدّ بالأسطوانة]. إضافة مادة تحتاج wafir.word وقيد items في القاعدة
const ITEMS = { petrol: ['بنزين'], octane: ['أوكتان 95'], diesel: ['مازوت'], kero: ['كاز'], lpg: ['غاز سيارات'], home: ['غاز منزلي', 1], ind: ['غاز صناعي', 1] };
const KINDS = { fuel: 'محطة وقود', gas: 'معتمد غاز' };
const SAY = { yes: ['متوفر', ''], low: ['قليل', 'wait'], no: ['نفد', 'no'] };
const CROWD = ['بلا انتظار', 'انتظار قصير', 'ازدحام'];
const nameOf = (i) => (Object.hasOwn(ITEMS, i) ? ITEMS[i][0] : '');
const count = (i, n) => many(n, ITEMS[i][1] ? ['أسطوانة', 'أسطوانتان', 'أسطوانات', 'أسطوانة'] : ['لتر', 'لتران', 'لترات', 'لتر']);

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
/** جوال الزبون: ما يبدأ بـ09 عشرة أرقام تماماً، وغيره (أجنبي) بطوله */
const okPhone = (p) => (p.startsWith('09') ? isMobile(p) : /^\+?\d{9,15}$/.test(p));
/** عدد ومعدوده: [مفرد، مثنى، من 3 إلى 10، وما فوق] */
const many = (n, [a, b, c, d]) => (n === 1 ? a : n === 2 ? b : `${fmtNum(n)} ${n <= 10 ? c : d}`);
const clean = (s, n = 80) => toLatinDigits(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
/** يفتح واتساب من ضغطة المستخدم نفسها؛ وإن منع المتصفح النافذة ففي الصفحة نفسها */
const goWa = (phone, text) => { const u = waHref(phone, text); const w = window.open(u, '_blank'); if (w) w.opener = null; else location.href = u; };

dlg.addEventListener('input', () => { const x = $('.err', dlg); if (x) x.textContent = ''; });
const amount = (s) => { const raw = toLatinDigits(s).replace(/[\s,٬.]/g, ''); return !raw ? null : /^[1-9]\d{0,9}$/.test(raw) ? Number(raw) : false; };
const cash = (x) => `${fmtNum(x)} ل.س`;

// الدفع بشام كاش: برنامج مستقل (/sham/) يُسأل برقم البطاقة. إن غاب أو لم يكن لصاحبها حساب فلا زر
const PAY = {};
const fillPay = () => document.querySelectorAll('[data-pay]:empty').forEach(async (n) => {
  const c = n.dataset.pay; PAY[c] ??= call('sm_of', { p_card: Number(c) }); const r = await PAY[c];
  if (!r.ok) { if (!r.error) delete PAY[c]; return; }
  if (!n.firstChild && /^[\w-]{22}$/.test(r.key)) n.innerHTML = `<a class="b full" style="margin-top:10px" href="/sham/#${r.key}${n.dataset.sum ? `=${n.dataset.sum}` : ''}">ادفع بشام كاش</a>`;
});
/** مكان الزر؛ sum المبلغ وno رقم الحجز يصلان إلى صفحة الدفع بعد # */
const payHtml = (card, sum = '', no = '') => { queueMicrotask(fillPay); return `<div data-pay="${Number(card)}" data-sum="${sum || no ? `${sum || ''}.${no}` : ''}"></div>`; };

// ─────────────── الأيام والأوقات (بتوقيت دمشق +3 أينما كان الجوال) ───────────────

const today = () => new Date(Date.now() + 108e5).toISOString().slice(0, 10);
const utc = (d) => new Date(`${d}T00:00:00Z`);
const isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(+utc(d));
const dayText = (d) => (isDay(d) ? new Intl.DateTimeFormat('ar-SY-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(utc(d)).replace(/\u200f/g, '') : '');
const addDays = (d, n) => { const x = utc(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const near = (d) => (d === today() ? `اليوم ${dayText(d)}` : d === addDays(today(), 1) ? `غداً ${dayText(d)}` : dayText(d));
const ago = (s) => (s < 90 ? 'الآن' : `منذ ${s < 3600 ? many(Math.round(s / 60), ['دقيقة', 'دقيقتين', 'دقائق', 'دقيقة']) : s < 86400 ? many(Math.round(s / 3600), ['ساعة', 'ساعتين', 'ساعات', 'ساعة']) : many(Math.floor(s / 86400), ['يوم', 'يومين', 'أيام', 'يوماً'])}`);
const nextText = (x) => (x.day ? `الوصول المتوقع: ${near(x.day)}${x.part === 'am' ? ' صباحاً' : x.part === 'pm' ? ' مساءً' : ''}` : '');
/** خبر مادة: {k الحال، old انتهى وقته، a عمره}. extra: ما مضى على وصول القائمة */
const news = (x, i, extra = 0) => { const s = x.st[i]; if (!s || !Object.hasOwn(SAY, s.s)) return { k: '' }; const a = s.a + extra; return { k: s.s, a, old: a > x.fresh }; };

// ─────────────── الرابط داخل الرسالة: ما بعد # لا يصل إلى أي خادم ───────────────

const pack = (o) => { let s = ''; new TextEncoder().encode(JSON.stringify(o)).forEach((b) => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
/** كتبه غيرنا: يُقبل بشكله فقط، ويُهرَّب عند العرض */
function unpack(t) {
  try {
    const [key, no, n, p, x] = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    return /^[\w-]{22}$/.test(key) && /^\d{5}$/.test(no) && /^\+?\d{9,15}$/.test(p) ? { key, no: Number(no), n: clean(n, 60), p, t: clean(x, 300) } : null;
  } catch { return null; }
}

// ─────────────── الناس ───────────────

const myList = () => (Array.isArray(store.get(MY)) ? store.get(MY).filter((b) => b && b.code && Object.hasOwn(ITEMS, b.item)) : []);
const saveMine = (b) => store.set(MY, [b, ...myList().filter((x) => x.code !== b.code)].slice(0, 20));
const dropMine = (code) => store.set(MY, myList().filter((x) => x.code !== code));
const ST = { hold: ['لم يُرسل بعد', 'wait'], new: ['محجوز لك', ''], done: ['استلمته', ''], no: ['ألغاه البائع', 'no'], gone: ['انتهت المهلة', 'no'], past: ['مضى يومه', 'no'], lost: ['لم يعد موجوداً', 'no'] };
const bookText = (b) => `${nameOf(b.item)}، ${count(b.item, b.qty)}`;
const dayLine = (b) => `${b.deliver ? 'التوصيل' : 'الاستلام'}: ${near(b.day)}${b.hours ? `، ${b.hours}` : ''}`;
const mineHtml = (b) => {
  const [t, c] = ST[b.st] || ST.lost; const on = b.st === 'hold' || b.st === 'new';
  return `<div class="card" data-code="${esc(b.code)}"><h2>${esc(b.name)}</h2><span class="st ${c}">${t}</span><p>${esc(bookText(b))}</p><p>${esc(dayLine(b))}</p>${b.price ? `<p>${cash(b.price * b.qty)}</p>` : ''}
    <p>رقم الحجز <b class="no"><bdi dir="ltr">${b.no}</bdi></b></p>${b.st === 'hold' ? '<p style="margin-top:8px">بقيت خطوة: أرسل الرسالة خلال ربع ساعة ليثبت حجزك.</p>' : b.st === 'new' ? `<p class="mut">${b.deliver ? 'أخبره بهذا الرقم عند التوصيل.' : 'أعطه هذا الرقم عند الاستلام.'}</p>` : ''}
    ${b.st === 'new' && b.price ? payHtml(b.card, b.price * b.qty, b.no) : ''}
    <div class="acts" style="margin-top:12px">${b.st === 'hold' ? '<button class="b main full" type="button" data-m="send">أرسل على واتساب</button>' : ''}${b.st === 'new' ? `<a class="b wa" target="_blank" rel="noopener" href="${esc(waHref(b.phone, `السلام عليكم، بخصوص الحجز رقم ${b.no} (${bookText(b)}):`))}">واتساب</a>` : ''}${on ? '<button class="b" type="button" data-m="cancel">إلغاء الحجز</button>' : '<button class="b" type="button" data-m="hide">إخفاء</button>'}</div></div>`;
};
const freshMine = () => Promise.all(myList().filter((b) => !['no', 'lost', 'done', 'past'].includes(b.st)).map(async (b) => {
  const r = await call('wf_mine', { p_code: b.code }); const st = r.ok ? r.st : r.error === 'not_found' ? 'lost' : b.st;
  if (st !== b.st) store.set(MY, myList().map((x) => (x.code === b.code ? { ...x, st } : x)));
}));

function people(key = null) {
  let live = true; let v = null; let at = 0; let here = null; let pick = store.get(PICK) || ''; let old = false;
  const timer = setInterval(() => { if (!document.hidden && !dlg.open) load(true); }, 120000);
  stop = () => { live = false; clearInterval(timer); };
  const extra = () => Math.max(0, Math.round((Date.now() - at) / 1000));
  const far = (x) => (here && x.lat && x.lng ? distance(here[0], here[1], x.lat, x.lng) : null);
  const rank = (x) => { const l = (pick ? [pick] : x.items).map((i) => { const n = news(x, i, extra()); return !n.k || n.old ? 2 : n.k === 'yes' ? 0 : n.k === 'low' ? 1 : 3; }); return Math.min(...l); };
  const roundHtml = (x, r) => (r.left > 0 ? `<div class="note"><b>احجز ${nameOf(r.item)}</b><p>${esc(dayLine(r))}. بقي ${count(r.item, r.left)}${r.price ? `، ${ITEMS[r.item][1] ? 'الأسطوانة' : 'اللتر'} ${cash(r.price)}` : ''}</p><button class="b main full" type="button" data-book="${x.key}:${r.id}">احجز</button></div>` : `<p class="mut">${nameOf(r.item)}: اكتمل الحجز ل${esc(near(r.day).replace(/^اليوم/, 'يوم'))}.</p>`);
  const html = (x) => {
    const m = far(x); const map = mapHref({ m: x.map, y: x.lat, x: x.lng });
    return `<div class="card" data-key="${x.key}"><h2><a href="/?l=${x.card}">${esc(x.name)}</a></h2><p class="mut">${esc([m === null ? '' : fmtDistance(m), x.address || x.area].filter(Boolean).join('، '))}</p>
      <div class="its">${x.items.map((i) => { const n = news(x, i, extra()); const [t, c] = n.k ? SAY[n.k] : ['', '']; return `<div class="it"${pick === i ? ' data-on' : ''}><b>${nameOf(i)}</b>${!n.k ? '<span class="st none">لا خبر</span>' : n.old ? `<span class="st none">غير مؤكد</span><small>كان: ${t}، ${ago(n.a)}</small>` : `<span class="st ${c}">${t}</span><small>${ago(n.a)}</small>`}</div>`; }).join('')}</div>
      ${x.crowd === null || extra() > 3600 ? '' : `<p>${CROWD[x.crowd]}</p>`}${x.day ? `<p>${esc(nextText(x))}</p>` : ''}${x.note ? `<p class="mut">${esc(x.note)}</p>` : ''}${old ? '' : x.rounds.map((r) => roundHtml(x, r)).join('')}
      ${x.tel || map ? `<div class="acts" style="margin-top:12px">${x.tel ? `<a class="b sm" href="${telHref(x.tel)}">اتصال</a>` : ''}${map ? `<a class="b sm" target="_blank" rel="noopener" href="${esc(map)}">الموقع</a>` : ''}</div>` : ''}</div>`;
  };
  const draw = () => {
    const y = window.scrollY; const all = v.list; const mine = myList(); const own = key && all.find((x) => x.key === key);
    const items = Object.keys(ITEMS).filter((i) => all.some((x) => x.items.includes(i))); if (!items.includes(pick)) pick = '';
    const list = all.filter((x) => x !== own && (!pick || x.items.includes(pick))).map((x) => [rank(x), far(x) ?? 1e9, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
    document.title = own ? `المتوفر الآن، ${own.name}` : 'متوفر الآن';
    box.innerHTML = `<div class="head"><div><h1>متوفر الآن</h1><p class="mut">كما كتبه أصحاب المحطات. اتصل قبل أن تذهب من بعيد.</p></div></div>
      ${old ? `<div class="note"><b>بلا إنترنت</b><p>هذا آخر ما وصل، ${ago(extra())}.</p></div>` : ''}${mine.map(mineHtml).join('')}${own ? `${own.live ? '' : '<div class="note"><b>معاينة</b><p>يراها الناس بعد موافقة الإدارة.</p></div>'}${own.paused ? `<div class="card"><h2>${esc(own.name)}</h2><p>أوقف صاحبها التحديث مؤقتاً.</p></div>` : html(own)}` : ''}
      ${own && list.length ? '<h3 style="margin:4px 2px 10px">محطات ومراكز أخرى</h3>' : ''}
      ${items.length > 1 && all.length > 1 ? `<div class="chips" id="pk"><button class="b sm" type="button" data-i="" aria-pressed="${!pick}">الكل</button>${items.map((i) => `<button class="b sm" type="button" data-i="${i}" aria-pressed="${pick === i}">${nameOf(i)}</button>`).join('')}</div>` : ''}
      ${!here && list.filter((x) => x.lat).length > 1 ? '<button class="b sm" type="button" id="near" style="margin-bottom:12px">الأقرب إليّ أولاً</button>' : ''}
      ${list.map(html).join('')}${all.length ? '' : '<div class="card stack"><p>لم يشترك أحد بعد.</p><p class="mut">إن كنت صاحب محطة وقود أو معتمد غاز فافتح بطاقتك في الدليل واضغط «أخبر الناس بما هو متوفر عندك».</p></div>'}
      <div class="acts"><a class="b" href="/?c=24">كل محطات الوقود</a><a class="b" href="/?c=111">كل مراكز الغاز</a></div>`;
    window.scrollTo(0, y);
  };
  async function load(quiet = false) {
    const [r] = await Promise.all([call('wf_list', { p_key: key }), freshMine()]); if (!live) return;
    if (r.ok) { v = r; at = Date.now(); old = false; store.set(LAST, { at, v: { ...r, list: r.list.filter((x) => x.live) } }); draw(); return; }
    if (r.error) { failBox('متوفر الآن', errText(r.error), r.error === 'rate' ? () => load() : null); return; }
    const k = store.get(LAST); if (!v && k && k.v && Array.isArray(k.v.list)) { v = k.v; at = k.at; }
    if (v) { old = true; draw(); } else if (!quiet) failBox('تعذّر التحميل', errText(), () => { loading(); load(); });
  }
  const book = (x, r) => {
    const me = store.get(ME) || {}; const cyl = ITEMS[r.item][1]; const top = Math.min(r.per, r.left);
    open(`احجز ${nameOf(r.item)}`, `<p>${esc(x.name)}<br>${esc(dayLine(r))}${r.price ? `<br>${cyl ? 'الأسطوانة' : 'اللتر'} ${cash(r.price)}` : ''}</p>
      <label>${cyl ? 'عدد الأسطوانات' : `كم لتراً؟ (حتى ${fmtNum(top)})`}${cyl && top <= 20 ? `<select name="q">${Array.from({ length: top }, (_, i) => `<option>${i + 1}</option>`).join('')}</select>` : `<input name="q" inputmode="numeric" dir="ltr" maxlength="4">`}</label>
      <label>الاسم<input name="name" maxlength="60" autocomplete="name" value="${esc(me.name || '')}"></label><label>رقم الجوال<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(me.phone || '')}"></label>${r.deliver ? `<label>العنوان<input name="addr" maxlength="150" value="${esc(me.addr || '')}"></label>` : ''}
      <p class="mut">تصل معلوماتك إليه على واتساب، ولا تُحفظ في الدليل. لا تحجز ما لا تحتاجه، فغيرك ينتظر.</p><div class="acts"><button class="b main">احجز</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const q = Number(toLatinDigits(f.q.value)); const name = clean(f.name.value, 60); const phone = normalizePhone(f.phone.value); const addr = f.addr ? clean(f.addr.value, 150) : '';
      if (!(Number.isInteger(q) && q >= 1 && q <= top)) { formErr(`اكتب عدداً من 1 إلى ${fmtNum(top)}.`); f.q.focus(); return; }
      if (name.length < 2) { formErr('اكتب اسمك.'); f.name.focus(); return; }
      if (!okPhone(phone)) { formErr('اكتب رقم جوال صحيحاً.'); f.phone.focus(); return; }
      if (f.addr && addr.length < 4) { formErr('اكتب عنوانك ليصل إليك.'); f.addr.focus(); return; }
      store.set(ME, { ...me, name, phone, ...(addr ? { addr } : {}) });
      const b = await call('wf_book', { p_key: x.key, p_round: r.id, p_qty: q }); if (!live) return;
      if (!b.ok) { if (['full', 'shut', 'gone'].includes(b.error)) { dlg.close(); say(errText(b.error)); load(true); } else formErr(errText(b.error)); return; }
      saveMine({ ...b, ok: undefined, addr }); dlg.close(); draw(); window.scrollTo(0, 0);
    });
  };
  box.onclick = async (e) => {
    const p = e.target.closest('[data-i]'); if (p) { pick = p.dataset.i; store.set(PICK, pick); draw(); return; }
    if (e.target.id === 'near') {
      if (!navigator.geolocation) { say('جوالك لا يعطي الموقع لهذه الصفحة'); return; }
      e.target.disabled = true; navigator.geolocation.getCurrentPosition((g) => { if (live) { here = [g.coords.latitude, g.coords.longitude]; draw(); } }, () => { if (live) { say('لم يُسمح بالموقع. اسمح به من إعدادات المتصفح'); e.target.disabled = false; } }, { timeout: 12000, maximumAge: 300000 }); return;
    }
    const k = e.target.closest('[data-book]'); if (k) { const [a, i] = k.dataset.book.split(':'); const x = v.list.find((y) => y.key === a); const r = x && x.rounds.find((y) => String(y.id) === i); if (!r) return; if (x.live) book(x, r); else say('هذه معاينة. يحجز الناس بعد موافقة الإدارة'); return; }
    const el = e.target.closest('[data-m]'); if (!el) return;
    const b = myList().find((y) => y.code === el.closest('[data-code]').dataset.code); if (!b) return;
    if (el.dataset.m === 'hide') { dropMine(b.code); draw(); }
    if (el.dataset.m === 'send') {
      const me = store.get(ME) || {}; const more = b.addr ? `العنوان: ${b.addr}` : '';
      goWa(b.phone, [`السلام عليكم، حجزت عندكم ${bookText(b)}`, dayLine(b), b.price ? `السعر: ${cash(b.price * b.qty)}` : '', `الاسم: ${me.name}`, `الهاتف: ${me.phone}`, more, `رقم الحجز: ${b.no}`, '', 'من دليل حماة. لصاحب المحطة، لحفظ الاسم مع الحجز:', `${location.origin}/wafir/#r=${pack([b.key, b.no, me.name, me.phone, more])}`].filter((x, i, l) => x || l[i - 1]).join('\n'));
      el.disabled = true; const r = await call('wf_sent', { p_code: b.code }); if (!live) return;
      if (r.ok) saveMine({ ...b, st: r.st }); else if (r.error) { saveMine({ ...b, st: 'gone' }); say(errText(r.error)); } else say('إن وصلت الرسالة فاضغط الإرسال ثانية بعد عودة الإنترنت');
      draw(); load(true);
    }
    if (el.dataset.m === 'cancel') {
      if (!(await ask('إلغاء الحجز', 'تعود حصتك لغيرك.', 'إلغاء الحجز', true))) return;
      const r = await call('wf_cancel', { p_code: b.code }); if (!r.ok) { say(errText(r.error)); return; }
      dropMine(b.code); if (live) { draw(); load(true); say('أُلغي الحجز'); }
    }
  };
  loading(); load(); onBack = () => { if (live && !dlg.open) load(true); };
}

// ─────────────── صاحب المحطة ───────────────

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

function desk(tok, S = null, focus = null) {
  let live = true; let find = ''; stop = () => { live = false; };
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
  const url = () => `${location.origin}/wafir/#${S.key}`;
  const shareText = () => [`الآن في ${S.name}:`, ...S.items.map((i) => [i, news(S, i)]).filter(([, n]) => n.k && !n.old).map(([i, n]) => `${{ yes: '✅', low: '⚠️', no: '❌' }[n.k]} ${nameOf(i)}: ${SAY[n.k][0]}`), S.crowd === null ? '' : CROWD[S.crowd], nextText(S), S.note, ...S.mine.filter((r) => r.open && r.total > r.taken).map((r) => `الحجز مفتوح: ${nameOf(r.item)}، ${near(r.day)}`), '', `آخر خبر دائماً هنا:\n${url()}`].filter((x, i, l) => x || (l[i - 1] && i > 1)).join('\n');
  const itemHtml = (i) => { const n = news(S, i); return `<div class="job"><div class="bar" style="margin:0 0 8px"><b>${nameOf(i)}</b><span class="mut">${!n.k ? 'لا خبر بعد' : n.old ? 'انتهى وقت الخبر، جدّده' : ago(n.a)}</span></div><div class="tri" role="group" aria-label="${nameOf(i)}">${Object.entries(SAY).map(([k, [t]]) => `<button type="button" class="t ${k}" data-say="${i}:${k}" aria-pressed="${n.k === k && !n.old}">${t}</button>`).join('')}</div></div>`; };
  const oneHtml = (b) => { const w = whoOf(S.key, b.no); const done = b.st === 'done'; return `<div class="job${focus === b.no ? ' hot' : ''}" data-b="${b.id}"><p><b><bdi dir="ltr">${b.no}</bdi></b> ${esc(count(b.item, b.q))}${done ? ' <span class="st">استلم</span>' : ''}</p>${w.n ? `<p>${esc(w.n)}، <bdi dir="ltr">${esc(w.p)}</bdi></p>` : ''}${w.t ? `<p class="mut">${esc(w.t)}</p>` : ''}<div class="acts">${done ? '<button class="b sm" type="button" data-do="undone">لم يستلم</button>' : '<button class="b sm main" type="button" data-do="done">استلم</button><button class="b sm" type="button" data-do="no">إلغاء</button>'}${w.p ? `<a class="b wa sm" target="_blank" rel="noopener" href="${esc(waHref(w.p, `السلام عليكم ${w.n}، بخصوص حجزك رقم ${b.no} عند ${S.name}:`))}">واتساب</a>` : ''}</div></div>`; };
  const listHtml = (r) => { const l = r.list.map((b) => ({ ...b, item: r.item })).filter((b) => !find || String(b.no).includes(find) || (whoOf(S.key, b.no).n || '').includes(find)).sort((a, b) => (b.no === focus) - (a.no === focus) || (a.st === 'done') - (b.st === 'done')); return `${l.slice(0, 30).map(oneHtml).join('')}${l.length > 30 ? `<p class="mut">و${l.length - 30} غيرها. اكتب رقم الحجز لتجده.</p>` : ''}`; };
  const roundHtml = (r) => { const got = r.list.filter((b) => b.st === 'done').reduce((n, b) => n + b.q, 0); return `<div class="card" data-r="${r.id}"><h2>حجز ${nameOf(r.item)}</h2><p>${esc(dayLine(r))}</p><p><b>${fmtNum(r.taken)}</b> من ${esc(count(r.item, r.total))}${got ? `، سُلّم منها ${fmtNum(got)}` : ''}</p><span class="st ${r.open ? '' : 'none'}">${r.open ? (r.taken >= r.total ? 'اكتمل' : 'مفتوح') : 'أوقفته'}</span>
      <div class="acts" style="margin-top:8px">${r.open ? '<button class="b sm" type="button" data-do="edit">تعديل</button><button class="b sm" type="button" data-do="shut">إيقاف الحجز</button>' : ''}${r.list.length ? '<button class="b sm" type="button" data-do="paper">نسخ القائمة</button>' : ''}</div>${r.list.length > 5 ? `<label style="margin-top:12px">ابحث برقم الحجز أو الاسم<input data-find inputmode="search" maxlength="30" value="${esc(find)}"></label>` : ''}<div data-l>${listHtml(r)}</div></div>`; };
  const draw = () => {
    if (!live) return;
    document.title = S.name; const y = window.scrollY; const any = S.items.some((i) => news(S, i).k); const free = S.items.filter((i) => !S.mine.some((r) => r.open && r.item === i));
    box.innerHTML = `<div class="head"><div><h1>${esc(S.name)}</h1><p class="mut">${KINDS[S.kind]}. <a href="/?l=${S.card}">البطاقة</a>، <a href="/sham/#s=${S.card}">شام كاش</a>، <a href="#all">المحطات الأخرى</a>${Object.keys(desks()).length > 1 ? '، <a href="#" data-do="all">لوحاتي</a>' : ''}</p></div><button class="b sm" type="button" data-do="set">إعدادات</button></div>
      ${S.status === 'live' ? (S.paused ? '<div class="note"><b>متوقف مؤقتاً</b><p>لا يظهر الزر على بطاقتك حتى تعيد التشغيل من الإعدادات.</p></div>' : '') : S.status === 'sent' ? '<div class="note"><b>طلبك عند إدارة الدليل</b><p>يراه الناس بعد الموافقة. يمكنك كتابة ما هو متوفر من الآن.</p></div>' : '<div class="note"><b>لم توافق الإدارة على الطلب</b><p>إن كنت صاحب البطاقة فأعد الطلب أو اتصل بإدارة الدليل.</p><button class="b main" type="button" data-do="send">أعد الطلب</button></div>'}
      ${store.get(KEPT) ? '' : '<div class="note"><b>احفظ رابط لوحتك</b><p>لا توجد كلمة مرور. افتح الرابط على جوال من يعمل معك ليحدّث مثلك. لا ترسله لزبون.</p><div class="acts"><button class="b main" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b" type="button" data-do="kept">حفظته</button></div></div>'}
      <div class="card"><h2 style="margin-bottom:4px">ما المتوفر الآن؟</h2>${S.items.map(itemHtml).join('')}${any ? '<button class="b full" type="button" data-do="same" style="margin-top:6px">ما زال كل شيء كما هو</button>' : ''}<p class="mut" style="margin-top:10px">الخبر يبقى ${S.fresh / 3600} ساعة، ثم يراه الناس «غير مؤكد».</p></div>
      <div class="card"><h2 style="margin-bottom:10px">الانتظار الآن</h2><div class="tri" role="group" aria-label="الانتظار">${CROWD.map((t, i) => `<button type="button" class="t" data-crowd="${i}" aria-pressed="${S.crowd === i}">${t}</button>`).join('')}</div>
        <h3>الوصول المتوقع وملاحظتك</h3><p>${S.day || S.note ? esc([nextText(S), S.note].filter(Boolean).join('. ')) : '<span class="mut">لم تكتب شيئاً.</span>'}</p><button class="b sm" type="button" data-do="next" style="margin-top:8px">${S.day || S.note ? 'تعديل' : 'اكتب متى تصل'}</button></div>
      ${S.mine.map(roundHtml).join('')}
      ${free.length ? `<div class="card"><h2>الحجز</h2><p class="mut" style="margin:4px 0 12px">حدد كمية ليوم، فيحجز كل زبون حصته ويستلم برقم. لا يُحجز أكثر من كميتك.</p><button class="b main" type="button" data-do="open">افتح الحجز</button></div>` : ''}
      <div class="card"><h2>أخبر الناس</h2><p class="mut" style="margin:4px 0 12px">أرسل ما كتبته إلى مجموعات واتساب ومعه رابط يعطي آخر خبر.</p><div class="acts"><a class="b wa" target="_blank" rel="noopener" href="${esc(waHref('', shareText()))}">واتساب</a><button class="b" type="button" data-do="link">نسخ الرابط</button><a class="b" href="#${S.key}">معاينة</a></div></div>
      <div class="card"><details><summary>حسابي</summary><div class="acts"><button class="b" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b" type="button" data-do="rotate">تغيير الرابط</button><button class="b bad" type="button" data-do="del">حذف من بطاقتي</button></div></details></div>`;
    window.scrollTo(0, y);
  };
  const run = async (fn, args, msg) => { const r = await act(fn, args); if (r.error) say(r.error); else if (msg && live) say(msg); return r; };
  const roundOf = (el) => S.mine.find((r) => String(r.id) === el.closest('[data-r]').dataset.r);
  const bookOf = (el) => { const r = roundOf(el); return { ...r.list.find((b) => String(b.id) === el.closest('[data-b]').dataset.b), item: r.item, r }; };
  const edit = (r = null) => {
    const list = r ? [r.item] : S.items.filter((i) => !S.mine.some((x) => x.open && x.item === i)); const lock = r && r.taken > 0; const cyl = ITEMS[list[0]][1];
    open(r ? `تعديل حجز ${nameOf(r.item)}` : 'افتح الحجز', `${list.length > 1 ? `<label>المادة<select name="item">${list.map((i) => `<option value="${i}">${nameOf(i)}</option>`).join('')}</select></label>` : ''}
      <div class="two"><label>الكمية كلها (أسطوانة أو لتر)<input name="total" inputmode="numeric" dir="ltr" maxlength="7" value="${r ? r.total : ''}" placeholder="${cyl ? 50 : 1000}"></label><label>أكثر ما يحجزه الواحد<input name="per" inputmode="numeric" dir="ltr" maxlength="4" value="${r ? r.per : cyl ? 1 : ''}"></label></div>
      <div class="two"><label>يوم ${'الاستلام'}<input name="day" type="date" min="${S.today}" max="${addDays(S.today, 30)}" value="${r ? r.day : S.day || S.today}"${lock ? ' disabled' : ''}></label><label>سعر الواحدة بالليرة (اختياري)<input name="price" inputmode="numeric" dir="ltr" maxlength="14" value="${r && r.price ? fmtNum(r.price) : ''}"${lock ? ' disabled' : ''}></label></div>
      <label>الوقت (اختياري)<input name="hours" maxlength="60" placeholder="من 10 صباحاً إلى 2 ظهراً" value="${esc(r ? r.hours : '')}"></label><label class="opt" style="margin-bottom:12px"><input type="checkbox" name="deliver"${r && r.deliver ? ' checked' : ''}><span>أوصلها إلى البيوت<small>يكتب الزبون عنوانه</small></span></label>
      <div class="acts"><button class="b main">${r ? 'حفظ' : 'افتح الحجز'}</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const num = (n) => Number(toLatinDigits(f[n].value).replace(/[\s,٬]/g, '')); const total = num('total'); const per = num('per'); const price = amount(f.price.value);
      if (!(Number.isInteger(total) && total >= 1 && total <= 100000)) { formErr('اكتب الكمية كلها بالأرقام.'); f.total.focus(); return; }
      if (!(Number.isInteger(per) && per >= 1 && per <= Math.min(1000, total))) { formErr('أكثر ما يحجزه الواحد: من 1 وحتى الكمية كلها (1000 على الأكثر).'); f.per.focus(); return; }
      if (price === false) { formErr('اكتب السعر بالأرقام أو اتركه فارغاً.'); f.price.focus(); return; }
      if (!isDay(f.day.value)) { formErr(ERR.day); return; }
      const x = await act('wf_open', { p: { item: f.item ? f.item.value : list[0], total, per, price, day: f.day.value, hours: clean(f.hours.value, 60), deliver: f.deliver.checked } });
      if (x.error) formErr(x.error); else if (live) { dlg.close(); say(r ? 'حُفظ' : 'فُتح الحجز'); }
    });
  };
  const DO = {
    open: () => edit(), edit: (el) => edit(roundOf(el)),
    shut: async (el) => { const r = roundOf(el); if (await ask('إيقاف الحجز', 'لا يحجز أحد بعد الآن. ما حُجز يبقى لأصحابه.', 'إيقاف')) run('wf_shut', { p_round: r.id }, 'توقف الحجز'); },
    done: async (el) => { const b = bookOf(el); const r = await run('wf_act', { p_id: b.id, p_do: 'done' }, `سُلّم الحجز ${b.no}`); if (r.code === 'no_booking') act('wf_me'); },
    undone: (el) => run('wf_act', { p_id: bookOf(el).id, p_do: 'new' }),
    no: async (el) => {
      const b = bookOf(el); const w = whoOf(S.key, b.no);
      if (!(await ask('إلغاء الحجز', `الحجز رقم ${b.no}. تعود حصته لغيره.`, 'إلغاء الحجز', true))) return;
      const r = await run('wf_act', { p_id: b.id, p_do: 'no' }); if (r.code === 'no_booking') { act('wf_me'); return; } if (!r.ok || !live) return;
      if (w.p) open('أُلغي الحجز', `<p>أخبر ${esc(w.n)} حتى لا يأتي.</p><div class="acts"><a class="b wa" target="_blank" rel="noopener" data-x href="${esc(waHref(w.p, `السلام عليكم ${w.n}، نعتذر، أُلغي حجزك رقم ${b.no} عند ${S.name}.`))}">أرسل على واتساب</a><button class="b" type="button" data-x>لاحقاً</button></div>`, () => {}); else say('أُلغي الحجز');
    },
    paper: (el) => { const r = roundOf(el); copy(`${S.name}، ${nameOf(r.item)}، ${dayText(r.day)}\n${r.list.map((b, i) => { const w = whoOf(S.key, b.no); return [`${i + 1}. ${b.no}`, count(r.item, b.q), w.n, w.p, w.t, b.st === 'done' ? 'استلم' : ''].filter(Boolean).join('، '); }).join('\n')}`, 'نُسخت القائمة'); },
    same: () => run('wf_say', { p: { same: true } }, 'تجدد الخبر'),
    next: () => open('الوصول المتوقع', `<div class="two"><label>اليوم (اختياري)<input name="d" type="date" min="${S.today}" max="${addDays(S.today, 30)}" value="${S.day || ''}"></label><label>الوقت<select name="p"><option value="">غير معروف</option><option value="am"${S.part === 'am' ? ' selected' : ''}>صباحاً</option><option value="pm"${S.part === 'pm' ? ' selected' : ''}>مساءً</option></select></label></div><label>ملاحظة للناس (اختياري)<input name="n" maxlength="120" placeholder="أحضر الأسطوانة الفارغة" value="${esc(S.note)}"></label><div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const r = await act('wf_say', { p: { day: f.d.value, part: f.p.value, note: clean(f.n.value, 120) } }); if (r.error) formErr(r.error); else if (live) { dlg.close(); say('حُفظ'); }
    }),
    set: () => open('الإعدادات', `<p style="margin-bottom:8px"><b>ما تبيعه</b></p><div class="chips">${Object.keys(ITEMS).map((i) => `<label><input type="checkbox" name="it" value="${i}"${S.items.includes(i) ? ' checked' : ''}><span>${nameOf(i)}</span></label>`).join('')}</div><label>نوع العمل<select name="kind">${Object.entries(KINDS).map(([k, t]) => `<option value="${k}"${k === S.kind ? ' selected' : ''}>${t}</option>`).join('')}</select></label><label>جوال واتساب الحجز<input name="phone" type="tel" dir="ltr" maxlength="20" value="${esc(S.phone)}"></label><label class="opt" style="margin-bottom:12px"><input type="checkbox" name="paused"${S.paused ? ' checked' : ''}><span>أوقفه مؤقتاً<small>يختفي الزر من بطاقتك</small></span></label><div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const phone = normalizePhone(f.phone.value); const items = $$('[name=it]:checked', f).map((x) => x.value);
      if (!items.length) { formErr(ERR.items); return; } if (!isMobile(phone)) { formErr(ERR.mobile); f.phone.focus(); return; }
      const r = await act('wf_set', { p: { phone, items, kind: f.kind.value, paused: f.paused.checked } }); if (r.error) formErr(r.error); else if (live) { dlg.close(); say('حُفظت الإعدادات'); }
    }),
    send: () => run('wf_send', {}, 'وصل طلبك إلى الإدارة'),
    link: () => copy(url(), 'نُسخ رابط صفحتك'),
    keep: () => copy(`${location.origin}/wafir/#a=${tok}`, 'نُسخ رابط لوحتك. لا ترسله لزبون'),
    kept: () => { store.set(KEPT, 1); draw(); },
    all: () => { stop(); home(true); },
    rotate: async () => { if (await ask('تغيير رابط لوحتك', 'القديم يتوقف على كل الأجهزة، ورابط صفحتك للناس يبقى يعمل.', 'تغيير')) { store.del(KEPT); run('wf_rotate', {}, 'تغيّر الرابط. انسخ الجديد واحفظه'); } },
    del: async () => {
      if (!(await ask('حذف من بطاقتي', 'يختفي الزر وتُحذف أخبارك وكل الحجوزات نهائياً. بطاقتك في الدليل تبقى كما هي.', 'حذف نهائي', true))) return;
      const key = S.key; const r = await act('wf_delete'); if (r.error) { say(r.error); return; }
      store.set(WHO, Object.fromEntries(Object.entries(whoAll()).filter(([k]) => !k.startsWith(`${key}:`)))); stop(); setDesk(S.card); store.del(KEPT); home(); say('حُذف من بطاقتك');
    },
  };
  box.onclick = async (e) => {
    if (!live) return;
    const s = e.target.closest('[data-say]'); const c = e.target.closest('[data-crowd]');
    if (s || c) {
      const g = $$('button', (s || c).parentElement); g.forEach((x) => { x.disabled = true; });
      let p; if (s) { const [i, k] = s.dataset.say.split(':'); p = { st: { [i]: k } }; } else { const n = Number(c.dataset.crowd); p = { crowd: S.crowd === n ? null : n }; }
      const r = await run('wf_say', { p }, 'وصل الخبر إلى الناس'); if (r.error) g.forEach((x) => { x.disabled = false; });
      return;
    }
    const b = e.target.closest('[data-do]'); if (b) { e.preventDefault(); DO[b.dataset.do](b); }
  };
  box.oninput = (e) => { if ('find' in e.target.dataset) { find = toLatinDigits(clean(e.target.value, 30)); const c = e.target.closest('[data-r]'); $('[data-l]', c).innerHTML = listHtml(roundOf(c)); } };
  onBack = () => { if (live && S && !dlg.open && !find) act('wf_me'); };
  const show = () => { if (focus && $('.hot')) $('.hot').scrollIntoView({ block: 'center' }); else if (focus) say('هذا الحجز لم يعد موجوداً. ربما ألغاه الزبون.'); };
  if (S) { setDesk(S.card, tok, S.key); draw(); return; }
  loading();
  act('wf_me').then((r) => { if (r.error && live) failBox('تعذّر فتح لوحتك', r.error, () => { stop(); desk(tok, null, focus); }); else if (live) show(); });
}

/** الرابط داخل رسالة الزبون: يُحفظ اسمه على هذا الجهاز ويُفتح حجزه */
function reply(t) {
  stop = () => {}; const o = unpack(t); document.title = 'حجز جديد';
  if (!o) { failBox('هذا الرابط غير مكتمل', 'افتحه من رسالة الزبون نفسها، أو أجبه على واتساب مباشرة.'); return; }
  const tok = Object.hasOwn(keys(), o.key) ? keys()[o.key] : null;
  if (!tok) {
    box.innerHTML = `<div class="card stack"><h2>حجز رقم ${o.no}</h2><p>${esc(o.n)}، <bdi dir="ltr">${esc(o.p)}</bdi></p>${o.t ? `<p class="mut">${esc(o.t)}</p>` : ''}<p>هذا الرابط لصاحب المحطة، ولوحته ليست على هذا الجهاز. افتح رابط لوحتك الذي حفظته، ثم افتح رابط الحجز ثانية.</p><div class="acts"><a class="b wa" target="_blank" rel="noopener" href="${esc(waHref(o.p, ''))}">واتساب</a><a class="b" href="/">دليل حماة</a></div></div>`;
    return;
  }
  const ok = keepWho(o.key, o.no, { n: o.n, p: o.p, t: o.t }); history.replaceState(null, '', location.pathname); clear(); desk(tok, null, o.no); if (!ok) say(NOKEEP);
}

// ─────────────── البداية ───────────────

function home(all = false) {
  history.replaceState(null, '', location.pathname); clear();
  const ds = Object.entries(desks()); if (!ds.length) { people(); return; } if (ds.length === 1 && !all) { desk(ds[0][1]); return; }
  let live = true; stop = () => { live = false; }; document.title = 'لوحاتي';
  box.innerHTML = `<div class="head"><h1>لوحاتي</h1></div>${ds.map(([c, t]) => `<div class="card bar"><h2 data-n="${esc(c)}">لوحة</h2><a class="b main" href="#a=${esc(t)}">افتح</a></div>`).join('')}<a class="b" href="#all">كل المحطات الآن</a>`;
  ds.forEach(([c, t]) => call('wf_me', { p_token: t }).then((r) => { const n = live && box.querySelector(`[data-n="${c}"]`); if (r.ok && n) n.textContent = r.name; else if (r.error === 'not_found') setDesk(c); }));
}

/** من بطاقة الدليل: n رقم البطاقة (بموافقة الإدارة)، أو c رمز صاحب الرقم */
function enter({ card, owner }) {
  let live = true; stop = () => { live = false; };
  const fn = owner ? 'wf_card' : 'wf_ask';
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
  const first = async () => { loading(); const r = await go(false); if (r) failBox('متوفر الآن', errText(r.error), r.error && !['rate', 'off'].includes(r.error) ? null : first); };
  const form = (r) => {
    box.innerHTML = r.mode === 'take' ? `<form class="card stack"><h1>لوحتك مفتوحة على جهاز آخر</h1><p>لبطاقة «${esc(r.name)}» لوحة. فتحها هنا يوقفها على الأجهزة الأخرى. أسماء من حجز تبقى على الجهاز القديم.</p><p class="err" role="alert"></p><button class="b main full">افتحها هنا</button></form>`
      : `<form class="card stack"><h1>أخبر الناس بما هو متوفر عندك</h1><p>لبطاقة «${esc(r.name)}» في دليل حماة:</p><p>1. تضغط «متوفر» أو «قليل» أو «نفد»، فيراه الناس فوراً.<br>2. تكتب متى تصل الدفعة القادمة.<br>3. إن أردت، تفتح الحجز لكمية تحددها، فيستلم كل زبون برقم.</p>
        <label>جوالك<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(r.phone || '')}"></label><label>نوع العمل<select name="kind">${Object.entries(KINDS).map(([k, t]) => `<option value="${k}"${k === r.kind ? ' selected' : ''}>${t}</option>`).join('')}</select></label>${owner ? '' : '<p class="mut">يظهر الزر على البطاقة بعد موافقة إدارة الدليل.</p>'}<p class="err" role="alert"></p><button class="b main full">ابدأ</button></form>`;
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
  else if (/^[\w-]{22}$/.test(h)) people(h);
  else if (h === 'all') people();
  else home();
}
window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (!document.hidden) onBack(); });
route();
