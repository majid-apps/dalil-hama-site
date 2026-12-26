// «شام كاش» (v1.49.0، migration 0056): برنامج مستقل يخدم بطاقات كل البرامج، قواعد فصله في docs/PROGRAMS.md.
//   /sham/#رمز          الزبون: حساب صاحب البطاقة وخطوات التحويل ثم إشعار على واتساب
//   /sham/#رمز=مبلغ.رقم  ومعه المبلغ ورقم الحجز من برنامج آخر (كلاهما اختياري). ما بعد # لا يصل إلى أي خادم
//   /sham/#s=رقم البطاقة  صاحبها: يكتب حسابه أو يغيّره. يُعرف بلوحته المحفوظة على هذا الجهاز من أي برنامج
// الدليل لا يستلم مالاً ولا يعرف من دفع. لا يستورد من الدليل إلا core.js.
import { rpc, esc, toLatinDigits, fmtNum, store, waHref } from '/assets/js/core.js';

const $ = (s, r = document) => r.querySelector(s);
const box = $('#box');
const dlg = $('#dlg');
const PROGS = ['mawaed', 'tahalil', 'dawa', 'dorak', 'qita', 'islah', 'khidma', 'hajz', 'wafir', 'sayara', 'nadi'];   // مثل sham.config.progs. يُقرأ من كل منها dh:<اسمه> = {رقم البطاقة: رمز اللوحة}
const NAME = 'dh:sham-name';   // اسم الزبون على جهازه
const ERR = {
  rate: 'محاولات كثيرة خلال وقت قصير. حاول لاحقاً.',
  off: 'الدفع بشام كاش من الدليل متوقف حالياً.',
  gone: 'لم يعد هذا الحساب متاحاً هنا. اسأل صاحب البطاقة عن طريقة الدفع.',
  not_found: 'هذه اللوحة ليست مفتوحة على هذا الجهاز، أو لم توافق عليها الإدارة بعد.',
  holder: 'اكتب اسم صاحب الحساب كما يظهر في شام كاش.',
  code: 'رمز الحساب أحرف إنكليزية وأرقام فقط، بين 8 و64. انسخه من شام كاش.',
  empty: 'اكتب رمز الحساب أو أضف صورة الرمز.',
  bad: 'تحقق من المعلومات المكتوبة.',
};
const errText = (e) => ERR[e] || 'تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.';
const call = (fn, args = {}, opts) => rpc(fn, args, opts).catch(() => ({ ok: false }));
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
const clean = (s, n = 80) => toLatinDigits(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
/** يفتح واتساب من ضغطة المستخدم نفسها؛ وإن منع المتصفح النافذة ففي الصفحة نفسها */
const goWa = (phone, text) => { const u = waHref(phone, text); const w = window.open(u, '_blank'); if (w) w.opener = null; else location.href = u; };

dlg.addEventListener('input', () => { const x = $('.err', dlg); if (x) x.textContent = ''; });
const cash = (x) => `${fmtNum(x)} ل.س`;
const okPic = (p) => (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/.test(p || '') ? p : '');
const accHtml = (a) => `<p>باسم <b>${esc(a.holder)}</b></p>${okPic(a.img) ? `<img class="pic" alt="رمز شام كاش" src="${okPic(a.img)}">` : ''}${a.code ? `<p class="code"><bdi dir="ltr">${esc(a.code)}</bdi></p>` : ''}`;

// ─────────────── الزبون ───────────────

async function pay(key, sum, no) {
  let live = true; stop = () => { live = false; }; loading();
  const v = await call('sm_view', { p_key: key }); if (!live) return;
  if (!v.ok) { failBox('الدفع بشام كاش', errText(v.error), v.error ? null : () => pay(key, sum, no)); return; }
  document.title = `ادفع بشام كاش، ${v.name}`;
  box.innerHTML = `<div class="head"><div><h1>ادفع بشام كاش</h1><p class="mut">إلى ${esc(v.name)}</p></div></div>${v.live ? '' : '<div class="note"><b>معاينة</b><p>حساب ينتظر موافقة الإدارة. لا تحوّل إليه.</p></div>'}
    <div class="card"><h2>1. انسخ الحساب</h2><div class="stack" style="margin-top:10px">${sum ? `<p class="sum">${cash(sum)}</p>` : ''}${accHtml(v)}</div>
      <div class="acts" style="margin-top:12px">${v.code ? '<button class="b main" type="button" data-c="code">نسخ رمز الحساب</button>' : ''}${sum ? '<button class="b" type="button" data-c="sum">نسخ المبلغ</button>' : ''}${okPic(v.img) ? `<a class="b" download="sham-cash.jpg" href="${okPic(v.img)}">حفظ الصورة</a>` : ''}</div></div>
    <div class="card"><h2>2. حوّل من تطبيق شام كاش</h2><p style="margin-top:8px">${v.code ? 'ألصق رمز الحساب' : 'استعمل صورة الرمز التي حفظتها'} في التحويل، واختر الليرة السورية، واكتب المبلغ.</p><p style="margin-top:8px"><b>قبل التأكيد: يجب أن يظهر اسم «${esc(v.holder)}».</b> إن ظهر اسم آخر فلا تحوّل.</p></div>
    <form class="card"><h2 style="margin-bottom:12px">3. أخبره أنك حوّلت</h2><label>المبلغ الذي حوّلته بالليرة<input name="sum" inputmode="numeric" dir="ltr" maxlength="14" value="${sum ? fmtNum(sum) : ''}"></label><label>اسمك<input name="name" maxlength="60" autocomplete="name" value="${esc(store.get(NAME) || '')}"></label><label>رقم العملية (اختياري)<input name="op" dir="ltr" maxlength="40" autocomplete="off"></label><p class="err" role="alert"></p><button class="b wa full">أرسل على واتساب</button><p class="mut" style="margin-top:10px">أرفق صورة الإشعار بالرسالة. المال يصل إليه مباشرة، والدليل لا يستلم شيئاً ولا يضمن الدفع.</p></form>
    <p class="mut" style="text-align:center"><a href="/?l=${v.card}">البطاقة في دليل حماة</a></p>`;
  box.onclick = (e) => { const b = e.target.closest('[data-c]'); if (b) copy(b.dataset.c === 'code' ? v.code : String(sum), b.dataset.c === 'code' ? 'نُسخ رمز الحساب' : 'نُسخ المبلغ'); };
  box.onsubmit = (e) => {
    e.preventDefault(); const f = e.target; const err = $('.err', f); err.textContent = ''; const n = toLatinDigits(f.sum.value).replace(/[\s,٬.]/g, ''); const name = clean(f.name.value, 60); const op = clean(f.op.value, 40);
    if (!v.live) { err.textContent = 'هذه معاينة فقط.'; return; }
    if (!/^[1-9]\d{0,9}$/.test(n)) { err.textContent = 'اكتب المبلغ بالأرقام.'; f.sum.focus(); return; }
    if (name.length < 2) { err.textContent = 'اكتب اسمك ليعرف من حوّل.'; f.name.focus(); return; }
    store.set(NAME, name);
    goWa(v.phone, [`السلام عليكم، حوّلت لكم على شام كاش ${cash(Number(n))}`, `إلى حساب: ${v.holder}`, `من: ${name}`, op ? `رقم العملية: ${op}` : '', no ? `عن الحجز رقم ${no}` : '', 'أرسل لكم صورة الإشعار.'].filter(Boolean).join('\n'));
  };
}

// ─────────────── صاحب البطاقة ───────────────

/** لوحات هذا الجهاز: {رقم البطاقة: [[البرنامج، الرمز]]} */
function mine() {
  const out = {};
  for (const p of PROGS) { const d = store.get(`dh:${p}`); if (d && typeof d === 'object' && !Array.isArray(d)) for (const [c, t] of Object.entries(d)) if (/^\d+$/.test(c) && /^[\w-]{22}$/.test(t)) (out[c] ||= []).push([p, t]); }
  return out;
}
async function smallPic(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    for (const [max, qual] of [[1000, 0.8], [800, 0.7], [640, 0.6], [480, 0.5]]) {
      const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
      const d = c.toDataURL('image/jpeg', qual);
      if (d.length <= 120000 || (max === 480 && d.length <= 200000)) return d;
    }
  } catch { /* ليست صورة يفتحها المتصفح */ } finally { URL.revokeObjectURL(url); }
  return '';
}

async function setup(card) {
  let live = true; stop = () => { live = false; }; loading(); let S = null; let who = null;
  for (const w of mine()[card] || []) { S = await call('sm_me', { p_prog: w[0], p_token: w[1] }); if (!live) return; who = w; if (S.ok || S.error !== 'not_found') break; }
  if (!S || !S.ok) { failBox('حساب شام كاش', S ? errText(S.error) : ERR.not_found, S && !S.error ? () => setup(card) : null); return; }
  const args = () => ({ p_prog: who[0], p_token: who[1] });
  const draw = () => {
    document.title = 'حساب شام كاش';
    box.innerHTML = `<div class="head"><div><h1>حساب شام كاش</h1><p class="mut">${esc(S.name)}. <a href="/${who[0]}/">لوحتي</a></p></div></div>
      ${S.ask ? `<div class="card"><h2>ينتظر موافقة الإدارة</h2><div class="stack" style="margin-top:8px">${accHtml(S.ask)}</div><p class="mut" style="margin-top:8px">${S.live ? 'يبقى الزبائن يرون حسابك القديم حتى الموافقة.' : 'يظهر الزر للزبائن بعد أن تتأكد الإدارة منك.'}</p></div>` : ''}
      ${S.refused ? '<div class="note"><b>لم توافق الإدارة على الطلب الأخير</b><p>اتصل بإدارة الدليل أو أرسله ثانية.</p></div>' : ''}
      ${S.live ? `<div class="card"><h2>يعمل الآن</h2><div class="stack" style="margin-top:8px">${accHtml(S)}</div><div class="acts" style="margin-top:12px"><a class="b" href="#${S.key}">معاينة</a><button class="b" type="button" data-do="link">نسخ رابط الدفع</button></div></div>` : !S.ask ? '<div class="card stack"><h2>اقبل الدفع بشام كاش</h2><p>تكتب حسابك مرة واحدة، فيظهر زر «ادفع بشام كاش» على بطاقتك وفي صفحات الحجز والطلب عندك.</p><p class="mut">يحوّل الزبون إليك مباشرة، والدليل لا يستلم شيئاً.</p></div>' : ''}
      <div class="acts"><button class="b main" type="button" data-do="edit">${S.live || S.ask ? 'تغيير الحساب' : 'اكتب حسابي'}</button>${S.live || S.ask ? '<button class="b bad" type="button" data-do="off">إزالة الحساب</button>' : ''}</div>`;
  };
  const edit = () => {
    const c = S.ask || S; let img = null; let busy = null; const shown = okPic(c.img);
    open('حساب شام كاش', `<label>اسم صاحب الحساب كما يظهر في شام كاش<input name="holder" maxlength="60" autocomplete="off" value="${esc(c.holder || '')}"></label><label>رمز الحساب (انسخه من شام كاش)<input name="code" dir="ltr" maxlength="90" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(c.code || '')}"></label>
      <div id="pic"></div><input type="file" accept="image/*" id="pic-in" hidden><div class="acts" style="margin-bottom:12px"><button class="b sm" type="button" id="pic-add"></button><button class="b sm bad" type="button" id="pic-del">إزالة الصورة</button></div><p class="mut">تتأكد الإدارة منك قبل أن يراه الزبائن، ومع كل تغيير، حمايةً لمالك.</p><div class="acts"><button class="b main">إرسال</button><button class="b" type="button" data-x>رجوع</button></div>`, async (f) => {
      if (busy && !(await busy)) { formErr('تعذّر فتح هذه الصورة. جرّب لقطة شاشة لرمز حسابك.'); busy = null; return; }   // صورة كبيرة ما زالت تُصغَّر
      const holder = clean(f.holder.value, 60); const code = toLatinDigits(f.code.value).replace(/\s/g, '');
      if (holder.length < 3) { formErr(ERR.holder); f.holder.focus(); return; } if (code && !/^[A-Za-z0-9]{8,64}$/.test(code)) { formErr(ERR.code); f.code.focus(); return; } if (!code && !(img ?? shown)) { formErr(ERR.empty); return; }
      const r = await call('sm_set', { ...args(), p_code: code, p_holder: holder, p_img: img }); if (!live) return;
      if (!r.ok) { formErr(errText(r.error)); return; } S = r; dlg.close(); draw(); say(S.ask ? 'وصل طلبك إلى الإدارة' : 'حسابك كما هو');
    });
    const paint = (v) => { $('#pic', dlg).innerHTML = v ? `<img class="pic" alt="صورة رمز شام كاش" src="${v}">` : ''; $('#pic-del', dlg).hidden = !v; $('#pic-add', dlg).textContent = v ? 'تغيير الصورة' : 'أضف صورة الرمز (اختياري)'; }; paint(shown);
    $('#pic-add', dlg).onclick = () => $('#pic-in', dlg).click(); $('#pic-del', dlg).onclick = () => { img = ''; paint(''); };
    $('#pic-in', dlg).onchange = async (e) => { const file = e.target.files[0]; e.target.value = ''; if (!file) return; busy = smallPic(file); const v = await busy; if (!v) busy = null; if (!live || !dlg.open) return; if (v) { img = v; paint(v); } else formErr('تعذّر فتح هذه الصورة. جرّب لقطة شاشة لرمز حسابك.'); };
  };
  draw();
  box.onclick = async (e) => {
    const b = e.target.closest('[data-do]'); if (!b) return;
    if (b.dataset.do === 'edit') edit();
    if (b.dataset.do === 'link') copy(`${location.origin}/sham/#${S.key}`, 'نُسخ رابط الدفع');
    if (b.dataset.do === 'off' && await ask('إزالة الحساب', 'يختفي زر الدفع من بطاقتك ومن كل البرامج.', 'إزالة', true)) { const r = await call('sm_off', args()); if (!live) return; if (r.ok) { S = r; draw(); say('أُزيل الحساب'); } else say(errText(r.error)); }
  };
}

// ─────────────── البداية ───────────────

function home() {
  const l = Object.keys(mine()); if (l.length === 1) { setup(l[0]); return; }
  document.title = 'شام كاش'; let live = true; stop = () => { live = false; };
  box.innerHTML = l.length ? `<div class="head"><h1>حساب شام كاش</h1></div>${l.map((c) => `<div class="card bar"><h2 data-n="${c}">بطاقة ${c}</h2><a class="b main" href="#s=${c}">افتح</a></div>`).join('')}` : '<div class="card stack"><h2>الدفع بشام كاش</h2><p>للدفع افتح بطاقة صاحب العمل في الدليل واضغط «ادفع بشام كاش».</p><p class="mut">إن كنت صاحب عمل فافتح لوحتك (الحجوزات أو المواعيد أو الطلبات) واضغط «شام كاش» في أعلاها.</p><a class="b" href="/">دليل حماة</a></div>';
  l.forEach((c) => { const [p, t] = mine()[c][0]; call('sm_me', { p_prog: p, p_token: t }).then((r) => { const n = live && box.querySelector(`[data-n="${c}"]`); if (n && r.ok) n.textContent = r.name; }); });
}
let stop = () => {};
function route() {
  stop(); stop = () => {}; box.onclick = null; box.onsubmit = null; if (dlg.open) dlg.close(); window.scrollTo(0, 0);
  const h = location.hash.slice(1); const s = h.match(/^s=(\d+)$/); const k = h.match(/^([\w-]{22})(?:=(\d{0,10})(?:\.(\d{1,6}))?)?$/);
  if (s) setup(s[1]); else if (k) pay(k[1], Number(k[2]) || 0, k[3] || ''); else home();
}
window.addEventListener('hashchange', route);
route();
