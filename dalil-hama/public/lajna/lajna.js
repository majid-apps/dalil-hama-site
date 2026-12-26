// دليل حماة — لجان الأحياء (v1.27.0، migration 0033): /lajna/
//   /lajna/            تعريف قصير (لا قائمة باللجان)
//   /lajna/#n=رقم أو #رمز   من بطاقة اللجنة أو المختار (0079): التسجيل إن فعّله الرئيس، أو طلب البرنامج
//   /lajna/#c=رمز      رابط صاحب الرقم من الإدارة: يفتح لوحة لجنته
//   /lajna/#c=slug.key.kind تسجيل أهل الحي على خدمة فعّلتها اللجنة (0087) (الاسم الثلاثي، الرقم الوطني، الهاتف، الأفراد، البناء والشقة، الشارع)
//   /lajna/#a=رمز      لوحة رئيس اللجنة أو العضو: القائمة والدفعات والاستيراد والأعضاء
// الرمز بعد # فلا يصل إلى سجلات الخادم. الرقم الوطني لا يقرؤه إلا من معه رابط لجنة، ولا شيء منه في الدليل العام.
import { rpc, esc, toLatinDigits, fmtNum, waHref, normalizePhone } from '/assets/js/core.js';

const box = document.getElementById('box');
const SAVED = 'dh:lj-a';
const CARDS = 'dh:lajna-cards';   // أرقام بطاقاته: يظهر له فيها زر لوحته في الدليل (app.js)
const PANELS = 'dh:lj-panels';  // رمز لوحة كل بطاقة
const PEND = 'dh:lj-ask';         // رمز طلب لم يُقبل بعد
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاولوا بعد قليل.',
  not_found: 'هذا الرابط غير صالح أو أُلغي. اطلبوا رابطاً جديداً من رئيس اللجنة.',
  closed: 'التسجيل مغلق حالياً.',
  name: 'اكتبوا الاسم الثلاثي كاملاً (الاسم واسم الأب والكنية).',
  nid: 'الرقم الوطني 11 رقماً. تأكدوا منه.',
  phone: 'رقم الهاتف غير صحيح.',
  family: 'عدد أفراد الأسرة بين 1 و40.',
  bldg: 'اكتبوا رقم البناء والشقة.',
  street: 'اسم الشارع طويل جداً.',
  off: 'هذه الخدمة متوقفة حالياً.',
  taken: 'لهذه البطاقة لوحة مسبقاً. اطلبوا رابطها من رئيس اللجنة، أو راسلوا إدارة الدليل.',
  dup: 'هذا الرقم الوطني مسجَّل مسبقاً. لا حاجة لتسجيله مرة ثانية.',
  count: 'عدد الأسماء بين 1 و1000.',
  empty: 'لا أسماء منتظرة لتُضاف إلى الدفعة.',
  rows: 'الملف كبير: 2000 سطر كحد أقصى في المرة.',
  not_eligible: 'لا يمكن التأكيد: اسمكم ليس في دفعة توزيع بعد.',
  full: 'وصلتم الحد الأقصى.',
  busy: 'في هذه الخدمة أسماء مسجَّلة فلا تُزال. أغلقوا تسجيلها بدلاً من ذلك.',
  svc_name: 'اكتبوا اسم الخدمة (من حرفين إلى 30).',
  no_service: 'لم تُفعَّل أي خدمة بعد.',
};
const errText = (e) => ERR[e] || 'تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.';
const $ = (s, r = document) => r.querySelector(s);
// خدمات أهل الحي: لا شيء مفعّل حتى تفعّله اللجنة. المازوت يظهر دائماً ولو خاملاً
const PRESETS = [['mazout', 'المازوت', '🛢'], ['gas', 'الغاز', '🔥'], ['bread', 'الخبز', '🍞'], ['aid', 'المساعدات', '📦']];
const svcIcon = (k) => (PRESETS.find((p) => p[0] === k) || [0, 0, '📋'])[2];
const SOON = '<button class="btn btn-soft btn-lg" type="button" disabled style="opacity:.55">🛢 توزيع المازوت — لم تفعّله اللجنة بعد</button>';
const svcLinks = (list, href) => `<div class="lj-acts">${list.map((v) => `<a class="btn btn-gold btn-lg" href="${esc(href(v.kind))}">${svcIcon(v.kind)} ${esc(v.title)}</a>`).join('')}${list.some((v) => v.kind === 'mazout') ? '' : SOON}</div>`;
const day = (v) => new Date(v + 'T12:00:00').toLocaleDateString('ar-SY-u-nu-latn');
const myUrl = (slug, key, ref) => `${location.origin}/lajna/#r=${slug}.${key}.${ref}`; // الرابط الشخصي للمسجَّل
/** عنوان الواجهة العلوية: الكلمة الأخيرة تُذهَّب */
const hero = (title, sub = '') => {
  const w = String(title).trim().split(' '), last = w.pop();
  $('#lj-ht').innerHTML = `${esc(w.join(' '))} <span>${esc(last)}</span>`.trim();
  $('#lj-hs').textContent = sub;
};
const hash = () => { const h = location.hash.slice(1); try { return decodeURIComponent(h); } catch { return h; } };

// ───────────────────────── الصفحة الرئيسية ─────────────────────────
// لا قائمة باللجان ولا تسجيل من هنا: التسجيل برابط سرّي يوزّعه رئيس لجنة الحي وحده.
function home() {
  const saved = localStorage.getItem(SAVED);
  hero('لجان الأحياء', 'خدمة لأهل الحي، بإشراف لجنة الحي أو المختار');
  box.innerHTML = `<div class="lj-box lj-center"><div class="lj-big">🏘</div><h2 style="justify-content:center">كيف أسجّل؟</h2>
    <p>التسجيل يتم عبر الرابط الذي ترسله لجنة حيّكم أو مختاركم. إن لم يصلكم الرابط فتواصلوا معهم.</p>
    ${saved ? `<a class="btn btn-soft" href="#a=${esc(saved)}">🗂 لوحة اللجنة</a>` : ''}</div>`;
}

// نص حالة المستفيد (يُستعمل من الاستعلام بالرقم الوطني ومن الرابط الشخصي)
function statusHtml(r) {
  const what = esc(r.title || 'المازوت');
  const b = r.batch;
  const det = b ? `<div class="lj-box" style="margin:10px 0"><b>الدفعة رقم ${fmtNum(b.id)}</b> — ${day(b.day)}${b.source ? ' · ' + esc(b.source) : ''}
    ${b.qty ? `<br>🛢 الكمية: ${esc(b.qty)}` : ''}${b.place ? `<br>📍 المكان: ${esc(b.place)}` : ''}${b.when ? `<br>🕒 الموعد: ${esc(b.when)}` : ''}</div>` : '';
  const hello = `<p>أهلاً <b>${esc(r.first)}</b>،</p>`;
  if (r.status === 'waiting') return `${hello}<p>أنتم مسجَّلون وبانتظار دوركم في التوزيع. حين يحين دوركم تصلكم رسالة بالكمية والمكان والموعد، وتظهر هنا أيضاً.</p>`;
  if (r.confirmed) return `${hello}<p>✅ سجّلنا تأكيدكم لاستلام ${what}. شكراً لكم.</p>${det}`;
  if (r.status === 'batch') return `${hello}<p>🎉 <b>حان دوركم</b> لاستلام ${what}. راجعوا التفاصيل ثم:<br>1) استلموا حصتكم 2) وقّعوا على القائمة الورقية عند اللجنة 3) اضغطوا «أؤكد الاستلام».</p>${det}`;
  return `${hello}<p>سجّلت اللجنة استلامكم. <b>هل استلمتم فعلاً؟</b> نرجو تأكيدكم بعد توقيعكم على القائمة الورقية.</p>${det}`;
}
const canConfirm = (r) => r.status !== 'waiting' && !r.confirmed;

// الرابط الشخصي #r=slug.key.ref: حالة المستفيد وتأكيد الاستلام دون رقم وطني
async function mine(ref) {
  const [slug, key, rf] = ref.split('.');
  const load = async () => {
    let r; try { r = await rpc('lj_my', { p_slug: slug || '', p_key: key || '', p_ref: rf || '' }); } catch { r = null; }
    if (!r || !r.ok) { hero(r && r.error === 'not_found' ? 'رابط غير صالح' : 'لم تُفتح الصفحة', ''); box.innerHTML = `<div class="lj-box lj-center"><div class="lj-big">⚠️</div><p>${r ? errText(r.error) : errText()}</p></div>`; return; }
    hero(`تسجيل ${r.title || 'المازوت'}`, 'متابعة دوركم وتأكيد الاستلام');
    box.innerHTML = `<div class="lj-box"><div id="lj-my">${statusHtml(r)}</div>
      ${canConfirm(r) ? '<button class="btn btn-primary btn-lg" type="button" id="lj-ok" style="width:100%;min-height:54px;border-radius:16px">✅ أؤكد الاستلام</button>' : ''}</div>`;
    const ok = $('#lj-ok');
    if (ok) ok.addEventListener('click', async () => {
      ok.disabled = true;
      try { const c = await rpc('lj_my_confirm', { p_slug: slug, p_key: key, p_ref: rf }); if (c.ok) load(); else { ok.disabled = false; alert(errText(c.error)); } } catch { ok.disabled = false; alert(errText()); }
    });
  };
  load();
}

// ───────────────────────── من بطاقة اللجنة أو المختار (0079) ─────────────────────────
const stored = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
const remember = (card) => { const l = stored(CARDS, []); if (!l.includes(card)) localStorage.setItem(CARDS, JSON.stringify([...l, card])); };
const warn = (t) => { box.innerHTML = `<div class="lj-box lj-center"><div class="lj-big">⚠️</div><p>${t}</p><a class="btn btn-soft" href="/">العودة إلى الدليل</a></div>`; };

async function page(card, key) {
  let r;
  try { r = await rpc('lj_page', { p_card: card, p_key: key }); } catch { r = null; }
  if (!r || !r.ok) { hero('لجان الأحياء'); warn(errText(r && r.error)); return; }
  // لوحة محفوظة على هذا الجوال لهذه البطاقة (رمزها محفوظ برقم البطاقة)، أو طلب بانتظار الموافقة
  let mine = stored(PANELS, {})[r.card] || null; let state = '';
  const tok = stored(PEND, {})[r.card];
  if (!mine && tok) {
    try { state = (await rpc('lj_state', { p_token: tok })).state || ''; } catch { state = ''; }
    if (state === 'live') { mine = tok; keep(r.card, tok); }
  }
  hero(r.name, 'خدمات أهل الحي');
  if (mine) { box.innerHTML = `<div class="lj-box lj-center"><div class="lj-big">🗂</div><a class="btn btn-gold btn-lg" href="#a=${esc(mine)}">لوحة اللجنة</a></div>`; return; }
  const ph = (r.phones || [])[0];
  if (r.committee) {
    const call = ph ? `<div class="lj-acts" style="margin-top:12px"><a class="btn btn-soft" href="tel:${esc(ph)}">📞 اتصال</a>${/^09/.test(ph) ? `<a class="btn btn-wa" target="_blank" rel="noopener" href="${esc(waHref(ph, (r.services || []).length ? `السلام عليكم، أريد رابط التسجيل في خدمات الحي (${r.name}).` : `السلام عليكم، نرجو تفعيل برنامج الخدمات لأهل الحي (${r.name}).`))}">${(r.services || []).length ? 'اطلبوا رابط التسجيل' : 'اطلبوا التفعيل'}</a>` : ''}</div>` : '';
    const list = r.services || [];
    box.innerHTML = `<div class="lj-box lj-center"><div class="lj-big">🏘</div><h2 style="justify-content:center">${list.length ? 'خدمات أهل الحي' : 'تفعيل برنامج الخدمات لأهل الحي'}</h2>
      ${r.reg && list.length ? `<p>اختاروا الخدمة للتسجيل أو الاستعلام:</p>${svcLinks(list, (k) => `#c=${r.reg}.${k}`)}`
    : list.length ? `<p>المفعّل الآن: <b>${list.map((v) => esc(v.title)).join('، ')}</b>. التسجيل برابط ترسله اللجنة لأهل الحي.</p>${call}`
      : `<p>يفعّل رئيس اللجنة ما يريده من لوحته. لم تُفعَّل أي خدمة بعد.</p><div class="lj-acts">${SOON}</div>${call}`}</div>`;
    return;
  }
  const wait = '<p>وصل طلبكم إلى إدارة الدليل. بعد الموافقة افتحوا هذه الصفحة من الجوال نفسه فتظهر لوحة اللجنة.</p>';
  box.innerHTML = `<div class="lj-box"><h2>برنامج للجنة الحي أو المختار</h2><p>تفعّل اللجنة ما تريده (المازوت، الغاز، الخبز، المساعدات أو غيرها)، ويسجّل الأهالي من جوالاتهم برابط خاص، ثم تُرتَّب الدفعات وتُطبع أوراق الاستلام ويؤكد كل مستفيد استلامه.</p>
    ${state === 'wait' ? wait : `${state === 'refused' ? '<p class="lj-err">لم يُقبل الطلب السابق.</p>' : ''}<form class="lj-form" id="lj-ask" novalidate><label>رقم هاتف رئيس اللجنة أو المختار<input class="input" name="phone" inputmode="tel" dir="ltr" maxlength="20" required></label>
      <p class="lj-err" id="lj-ae" role="alert"></p><button class="btn btn-gold btn-lg" type="submit">اطلبوا البرنامج</button></form>`}</div>`;
  const f = $('#lj-ask');
  if (f) f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const btn = f.querySelector('button'); btn.disabled = true;
    const t = newToken(); let a;
    try { a = await rpc('lj_ask', { p_card: r.card, p_phone: toLatinDigits(f.elements.phone.value).replace(/\D/g, ''), p_token: t }); } catch { a = null; }
    if (a && a.ok) { localStorage.setItem(PEND, JSON.stringify({ ...stored(PEND, {}), [r.card]: t })); f.outerHTML = wait; }
    else { $('#lj-ae').textContent = errText(a && a.error); btn.disabled = false; }
  });
}
function keep(card, t) { localStorage.setItem(PANELS, JSON.stringify({ ...stored(PANELS, {}), [card]: t })); localStorage.setItem(SAVED, t); remember(card); }

// رابط صاحب الرقم من الإدارة: زر واحد يربط لوحة اللجنة بهذا الجوال
async function claim(owner) {
  let r;
  try { r = await rpc('lj_card', { p_owner: owner }); } catch { r = null; }
  if (!r || !r.ok) { hero('لجان الأحياء'); warn(errText(r && r.error)); return; }
  hero(r.name, 'لوحة اللجنة');
  box.innerHTML = `<div class="lj-box lj-center"><div class="lj-big">👑</div><p>هذا الرابط لرئيس اللجنة أو المختار وحده: من يفتح اللوحة يرى أسماء الأهالي وأرقامهم.</p>
    <button class="btn btn-gold btn-lg" type="button" id="lj-take">افتحوا اللوحة على هذا الجوال</button><p class="lj-err" id="lj-te" role="alert"></p></div>`;
  $('#lj-take').addEventListener('click', async (ev) => {
    ev.target.disabled = true;
    const t = stored(PANELS, {})[r.card] || newToken(); let a;
    try { a = await rpc('lj_card', { p_owner: owner, p_token: t }); } catch { a = null; }
    if (a && a.ok) { keep(r.card, t); location.hash = `a=${t}`; }
    else { $('#lj-te').textContent = errText(a && a.error); ev.target.disabled = false; }
  });
}

// ───────────────────────── تسجيل الأهالي ─────────────────────────
async function register(ref) {
  const [slug, key, kd = ''] = ref.split('.');
  let info;
  try { info = await rpc('lj_info', { p_slug: slug || '', p_key: key || '', p_kind: kd }); } catch { info = null; }
  if (!info || !info.ok) { hero(info && info.error === 'not_found' ? 'رابط غير صالح' : 'لم تُفتح الصفحة', ''); box.innerHTML = `<div class="lj-box lj-center"><div class="lj-big">⚠️</div><p>${info ? errText(info.error) : errText()}</p></div>`; return; }
  const list = info.services || [];
  if (!info.kind || (!kd && list.length > 1)) {
    hero(info.name, 'خدمات أهل الحي');
    box.innerHTML = `<div class="lj-box lj-center"><p>${list.length ? 'اختاروا الخدمة:' : 'لم تفعّل اللجنة هذه الخدمة بعد.'}</p>${svcLinks(list, (k) => `#c=${slug}.${key}.${k}`)}</div>`;
    return;
  }
  const kind = info.kind, what = esc(info.title);
  hero(info.name, `تسجيل أهل الحي على ${info.title}`);
  // الإغلاق يوقف التسجيل الجديد وحده: من سجّل يبقى له الاستعلام وتأكيد الاستلام
  box.innerHTML = `${info.open ? `<details class="lj-fold"><summary>❓ كيف أسجّل وأتابع دوري؟</summary><div>${GUIDE.resident(what)}</div></details><div class="lj-box"><h2>بيانات رب الأسرة</h2>
    <div class="lj-trust"><span aria-hidden="true">🔒</span><span>سجّلوا بياناتكم مرة واحدة. تصل إلى لجنة الحي أو المختار وحدهم، وتُستعمل لتوزيع ${what} فقط.</span></div>
    <form class="lj-form" id="lj-f" novalidate autocomplete="off">
      <label>الاسم الثلاثي<input class="input" name="name" maxlength="80" required autocomplete="name"></label>
      <label>الرقم الوطني <em>(11 رقماً)</em><input class="input" name="nid" inputmode="numeric" dir="ltr" maxlength="14" required></label>
      <label>رقم الهاتف<input class="input" name="phone" inputmode="tel" dir="ltr" maxlength="20" required autocomplete="tel"></label>
      <label>عدد أفراد الأسرة<input class="input" name="family" inputmode="numeric" maxlength="2" required></label>
      <label>رقم البناء والشقة<input class="input" name="bldg" maxlength="60" required placeholder="مثال: بناء 12، شقة 5"></label>
      <label>اسم الشارع <em>(اختياري)</em><input class="input" name="street" maxlength="80"></label>
      <p class="lj-err" id="lj-e" role="alert"></p>
      <button class="btn btn-gold btn-lg" type="submit">✅ تسجيل</button>
    </form></div>` : `<div class="lj-box lj-center"><div class="lj-big">⏸</div><p>${ERR.closed}</p></div>`}
    <div class="lj-box"><h2>سجّلتم سابقاً؟ استعلموا وأكّدوا الاستلام</h2>
      <form class="lj-form" id="lj-c" novalidate><label>الرقم الوطني<input class="input" name="nid" inputmode="numeric" dir="ltr" maxlength="14"></label>
      <button class="btn btn-soft" type="submit">استعلام</button></form><div id="lj-cr" style="margin-top:10px" aria-live="polite"></div></div>`;
  const checkNid = () => toLatinDigits($('#lj-c').elements.nid.value).replace(/\D/g, '');
  const showStatus = async () => {
    const out = $('#lj-cr'), nid = checkNid();
    if (nid.length !== 11) { out.innerHTML = `<p class="lj-err">${ERR.nid}</p>`; return; }
    let r; try { r = await rpc('lj_status', { p_slug: slug, p_key: key, p_nid: nid, p_kind: kind }); } catch { r = null; }
    if (!r || !r.ok) { out.innerHTML = `<p class="lj-err">${r ? errText(r.error) : errText()}</p>`; return; }
    if (!r.found) { out.innerHTML = `<p>هذا الرقم الوطني غير مسجَّل. ${info.open ? 'سجّلوا من النموذج أعلاه.' : ERR.closed}</p>`; return; }
    out.innerHTML = statusHtml(r) + (canConfirm(r) ? '<button class="btn btn-primary btn-lg" type="button" id="lj-ok">✅ أؤكد الاستلام</button>' : '');
    const ok = $('#lj-ok');
    if (ok) ok.addEventListener('click', async () => {
      ok.disabled = true;
      try { const c = await rpc('lj_confirm', { p_slug: slug, p_key: key, p_nid: nid, p_kind: kind }); if (c.ok) showStatus(); else { out.innerHTML = `<p class="lj-err">${errText(c.error)}</p>`; } } catch { out.innerHTML = `<p class="lj-err">${errText()}</p>`; }
    });
  };
  $('#lj-c').addEventListener('submit', (ev) => { ev.preventDefault(); showStatus(); });
  if (info.open) $('#lj-f').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target, e = $('#lj-e'), btn = f.querySelector('button');
    const v = (n) => toLatinDigits(f.elements[n].value.trim());
    const fam = parseInt(v('family'), 10);
    e.textContent = '';
    if (v('name').split(/\s+/).filter(Boolean).length < 3) { e.textContent = ERR.name; return; }
    if (!/^\d{11}$/.test(v('nid').replace(/\D/g, ''))) { e.textContent = ERR.nid; return; }
    if (v('phone').replace(/\D/g, '').length < 9) { e.textContent = ERR.phone; return; }
    if (!(fam >= 1 && fam <= 40)) { e.textContent = ERR.family; return; }
    if (!f.elements.bldg.value.trim()) { e.textContent = ERR.bldg; return; }
    btn.disabled = true;
    try {
      const r = await rpc('lj_register', { p_slug: slug, p_key: key, p_name: f.elements.name.value.trim(), p_nid: v('nid'), p_phone: normalizePhone(v('phone')), p_family: fam, p_bldg: f.elements.bldg.value.trim(), p_street: f.elements.street.value.trim(), p_kind: kind });
      if (r && r.ok) {
        const link = myUrl(slug, key, r.ref);
        hero('تم التسجيل', 'أنتم في قائمة الانتظار');
        box.innerHTML = `<div class="lj-box lj-center"><div class="lj-check" aria-hidden="true">✓</div><h1>تم تسجيلكم بنجاح</h1><p>شكراً لكم. أنتم الآن في قائمة الانتظار، وحين يحين دوركم تصلكم رسالة من ${esc(info.name)} بالكمية والمكان والموعد.</p>
          <p><b>احفظوا هذا الرابط</b> لمتابعة دوركم وتأكيد الاستلام لاحقاً:</p><p class="lj-link">${esc(link)}</p>
          <div class="lj-acts"><a class="btn btn-gold" href="${esc(link)}">متابعة حالتي</a></div></div>`;
        return;
      }
      e.textContent = errText(r && r.error);
    } catch { e.textContent = errText(); }
    btn.disabled = false;
  });
}

// ───────────────────────── لوحة اللجنة ─────────────────────────
const S = { kind: '', token: '', me: null, tab: 'waiting', sort: 'time', q: '', batch: null, rows: [], sel: new Set(), seq: 0 };
const SORTS = [['time', 'الأقدمية (الأول فالأول)'], ['street', 'الشارع ثم البناء'], ['bldg', 'البناء ثم الشارع'], ['family', 'الأكبر أسرة أولاً']];
const sortOpts = () => SORTS.map(([k, n]) => `<option value="${k}"${S.sort === k ? ' selected' : ''}>${n}</option>`).join('');
const T = () => (S.me && S.me.title) || 'المازوت';
const regUrl = () => `${location.origin}/lajna/#c=${S.me.slug}.${S.me.reg_key}.${S.me.kind}`; // رابط تسجيل أهل الحي
const bLabel = (b) => `دفعة ${b.id}${b.source ? ' — ' + b.source : ''}${b.title ? ' — ' + b.title : ''}`;
/** «3 أسماء»، «12 اسماً» */
const names = (n) => (n === 1 ? 'اسم واحد' : n === 2 ? 'اسمان' : `${fmtNum(n)} ${n >= 3 && n <= 10 ? 'أسماء' : 'اسماً'}`);
const STAT = { waiting: 'منتظر', batch: 'في دفعة', delivered: 'استلم' };

async function admin(token) {
  S.token = token; S.kind = '';
  box.innerHTML = '<div class="lj-box lj-center"><p>جارٍ التحميل…</p></div>';
  let me;
  try { me = await rpc('lj_me', { p_token: token }); } catch { me = null; }
  if (!me || !me.ok) { hero(me && me.error === 'not_found' ? 'رابط غير صالح' : 'لم تُفتح اللوحة', ''); box.innerHTML = `<div class="lj-box lj-center"><div class="lj-big">⚠️</div><p>${me ? errText(me.error) : errText()}</p></div>`; return; }
  S.me = me; S.kind = me.kind || '';
  localStorage.setItem(SAVED, token);
  if (!me.kind) { servicesView(); return; }
  await loadList(me);
}

/** تغيير الخدمة المعروضة: قائمتها ودفعاتها وحدها */
async function pick(kind) {
  S.kind = kind; S.tab = 'waiting'; S.batch = null; S.q = ''; S.sel.clear();
  const q = $('#lj-q'); if (q) q.value = '';
  await admin2();
}
async function admin2() {
  let me;
  try { me = await rpc('lj_me', { p_token: S.token, p_kind: S.kind }); } catch { me = null; }
  if (!me || !me.ok) { toast(errText(me && me.error)); return; }
  S.me = me; S.kind = me.kind || '';
  if (!me.kind) { servicesView(); return; }
  await loadList(me);
}

function servicesView() {
  const m = S.me, chair = m.role === 'chair', on = m.services || [];
  const has = (k) => on.find((v) => v.kind === k);
  const rows = [...PRESETS.map(([k, n]) => [k, n]), ...on.filter((v) => !PRESETS.some((p) => p[0] === v.kind)).map((v) => [v.kind, v.title])];
  hero(m.committee, 'خدمات أهل الحي');
  box.innerHTML = `<div class="lj-box"><h2>ماذا تفعّل لجنتكم؟</h2><p>لا يظهر للأهالي إلا ما تفعّلونه، ولكل خدمة قائمتها ودفعاتها.</p>
    ${rows.map(([k, n]) => `<div class="lj-row" style="grid-template-columns:1fr auto"><span><b>${svcIcon(k)} ${esc(n)}</b><small>${has(k) ? '✅ مفعّلة' : 'غير مفعّلة'}</small></span>
      ${has(k) ? `<span><button class="btn btn-gold" type="button" data-svc="${esc(k)}">فتح</button>${chair ? ` <button class="btn btn-soft" type="button" data-off="${esc(k)}">إيقاف</button>` : ''}</span>` : chair ? `<button class="btn btn-primary" type="button" data-on="${esc(k)}">تفعيل</button>` : '<span></span>'}</div>`).join('')}
    ${chair ? `<form class="lj-form" id="lj-s" novalidate style="margin-top:14px"><label>خدمة أخرى<input class="input" name="title" maxlength="30" placeholder="مثال: أسطوانات الأوكسجين"></label><button class="btn btn-soft" type="submit">➕ تفعيل</button></form>`
    : on.length ? '' : '<p class="lj-note">التفعيل لرئيس اللجنة.</p>'}</div>`;
  const f = $('#lj-s');
  if (f) f.addEventListener('submit', (ev) => { ev.preventDefault(); const t = f.elements.title.value.trim(); if (t) setService(true, '', t); });
}
async function setService(on, kind, title = '') {
  let r;
  try { r = await rpc('lj_service', { p_token: S.token, p_on: on, p_kind: kind, p_title: title }); } catch { r = null; }
  if (!r || !r.ok) { toast(errText(r && r.error)); return; }
  if (!on && S.kind === kind) S.kind = '';
  let me;
  try { me = await rpc('lj_me', { p_token: S.token, p_kind: S.kind }); } catch { me = null; }
  if (me && me.ok) { S.me = me; S.kind = me.kind || ''; }
  servicesView();
}

const LIST_MAX = 1000; // أقصى ما تعيده lj_list (الافتراضي 500: كانت ورقة دفعة أكبر تُطبع ناقصة)
async function loadList(known) {
  const seq = ++S.seq;
  try {
    const [me, l] = await Promise.all([
      known || rpc('lj_me', { p_token: S.token, p_kind: S.kind }),
      rpc('lj_list', { p_token: S.token, p_status: S.tab, p_sort: S.sort, p_batch: S.batch, p_q: S.q, p_limit: LIST_MAX, p_kind: S.kind }),
    ]);
    if (seq !== S.seq) return; // وصل متأخراً بعد طلب أحدث (بحث أو تبويب آخر)
    if (me.ok) S.me = me;
    S.rows = l.ok ? l.rows : [];
    if (!l.ok) toast(errText(l.error));
  } catch { if (seq !== S.seq) return; toast(errText()); }
  S.sel = new Set([...S.sel].filter((id) => S.rows.some((r) => r.id === id)));
  hero(`${S.me.committee}`, S.me.role === 'chair' ? 'لوحة رئيس اللجنة' : 'لوحة عضو اللجنة');
  drawList();
}

let toastT;
function toast(t) {
  const e = $('#lj-t');
  e.textContent = t; e.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => e.classList.remove('show'), 5000);
}
/** طلب يغيّر شيئاً: يعيد true إن نجح، وإلا يُظهر سبب الفشل */
async function send(fn, args) {
  try {
    const r = await rpc(fn, { p_token: S.token, ...args });
    if (!r.ok) toast(errText(r.error));
    return r.ok;
  } catch { toast(errText()); return false; }
}
async function copy(btn, text) {
  try { await navigator.clipboard.writeText(text); btn.textContent = 'تم النسخ ✓'; } catch { toast('تعذّر النسخ: اضغطوا مطولاً على الرابط وانسخوه.'); }
}

const ICON_NOTE = { batch: '📲 أبلغه بدوره', delivered: '📲 اطلب تأكيد الاستلام' };
function waMsg(r) {
  const m = S.me, b = m.batches.find((x) => x.id === r.batch_id) || {};
  const link = myUrl(m.slug, m.reg_key, r.ref);
  const first = r.name.split(' ')[0];
  if (r.status === 'batch') {
    return `السلام عليكم ${first}،\nحان دوركم لاستلام ${T()} — ${m.committee}.\n${b.qty ? `🛢 الكمية: ${b.qty}\n` : ''}${b.place ? `📍 المكان: ${b.place}\n` : ''}${b.when ? `🕒 الموعد: ${b.when}\n` : ''}\nبعد الاستلام ووضع توقيعكم على القائمة الورقية، أكّدوا الاستلام من هذا الرابط:\n${link}`;
  }
  return `السلام عليكم ${first}،\nسجّلت ${m.committee} استلامكم لحصة ${T()}. نرجو تأكيد الاستلام من هذا الرابط:\n${link}`;
}
function rowHtml(r) {
  return `<label class="lj-row"><input type="checkbox" data-id="${r.id}"${S.sel.has(r.id) ? ' checked' : ''}><i class="lj-av" aria-hidden="true">${esc(r.name.trim().charAt(0))}</i><span><b>${esc(r.name)}<span class="lj-tag s-${r.status}">${STAT[r.status]}</span>${r.confirmed ? '<span class="lj-tag ok">✔ أكّد الاستلام</span>' : ''}</b>
    <small>🆔&nbsp;<span class="ltr">${esc(r.nid)}</span> · 📞&nbsp;<span class="ltr">${esc(r.phone)}</span><br>👪 ${fmtNum(r.family)} · 🏢 ${esc(r.bldg)}${r.street ? ` · ${esc(r.street)}` : ''}</small>${ICON_NOTE[r.status] && !r.confirmed && r.phone ? `<a class="btn btn-soft lj-wa" data-notify="${r.id}" href="${waHref(normalizePhone(r.phone), waMsg(r))}" target="_blank" rel="noopener">${ICON_NOTE[r.status]}${r.notified ? ' ✓' : ''}</a>` : ''}<span class="lj-sig">التوقيع: ____________</span></span></label>`;
}

function printHead(m) {
  const b = S.batch && m.batches.find((x) => x.id === S.batch);
  if (b) return `<h2>أسماء المستلمين — الدفعة رقم ${fmtNum(b.id)}</h2><p>${esc(m.committee)} · التاريخ: ${day(b.day)}${b.source ? ' · المصدر: ' + esc(b.source) : ''}${b.title ? ' (' + esc(b.title) + ')' : ''}${b.liters ? ' · الكمية: ' + fmtNum(b.liters) + ' لتر' : ''} · عدد الأسماء: ${fmtNum(S.rows.length)}</p>`;
  return `<h2>قائمة الأسماء — ${esc(m.committee)}</h2><p>التاريخ: ${new Date().toLocaleDateString('ar-SY-u-nu-latn')} · عدد الأسماء: ${fmtNum(S.rows.length)}</p>`;
}

function drawList() {
  const m = S.me, chair = m.role === 'chair', url = regUrl();
  // خانة البحث تُعاد كما هي: ما كُتب فيها أثناء انتظار الرد لا يضيع
  const q0 = $('#lj-q'), typed = q0 ? q0.value : S.q, at = q0 && document.activeElement === q0 ? q0.selectionStart : -1;
  const tabs = [['waiting', `منتظرون (${fmtNum(m.waiting)})`], ['batch', `في دفعات (${fmtNum(m.batch)})`], ['delivered', `استلموا (${fmtNum(m.delivered)})`], ['all', 'الكل']];
  const batchOpt = m.batches.map((b) => `<option value="${b.id}"${S.batch === b.id ? ' selected' : ''}>${esc(bLabel(b))} — ${fmtNum(b.done)}/${fmtNum(b.n)}</option>`).join('');
  const svcs = m.services || [];
  box.innerHTML = `<div class="lj-box lj-print">
    <div class="lj-tabs">${svcs.map((v) => `<button type="button" data-svc="${esc(v.kind)}" class="${v.kind === m.kind ? 'on' : ''}">${svcIcon(v.kind)} ${esc(v.title)}</button>`).join('')}<button type="button" data-go="services">${chair ? '➕ الخدمات' : 'الخدمات'}</button></div>
    <p class="lj-note" style="margin:0 0 12px">${chair ? '👑 رئيس اللجنة' : '👤 عضو'}${m.label ? ' — ' + esc(m.label) : ''} · التسجيل <b style="color:${m.open ? 'var(--wa-ink)' : 'var(--danger)'}">${m.open ? 'مفتوح' : 'مغلق'}</b></p>
    <div class="lj-stats"><div class="lj-stat"><b>${fmtNum(m.waiting)}</b><small>منتظر</small></div><div class="lj-stat"><b>${fmtNum(m.batch)}</b><small>في دفعة</small></div><div class="lj-stat"><b>${fmtNum(m.delivered)}</b><small>استلم${m.confirmed ? ` · ✔ ${fmtNum(m.confirmed)} أكّدوا` : ''}</small></div></div>
    <div class="lj-tabs">${tabs.map(([k, n]) => `<button type="button" data-tab="${k}" class="${S.tab === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    <div class="lj-bar"><select class="input" id="lj-sort" aria-label="الترتيب">${sortOpts()}</select>
      <select class="input" id="lj-batch" aria-label="الدفعة"><option value="">كل الدفعات</option>${batchOpt}</select>
      <input class="input full" id="lj-q" type="search" aria-label="بحث في الأسماء" placeholder="بحث بالاسم أو الرقم الوطني أو الهاتف أو البناء…" value="${esc(typed)}"></div>
    <div class="lj-prt">${printHead(m)}</div>
    <div id="lj-rows">${S.rows.length ? S.rows.map(rowHtml).join('') : '<p class="lj-note">لا توجد أسماء.</p>'}</div>
    <p class="lj-note" style="margin-top:10px">المعروض: ${names(S.rows.length)}${S.rows.length >= LIST_MAX ? ` (الأول ${LIST_MAX}؛ اختاروا دفعة أو استعملوا البحث)` : ''}</p>
    <div class="lj-sel" id="lj-sel"></div></div>
    <div class="lj-box"><h2>أدوات اللجنة</h2><div class="lj-tools">
      <button class="btn btn-gold wide" type="button" data-go="batch"><span class="ic">📦</span>دفعة توزيع جديدة</button>
      <button class="btn btn-soft" type="button" data-go="print"><span class="ic">🖨</span>${S.batch ? 'طباعة ورقة توزيع الدفعة' : 'طباعة هذه الأسماء'} (${fmtNum(S.rows.length)})</button>
      <button class="btn btn-soft" type="button" data-go="csv"><span class="ic">⬇️</span>تنزيل هذه الأسماء Excel (${fmtNum(S.rows.length)})</button>
      <button class="btn btn-soft" type="button" data-go="import"><span class="ic">📥</span>استيراد لائحة جاهزة</button>
      ${chair ? '<button class="btn btn-soft" type="button" data-go="members"><span class="ic">👥</span>روابط الأعضاء</button><button class="btn btn-soft" type="button" data-go="public"><span class="ic">🌐</span>التسجيل من بطاقة الدليل</button>' : ''}
      <button class="btn btn-soft" type="button" data-go="help"><span class="ic">❓</span>دليل الاستخدام</button>
      <button class="btn btn-soft" type="button" data-go="toggle"><span class="ic">${m.open ? '⏸' : '▶️'}</span>${m.open ? 'إغلاق التسجيل' : 'فتح التسجيل'}</button>
      ${chair ? '<button class="btn btn-soft" type="button" data-go="rotate"><span class="ic">🔄</span>تجديد رابط التسجيل</button>' : ''}</div>
      <p class="lj-note" style="margin:12px 0 0">«هذه الأسماء» = ما يظهر في القائمة الآن حسب التبويب والدفعة والبحث. اختاروا دفعة لتخرج ورقة توزيعها بعنوانها وتاريخها وعمود توقيع.</p></div>
    <div class="lj-box"><h2>رابط التسجيل لأهل الحي</h2><p class="lj-link">${esc(url)}</p>
      <div class="lj-acts"><button class="btn btn-soft" type="button" data-go="copy">نسخ الرابط</button>
      <a class="btn btn-wa" href="https://wa.me/?text=${encodeURIComponent('تسجيل ' + T() + ' — ' + m.committee + '\n' + url)}" target="_blank" rel="noopener">إرسال عبر واتساب</a></div></div>`;
  if (at >= 0) { const el = $('#lj-q'); el.focus(); el.setSelectionRange(at, at); }
  drawSel();
}

function drawSel() {
  const el = $('#lj-sel');
  if (!el) return;
  const n = S.sel.size;
  el.hidden = n === 0;
  el.innerHTML = n ? `<b style="flex:1 0 100%">محدّد: ${fmtNum(n)}</b>
    <button class="btn btn-primary" type="button" data-do="delivered">✅ استلموا</button>
    <button class="btn btn-soft" type="button" data-do="waiting">↩️ إلى المنتظرين</button>
    <button class="btn lj-danger" type="button" data-do="delete">🗑 حذف</button>` : '';
}

async function doBulk(what) {
  const ids = [...S.sel];
  if (!ids.length) return;
  if (what === 'delete' && !confirm(`حذف ${names(ids.length)} نهائياً؟`)) return;
  if (!await (what === 'delete' ? send('lj_reg_delete', { p_ids: ids }) : send('lj_mark', { p_ids: ids, p_status: what }))) return;
  S.sel.clear();
  await loadList();
}

// ───────────────────────── أدلة الاستخدام ─────────────────────────
const steps = (a) => `<ol class="lj-steps">${a.map((x) => `<li>${x}</li>`).join('')}</ol>`;
const GUIDE = {
  chair: () => `<p>أخي رئيس اللجنة، بين يديك أداة تجعل التسجيل والتوزيع <b>أسرع وأعدل وأوضح</b>، بلا دفاتر ضائعة ولا زحام ولا خلافات. وتجربتكم ستكون قدوة لأحياء المدينة كلها 🤍</p>` + steps([
    '<b>احفظوا رابط الإدارة</b> على جوالكم ولا ترسلوه لأحد: من يملكه يرى الأسماء. (أعضاء اللجنة لهم روابط خاصة، انظروا الخطوة 8.)',
    '<b>وزّعوا رابط التسجيل على أهل الحي:</b> في أسفل اللوحة «رابط التسجيل لأهل الحي»، واضغطوا «إرسال عبر واتساب» وانشروه في مجموعات الحي. يسجّل كل أب أسرة بياناته ويدخل «المنتظرين».',
    '<b>عندكم لوائح جاهزة؟</b> زر «استيراد لائحة جاهزة»: الصقوا الأسماء من Excel أو اختاروا ملف CSV. المكرر بالرقم الوطني يُتجاهل.',
    `<b>وصلت حصة ${T()}؟ أنشئوا «دفعة توزيع جديدة»:</b> المصدر والتاريخ والكمية، وكمية الأسرة ومكان الاستلام وموعده، وعدد الأسماء والترتيب (الأقدمية، الشارع، البناء، أو الأكبر أسرة). يُختار أول الأسماء من المنتظرين تلقائياً.`,
    '<b>أبلغوا أصحاب الدور:</b> في تبويب «في دفعات» اضغطوا «📲 أبلغه بدوره» بجانب كل اسم، فتفتح رسالة واتساب جاهزة بالكمية والمكان والموعد ورابطه الشخصي. اضغطوا «إرسال».',
    '<b>يوم التوزيع:</b> اطبعوا «ورقة توزيع الدفعة» (عنوانها وتاريخها ومصدرها وعمود توقيع). يستلم المستفيد ويوقّع، ثم حدّدوا من استلم (✓) واضغطوا «استلموا».',
    '<b>التأكيد:</b> يفتح المستفيد رابطه ويضغط «أؤكد الاستلام» فتظهر ✔ بجانب اسمه. ومن لم يؤكد اضغطوا له «📲 اطلب تأكيد الاستلام».',
    '<b>روابط الأعضاء:</b> من «روابط الأعضاء» أنشئوا لكل عضو رابطاً باسمه وأرسلوه له (يظهر مرة واحدة). تلغون أي رابط متى شئتم.',
  ]) + '<p class="lj-tip">💡 <b>نصائح:</b> إن تسرّب رابط التسجيل خارج الحي فاضغطوا «تجديد رابط التسجيل» فيتوقف القديم فوراً. اسم خاطئ أو مكرر؟ حدّدوه واضغطوا «حذف». انتهى التسجيل؟ «إغلاق التسجيل». وللأرشيف: «تنزيل هذه الأسماء Excel». ابدؤوا بتجربة 30 إلى 50 أسرة ثم وسّعوا.</p>',
  member: () => `<p>أخي المشرف، شكراً لوقتك وجهدك مع لجنة الحي. دورك أن تجعل التوزيع <b>منظماً ومطمئناً</b> للناس، وهذا أجر عظيم 🌟</p>` + steps([
    'افتح <b>رابطك الخاص</b> الذي أرسله لك رئيس اللجنة (لا ترسله لأحد: من يملكه يرى الأسماء).',
    'تجد الأعداد في الأعلى: <b>منتظر</b> و<b>في دفعة</b> و<b>استلم</b>. وبالتبويبات تنتقل بين القوائم، وبالبحث تجد أي اسم بالاسم أو الرقم الوطني أو الهاتف أو البناء.',
    'في تبويب <b>«في دفعات»</b> اضغط «📲 أبلغه بدوره» بجانب كل اسم، فتفتح رسالة واتساب جاهزة بالكمية والمكان والموعد. اضغط «إرسال».',
    'يوم التوزيع اطبع <b>«ورقة توزيع الدفعة»</b>: المستفيد يوقّع أمام اسمه عند الاستلام.',
    'بعد الاستلام <b>حدّد الأسماء (✓)</b> واضغط «✅ استلموا». وإن حدّدت اسماً بالخطأ فاضغط «↩️ إلى المنتظرين».',
    'من أكّد استلامه بنفسه تظهر بجانبه <b>✔</b>؛ ومن لم يؤكد اضغط له «📲 اطلب تأكيد الاستلام».',
  ]) + '<p class="lj-tip">🔒 تذكّر: الأسماء والأرقام الوطنية أمانة، لا تُصوَّر ولا تُرسَل خارج اللجنة. وللإضافة أو الحذف الكبير راجع رئيس اللجنة.</p>',
  resident: (what = esc(T())) => `<p>أهلاً بكم 🌿 هذه الخدمة لتوزيع ${what} على أهل الحي <b>بعدل وتنظيم</b>، ولا يضيع فيها اسم أحد.</p>` + steps([
    '<b>سجّلوا مرة واحدة:</b> الاسم الثلاثي، الرقم الوطني، رقم الهاتف، عدد أفراد الأسرة، رقم البناء والشقة (والشارع إن أردتم)، ثم «تسجيل».',
    '<b>احفظوا رابطكم الشخصي</b> الذي يظهر بعد التسجيل (صوّروا الشاشة أو انسخوه). منه تتابعون دوركم.',
    '<b>انتظروا دوركم:</b> أنتم في قائمة الانتظار، ولا حاجة لتسجيل ثانٍ. إن حاولتم تسجيل الرقم الوطني نفسه سيُقال لكم إنه مسجّل مسبقاً.',
    '<b>يحين دوركم:</b> تصلكم رسالة من اللجنة على واتساب بالكمية والمكان والموعد، وتجدونها أيضاً في رابطكم.',
    '<b>استلموا ووقّعوا</b> على القائمة الورقية عند اللجنة.',
    '<b>أكّدوا الاستلام:</b> افتحوا رابطكم واضغطوا «أؤكد الاستلام». شكراً لتعاونكم 🤍',
  ]) + '<p class="lj-tip">🔒 بياناتكم تصل إلى لجنة الحي أو المختار وحدهم وتُستعمل لتوزيع ${what} فقط. ضاع رابطكم؟ اكتبوا رقمكم الوطني في خانة «سجّلتم سابقاً؟» في صفحة التسجيل.</p>',
};
const RESIDENT_MSG = (committee, url) => `السلام عليكم 🌿
بدأ *تسجيل ${T()} إلكترونياً* بإشراف ${committee}، لتوزيع منظم وعادل لا يضيع فيه اسم أحد.
سجّلوا بياناتكم مرة واحدة (الاسم الثلاثي، الرقم الوطني، الهاتف، أفراد الأسرة، البناء والشقة) من الرابط:
${url}
وحين يحين دوركم تصلكم رسالة بالكمية والمكان والموعد، وتؤكدون استلامكم من رابطكم الشخصي.
بياناتكم تصل إلى لجنة الحي أو المختار وحدهم 🔒
جزاكم الله خيراً على تعاونكم 🤍`;

function helpView(tab) {
  const m = S.me, chair = m.role === 'chair';
  tab = tab || (chair ? 'chair' : 'member');
  hero('دليل الاستخدام', `${m.committee}`);
  const tabs = chair ? [['chair', '👑 دليل الرئيس'], ['member', '👥 دليل المشرفين'], ['resident', '🏘 دليل الأهالي']] : [['member', '👥 دليل المشرف'], ['resident', '🏘 دليل الأهالي']];
  const msg = RESIDENT_MSG(m.committee, regUrl());
  const extra = tab === 'resident' && chair
    ? `<h2 style="margin-top:18px">رسالة جاهزة لأهل الحي</h2><div class="lj-msg">${esc(msg)}</div>
       <div class="lj-acts" style="margin-top:10px"><a class="btn btn-wa" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">إرسال عبر واتساب</a></div>`
    : tab === 'member' && chair
      ? `<div class="lj-acts" style="margin-top:12px"><a class="btn btn-wa" href="https://wa.me/?text=${encodeURIComponent('دليل المشرف — ' + m.committee + ':\n\n' + [...GUIDE.member().matchAll(/<li>(.*?)<\/li>/g)].map((x, i) => `${i + 1}) ${x[1].replace(/<[^>]+>/g, '')}`).join('\n'))}" target="_blank" rel="noopener">📤 إرسال الدليل للمشرفين عبر واتساب</a></div>` : '';
  box.innerHTML = `<div class="lj-box"><div class="lj-tabs">${tabs.map(([k, n]) => `<button type="button" data-help="${k}" class="${tab === k ? 'on' : ''}">${n}</button>`).join('')}</div>
    ${GUIDE[tab]()}${extra}
    <div class="lj-acts" style="margin-top:14px"><button class="btn btn-soft" type="button" data-go="back">رجوع إلى اللوحة</button></div></div>`;
}

// ───────────────────────── الدفعة ─────────────────────────
function batchForm() {
  hero('دفعة توزيع جديدة', `${S.me.committee}`);
  box.innerHTML = `<div class="lj-box">
    <p>يُختار أول N اسماً من «المنتظرين» حسب الترتيب المطلوب، وينتقلون إلى هذه الدفعة.</p>
    <form class="lj-form" id="lj-b" novalidate>
      <label>اسم الدفعة <em>(اختياري)</em><input class="input" name="title" maxlength="80" placeholder="مثال: صهريج 20/12"></label>
      ${S.me.kind === 'mazout' ? '<label>المصدر<select class="input" name="source"><option>صهريج</option><option>كازية</option><option value="">أخرى</option></select></label>' : '<label>المصدر <em>(اختياري)</em><input class="input" name="source" maxlength="30"></label>'}
      <label>كمية الأسرة <em>(تظهر في رسالة المستفيد)</em><input class="input" name="qty" maxlength="100" placeholder="${S.me.kind === 'mazout' ? 'مثال: 100 لتر لكل أسرة' : 'مثال: حصة لكل أسرة'}"></label>
      <label>مكان الاستلام<input class="input" name="place" maxlength="100" placeholder="مثال: ساحة الحي قرب الجامع"></label>
      <label>موعد الاستلام<input class="input" name="when" maxlength="100" placeholder="مثال: الأحد 10 صباحاً حتى 2 ظهراً"></label>
      <label>التاريخ<input class="input" type="date" name="day" value="${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Damascus' })}"></label>
      ${S.me.kind === 'mazout' ? '<label>كمية المازوت باللتر <em>(اختياري)</em><input class="input" name="liters" inputmode="numeric" dir="ltr" maxlength="7"></label>' : ''}
      <label>عدد الأسماء<input class="input" name="count" inputmode="numeric" dir="ltr" maxlength="5" required value="100"></label>
      <label>الترتيب<select class="input" name="sort">${sortOpts()}</select></label>
      <p>المنتظرون الآن: <b>${fmtNum(S.me.waiting)}</b></p>
      <p class="lj-err" id="lj-e" role="alert"></p>
      <div class="lj-acts"><button class="btn btn-gold btn-lg" type="submit">📦 إنشاء الدفعة</button><button class="btn btn-soft" type="button" data-go="back">رجوع</button></div>
    </form></div>`;
  $('#lj-b').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target, e = $('#lj-e'), btn = f.querySelector('button');
    if (btn.disabled) return;
    const int = (n) => parseInt(toLatinDigits(f.elements[n] ? f.elements[n].value : '').replace(/[\s.,،٬٫]/g, ''), 10);   // «1,500» ألف وخمسمئة لا واحد
    const count = int('count'), liters = int('liters') || 0;
    e.textContent = ''; btn.disabled = true;   // ضغطة ثانية تنشئ دفعة ثانية
    try {
      const r = await rpc('lj_batch_create', { p_token: S.token, p_title: f.elements.title.value.trim(), p_liters: liters, p_count: count, p_sort: f.elements.sort.value, p_source: f.elements.source.value, p_day: f.elements.day.value || null, p_place: f.elements.place.value.trim(), p_when: f.elements.when.value.trim(), p_qty: f.elements.qty.value.trim(), p_kind: S.kind });
      if (!r.ok) { e.textContent = errText(r.error); btn.disabled = false; return; }
      S.tab = 'batch'; S.batch = r.batch; S.sort = f.elements.sort.value; S.sel.clear();
      await loadList();
      toast(`أُنشئت الدفعة، وفيها ${names(r.n)}`);
    } catch { e.textContent = errText(); btn.disabled = false; }
  });
}

// ───────────────────────── الاستيراد ─────────────────────────
function parseCsv(text) {
  text = text.replace(/^\ufeff/, '');
  const first = text.split('\n', 1)[0];
  const delim = [['\t', first.split('\t').length], [';', first.split(';').length], [',', first.split(',').length]].sort((a, b) => b[1] - a[1])[0][0];
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && !cell) q = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}
const COLS = [['name', /اسم|name/i], ['nid', /وطني|nid|national|هوية/i], ['phone', /هاتف|موبايل|جوال|تلفون|phone|mobile/i], ['family', /افراد|أفراد|اسرة|أسرة|عائلة|family/i], ['bldg', /بناء|بناية|شقة|bldg|building/i], ['street', /شارع|street/i]];
/** أسطر الملف سجلات، و`from` رقم أول سطر فيه بيانات (2 إن كان الأول عناوين) */
function mapRows(rows) {
  const head = rows[0] || [];
  const idx = {};
  COLS.forEach(([k, re]) => { const i = head.findIndex((h, j) => re.test(h) && !Object.values(idx).includes(j)); if (i >= 0) idx[k] = i; });
  const hasHead = idx.name !== undefined && idx.nid !== undefined;
  if (!hasHead) COLS.forEach(([k], i) => { idx[k] = i; });
  return { from: hasHead ? 2 : 1, rows: rows.slice(hasHead ? 1 : 0).map((r) => Object.fromEntries(COLS.map(([k]) => [k, idx[k] === undefined ? '' : toLatinDigits(r[idx[k]] || '')]))) };
}

function importForm() {
  hero('استيراد لائحة', `${S.me.committee}`);
  box.innerHTML = `<div class="lj-box">
    <p>الأعمدة: <b>الاسم، الرقم الوطني، رقم الهاتف، عدد الأفراد، البناء والشقة، الشارع</b>. من Excel: انسخوا الخلايا والصقوها هنا، أو احفظوا الملف بصيغة CSV واختاروه. السطر الأول يمكن أن يكون عناوين الأعمدة. الأسماء المسجَّلة سابقاً (بالرقم الوطني) تُتجاهل، والمستورَد يدخل «منتظراً».</p>
    <form class="lj-form" id="lj-i" novalidate>
      <input class="input" type="file" name="file" accept=".csv,.tsv,.txt,text/csv,text/plain">
      <textarea class="input" name="text" placeholder="أو الصقوا اللائحة هنا…" dir="auto"></textarea>
      <p class="lj-err" id="lj-e" role="alert"></p>
      <div class="lj-acts"><button class="btn btn-primary btn-lg" type="submit">استيراد</button><button class="btn btn-soft" type="button" data-go="back">رجوع</button></div>
    </form></div>`;
  $('#lj-i').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target, e = $('#lj-e'), btn = f.querySelector('button');
    let text = f.elements.text.value;
    const file = f.elements.file.files[0];
    if (file) { if (file.size > 2e6) { e.textContent = 'الملف كبير.'; return; } text = await file.text(); }
    const { from, rows } = mapRows(parseCsv(text));
    if (!rows.length) { e.textContent = 'لم أجد أسطراً. تأكدوا من اللائحة.'; return; }
    // Excel يعامل الرقم الوطني عدداً فيحذف صفره الأول (أرقام حماة تبدأ بـ05): يُعاد بموافقة صاحب اللائحة
    const short = rows.filter((r) => /^[1-9]\d{9}$/.test(r.nid.replace(/\D/g, '')));
    if (short.length && confirm(`${short.length} رقماً وطنياً من 10 خانات، والغالب أن Excel حذف الصفر الأول. هل نضيف الصفر؟`)) {
      for (const r of short) r.nid = '0' + r.nid.replace(/\D/g, '');
    }
    if (!confirm(`استيراد ${rows.length} سطراً؟`)) return;
    btn.disabled = true;
    try {
      let added = 0, total = 0; const bad = [];
      for (let i = 0; i < rows.length; i += 1000) {
        const r = await rpc('lj_import', { p_token: S.token, p_rows: rows.slice(i, i + 1000), p_kind: S.kind });
        if (!r.ok) { e.textContent = errText(r.error); btn.disabled = false; return; }
        added += r.added; total += r.total; r.bad.forEach((n) => bad.push(from + i + n - 1));
      }
      await loadList();
      const skipped = total - added - bad.length;
      toast(`أُضيف ${fmtNum(added)} من ${fmtNum(total)}${skipped ? ` · مكرر ${fmtNum(skipped)}` : ''}${bad.length ? ` · سطور ناقصة أو خاطئة: ${bad.slice(0, 15).join('، ')}` : ''}`);
    } catch { e.textContent = errText(); btn.disabled = false; }
  });
}

// ───────────────────────── الأعضاء ─────────────────────────
const newToken = () => { const a = new Uint8Array(16); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, ''); };

async function members(shown) {
  let r;
  try { r = await rpc('lj_members', { p_token: S.token }); } catch { r = null; }
  if (!r || !r.ok) { toast(errText(r && r.error)); return; }
  hero('روابط الأعضاء', `${S.me.committee}`);
  const link = shown ? `${location.origin}/lajna/#a=${shown.token}` : '';
  box.innerHTML = `<div class="lj-box">
    <p>كل عضو يأخذ رابطه الخاص ويرى القوائم ويوزّع ويعلّم الأسماء، ولا يستطيع إضافة أعضاء. يمكنكم إلغاء أي رابط في أي وقت.</p>
    ${shown ? `<div class="lj-box" style="border-color:var(--brand)"><b>رابط ${esc(shown.label || 'العضو')}</b> — يظهر مرة واحدة، أرسلوه له الآن:
      <p class="lj-link">${esc(link)}</p><div class="lj-acts"><button class="btn btn-soft" type="button" data-copy="${esc(link)}">نسخ</button>
      <a class="btn btn-wa" href="https://wa.me/?text=${encodeURIComponent('رابط ' + S.me.committee + ' (للأعضاء فقط، لا تشاركوه):\n' + link)}" target="_blank" rel="noopener">إرسال عبر واتساب</a></div></div>` : ''}
    <form class="lj-form" id="lj-m" novalidate><label>اسم العضو<input class="input" name="label" maxlength="40" required></label>
      <button class="btn btn-primary" type="submit">➕ إنشاء رابط عضو</button></form>
    <div style="margin-top:14px">${r.members.map((x) => `<div class="lj-row" style="grid-template-columns:1fr auto"><span><b>${esc(x.label || '—')}</b><small>${x.role === 'chair' ? 'رئيس' : 'عضو'}${x.revoked ? ' · ملغى' : ''}</small></span>
      ${x.role === 'member' && !x.revoked ? `<button class="btn btn-soft" type="button" data-revoke="${x.id}">إلغاء</button>` : ''}</div>`).join('')}</div>
    <div class="lj-acts" style="margin-top:12px"><button class="btn btn-soft" type="button" data-go="back">رجوع</button></div></div>`;
  $('#lj-m').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const label = ev.target.elements.label.value.trim();
    if (!label) return;
    const token = newToken();
    if (await send('lj_member_add', { p_new_token: token, p_label: label })) members({ token, label });
  });
}

// ───────────────────────── تصدير ─────────────────────────
function exportCsv() {
  // «'» أمام = + - @ يمنع إكسل من تفسير اسم كتبه مسجِّل كصيغة
  const q = (v) => `"${String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  const lines = [['الاسم', 'الرقم الوطني', 'الهاتف', 'الأفراد', 'البناء والشقة', 'الشارع', 'الحالة'].map(q).join(',')]
    .concat(S.rows.map((r) => [r.name, '\t' + r.nid, '\t' + r.phone, r.family, r.bldg, r.street, STAT[r.status]].map(q).join(',')));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = `lajna-${new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Damascus' })}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
}

// ───────────────────────── الأحداث ─────────────────────────
box.addEventListener('click', async (e) => {
  const t = e.target.closest('button, a');
  if (!t) return;
  if (t.dataset.notify) { rpc('lj_notified', { p_token: S.token, p_ids: [Number(t.dataset.notify)] }).catch(() => {}); t.textContent = t.textContent.replace(/ ✓$/, '') + ' ✓'; return; }
  if (t.dataset.help) { helpView(t.dataset.help); return; }
  if (t.dataset.svc) { pick(t.dataset.svc); return; }
  if (t.dataset.on) { setService(true, t.dataset.on); return; }
  if (t.dataset.off) { if (confirm('إيقاف هذه الخدمة؟')) setService(false, t.dataset.off); return; }
  if (t.dataset.tab) { S.tab = t.dataset.tab; if (S.tab === 'waiting') S.batch = null;   // المنتظر بلا دفعة: الدفعة المختارة تُفرغ القائمة
    S.sel.clear(); await loadList(); }
  else if (t.dataset.do) doBulk(t.dataset.do);
  else if (t.dataset.revoke) {
    if (!confirm('إلغاء رابط هذا العضو؟')) return;
    await send('lj_member_revoke', { p_id: Number(t.dataset.revoke) });
    members();
  } else if (t.dataset.copy) copy(t, t.dataset.copy);
  else if (t.dataset.go) {
    const g = t.dataset.go;
    if (g === 'batch') batchForm();
    else if (g === 'import') importForm();
    else if (g === 'members') members();
    else if (g === 'help') helpView();
    else if (g === 'services') servicesView();
    else if (g === 'back') loadList();
    else if (g === 'csv') exportCsv();
    else if (g === 'print') window.print();
    else if (g === 'copy') copy(t, regUrl());
    else if (g === 'rotate') {
      if (!confirm('تجديد رابط التسجيل؟ الرابط القديم يتوقف فوراً، ومعه روابط المتابعة الشخصية التي وصلت للأهالي. أرسلوا لهم الجديد، ومنه يتابعون حالتهم بالرقم الوطني.')) return;
      await send('lj_rotate_key');
      loadList();
    } else if (g === 'public') {
      let r;
      try { r = await rpc('lj_public', { p_token: S.token }); } catch { r = null; }
      if (!r || !r.ok) { toast(errText(r && r.error)); return; }
      if (!r.card) { toast('لجنتكم غير مربوطة ببطاقة في الدليل.'); return; }
      if (!confirm(r.on ? 'التسجيل من البطاقة مفعّل: كل من يفتح بطاقتكم يستطيع التسجيل. إيقافه؟' : 'تفعيل التسجيل من البطاقة؟ يستطيع كل من يفتح بطاقتكم في الدليل أن يسجّل، لا أهل الحي وحدهم.')) return;
      if (await send('lj_public', { p_on: !r.on })) toast(r.on ? 'أُوقف التسجيل من البطاقة.' : 'فُعّل التسجيل من البطاقة.');
    } else if (g === 'toggle') {
      if (!confirm(S.me.open ? 'إغلاق التسجيل؟ لن يستطيع الأهالي التسجيل حتى تفتحوه.' : 'فتح التسجيل؟')) return;
      await send('lj_campaign_open', { p_open: !S.me.open, p_kind: S.kind });
      loadList();
    }
  }
});
box.addEventListener('change', async (e) => {
  const t = e.target;
  if (t.matches('[data-id]')) { const id = Number(t.dataset.id); if (t.checked) S.sel.add(id); else S.sel.delete(id); drawSel(); }
  else if (t.id === 'lj-sort') { S.sort = t.value; await loadList(); }
  else if (t.id === 'lj-batch') { S.batch = t.value ? Number(t.value) : null; if (S.batch) S.tab = 'all'; await loadList(); }
});
let qt;
box.addEventListener('input', (e) => {
  if (e.target.id !== 'lj-q') return;
  clearTimeout(qt);
  qt = setTimeout(() => { S.q = e.target.value.trim(); loadList(); }, 450);
});

function route() {
  const h = hash();
  if (h.startsWith('a=')) admin(h.slice(2).trim());
  else if (h.startsWith('c=')) { const v = h.slice(2).trim(); if (v.includes('.')) register(v); else claim(v); }
  else if (h.startsWith('r=')) mine(h.slice(2).trim());
  else if (/^n=\d{1,9}$/.test(h)) page(Number(h.slice(2)), null);
  else if (/^[\w-]{22}$/.test(h)) page(null, h);
  else home();
}
window.addEventListener('hashchange', route);
route();
