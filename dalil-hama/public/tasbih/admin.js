// شاشة «المسبحة» في إدارة الدليل، كلها في هذا الملف.
// مسبحة جامع عبد الرحمن بن عوف (v1.16.0، migration 0024): بياناتها في مخطط tasbih على خادمنا بدل Firebase.
// الأسبوع من السبت إلى الجمعة بتوقيت دمشق ويحدده الخادم. كل تعديل عبر دوال admin_tasbih_* (للمدير وحده).
// تغيير الاسم أو ضمّه يترك تحويلاً على الخادم (tasbih.renamed) فيتبع جوالُ صاحبه الاسمَ الجديد.
// الأسماء المتشابهة: متطابقة بعد normalize (أ/ا، ة/ه، المسافات…)؛ «أشخاص مختلفون» يحفظ مفتاح المجموعة (الأسماء مرتبة بينها |).
// Firebase نسخة احتياطية حيّة (v1.17.0، migration 0025): الأمر tasbih-sync على السيرفر كل 10 دقائق يدفع إليه ما يُحسب هنا
// ويأخذ ما تكتبه النسخ القديمة؛ حالته في d.fb. الاستيراد من ملف بقي لربط أسماء النسخ القديمة بأجهزتها، ولا يكرر شيئاً.
import { esc, fmtNum, normalize, timeAgo, toLatinDigits } from '/assets/js/core.js';

export function mount(kit) {
const { $, $$, I, rpc, toast, errMsg, confirmBox, openSheet, closeSheet, fmtDate, saveCsv, onView } = kit;
const TS = { week: null, tab: 'week', q: '', show: 100, d: null, imp: null, mosque: 'awf', sel: new Set(), selMode: false };
const TS_STEP = 100;
const TS_MEDAL = ['🥇', '🥈', '🥉'];
// update يرفض الإصدار ما دامت migration جديدة لم تُطبَّق (يخرج بخطأ)، فبعده «;» لا «&&»
const TS_INSTALL = 'sudo dalil-hama-site update; curl -fsSL https://raw.githubusercontent.com/majid-apps/dalil-hama-site/main/dalil-hama/deploy/server/dalil-hama-site -o /tmp/dalil-hama-site && sudo bash /tmp/dalil-hama-site install-db';
const TS_FB_KEYS = ['nameOwners', 'allTimeTotals', 'allTimeManualTotals', 'leaderboard', 'weeklyManualAdditions', 'totalCount', 'similarityExceptions'];
const tsDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('ar-SY-u-nu-latn', { day: 'numeric', month: 'long', timeZone: 'UTC' });
/** يوم + عدد أيام (YYYY-MM-DD) */
const dayShift = (d, days) => new Date(Date.parse(`${d}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
/** عدد من حقل كتابة: يقبل الأرقام الهندية والفواصل؛ null إن لم يكن فيه رقم */
const tsNum = (v) => { const t = toLatinDigits(v).replace(/[^\d]/g, ''); const n = Number(t); return t && Number.isSafeInteger(n) ? n : null; };
const tsMissing = (e) => e && e.status === 404 && e.body && e.body.code === 'PGRST202';

/** سبب الشك في اسم (أو '' إن بدا سليماً): لاتيني، أرقام، رموز، تكرار، قصير، كلمة من حرف */
function tsSuspect(name) {
  const n = String(name || '').trim();
  if (/^(مشتاقة? للحبيب|محب النبي) \d+$/.test(n)) return '';   // من تجاوز كتابة اسمه (0038، 0104، 0105)
  if (/[A-Za-z]/.test(n)) return 'حروف لاتينية';
  if (/[0-9٠-٩]/.test(n.replace(/ ?\d{1,4}$/, ''))) return 'أرقام';   // رقم في آخر الاسم مقبول (0106)
  if (/[^\u0621-\u064A\u064B-\u0652\u0640 ]/.test(n.replace(/ ?\d{1,4}$/, ''))) return 'رموز أو حروف غير عربية';
  if (/(.)\1\1/.test(n)) return 'حرف مكرر';
  if (n.replace(/[\u064B-\u0652\u0640 ]/g, '').length < 3) return 'اسم قصير جداً';
  if (/(^| )[\u0621-\u064A]( |$)/.test(n)) return 'كلمة من حرف واحد';
  return '';
}

/** مجموعات الأسماء المتشابهة التي لم تُعلَّم «أشخاص مختلفون» */
function tsSimilar(d) {
  const by = new Map();
  for (const x of d.names) {
    const k = normalize(x.name).replace(/\s+/g, '');
    if (!k) continue;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(x);
  }
  const ok = new Set(d.similar_ok || []);
  return [...by.values()].filter((g) => g.length > 1)
    .map((g) => ({ key: (d.mosque && d.mosque !== 'awf' ? `${d.mosque}:` : '') + g.map((x) => x.name).sort().join('|'), names: [...g].sort((a, b) => b.all - a.all) }))
    .filter((g) => !ok.has(g.key));
}

function viewTasbih(el) {
  if (TS.d) renderTasbih(el); // آخر ما حُمّل يظهر فوراً ثم يُحدَّث
  else el.innerHTML = '<p class="muted">جارٍ التحميل…</p>';
  tsLoad();
}

async function tsLoad() {
  const seq = tsLoad.seq = (tsLoad.seq || 0) + 1; // ردّ متأخر لمسجد أو أسبوع سابق لا يُعرض فوق المختار
  try {
    const d = await rpc('admin_tasbih_overview', { p_week: TS.week, p_mosque: TS.mosque });
    if (seq !== tsLoad.seq || !onView('tasbih')) return;
    TS.d = d;
    renderTasbih($('#content'));
    const bad = d.names.filter((x) => tsSuspect(x.name)).length;
    if (bad && TS.warned !== bad) { TS.warned = bad; toast(`🚨 ${fmtNum(bad)} اسم مشكوك به في المسبحة`, true); }
  } catch (err) {
    if (seq !== tsLoad.seq || !onView('tasbih')) return;
    const el = $('#content');
    if (tsMissing(err)) {
      el.innerHTML = `<div class="panel" style="margin-top:0"><h2>📿 المسبحة غير مثبّتة على الخادم بعد</h2>
        <p style="margin-top:0">انسخ هذا الأمر والصقه على السيرفر مرة واحدة، ثم ارجع هنا:</p>
        <pre dir="ltr" style="white-space:pre-wrap;word-break:break-all;font-size:12.5px;background:var(--surface-2);padding:10px;border-radius:12px;margin:0 0 10px">${esc(TS_INSTALL)}</pre>
        <div class="toolbar" style="margin:0"><button class="btn btn-primary" type="button" id="ts-copy">${I('copy', 'sm')}نسخ الأمر</button><button class="btn btn-soft" type="button" id="ts-retry">${I('refresh', 'sm')}إعادة المحاولة</button></div></div>`;
      $('#ts-copy', el).onclick = () => navigator.clipboard.writeText(TS_INSTALL).then(() => toast('نُسخ الأمر ✓'), () => toast('تعذّر النسخ، انسخه يدوياً', true));
      $('#ts-retry', el).onclick = () => tsLoad();
      return;
    }
    if (TS.d) toast(errMsg(err), true);
    else {
      el.innerHTML = `<p class="form-error">${esc(errMsg(err))}</p><button class="btn btn-soft" type="button" id="ts-retry">${I('refresh', 'sm')}إعادة المحاولة</button>`;
      $('#ts-retry', el).onclick = () => tsLoad();
    }
  }
}

/** شريط التحديد والحذف الجماعي */
function tsSelBarHtml() {
  if (!TS.selMode) return `<button class="btn btn-soft" type="button" id="ts-selon">${I('check', 'sm')}تحديد وحذف ونقل</button>`;
  const zero = TS.d.names.filter((n) => !n.all && !n.week).length;
  return `<button class="btn btn-danger" type="button" id="ts-seldel" ${TS.sel.size ? '' : 'disabled'}>${I('trash', 'sm')}حذف المحدد (${fmtNum(TS.sel.size)})</button>
    <button class="btn btn-soft" type="button" id="ts-selzero">تحديد من لم يسبّح (${fmtNum(zero)})</button>
    <button class="btn btn-soft" type="button" id="ts-selmove" ${TS.sel.size ? '' : 'disabled'}>نقل/نسخ المحدد لمسجد آخر</button>
    <button class="btn btn-soft" type="button" id="ts-selvis">تحديد الظاهر</button>
    <button class="btn btn-ghost" type="button" id="ts-seloff">إنهاء</button>`;
}

/** الأسماء المطابقة للبحث في التبويب الحالي بترتيبها: [{ x, rank }] */
function tsList() {
  const words = normalize(TS.q).split(' ').filter(Boolean);
  const base = TS.tab === 'week' ? TS.d.names.filter((x) => x.week > 0)
    : [...TS.d.names].sort((a, b) => b.all - a.all || (a.name < b.name ? -1 : 1));
  return base.map((x, i) => ({ x, rank: i + 1 })).filter(({ x }) => words.every((w) => normalize(x.name).includes(w)));
}

/** أوامر غرفة التحكم */
function tsCommand(k, w) {
  if (k === 'new') return tsNewSheet();
  if (k === 'award') return tsAwardSheet();
  if (k === 'bulk') return tsBulkSheet();
  if (k === 'sel') { const b = $('#ts-selon', w); if (b) b.click(); return $('#ts-selbar', w)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  const title = { adj: '± اختر الاسم للإضافة أو الطرح', edit: '✏️ اختر الاسم لتعديله', merge: '🔗 اختر الاسم الذي تدمجه في غيره', move: '🔀 اختر الاسم لنقله', copy: '📋 اختر الاسم لنسخه' }[k];
  tsPickSheet(title, (name) => {
    if (k === 'move' || k === 'copy') return tsTransferSheet([name], k === 'copy');
    tsNameSheet(name);
    if (k === 'merge') setTimeout(() => $('#tsn-mq')?.scrollIntoView({ block: 'center' }), 60);
    if (k === 'edit') setTimeout(() => $('#tsn-ren')?.scrollIntoView({ block: 'center' }), 60);
  });
}

/** اختيار اسم بالبحث */
function tsPickSheet(title, cb) {
  const sh = openSheet(title, `<div class="form"><input class="input" id="tsp-q" type="search" placeholder="ابحث بالاسم" autocomplete="off">
    <div class="rows" id="tsp-rows" style="max-height:55vh;overflow:auto"></div></div>`, { wide: false });
  const rows = $('#tsp-rows', sh), q = $('#tsp-q', sh);
  const draw = () => {
    const words = normalize(q.value).split(' ').filter(Boolean);
    const list = [...TS.d.names].sort((a, b) => b.all - a.all).filter((x) => !words.length || words.every((w2) => normalize(x.name).includes(w2))).slice(0, 60);
    rows.innerHTML = list.length ? list.map((x) => `<div class="row" data-pn="${esc(x.name)}" role="button" tabindex="0" style="cursor:pointer"><div style="min-width:0"><div class="nm">${esc(x.name)}</div><div class="sub"><span>الإجمالي ${fmtNum(x.all)}</span></div></div></div>`).join('') : '<div class="muted" style="padding:8px">لا اسم يطابق.</div>';
  };
  q.addEventListener('input', draw); draw();
  rows.addEventListener('click', (e) => { const r = e.target.closest('[data-pn]'); if (r) { const n = r.dataset.pn; closeSheet(); setTimeout(() => cb(n), 0); } });
}

/** نقل أو نسخ أسماء إلى مسجد آخر */
function tsTransferSheet(names, copyDefault = false) {
  const others = (TS.d.mosques || []).filter((m) => m.id !== TS.mosque);
  if (!others.length) return toast('لا مسجد آخر', true);
  const sh = openSheet('🔀 نقل أو نسخ إلى مسجد آخر', `<form class="form" id="tst">
    <p class="muted" style="margin:0;font-size:13px">${names.length === 1 ? `«${esc(names[0])}»` : `${fmtNum(names.length)} اسم`} بأسابيعه وإجماليه. إن وُجد الاسم في المسجد الهدف تُجمع الأرقام عليه. العدّاد العام لا يتغير.</p>
    <label class="field"><span>إلى</span><select class="input" name="to">${others.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}</option>`).join('')}</select></label>
    <div class="toggles"><label><input type="radio" name="mode" value="move" ${copyDefault ? '' : 'checked'}>نقل (يُحذف من هذا المسجد)</label><label><input type="radio" name="mode" value="copy" ${copyDefault ? 'checked' : ''}>نسخ (يبقى هنا أيضاً)</label></div>
    <button class="btn btn-primary">تنفيذ</button></form>`, { wide: false });
  $('#tst', sh).onsubmit = async (e) => {
    e.preventDefault();
    const to = e.target.to.value, copy = e.target.mode.value === 'copy';
    const tn = others.find((m) => m.id === to)?.name || '';
    if (!(await confirmBox(`${copy ? 'نسخ' : 'نقل'} ${names.length === 1 ? `«${esc(names[0])}»` : `<b>${fmtNum(names.length)}</b> اسم`} إلى «${esc(tn)}»؟`, { ok: copy ? 'نسخ' : 'نقل', danger: !copy }))) return;
    const btn = e.target.querySelector('button.btn-primary'); btn.disabled = true;
    let ok = 0;
    const left = new Set(names);
    try {
      for (const n of names) { await rpc('admin_tasbih_transfer', { p_name: n, p_from: TS.mosque, p_to: to, p_copy: copy }); ok++; left.delete(n); TS.sel.delete(n); }
      toast(`${copy ? 'نُسخ' : 'نُقل'} ${fmtNum(ok)} اسم ✓`);
      closeSheet(); tsLoad();
    } catch (err) { names = [...left]; toast(`توقف بعد ${fmtNum(ok)}: ${errMsg(err)}. «تنفيذ» يكمل الباقي وحده`, true); btn.disabled = false; tsLoad(); }
  };
}

/** إضافة اسم جديد يدوياً (برصيد اختياري) */
function tsNewSheet() {
  const sh = openSheet('➕ اسم جديد', `<form class="form" id="tsw">
    <label class="field"><span>الاسم</span><input class="input" name="nm" maxlength="30" required></label>
    <label class="field"><span>رصيد ابتدائي (اختياري)</span><input class="input" name="n" inputmode="numeric" dir="ltr" placeholder="0"></label>
    <button class="btn btn-primary">إضافة</button></form>`, { wide: false });
  let made = null; // أُنشئ الاسم وتعذّر رصيده: الإعادة تضيف الرصيد وحده
  $('#tsw', sh).onsubmit = async (e) => {
    e.preventDefault();
    const n = tsNum(e.target.n.value);
    const btn = e.target.querySelector('button.btn-primary');
    if (btn.disabled) return;
    btn.disabled = true;
    try {
      made = made || await rpc('admin_tasbih_create', { p_name: e.target.nm.value, p_mosque: TS.mosque });
      const r = made;
      e.target.nm.readOnly = true;
      if (n > 0) await rpc('admin_tasbih_adjust', { p_name: r.name, p_delta: n, p_week: true, p_all: true, p_total: true, p_mosque: TS.mosque });
      toast('أُضيف ✓'); closeSheet(); tsLoad();
    } catch (err) { btn.disabled = false; toast(made ? `أُضيف الاسم، ولم يُضف رصيده: ${errMsg(err)}` : errMsg(err), true); }
  };
}

async function tsDeleteSelected() {
  const names = [...TS.sel].filter((n) => TS.d.names.some((x) => x.name === n));
  if (!names.length) return;
  const sum = TS.d.names.filter((x) => TS.sel.has(x.name)).reduce((a, x) => a + x.all, 0);
  const box = await confirmBox(`حذف <b>${fmtNum(names.length)}</b> اسم نهائياً مع أرصدتها؟ العدّاد العام لا يتغير${sum ? ` (مجموع أرصدتها ${fmtNum(sum)})` : ''}. لا رجوع عن الحذف.`, { ok: 'حذف نهائي', danger: true });
  if (!box) return;
  let ok = 0;
  try {
    for (const n of names) { await rpc('admin_tasbih_delete', { p_name: n, p_from_total: false, p_mosque: TS.mosque }); ok++; TS.sel.delete(n); }
    toast(`حُذف ${fmtNum(ok)} اسم ✓`);
  } catch (err) { toast(`توقف بعد ${fmtNum(ok)}: ${errMsg(err)}`, true); }
  tsLoad();
}

function tsRowsHtml() {
  const list = tsList();
  if (!list.length) return `<div class="empty" style="padding:24px 8px"><p>${TS.q ? 'لا اسم يطابق البحث.' : TS.tab === 'week' ? 'لا تسبيح في هذا الأسبوع بعد.' : 'لا أسماء بعد.'}</p></div>`;
  return list.slice(0, TS.show).map(({ x, rank }) => `<div class="row" data-tn="${esc(x.name)}" role="button" tabindex="0" style="cursor:pointer${TS.sel.has(x.name) ? ';background:var(--brand-soft)' : ''}">
      ${TS.selMode ? `<input type="checkbox" ${TS.sel.has(x.name) ? 'checked' : ''} tabindex="-1" style="width:22px;height:22px;flex:none;pointer-events:none" aria-label="تحديد">` : ''}
      <span class="avatar" style="width:40px;height:40px;font-size:${rank <= 3 ? 22 : 14}px;font-weight:700;border-radius:12px;--hue:${rank <= 3 ? 45 : 170}">${rank <= 3 ? TS_MEDAL[rank - 1] : fmtNum(rank)}</span>
      <div style="min-width:0"><div class="nm">${esc(x.name)}</div><div class="sub">
        ${x.week ? `<span>الأسبوع <b>${fmtNum(x.week)}</b>${x.week_manual ? ` (يدوي ${fmtNum(x.week_manual)})` : ''}</span>` : ''}
        <span>الإجمالي ${fmtNum(x.all)}${x.all_manual ? ` (يدوي ${fmtNum(x.all_manual)})` : ''}</span>
        <span>${x.last ? `آخر تسبيح ${timeAgo(x.last)}` : 'لم يسبّح بعد'}</span>${x.bound ? '' : '<span>غير مربوط بجوال</span>'}</div></div></div>`).join('')
    + (list.length > TS.show ? `<button class="btn btn-soft" type="button" id="ts-more" style="width:100%">عرض المزيد (${fmtNum(list.length - TS.show)})</button>` : '');
}

/** حالة النسخة الاحتياطية في Firebase (d.fb، migration 0025) */
function tsFbHtml(fb) {
  if (!fb) return '';
  if (!fb.ready) return `<div class="warnbox">${I('info', 'sm')}<span>المزامنة تبدأ بعد أول استيراد من ملف Firebase (أدناه، مرة واحدة).</span></div>`;
  const last = fb.pulled_at ? Date.parse(fb.pulled_at) : 0;
  const late = !last || Date.now() - last > 40 * 60000;
  const errNew = fb.err && fb.err_at && (!last || Date.parse(fb.err_at) > last);
  const em = /^([^:]{1,20}): ([\s\S]*)$/.exec(fb.err || '');   // «دفع: HTTP 401 …»: البادئة عربية والباقي تقني
  return `<div style="display:flex;flex-wrap:wrap;gap:6px">
      <span class="pill">آخر مزامنة ${last ? timeAgo(fb.pulled_at) : '—'}</span>
      <span class="pill">أُرسل إلى Firebase ${fmtNum(fb.pushed)}</span>
      <span class="pill">وصل من النسخ القديمة ${fmtNum(fb.pulled)}</span>
      ${fb.todo ? `<span class="pill">ينتظر الإرسال ${fmtNum(fb.todo)}</span>` : ''}
      ${fb.dropped ? `<span class="pill">رفضه Firebase ${fmtNum(fb.dropped)}</span>` : ''}
      ${fb.capped ? `<span class="pill">لم يُحسب لتجاوزه حد اليوم ${fmtNum(fb.capped)}</span>` : ''}</div>
    ${late ? `<div class="warnbox mt">${I('alert', 'sm')}<span>${last ? `المزامنة متأخرة (آخرها ${timeAgo(fb.pulled_at)}).` : 'لم تجرِ المزامنة بعد.'} الصق على السيرفر: <bdi dir="ltr">sudo dalil-hama-site tasbih-sync</bdi> وأرسل لي ما يظهر.</span></div>` : ''}
    ${errNew ? `<div class="warnbox mt">${I('alert', 'sm')}<span>آخر خطأ ${timeAgo(fb.err_at)}: ${em ? `${esc(em[1])}: <bdi dir="ltr">${esc(em[2])}</bdi>` : `<bdi dir="ltr">${esc(fb.err)}</bdi>`}</span></div>` : ''}`;
}

function renderTasbih(el) {
  const d = TS.d;
  const cur = d.week.start === d.current.start;
  const weekSum = d.names.reduce((a, x) => a + x.week, 0);
  const people = d.names.filter((x) => x.week > 0).length;
  const sim = tsSimilar(d);
  const sus = d.names.filter((x) => tsSuspect(x.name));
  const st = d.settings || {};
  const imp = TS.imp;
  const mosques = d.mosques || [];
  const isAwf = (d.mosque || 'awf') === 'awf';
  const mname = (mosques.find((m) => m.id === d.mosque) || {}).name || '';
  el.innerHTML = `<div id="ts">
    ${mosques.length > 1 ? `<div class="panel">${mosques.length > 3
        ? `<select class="input" id="ts-ms" aria-label="المسجد">${mosques.map((m) => `<option value="${esc(m.id)}"${m.id === d.mosque ? ' selected' : ''}>${esc(m.name)} (${fmtNum(m.names)})</option>`).join('')}</select>`
        : `<div class="seg-tabs" role="tablist">${mosques.map((m) => `<button type="button" data-ms="${esc(m.id)}" aria-pressed="${m.id === d.mosque}">${esc(m.name.replace(/^جامع /, ''))} (${fmtNum(m.names)})</button>`).join('')}</div>`}
      <p class="muted" style="margin:10px 0 0;font-size:13px">لكل مسجد أسماؤه وتنافسه الأسبوعي (مساجد حملة الفجر تظهر هنا حين يسبّح فيها أحد). العدّاد العام واحد يجمع المساجد كلها${mosques.length <= 3 ? ` (${mosques.map((m) => `${esc(m.name.replace(/^جامع /, ''))}: ${fmtNum(m.all)}`).join(' · ')})` : ''}.</p></div>` : ''}
    ${sus.length ? `<div class="panel" style="border-color:var(--danger,#b3261e)"><h2 style="color:var(--danger,#b3261e)">🚨 أسماء مشكوك بها (${fmtNum(sus.length)})</h2>
      <p class="muted" style="margin:-6px 0 10px;font-size:13px">عدّل الاسم أو احذفه من زرّيه، أو حدّدها كلها معاً.</p>
      ${sus.slice(0, 40).map((x) => `<div class="req"><div><b>${esc(x.name)}</b> <small class="muted">${esc(tsSuspect(x.name))} · رصيده ${fmtNum(x.all)}</small></div>
        <div class="ops"><button class="btn btn-soft" type="button" data-susedit="${esc(x.name)}">${I('edit', 'sm')}تعديل</button><button class="btn btn-danger" type="button" data-susdel="${esc(x.name)}">${I('trash', 'sm')}حذف</button></div></div>`).join('')}${sus.length > 40 ? `<span class="muted">و${fmtNum(sus.length - 40)} أخرى</span>` : ''}
      <div class="ops mt"><button class="btn btn-danger" type="button" id="ts-selsus">${I('trash', 'sm')}تحديد المشكوك بها للحذف</button></div></div>` : ''}
    ${sim.length ? `<div class="panel"><h2>⚠️ أسماء متشابهة (${fmtNum(sim.length)})</h2>
      <p class="muted" style="margin:-6px 0 10px;font-size:13px">قد تكون لشخص واحد كتب اسمه بصيغتين. اختر الاسم الصحيح فيُضمّ إليه الباقي بأرصدتهم، أو «أشخاص مختلفون».</p>
      ${sim.map((g, i) => `<div class="req"><div style="display:flex;flex-wrap:wrap;gap:6px">${g.names.map((x) => `<span class="pill">${esc(x.name)} <small style="opacity:.6">${fmtNum(x.all)}</small></span>`).join('')}</div>
        <div class="ops">${g.names.map((x) => `<button class="btn btn-soft" type="button" data-sim="${i}" data-into="${esc(x.name)}">${I('merge', 'sm')}ضمّ إلى «${esc(x.name)}»</button>`).join('')}<button class="btn btn-ghost" type="button" data-simok="${i}">أشخاص مختلفون</button></div></div>`).join('')}</div>` : ''}
    <div class="panel">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <button class="btn btn-soft" type="button" data-wk="-7">السابق</button>
        <div style="text-align:center;min-width:0"><b>الأسبوع ${fmtNum(d.week.num)}${cur ? ' (الحالي)' : ''}</b><div class="muted" style="font-size:13px">السبت ${tsDay(d.week.start)} – الجمعة ${tsDay(d.week.end)}</div></div>
        <button class="btn btn-soft" type="button" data-wk="7" ${cur ? 'disabled' : ''}>التالي</button>
      </div>
      ${cur ? '' : `<p class="muted" style="margin:10px 0 0;font-size:13px">أسبوع سابق. الإضافة والخصم تدخل دائماً في الأسبوع الحالي. <button type="button" data-wk="0" style="color:var(--brand);font-weight:700">عودة للحالي</button></p>`}
    </div>
    <div class="panel"><h2>🎛 غرفة التحكم${mname ? ` — ${esc(mname)}` : ''}</h2>
      <p class="muted" style="margin:-6px 0 10px;font-size:13px">اختر أمراً ثم الاسم (أو الأسماء). كل أمر يطلب تأكيداً قبل التنفيذ.</p>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">${[
        ['new', '➕', 'إضافة اسم'], ['adj', '±', 'إضافة / طرح رصيد'], ['edit', '✏️', 'تعديل الاسم'],
        ['merge', '🔗', 'دمج'], ['move', '🔀', 'نقل لمسجد'], ['copy', '📋', 'نسخ لمسجد'],
        ['award', '🏆', 'الأوائل'], ['bulk', '📥', 'إضافة جماعية'], ['sel', '☑️', 'تحديد وحذف'],
      ].map(([k, ic, l]) => `<button class="btn btn-soft" type="button" data-cmd="${k}" style="flex-direction:column;gap:2px;padding:10px 4px;height:auto"><span style="font-size:20px">${ic}</span><span style="font-size:12.5px">${l}</span></button>`).join('')}</div></div>
    <div class="panel"><h2>📿 الأسماء${mname ? ` — ${esc(mname)}` : ''}</h2>
      <div class="toolbar"><div class="seg-tabs">${[['week', `الأسبوع (${fmtNum(people)})`], ['all', `الكل (${fmtNum(d.names.length)})`]].map(([k, l]) => `<button type="button" data-tstab="${k}" aria-pressed="${TS.tab === k}">${l}</button>`).join('')}</div>
        <input class="input grow" id="ts-q" aria-label="بحث بالاسم" type="search" placeholder="بحث بالاسم" value="${esc(TS.q)}" autocomplete="off"></div>
      <div class="toolbar" id="ts-selbar" style="margin-top:0">${tsSelBarHtml()}</div>
      <div class="rows" id="ts-rows">${tsRowsHtml()}</div></div>
    <div class="kpis mt">
      <button class="kpi good" type="button" id="ts-total"><small>العدّاد العام (كل المساجد) ✏️</small><b>${fmtNum(d.total)}</b></button>
      <div class="kpi"><small>مجموع الأسبوع</small><b>${fmtNum(weekSum)}</b></div>
      <div class="kpi"><small>المشاركون في الأسبوع</small><b>${fmtNum(people)}</b></div>
      <div class="kpi"><small>كل الأسماء</small><b>${fmtNum(d.names.length)}</b></div>
    </div>
    <div class="panel"><h2>${I('chart')}آخر الأسابيع</h2>
      ${d.weeks.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>الأسبوع (من السبت)</th><th>المجموع</th><th>المشاركون</th></tr></thead><tbody>${d.weeks.map((w) => `<tr data-wkgo="${esc(w.start)}" style="cursor:pointer${w.start === d.week.start ? ';background:var(--brand-soft)' : ''}"><td>${tsDay(w.start)}</td><td><b>${fmtNum(w.sum)}</b></td><td>${fmtNum(w.people)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">لا أسابيع مسجلة بعد.</p>'}</div>
    <div class="panel"><h2>${I('settings')}الحدود</h2>
      <form class="form-grid two" id="ts-set">
        <label class="field"><span>حدّ الإضافة اليدوية لكل اسم في الأسبوع</span><input class="input" name="manual_week" inputmode="numeric" dir="ltr" value="${esc(st.manual_week ?? '')}" required></label>
        <label class="field"><span>أقصى تسبيح بالضغط لكل اسم في اليوم <em>(يمنع العدّ الآلي)</em></span><input class="input" name="taps_day" inputmode="numeric" dir="ltr" value="${esc(st.taps_day ?? '')}" required></label>
        <div class="full"><button class="btn btn-primary">حفظ الحدود</button></div></form></div>
    ${isAwf ? `<div class="panel"><h2>☁️ Firebase (نسخة احتياطية)</h2>
      <p class="muted" style="margin:-6px 0 10px;font-size:13.5px">السيرفر يرسل إلى Firebase كل 10 دقائق ما يُسبَّح هنا، ويأخذ منه ما تكتبه النسخ القديمة من التطبيق، بلا تكرار.</p>
      ${tsFbHtml(d.fb)}
      <p class="muted" style="margin:12px 0 10px;font-size:13.5px">الاستيراد من ملف لم يعد لازماً للأرقام؛ يفيد فقط لربط أسماء النسخ القديمة بجوالات أصحابها. في لوحة <bdi>Firebase</bdi> افتح <bdi>Realtime Database</bdi> ثم القائمة ⋮ ثم <bdi>Export JSON</bdi>، واختر الملف هنا. يُضاف ما لم تأخذه المزامنة بعد فقط.</p>
      <input type="file" id="ts-file" accept=".json,application/json" hidden>
      <button class="btn btn-soft" type="button" id="ts-imp">${I('upload', 'sm')}اختيار ملف JSON</button>
      ${imp ? `<div class="warnbox mt">${I('check', 'sm')}<span>آخر استيراد (${esc(imp.file)}): ${fmtNum(imp.r.names_new)} اسماً جديداً، و${fmtNum(imp.r.all_added)} في الإجماليات، و${fmtNum(imp.r.week_added)} في هذا الأسبوع، و${fmtNum(imp.r.total_added)} في العدّاد العام.</span></div>` : ''}</div>` : ''}
    <div class="toolbar mt"><button class="btn btn-soft" type="button" id="ts-csv">${I('download', 'sm')}تحميل الأسماء (CSV)</button><button class="btn btn-ghost" type="button" id="ts-reload">${I('refresh', 'sm')}تحديث</button></div>
  </div>`;
  const w = $('#ts', el);
  const rows = $('#ts-rows', w);
  const redraw = () => { $('#ts-selbar', w).innerHTML = tsSelBarHtml(); rows.innerHTML = tsRowsHtml(); };
  const ms = $('#ts-ms', w);
  if (ms) ms.onchange = () => tsMosque(ms.value);
  $('#ts-q', w).addEventListener('input', (e) => { TS.q = e.target.value; TS.show = TS_STEP; rows.innerHTML = tsRowsHtml(); });
  w.addEventListener('keydown', (e) => { const r = e.target.closest('.row[data-tn]'); if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); r.click(); } });
  w.addEventListener('click', async (e) => {
    const t = e.target.closest('button, [data-tn], [data-wkgo]');
    if (!t) return;
    if (t.dataset.ms) return tsMosque(t.dataset.ms);
    if (t.id === 'ts-total') return tsTotalSheet();
    if (t.id === 'ts-reload') return tsLoad();
    if (t.id === 'ts-selon') { TS.selMode = true; TS.sel.clear(); return redraw(); }
    if (t.id === 'ts-seloff') { TS.selMode = false; TS.sel.clear(); return redraw(); }
    if (t.id === 'ts-selzero') { TS.d.names.filter((n) => !n.all && !n.week).forEach((n) => TS.sel.add(n.name)); return redraw(); }
    if (t.id === 'ts-selvis') { tsList().slice(0, TS.show).forEach(({ x }) => TS.sel.add(x.name)); return redraw(); }
    if (t.id === 'ts-seldel') return tsDeleteSelected();
    if (t.id === 'ts-selsus') { TS.selMode = true; TS.sel = new Set(TS.d.names.filter((x) => tsSuspect(x.name)).map((x) => x.name)); TS.tab = 'all'; TS.show = Math.max(TS.show, TS.sel.size); renderTasbih($('#content')); return $('#ts-selbar')?.scrollIntoView({ block: 'center' }); }
    if (t.dataset.cmd) return tsCommand(t.dataset.cmd, w);
    if (t.id === 'ts-selmove') return tsTransferSheet([...TS.sel]);
    if (TS.selMode && t.dataset.tn) {
      if (!TS.sel.delete(t.dataset.tn)) TS.sel.add(t.dataset.tn);
      return redraw();
    }
    if (t.id === 'ts-more') { TS.show += TS_STEP; rows.innerHTML = tsRowsHtml(); return; }
    if (t.id === 'ts-imp') return $('#ts-file', w).click();
    if (t.id === 'ts-csv') return tsCsv();
    if (t.dataset.tn) return tsNameSheet(t.dataset.tn);
    if (t.dataset.susedit !== undefined) { tsNameSheet(t.dataset.susedit); return setTimeout(() => { const i = document.querySelector('#tsn-ren input[name="nm"]'); if (i) { i.scrollIntoView({ block: 'center' }); i.focus(); } }, 250); }
    if (t.dataset.susdel !== undefined) return tsDeleteOne(t.dataset.susdel);
    if (t.dataset.tstab) { TS.tab = t.dataset.tstab; TS.show = TS_STEP; $$('[data-tstab]', w).forEach((b) => b.setAttribute('aria-pressed', String(b === t))); rows.innerHTML = tsRowsHtml(); return; }
    if (t.dataset.wk !== undefined || t.dataset.wkgo) {
      const step = Number(t.dataset.wk);
      TS.week = t.dataset.wkgo ? (t.dataset.wkgo === d.current.start ? null : t.dataset.wkgo) : step ? dayShift(d.week.start, step) : null;
      if (TS.week && TS.week >= d.current.start) TS.week = null;
      $$('[data-wk]', w).forEach((b) => { b.disabled = true; });
      return tsLoad();
    }
    if (t.dataset.sim !== undefined) return tsMerge(sim[Number(t.dataset.sim)], t.dataset.into);
    if (t.dataset.simok !== undefined) {
      const g = sim[Number(t.dataset.simok)];
      t.disabled = true;
      try { await rpc('admin_tasbih_similar_ok', { p_key: g.key, p_ok: true }); toast('لن تظهر هذه الأسماء متشابهةً مرة أخرى'); tsLoad(); } catch (err) { t.disabled = false; toast(errMsg(err), true); }
    }
  });
  $('#ts-set', w).onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const ch = ['manual_week', 'taps_day'].map((k) => [k, tsNum(fd.get(k))]).filter(([k, v]) => v !== Number(st[k]));
    if (ch.some(([, v]) => !v)) return toast('اكتب عدداً أكبر من صفر', true);
    if (!ch.length) return toast('لا تغيير');
    try {
      for (const [k, v] of ch) await rpc('admin_tasbih_setting', { p_k: k, p_v: v });
      toast('تم حفظ الحدود ✓');
      tsLoad();
    } catch (err) { toast(errMsg(err), true); }
  };
  const tf = $('#ts-file', w);   // لوحة الاستيراد من Firebase لمسجد ابن عوف وحده
  if (tf) tf.onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) tsImport(f); };
}

function tsMosque(id) {
  if (id === TS.mosque) return;
  TS.mosque = id; TS.sel.clear(); TS.selMode = false; TS.week = null; TS.q = ''; TS.show = TS_STEP; TS.d = null;
  $('#content').innerHTML = '<p class="muted">جارٍ التحميل…</p>';
  return tsLoad();
}

async function tsMerge(g, into) {
  const others = g.names.filter((x) => x.name !== into);
  const sum = others.reduce((a, x) => a + x.all, 0);
  if (!(await confirmBox(`ضمّ ${others.map((x) => `«${esc(x.name)}»`).join(' و')} إلى «${esc(into)}»؟ تُجمع الأسابيع والإجمالي (${fmtNum(sum)}) ويُحذف الاسم المضموم، وجوال صاحبه يكمل على «${esc(into)}».`, { ok: 'ضمّ' }))) return;
  try {
    for (const x of others) await rpc('admin_tasbih_rename', { p_old: x.name, p_new: into, p_mosque: TS.mosque });
    toast('تم الضم ✓');
  } catch (err) { toast(errMsg(err), true); }
  tsLoad();
}

function tsTotalSheet() {
  const sh = openSheet('العدّاد العام', `<form class="form" id="tst">
      <p class="muted" style="margin:0">العدّاد الذي يراه الجميع أعلى المسبحة، ويزيد وحده مع كل صلاة. اكتب القيمة الصحيحة إن احتاج تصحيحاً.</p>
      <label class="field"><span>القيمة</span><input class="input" name="n" inputmode="numeric" dir="ltr" value="${TS.d.total}" required></label>
      <button class="btn btn-primary">حفظ</button></form>`, { wide: false });
  $('#tst', sh).onsubmit = async (e) => {
    e.preventDefault();
    const n = tsNum(e.target.n.value);
    if (n === null) return toast('اكتب رقماً', true);
    if (!(await confirmBox(`تعيين العدّاد العام إلى <b>${fmtNum(n)}</b>؟`, { ok: 'تعيين' }))) return;
    try { await rpc('admin_tasbih_set_total', { p_n: n }); toast('تم ✓'); closeSheet(); tsLoad(); } catch (err) { toast(errMsg(err), true); }
  };
}

/** حذف اسم مشكوك به من زرّه (العدّاد العام لا يتغير) */
async function tsDeleteOne(name) {
  const x = TS.d.names.find((n) => n.name === name);
  if (!x) return;
  if (!(await confirmBox(`حذف «${esc(x.name)}» وكل أرصدته (${fmtNum(x.all)}) نهائياً؟ العدّاد العام لا يتغير.`, { ok: 'حذف نهائي', danger: true }))) return;
  try { await rpc('admin_tasbih_delete', { p_name: x.name, p_from_total: false, p_mosque: TS.mosque }); toast('حُذف ✓'); tsLoad(); } catch (err) { toast(errMsg(err), true); }
}

function tsNameSheet(name) {
  const x = TS.d.names.find((n) => n.name === name);
  if (!x) return;
  const cur = TS.d.week.start === TS.d.current.start;
  const sh = openSheet(`📿 ${esc(x.name)}`, `
    <dl class="kv"><dt>${cur ? 'هذا الأسبوع' : 'الأسبوع المعروض'}</dt><dd><b>${fmtNum(x.week)}</b>${x.week_manual ? ` (منها يدوي ${fmtNum(x.week_manual)})` : ''}</dd>
      <dt>الإجمالي</dt><dd><b>${fmtNum(x.all)}</b>${x.all_manual ? ` (منها يدوي ${fmtNum(x.all_manual)})` : ''}</dd>
      <dt>أول ظهور</dt><dd>${x.created ? fmtDate(x.created) : '—'}</dd>
      <dt>آخر تسبيح</dt><dd>${x.last ? fmtDate(x.last) : '—'}</dd>
      <dt>الجوال</dt><dd>${x.bound ? 'مربوط بجوال صاحبه' : 'غير مربوط: أول جوال يكتب الاسم يأخذه'}</dd></dl>
    <form class="form mt" id="tsn-adj"><h3 style="margin:0;font-size:16px">إضافة أو خصم</h3>
      <label class="field"><span>العدد</span><input class="input" name="n" inputmode="numeric" dir="ltr" autocomplete="off" required></label>
      <div class="toggles"><label><input type="checkbox" name="w" checked>الأسبوع الحالي</label><label><input type="checkbox" name="a" checked>الإجمالي</label><label><input type="checkbox" name="t" checked>العدّاد العام</label></div>
      <div class="toolbar" style="margin:0"><button class="btn btn-primary" type="button" data-sign="1">${I('plus', 'sm')}إضافة</button><button class="btn btn-danger" type="button" data-sign="-1">خصم</button></div></form>
    <form class="form mt" id="tsn-ren"><h3 style="margin:0;font-size:16px">تغيير الاسم</h3>
      <label class="field"><span>الاسم الجديد</span><input class="input" name="nm" maxlength="30" value="${esc(x.name)}" required></label>
      <button class="btn btn-soft">${I('edit', 'sm')}حفظ الاسم</button></form>
    <div class="form mt" id="tsn-mg"><h3 style="margin:0;font-size:16px">دمج مع اسم آخر</h3>
      <p class="muted" style="margin:0;font-size:13px">اختر الاسم الذي يبقى؛ يُضمّ إليه «${esc(x.name)}» برصيده ويُحذف.</p>
      <input class="input" id="tsn-mq" type="search" placeholder="ابحث عن الاسم الذي تدمج معه" autocomplete="off">
      <div class="rows" id="tsn-mrows" style="max-height:260px;overflow:auto"></div>
      <div id="tsn-hint" class="muted" style="font-size:13px;line-height:1.7"></div>
      <button class="btn btn-primary" type="button" id="tsn-mgo" disabled>${I('merge', 'sm')}<span>دمج</span></button></div>
    <div class="form mt">
      ${x.bound ? `<button class="btn btn-soft" type="button" id="tsn-rel">فكّ ربط الجوال (لمن غيّر جواله)</button>` : ''}
      <div class="toggles"><label><input type="checkbox" id="tsn-delt">اخصم إجماليه (${fmtNum(x.all)}) من العدّاد العام أيضاً</label></div>
      <button class="btn btn-soft" type="button" id="tsn-mv">🔀 نقل أو نسخ إلى مسجد آخر</button>
      <button class="btn btn-danger" type="button" id="tsn-del">${I('trash', 'sm')}حذف الاسم وأرصدته</button></div>`, { wide: false });
  const done = (msg) => { toast(msg); closeSheet(); tsLoad(); };
  const adj = $('#tsn-adj', sh);
  adj.onsubmit = (e) => e.preventDefault();
  $$('[data-sign]', adj).forEach((b) => {
    b.onclick = async () => {
      const n = tsNum(adj.n.value);
      const fd = new FormData(adj);
      if (!n) return toast('اكتب عدداً أكبر من صفر', true);
      if (!fd.has('w') && !fd.has('a') && !fd.has('t')) return toast('اختر أين يُضاف (الأسبوع أو الإجمالي أو العدّاد العام)', true);
      const sign = Number(b.dataset.sign);
      if (sign < 0 && !(await confirmBox(`خصم <b>${fmtNum(n)}</b> من «${esc(x.name)}»؟`, { ok: 'خصم', danger: true }))) return;
      b.disabled = true;
      try {
        await rpc('admin_tasbih_adjust', { p_name: x.name, p_delta: sign * n, p_week: fd.has('w'), p_all: fd.has('a'), p_total: fd.has('t'), p_mosque: TS.mosque });
        done(sign > 0 ? `أُضيف ${fmtNum(n)} ✓` : `خُصم ${fmtNum(n)} ✓`);
      } catch (err) { b.disabled = false; toast(errMsg(err), true); }
    };
  });
  // الدمج: اختيار الاسم الباقي من قائمة، وبيان حال الاسمين وأيّهما أولى بالبقاء
  const mq = $('#tsn-mq', sh), mrows = $('#tsn-mrows', sh), mhint = $('#tsn-hint', sh), mgo = $('#tsn-mgo', sh);
  let pick = null;
  const stat = (n) => `رصيده <b>${fmtNum(n.all)}</b>، ${n.bound ? 'مربوط بجوال' : 'غير مربوط'}، ${n.last ? `آخر تسبيح ${timeAgo(n.last)}` : 'لم يسبّح بعد'}`;
  const better = (t) => {
    const lt = t.last ? Date.parse(t.last) : 0, lx = x.last ? Date.parse(x.last) : 0;
    return (t.bound && !x.bound) || (!!t.bound === !!x.bound && (t.all > x.all || (t.all === x.all && lt >= lx)));
  };
  const drawPick = () => {
    const words = normalize(mq.value).split(' ').filter(Boolean);
    const list = TS.d.names.filter((n) => n.name !== x.name && (!words.length || words.every((w) => normalize(n.name).includes(w))))
      .sort((a, b) => (words.length ? 0 : b.all - a.all)).slice(0, 8);
    mrows.innerHTML = list.length ? list.map((n) => `<div class="row" data-mn="${esc(n.name)}" role="button" tabindex="0" style="cursor:pointer${pick === n.name ? ';background:var(--brand-soft)' : ''}">
        <div style="min-width:0"><div class="nm">${pick === n.name ? '✅ ' : ''}${esc(n.name)}</div><div class="sub"><span>${fmtNum(n.all)}</span><span>${n.bound ? 'مربوط' : 'غير مربوط'}</span><span>${n.last ? timeAgo(n.last) : 'لم يسبّح'}</span></div></div></div>`).join('')
      : '<div class="muted" style="padding:8px">لا اسم يطابق.</div>';
  };
  const drawHint = () => {
    const t = pick && TS.d.names.find((n) => n.name === pick);
    mgo.disabled = !t;
    mgo.querySelector('span').textContent = t ? `دمج «${x.name}» في «${t.name}»` : 'دمج';
    mhint.innerHTML = t ? `<div>«${esc(t.name)}»: ${stat(t)}.</div><div>«${esc(x.name)}»: ${stat(x)}.</div>`
      + (better(t) ? `<div style="color:var(--brand)">✅ مناسب: «${esc(t.name)}» هو الأكبر رصيداً أو المربوط أو الأحدث نشاطاً، فيبقى.</div>`
        : `<div style="color:var(--danger,#b3261e)">⚠️ «${esc(x.name)}» هو الأكبر أو الأحدث نشاطاً. الأفضل أن تفتح بطاقة «${esc(t.name)}» وتدمجه فيه، فيبقى الاسم الذي يعمل الآن.</div>`) : '';
  };
  const choose = (n) => { pick = n; drawPick(); drawHint(); };
  mq.addEventListener('input', drawPick);
  mrows.addEventListener('click', (e) => { const r = e.target.closest('[data-mn]'); if (r) choose(r.dataset.mn); });
  mrows.addEventListener('keydown', (e) => { const r = e.target.closest('[data-mn]'); if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); choose(r.dataset.mn); } });
  drawPick();
  mgo.onclick = async () => {
    if (!pick) return;
    if (!(await confirmBox(`دمج «${esc(x.name)}» في «${esc(pick)}»؟ تُجمع الأسابيع والإجمالي ويُحذف «${esc(x.name)}» ويتبع جوال صاحبه «${esc(pick)}».`, { ok: 'دمج', danger: true }))) return;
    mgo.disabled = true;
    try {
      const r = await rpc('admin_tasbih_rename', { p_old: x.name, p_new: pick, p_mosque: TS.mosque });
      done(`ضُمّ إلى «${r.name}» ✓`);
    } catch (err) { mgo.disabled = false; toast(errMsg(err), true); }
  };
  $('#tsn-ren', sh).onsubmit = async (e) => {
    e.preventDefault();
    const nn = e.target.nm.value.trim();
    if (!nn || nn === x.name) return closeSheet();
    if (TS.d.names.some((n) => n.name === nn)) return toast('الاسم موجود. للضمّ استعمل «دمج مع اسم آخر» أدناه', true);
    try {
      const r = await rpc('admin_tasbih_rename', { p_old: x.name, p_new: nn, p_mosque: TS.mosque });
      done(`صار الاسم «${r.name}» ✓`);
    } catch (err) { toast(errMsg(err), true); }
  };
  const rel = $('#tsn-rel', sh);
  if (rel) rel.onclick = async () => {
    if (!(await confirmBox(`فكّ ربط «${esc(x.name)}» بجواله؟ أول جوال يكتب هذا الاسم بعدها يأخذه برصيده.`, { ok: 'فكّ الربط' }))) return;
    try { await rpc('admin_tasbih_release', { p_name: x.name, p_mosque: TS.mosque }); done('فُكّ الربط ✓'); } catch (err) { toast(errMsg(err), true); }
  };
  $('#tsn-mv', sh).onclick = () => tsTransferSheet([x.name]);
  $('#tsn-del', sh).onclick = async () => {
    const fromTotal = $('#tsn-delt', sh).checked;
    if (!(await confirmBox(`حذف «${esc(x.name)}» وكل أرصدته نهائياً؟${fromTotal ? ` ويُخصم ${fmtNum(x.all)} من العدّاد العام.` : ' العدّاد العام لا يتغير.'} إن بقي صاحبه يستخدم المسبحة يعود اسمه من الصفر.`, { ok: 'حذف نهائي', danger: true }))) return;
    try { await rpc('admin_tasbih_delete', { p_name: x.name, p_from_total: fromTotal, p_mosque: TS.mosque }); done('حُذف ✓'); } catch (err) { toast(errMsg(err), true); }
  };
}

async function tsImport(f) {
  let j;
  try { j = JSON.parse(await f.text()); } catch { return toast('الملف ليس JSON صالحاً', true); }
  const data = {};
  for (const k of TS_FB_KEYS) if (j && typeof j === 'object' && j[k] !== undefined) data[k] = j[k];
  if (!Object.keys(data).length) return toast('لم أجد بيانات المسبحة في الملف. صدّر من جذر القاعدة (Export JSON)', true);
  if (!(await confirmBox(`استيراد «${esc(f.name)}»؟ يُضاف ما زاد في Firebase ولم تأخذه المزامنة بعد فقط.`, { ok: 'استيراد' }))) return;
  toast('جارٍ الاستيراد…');
  try {
    const r = await rpc('admin_tasbih_import', { p_data: data });
    TS.imp = { file: f.name, r };
    toast('تم الاستيراد ✓');
    tsLoad();
  } catch (err) { toast(errMsg(err), true); }
}

/** قائمة التكريم نصاً للنسخ: الأوائل في كل مسجد باسمه ومجموعه (أو هذا المسجد وحده)، للأسبوع المعروض أو الإجمالي */
async function tsAwardText(o) {
  const d = TS.d;
  const ms = o.scope === 'all' ? (d.mosques || []) : [{ id: d.mosque, name: (d.mosques || []).find((m) => m.id === d.mosque)?.name || '' }];
  const wkLabel = `الأسبوع ${d.week.num}`;
  const out = [`${o.title}${o.kind === 'week' ? ` — ${wkLabel}` : ' — الإجمالي'}`, ''];
  let sum = 0;
  for (const m of ms) {
    const dd = m.id === d.mosque ? d : await rpc('admin_tasbih_overview', { p_week: TS.week, p_mosque: m.id });
    const f = o.kind === 'week' ? 'week' : 'all';
    const rows = dd.names.filter((x) => x[f] > 0).sort((a, b) => b[f] - a[f] || (a.name < b.name ? -1 : 1)).slice(0, o.n);
    if (!rows.length) continue;
    const tot = dd.names.reduce((a, x) => a + x[f], 0);
    sum += tot;
    if (o.scope === 'all') out.push(`🕌 ${m.name} — المجموع ${fmtNum(tot)}`);
    out.push(`🏆 المتصدّر: ${rows[0].name} — ${fmtNum(rows[0][f])}`, '');
    rows.forEach((x, i) => out.push(`${i + 1}. ${x.name}: ${fmtNum(x[f])}`));
    out.push('');
  }
  if (o.scope === 'all') out.push(`✨ مجموع المساجد: ${fmtNum(sum)}`, `📿 العدّاد العام: ${fmtNum(d.total)}`);
  return out.join('\n').trim();
}

function tsAwardSheet() {
  const sh = openSheet('🏆 قائمة التكريم', `<form class="form" id="tsa">
    <label class="field"><span>العنوان</span><input class="input" name="title" value="ركب المصلين على الحبيب ﷺ" maxlength="80"></label>
    <label class="field"><span>عدد الأوائل</span><input class="input" name="n" inputmode="numeric" dir="ltr" value="10"></label>
    <div class="toggles"><label><input type="radio" name="kind" value="week" checked>الأسبوع المعروض</label><label><input type="radio" name="kind" value="all">الإجمالي</label></div>
    <div class="toggles"><label><input type="radio" name="scope" value="all" checked>كل المساجد (كل مسجد باسمه ومجموعه)</label><label><input type="radio" name="scope" value="one">هذا المسجد وحده</label></div>
    <button class="btn btn-primary">${I('copy', 'sm')}تجهيز ونسخ</button>
    <textarea class="input" id="tsa-out" rows="12" readonly style="display:none;margin-top:10px"></textarea></form>`, { wide: false });
  $('#tsa', sh).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target, fd = new FormData(f);
    const n = Math.min(100, tsNum(fd.get('n')) || 10);
    const btn = f.querySelector('button.btn-primary');
    btn.disabled = true;
    try {
      const text = await tsAwardText({ title: String(fd.get('title')).trim() || 'ركب المصلين على الحبيب ﷺ', n, kind: fd.get('kind'), scope: fd.get('scope') });
      const ta = $('#tsa-out', sh);
      ta.value = text; ta.style.display = 'block';
      try { await navigator.clipboard.writeText(text); toast('نُسخت القائمة ✓'); } catch { ta.select(); toast('حدّد النص وانسخه'); }
    } catch (err) { toast(errMsg(err), true); } finally { btn.disabled = false; }
  };
}

/** إضافة جماعية: كل سطر «اسم: عدد» يُضاف للأسبوع الحالي والإجمالي والعدّاد العام في المسجد المعروض */
function tsBulkSheet() {
  const sh = openSheet('📥 إضافة جماعية', `<form class="form" id="tsb">
    <p class="muted" style="margin:0;font-size:13px">سطر لكل اسم: <bdi>اسم: عدد</bdi> أو <bdi>اسم، عدد</bdi>. يُضاف العدد للأسبوع الحالي والإجمالي والعدّاد العام في هذا المسجد؛ للأسماء المسجّلة فقط، وما لم يُوجد يُعرض لك بعد الانتهاء.</p>
    <textarea class="input" name="t" rows="9" placeholder="بشرى الياسين: 75100&#10;صفية الحلبية، 33996" required></textarea>
    <button class="btn btn-primary">إضافة للجميع</button></form>`, { wide: false });
  $('#tsb', sh).onsubmit = async (e) => {
    e.preventDefault();
    const agg = new Map();
    let bad = 0;
    toLatinDigits(e.target.t.value).split('\n').forEach((l) => {
      l = l.trim(); if (!l) return;
      const m = l.match(/^(.+?)[\s:,،-]+([\d,]+)\s*$/);
      const nm = m && m[1].trim().replace(/\s+/g, ' ');
      const v = m ? Number(m[2].replace(/,/g, '')) : 0;
      if (!nm || !(v > 0)) { bad++; return; }
      agg.set(nm, (agg.get(nm) || 0) + v);
    });
    if (!agg.size) return toast('لا أسطر صالحة', true);
    if (!(await confirmBox(`إضافة لـ <b>${fmtNum(agg.size)}</b> اسم${bad ? ` (و${fmtNum(bad)} سطر يُتجاهل)` : ''}؟`, { ok: 'إضافة' }))) return;
    const btn = e.target.querySelector('button.btn-primary');
    btn.disabled = true;
    let ok = 0;
    const missing = [];
    const left = new Map(agg);
    try {
      for (const [name, n] of agg) {
        try {
          await rpc('admin_tasbih_adjust', { p_name: name, p_delta: n, p_week: true, p_all: true, p_total: true, p_mosque: TS.mosque });
          ok++;
        } catch (err) {
          if (/غير موجود/.test(errMsg(err))) missing.push(name); else throw err;
        }
        left.delete(name);
      }
      toast(`أُضيف لـ ${fmtNum(ok)} اسم ✓${missing.length ? ` — غير مسجّلة: ${missing.join('، ')}` : ''}`, !!missing.length);
      closeSheet(); tsLoad();
    } catch (err) {
      // يبقى في الخانة ما لم يُضف وحده، فلا تُضاعف الإعادةُ رصيدَ من أُضيف
      e.target.t.value = [...left].map(([k, v]) => `${k}: ${v}`).join('\n');
      toast(`توقف بعد ${fmtNum(ok)} اسم: ${errMsg(err)}. بقي في الخانة ما لم يُضف`, true); btn.disabled = false; tsLoad();
    }
  };
}

function tsCsv() {
  const d = TS.d;
  saveCsv(`tasbih-${d.mosque || 'awf'}-${d.week.start}.csv`, [['الاسم', `الأسبوع ${d.week.start}`, 'منه يدوي', 'الإجمالي', 'منه يدوي', 'آخر تسبيح', 'مربوط بجوال'],
    ...[...d.names].sort((a, b) => b.week - a.week || b.all - a.all)
      .map((x) => [x.name, x.week, x.week_manual, x.all, x.all_manual, x.last ? new Date(x.last).toLocaleString('sv-SE', { timeZone: 'Asia/Damascus' }).slice(0, 16) : '', x.bound ? 'نعم' : 'لا'])]);
}

/** للنسخة الكاملة من الإدارة: مخطط tasbih لا يعرضه PostgREST فتأتي بياناته من دالة، وفي ملف مستقل */
async function backup() {
  let d;
  try { d = await rpc('admin_tasbih_export'); } catch (e) { if (tsMissing(e)) return null; throw e; }
  return d && { file: 'tasbih.json', data: d, meta: { names: d.names.length, weeks: d.weeks.length, counter: d.counter },
    what: 'بيانات مسبحة جامع عبد الرحمن بن عوف (الأسماء، الأسابيع، الإجماليات، العدّاد العام، الحدود).',
    restore: 'المسبحة: من tasbih.json إلى جداول المخطط tasbih بالترتيب names، ثم weeks وtotals وrenamed وsimilar_ok وfb_base، ثم counter وsettings.' };
}
return { view: viewTasbih, backup };
}
