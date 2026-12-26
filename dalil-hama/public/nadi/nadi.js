// «اشترك بالنادي» (v1.50.0، migration 0059): برنامج مستقل للنوادي والمسابح، قواعد فصله في docs/PROGRAMS.md.
//   /nadi/#رمز        الناس: الاشتراكات والمواعيد وطلب الاشتراك
//   /nadi/#s=رمز      بطاقة المشترك: كم بقي وكم زيارة وكم عليه
//   /nadi/#r=…        صاحب النادي: الرابط داخل رسالة الزبون، يسجله بضغطة. ما بعد # لا يصل إلى أي خادم
//   /nadi/            لوحة صاحب النادي المحفوظة على هذا الجهاز، وإلا فبطاقات الاشتراك
//   /nadi/#n=رقم      من بطاقة: لا يظهر شيء قبل موافقة الإدارة    #c=رمز برابط صاحب الرقم    #a=رمز جهاز آخر
// اسم المشترك ورقمه لا يصلان إلى الخادم. لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, telHref, isMobile, normalizePhone, waHref } from '/assets/js/core.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const box = $('#box');
const dlg = $('#dlg');
const DESKS = 'dh:nadi';          // {رقم البطاقة: رمز اللوحة} على جهاز صاحبها
const CARDS = 'dh:nadi-cards';    // أرقام بطاقاته: يظهر له فيها زر لوحته في الدليل (app.js)
const KEPT = 'dh:nadi-kept';
const KEYS = 'dh:nadi-keys';      // {رمز صفحة البطاقة: رمز اللوحة}. به لا برقم البطاقة، فالرقم قد يتغير (0050)
const WHO = 'dh:nadi-who';        // {رمز الصفحة:رقم الاشتراك: {n، p، c رمز بطاقته}} على جهاز النادي وحده
const MY = 'dh:nadi-my';          // رموز بطاقاتي (المشترك)
const ME = 'dh:nadi-me';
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
  many: 'وصلت إلى أقصى عدد من المشتركين.',
  plans: 'راجع الاشتراكات: لكل اشتراك اسم وأيام من 1 إلى 730.',
  day: 'التاريخ غير مقبول.',
  no_sub: 'هذا المشترك حُذف من جهاز آخر.',
  frozen: 'اشتراكه موقوف مؤقتاً. ألغِ الإيقاف أولاً.',
  ended: 'انتهى اشتراكه. جدّده أولاً.',
  early: 'لم يبدأ اشتراكه بعد.',
  used: 'استعمل كل زياراته. جدّده.',
  again: 'دخل اليوم من قبل.',
  changed: 'تغيّر هذا الاشتراك من قبل.',
};
const errText = (e) => ERR[e] || 'تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.';
const call = (fn, args = {}, opts) => rpc(fn, args, opts).catch(() => ({ ok: false }));
const goWa = (phone, text) => { const u = waHref(phone, text); const w = window.open(u, '_blank'); if (w) w.opener = null; else location.href = u; };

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
/** جوال الزبون: ما يبدأ بـ09 عشرة أرقام تماماً، وغيره (أجنبي) بطوله */
const okPhone = (p) => (p.startsWith('09') ? isMobile(p) : /^\+?\d{9,15}$/.test(p));
const clean = (s, n = 80) => toLatinDigits(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const desks = () => { const d = store.get(DESKS); return d && typeof d === 'object' ? d : {}; };
const keys = () => { const d = store.get(KEYS); return d && typeof d === 'object' ? d : {}; };
/** بلا رمز: يحذف اللوحة. ورقم قديم للبطاقة نفسها يُحذف */
const setDesk = (card, tok, key) => {
  const d = desks(); const old = d[card]; Object.keys(d).forEach((c) => { if (tok && d[c] === tok) delete d[c]; }); if (tok) d[card] = tok; else delete d[card];
  const k = Object.fromEntries(Object.entries(keys()).filter(([, t]) => t !== (tok || old))); if (tok) k[key] = tok;
  store.set(DESKS, d); store.set(KEYS, k); store.set(CARDS, Object.keys(d).map(Number));
};

// ─────────────── مشترك ومن يطلب ───────────────

const dayNum = (d) => Date.parse(`${d}T00:00:00Z`) / 864e5;
const addDays = (d, n) => new Date((dayNum(d) + n) * 864e5).toISOString().slice(0, 10);
const dayText = (d) => new Intl.DateTimeFormat('ar-SY-u-nu-latn', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(dayNum(d) * 864e5)).replace(/\u200f/g, '');
const cash = (n) => `${fmtNum(n)} ل.س`;
const daysWord = (n) => (n === 1 ? 'يوم واحد' : n === 2 ? 'يومان' : n <= 10 ? `${n} أيام` : `${n} يوماً`);
const planText = (p) => [daysWord(p.d), p.v ? (p.v === 1 ? 'زيارة واحدة' : p.v === 2 ? 'زيارتان' : `${p.v} ${p.v <= 10 ? 'زيارات' : 'زيارة'}`) : '', p.p ? cash(p.p) : ''].filter(Boolean).join('، ');
const newCode = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const pack = (o) => { let s = ''; new TextEncoder().encode(JSON.stringify(o)).forEach((b) => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
/** ما في رابط الطلب كتبه غيرنا: يُقبل بشكله فقط */
function unpack(t) {
  try {
    const [key, name, phone, plan] = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    if (!/^[\w-]{22}$/.test(key) || !/^\+?\d{9,15}$/.test(phone)) return null;
    return { key, name: clean(name, 60), phone, plan: clean(plan, 60) };
  } catch { return null; }
}
const mySubs = () => (Array.isArray(store.get(MY)) ? store.get(MY).filter((x) => /^[\w-]{22}$/.test(x)) : []);
/** حال المشترك: [الصنف، النص] */
function stateOf(s, today) {
  if (s.frozen) return ['wait', `موقوف مؤقتاً، بقي ${daysWord(Math.max(s.left, 0))}`];
  if (s.d1 < today) return ['no', `انتهى ${dayText(s.d1)}`];
  if (s.visits && s.used >= s.visits) return ['no', 'انتهت زياراته'];
  if (s.d0 > today) return ['wait', `يبدأ ${dayText(s.d0)}`];
  return [s.left <= 5 ? 'wait' : '', s.left === 1 ? 'آخر يوم' : `بقي ${daysWord(s.left)}`];
}

function club(key) {
  let live = true; let s = null; stop = () => { live = false; };
  const draw = () => {
    const me = store.get(ME) || {}; document.title = `الاشتراك في ${s.name}`;
    box.innerHTML = `<div class="head"><div><h1>${esc(s.name)}</h1>${s.address ? `<p class="mut">${esc(s.address)}</p>` : ''}</div><a class="b sm" href="${telHref(s.phone)}">اتصال</a></div>
      ${s.live ? '' : '<div class="note"><b>معاينة</b><p>لا يرى الناس هذه الصفحة قبل موافقة إدارة الدليل.</p></div>'}${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}
      ${s.hours ? `<div class="card"><h2>المواعيد</h2><p style="white-space:pre-line;margin-top:6px">${esc(s.hours)}</p></div>` : ''}
      <div class="card"><h2>الاشتراكات</h2>${s.plans.map((p) => `<div class="plan"><div><b>${esc(p.n)}</b><p class="mut">${esc(planText(p))}</p></div></div>`).join('') || '<p class="mut">لم يكتب الأسعار بعد. اسأله على واتساب.</p>'}</div>
      ${s.paused ? '<div class="card"><p>طلب الاشتراك من هنا متوقف مؤقتاً. اتصل بالنادي.</p></div>' : `<form class="card" id="f"><h2 style="margin-bottom:10px">اطلب الاشتراك</h2>
        ${s.plans.length ? `<label>أي اشتراك؟<select name="plan">${s.plans.map((p) => `<option>${esc(p.n)}</option>`).join('')}<option value="">أريد أن أسأل أولاً</option></select></label>` : ''}
        <label>الاسم<input name="name" maxlength="60" autocomplete="name" value="${esc(me.name || '')}"></label><label>رقم الجوال<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(me.phone || '')}"></label>
        <p class="err" role="alert"></p><button class="b main full">أرسل على واتساب</button><p class="mut" style="margin-top:12px">اسمك ورقمك لا يُحفظان في الدليل. الدفع للنادي مباشرة.</p></form>`}
      ${payHtml(s.card)}
      <p class="mut" style="text-align:center">${mySubs().length ? '<a href="#mine">بطاقاتي</a> · ' : ''}<a href="/?l=${s.card}">البطاقة في دليل حماة</a></p>`;
  };
  box.onsubmit = (e) => {
    e.preventDefault(); const f = e.target; const err = $('.err', f); err.textContent = '';
    const name = clean(f.name.value, 60); const phone = normalizePhone(f.phone.value); const plan = f.plan ? f.plan.value : '';
    if (name.length < 2) { err.textContent = 'اكتب اسمك.'; f.name.focus(); return; }
    if (!okPhone(phone)) { err.textContent = 'اكتب رقم جوال صحيحاً ليصلك الجواب.'; f.phone.focus(); return; }
    if (!s.live) { err.textContent = 'لم يبدأ النادي استقبال الطلبات بعد.'; return; }
    store.set(ME, { name, phone });
    goWa(s.phone, [`السلام عليكم، ${plan ? `أريد الاشتراك: ${plan}` : 'أريد أن أسأل عن الاشتراك'}`, `الاسم: ${name}`, `الهاتف: ${phone}`, '', 'من دليل حماة. لصاحب النادي، لتسجيله بضغطة:', `${location.origin}/nadi/#r=${pack([key, name, phone, plan])}`].join('\n'));
  };
  const load = async () => {
    const r = await call('nd_view', { p_key: key }); if (!live) return;
    if (r.ok) { s = r; draw(); } else failBox('تعذّر فتح الصفحة', errText(r.error), () => { loading(); load(); });
  };
  loading(); load();
}

/** بطاقة المشترك على جواله */
function member(code) {
  let live = true; stop = () => { live = false; };
  const load = async () => {
    const r = await call('nd_sub', { p_code: code }); if (!live) return;
    if (!r.ok) { failBox('بطاقة الاشتراك', r.error === 'gone' ? 'لم تعد هذه البطاقة موجودة. اسأل النادي.' : errText(r.error), r.error === 'gone' || r.error === 'off' ? null : () => { loading(); load(); }); return; }
    store.set(MY, [code, ...mySubs().filter((x) => x !== code)].slice(0, 10));
    const [cls, word] = stateOf(r, r.today); const big = !r.frozen && r.d1 >= r.today && r.d0 <= r.today && !(r.visits && r.used >= r.visits); document.title = `اشتراكي في ${r.club}`;
    box.innerHTML = `<div class="head"><div><h1>${esc(r.club)}</h1><p class="mut">مشترك رقم <bdi dir="ltr">${Number(r.no)}</bdi></p></div><a class="b sm" href="${telHref(r.phone)}">اتصال</a></div>
      <div class="card mid"><p class="mut">${esc(r.plan)}</p>${big ? `<div class="big">${Number(r.left)}</div><p>${r.left === 1 ? 'آخر يوم' : r.left === 2 ? 'يومان باقيان' : r.left <= 10 ? 'أيام باقية' : 'يوماً باقياً'}</p>` : ''}${big && !cls ? '' : `<span class="st ${cls}">${esc(word)}</span>`}<p class="mut">من ${esc(dayText(r.d0))} إلى ${esc(dayText(r.d1))}</p>
        ${r.visits ? `<p>الزيارات: ${Number(r.used)} من ${Number(r.visits)}</p>` : r.used ? `<p class="mut">عدد الزيارات: ${Number(r.used)}</p>` : ''}${r.due ? `<p><b>الباقي عليك: ${esc(cash(r.due))}</b></p>` : ''}</div>
      ${r.hours ? `<div class="card"><h2>المواعيد</h2><p style="white-space:pre-line;margin-top:6px">${esc(r.hours)}</p></div>` : ''}
      <a class="b wa full" target="_blank" rel="noopener" style="margin-bottom:10px" href="${esc(waHref(r.phone, `السلام عليكم، أنا المشترك رقم ${r.no}، أريد تجديد اشتراكي (${r.plan}).`))}">جدّد على واتساب</a>
      ${payHtml(r.card, r.due || '', r.due ? r.no : '')}${r.key ? `<p class="mut" style="text-align:center"><a href="#${esc(r.key)}">صفحة النادي</a></p>` : ''}`;
  };
  loading(); load();
}

function reply(t) {
  stop = () => {}; const o = unpack(t); document.title = 'طلب اشتراك';
  if (!o) { failBox('هذا الرابط غير مكتمل', 'افتحه من رسالة الزبون نفسها.'); return; }
  const tok = keys()[o.key];
  if (tok) { history.replaceState(null, '', location.pathname); clear(); desk(tok, null, o); return; }
  box.innerHTML = `<div class="card stack"><h1>طلب اشتراك من ${esc(o.name)}</h1><p>${esc(o.plan || 'يريد أن يسأل')}، <bdi dir="ltr">${esc(o.phone)}</bdi></p><p class="mut">لتسجيله بضغطة افتح هذا الرابط على الجهاز الذي فيه لوحة النادي.</p><div class="acts"><a class="b wa" target="_blank" rel="noopener" href="${esc(waHref(o.phone, 'السلام عليكم، وصل طلب اشتراكك.'))}">واتساب</a><a class="b" href="${telHref(o.phone)}">اتصال</a></div></div>`;
}

// ─────────────── صاحب النادي ───────────────

const START = (r) => `<h1>استقبل الاشتراكات من بطاقتك</h1><p>لبطاقة «${esc(r.name)}» في دليل حماة:</p><p>1. تكتب اشتراكاتك وأسعارها ومواعيدك، ويطلب الناس الاشتراك على واتساب.<br>2. تسجل كل مشترك، وتعرف من انتهى اشتراكه ومن عليه باقٍ.<br>3. لكل مشترك بطاقة على جواله: كم بقي له.</p>`;
const who = () => { const d = store.get(WHO); return d && typeof d === 'object' ? d : {}; };

function desk(tok, S = null, req = null) {
  let live = true; let tab = 'on'; let find = ''; let at = Date.now();
  // لوحة تبقى مفتوحة أياماً على جهاز النادي: عند العودة إليها يتجدد «اليوم» وما بقي لكل مشترك
  const see = () => { if (!document.hidden && live && S && !dlg.open && Date.now() - at > 6e5) { at = Date.now(); act('nd_me'); } };
  document.addEventListener('visibilitychange', see); stop = () => { live = false; document.removeEventListener('visibilitychange', see); };
  const act = async (fn, args = {}) => {
    const r = await call(fn, { p_token: tok, ...args });
    if (!live) return '';
    if (!r.ok) {
      if (r.error === 'not_found') {
        live = false; if (dlg.open) dlg.close();
        const c = Object.keys(desks()).find((k) => desks()[k] === tok); if (c) setDesk(c);
        failBox('هذه اللوحة لم تعد تعمل هنا', 'تغيّر رابطها من جهاز آخر أو حُذفت. اطلب من إدارة الدليل رابطاً جديداً.');
      }
      if (r.sub) patch(r.sub);
      return errText(r.error);
    }
    if (r.token) tok = r.token;
    if (r.key) { S = r; setDesk(S.card, tok, S.key); draw(); } else if (r.sub) patch(r.sub); else if (r.gone) { S.subs = S.subs.filter((x) => x.id !== r.gone); redraw(); }
    return '';
  };
  const run = async (fn, args, msg) => { const er = await act(fn, args); if (er) say(er); else if (live && msg) say(msg); return !er; };
  const patch = (sub) => { S.today = sub.today || S.today; const i = S.subs.findIndex((x) => x.id === sub.id); if (i < 0) S.subs.unshift(sub); else S.subs[i] = sub; redraw(); };
  const info = (s) => who()[`${S.key}:${s.id}`] || {};
  const setInfo = (id, v) => { const d = who(); if (v) d[`${S.key}:${id}`] = { ...d[`${S.key}:${id}`], ...v }; else delete d[`${S.key}:${id}`]; return store.set(WHO, d); };
  const bucket = (s) => { const t = S.today; return s.frozen ? 'on' : s.d1 < t || (s.visits && s.used >= s.visits) ? 'end' : s.left <= 5 ? 'soon' : 'on'; };
  const TABS = [['on', 'الجارية'], ['soon', 'تنتهي قريباً'], ['end', 'المنتهية'], ['due', 'عليهم باقٍ']];
  const inTab = (s, k) => (k === 'due' ? s.due > 0 : k === 'on' ? bucket(s) !== 'end' : bucket(s) === k);
  const subHtml = (s) => {
    const x = info(s); const [cls, word] = stateOf(s, S.today);
    return `<div class="job" data-id="${Number(s.id)}"><b>${esc(x.n || 'بلا اسم على هذا الجهاز')}</b> <bdi dir="ltr" class="mut">${Number(s.no)}</bdi><p class="mut">${esc(s.plan)}${s.visits ? `، الزيارات ${Number(s.used)} من ${Number(s.visits)}` : ''}</p><span class="st ${cls}">${esc(word)}</span>${s.due ? ` <span class="st no">عليه ${esc(cash(s.due))}</span>` : ''}
      <div class="acts">${bucket(s) !== 'end' && !s.frozen ? `<button class="b sm main" type="button" data-do="in">${s.last === S.today ? 'دخل اليوم ✓' : 'دخل'}</button>` : ''}<button class="b sm${bucket(s) === 'end' ? ' main' : ''}" type="button" data-do="renew">جدّد</button><button class="b sm" type="button" data-do="more">المزيد</button></div></div>`;
  };
  const listHtml = () => {
    const q = clean(toLatinDigits(find), 60);
    const l = S.subs.filter((s) => (q ? `${info(s).n || ''} ${info(s).p || ''} ${s.no}`.includes(q) : inTab(s, tab))).sort((a, b) => (tab === 'on' && !q ? b.id - a.id : a.d1.localeCompare(b.d1)));
    return `${q ? '' : `<div class="acts" style="margin-bottom:10px">${TABS.map(([k, w]) => `<button class="b sm${k === tab ? ' main' : ''}" type="button" data-tab="${k}" aria-pressed="${k === tab}">${w} ${S.subs.filter((s) => inTab(s, k)).length}</button>`).join('')}</div>`}${l.slice(0, 50).map(subHtml).join('') || '<p class="mut">لا أحد هنا.</p>'}${l.length > 50 ? `<p class="mut">و${l.length - 50} غيرهم. ابحث بالاسم أو الرقم.</p>` : ''}`;
  };
  const redraw = () => { const n = $('#list'); if (n) n.innerHTML = listHtml(); };
  const draw = () => {
    document.title = `مشتركو ${S.name}`;
    box.innerHTML = `${headHtml(S, 'نادٍ رياضي')}
      ${statusHtml(S, S.plans.length ? '' : '<div class="note"><b>ابدأ من «إعدادات»</b><p>اكتب اشتراكاتك وأسعارها ومواعيدك ليراها الناس.</p></div>', 'استقبال الطلبات متوقف مؤقتاً')}
      <div class="card"><div class="head" style="padding:0 0 10px"><h2>المشتركون</h2><button class="b sm main" type="button" data-do="add">أضف مشتركاً</button></div>
        <label>ابحث بالاسم أو رقم المشترك<input id="fq" autocomplete="off" value="${esc(find)}"></label><div id="list">${listHtml()}</div>
        <p class="mut" style="margin-top:10px">الأسماء والأرقام على هذا الجهاز وحده. <a href="#" data-do="copy">انسخ القائمة</a> لتحتفظ بها.</p></div>
      ${accountHtml(S, 'اشتراكاتنا ومواعيدنا')}`;
  };
  const planOpts = (name) => `${S.plans.map((p, i) => `<option value="${i}"${p.n === name ? ' selected' : ''}>${esc(p.n)} (${esc(planText(p))})</option>`).join('')}<option value="x"${S.plans.some((p) => p.n === name) ? '' : ' selected'}>اشتراك آخر</option>`;
  const planFields = (name, days = '', visits = '') => `<label>الاشتراك<select name="pl">${planOpts(name)}</select></label><div id="free"><label>اسمه<input name="pn" maxlength="60" value="${esc(name || 'شهري')}"></label><div class="two"><label>عدد الأيام<input name="pd" inputmode="numeric" dir="ltr" maxlength="3" value="${esc(days || 30)}"></label><label>الزيارات (فارغ: بلا عدد)<input name="pv" inputmode="numeric" dir="ltr" maxlength="4" value="${esc(visits || '')}"></label></div></div>`;
  const planWire = () => { const sel = $('[name=pl]', dlg); const sync = () => { $('#free', dlg).hidden = sel.value !== 'x'; }; sel.addEventListener('change', sync); sync(); };
  const whole = (v, min, max) => { const raw = toLatinDigits(v).replace(/[\s,٬.]/g, ''); if (!raw) return min === 0 ? 0 : null; const n = Number(raw); return /^\d+$/.test(raw) && n >= min && n <= max ? n : null; };
  const planRead = (f) => {
    const p = f.pl.value === 'x' ? { n: clean(f.pn.value, 60), d: whole(f.pd.value, 1, 730), v: whole(f.pv.value, 0, 1000) } : S.plans[Number(f.pl.value)];
    if (p.n.length < 2) { formErr('اكتب اسم الاشتراك.'); return null; }
    if (!p.d) { formErr('عدد الأيام من 1 إلى 730.'); return null; }
    if (p.v === null) { formErr('عدد الزيارات غير صحيح.'); return null; }
    return { plan: p.n, days: p.d, visits: p.v || 0 };
  };
  const cardLink = (s) => { const c = info(s).c; return c ? `${location.origin}/nadi/#s=${c}` : ''; };
  const sendCard = (s) => { const x = info(s); goWa(x.p, `السلام عليكم ${x.n || ''}، اشتراكك في ${S.name}: ${s.plan} حتى ${dayText(s.d1)}.\nبطاقتك (كم بقي لك):\n${cardLink(s)}`); };
  const add = (pre = {}) => {
    const code = newCode();
    open('مشترك جديد', `<label>الاسم<input name="n" maxlength="60" autocomplete="off" value="${esc(pre.name || '')}"></label><label>جواله (لإرسال بطاقته)<input name="p" type="tel" dir="ltr" maxlength="20" autocomplete="off" value="${esc(pre.phone || '')}"></label>
      ${planFields(pre.plan || (S.plans[0] || {}).n)}<label>يبدأ من<input name="d0" type="date" value="${S.today}" min="${addDays(S.today, -400)}" max="${addDays(S.today, 90)}"></label><label>الباقي عليه بالليرة (فارغ: دفع كاملاً)<input name="due" inputmode="numeric" dir="ltr" maxlength="13"></label>
      <div class="acts"><button class="b main">سجّله</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const n = clean(f.n.value, 60); if (n.length < 2) { formErr('اكتب اسمه.'); f.n.focus(); return; }
      const ph = f.p.value.trim() ? normalizePhone(f.p.value) : ''; if (ph && !okPhone(ph)) { formErr('رقم الجوال غير صحيح. صحّحه أو اتركه فارغاً.'); return; }
      const pl = planRead(f); if (!pl) return; const due = whole(f.due.value, 0, 9999999999); if (due === null) { formErr('المبلغ غير صحيح.'); return; }
      const r = await call('nd_add', { p_token: tok, p: { code, ...pl, d0: f.d0.value || S.today, due } });
      if (!live) return;
      if (!r.ok) { formErr(r.error === 'day' ? 'تاريخ البداية بعيد جداً.' : errText(r.error)); return; }
      const kept = setInfo(r.sub.id, { n, p: ph, c: code }); patch(r.sub); dlg.close(); tab = 'on';
      if (!kept) { say('سُجّل، لكن ذاكرة المتصفح ممتلئة فلم يُحفظ اسمه.'); return; }
      open('سُجّل', `<p>${esc(n)}، رقمه <b class="num">${Number(r.sub.no)}</b>.</p><div class="acts">${ph ? '<button class="b wa" type="button" id="snd">أرسل بطاقته</button>' : ''}<button class="b" type="button" data-x>تم</button></div>`, () => {});
      if (ph) $('#snd', dlg).onclick = () => { sendCard(r.sub); dlg.close(); };
    });
    planWire();
  };
  const renew = (s) => { open(`تجديد ${esc(info(s).n || s.no)}`, `${planFields(s.plan)}<label>الباقي عليه بعد التجديد<input name="due" inputmode="numeric" dir="ltr" maxlength="13" value="${s.due || ''}"></label><p class="mut">${s.d1 >= S.today || s.frozen ? 'ما زال جارياً: تُضاف المدة إلى ما بقي.' : 'انتهى: يبدأ من اليوم.'}</p><div class="acts"><button class="b main">جدّد</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
    const pl = planRead(f); if (!pl) return; const due = whole(f.due.value, 0, 9999999999); if (due === null) { formErr('المبلغ غير صحيح.'); return; }
    const er = await act('nd_do', { p_id: s.id, p_do: 'renew', p: { ...pl, was: s.d1, due } });
    if (er) formErr(er === errText('changed') ? 'تغيّر هذا الاشتراك. أغلق وافتحه من جديد.' : er); else if (live) { dlg.close(); say('جُدّد'); }
  }); planWire(); };
  const more = (s) => {
    const x = info(s);
    open(esc(x.n || `مشترك ${s.no}`), `<p class="mut">رقم ${Number(s.no)}${x.p ? `، <bdi dir="ltr">${esc(x.p)}</bdi>` : ''}<br>من ${esc(dayText(s.d0))} إلى ${esc(dayText(s.d1))}</p>
      <label>الاسم<input name="n" maxlength="60" value="${esc(x.n || '')}"></label><label>الجوال<input name="p" type="tel" dir="ltr" maxlength="20" value="${esc(x.p || '')}"></label><label>الباقي عليه<input name="due" inputmode="numeric" dir="ltr" maxlength="13" value="${s.due || ''}"></label>
      <div class="acts" style="margin-bottom:12px">${x.p && x.c ? '<button class="b sm wa" type="button" data-m="send">أرسل بطاقته</button>' : ''}${x.p ? `<a class="b sm" href="${telHref(x.p)}">اتصال</a>` : ''}<button class="b sm" type="button" data-m="link">${x.c ? 'انسخ رابط بطاقته' : 'رابط بطاقة جديد'}</button><button class="b sm" type="button" data-m="${s.frozen ? 'melt' : 'ice'}">${s.frozen ? 'ألغِ الإيقاف' : 'أوقف مؤقتاً'}</button>${s.last === S.today ? '<button class="b sm" type="button" data-m="out">ألغِ دخول اليوم</button>' : ''}<button class="b sm bad" type="button" data-m="del">حذف</button></div>
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const ph = f.p.value.trim() ? normalizePhone(f.p.value) : ''; if (ph && !okPhone(ph)) { formErr('رقم الجوال غير صحيح.'); return; }
      const due = whole(f.due.value, 0, 9999999999); if (due === null) { formErr('المبلغ غير صحيح.'); return; }
      if (!setInfo(s.id, { n: clean(f.n.value, 60), p: ph })) { formErr('ذاكرة المتصفح ممتلئة.'); return; }
      if (due !== s.due) { const er = await act('nd_do', { p_id: s.id, p_do: 'due', p: { due } }); if (er) { formErr(er); return; } }
      if (live) { dlg.close(); redraw(); say('حُفظ'); }
    });
    $$('[data-m]', dlg).forEach((b) => { b.onclick = async () => {
      const m = b.dataset.m;
      if (m === 'send') { sendCard(s); return; }
      if (m === 'link') {
        if (x.c) { copy(cardLink(s), 'نُسخ رابط بطاقته'); return; }
        const code = newCode(); if (await run('nd_do', { p_id: s.id, p_do: 'link', p: { code } })) { setInfo(s.id, { c: code }); dlg.close(); say('صار له رابط جديد. افتحه من «المزيد»'); }
        return;
      }
      if (m === 'del') { if (await ask('حذف المشترك', `يُحذف «${esc(x.n || s.no)}» وتتوقف بطاقته.`, 'حذف', true) && await run('nd_do', { p_id: s.id, p_do: 'del' }, 'حُذف')) setInfo(s.id, null); return; }
      if (await run('nd_do', { p_id: s.id, p_do: m }, m === 'ice' ? 'أوقف مؤقتاً' : m === 'melt' ? 'عاد جارياً، ومُدّت المدة' : 'أُلغي الدخول')) dlg.close();
    }; });
  };
  const planRow = (p = {}) => `<div class="pl"><label>اسم الاشتراك<input data-k="n" maxlength="60" value="${esc(p.n || '')}" placeholder="شهري"></label><div class="two"><label>الأيام<input data-k="d" inputmode="numeric" dir="ltr" maxlength="3" value="${esc(p.d || '')}"></label><label>السعر (ل.س)<input data-k="p" inputmode="numeric" dir="ltr" maxlength="13" value="${esc(p.p || '')}"></label></div><label>عدد الزيارات (فارغ: بلا عدد)<input data-k="v" inputmode="numeric" dir="ltr" maxlength="4" value="${esc(p.v || '')}"></label><button class="b sm bad" type="button" data-rm>إزالة</button></div>`;
  const settings = () => {
    open('الإعدادات', `<label>جوال واتساب النادي<input name="phone" type="tel" dir="ltr" maxlength="20" value="${esc(S.phone)}"></label>
      <h3>الاشتراكات</h3><div id="pls">${(S.plans.length ? S.plans : [{ n: 'شهري', d: 30 }]).map(planRow).join('')}</div><button class="b sm full" type="button" id="padd" style="margin-bottom:12px">أضف اشتراكاً</button>
      <label>المواعيد<textarea name="hours" maxlength="400" placeholder="الرجال: السبت والاثنين…&#10;النساء: الأحد والثلاثاء…">${esc(S.hours)}</textarea></label>
      <label>ملاحظة للناس (اختياري)<input name="note" maxlength="160" value="${esc(S.note)}"></label>
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="paused"${S.paused ? ' checked' : ''}><span>إيقاف الطلبات مؤقتاً<small>يختفي الزر من بطاقتك حتى تعيده</small></span></label>
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const phone = normalizePhone(f.phone.value); if (!isMobile(phone)) { formErr(ERR.mobile); return; }
      const plans = [];
      for (const row of $$('.pl', f)) {
        const g = (k) => $(`[data-k=${k}]`, row).value; const n = clean(g('n'), 60); if (!n && !g('p')) continue;
        const d = whole(g('d'), 1, 730); const p = whole(g('p'), 0, 9999999999); const v = whole(g('v'), 0, 1000);
        if (n.length < 2 || !d || p === null || v === null) { formErr(`راجع الاشتراك «${n || 'بلا اسم'}»: له اسم وأيام من 1 إلى 730.`); return; }
        plans.push({ n, d, p: p || null, v });
      }
      const er = await act('nd_set', { p: { phone, plans, hours: toLatinDigits(f.hours.value), note: toLatinDigits(f.note.value), paused: f.paused.checked } });
      if (er) formErr(er); else if (live) { dlg.close(); say('حُفظت الإعدادات'); }
    });
    $('#padd', dlg).onclick = () => { if ($$('.pl', dlg).length >= 15) { say('خمسة عشر اشتراكاً على الأكثر'); return; } $('#pls', dlg).insertAdjacentHTML('beforeend', planRow()); };
    $('#pls', dlg).onclick = (e) => { if (e.target.matches('[data-rm]')) e.target.closest('.pl').remove(); };
  };
  const subOf = (el) => S.subs.find((s) => s.id === Number(el.closest('[data-id]').dataset.id));
  const ACT = {
    add: () => add(), renew: (el) => renew(subOf(el)), more: (el) => more(subOf(el)), set: settings,
    in: async (el) => {
      const s = subOf(el); const er = await act('nd_do', { p_id: s.id, p_do: 'in' });
      if (!er) { say('سُجّل دخوله'); return; }
      if (er === errText('again')) { if (await ask('دخل اليوم من قبل', 'تسجل له زيارة ثانية اليوم؟', 'سجّلها')) run('nd_do', { p_id: s.id, p_do: 'in', p: { force: true } }, 'سُجّل'); } else say(er);
    },
    copy: () => copy(S.subs.map((s) => { const x = info(s); return [s.no, x.n, x.p, s.plan, `حتى ${dayText(s.d1)}`, s.due ? `عليه ${cash(s.due)}` : '', cardLink(s)].filter(Boolean).join('، '); }).join('\n'), 'نُسخت القائمة'),
    ...panelActs({ S: () => S, tok: () => tok, act, run, draw: () => draw(), gone: (s) => { const d = who(); Object.keys(d).forEach((k) => { if (k.startsWith(`${s.key}:`)) delete d[k]; }); store.set(WHO, d); }, delText: 'يختفي الزر ويُحذف المشتركون وأسماؤهم من هذا الجهاز نهائياً. بطاقتك في الدليل تبقى كما هي.' }),
  };
  box.onclick = (e) => {
    const g = live && e.target.closest('[data-tab]'); if (g) { tab = g.dataset.tab; redraw(); return; }
    const b = live && e.target.closest('[data-do]'); if (b) { e.preventDefault(); ACT[b.dataset.do](b); }
  };
  box.oninput = (e) => { if (e.target.id !== 'fq') return; find = e.target.value; redraw(); };
  const start = () => { if (req) { const r = req; req = null; add(r); } };
  if (S) { setDesk(S.card, tok, S.key); draw(); start(); return; }
  loading();
  act('nd_me').then((er) => { if (er && live) failBox('تعذّر فتح لوحتك', er, () => { stop(); desk(tok, null, req); }); else if (live && S) start(); });
}

/** لوحة هذا الجهاز، وإلا فبطاقات اشتراكه */
function home(all = false) {
  history.replaceState(null, '', location.pathname); clear();
  const ds = Object.entries(desks()); const subs = mySubs();
  if (ds.length === 1 && !subs.length && !all) { desk(ds[0][1]); return; }
  if (!ds.length && subs.length === 1) { member(subs[0]); return; }
  let live = true; stop = () => { live = false; };
  document.title = 'اشترك بالنادي';
  box.innerHTML = `<div class="head"><h1>${ds.length ? 'لوحاتي وبطاقاتي' : 'بطاقاتي'}</h1></div>${ds.map(([c, t]) => `<div class="card head"><h2 data-n="${esc(c)}">لوحة النادي</h2><a class="b main" href="#a=${esc(t)}">افتح</a></div>`).join('')}${subs.map((c) => `<div class="card head"><h2 data-s="${esc(c)}">بطاقة اشتراك</h2><a class="b main" href="#s=${esc(c)}">افتح</a></div>`).join('')}
    ${ds.length || subs.length ? '' : '<div class="card stack"><p>لا اشتراك محفوظ على هذا الجهاز.</p><p class="mut">للاشتراك افتح بطاقة النادي في الدليل واضغط زر الاشتراكات. وإن كنت صاحب نادٍ فافتح بطاقتك واضغط «استقبل الاشتراكات من بطاقتك».</p></div>'}<a class="b full" href="/?c=43">النوادي الرياضية في الدليل</a>`;
  ds.forEach(([c, t]) => call('nd_me', { p_token: t }).then((r) => { const n = live && box.querySelector(`[data-n="${c}"]`); if (r.ok && n) n.textContent = r.name; else if (r.error === 'not_found') setDesk(c); }));
  subs.forEach((c) => call('nd_sub', { p_code: c }).then((r) => { const n = live && box.querySelector(`[data-s="${c}"]`); if (r.ok && n) n.textContent = r.club; else if (r.error === 'gone') store.set(MY, mySubs().filter((x) => x !== c)); }));
}

// ─────────────── البداية ───────────────

/** من بطاقة الدليل: n رقم البطاقة (بموافقة الإدارة)، أو c رمز صاحب الرقم */
function enter({ card, owner }) {
  let live = true; stop = () => { live = false; };
  const fn = owner ? 'nd_card' : 'nd_ask';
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
  const first = async () => { loading(); const r = await go(false); if (r) failBox('اشترك بالنادي', errText(r.error), r.error && !['rate', 'off'].includes(r.error) ? null : first); };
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
  send: () => ctx.run('nd_send', {}, 'وصل طلبك إلى الإدارة'),
  link: () => copy(`${location.origin}/nadi/#${ctx.S().key}`, 'نُسخ رابط صفحتك'),
  keep: () => copy(`${location.origin}/nadi/#a=${ctx.tok()}`, 'نُسخ رابط لوحتك. احفظه ولا ترسله لأحد'),
  kept: () => { store.set(KEPT, 1); ctx.draw(); },
  all: () => { stop(); home(true); },
  rotate: async () => { if (await ask('تغيير رابط لوحتك', 'القديم يتوقف على كل الأجهزة، ورابط صفحتك للناس يبقى يعمل.', 'تغيير')) { store.del(KEPT); ctx.run('nd_rotate', {}, 'تغيّر الرابط. انسخ الجديد واحفظه'); } },
  del: async () => {
    if (!(await ask('حذف الزر من بطاقتي', ctx.delText, 'حذف نهائي', true))) return;
    const er = await ctx.act('nd_delete'); if (er) { say(er); return; }
    const S = ctx.S(); stop(); ctx.gone(S); setDesk(S.card); store.del(KEPT); home(true); say('حُذف الزر من بطاقتك');
  },
});
/** حال الاشتراك في أعلى اللوحة، ورابط النسخ قبل أن يُحفظ */
const statusHtml = (S, live, paused) => `${S.status === 'sent' ? '<div class="note"><b>وصل طلبك إلى إدارة الدليل</b><p>جهّز لوحتك الآن. يظهر الزر على بطاقتك بعد الموافقة، وقد نتصل بك للتأكد.</p></div>'
  : S.status === 'refused' ? '<div class="note"><b>لم يُفعَّل الزر</b><p>لم توافق الإدارة. تواصل معها إن كنت صاحب العمل، أو أرسل من جديد.</p><div class="acts"><button class="b main" type="button" data-do="send">أرسل من جديد</button></div></div>'
    : S.paused ? `<div class="note"><b>${paused}</b><p>الزر مخفي عن الناس. شغّله من الإعدادات.</p></div>` : live}
  ${store.get(KEPT) ? '' : '<div class="note"><b>احفظ رابط لوحتك</b><p>لا توجد كلمة مرور. هذا الرابط وحده يعيد لك لوحتك إن غيّرت جوالك. لا ترسله لأحد.</p><div class="acts"><button class="b sm main" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="kept">حفظته</button></div></div>'}`;
const headHtml = (S, sub) => `<div class="head"><div><h1>${esc(S.name)}</h1><p class="mut">${sub}. <a href="/?l=${S.card}">البطاقة</a>، <a href="/sham/#s=${S.card}">شام كاش</a>${Object.keys(desks()).length > 1 ? '، <a href="#" data-do="all">لوحاتي</a>' : ''}</p></div><button class="b sm" type="button" data-do="set">إعدادات</button></div>`;
const accountHtml = (S, shareWord) => `${S.status === 'live' ? `<div class="card stack"><h2>رابط صفحتك لزبائنك</h2><div class="acts"><button class="b sm main" type="button" data-do="link">نسخ الرابط</button><a class="b sm wa" target="_blank" rel="noopener" href="${esc(`https://wa.me/?text=${encodeURIComponent(`${shareWord}، ${S.name}:\n${location.origin}/nadi/#${S.key}`)}`)}">واتساب</a></div></div>` : ''}
  <details class="card"><summary>حسابي</summary><div class="acts"><button class="b sm" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="rotate">تغيير رابط لوحتي</button><button class="b sm bad" type="button" data-do="del">حذف الزر من بطاقتي</button></div></details>`;

let stop = () => {};
function clear() { box.onclick = null; box.oninput = null; box.onsubmit = null; box.onchange = null; }
function route() {
  stop(); stop = () => {}; clear(); if (dlg.open) dlg.close(); window.scrollTo(0, 0);
  const h = location.hash.slice(1); const m = h.match(/^([ancrs])=([\w-]+)$/);
  if (m && m[1] === 'n' && /^\d+$/.test(m[2])) enter({ card: Number(m[2]) });
  else if (m && m[1] === 'c') enter({ owner: m[2] });
  else if (m && m[1] === 'a') { history.replaceState(null, '', location.pathname); desk(m[2]); }
  else if (m && m[1] === 's') member(m[2]);
  else if (m && m[1] === 'r') reply(m[2]);
  else if (/^[\w-]{22}$/.test(h)) club(h);
  else if (h === 'mine') home(true);
  else home();
}
window.addEventListener('hashchange', route);
route();
