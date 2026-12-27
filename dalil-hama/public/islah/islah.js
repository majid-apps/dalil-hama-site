// «إصلاح» (v1.43.0، migration 0049): برنامج مستقل لورشات السيارات والأجهزة ومعلمي البيوت، قواعد فصله في docs/PROGRAMS.md.
//   /islah/#رمز       الزبون: يصف العطل أو العمل ويرسله على واتساب
//   /islah/#r=…       صاحب العمل: جواب سريع من رابط داخل رسالة الزبون. ما بعد # لا يصل إلى أي خادم
//   /islah/#t=رمز     الزبون: متابعة إيصال (الحالة والموعد والسعر والضمان)
//   /islah/           لوحة الورشة المحفوظة على هذا الجهاز، أو طلبات الزبون وإيصالاته
//   /islah/#n=رقم     «استقبل طلبات العمل» من بطاقة: لا يظهر شيء قبل موافقة الإدارة
//   /islah/#c=رمز     صاحب البطاقة برابط صاحب الرقم من الإدارة: بلا موافقة ثانية
//   /islah/#a=رمز     فتح اللوحة على جهاز آخر
// العطل والجهاز والاسم والرقم والعنوان والجواب لا تصل إلى الخادم. اسم صاحب الإيصال وجهازه على جهاز الورشة وحده. لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, telHref, isMobile, normalizePhone, waHref, timeAgo } from '/assets/js/core.js';
import { KINDS, STATES } from './catalog.js?v=1';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const box = $('#box');
const dlg = $('#dlg');
const DESKS = 'dh:islah';          // {رقم البطاقة: رمز اللوحة} على جهاز صاحب العمل
const CARDS = 'dh:islah-cards';    // أرقام بطاقاته: يظهر له فيها زر لوحته في الدليل (app.js)
const KEPT = 'dh:islah-kept';
const MY = 'dh:islah-my';          // طلبات الزبون على جهازه
const ME = 'dh:islah-me';
const TICKETS = 'dh:islah-tickets'; // إيصالات الزبون التي فتحها
const JOBS = 'dh:islah-jobs';      // {رقم الإيصال في القاعدة: {n الاسم، p الرقم، t الجهاز والعطل، c رمز المتابعة}} على جهاز الورشة وحده
const DRAFT = 'dh:islah-draft';    // ما كتبه ولم يرسله، أو ما نقله إلى محل آخر
const GUARD = [[0, 'بلا ضمان'], [7, 'أسبوع'], [15, '15 يوماً'], [30, 'شهر'], [90, '3 أشهر'], [180, '6 أشهر'], [365, 'سنة']];
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً، أو اتصل به.',
  not_found: 'هذا الرابط لم يعد يعمل.',
  off: 'هذه الخدمة متوقفة حالياً. حاول لاحقاً أو اتصل به.',
  gone: 'لا تستقبل هذه البطاقة الطلبات.',
  closed: 'اكتمل عدد الورشات المسموح حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09. تصل إليه الطلبات على واتساب.',
  has_desk: 'لهذه البطاقة لوحة من جهاز آخر. إن كنت صاحبها فاطلب من إدارة الدليل رابطك الخاص.',
  not_yet: 'لم يبدأ صاحب البطاقة استقبال الطلبات بعد.',
  paused: 'استقبال الطلبات متوقف مؤقتاً. اتصل به أو اسأل غيره.',
  no_job: 'هذا الإيصال لم يعد موجوداً.',
  not_live: 'تفتح الإيصالات بعد موافقة إدارة الدليل.',
  due: 'اختر موعداً من اليوم وحتى سنة.',
  full: 'عندك 300 إيصال مفتوح. أغلق ما سلّمته أولاً.',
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
const kindOf = (k) => (Object.hasOwn(KINDS, k) ? KINDS[k] : KINDS.home);
const money = (n) => `${fmtNum(n)} ل.س`;
/** سعر مكتوب: رقم، أو 0 إن كان فارغاً، أو false إن كان خطأ */
const amount = (s) => { const raw = toLatinDigits(s).replace(/[\s,٬.]/g, ''); return !raw ? 0 : /^[1-9]\d{0,11}$/.test(raw) ? Number(raw) : false; };
const newCode = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
/** يفتح واتساب من ضغطة المستخدم نفسها؛ وإن منع المتصفح النافذة ففي الصفحة نفسها */
const goWa = (phone, text) => { const u = waHref(phone, text); const w = window.open(u, '_blank'); if (w) w.opener = null; else location.href = u; };

// ─────────────── رابط الجواب: الطلب مضغوطاً في العنوان بعد # ───────────────

const pack = (o) => { let s = ''; new TextEncoder().encode(JSON.stringify(o)).forEach((b) => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
/** ما في الرابط كتبه غيرنا: يُقبل بشكله فقط، ويُهرَّب عند العرض */
function unpack(t) {
  try {
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    const [kind, name, phone, thing, fault, more, come, when, pic, shop, card, addr] = o;
    if (!Object.hasOwn(KINDS, kind) || !/^\+?\d{9,15}$/.test(phone) || !clean(fault)) return null;
    return { kind, name: clean(name, 60), phone, thing: clean(thing), fault: clean(fault, 120), more: clean(more, 400), come: !!come, when: clean(when, 30), pic: !!pic, shop: clean(shop, 120), card: Number(card) || 0, addr: clean(addr, 160) };
  } catch { return null; }
}

// ─────────────── الزبون ───────────────

const myList = () => (Array.isArray(store.get(MY)) ? store.get(MY) : []);
const tickets = () => (Array.isArray(store.get(TICKETS)) ? store.get(TICKETS) : []);
const sig = (b) => JSON.stringify([b.kind, b.thing, b.fault]);
const mineHtml = (b) => { const K = kindOf(b.kind); return `<div class="card" data-id="${b.id}"><h2>${esc(b.shop)}</h2><p class="mut">أُرسل ${esc(timeAgo(new Date(b.id).toISOString()))}. الجواب يصلك على واتساب.</p>
  <ul class="list">${b.thing ? `<li><b>${esc(b.thing)}</b></li>` : ''}<li>${esc(b.fault)}</li></ul>${b.pic ? '<p class="mut" style="margin-top:8px">أرسل الصورة أو الفيديو في المحادثة نفسها.</p>' : ''}
  <div class="acts" style="margin-top:12px"><button class="b main" type="button" data-m="other">${K.other}</button><button class="b" type="button" data-m="again">عدّله وأرسله ثانية</button><a class="b wa" target="_blank" rel="noopener" href="${esc(waHref(b.to, ''))}">واتساب</a><button class="b" type="button" data-m="hide">إخفاء</button></div></div>`; };
/** أزرار بطاقة الطلب. after(خبر): يعيد رسم الصفحة */
function mineClick(e, after) {
  const el = e.target.closest('[data-m]'); if (!el) return;
  const id = Number(el.closest('[data-id]').dataset.id); const b = myList().find((x) => x.id === id); if (!b) return;
  if (el.dataset.m === 'hide') { store.set(MY, myList().filter((x) => x.id !== id)); after(); return; }
  store.set(DRAFT, { kind: b.kind, thing: b.thing, fault: b.fault, more: b.more, come: b.come, when: b.when, pic: b.pic });
  if (el.dataset.m === 'other') others(b.key, b);
  else if (location.hash === `#${b.key}`) after('again'); else location.hash = b.key;
}
/** غيره من النوع نفسه؛ ما كتبه الزبون ينتقل معه. الأول من ذكر الجهاز أو العمل في بطاقته أو اسمه، والأخير من سُئل عن الطلب نفسه */
async function others(key, b = null) {
  const r = await call('fx_near', { p_key: key });
  if (!r.ok) { say(errText(r.error)); return; }
  const asked = new Set(b ? myList().filter((x) => sig(x) === sig(b)).map((x) => x.key) : []);
  // «غسالة» تطابق «غسالات»، و«مكيف» تطابق «مكيفات»: يكفي أول الكلمة
  const words = b ? `${b.thing || ''} ${b.fault || ''}`.split(/[\s،]+/).map((w) => w.replace(/^(وال|بال|ال)/, '').replace(/[ةه]$/, '')).filter((w) => w.length > 2 && !/^\d+$/.test(w)) : [];
  const rank = (x) => (asked.has(x.key) ? 2 : words.some((w) => `${x.brands} ${x.name}`.includes(w)) ? 0 : 1);
  const list = [...r.list].sort((x, y) => rank(x) - rank(y)); const K = kindOf(b ? b.kind : 'home');
  open(b ? K.other : 'من يستقبل الطلبات', `<p class="mut" style="margin-bottom:8px">${!list.length ? 'لا يوجد غيره يستقبل الطلبات من الدليل الآن. اتصل بمن في القائمة.' : b ? 'ما كتبته ينتقل معك، ولا يُرسل حتى تضغط الإرسال.' : 'اختر لتكتب له طلبك.'}</p>
    ${list.map((x) => `<a class="out" href="#${esc(x.key)}"><b>${esc(x.name)}</b><small>${esc([asked.has(x.key) ? 'أرسلت له هذا الطلب' : '', b ? '' : kindOf(x.kind).of, x.brands, x.address, x.visit && x.kind !== 'home' ? 'يأتي إليك' : ''].filter(Boolean).join('، '))}</small></a>`).join('')}
    <div class="acts" style="margin-top:12px"><a class="b" href="/?c=${K.cat}">القائمة في الدليل</a><button class="b" type="button" data-x>رجوع</button></div>`, () => {});
}

const WHEN = ['أي وقت', 'صباحاً', 'بعد الظهر', 'مساءً'];
function customer(key) {
  let live = true; let v = null; let K = KINDS.home; stop = () => { live = false; };
  const draw = () => {
    const d0 = store.get(DRAFT) || {}; const d = d0.kind === v.kind ? d0 : {}; const me = store.get(ME) || {}; const home = v.kind === 'home';
    const mine = myList().filter((b) => b.key === key).slice(0, 3); document.title = `${K.open}، ${v.name}`; const come = home || (v.visit && !!d.come);
    box.innerHTML = `<div class="head"><div><h1>${esc(v.name)}</h1>${v.address ? `<p class="mut">${esc(v.address)}</p>` : ''}</div><a class="b sm" href="${telHref(v.phone)}">اتصال</a></div>
      ${mine.map(mineHtml).join('')}
      ${v.live ? '' : `<div class="note"><b>معاينة</b><p>${ERR.not_yet}</p></div>`}${v.brands || v.note ? `<div class="note">${[v.brands ? `<b>${home ? 'يعمل' : 'يصلح'}:</b> ${esc(v.brands)}` : '', esc(v.note)].filter(Boolean).join('<br>')}</div>` : ''}
      ${v.paused ? `<div class="card stack"><p>${ERR.paused}</p><button class="b main" type="button" id="other">${K.other}</button></div>` : `<form class="card" id="f">
        <datalist id="dl-things">${K.things.map((x) => `<option value="${esc(x)}">`).join('')}</datalist><datalist id="dl-faults">${K.faults.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
        ${K.thing ? `<label>${K.thing}<input name="thing" list="dl-things" maxlength="80" autocomplete="off" placeholder="${K.tph}" value="${esc(d.thing || '')}"></label>` : ''}
        <label>${K.fault}<input name="fault" list="dl-faults" maxlength="120" autocomplete="off" value="${esc(d.fault || '')}"></label>
        <label>تفاصيل (اختياري)<textarea name="more" maxlength="400" placeholder="${home ? 'المساحة أو العدد، وهل المواد عندك' : 'متى بدأ العطل، وهل أصلحه أحد قبل ذلك'}">${esc(d.more || '')}</textarea></label>
        <label class="opt"><input type="checkbox" name="pic"${d.pic ? ' checked' : ''}><span>معي صورة أو فيديو<small>ترسله على واتساب بعد الطلب</small></span></label>
        ${!home && v.visit ? `<label style="margin-top:12px">المكان<select name="come"><option value="">${K.go}</option><option value="1"${d.come ? ' selected' : ''}>${K.come}</option></select></label>` : ''}
        <label id="ad" style="margin-top:12px"${come ? '' : ' hidden'}>العنوان<input name="addr" maxlength="160" placeholder="الحي، الشارع، قرب معلم معروف، الطابق" value="${esc(me.addr || '')}"></label>
        <div class="two" style="margin-top:12px"><label>الوقت المناسب<select name="when">${WHEN.map((x) => `<option${x === d.when ? ' selected' : ''}>${x}</option>`).join('')}</select></label><label>هل هو مستعجل؟<select name="now"><option value="">لا</option><option value="1">نعم، اليوم</option></select></label></div>
        <label>الاسم<input name="name" maxlength="60" autocomplete="name" value="${esc(me.name || '')}"></label>
        <label>رقم الجوال (يصلك الجواب عليه)<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(me.phone || '')}"></label>
        <p class="err" role="alert"></p><button class="b main full">أرسل على واتساب</button>
        <p class="mut" style="margin-top:12px">ما تكتبه لا يُحفظ في الدليل. ${v.kind === 'dev' ? 'إن كان جوالاً أو كمبيوتراً فانسخ بياناتك منه قبل تسليمه.' : home ? 'عند رائحة غاز أو شرر كهرباء أغلق المصدر أولاً واتصل فوراً.' : 'اتفق على الأجرة قبل بدء العمل.'}</p></form>`}
      ${payHtml(v.card)}
      <p class="mut" style="text-align:center"><a href="/?l=${v.card}">البطاقة في دليل حماة</a></p>`;
  };
  const read = (f) => ({ kind: v.kind, thing: f.thing ? clean(f.thing.value) : '', fault: clean(f.fault.value, 120), more: clean(f.more.value, 400), come: v.kind === 'home' || !!(f.come && f.come.value), when: f.when.value, pic: f.pic.checked });
  box.oninput = (e) => { const f = $('#f'); if (!f) return; $('.err', f).textContent = ''; if (e.target.name === 'come') $('#ad').hidden = !e.target.value; store.set(DRAFT, read(f)); };
  box.onclick = (e) => {
    if (e.target.id === 'other') { const d = store.get(DRAFT); others(key, d && d.kind === v.kind ? d : { kind: v.kind }); return; }
    mineClick(e, (w) => { if (!live) return; draw(); if (w && $('#f')) { $('#f').scrollIntoView({ behavior: 'smooth' }); say('راجع الطلب ثم أرسله'); } });
  };
  box.onsubmit = (e) => {
    e.preventDefault(); const f = e.target; const err = $('.err', f); const bad = (t, el) => { err.textContent = t; el.focus(); };
    err.textContent = '';
    const d = read(f); const home = v.kind === 'home'; const name = clean(f.name.value, 60); const phone = normalizePhone(f.phone.value); const addr = d.come ? clean(f.addr.value, 160) : ''; const now = !!f.now.value;
    if (f.thing && d.thing.length < 2) { bad(v.kind === 'car' ? 'اكتب نوع السيارة.' : 'اكتب نوع الجهاز.', f.thing); return; }
    if (d.fault.length < 2) { bad(home ? 'اكتب العمل المطلوب.' : 'اكتب العطل، ولو بكلمتين.', f.fault); return; }
    if (d.come && addr.length < 5) { bad('اكتب العنوان.', f.addr); return; }
    if (name.length < 2) { bad('اكتب اسمك.', f.name); return; }
    if (!okPhone(phone)) { bad('اكتب رقم جوال صحيحاً ليصلك الجواب.', f.phone); return; }
    if (!v.live) { err.textContent = ERR.not_yet; return; }
    store.set(ME, { ...(store.get(ME) || {}), name, phone, ...(addr ? { addr } : {}) });
    const text = [`السلام عليكم، ${K.start}`, d.thing, `${home ? '' : 'العطل: '}${d.fault}`, d.more, d.pic ? 'معي صورة، أرسلها بعد هذه الرسالة.' : '', home ? '' : d.come ? K.come : v.visit ? K.go : '',
      addr ? `العنوان: ${addr}` : '', `الوقت المناسب: ${now ? 'اليوم، مستعجل' : d.when}`, `الاسم: ${name}`, `الهاتف: ${phone}`].filter(Boolean).join('\n');
    goWa(v.phone, `${text}\n\nمن دليل حماة. لصاحب العمل، جواب سريع بضغطات:\n${location.origin}/islah/#r=${pack([v.kind, name, phone, d.thing, d.fault, d.more, d.come ? 1 : 0, now ? 'اليوم، مستعجل' : d.when, d.pic ? 1 : 0, v.name, v.card, addr])}`);
    call('fx_count', { p_key: key }, { keepalive: true });
    store.set(MY, [{ id: Date.now(), key, shop: v.name, to: v.phone, ...d }, ...myList()].slice(0, 20)); store.del(DRAFT); draw(); window.scrollTo(0, 0);
  };
  const load = async () => {
    const r = await call('fx_view', { p_key: key }); if (!live) return;
    if (r.ok) { v = r; K = kindOf(v.kind); draw(); } else failBox('تعذّر فتح الصفحة', errText(r.error), () => { loading(); load(); });
  };
  loading(); load();
}

const utc = (d) => new Date(`${d}T00:00:00Z`);
const dayText = (d) => (d ? new Intl.DateTimeFormat('ar-SY-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(utc(d)).replace(/\u200f/g, '') : '');
const dateText = (d) => new Intl.DateTimeFormat('ar-SY-u-nu-latn', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(utc(d)).replace(/\u200f/g, '');
const addDays = (d, n) => { const x = utc(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const near = (d, today) => (d === today ? `اليوم ${dayText(d)}` : d === addDays(today, 1) ? `غداً ${dayText(d)}` : dayText(d));

/** صفحة متابعة الإيصال */
function ticket(code) {
  let live = true; let last = 0;
  const see = () => { if (!document.hidden && Date.now() - last > 15000) load(); };
  document.addEventListener('visibilitychange', see); stop = () => { live = false; document.removeEventListener('visibilitychange', see); };
  const load = async () => {
    last = Date.now(); const r = await call('fx_job', { p_code: code }); if (!live) return;
    if (!r.ok) { if (r.error || !$('.big', box)) failBox('تعذّر فتح الإيصال', errText(r.error), r.error === 'no_job' ? null : () => { loading(); load(); }); if (r.error === 'no_job') store.set(TICKETS, tickets().filter((x) => x.c !== code)); return; }
    store.set(TICKETS, [{ c: code, shop: r.name, no: r.no }, ...tickets().filter((x) => x.c !== code)].slice(0, 20));
    const w = (STATES[r.kind] || STATES.home)[r.st] || ''; const open_ = !r.closed; document.title = `${w}، رقم ${r.no}`;
    const until = r.st === 'done' && r.days ? addDays(r.closed, r.days) : '';
    box.innerHTML = `<div class="head"><div><h1>${esc(r.name)}</h1>${r.address ? `<p class="mut">${esc(r.address)}</p>` : ''}</div><a class="b sm" href="${telHref(r.phone)}">اتصال</a></div>
      <div class="card"><p class="mut">إيصال رقم ${r.no}</p><p class="big${r.st === 'no' ? ' no' : ''}">${w}</p>
        <div style="margin-top:12px">${[['الموعد المتوقع', open_ && r.st !== 'ready' && r.due ? near(r.due, r.today) : ''], ['السعر', r.cost ? money(r.cost) : ''], [r.kind === 'home' ? 'تاريخ الاتفاق' : 'تاريخ الاستلام من الزبون', dateText(r.from)], [r.st === 'done' ? 'تاريخ التسليم' : 'تاريخ الإغلاق', r.closed ? dateText(r.closed) : ''], ['الضمان', until ? (until < r.today ? `انتهى ${dateText(until)}` : `حتى ${dateText(until)}`) : '']]
    .filter(([, x]) => x).map(([k, x]) => `<div class="kv"><span class="mut">${k}</span><b>${esc(x)}</b></div>`).join('')}</div></div>
      <div class="acts"><a class="b wa" target="_blank" rel="noopener" href="${esc(waHref(r.phone, `السلام عليكم، بخصوص الإيصال رقم ${r.no}: `))}">واتساب</a><button class="b" type="button" id="re">تحديث</button><a class="b" href="/?l=${r.card}">البطاقة في الدليل</a></div>
      <p class="mut" style="margin-top:14px">احفظ هذا الرابط: تتغير الحالة هنا حين يغيّرها صاحب العمل${until ? '، ويبقى إثباتاً للضمان' : ''}.</p>`;
  };
  box.onclick = async (e) => { if (e.target.id === 're') { e.target.disabled = true; await load(); if (live) say('هذه آخر حالة'); } };
  loading(); load();
}

// ─────────────── جواب صاحب العمل: كله على جهازه ───────────────

const NOPE = ['مشغول هذه الأيام', 'ليس من اختصاصي', 'لا أعمل في هذه المنطقة', 'لا توجد له قطع'];
function reply(t) {
  stop = () => {}; const o = unpack(t); document.title = 'جواب سريع';
  if (!o) { failBox('هذا الرابط غير مكتمل', 'افتحه من رسالة الزبون نفسها، أو أجبه على واتساب مباشرة.'); return; }
  const K = kindOf(o.kind); const home = o.kind === 'home'; const today = new Date(Date.now() + 108e5).toISOString().slice(0, 10);   // دمشق (+3) أينما كان الجوال
  const ways = [[o.come ? 'v' : 'c', o.come ? 'آتي إليك' : 'أحضره إليّ'], ['q', 'أحتاج تفاصيل'], ['x', 'لا أستطيع']]; if (o.kind === 'car' && !o.come) ways[0][1] = 'أحضرها إليّ';
  box.innerHTML = `<div class="head"><div><h1>طلب ${esc(o.name || 'زبون')}</h1><p class="mut">${esc(o.shop)}</p></div><a class="b sm" href="${telHref(o.phone)}">اتصال</a></div>
    <form class="card">${o.thing ? `<h2>${esc(o.thing)}</h2>` : ''}<p style="font-size:17px">${esc(o.fault)}</p>${o.more ? `<p class="mut">${esc(o.more)}</p>` : ''}
      <p class="mut">${esc([o.come && !home ? K.come : '', o.addr, `الوقت المناسب: ${o.when}`, o.pic ? 'معه صورة يرسلها في المحادثة' : ''].filter(Boolean).join('. '))}</p>
      <div class="seg s3" style="margin-top:14px">${ways.map(([k, w]) => `<label><input type="radio" name="w" value="${k}"><span>${w}</span></label>`).join('')}</div>
      <div data-on="vc" hidden><div class="two"><label>اليوم<select name="day">${[0, 1, 2, 3, 4, 5, 6, 7, 10, 14].map((n) => `<option>${esc(near(addDays(today, n), today))}</option>`).join('')}</select></label><label>الساعة (اختياري)<input name="at" maxlength="30" placeholder="بعد العصر"></label></div>
        <label>أجرة الكشف أو الزيارة (اختياري)<input name="fee" inputmode="numeric" dir="ltr" maxlength="12"></label>
        <div class="two"><label>السعر من (اختياري)<input name="lo" inputmode="numeric" dir="ltr" maxlength="12"></label><label>إلى (اختياري)<input name="hi" inputmode="numeric" dir="ltr" maxlength="12"></label></div></div>
      <label data-on="q" hidden>ما الذي تحتاج معرفته؟<input name="q" maxlength="200" placeholder="أرسل فيديو للصوت"></label>
      <label data-on="x" hidden>السبب<select name="x">${NOPE.map((x) => `<option>${x}</option>`).join('')}</select></label>
      <label>ملاحظة (اختياري)<input name="note" maxlength="200" placeholder="${K.note}"></label>
      <p class="err" role="alert"></p><button class="b main full">أرسل الجواب على واتساب</button>
      ${Object.keys(desks()).includes(String(o.card)) ? `<button class="b full" type="button" id="job" style="margin-top:10px">${K.got}${home ? '' : '، افتح إيصالاً'}</button>` : ''}
      <p class="mut" style="margin-top:12px">لا يُحفظ شيء من هذه الصفحة.</p></form>`;
  const way = () => ($('[name=w]:checked', box) || {}).value;
  box.oninput = () => { $('.err', box).textContent = ''; $$('[data-on]', box).forEach((x) => { x.hidden = !way() || !x.dataset.on.includes(way()); }); };
  box.onclick = (e) => {
    if (e.target.id !== 'job') return;
    const tok = desks()[o.card]; history.replaceState(null, '', location.pathname); clear(); desk(tok, null, { n: o.name, p: o.phone, t: clean([o.thing, o.fault].filter(Boolean).join('، '), 120) });
  };
  box.onsubmit = (e) => {
    e.preventDefault(); const f = e.target; const err = $('.err', box); const w = way(); const bad = (m, el) => { err.textContent = m; if (el) el.focus(); };
    if (!w) { bad('اختر الجواب أولاً.', $('[name=w]', box)); return; }
    const out = [];
    if (w === 'v' || w === 'c') {
      const n = {}; for (const k of ['fee', 'lo', 'hi']) { n[k] = amount(f[k].value); if (n[k] === false) { bad('السعر غير صحيح.', f[k]); return; } }
      if (n.lo && n.hi && n.hi < n.lo) { bad('السعر الأعلى أقل من الأدنى.', f.hi); return; }
      out.push(`✅ ${w === 'v' ? 'آتي إليك' : ways[0][1]} ${f.day.value}${clean(f.at.value, 30) ? `، ${clean(f.at.value, 30)}` : ''}`);
      if (n.fee) out.push(`أجرة الكشف أو الزيارة: ${money(n.fee)}`);
      if (n.lo || n.hi) out.push(`السعر التقريبي: ${n.lo && n.hi && n.lo !== n.hi ? `من ${money(n.lo)} إلى ${money(n.hi)}` : n.lo ? (n.hi ? money(n.lo) : `من ${money(n.lo)}`) : `حتى ${money(n.hi)}`}، ويتأكد بعد الكشف`);
    } else if (w === 'q') { const q = clean(f.q.value, 200); if (!q) { bad('اكتب ما تحتاج معرفته.', f.q); return; } out.push(`❓ ${q}`); } else out.push(`❌ أعتذر، ${f.x.value}.`);
    goWa(o.phone, [`السلام عليكم${o.name ? ` ${o.name}` : ''}، جواب ${o.shop || 'الورشة'}:`, [o.thing, o.fault].filter(Boolean).join('، '), ...out, clean(f.note.value, 200),
      w === 'x' ? `لسؤال غيرنا: ${location.origin}/islah/` : ''].filter(Boolean).join('\n'));
  };
}

// ─────────────── صاحب العمل ───────────────

const desks = () => { const d = store.get(DESKS); return d && typeof d === 'object' ? d : {}; };
const setDesk = (card, tok) => { const d = desks(); if (tok) d[card] = tok; else delete d[card]; store.set(DESKS, d); store.set(CARDS, Object.keys(d).map(Number)); };

function desk(tok, S = null, pre = null) {
  let live = true; let tab = 'open'; let find = ''; let at = Date.now();
  // لوحة تبقى مفتوحة أياماً: عند العودة إليها يتجدد «اليوم» والمواعيد المتأخرة
  const see = () => { if (!document.hidden && live && S && !dlg.open && Date.now() - at > 6e5) { at = Date.now(); act('fx_me'); } };
  document.addEventListener('visibilitychange', see); stop = () => { live = false; document.removeEventListener('visibilitychange', see); };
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
    if (r.key) { S = r; setDesk(S.card, tok); tidyJobs(); draw(); }
    if (r.job) jobId = r.job;
    return '';
  };
  // ───── الإيصالات
  let jobId = 0;
  const kept = () => { const k = store.get(JOBS); return k && typeof k === 'object' ? k : {}; };
  const who = (j) => kept()[j.id] || {};
  /** اسم الزبون ورقمه يُحذفان من الجهاز مع حذف الإيصال */
  const tidyJobs = () => { const k = kept(); const ids = new Set(S.jobs.map((j) => String(j.id))); const gone = Object.keys(k).filter((i) => k[i].s === S.card && !ids.has(i)); if (gone.length) { gone.forEach((i) => delete k[i]); store.set(JOBS, k); } };
  const word = (st) => (STATES[S.kind] || STATES.home)[st].replace('موافقتك', 'موافقة الزبون').replace(/، يمكنك.*/, '');
  const inTab = (j) => (tab === 'closed' ? !!j.closed : !j.closed && (j.st === 'ready') === (tab === 'ready'));
  const jobHtml = (j) => { const w = who(j); const late = !j.closed && j.st !== 'ready' && j.due && j.due < S.today;
    return `<div class="job" data-j="${j.id}"><b>${j.no}${w.n ? `، ${esc(w.n)}` : ''}</b>${w.t ? `<p>${esc(w.t)}</p>` : ''}<span class="st ${j.st === 'no' || late ? 'no' : j.st}">${late ? `تأخر عن ${esc(dayText(j.due))}` : word(j.st)}</span>
      <p class="mut">${esc([!j.closed && !late && j.st !== 'ready' && j.due ? `الموعد ${near(j.due, S.today)}` : '', j.cost ? money(j.cost) : '', j.closed ? dateText(j.closed) : '', j.closed && j.days ? `ضمان حتى ${dateText(addDays(j.closed, j.days))}` : ''].filter(Boolean).join('، '))}</p>
      <div class="acts">${j.closed ? '' : j.st === 'ready' ? '<button class="b sm main" type="button" data-do="give">تم التسليم</button>' : S.kind === 'home' ? '<button class="b sm main" type="button" data-do="give">انتهى العمل</button>' : '<button class="b sm main" type="button" data-do="ready">جاهز</button>'}<button class="b sm" type="button" data-do="edit">تعديل</button>${w.p ? '<button class="b sm wa" type="button" data-do="tell">أخبر الزبون</button>' : ''}</div></div>`; };
  const jobsHtml = () => {
    const n = (k) => S.jobs.filter((j) => (k === 'closed' ? j.closed : !j.closed && (j.st === 'ready') === (k === 'ready'))).length; const home_ = S.kind === 'home';
    const list = S.jobs.filter(inTab).filter((j) => { const w = who(j); return !find || `${j.no} ${w.n || ''} ${w.t || ''} ${w.p || ''}`.includes(find); }).sort((x, y) => (tab === 'open' ? (x.due || '9').localeCompare(y.due || '9') || x.no - y.no : y.no - x.no));
    return `<div class="bar"><h2>الإيصالات</h2><button class="b sm main" type="button" data-do="add">إيصال جديد</button></div>
      ${S.jobs.length ? `<div class="tabs"${home_ ? ' style="grid-template-columns:1fr 1fr"' : ''}>${[['open', home_ ? 'الحالية' : 'قيد العمل'], ...(home_ && !n('ready') ? [] : [['ready', 'جاهزة']]), ['closed', 'المنتهية']].map(([k, w]) => `<button class="b sm" type="button" data-tab="${k}" aria-pressed="${k === tab}">${w} ${n(k)}</button>`).join('')}</div>${S.jobs.length > 6 ? `<label>بحث بالرقم أو الاسم<input id="jf" autocomplete="off" value="${esc(find)}"></label>` : ''}<div>${list.map(jobHtml).join('') || '<p class="mut">لا شيء هنا.</p>'}</div>`
    : `<p class="mut">${home_ ? 'حين تتفق مع زبون افتح له إيصالاً: يرى الموعد والسعر والضمان في رابط واحد.' : 'حين تستلم جهازاً أو سيارة افتح إيصالاً واكتب رقمه عليها: يعرف الزبون متى تجهز دون أن يتصل.'}</p>`}`; };
  const jobOf = (el) => { const b = el && el.closest('[data-j]'); return b && S.jobs.find((j) => j.id === Number(b.dataset.j)); };
  const dueCost = (j) => `<div class="two"><label>الموعد المتوقع<input name="due" type="date" min="${S.today}" max="${addDays(S.today, 365)}" value="${esc(j.due || '')}"></label><label>السعر (اختياري)<input name="cost" inputmode="numeric" dir="ltr" maxlength="15" value="${j.cost || ''}"></label></div>`;
  const people = (w) => `<label>اسم الزبون<input name="n" maxlength="60" autocomplete="off" value="${esc(w.n || '')}"></label><label>جواله (اختياري، لتخبره)<input name="p" type="tel" dir="ltr" maxlength="20" autocomplete="off" value="${esc(w.p || '')}"></label>
      <label>${S.kind === 'home' ? 'العمل' : S.kind === 'car' ? 'السيارة والعطل' : 'الجهاز والعطل'}<input name="t" maxlength="120" autocomplete="off" value="${esc(w.t || '')}"></label>`;
  const keepWho = (id, f, c) => { const p = normalizePhone(f.p.value); store.set(JOBS, { ...kept(), [id]: { n: clean(f.n.value, 60), p, t: clean(f.t.value, 120), c, s: S.card } }); };
  const badWho = (f) => { if (f.p.value.trim() && !okPhone(normalizePhone(f.p.value))) { formErr('رقم الزبون غير صحيح. صحّحه أو اتركه فارغاً.'); f.p.focus(); return true; } return false; };
  /** رسالة الحالة إلى الزبون. تُفتح بضغطة منه، فلا يمنعها المتصفح */
  const tell = (id, first = false) => {
    const j = S.jobs.find((x) => x.id === id); const w = who(j || {}); if (!j || !w.p) return;
    const until = j.st === 'done' && j.days ? `الضمان حتى ${dateText(addDays(j.closed, j.days))}` : '';
    const text = [`السلام عليكم${w.n ? ` ${w.n}` : ''}، من ${S.name}:`, w.t, `الحالة: ${STATES[S.kind][j.st]}`, !j.closed && j.st !== 'ready' && j.due ? `الموعد المتوقع: ${dayText(j.due)}` : '', j.cost ? `السعر: ${money(j.cost)}` : '', until, '', `إيصال رقم ${j.no}، تتابع حالته من هنا:`, `${location.origin}/islah/#t=${w.c}`].filter((x, i, a) => x || (a[i + 1] || '').startsWith('إيصال')).join('\n');
    open(first ? `إيصال رقم ${j.no}` : `أخبر ${esc(w.n || 'الزبون')}`, `${first && S.kind !== 'home' ? `<p>اكتب الرقم <b>${j.no}</b> على ${S.kind === 'car' ? 'ورقة في السيارة' : 'الجهاز'}.</p>` : ''}<p class="mut" style="white-space:pre-line">${esc(text.split('\n\n')[0])}</p><div class="acts"><a class="b wa" target="_blank" rel="noopener" href="${esc(waHref(w.p, text))}">${first ? 'أرسل الإيصال على واتساب' : 'أرسل على واتساب'}</a><button class="b" type="button" data-x>لاحقاً</button></div>`, () => {});
    $('.wa', dlg).addEventListener('click', () => setTimeout(() => dlg.close(), 300));
  };
  const move = async (j, o) => act('fx_move', { p_id: j.id, p_st: j.st, p_due: j.due, p_cost: j.cost, p_days: j.days, ...o });
  const JOB = {
    add: (el, w = {}) => {
      const code = newCode();   // الرمز نفسه في كل محاولة: انقطاع الاتصال لا يكرر الإيصال
      open('إيصال جديد', `${people(w)}${dueCost({})}<p class="mut">الاسم والرقم يبقيان على جوالك وحده ولا يُحفظان في الدليل.</p><div class="acts"><button class="b main">افتح الإيصال</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
        if (badWho(f)) return; const cost = amount(f.cost.value); if (cost === false) { formErr('السعر غير صحيح.'); return; }
        jobId = 0; const er = await act('fx_add', { p_code: code, p_due: f.due.value || null, p_cost: cost || null });
        if (er) { formErr(er); return; } if (!live) return;
        keepWho(jobId, f, code); tab = 'open'; find = ''; draw(); dlg.close(); say('فُتح الإيصال'); tell(jobId, true);
      });
    },
    ready: async (el) => { const j = jobOf(el); el.disabled = true; const er = await move(j, { p_st: 'ready' }); if (er) { el.disabled = false; say(er); return; } if (live) { say(`رقم ${j.no} جاهز`); tell(j.id); } },
    give: (el) => { const j = jobOf(el); open(`${S.kind === 'home' ? 'انتهاء العمل' : 'تسليم'} رقم ${j.no}`, `<label>السعر النهائي (اختياري)<input name="cost" inputmode="numeric" dir="ltr" maxlength="15" value="${j.cost || ''}"></label><label>الضمان<select name="days">${GUARD.map(([d, x]) => `<option value="${d}">${x}</option>`).join('')}</select></label><div class="acts"><button class="b main">${S.kind === 'home' ? 'انتهى' : 'تم التسليم'}</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const cost = amount(f.cost.value); if (cost === false) { formErr('السعر غير صحيح.'); return; }
      const er = await move(j, { p_st: 'done', p_cost: cost || null, p_days: Number(f.days.value) }); if (er) formErr(er); else if (live) { dlg.close(); say('انتقل إلى المنتهية'); tell(j.id); }
    }); },
    tell: (el) => tell(jobOf(el).id),
    edit: (el) => { const j = jobOf(el); const w = who(j); open(`إيصال رقم ${j.no}`, `<label>الحالة<select name="st">${Object.keys(STATES.dev).filter((k) => S.kind !== 'home' || k !== 'ready' || j.st === k).map((k) => `<option value="${k}"${k === j.st ? ' selected' : ''}>${word(k)}</option>`).join('')}</select></label>${dueCost(j)}<label>الضمان بعد التسليم<select name="days">${GUARD.map(([d, x]) => `<option value="${d}"${d === j.days ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
      ${w.c ? people(w) : '<p class="mut">فُتح هذا الإيصال من جهاز آخر، فاسم الزبون ورقمه هناك.</p>'}<div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button><button class="b bad" type="button" id="jd">حذف</button></div>`, async (f) => {
      if (w.c && badWho(f)) return; const cost = amount(f.cost.value); if (cost === false) { formErr('السعر غير صحيح.'); return; }
      const st = f.st.value; if (w.c) keepWho(j.id, f, w.c);
      const er = await move(j, { p_st: st, p_due: f.due.value || null, p_cost: cost || null, p_days: Number(f.days.value) }); if (er) { formErr(er); return; }
      if (live) { dlg.close(); say('حُفظ'); if (st !== j.st) tell(j.id); }
    });
    $('[name=due]', dlg).removeAttribute('min');   // موعد مضى لا يمنع حفظ غيره
    $('#jd', dlg).onclick = async () => { if (!(await ask(`حذف الإيصال رقم ${j.no}`, 'يختفي من لوحتك ويتوقف رابط الزبون.', 'حذف', true))) return; const er = await act('fx_drop', { p_id: j.id }); say(er || 'حُذف الإيصال'); }; },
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
    document.title = `طلبات ${S.name}`; const link = `${location.origin}/islah/#${S.key}`;
    box.innerHTML = `<div class="head"><div><h1>${esc(S.name)}</h1><p class="mut">${kindOf(S.kind).of}. <a href="/?l=${S.card}">البطاقة</a>، <a href="/sham/#s=${S.card}">شام كاش</a>${Object.keys(desks()).length > 1 ? '، <a href="#" data-do="all">لوحاتي</a>' : ''}</p></div><button class="b sm" type="button" data-do="set">إعدادات</button></div>
      ${statusHtml()}
      ${store.get(KEPT) ? '' : '<div class="note"><b>احفظ رابط لوحتك</b><p>لا توجد كلمة مرور. هذا الرابط وحده يعيد لك لوحتك إن غيّرت جوالك. لا ترسله لزبون.</p><div class="acts"><button class="b sm main" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="kept">حفظته</button></div></div>'}
      ${S.status === 'live' ? `<div class="card" id="jobs">${jobsHtml()}</div>` : ''}
      <details class="card"${S.asks || S.jobs.length ? '' : ' open'}><summary>كيف يصلك الطلب؟</summary><p>1. رسالة واتساب على <bdi dir="ltr">${esc(S.phone)}</bdi> فيها ${S.kind === 'home' ? 'العمل المطلوب وعنوان الزبون' : 'العطل ونوع الجهاز أو السيارة'}.<br>2. في آخرها رابط «جواب سريع»: الموعد، أو تحتاج تفاصيل، أو تعتذر.<br>3. حين تستلم العمل افتح إيصالاً، فيتابعه الزبون برابط.</p>
        <p class="mut" style="margin:10px 0">الطلبات نفسها لا تُحفظ في الدليل.</p><div class="acts"><a class="b sm" target="_blank" rel="noopener" href="/islah/#r=${pack([S.kind, 'زبون تجربة', S.phone, S.kind === 'car' ? 'كيا ريو 2008' : S.kind === 'dev' ? 'غسالة' : '', S.kind === 'car' ? 'ترتفع حرارتها' : S.kind === 'dev' ? 'لا تعصر' : 'حنفية تسرّب', '', S.kind === 'home' ? 1 : 0, 'بعد الظهر', 0, S.name, S.card, S.kind === 'home' ? 'عنوان للتجربة' : ''])}">جرّب صفحة الجواب</a></div></details>
      ${S.status === 'live' ? `<div class="card stack"><h2>رابط صفحتك لزبائنك</h2><div class="acts"><button class="b sm main" type="button" data-do="link">نسخ الرابط</button><a class="b sm wa" target="_blank" rel="noopener" href="${esc(`https://wa.me/?text=${encodeURIComponent(`${kindOf(S.kind).open}، ${S.name}:\n${link}`)}`)}">واتساب</a><a class="b sm" href="/islah/#${esc(S.key)}" target="_blank" rel="noopener">معاينة</a></div></div>` : ''}
      ${liveNote()}
      <details class="card"><summary>حسابي</summary><div class="acts"><button class="b sm" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="rotate">تغيير رابط لوحتي</button><button class="b sm bad" type="button" data-do="del">حذف الزر من بطاقتي</button></div></details>`;
  };
  const run = async (fn, args, msg) => { const er = await act(fn, args); if (er) say(er); else if (live && msg) say(msg); };
  const ACT = {
    set: () => open('الإعدادات', `<label>جوال واتساب العمل (تصله الطلبات ويراه الزبائن)<input name="phone" type="tel" dir="ltr" maxlength="20" value="${esc(S.phone)}"></label>
      <label>نوع العمل<select name="kind">${Object.entries(KINDS).map(([k, x]) => `<option value="${k}"${k === S.kind ? ' selected' : ''}>${x.of}</option>`).join('')}</select></label>
      <label>${kindOf(S.kind).brands}<input name="brands" maxlength="160" placeholder="${kindOf(S.kind).bph}" value="${esc(S.brands)}"></label>
      <label>ملاحظة للزبائن (اختياري)<input name="note" maxlength="160" placeholder="نجيب على الرسائل خلال وقت الدوام" value="${esc(S.note)}"></label>
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="visit"${S.visit ? ' checked' : ''}><span>نأتي إلى الزبون<small>يكتب عنوانه في رسالته</small></span></label>
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="paused"${S.paused ? ' checked' : ''}><span>إيقاف الطلبات مؤقتاً<small>يختفي الزر من بطاقتك حتى تعيده</small></span></label>
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const p_phone = normalizePhone(f.phone.value);
      if (!isMobile(p_phone)) { formErr(ERR.mobile); return; }
      const er = await act('fx_set', { p_phone, p_kind: f.kind.value, p_brands: toLatinDigits(f.brands.value), p_visit: f.visit.checked, p_note: toLatinDigits(f.note.value), p_paused: f.paused.checked });
      if (er) formErr(er); else if (live) { dlg.close(); say('حُفظت الإعدادات'); }
    }),
    send: () => run('fx_send', {}, 'وصل طلبك إلى الإدارة'),
    link: () => copy(`${location.origin}/islah/#${S.key}`, 'نُسخ رابط صفحتك'),
    keep: () => copy(`${location.origin}/islah/#a=${tok}`, 'نُسخ رابط لوحتك. احفظه ولا ترسله لأحد'),
    kept: () => { store.set(KEPT, 1); draw(); },
    all: () => { stop(); home(); },
    rotate: async () => { if (await ask('تغيير رابط لوحتك', 'استعمله إن وصل رابط لوحتك إلى غيرك. القديم يتوقف على كل الأجهزة، ورابط صفحتك للزبائن يبقى يعمل.', 'تغيير')) { store.del(KEPT); run('fx_rotate', {}, 'تغيّر الرابط. انسخ الجديد واحفظه'); } },
    del: async () => {
      if (!(await ask('حذف الزر من بطاقتي', 'يختفي الزر وتُحذف إيصالاتك نهائياً، وتتوقف روابطها عند الزبائن. بطاقتك في الدليل تبقى كما هي.', 'حذف نهائي', true))) return;
      const er = await act('fx_delete'); if (er) { say(er); return; }
      S.jobs = []; tidyJobs(); stop(); setDesk(S.card); store.del(KEPT); home(); say('حُذف الزر من بطاقتك');
    },
  };
  box.onclick = (e) => {
    const g = live && e.target.closest('[data-tab]'); if (g) { tab = g.dataset.tab; $('#jobs').innerHTML = jobsHtml(); return; }
    const b = live && e.target.closest('[data-do]'); if (b) { e.preventDefault(); (JOB[b.dataset.do] || ACT[b.dataset.do])(b); }
  };
  box.oninput = (e) => { if (e.target.id !== 'jf') return; find = clean(toLatinDigits(e.target.value), 60); $('#jobs').innerHTML = jobsHtml(); const n = $('#jf'); n.focus(); n.setSelectionRange(n.value.length, n.value.length); };
  if (S) { setDesk(S.card, tok); draw(); return; }
  loading();
  act('fx_me').then((er) => { if (!er && live && pre) { if (S.status === 'live') JOB.add(null, pre); else say(ERR.not_live); } if (er && live) failBox('تعذّر فتح لوحتك', er, () => { stop(); desk(tok, null, pre); }); });
}

// ─────────────── البداية ───────────────

/** لوحات هذا الجهاز وطلباته */
function home() {
  history.replaceState(null, '', location.pathname); clear();
  const ds = Object.entries(desks());
  if (ds.length === 1 && !myList().length && !tickets().length) { desk(ds[0][1]); return; }
  let live = true; stop = () => { live = false; };
  document.title = 'إصلاح';
  const draw = () => {
    const mine = myList(); const tk = tickets().filter((x) => /^[\w-]{22}$/.test(x.c));
    box.innerHTML = `<div class="head"><h1>${ds.length ? 'الطلبات' : 'طلباتي'}</h1></div>${ds.map(([c, t]) => `<div class="card bar"><h2 data-n="${esc(c)}">لوحة عملي</h2><a class="b main" href="#a=${esc(t)}">افتح</a></div>`).join('')}${tk.map((x) => `<div class="card bar"><div><h2>${esc(x.shop)}</h2><p class="mut">إيصال رقم ${esc(x.no)}</p></div><a class="b main" href="#t=${esc(x.c)}">الحالة</a></div>`).join('')}${mine.map(mineHtml).join('')}
      ${ds.length || mine.length || tk.length ? '' : '<div class="card stack"><p>لا طلبات محفوظة على هذا الجهاز.</p><p class="mut">لطلب إصلاح أو معلم افتح بطاقته في الدليل واضغط زر الطلب. وإن كنت صاحب مهنة فافتح بطاقتك واضغط «استقبل طلبات العمل من بطاقتك»، أو افتح رابط لوحتك الذي حفظته.</p></div>'}
      <div class="acts" style="margin-top:12px"><button class="b" type="button" id="find">من يستقبل الطلبات</button><a class="b" href="/?c=25">ورشات وحرفيون</a><a class="b" href="/?c=22">صيانة السيارات</a></div>`;
  };
  draw();
  box.onclick = (e) => { if (e.target.id === 'find') { others(null); return; } mineClick(e, () => { if (live) draw(); }); };
  ds.forEach(([c, t]) => call('fx_me', { p_token: t }).then((r) => { const n = live && box.querySelector(`[data-n="${c}"]`); if (r.ok && n) n.textContent = r.name; else if (r.error === 'not_found') setDesk(c); }));
}

/** من بطاقة الدليل: n رقم البطاقة (بموافقة الإدارة)، أو c رمز صاحب الرقم */
function enter({ card, owner }) {
  let live = true; stop = () => { live = false; };
  const fn = owner ? 'fx_card' : 'fx_ask';
  const go = async (p_go, p_phone = '', p_visit = false, p_brands = '') => {
    let r = null;
    // رابط صاحب الرقم لا يقول أي بطاقة: تُجرَّب لوحات هذا الجهاز ليعرف إن كانت لوحتها هنا
    for (const t of owner && !p_go ? [...Object.values(desks()), null] : [owner ? null : desks()[card] || null]) {
      r = await call(fn, { ...(owner ? { p_owner: owner } : { p_card: card }), p_token: t, p_phone, p_brands, p_visit, p_go });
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
    const K = kindOf(r.kind); const hm = r.kind === 'home';
    box.innerHTML = r.mode === 'take' ? `<form class="card stack"><h1>لوحتك مفتوحة على جهاز آخر</h1><p>لبطاقة «${esc(r.name)}» لوحة طلبات. فتحها هنا يوقفها على الجهاز الآخر، وتبقى إعداداتها كما هي.</p><p class="err" role="alert"></p><button class="b main full">افتحها هنا</button></form>`
      : `<form class="card stack"><h1>استقبل طلبات العمل من بطاقتك</h1><p>لبطاقة «${esc(r.name)}» في دليل حماة:</p><p>1. يصف الزبون ${hm ? 'العمل المطلوب وعنوانه' : 'العطل'} من بطاقتك، وتصلك رسالته على واتساب.<br>2. تجيبه بضغطات: الموعد والسعر التقريبي، أو تعتذر.<br>3. تفتح له إيصالاً برقم، فيعرف وحده ${hm ? 'الموعد والسعر والضمان' : 'متى يجهز'}.</p>
        <label>جوال واتساب العمل<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(r.phone || '')}"></label><label>${K.brands}<input name="brands" maxlength="160" placeholder="${K.bph}"></label><label class="opt"><input type="checkbox" name="visit"${hm ? ' checked' : ''}><span>نأتي إلى الزبون</span></label>${owner ? '' : '<p class="mut">يظهر الزر على البطاقة بعد موافقة إدارة الدليل.</p>'}<p class="err" role="alert"></p><button class="b main full">${owner ? 'ابدأ' : 'أرسل الطلب'}</button></form>`;
    $('form', box).onsubmit = async (e) => {
      e.preventDefault(); const f = e.target; const err = $('.err', f); const b = $('button', f); err.textContent = '';
      const ph = f.phone ? normalizePhone(f.phone.value) : '';
      if (f.phone && !isMobile(ph)) { err.textContent = ERR.mobile; f.phone.focus(); return; }
      b.disabled = true; const x = await go(true, ph, !!(f.visit && f.visit.checked), f.brands ? toLatinDigits(f.brands.value) : ''); b.disabled = false; if (x) err.textContent = errText(x.error);
    };
  };
  first();
}

let stop = () => {};
function clear() { box.onclick = null; box.oninput = null; box.onsubmit = null; }
function route() {
  stop(); stop = () => {}; clear(); if (dlg.open) dlg.close(); window.scrollTo(0, 0);
  const h = location.hash.slice(1); const m = h.match(/^([ancrt])=([\w-]+)$/);
  if (m && m[1] === 'n' && /^\d+$/.test(m[2])) enter({ card: Number(m[2]) });
  else if (m && m[1] === 'c') enter({ owner: m[2] });
  else if (m && m[1] === 'a') { history.replaceState(null, '', location.pathname); desk(m[2]); }
  else if (m && m[1] === 'r') reply(m[2]);
  else if (m && m[1] === 't') ticket(m[2]);
  else if (/^[\w-]{22}$/.test(h)) customer(h);
  else home();
}
window.addEventListener('hashchange', route);
route();
