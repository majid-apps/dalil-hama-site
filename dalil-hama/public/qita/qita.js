// «اطلب قطعة» (v1.42.0، migration 0048): برنامج مستقل لقطع السيارات والدراجات ولمشتري الخردة، قواعد فصله في docs/PROGRAMS.md.
//   /qita/#رمز       الزبون: يكتب سيارته والقطعة (أو ما يبيعه) ويرسلها على واتساب
//   /qita/#r=…       صاحب المحل: صفحة جواب سريعة من رابط داخل رسالة الزبون. ما بعد # لا يصل إلى أي خادم
//   /qita/           لوحة المحل المحفوظة على هذا الجهاز، أو طلبات الزبون
//   /qita/#n=رقم     «استقبل الطلبات» من بطاقة: لا يظهر شيء قبل موافقة الإدارة
//   /qita/#c=رمز     صاحب البطاقة برابط صاحب الرقم من الإدارة: بلا موافقة ثانية
//   /qita/#a=رمز     فتح اللوحة على جهاز آخر
// السيارة والقطع والاسم والرقم والعنوان والجواب لا تصل إلى الخادم: على جهاز الزبون وفي واتساب فقط. لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, telHref, isMobile, normalizePhone, waHref, timeAgo } from '/assets/js/core.js';
import { KINDS, YEARS } from './catalog.js?v=2';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const box = $('#box');
const dlg = $('#dlg');
const DESKS = 'dh:qita';          // {رقم البطاقة: رمز اللوحة} على جهاز صاحب المحل
const CARDS = 'dh:qita-cards';    // أرقام بطاقاته: يظهر له فيها زر لوحته في الدليل (app.js)
const KEPT = 'dh:qita-kept';
const MY = 'dh:qita-my';          // طلبات الزبون على جهازه
const ME = 'dh:qita-me';
const CARS = 'dh:qita-cars';      // سياراته ودراجاته: لا يكتبها كل مرة
const DRAFT = 'dh:qita-draft';    // ما كتبه ولم يرسله، أو ما نقله إلى محل آخر
const MAX = 10;
const WANT = ['جديد أو مستعمل', 'جديد فقط', 'مستعمل فقط'];
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً، أو اتصل بالمحل.',
  not_found: 'هذا الرابط لم يعد يعمل.',
  off: 'هذه الخدمة متوقفة حالياً. حاول لاحقاً أو اتصل بالمحل.',
  gone: 'لا تستقبل هذه البطاقة الطلبات.',
  closed: 'اكتمل عدد المحلات المسموح حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09. تصل إليه الطلبات على واتساب.',
  has_desk: 'لهذه البطاقة لوحة من جهاز آخر. إن كنت صاحبها فاطلب من إدارة الدليل رابطك الخاص.',
  not_yet: 'لم يبدأ هذا المحل استقبال الطلبات بعد.',
  paused: 'أوقف المحل استقبال الطلبات مؤقتاً. اتصل به أو اسأل محلاً آخر.',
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
/** جوال الزبون: ما يبدأ بـ09 عشرة أرقام تماماً، وغيره (أجنبي) بطوله */
const okPhone = (p) => (p.startsWith('09') ? isMobile(p) : /^\+?\d{9,15}$/.test(p));
const clean = (s, n = 80) => toLatinDigits(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const line = ([n, q, s]) => [q > 1 ? `${n} × ${q}` : n, s].filter(Boolean).join('، ');
const kindOf = (k) => (Object.hasOwn(KINDS, k) ? KINDS[k] : KINDS.car);
const carLine = (c) => [c.n, c.y, c.e ? `محرك ${c.e}` : ''].filter(Boolean).join('، ');
const opts = (list, v, none) => `<option value="">${none}</option>${list.map((x) => `<option${String(x) === String(v ?? '') ? ' selected' : ''}>${esc(x)}</option>`).join('')}`;
const money = (n) => `${fmtNum(n)} ل.س`;
/** يفتح واتساب من ضغطة المستخدم نفسها؛ وإن منع المتصفح النافذة ففي الصفحة نفسها */
const goWa = (phone, text) => { const u = waHref(phone, text); const w = window.open(u, '_blank'); if (w) w.opener = null; else location.href = u; };

// ─────────────── رابط الجواب: الطلب مضغوطاً في العنوان بعد # ───────────────

const pack = (o) => { let s = ''; new TextEncoder().encode(JSON.stringify(o)).forEach((b) => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
/** ما في الرابط كتبه غيرنا: يُقبل بشكله فقط، ويُهرَّب عند العرض */
function unpack(t) {
  try {
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    const [kind, name, phone, car, vin, items, want, pic, shop, home] = o;
    if (!Object.hasOwn(KINDS, kind) || !/^\+?\d{9,15}$/.test(phone) || !Array.isArray(items)) return null;
    return { kind, name: clean(name, 60), phone, car: clean(car, 120), vin: clean(vin, 20), want: WANT[want] || '', pic: !!pic, shop: clean(shop, 120), home: !!home,
      items: items.slice(0, MAX).map(([n, q, s]) => [clean(n), Math.min(99, Math.max(1, Math.trunc(Number(q)) || 1)), clean(s, 20)]).filter(([n]) => n) };
  } catch { return null; }
}

// ─────────────── الزبون ───────────────

const myList = () => (Array.isArray(store.get(MY)) ? store.get(MY) : []);
const sig = (b) => JSON.stringify([b.kind, b.car ? carLine(b.car) : '', b.items]);
const mineHtml = (b) => { const K = kindOf(b.kind); return `<div class="card" data-id="${b.id}"><h2>${esc(b.shop)}</h2><p class="mut">أُرسل ${esc(timeAgo(new Date(b.id).toISOString()))}. الجواب يصلك على واتساب.</p>
  <ul class="list">${b.car ? `<li><b>${esc(carLine(b.car))}</b></li>` : ''}${b.items.map((x) => `<li>${esc(line(x))}</li>`).join('')}</ul>${b.pic ? '<p class="mut" style="margin-top:8px">أرسل الصورة في المحادثة نفسها.</p>' : ''}
  <div class="acts" style="margin-top:12px"><button class="b main" type="button" data-m="other">${K.other}</button><button class="b" type="button" data-m="again">عدّله وأرسله ثانية</button><a class="b wa" target="_blank" rel="noopener" href="${esc(waHref(b.to, ''))}">واتساب المحل</a><button class="b" type="button" data-m="hide">إخفاء</button></div></div>`; };
/** أزرار بطاقة الطلب. after(خبر): يعيد رسم الصفحة */
function mineClick(e, after) {
  const el = e.target.closest('[data-m]'); if (!el) return;
  const id = Number(el.closest('[data-id]').dataset.id); const b = myList().find((x) => x.id === id); if (!b) return;
  if (el.dataset.m === 'hide') { store.set(MY, myList().filter((x) => x.id !== id)); after(); return; }
  store.set(DRAFT, { kind: b.kind, car: b.car, items: b.items, want: b.want, pic: b.pic });
  if (el.dataset.m === 'other') others(b.key, b);
  else if (location.hash === `#${b.key}`) after('again'); else location.hash = b.key;
}
/** محلات أخرى من النوع نفسه؛ ما كتبه الزبون ينتقل معه. الأول من ذكر سيارته في بطاقته أو اسمه، والأخير من سُئل عن الطلب نفسه */
async function others(key, b = null) {
  const r = await call('qt_near', { p_key: key });
  if (!r.ok) { say(errText(r.error)); return; }
  const asked = new Set(b ? myList().filter((x) => sig(x) === sig(b)).map((x) => x.key) : []);
  const words = b && b.car ? b.car.n.split(' ').filter((w) => w.length > 1 && !/^\d+$/.test(w)) : [];
  const rank = (x) => (asked.has(x.key) ? 2 : words.some((w) => `${x.brands} ${x.name}`.includes(w)) ? 0 : 1);
  const list = [...r.list].sort((x, y) => rank(x) - rank(y)); const cat = kindOf(b ? b.kind : 'car').cat;
  open(b ? kindOf(b.kind).other : 'محلات تستقبل الطلبات', `<p class="mut" style="margin-bottom:8px">${!list.length ? 'لا يوجد محل آخر يستقبل الطلبات من الدليل الآن. اتصل بالمحلات من القائمة.' : b ? 'ما كتبته ينتقل معك، ولا يُرسل حتى تضغط الإرسال.' : 'اختر المحل لتكتب له طلبك.'}</p>
    ${list.map((x) => `<a class="out" href="#${esc(x.key)}"><b>${esc(x.name)}</b><small>${esc([asked.has(x.key) ? 'أرسلت له هذا الطلب' : '', b ? '' : kindOf(x.kind).of, x.brands ? `${kindOf(x.kind).bl}: ${x.brands}` : '', x.address, x.deliver ? kindOf(x.kind).give : ''].filter(Boolean).join('، '))}</small></a>`).join('')}
    <div class="acts" style="margin-top:12px"><a class="b" href="/?c=${cat}">كل المحلات في الدليل</a><button class="b" type="button" data-x>رجوع</button></div>`, () => {});
}

function customer(key) {
  let live = true; let v = null; let K = KINDS.car; stop = () => { live = false; };
  const cars = () => (Array.isArray(store.get(CARS)) ? store.get(CARS) : []).filter((c) => c && c.k === v.kind && c.n);
  const rowHtml = ([n, q, s] = ['', 1, ''], i = 0) => `<div class="med"><label>${i ? K.more : K.item}<input name="n" list="dl-parts" maxlength="80" autocomplete="off" value="${esc(n)}"></label>
    <div class="two"><label>${K.side}<select name="s">${opts(K.sides, s, v.kind === 'scrap' ? 'اختر' : 'لا يهم')}</select></label><label>العدد<input name="q" inputmode="numeric" dir="ltr" maxlength="2" value="${q}"></label></div></div>`;
  const num = (el) => Math.min(99, Math.max(1, Number(toLatinDigits(el.value).replace(/\D/g, '')) || 1));
  const read = () => $$('.med', box).map((r) => [clean($('[name=n]', r).value), num($('[name=q]', r)), $('[name=s]', r).value]).filter(([n]) => n);
  const readCar = (f) => (K.veh ? { k: v.kind, n: clean(f.car.value, 50), y: f.year.value, e: clean(toLatinDigits(f.eng.value), 30), v: K.vin ? toLatinDigits(f.vin.value).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 17) : '' } : null);
  const draw = () => {
    const d0 = store.get(DRAFT) || {}; const d = d0.kind === v.kind ? d0 : {}; const me = store.get(ME) || {}; const items = Array.isArray(d.items) && d.items.length ? d.items : [['', 1, '']];
    const mine = myList().filter((b) => b.key === key).slice(0, 3); const saved = K.veh ? cars() : []; const c = d.car || saved[0] || {}; document.title = `${K.open}، ${v.name}`;
    box.innerHTML = `<div class="head"><div><h1>${esc(v.name)}</h1>${v.address ? `<p class="mut">${esc(v.address)}</p>` : ''}</div><a class="b sm" href="${telHref(v.phone)}">اتصال</a></div>
      ${mine.map(mineHtml).join('')}
      ${v.live ? '' : `<div class="note"><b>معاينة</b><p>${ERR.not_yet}</p></div>`}${v.brands || v.note ? `<div class="note">${[v.brands ? `<b>${K.bl}:</b> ${esc(v.brands)}` : '', esc(v.note)].filter(Boolean).join('<br>')}</div>` : ''}
      ${v.paused ? `<div class="card stack"><p>${ERR.paused}</p><button class="b main" type="button" id="other">${K.other}</button></div>` : `<form class="card" id="f">
        <datalist id="dl-makes">${K.makes.map((x) => `<option value="${esc(x)}">`).join('')}</datalist><datalist id="dl-parts">${K.parts.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
        ${K.veh ? `<h2 style="margin-bottom:12px">${K.veh}</h2>${saved.length > 1 ? `<div class="chips">${saved.map((x, i) => `<button class="b sm" type="button" data-car="${i}">${esc(carLine(x))}</button>`).join('')}</div>` : ''}
        <label>النوع والموديل<input name="car" list="dl-makes" maxlength="50" autocomplete="off" placeholder="${K.vph}" value="${esc(c.n || '')}"></label>
        <div class="two"><label>سنة الصنع<select name="year">${opts(YEARS, c.y, 'لا أعرف')}</select></label><label>${K.eng}<input name="eng" maxlength="30" autocomplete="off" placeholder="${K.eph}" value="${esc(c.e || '')}"></label></div>
        ${K.vin ? `<label>رقم الهيكل (اختياري)<input name="vin" dir="ltr" maxlength="24" autocomplete="off" autocapitalize="characters" value="${esc(c.v || '')}"><small class="mut" style="font-weight:400">يساعد على إيجاد القطعة المطابقة. تجده في أوراق السيارة</small></label>` : ''}` : ''}
        <h2 style="margin:${K.veh ? '6px' : '0'} 0 12px">${K.head}</h2><div id="meds">${items.map(rowHtml).join('')}</div><button class="b sm" type="button" id="more">${K.add}</button>
        ${K.want ? `<label style="margin-top:14px">أريدها<select name="want">${WANT.map((x, i) => `<option value="${i}"${i === d.want ? ' selected' : ''}>${x}</option>`).join('')}</select></label>` : ''}
        <label class="opt" style="margin-top:14px"><input type="checkbox" name="pic"${d.pic ? ' checked' : ''}><span>${K.pic}<small>ترسلها على واتساب بعد الطلب</small></span></label>
        ${K.deliver && v.deliver ? `<label class="opt" style="margin-top:12px"><input type="checkbox" name="home"><span>${K.deliver}<small>قد تكون لها أجرة. يؤكدها المحل</small></span></label>` : ''}
        <label id="ad" style="margin-top:12px"${K.veh ? ' hidden' : ''}>العنوان<input name="addr" maxlength="160" placeholder="الحي، الشارع، قرب معلم معروف" value="${esc(me.addr || '')}"></label>
        <label style="margin-top:14px">الاسم<input name="name" maxlength="60" autocomplete="name" value="${esc(me.name || '')}"></label>
        <label>رقم الجوال (يصلك الجواب عليه)<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(me.phone || '')}"></label>
        <p class="err" role="alert"></p><button class="b main full">أرسل على واتساب</button>
        <p class="mut" style="margin-top:12px">ما تكتبه لا يُحفظ في الدليل. يصل إلى المحل وحده.${v.kind === 'scrap' ? ' إن كان جوالاً أو كمبيوتراً فامسح بياناتك منه قبل بيعه.' : ' تأكد من مطابقة القطعة قبل الدفع.'}</p></form>`}
      ${payHtml(v.card)}
      <p class="mut" style="text-align:center"><a href="/?l=${v.card}">بطاقة المحل في دليل حماة</a></p>`;
  };
  const keep = () => { const f = $('#f'); if (f) store.set(DRAFT, { kind: v.kind, car: readCar(f), items: read(), want: f.want ? Number(f.want.value) : 0, pic: f.pic.checked }); };
  box.oninput = (e) => { const er = $('#f .err'); if (er) er.textContent = ''; if (e.target.name === 'home') $('#ad').hidden = !e.target.checked; keep(); };
  box.onclick = (e) => {
    if (e.target.id === 'more') { const n = $$('.med').length; if (n >= MAX) { say(`حتى ${MAX} في الطلب الواحد`); return; } $('#meds').insertAdjacentHTML('beforeend', rowHtml(undefined, n)); $$('[name=n]').pop().focus(); return; }
    if (e.target.id === 'other') { const d = store.get(DRAFT); others(key, d && d.kind === v.kind && Array.isArray(d.items) ? d : { kind: v.kind, items: [] }); return; }
    const cb = e.target.closest('[data-car]');
    if (cb) { const c = cars()[cb.dataset.car]; const f = $('#f'); f.car.value = c.n; f.year.value = c.y || ''; f.eng.value = c.e || ''; if (f.vin) f.vin.value = c.v || ''; keep(); say(carLine(c)); return; }
    mineClick(e, (w) => { if (!live) return; draw(); if (w && $('#f')) { $('#f').scrollIntoView({ behavior: 'smooth' }); say('راجع الطلب ثم أرسله'); } });
  };
  box.onsubmit = (e) => {
    e.preventDefault(); const f = e.target; const err = $('.err', f); const bad = (t, el) => { err.textContent = t; el.focus(); };
    err.textContent = '';
    const car = readCar(f); const items = read(); const pic = f.pic.checked; const name = clean(f.name.value, 60); const phone = normalizePhone(f.phone.value); const scrap = v.kind === 'scrap';
    const want = f.want ? Number(f.want.value) : 0; const home = scrap || !!(f.home && f.home.checked); const addr = home ? clean(f.addr.value, 160) : '';
    if (car && car.n.length < 2) { bad(`اكتب نوع ${v.kind === 'moto' ? 'الدراجة' : 'السيارة'} وموديلها.`, f.car); return; }
    if (!items.length) { bad(scrap ? 'اكتب ما عندك للبيع.' : 'اكتب اسم القطعة. وإن لم تعرفه فاكتب مكانها أو عملها وأرسل صورتها.', $('[name=n]', f)); return; }
    if (home && addr.length < 5) { bad('اكتب العنوان.', f.addr); return; }
    if (name.length < 2) { bad('اكتب اسمك.', f.name); return; }
    if (!okPhone(phone)) { bad('اكتب رقم جوال صحيحاً ليصلك الجواب.', f.phone); return; }
    if (!v.live) { err.textContent = ERR.not_yet; return; }
    store.set(ME, { ...(store.get(ME) || {}), name, phone, ...(addr ? { addr } : {}) });
    if (car) store.set(CARS, [car, ...(Array.isArray(store.get(CARS)) ? store.get(CARS) : []).filter((x) => x && !(x.k === car.k && x.n === car.n && x.y === car.y))].slice(0, 6));
    const b = { id: Date.now(), key, kind: v.kind, shop: v.name, to: v.phone, car, items, want, pic };
    const text = [`السلام عليكم، ${K.start}`, car ? carLine(car) : '', car && car.v ? `رقم الهيكل: ${car.v}` : '', ...items.map((x) => `- ${line(x)}`), K.want ? `أريدها: ${WANT[want]}` : '', pic ? 'معي صورة، أرسلها بعد هذه الرسالة.' : '',
      home ? `${scrap ? 'العنوان' : 'التوصيل إلى'}: ${addr}` : '', `الاسم: ${name}`, `الهاتف: ${phone}`].filter(Boolean).join('\n');
    goWa(v.phone, `${text}\n\nمن دليل حماة. لصاحب المحل، جواب سريع بضغطات:\n${location.origin}/qita/#r=${pack([v.kind, name, phone, car ? carLine(car) : '', car ? car.v : '', items, want, pic ? 1 : 0, v.name, home ? 1 : 0])}`);
    call('qt_count', { p_key: key }, { keepalive: true });
    store.set(MY, [b, ...myList()].slice(0, 20)); store.del(DRAFT); draw(); window.scrollTo(0, 0);
  };
  const load = async () => {
    const r = await call('qt_view', { p_key: key }); if (!live) return;
    if (r.ok) { v = r; K = kindOf(v.kind); draw(); } else failBox('تعذّر فتح الصفحة', errText(r.error), () => { loading(); load(); });
  };
  loading(); load();
}

// ─────────────── جواب المحل: كله على جهازه ───────────────

const HAVE = [['n', 'جديد'], ['u', 'مستعمل'], ['o', 'أؤمّنها بالطلب'], ['x', 'غير متوفر']];
const BUY = [['y', 'أشتريه'], ['s', 'أحتاج رؤيته'], ['x', 'لا أشتريه']];
function reply(t) {
  stop = () => {}; const o = unpack(t); document.title = 'جواب سريع';
  if (!o) { failBox('هذا الرابط غير مكتمل', 'افتحه من رسالة الزبون نفسها، أو أجبه على واتساب مباشرة.'); return; }
  const scrap = o.kind === 'scrap'; const K = kindOf(o.kind);
  const price = (k, w, q) => `<label data-pr="${k}" hidden>${w}${q > 1 ? ` (الـ${q} معاً)` : ''}، اختياري<input data-p inputmode="numeric" dir="ltr" maxlength="12"></label>`;
  const item = (it, i) => `<div class="item" data-i="${i}">${it[0] ? `<b>${esc(line(it))}</b>` : `<label>${K.item}<input data-n maxlength="80"></label>`}
    <div class="seg${scrap ? ' s3' : ''}">${(scrap ? BUY : HAVE).map(([k, w]) => `<label><input type="${scrap ? 'radio' : 'checkbox'}" name="s${i}" value="${k}"><span>${w}</span></label>`).join('')}</div>
    ${scrap ? price('y', 'السعر', it[1]) + price('s', 'سعر تقريبي', it[1]) : `${price('n', 'سعر الجديد', it[1])}<label data-pr="n" hidden>النوع أو بلد الصنع (اختياري)<input data-t maxlength="40" placeholder="أصلي كوري"></label>${price('u', 'سعر المستعمل', it[1])}${price('o', 'السعر بالطلب', it[1])}<label data-pr="o" hidden>متى تصل؟ (اختياري)<input data-w maxlength="40" placeholder="خلال 3 أيام"></label>`}</div>`;
  let items = o.items.length ? [...o.items] : [['', 1, '']];
  box.innerHTML = `<div class="head"><div><h1>${scrap ? 'عرض' : 'طلب'} ${esc(o.name || 'زبون')}</h1><p class="mut">${esc(o.shop)}</p></div><a class="b sm" href="${telHref(o.phone)}">اتصال</a></div>
    <form class="card">${o.car ? `<h2>${esc(o.car)}</h2>` : ''}${o.vin ? `<p class="mut">رقم الهيكل: <bdi dir="ltr">${esc(o.vin)}</bdi></p>` : ''}${K.want && o.want ? `<p class="mut">يريدها: ${o.want}</p>` : ''}${o.pic ? '<p class="mut">معه صورة، يرسلها في المحادثة.</p>' : ''}
      <div id="items" style="margin-top:10px">${items.map(item).join('')}</div>
      <div class="acts" style="margin-bottom:14px"><button class="b sm" type="button" id="none">${scrap ? 'لا أشتري شيئاً منها' : 'لا يوجد عندي شيء منها'}</button><button class="b sm" type="button" id="more">${K.add}</button></div>
      <label>ملاحظة (اختياري)<input name="note" maxlength="200" placeholder="${scrap ? 'أمرّ عليك غداً بعد العصر' : o.home ? 'الشحن غداً' : 'المحل مفتوح حتى المساء'}"></label>
      <p class="err" role="alert"></p><button class="b main full">أرسل الجواب على واتساب</button><p class="mut" style="margin-top:12px">لا يُحفظ شيء من هذه الصفحة.</p></form>`;
  const picked = (r) => $$('.seg input:checked', r).map((x) => x.value);
  const show = (r) => { const s = picked(r); $$('[data-pr]', r).forEach((x) => { x.hidden = !s.includes(x.dataset.pr); }); };
  box.onclick = (e) => {
    if (e.target.id === 'none') $$('.item').forEach((r) => { $$('.seg input', r).forEach((x) => { x.checked = x.value === 'x'; }); show(r); });
    if (e.target.id === 'more' && items.length < MAX + 5) { items = [...items, ['', 1, '']]; $('#items').insertAdjacentHTML('beforeend', item(['', 1, ''], items.length - 1)); }
  };
  box.oninput = (e) => {
    $('.err', box).textContent = ''; const g = e.target.closest('.seg'); if (!g) return;
    if (e.target.checked) $$('input', g).forEach((x) => { if (x !== e.target && (e.target.value === 'x' || x.value === 'x')) x.checked = false; });   // «غير متوفر» وحدها
    show(g.closest('.item'));
  };
  box.onsubmit = (e) => {
    e.preventDefault(); const err = $('.err', box); err.textContent = ''; const out = []; let sum = 0; let sure = true; let lack = 0; let had = 0;
    const bad = (m, el) => { err.textContent = m; if (el) el.focus(); };
    for (const r of $$('.item')) {
      const it = items[Number(r.dataset.i)]; const n = it[0] ? line(it) : clean($('[data-n]', r).value); const s = picked(r);
      if (!n && !s.length) continue;
      if (!n) { bad(scrap ? 'اكتب اسم الغرض.' : 'اكتب اسم القطعة.', $('[data-n]', r)); return; }
      if (!s.length) { bad(`اختر الجواب: ${n}`, $('.seg input', r)); return; }
      if (s[0] === 'x') { lack += 1; out.push(`❌ ${n}: ${scrap ? 'لا أشتريه' : 'غير متوفر'}`); continue; }
      const said = [];
      for (const k of s) {
        const el = $(`[data-pr="${k}"] [data-p]`, r); const raw = toLatinDigits(el.value).replace(/[\s,٬.]/g, '');
        if (raw && !/^[1-9]\d{0,9}$/.test(raw)) { bad(`السعر غير صحيح: ${n}`, el); return; }
        const m = raw ? money(Number(raw)) : ''; had += 1;
        if (!raw || s.length > 1 || k === 's' || k === 'o') sure = false; else sum += Number(raw);
        const extra = k === 'n' ? clean($('[data-t]', r).value, 40) : k === 'o' ? clean($('[data-w]', r).value, 40) : '';
        said.push(k === 'y' ? `أشتريه${m ? ` بـ${m}` : ''}` : k === 's' ? `أحتاج رؤيته أولاً${m ? `، والسعر التقريبي ${m}` : ''}`
          : [`${k === 'n' ? 'جديد' : k === 'u' ? 'مستعمل' : 'أؤمّنها بالطلب'}${extra ? ` (${extra})` : ''}`, m].filter(Boolean).join(' '));
      }
      out.push(`${s.every((k) => k === 'o' || k === 's') ? '🕒' : '✅'} ${n}: ${said.join('، أو ')}`);
    }
    if (!out.length) { bad('اختر الجواب أولاً.'); return; }
    goWa(o.phone, [`السلام عليكم${o.name ? ` ${o.name}` : ''}، جواب ${o.shop || 'المحل'}:`, o.car, ...out, sure && had > 1 ? `المجموع: ${money(sum)}` : '', clean(e.target.note.value, 200),
      lack ? `${scrap ? 'لعرضه على مشترٍ آخر' : 'للسؤال في محل آخر'}: ${location.origin}/qita/` : ''].filter(Boolean).join('\n'));
  };
}

// ─────────────── المحل ───────────────

const desks = () => { const d = store.get(DESKS); return d && typeof d === 'object' ? d : {}; };
const setDesk = (card, tok) => { const d = desks(); if (tok) d[card] = tok; else delete d[card]; store.set(DESKS, d); store.set(CARDS, Object.keys(d).map(Number)); };

function desk(tok, S = null) {
  let live = true; stop = () => { live = false; };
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
    if (r.key) { S = r; setDesk(S.card, tok); draw(); }
    return '';
  };
  const statusHtml = () => {
    if (S.status === 'sent') return `<div class="note"><b>وصل طلبك إلى إدارة الدليل</b><p>يظهر زر «${kindOf(S.kind).open}» على بطاقتك بعد الموافقة، وقد نتصل بك للتأكد.</p></div>`;
    if (S.status === 'refused') return '<div class="note"><b>لم يُفعَّل الزر</b><p>لم توافق الإدارة. تواصل معها إن كنت صاحب المحل، أو أرسل من جديد.</p><div class="acts"><button class="b main" type="button" data-do="send">أرسل من جديد</button></div></div>';
    return S.paused ? '<div class="note"><b>الطلبات متوقفة مؤقتاً</b><p>الزر مخفي عن الزبائن. شغّله من الإعدادات.</p></div>'
      : '';
  };
  const scrap = () => S.kind === 'scrap';
  /** للعلم فقط: آخر اللوحة */
  const liveNote = () => (S.status === 'sent' || S.status === 'refused' || S.paused ? '' : `<div class="note"><b>بطاقتك تستقبل الطلبات</b><p>${S.asks ? `عدد الطلبات حتى الآن: ${fmtNum(S.asks)}.` : 'لم يصل طلب بعد.'}</p></div>`);
  const draw = () => {
    document.title = `طلبات ${S.name}`; const link = `${location.origin}/qita/#${S.key}`;
    box.innerHTML = `<div class="head"><div><h1>${esc(S.name)}</h1><p class="mut">${kindOf(S.kind).of}. <a href="/?l=${S.card}">البطاقة</a>، <a href="/sham/#s=${S.card}">شام كاش</a>${Object.keys(desks()).length > 1 ? '، <a href="#" data-do="all">لوحاتي</a>' : ''}</p></div><button class="b sm" type="button" data-do="set">إعدادات</button></div>
      ${statusHtml()}
      ${store.get(KEPT) ? '' : '<div class="note"><b>احفظ رابط لوحتك</b><p>لا توجد كلمة مرور. هذا الرابط وحده يعيد لك لوحتك إن غيّرت جوالك. لا ترسله لزبون.</p><div class="acts"><button class="b sm main" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="kept">حفظته</button></div></div>'}
      <div class="card stack"><h2>كيف يصلك الطلب؟</h2><p>1. رسالة واتساب على <bdi dir="ltr">${esc(S.phone)}</bdi> ${scrap() ? 'فيها ما يبيعه الزبون وحالته وعنوانه' : 'فيها السيارة وسنتها والقطعة'} واسم الزبون.<br>2. في آخرها رابط «جواب سريع»: ${scrap() ? 'تشتريه وبكم، أو تحتاج رؤيته' : 'جديد أو مستعمل أو تؤمّنها، والسعر'}.<br>3. يرجع الجواب جاهزاً إلى واتساب الزبون.</p>
        <p class="mut">${S.brands ? `${kindOf(S.kind).bl}: ${esc(S.brands)}. ` : ''}${kindOf(S.kind).give}: ${S.deliver ? 'نعم' : 'لا'}. الطلبات نفسها لا تُحفظ في الدليل.</p><div class="acts"><a class="b sm" target="_blank" rel="noopener" href="/qita/#r=${pack(scrap() ? ['scrap', 'زبون تجربة', S.phone, '', '', [['غسالة', 1, 'عاطل'], ['بطارية سيارة', 2, 'عاطل']], 0, 0, S.name, 1] : [S.kind, 'زبون تجربة', S.phone, S.kind === 'moto' ? 'سوزوكي 125، 2015' : 'هيونداي أفانتي، 2010', '', [['فانوس', 1, 'أمام'], ['فلتر زيت', 2, '']], 0, 0, S.name, 0])}">جرّب صفحة الجواب</a></div></div>
      ${S.status === 'live' ? `<div class="card stack"><h2>رابط صفحتك لزبائنك</h2><div class="acts"><button class="b sm main" type="button" data-do="link">نسخ الرابط</button><a class="b sm wa" target="_blank" rel="noopener" href="${esc(`https://wa.me/?text=${encodeURIComponent(`${kindOf(S.kind).open}، ${S.name}:\n${link}`)}`)}">واتساب</a><a class="b sm" href="/qita/#${esc(S.key)}" target="_blank" rel="noopener">معاينة</a></div></div>` : ''}
      ${liveNote()}
      <details class="card"><summary>حسابي</summary><div class="acts"><button class="b sm" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="rotate">تغيير رابط لوحتي</button><button class="b sm bad" type="button" data-do="del">حذف الزر من بطاقتي</button></div></details>`;
  };
  const run = async (fn, args, msg) => { const er = await act(fn, args); if (er) say(er); else if (live && msg) say(msg); };
  const ACT = {
    set: () => open('الإعدادات', `<label>جوال واتساب المحل (تصله الطلبات ويراه الزبائن)<input name="phone" type="tel" dir="ltr" maxlength="20" value="${esc(S.phone)}"></label>
      ${scrap() ? '' : `<label>ماذا تبيع؟<select name="kind"><option value="car"${S.kind === 'car' ? ' selected' : ''}>قطع سيارات أو آليات</option><option value="moto"${S.kind === 'moto' ? ' selected' : ''}>قطع دراجات</option></select></label>`}
      <label>${kindOf(S.kind).brands}<input name="brands" maxlength="160" placeholder="${kindOf(S.kind).bph}" value="${esc(S.brands)}"></label>
      <label>ملاحظة للزبائن (اختياري)<input name="note" maxlength="160" placeholder="نجيب على الرسائل خلال وقت الدوام" value="${esc(S.note)}"></label>
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="deliver"${S.deliver ? ' checked' : ''}><span>${kindOf(S.kind).give}<small>يكتب الزبون عنوانه في رسالته</small></span></label>
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="paused"${S.paused ? ' checked' : ''}><span>إيقاف الطلبات مؤقتاً<small>يختفي الزر من بطاقتك حتى تعيده</small></span></label>
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const p_phone = normalizePhone(f.phone.value);
      if (!isMobile(p_phone)) { formErr(ERR.mobile); return; }
      const er = await act('qt_set', { p_phone, p_kind: f.kind ? f.kind.value : 'scrap', p_brands: toLatinDigits(f.brands.value), p_deliver: f.deliver.checked, p_note: toLatinDigits(f.note.value), p_paused: f.paused.checked });
      if (er) formErr(er); else if (live) { dlg.close(); say('حُفظت الإعدادات'); }
    }),
    send: () => run('qt_send', {}, 'وصل طلبك إلى الإدارة'),
    link: () => copy(`${location.origin}/qita/#${S.key}`, 'نُسخ رابط صفحتك'),
    keep: () => copy(`${location.origin}/qita/#a=${tok}`, 'نُسخ رابط لوحتك. احفظه ولا ترسله لأحد'),
    kept: () => { store.set(KEPT, 1); draw(); },
    all: () => { stop(); home(); },
    rotate: async () => { if (await ask('تغيير رابط لوحتك', 'استعمله إن وصل رابط لوحتك إلى غيرك. القديم يتوقف على كل الأجهزة، ورابط صفحتك للزبائن يبقى يعمل.', 'تغيير')) { store.del(KEPT); run('qt_rotate', {}, 'تغيّر الرابط. انسخ الجديد واحفظه'); } },
    del: async () => {
      if (!(await ask('حذف الزر من بطاقتي', 'يختفي الزر نهائياً. بطاقتك في الدليل تبقى كما هي.', 'حذف نهائي', true))) return;
      const er = await act('qt_delete'); if (er) { say(er); return; }
      stop(); setDesk(S.card); store.del(KEPT); home(); say('حُذف الزر من بطاقتك');
    },
  };
  box.onclick = (e) => { const b = live && e.target.closest('[data-do]'); if (b) { e.preventDefault(); ACT[b.dataset.do](); } };
  if (S) { setDesk(S.card, tok); draw(); return; }
  loading();
  act('qt_me').then((er) => { if (er && live) failBox('تعذّر فتح لوحتك', er, () => { stop(); desk(tok); }); });
}

// ─────────────── البداية ───────────────

/** لوحات هذا الجهاز وطلباته */
function home() {
  history.replaceState(null, '', location.pathname); clear();
  const ds = Object.entries(desks());
  if (ds.length === 1 && !myList().length) { desk(ds[0][1]); return; }
  let live = true; stop = () => { live = false; };
  document.title = 'اطلب قطعة';
  const draw = () => {
    const mine = myList();
    box.innerHTML = `<div class="head"><h1>${ds.length ? 'الطلبات' : 'طلباتي'}</h1></div>${ds.map(([c, t]) => `<div class="card bar"><h2 data-n="${esc(c)}">لوحة محلي</h2><a class="b main" href="#a=${esc(t)}">افتح</a></div>`).join('')}${mine.map(mineHtml).join('')}
      ${ds.length || mine.length ? '' : '<div class="card stack"><p>لا طلبات محفوظة على هذا الجهاز.</p><p class="mut">لطلب قطعة أو بيع شيء مستعمل افتح بطاقة المحل في الدليل واضغط زر الطلب. وإن كنت صاحب محل فافتح بطاقتك واضغط «استقبل الطلبات من بطاقتك»، أو افتح رابط لوحتك الذي حفظته.</p></div>'}
      <div class="acts" style="margin-top:12px"><button class="b" type="button" id="find">محلات تستقبل الطلبات</button><a class="b" href="/?c=23">محلات السيارات</a><a class="b" href="/?c=115">محلات الدراجات</a><a class="b" href="/?c=95">من يشتري الخردة</a></div>`;
  };
  draw();
  box.onclick = (e) => { if (e.target.id === 'find') { others(null); return; } mineClick(e, () => { if (live) draw(); }); };
  ds.forEach(([c, t]) => call('qt_me', { p_token: t }).then((r) => { const n = live && box.querySelector(`[data-n="${c}"]`); if (r.ok && n) n.textContent = r.name; else if (r.error === 'not_found') setDesk(c); }));
}

/** من بطاقة الدليل: n رقم البطاقة (بموافقة الإدارة)، أو c رمز صاحب الرقم */
function enter({ card, owner }) {
  let live = true; stop = () => { live = false; };
  const fn = owner ? 'qt_card' : 'qt_ask';
  const go = async (p_go, p_phone = '', p_deliver = false, p_brands = '') => {
    let r = null;
    // رابط صاحب الرقم لا يقول أي بطاقة: تُجرَّب لوحات هذا الجهاز ليعرف إن كانت لوحتها هنا
    for (const t of owner && !p_go ? [...Object.values(desks()), null] : [owner ? null : desks()[card] || null]) {
      r = await call(fn, { ...(owner ? { p_owner: owner } : { p_card: card }), p_token: t, p_phone, p_brands, p_deliver, p_go });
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
    const K = kindOf(r.kind); const sc = r.kind === 'scrap';
    box.innerHTML = r.mode === 'take' ? `<form class="card stack"><h1>لوحتك مفتوحة على جهاز آخر</h1><p>لبطاقة «${esc(r.name)}» لوحة طلبات. فتحها هنا يوقفها على الجهاز الآخر، وتبقى إعداداتها كما هي.</p><p class="err" role="alert"></p><button class="b main full">افتحها هنا</button></form>`
      : `<form class="card stack"><h1>استقبل الطلبات من بطاقتك</h1><p>لبطاقة «${esc(r.name)}» في دليل حماة:</p><p>1. ${sc ? 'يكتب الزبون ما عنده للبيع وحالته وعنوانه' : `يكتب الزبون ${r.kind === 'moto' ? 'دراجته' : 'سيارته'} وسنتها والقطعة`} من بطاقتك.<br>2. تصلك رسالته على واتساب.<br>3. تجيبه بضغطات: ${sc ? 'أشتريه وبكم، أحتاج رؤيته، أو لا أشتريه' : 'جديد، مستعمل، أؤمّنها، أو غير متوفر، والسعر'}.</p>
        <label>جوال واتساب المحل<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(r.phone || '')}"></label><label>${K.brands}<input name="brands" maxlength="160" placeholder="${K.bph}"></label><label class="opt"><input type="checkbox" name="deliver"${sc ? ' checked' : ''}><span>${K.give}</span></label>${owner ? '' : '<p class="mut">يظهر الزر على البطاقة بعد موافقة إدارة الدليل.</p>'}<p class="err" role="alert"></p><button class="b main full">${owner ? 'ابدأ' : 'أرسل الطلب'}</button></form>`;
    $('form', box).onsubmit = async (e) => {
      e.preventDefault(); const f = e.target; const err = $('.err', f); const b = $('button', f); err.textContent = '';
      const ph = f.phone ? normalizePhone(f.phone.value) : '';
      if (f.phone && !isMobile(ph)) { err.textContent = ERR.mobile; f.phone.focus(); return; }
      b.disabled = true; const x = await go(true, ph, !!(f.deliver && f.deliver.checked), f.brands ? toLatinDigits(f.brands.value) : ''); b.disabled = false; if (x) err.textContent = errText(x.error);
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
