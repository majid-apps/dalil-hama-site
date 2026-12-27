// «اطلب دواءك» (v1.39.0، migration 0046): برنامج مستقل للصيدليات، قواعد فصله في docs/PROGRAMS.md.
//   /dawa/#رمز       المريض: يكتب أدويته ويرسلها على واتساب
//   /dawa/#r=…       الصيدلي: صفحة جواب سريعة من رابط داخل رسالة المريض. ما بعد # لا يصل إلى أي خادم
//   /dawa/           لوحة الصيدلية المحفوظة على هذا الجهاز، أو طلبات المريض
//   /dawa/#n=رقم     «استقبل طلبات الدواء» من بطاقة: لا يظهر شيء قبل موافقة الإدارة
//   /dawa/#c=رمز     صاحب البطاقة برابط صاحب الرقم من الإدارة: بلا موافقة ثانية
//   /dawa/#a=رمز     فتح اللوحة على جهاز آخر
// الأدوية والاسم والرقم والعنوان والجواب لا تصل إلى الخادم: على جهاز المريض وفي واتساب فقط. لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, telHref, isMobile, normalizePhone, waHref, timeAgo } from '/assets/js/core.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const box = $('#box');
const dlg = $('#dlg');
const DESKS = 'dh:dawa';          // {رقم البطاقة: رمز اللوحة} على جهاز الصيدلي
const CARDS = 'dh:dawa-cards';    // أرقام بطاقاته: يظهر له فيها زر لوحته في الدليل (app.js)
const KEPT = 'dh:dawa-kept';
const MY = 'dh:dawa-my';          // طلبات المريض على جهازه
const ME = 'dh:dawa-me';
const DRAFT = 'dh:dawa-draft';    // ما كتبه ولم يرسله، أو ما نقله إلى صيدلية أخرى
const MAX = 10;
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً، أو اتصل بالصيدلية.',
  not_found: 'هذا الرابط لم يعد يعمل.',
  off: 'طلب الدواء متوقف حالياً. حاول لاحقاً أو اتصل بالصيدلية.',
  gone: 'لا تستقبل هذه البطاقة طلبات الدواء.',
  closed: 'اكتمل عدد الصيدليات المسموح حالياً.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09. تصل إليه طلبات المرضى على واتساب.',
  has_desk: 'لهذه البطاقة لوحة من جهاز آخر. إن كنت صاحبها فاطلب من إدارة الدليل رابطك الخاص.',
  not_yet: 'لم تبدأ هذه الصيدلية استقبال الطلبات بعد.',
  paused: 'أوقفت الصيدلية استقبال الطلبات مؤقتاً. اتصل بها أو اسأل صيدلية أخرى.',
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
const clean = (s, n = 80) => toLatinDigits(s).replace(/\s+/g, ' ').trim().slice(0, n);
const line = ([n, q]) => (q > 1 ? `${n} × ${q}` : n);
const money = (n) => `${fmtNum(n)} ل.س`;
/** يفتح واتساب من ضغطة المستخدم نفسها؛ وإن منع المتصفح النافذة ففي الصفحة نفسها */
const goWa = (phone, text) => { const u = waHref(phone, text); const w = window.open(u, '_blank'); if (w) w.opener = null; else location.href = u; };

// ─────────────── رابط الجواب: الطلب مضغوطاً في العنوان بعد # ───────────────

const pack = (o) => { let s = ''; new TextEncoder().encode(JSON.stringify(o)).forEach((b) => { s += String.fromCharCode(b); }); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
/** ما في الرابط كتبه غيرنا: يُقبل بشكله فقط، ويُهرَّب عند العرض */
function unpack(t) {
  try {
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    const [name, phone, items, rx, shop, home] = o;
    if (!/^\+?\d{9,15}$/.test(phone) || !Array.isArray(items)) return null;
    return { name: clean(name, 60), phone, items: items.slice(0, MAX).map(([n, q]) => [clean(n), Math.min(20, Math.max(1, Number(q) || 1))]).filter(([n]) => n), rx: !!rx, shop: clean(shop, 120), home: !!home };
  } catch { return null; }
}

// ─────────────── المريض ───────────────

const myList = () => (Array.isArray(store.get(MY)) ? store.get(MY) : []);
const what = (b) => [...b.items.map(line), b.rx ? 'حسب الراشيتا' : ''].filter(Boolean);
const mineHtml = (b) => `<div class="card" data-id="${b.id}"><h2>${esc(b.shop)}</h2><p class="mut">أُرسل ${esc(timeAgo(new Date(b.id).toISOString()))}. الجواب يصلك على واتساب.</p>
  <ul class="list">${what(b).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>${b.rx ? '<p class="mut" style="margin-top:8px">أرسل صورة الراشيتا في المحادثة نفسها.</p>' : ''}
  <div class="acts" style="margin-top:12px"><button class="b main" type="button" data-m="other">غير متوفر؟ اسأل صيدلية أخرى</button><button class="b" type="button" data-m="again">اطلبه مرة أخرى</button><a class="b wa" target="_blank" rel="noopener" href="${esc(waHref(b.to, ''))}">واتساب الصيدلية</a><button class="b" type="button" data-m="hide">إخفاء</button></div></div>`;
/** أزرار بطاقة الطلب. after(خبر): يعيد رسم الصفحة */
function mineClick(e, after) {
  const el = e.target.closest('[data-m]'); if (!el) return;
  const id = Number(el.closest('[data-id]').dataset.id); const b = myList().find((x) => x.id === id); if (!b) return;
  if (el.dataset.m === 'hide') { store.set(MY, myList().filter((x) => x.id !== id)); after(); return; }
  store.set(DRAFT, { items: b.items, rx: b.rx });
  if (el.dataset.m === 'other') others(b.key);
  else if (location.hash === `#${b.key}`) after('again'); else location.hash = b.key;
}
/** صيدليات أخرى تستقبل الطلبات؛ ما كتبه المريض ينتقل معه */
async function others(key) {
  const r = await call('ph_near', { p_key: key });
  if (!r.ok) { say(errText(r.error)); return; }
  open('اسأل صيدلية أخرى', `<p class="mut" style="margin-bottom:8px">${r.list.length ? 'ما كتبته ينتقل معك، ولا يُرسل حتى تضغط الإرسال.' : 'لا توجد صيدلية أخرى تستقبل الطلبات من الدليل الآن. اتصل بالصيدليات القريبة منك.'}</p>
    ${r.list.map((x) => `<a class="out" href="#${esc(x.key)}"><b>${esc(x.name)}</b><small>${esc([x.address, x.deliver ? 'توصيل إلى المنزل' : ''].filter(Boolean).join('، '))}</small></a>`).join('')}
    <div class="acts" style="margin-top:12px"><a class="b" href="/?c=4">كل الصيدليات</a><button class="b" type="button" data-x>رجوع</button></div>`, () => {});
}

function patient(key) {
  let live = true; let v = null; stop = () => { live = false; };
  const rowHtml = ([n, q] = ['', 1], i = 0) => `<div class="med"><label>${i ? 'دواء آخر' : 'اسم الدواء وعياره'}<input name="n" maxlength="80" autocomplete="off" placeholder="${i ? '' : 'كما هو مكتوب على العلبة'}" value="${esc(n)}"></label><label>العدد<select name="q">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20].map((k) => `<option${k === q ? ' selected' : ''}>${k}</option>`).join('')}</select></label></div>`;
  const read = () => $$('.med', box).map((r) => [clean($('[name=n]', r).value), Number($('[name=q]', r).value)]).filter(([n]) => n);
  const draw = () => {
    const d = store.get(DRAFT) || {}; const me = store.get(ME) || {}; const items = Array.isArray(d.items) && d.items.length ? d.items : [['', 1]];
    const mine = myList().filter((b) => b.key === key).slice(0, 3); document.title = `دواء من ${v.name}`;
    box.innerHTML = `<div class="head"><div><h1>${esc(v.name)}</h1>${v.address ? `<p class="mut">${esc(v.address)}</p>` : ''}</div><a class="b sm" href="${telHref(v.phone)}">اتصال</a></div>
      ${mine.map(mineHtml).join('')}
      ${v.live ? '' : `<div class="note"><b>معاينة</b><p>${ERR.not_yet}</p></div>`}${v.note ? `<div class="note">${esc(v.note)}</div>` : ''}
      ${v.paused ? `<div class="card stack"><p>${ERR.paused}</p><button class="b main" type="button" id="other">اسأل صيدلية أخرى</button></div>` : `<form class="card" id="f"><h2 style="margin-bottom:12px">ما الدواء الذي تسأل عنه؟</h2>
        <div id="meds">${items.map(rowHtml).join('')}</div><button class="b sm" type="button" id="more">إضافة دواء</button>
        <label class="opt" style="margin-top:14px"><input type="checkbox" name="rx"${d.rx ? ' checked' : ''}><span>معي راشيتا<small>ترسل صورتها على واتساب بعد الطلب</small></span></label>
        ${v.deliver ? '<label class="opt" style="margin-top:12px"><input type="checkbox" name="home"><span>أريد توصيله إلى المنزل<small>قد تكون له أجرة. تؤكدها الصيدلية</small></span></label><label id="ad" style="margin-top:12px" hidden>العنوان<input name="addr" maxlength="160" placeholder="الحي، الشارع، قرب معلم معروف، الطابق"></label>' : ''}
        <label style="margin-top:14px">الاسم<input name="name" maxlength="60" autocomplete="name" value="${esc(me.name || '')}"></label>
        <label>رقم الجوال (يصلك الجواب عليه)<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(me.phone || '')}"></label>
        <p class="err" role="alert"></p><button class="b main full">أرسل على واتساب</button>
        <p class="mut" style="margin-top:12px">ما تكتبه لا يُحفظ في الدليل. يصل إلى الصيدلية وحدها. الدواء الذي يحتاج وصفة لا يُصرف دونها، ولا تغيّر دواءك أو جرعتك قبل سؤال طبيبك أو الصيدلي.</p></form>`}
      ${payHtml(v.card)}
      <p class="mut" style="text-align:center"><a href="/?l=${v.card}">بطاقة الصيدلية في دليل حماة</a></p>`;
  };
  const keep = () => { const f = $('#f'); if (f) store.set(DRAFT, { items: read(), rx: f.rx.checked }); };
  box.oninput = (e) => { if (e.target.name === 'home') $('#ad').hidden = !e.target.checked; keep(); };
  box.onclick = (e) => {
    if (e.target.id === 'more') { const n = $$('.med').length; if (n >= MAX) { say(`حتى ${MAX} أدوية في الطلب الواحد`); return; } $('#meds').insertAdjacentHTML('beforeend', rowHtml(undefined, n)); $$('[name=n]').pop().focus(); return; }
    if (e.target.id === 'other') { others(key); return; }
    mineClick(e, (w) => { if (!live) return; draw(); if (w && $('#f')) { $('#f').scrollIntoView({ behavior: 'smooth' }); say('راجع الطلب ثم أرسله'); } });
  };
  box.onsubmit = (e) => {
    e.preventDefault(); const f = e.target; const err = $('.err', f); const bad = (t, el) => { err.textContent = t; el.focus(); };
    err.textContent = '';
    const items = read(); const rx = f.rx.checked; const name = clean(f.name.value, 60); const phone = normalizePhone(f.phone.value);
    const home = !!(f.home && f.home.checked); const addr = home ? clean(f.addr.value, 160) : '';
    if (!items.length && !rx) { bad('اكتب اسم الدواء، أو علّم «معي راشيتا».', $('[name=n]', f)); return; }
    if (name.length < 2) { bad('اكتب اسمك.', f.name); return; }
    if (!/^\+?\d{9,15}$/.test(phone)) { bad('اكتب رقم جوال صحيحاً ليصلك الجواب.', f.phone); return; }
    if (home && addr.length < 5) { bad('اكتب عنوان المنزل.', f.addr); return; }
    if (!v.live) { err.textContent = ERR.not_yet; return; }
    store.set(ME, { name, phone });
    const b = { id: Date.now(), key, shop: v.name, to: v.phone, items, rx };
    goWa(v.phone, ['السلام عليكم، أسأل عن هذا الدواء:', ...items.map((x) => `- ${line(x)}`), rx ? 'معي راشيتا، وأرسل صورتها بعد هذه الرسالة.' : '', home ? `التوصيل إلى: ${addr}` : '',
      `الاسم: ${name}`, `الهاتف: ${phone}`, '', 'من دليل حماة. للصيدلي، جواب سريع بضغطتين:', `${location.origin}/dawa/#r=${pack([name, phone, items, rx ? 1 : 0, v.name, home ? 1 : 0])}`].filter((x, i, a) => x || a[i + 1] === 'من دليل حماة. للصيدلي، جواب سريع بضغطتين:').join('\n'));
    call('ph_count', { p_key: key }, { keepalive: true });
    store.set(MY, [b, ...myList()].slice(0, 15)); store.del(DRAFT); draw(); window.scrollTo(0, 0);
  };
  const load = async () => {
    const r = await call('ph_view', { p_key: key }); if (!live) return;
    if (r.ok) { v = r; draw(); } else failBox('تعذّر فتح الصفحة', errText(r.error), () => { loading(); load(); });
  };
  loading(); load();
}

// ─────────────── جواب الصيدلي: كله على جهازه ───────────────

function reply(t) {
  stop = () => {}; const o = unpack(t); document.title = 'جواب سريع';
  if (!o) { failBox('هذا الرابط غير مكتمل', 'افتحه من رسالة المريض نفسها، أو أجبه على واتساب مباشرة.'); return; }
  const item = ([n, q], i) => `<div class="item" data-i="${i}">${n ? `<b>${esc(line([n, q]))}</b>` : `<label>اسم الدواء<input data-n maxlength="80"></label>`}
    <div class="seg">${[['y', 'متوفر'], ['n', 'غير متوفر'], ['a', 'يوجد بديل']].map(([k, w]) => `<label><input type="radio" name="s${i}" value="${k}"><span>${w}</span></label>`).join('')}</div>
    <label data-alt hidden>اسم البديل<input data-a maxlength="80"></label><label data-pr hidden>${q > 1 ? `سعر الـ${q} معاً` : 'السعر'} (اختياري)<input data-p inputmode="numeric" dir="ltr" maxlength="12"></label></div>`;
  let items = o.items.length ? [...o.items] : [['', 1]];
  box.innerHTML = `<div class="head"><div><h1>طلب ${esc(o.name || 'مريض')}</h1><p class="mut">${esc(o.shop)}</p></div><a class="b sm" href="${telHref(o.phone)}">اتصال</a></div>
    <form class="card">${o.rx ? '<p class="mut" style="margin-bottom:10px">معه راشيتا، يرسل صورتها في المحادثة.</p>' : ''}<div id="items">${items.map(item).join('')}</div>
      <div class="acts" style="margin-bottom:14px"><button class="b sm" type="button" id="all">الكل متوفر</button><button class="b sm" type="button" id="more">إضافة دواء</button></div>
      <label>ملاحظة (اختياري)<input name="note" maxlength="200" placeholder="${o.home ? 'التوصيل خلال ساعة' : 'نحن مفتوحون حتى المساء'}"></label>
      <p class="err" role="alert"></p><button class="b main full">أرسل الجواب على واتساب</button><p class="mut" style="margin-top:12px">لا يُحفظ شيء من هذه الصفحة. البديل بمسؤولية الصيدلي وموافقة المريض.</p></form>`;
  const show = (r) => { const s = ($('input[type=radio]:checked', r) || {}).value; $('[data-alt]', r).hidden = s !== 'a'; $('[data-pr]', r).hidden = !s || s === 'n'; };
  box.onclick = (e) => {
    if (e.target.id === 'all') $$('.item').forEach((r) => { $('[value=y]', r).checked = true; show(r); });
    if (e.target.id === 'more' && items.length < MAX + 5) { items = [...items, ['', 1]]; $('#items').insertAdjacentHTML('beforeend', item(['', 1], items.length - 1)); }
  };
  box.oninput = (e) => { if (e.target.type === 'radio') show(e.target.closest('.item')); };
  box.onsubmit = (e) => {
    e.preventDefault(); const err = $('.err', box); err.textContent = ''; const out = []; let sum = 0; let priced = 0; let have = 0;
    const bad = (m, el) => { err.textContent = m; if (el) el.focus(); };
    for (const r of $$('.item')) {
      const it = items[Number(r.dataset.i)]; const n = it[0] ? line(it) : clean($('[data-n]', r).value); const s = ($('input[type=radio]:checked', r) || {}).value;
      if (!n && !s) continue;
      if (!n) { bad('اكتب اسم الدواء.', $('[data-n]', r)); return; }
      if (!s) { bad(`اختر الجواب: ${n}`, $('input[type=radio]', r)); return; }
      const alt = clean($('[data-a]', r).value); const raw = whole($('[data-p]', r).value);
      if (s === 'a' && !alt) { bad(`اكتب اسم البديل: ${n}`, $('[data-a]', r)); return; }
      if (s !== 'n' && raw && !/^[1-9]\d{0,8}$/.test(raw)) { bad(`السعر غير صحيح: ${n}`, $('[data-p]', r)); return; }
      if (s !== 'n') { have += 1; if (raw) { priced += 1; sum += Number(raw); } }
      const p = s !== 'n' && raw ? `، ${money(Number(raw))}` : '';
      out.push(s === 'y' ? `✅ ${n}: متوفر${p}` : s === 'n' ? `❌ ${n}: غير متوفر` : `🔄 ${n}: غير متوفر، والبديل ${alt}${p}`);
    }
    if (!out.length) { bad('اختر الجواب أولاً.'); return; }
    goWa(o.phone, [`السلام عليكم${o.name ? ` ${o.name}` : ''}، جواب ${o.shop || 'الصيدلية'}:`, ...out, priced > 1 && priced === have ? `المجموع: ${money(sum)}` : '', clean(e.target.note.value, 200),
      have < out.length ? `للسؤال في صيدلية أخرى: ${location.origin}/dawa/` : ''].filter(Boolean).join('\n'));
  };
}

// ─────────────── الصيدلية ───────────────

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
    if (S.status === 'sent') return '<div class="note"><b>وصل طلبك إلى إدارة الدليل</b><p>يظهر زر «اطلب دواءك» على بطاقتك بعد الموافقة، وقد نتصل بك للتأكد.</p></div>';
    if (S.status === 'refused') return '<div class="note"><b>لم يُفعَّل الزر</b><p>لم توافق الإدارة. تواصل معها إن كنت صاحب الصيدلية، أو أرسل من جديد.</p><div class="acts"><button class="b main" type="button" data-do="send">أرسل من جديد</button></div></div>';
    return S.paused ? '<div class="note"><b>الطلبات متوقفة مؤقتاً</b><p>الزر مخفي عن المرضى. شغّله من الإعدادات.</p></div>'
      : '';
  };
  /** للعلم فقط: آخر اللوحة */
  const liveNote = () => (S.status === 'sent' || S.status === 'refused' || S.paused ? '' : `<div class="note"><b>بطاقتك تستقبل طلبات الدواء</b><p>${S.asks ? `عدد الطلبات حتى الآن: ${fmtNum(S.asks)}.` : 'لم يصل طلب بعد.'}</p></div>`);
  const draw = () => {
    document.title = `طلبات ${S.name}`; const link = `${location.origin}/dawa/#${S.key}`;
    box.innerHTML = `<div class="head"><div><h1>${esc(S.name)}</h1><p class="mut">لوحة طلبات الدواء. <a href="/?l=${S.card}">البطاقة</a>، <a href="/sham/#s=${S.card}">شام كاش</a>${Object.keys(desks()).length > 1 ? '، <a href="#" data-do="all">لوحاتي</a>' : ''}</p></div><button class="b sm" type="button" data-do="set">إعدادات</button></div>
      ${statusHtml()}
      ${store.get(KEPT) ? '' : '<div class="note"><b>احفظ رابط لوحتك</b><p>لا توجد كلمة مرور. هذا الرابط وحده يعيد لك لوحتك إن غيّرت جوالك. لا ترسله لمريض.</p><div class="acts"><button class="b sm main" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="kept">حفظته</button></div></div>'}
      <div class="card stack"><h2>كيف يصلك الطلب؟</h2><p>1. رسالة واتساب على <bdi dir="ltr">${esc(S.phone)}</bdi> فيها الأدوية واسم المريض.<br>2. في آخرها رابط «جواب سريع»: تعلّم المتوفر والبديل والسعر.<br>3. يرجع الجواب جاهزاً إلى واتساب المريض.</p>
        <p class="mut">التوصيل: ${S.deliver ? 'نعم' : 'لا'}. الطلبات نفسها لا تُحفظ في الدليل.</p><div class="acts"><a class="b sm" target="_blank" rel="noopener" href="/dawa/#r=${pack(['مريض تجربة', S.phone, [['دواء للتجربة', 2], ['دواء ثانٍ', 1]], 0, S.name, 0])}">جرّب صفحة الجواب</a></div></div>
      ${S.status === 'live' ? `<div class="card stack"><h2>رابط صفحتك لمرضاك</h2><div class="acts"><button class="b sm main" type="button" data-do="link">نسخ الرابط</button><a class="b sm wa" target="_blank" rel="noopener" href="${esc(`https://wa.me/?text=${encodeURIComponent(`اسأل عن دوائك في ${S.name}:\n${link}`)}`)}">واتساب</a><a class="b sm" href="/dawa/#${esc(S.key)}" target="_blank" rel="noopener">معاينة</a></div></div>` : ''}
      ${liveNote()}
      <details class="card"><summary>حسابي</summary><div class="acts"><button class="b sm" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="rotate">تغيير رابط لوحتي</button><button class="b sm bad" type="button" data-do="del">حذف الزر من بطاقتي</button></div></details>`;
  };
  const run = async (fn, args, msg) => { const er = await act(fn, args); if (er) say(er); else if (live && msg) say(msg); };
  const ACT = {
    set: () => open('الإعدادات', `<label>جوال واتساب الصيدلية (تصله الطلبات ويراه المرضى)<input name="phone" type="tel" dir="ltr" maxlength="20" value="${esc(S.phone)}"></label>
      <label>ملاحظة للمرضى (اختياري)<input name="note" maxlength="160" placeholder="نجيب على الرسائل خلال وقت الدوام" value="${esc(S.note)}"></label>
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="deliver"${S.deliver ? ' checked' : ''}><span>نوصل إلى المنزل<small>يكتب المريض عنوانه في رسالته</small></span></label>
      <label class="opt" style="margin-bottom:12px"><input type="checkbox" name="paused"${S.paused ? ' checked' : ''}><span>إيقاف الطلبات مؤقتاً<small>يختفي الزر من بطاقتك حتى تعيده</small></span></label>
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      const p_phone = normalizePhone(f.phone.value);
      if (!isMobile(p_phone)) { formErr(ERR.mobile); return; }
      const er = await act('ph_set', { p_phone, p_deliver: f.deliver.checked, p_note: f.note.value, p_paused: f.paused.checked });
      if (er) formErr(er); else if (live) { dlg.close(); say('حُفظت الإعدادات'); }
    }),
    send: () => run('ph_send', {}, 'وصل طلبك إلى الإدارة'),
    link: () => copy(`${location.origin}/dawa/#${S.key}`, 'نُسخ رابط صفحتك'),
    keep: () => copy(`${location.origin}/dawa/#a=${tok}`, 'نُسخ رابط لوحتك. احفظه ولا ترسله لأحد'),
    kept: () => { store.set(KEPT, 1); draw(); },
    all: () => { stop(); home(); },
    rotate: async () => { if (await ask('تغيير رابط لوحتك', 'استعمله إن وصل رابط لوحتك إلى غيرك. القديم يتوقف على كل الأجهزة، ورابط صفحتك للمرضى يبقى يعمل.', 'تغيير')) { store.del(KEPT); run('ph_rotate', {}, 'تغيّر الرابط. انسخ الجديد واحفظه'); } },
    del: async () => {
      if (!(await ask('حذف الزر من بطاقتي', 'يختفي زر «اطلب دواءك» نهائياً. بطاقتك في الدليل تبقى كما هي.', 'حذف نهائي', true))) return;
      const er = await act('ph_delete'); if (er) { say(er); return; }
      stop(); setDesk(S.card); store.del(KEPT); home(); say('حُذف الزر من بطاقتك');
    },
  };
  box.onclick = (e) => { const b = live && e.target.closest('[data-do]'); if (b) { e.preventDefault(); ACT[b.dataset.do](); } };
  if (S) { setDesk(S.card, tok); draw(); return; }
  loading();
  act('ph_me').then((er) => { if (er && live) failBox('تعذّر فتح لوحتك', er, () => { stop(); desk(tok); }); });
}

// ─────────────── البداية ───────────────

/** لوحات هذا الجهاز وطلباته */
function home() {
  history.replaceState(null, '', location.pathname); clear();
  const ds = Object.entries(desks());
  if (ds.length === 1 && !myList().length) { desk(ds[0][1]); return; }
  let live = true; stop = () => { live = false; };
  document.title = 'طلب الدواء';
  const draw = () => {
    const mine = myList();
    box.innerHTML = `<div class="head"><h1>${ds.length ? 'الطلبات' : 'أدويتي'}</h1></div>${ds.map(([c, t]) => `<div class="card bar"><h2 data-n="${esc(c)}">لوحة صيدليتي</h2><a class="b main" href="#a=${esc(t)}">افتح</a></div>`).join('')}${mine.map(mineHtml).join('')}
      ${ds.length || mine.length ? '' : '<div class="card stack"><p>لا طلبات محفوظة على هذا الجهاز.</p><p class="mut">لطلب دواء افتح بطاقة الصيدلية في الدليل واضغط «اطلب دواءك». وإن كنت صاحب صيدلية فافتح بطاقتك واضغط «استقبل طلبات الدواء»، أو افتح رابط لوحتك الذي حفظته.</p></div>'}
      <div class="acts" style="margin-top:12px"><button class="b" type="button" id="find">صيدليات تستقبل الطلبات</button><a class="b" href="/?c=4">كل الصيدليات</a></div>`;
  };
  draw();
  box.onclick = (e) => { if (e.target.id === 'find') { others(null); return; } mineClick(e, () => { if (live) draw(); }); };
  ds.forEach(([c, t]) => call('ph_me', { p_token: t }).then((r) => { const n = live && box.querySelector(`[data-n="${c}"]`); if (r.ok && n) n.textContent = r.name; else if (r.error === 'not_found') setDesk(c); }));
}

/** من بطاقة الدليل: n رقم البطاقة (بموافقة الإدارة)، أو c رمز صاحب الرقم */
function enter({ card, owner }) {
  let live = true; stop = () => { live = false; };
  const fn = owner ? 'ph_card' : 'ph_ask';
  const go = async (p_go, p_phone = '', p_deliver = false) => {
    let r = null;
    // رابط صاحب الرقم لا يقول أي بطاقة: تُجرَّب لوحات هذا الجهاز ليعرف إن كانت لوحتها هنا
    for (const t of owner && !p_go ? [...Object.values(desks()), null] : [owner ? null : desks()[card] || null]) {
      r = await call(fn, { ...(owner ? { p_owner: owner } : { p_card: card }), p_token: t, p_phone, p_deliver, p_go });
      if (r.key && !r.token) r.token = t;
      if (r.mode === 'link') r = await call(fn, { p_owner: owner, p_token: t, p_go: true }).then((x) => (x.ok ? { ...x, token: t } : x));
      if (r.key || !r.ok) break;
    }
    if (!live) return '';
    if (r.ok && r.key) { history.replaceState(null, '', location.pathname); stop(); clear(); desk(r.token, r); return ''; }
    if (!r.ok) return r;
    form(r); return '';
  };
  const first = async () => { loading(); const r = await go(false); if (r) failBox('طلب الدواء', errText(r.error), r.error && !['rate', 'off'].includes(r.error) ? null : first); };
  const form = (r) => {
    box.innerHTML = r.mode === 'take' ? `<form class="card stack"><h1>لوحتك مفتوحة على جهاز آخر</h1><p>لبطاقة «${esc(r.name)}» لوحة طلبات. فتحها هنا يوقفها على الجهاز الآخر، وتبقى إعداداتها كما هي.</p><p class="err" role="alert"></p><button class="b main full">افتحها هنا</button></form>`
      : `<form class="card stack"><h1>استقبل طلبات الدواء</h1><p>لبطاقة «${esc(r.name)}» في دليل حماة:</p><p>1. يكتب المريض أدويته من بطاقتك، أو يخبرك أن معه راشيتا.<br>2. تصلك رسالته على واتساب.<br>3. تجيبه بضغطات: متوفر، غير متوفر، أو يوجد بديل.</p>
        <label>جوال واتساب الصيدلية<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(r.phone || '')}"></label><label class="opt"><input type="checkbox" name="deliver"><span>نوصل إلى المنزل</span></label>${owner ? '' : '<p class="mut">يظهر الزر على البطاقة بعد موافقة إدارة الدليل.</p>'}<p class="err" role="alert"></p><button class="b main full">${owner ? 'ابدأ' : 'أرسل الطلب'}</button></form>`;
    $('form', box).onsubmit = async (e) => {
      e.preventDefault(); const f = e.target; const err = $('.err', f); const b = $('button', f); err.textContent = '';
      const ph = f.phone ? normalizePhone(f.phone.value) : '';
      if (f.phone && !isMobile(ph)) { err.textContent = ERR.mobile; f.phone.focus(); return; }
      b.disabled = true; const x = await go(true, ph, !!(f.deliver && f.deliver.checked)); b.disabled = false; if (x) err.textContent = errText(x.error);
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
  else if (/^[\w-]{22}$/.test(h)) patient(h);
  else home();
}
window.addEventListener('hashchange', route);
route();
