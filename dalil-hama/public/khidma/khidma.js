// «اطلب خدمتك» (v1.45.0، migration 0051): برنامج مستقل للعقارات والسفر والتوصيل والنقل والمدرسين والبرمجة والإنترنت، قواعد فصله في docs/PROGRAMS.md.
//   /khidma/#رمز      الزبون: أسئلة قصيرة حسب المهنة (catalog.js) تصل على واتساب
//   /khidma/#r=…      صاحب العمل: جواب سريع من رابط داخل رسالة الزبون. ما بعد # لا يصل إلى أي خادم
//   /khidma/          لوحة صاحب العمل المحفوظة على هذا الجهاز ودفتر طلباته، أو طلبات الزبون
//   /khidma/#n=رقم    «استقبل طلبات الزبائن» من بطاقة: لا يظهر شيء قبل موافقة الإدارة
//   /khidma/#c=رمز    صاحب البطاقة برابط صاحب الرقم من الإدارة: بلا موافقة ثانية
//   /khidma/#a=رمز    فتح اللوحة على جهاز آخر
// الطلب والاسم والرقم والعنوان والجواب والدفتر لا تصل إلى الخادم. لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, telHref, isMobile, normalizePhone, waHref, timeAgo } from '/assets/js/core.js';
import { KINDS } from './catalog.js?v=3';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const box = $('#box');
const dlg = $('#dlg');
const DESKS = 'dh:khidma';          // {رقم البطاقة: رمز اللوحة} على جهاز صاحب العمل
const CARDS = 'dh:khidma-cards';    // أرقام بطاقاته: يظهر له فيها زر لوحته في الدليل (app.js)
const KEPT = 'dh:khidma-kept';
const MY = 'dh:khidma-my';          // طلبات الزبون على جهازه
const ME = 'dh:khidma-me';          // اسمه ورقمه
const BOOK = 'dh:khidma-book';      // دفتر طلبات صاحب العمل على جهازه وحده
const KEYS = 'dh:khidma-keys';      // {رمز صفحة البطاقة: رمز اللوحة}. الدفتر والجواب به لا برقم البطاقة، فالرقم قد يتغير (0050)
const DRAFT = 'dh:khidma-draft';    // ما كتبه ولم يرسله، أو ما نقله إلى غيره
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً، أو اتصل به.',
  not_found: 'هذا الرابط لم يعد يعمل.',
  off: 'هذه الخدمة متوقفة حالياً. حاول لاحقاً أو اتصل به.',
  gone: 'لا تستقبل هذه البطاقة الطلبات.',
  closed: 'اكتمل عدد المشتركين المسموح حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09. تصل إليه الطلبات على واتساب.',
  has_desk: 'لهذه البطاقة لوحة من جهاز آخر. إن كنت صاحبها فاطلب من إدارة الدليل رابطك الخاص.',
  not_yet: 'لم يبدأ صاحب البطاقة استقبال الطلبات بعد.',
  paused: 'استقبال الطلبات متوقف مؤقتاً. اتصل به أو اسأل غيره.',
  bad: 'تحقق من المعلومات المكتوبة.',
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
const kindOf = (k) => (Object.hasOwn(KINDS, k) ? KINDS[k] : KINDS.cargo);
/** مبلغ مكتوب بأي صيغة ← أرقام فقط. النقطة والفاصلة تفصلان الآلاف وحدها («25.000»)، فالكسر («12.5») يُرفض ولا يصير 125 */
const whole = (s) => { const t = toLatinDigits(s).replace(/[\s٬\u200e\u200f]/g, ''); return /^\d{1,3}([.,،٫]\d{3})+$/.test(t) ? t.replace(/[.,،٫]/g, '') : t; };
/** سعر مكتوب: رقم، أو 0 إن كان فارغاً، أو false إن كان خطأ */
const amount = (s) => { const raw = whole(s); return !raw ? 0 : /^[1-9]\d{0,11}$/.test(raw) ? Number(raw) : false; };
/** يفتح واتساب من ضغطة المستخدم نفسها؛ وإن منع المتصفح النافذة ففي الصفحة نفسها */
const goWa = (phone, text) => { const u = waHref(phone, text); const w = window.open(u, '_blank'); if (w) w.opener = null; else location.href = u; };

// ─────────────── أسئلة المهنة (catalog.js) ───────────────

const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const utc = (d) => new Date(`${d}T00:00:00Z`);
const isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(+utc(d));
const dayText = (d) => (isDay(d) ? new Intl.DateTimeFormat('ar-SY-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(utc(d)).replace(/\u200f/g, '') : '');
const addDays = (d, n) => { const x = utc(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const near = (d) => (d === today() ? `اليوم ${dayText(d)}` : d === addDays(today(), 1) ? `غداً ${dayText(d)}` : dayText(d));

const say1 = (x, v) => (typeof x === 'function' ? x(v) : x || '');
const shown = (q, v) => !q.on || q.on(v);
const long = (q) => (q.t === 'long' ? 400 : 120);
/** يُبقي من أي إجابات (مسودة، رابط، دفتر) ما يعرفه النموذج وحده وبشكله */
function tidy(kind, raw) {
  const v = {}; const o = raw && typeof raw === 'object' ? raw : {};
  for (const q of kindOf(kind).f) { const x = clean(o[q.k], long(q)); v[q.k] = q.o ? (q.o.includes(x) ? x : q.o[0]) : q.t === 'date' && !isDay(x) ? '' : x; }
  return v;
}
/** السطور التي تُقرأ: بلا سؤال لا يخص الطلب، ولا خيار «غير محدد» */
const lines = (kind, v) => kindOf(kind).f.filter((q) => shown(q, v) && v[q.k] && v[q.k] !== q.skip).map((q) => [q.m === undefined ? say1(q.l, v) : say1(q.m, v), q.t === 'date' ? dayText(v[q.k]) : v[q.k]]);
const lineText = ([l, x]) => (l === 'لـ' ? `ل${x}` : l ? `${l}: ${x}` : x);
const sum = (kind, v) => kindOf(kind).sum(Object.fromEntries(kindOf(kind).f.map((q) => [q.k, shown(q, v) ? v[q.k] : '']))).filter(Boolean).join('، ');
const fieldsHtml = (kind, v) => kindOf(kind).f.map((q) => {
  const at = `name="q_${q.k}"`; const val = esc(v[q.k] || ''); const ph = esc(say1(q.ph, v));
  const inner = q.o ? `<select ${at}>${q.o.map((x) => `<option${x === v[q.k] ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>`
    : q.t === 'long' ? `<textarea ${at} maxlength="400" placeholder="${ph}">${val}</textarea>`
      : q.t === 'date' ? `<input ${at} type="date" min="${today()}" max="${addDays(today(), 365)}" value="${val}">`
        : `<input ${at} maxlength="120" autocomplete="off" placeholder="${ph}" value="${val}"${q.s ? ` list="dl_${q.k}"` : ''}>${q.s ? `<datalist id="dl_${q.k}">${q.s.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}`;
  return `<label data-q="${q.k}"${shown(q, v) ? '' : ' hidden'}><span>${esc(say1(q.l, v))}</span>${inner}</label>`;
}).join('');
const readFields = (kind, f) => tidy(kind, Object.fromEntries(kindOf(kind).f.map((q) => [q.k, f[`q_${q.k}`].value])));
/** يُظهر من الأسئلة ما يخص الجواب الحالي */
const syncFields = (kind, f, v) => kindOf(kind).f.forEach((q) => { const n = $(`[data-q="${q.k}"]`, f); n.hidden = !shown(q, v); $('span', n).textContent = say1(q.l, v); if (typeof q.ph === 'function') f[`q_${q.k}`].placeholder = q.ph(v); });
/** أول سؤال ناقص: [النص، الخانة]، أو null */
function missing(kind, f, v) {
  for (const q of kindOf(kind).f) {
    if (!shown(q, v)) continue; const el = f[`q_${q.k}`];
    if (q.req && v[q.k].length < 2) return [say1(q.req, v), el];
    if (q.t === 'date' && v[q.k] && v[q.k] < today()) return ['هذا اليوم مضى. اختر يوماً قادماً.', el];
  }
  return v.back && v.date && shown(kindOf(kind).f.find((q) => q.k === 'back'), v) && v.back < v.date ? ['العودة قبل الذهاب.', f.q_back] : null;
}
const picOk = (kind, v) => { const K = kindOf(kind); return !!K.pic && K.picOn(v); };

// ─────────────── رابط الجواب: الطلب في العنوان بعد # ───────────────

const pack = (o) => { let s = ''; new TextEncoder().encode(JSON.stringify(o)).forEach((b) => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
/** لا يُرسل من الإجابات إلا ما يخص الطلب: الرابط أقصر */
const packReq = (kind, v, { id, name, phone, shop, key, pic }) => pack([kind, id, name, phone, shop, key, pic ? 1 : 0, Object.fromEntries(kindOf(kind).f.filter((q) => shown(q, v) && v[q.k] && v[q.k] !== q.skip).map((q) => [q.k, v[q.k]]))]);
/** ما في الرابط كتبه غيرنا: يُقبل بشكله فقط، ويُهرَّب عند العرض */
function unpack(t) {
  try {
    const [kind, id, name, phone, shop, key, pic, v] = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    if (!Object.hasOwn(KINDS, kind) || !/^\+?\d{9,15}$/.test(phone) || !/^[a-z0-9]{6,20}$/.test(id)) return null;
    return { kind, id, name: clean(name, 60), phone, shop: clean(shop, 120), key: /^[\w-]{22}$/.test(key) ? key : '', pic: !!pic, v: tidy(kind, v) };
  } catch { return null; }
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ─────────────── الزبون ───────────────

const myList = () => (Array.isArray(store.get(MY)) ? store.get(MY).filter((b) => b && Object.hasOwn(KINDS, b.kind)) : []);
const sig = (b) => JSON.stringify([b.kind, tidy(b.kind, b.v)]);
const listHtml = (kind, v) => `<ul class="list">${lines(kind, v).map((x) => `<li>${esc(lineText(x))}</li>`).join('')}</ul>`;
const mineHtml = (b) => `<div class="card" data-id="${esc(b.id)}"><h2>${esc(b.shop)}</h2><p class="mut">أُرسل ${esc(timeAgo(new Date(b.at).toISOString()))}. الجواب يصلك على واتساب.</p>
  ${listHtml(b.kind, tidy(b.kind, b.v))}${b.pic ? '<p class="mut" style="margin-top:8px">أرسل الصور في المحادثة نفسها.</p>' : ''}
  <div class="acts" style="margin-top:12px"><button class="b main" type="button" data-m="other">${kindOf(b.kind).other}</button><button class="b" type="button" data-m="again">عدّله وأرسله ثانية</button><a class="b wa" target="_blank" rel="noopener" href="${esc(waHref(b.to, ''))}">واتساب</a><button class="b" type="button" data-m="hide">إخفاء</button></div></div>`;
/** أزرار بطاقة الطلب. after(خبر): يعيد رسم الصفحة */
function mineClick(e, after) {
  const el = e.target.closest('[data-m]'); if (!el) return;
  const id = el.closest('[data-id]').dataset.id; const b = myList().find((x) => x.id === id); if (!b) return;
  if (el.dataset.m === 'hide') { store.set(MY, myList().filter((x) => x.id !== id)); after(); return; }
  store.set(DRAFT, { kind: b.kind, v: b.v, pic: b.pic });
  if (el.dataset.m === 'other') others(b.key, b);
  else if (location.hash === `#${b.key}`) after('again'); else location.hash = b.key;
}
/** غيره من النوع نفسه؛ ما كتبه الزبون ينتقل معه. الأول من ذكر كلمة من الطلب في بطاقته، والأخير من أُرسل إليه الطلب نفسه */
async function others(key, b = null) {
  const r = await call('sv_near', { p_key: key });
  if (!r.ok) { say(errText(r.error)); return; }
  const asked = new Set(b && b.v ? myList().filter((x) => sig(x) === sig(b)).map((x) => x.key) : []);
  const words = b && b.v ? lines(b.kind, tidy(b.kind, b.v)).flatMap(([, x]) => x.split(/[\s،]+/)).map((w) => w.replace(/^(وال|بال|ال)/, '').replace(/[ةه]$/, '')).filter((w) => w.length > 2 && !/\d/.test(w)) : [];
  const rank = (x) => (asked.has(x.key) ? 2 : words.some((w) => `${x.brands} ${x.name} ${x.address || ''}`.includes(w)) ? 0 : 1);
  const list = [...r.list].sort((x, y) => rank(x) - rank(y));
  open(b ? kindOf(b.kind).other : 'من يستقبل الطلبات', `<p class="mut" style="margin-bottom:8px">${!list.length ? 'لا يوجد غيره يستقبل الطلبات من الدليل الآن. اتصل بمن في القائمة.' : b ? 'ما كتبته ينتقل معك، ولا يُرسل حتى تضغط الإرسال.' : 'اختر لتكتب له طلبك.'}</p>
    ${list.map((x) => `<a class="out" href="#${esc(x.key)}"><b>${esc(x.name)}</b><small>${esc([asked.has(x.key) ? 'أرسلت له هذا الطلب' : '', b ? '' : kindOf(x.kind).of, x.brands, x.address].filter(Boolean).join('، '))}</small></a>`).join('')}
    <div class="acts" style="margin-top:12px"><a class="b" href="/${b ? `?c=${kindOf(b.kind).cat}` : ''}">${b ? 'القائمة في الدليل' : 'دليل حماة'}</a><button class="b" type="button" data-x>رجوع</button></div>`, () => {});
}

function customer(key) {
  let live = true; let s = null; let K = null; stop = () => { live = false; };
  const draw = () => {
    const d0 = store.get(DRAFT) || {}; const d = d0.kind === s.kind ? d0 : {}; const v = tidy(s.kind, d.v); const me = store.get(ME) || {};
    const mine = myList().filter((b) => b.key === key).slice(0, 3); document.title = `${K.open}، ${s.name}`;
    box.innerHTML = `<div class="head"><div><h1>${esc(s.name)}</h1>${s.address ? `<p class="mut">${esc(s.address)}</p>` : ''}</div><a class="b sm" href="${telHref(s.phone)}">اتصال</a></div>
      ${mine.map(mineHtml).join('')}
      ${s.live ? '' : `<div class="note"><b>معاينة</b><p>${ERR.not_yet}</p></div>`}${s.brands || s.note ? `<div class="note">${[esc(s.brands), esc(s.note)].filter(Boolean).join('<br>')}</div>` : ''}
      ${s.paused ? `<div class="card stack"><p>${ERR.paused}</p><button class="b main" type="button" id="other">${K.other}</button></div>` : `<form class="card" id="f">${fieldsHtml(s.kind, v)}
        ${K.pic ? `<label class="opt" id="pic" style="margin-bottom:12px"${picOk(s.kind, v) ? '' : ' hidden'}><input type="checkbox" name="pic"${d.pic ? ' checked' : ''}><span>${K.pic}<small>ترسلها على واتساب بعد الطلب</small></span></label>` : ''}
        <label>الاسم<input name="name" maxlength="60" autocomplete="name" value="${esc(me.name || '')}"></label>
        <label>رقم الجوال (يصلك الجواب عليه)<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(me.phone || '')}"></label>
        <p class="err" role="alert"></p><button class="b main full">أرسل على واتساب</button>
        <p class="mut" style="margin-top:12px">ما تكتبه لا يُحفظ في الدليل. ${K.tip}</p></form>`}
      ${payHtml(s.card)}
      <p class="mut" style="text-align:center"><a href="/?l=${s.card}">البطاقة في دليل حماة</a></p>`;
  };
  const picOf = (f, v) => picOk(s.kind, v) && f.pic.checked;
  box.oninput = () => {
    const f = $('#f'); if (!f) return; $('.err', f).textContent = '';
    const v = readFields(s.kind, f); syncFields(s.kind, f, v); if (K.pic) $('#pic').hidden = !picOk(s.kind, v);
    store.set(DRAFT, { kind: s.kind, v, pic: picOf(f, v) });
  };
  box.onclick = (e) => {
    if (e.target.id === 'other') { const d = store.get(DRAFT); others(key, d && d.kind === s.kind ? d : { kind: s.kind }); return; }
    mineClick(e, (w) => { if (!live) return; draw(); if (w && $('#f')) { $('#f').scrollIntoView({ behavior: 'smooth' }); say('راجع الطلب ثم أرسله'); } });
  };
  box.onsubmit = (e) => {
    e.preventDefault(); const f = e.target; const err = $('.err', f); const bad = (t, el) => { err.textContent = t; el.focus(); };
    err.textContent = '';
    const v = readFields(s.kind, f); const name = clean(f.name.value, 60); const phone = normalizePhone(f.phone.value); const pic = picOf(f, v); const id = newId();
    const no = missing(s.kind, f, v); if (no) { bad(...no); return; }
    if (name.length < 2) { bad('اكتب اسمك.', f.name); return; }
    if (!/^\+?\d{9,15}$/.test(phone)) { bad('اكتب رقم جوال صحيحاً ليصلك الجواب.', f.phone); return; }
    if (!s.live) { err.textContent = ERR.not_yet; return; }
    store.set(ME, { name, phone });
    const text = [`السلام عليكم، ${K.start}`, ...lines(s.kind, v).map(lineText), pic ? `${K.pic}، أرسلها بعد هذه الرسالة.` : '', `الاسم: ${name}`, `الهاتف: ${phone}`].filter(Boolean).join('\n');
    goWa(s.phone, `${text}\n\nمن دليل حماة. لصاحب العمل، جواب سريع بضغطات:\n${location.origin}/khidma/#r=${packReq(s.kind, v, { id, name, phone, shop: s.name, key, pic })}`);
    call('sv_count', { p_key: key }, { keepalive: true });
    store.set(MY, [{ id, at: Date.now(), key, shop: s.name, to: s.phone, kind: s.kind, v, pic }, ...myList()].slice(0, 20)); store.del(DRAFT); draw(); window.scrollTo(0, 0);
  };
  const load = async () => {
    const r = await call('sv_view', { p_key: key }); if (!live) return;
    if (r.ok) { s = r; K = kindOf(s.kind); draw(); } else failBox('تعذّر فتح الصفحة', errText(r.error), () => { loading(); load(); });
  };
  loading(); load();
}

// ─────────────── الدفتر: على جهاز صاحب العمل وحده ───────────────

/** [{id، s رمز صفحة البطاقة، kind، v الإجابات، n الاسم، p الرقم، st: new|deal|done، at، note}] */
const book = () => (Array.isArray(store.get(BOOK)) ? store.get(BOOK).filter((x) => x && Object.hasOwn(KINDS, x.kind)) : []);
/** يحفظ أو يحدّث. عند الامتلاء يخرج أقدم المنتهية أولاً. يعيد false إن رفض المتصفح الحفظ */
function keep(x) {
  let all = book(); const old = all.find((b) => b.id === x.id && b.s === x.s);
  all = [{ st: 'new', at: Date.now(), note: '', ...old, ...x }, ...all.filter((b) => b !== old)];
  while (all.length > 500) { const i = all.findLastIndex((b) => b.st === 'done'); all.splice(i < 0 ? all.length - 1 : i, 1); }
  return store.set(BOOK, all);
}
const FULL = 'لم يُحفظ. ذاكرة المتصفح ممتلئة أو التصفح خفي.';

// ─────────────── جواب صاحب العمل: كله على جهازه ───────────────

function reply(t) {
  stop = () => {}; const o = unpack(t); document.title = 'جواب سريع';
  if (!o) { failBox('هذا الرابط غير مكتمل', 'افتحه من رسالة الزبون نفسها، أو أجبه على واتساب مباشرة.'); return; }
  const K = kindOf(o.kind); const yes = K.yes(o.v); const mine = Object.hasOwn(keys(), o.key); const had = () => book().some((b) => b.id === o.id && b.s === o.key);
  box.innerHTML = `<div class="head"><div><h1>طلب ${esc(o.name || 'زبون')}</h1><p class="mut">${esc(o.shop)}</p></div><a class="b sm" href="${telHref(o.phone)}">اتصال</a></div>
    <form class="card"><h2>${esc(sum(o.kind, o.v))}</h2>${listHtml(o.kind, o.v)}${o.pic ? '<p class="mut">معه صور يرسلها في المحادثة.</p>' : ''}
      <div class="seg" style="margin-top:14px"><label style="grid-column:1/-1"><input type="radio" name="w" value="y"><span>${yes}</span></label><label><input type="radio" name="w" value="q"><span>أحتاج تفاصيل</span></label><label><input type="radio" name="w" value="x"><span>أعتذر</span></label></div>
      <div data-on="y" hidden>${K.price ? `<div class="two"><label>${K.price} بالليرة السورية، من<input name="lo" inputmode="numeric" dir="ltr" maxlength="15"></label><label>إلى (اختياري)<input name="hi" inputmode="numeric" dir="ltr" maxlength="15"></label></div>` : ''}
        ${K.day ? `<div class="two"><label>${K.day}<select name="day"><option value="">بلا تحديد</option>${[0, 1, 2, 3, 4, 5, 6, 7, 10, 14].map((n) => `<option>${esc(near(addDays(today(), n)))}</option>`).join('')}</select></label><label>الساعة (اختياري)<input name="at" maxlength="30" placeholder="بعد العصر"></label></div>` : ''}</div>
      <label data-on="q" hidden>ما الذي تحتاج معرفته؟<input name="q" maxlength="200"></label>
      <label data-on="x" hidden>السبب<select name="x">${K.nope.map((x) => `<option>${x}</option>`).join('')}</select></label>
      <label>ملاحظة (اختياري)<input name="note" maxlength="200" placeholder="${K.note}"></label>
      <p class="err" role="alert"></p><button class="b main full">أرسل الجواب على واتساب</button>
      ${mine ? '<button class="b full" type="button" id="book" style="margin-top:10px"></button><p class="mut" style="margin-top:12px">الدفتر على هذا الجهاز وحده.</p>' : '<p class="mut" style="margin-top:12px">لا يُحفظ شيء من هذه الصفحة.</p>'}</form>`;
  const word = () => { if (mine) $('#book').textContent = had() ? 'افتح دفتري' : 'احفظه في دفتري'; }; word();
  const save = (st) => { const ok = keep({ id: o.id, s: o.key, kind: o.kind, v: o.v, n: o.name, p: o.phone, ...(st ? { st } : {}) }); word(); return ok; };
  const way = () => ($('[name=w]:checked', box) || {}).value;
  box.oninput = () => { $('.err', box).textContent = ''; $$('[data-on]', box).forEach((x) => { x.hidden = x.dataset.on !== way(); }); };
  box.onclick = (e) => {
    if (e.target.id !== 'book') return;
    if (!had()) { say(save() ? 'حُفظ في دفترك' : FULL); return; }
    history.replaceState(null, '', location.pathname); clear(); desk(keys()[o.key]);
  };
  box.onsubmit = (e) => {
    e.preventDefault(); const f = e.target; const err = $('.err', box); const w = way(); const bad = (m, el) => { err.textContent = m; if (el) el.focus(); };
    if (!w) { bad('اختر الجواب أولاً.', $('[name=w]', box)); return; }
    const out = [];
    if (w === 'y') {
      const n = {}; for (const k of K.price ? ['lo', 'hi'] : []) { n[k] = amount(f[k].value); if (n[k] === false) { bad('السعر غير صحيح.', f[k]); return; } }
      if (n.lo && n.hi && n.hi < n.lo) { bad('السعر الأعلى أقل من الأدنى.', f.hi); return; }
      const cash = (x) => `${fmtNum(x)} ل.س`; const at = K.day ? clean(f.at.value, 30) : '';
      out.push(`✅ ${yes}`);
      if (n.lo || n.hi) out.push(`${K.price}: ${n.lo && n.hi && n.lo !== n.hi ? `من ${cash(n.lo)} إلى ${cash(n.hi)}` : cash(n.lo || n.hi)}`);
      if (K.day && (f.day.value || at)) out.push(`${K.day}: ${[f.day.value, at].filter(Boolean).join('، ')}`);
    } else if (w === 'q') { const q = clean(f.q.value, 200); if (!q) { bad('اكتب ما تحتاج معرفته.', f.q); return; } out.push(`❓ ${q}`); } else out.push(`❌ أعتذر، ${f.x.value}.`);
    goWa(o.phone, [`السلام عليكم${o.name ? ` ${o.name}` : ''}، جواب ${o.shop || 'صاحب العمل'}:`, sum(o.kind, o.v), ...out, clean(f.note.value, 200),
      w === 'x' ? `لسؤال غيرنا: ${location.origin}/khidma/` : ''].filter(Boolean).join('\n'));
    if (mine && w !== 'x' && !had()) say(save() ? 'حُفظ الطلب في دفترك' : FULL);
  };
}

// ─────────────── صاحب العمل ───────────────

const desks = () => { const d = store.get(DESKS); return d && typeof d === 'object' ? d : {}; };
const keys = () => { const d = store.get(KEYS); return d && typeof d === 'object' ? d : {}; };
/** بلا رمز: يحذف اللوحة. ورقم قديم للبطاقة نفسها يُحذف */
const setDesk = (card, tok, key) => {
  const d = desks(); const old = d[card]; Object.keys(d).forEach((c) => { if (tok && d[c] === tok) delete d[c]; }); if (tok) d[card] = tok; else delete d[card];
  const k = Object.fromEntries(Object.entries(keys()).filter(([, t]) => t !== (tok || old))); if (tok) k[key] = tok;
  store.set(DESKS, d); store.set(KEYS, k); store.set(CARDS, Object.keys(d).map(Number));
};

function desk(tok, S = null) {
  let live = true; let tab = 'new'; let find = ''; stop = () => { live = false; };
  /** طلب يعيد اللوحة كاملة فتُرسم؛ وعند الخطأ يعيد نصه */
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
  // ───── الدفتر
  const TABS = [['new', 'الجديدة'], ['deal', 'المتفق عليها'], ['done', 'المنتهية']];
  const mineBook = () => book().filter((x) => x.s === S.key);
  /** يوم الطلب إن كان له يوم، لترتيب الرحلات والنقليات */
  const dayOf = (x) => { const q = kindOf(x.kind).f.find((y) => y.k === 'date'); return q && shown(q, x.v) ? x.v.date || '' : ''; };
  const RIM = new Set(['قرب', 'جانب', 'مقابل', 'شارع', 'طريق', 'حي', 'منطقة', 'أو', 'في']);
  const places = (t) => String(t || '').split(/[\s،,]+/).filter((w) => w.length > 2 && !RIM.has(w));
  /** في العقارات: الشاري مع البائع، والمستأجر مع المؤجر؛ النوع نفسه وكلمة مشتركة في المكان */
  const PAIR = { 'شراء': 'بيع عقاري', 'بيع عقاري': 'شراء', 'استئجار': 'تأجير عقاري', 'تأجير عقاري': 'استئجار' };
  const suits = (x, all) => (x.kind !== 'estate' || x.st === 'done' ? [] : all.filter((y) => y.kind === 'estate' && y.st !== 'done' && y.id !== x.id && y.v.want === PAIR[x.v.want] && y.v.type === x.v.type && places(y.v.place).some((w) => places(x.v.place).includes(w))));
  const itemHtml = (x, all) => {
    const d = dayOf(x); const fit = suits(x, all); const gone = d && d < today() && x.st !== 'done';
    return `<div class="job" data-b="${esc(x.id)}"><b>${esc(sum(x.kind, x.v))}</b><p>${esc(x.n || 'بلا اسم')}${x.p ? `، <bdi dir="ltr">${esc(x.p)}</bdi>` : ''}</p>${d ? `<span class="st${gone ? ' no' : ''}">${gone ? `مضى ${esc(dayText(d))}` : esc([near(d), x.v.at].filter(Boolean).join('، '))}</span>` : ''}
      ${x.note ? `<p class="mut">${esc(x.note)}</p>` : ''}${fit.length ? `<div class="hit"><b>يناسبه في دفترك:</b> ${fit.slice(0, 3).map((y) => esc([y.n || 'بلا اسم', y.v.place, y.v.size, y.v.price].filter(Boolean).join('، '))).join('<br>')}${fit.length > 3 ? `<br>و${fit.length - 3} غيرها` : ''}</div>` : ''}
      <div class="acts">${x.st === 'new' ? '<button class="b sm main" type="button" data-do="deal">اتفقنا</button>' : x.st === 'deal' ? '<button class="b sm main" type="button" data-do="done">انتهى</button>' : ''}<button class="b sm" type="button" data-do="edit">فتح</button>${x.p ? `<a class="b sm wa" target="_blank" rel="noopener" href="${esc(waHref(x.p, `السلام عليكم${x.n ? ` ${x.n}` : ''}، من ${S.name} بخصوص طلبك (${sum(x.kind, x.v)}): `))}">واتساب</a><a class="b sm" href="${telHref(x.p)}">اتصال</a>` : ''}</div></div>`;
  };
  const bookHtml = () => {
    const all = mineBook(); const n = (k) => all.filter((x) => x.st === k).length;
    const has = (x) => !find || [x.n, x.p, x.note, ...lines(x.kind, x.v).map(([, y]) => y)].join(' ').includes(find);
    const list = all.filter((x) => x.st === tab && has(x)).sort((x, y) => (tab === 'done' ? 0 : (dayOf(x) || '9').localeCompare(dayOf(y) || '9')) || y.at - x.at);
    return `<div class="bar"><h2>دفتر الطلبات</h2><button class="b sm main" type="button" data-do="add">أضف طلباً</button></div>
      ${all.length ? `<div class="tabs">${TABS.map(([k, w]) => `<button class="b sm" type="button" data-tab="${k}" aria-pressed="${k === tab}">${w} ${n(k)}</button>`).join('')}</div>${all.length > 6 ? `<label>بحث<input id="jf" autocomplete="off" value="${esc(find)}"></label>` : ''}<div>${list.slice(0, 60).map((x) => itemHtml(x, all)).join('') || '<p class="mut">لا شيء هنا.</p>'}${list.length > 60 ? `<p class="mut">و${list.length - 60} غيرها. ابحث لتصل إليها.</p>` : ''}</div>`
    : `<p class="mut">حين تجيب زبوناً من رابط الجواب السريع يُحفظ طلبه هنا وحده. ومن اتصل بك هاتفياً أضفه بنفسك.${S.kind === 'estate' ? ' ونُظهر لك من يعرض ما يطلبه غيره.' : ''}</p>`}
      <p class="mut" style="margin-top:10px">الدفتر على هذا الجهاز وحده، ولا يصل إلى الدليل.${all.length ? ' <a href="#" data-do="copy">انسخه</a> لتحتفظ به في مكان آخر.' : ''}</p>`;
  };
  const redraw = () => { const n = $('#jobs'); if (n) n.innerHTML = bookHtml(); };
  const itemOf = (el) => { const b = el && el.closest('[data-b]'); return b && mineBook().find((x) => x.id === b.dataset.b); };
  const setSt = (el, st, msg) => { const x = itemOf(el); if (!x) return; const ok = keep({ ...x, st }); redraw(); say(ok ? msg : FULL); };
  const card = (x, title) => {
    open(title, `${fieldsHtml(x.kind, x.v)}<label>اسم الزبون<input name="n" maxlength="60" autocomplete="off" value="${esc(x.n || '')}"></label><label>جواله<input name="p" type="tel" dir="ltr" maxlength="20" autocomplete="off" value="${esc(x.p || '')}"></label>
      <label>ملاحظة لك (اختياري)<input name="note" maxlength="200" autocomplete="off" value="${esc(x.note || '')}"></label>${x.id ? `<label>الحال<select name="st">${TABS.map(([k, w]) => `<option value="${k}"${k === x.st ? ' selected' : ''}>${w}</option>`).join('')}</select></label>` : ''}
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button>${x.id ? '<button class="b bad" type="button" id="jd">حذف</button>' : ''}</div>`, (f) => {
      const v = readFields(x.kind, f); const no = missing(x.kind, f, v); const ph = f.p.value.trim() ? normalizePhone(f.p.value) : '';
      if (no && !(x.id && no[1].type === 'date' && no[1].value === x.v[no[1].name.slice(2)])) { formErr(no[0]); no[1].focus(); return; }   // يوم مضى لا يمنع حفظ غيره
      if (ph && !/^\+?\d{9,15}$/.test(ph)) { formErr('رقم الزبون غير صحيح. صحّحه أو اتركه فارغاً.'); f.p.focus(); return; }
      if (!ph && !clean(f.n.value)) { formErr('اكتب اسم الزبون أو جواله.'); f.n.focus(); return; }
      const ok = keep({ ...x, id: x.id || newId(), s: S.key, v, n: clean(f.n.value, 60), p: ph, note: clean(f.note.value, 200), ...(f.st ? { st: f.st.value } : {}) });
      if (!ok) { formErr(FULL); return; }
      if (!x.id) { tab = 'new'; find = ''; } dlg.close(); redraw(); say('حُفظ في دفترك');
    });
    const f = $('form', dlg); f.oninput = () => { $('.err', dlg).textContent = ''; syncFields(x.kind, f, readFields(x.kind, f)); };
    if (x.id) { $$('[type=date]', f).forEach((n) => n.removeAttribute('min')); $('#jd', dlg).onclick = async () => { if (!(await ask('حذف الطلب', `يُحذف «${esc(sum(x.kind, x.v))}» من دفترك نهائياً.`, 'حذف', true))) return; store.set(BOOK, book().filter((y) => !(y.id === x.id && y.s === x.s))); redraw(); say('حُذف'); }; }
  };
  const JOB = {
    add: () => card({ kind: S.kind, v: tidy(S.kind, {}) }, 'طلب جديد'),
    edit: (el) => { const x = itemOf(el); if (x) card({ ...x, v: tidy(x.kind, x.v) }, 'الطلب'); },
    deal: (el) => setSt(el, 'deal', 'انتقل إلى المتفق عليها'),
    done: (el) => setSt(el, 'done', 'انتقل إلى المنتهية'),
    copy: () => copy(TABS.map(([k, w]) => { const l = mineBook().filter((x) => x.st === k); return l.length ? `${w}:\n${l.map((x) => `- ${[...lines(x.kind, x.v).map(lineText), x.n, x.p, x.note].filter(Boolean).join('، ')}`).join('\n')}` : ''; }).filter(Boolean).join('\n\n'), 'نُسخ الدفتر. الصقه حيث تريد'),
  };
  const statusHtml = () => {
    if (S.status === 'sent') return `<div class="note"><b>وصل طلبك إلى إدارة الدليل</b><p>يظهر زر «${kindOf(S.kind).open}» على بطاقتك بعد الموافقة، وقد نتصل بك للتأكد.</p></div>`;
    if (S.status === 'refused') return '<div class="note"><b>لم يُفعَّل الزر</b><p>لم توافق الإدارة. تواصل معها إن كنت صاحب العمل، أو أرسل من جديد.</p><div class="acts"><button class="b main" type="button" data-do="send">أرسل من جديد</button></div></div>';
    return S.paused ? '<div class="note"><b>الطلبات متوقفة مؤقتاً</b><p>الزر مخفي عن الزبائن. شغّله من الإعدادات.</p></div>'
      : '';
  };
  /** للعلم فقط: آخر اللوحة */
  const liveNote = () => (S.status === 'sent' || S.status === 'refused' || S.paused ? '' : `<div class="note"><b>بطاقتك تستقبل الطلبات</b><p>${S.asks ? `عدد الطلبات حتى الآن: ${fmtNum(S.asks)}.` : 'لم يصل طلب بعد.'}</p></div>`);
  const draw = () => {
    document.title = `طلبات ${S.name}`; const link = `${location.origin}/khidma/#${S.key}`;
    box.innerHTML = `<div class="head"><div><h1>${esc(S.name)}</h1><p class="mut">${kindOf(S.kind).of}. <a href="/?l=${S.card}">البطاقة</a>، <a href="/sham/#s=${S.card}">شام كاش</a>${Object.keys(desks()).length > 1 ? '، <a href="#" data-do="all">لوحاتي</a>' : ''}</p></div><button class="b sm" type="button" data-do="set">إعدادات</button></div>
      ${statusHtml()}
      ${store.get(KEPT) ? '' : '<div class="note"><b>احفظ رابط لوحتك</b><p>لا توجد كلمة مرور. هذا الرابط وحده يعيد لك لوحتك إن غيّرت جوالك. لا ترسله لزبون.</p><div class="acts"><button class="b sm main" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="kept">حفظته</button></div></div>'}
      ${S.status === 'live' ? `<div class="card" id="jobs">${bookHtml()}</div>` : ''}
      <details class="card"${S.asks || mineBook().length ? '' : ' open'}><summary>كيف يصلك الطلب؟</summary><p>1. رسالة واتساب على <bdi dir="ltr">${esc(S.phone)}</bdi> فيها كل ما تحتاج معرفته.<br>2. في آخرها رابط «جواب سريع»: السعر والموعد، أو تحتاج تفاصيل، أو تعتذر.<br>3. يُحفظ الطلب في دفترك على هذا الجهاز.</p>
        <p class="mut" style="margin:10px 0">الطلبات نفسها لا تُحفظ في الدليل.</p><div class="acts"><a class="b sm" target="_blank" rel="noopener" href="/khidma/#r=${packReq(S.kind, tidy(S.kind, kindOf(S.kind).demo), { id: 'example0', name: 'زبون تجربة', phone: S.phone, shop: S.name, key: '' })}">جرّب صفحة الجواب</a></div></details>
      ${S.status === 'live' ? `<div class="card stack"><h2>رابط صفحتك لزبائنك</h2><div class="acts"><button class="b sm main" type="button" data-do="link">نسخ الرابط</button><a class="b sm wa" target="_blank" rel="noopener" href="${esc(`https://wa.me/?text=${encodeURIComponent(`${kindOf(S.kind).open}، ${S.name}:\n${link}`)}`)}">واتساب</a><a class="b sm" href="/khidma/#${esc(S.key)}" target="_blank" rel="noopener">معاينة</a></div></div>` : ''}
      ${liveNote()}
      <details class="card"><summary>حسابي</summary><div class="acts"><button class="b sm" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="rotate">تغيير رابط لوحتي</button><button class="b sm bad" type="button" data-do="del">حذف الزر من بطاقتي</button></div></details>`;
  };
  const run = async (fn, args, msg) => { const er = await act(fn, args); if (er) say(er); else if (live && msg) say(msg); };
  const ACT = {
    set: () => open('الإعدادات', `<label>جوال واتساب العمل (تصله الطلبات ويراه الزبائن)<input name="phone" type="tel" dir="ltr" maxlength="20" value="${esc(S.phone)}"></label>
      <label>نوع العمل<select name="kind">${Object.entries(KINDS).map(([k, x]) => `<option value="${k}"${k === S.kind ? ' selected' : ''}>${x.of}</option>`).join('')}</select></label>
      <label>${kindOf(S.kind).brands}<input name="brands" maxlength="160" placeholder="${kindOf(S.kind).bph}" value="${esc(S.brands)}"></label>
      <label>ملاحظة للزبائن (اختياري)<input name="note" maxlength="160" placeholder="نجيب على الرسائل خلال وقت الدوام" value="${esc(S.note)}"></label>
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="paused"${S.paused ? ' checked' : ''}><span>إيقاف الطلبات مؤقتاً<small>يختفي الزر من بطاقتك حتى تعيده</small></span></label>
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const p_phone = normalizePhone(f.phone.value);
      if (!isMobile(p_phone)) { formErr(ERR.mobile); return; }
      const er = await act('sv_set', { p_phone, p_kind: f.kind.value, p_brands: f.brands.value, p_note: f.note.value, p_paused: f.paused.checked });
      if (er) formErr(er); else if (live) { dlg.close(); say('حُفظت الإعدادات'); }
    }),
    send: () => run('sv_send', {}, 'وصل طلبك إلى الإدارة'),
    link: () => copy(`${location.origin}/khidma/#${S.key}`, 'نُسخ رابط صفحتك'),
    keep: () => copy(`${location.origin}/khidma/#a=${tok}`, 'نُسخ رابط لوحتك. احفظه ولا ترسله لأحد'),
    kept: () => { store.set(KEPT, 1); draw(); },
    all: () => { stop(); home(); },
    rotate: async () => { if (await ask('تغيير رابط لوحتك', 'استعمله إن وصل رابط لوحتك إلى غيرك. القديم يتوقف على كل الأجهزة، ورابط صفحتك للزبائن يبقى يعمل.', 'تغيير')) { store.del(KEPT); run('sv_rotate', {}, 'تغيّر الرابط. انسخ الجديد واحفظه'); } },
    del: async () => {
      if (!(await ask('حذف الزر من بطاقتي', 'يختفي الزر ويُحذف دفترك من هذا الجهاز نهائياً. بطاقتك في الدليل تبقى كما هي.', 'حذف نهائي', true))) return;
      const er = await act('sv_delete'); if (er) { say(er); return; }
      store.set(BOOK, book().filter((x) => x.s !== S.key)); stop(); setDesk(S.card); store.del(KEPT); home(); say('حُذف الزر من بطاقتك');
    },
  };
  box.onclick = (e) => {
    const g = live && e.target.closest('[data-tab]'); if (g) { tab = g.dataset.tab; redraw(); return; }
    const b = live && e.target.closest('[data-do]'); if (b) { e.preventDefault(); (JOB[b.dataset.do] || ACT[b.dataset.do])(b); }
  };
  box.oninput = (e) => { if (e.target.id !== 'jf') return; find = clean(toLatinDigits(e.target.value), 60); redraw(); const n = $('#jf'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
  if (S) { setDesk(S.card, tok, S.key); draw(); return; }
  loading();
  act('sv_me').then((er) => { if (er && live) failBox('تعذّر فتح لوحتك', er, () => { stop(); desk(tok); }); });
}

// ─────────────── البداية ───────────────

/** لوحات هذا الجهاز وطلباته */
function home() {
  history.replaceState(null, '', location.pathname); clear();
  const ds = Object.entries(desks());
  if (ds.length === 1 && !myList().length) { desk(ds[0][1]); return; }
  let live = true; stop = () => { live = false; };
  document.title = 'اطلب خدمتك';
  const draw = () => {
    const mine = myList();
    box.innerHTML = `<div class="head"><h1>${ds.length ? 'الطلبات' : 'طلباتي'}</h1></div>${ds.map(([c, t]) => `<div class="card bar"><h2 data-n="${esc(c)}">لوحة عملي</h2><a class="b main" href="#a=${esc(t)}">افتح</a></div>`).join('')}${mine.map(mineHtml).join('')}
      ${ds.length || mine.length ? '' : '<div class="card stack"><p>لا طلبات محفوظة على هذا الجهاز.</p><p class="mut">لطلب عقار أو سفر أو نقل أو درس افتح بطاقة صاحب الخدمة في الدليل واضغط زر الطلب. وإن كنت صاحب عمل فافتح بطاقتك واضغط «استقبل طلبات الزبائن من بطاقتك»، أو افتح رابط لوحتك الذي حفظته.</p></div>'}
      <div class="acts" style="margin-top:12px"><button class="b" type="button" id="find">من يستقبل الطلبات</button><a class="b" href="/?c=32">عقارات</a><a class="b" href="/?c=31">سفر وسياحة</a><a class="b" href="/?c=28">توصيل</a></div>`;
  };
  draw();
  box.onclick = (e) => { if (e.target.id === 'find') { others(null); return; } mineClick(e, () => { if (live) draw(); }); };
  ds.forEach(([c, t]) => call('sv_me', { p_token: t }).then((r) => { const n = live && box.querySelector(`[data-n="${c}"]`); if (r.ok && n) n.textContent = r.name; else if (r.error === 'not_found') setDesk(c); }));
}

/** من بطاقة الدليل: n رقم البطاقة (بموافقة الإدارة)، أو c رمز صاحب الرقم */
function enter({ card, owner }) {
  let live = true; stop = () => { live = false; };
  const fn = owner ? 'sv_card' : 'sv_ask';
  const go = async (p_go, p_phone = '', p_kind = '', p_brands = '') => {
    let r = null;
    // رابط صاحب الرقم لا يقول أي بطاقة: تُجرَّب لوحات هذا الجهاز ليعرف إن كانت لوحتها هنا
    for (const t of owner && !p_go ? [...Object.values(desks()), null] : [owner ? null : desks()[card] || null]) {
      r = await call(fn, { ...(owner ? { p_owner: owner } : { p_card: card }), p_token: t, p_phone, p_brands, p_kind, p_go });
      if (r.key && !r.token) r.token = t;
      if (r.mode === 'link') r = await call(fn, { p_owner: owner, p_token: t, p_go: true }).then((x) => (x.ok ? { ...x, token: t } : x));
      if (r.key || !r.ok) break;
    }
    if (!live) return '';
    if (r.ok && r.key) { history.replaceState(null, '', location.pathname); stop(); clear(); desk(r.token, r); return ''; }
    if (!r.ok) return r;
    form(r); return '';
  };
  const first = async () => { loading(); const r = await go(false); if (r) failBox('استقبال الطلبات', errText(r.error), r.error && !['rate', 'off'].includes(r.error) ? null : first); };
  const form = (r) => {
    const K = kindOf(r.kind);
    box.innerHTML = r.mode === 'take' ? `<form class="card stack"><h1>لوحتك مفتوحة على جهاز آخر</h1><p>لبطاقة «${esc(r.name)}» لوحة طلبات. فتحها هنا يوقفها على الجهاز الآخر، وتبقى إعداداتها كما هي.</p><p class="err" role="alert"></p><button class="b main full">افتحها هنا</button></form>`
      : `<form class="card stack"><h1>استقبل طلبات الزبائن من بطاقتك</h1><p>لبطاقة «${esc(r.name)}» في دليل حماة:</p><p>1. يجيب الزبون عن أسئلة قصيرة تناسب مهنتك، ويصلك طلبه على واتساب.<br>2. تجيبه بضغطات: السعر والموعد، أو تعتذر.<br>3. يُحفظ الطلب في دفتر على جوالك وحده.</p>
        <label>جوال واتساب العمل<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(r.phone || '')}"></label><label>نوع العمل<select name="kind">${Object.entries(KINDS).map(([k, x]) => `<option value="${k}"${k === r.kind ? ' selected' : ''}>${x.of}</option>`).join('')}</select></label><label><span id="bl">${K.brands}</span><input name="brands" maxlength="160" placeholder="${K.bph}"></label>${owner ? '' : '<p class="mut">يظهر الزر على البطاقة بعد موافقة إدارة الدليل.</p>'}<p class="err" role="alert"></p><button class="b main full">${owner ? 'ابدأ' : 'أرسل الطلب'}</button></form>`;
    const sel = $('[name=kind]', box); if (sel) sel.onchange = () => { const k = kindOf(sel.value); $('#bl').textContent = k.brands; $('[name=brands]', box).placeholder = k.bph; };
    $('form', box).onsubmit = async (e) => {
      e.preventDefault(); const f = e.target; const err = $('.err', f); const b = $('button', f); err.textContent = '';
      const ph = f.phone ? normalizePhone(f.phone.value) : '';
      if (f.phone && !isMobile(ph)) { err.textContent = ERR.mobile; f.phone.focus(); return; }
      b.disabled = true; const x = await go(true, ph, f.kind ? f.kind.value : '', f.brands ? f.brands.value : ''); b.disabled = false; if (x) err.textContent = errText(x.error);
    };
  };
  first();
}

let stop = () => {};
function clear() { box.onclick = null; box.oninput = null; box.onsubmit = null; }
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
route();
