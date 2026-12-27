// «دورك» (v1.41.0، migration 0047): برنامج مستقل لحجز الدور عند الحلاقة والتجميل والمحامين والمحاسبين والمراكز الطبية ومغاسل السيارات. قواعد فصله في docs/PROGRAMS.md.
//   /dorak/#رمز      الزبون: يختار الخدمة ومن يريد، ثم وقتاً يتسع لها
//   /dorak/          لوحة صاحب العمل المحفوظة على هذا الجهاز، أو حجوزات الزبون
//   /dorak/#n=رقم    «استقبل الحجوزات» من بطاقة: لا يُنشر شيء قبل موافقة الإدارة
//   /dorak/#c=رمز    صاحب البطاقة برابط صاحب الرقم من الإدارة: بلا موافقة ثانية
//   /dorak/#a=رمز    فتح اللوحة على جهاز آخر
// ما طلبه الزبون واسمه ورقمه وعنوانه لا تصل إلى الخادم: على جهازه وفي رسالة واتساب فقط. لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, telHref, isMobile, normalizePhone, waHref, normalize } from '/assets/js/core.js';
import { KINDS } from './catalog.js?v=2';

const $ = (s, r = document) => r.querySelector(s);
const box = $('#box');
const dlg = $('#dlg');
const DESKS = 'dh:dorak';          // {رقم البطاقة: رمز اللوحة} على جهاز صاحب العمل
const CARDS = 'dh:dorak-cards';    // أرقام بطاقاته: يظهر له فيها زر لوحته في الدليل (app.js)
const KEPT = 'dh:dorak-kept';
const MY = 'dh:dorak-my';          // حجوزات الزبون على جهازه
const ME = 'dh:dorak-me';
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً، أو اتصل بالمحل.',
  not_found: 'هذا الرابط لم يعد يعمل.',
  off: 'الحجز متوقف حالياً. حاول لاحقاً أو اتصل بالمحل.',
  gone: 'لا تستقبل هذه البطاقة حجوزات.',
  closed: 'اكتمل العدد المسموح حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09. تصل إليه الحجوزات على واتساب.',
  empty: 'أضف أوقات دوامك أولاً.',
  has_desk: 'لهذه البطاقة لوحة من جهاز آخر. إن كنت صاحبها فاطلب من إدارة الدليل رابطك الخاص.',
  hours: 'تحقق من الأوقات: النهاية بعد البداية، ولا فترتان متداخلتان في اليوم نفسه. دوام يمتد بعد منتصف الليل يُكتب فترتين: حتى 12:00 ليلاً، ثم من 12:00 في اليوم التالي.',
  taken: 'هذا الوقت لم يعد متاحاً. اختر وقتاً آخر.',
  not_yet: 'لم يبدأ الحجز هنا بعد.',
  services: 'تحقق من القائمة: الاسم من حرفين إلى 80 حرفاً، والمدة من 5 دقائق إلى 10 ساعات.',
  staff: 'تحقق من الأسماء: لا اسم مكرر، ولكل واحد يوم عمل على الأقل.',
  staff_busy: 'لا يمكن حذف من له حجوزات قادمة. ألغِها أو انتظر انتهاءها.',
  bad: 'تحقق من المعلومات وحاول من جديد.',
  paused: 'الحجز متوقف مؤقتاً. اتصل بالمحل.',
  cancelled: 'ألغى الزبون هذا الحجز.',
  owner: 'هذا الرابط لم يعد صالحاً لهذه البطاقة. اطلب من إدارة الدليل رابطاً جديداً.',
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

let stop = () => {};
/** تحديث كل دقيقة ما دامت الصفحة ظاهرة، وعند الرجوع إليها */
function watch(fn) {
  const go = () => { if (!document.hidden) fn(); };
  const t = setInterval(go, 60e3);
  document.addEventListener('visibilitychange', go);
  return () => { clearInterval(t); document.removeEventListener('visibilitychange', go); };
}

/** «45 دقيقة»، «ساعة ونصف»، «ساعتان و20 دقيقة» */
const mins = (n) => { const h = Math.floor(n / 60); const m = n % 60; const a = h === 0 ? '' : h === 1 ? 'ساعة' : h === 2 ? 'ساعتان' : `${h} ${h < 11 ? 'ساعات' : 'ساعة'}`; const b = m === 0 ? '' : m === 30 && h ? 'نصف' : m === 5 || m === 10 ? `${m} دقائق` : `${m} دقيقة`; return [a, b].filter(Boolean).join(' و'); };
/** من يعمل في هذا اليوم ولا يشغله شيء في هذا الوقت. busy: [[من (فارغ = المحل كله)، البداية، المدة]] */
const freeAt = (staff, busy, day, at, m, who) => staff.filter((s) => (!who || s.i === who) && !s.o.includes(dow(day)) && !busy.some(([w, a, n]) => (w === null || w === s.i) && a < at + m && a + n > at));
/** أوقات البداية المعروضة في فترات اليوم لمدة معينة */
const starts = (h, step, m) => h.flatMap(([a, b]) => { const out = []; for (let t = a; t + m <= b; t += step) out.push(t); return out; });
const seatName = (staff, id, W) => { const k = staff.findIndex((s) => s.i === id); return k < 0 ? '' : staff[k].n || (staff.length > 1 ? `${W.seat} ${k + 1}` : ''); };
const money = (n) => `${fmtNum(n)} ل.س`;
const W_OF = (k) => KINDS[k] || KINDS.salon;
/** نص عام فيه «المحل» ← اسم مكان هذه المهنة: المكتب للمحامي، والمركز للعيادات، والمغسل */
const at_ = (W, t) => t.replaceAll('المحل', W.place).replaceAll('دورك', W.book.includes('دورك') ? 'دورك' : 'موعدك');
/** القائمة مجموعات بترتيب القائمة الجاهزة، وما أضافه صاحب العمل بنفسه في «أخرى» */
const grouped = (list, W) => { const g = new Map(W.list.flatMap(([n, l]) => l.map(([x]) => [x, n]))); const m = new Map(W.list.map(([n]) => [n, []])); m.set('أخرى', []); list.forEach((t) => m.get(g.get(t.n) || 'أخرى').push(t)); return [...m].filter(([, l]) => l.length); };

// ─────────────── الزبون ───────────────

const myList = () => (Array.isArray(store.get(MY)) ? store.get(MY) : []);
const saveMine = (b) => store.set(MY, [b, ...myList().filter((x) => x.code !== b.code)].slice(0, 20));
const dropMine = (code) => store.set(MY, myList().filter((x) => x.code !== code));
const ST = {
  hold: ['بقيت خطوة واحدة', 'أرسل الرسالة خلال 15 دقيقة ليثبت حجزك.'],
  new: ['حُجز دورك', 'قد يؤكده المحل أو يتصل بك.'],
  ok: ['تأكّد حجزك', 'احضر قبل الموعد بقليل.'],
  no: ['أُلغي هذا الحجز من المحل', 'اختر وقتاً آخر أو اتصل به.'],
  gone: ['انتهت مهلة هذا الحجز', 'لم تُرسل الرسالة. اختر الوقت من جديد.'],
};
const whenText = (b) => (b.full ? `${longDay(b.d)}، اليوم كله من ${time(b.at)}` : `${longDay(b.d)} الساعة ${time(b.at)}`);
const mineText = (b) => {
  const me = store.get(ME) || {}; const W = W_OF(b.kind);
  return ['السلام عليكم', `${W.want} ${b.name}`, whenText(b), b.with ? `${b.kind === 'clinic' ? 'القسم' : 'عند'}: ${b.with}` : '', ...(b.t && b.t.length ? ['', 'المطلوب:', ...b.t.map((n) => `- ${n}`)] : []),
    b.more ? `${b.t && b.t.length ? 'تفاصيل' : 'المطلوب'}: ${b.more}` : '', b.car ? `السيارة: ${b.car}` : '', b.away ? `${W.away}${b.addr ? `: ${b.addr}` : ''}` : '', '',
    `${W.name}: ${me.name || ''}`, me.phone ? `الهاتف: ${me.phone}` : '', `رقم الحجز: ${b.no}`, `من دليل حماة. لرؤية الحجوزات وتأكيدها: ${location.origin}/dorak/`]
    .filter((x, i, l) => x || (i && l[i - 1])).join('\n').replace(/\n{3,}/g, '\n\n');
};
const mineHtml = (b) => {
  const W = W_OF(b.kind); const [t, s] = (ST[b.st] || ST.new).map((x) => at_(W, x)); const alive = ['hold', 'new', 'ok'].includes(b.st);
  return `<div class="card" data-code="${esc(b.code)}"><h2>${t}</h2><p class="when">${b.full ? `${esc(longDay(b.d))}، اليوم كله` : `${esc(longDay(b.d))}، ${time(b.at)}`}</p><p>${esc(b.name)}${b.with ? `، ${esc(b.with)}` : ''}</p><p class="mut">${s}</p>${alive && ((b.t || []).length || b.more) ? `<p style="margin-top:8px">${[...(b.t || []), b.more].filter(Boolean).map(esc).join('، ')}</p>` : ''}
    ${alive ? `<p class="mut" style="margin-top:8px">رقم الحجز <bdi class="no">${b.no}</bdi></p>` : ''}
    <div class="acts" style="margin-top:12px">${alive ? `<a class="b ${b.st === 'hold' ? 'main' : 'wa'}" data-m="wa" target="_blank" rel="noopener" href="${esc(waHref(b.phone, toLatinDigits(mineText(b))))}">${b.st === 'hold' ? 'أرسل الحجز على واتساب' : `واتساب ${W.place}`}</a>` : `<a class="b main" href="#${esc(b.key)}">اختر وقتاً آخر</a>`}
      ${b.phone ? `<a class="b" href="${telHref(b.phone)}">اتصال</a>` : ''}<button class="b ${alive ? 'bad' : ''}" type="button" data-m="${alive ? 'cancel' : 'hide'}">${alive ? 'إلغاء الحجز' : 'إخفاء'}</button></div></div>`;
};
/** يجدد حال الحجوزات المحفوظة. رسالة أُرسلت ولم يصل خبرها إلى الخادم (نت ضعيف) يُعاد إبلاغها */
async function freshMine(key) {
  const list = myList().filter((b) => !key || b.key === key);
  await Promise.all(list.map(async (b) => {
    if (Date.now() - utc(b.d) > 2 * 864e5) { dropMine(b.code); return; }
    let r = await call(b.sent && ['hold', 'gone'].includes(b.st) ? 'dr_sent' : 'dr_mine', { p_code: b.code });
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
    const r = await call('dr_sent', { p_code: code }, { keepalive: true });   // الرابط نفسه يفتح واتساب، وهذا الطلب يكمل خلفه
    if (r.ok) saveMine({ ...b, sent: true, st: r.st });
    else if (r.error === 'taken') { saveMine({ ...b, sent: true, st: 'gone' }); say(ERR.taken); }
    after(); return;
  }
  if (!(await ask('إلغاء الموعد', `يصير موعد ${esc(longDay(b.d))} الساعة ${time(b.at)} متاحاً لغيرك.${b.st === 'hold' ? '' : ` وأخبر ${W_OF(b.kind).place} برسالة إن كان قد أكّده.`}`, 'إلغاء الموعد', true))) return;
  const r = await call('dr_cancel', { p_code: code });
  if (!r.ok) { say(errText(r.error)); return; }
  dropMine(code); say('أُلغي الموعد'); after();
}


function patient(key) {
  let live = true; let v = null; let W = KINDS.salon; let day = ''; let mine = []; let shown = '';
  const sel = new Set(); let more = ''; let q = ''; let who = 0;
  const off = watch(() => load(true)); stop = () => { live = false; off(); };
  const chosen = () => v.services.filter((t) => sel.has(t.n));
  const isFull = () => chosen().some((t) => t.a);
  const need = () => chosen().reduce((n, t) => n + t.m, 0) || v.slot;
  const named = () => v.staff.length > 1 && v.staff.some((s) => s.n);
  /** أوقات اليوم التي تتسع لما اختاره. اليوم الكامل وقت واحد: أول الدوام */
  const open_ = (d) => {
    const from = v.from - Math.round((utc(d.d) - utc(v.today)) / 864e5) * 1440;   // المهلة قد تعبر منتصف الليل
    if (isFull()) { const a = d.h[0][0]; return a >= from && freeAt(v.staff, d.b, d.d, a, d.h[d.h.length - 1][1] - a, who).length ? [a] : []; }
    const m = need(); return starts(d.h, v.slot, m).filter((t) => t >= from && freeAt(v.staff, d.b, d.d, t, m, who).length);
  };
  const row = (t) => `<label class="tst"><input type="checkbox" data-test="${esc(t.n)}"${sel.has(t.n) ? ' checked' : ''}><span>${esc(t.n)}<small>${t.a ? 'اليوم كله' : mins(t.m)}</small></span>${t.p ? `<b>${money(t.p)}</b>` : ''}</label>`;
  const listHtml = () => {
    const w = normalize(q);
    if (w) { const l = v.services.filter((t) => normalize(t.n).includes(w)); return l.length ? l.map(row).join('') : '<p class="mut">غير موجود في القائمة. اكتبه في الخانة أدناه.</p>'; }
    if (v.services.length <= 12) return v.services.map(row).join('');
    return grouped(v.services, W).map(([g, l]) => `<details class="g"${l.some((t) => sel.has(t.n)) ? ' open' : ''}><summary>${esc(g)} <small class="mut">(${l.length})</small></summary>${l.map(row).join('')}</details>`).join('');
  };
  const sum = () => {
    const l = chosen(); const n = $('#sum'); n.hidden = !l.length; if (!l.length) return;
    const p = l.reduce((x, t) => x + (t.p || 0), 0); const all = l.every((t) => t.p);
    n.innerHTML = `<p><b>اخترت:</b> ${l.map((t) => esc(t.n)).join('، ')}</p><p style="margin-top:6px"><b>المدة:</b> ${isFull() ? 'اليوم كله' : mins(need())}${p ? `، <b>${all ? 'المجموع' : 'مجموع ما له سعر'}:</b> ${money(p)}` : ''}</p>`;
  };
  // بطاقة الاختيار تُرسم مرة واحدة، فلا يضيع ما كتبه الزبون مع التحديث كل دقيقة
  const drawTests = () => {
    const sig = JSON.stringify([v.services, v.staff, v.live, v.paused]); if (sig === shown) return; shown = sig;
    const n = $('#tests'); n.hidden = v.paused;
    n.innerHTML = `<h2>${v.services.length ? W.what : 'طلبك'}</h2>${v.services.length > 12 ? `<label style="margin-top:10px">ابحث<input id="q" type="search" autocomplete="off" placeholder="${W.eg}" value="${esc(q)}"></label>` : ''}<div id="list">${listHtml()}</div>
      <label style="margin-top:12px">${v.services.length ? W.other : W.free}<input id="more" maxlength="200" value="${esc(more)}"></label>
      ${named() ? `<h3>${W.who}</h3><div class="chips" style="margin-bottom:0">${[[0, W.any], ...v.staff.map((s) => [s.i, seatName(v.staff, s.i, W)])].map(([i, x]) => `<label><input type="radio" name="who" value="${i}"${i === who ? ' checked' : ''}><span>${esc(x)}</span></label>`).join('')}</div>` : ''}<div class="sum" id="sum" hidden></div>`;
    sum();
  };
  const drawTimes = () => {
    const days = v.days.map((d) => ({ ...d, t: open_(d) })); const cur = days.find((x) => x.d === day && x.t.length) || days.find((x) => x.t.length); day = cur ? cur.d : '';
    const am = cur ? cur.t.filter((t) => t < 720) : []; const pm = cur ? cur.t.filter((t) => t >= 720) : [];
    const grid = (l, h) => (l.length ? `<h3>${h}</h3><div class="times">${l.map((t) => `<button class="t" type="button" data-t="${t}" aria-label="${time(t)}">${clock(t)}</button>`).join('')}</div>` : '');
    const x = $('.days') ? $('.days').scrollLeft : 0;
    $('#time').innerHTML = `<div class="card"><h2 style="margin-bottom:10px">متى؟</h2>${v.paused ? `<p>${at_(W, ERR.paused)}</p>` : !cur ? `<p>لا وقت متاح في الأيام القادمة${at_(W, sel.size || who ? ' لما اخترته. غيّر الاختيار، أو اتصل بالمحل' : '. اتصل بالمحل')}.</p>`
    : `<div class="days">${days.map((d) => `<button class="day" type="button" data-d="${d.d}" aria-pressed="${d.d === day}"${d.t.length ? '' : ' disabled style="opacity:.5"'}>${dayName(d.d, v.today)}<small>${dm(d.d)}</small>${d.t.length ? '' : '<small>غير متاح</small>'}</button>`).join('')}</div>${isFull() ? `<p class="mut" style="margin:6px 0 12px">هذه الخدمة تأخذ اليوم كله، من ${time(cur.t[0])}.</p><button class="b main full" type="button" data-t="${cur.t[0]}">احجز ${esc(longDay(day))}</button>` : `${grid(am, 'صباحاً')}${grid(pm, 'بعد الظهر')}`}`}</div>
      ${payHtml(v.card)}
      <p class="mut" style="text-align:center"><a href="/?l=${v.card}">البطاقة في دليل حماة</a></p>`;
    if ($('.days')) $('.days').scrollLeft = x;
  };
  const draw = () => {
    document.title = v.name;
    if (!$('#time')) { box.innerHTML = '<div id="top"></div><div class="card" id="tests"></div><div id="time"></div>'; shown = ''; }
    const y = window.scrollY;
    $('#top').innerHTML = `<div class="head"><div><h1>${esc(v.name)}</h1>${v.address ? `<p class="mut">${esc(v.address)}</p>` : ''}</div><a class="b sm" href="${telHref(v.phone)}">اتصال</a></div>
      ${mine.map(mineHtml).join('')}
      ${v.live ? '' : `<div class="note"><b>معاينة</b><p>${ERR.not_yet}</p></div>`}
      ${v.note ? `<div class="note">${esc(v.note)}</div>` : ''}`;
    drawTests(); drawTimes();
    window.scrollTo(0, y);
  };
  const load = async (quiet = false) => {
    const [r, m] = await Promise.all([call('dr_view', { p_key: key }), freshMine(key)]);
    if (!live) return;
    if (!r.ok) { if (!quiet || r.error) { if (dlg.open) dlg.close(); failBox('تعذّر فتح الصفحة', errText(r.error), () => { loading(); load(); }); } return; }
    v = r; W = W_OF(v.kind); mine = m;
    for (const n of sel) if (!v.services.some((t) => t.n === n)) sel.delete(n);
    if (who && !v.staff.some((s) => s.i === who)) who = 0;
    draw();
  };
  const book = (at) => {
    const me = store.get(ME) || {}; const on = day; const l = chosen(); const full = isFull(); const m = need(); const w = who;
    open('تأكيد الحجز', `<p class="when">${full ? `${esc(longDay(on))}، اليوم كله` : `${esc(longDay(on))}، ${time(at)}`}</p><p class="mut">${[...l.map((t) => esc(t.n)), esc(more), full || !l.length ? '' : mins(m), w ? esc(seatName(v.staff, w, W)) : ''].filter(Boolean).join('، ')}</p>
      <label style="margin-top:12px">${W.name}<input name="name" maxlength="60" autocomplete="name" value="${esc(me.name || '')}"></label>
      <label>رقم الجوال<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(me.phone || '')}"></label>
      ${v.kind === 'wash' ? `<label>نوع السيارة<input name="car" maxlength="60" value="${esc(me.car || '')}"></label>` : ''}
      ${v.away ? `<label class="opt" style="margin-bottom:12px"><input type="checkbox" name="away"><span>${W.away}<small>${v.kind === 'law' ? 'يتصل بك المكتب في الموعد' : 'قد تكون له أجرة إضافية. يؤكدها ' + W.place}</small></span></label>${v.kind === 'law' ? '' : '<label id="ad" hidden>العنوان<input name="addr" maxlength="160" placeholder="الحي، الشارع، قرب معلم معروف"></label>'}` : ''}
      <p class="mut">اسمك ورقمك وما طلبته لا تُحفظ في الدليل. تصل إلى ${W.place} وحده في رسالة واتساب ترسلها أنت.</p>
      <div class="acts"><button class="b main">احجز</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const name = f.name.value.trim(); const phone = normalizePhone(f.phone.value); const away = !!(f.away && f.away.checked); const addr = away && f.addr ? f.addr.value.trim() : ''; const car = f.car ? f.car.value.trim() : '';
      if (name.length < 2) { formErr(`اكتب ${W.name === 'الاسم' ? 'اسمك' : W.name}.`); f.name.focus(); return; }
      if (!/^\+?\d{9,15}$/.test(phone)) { formErr(`اكتب رقم جوال صحيحاً ليتصل بك ${W.place} عند الحاجة.`); f.phone.focus(); return; }
      if (away && f.addr && addr.length < 5) { formErr('اكتب العنوان.'); f.addr.focus(); return; }
      store.set(ME, { ...me, name, phone, ...(f.car ? { car } : {}) });
      const r = await call('dr_book', { p_key: key, p_day: on, p_at: at, p_mins: m, p_who: w || null, p_full: full });
      if (!live) return;
      if (!r.ok) { if (r.error === 'taken') { dlg.close(); say(ERR.taken); load(true); } else formErr(at_(W, errText(r.error))); return; }
      saveMine({ ...r, ok: undefined, key, full, t: l.map((t) => t.n), more, away, addr, car });
      sel.clear(); more = ''; q = ''; who = 0; shown = '';
      dlg.close(); mine = [myList()[0], ...mine]; draw(); window.scrollTo(0, 0); load(true);
    });
    const h = $('[name=away]', dlg); if (h && $('#ad', dlg)) h.onchange = () => { $('#ad', dlg).hidden = !h.checked; };
  };
  box.oninput = (e) => {
    if (e.target.id === 'q') { q = e.target.value; $('#list').innerHTML = listHtml(); }
    if (e.target.id === 'more') more = toLatinDigits(e.target.value).trim();
    if (e.target.name === 'who') { who = Number(e.target.value); drawTimes(); }
    if (e.target.dataset.test) { const n = e.target.dataset.test; if (e.target.checked) sel.add(n); else sel.delete(n); sum(); drawTimes(); }
  };
  box.onclick = (e) => {
    const d = e.target.closest('[data-d]'); if (d) { day = d.dataset.d; drawTimes(); return; }
    const t = e.target.closest('[data-t]');
    if (t) {
      if (!v.live) say(ERR.not_yet);
      else if (v.services.length && !sel.size && !more) { say('اختر الخدمة أولاً'); $('#tests').scrollIntoView({ behavior: 'smooth' }); } else book(Number(t.dataset.t));
      return;
    }
    mineClick(e, () => { mine = myList().filter((b) => b.key === key); if (live) { draw(); load(true); } });
  };
  loading(); load();
}

// ─────────────── صاحب العمل ───────────────

const desks = () => { const d = store.get(DESKS); return d && typeof d === 'object' ? d : {}; };
const setDesk = (card, tok) => { const d = desks(); if (tok) d[card] = tok; else delete d[card]; store.set(DESKS, d); store.set(CARDS, Object.keys(d).map(Number)); };
const deskUrl = (tok) => `${location.origin}/dorak/#a=${tok}`;

function desk(tok, S = null) {
  let live = true; let day = ''; let W = KINDS.salon;
  const off = watch(() => { if (!dlg.open) act('dr_me', {}, true); }); stop = () => { live = false; off(); };
  /** طلب يعيد اللوحة كاملة فتُرسم؛ وعند الخطأ يعيد نصه */
  const act = async (fn, args = {}, quiet = false) => {
    const r = await call(fn, { p_token: tok, ...args });
    if (!live) return '';
    if (!r.ok) {
      if (r.error === 'not_found') {
        live = false; off(); if (dlg.open) dlg.close();
        const c = Object.keys(desks()).find((k) => desks()[k] === tok); if (c) setDesk(c);
        failBox('هذه اللوحة لم تعد تعمل هنا', 'تغيّر رابطها من جهاز آخر أو حُذفت. اطلب من إدارة الدليل رابطاً جديداً.');
      } else if (r.error === 'cancelled') act('dr_me', {}, true);
      return quiet ? '' : errText(r.error);
    }
    if (r.token) tok = r.token;
    if (r.days) { S = r; W = W_OF(S.kind); setDesk(S.card, tok); draw(); }
    return '';
  };
  const statusHtml = () => {
    if (S.status === 'live') return S.ready ? (S.paused ? '<div class="note"><b>الحجز متوقف مؤقتاً</b><p>الزر مخفي عن الناس. شغّله من الإعدادات.</p></div>' : '') : '<div class="note"><b>أضف أوقات دوامك</b><p>يظهر الزر على بطاقتك حين تضيفها.</p></div>';
    if (S.status === 'sent') return '<div class="note"><b>وصل طلبك إلى إدارة الدليل</b><p>يظهر الزر على بطاقتك بعد الموافقة، وقد نتصل بك للتأكد.</p></div>';
    return `<div class="note"><b>${S.status === 'refused' ? 'لم تُنشر الصفحة' : 'صفحتك غير ظاهرة للناس بعد'}</b><p>${S.status === 'refused' ? 'لم توافق الإدارة. تواصل معها إن كنت صاحب البطاقة، أو أرسل من جديد.' : 'أضف خدماتك ودوامك، ثم اضغط «انشر».'}</p><div class="acts"><button class="b main" type="button" data-do="send">انتهيت، انشر صفحتي</button></div></div>`;
  };
  const span = (b) => `${time(b.at)} – ${time(b.at + b.m)}`;
  const bookRow = (b, dated = false) => { const w = b.who === null ? (S.staff.length > 1 ? `${W.place} كله` : '') : seatName(S.staff, b.who, W);
    return `<div class="row" data-b="${b.id}"><b>${dated ? `${dayName(b.d, S.today)} ${dm(b.d)}، ` : ''}${span(b)}<small>${[w ? esc(w) : '', b.st === 'own' ? 'أغلقته أنت' : `رقم الحجز ${b.no}${b.st === 'ok' ? '، مؤكد' : ''}`].filter(Boolean).join('، ')}</small></b><span class="acts">${b.st === 'new' ? '<button class="b sm main" type="button" data-do="ok">تأكيد</button>' : ''}<button class="b sm ${b.st === 'own' ? '' : 'bad'}" type="button" data-do="no">${b.st === 'own' ? 'فتحه' : 'إلغاء'}</button></span></div>`; };
  const busyOf = (d) => S.bookings.filter((b) => b.d === d).map((b) => [b.who, b.at, b.m]);
  const dayHtml = () => {
    const d = S.days.find((x) => x.d === day) || S.days[0]; day = d.d;
    const old = (t) => d.d === S.today && t < S.minute; const busy = busyOf(d.d); const all = S.staff.filter((s) => !s.o.includes(dow(d.d))).length;
    const has = S.bookings.filter((b) => b.d === d.d && b.st !== 'hold'); const grid = starts(d.h, S.slot, 1).map((t) => [t, freeAt(S.staff, busy, d.d, t, 1).length]);
    return `<div class="days">${S.days.map((x) => { const n = S.bookings.filter((b) => b.d === x.d && ['new', 'ok'].includes(b.st)).length; return `<button class="day" type="button" data-d="${x.d}" aria-pressed="${x.d === day}">${dayName(x.d, S.today)}<small>${dm(x.d)}</small><small>${n ? (n === 1 ? 'حجز واحد' : n === 2 ? 'حجزان' : `${fmtNum(n)} ${n < 11 ? 'حجوزات' : 'حجزاً'}`) : x.h.length ? 'لا حجوزات' : 'عطلة'}</small></button>`; }).join('')}</div>
      ${has.length ? has.map((b) => bookRow(b)).join('') : '<p class="mut">لا حجوزات في هذا اليوم.</p>'}
      <h3>${esc(longDay(d.d))}</h3><p class="mut" style="margin-bottom:10px">${d.h.length ? spans(d.h) : 'عطلة'}${d.own ? ' (لهذا اليوم فقط)' : ''}</p>
      ${grid.length ? `<div class="times">${grid.map(([t, n]) => `<button class="t${n && !old(t) ? '' : ' off'}" type="button" data-own="${t}" aria-label="${time(t)}${n ? '' : '، مشغول'}"${n && !old(t) ? '' : ' disabled'}>${clock(t)}${n && n < all ? `<small>بقي ${n} من ${all}</small>` : ''}</button>`).join('')}</div><p class="mut" style="margin-top:10px">حجز أحد بالهاتف، أو تريد استراحة؟ اضغط على الوقت ليُغلق عن الموقع.</p>` : ''}
      <div class="acts" style="margin-top:12px">${d.h.length ? '<button class="b sm" type="button" data-do="dayoff">عطلة في هذا اليوم</button>' : ''}<button class="b sm" type="button" data-do="dayhours">دوام خاص لهذا اليوم</button>${d.own ? '<button class="b sm" type="button" data-do="dayback">الدوام المعتاد</button>' : ''}</div>`;
  };
  /** الحجوزات التي تنتظر تأكيدك من كل الأيام: أعلى اللوحة، لا خلف تبويب يومها */
  const waitHtml = () => {
    const l = S.bookings.filter((b) => b.st === 'new' && (b.d > S.today || b.at >= S.minute));
    return l.length ? `<div class="card" id="wait"><h2>طلبات تنتظرك (${l.length})</h2>${l.map((b) => bookRow(b, true)).join('')}</div>` : '';
  };
  const draw = () => {
    document.title = `حجوزات ${S.name}`;
    const y = window.scrollY; const x = $('.days') ? $('.days').scrollLeft : 0; const others = Object.keys(desks()).length > 1; const wk = WEEK.filter((k) => (S.hours[k] || []).length);
    const week = `<div class="card"><div class="bar"><h2>دوامي</h2><button class="b sm main" type="button" data-do="add">إضافة دوام</button></div>
        ${wk.length ? wk.map((k) => `<div class="row"><b>${DAYS[k]}<small>${spans(S.hours[k])}</small></b><button class="b sm" type="button" data-do="clear" data-k="${k}" aria-label="حذف دوام ${DAYS[k]}">حذف</button></div>`).join('') : '<p class="mut">اختر أيامك وساعاتك مرة واحدة، فتتكرر كل أسبوع وتُقسَم إلى مواعيد وحدها.</p>'}
        <p class="mut" style="margin-top:10px">تُعرض الأوقات كل ${mins(S.slot)}. <button class="b sm" type="button" data-do="set">تغيير</button></p></div>`;
    const tests = `<div class="card"><div class="bar"><h2>خدماتي</h2><button class="b sm main" type="button" data-do="services">${S.services.length ? 'تعديل القائمة' : 'اختيار من قائمة'}</button></div>
        <p class="mut">${S.services.length ? `${S.services.slice(0, 6).map((t) => `${esc(t.n)} (${t.a ? 'اليوم كله' : mins(t.m)})`).join('، ')}${S.services.length > 6 ? `، و${fmtNum(S.services.length - 6)} غيرها` : ''}.` : `علّم ما تقدّمه ومدة كل خدمة، فيُحجز لها وقتها الكافي وحده. السعر اختياري. بلا قائمة يأخذ كل حجز ${mins(S.slot)}.`}</p></div>
      <div class="card"><div class="bar"><h2>${W.team}</h2><button class="b sm main" type="button" data-do="staff">تعديل</button></div>
        <p class="mut">${S.staff.length === 1 ? `${S.staff[0].n ? esc(S.staff[0].n) : 'واحد'}: حجز واحد في الوقت نفسه.` : `${S.staff.map((s) => `${esc(seatName(S.staff, s.i, W))}${s.o.length ? ` (غائب ${s.o.map((k) => DAYS[k]).join(' و')})` : ''}`).join('، ')}.`}</p></div>`;
    box.innerHTML = `<div class="head"><div><h1>${esc(S.name)}</h1><p class="mut">لوحة الحجوزات. <a href="/?l=${S.card}">البطاقة</a>، <a href="/sham/#s=${S.card}">شام كاش</a>${others ? '، <a href="#" data-do="all">لوحاتي</a>' : ''}</p></div><button class="b sm" type="button" data-do="set">إعدادات</button></div>
      ${waitHtml()}
      ${statusHtml()}
      ${store.get(KEPT) || !S.ready ? '' : '<div class="note"><b>احفظ رابط لوحتك</b><p>لا توجد كلمة مرور. هذا الرابط وحده يعيد لك لوحتك إن غيّرت جوالك. لا ترسله لأحد.</p><div class="acts"><button class="b sm main" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="kept">حفظته</button></div></div>'}
      ${S.ready ? '' : tests + week}
      ${S.ready ? `<div class="card" id="day"><h2 style="margin-bottom:10px">الحجوزات</h2>${dayHtml()}</div>${tests}${week}` : ''}
      ${S.status === 'live' && S.ready ? `<div class="card stack"><h2>رابط الحجز عندك</h2><p class="mut">الزر يظهر على بطاقتك في الدليل. ويمكنك إرسال الرابط أيضاً أو وضعه في صفحتك.</p><div class="acts"><button class="b sm main" type="button" data-do="link">نسخ الرابط</button><a class="b sm wa" target="_blank" rel="noopener" href="${esc(`https://wa.me/?text=${encodeURIComponent(`${W.book} لدى ${S.name}:\n${location.origin}/dorak/#${S.key}`)}`)}">واتساب</a><a class="b sm" href="/dorak/#${esc(S.key)}" target="_blank" rel="noopener">معاينة</a></div></div>` : ''}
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
      finish(await act('dr_hours', { p_hours: h }), 'أُضيف الدوام');
    }),
    services: () => {
      // الأسماء من القائمة الجاهزة ومما أضافه بنفسه. لا يُرسل شيء حتى «حفظ»
      const have = new Map(S.services.map((t) => [t.n, t]));
      const groups = W.list.map(([g, l]) => [g, l.map(([n, m, a = false]) => ({ n, p: null, m, a, ...have.get(n), on: have.has(n) }))]);
      const known = new Set(groups.flatMap(([, l]) => l.map((t) => t.n)));
      groups.push(['أخرى', S.services.filter((t) => !known.has(t.n)).map((t) => ({ ...t, on: true }))]);
      const line = (t) => `<div data-n="${esc(t.n)}"><label class="tst"><input type="checkbox" data-on${t.on ? ' checked' : ''}><span>${esc(t.n)}</span></label><div class="ex"${t.on ? '' : ' hidden'}><label>المدة<select data-m>${[...new Set([5, 10, 15, 20, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300, 360, 480, 600, t.m])].sort((a, b) => a - b).map((n) => `<option value="${n}"${n === t.m && !t.a ? ' selected' : ''}>${mins(n)}</option>`).join('')}<option value="a"${t.a ? ' selected' : ''}>اليوم كله</option></select></label><label>السعر (اختياري)<input data-p inputmode="numeric" maxlength="12" dir="ltr" value="${t.p || ''}"></label></div></div>`;
      open('خدماتي', `<p class="mut" style="margin-bottom:8px">علّم ما تقدّمه. المدة مقترحة فعدّلها حسب عملك، والسعر بالليرة السورية، واتركه فارغاً إن لم ترد إظهاره.</p>
        ${groups.map(([g, l]) => `<details class="g"${l.some((t) => t.on) ? ' open' : ''}><summary>${esc(g)} <small class="mut" data-c></small></summary><div${g === 'أخرى' ? ' id="other"' : ''}>${l.map(line).join('')}</div>${g === 'أخرى' ? '<label style="margin-top:12px">اسم غير موجود في القائمة<input id="nn" maxlength="80"></label><button class="b sm" type="button" id="add">إضافته</button>' : ''}</details>`).join('')}
        <div class="acts" style="position:sticky;bottom:-18px;background:var(--surface);padding:12px 0 18px"><button class="b main">حفظ القائمة</button><button class="b" type="button" data-x>رجوع</button></div>`, async () => {
        const out = [];
        for (const r of dlg.querySelectorAll('[data-n]')) {
          if (!$('[data-on]', r).checked) continue;
          const raw = whole($('[data-p]', r).value); const m = $('[data-m]', r).value;
          if (raw && !/^[1-9]\d{0,8}$/.test(raw)) { r.closest('details').open = true; formErr(`السعر غير صحيح: ${r.dataset.n}`); $('[data-p]', r).focus(); return; }
          out.push({ n: r.dataset.n, p: raw ? Number(raw) : null, m: m === 'a' ? 300 : Number(m), a: m === 'a' });
        }
        finish(await act('dr_services', { p_services: out }), 'حُفظت القائمة');
      });
      const count = () => dlg.querySelectorAll('details.g').forEach((g) => { const n = g.querySelectorAll('[data-on]:checked').length; $('[data-c]', g).textContent = n ? `(${n})` : ''; });
      const f = $('form', dlg);
      f.onchange = (e) => { if (e.target.dataset.on === undefined) return; $('.ex', e.target.closest('[data-n]')).hidden = !e.target.checked; count(); };
      const add = () => {
        const n = $('#nn').value.replace(/\s+/g, ' ').trim(); if (n.length < 2) { $('#nn').focus(); return; }
        const old = [...dlg.querySelectorAll('[data-n]')].find((x) => normalize(x.dataset.n) === normalize(n));
        if (old) { old.closest('details').open = true; $('[data-on]', old).checked = true; $('.ex', old).hidden = false; old.scrollIntoView({ block: 'center' }); } else $('#other').insertAdjacentHTML('beforeend', line({ n, p: null, m: 30, a: false, on: true }));
        $('#nn').value = ''; count();
      };
      f.onclick = (e) => { if (e.target.id === 'add') add(); };
      $('#nn').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
      count();
    },
    staff: () => {
      const line = (s) => `<div class="mate" data-i="${s.i || ''}"><div class="bar" style="margin:0"><label style="flex:1;margin:0">الاسم (اختياري)<input data-nm maxlength="40" value="${esc(s.n)}"></label><button class="b sm bad" type="button" data-rm style="align-self:flex-end">حذف</button></div>
        <details${s.o.length ? ' open' : ''}><summary class="mut">أيام غيابه</summary><div class="chips">${WEEK.map((k) => `<label><input type="checkbox" data-off value="${k}"${s.o.includes(k) ? ' checked' : ''}><span>${DAYS[k]}</span></label>`).join('')}</div></details></div>`;
      open(W.team, `<p class="mut" style="margin-bottom:8px">${W.teamHint}</p><div id="mates">${S.staff.map(line).join('')}</div><button class="b sm" type="button" id="more-mate" style="margin:12px 0">إضافة ${W.seat === 'المكان' ? 'مكان' : W.seat === 'العيادة' ? 'عيادة' : 'شخص'}</button>
        <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async () => {
        finish(await act('dr_staff', { p_staff: [...dlg.querySelectorAll('.mate')].map((r) => ({ ...(r.dataset.i ? { i: Number(r.dataset.i) } : {}), n: $('[data-nm]', r).value, o: [...r.querySelectorAll('[data-off]:checked')].map((x) => Number(x.value)) })) }), 'حُفظ');
      });
      const upd = () => { const n = dlg.querySelectorAll('.mate').length; $('#more-mate').hidden = n >= 8; dlg.querySelectorAll('[data-rm]').forEach((x) => { x.hidden = n < 2; }); };
      $('form', dlg).onclick = (e) => {
        if (e.target.id === 'more-mate') { $('#mates').insertAdjacentHTML('beforeend', line({ n: '', o: [] })); upd(); $('#mates').lastElementChild.querySelector('input').focus(); }
        if (e.target.dataset.rm !== undefined) { e.target.closest('.mate').remove(); upd(); }
      };
      upd();
    },
    own: (at) => {
      const d = S.days.find((x) => x.d === day); const free = freeAt(S.staff, busyOf(day), day, at, 1); const end = d.h.find(([a, b]) => a <= at && at < b)[1];
      const len = [...new Set([S.slot, 15, 30, 45, 60, 90, 120, 180, 240, end - at])].filter((n) => n <= end - at).sort((a, b) => a - b);
      open(`إغلاق الساعة ${time(at)}`, `<p>${esc(longDay(day))}. لن يحجزه أحد من الموقع.</p>${S.staff.length > 1 ? `<label>عند من؟<select name="who">${free.map((s) => `<option value="${s.i}">${esc(seatName(S.staff, s.i, W))}</option>`).join('')}<option value="">${W.place} كله</option></select></label>` : ''}
        <label>المدة<select name="m">${len.map((n) => `<option value="${n}"${n === S.slot ? ' selected' : ''}>${n === end - at ? `حتى ${time(end)}` : mins(n)}</option>`).join('')}</select></label><div class="acts"><button class="b main">إغلاق</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
        finish(await act('dr_own', { p_day: day, p_at: at, p_mins: Number(f.m.value), p_who: f.who && f.who.value ? Number(f.who.value) : null }), 'أُغلق الوقت');
      });
    },
    clear: async (b) => { const k = b.dataset.k; if (await ask('حذف الدوام', `لا مواعيد جديدة يوم ${DAYS[k]} كل أسبوع. الحجوزات الموجودة تبقى.`, 'حذف', true)) { const h = { ...S.hours }; delete h[k]; run('dr_hours', { p_hours: h }, 'حُذف'); } },
    set: () => open('الإعدادات', `<label>تُعرض الأوقات كل<select name="slot">${[10, 15, 20, 30, 45, 60].map((n) => `<option value="${n}"${n === S.slot ? ' selected' : ''}>${mins(n)}</option>`).join('')}</select></label>
      <label>يحجز الناس حتى<select name="ahead">${[3, 7, 14, 30, 60, 90].map((n) => `<option value="${n}"${n === S.ahead ? ' selected' : ''}>${{ 3: '3 أيام', 7: 'أسبوع', 14: 'أسبوعين', 30: 'شهر', 60: 'شهرين', 90: '3 أشهر' }[n]}</option>`).join('')}</select></label>
      <label>جوال واتساب ${W.place} (تصله الحجوزات ويراه الناس)<input name="phone" type="tel" dir="ltr" maxlength="20" value="${esc(S.phone)}"></label>
      <label>ملاحظة لمن يحجز (اختياري)<input name="note" maxlength="160" placeholder="${W.note}" value="${esc(S.note)}"></label>
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="away"${S.away ? ' checked' : ''}><span>${W.awayMine}</span></label>
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="paused"${S.paused ? ' checked' : ''}><span>إيقاف الحجز مؤقتاً<small>يختفي الزر من بطاقتك حتى تعيده</small></span></label>
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const p_phone = normalizePhone(f.phone.value);
      if (!isMobile(p_phone)) { formErr(ERR.mobile); return; }
      finish(await act('dr_set', { p_phone, p_slot: Number(f.slot.value), p_away: f.away.checked, p_ahead: Number(f.ahead.value), p_note: f.note.value, p_paused: f.paused.checked }), 'حُفظت الإعدادات');
    }),
    dayoff: async () => { if (await ask('عطلة', `لا مواعيد جديدة يوم ${esc(longDay(day))}.${warnBooked()}`, 'عطلة')) run('dr_day', { p_day: day, p_hours: [] }, 'صار هذا اليوم عطلة'); },
    dayback: () => run('dr_day', { p_day: day }, 'عاد الدوام المعتاد'),
    dayhours: () => { const d = S.days.find((x) => x.d === day); const [a, b] = d.h[0] || [600, 840]; open('دوام خاص', `<p>${esc(longDay(day))} فقط، بدل الدوام المعتاد.${warnBooked()}</p>${timeFields(a, b)}<div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      finish(await act('dr_day', { p_day: day, p_hours: [[fromInput(f.a.value), fromInput(f.b.value, true)]] }), 'حُفظ دوام هذا اليوم');
    }); },
    ok: (b) => run('dr_decide', { p_id: Number(b.closest('[data-b]').dataset.b), p_ok: true }, 'تأكد الموعد. يراه صاحبه في صفحته'),
    no: async (el) => {
      const b = S.bookings.find((x) => x.id === Number(el.closest('[data-b]').dataset.b));
      if (b.st === 'own' || await ask('إلغاء الحجز', `الحجز رقم ${b.no}، الساعة ${time(b.at)}. يصير الوقت متاحاً لغيره، ويرى صاحبه الإلغاء إن فتح صفحته. أخبره على واتساب أيضاً.`, 'إلغاء الحجز', true)) run('dr_decide', { p_id: b.id, p_ok: false }, b.st === 'own' ? 'صار الوقت متاحاً' : 'أُلغي الحجز');
    },
    send: () => { if (!S.ready) { say(ERR.empty); ACT.add(); return; } run('dr_send', {}, 'وصل طلبك إلى الإدارة'); },
    link: () => copy(`${location.origin}/dorak/#${S.key}`, 'نُسخ رابط صفحتك'),
    keep: () => copy(deskUrl(tok), 'نُسخ رابط لوحتك. احفظه ولا ترسله لأحد'),
    kept: () => { store.set(KEPT, 1); draw(); },
    all: () => { stop(); home(); },
    rotate: async () => { if (await ask('تغيير رابط لوحتك', 'استعمله إن وصل رابط لوحتك إلى غيرك. القديم يتوقف على كل الأجهزة، ورابط الحجز عندك يبقى يعمل.', 'تغيير')) { store.del(KEPT); run('dr_rotate', {}, 'تغيّر الرابط. انسخ الجديد واحفظه'); } },
    del: async () => {
      if (!(await ask('حذف الصفحة من بطاقتي', 'تُحذف خدماتك ودوامك وكل الحجوزات نهائياً، ويختفي الزر. بطاقتك في الدليل تبقى كما هي.', 'حذف نهائي', true))) return;
      const er = await act('dr_delete'); if (er) { say(er); return; }
      stop(); setDesk(S.card); store.del(KEPT); home(); say('حُذفت الصفحة من بطاقتك');
    },
  };
  box.onclick = (e) => {
    if (!live) return;
    const d = e.target.closest('[data-d]'); if (d) { day = d.dataset.d; draw(); return; }
    const t = e.target.closest('[data-own]');
    if (t) { ACT.own(Number(t.dataset.own)); return; }
    const b = e.target.closest('[data-do]'); if (b) { e.preventDefault(); ACT[b.dataset.do](b); }
  };
  if (S) { W = W_OF(S.kind); setDesk(S.card, tok); draw(); return; }
  loading();
  act('dr_me').then((er) => { if (er && live) failBox('تعذّر فتح لوحتك', er, () => { stop(); desk(tok); }); });
}

// ─────────────── البداية ───────────────

/** لوحات هذا الجهاز وحجوزاته */
async function home() {
  history.replaceState(null, '', location.pathname);
  const ds = Object.entries(desks());
  if (ds.length === 1 && !myList().length) { desk(ds[0][1]); return; }
  let live = true; let mine = myList(); stop = () => { live = false; };
  document.title = 'دورك';
  const draw = () => {
    box.innerHTML = `<div class="head"><h1>${ds.length ? 'الحجوزات' : 'حجوزاتي'}</h1></div>${ds.map(([c, t]) => `<div class="card bar"><h2 data-n="${esc(c)}">لوحتي</h2><a class="b main" href="#a=${esc(t)}">افتح</a></div>`).join('')}${mine.map(mineHtml).join('')}
      ${ds.length || mine.length ? '' : '<div class="card stack"><p>لا حجوزات محفوظة على هذا الجهاز.</p><p class="mut">للحجز افتح بطاقة المحل في الدليل واضغط الزر الذي تحتها. وإن كنت صاحب العمل فافتح بطاقتك واضغط «استقبل الحجوزات من بطاقتك»، أو افتح رابط لوحتك الذي حفظته.</p><a class="b main full" href="/">دليل حماة</a></div>'}`;
  };
  draw();
  box.onclick = (e) => mineClick(e, () => { mine = myList(); if (live) draw(); });
  ds.forEach(([c, t]) => call('dr_me', { p_token: t }).then((r) => { const n = live && box.querySelector(`[data-n="${c}"]`); if (r.ok && n) n.textContent = r.name; else if (r.error === 'not_found') setDesk(c); }));
  if (mine.length) { mine = await freshMine(); if (live) draw(); }
}

/** من بطاقة الدليل: n رقم البطاقة (بموافقة الإدارة)، أو c رمز صاحب الرقم */
function enter({ card, owner }) {
  let live = true; stop = () => { live = false; };
  const fn = owner ? 'dr_card' : 'dr_ask';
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
  const first = async () => { loading(); const r = await go(false); if (r) failBox('دورك', errText(r.error), r.error && !['rate', 'off'].includes(r.error) ? null : first); };
  const form = (r) => {
    box.innerHTML = r.mode === 'take' ? `<form class="card stack"><h1>لوحتك مفتوحة على جهاز آخر</h1><p>لبطاقة «${esc(r.name)}» لوحة حجوزات. فتحها هنا يوقفها على الجهاز الآخر، ويبقى الدوام والحجوزات كما هي.</p><p class="err" role="alert"></p><button class="b main full">افتحها هنا</button></form>`
      : `<form class="card stack"><h1>استقبل الحجوزات من بطاقتك</h1><p>لبطاقة «${esc(r.name)}» في دليل حماة:</p><p>1. تختار خدماتك ومدة كل منها، وتكتب دوامك مرة واحدة.<br>2. يختار الزبون الخدمة ووقتاً يتسع لها.<br>3. تصلك رسالته على واتساب باسمه وطلبه ورقم حجزه.</p>
        <label>جوال واتساب العمل<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(r.phone || '')}"></label>${owner ? '' : '<p class="mut">يظهر الزر على البطاقة بعد موافقة إدارة الدليل.</p>'}<p class="err" role="alert"></p><button class="b main full">ابدأ</button></form>`;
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
