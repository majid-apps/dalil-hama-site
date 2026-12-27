// «طلب التحاليل» (v1.38.0، migration 0045): برنامج مستقل للمخابر ومراكز الأشعة، قواعد فصله في docs/PROGRAMS.md.
//   /tahalil/#رمز      المريض: يختار تحاليله ووقتاً
//   /tahalil/          لوحة المخبر المحفوظة على هذا الجهاز، أو مواعيد المريض
//   /tahalil/#n=رقم    «استقبل طلبات المرضى» من بطاقة: لا يُنشر شيء قبل موافقة الإدارة
//   /tahalil/#c=رمز    صاحب البطاقة برابط صاحب الرقم من الإدارة: بلا موافقة ثانية
//   /tahalil/#a=رمز    فتح اللوحة على جهاز آخر
// ما طلبه المريض واسمه ورقمه وعنوانه لا تصل إلى الخادم: على جهازه وفي رسالة واتساب فقط. لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, telHref, isMobile, normalizePhone, waHref, normalize } from '/assets/js/core.js';
import { CATALOG } from './catalog.js?v=1';

const $ = (s, r = document) => r.querySelector(s);
const box = $('#box');
const dlg = $('#dlg');
const DESKS = 'dh:tahalil';          // {رقم البطاقة: رمز اللوحة} على جهاز المخبر
const CARDS = 'dh:tahalil-cards';    // أرقام بطاقاته: يظهر له فيها زر لوحته في الدليل (app.js)
const KEPT = 'dh:tahalil-kept';
const MY = 'dh:tahalil-my';          // حجوزات المريض على جهازه
const ME = 'dh:tahalil-me';
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً، أو اتصل بالمخبر.',
  not_found: 'هذا الرابط لم يعد يعمل.',
  off: 'استقبال الطلبات متوقف حالياً. حاول لاحقاً أو اتصل بالمخبر.',
  gone: 'لا تستقبل هذه البطاقة طلبات.',
  closed: 'اكتمل عدد المخابر المسموح حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09. تصل إليه طلبات المرضى على واتساب.',
  empty: 'أضف أوقات دوامك أولاً.',
  has_desk: 'لهذه البطاقة لوحة من جهاز آخر. إن كنت صاحبها فاطلب من إدارة الدليل رابطك الخاص.',
  hours: 'تحقق من الأوقات: النهاية بعد البداية، ولا فترتان متداخلتان في اليوم نفسه.',
  taken: 'هذا الموعد لم يعد متاحاً. اختر موعداً آخر.',
  not_yet: 'لم يبدأ استقبال الطلبات هنا بعد.',
  tests: 'تحقق من القائمة: الاسم من حرفين إلى 80 حرفاً، والسعر رقم صحيح.',
  paused: 'أوقف المركز استقبال الطلبات مؤقتاً. اتصل به.',
  cancelled: 'هذا الحجز أُلغي من جوال المريض.',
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

/** مبلغ مكتوب بأي صيغة ← أرقام فقط. النقطة والفاصلة تفصلان الآلاف وحدها («25.000»)، فالكسر («12.5») يُرفض ولا يصير 125 */
const whole = (s) => { const t = toLatinDigits(s).replace(/[\s٬\u200e\u200f]/g, ''); return /^\d{1,3}([.,،٫]\d{3})+$/.test(t) ? t.replace(/[.,،٫]/g, '') : t; };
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

// ─────────────── الوقت: دقائق من منتصف الليل، وأيام yyyy-mm-dd بتوقيت دمشق كما أرسلها الخادم ───────────────

const DAYS = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const WEEK = [6, 0, 1, 2, 3, 4, 5];
const utc = (d) => new Date(`${d}T00:00:00Z`);
const dow = (d) => utc(d).getUTCDay();
const dm = (d) => { const [, m, x] = d.split('-'); return `${Number(x)}/${Number(m)}`; };
const dayName = (d, today) => { const n = Math.round((utc(d) - utc(today)) / 864e5); return n === 0 ? 'اليوم' : n === 1 ? 'غداً' : DAYS[dow(d)]; };
const longDay = (d) => `${DAYS[dow(d)]} ${dm(d)}/${d.slice(0, 4)}`;
const clock = (m) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')}`;
const half = (m) => (m % 1440 < 720 ? 'صباحاً' : m < 780 ? 'ظهراً' : 'مساءً');
const time = (m) => (m === 1440 ? '12:00 ليلاً' : `${clock(m)} ${half(m)}`);
const toInput = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const fromInput = (v, end = false) => { const [h, m] = v.split(':').map(Number); const n = h * 60 + m; return end && n === 0 ? 1440 : n; };
const spans = (h) => h.map(([a, b]) => `${time(a)} – ${time(b)}`).join('، ');
const slotWords = (n) => ({ 10: '10 دقائق', 15: 'ربع ساعة', 20: '20 دقيقة', 30: 'نصف ساعة', 45: '45 دقيقة', 60: 'ساعة' }[n]);
const countWords = (n) => (n === 0 ? 'لا مواعيد' : n === 1 ? 'موعد واحد' : n === 2 ? 'موعدان' : `${fmtNum(n)} ${n < 11 ? 'مواعيد' : 'موعداً'}`);

let stop = () => {};
/** تحديث كل دقيقة ما دامت الصفحة ظاهرة، وعند الرجوع إليها */
function watch(fn) {
  const go = () => { if (!document.hidden) fn(); };
  const t = setInterval(go, 60e3);
  document.addEventListener('visibilitychange', go);
  return () => { clearInterval(t); document.removeEventListener('visibilitychange', go); };
}

// ─────────────── المريض ───────────────

const myList = () => (Array.isArray(store.get(MY)) ? store.get(MY) : []);
const saveMine = (b) => store.set(MY, [b, ...myList().filter((x) => x.code !== b.code)].slice(0, 20));
const dropMine = (code) => store.set(MY, myList().filter((x) => x.code !== code));
const ST = {
  hold: ['بقيت خطوة واحدة', 'أرسل الرسالة خلال 15 دقيقة ليثبت حجزك.'],
  new: ['حُجز وقتك', 'قد يؤكده المركز أو يتصل بك.'],
  ok: ['تأكّد موعدك', 'احضر قبل الموعد بقليل، ومعك وصفة الطبيب إن وُجدت.'],
  no: ['أُلغي هذا الموعد من المركز', 'اختر وقتاً آخر أو اتصل به.'],
  gone: ['انتهت مهلة هذا الموعد', 'لم تُرسل الرسالة. اختر الموعد من جديد.'],
};
const mineText = (b) => {
  const me = store.get(ME) || {};
  return [`السلام عليكم، أريد حجز موعد ${b.img ? 'تصوير' : 'تحليل'} لدى ${b.name}`, `${longDay(b.d)} الساعة ${time(b.at)}`, `الاسم: ${me.name || ''}`, me.phone ? `الهاتف: ${me.phone}` : '',
    ...(b.t && b.t.length ? ['', `المطلوب:`, ...b.t.map((n) => `- ${n}`)] : []), b.more ? `${b.t && b.t.length ? 'وأيضاً' : 'المطلوب'}: ${b.more}` : '',
    b.rx ? 'معي وصفة طبيب، وأرسل صورتها بعد هذه الرسالة.' : '', b.addr ? `سحب العينة من المنزل: ${b.addr}` : '',
    `رقم الحجز: ${b.no}`, `من دليل حماة. لرؤية الطلبات وتأكيدها: ${location.origin}/tahalil/`].filter((x, i) => x || i === 4).join('\n');
};
const hoursWords = (n) => (n === 1 ? 'ساعة' : n === 2 ? 'ساعتين' : `${n} ${n < 11 ? 'ساعات' : 'ساعة'}`);
/** آخر وقت للطعام قبل الموعد: «8:30 مساءً يوم الخميس» */
const lastMeal = (b) => { const m = b.at - b.fast * 60; if (m >= 0) return `${time(m)} في اليوم نفسه`; const d = new Date(utc(b.d) - 864e5).toISOString().slice(0, 10); return `${time(m + 1440)} يوم ${DAYS[dow(d)]}`; };
const fastNote = (b) => (b.fast ? `<p style="margin-top:8px"><b>صيام ${hoursWords(b.fast)}:</b> آخر طعام قبل الساعة ${lastMeal(b)}. الماء مسموح. إن كان عندك سكري أو تتناول دواء فاسأل طبيبك أو المخبر أولاً.</p>` : '');
const mineHtml = (b) => {
  const [t, s] = ST[b.st] || ST.new; const alive = ['hold', 'new', 'ok'].includes(b.st);
  return `<div class="card" data-code="${esc(b.code)}"><h2>${t}</h2><p class="when">${esc(longDay(b.d))}، ${time(b.at)}</p><p>${esc(b.name)}</p><p class="mut">${s}</p>${alive && ((b.t || []).length || b.more) ? `<p style="margin-top:8px">${[...(b.t || []), b.more].filter(Boolean).map(esc).join('، ')}</p>` : ''}${alive ? fastNote(b) : ''}${b.rx && ['new', 'ok'].includes(b.st) ? '<p class="mut" style="margin-top:8px">أرسل صورة الوصفة في محادثة واتساب نفسها.</p>' : ''}
    ${alive ? `<p class="mut" style="margin-top:8px">رقم الحجز <bdi class="no">${b.no}</bdi></p>` : ''}
    <div class="acts" style="margin-top:12px">${alive ? `<a class="b ${b.st === 'hold' ? 'main' : 'wa'}" data-m="wa" target="_blank" rel="noopener" href="${esc(waHref(b.phone, toLatinDigits(mineText(b))))}">${b.st === 'hold' ? 'أرسل الطلب على واتساب' : 'واتساب المركز'}</a>` : `<a class="b main" href="#${esc(b.key)}">اختر موعداً آخر</a>`}
      ${b.phone ? `<a class="b" href="${telHref(b.phone)}">اتصال</a>` : ''}<button class="b ${alive ? 'bad' : ''}" type="button" data-m="${alive ? 'cancel' : 'hide'}">${alive ? 'إلغاء الموعد' : 'إخفاء'}</button></div></div>`;
};
/** يجدد حال الحجوزات المحفوظة. رسالة أُرسلت ولم يصل خبرها إلى الخادم (نت ضعيف) يُعاد إبلاغها */
async function freshMine(key) {
  const list = myList().filter((b) => !key || b.key === key);
  await Promise.all(list.map(async (b) => {
    if (Date.now() - utc(b.d) > 2 * 864e5) { dropMine(b.code); return; }
    let r = await call(b.sent && ['hold', 'gone'].includes(b.st) ? 'lb_sent' : 'lb_mine', { p_code: b.code });
    if (!r.ok && r.error === 'taken') r = { ok: true, st: 'gone' };
    if (!r.ok && r.error === 'not_found') { dropMine(b.code); return; }
    const now = myList().find((x) => x.code === b.code);
    if (r.ok && now) saveMine({ ...now, ...r, ok: undefined });
  }));
  return myList().filter((b) => !key || b.key === key).sort((a, b) => (a.d + String(a.at).padStart(4, '0') < b.d + String(b.at).padStart(4, '0') ? -1 : 1));
}
/** أزرار بطاقة الحجز. after: يعيد رسم الصفحة */
async function mineClick(e, after) {
  const el = e.target.closest('[data-m]'); if (!el) return;
  const code = el.closest('[data-code]').dataset.code; const b = myList().find((x) => x.code === code); if (!b) return;
  if (el.dataset.m === 'hide') { dropMine(code); after(); return; }
  if (el.dataset.m === 'wa') {
    if (b.st !== 'hold') return;
    saveMine({ ...b, sent: true });
    const r = await call('lb_sent', { p_code: code }, { keepalive: true });   // الرابط نفسه يفتح واتساب، وهذا الطلب يكمل خلفه
    if (r.ok) saveMine({ ...b, sent: true, st: r.st });
    else if (r.error === 'taken') { saveMine({ ...b, sent: true, st: 'gone' }); say(ERR.taken); }
    after(); return;
  }
  if (!(await ask('إلغاء الموعد', `يصير موعد ${esc(longDay(b.d))} الساعة ${time(b.at)} متاحاً لغيرك.${b.st === 'hold' ? '' : ' وأخبر المركز برسالة إن كان قد أكّده.'}`, 'إلغاء الموعد', true))) return;
  const r = await call('lb_cancel', { p_code: code });
  if (!r.ok) { say(errText(r.error)); return; }
  dropMine(code); say('أُلغي الموعد'); after();
}

const money = (n) => `${fmtNum(n)} ل.س`;
const GROUP = new Map(CATALOG.flatMap(([g, l]) => l.map(([n]) => [n, g])));
/** القائمة مجموعات بترتيب القائمة الجاهزة، وما أضافه المخبر بنفسه في «أخرى» */
const grouped = (tests) => { const m = new Map(CATALOG.map(([g]) => [g, []])); m.set('أخرى', []); tests.forEach((t) => m.get(GROUP.get(t.n) || 'أخرى').push(t)); return [...m].filter(([, l]) => l.length); };

function patient(key) {
  let live = true; let v = null; let day = ''; let mine = []; let shown = '';
  const sel = new Set(); let more = ''; let rx = false; let q = '';
  const off = watch(() => load(true)); stop = () => { live = false; off(); };
  const chosen = () => v.tests.filter((t) => sel.has(t.n));
  const fast = () => Math.max(0, ...chosen().map((t) => t.f));
  const row = (t) => `<label class="tst"><input type="checkbox" data-test="${esc(t.n)}"${sel.has(t.n) ? ' checked' : ''}><span>${esc(t.n)}${t.f ? `<small>صيام ${hoursWords(t.f)}</small>` : ''}</span>${t.p ? `<b>${money(t.p)}</b>` : ''}</label>`;
  const listHtml = () => {
    const w = normalize(q);
    if (w) { const l = v.tests.filter((t) => normalize(t.n).includes(w)); return l.length ? l.map(row).join('') : '<p class="mut">غير موجود في القائمة. اكتبه في الخانة أدناه.</p>'; }
    if (v.tests.length <= 12) return v.tests.map(row).join('');
    return grouped(v.tests).map(([g, l]) => `<details class="g" data-g="${esc(g)}"${l.some((t) => sel.has(t.n)) ? ' open' : ''}><summary>${esc(g)} <small class="mut">(${l.length})</small></summary>${l.map(row).join('')}</details>`).join('');
  };
  const sum = () => {
    const l = chosen(); const n = $('#sum'); n.hidden = !l.length; if (!l.length) return;
    const p = l.reduce((x, t) => x + (t.p || 0), 0); const all = !more && !rx && l.every((t) => t.p);
    n.innerHTML = `<p><b>اخترت:</b> ${l.map((t) => esc(t.n)).join('، ')}</p>${p ? `<p style="margin-top:6px"><b>${all ? 'المجموع' : 'مجموع ما له سعر'}:</b> ${money(p)}</p>` : ''}${fast() ? `<p style="margin-top:6px"><b>يلزم صيام ${hoursWords(fast())}.</b> الأفضل أن تختار وقتاً في الصباح.</p>` : ''}`;
  };
  // بطاقة الاختيار تُرسم مرة واحدة، فلا يضيع ما كتبه المريض مع التحديث كل دقيقة
  const drawTests = () => {
    const sig = JSON.stringify([v.tests, v.live, v.paused]); if (sig === shown) return; shown = sig;
    const n = $('#tests'); n.hidden = v.paused;
    n.innerHTML = `<h2>${v.img ? 'ما الصورة المطلوبة؟' : 'ما التحاليل المطلوبة؟'}</h2>${v.tests.length > 12 ? `<label style="margin-top:10px">ابحث<input id="q" type="search" autocomplete="off" placeholder="${v.img ? 'إيكو بطن' : 'سكر، غدة، CBC'}" value="${esc(q)}"></label>` : ''}<div id="list">${listHtml()}</div>
      <label style="margin-top:12px">${v.tests.length ? 'غير ذلك (اختياري)' : 'اكتبها كما في الوصفة'}<input id="more" maxlength="200" value="${esc(more)}"></label>
      <label class="opt"><input type="checkbox" id="rx"${rx ? ' checked' : ''}><span>معي وصفة طبيب<small>ترسل صورتها على واتساب بعد الطلب</small></span></label><div class="sum" id="sum" hidden></div>`;
    sum();
  };
  const draw = () => {
    document.title = v.name;
    if (!$('#time')) { box.innerHTML = '<div id="top"></div><div class="card" id="tests"></div><div id="time"></div>'; shown = ''; }
    const days = v.days; const cur = days.find((x) => x.d === day && x.t.length) || days.find((x) => x.t.length); day = cur ? cur.d : '';
    const am = cur ? cur.t.filter((t) => t < 720) : []; const pm = cur ? cur.t.filter((t) => t >= 720) : [];
    const grid = (l, h) => (l.length ? `<h3>${h}</h3><div class="times">${l.map((t) => `<button class="t" type="button" data-t="${t}" aria-label="${time(t)}">${clock(t)}</button>`).join('')}</div>` : '');
    const x = $('.days') ? $('.days').scrollLeft : 0; const y = window.scrollY;
    $('#top').innerHTML = `<div class="head"><div><h1>${esc(v.name)}</h1>${v.address ? `<p class="mut">${esc(v.address)}</p>` : ''}</div><a class="b sm" href="${telHref(v.phone)}">اتصال</a></div>
      ${mine.map(mineHtml).join('')}
      ${v.live ? '' : `<div class="note"><b>معاينة</b><p>${ERR.not_yet}</p></div>`}
      ${v.note ? `<div class="note">${esc(v.note)}</div>` : ''}`;
    drawTests();
    $('#time').innerHTML = `<div class="card"><h2 style="margin-bottom:10px">متى تأتي؟</h2>${v.paused ? `<p>${ERR.paused}</p>` : !cur ? '<p>لا أوقات متاحة في الأيام القادمة. اتصل بالمركز.</p>'
    : `<div class="days">${days.map((d) => `<button class="day" type="button" data-d="${d.d}" aria-pressed="${d.d === day}"${d.t.length ? '' : ' disabled style="opacity:.5"'}>${dayName(d.d, v.today)}<small>${dm(d.d)}</small>${d.t.length ? '' : '<small>غير متاح</small>'}</button>`).join('')}</div>${grid(am, 'صباحاً')}${grid(pm, 'بعد الظهر')}`}</div>
      ${payHtml(v.card)}
      <p class="mut" style="text-align:center"><a href="/?l=${v.card}">البطاقة في دليل حماة</a></p>`;
    if ($('.days')) $('.days').scrollLeft = x;
    window.scrollTo(0, y);
  };
  const load = async (quiet = false) => {
    const [r, m] = await Promise.all([call('lb_view', { p_key: key }), freshMine(key)]);
    if (!live) return;
    if (!r.ok) { if (!quiet || r.error) { if (dlg.open) dlg.close(); failBox('تعذّر فتح الصفحة', errText(r.error), () => { loading(); load(); }); } return; }
    v = r; mine = m; for (const n of sel) if (!v.tests.some((t) => t.n === n)) sel.delete(n);
    draw();
  };
  const book = (at) => {
    const me = store.get(ME) || {}; const on = day; const l = chosen(); const f0 = fast();
    open('تأكيد الطلب', `<p class="when">${esc(longDay(on))}، ${time(at)}</p><p class="mut" style="margin-bottom:10px">${esc([...l.map((t) => t.n), more, rx ? 'حسب الوصفة' : ''].filter(Boolean).join('، '))}</p>${fastNote({ d: on, at, fast: f0 })}
      <label style="margin-top:12px">اسم المريض<input name="name" maxlength="60" autocomplete="name" value="${esc(me.name || '')}"></label>
      <label>رقم الجوال<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(me.phone || '')}"></label>
      ${v.home ? '<label class="opt" style="margin-bottom:12px"><input type="checkbox" name="home"><span>سحب العينة من المنزل<small>قد تكون له أجرة. يؤكدها المخبر</small></span></label><label id="ad" hidden>العنوان<input name="addr" maxlength="160" placeholder="الحي، الشارع، قرب معلم معروف، الطابق"></label>' : ''}
      <p class="mut">معلوماتك وما طلبته لا تُحفظ في الدليل. تصل إلى المركز وحده في رسالة واتساب ترسلها أنت.</p>
      <div class="acts"><button class="b main">احجز</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const name = f.name.value.trim(); const phone = normalizePhone(f.phone.value); const addr = f.home && f.home.checked ? f.addr.value.trim() : '';
      if (name.length < 2) { formErr('اكتب اسم المريض.'); f.name.focus(); return; }
      if (!/^\+?\d{9,15}$/.test(phone)) { formErr('اكتب رقم جوال صحيحاً ليتصل بك المركز عند الحاجة.'); f.phone.focus(); return; }
      if (f.home && f.home.checked && addr.length < 5) { formErr('اكتب عنوان المنزل.'); f.addr.focus(); return; }
      store.set(ME, { name, phone });
      const r = await call('lb_book', { p_key: key, p_day: on, p_at: at });
      if (!live) return;
      if (!r.ok) { if (r.error === 'taken') { dlg.close(); say(ERR.taken); load(true); } else formErr(errText(r.error)); return; }
      saveMine({ code: r.code, no: r.no, d: r.d, at: r.at, key, name: v.name, phone: v.phone, address: v.address, img: v.img, t: l.map((t) => t.n), fast: f0, more, rx, addr, st: 'hold' });
      sel.clear(); more = ''; rx = false; q = ''; shown = '';
      dlg.close(); mine = [myList()[0], ...mine]; draw(); window.scrollTo(0, 0); load(true);
    });
    const h = $('[name=home]', dlg); if (h) h.onchange = () => { $('#ad', dlg).hidden = !h.checked; };
  };
  box.oninput = (e) => {
    if (e.target.id === 'q') { q = e.target.value; $('#list').innerHTML = listHtml(); }
    if (e.target.id === 'more') { more = toLatinDigits(e.target.value).trim(); sum(); }
    if (e.target.id === 'rx') { rx = e.target.checked; sum(); }
    if (e.target.dataset.test) { const n = e.target.dataset.test; if (e.target.checked) sel.add(n); else sel.delete(n); sum(); }
  };
  box.onclick = (e) => {
    const d = e.target.closest('[data-d]'); if (d) { day = d.dataset.d; draw(); return; }
    const t = e.target.closest('[data-t]');
    if (t) {
      if (!v.live) say(ERR.not_yet);
      else if (!sel.size && !more && !rx) { say(v.img ? 'اختر الصورة المطلوبة أولاً' : 'اختر التحاليل أولاً، أو علّم «معي وصفة»'); $('#tests').scrollIntoView({ behavior: 'smooth' }); } else book(Number(t.dataset.t));
      return;
    }
    mineClick(e, () => { mine = myList().filter((b) => b.key === key); if (live) { draw(); load(true); } });
  };
  loading(); load();
}

// ─────────────── المخبر ───────────────

const desks = () => { const d = store.get(DESKS); return d && typeof d === 'object' ? d : {}; };
const setDesk = (card, tok) => { const d = desks(); if (tok) d[card] = tok; else delete d[card]; store.set(DESKS, d); store.set(CARDS, Object.keys(d).map(Number)); };
const deskUrl = (tok) => `${location.origin}/tahalil/#a=${tok}`;

function desk(tok, S = null) {
  let live = true; let day = '';
  const off = watch(() => { if (!dlg.open) act('lb_me', {}, true); }); stop = () => { live = false; off(); };
  /** طلب يعيد اللوحة كاملة فتُرسم؛ وعند الخطأ يعيد نصه */
  const act = async (fn, args = {}, quiet = false) => {
    const r = await call(fn, { p_token: tok, ...args });
    if (!live) return '';
    if (!r.ok) {
      if (r.error === 'not_found') {
        live = false; off(); if (dlg.open) dlg.close();
        const c = Object.keys(desks()).find((k) => desks()[k] === tok); if (c) setDesk(c);
        failBox('هذه اللوحة لم تعد تعمل هنا', 'تغيّر رابطها من جهاز آخر أو حُذفت. اطلب من إدارة الدليل رابطاً جديداً.');
      } else if (r.error === 'cancelled') act('lb_me', {}, true);
      return quiet ? '' : errText(r.error);
    }
    if (r.token) tok = r.token;
    if (r.days) { S = r; setDesk(S.card, tok); draw(); }
    return '';
  };
  const statusHtml = () => {
    if (S.status === 'live') return S.ready ? (S.paused ? '<div class="note"><b>استقبال الطلبات متوقف مؤقتاً</b><p>الزر مخفي عن المرضى. شغّله من الإعدادات.</p></div>' : '') : '<div class="note"><b>أضف أوقات دوامك</b><p>يظهر الزر على بطاقتك حين تضيفها.</p></div>';
    if (S.status === 'sent') return '<div class="note"><b>وصل طلبك إلى إدارة الدليل</b><p>يظهر الزر على بطاقتك بعد الموافقة، وقد نتصل بك للتأكد.</p></div>';
    return `<div class="note"><b>${S.status === 'refused' ? 'لم تُنشر الصفحة' : 'صفحتك غير ظاهرة للمرضى بعد'}</b><p>${S.status === 'refused' ? 'لم توافق الإدارة. تواصل معها إن كنت صاحب البطاقة، أو أرسل من جديد.' : `أضف أوقات دوامك و${S.img ? 'أنواع التصوير' : 'التحاليل'}، ثم اضغط «انشر».`}</p><div class="acts"><button class="b main" type="button" data-do="send">انتهيت، انشر صفحتي</button></div></div>`;
  };
  const bookRow = (b, dated = false) => `<div class="row" data-b="${b.id}"><b>${dated ? `${dayName(b.d, S.today)} ${dm(b.d)}، ` : ''}${time(b.at)}<small>${b.st === 'own' ? 'أغلقته أنت' : `رقم الحجز ${b.no}${b.st === 'ok' ? '، مؤكد' : ''}`}</small></b><span class="acts">${b.st === 'new' ? '<button class="b sm main" type="button" data-do="ok">تأكيد</button>' : ''}<button class="b sm ${b.st === 'own' ? '' : 'bad'}" type="button" data-do="no">${b.st === 'own' ? 'فتحه' : 'إلغاء'}</button></span></div>`;
  const dayHtml = () => {
    const d = S.days.find((x) => x.d === day) || S.days[0]; day = d.d;
    const old = (t) => d.d === S.today && t < S.minute;
    const has = S.bookings.filter((b) => b.d === d.d);
    return `<div class="days">${S.days.map((x) => { const n = S.bookings.filter((b) => b.d === x.d && b.st !== 'own').length; return `<button class="day" type="button" data-d="${x.d}" aria-pressed="${x.d === day}">${dayName(x.d, S.today)}<small>${dm(x.d)}</small><small>${n ? (n === 1 ? 'حجز واحد' : n === 2 ? 'حجزان' : `${fmtNum(n)} ${n < 11 ? 'حجوزات' : 'حجزاً'}`) : x.h.length ? 'لا حجوزات' : 'عطلة'}</small></button>`; }).join('')}</div>
      ${has.length ? has.map((b) => bookRow(b)).join('') : '<p class="mut">لا حجوزات في هذا اليوم.</p>'}
      <h3>${esc(longDay(d.d))}</h3><p class="mut" style="margin-bottom:10px">${d.h.length ? spans(d.h) : 'عطلة'}${d.own ? ' (لهذا اليوم فقط)' : ''}</p>
      ${d.s.length ? `<div class="times">${d.s.map(([t, free]) => [t, free, has.filter((b) => b.at === t && b.st !== 'own').length]).map(([t, free, n]) => `<button class="t${free && !old(t) ? '' : ' off'}" type="button" data-own="${t}" aria-label="${time(t)}${free ? '' : '، محجوز'}"${free && !old(t) ? '' : ' disabled'}>${clock(t)}${n && S.cap > 1 ? `<small>${n} من ${S.cap}</small>` : ''}</button>`).join('')}</div><p class="mut" style="margin-top:10px">لا تريد استقبال أحد في وقت؟ اضغط عليه فيُغلق عن الموقع.</p>` : ''}
      <div class="acts" style="margin-top:12px">${d.h.length ? '<button class="b sm" type="button" data-do="dayoff">عطلة في هذا اليوم</button>' : ''}<button class="b sm" type="button" data-do="dayhours">دوام خاص لهذا اليوم</button>${d.own ? '<button class="b sm" type="button" data-do="dayback">الدوام المعتاد</button>' : ''}</div>`;
  };
  /** الحجوزات التي تنتظر تأكيدك من كل الأيام: أعلى اللوحة، لا خلف تبويب يومها */
  const waitHtml = () => {
    const l = S.bookings.filter((b) => b.st === 'new' && (b.d > S.today || b.at >= S.minute));
    return l.length ? `<div class="card" id="wait"><h2>طلبات تنتظرك (${l.length})</h2>${l.map((b) => bookRow(b, true)).join('')}</div>` : '';
  };
  const draw = () => {
    document.title = `مواعيد ${S.name}`;
    const y = window.scrollY; const x = $('.days') ? $('.days').scrollLeft : 0; const others = Object.keys(desks()).length > 1; const wk = WEEK.filter((k) => (S.hours[k] || []).length);
    const week = `<div class="card"><div class="bar"><h2>دوامي</h2><button class="b sm main" type="button" data-do="add">إضافة دوام</button></div>
        ${wk.length ? wk.map((k) => `<div class="row"><b>${DAYS[k]}<small>${spans(S.hours[k])}</small></b><button class="b sm" type="button" data-do="clear" data-k="${k}" aria-label="حذف دوام ${DAYS[k]}">حذف</button></div>`).join('') : '<p class="mut">اختر أيامك وساعاتك مرة واحدة، فتتكرر كل أسبوع وتُقسَم إلى مواعيد وحدها.</p>'}
        <p class="mut" style="margin-top:10px">${S.cap === 1 ? 'شخص واحد' : `حتى ${S.cap} أشخاص`} كل ${slotWords(S.slot)}. <button class="b sm" type="button" data-do="set">تغيير</button></p></div>`;
    const tests = `<div class="card"><div class="bar"><h2>${S.img ? 'أنواع التصوير' : 'التحاليل'}</h2><button class="b sm main" type="button" data-do="tests">${S.tests.length ? 'تعديل القائمة' : 'اختيار من قائمة'}</button></div>
        <p class="mut">${S.tests.length ? `في قائمتك ${fmtNum(S.tests.length)}، ومع ${fmtNum(S.tests.filter((t) => t.p).length)} منها سعر. ما لا سعر له يسألك المريض عنه.` : 'علّم ما تجريه من قائمة جاهزة، والسعر اختياري. بلا قائمة يكتب المريض ما يحتاجه بنفسه.'}</p></div>`;
    box.innerHTML = `<div class="head"><div><h1>${esc(S.name)}</h1><p class="mut">لوحة الطلبات. <a href="/?l=${S.card}">البطاقة</a>، <a href="/sham/#s=${S.card}">شام كاش</a>${others ? '، <a href="#" data-do="all">لوحاتي</a>' : ''}</p></div><button class="b sm" type="button" data-do="set">إعدادات</button></div>
      ${waitHtml()}
      ${statusHtml()}
      ${store.get(KEPT) || !S.ready ? '' : '<div class="note"><b>احفظ رابط لوحتك</b><p>لا توجد كلمة مرور. هذا الرابط وحده يعيد لك لوحتك إن غيّرت جوالك. لا ترسله لمريض.</p><div class="acts"><button class="b sm main" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="kept">حفظته</button></div></div>'}
      ${S.ready ? '' : week + tests}
      ${S.ready ? `<div class="card" id="day"><h2 style="margin-bottom:10px">المواعيد</h2>${dayHtml()}</div>${tests}${week}` : ''}
      ${S.status === 'live' && S.ready ? `<div class="card stack"><h2>رابط صفحتك لمرضاك</h2><p class="mut">الزر يظهر على بطاقتك في الدليل. ويمكنك إرسال الرابط أيضاً أو وضعه في صفحتك.</p><div class="acts"><button class="b sm main" type="button" data-do="link">نسخ الرابط</button><a class="b sm wa" target="_blank" rel="noopener" href="${esc(`https://wa.me/?text=${encodeURIComponent(`اطلب ${S.img ? 'صورتك' : 'تحاليلك'} واحجز وقتك لدى ${S.name}:\n${location.origin}/tahalil/#${S.key}`)}`)}">واتساب</a><a class="b sm" href="/tahalil/#${esc(S.key)}" target="_blank" rel="noopener">معاينة</a></div></div>` : ''}
      <details class="card"><summary>حسابي</summary><div class="acts"><button class="b sm" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="rotate">تغيير رابط لوحتي</button><button class="b sm bad" type="button" data-do="del">حذف الصفحة من بطاقتي</button></div></details>`;
    if ($('.days')) $('.days').scrollLeft = x;
    window.scrollTo(0, y);
  };
  const timeFields = (a, b) => `<div class="two"><label>من<input name="a" type="time" required value="${toInput(a)}"></label><label>إلى<input name="b" type="time" required value="${toInput(b)}"></label></div>`;
  const finish = (er, msg) => { if (er) formErr(er); else if (live) { dlg.close(); say(msg); } };
  const run = async (fn, args, msg) => { const er = await act(fn, args); if (er) say(er); else if (live && msg) say(msg); };
  const warnBooked = () => (S.bookings.some((b) => b.d === day && b.st !== 'own') ? '<br><b>في هذا اليوم حجوزات. ألغِها أو أخبر أصحابها؛ لا تُلغى وحدها.</b>' : '');
  const ACT = {
    add: () => open('إضافة دوام', `<p class="mut" style="margin-bottom:4px">الأيام التي لها الساعات نفسها</p><div class="chips">${WEEK.map((k) => `<label><input type="checkbox" name="d" value="${k}"><span>${DAYS[k]}</span></label>`).join('')}</div>${timeFields(600, 840)}
      <p class="mut" style="margin-bottom:12px">عندك دوام ثانٍ مساءً؟ أضفه بعد هذا للأيام نفسها.</p><div class="acts"><button class="b main">إضافة</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const ks = [...f.querySelectorAll('[name=d]:checked')].map((x) => x.value);
      if (!ks.length) { formErr('اختر يوماً واحداً على الأقل.'); return; }
      const p = [fromInput(f.a.value), fromInput(f.b.value, true)]; const h = { ...S.hours };
      if (p[1] - p[0] < S.slot) { formErr(ERR.hours); return; }
      for (const k of ks) h[k] = [...(h[k] || []).filter(([a, b]) => a !== p[0] || b !== p[1]), p];
      finish(await act('lb_hours', { p_hours: h }), 'أُضيف الدوام');
    }),
    tests: () => {
      // الأسماء من القائمة الجاهزة ومما أضافه بنفسه. لا يُرسل شيء حتى «حفظ»
      const have = new Map(S.tests.map((t) => [t.n, t]));
      const groups = CATALOG.filter(([, , img]) => !!img === S.img).map(([g, l]) => [g, l.map(([n, f = 0]) => ({ n, p: null, f, ...have.get(n), on: have.has(n) }))]);
      const known = new Set(groups.flatMap(([, l]) => l.map((t) => t.n)));
      groups.push(['أخرى', S.tests.filter((t) => !known.has(t.n)).map((t) => ({ ...t, on: true }))]);
      const line = (t) => `<div data-n="${esc(t.n)}"><label class="tst"><input type="checkbox" data-on${t.on ? ' checked' : ''}><span>${esc(t.n)}</span></label><div class="ex"${t.on ? '' : ' hidden'}><label>السعر (اختياري)<input data-p inputmode="numeric" maxlength="12" dir="ltr" value="${t.p || ''}"></label>${S.img ? '' : `<label>الصيام<select data-f>${[...new Set([0, 4, 6, 8, 10, 12, 14, t.f])].sort((a, b) => a - b).map((n) => `<option value="${n}"${n === t.f ? ' selected' : ''}>${n ? hoursWords(n) : 'لا يلزم'}</option>`).join('')}</select></label>`}</div></div>`;
      open(S.img ? 'أنواع التصوير' : 'التحاليل التي تجريها', `<p class="mut" style="margin-bottom:8px">علّم ما تجريه. السعر بالليرة السورية، واتركه فارغاً إن لم ترد إظهاره.${S.img ? '' : ' ساعات الصيام مقترحة، فراجعها وعدّلها حسب مخبرك.'}</p>
        ${groups.map(([g, l]) => `<details class="g"${g === 'أخرى' && l.length ? ' open' : ''}><summary>${esc(g)} <small class="mut" data-c></small></summary>${g === 'أخرى' ? '' : '<button class="b sm" type="button" data-all>تعليم الكل</button>'}<div${g === 'أخرى' ? ' id="other"' : ''}>${l.map(line).join('')}</div>${g === 'أخرى' ? '<label style="margin-top:12px">اسم غير موجود في القائمة<input id="nn" maxlength="80"></label><button class="b sm" type="button" id="add">إضافته</button>' : ''}</details>`).join('')}
        <div class="acts" style="position:sticky;bottom:0;background:var(--surface);padding:12px 0"><button class="b main">حفظ القائمة</button><button class="b" type="button" data-x>رجوع</button></div>`, async () => {
        const out = [];
        for (const r of dlg.querySelectorAll('[data-n]')) {
          if (!$('[data-on]', r).checked) continue;
          const raw = whole($('[data-p]', r).value);
          if (raw && !/^[1-9]\d{0,8}$/.test(raw)) { r.closest('details').open = true; formErr(`السعر غير صحيح: ${r.dataset.n}`); $('[data-p]', r).focus(); return; }
          out.push({ n: r.dataset.n, p: raw ? Number(raw) : null, f: S.img ? 0 : Number($('[data-f]', r).value) });
        }
        finish(await act('lb_tests', { p_tests: out }), 'حُفظت القائمة');
      });
      const count = () => dlg.querySelectorAll('details.g').forEach((g) => { const n = g.querySelectorAll('[data-on]:checked').length; $('[data-c]', g).textContent = n ? `(${n})` : ''; });
      const f = $('form', dlg);
      f.onchange = (e) => { if (e.target.dataset.on === undefined) return; $('.ex', e.target.closest('[data-n]')).hidden = !e.target.checked; count(); };
      const add = () => {
        const n = $('#nn').value.replace(/\s+/g, ' ').trim(); if (n.length < 2) { $('#nn').focus(); return; }
        const old = [...dlg.querySelectorAll('[data-n]')].find((x) => normalize(x.dataset.n) === normalize(n));
        if (old) { old.closest('details').open = true; $('[data-on]', old).checked = true; $('.ex', old).hidden = false; old.scrollIntoView({ block: 'center' }); } else $('#other').insertAdjacentHTML('beforeend', line({ n, p: null, f: 0, on: true }));
        $('#nn').value = ''; count();
      };
      f.onclick = (e) => {
        if (e.target.id === 'add') add();
        if (e.target.dataset.all !== undefined) { const g = e.target.closest('details'); const c = [...g.querySelectorAll('[data-on]')]; const on = !c.every((x) => x.checked); c.forEach((x) => { x.checked = on; $('.ex', x.closest('[data-n]')).hidden = !on; }); count(); }
      };
      $('#nn').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
      count();
    },
    clear: async (b) => { const k = b.dataset.k; if (await ask('حذف الدوام', `لا مواعيد جديدة يوم ${DAYS[k]} كل أسبوع. الحجوزات الموجودة تبقى.`, 'حذف', true)) { const h = { ...S.hours }; delete h[k]; run('lb_hours', { p_hours: h }, 'حُذف'); } },
    set: () => open('الإعدادات', `<label>موعد كل<select name="slot">${[10, 15, 20, 30, 45, 60].map((n) => `<option value="${n}"${n === S.slot ? ' selected' : ''}>${slotWords(n)}</option>`).join('')}</select></label>
      <label>كم شخصاً في الوقت نفسه<select name="cap">${[1, 2, 3, 4, 5, 6, 8, 10, 15, 20].map((n) => `<option value="${n}"${n === S.cap ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <label>يحجز المريض حتى<select name="ahead">${[3, 7, 14, 21, 30].map((n) => `<option value="${n}"${n === S.ahead ? ' selected' : ''}>${{ 3: '3 أيام', 7: 'أسبوع', 14: 'أسبوعين', 21: '3 أسابيع', 30: 'شهر' }[n]}</option>`).join('')}</select></label>
      <label>جوال واتساب المركز (تصله الطلبات ويراه المرضى)<input name="phone" type="tel" dir="ltr" maxlength="20" value="${esc(S.phone)}"></label>
      <label>ملاحظة للمرضى (اختياري)<input name="note" maxlength="160" placeholder="النتائج في اليوم التالي بعد العصر" value="${esc(S.note)}"></label>
      ${S.img ? '' : `<label class="opt" style="margin-bottom:12px"><input type="checkbox" name="home"${S.home ? ' checked' : ''}><span>نسحب العينات من المنزل<small>يكتب المريض عنوانه في رسالته</small></span></label>`}
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="paused"${S.paused ? ' checked' : ''}><span>إيقاف الطلبات مؤقتاً<small>يختفي الزر من بطاقتك حتى تعيده</small></span></label>
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const p_phone = normalizePhone(f.phone.value);
      if (!isMobile(p_phone)) { formErr(ERR.mobile); return; }
      finish(await act('lb_set', { p_phone, p_slot: Number(f.slot.value), p_cap: Number(f.cap.value), p_home: !!(f.home && f.home.checked), p_ahead: Number(f.ahead.value), p_note: f.note.value, p_paused: f.paused.checked }), 'حُفظت الإعدادات');
    }),
    dayoff: async () => { if (await ask('عطلة', `لا مواعيد جديدة يوم ${esc(longDay(day))}.${warnBooked()}`, 'عطلة')) run('lb_day', { p_day: day, p_hours: [] }, 'صار هذا اليوم عطلة'); },
    dayback: () => run('lb_day', { p_day: day }, 'عاد الدوام المعتاد'),
    dayhours: () => { const d = S.days.find((x) => x.d === day); const [a, b] = d.h[0] || [600, 840]; open('دوام خاص', `<p>${esc(longDay(day))} فقط، بدل الدوام المعتاد.${warnBooked()}</p>${timeFields(a, b)}<div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      finish(await act('lb_day', { p_day: day, p_hours: [[fromInput(f.a.value), fromInput(f.b.value, true)]] }), 'حُفظ دوام هذا اليوم');
    }); },
    ok: (b) => run('lb_decide', { p_id: Number(b.closest('[data-b]').dataset.b), p_ok: true }, 'تأكد الموعد. يراه المريض في صفحته'),
    no: async (el) => {
      const b = S.bookings.find((x) => x.id === Number(el.closest('[data-b]').dataset.b));
      if (b.st === 'own' || await ask('إلغاء الحجز', `الحجز رقم ${b.no}، الساعة ${time(b.at)}. يصير الوقت متاحاً لغيره، ويرى المريض الإلغاء إن فتح صفحته. أخبره على واتساب أيضاً.`, 'إلغاء الحجز', true)) run('lb_decide', { p_id: b.id, p_ok: false }, b.st === 'own' ? 'صار الوقت متاحاً' : 'أُلغي الحجز');
    },
    send: () => { if (!S.ready) { say(ERR.empty); ACT.add(); return; } run('lb_send', {}, 'وصل طلبك إلى الإدارة'); },
    link: () => copy(`${location.origin}/tahalil/#${S.key}`, 'نُسخ رابط صفحتك'),
    keep: () => copy(deskUrl(tok), 'نُسخ رابط لوحتك. احفظه ولا ترسله لأحد'),
    kept: () => { store.set(KEPT, 1); draw(); },
    all: () => { stop(); home(); },
    rotate: async () => { if (await ask('تغيير رابط لوحتك', 'استعمله إن وصل رابط لوحتك إلى غيرك. القديم يتوقف على كل الأجهزة، ورابط صفحتك للمرضى يبقى يعمل.', 'تغيير')) { store.del(KEPT); run('lb_rotate', {}, 'تغيّر الرابط. انسخ الجديد واحفظه'); } },
    del: async () => {
      if (!(await ask('حذف الصفحة من بطاقتي', 'تُحذف قائمتك ودوامك وكل الحجوزات نهائياً، ويختفي الزر. بطاقتك في الدليل تبقى كما هي.', 'حذف نهائي', true))) return;
      const er = await act('lb_delete'); if (er) { say(er); return; }
      stop(); setDesk(S.card); store.del(KEPT); home(); say('حُذفت الصفحة من بطاقتك');
    },
  };
  box.onclick = (e) => {
    if (!live) return;
    const d = e.target.closest('[data-d]'); if (d) { day = d.dataset.d; draw(); return; }
    const t = e.target.closest('[data-own]');
    if (t) { t.disabled = true; run('lb_own', { p_day: day, p_at: Number(t.dataset.own) }, `أُغلق ${time(Number(t.dataset.own))}`); return; }
    const b = e.target.closest('[data-do]'); if (b) { e.preventDefault(); ACT[b.dataset.do](b); }
  };
  if (S) { setDesk(S.card, tok); draw(); return; }
  loading();
  act('lb_me').then((er) => { if (er && live) failBox('تعذّر فتح لوحتك', er, () => { stop(); desk(tok); }); });
}

// ─────────────── البداية ───────────────

/** لوحات هذا الجهاز وحجوزاته */
async function home() {
  history.replaceState(null, '', location.pathname);
  const ds = Object.entries(desks());
  if (ds.length === 1 && !myList().length) { desk(ds[0][1]); return; }
  let live = true; let mine = myList(); stop = () => { live = false; };
  document.title = 'طلب التحاليل';
  const draw = () => {
    box.innerHTML = `<div class="head"><h1>${ds.length ? 'الطلبات' : 'مواعيدي'}</h1></div>${ds.map(([c, t]) => `<div class="card bar"><h2 data-n="${esc(c)}">لوحة مخبري</h2><a class="b main" href="#a=${esc(t)}">افتح</a></div>`).join('')}${mine.map(mineHtml).join('')}
      ${ds.length || mine.length ? '' : '<div class="card stack"><p>لا مواعيد محفوظة على هذا الجهاز.</p><p class="mut">لطلب تحليل افتح بطاقة المخبر في الدليل واضغط الزر الذي تحتها. وإن كنت صاحب مخبر فافتح بطاقتك واضغط «استقبل طلبات المرضى»، أو افتح رابط لوحتك الذي حفظته.</p><a class="b main full" href="/?c=5">المخابر في دليل حماة</a></div>'}`;
  };
  draw();
  box.onclick = (e) => mineClick(e, () => { mine = myList(); if (live) draw(); });
  ds.forEach(([c, t]) => call('lb_me', { p_token: t }).then((r) => { const n = live && box.querySelector(`[data-n="${c}"]`); if (r.ok && n) n.textContent = r.name; else if (r.error === 'not_found') setDesk(c); }));
  if (mine.length) { mine = await freshMine(); if (live) draw(); }
}

/** من بطاقة الدليل: n رقم البطاقة (بموافقة الإدارة)، أو c رمز صاحب الرقم */
function enter({ card, owner }) {
  let live = true; stop = () => { live = false; };
  const fn = owner ? 'lb_card' : 'lb_ask';
  const go = async (p_go, p_phone = '') => {
    let r = null;
    // رابط صاحب الرقم لا يقول أي بطاقة: تُجرَّب لوحات هذا الجهاز ليعرف إن كانت لوحتها هنا
    for (const t of owner && !p_go ? [...Object.values(desks()), null] : [owner ? null : desks()[card] || null]) {
      r = await call(fn, { ...(owner ? { p_owner: owner } : { p_card: card }), p_token: t, p_phone, p_go });
      if (r.days && !r.token) r.token = t;
      if (r.mode === 'link') r = await call(fn, { p_owner: owner, p_token: t, p_go: true }).then((x) => (x.ok ? { ...x, token: t } : x));
      if (r.days || !r.ok) break;
    }
    if (!live) return '';
    if (r.ok && r.days) { history.replaceState(null, '', location.pathname); stop(); desk(r.token, r); return ''; }
    if (!r.ok) return r;
    form(r); return '';
  };
  const first = async () => { loading(); const r = await go(false); if (r) failBox('طلب التحاليل', errText(r.error), r.error && !['rate', 'off'].includes(r.error) ? null : first); };
  const form = (r) => {
    box.innerHTML = r.mode === 'take' ? `<form class="card stack"><h1>لوحتك مفتوحة على جهاز آخر</h1><p>لبطاقة «${esc(r.name)}» لوحة طلبات. فتحها هنا يوقفها على الجهاز الآخر، ويبقى الدوام والحجوزات كما هي.</p><p class="err" role="alert"></p><button class="b main full">افتحها هنا</button></form>`
      : `<form class="card stack"><h1>استقبل طلبات المرضى</h1><p>لبطاقة «${esc(r.name)}» في دليل حماة:</p><p>1. تعلّم ما تجريه من قائمة جاهزة، وتحدد دوامك.<br>2. يختار المريض ما يحتاجه ووقتاً يناسبه.<br>3. تصلك رسالته على واتساب باسمه وطلبه ورقم حجزه.</p>
        <label>جوال واتساب المركز<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(r.phone || '')}"></label>${owner ? '' : '<p class="mut">يظهر الزر على البطاقة بعد موافقة إدارة الدليل.</p>'}<p class="err" role="alert"></p><button class="b main full">ابدأ</button></form>`;
    $('form', box).onsubmit = async (e) => {
      e.preventDefault(); const f = e.target; const err = $('.err', f); const b = $('button', f); err.textContent = '';
      const ph = f.phone ? normalizePhone(toLatinDigits(f.phone.value)) : '';
      if (f.phone && !isMobile(ph)) { err.textContent = ERR.mobile; f.phone.focus(); return; }
      b.disabled = true; const x = await go(true, ph); b.disabled = false; if (x) err.textContent = errText(x.error);
    };
  };
  box.onclick = null; box.oninput = null; first();
}

function route() {
  stop(); stop = () => {}; box.oninput = null; if (dlg.open) dlg.close();
  const h = location.hash.slice(1); const m = h.match(/^([anc])=([\w-]+)$/);
  if (m && m[1] === 'n' && /^\d+$/.test(m[2])) enter({ card: Number(m[2]) });
  else if (m && m[1] === 'c') enter({ owner: m[2] });
  else if (m && m[1] === 'a') { history.replaceState(null, '', location.pathname); desk(m[2]); }
  else if (/^[\w-]{22}$/.test(h)) patient(h);
  else home();
}
window.addEventListener('hashchange', route);
route();
