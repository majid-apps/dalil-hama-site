// «أسعار المحل» (v1.32.0، migration 0041): /asaar/ — برنامج مستقل برابط خاص، لا زر له في الدليل
//   /asaar/            صاحب المحل: حساب جديد، أو لوحته المحفوظة على هذا الجهاز
//   /asaar/#a=رمز      فتح لوحة المحل على جهاز آخر
//   /asaar/#رمز        الزبون أو الموظف: الأسعار بالليرة فقط وحساب الفاتورة (الدولار وسعر الصرف لا يصلان إلى صفحته أصلاً)
//   /asaar/#c=رمز      صاحب بطاقة في الدليل (برمز رابط صاحب الرقم): يفتح لوحته ويربطها ببطاقته
//   /asaar/#i          فاتورة من لوحة صاحب المحل
//   /asaar/#n=رقم      «هل تريد إضافة بضاعتك؟» من بطاقة في الدليل: يضيف بضاعته ثم يطلب نشرها، وتوافق الإدارة (v1.34.0، migration 0042)
// الرمز بعد # فلا يصل إلى سجلات الخادم.
import { rpc, esc, toLatinDigits, normalize, fmtNum, timeAgo, store, telHref, isMobile, normalizePhone, waHref } from './core.js';
import { qr } from './qr.js?v=1';

const $ = (s, r = document) => r.querySelector(s);
const box = $('#box');
const dlg = $('#dlg');
const MINE = 'dh:asaar';            // رمز صاحب المحل على هذا الجهاز
const CARD = 'dh:asaar-card';       // رقم بطاقته في الدليل: يظهر له فيها زر «محلي» (app.js)
const CART = 'dh:asaar-cart';
const ME = 'dh:asaar-me';           // اسم الزبون ورقمه وعنوانه على جهازه وحده، لطلبه القادم
const KEPT = 'dh:asaar-kept';       // أكّد أنه حفظ رابط لوحته
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول بعد قليل.',
  not_found: 'هذا الرابط لم يعد يعمل. اطلب رابطاً جديداً من صاحب المحل.',
  closed: 'اكتمل عدد المحلات المسموح حالياً.',
  name: 'اكتب اسم المحل (حرفان على الأقل).',
  phone: 'رقم الهاتف غير صحيح.',
  rate_bad: 'اكتب سعر صرف صحيحاً.',
  item_name: 'اسم المادة ناقص أو طويل جداً.',
  usd: 'اكتب سعراً صحيحاً أكبر من صفر.',
  mobile: 'اكتب رقم جوال صحيحاً يبدأ بـ09. تصل إليه طلبات الزبائن.',
  empty: 'أضف مادة واحدة على الأقل مع سعرها. مواد الدولار تحتاج سعر الصرف.',
  taken: 'لهذه البطاقة بضاعة من جهاز آخر. إن كنت صاحبها فاطلب من إدارة الدليل رابطك الخاص.',
  card_gone: 'هذه البطاقة غير منشورة في الدليل.',
  order_bad: 'تحقق من رمز شام كاش (أحرف إنكليزية وأرقام فقط) ومن طول الملاحظة.',
  dup: 'يوجد مادة أخرى بهذا الاسم.',
  gone: 'هذه المادة حُذفت من جهاز آخر.',
  label: 'اكتب اسماً للرابط، مثل «الموظفون».',
  owner: 'هذا الرابط لم يعد يعمل. اطلب من إدارة الدليل رابطاً جديداً.',
  expired: 'انتهت مدة هذا الرابط. اطلب من إدارة الدليل رابطاً جديداً.',
};
const errText = (e, S) => (e === 'items_full' ? `الحد ${fmtNum(S.max_items)} مادة. احذف مادة لا تحتاجها ثم أضف.`
  : e === 'links_full' ? `الحد ${fmtNum(S.max_links)} رابطاً. احذف رابطاً لا تحتاجه ثم أضف.` : ERR[e] || 'تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.');
let sayT;
function say(t) { const n = $('#say'); n.textContent = t; n.classList.add('on'); clearTimeout(sayT); sayT = setTimeout(() => n.classList.remove('on'), 2600); }

/** عدد مكتوب بأي صيغة (١٣٬٠٠٠ · 13,000 · 1.5 · 1,5) ← رقم، أو null. في سعر الصرف «13.000» تعني ثلاثة عشر ألفاً */
export function num(v, thousands = false) {
  let t = toLatinDigits(v).replace(/[\s$٬\u200e\u200f]/g, '').replace(/٫/g, '.').replace(/،/g, ',');
  t = t.replace(/,(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
  if (thousands && /^\d{1,3}(?:\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  return /^(?:\d+\.?\d*|\.\d+)$/.test(t) && Number(t) > 0 ? Number(t) : null;
}
const usdOut = (n) => String(Number(Number(n).toFixed(4)));   // بلا صيغة أُسّية تصل إلى الخادم
const syp = (n, cur) => `${fmtNum(n)} <small>${esc(cur)}</small>`;
/** السعر المكتوب ← ما يُرسل: {lira} أو {usd}، أو null. بالليرة «25.000» خمسة وعشرون ألفاً */
function price(v, cur) {
  const n = num(v, cur === 'lira');
  if (!n) return null;
  const t = cur === 'lira' ? String(Math.round(n * 100) / 100) : usdOut(n);
  return t === '0' || /e/.test(t) ? null : { [cur]: t };
}
/** قائمة ملصوقة: كل سطر «الاسم السعر» */
export function lines(t, cur = 'usd') {
  const ok = []; const bad = [];
  for (const l of String(t).split('\n').map((x) => x.trim()).filter(Boolean)) {
    const m = toLatinDigits(l).match(/^(.*?[^\s:=،,\t–-])[\s:=،,\t–-]+\$?\s*(\d[\d.,٫٬]*)\s*(?:\$|دولار|USD|ل\.?\s?س\.?|ليرة)?$/i);
    const p = m && price(m[2], cur);
    if (p) ok.push({ name: m[1].trim(), unit: '', ...p }); else bad.push(l);
  }
  return { ok, bad };
}
async function copy(t, msg) {
  try { await navigator.clipboard.writeText(t); say(msg); } catch {
    open('انسخ الرابط', `<label>اضغط مطولاً على الرابط ثم «نسخ»<input dir="ltr" readonly value="${esc(t)}"></label><button class="b full" data-x type="button">إغلاق</button>`);
    $('input', dlg).select();
  }
}
const now = () => new Date().toLocaleString('ar-SY-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });
/** طباعة ورقة وحدها دون بقية الصفحة */
function print(html) { $('#paper').innerHTML = html; window.print(); }

/** لوحة QR: صورة فيها اسم المحل والرمز، تُعرض للمسح أو تُحفظ أو تُطبع وتُعلَّق */
async function showQr(name, token) {
  const m = qr(viewUrl(token)); const W = 900; const top = 190;
  const c = document.createElement('canvas'); c.width = W; c.height = 1080;
  const g = c.getContext('2d');
  await Promise.all(['700 60px Plex', '400 36px Plex'].map((f) => document.fonts.load(f, 'أسعار A1'))).catch(() => {});
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, c.height);
  g.fillStyle = '#0a3a35'; g.textAlign = 'center'; g.direction = 'rtl';
  g.font = '700 60px Plex, sans-serif'; g.fillText(name, W / 2, 95, W - 80);
  g.font = '400 36px Plex, sans-serif'; g.fillText('امسح الرمز بكاميرا الجوال لترى أسعارنا', W / 2, 160, W - 80);
  const s = Math.floor(760 / (m.length + 4)); const x0 = Math.floor((W - s * m.length) / 2); const y0 = top + 2 * s;
  g.fillStyle = '#000';
  m.forEach((row, r) => row.forEach((v, k) => { if (v) g.fillRect(x0 + k * s, y0 + r * s, s, s); }));
  g.fillStyle = '#0a3a35'; g.fillText('الأسعار بالليرة، وتتحدّث وحدها', W / 2, 1030, W - 80);
  const png = c.toDataURL('image/png');
  open('رمز QR', `<img class="qr" alt="رمز QR لأسعار ${esc(name)}" src="${png}"><div class="acts"><a class="b main" download="qr-asaar.png" href="${png}">حفظ الصورة</a><button class="b" type="button" id="qr-print">طباعة</button><button class="b" type="button" data-x>إغلاق</button></div>`);
  $('#qr-print').onclick = () => print(`<img class="qr" alt="" src="${png}">`);
}
/** بطاقة مطعم: «قائمة وجباتك» بدل «بضاعتك» */
const goods = (food) => (food ? 'قائمة وجباتك' : 'بضاعتك');
const waShare = (t) => `https://wa.me/?text=${encodeURIComponent(t)}`;

function open(title, html, onSubmit) {
  if (dlg.open) dlg.close();
  dlg.innerHTML = `<form><h2>${title}</h2>${html}</form>`;
  dlg.onclick = (e) => { if (e.target.closest('[data-x]')) dlg.close(); };
  $('form', dlg).onsubmit = async (e) => {
    e.preventDefault();
    if (!onSubmit) return;
    const b = e.submitter || $('.main', dlg);
    if (b) b.disabled = true;
    try { await onSubmit(e.target, e.submitter); } finally { if (b) b.disabled = false; }
  };
  dlg.showModal();
}
/** تأكيد: يعيد true أو false */
const ask = (title, text, ok, bad = false) => new Promise((res) => {
  let yes = false;
  open(title, `<p>${text}</p><div class="acts"><button class="b ${bad ? 'bad' : 'main'}">${ok}</button><button class="b" type="button" data-x>إلغاء</button></div>`, () => { yes = true; dlg.close(); });
  // حدث إغلاق النافذة السابقة يصل متأخراً بعد فتح هذه: لا يُعدّ جواباً
  const done = () => { if (dlg.open) return; dlg.removeEventListener('close', done); res(yes); };
  dlg.addEventListener('close', done);
});
const errBox = '<p class="err" role="alert"></p>';
const formErr = (f, t) => { const n = $('.err', f); n.textContent = t; n.scrollIntoView({ block: 'nearest' }); };

// ─────────────── الزبون ───────────────

let stop = () => {};
/** قائمة الأسعار بالليرة مع حساب الفاتورة. own: فتحها صاحب المحل من لوحته */
function customer(key, own = false) {
  let d = null; let q = ''; let fail = false; let live = true;
  let who = '';
  const saved = store.get(CART);   // فاتورة لم تكتمل تبقى إن أُغلقت الصفحة بالخطأ، ولا تبقى ليوم آخر
  let cart = saved && saved.key === key && Date.now() - saved.at < 6 * 3600e3 ? saved.n : {};
  const keep = () => (Object.keys(cart).length ? store.set(CART, { key, n: cart, at: Date.now() }) : store.del(CART));
  /** سطور الفاتورة بأسعار اللحظة */
  const bill = () => {
    const rows = d.items.filter((i) => cart[i.name]).map((i) => ({ ...i, n: cart[i.name], sum: Math.round(i.syp * cart[i.name]) }));
    return { rows, total: rows.reduce((a, r) => a + r.sum, 0) };
  };
  const setQty = (name, n) => { if (n > 0) cart[name] = Math.min(99999, Number(n.toFixed(3))); else delete cart[name]; keep(); };
  const qtyBox = (i) => { const n = cart[i.name]; return n
    ? `<span class="qty"><button type="button" data-q="1" aria-label="زيادة">+</button><input inputmode="decimal" value="${n}" aria-label="عدد ${esc(i.name)}"><button type="button" data-q="-1" aria-label="إنقاص">−</button></span><span class="sum">${syp(Math.round(i.syp * n), d.cur)}</span>`
    : '<button class="b sm" type="button" data-q="1">أضف</button>'; };
  const list = () => {
    const w = normalize(q).split(' ').filter(Boolean);
    const rows = d.items.map((i, k) => [i, k]).filter(([i]) => w.every((x) => normalize(i.name).includes(x)));
    $('#list').innerHTML = rows.map(([i, k]) => `<div class="cu" data-k="${k}"><div class="it two"><span class="nm">${esc(i.name)}${i.unit ? `<small>${esc(i.unit)}</small>` : ''}</span><span class="syp">${syp(i.syp, d.cur)}</span></div><div class="cq">${qtyBox(i)}</div></div>`).join('')
      || `<p class="mut">${d.items.length ? 'لا مادة بهذا الاسم.' : 'لم تُضف أسعار بعد.'}</p>`;
    total();
  };
  const total = () => {
    const { rows, total: t } = bill();
    $('#sumbar').innerHTML = rows.length ? `<div class="sumbar"><span>${rows.length === 1 ? 'مادة واحدة' : rows.length === 2 ? 'مادتان' : `${fmtNum(rows.length)} ${rows.length < 11 ? 'مواد' : 'مادة'}`}<b>${syp(t, d.cur)}</b></span><button class="b" type="button" data-c="bill">${own ? 'عرض الفاتورة' : 'أكمل الطلب'}</button></div>` : '';
    if ($('#inv')) drawBill();
  };
  const stamp = () => {
    const n = $('#at'); if (!n || !d) return;
    n.innerHTML = fail ? `<span class="err">لا اتصال: قد تكون الأسعار تغيّرت منذ ${esc(timeAgo(d.at))}.</span>` : `آخر تحديث ${esc(timeAgo(d.at))}. الأسعار تتحدّث وحدها.`;
  };
  const draw = () => {
    document.title = own ? `أسعار ${d.name}` : `اطلب من ${d.name}`;
    box.innerHTML = `${own ? '<button class="b sm" type="button" data-c="back" style="margin-bottom:8px">رجوع إلى لوحتي</button>' : ''}<div class="head"><div><h1>${esc(d.name)}</h1><p class="mut" id="at"></p></div><div class="acts">${d.phone && !own ? `<a class="b sm" href="${telHref(d.phone)}">اتصال</a>` : ''}<button class="b sm" type="button" data-c="qr">QR</button></div></div>
      <div class="card">${d.items.length > 8 ? `<label>ابحث عن مادة<input id="q" type="search" value="${esc(q)}" autocomplete="off"></label>` : ''}<div id="list"></div></div><div id="sumbar"></div>`;
    if ($('#q')) $('#q').oninput = (e) => { q = e.target.value; list(); };
    list(); stamp();
  };
  // ── الفاتورة: تُحسب على هذا الجهاز ولا تُحفظ في الخادم
  const billText = () => {
    const { rows, total: t } = bill();
    return [`فاتورة من ${d.name}`, who ? `السيد/ة: ${who}` : null, `التاريخ: ${now()}`, '', ...rows.map((r) => `${r.name}: ${fmtNum(r.n)} × ${fmtNum(r.syp)} = ${fmtNum(r.sum)}`), '', `المجموع: ${fmtNum(t)} ${d.cur}`, d.phone ? `هاتف: ${d.phone}` : null]
      .filter((x) => x !== null).join('\n');
  };
  const table = () => {
    const { rows, total: t } = bill();
    return `<table class="inv"><thead><tr><th>المادة</th><th>العدد</th><th>السعر</th><th>القيمة</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.name)}${r.unit ? `<small>${esc(r.unit)}</small>` : ''}</td><td>${fmtNum(r.n)}</td><td>${fmtNum(r.syp)}</td><td>${fmtNum(r.sum)}</td></tr>`).join('')}</tbody><tfoot><tr><td colspan="2">المجموع</td><td colspan="2">${syp(t, d.cur)}</td></tr></tfoot></table>`;
  };
  const drawBill = () => { $('#inv').innerHTML = table(); if ($('#inv-wa')) $('#inv-wa').href = waShare(billText()); };
  // ── الطلب: رسالة واتساب إلى المحل. لا يُحفظ في الخادم، والدفع بين الزبون والمحل
  const showOrder = () => {
    const me = { name: '', phone: '', addr: '', get: 'pick', pay: 'cash', ...(store.get(ME) || {}) };
    if (!d.deliver) me.get = 'pick';
    if (!d.sham) me.pay = 'cash';
    const wa = isMobile(d.phone);
    const opt = (n, v, t, hint = '') => `<label class="opt"><input type="radio" name="${n}" value="${v}"${me[n] === v ? ' checked' : ''}><span>${t}${hint ? `<small>${hint}</small>` : ''}</span></label>`;
    open('طلبك', `<div id="inv"></div>
      <h3>الاستلام</h3>${opt('get', 'pick', 'أستلمه من المحل')}${d.deliver ? opt('get', 'bring', 'توصيل إلى عنواني', esc(d.deliver_note)) : ''}
      <label data-addr>عنوان التوصيل<input name="addr" maxlength="120" autocomplete="street-address" placeholder="الحي، الشارع، قرب ماذا" value="${esc(me.addr)}"></label>
      <h3>الدفع</h3>${opt('pay', 'cash', 'نقداً عند الاستلام')}${d.sham ? opt('pay', 'sham', 'شام كاش') : ''}
      ${d.sham ? `<div class="note" data-sham><p>${d.sham_name ? `باسم <b>${esc(d.sham_name)}</b><br>` : ''}<bdi dir="ltr" class="code">${esc(d.sham)}</bdi></p><p>لا تحوّل قبل أن يؤكد المحل طلبك وقيمته.</p><button class="b sm" type="button" id="sham-copy">نسخ رمز الحساب</button></div>` : ''}
      <label>اسمك<input name="name" maxlength="60" autocomplete="name" value="${esc(me.name)}"></label>
      <label>رقمك (اختياري)<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" value="${esc(me.phone)}"></label>${errBox}
      ${wa ? '<button class="b main full">إرسال الطلب على واتساب</button><p class="mut" style="margin-top:8px">يفتح واتساب والرسالة جاهزة. اضغط إرسال، وانتظر تأكيد المحل.</p>'
    : `<button class="b main full">نسخ الطلب</button>${d.phone ? `<p class="mut" style="margin-top:8px">هذا المحل بلا واتساب. <a href="${telHref(d.phone)}">اتصل به</a> لتأكيد الطلب.</p>` : ''}`}
      <div class="acts" style="margin-top:12px"><button class="b" type="button" data-x>متابعة الاختيار</button><button class="b" type="button" id="inv-print">طباعة</button><button class="b bad" type="button" id="inv-new">إفراغ الطلب</button></div>`, (f) => {
      if (me.get === 'bring' && f.addr.value.trim().length < 4) { formErr(f, 'اكتب عنوان التوصيل.'); f.addr.focus(); return; }
      if (f.name.value.trim().length < 2) { formErr(f, 'اكتب اسمك ليعرف المحل صاحب الطلب.'); f.name.focus(); return; }
      formErr(f, '');
      store.set(ME, me);
      const { rows, total: t } = bill();
      const text = [`طلب جديد من دليل حماة: ${d.name}`, '', ...rows.map((r) => `• ${r.name}${r.unit ? ` (${r.unit})` : ''}: ${fmtNum(r.n)} × ${fmtNum(r.syp)} = ${fmtNum(r.sum)}`), '', `المجموع: ${fmtNum(t)} ${d.cur}${me.get === 'bring' ? ' (دون أجرة التوصيل)' : ''}`,
        `الاستلام: ${me.get === 'bring' ? `توصيل إلى ${me.addr}` : 'من المحل'}`, `الدفع: ${me.pay === 'sham' ? 'شام كاش' : 'نقداً عند الاستلام'}`, `الاسم: ${me.name}`, me.phone ? `الهاتف: ${me.phone}` : null].filter((x) => x !== null).join('\n');
      if (wa) window.open(waHref(d.phone, text), '_blank', 'noopener'); else { dlg.close(); copy(text, 'نُسخ الطلب'); }
    });
    const f = $('form', dlg);
    const sync = () => { me.get = f.elements.get.value; me.pay = f.elements.pay.value; for (const k of ['name', 'phone', 'addr']) me[k] = f.elements[k].value.trim();
      $('[data-addr]', f).hidden = me.get !== 'bring'; if ($('[data-sham]', f)) $('[data-sham]', f).hidden = me.pay !== 'sham'; };
    f.oninput = sync; sync(); drawBill();
    if ($('#sham-copy')) $('#sham-copy').onclick = async () => { try { await navigator.clipboard.writeText(d.sham); say('نُسخ رمز الحساب'); } catch { say('اضغط مطولاً على الرمز لنسخه'); } };
    $('#inv-print').onclick = () => print(`<h1>${esc(d.name)}</h1><p>التاريخ: ${esc(now())}</p>${me.name ? `<p>السيد/ة: ${esc(me.name)}</p>` : ''}${table()}`);
    $('#inv-new').onclick = async () => { if (await ask('إفراغ الطلب', 'تُمسح المواد المختارة وتبدأ من جديد.', 'مسح', true)) { cart = {}; keep(); if (live) list(); } };
  };
  const showBill = () => {
    if (!own) { showOrder(); return; }
    open('الفاتورة', `<label>اسم الزبون (اختياري)<input name="who" maxlength="60" autocomplete="off" value="${esc(who)}"></label><div id="inv"></div>
      <div class="acts" style="margin-top:14px"><a class="b wa" id="inv-wa" target="_blank" rel="noopener">واتساب</a><button class="b" type="button" id="inv-print">طباعة</button><button class="b" type="button" id="inv-copy">نسخ</button><button class="b" type="button" data-x>إغلاق</button><button class="b bad" type="button" id="inv-new">فاتورة جديدة</button></div>`);
    drawBill();
    $('[name=who]', dlg).oninput = (e) => { who = e.target.value.trim(); drawBill(); };
    $('#inv-copy').onclick = () => { dlg.close(); copy(billText(), 'نُسخت الفاتورة'); };
    $('#inv-print').onclick = () => print(`<h1>${esc(d.name)}</h1>${d.phone ? `<p>هاتف: <bdi dir="ltr">${esc(d.phone)}</bdi></p>` : ''}<p>التاريخ: ${esc(now())}</p>${who ? `<p>السيد/ة: ${esc(who)}</p>` : ''}${table()}`);
    $('#inv-new').onclick = async () => { if (await ask('فاتورة جديدة', 'تُمسح المواد المختارة وتبدأ من جديد.', 'مسح', true)) { cart = {}; who = ''; keep(); if (live) list(); } };
  };
  box.onclick = (e) => {
    const c = e.target.closest('[data-c]');
    if (c) { ({ bill: showBill, qr: () => showQr(d.name, key), back: () => { location.hash = ''; } })[c.dataset.c](); return; }
    const b = e.target.closest('[data-q]'); if (!b) return;
    const row = b.closest('[data-k]'); const i = d.items[row.dataset.k];
    setQty(i.name, (cart[i.name] || 0) + Number(b.dataset.q));
    $('.cq', row).innerHTML = qtyBox(i); total();
  };
  box.onchange = (e) => {
    const row = e.target.closest('.qty') && e.target.closest('[data-k]'); if (!row) return;
    const i = d.items[row.dataset.k]; const zero = /^[0٠.,٫\s]*$/.test(e.target.value);   // فارغ أو صفر: تُزال المادة
    const n = zero ? 0 : num(e.target.value);
    if (n === null) say('اكتب عدداً صحيحاً.'); else setQty(i.name, n);
    $('.cq', row).innerHTML = qtyBox(i); total();
  };
  const load = async () => {
    if (!live) return;
    try {
      const r = await rpc('pr_view', { p_key: key, p_ver: d ? d.ver : 0 });
      if (!live) return;
      if (!r.ok) { live = false; clearInterval(t); if (dlg.open) dlg.close(); document.title = 'قائمة الأسعار'; box.innerHTML = `<div class="card"><h2>الرابط لا يعمل</h2><p class="mut">${ERR.not_found}</p></div>`; return; }
      fail = false;
      if (r.same) { stamp(); return; }
      const f = document.activeElement;
      if (d && f && f.closest && f.closest('.qty')) return;   // يكتب عدداً الآن: السعر الجديد في الدورة التالية ولا يضيع ما يكتبه
      const old = d; d = r;
      if (old && f && f.id === 'q' && d.items.length > 8) { list(); stamp(); } else draw();
      if (old) say('تحدّثت الأسعار');
    } catch {
      if (!live) return;
      fail = true;
      if (d) stamp();
      else { box.innerHTML = `<div class="card"><h2>تعذّر تحميل الأسعار</h2><p class="mut">تحقق من الإنترنت.</p><button class="b main" id="again" type="button">إعادة المحاولة</button></div>`; $('#again').onclick = load; }
    }
  };
  const seen = () => { if (document.visibilityState === 'visible') load(); };
  const t = setInterval(seen, 45000);
  document.addEventListener('visibilitychange', seen);
  window.addEventListener('online', seen);
  stop = () => { live = false; clearInterval(t); document.removeEventListener('visibilitychange', seen); window.removeEventListener('online', seen); };
  load();
}

// ─────────────── صاحب المحل ───────────────

const ownerUrl = (t) => `${location.origin}/asaar/#a=${t}`;
const viewUrl = (t) => `${location.origin}/asaar/#${t}`;

function welcome(msg = '') {
  document.title = 'أسعار المحل';
  box.innerHTML = `<div class="head"><h1>أسعار محلك بالليرة</h1></div>
    <form class="card" id="new"><p style="margin-bottom:14px">اكتب موادك وأسعارها بالليرة، أو بالدولار مع سعر الصرف فتُحسب بالليرة. ثم أرسل رابطاً لزبائنك وموظفيك: يرون الليرة فقط، ويطلبون منه، ويتحدّث السعر عندهم كلما غيّرته.</p>
      <label>اسم المحل<input name="name" maxlength="60" required></label>
      <label>هاتف المحل (اختياري، يظهر للزبائن)<input name="phone" type="tel" dir="ltr" maxlength="20"></label>
      ${errBox}<button class="b main full">افتح حسابي</button></form>
    <p class="mut">عندك حساب من جهاز آخر؟ افتح هنا رابط لوحتك الذي حفظته.</p>`;
  formErr(box, msg);
  $('#new').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target; const b = $('button', f); b.disabled = true;
    try {
      const r = await rpc('pr_new', { p_name: f.name.value, p_phone: toLatinDigits(f.phone.value).replace(/\D/g, '') });
      if (!r.ok) { formErr(f, errText(r.error, r)); return; }
      store.set(MINE, r.token); store.del(KEPT);
      owner(r.token, r);
    } catch { formErr(f, errText()); } finally { b.disabled = false; }
  };
}

function owner(tok, S = null) {
  let live = true; let q = '';
  stop = () => { live = false; };
  /** طلب يعيد حالة المحل كاملة فتُرسم؛ وعند الخطأ يعيد نصه */
  const call = async (fn, args = {}) => {
    try {
      const r = await rpc(fn, { p_token: tok, ...args });
      if (!live) return '';
      if (!r.ok) {
        if (r.error === 'not_found') { if (dlg.open) dlg.close(); lost(); return ''; }
        return errText(r.error, S || {});
      }
      if (r.token) { tok = r.token; store.set(MINE, tok); }
      if (r.items) { S = r; know(); draw(); }
      return '';
    } catch { return errText(); }
  };
  const know = () => (S.listing ? store.set(CARD, S.listing) : store.del(CARD));
  const lost = () => { live = false; store.del(MINE); store.del(CARD); welcome('رابط هذه اللوحة لم يعد يعمل: تغيّر من جهاز آخر أو حُذف الحساب.'); };
  const list = () => {
    const w = normalize(q).split(' ').filter(Boolean);
    const rows = S.items.filter((i) => w.every((x) => normalize(i.name).includes(x)));
    $('#items').innerHTML = rows.map((i) => `<button class="it" type="button" data-item="${i.id}"><span class="nm">${esc(i.name)}${i.unit ? `<small>${esc(i.unit)}</small>` : ''}</span><span class="usd">${i.usd == null ? '' : `$${esc(usdOut(i.usd))}`}</span><span class="syp">${i.syp == null ? '—' : syp(i.syp, S.cur)}</span></button>`).join('')
      || `<p class="mut">${S.items.length ? 'لا مادة بهذا الاسم.' : 'أضف أول مادة مع سعرها.'}</p>`;
  };
  /** حال النشر على بطاقة الدليل لمن جاء من «هل تريد إضافة بضاعتك؟» */
  const wantHtml = () => {
    if (!S.want) return '';
    const card = `بطاقة «${esc(S.want_name)}»`; const w = goods(S.food);
    if (S.sent_at) return `<div class="note"><b>وصل طلبك إلى إدارة الدليل</b><p>تظهر ${w} على ${card} بعد الموافقة، وقد نتصل بك للتأكد. يمكنك متابعة التعديل الآن.</p></div>`;
    return `<div class="note"><b>${S.refused ? `لم تُنشر ${w}` : `${w} غير ظاهرة للزبائن بعد`}</b><p>${S.refused ? `لم توافق الإدارة على النشر على ${card}. تواصل معها إن كنت صاحب المحل، أو عدّل وأرسل من جديد.` : `أضف ${S.food ? 'وجباتك' : 'موادك'} وأسعارها، ثم اضغط «انشر» لتظهر على ${card}.`}</p><div class="acts"><button class="b main" type="button" data-do="send">انتهيت، انشر ${S.food ? 'قائمتي' : 'بضاعتي'}</button></div></div>`;
  };
  const draw = () => {
    const y = window.scrollY; const typed = $('#rate') && document.activeElement === $('#rate') ? $('#rate').value : null;
    document.title = `لوحة ${S.name}`;
    box.innerHTML = `<div class="head"><h1>${esc(S.name)}</h1><button class="b sm" type="button" data-do="shop">إعدادات</button></div>
      ${wantHtml()}
      ${S.listing ? `<p class="mut" style="margin:-6px 2px 12px">مربوط ببطاقتك في الدليل: <a href="/?l=${S.listing}">${esc(S.listing_name || 'عرض البطاقة')}</a></p>` : ''}
      ${store.get(KEPT) ? '' : `<div class="note"><b>احفظ رابط لوحتك الآن</b><p>لا توجد كلمة مرور. هذا الرابط وحده يعيد لك لوحتك إن غيّرت جوالك أو مُسحت بيانات المتصفح. لا ترسله لزبون، فمن يفتحه يعدّل أسعارك.</p><div class="acts"><button class="b sm main" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="kept">حفظته</button></div></div>`}
      ${S.rate != null || S.items.some((i) => i.usd != null) ? `<form class="card rate" id="rf"><h2>سعر صرف الدولار الآن</h2><div class="row"><input id="rate" inputmode="decimal" autocomplete="off" aria-label="سعر صرف الدولار بالليرة" placeholder="13000" value="${S.rate == null ? '' : esc(fmtNum(S.rate))}"><button class="b">تحديث</button></div>
        <p class="mut" id="rs">${S.rate_at ? `آخر تحديث ${esc(timeAgo(S.rate_at))}` : 'اكتب السعر فتُحسب مواد الدولار بالليرة.'}</p></form>` : ''}
      ${S.items.some((i) => i.syp != null) ? '<a class="b main full" href="#i" style="margin-bottom:14px">فاتورة جديدة</a>' : ''}
      <div class="card"><div class="bar"><h2>المواد <span class="mut">${fmtNum(S.items.length)} من ${fmtNum(S.max_items)}</span></h2><div class="acts"><button class="b sm" type="button" data-do="paste">لصق قائمة</button><button class="b sm main" type="button" data-do="add">إضافة</button></div></div>
        ${S.items.length > 8 ? `<input id="oq" type="search" aria-label="ابحث عن مادة" placeholder="ابحث عن مادة" autocomplete="off" value="${esc(q)}" style="margin-bottom:8px">` : ''}<div id="items"></div>${S.items.length ? '<p class="mut" style="margin-top:8px">اضغط على مادة لتغيير سعرها أو حذفها.</p>' : ''}</div>
      <div class="card"><div class="bar"><h2>الاستلام والدفع</h2><button class="b sm main" type="button" data-do="order">تعديل</button></div>
        <p class="mut">${S.deliver ? `التوصيل متاح${S.deliver_note ? `: ${esc(S.deliver_note)}` : ''}` : 'الاستلام من المحل فقط'}. ${S.sham ? 'الدفع نقداً أو شام كاش' : 'الدفع نقداً'}.<br>${isMobile(S.phone) ? `تصلك الطلبات على واتساب <bdi dir="ltr">${esc(S.phone)}</bdi>.` : '<b class="err">اكتب رقم جوالك في الإعدادات لتصلك الطلبات على واتساب.</b>'}</p></div>
      <div class="card"><div class="bar"><h2>روابط الأسعار <span class="mut">${fmtNum(S.links.length)} من ${fmtNum(S.max_links)}</span></h2><button class="b sm main" type="button" data-do="link">رابط جديد</button></div>
        <p class="mut" style="margin-bottom:8px">من يفتحها يرى الليرة فقط، وتتحدّث عنده وحدها. يكفي أن ترسل الرابط مرة واحدة.</p>
        ${S.links.map((l) => `<div class="lk" data-link="${l.id}"><b>${esc(l.label)}</b><div class="acts"><button class="b sm main" type="button" data-do="copy">نسخ</button><button class="b sm" type="button" data-do="qr">QR</button><a class="b sm wa" target="_blank" rel="noopener" href="${esc(waShare(`أسعار ${S.name} بالليرة، تتحدّث وحدها:\n${viewUrl(l.token)}`))}">واتساب</a><a class="b sm" target="_blank" rel="noopener" href="${esc(viewUrl(l.token))}">معاينة</a><button class="b sm bad" type="button" data-do="unlink">حذف</button></div></div>`).join('')}</div>
      <details class="card"><summary>حسابي</summary><div class="acts"><button class="b sm" type="button" data-do="keep">نسخ رابط لوحتي</button><button class="b sm" type="button" data-do="rotate">تغيير رابط لوحتي</button>${S.listing ? '<button class="b sm" type="button" data-do="cardoff">إزالة من بطاقة الدليل</button>' : ''}<button class="b sm bad" type="button" data-do="delete">حذف الحساب</button></div></details>`;
    if ($('#oq')) $('#oq').oninput = (e) => { q = e.target.value; list(); }; else q = '';
    list();
    const r = $('#rate');
    if (r) {
      if (typed !== null) { r.value = typed; r.focus(); }
      r.onfocus = () => r.select();
      $('#rf').onsubmit = saveRate;
    }
    window.scrollTo(0, y);
  };
  const saveRate = async (e) => {
    e.preventDefault();
    const v = num($('#rate').value, true);
    if (!v) { say(ERR.rate_bad); return; }
    $('#rate').blur();
    const change = S.rate ? Math.abs(v / S.rate - 1) : 0;   // صفر زائد أو ناقص كان سيصل إلى كل الزبائن فوراً
    if (change > 0.1 && !(await ask('تغيير كبير في سعر الصرف', `من ${fmtNum(S.rate)} إلى <b>${fmtNum(v)}</b>. هل هذا صحيح؟`, 'نعم، حدّث الأسعار'))) return;
    const b = $('#rf button'); b.disabled = true;
    const er = await call('pr_rate', { p_rate: v });
    if (er) { b.disabled = false; say(er); } else if (live) say('تحدّثت الأسعار عندك وعند زبائنك');
  };
  const lastCur = () => (S.items.length ? (S.items[S.items.length - 1].usd == null ? 'lira' : 'usd') : S.rate ? 'usd' : 'lira');
  const curSel = (v) => `<select name="cur"><option value="lira"${v === 'lira' ? ' selected' : ''}>ليرة</option><option value="usd"${v === 'usd' ? ' selected' : ''}>دولار</option></select>`;
  const itemForm = (i) => {
    open(i ? 'تعديل مادة' : 'مادة جديدة', `<label>اسم المادة<input name="name" maxlength="80" required value="${esc(i ? i.name : '')}"></label>
      <div class="pair"><label>السعر<input name="usd" inputmode="decimal" dir="ltr" autocomplete="off" required value="${i ? esc(i.usd == null ? fmtNum(i.lira) : usdOut(i.usd)) : ''}"></label><label>العملة${curSel(i ? (i.usd == null ? 'lira' : 'usd') : lastCur())}</label></div>
      <p class="mut" id="calc"></p><label>الوحدة أو الوصف (اختياري)<input name="unit" maxlength="30" placeholder="${S.food ? 'سندويشة، وجبة لشخصين' : 'كيلو، علبة 12 قطعة'}" value="${esc(i ? i.unit : '')}"></label>${errBox}
      <div class="acts"><button class="b main">حفظ</button>${i ? '' : '<button class="b" value="more">حفظ وإضافة أخرى</button>'}<button class="b" type="button" data-x>إلغاء</button>${i ? '<button class="b bad" type="button" id="del">حذف</button>' : ''}</div>`, async (f, by) => {
      const p = price(f.usd.value, f.cur.value);
      if (!p) { formErr(f, ERR.usd); return; }
      if (!i && S.items.some((x) => x.name === f.name.value.trim().replace(/\s+/g, ' '))) { formErr(f, 'هذه المادة موجودة. اضغط عليها في القائمة لتغيير سعرها.'); return; }
      const er = await call('pr_items', { p_rows: [{ ...(i ? { id: i.id } : {}), name: f.name.value, unit: f.unit.value, ...p }] });
      if (er) { formErr(f, er); return; }
      if (!live) return;
      say('حُفظت المادة');
      if (by && by.value === 'more') itemForm(null); else dlg.close();
    });
    const f = $('form', dlg);
    const calc = () => { const usd = f.cur.value === 'usd'; const v = num(f.usd.value, !usd); $('#calc', dlg).textContent = !v ? '' : !usd ? `يراه الزبون: ${fmtNum(v)} ${S.cur}` : S.rate ? `بالليرة: ${fmtNum(Math.max(S.step, Math.round(v * S.rate / S.step) * S.step))} ${S.cur}` : 'لا يظهر للزبون قبل كتابة سعر الصرف في لوحتك.'; };
    f.usd.oninput = calc; f.cur.onchange = calc; calc();
    if (i) $('#del', dlg).onclick = async () => {
      if (!(await ask('حذف المادة', `حذف «${esc(i.name)}» من قائمتك وقوائم زبائنك؟`, 'حذف', true))) return;
      say((await call('pr_item_del', { p_id: i.id })) || 'حُذفت المادة');
    };
  };
  const act = {
    add: () => itemForm(null),
    shop: () => open('إعدادات المحل', `<label>اسم المحل<input name="name" maxlength="60" required value="${esc(S.name)}"></label><label>جوال المحل (تصله الطلبات ويظهر للزبائن)<input name="phone" type="tel" dir="ltr" maxlength="20" value="${esc(S.phone)}"></label>
      <label>تقريب السعر بالليرة<select name="step">${[1, 5, 10, 25, 50, 100, 500, 1000].map((n) => `<option value="${n}"${n === S.step ? ' selected' : ''}>${n === 1 ? 'بلا تقريب' : `لأقرب ${fmtNum(n)}`}</option>`).join('')}</select></label>
      <label>اسم العملة عند الزبون<select name="cur">${['ل.س', 'ل.س قديمة', 'ل.س جديدة'].map((c) => `<option${c === S.cur ? ' selected' : ''}>${c}</option>`).join('')}</select></label>${errBox}
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>إلغاء</button></div>`, async (f) => {
      const er = await call('pr_shop', { p_name: f.name.value, p_phone: toLatinDigits(f.phone.value).replace(/\D/g, ''), p_step: Number(f.step.value), p_cur: f.cur.value });
      if (er) formErr(f, er); else if (live) { dlg.close(); say('حُفظت الإعدادات'); }
    }),
    paste: () => open('لصق قائمة مواد', `<p class="mut">كل مادة في سطر: الاسم ثم السعر. المادة الموجودة بالاسم نفسه يتغير سعرها.</p><label>الأسعار بـ${curSel(lastCur())}</label><label>القائمة<textarea name="t" rows="8" placeholder="شاي أسود 45000&#10;سكر 14000" required></textarea></label>${errBox}
      <div class="acts"><button class="b main">إضافة</button><button class="b" type="button" data-x>إلغاء</button></div>`, async (f) => {
      const { ok, bad } = lines(f.t.value, f.cur.value);
      if (!ok.length) { formErr(f, 'لم أجد سطراً فيه اسم وسعر.'); return; }
      const er = await call('pr_items', { p_rows: ok });
      if (er) { formErr(f, er); return; }
      if (!live) return;
      if (bad.length) { f.t.value = bad.join('\n'); formErr(f, `حُفظت ${fmtNum(ok.length)}. بقيت في الخانة سطور لم أجد فيها سعراً.`); return; }
      dlg.close(); say(`حُفظت ${fmtNum(ok.length)} مادة`);
    }),
    order: () => open('الاستلام والدفع', `<label class="opt"><input type="checkbox" name="deliver"${S.deliver ? ' checked' : ''}><span>عندي توصيل</span></label>
      <label>ملاحظة التوصيل (اختياري)<input name="note" maxlength="80" placeholder="داخل المدينة، والأجرة عند الاستلام" value="${esc(S.deliver_note)}"></label>
      <label>رمز حساب شام كاش (اختياري)<input name="sham" dir="ltr" maxlength="80" autocomplete="off" value="${esc(S.sham)}"></label>
      <label>اسم صاحب الحساب<input name="shamName" maxlength="60" autocomplete="off" value="${esc(S.sham_name)}"></label>
      <p class="mut">يراه الزبون عند الدفع ليحوّل لك مباشرة. تأكد من الرمز: الدليل لا يستلم المال ولا يستطيع إرجاعه.</p>${errBox}
      <div class="acts"><button class="b main">حفظ</button><button class="b" type="button" data-x>إلغاء</button></div>`, async (f) => {
      const er = await call('pr_order', { p_deliver: f.deliver.checked, p_note: f.note.value, p_sham: toLatinDigits(f.sham.value), p_sham_name: f.shamName.value });
      if (er) formErr(f, er); else if (live) { dlg.close(); say('حُفظت'); }
    }),
    send: async () => {
      if (!isMobile(S.phone)) { say(ERR.mobile); act.shop(); return; }
      say((await call('pr_send')) || 'وصل طلبك إلى الإدارة');
    },
    link: () => open('رابط جديد', `<label>لمن هذا الرابط؟<input name="label" maxlength="40" required placeholder="الموظفون، زبائن الجملة"></label>${errBox}<div class="acts"><button class="b main">إنشاء</button><button class="b" type="button" data-x>إلغاء</button></div>`, async (f) => {
      const er = await call('pr_link_add', { p_label: f.label.value });
      if (er) formErr(f, er); else if (live) { dlg.close(); say('أُنشئ الرابط'); }
    }),
    copy: (id) => copy(viewUrl(S.links.find((l) => l.id === id).token), 'نُسخ رابط الأسعار'),
    qr: (id) => showQr(S.name, S.links.find((l) => l.id === id).token),
    cardoff: async () => {
      if (await ask('إزالة من بطاقة الدليل', 'يختفي زر «اطلب بضاعتك» من بطاقتك. لوحتك وروابطك تبقى كما هي.', 'إزالة')) say((await call('pr_card_off')) || 'أُزيل الزر من بطاقتك');
    },
    unlink: async (id) => {
      if (await ask('حذف الرابط', `من عنده رابط «${esc(S.links.find((l) => l.id === id).label)}» لن يرى الأسعار بعد الآن.`, 'حذف', true)) say((await call('pr_link_del', { p_id: id })) || 'حُذف الرابط');
    },
    keep: () => copy(ownerUrl(tok), 'نُسخ رابط لوحتك. احفظه عندك ولا ترسله لأحد'),
    kept: () => { store.set(KEPT, 1); draw(); },
    rotate: async () => {
      if (!(await ask('تغيير رابط لوحتك', 'استعمله إن وصل رابط لوحتك إلى غيرك. الرابط القديم يتوقف على كل الأجهزة، وروابط الزبائن تبقى تعمل.', 'تغيير'))) return;
      store.del(KEPT);
      say((await call('pr_rotate')) || 'تغيّر الرابط. انسخ الجديد واحفظه');
    },
    delete: async () => {
      if (!(await ask('حذف الحساب', 'تُحذف كل موادك وتتوقف روابط زبائنك نهائياً. لا يمكن التراجع.', 'حذف نهائي', true))) return;
      const er = await call('pr_delete');
      if (er) say(er); else if (live) { live = false; store.del(MINE); store.del(KEPT); store.del(CARD); welcome(); say('حُذف الحساب'); }
    },
  };
  box.onclick = (e) => {
    if (!live) return;
    const it = e.target.closest('[data-item]');
    if (it) { itemForm(S.items.find((i) => i.id === Number(it.dataset.item))); return; }
    const b = e.target.closest('[data-do]'); if (!b) return;
    const l = b.closest('[data-link]');
    act[b.dataset.do](l && Number(l.dataset.link));
  };
  if (S) { know(); draw(); return; }
  box.innerHTML = '<p class="mut">جارٍ التحميل…</p>';
  call('pr_me').then((er) => {
    if (!er || !live) return;
    box.innerHTML = `<div class="card"><h2>تعذّر فتح لوحتك</h2><p class="mut">${esc(er)}</p><button class="b main" type="button" id="again">إعادة المحاولة</button></div>`;
    $('#again').onclick = () => { stop(); owner(tok); };
  });
}

// ─────────────── البداية ───────────────

/** من بطاقة الدليل: يفتح لوحتها أو ينشئها بعد التأكيد */
async function fromCard(o) {
  const mine = store.get(MINE);
  let on = true; stop = () => { on = false; };
  box.innerHTML = '<p class="mut">جارٍ التحميل…</p>';
  const go = async (p_go) => {
    let r;
    try { r = await rpc('pr_card', { p_owner: o, p_token: mine, p_go }); } catch { r = { ok: false }; }
    if (!on) return;
    if (!r.ok) {
      box.innerHTML = `<div class="card"><h2>تعذّر فتح لوحة الأسعار</h2><p class="mut" style="margin-bottom:12px">${esc(errText(r.error, {}))}</p><button class="b main" type="button" id="again">إعادة المحاولة</button></div>`;
      $('#again').onclick = () => go(p_go); return;
    }
    if (r.items) {
      if (r.token) { store.set(MINE, r.token); store.del(KEPT); }
      history.replaceState(null, '', location.pathname);
      owner(r.token || mine, r); if (p_go) say('لوحتك مربوطة ببطاقتك'); return;
    }
    const T = {
      new: ['أسعار محلك على بطاقتك', `افتح لوحة لبطاقة «${esc(r.card)}» في دليل حماة. تكتب موادك وأسعارها، ويظهر في بطاقتك زر «اطلب بضاعتك» بالليرة فقط.${mine ? '<br><b>على هذا الجهاز لوحة محل آخر ستُستبدل، فاحفظ رابطها أولاً.</b>' : ''}`, 'افتح اللوحة'],
      link: ['ربط لوحتك ببطاقتك', `على هذا الجهاز لوحة «${esc(r.shop)}». نربطها ببطاقة «${esc(r.card)}» فيظهر فيها زر «اطلب بضاعتك» بالليرة فقط؟`, 'اربط'],
      take: ['لوحتك مفتوحة على جهاز آخر', `لبطاقة «${esc(r.card)}» لوحة أسعار. فتحها هنا يوقفها على الجهاز الآخر، وتبقى موادك وروابط زبائنك كما هي.${mine ? '<br><b>على هذا الجهاز لوحة محل آخر ستُستبدل، فاحفظ رابطها أولاً.</b>' : ''}`, 'افتحها هنا'],
    }[r.mode];
    box.innerHTML = `<div class="card"><h1 style="margin-bottom:8px">${T[0]}</h1><p style="margin-bottom:16px">${T[1]}</p><div class="acts"><button class="b main" type="button" id="go">${T[2]}</button>${mine ? '<a class="b" href="/asaar/">لوحتي الحالية</a>' : ''}</div></div>`;
    $('#go').onclick = (e) => { e.target.disabled = true; go(true); };
  };
  go(false);
}

/** «هل تريد إضافة بضاعتك؟»: لوحة لهذه البطاقة، لا يظهر منها شيء قبل موافقة الإدارة */
async function fromAsk(id) {
  const mine = store.get(MINE);
  let on = true; stop = () => { on = false; };
  box.innerHTML = '<p class="mut">جارٍ التحميل…</p>';
  const send = (p_go, p_phone = '') => rpc('pr_ask', { p_listing: id, p_token: mine, p_go, p_phone }).catch(() => ({ ok: false }));
  const enter = (r) => { if (r.token) { store.set(MINE, r.token); store.del(KEPT); } history.replaceState(null, '', location.pathname); owner(r.token || mine, r); };
  const r = await send(false);
  if (!on) return;
  if (!r.ok) {
    box.innerHTML = `<div class="card"><h2>تعذّر فتح اللوحة</h2><p class="mut" style="margin-bottom:12px">${esc(errText(r.error, {}))}</p><div class="acts"><button class="b main" type="button" id="again">إعادة المحاولة</button><a class="b" href="/?l=${id}">رجوع إلى البطاقة</a></div></div>`;
    $('#again').onclick = () => fromAsk(id); return;
  }
  if (r.items) { enter(r); return; }
  const w = goods(r.food);
  document.title = `أضف ${w}`;
  box.innerHTML = `<form class="card" id="askf"><h1 style="margin-bottom:8px">هل تريد إضافة ${w}؟</h1><p style="margin-bottom:14px">لصاحب «${esc(r.card)}». تكتب ${r.food ? 'وجباتك' : 'موادك'} وأسعارها، ثم تضغط «انشر». بعد موافقة إدارة الدليل يظهر في بطاقتك زر «${r.food ? 'اطلب وجبتك' : 'اطلب بضاعتك'}»، فيختار الزبون ويُحسب المجموع ويصلك طلبه على واتساب.</p>
    ${r.mode === 'use' ? `<p style="margin-bottom:14px">على هذا الجهاز لوحة «${esc(r.shop)}»، وستُستعمل لهذه البطاقة.</p>` : `<label>رقم جوالك (تصله الطلبات)<input name="phone" type="tel" dir="ltr" maxlength="20" autocomplete="tel" required></label>${mine ? '<p style="margin-bottom:14px"><b>على هذا الجهاز لوحة محل آخر ستُستبدل، فاحفظ رابطها أولاً.</b></p>' : ''}`}
    ${errBox}<div class="acts"><button class="b main">موافق، أضف ${r.food ? 'قائمتي' : 'بضاعتي'}</button><a class="b" href="/?l=${id}">لا، رجوع</a></div></form>`;
  $('#askf').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target; const b = $('button', f); b.disabled = true;
    const x = await send(true, f.phone ? normalizePhone(f.phone.value) : '');
    if (!on) return;
    if (x.ok) enter(x); else { b.disabled = false; formErr(f, errText(x.error, x)); }
  };
}

async function start() {
  stop(); stop = () => {}; box.onclick = null; box.onchange = null;
  if (dlg.open) dlg.close();
  const h = location.hash.slice(1);
  const a = /^a=([\w-]{22})$/.exec(h);
  if (a) {
    const mine = store.get(MINE);
    history.replaceState(null, '', location.pathname);   // رابط اللوحة لا يبقى ظاهراً في شريط العنوان
    if (mine && mine !== a[1] && !(await ask('محل آخر على هذا الجهاز', 'توجد لوحة محل أخرى محفوظة هنا. فتح هذا الرابط يستبدلها، فتأكد أنك حفظت رابطها.', 'فتح الجديدة'))) { owner(mine); return; }
    store.set(MINE, a[1]); store.set(KEPT, 1);
    owner(a[1]); return;
  }
  if (/^[\w-]{22}$/.test(h)) { customer(h); return; }
  const c = /^c=([\w-]{22})$/.exec(h);
  if (c) { fromCard(c[1]); return; }
  const n = /^n=(\d{1,12})$/.exec(h);
  if (n) { fromAsk(Number(n[1])); return; }
  const mine = store.get(MINE);
  if (h === 'i' && mine) {
    box.innerHTML = '<p class="mut">جارٍ التحميل…</p>';
    const r = await rpc('pr_me', { p_token: mine }).catch(() => null);
    if (location.hash !== '#i') return;
    if (r && r.ok) { customer(r.key, true); return; }
    history.replaceState(null, '', location.pathname);
  }
  if (mine) owner(mine); else welcome();
}
window.addEventListener('hashchange', () => { window.scrollTo(0, 0); start(); });
start();
