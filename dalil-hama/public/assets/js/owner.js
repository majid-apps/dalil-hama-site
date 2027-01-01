// دليل حماة — صفحة صاحب الرقم (/r/#رمز): «موافق، انشروا» أو تعديل أو إبلاغ أو حذف رقمه وحده أو بطاقته كاملة (migrations 0012 و0014 و0019).
// الرمز بعد # فلا يصل إلى سجلات الخادم، ولا يتغير شيء إلا بضغط زر.
import { rpc, esc, formatPhone, fmtNum } from './core.js';
import { PROGRAMS } from './programs.js';
import { mountPosts } from './owner-posts.js?v=2';

const box = document.getElementById('box');
const readToken = () => { const h = location.hash.slice(1); try { return decodeURIComponent(h).replace(/^t=/, '').trim(); } catch { return h; } };
let token = readToken();
const ERR = {
  not_found: 'هذا الرابط غير صالح. تأكدوا أنكم فتحتم الرابط كاملاً كما وصل في رسالة واتساب.',
  expired: 'انتهت صلاحية هذا الرابط. راسلونا من قنوات التواصل في الدليل لنرسل رابطاً جديداً.',
  gone: 'هذا النشاط لم يعد في الدليل.',
  phone_gone: 'هذا الرقم لم يعد في بطاقة النشاط، فلا يلزم شيء.',
  rate: 'محاولات كثيرة خلال وقت قصير. حاولوا بعد قليل.',
  bad_action: 'تعذّر تنفيذ الطلب.',
  removed: 'تم حذف هذه البطاقة سابقاً من الدليل.',
  name: 'الاسم قصير أو طويل جداً.',
  address: 'العنوان طويل جداً (400 حرف كحد أقصى).',
  description: 'النبذة طويلة جداً (600 حرف كحد أقصى).',
  phone: 'الرقم غير صالح.',
  phone_in_use: 'هذا الرقم مسجّل في بطاقة أخرى في الدليل، فلا يمكن نقله إلى بطاقتكم من هنا. إن كان رقمكم فأخبرونا بزر «إبلاغ برسالة» لنصحّحه.',
  phone_excluded: 'هذا الرقم مستبعد من الدليل ولا يمكن استعماله.',
  details: 'اكتبوا رسالة أوضح (5 أحرف على الأقل).',
};
let info = null;
let delMode = 'phone'; // phone: رقمه وحده (تبقى البطاقة إن بقي فيها رقم) | card: البطاقة كاملة

const state = (big, title, text, extra = '') => {
  box.innerHTML = `<div class="o-state"><div class="o-big" aria-hidden="true">${big}</div><h2>${title}</h2><p>${text}</p>${extra}</div>`;
};
const fail = (code) => state('⚠️', 'تعذّر الإكمال', ERR[code] || 'تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.',
  code ? '' : '<button class="btn btn-soft btn-lg" type="button" data-act="retry">إعادة المحاولة</button>');

function head() {
  return `<h1>بطاقتكم في «دليل حماة»</h1>
    <p class="o-biz">${esc(info.name)}</p>${info.category ? `<p class="o-cat">${esc(info.category)}</p>` : ''}
    <bdi class="o-num" dir="ltr">${esc(formatPhone(info.phone))}</bdi>`;
}

const tools = () => `<div class="o-acts">
      <button class="btn btn-soft btn-lg" type="button" data-act="edit">✏️ تعديل البيانات</button>
      <button class="btn btn-soft btn-lg" type="button" data-act="report">🚩 إبلاغ برسالة</button>
      ${info.others > 0
    ? `<button class="btn btn-soft btn-lg" type="button" data-act="ask-reject-phone">🗑 الرقم خطأ — احذفوا هذا الرقم فقط</button>
      <button class="btn btn-soft btn-lg" type="button" data-act="ask-reject-card">🗑 حذف البطاقة كاملة</button>`
    : '<button class="btn btn-soft btn-lg" type="button" data-act="ask-reject-phone">🗑 الرقم خطأ / حذف البطاقة</button>'}</div>`;

function render() {
  if (info.action === 'reject') {
    if (info.card_live) state('✅', 'حُذف رقمكم من الدليل', `لن يُضاف هذا الرقم إلى الدليل مرة أخرى، وتبقى بطاقة «${esc(info.name)}» بأرقامها الأخرى. نعتذر عن الإزعاج، وشكراً لكم 🌿`);
    else state('✅', 'حُذفت البطاقة من الدليل', 'لن يُضاف هذا الرقم إلى الدليل مرة أخرى. نعتذر عن الإزعاج، وشكراً لكم 🌿');
    return;
  }
  const pending = !info.published && info.action !== 'approve';
  const thanks = info.action === 'approve' ? '<p class="o-note" style="margin:0 0 14px">🌿 شكراً لكم، تمت الموافقة وصار نشاطكم في الدليل. وتستطيعون تعديل بطاقتكم أو حذفها في أي وقت من هذا الرابط.</p>' : '';
  box.innerHTML = `${head()}${info.address ? `<p class="o-addr">📍 ${esc(info.address)}</p>` : ''}${thanks}
    ${pending
    ? `<p>هل توافقون على ظهور هذا النشاط ورقمه في «دليل حماة»، الدليل الإلكتروني لأهل المدينة؟ لا يُنشر شيء دون موافقتكم.</p>
       <div class="o-acts" style="margin-bottom:12px"><button class="btn btn-primary btn-lg" type="button" data-act="approve">✅ موافق، انشروا</button></div>
       <p class="o-note" style="margin:0 0 12px">وإن كان الرقم أو أي معلومة خاطئة فاختاروا من الأزرار التالية:</p>`
    : `<p>حصلنا على رقمكم باسم «${esc(info.name)}» من تطبيق «دليل حماة»، الدليل الإلكتروني لأهل المدينة. فإن كان الرقم أو أي معلومة خاطئة أو تغيّرت، فعدّلوها أو احذفوا الرقم أو أبلغونا برسالة.</p>`}
    ${tools()}
    ${info.published ? `<div class="o-acts" style="margin-top:10px">${Object.values(PROGRAMS).filter((p) => p.owner && !(p.owner.skip && p.owner.skip.test(info.category || ''))).map((p) => `<a class="btn btn-soft" href="${p.owner.href}${esc(token)}">${p.owner.label}</a>`).join('')}<a class="btn btn-soft" href="/?l=${info.id}">عرض البطاقة في الدليل</a></div>` : ''}
    ${info.published ? '<div id="o-posts"></div>' : ''}`;
  const posts = document.getElementById('o-posts');
  if (posts) mountPosts(posts, token, info.category);
}

function askReject() {
  const card = delMode === 'card' || !(info.others > 0);
  const num = `<bdi dir="ltr">${esc(formatPhone(info.phone))}</bdi>`;
  box.innerHTML = `${info.action === 'approve' || info.published ? '<h1>حذف من الدليل</h1>' : head()}
    <div class="o-confirm"><p>${delMode === 'card' && info.others > 0
    ? `ستُحذف بطاقة «${esc(info.name)}» بكل أرقامها ولن يُضاف الرقم ${num} مرة أخرى. هل أنتم متأكدون؟`
    : card
      ? `سيُحذف الرقم ${num} من «دليل حماة» ولن يُضاف مرة أخرى${info.published ? '، وبما أنه رقمها الوحيد ستُحذف البطاقة' : ''}. هل أنتم متأكدون؟`
      : `سيُحذف الرقم ${num} وحده من بطاقة «${esc(info.name)}» ولن يُضاف مرة أخرى، وتبقى بقية أرقامها. هل أنتم متأكدون؟`}</p>
      <div class="o-acts"><button class="btn o-danger btn-lg" type="button" data-act="reject">${delMode === 'card' && info.others > 0 ? 'نعم، احذفوا البطاقة' : 'نعم، احذفوا الرقم'}</button>
      <button class="btn btn-soft" type="button" data-act="back">رجوع</button></div></div>`;
}

/** موقع المحل من جوال صاحبه وهو فيه: يصل إلى «البلاغات» سطراً بصيغة ثابتة تقرؤها الإدارة (LOC_RE في admin.js) فتعتمده بزر */
const locLine = (p) => `📍 موقع المحل: ${p.lat.toFixed(6)},${p.lng.toFixed(6)} (دقة ±${Math.round(p.acc)} م)`;
function shopLocate(f) {
  const st = f.querySelector('.o-loc-st');
  const btn = f.querySelector('[data-act="loc"]');
  const say = (t, bad = false) => { st.innerHTML = t; st.style.color = bad ? 'var(--danger)' : ''; };
  if (!f.elements.inshop.checked) { say('ضعوا علامة ✓ على «أنا الآن داخل المحل» أولاً.', true); return; }
  if (!navigator.geolocation) { say('هذا المتصفح لا يدعم تحديد الموقع.', true); return; }
  btn.disabled = true;
  say('جارٍ تحديد الموقع… اسمحوا للمتصفح باستعمال الموقع إن سألكم.');
  navigator.geolocation.getCurrentPosition((pos) => {
    btn.disabled = false;
    const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: pos.coords.accuracy || 0 };
    f.elements.loc.value = locLine(p);
    btn.textContent = '📍 إعادة تحديد الموقع';
    say(p.acc > 100
      ? `حُدّد الموقع لكن بدقة ضعيفة (±${fmtNum(Math.round(p.acc))} م). شغّلوا «الموقع الدقيق» في الجوال وقفوا قرب الباب ثم أعيدوا، أو احفظوه كما هو.`
      : `✓ حُدّد موقع المحل (دقة ±${fmtNum(Math.round(p.acc))} م). سيُرسل عند الحفظ.`, p.acc > 100);
  }, (err) => {
    btn.disabled = false;
    say(err.code === 1 ? 'لم يُسمح باستعمال الموقع. اسمحوا به من إعدادات المتصفح ثم أعيدوا.' : 'تعذّر تحديد الموقع. شغّلوا الموقع (GPS) في الجوال ثم أعيدوا.', true);
  }, { enableHighAccuracy: true, timeout: 25000, maximumAge: 0 });
}

function editForm() {
  box.innerHTML = `<h1>تعديل البيانات</h1>
    <form class="o-form" id="o-edit" novalidate>
      <label>اسم النشاط<input class="input" name="name" maxlength="160" value="${esc(info.name)}" required></label>
      <label>الرقم<input class="input" name="phone" inputmode="tel" dir="ltr" maxlength="20" value="${esc(info.phone)}"></label>
      <label>العنوان<input class="input" name="address" maxlength="400" value="${esc(info.address || '')}" placeholder="الشارع، جانب… (بلا اسم الحي)"></label>
      <label>نبذة قصيرة <em>(اختياري)</em><textarea class="input" name="description" maxlength="600" rows="3">${esc(info.description || '')}</textarea></label>
      <div style="border:1px dashed var(--line-2);border-radius:14px;padding:10px 12px">
        <p style="margin:0 0 4px"><b>📍 موقع المحل على الخريطة</b> <em>(اختياري)</em></p>
        <p class="o-note" style="margin:0 0 8px">⚠️ اضغطوا الزر وأنتم <b>داخل المحل أو المعمل أو العيادة أو الصيدلية نفسها</b>، لا في البيت ولا في الطريق: موقع جوالكم في هذه اللحظة هو ما سيظهر للناس على الخريطة.</p>
        <label style="display:flex;gap:8px;align-items:center;flex-direction:row;font-weight:600"><input type="checkbox" name="inshop" style="width:22px;height:22px;flex:none">أنا الآن داخل المحل</label>
        <button class="btn btn-soft" type="button" data-act="loc" style="width:100%;margin-top:8px">📍 أرسل موقع المحل الآن</button>
        <p class="o-loc-st" aria-live="polite" style="margin:6px 0 0"></p>
        <input type="hidden" name="loc">
      </div>
      <div class="o-acts"><button class="btn btn-primary btn-lg" type="submit">حفظ التعديل</button>
      <button class="btn btn-soft" type="button" data-act="back">رجوع</button></div>
    </form>`;
}

function reportForm() {
  box.innerHTML = `<h1>إبلاغ برسالة</h1>
    <p>اكتبوا لنا ما تريدون تصحيحه أو إضافته، وسنراجعه ونتواصل معكم عند الحاجة.</p>
    <form class="o-form" id="o-report" novalidate>
      <label>رسالتكم<textarea class="input" name="text" maxlength="1000" rows="5" required placeholder="مثال: الرقم الصحيح هو… / النشاط تغيّر عنوانه إلى…"></textarea></label>
      <div class="o-acts"><button class="btn btn-primary btn-lg" type="submit">إرسال</button>
      <button class="btn btn-soft" type="button" data-act="back">رجوع</button></div>
    </form>`;
}

async function act(action, btn) {
  if (btn) btn.disabled = true;
  try {
    const r = action === 'reject' ? await rpc('owner_delete', { p_token: token, p_card: delMode === 'card' }) : await rpc('owner_action', { p_token: token, p_action: action });
    if (!r || !r.ok) { fail(r && r.error); return; }
    info.action = r.action;
    if (r.card_live !== undefined) info.card_live = r.card_live;
    if (r.action === 'approve') info.published = true;
    render();
  } catch {
    if (btn) btn.disabled = false;
    fail('');
  }
}

async function load() {
  if (!/^[A-Za-z0-9_-]{22}$/.test(token)) { fail('not_found'); return; }
  try {
    const r = await rpc('owner_link_info', { p_token: token });
    if (!r || !r.ok) { fail(r && r.error); return; }
    if (r.expired && !r.action) { fail('expired'); return; }
    if (!r.in_card && !r.action) { fail('phone_gone'); return; }
    info = r;
    render();
  } catch {
    fail('');
  }
}

box.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const a = b.dataset.act;
  if (a === 'approve') act('approve', b);
  else if (a === 'ask-reject-phone') { delMode = 'phone'; askReject(); }
  else if (a === 'ask-reject-card') { delMode = 'card'; askReject(); }
  else if (a === 'reject') act('reject', b);
  else if (a === 'back') render();
  else if (a === 'edit') editForm();
  else if (a === 'report') reportForm();
  else if (a === 'retry') load();
  else if (a === 'loc') shopLocate(b.closest('form'));
});
box.addEventListener('submit', async (e) => {
  if (e.target.closest('#o-posts')) return;
  e.preventDefault();
  const f = e.target;
  const btn = f.querySelector('[type=submit]');
  btn.disabled = true;
  try {
    if (f.id === 'o-edit') {
      const fd = new FormData(f);
      const val = (k) => String(fd.get(k) || '').trim();
      const loc = val('loc');
      const changed = val('name') !== (info.name || '') || val('phone') !== (info.phone || '') || val('address') !== (info.address || '') || val('description') !== (info.description || '');
      // الموقع يصل إلى «البلاغات» لتعتمده الإدارة (لا يغيّر البطاقة مباشرة)، وبقية الحقول تُحفظ فوراً كما كانت
      if (loc) {
        const rl = await rpc('owner_report', { p_token: token, p_text: `${loc}\nأرسله صاحب الرقم من رابط بطاقته ليُعتمد موقعاً على الخريطة.` });
        if (!rl || !rl.ok) { btn.disabled = false; alert(ERR[rl && rl.error] || 'تعذّر إرسال الموقع، حاولوا مجدداً.'); return; }
      }
      const r = changed || !loc ? await rpc('owner_edit', { p_token: token, p_name: fd.get('name'), p_phone: fd.get('phone'), p_address: fd.get('address'), p_description: fd.get('description') }) : { ok: true };
      if (!r || !r.ok) { btn.disabled = false; alert(ERR[r && r.error] || 'تعذّر الحفظ، حاولوا مجدداً.'); return; }
      info.name = String(fd.get('name')).trim() || info.name;
      info.phone = r.phone || info.phone;
      info.address = String(fd.get('address')).trim();
      info.description = String(fd.get('description')).trim();
      state('✅', changed || !loc ? 'تم حفظ التعديل' : 'وصلنا موقع المحل', `شكراً لكم${changed || !loc ? '، حُدّثت بطاقتكم في «دليل حماة»' : ''}.${loc ? ' موقع المحل يظهر على الخريطة بعد مراجعته.' : ''}`, '<div class="o-acts"><button class="btn btn-soft btn-lg" type="button" data-act="back">رجوع</button></div>');
    } else if (f.id === 'o-report') {
      const r = await rpc('owner_report', { p_token: token, p_text: new FormData(f).get('text') });
      if (!r || !r.ok) { btn.disabled = false; alert(ERR[r && r.error] || 'تعذّر الإرسال، حاولوا مجدداً.'); return; }
      state('📨', 'وصلتنا رسالتكم', 'شكراً لكم، سنراجعها بأقرب وقت.', '<div class="o-acts"><button class="btn btn-soft btn-lg" type="button" data-act="back">رجوع</button></div>');
    }
  } catch { btn.disabled = false; alert('تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.'); }
});
// رابط آخر في التبويب نفسه يغيّر ما بعد # فقط فلا تُعاد الصفحة: نقرأ الرمز الجديد
window.addEventListener('hashchange', () => { token = readToken(); info = null; box.innerHTML = '<p>جارٍ التحميل…</p>'; load(); });
load();
