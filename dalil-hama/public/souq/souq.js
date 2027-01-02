// «سوق حماة: معروض ومطلوب» (migration 0095): برنامج مستقل، قواعد فصله في docs/PROGRAMS.md. لا يستورد من الدليل إلا core.js.
//   /souq/#offer المعروض، /souq/#want المطلوب، #new=offer أو want إعلان جديد، و#ad=رقم إعلان واحد (رابط المشاركة).
import { rpc, request, esc, toLatinDigits, store, telHref, isMobile, normalizePhone, waHref, formatPhone, normalize } from '/assets/js/core.js';
import { shrink, showPics } from './pics.js?v=1';

const $ = (s, r = document) => r.querySelector(s);
const box = $('#box');
const dlg = $('#dlg');
const ADS = 'dh:souq-ads';   // {رقم الإعلان: رمزه} على جهاز صاحبه
const ME = 'dh:souq-me';
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً.',
  off: 'السوق متوقف حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09.',
  area: 'اختر الحي أو القرية من القائمة.',
  price: 'اكتب السعر أرقاماً بالليرة، أو اتركه فارغاً.',
  adult: 'لا يُنشر إعلان لمن هم دون 18.',
  banned: 'هذا الرقم موقوف عن الإعلان. راسل إدارة الدليل.',
  many: 'لهذا الرقم 5 إعلانات قائمة. احذف واحداً أولاً.',
  closed: 'السوق ممتلئ الآن. حاول لاحقاً.',
  bad: 'تحقق من المعلومات المكتوبة.',
  not_found: 'لم يعد موجوداً.',
};
const errText = (e) => ERR[e] || 'تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.';
const call = (fn, args = {}) => rpc(fn, args).catch(() => ({ ok: false }));
const whole = (s) => { const t = toLatinDigits(s).replace(/[\s٬\u200e\u200f]/g, ''); return /^\d{1,3}([.,،٫]\d{3})+$/.test(t) ? t.replace(/[.,،٫]/g, '') : t; };

const KIND = { offer: '🏷️ معروض', want: '🛒 مطلوب', lost: '🔍 مفقودات' };
const DEAL = {
  offer: { sale: 'للبيع', rent: 'للإيجار', free: 'مجاناً / تبرع', swap: 'للتبديل', loan: 'للإعارة' },
  want: { sale: 'للشراء', rent: 'للاستئجار', free: 'أحتاج تبرعاً', swap: 'للتبديل', loan: 'للاستعارة' },
  lost: { lost: 'مفقود', found: 'موجود' },
};
const CAT = { estate: 'عقارات', car: 'سيارات ودراجات', device: 'موبايلات وإلكترونيات', home: 'أثاث وأدوات منزلية', work: 'معدات محلات ومهن', medical: 'أدوات طبية', other: 'متفرقات' };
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
    if (!spots) { const r = await call('sq_spots'); if (r.ok) spots = r.spots; }
    b.disabled = false;
    if (!spots) { say('تعذّر الترتيب، حاول لاحقاً'); return; }
    here = { lat: p.coords.latitude, lng: p.coords.longitude };
    b.textContent = '📍 مرتبة من الأقرب إليك'; b.classList.add('main'); drawList();
  }, () => { b.disabled = false; say('تعذّر تحديد الموقع'); }, { timeout: 15000, maximumAge: 600000 });
}
let want = { kind: 'offer', deal: '', cat: '', area: '', q: '' };
// التصفية مطوية تحت زرها حتى تظهر الإعلانات مباشرة؛ العدد على الزر يذكّر بتصفية مفعّلة
let filt = false;
const filtText = () => { const n = [want.kind !== 'lost' && want.deal, want.cat, want.area, want.q].filter(Boolean).length; return `⚙️ تصفية وبحث${n ? ` (${n})` : ''}`; };

const say = (t) => { const n = $('#say'); n.textContent = t; n.classList.add('on'); setTimeout(() => n.classList.remove('on'), 2600); };
function ask(title, body, ok, fn) {
  dlg.innerHTML = `<h2>${title}</h2><p style="margin:8px 0">${body}</p><div class="acts"><button class="b main" type="button" data-y>${ok}</button><button class="b" type="button" data-x>تراجع</button></div>`;
  $('[data-x]', dlg).onclick = () => dlg.close();
  $('[data-y]', dlg).onclick = () => { dlg.close(); fn(); };
  dlg.showModal();
}
const head = (title, back = true) => `<div class="head"><h1>${title}</h1><a class="b sm" href="${back ? `#${want.kind}` : '/'}">${back ? 'رجوع' : 'دليل حماة'}</a></div>`;
const areas = (sel, first) => `<option value="">${first}</option>${[['حماة المدينة', 0], ...data.areas.map((a) => [a.n, a.r])].map(([n, r]) => `<option${n === sel ? ' selected' : ''} value="${esc(n)}">${esc(n)}${r ? ' (ريف)' : ''}</option>`).join('')}`;
const opts = (list, sel, first) => `<option value="">${first}</option>${Object.entries(list).map(([v, t]) => `<option value="${v}"${v === sel ? ' selected' : ''}>${t}</option>`).join('')}`;
const chips = (name, list, sel) => `<div class="chips">${list.map(([v, t]) => `<label><input type="radio" name="${name}" value="${v}"${v === sel ? ' checked' : ''}><span>${t}</span></label>`).join('')}</div>`;

function card(a, mine) {
  const over = a.status === 'live' && a.until < new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Damascus' });
  const until = mine ? `<p class="mut">${over ? 'انتهت مدته. جدّده ليظهر' : STATE[a.status]}${a.status === 'live' && !over ? `، حتى ${a.until.slice(8)}/${a.until.slice(5, 7)}` : ''}</p>` : '';
  const share = a.status === 'live' ? '<button class="b sm" type="button" data-do="share">مشاركة</button>' : '';
  const acts = mine
    ? `${share}${a.status === 'live' ? '<button class="b sm" type="button" data-do="done">تم، أخفِه</button>' : ''}${['live', 'done'].includes(a.status) ? '<button class="b sm" type="button" data-do="renew">جدّده 30 يوماً</button>' : ''}<button class="b sm bad" type="button" data-do="delete">احذف</button>`
    : `<a class="b main sm" href="${esc(telHref(a.phone))}">اتصال</a><a class="b wa sm" target="_blank" rel="noopener" href="${esc(waHref(a.phone, `السلام عليكم، رأيت إعلانك «${a.title}» في سوق حماة.`))}">واتساب</a>${share}<button class="b sm" type="button" data-do="report">إبلاغ</button>`;
  return `<div class="card" data-id="${a.id}"><span class="tag${a.kind === 'want' ? ' want' : ''}">${mine ? `${KIND[a.kind]} ` : ''}${DEAL[a.kind][a.deal]}</span>
    <p class="way">${esc(a.title)}</p>${a.price ? `<p class="price">${Number(a.price).toLocaleString('en-US')} ل.س</p>` : ''}
    <p class="mut">${CAT[a.cat]} · ${esc(a.area)}${a.name ? ` · ${esc(a.name)}` : ''} · <bdi dir="ltr">${esc(formatPhone(a.phone))}</bdi></p>
    ${a.note ? `<p>${esc(a.note)}</p>` : ''}${a.pics && a.pics.length && !mine ? `<button class="b sm" type="button" data-do="pics">📷 الصور (${a.pics.length})</button><div data-pics></div>` : ''}${until}<div class="acts">${acts}</div></div>`;
}
const LOST = '<div class="note">من وجد غرضاً فليتأكد من صاحبه بعلامة فيه قبل تسليمه. لا تدفع شيئاً قبل استلام غرضك.</div>';
const SAFE = '<div class="note">لا تدفع عربوناً قبل المعاينة. الدليل يعرّف الطرفين فقط ولا يضمن أحداً.</div>';

let mine = [];
function drawList() {
  const q = normalize(want.q); const city = (n) => n === 'حماة المدينة' || data.areas.some((x) => !x.r && x.n === n);
  const list = data.ads.filter((a) => !data.inOffers.has(a.id) && a.kind === want.kind && (!want.deal || a.deal === want.deal) && (!want.cat || a.cat === want.cat)
    && (!want.area || a.area === want.area || (want.area === 'حماة المدينة' && city(a.area))) && (!q || normalize(`${a.title} ${a.note} ${a.area}`).includes(q)));
  if (here) list.sort((a, b) => dist(a) - dist(b));
  $('#list').innerHTML = list.length ? list.map((a) => card(a)).join('') : '<div class="card"><p class="mut">لا إعلانات هنا بعد.</p></div>';
}
const drawMine = () => { const n = $('#mine'); if (n) n.innerHTML = mine.length ? `<h2 style="margin:0 2px 8px">إعلاناتي</h2>${mine.map((a) => card(a, true)).join('')}` : ''; };
async function loadMine() {
  const all = store.get(ADS) || {};
  if (!Object.keys(all).length) { mine = []; return; }
  const r = await call('sq_mine', { p_tokens: Object.values(all).slice(-20) });
  if (r.ok) mine = r.ads;
}

async function load() {
  const my = ++turn;
  // إعلان المحل المعروض في «🔥 عروض» لا يتكرر في قائمة السوق (كل إعلان في بوابة واحدة)؛ رابطه المشارك يبقى يعمل
  const [r, off] = await Promise.all([call('sq_view'), request('/rest/v1/settings?key=eq.offers&select=value').catch(() => [])]);
  if (my !== turn) return false;
  if (!r.ok) {
    box.innerHTML = `${head('سوق حماة', false)}<div class="card"><p>${errText(r.error)}</p>${r.error === 'off' ? '' : '<div class="acts"><button class="b" type="button" id="again">حاول مجدداً</button></div>'}</div>`;
    const b = $('#again'); if (b) b.onclick = route;
    return false;
  }
  data = { ...r, inOffers: new Set((((off[0] || {}).value || {}).items || []).filter((o) => !o.b).map((o) => o.s || o.a)) };
  return true;
}

async function home() {
  if (!data) box.innerHTML = '<p class="mut">جارٍ التحميل…</p>';
  if (!(await load())) return;
  // المفقودات داخل «مطلوب» والموجودات داخل «معروض»، لكل منهما زره (طلب مجيد 31/12)
  const top = want.kind === 'lost' ? (want.deal === 'found' ? 'offer' : 'want') : want.kind;
  const [sub, subText] = top === 'offer' ? ['found', '🎁 الموجودات (وجدت شيئاً)'] : ['lost', '🔍 المفقودات (أضعت شيئاً)'];
  const subOn = want.kind === 'lost';
  const short = { found: '🎁 الموجودات', lost: '🔍 المفقودات' }[sub];
  box.innerHTML = `${head('سوق حماة', false)}
    <div class="two" style="margin-bottom:8px">${['offer', 'want'].map((k) => `<a class="b${top === k ? ' main' : ''}" href="#${k}">${KIND[k]}</a>`).join('')}</div>
    <div class="bar three"><a class="b sm lostb" href="#${subOn ? top : sub}">${subOn ? '↩ رجوع' : short}</a><a class="b sm" href="#new=${want.kind}">➕ أضف إعلانك</a><a class="b sm" href="#dir">📒 المكاتب والمعارض</a></div>
    <div class="bar"><button class="b sm" type="button" id="filt" aria-controls="find" aria-expanded="${filt}">${filtText()}</button><button class="b sm${here ? ' main' : ''}" type="button" id="near">${here ? '📍 مرتبة من الأقرب إليك' : '📍 الأقرب إليّ'}</button></div>
    <form class="card" id="find"${filt ? '' : ' hidden'}>${want.kind === 'lost' ? `<input type="hidden" name="deal" value="${esc(want.deal)}">` : chips('deal', [['', 'الكل'], ...Object.entries(DEAL[want.kind])], want.deal)}
      <label>القسم<select name="cat">${opts(CAT, want.cat, 'الكل')}</select></label>
      <label>الحي أو القرية<select name="area">${areas(want.area, 'الكل')}</select></label>
      <label style="margin:0">بحث<input name="q" type="search" maxlength="40" placeholder="براد، بيت، دراجة…" value="${esc(want.q)}"></label></form>
    ${want.kind === 'lost' ? LOST : SAFE}<div id="mine"></div>
    <div id="list"></div>`;
  const f = $('#find');
  $('#near').onclick = (e) => nearMe(e.currentTarget);
  $('#filt').onclick = (e) => { filt = !filt; f.hidden = !filt; e.currentTarget.setAttribute('aria-expanded', filt); };
  f.onsubmit = (e) => e.preventDefault();
  f.oninput = () => { want = { kind: want.kind, deal: f.elements.deal.value, cat: f.elements.cat.value, area: f.elements.area.value, q: f.elements.q.value }; $('#filt').textContent = filtText(); drawList(); };
  drawList(); drawMine();
  await loadMine(); drawMine();
}

// رابط المشاركة: إعلان واحد، وتحته الدخول إلى السوق
async function one(id) {
  box.innerHTML = '<p class="mut">جارٍ التحميل…</p>';
  if (!(await load())) return;
  const a = data.ads.find((x) => x.id === id);
  if (a) want.kind = a.kind;
  box.innerHTML = `${head('سوق حماة', false)}${a ? `${a.kind === 'lost' ? LOST : SAFE}<div id="list">${card(a)}</div>` : '<div class="card"><p>انتهى هذا الإعلان أو أُخفي.</p></div>'}
    <a class="b main full" href="#${want.kind}">كل الإعلانات</a>`;
}

async function share(a) {
  const url = `${location.origin}/souq/#ad=${a.id}`;
  const text = `${DEAL[a.kind][a.deal]}: ${a.title} (${a.area})`;
  try {
    if (navigator.share) await navigator.share({ text, url });
    else { await navigator.clipboard.writeText(`${text}\n${url}`); say('نُسخ الرابط'); }
  } catch { /* أغلق الزائر نافذة المشاركة */ }
}

async function form(kind) {
  turn += 1;
  if (!data && !(await load())) return;
  const m = store.get(ME) || {}; const offer = kind === 'offer'; const lost = kind === 'lost';
  box.innerHTML = `${head(lost ? 'مفقود أو موجود' : offer ? 'إعلان معروض' : 'إعلان مطلوب')}<form class="card" id="ad">
    ${chips('deal', Object.entries(DEAL[kind]), Object.keys(DEAL[kind])[0])}
    <label${lost ? ' hidden' : ''}>القسم<select name="cat"${lost ? '' : ' required'}>${opts(CAT, lost ? 'other' : '', 'اختر')}</select></label>
    <label>${lost ? 'ما الغرض؟' : offer ? 'ماذا تعرض؟' : 'ماذا تطلب؟'}<input name="title" minlength="2" maxlength="60" required placeholder="${lost ? 'هوية، مفاتيح، طوق ذهب…' : 'براد، بيت غرفتين، كرسي متحرك…'}"></label>
    <label>الحي أو القرية<select name="area" required>${areas('', 'اختر')}</select></label>
    <label>تفاصيل (اختياري)<textarea name="note" maxlength="300" placeholder="${lost ? 'أين ومتى، وعلامة تعرفه بها…' : offer ? 'الحالة، القياس، المواصفات…' : 'المواصفات المطلوبة…'}"></textarea></label>
    <label id="price">السعر بالليرة (اختياري)<input name="price" inputmode="numeric" dir="ltr" maxlength="18"></label>
    <label>${kind === 'want' ? 'صورة (اختياري)' : 'صور (اختياري، حتى 3)'}<input name="pics" type="file" accept="image/*"${kind === 'want' ? '' : ' multiple'}></label>
    <label>الاسم (اختياري)<input name="name" maxlength="40" value="${esc(m.name || '')}"></label>
    <label>رقم واتساب (يظهر في الإعلان)<input name="phone" type="tel" dir="ltr" maxlength="20" required autocomplete="tel" value="${esc(m.phone || '')}"></label>
    <label class="opt"><input type="checkbox" name="adult" required>عمري 18 سنة أو أكثر، وأوافق على نشر رقمي</label>
    <p class="mut" style="margin-bottom:12px">يظهر بعد موافقة الإدارة ويبقى 30 يوماً. يُمنع السلاح والأدوية والعملات والآثار وطلب المال، وصور الأشخاص والوثائق.</p>
    <p class="err" role="alert"></p><button class="b main full">أرسل</button></form>`;
  const f = $('#ad');
  const priced = () => ['sale', 'rent'].includes(f.elements.deal.value);
  f.oninput = () => { $('#price').hidden = !priced(); };
  f.oninput();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = $('.err', f); const b = $('.main', f); const phone = normalizePhone(toLatinDigits(f.elements.phone.value));
    err.textContent = '';
    const price = priced() ? whole(f.elements.price.value) : '';
    if (price && !/^[1-9]\d{0,11}$/.test(price)) { err.textContent = ERR.price; f.elements.price.focus(); return; }
    if (!isMobile(phone)) { err.textContent = ERR.mobile; f.elements.phone.focus(); return; }
    const p = { kind, deal: f.elements.deal.value, cat: f.elements.cat.value, title: f.elements.title.value, area: f.elements.area.value,
      note: f.elements.note.value, price, name: f.elements.name.value, phone, adult: true };
    store.set(ME, { phone, name: p.name });
    b.disabled = true;
    const r = await call('sq_post', { p });
    b.disabled = false;
    if (!r.ok) { err.textContent = errText(r.error); return; }
    store.set(ADS, { ...(store.get(ADS) || {}), [r.id]: r.token });
    let lostPics = 0; let n = 0;
    b.disabled = true;
    for (const file of [...f.elements.pics.files].slice(0, kind === 'want' ? 1 : 3)) {
      const pic = await shrink(file);
      if (pic && (await call('sq_pic_put', { p: { token: r.token, n, pic } })).ok) n += 1; else lostPics += 1;
    }
    say(lostPics ? 'وصل إعلانك، وتعذّر رفع بعض الصور' : 'وصل إعلانك، يظهر بعد الموافقة');
    location.hash = kind;
  };
}

box.addEventListener('click', (e) => {
  const d = e.target.closest('[data-do]'); if (!d) return;
  const id = Number(d.closest('[data-id]').dataset.id); const what = d.dataset.do;
  if (what === 'pics') {
    const x = data.ads.find((y) => y.id === id); if (!x) return;
    d.disabled = true;
    showPics(d.nextElementSibling, x.pics, (n) => call('sq_pic', { p_id: id, p_n: n }));
    return;
  }
  if (what === 'report') { ask('إبلاغ عن الإعلان', 'أبلغ إن كان الإعلان احتيالاً أو ممنوعاً أو ليس لصاحب الرقم.', 'أبلغ', async () => { const r = await call('sq_report', { p_id: id }); say(r.ok ? 'وصل بلاغك' : errText(r.error)); }); return; }
  if (what === 'share') { const x = data.ads.find((y) => y.id === id) || mine.find((y) => y.id === id); if (x) share(x); return; }
  const a = mine.find((x) => x.id === id); if (!a) return;
  const go = async () => { d.disabled = true; const r = await call('sq_done', { p_token: a.token, p_act: what }); if (!r.ok && r.error !== 'not_found') { d.disabled = false; say(errText(r.error)); return; } mine = []; await home(); };
  if (what === 'delete') ask('حذف الإعلان', esc(a.title), 'احذف', go); else go();
});

function route() {
  if (dlg.open) dlg.close();
  const h = location.hash.slice(1);
  if (h === 'dir') { turn += 1; import('./places.js?v=2').then((x) => x.show(box)).catch(() => { box.innerHTML = `${head('سوق حماة', false)}<div class="card"><p>${errText('')}</p></div>`; }); return; }
  const n = /^new=(offer|want|lost)$/.exec(h);
  if (n) { want.kind = n[1]; form(n[1]); return; }
  const s = /^ad=(\d+)$/.exec(h);
  if (s) { one(Number(s[1])); return; }
  if (h === 'found') want = { ...want, kind: 'lost', deal: 'found' };
  else if (h === 'lost') want = { ...want, kind: 'lost', deal: 'lost' };
  else if (KIND[h] && h !== want.kind) want = { ...want, kind: h, deal: '' };
  home();
}
addEventListener('hashchange', () => { route(); scrollTo(0, 0); });
route();
