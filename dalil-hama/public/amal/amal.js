// «وظائف وأعمال» (migration 0093): برنامج مستقل، قواعد فصله في docs/PROGRAMS.md. لا يستورد من الدليل إلا core.js.
//   /amal/#need مطلوب عامل أو موظف، /amal/#seek أبحث عن عمل، و#new=need أو seek إعلان جديد.
import { rpc, esc, toLatinDigits, store, telHref, isMobile, normalizePhone, waHref, formatPhone, normalize } from '/assets/js/core.js';

const $ = (s, r = document) => r.querySelector(s);
const box = $('#box');
const dlg = $('#dlg');
const ADS = 'dh:amal-ads';   // {رقم الإعلان: رمزه} على جهاز صاحبه
const ME = 'dh:amal-me';
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً.',
  off: 'القسم متوقف حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09.',
  area: 'اختر الحي أو القرية من القائمة.',
  adult: 'لا يُنشر إعلان لمن هم دون 18.',
  banned: 'هذا الرقم موقوف عن الإعلان. راسل إدارة الدليل.',
  many: 'لهذا الرقم 3 إعلانات قائمة. احذف واحداً أولاً.',
  closed: 'القسم ممتلئ الآن. حاول لاحقاً.',
  bad: 'تحقق من المعلومات المكتوبة.',
  not_found: 'لم يعد موجوداً.',
};
const errText = (e) => ERR[e] || 'تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.';
const call = (fn, args = {}) => rpc(fn, args).catch(() => ({ ok: false }));

const KIND = { need: '🔍 مطلوب: إصلاح/عامل/موظف', seek: '🧰 معروض: صنعة/خبرة/ورشة' };
const JOB = { job: 'وظيفة ثابتة', day: 'شغل يومي أو مهمة' };
const STATE = { wait: 'ينتظر موافقة الإدارة', live: 'منشور', done: 'تم', hidden: 'مخفي للمراجعة' };
let data = null;
let turn = 0;   // رقم آخر شاشة طُلبت: ما يصل متأخراً على شبكة بطيئة لا يكتب فوق ما فُتح بعده (استمارة يملؤها الزائر)
let here = null; let spots = null;   // «الأقرب إليّ»: موقع الزائر يبقى على جهازه، والمسافة إلى مركز حي الإعلان
const dist = (a) => {
  const s = spots && spots[a.area]; if (!here || !s) return 1e9;
  return Math.hypot((s[1] - here.lng) * Math.cos(here.lat * Math.PI / 180), s[0] - here.lat);
};
function nearMe(b) {
  if (!navigator.geolocation) { say('المتصفح لا يدعم تحديد الموقع'); return; }
  b.disabled = true;
  navigator.geolocation.getCurrentPosition(async (p) => {
    if (!spots) { const r = await call('am_spots'); if (r.ok) spots = r.spots; }
    b.disabled = false;
    if (!spots) { say('تعذّر الترتيب، حاول لاحقاً'); return; }
    here = { lat: p.coords.latitude, lng: p.coords.longitude };
    b.textContent = '📍 مرتبة من الأقرب إليك'; b.classList.add('main'); drawList();
  }, () => { b.disabled = false; say('تعذّر تحديد الموقع'); }, { timeout: 15000, maximumAge: 600000 });
}
let want = { kind: 'need', job: '', area: '', q: '' };
// التصفية مطوية تحت زرها حتى تظهر الإعلانات مباشرة؛ العدد على الزر يذكّر بتصفية مفعّلة
let filt = false;
const filtText = () => { const n = [want.job, want.area, want.q].filter(Boolean).length; return `⚙️ تصفية وبحث${n ? ` (${n})` : ''}`; };

const say = (t) => { const n = $('#say'); n.textContent = t; n.classList.add('on'); setTimeout(() => n.classList.remove('on'), 2600); };
function ask(title, body, ok, fn) {
  dlg.innerHTML = `<h2>${title}</h2><p style="margin:8px 0">${body}</p><div class="acts"><button class="b main" type="button" data-y>${ok}</button><button class="b" type="button" data-x>تراجع</button></div>`;
  $('[data-x]', dlg).onclick = () => dlg.close();
  $('[data-y]', dlg).onclick = () => { dlg.close(); fn(); };
  dlg.showModal();
}
const head = (title, back = true) => `<div class="head"><h1>${title}</h1><a class="b sm" href="${back ? `#${want.kind}` : '/'}">${back ? 'رجوع' : 'دليل حماة'}</a></div>`;
const areas = (sel, first) => `<option value="">${first}</option>${[['حماة المدينة', 0], ...data.areas.map((a) => [a.n, a.r])].map(([n, r]) => `<option${n === sel ? ' selected' : ''} value="${esc(n)}">${esc(n)}${r ? ' (ريف)' : ''}</option>`).join('')}`;
const chips = (name, list, sel) => `<div class="chips">${list.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}"${v === sel ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>`;

function card(a, mine) {
  const over = a.status === 'live' && a.until < new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Damascus' });
  const until = mine ? `<p class="mut">${over ? 'انتهت مدته. جدّده ليظهر' : STATE[a.status]}${a.status === 'live' && !over ? `، حتى ${a.until.slice(8)}/${a.until.slice(5, 7)}` : ''}</p>` : '';
  const acts = mine
    ? `${a.status === 'live' ? '<button class="b sm" type="button" data-do="done">تم، أخفِه</button>' : ''}${['live', 'done'].includes(a.status) ? '<button class="b sm" type="button" data-do="renew">جدّده 30 يوماً</button>' : ''}<button class="b sm bad" type="button" data-do="delete">احذف</button>`
    : `<a class="b main sm" href="${esc(telHref(a.phone))}">اتصال</a><a class="b wa sm" target="_blank" rel="noopener" href="${esc(waHref(a.phone, `السلام عليكم، رأيت إعلانك «${a.title}» في دليل حماة.`))}">واتساب</a><button class="b sm" type="button" data-do="report">إبلاغ</button>`;
  return `<div class="card" data-id="${a.id}"><span class="tag${a.kind === 'seek' ? ' want' : ''}">${mine ? KIND[a.kind] : JOB[a.job]}</span>
    <p class="way">${esc(a.title)}</p><p class="mut">${esc(a.area)}${a.name ? ` · ${esc(a.name)}` : ''} · <bdi dir="ltr">${esc(formatPhone(a.phone))}</bdi></p>
    ${a.note ? `<p>${esc(a.note)}</p>` : ''}${until}<div class="acts">${acts}</div></div>`;
}

let mine = [];
function drawList() {
  const q = normalize(want.q); const city = (n) => n === 'حماة المدينة' || data.areas.some((x) => !x.r && x.n === n);
  const list = data.ads.filter((a) => a.kind === want.kind && (!want.job || a.job === want.job) && (!want.area || a.area === want.area || (want.area === 'حماة المدينة' && city(a.area)))
    && (!q || normalize(`${a.title} ${a.note} ${a.area}`).includes(q)));
  if (here) list.sort((a, b) => dist(a) - dist(b));
  $('#list').innerHTML = list.length ? list.map((a) => card(a)).join('') : '<div class="card"><p class="mut">لا إعلانات هنا بعد.</p></div>';
}
const drawMine = () => { const n = $('#mine'); if (n) n.innerHTML = mine.length ? `<h2 style="margin:0 2px 8px">إعلاناتي</h2>${mine.map((a) => card(a, true)).join('')}` : ''; };
async function loadMine() {
  const all = store.get(ADS) || {};
  if (!Object.keys(all).length) { mine = []; return; }
  const r = await call('am_mine', { p_tokens: Object.values(all).slice(-20) });
  if (r.ok) mine = r.ads;
}

async function load() {
  const my = ++turn; const r = await call('am_view');
  if (my !== turn) return false;
  if (!r.ok) {
    box.innerHTML = `${head('وظائف وأعمال', false)}<div class="card"><p>${errText(r.error)}</p>${r.error === 'off' ? '' : '<div class="acts"><button class="b" type="button" id="again">حاول مجدداً</button></div>'}</div>`;
    const b = $('#again'); if (b) b.onclick = route;
    return false;
  }
  data = r;
  return true;
}

async function home() {
  if (!data) box.innerHTML = '<p class="mut">جارٍ التحميل…</p>';
  if (!(await load())) return;
  box.innerHTML = `${head('وظائف وأعمال', false)}
    <div class="two" style="margin-bottom:12px">${Object.entries(KIND).map(([k, t]) => `<a class="b${want.kind === k ? ' main' : ''}" href="#${k}" style="text-align:center;line-height:1.5;font-size:14px;padding-inline:8px">${t.replace(': ', ':<br>')}</a>`).join('')}</div>
    <div class="bar"><a class="b sm" href="#new=${want.kind}">➕ أضف إعلانك</a><button class="b sm" type="button" id="filt" aria-controls="find" aria-expanded="${filt}">${filtText()}</button></div>
    <div class="bar"><button class="b sm${here ? ' main' : ''}" type="button" id="near" style="grid-column:1/-1">${here ? '📍 مرتبة من الأقرب إليك' : '📍 الأقرب إليّ'}</button></div>
    <div class="note">لا تدفع مالاً مقابل وظيفة. الدليل يعرّف الطرفين فقط ولا يضمن أحداً.</div>
    <div id="mine"></div>
    <form class="card" id="find"${filt ? '' : ' hidden'}>${chips('job', [['', 'الكل'], ['job', JOB.job], ['day', JOB.day]], want.job)}
      <label>الحي أو القرية<select name="area">${areas(want.area, 'الكل')}</select></label>
      <label style="margin:0">بحث<input name="q" type="search" maxlength="40" placeholder="معلم دهان، محاسب…" value="${esc(want.q)}"></label></form>
    <div id="list"></div>`;
  const f = $('#find');
  $('#near').onclick = (e) => nearMe(e.currentTarget);
  $('#filt').onclick = (e) => { filt = !filt; f.hidden = !filt; e.currentTarget.setAttribute('aria-expanded', filt); };
  f.onsubmit = (e) => e.preventDefault();
  f.oninput = () => { want = { kind: want.kind, job: f.elements.job.value, area: f.elements.area.value, q: f.elements.q.value }; $('#filt').textContent = filtText(); drawList(); };
  drawList(); drawMine();
  await loadMine(); drawMine();
}

async function form(kind) {
  turn += 1;
  if (!data && !(await load())) return;
  const m = store.get(ME) || {}; const need = kind === 'need';
  box.innerHTML = `${head(KIND[kind])}<form class="card" id="ad">
    ${chips('job', Object.entries(JOB), 'job')}
    <label>${need ? 'من تطلب؟' : 'ما العمل الذي تبحث عنه؟'}<input name="title" minlength="2" maxlength="60" required placeholder="${need ? 'بائع، عامل تحميل، محاسبة…' : 'سائق، معلم دهان، محاسبة…'}"></label>
    <label>الحي أو القرية<select name="area" required>${areas('', 'اختر')}</select></label>
    <label>تفاصيل (اختياري)<input name="note" maxlength="200" placeholder="${need ? 'الخبرة المطلوبة، مكان العمل…' : 'خبرتك، ما تتقنه…'}"></label>
    <label>الاسم أو اسم المحل (اختياري)<input name="name" maxlength="40" value="${esc(m.name || '')}"></label>
    <label>رقم واتساب (يظهر في الإعلان)<input name="phone" type="tel" dir="ltr" maxlength="20" required autocomplete="tel" value="${esc(m.phone || '')}"></label>
    <label class="opt"><input type="checkbox" name="adult" required>عمري 18 سنة أو أكثر، وأوافق على نشر رقمي</label>
    <p class="mut" style="margin-bottom:12px">يظهر الإعلان بعد موافقة الإدارة، ويبقى 30 يوماً.</p>
    <p class="err" role="alert"></p><button class="b main full">أرسل</button></form>`;
  const f = $('#ad');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = $('.err', f); const b = $('.main', f); const phone = normalizePhone(toLatinDigits(f.elements.phone.value));
    err.textContent = '';
    if (!isMobile(phone)) { err.textContent = ERR.mobile; f.elements.phone.focus(); return; }
    const p = { kind, job: f.elements.job.value, title: f.elements.title.value, area: f.elements.area.value, note: f.elements.note.value, name: f.elements.name.value, phone, adult: true };
    store.set(ME, { phone, name: p.name });
    b.disabled = true;
    const r = await call('am_post', { p });
    b.disabled = false;
    if (!r.ok) { err.textContent = errText(r.error); return; }
    store.set(ADS, { ...(store.get(ADS) || {}), [r.id]: r.token });
    say('وصل إعلانك، يظهر بعد الموافقة');
    location.hash = kind;
  };
}

box.addEventListener('click', (e) => {
  const d = e.target.closest('[data-do]'); if (!d) return;
  const id = Number(d.closest('[data-id]').dataset.id); const what = d.dataset.do;
  if (what === 'report') { ask('إبلاغ عن الإعلان', 'أبلغ إن كان الإعلان احتيالاً أو مزعجاً أو ليس لصاحب الرقم.', 'أبلغ', async () => { const r = await call('am_report', { p_id: id }); say(r.ok ? 'وصل بلاغك' : errText(r.error)); }); return; }
  const a = mine.find((x) => x.id === id); if (!a) return;
  const go = async () => { d.disabled = true; const r = await call('am_done', { p_token: a.token, p_act: what }); if (!r.ok && r.error !== 'not_found') { d.disabled = false; say(errText(r.error)); return; } mine = []; await home(); };
  if (what === 'delete') ask('حذف الإعلان', esc(a.title), 'احذف', go); else go();
});

function route() {
  if (dlg.open) dlg.close();
  const h = location.hash.slice(1);
  const n = /^new=(need|seek)$/.exec(h);
  if (n) { want.kind = n[1]; form(n[1]); return; }
  if (h === 'need' || h === 'seek') want.kind = h;
  home();
}
addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
route();
