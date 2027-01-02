// دليل حماة — الواجهة العامة
import {
  rpc, esc, formatPhone, isMobile, telHref, waHref, fmtNum, store, bigGet, bigSet,
  distance, fmtDistance, mapHref, normalizePhone, safeUrl, normalize, toLatinDigits,
} from './core.js';
import { SearchIndex, highlight, stem } from './search.js';
import { loadPrograms } from './programs.js';
import { tradeOf } from './trade.js?v=4';
import { SPECS, DOCTOR_CAT, DENTIST_CAT, specOf, specsOf, specCounts, specQuery } from './specialty.js?v=2';

const ICONS = '/assets/img/icons.svg';
const I = (name, cls = '') => `<svg class="ico ${cls}" aria-hidden="true"><use href="${ICONS}#${name}"/></svg>`;
const $ = (s, r = document) => r.querySelector(s);

const CACHE_KEY = 'dh:data:v1';
const FULL_SYNC_EVERY = 7 * 24 * 3600 * 1000;
const PAGE = 36;
/** أقل عدد تواصلات (اتصال + واتساب) لدخول «الأكثر تواصلاً»: بعتبة صغيرة تظهر أولاً أنشطة قليلة الإحصاء فيبدو القسم انحيازاً */
const POPULAR_MIN = 10;
/** رسالة واتساب التي يبدأ بها الزائر محادثته مع النشاط (v1.13.0).
 *  النشاط غير الموثّق (it.v): رسالة توثيق (السلام، رابط الدليل، الاسم والتصنيف والعنوان والموقع، «هل أنتم موافقون على النشر؟»)
 *  ورابطها /?l=ID&w=1#p=الرقم يفتح البطاقة وتحتها خيارات صاحب الرقم (v1.15.8): موافق وتوثيق، تعديل وإضافة الموقع،
 *  الرقم خطأ، البطاقة غير صحيحة. نص الرسالة منسّق لواتساب (*عريض*) مع تعريف بالدليل (v1.15.9). كل خيار إشارة إلى الإدارة فتقرّر؛ لا يتغير شيء من الرابط مباشرة.
 *  الرابط لا يعرف من فتحه (المرسل يراه أيضاً)، فبعد كل خيار يفتح واتساب إلى الإدارة برسالة جاهزة من رقم صاحب النشاط (v1.14.0):
 *  وصولها من الرقم نفسه هو الإثبات، ورابطها /admin/#sig يعلّم البلاغ «مؤكَّداً». والجهاز الذي أُرسلت منه رسالة التوثيق (dh:wasent)
 *  يُعدّ جهاز المرسل: تُخفى عنه الخيارات، وإن أصرّ تُعلَّم طلباته «من جهاز المرسل» (p_sender) ولا تُخفي رقماً.
 *  الرقم في ما بعد # لا في الاستعلام: Caddy يخدم الصفحة الثابتة عند ?l=ID&w=1 فقط (معاينة الرابط)، ولا يصل # إلى الخادم.
 *  النشاط الموثّق: رسالة قصيرة وودّية يكمل الزائر كتابتها، وسطر أخير لمن وصلته بالخطأ (الرابط نفسه). */
/** العنوان لا يكرر اسم الحي (طلب مجيد 26/12): حيث يُعرض وحده (مشاركة، واتساب، صورة) يُسبق بالحي */
const fullAd = (it) => (!it.d ? (it.a ? `حماة، ${it.a}` : '') : it.a && !it.d.includes(it.a) ? `${it.a}، ${it.d}` : it.d);

const waMsg = (it, ph = '') => {
  const link = `${location.origin}/?l=${it.i}&w=1${ph ? `#p=${ph}` : ''}`;
  if (it.v) return `السلام عليكم، وجدت «${it.n}» في دليل حماة 🌿\n\n(وصلتكم بالخطأ؟ احذفوا رقمكم من هنا: ${link})\n`;
  const cat = state.catById.get(it.c);
  const map = mapHref(it);
  // كل أرقام النشاط ومعها رقم الواتساب المنفصل إن وُجد، كل رقم في سطر ليبقى قابلاً للضغط
  const nums = [...new Set([...(it.p || []), it.w].filter(Boolean))].map((p) => `📞 ${p}\n`).join('');
  const k = Math.floor(state.items.length / 1000);
  // رابط البطاقة أول رابط في الرسالة: واتساب يعرض معاينة أول رابط (الصفحة الثابتة باسم النشاط وصورة الدليل)
  return `السلام عليكم ورحمة الله وبركاته 🌿\n\n`
    + `حصلت على رقمكم من البرنامج الخدمي *دليل حماة «بين يديك»* 📒 باسم:\n*«${it.n}»*\n`
    + `${cat ? `📂 ${cat.n}\n` : ''}${nums}${fullAd(it) ? `📍 ${fullAd(it)}\n` : ''}${map ? `🗺 ${map}\n` : ''}`
    + `\n👇 *للتثبيت أو التعديل أو الحذف ادخلوا الرابط:*\n${link}\n\n`
    + `*دليل حماة «بين يديك»* دليل خدمي لحماة ونواحيها${k ? ` فيه أكثر من ${fmtNum(k)} ألف نشاط` : ''}: لتسهيل البحث والاتصال بلمسة واحدة.\n`
    + `${location.origin}\n\nنشكر لكم حسن تعاونكم، ونتمنى لكم دوام التوفيق وسعة الرزق 🌹🤍`;
};

/** العدد مع معدوده: «نتيجة واحدة»، «نتيجتان»، «5 نتائج»، «12 نتيجة»، «102 نتيجة». forms = [مفرد، مثنى، جمع، تمييز 11–99، بعد المئة] */
const counted = (n, [one, two, few, many, one100]) => {
  if (n === 1) return one;
  if (n === 2) return two;
  const r = n % 100;
  return `${fmtNum(n)} ${r >= 3 && r <= 10 ? few : r > 10 ? many : one100}`;
};
const nResults = (n) => counted(n, ['نتيجة واحدة', 'نتيجتان', 'نتائج', 'نتيجة', 'نتيجة']);
const nItems = (n) => counted(n, ['نشاط واحد', 'نشاطان', 'أنشطة', 'نشاطاً', 'نشاط']);

// sessionStorage قد يُمنع (تصفح خاص أو إعدادات المتصفح): لا يُعطّل نموذج الإبلاغ ولا تسجيل عامل الخدمة
const ssGet = (k) => { try { return sessionStorage.getItem(k); } catch { return null; } };
const ssSet = (k, v) => { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* ignore */ } };
// أزرار الرئيسية السريعة: [رقم التصنيف، النص].
// بالرقم لا بالاسم: إعادة تسمية التصنيف من الإدارة لا تُخفي الزر (اختفى «موبايلات» هكذا).
const QUICK = [
  [4, 'صيدليات'], [2, 'أطباء'], [1, 'مشافي'], [3, 'أسنان'],
  [5, 'مخابر'], [7, 'مطاعم مع خدمة'], [114, 'مطاعم سفري'], [10, 'سوبرماركت'], [9, 'أفران وحلويات'],
  [15, 'موبايلات واكسسوارات'], [21, 'حلاقة وتجميل'], [22, 'صيانة سيارات'], [39, 'معاهد'],
  [95, 'بطاريات كسر وخردة'], [28, 'دليفري'],
];
// «الأقرب إليك» للحالات الطارئة (v1.26.0، طلب مجيد 15/12): زر لكل حاجة في الرئيسية وفي «القريب»، الرابط /?v=near&e=المفتاح.
// يعمل دون إنترنت بعد أول فتح: البيانات محفوظة في الجوال وGPS لا يحتاج شبكة. النشاط يدخل إن كان تصنيفه في cats،
// أو طابق اسمه re (في التصنيفات reCats إن وُجدت): المخابز مختلطة بالحلويات، ومحطات الوقود والغاز بعضها في تصنيفات أخرى.
const NEAR_KINDS = [
  { k: 'mosque', ic: '🕌', n: 'جامع', cats: [40], only: /^(?:ال)?(?:جامع|مسجد|مقام|مصلى|زاوية|ضريح)(?:\s|$)/ },   // الجوامع وحدها، بلا المعاهد الشرعية التي في التصنيف نفسه (قرار مجيد 26/12)
  { k: 'pharmacy', ic: '💊', n: 'صيدلية', cats: [4], tag: 'موقع-مؤكد', loc: true },   // الصيدليات الواردة في لوائح المناوبة وموقعها مؤكَّد بمعلم عنوانها (قرار مجيد 16/12): وسم «موقع-مؤكد» يضعه Claude من الإدارة
  { k: 'hospital', ic: '🏥', n: 'مشفى', cats: [1] },
  { k: 'lab', ic: '🧪', n: 'مختبر', cats: [5] },
  { k: 'doctor', ic: '🩺', n: 'طبيب', cats: [2, 102] },
  { k: 'dentist', ic: '🦷', n: 'طبيب أسنان', cats: [3] },
  { k: 'fuel', ic: '⛽', n: 'كازية', cats: [24], re: /كازي[ةه]|محط[ةه]\s+(?:لل)?(?:وقود|محروقات|بنزين|مازوت)/ },
  { k: 'gas', ic: '🔥', n: 'معتمد غاز', cats: [111], re: /(?:معتمد|مركز|موزع|توزيع|وكيل)\s+(?:ال)?غاز(?:\s|$)|غاز\s+منزلي|جر[ةه]\s+غاز|اسطوانات?\s+غاز/ },
  { k: 'bread', ic: '🍞', n: 'فرن خبز', cats: [], re: /(?:^|[\s(\-—–،,])(?:ال)?(?:فرن|افران|أفران|مخبز|مخابز|خبز)(?=$|[\s)\-—–،,])/, reCats: [9, 7, 114, 10, 20] },
];
// وسوم وظيفية للإدارة لا تُعرض للزائر (ومثلها في search.js وneighbors.js)
const FN_TAG = /^(?:موقع|لائحة|قائمة|بلا)-|^(?:مثبت|مكرر)$/;
// موقع مقدَّر من معلم في العنوان (وسم موقع-تقريبي): تُذكر كلمة «تقريباً» بجانب المسافة
const distText = (it, d) => fmtDistance(d) + ((it.t || []).includes('موقع-تقريبي') ? ' تقريباً' : '');
const nearKind = (k) => NEAR_KINDS.find((x) => x.k === k) || null;
const NEAR_NOT = { bread: /دونات|donut|مخبز\s+حلويات/i };   // مخابز الحلويات ليست أفران خبز
const nearHas = (nk, it) => (!nk.tag || (it.t || []).includes(nk.tag)) && (!nk.loc || !!it.y) && (!nk.only || nk.only.test(it.n)) && (nk.cats.includes(it.c) || !!(nk.re && (!nk.reCats || nk.reCats.includes(it.c)) && nk.re.test(it.n))) && !(NEAR_NOT[nk.k] && NEAR_NOT[nk.k].test(it.n));
const REPORT_KINDS = [
  ['wrong_number', 'رقم خاطئ'], ['wrong_info', 'معلومات ناقصة أو خاطئة'], ['closed', 'مغلق نهائياً'],
  ['removal', 'طلب حذف'], ['abuse', 'إزعاج أو احتيال'], ['other', 'أخرى'],
];

const state = {
  items: [], byId: new Map(), cats: [], catById: new Map(), areas: [], settings: {}, counts: new Map(), areaCounts: new Map(),
  // نواحي حماة: counts/areaCounts للمدينة وحدها، وruralCounts/ruralAreaCounts للريف، وall* للاثنين معاً
  city: [], rural: [], hasRural: false, ruralNames: new Set(), ruralCounts: new Map(), ruralAreaCounts: new Map(), allCounts: new Map(), allAreaCounts: new Map(),
  index: new SearchIndex(), favs: new Set(store.get('dh:favs', [])), recs: new Set(store.get('dh:recs', [])), recent: store.get('dh:recent', []),
  geo: store.get('dh:geo', null), list: [], terms: [], shown: 0, viewKey: '', loaded: false, fresh: false,   // fresh: انتهت أول مزامنة (نجحت أو فشلت)
  installEvt: null, viewed: new Set(), lastLogged: '', indexReady: false, dataGen: 0,
};

// البرامج التي لها أزرار هنا (programs.js، docs/PROGRAMS.md): كل برنامج في مجلده، ولا يعرف منها هذا الملف اسماً ولا رابطاً.
// دوالها: actions(it, cat) بدل «اتصال» و«واتساب»، line(it) تحت البطاقة، detail(it, cat) داخلها، sheets() نوافذ #…، data() بعد وصول البيانات
const P = loadPrograms('site', {
  I, settings: () => state.settings, items: () => state.items, item: (id) => state.byId.get(id), geo: () => state.geo || null,
  hasApp: (it) => !!appLabel(it), trade: (it) => trade(it), showSheet: (...a) => showSheet(...a), closeSheet: () => closeSheet(),
}, () => { P.hook('data'); progHome(); if (state.loaded) { state.viewKey = ''; sync(); refreshItem(); } });
// أزرار البرامج تحت البحث مباشرة
function progHome() { const n = document.getElementById('prog-home'); if (n) { n.innerHTML = P.hook('home').join(''); fitHome(); } }
/** كل زر برنامج سطر واحد بأكبر خط يتسع له */
function fitHome() {
  const range = document.createRange();
  document.querySelectorAll('#prog-home a.btn').forEach((a) => {
    for (let size = 17; size >= 10; size -= 0.5) {
      a.style.setProperty('font-size', `${size}px`, 'important');
      range.selectNodeContents(a);
      if (range.getBoundingClientRect().width <= a.clientWidth - 8) break;
    }
  });
}
addEventListener('resize', fitHome);
if (document.fonts) document.fonts.ready.then(fitHome);
const progSheet = (v) => Object.assign({}, ...P.hook('sheets'))[v];

// المدير المسجّل دخوله (من هذا المتصفح) يرى أزرار تعديل سريعة تفتح لوحة الإدارة مباشرة؛ الزائر العادي لا يرى شيئاً
const hasAdminSession = () => { const s = store.get('dh:admin-session'); return !!(s && s.refresh_token); };
// معاينة «كما يراه الزائر»: ?preview=visitor تُخفي كل أدوات الإدارة طوال جلسة التبويب (بلا زر عودة؛ فتح تطبيق الإدارة يلغيها)
const previewOn = () => {
  const q = /[?&]preview=visitor/.test(location.search);
  try { if (q) sessionStorage.setItem('dh:preview', '1'); return sessionStorage.getItem('dh:preview') === '1'; } catch { return q; }
};
const adminOn = () => hasAdminSession() && !previewOn();

// ─────────────── البيانات والمزامنة ───────────────

function applyData(data) {
  state.cats = data.cats.map((c) => ({ ...c, ic: esc(c.ic || '📍') }));
  state.catById = new Map(state.cats.map((c) => [c.i, c]));
  state.areas = data.areas;
  state.settings = data.settings || {};
  state.items = data.items;
  state.byId = new Map(data.items.map((it) => [it.i, it]));
  P.hook('data');
  progHome();
  state.ruralNames = new Set(state.areas.filter((a) => a.r).map((a) => a.n));
  state.counts = new Map();
  state.areaCounts = new Map();
  state.ruralCounts = new Map();
  state.ruralAreaCounts = new Map();
  state.allCounts = new Map();
  state.allAreaCounts = new Map();
  state.city = [];
  state.rural = [];
  const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  for (const it of state.items) {
    const r = !!(it.a && state.ruralNames.has(it.a));
    (r ? state.rural : state.city).push(it);
    bump(r ? state.ruralCounts : state.counts, it.c);
    bump(state.allCounts, it.c);
    if (it.a) { bump(r ? state.ruralAreaCounts : state.areaCounts, it.a); bump(state.allAreaCounts, it.a); }
  }
  state.hasRural = state.rural.length > 0;
  const p = params();
  const keepView = state.loaded && window.scrollY > 300 && (p.q || p.c || p.a || p.v);
  const listView = needsIndex(p);
  state.loaded = true;
  renderChrome();
  // الرئيسية والتصنيفات والمفضلة لا تحتاج فهرس البحث فتُرسم فوراً؛ قوائم البحث تنتظر اكتمال الفهرسة (تجري على دفعات)
  if (!listView) { if (!keepView) state.viewKey = ''; sync(); }
  else if (!state.indexReady) { state.viewKey = ''; sync(); }
  const gen = ++state.dataGen;
  resumeView();
  state.index.setDataChunked(state.items, state.cats, state.areas).then((ok) => {
    if (!ok || gen !== state.dataGen) return;
    const first = !state.indexReady;
    state.indexReady = true;
    if (needsIndex(params()) && (first || !keepView)) { state.viewKey = ''; sync(); }
    resumeView();
  });
}

// العودة من أيقونة البرنامج وهو مفتوح (resume.js): القائمة نفسها وبطول ما كان ظاهراً منها وعند موضعها
window.dhView = () => (window.dhResume ? null : { n: state.shown });
function resumeView() {
  const r = window.dhResume; if (!r || !state.loaded || (needsIndex(params()) && !state.indexReady)) return;
  window.dhResume = null;
  while (state.shown < Math.min((r.v && r.v.n) || 0, state.list.length) && $('#list')) appendPage();
  window.scrollTo({ top: r.y || 0, behavior: 'instant' });
}

// الشاشات التي تبحث في الفهرس: بحث، تصنيف، حي، نواحي حماة، الأقرب
function needsIndex(p) { return !!(p.q || p.c || p.a || p.v === 'near' || p.v === 'rural'); }

function strip(data) {
  return { ...data, items: data.items.map(({ i, n, c, p, w, nw, a, d, m, g, y, x, s, e, t, f, v, k, r }) => ({ i, n, c, p, w, nw, a, d, m, g, y, x, s, e, t, f, v, k, r })) };
}

/** المزامنة الكاملة: ملف جاهز يولّده الخادم كل 10 دقائق (ETag فيصل 304 لمن عنده نسخة ولا تُشغَّل القاعدة)، وإلا الدالة مباشرة */
async function fullSync() {
  try {
    const r = await fetch('/data/sync.json', { cache: 'no-cache' });
    if (r.ok) {
      const j = await r.json();
      if (j && j.full && Array.isArray(j.items) && j.items.length > 100 && Array.isArray(j.cats) && j.now) return j;
    }
  } catch { /* الملف غير موجود بعد أو غير صالح: نرجع إلى الدالة */ }
  return rpc('sync', {});
}

/** ما تغيّر منذ نسخة معروفة (مع خمس دقائق احتياط)، ودمجه فيها */
const syncSince = async (base) => rpc('sync', { since: new Date(new Date(base.now).getTime() - 5 * 60000).toISOString() });
function merge(base, res) {
  if (res.full) return strip({ ...res, fullAt: Date.now() });
  const map = new Map(base.items.map((it) => [it.i, it]));
  for (const it of res.items) map.set(it.i, it);
  for (const id of res.removed) map.delete(id);
  return strip({ ...res, items: [...map.values()].sort((a, b) => a.i - b.i), fullAt: base.fullAt });
}

async function loadData() {
  let cached = await bigGet(CACHE_KEY);
  if (!cached) {
    // ترحيل مرة واحدة من النسخة القديمة في localStorage (وتحرير مساحتها)
    cached = store.get(CACHE_KEY);
    if (cached && cached.items) { await bigSet(CACHE_KEY, cached); store.del(CACHE_KEY); }
  }
  const stale = !cached || !cached.fullAt || Date.now() - cached.fullAt > FULL_SYNC_EVERY;
  const net = stale ? fullSync() : syncSince(cached);   // يبدأ الجلب فوراً، وملفات البرامج معه لا قبله
  net.catch(() => {});
  await P.ready;   // أزرار البرامج تُرسم مع البطاقات من أول مرة
  if (cached && cached.items) applyData(cached);
  try {
    const res = await net;
    if (!res.full && !res.items.length && !res.removed.length && JSON.stringify(res.cats) === JSON.stringify(cached.cats)
      && JSON.stringify(res.areas) === JSON.stringify(cached.areas)
      && JSON.stringify(res.settings) === JSON.stringify(cached.settings)) {
      bigSet(CACHE_KEY, { ...strip(cached), now: res.now });
      return;
    }
    const save = (d) => { bigSet(CACHE_KEY, d); applyData(d); return d; };
    const clean = save(merge(cached, res));
    // رابط بطاقة نُشرت بعد آخر توليد للملف الجاهز (حتى 10 دقائق): يُجلب الفرق وحده قبل القول «غير موجود»
    const l = params().l;
    if (stale && l && !state.byId.has(l)) {
      const d = await syncSince(clean).catch(() => null);
      if (d && (d.full || d.items.some((it) => it.i === l))) save(merge(clean, d));
    }
  } catch (err) {
    console.warn('sync failed', err);
    if (cached) {
      // النسخة المحفوظة معروضة: نخبر الزائر أنها قد لا تكون الأحدث بدل أن يظنها حديثة
      toast(navigator.onLine === false ? 'أنت دون اتصال: تُعرض نسخة محفوظة من الدليل' : 'تعذّر تحديث الدليل الآن، تُعرض نسخة محفوظة', 4500);
    } else {
      $('#view').innerHTML = `<div class="empty"><div class="big">📡</div><h3>تعذّر الاتصال</h3><p>تحقق من اتصالك بالإنترنت ثم حاول مجدداً.</p><div class="row"><button class="btn btn-primary" type="button" data-act="reload">${I('refresh', 'sm')}إعادة المحاولة</button></div></div>`;
    }
  } finally {
    await cardsMoved().catch(() => {});
    state.fresh = true;
    refreshItem();
  }
}

/** بعد ترقيم البطاقات (0050): ما حُفظ على هذا الجهاز بالأرقام القديمة يُنقل مرة واحدة، والرابط القديم يفتح بطاقته برقمها الجديد */
const REV_KEY = 'dh:card-rev';
const SEQ_KEY = 'dh:card-seq';   // آخر تبديل رقم مفرد طُبّق هنا (settings.card_moves، 0054)
async function cardsMoved() {
  const rev = state.settings.card_rev;
  if (!rev) return;
  const { l } = params();
  const it = l && state.byId.get(l);
  const ph = (/^#p=(\d+)/.exec(location.hash) || [])[1];
  const lost = l && (!it || (ph && !(it.p || []).includes(ph)));   // رقم الرابط لبطاقة أخرى الآن: رقم الهاتف فيه يكشف ذلك
  const fix = store.get(REV_KEY) !== rev;
  const mv = state.settings.card_moves || { seq: 0, m: [] };
  const news = fix ? [] : mv.m.filter(([n]) => n > (store.get(SEQ_KEY) || 0));
  if (!lost && !fix && !news.length) return;
  const lists = ['dh:favs', 'dh:recs', 'dh:recent'];
  const maps = ['dh:wasent', 'dh:vq-sent'];
  if (fix || news.length) for (const id of Object.keys(PROGRAMS_ON())) { lists.push(`dh:${id}-cards`); maps.push(`dh:${id}`); }
  const isMap = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const ids = new Set(lost ? [l] : []);
  if (fix) {
    for (const k of lists) { const v = store.get(k); if (Array.isArray(v)) v.forEach((x) => ids.add(Number(x))); }
    for (const k of maps) { const v = store.get(k); if (isMap(v)) Object.keys(v).forEach((x) => ids.add(parseInt(x, 10))); }
  }
  const all = [...ids].filter((x) => x > 0);
  const to = {};
  for (let i = 0; i < all.length; i += 300) Object.assign(to, await rpc('cards_moved', { p_ids: all.slice(i, i + 300) }));
  // كل الأجهزة مرة واحدة بعد الترقيم الكامل، ثم كل تبديل مفرد بترتيبه
  for (const t of fix ? [to] : news.map(([, x]) => x)) {
    for (const k of lists) { const v = store.get(k); if (Array.isArray(v)) store.set(k, [...new Set(v.map((x) => t[x] || x))]); }
    for (const k of maps) { const v = store.get(k); if (isMap(v)) store.set(k, Object.fromEntries(Object.entries(v).map(([x, y]) => [x.replace(/^\d+/, (n) => t[n] || n), y]))); }
  }
  if (fix || news.length) {
    state.favs = new Set(store.get('dh:favs', [])); state.recs = new Set(store.get('dh:recs', [])); state.recent = store.get('dh:recent', []);
    store.set(REV_KEY, rev); store.set(SEQ_KEY, mv.seq);
    state.viewKey = ''; sync();
  }
  if (lost && to[l] && to[l] !== l && state.byId.has(to[l])) {
    const u = new URL(location.href);
    u.searchParams.set('l', to[l]);
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    sync();
  }
}
/** البرامج المعروفة من الإعدادات: أسماء مفاتيحها على الجهاز dh:<اسمه> وdh:<اسمه>-cards */
const PROGRAMS_ON = () => Object.fromEntries(Object.keys(state.settings).filter((k) => k.startsWith('prog_')).map((k) => [k.slice(5), 1]));

function track(id, ev) {
  rpc('track', { lid: id || null, ev }, { keepalive: true }).catch(() => {});
}

// ─────────────── التنقل عبر الرابط ───────────────

/** الاختصاص (t=heart) يعمل مع تصنيف الأطباء أو «أقرب طبيب» فقط، ويُهمل مع غيرهما */
const specParam = (t, c, e) => (specOf(t) && (c === DOCTOR_CAT || e === 'doctor') ? t : '');

function params() {
  const u = new URL(location.href);
  const g = (k) => u.searchParams.get(k) || '';
  return {
    t: specParam(g('t'), Number(g('c')), g('e')),
    q: g('q'), c: Number(g('c')) || null, a: g('a'), v: g('v'), s: g('s'), m: g('m') === '1',
    e: nearKind(g('e')) ? g('e') : '', l: Number(g('l')) || null, hash: routerHash(u.hash),
  };
}

const ROUTER_HASH = /^(add|report|addphone)(-\d+)?$/;
function routerHash(h) {
  const v = String(h || '').replace(/^#/, '');
  return ROUTER_HASH.test(v) || progSheet(v) ? v : '';
}

function urlFor(p) {
  const u = new URL(location.origin + '/');
  if (p.q) u.searchParams.set('q', p.q);
  if (p.c) u.searchParams.set('c', p.c);
  if (p.a) u.searchParams.set('a', p.a);
  if (p.v) u.searchParams.set('v', p.v);
  if (p.e) u.searchParams.set('e', p.e);
  if (specParam(p.t, p.c, p.e)) u.searchParams.set('t', p.t);
  if (p.s) u.searchParams.set('s', p.s);
  if (p.m) u.searchParams.set('m', '1');
  if (p.l) u.searchParams.set('l', p.l);
  return u.pathname + u.search + (p.hash ? '#' + p.hash : '');
}

/** تغيير الحالة في الرابط ثم إعادة الرسم. push = إضافة خطوة للرجوع. */
function go(changes, { push = true, keep = false } = {}) {
  const cur = params();
  const base = keep ? cur : { q: '', c: null, a: '', v: '', e: '', t: '', s: '', m: false, l: null, hash: '' };
  const next = { ...base, ...changes };
  const url = urlFor(next);
  if (url === location.pathname + location.search + location.hash) return sync();
  const isSheet = !!(next.l || next.hash) && !(cur.l || cur.hash);
  const idx = (history.state && history.state.idx) || 0;
  if (push) history.pushState({ idx: idx + 1, sheet: isSheet }, '', url);
  else history.replaceState({ ...(history.state || {}), idx }, '', url);
  sync();
}

function closeSheet() {
  if (history.state && history.state.sheet) history.back();
  else go({ l: null, hash: '' }, { push: false, keep: true });
}

function sync() {
  const p = params();
  const key = JSON.stringify([p.q, p.c, p.a, p.v, p.e, p.t, p.s, p.m, state.loaded, !!state.geo]);
  if (key !== state.viewKey) {
    state.viewKey = key;
    render(p);
  }
  const input = $('#q');
  if (document.activeElement !== input && input.value !== p.q) input.value = p.q;
  $('#clear-q').hidden = !input.value;
  // النوافذ
  const want = p.l ? `item:${p.l}` : p.hash.startsWith('report') ? `report:${p.hash}` : p.hash.startsWith('addphone') ? `report:${p.hash}`
    : p.hash === 'add' ? 'add' : progSheet(p.hash) ? p.hash : '';
  if (want !== (openSheetKey || '')) {
    if (openSheetKey) hideSheet();
    if (want && state.loaded) {
      if (p.l) openItem(p.l);
      else if (want === 'add') openAdd();
      else if (progSheet(want)) progSheet(want)();
      else openReport(p.hash);
    }
  }
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const n = a.dataset.nav;
    const on = (n === 'home' && !p.v && !p.q && !p.c && !p.a) || n === p.v;
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

window.addEventListener('popstate', () => {
  const q = params().q;
  if (input.value.trim() !== q) input.value = q;
  sync();
});

// ─────────────── الرسم ───────────────

const catHue = (c) => (c ? (c.o * 4.7 + c.i * 31) % 360 : 170);
const catOf = (it) => state.catById.get(it.c);

// نطاق القائمة: المدينة (البحث العادي) | نواحي حماة | الكل (الأقرب إليّ)
const scopeOf = (mode) => (mode === 'rural' ? 'rural' : mode === 'search' || mode === 'near' ? 'city' : 'all');   // «الأقرب» للمدينة وحدها حالياً (مجيد 15/12)
const catCountsOf = (mode) => (mode === 'rural' ? state.ruralCounts : mode === 'search' ? state.counts : state.allCounts);
const areaCountsOf = (mode) => (mode === 'rural' ? state.ruralAreaCounts : mode === 'search' ? state.areaCounts : state.allAreaCounts);
const catHref = (id, rural) => `/?${rural ? 'v=rural&' : ''}c=${id}`;
/** «حي القصور»، لكن «شارع ابن رشد» و«المنطقة الصناعية» بلا كلمة «حي» */
const areaTitle = (name) => (/^(?:شارع|طريق|ساحة|سوق|طلعة|حارة|ضاحية|المنطقة|الصناعة)\s/.test(name) ? name : `حي ${name}`);
const areaHref = (name) => `/?${state.ruralNames.has(name) ? 'v=rural&' : ''}a=${encodeURIComponent(name)}`;

function sosHtml(list, inList = false) {
  return `<div class="emergency${inList ? ' in-list' : ''}${list.length < 3 ? ' few' : ''}" style="grid-template-columns:repeat(${Math.min(list.length, 3)},1fr)">${list.map((e) => `<a class="sos" href="tel:${esc(e.number)}" data-act="sos"><span class="em" aria-hidden="true">${esc(e.icon || '☎️')}</span><span><b>${esc(e.name)}</b><bdi class="num">${esc(e.number)}</bdi></span></a>`).join('')}</div>`;
}

// البحث عن «إسعاف» أو «شرطة» أو «حريق» أو «طوارئ» أو رقم الطوارئ نفسه يعرض أرقام الطوارئ فوق النتائج
const SOS_WORDS = [
  [['اسعاف', 'مسعف'], 'الإسعاف'],
  [['شرطة', 'نجدة', 'بوليس', 'شرطي'], 'الشرطة'],
  [['اطفاء', 'حريق', 'مطافي', 'دفاع'], 'الإطفاء'],
];
const SOS_ALL = ['طوارئ', 'طوارىء', 'طواريء'];
function emergencyFor(q) {
  const em = state.settings.emergency || [];
  if (!em.length || !q) return [];
  const toks = normalize(q).split(' ').filter(Boolean);
  const digits = toLatinDigits(q).replace(/\D/g, '');
  const key = (s) => stem(normalize(s));
  const wanted = new Set();
  let all = false;
  for (const t of toks) {
    if (SOS_ALL.map(normalize).includes(t)) all = true;
    for (const [words, target] of SOS_WORDS) if (words.map(normalize).includes(t)) wanted.add(key(target));
    wanted.add(stem(t));
  }
  return em.filter((e) => all || wanted.has(key(e.name)) || (digits.length >= 3 && digits === String(e.number).replace(/\D/g, '')));
}

// الصيدليات المناوبة: إعداد public «duty» من الإدارة { from, to, ids, note }؛ يظهر بين التاريخين بساعة الجهاز ويختفي وحده بعدهما
const dayStr = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// رابط جدول المناوبة الرسمي: مجموعة واتساب أو صفحة فيسبوك فقط (نطاقات معروفة، https)
function dutyLink(url) {
  const u = safeUrl(url);
  if (!u) return null;
  let host;
  try { host = new URL(u).hostname.replace(/^(www|m)\./, ''); } catch { return null; }
  if (['chat.whatsapp.com', 'wa.me', 'whatsapp.com'].includes(host)) return { href: u, cls: 'btn-wa', icon: 'wa', label: 'قناة جدول المناوبة على واتساب' };
  if (['facebook.com', 'fb.com', 'fb.me'].includes(host)) return { href: u, cls: 'btn-soft', icon: 'fb', label: 'جدول المناوبة على فيسبوك' };
  return null;
}

// معالم بلا بطاقة (طلب مجيد 20/12): أسماء محلات تظهر في الخرائط ولا بطاقة لها بعد، مع أقرب بطاقة مثبّتة إليها.
// settings.landmarks (عامة) = { items: [[الاسم, رقم بطاقة القرب, وصف قصير]] }؛ عند البحث بالاسم: «غير مضاف بعد لكنه قريب من …» ثم بطاقة القرب نفسها.
function nearNameHits(q, list) {
  const lm = state.settings.landmarks;
  if (!q || !lm || !Array.isArray(lm.items)) return [];
  const qn = normalize(q);
  if (qn.length < 3) return [];
  const names = (list || []).map((it) => normalize(it.n));
  return lm.items.filter(([n, id]) => {
    const nn = normalize(n);
    return state.byId.get(id) && (nn.includes(qn) || (qn.length >= 4 && qn.includes(nn))) && !names.some((x) => x.includes(nn));
  }).slice(0, 4);
}
function nearNameHtml(hits) {
  return hits.map(([n, id, t]) => {
    const it = state.byId.get(id);
    return `<section class="section"><p class="notice">📍 «${esc(n)}» غير مضاف بعد في الدليل، لكنه قريب من «${esc(it.n)}»${t ? ` — ${esc(t)}` : ''}. هذه بطاقة الأقرب إليه:</p>${card(it)}<p class="dim tiny"><a href="#add">أضف «${esc(n)}» إلى الدليل</a></p></section>`;
  }).join('');
}

// ليلة المناوبة تمتد إلى 1 بعد منتصف الليل: بين 12 و1 تبقى قائمة اليوم السابق
const dutyDay = () => { const d = new Date(); if (d.getHours() < 1) d.setDate(d.getDate() - 1); return dayStr(d); };
function dutyHtml() {
  const d = state.settings.duty;
  if (!d) return '';
  const t = dutyDay();
  const inRange = !((d.from && t < d.from) || (d.to && t > d.to));
  // جدول الأيام d.days { 'YYYY-MM-DD': [ids] } يغلب المدى العام: كل يوم بصيدلياته تلقائياً
  const dayIds = d.days && Array.isArray(d.days[t]) ? d.days[t] : null;
  const ids = dayIds || (inRange && Array.isArray(d.ids) ? d.ids : []);
  const list = ids.map((id) => state.byId.get(id)).filter(Boolean);
  const link = dutyLink(d.link);
  if (!list.length && !link) return '';
  const sub = list.length ? (d.note || 'اتصل قبل الذهاب للتأكد من المناوبة') : 'رابط قناة الصيدليات المناوبة';
  const btn = link ? `<div class="duty-link"><a class="btn ${link.cls}" href="${esc(link.href)}" target="_blank" rel="noopener noreferrer">${I(link.icon, 'sm')}${link.label}</a></div>` : '';
  return `<section class="section duty">${sectionHead('💊 صيدليات مناوبة', esc(sub))}${btn}${list.length ? `<div class="rail">${list.map((it) => card(it)).join('')}</div>` : ''}</section>`;
}

function ruralCard() {
  const names = state.areas.filter((a) => a.r && state.ruralAreaCounts.get(a.n))
    .sort((a, b) => state.ruralAreaCounts.get(b.n) - state.ruralAreaCounts.get(a.n)).slice(0, 4).map((a) => a.n).join('، ');
  return `<a class="portal" href="/?v=rural" data-nav="rural"><span class="em" aria-hidden="true">🌾</span><span class="txt"><b>نواحي حماة</b><small>${esc(names)} وغيرها · ${nItems(state.rural.length)}</small></span>${I('chev')}</a>`;
}

function waNumber(it) {
  if (it.nw) return '';
  if (it.w) return normalizePhone(it.w);
  return (it.p || []).find(isMobile) || '';
}

function distOf(it) {
  if (!state.geo || !it.y) return null;
  return distance(state.geo.lat, state.geo.lng, it.y, it.x);
}

/** يحوّل الروابط والبريد داخل نص (النبذة، العنوان) إلى روابط تُفتح بالضغط داخل البطاقة؛ والباقي يُهرَّب كما هو */
const LINK_RE = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|sy|info|me|cfd|app)\b(?:\/[^\s<>"']*)?)/gi;
function linkify(text) {
  const s = String(text || '');
  let out = '', last = 0, m;
  LINK_RE.lastIndex = 0;
  while ((m = LINK_RE.exec(s))) {
    let raw = m[0];
    const tail = raw.match(/[.,،؛:!؟)\]]+$/);
    if (tail) raw = raw.slice(0, -tail[0].length);
    const mail = /^[\w.+-]+@/.test(raw) && !/^https?:/i.test(raw);
    const href = mail ? `mailto:${raw}` : safeUrl(raw);
    out += esc(s.slice(last, m.index));
    out += href ? `<a class="lnk" href="${esc(href)}"${mail ? '' : ' target="_blank" rel="noopener"'} dir="ltr">${esc(raw)}</a>` : esc(raw);
    last = m.index + raw.length;
    LINK_RE.lastIndex = last;
  }
  return out + esc(s.slice(last));
}

/** روابط النشاط من خانة الموقع (رابطان على الأكثر تفصلهما مسافة)، أو البريد إن كُتب بريد */
function sitesOf(it) {
  return String(it.s || '').split(/\s+/).filter(Boolean).map((w) => {
    const em = w.match(/^(?:https?:\/\/|mailto:)?([\w.+-]+@[\w-]+(?:\.[\w-]+)+)\/?$/i);
    if (em) return { href: `mailto:${em[1]}`, mail: true, text: em[1], label: 'البريد الإلكتروني' };
    const u = safeUrl(w);
    if (!u) return null;
    const h = new URL(u).hostname.replace(/^(www|m)\./, '');
    const soc = h === 'instagram.com' ? ['ig', 'إنستغرام'] : ['facebook.com', 'fb.com', 'fb.me'].includes(h) ? ['fb', 'فيسبوك'] : null;
    return { href: u, mail: false, icon: soc ? soc[0] : 'globe', label: soc ? soc[1] : 'الموقع الإلكتروني', text: soc ? soc[1] : w.replace(/^https?:\/\//, '').replace(/\/$/, '') };
  }).filter(Boolean);
}
const siteOf = (it) => sitesOf(it)[0] || null;

/** كلمات الأزرار من مهنة صاحب البطاقة (مجيد 25/12): trade.js */
const trade = (it) => tradeOf(it.c, it.n, it.t);
/** برنامج صاحب البطاقة (settings.apps = {رقم البطاقة: أي نص}، ورابطه موقع البطاقة نفسه): زر عريض أسفلها بدل أيقونة الموقع */
const appLabel = (it) => { const s = siteOf(it); const n = (state.settings.apps || {})[it.i]; return s && !s.mail && typeof n === 'string' && n ? trade(it).order : ''; };
const appBtn = (it) => `<a class="btn btn-primary btn-block" href="${esc(siteOf(it).href)}" target="_blank" rel="noopener" data-act="web">${I('tag', 'sm')}${esc(appLabel(it))}</a>`;

/** أسماء المستورَدة بصيغة «الاسم — المهنة»: الاسم عنوان البطاقة والمهنة سطر ثانوي (البيانات نفسها لا تتغير) */
function splitName(n) {
  const i = n.indexOf(' — ');
  return i > 0 && i < n.length - 3 ? [n.slice(0, i), n.slice(i + 3)] : [n, ''];
}

/** ساعات العمل: settings.hours { id: '09:00-22:00' | '24' } مع يوم عطلة اختياري ';5' (0 الأحد … 5 الجمعة)؛ بتوقيت دمشق. */
function openStatus(it) {
  const h = (state.settings.hours || {})[it.i];
  if (!h || typeof h !== 'string') return null;
  const [rng, off] = h.split(';');
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Damascus', hour12: false, weekday: 'short', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date());
  const g = (t) => parts.find((x) => x.type === t).value;
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday'));
  const now = (Number(g('hour')) % 24) * 60 + Number(g('minute'));
  const hm = (v) => { const [a, b] = v.split(':').map(Number); return a * 60 + (b || 0); };
  const fmt = (v) => { const [a, b] = v.split(':').map(Number); const ap = a >= 12 ? 'م' : 'ص'; return `${a % 12 || 12}${b ? `:${String(b).padStart(2, '0')}` : ''} ${ap}`; };
  if (off !== undefined && off !== '' && Number(off) === day) return { open: false, text: 'مغلق اليوم (عطلة)' };
  if (rng === '24') return { open: true, text: 'مفتوح 24 ساعة', range: 'على مدار الساعة' };
  const [o, c] = rng.split('-');
  if (!o || !c) return null;
  const a = hm(o), b = hm(c);
  const open = a <= b ? now >= a && now < b : now >= a || now < b;
  return { open, text: open ? `مفتوح الآن حتى ${fmt(c)}` : `مغلق الآن، يفتح ${fmt(o)}`, range: `${fmt(o)} – ${fmt(c)}` };
}

// سطر البرامج تحت أزرار البطاقة، في غلاف واحد ليصطفّ تنسيقياً
const hookLine = (it, cat) => { const x = P.hook('line', it, cat).join(''); return x && `<div class="hook-line">${x}</div>`; };

function card(it, terms = []) {
  const [title, sub] = splitName(it.n);
  const cat = catOf(it);
  const fj = P.hook('actions', it, cat).join('');   // برنامج يستبدل زرّي «اتصال» و«واتساب» (المساجد)
  const phone = it.p && it.p[0];
  const wa = waNumber(it);
  const map = mapHref(it);
  const sites = sitesOf(it).slice(appLabel(it) ? 1 : 0);
  const d = distOf(it);
  return `<article class="card${it.f ? ' featured' : ''}" data-id="${it.i}" style="--hue:${catHue(cat)}">
    <div class="card-top">
      <a class="card-main" href="/?l=${it.i}" data-act="open">
        <div class="avatar" aria-hidden="true">${cat ? cat.ic : '📍'}</div>
        <div class="card-info">
          <h3 class="card-name">${highlight(title, terms)}${it.v ? `<span class="badge" title="موثّق">${I('verified')}</span>` : ''}</h3>${sub ? `<div class="card-sub">${highlight(sub, terms)}</div>` : ''}
          <div class="meta">${(() => { const o = openStatus(it); return o ? `<span class="open-st ${o.open ? 'on' : 'off'}">${o.open ? '🟢' : '🔴'} ${esc(o.text)}</span>` : ''; })()}${cat ? `<span>${esc(cat.n)}</span>` : ''}${it.a ? `<span>${esc(it.a)}</span>` : ''}${d !== null ? `<span class="dist">${distText(it, d)}</span>` : ''}</div>
          ${it.p && it.p.length ? `<div class="phones">${it.p.slice(0, 2).map((x) => `<bdi dir="ltr">${esc(formatPhone(x))}</bdi>`).join('<i aria-hidden="true">·</i>')}</div>` : ''}
          ${it.d ? `<div class="addr">${esc(it.d)}</div>` : ''}
        </div>
      </a>
      <button class="fav" type="button" data-act="fav" aria-pressed="${state.favs.has(it.i)}" aria-label="المفضلة">${I('heart')}</button>
    </div>
    <div class="actions">
      ${fj || (phone ? `<a class="btn btn-primary call" href="${telHref(phone)}" data-act="call" aria-label="اتصال">${I('phone', 'sm')}اتصال</a>`
    : `<div class="no-phone"><span>بلا رقم</span><button type="button" data-act="addphone">أضف الرقم</button></div>`)}
      ${fj ? '' : wa ? `<a class="btn btn-wa wa" href="${waHref(wa, waMsg(it, wa))}" target="_blank" rel="noopener" data-act="whatsapp" data-ph="${esc(wa)}">${I('wa', 'sm')}واتساب</a>` : ''}
      ${map ? `<a class="btn btn-soft map" href="${esc(map)}" target="_blank" rel="noopener" data-act="map">${I('pin', 'sm')}الموقع</a>` : ''}
      ${sites.map((s) => `<a class="btn btn-soft web" href="${esc(s.href)}"${s.mail ? '' : ' target="_blank" rel="noopener"'} data-act="web" aria-label="${s.label}" title="${s.label}">${s.mail ? '✉️' : I(s.icon, 'sm')}</a>`).join('')}
      <button class="btn btn-soft share" type="button" data-act="share" aria-label="مشاركة">${I('share', 'sm')}</button>
      ${adminOn() ? `<a class="btn btn-soft" href="/admin/#edit/${it.i}" aria-label="تعديل في الإدارة" title="تعديل في الإدارة">${I('edit', 'sm')}</a>` : ''}
    </div>
    ${((x) => x && `<div class="card-extra">${x}</div>`)(`${appLabel(it) ? `<div>${appBtn(it)}</div>` : ''}${hookLine(it, cat)}${progLine(it)}`)}
  </article>`;
}

function setHeroCompact(compact) {
  document.body.classList.toggle('compact', compact);
}

function render(p) {
  if (!state.loaded) return;
  if (!p.q) flushSearchLog(); // ترك البحث إلى صفحة أخرى
  const view = $('#view');
  // نواحي حماة: v=rural، أو رابط حيّ لبلدة ريفية (?a=سلمية) يُفتح في بوابة الريف
  const rural = state.hasRural && (p.v === 'rural' || (!p.v && p.a && state.ruralNames.has(p.a)));
  $('#status').textContent = '';
  if (!state.indexReady && needsIndex(p)) { setHeroCompact(true); view.innerHTML = '<div class="section"><div class="list"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div></div>'; return; }
  updateHead(p, rural);
  $('#q').placeholder = rural ? 'ابحث في نواحي حماة…' : 'ابحث باسم، مهنة، حي أو رقم…';
  if (rural && !(p.q || p.c || p.a)) { setHeroCompact(true); view.innerHTML = renderRural(); }
  else if (rural) { setHeroCompact(true); renderList(p, 'rural'); }
  else if (p.v === 'cats') { setHeroCompact(true); view.innerHTML = renderCats(); }
  else if (p.v === 'favs') { setHeroCompact(true); renderList(p, 'favs'); }
  else if (p.v === 'near') { setHeroCompact(true); renderList(p, 'near'); }
  else if (p.q || p.c || p.a) { setHeroCompact(true); renderList(p, 'search'); }
  else { setHeroCompact(false); view.innerHTML = renderHome(); }
  if (p.v || p.c || p.a) window.scrollTo({ top: 0 });
  onScroll();
}

function renderChrome() {
  const total = state.items.length;
  const nCats = state.cats.filter((c) => state.allCounts.get(c.i)).length;
  $('#hero-stats').innerHTML = `<span><b>${fmtNum(total)}</b> رقماً وعنواناً</span><span><b>${fmtNum(nCats)}</b> تصنيفاً</span><span>${state.hasRural ? 'حماة ونواحيها' : 'حماة حصراً'}</span>`;
  // العدد الشامل منذ البداية (طلب مجيد 2/1): البطاقات وأرقام هواتفها وعناوينها ومواقعها والعروض كما هي الآن فيزيد مع كل إضافة،
  // ومعها ما دخل سواها (settings.grand يحفظه «عداد الدليل»: المحذوف والمخفي وإعلانات البوابات ومشتركو المسبحة والحملة)
  const grand = state.settings.grand;
  if (grand && total) {
    const phones = new Set(state.items.flatMap((it) => it.p || [])).size;
    const addresses = state.items.filter((it) => it.d).length;
    const places = state.items.filter((it) => it.x && it.y).length;
    const offers = new Set(((state.settings.offers || {}).items || []).map((o) => o.id)).size;
    $('#hero-lead').textContent = `${fmtNum(total + phones + addresses + places + offers + (grand.extra || 0) + (grand.people || 0))} اسماً ورقماً وعنواناً وموقعاً مع برامج خدمية وحسابات`;
  }
  $('#nav-rural').hidden = !state.hasRural;
  $('#foot-rural').hidden = !state.hasRural;
  const an = state.settings.announcement;
  $('#announce').innerHTML = an && an.active && an.text
    ? `<div class="announce">${I('megaphone')}<div>${esc(an.text)}${safeUrl(an.link) ? ` <a class="lnk" href="${esc(safeUrl(an.link))}" target="_blank" rel="noopener" style="color:var(--brand);font-weight:700">التفاصيل</a>` : ''}</div></div>` : '';
  const c = state.settings.contact || {};
  const ext = (href, cls, icon, label, sub = '') => `<a class="${cls}" href="${href}" target="_blank" rel="noopener"><span class="ico">${I(icon)}</span><span class="txt"><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span></a>`;
  const big = [
    safeUrl(c.wachannel) && ext(esc(safeUrl(c.wachannel)), 'soc-big wa', 'wa', 'قناة الدليل على واتساب', 'أحدث الأنشطة والمستجدات'),
    safeUrl(c.fbgroup) && ext(esc(safeUrl(c.fbgroup)), 'soc-big fb', 'fb', 'مجموعة الدليل على فيسبوك', 'شاركنا وتابع أهل حماة'),
  ].filter(Boolean);
  const tiles = [
    c.whatsapp && ext(waHref(c.whatsapp), 'soc-tile', 'wa', 'واتساب'),
    c.instagram && ext(`https://instagram.com/${esc(c.instagram)}`, 'soc-tile', 'ig', 'إنستغرام'),
    /^\w{1,32}$/.test(c.x || '') && ext(`https://x.com/${esc(c.x)}`, 'soc-tile', 'xx', 'إكس'),
    /^\w{3,64}$/.test(c.telegram || '') && ext(`https://t.me/${esc(c.telegram)}`, 'soc-tile', 'tg', 'تلغرام'),
    safeUrl(c.facebook) && ext(esc(safeUrl(c.facebook)), 'soc-tile', 'fb', 'فيسبوك'),
    safeUrl(c.upscrolled) && ext(esc(safeUrl(c.upscrolled)), 'soc-tile', 'globe', 'UpScrolled'),
  ].filter(Boolean);
  $('#socials').innerHTML = (big.length ? `<div class="soc-bigs">${big.join('')}</div>` : '')
    + (tiles.length ? `<div class="soc-tiles">${tiles.join('')}</div>` : '')
    + `<button class="soc-share" type="button" data-act="share-site">${I('share')}شارك الدليل مع أصدقائك</button>`;
  updateFavDot();
  // معاينة الزائر (?preview=visitor): لا زر ولا أثر للإدارة إطلاقاً، كما يرى الزائر بالضبط؛ العودة من أيقونة تطبيق الإدارة (تُلغي المعاينة عند فتحها)
  if (adminOn() && !$('#admin-fab')) {
    document.body.insertAdjacentHTML('beforeend', `<a class="admin-fab" id="admin-fab" href="/admin/">${I('settings', 'sm')}لوحة الإدارة</a>`);
  }
}

function sectionHead(title, sub = '', more = '') {
  return `<div class="section-head"><div><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ''}</div>${more}</div>`;
}

function catTile(c) {
  return `<a class="cat" href="/?c=${c.i}" data-cat="${c.i}" style="--hue:${catHue(c)}"><span class="em" aria-hidden="true">${c.ic}</span><b>${esc(c.n)}</b><small>${nItems(state.counts.get(c.i) || 0)}</small></a>`;
}

// أزرار التصنيفات السريعة: تحت أرقام الطوارئ (طلب مجيد 29/12)
function quickHtml() {
  return `<div class="quick in-page" id="quick" aria-label="بحث سريع">${QUICK.filter(([id]) => state.catById.has(id) && state.allCounts.get(id))
    .map(([id, label]) => { const c = state.catById.get(id); return `<a class="chip-hero" href="/?c=${c.i}" data-cat="${c.i}"><span aria-hidden="true">${c.ic}</span>${esc(label)}</a>`; }).join('')
    + (state.hasRural ? `<a class="chip-hero" href="/?v=rural" data-nav="rural"><span aria-hidden="true">🌾</span>نواحي حماة</a>` : '')}</div>`;
}

function renderHome() {
  const emergency = state.settings.emergency || [];
  const cats = [...state.cats].filter((c) => state.counts.get(c.i)).sort((a, b) => (state.counts.get(b.i) || 0) - (state.counts.get(a.i) || 0));
  const featured = state.city.filter((it) => it.f).slice(0, 9);
  const popular = state.city.filter((it) => it.k >= POPULAR_MIN).sort((a, b) => b.k - a.k).slice(0, 6);
  const newest = [...state.city].sort((a, b) => b.i - a.i).slice(0, 6);
  const recent = state.recent.map((id) => state.byId.get(id)).filter(Boolean).slice(0, 6);
  const areas = state.areas.filter((a) => state.areaCounts.get(a.n)).sort((a, b) => state.areaCounts.get(b.n) - state.areaCounts.get(a.n));
  let h = '';
  if (emergency.length) h += sosHtml(emergency);
  h += quickHtml();
  h += dutyHtml();
  h += nearHtml();
  h += specHomeHtml();
  if (state.hasRural) h += ruralCard();
  if (recent.length) h += `<section class="section">${sectionHead('شاهدتها مؤخراً')}<div class="rail">${recent.map((it) => card(it)).join('')}</div></section>`;
  h += `<section class="section">${sectionHead('تصفّح حسب التصنيف', 'اختر ما تحتاجه وابدأ الاتصال مباشرة', `<a class="more-link" href="/?v=cats" data-nav="cats">الكل ${I('chev', 'sm')}</a>`)}
    <div class="cat-grid">${cats.slice(0, 12).map(catTile).join('')}</div></section>`;
  if (featured.length >= 3) h += `<section class="section">${sectionHead('مميّزون في حماة', 'أنشطة موثّقة ننصح بها')}<div class="rail">${featured.map((it) => card(it)).join('')}</div></section>`;
  if (popular.length >= 3) h += `<section class="section">${sectionHead('الأكثر تواصلاً', 'الأرقام التي يتصل بها الناس أكثر هذه الفترة')}<div class="rail">${popular.map((it) => card(it)).join('')}</div></section>`;
  if (areas.length) {
    h += `<section class="section">${sectionHead('تصفّح حسب الحي')}<div class="filters" style="flex-wrap:wrap;overflow:visible;margin:0;padding:0">${areas.slice(0, 18).map((a) => `<a class="pill" href="/?a=${encodeURIComponent(a.n)}">${esc(a.n)} <small style="opacity:.8">${fmtNum(state.areaCounts.get(a.n))}</small></a>`).join('')}</div></section>`;
  }
  h += `<section class="section">${sectionHead('أُضيفت حديثاً')}<div class="rail">${newest.map((it) => card(it)).join('')}</div></section>`;
  h += `<section class="section"><div class="announce" style="background:var(--brand-soft);border-color:transparent;align-items:center;flex-wrap:wrap">
      <div style="flex:1;min-width:220px"><b style="font-size:17px">هل لديك نشاط في حماة؟</b><br><span style="color:var(--ink-2)">أضفه ليصل إليك الناس بسهولة. ووجدت رقماً خاطئاً؟ بلّغنا ونصحّحه فوراً.</span></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn btn-primary" href="#add">${I('plus', 'sm')}أضف نشاطك</a><a class="btn btn-soft" href="#report">${I('flag', 'sm')}إبلاغ عن خطأ</a></div>
    </div></section>`;
  return h;
}

function renderRural() {
  const byCount = (m, key) => (a, b) => (m.get(key(b)) || 0) - (m.get(key(a)) || 0);
  const towns = state.areas.filter((a) => a.r && state.ruralAreaCounts.get(a.n)).sort(byCount(state.ruralAreaCounts, (a) => a.n));
  const cats = state.cats.filter((c) => state.ruralCounts.get(c.i)).sort(byCount(state.ruralCounts, (c) => c.i));
  const townTile = (a, i) => `<a class="cat" href="/?v=rural&a=${encodeURIComponent(a.n)}" style="--hue:${(i * 47 + 150) % 360}"><span class="em" aria-hidden="true">🏘️</span><b>${esc(a.n)}</b><small>${nItems(state.ruralAreaCounts.get(a.n))}</small></a>`;
  const catTileR = (c) => `<a class="cat" href="/?v=rural&c=${c.i}" data-cat="${c.i}" style="--hue:${catHue(c)}"><span class="em" aria-hidden="true">${c.ic}</span><b>${esc(c.n)}</b><small>${nItems(state.ruralCounts.get(c.i))}</small></a>`;
  return `<div class="results-head"><div class="results-title"><a class="back" href="/" data-act="back" aria-label="رجوع">${I('back')}</a><h2>🌾 نواحي حماة</h2><span class="count">${nItems(state.rural.length)}</span></div></div>
    <p class="notice" style="margin-top:8px">أرقام وعناوين البلدات والقرى خارج مدينة حماة. استعمل شريط البحث للبحث داخل النواحي وحدها.</p>
    <section class="section">${sectionHead('تصفّح حسب البلدة')}<div class="cat-grid">${towns.map(townTile).join('')}</div></section>
    <section class="section">${sectionHead('تصفّح حسب التصنيف')}<div class="cat-grid">${cats.map(catTileR).join('')}</div></section>
    <section class="section"><div class="announce" style="background:var(--brand-soft);border-color:transparent;align-items:center;flex-wrap:wrap">
      <div style="flex:1;min-width:220px"><b style="font-size:17px">هل لديك نشاط في نواحي حماة؟</b><br><span style="color:var(--ink-2)">أضفه واختر بلدتك من القائمة.</span></div>
      <a class="btn btn-primary" href="#add">${I('plus', 'sm')}أضف نشاطك</a></div></section>`;
}

function renderCats() {
  const cats = [...state.cats].filter((c) => state.counts.get(c.i));
  const areas = state.areas.filter((a) => state.areaCounts.get(a.n));
  return `<div class="results-head"><div class="results-title"><a class="back" href="/" data-act="back" aria-label="رجوع">${I('back')}</a><h2>كل التصنيفات</h2><span class="count">${fmtNum(cats.length)} تصنيفاً</span></div></div>
    ${state.hasRural ? ruralCard() : ''}
    <input class="input" id="cat-filter" type="search" inputmode="search" autocomplete="off" aria-label="ابحث في التصنيفات" placeholder="ابحث في التصنيفات… (مثلاً: محامي، صيدلية، خردة)" style="margin-top:8px">
    <div class="cat-grid" id="cat-grid" style="margin-top:8px">${cats.map(catTile).join('')}</div>
    <p class="notice" id="cat-none" hidden>لا تصنيف بهذا الاسم. جرّب كلمة أخرى، أو اكتب ما تبحث عنه في خانة البحث أعلى الصفحة.</p>
    <section class="section">${sectionHead('الأحياء')}<input class="input" id="area-filter" type="search" inputmode="search" autocomplete="off" aria-label="ابحث في الأحياء" placeholder="ابحث في الأحياء… (مثلاً: الحاضر، القصور، 15 آذار)" style="margin-bottom:8px"><div class="filters" id="area-grid" style="flex-wrap:wrap;overflow:visible;margin:0;padding:0">${areas.map((a) => `<a class="pill" href="/?a=${encodeURIComponent(a.n)}">${esc(a.n)} <small style="opacity:.8">${fmtNum(state.areaCounts.get(a.n))}</small></a>`).join('')}</div></section>`;
}

// أزرار «الأقرب إليك» في الرئيسية: ما له أنشطة في الدليل فقط، ثم «كل الأماكن»
function nearHtml() {
  const ks = NEAR_KINDS.filter((nk) => state.city.some((it) => nearHas(nk, it)));
  if (!ks.length) return '';
  return `<section class="section">${sectionHead('📍 الأقرب إليك الآن', 'للحالات الطارئة · يعمل حتى دون إنترنت')}<div class="near-grid">${ks.map((nk) => `<a class="near-tile" href="/?v=near&amp;e=${nk.k}" data-near="${nk.k}"><span class="em" aria-hidden="true">${nk.ic}</span><small>أقرب</small><b>${nk.n}</b></a>`).join('')}<a class="near-tile" href="/?v=near" data-near=""><span class="em" aria-hidden="true">📍</span><small>كل</small><b>الأماكن</b></a></div></section>`;
}
// اختصاصات الأطباء (v1.33.0، طلب مجيد 24/12): في الرئيسية، وشريط فوق قائمة الأطباء و«أقرب طبيب»
const specHref = (k, a = '', rural = false) => urlFor({ c: DOCTOR_CAT, t: k, a, v: rural ? 'rural' : '' });
function specHomeHtml() {
  const n = specCounts(state.city.filter((it) => it.c === DOCTOR_CAT));
  const ks = SPECS.filter((s) => n.get(s.k)).sort((a, b) => n.get(b.k) - n.get(a.k));
  if (!ks.length) return '';
  const dent = state.catById.get(DENTIST_CAT);
  const pill = (href, ic, label, k) => `<a class="pill" href="${esc(href)}">${ic} ${esc(label)} <small style="opacity:.8">${fmtNum(k)}</small></a>`;
  return `<section class="section">${sectionHead('🩺 أطباء حسب الاختصاص', 'اختر الاختصاص، أو اكتبه في البحث: «غدد سكري»، «قلبية الحاضر»')}<div class="filters" id="spec-home" style="flex-wrap:wrap;overflow:visible;margin:0;padding:0">${ks.map((s) => pill(specHref(s.k), s.ic, s.n, n.get(s.k))).join('')}${dent && state.counts.get(DENTIST_CAT) ? pill(`/?c=${DENTIST_CAT}`, dent.ic, 'أسنان', state.counts.get(DENTIST_CAT)) : ''}</div></section>`;
}
/** list: الأطباء قبل تصفية الاختصاص (بالحي والبحث نفسيهما) كي تصدق الأعداد */
function specChips(p, list) {
  const n = specCounts(list);
  const ks = SPECS.filter((s) => n.get(s.k) || s.k === p.t);
  if (!ks.length) return '';
  const chip = (t, label, k) => `<a class="pill${(p.t || '') === t ? ' on' : ''}" href="${esc(urlFor({ ...p, t, l: null, hash: '' }))}"${(p.t || '') === t ? ' aria-current="true"' : ''}>${label} <small style="opacity:.8">${fmtNum(k)}</small></a>`;
  return `<div class="filters near-chips" id="spec-chips" role="group" aria-label="الاختصاص">${chip('', 'كل الاختصاصات', list.length)}${ks.map((s) => chip(s.k, `${s.ic} ${esc(s.n)}`, n.get(s.k) || 0)).join('')}</div>`;
}
// شريط الاختيار في شاشة «القريب»
function nearChips(p) {
  return `<div class="filters near-chips" role="group" aria-label="ماذا تحتاج؟">${[{ k: '', ic: '📍', n: 'الكل' }, ...NEAR_KINDS].map((nk) => `<a class="pill${p.e === nk.k ? ' on' : ''}" href="/?v=near${nk.k ? `&amp;e=${nk.k}` : ''}" data-near="${nk.k}"${p.e === nk.k ? ' aria-current="true"' : ''}>${nk.ic} ${nk.n}</a>`).join('')}</div>`;
}

function renderList(p, mode) {
  const view = $('#view');
  const rural = mode === 'rural';
  let title = '';
  let list;
  let extra = '';
  let res = { results: [], cats: [], areas: [], terms: [] };
  if (mode === 'favs') {
    title = 'مفضّلتي';
    list = [...state.favs].map((id) => state.byId.get(id)).filter(Boolean);
    if (p.c) list = list.filter((it) => it.c === p.c);
  } else {
    res = state.index.search(p.q, { cat: p.c, area: p.a, scope: scopeOf(mode) });
    list = res.results;
    const pre = rural ? 'نواحي حماة · ' : '';
    if (mode === 'near') {
      const nk = nearKind(p.e);
      title = nk ? `${nk.ic} أقرب ${nk.n} إليك` : 'الأقرب إليك';
      // نوع محدد: كل أنشطته، وما ليس له موقع في آخر القائمة بلا مسافة (معتمدو الغاز مثلاً أرقام بلا مواقع)
      list = nk ? list.filter((it) => nearHas(nk, it)) : list.filter((it) => it.y);
    } else if (p.q) {
      title = `${pre}نتائج «${esc(p.q)}»`;
    } else if (p.c) {
      const c = state.catById.get(p.c);
      title = `${pre}${c ? `${c.ic} ${esc(c.n)}` : 'النتائج'}`;
    } else if (p.a) {
      title = rural ? `نواحي حماة · ${esc(p.a)}` : esc(areaTitle(p.a));
    } else if (rural) {
      title = 'نواحي حماة';
    }
  }
  // الاختصاص: شريط الاختيار فوق قائمة الأطباء؛ وكتابته في البحث («غدد سكري»، «دكتور قلبية الحاضر») تضع أطباءه أول النتائج
  let specBar = '';
  if (mode !== 'favs' && (p.c === DOCTOR_CAT || p.e === 'doctor')) {
    specBar = specChips(p, list);
    if (p.t) list = list.filter((it) => specsOf(it).includes(p.t));
    if (p.t && !p.q && p.c) title = `${rural ? 'نواحي حماة · ' : ''}${specOf(p.t).ic} أطباء ${esc(specOf(p.t).n)}`;
  }
  const sq = p.q && !p.c && (mode === 'search' || rural) ? specQuery(p.q, state.areas.map((a) => a.n)) : null;
  let specHits = [];
  let specRural = false;
  if (sq) {
    const area = p.a || sq.area;
    const pick = (src) => src.filter((it) => it.c === DOCTOR_CAT && specsOf(it).includes(sq.spec.k) && (!area || it.a === area))
      .sort((a, b) => (b.f || 0) - (a.f || 0) || (b.k || 0) - (a.k || 0) || (b.p ? 1 : 0) - (a.p ? 1 : 0) || a.n.localeCompare(b.n, 'ar'));
    specRural = rural || state.ruralNames.has(area);
    specHits = pick(specRural ? state.rural : state.city);
    if (sq.strong && specHits.length) {
      const seen = new Set(specHits);
      list = [...specHits, ...(res.fuzzy || res.widened ? [] : list.filter((it) => !seen.has(it)))];
      res = { ...res, fuzzy: false, widened: false };
    }
  }
  const sort = mode === 'near' ? 'near' : p.s;
  if (sort === 'near' && state.geo) {
    list = [...list].sort((a, b) => (distOf(a) ?? 1e9) - (distOf(b) ?? 1e9));
  } else if (sort === 'name') {
    list = [...list].sort((a, b) => a.n.localeCompare(b.n, 'ar'));
  } else if (sort === 'new') {
    list = [...list].sort((a, b) => b.i - a.i);
  } else if (!p.q && (mode === 'search' || rural)) {
    // الأرقام 1–19 الخاصة أولاً بترتيبها (بعد ترقيم البطاقات، 0050)، ثم الأبرز كالمعتاد
    const at = (it) => (state.settings.card_rev && it.i < 20 ? it.i : 20);
    list = [...list].sort((a, b) => at(a) - at(b) || (b.f || 0) - (a.f || 0) || (b.k || 0) - (a.k || 0) || (b.p ? 1 : 0) - (a.p ? 1 : 0) || a.n.localeCompare(b.n, 'ar'));
  }
  // «الأقرب إليّ» قبل تحديد الموقع: لا قائمة (كانت تُعرض قائمة غير مرتبة فيظنها الزائر الأقرب — فحص 16/11)
  const waitGeo = mode === 'near' && !state.geo;
  state.list = list;
  state.terms = res.terms || [];
  state.shown = 0;
  $('#status').textContent = waitGeo ? 'حدّد موقعك لعرض الأقرب إليك' : nResults(list.length);

  const cc = catCountsOf(mode);
  const ac = areaCountsOf(mode);
  const catOpts = state.cats.filter((c) => cc.get(c.i))
    .map((c) => `<option value="${c.i}"${p.c === c.i ? ' selected' : ''}>${c.ic} ${esc(c.n)}</option>`).join('');
  const areaOpts = state.areas.filter((a) => ac.get(a.n) && (mode === 'search' ? !a.r : rural ? a.r : true))
    .map((a) => `<option value="${esc(a.n)}"${p.a === a.n ? ' selected' : ''}>${esc(a.n)}</option>`).join('');
  const filters = `<div class="filters" role="group" aria-label="تصفية">
      ${mode !== 'favs' ? `<button class="pill${p.m ? ' on' : ''}" type="button" data-act="toggle-map" aria-pressed="${p.m}">${I(p.m ? 'list' : 'map', 'sm')}${p.m ? 'القائمة' : 'الخريطة'}</button>` : ''}
      ${mode === 'near' && p.e ? '' : `<select class="pill" data-filter="c" aria-label="التصنيف"><option value="">كل التصنيفات</option>${catOpts}</select>`}
      ${mode !== 'favs' ? `<select class="pill" data-filter="a" aria-label="${rural ? 'البلدة' : 'الحي'}"><option value="">${rural ? 'كل البلدات' : 'كل الأحياء'}</option>${areaOpts}</select>` : ''}
      ${mode === 'search' || rural ? `<select class="pill" data-filter="s" aria-label="الترتيب">
        <option value="">${p.q ? 'الأنسب' : 'الأبرز'}</option><option value="near"${p.s === 'near' ? ' selected' : ''}>الأقرب</option>
        <option value="name"${p.s === 'name' ? ' selected' : ''}>أبجدياً</option><option value="new"${p.s === 'new' ? ' selected' : ''}>الأحدث</option></select>` : ''}
    </div>`;

  if (waitGeo) {
    extra = `<div class="empty"><div class="big">📍</div><h3>أين أنت الآن؟</h3><p>اسمح بالوصول إلى موقعك لنرتب لك الصيدليات والعيادات والمحلات حسب الأقرب إليك. لا نحفظ موقعك على خوادمنا.</p>
      <div class="row"><button class="btn btn-primary btn-lg" type="button" data-act="locate">${I('locate')}حدّد موقعي</button></div>
      <p><a href="/?v=cats">أو تصفّح حسب التصنيف</a></p></div>`;
  } else if (mode === 'near' || (sort === 'near' && state.geo)) {
    extra = `<div class="geo-bar"><span>${I('locate', 'sm')}المسافات من موقعك ${geoStale() ? 'السابق' : 'الحالي'}</span><button class="btn btn-soft" type="button" data-act="locate">${I('refresh', 'sm')}تحديث موقعي</button></div>`;
    if (geoStale() && !state.geoTried) { state.geoTried = true; locate(true); }
  } else if (sort === 'near') {
    extra = `<div class="geo-bar"><span>${I('locate', 'sm')}لم يُحدَّد موقعك، فالقائمة غير مرتّبة بالمسافة</span><button class="btn btn-soft" type="button" data-act="locate">${I('locate', 'sm')}حدّد موقعي</button></div>`;
  }
  if (mode === 'near') {
    const nk = nearKind(p.e);
    // الصيدلية: المناوبة اليوم أولاً (ليلاً هي المفتوحة)؛ المشفى والطبيب: رقم الإسعاف فوق القائمة
    // v1.27.3 (طلب مجيد 20/12): صندوق المناوبة لا يسبق النتائج؛ يُوضع بعد أول خمس صيدليات قريبة
    state.dutyAfter = !!(nk && nk.k === 'pharmacy');
    if (nk && (nk.k === 'hospital' || nk.k === 'doctor')) { const sos = emergencyFor('اسعاف'); if (sos.length) extra = sosHtml(sos, true) + extra; }
    if (nk && !waitGeo && list.length && !list.some((it) => it.y)) extra += `<p class="notice">لا مواقع محددة بعد لـ«${nk.n}» في الدليل، فهذه أرقامهم دون ترتيب بالمسافة:</p>`;
    extra = nearChips(p) + (waitGeo ? '' : specBar) + extra;
  }
  // اقتراحات: تصنيفات وأحياء تطابق كلمة البحث، وعدد النتائج في نواحي حماة إن وُجد
  const sug = [];
  if (sq && specHits.length) {
    const area = p.a || sq.area;
    sug.push(`<a href="${esc(specHref(sq.spec.k, area, specRural))}">${sq.spec.ic} أطباء ${esc(sq.spec.n)}${area ? ` — ${esc(area)}` : ''} <small>(${fmtNum(specHits.length)})</small></a>`);
  }
  if (p.q && !p.c) {
    for (const id of res.cats || []) {
      const c = state.catById.get(id);
      if (c && cc.get(c.i)) sug.push(`<a href="${catHref(c.i, rural)}">${c.ic} كل ${esc(c.n)} <small>(${fmtNum(cc.get(c.i))})</small></a>`);
    }
  }
  if (p.q && !p.a) {
    for (const n of res.areas || []) {
      const k = state.allAreaCounts.get(n);
      if (k) sug.push(`<a href="${areaHref(n)}">📍 كل أنشطة ${esc(state.ruralNames.has(n) ? n : areaTitle(n))} <small>(${fmtNum(k)})</small></a>`);
    }
  }
  if (mode === 'search' && p.q && state.hasRural && !res.phone && !res.widened) {
    const rr = state.index.search(p.q, { cat: p.c, scope: 'rural', noFuzzy: true }).results.length;
    if (rr) sug.push(`<a href="/?v=rural&q=${encodeURIComponent(p.q)}${p.c ? `&c=${p.c}` : ''}">🌾 ${nResults(rr)} في نواحي حماة</a>`);
  }
  if (mode !== 'near') extra += specBar;
  // اسم بلدة ريفية بحرفه («سلمية»): عرض بوابتها أولاً بدل نتائج المدينة المتشابهة بالاسم
  if (mode === 'search' && p.q && !p.a) {
    const qn = normalize(p.q).replace(/^(حي|بلده|مدينه)\s+/, '');
    const town = [...state.ruralNames].find((n) => normalize(n) === qn && state.ruralAreaCounts.get(n));
    if (town) extra += `<a class="portal" href="${areaHref(town)}" data-nav="rural"><span class="em" aria-hidden="true">🌾</span><span class="txt"><b>${esc(town)} — نواحي حماة</b><small>${nItems(state.ruralAreaCounts.get(town))} · عرض كل أنشطتها</small></span>${I('chev')}</a>`;
  }
  if (sug.length) extra += `<div class="cat-suggest">${sug.join('')}</div>`;
  if (res.fuzzy && list.length) extra += `<p class="notice">لم نجد تطابقاً تاماً، إليك أقرب النتائج:</p>`;
  if (res.phone) extra += `<p class="notice">نتائج البحث بالرقم:</p>`;
  if (res.widened) extra += `<p class="notice">🌾 لا نتائج في المدينة؛ هذه من نواحي حماة:</p>`;
  const pharmacyView = p.c && /صيدلي/.test((state.catById.get(p.c) || {}).n || '');
  if (mode === 'search' && (pharmacyView || (p.q && /مناوب/.test(normalize(p.q))))) extra = dutyHtml() + extra;
  // «صيدلية» أو «القصور» وحدها كلمة عامة لا اسم محل: نتائجها هي المطلوبة، ولا يسبقها «غير مضاف بعد»
  const generic = list.length > 0 && !normalize(p.q).includes(' ') && (res.cats || []).length + (res.areas || []).length > 0;
  const nameHits = mode === 'search' && p.q && !res.phone && !generic ? nearNameHits(p.q, list) : [];
  if (nameHits.length) extra = nearNameHtml(nameHits) + extra;
  const sos = p.q ? emergencyFor(p.q) : [];
  if (sos.length) extra = sosHtml(sos, true) + extra;

  view.innerHTML = `<div class="results-head">
      <div class="results-title"><a class="back" href="/" data-act="back" aria-label="رجوع">${I('back')}</a><h2>${title}</h2>${waitGeo ? '' : `<span class="count">${nResults(list.length)}</span>`}</div>
      ${waitGeo ? '' : filters}
    </div>
    ${extra}
    ${waitGeo ? '' : p.m && mode !== 'favs' ? '<div class="map-box" id="map"></div>' : '<div class="list" id="list"></div><div class="sentinel" id="sentinel"></div>'}`;

  // الاختصاص المختار قد يكون خارج الشاشة في الشريط الأفقي
  const on = $('#spec-chips .on');
  if (on && p.t) { const box = on.parentElement; box.scrollLeft += on.getBoundingClientRect().left - box.getBoundingClientRect().left - (box.clientWidth - on.offsetWidth) / 2; }

  if (waitGeo) return;
  if (p.q && !res.phone) noteSearch(p.q, () => Math.max(state.index.search(p.q).results.length, specHits.length));
  if (!list.length) {
    ($('#list') || $('#map')).outerHTML = nameHits.length ? '' : emptyState(mode, p);
    return;
  }
  if (p.m && mode !== 'favs') renderMap(list);
  else {
    appendPage();
    if (mode === 'near' && state.dutyAfter) {
      const d = dutyHtml(), kids = $('#list').children;
      if (d) { if (kids.length > 5) kids[4].insertAdjacentHTML('afterend', d); else $('#list').insertAdjacentHTML('beforeend', d); }
    }
    io.disconnect();
    io.observe($('#sentinel'));
  }
}

function emptyState(mode, p) {
  if (mode === 'near') {
    return `<div class="empty"><div class="big">📍</div><h3>لا نتائج${p.a ? ` في ${esc(p.a)}` : ''}</h3><p>لم نجد في الدليل ما يطابق اختيارك بعد. وإن كنت تعرف مكاناً قريباً فأضفه ليجده غيرك.</p>
    <div class="row"><a class="btn btn-primary" href="#add">${I('plus', 'sm')}أضفه إلى الدليل</a><a class="btn btn-soft" href="/?v=near">كل الأماكن</a></div></div>`;
  }
  if (mode === 'favs') {
    return `<div class="empty"><div class="big">🤍</div><h3>لا توجد مفضّلة بعد</h3><p>اضغط على القلب بجانب أي نشاط لتجده هنا بسرعة في المرة القادمة.</p><div class="row"><a class="btn btn-primary" href="/">تصفّح الدليل</a></div></div>`;
  }
  const qph = /^[\d\s+\-()٠-٩]{7,20}$/.test(p.q || '') ? normalizePhone(p.q) : '';   // البحث برقم: الإضافة المباشرة تحفظ الرقم نفسه لا تضعه اسماً
  const adminHref = qph ? `/admin/#new?phone=${encodeURIComponent(qph)}&quick=1` : `/admin/#new?name=${encodeURIComponent((p.q || '').slice(0, 160))}`;
  return `<div class="empty"><div class="big">🔎</div><h3>${p.q ? `لم نجد «${esc(p.q)}»` : 'لا أنشطة هنا بعد'}</h3><p>جرّب ${p.q ? 'كلمة أخرى أو ' : ''}تصنيفاً أعمّ. وإن كنت تعرف نشاطاً مناسباً، ساعد غيرك بإضافته للدليل.</p>
    <div class="row"><a class="btn btn-primary" href="#add">${I('plus', 'sm')}أضفه إلى الدليل</a>${adminOn() ? `<a class="btn btn-gold" href="${adminHref}">${I('edit', 'sm')}${qph ? 'إضافة الرقم مباشرة' : 'إضافة مباشرة'} (إدارة)</a>` : ''}<a class="btn btn-soft" href="/">الرئيسية</a></div></div>`;
}

function appendPage() {
  const listEl = $('#list');
  if (!listEl) return;
  const next = state.list.slice(state.shown, state.shown + PAGE);
  listEl.insertAdjacentHTML('beforeend', next.map((it) => card(it, state.terms)).join(''));
  state.shown += next.length;
}

const io = new IntersectionObserver((entries) => {
  if (entries.some((e) => e.isIntersecting) && state.shown < state.list.length) appendPage();
}, { rootMargin: '800px 0px' });

// سجل البحث (log_search): ما بحث عنه الزائر فعلاً، لا أجزاء الكلمات أثناء الكتابة («ميساء ال» قبل «ميساء»).
// يُسجَّل البحث الأخير عند «بحث» في لوحة المفاتيح، أو فتح نتيجة أو الاتصال بها، أو تركه إلى بحث آخر أو صفحة أخرى،
// أو إغلاق الصفحة (فتُسجَّل البحوث بلا نتيجة أيضاً). n دالة: العدد في كل الأنشطة يُحسب عند الإرسال فقط.
let pendingSearch = null;
function flushSearchLog() {
  const p = pendingSearch;
  pendingSearch = null;
  if (!p || p.q === state.lastLogged) return;
  state.lastLogged = p.q;
  rpc('log_search', { q: p.q, results: p.n() }, { keepalive: true }).catch(() => {});
}
function noteSearch(q, n) {
  const t = (q || '').trim();
  const prev = pendingSearch && pendingSearch.q;
  // ما زال يكتب أو يمحو الكلمة نفسها: يُستبدل البحث المعلّق بلا تسجيل. بحث مختلف: يُسجَّل السابق أولاً
  if (prev && prev !== t && !t.startsWith(prev) && !prev.startsWith(t)) flushSearchLog();
  pendingSearch = t.length >= 2 ? { q: t, n } : null;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSearchLog(); });

// ─────────────── الخريطة (تُحمَّل عند الطلب) ───────────────

let leafletPromise;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!leafletPromise) {
    leafletPromise = new Promise((resolve, reject) => {
      // من مجلد الموقع نفسه (Leaflet 1.9.4 الرسمي): لا يتعطل الخريطة إن حُجب cdnjs لدى بعض المزودين
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = '/assets/vendor/leaflet/leaflet.css';
      document.head.append(css);
      const js = document.createElement('script');
      js.src = '/assets/vendor/leaflet/leaflet.js';
      js.onload = () => resolve(window.L);
      // فشل التحميل لا يُحفظ، فتعيد المحاولة التالية الطلب من جديد
      js.onerror = (err) => { leafletPromise = null; css.remove(); js.remove(); reject(err); };
      document.head.append(js);
    });
  }
  return leafletPromise;
}

const MAP_MAX = 2500;   // أكثر من ذلك يبطئ الجوال
async function renderMap(list) {
  const box = $('#map');
  box.innerHTML = '<div class="empty"><p>جارٍ تحميل الخريطة…</p></div>';
  let L;
  try { L = await loadLeaflet(); } catch {
    box.innerHTML = '<div class="empty"><div class="big">🗺️</div><p>تعذّر تحميل الخريطة. تحقق من الاتصال.</p></div>';
    return;
  }
  if (!document.body.contains(box)) return;
  box.innerHTML = '';
  const map = L.map(box, { preferCanvas: true, zoomControl: true, attributionControl: true }).setView([35.1318, 36.7578], 13);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
  }).addTo(map);
  const pts = list.filter((it) => it.y);
  const brand = getComputedStyle(document.documentElement).getPropertyValue('--brand').trim() || '#0e5e55';
  const bounds = [];
  const shown = pts.slice(0, MAP_MAX);
  for (const it of shown) {
    const cat = catOf(it);
    const mk = L.circleMarker([it.y, it.x], { radius: 7, weight: 2, color: '#fff', fillColor: it.f ? '#c08f2e' : brand, fillOpacity: 1 });
    mk.bindPopup(`<div class="map-pop" dir="rtl"><b>${esc(it.n)}</b><small>${cat ? cat.ic + ' ' + esc(cat.n) : ''}</small><button type="button" data-open="${it.i}">التفاصيل والاتصال</button></div>`);
    mk.addTo(map);
    bounds.push([it.y, it.x]);
  }
  if (state.geo) {
    L.circleMarker([state.geo.lat, state.geo.lng], { radius: 9, weight: 3, color: '#fff', fillColor: '#2563eb', fillOpacity: 1 }).addTo(map).bindTooltip('أنت هنا');
  }
  if (bounds.length) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 });
  if (shown.length < list.length) {
    const why = [pts.length < list.length && 'بعضها بلا موقع محدد بعد', shown.length < pts.length && 'الخريطة تعرض أول 2,500 موقع'].filter(Boolean).join('، و');
    box.insertAdjacentHTML('afterend', `<p class="notice" style="margin-top:10px">تظهر على الخريطة ${fmtNum(shown.length)} من أصل ${nResults(list.length)} (${why}).</p>`);
  }
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-open]');
    if (b) go({ l: Number(b.dataset.open) }, { keep: true });
  });
}

// ─────────────── النوافذ المنبثقة ───────────────

let openSheetKey = null;
let sheetEls = null;
let lastFocus = null;

function showSheet(key, title, body, { label } = {}) {
  if (sheetEls) removeSheetEls();
  lastFocus = document.activeElement;
  const bd = document.createElement('div');
  bd.className = 'backdrop';
  const sh = document.createElement('div');
  sh.className = 'sheet';
  sh.setAttribute('role', 'dialog');
  sh.setAttribute('aria-modal', 'true');
  sh.setAttribute('aria-label', label || title.replace(/<[^>]+>/g, ''));
  sh.tabIndex = -1;
  sh.innerHTML = `<div class="grab" aria-hidden="true"></div><div class="sheet-head"><h2>${title}</h2><button class="icon-btn" type="button" data-act="close" aria-label="إغلاق">${I('x')}</button></div><div class="sheet-body">${body}</div>`;
  document.body.append(bd, sh);
  document.documentElement.style.overflow = 'hidden';
  requestAnimationFrame(() => { bd.classList.add('show'); sh.classList.add('show'); });
  sh.focus({ preventScroll: true });
  bd.addEventListener('click', closeSheet);
  enableSwipe(sh);
  openSheetKey = key;
  sheetEls = { bd, sh };
  return sh;
}

function removeSheetEls() {
  const { bd, sh } = sheetEls;
  bd.classList.remove('show');
  sh.classList.remove('show');
  setTimeout(() => { bd.remove(); sh.remove(); }, 320);
  sheetEls = null;
}

// عنوان الدليل ووصفه الأصليان ثابتان: الخادم يخدم صفحة كل نشاط/تصنيف بعنوانها (معاينة الروابط) فلا يُؤخذ العنوان الافتراضي من الصفحة
const BASE_TITLE = 'دليل حماة — أرقام وعناوين حماة بين يديك';
const metaDesc = document.querySelector('meta[name="description"]');
const BASE_DESC = 'دليل حماة: ابحث عن أرقام وعناوين العيادات والصيدليات والمشافي والمطاعم والمحلات والخدمات في مدينة حماة، واتصل أو راسل بلمسة واحدة.';
let pageTitle = BASE_TITLE;

/** عنوان التبويب والوصف يتبعان الشاشة: «صيدليات في حماة — دليل حماة»، «نواحي حماة · سلمية»، «نتائج «…»» */
function updateHead(p, rural) {
  const c = p.c ? state.catById.get(p.c) : null;
  let title = BASE_TITLE;
  let desc = BASE_DESC;
  if (rural) {
    const what = [c && c.n, p.a].filter(Boolean).join(' · ');
    title = p.q ? `نتائج «${p.q}» في نواحي حماة — دليل حماة` : `${what ? what + ' في ' : ''}نواحي حماة — دليل حماة`;
    desc = `أرقام وعناوين ${what || 'البلدات والقرى'} في نواحي حماة${what ? '' : ': سلمية ومصياف والسقيلبية ومحردة وغيرها'}. اتصل أو راسل بلمسة واحدة.`;
  } else if (p.q) {
    title = `نتائج «${p.q}» — دليل حماة`;
  } else if (c) {
    const cn = p.t ? `أطباء ${specOf(p.t).n}` : c.n;
    title = `${cn} في حماة — دليل حماة`;
    desc = p.t ? `أرقام وعناوين ${cn} في مدينة حماة: ابحث واتصل أو راسل بلمسة واحدة.` : `أرقام وعناوين ${c.n} في مدينة حماة${state.counts.get(c.i) ? ` (${nItems(state.counts.get(c.i))})` : ''}: ابحث واتصل أو راسل بلمسة واحدة.`;
  } else if (p.a) {
    title = `أنشطة ${areaTitle(p.a)} في حماة — دليل حماة`;
    desc = `أرقام وعناوين العيادات والصيدليات والمحلات والخدمات في ${areaTitle(p.a)} بمدينة حماة.`;
  } else if (p.v === 'cats') {
    title = 'تصنيفات دليل حماة';
  } else if (p.v === 'near') {
    const nk = nearKind(p.e);
    title = nk ? `أقرب ${nk.n} إليك — دليل حماة` : 'الأقرب إليك — دليل حماة';
  }
  pageTitle = title;
  if (!openSheetKey) document.title = title;
  if (metaDesc) metaDesc.content = desc;
}

function hideSheet() {
  if (sheetEls) removeSheetEls();
  openSheetKey = null;
  document.title = pageTitle;
  document.documentElement.style.overflow = '';
  if (lastFocus && document.body.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
}

function enableSwipe(sh) {
  let y0 = null;
  let dy = 0;
  sh.addEventListener('touchstart', (e) => {
    const body = sh.querySelector('.sheet-body');
    if (body.scrollTop > 0 || window.innerWidth >= 700) return;
    y0 = e.touches[0].clientY;
    dy = 0;
  }, { passive: true });
  sh.addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    if (dy > 0) { sh.style.transition = 'none'; sh.style.transform = `translateY(${dy}px)`; }
  }, { passive: true });
  sh.addEventListener('touchend', () => {
    if (y0 === null) return;
    sh.style.transition = '';
    sh.style.transform = '';
    if (dy > 110) closeSheet();
    y0 = null;
  });
}

document.addEventListener('keydown', (e) => {
  if (!sheetEls) return;
  if (e.key === 'Escape') { e.preventDefault(); closeSheet(); }
  if (e.key === 'Tab') {
    const f = [...sheetEls.sh.querySelectorAll('a[href],button:not([disabled]),input,select,textarea,[tabindex="0"]')].filter((x) => x.offsetParent);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
});

// ─────────────── نافذة «وصلتكم رسالة من الدليل؟» (/?l=ID&w=1#p=الرقم) ───────────────

/** الجهاز الذي أُرسلت منه رسالة التوثيق إلى رقم: يُعدّ جهاز المرسل لا صاحب الرقم (ذاكرة محلية، 60 يوماً، لا تُرسل لأحد) */
const WASENT_KEY = 'dh:wasent';
function markSent(id, ph) {
  const m = store.get(WASENT_KEY, {}) || {};
  const cut = Date.now() - 60 * 86400000;
  for (const k of Object.keys(m)) if (!(m[k] > cut)) delete m[k];
  m[`${id}:${ph}`] = Date.now();
  store.set(WASENT_KEY, m);
}
const sentHere = (id, ph) => !!((store.get(WASENT_KEY, {}) || {})[`${id}:${ph}`]);

/** رسالة واتساب الجاهزة من صاحب الرقم إلى الإدارة (وصولها من الرقم نفسه يثبت الملكية) ورابطها يعلّم البلاغ مؤكَّداً في الإدارة */
const OB_WA = {
  ok: (it, ph) => `موافق على نشر وتوثيق «${it.n}» (#${it.i}) بالرقم ${formatPhone(ph)} في دليل حماة`,
  edit: (it, ph) => `طلب تعديل بيانات «${it.n}» (#${it.i}) بالرقم ${formatPhone(ph)} في دليل حماة`,
  rm: (it, ph) => `الرقم خطأ، يرجى حذف الرقم ${formatPhone(ph)} من بطاقة «${it.n}» (#${it.i})`,
  card: (it, ph) => `البطاقة غير صحيحة، يرجى حذف بطاقة «${it.n}» (#${it.i}) نهائياً (رقمي ${formatPhone(ph)})`,
};
// kind: نوع رابط #sig في الإدارة (ok|edit|rm)؛ say: نص الرسالة من OB_WA (افتراضياً kind)
function ownerWaBtn(it, ph, kind, text = '', say = kind) {
  const wa = (state.settings.contact || {}).whatsapp;
  if (!wa) return '';
  const msg = `${OB_WA[say](it, ph)}${text ? `\n${text}` : ''}\n${location.origin}/admin/#sig?l=${it.i}&p=${ph}&k=${kind}`;
  return `<p class="ob-note"><b>خطوة أخيرة لازمة:</b> أرسلوا هذه الرسالة الجاهزة من واتساب هذا الرقم؛ وصولها من رقمكم هو ما يثبت أنكم أصحابه فيُعتمد الطلب.</p>
    <a class="btn btn-wa btn-block" href="${waHref(wa, msg)}" target="_blank" rel="noopener">${I('wa', 'sm')}أرسلوا التأكيد عبر واتساب</a>`;
}

// زر «مشكلة أو اقتراح تطوير؟ راسلنا 🤍» ظاهر في كل صفحات الروابط الخارجية (رقم واتساب الدليل من settings.contact)
function supportBtn(extra = '') {
  const wa = (state.settings.contact || {}).whatsapp;
  if (!wa) return '';
  return `<a class="btn btn-wa btn-block support-btn${extra}" href="${waHref(wa, 'السلام عليكم، أحتاج مساعدة في دليل حماة')}" target="_blank" rel="noopener">${I('wa', 'sm')}مشكلة أو اقتراح تطوير؟ راسلنا 🤍</a>`;
}

/** صندوق صاحب الرقم تحت البطاقة: «أنا صاحب الرقم» وأربعة خيارات مباشرة (v1.15.8): موافق وتوثيق (والموقع صحيح)، تعديل وإضافة الموقع،
 *  الرقم خطأ (إزالته من البطاقة)، البطاقة غير صحيحة (حذفها كاملة). بلا رقم في الرابط وفي البطاقة أكثر من رقم: يختار رقمه أولاً.
 *  الجهاز الذي أُرسلت منه الرسالة (المرسل) يرى الخيارات نفسها مع تنبيه، وتُعلَّم طلباته «من جهاز المرسل» (data-sender) فلا تُخفي رقماً. */
function ownerBoxHtml(it, ph) {
  const phones = it.p || [];
  if (!phones.length) return '';
  const sel = phones.includes(ph) ? ph : phones.length === 1 ? phones[0] : '';
  if (!sel) {
    return `<div class="owner-box" data-ob="1"><p><b>وصلتكم رسالة من «دليل حماة»؟</b> اختاروا الرقم الذي وصلته الرسالة:</p>
      ${phones.map((p) => `<button class="btn btn-soft btn-block" type="button" data-act="ob-pick" data-ph="${esc(p)}"><bdi dir="ltr">${esc(formatPhone(p))}</bdi></button>`).join('')}${supportBtn()}</div>`;
  }
  const sender = sentHere(it.i, sel);
  const only = phones.length === 1;
  const hasMap = !!mapHref(it);
  return `<div class="owner-box" data-ob="1" data-ph="${esc(sel)}"${sender ? ' data-sender="1"' : ''}>
    <p><b>أنا صاحب الرقم <bdi dir="ltr">${esc(formatPhone(sel))}</bdi></b></p>
    <p class="ob-note" style="margin-top:0">البطاقة أعلاه كما تظهر للناس في «دليل حماة». اختاروا:</p>
    <button class="btn btn-primary btn-lg btn-block" type="button" data-act="ob-ok">${I('check', 'sm')}موافق — انشروا ووثّقوا${hasMap ? '، والموقع صحيح' : ''}</button>
    <button class="btn btn-soft btn-block" type="button" data-act="ob-edit">${I('edit', 'sm')}تعديل البيانات وإضافة الموقع الصحيح</button>
    <button class="btn btn-danger btn-block" type="button" data-act="ob-del">${I('x', 'sm')}الرقم خطأ — أزيلوه من البطاقة</button>
    <button class="btn btn-danger btn-block" type="button" data-act="ob-delcard">${I('trash', 'sm')}البطاقة غير صحيحة — احذفوها نهائياً</button>
    <p class="ob-note">الخيارات لهذا الرقم${only ? '، وهو الرقم الوحيد في البطاقة فإزالته تحذفها' : '، وتبقى بقية أرقام البطاقة إلا إن طلبتم حذفها كاملة'}. بعد الاختيار تُرسلون رسالة واتساب جاهزة من رقمكم إلى الإدارة لإثبات أنكم أصحابه، ثم تعتمده الإدارة.</p>
    ${supportBtn()}
    ${sender ? '<p class="ob-note">⚠️ أُرسلت رسالة التوثيق إلى هذا الرقم من هذا الجهاز: إن لم تكونوا أصحابه فلا تختاروا شيئاً. الطلب من هنا لا يُعتمد إلا بعد وصول تأكيد واتساب من الرقم نفسه.</p>' : ''}
  </div>`;
}

function ownerBoxState(ob, big, title, text, extra = '') {
  ob.innerHTML = `<div class="ob-state"><div class="big" aria-hidden="true">${big}</div><p><b>${title}</b></p><p>${text}</p>${extra}</div>`;
}

const OB_ERR = {
  rate: 'تجاوزتم الحد اليومي للطلبات من هذا الاتصال. حاولوا غداً أو راسلونا من «إبلاغ».',
  gone: 'هذا النشاط لم يعد منشوراً في الدليل.',
  phone_gone: 'هذا الرقم لم يعد في البطاقة، فلا يلزم شيء.',
  details: 'اكتبوا ما تريدون تعديله.',
};

/** إشارة صاحب الرقم إلى الإدارة (owner_signal، migration 0021): approve أو edit. لا تغيّر البطاقة؛ الإدارة تقرّر. */
async function ownerSignal(ob, it, ph, kind, text, say = '') {
  const sender = ob.dataset.sender === '1';
  ob.innerHTML = '<p>جارٍ الإرسال…</p>';
  let r = null;
  try { r = await rpc('owner_signal', { p_listing: it.i, p_phone: ph, p_kind: kind, p_text: text || null, p_sender: sender }); } catch { /* انقطاع الاتصال */ }
  const wa = ownerWaBtn(it, ph, kind === 'approve' ? 'ok' : 'edit', kind === 'edit' && !say ? text : '', say || (kind === 'approve' ? 'ok' : 'edit'));
  if (!r || !r.ok) {
    ownerBoxState(ob, '⚠️', 'تعذّر الإرسال', (OB_ERR[r && r.error] || 'تعذّر الاتصال. تحققوا من الإنترنت وحاولوا مجدداً.') + (wa && !(r && r.error) ? ' أو أرسلوا طلبكم برسالة واتساب مباشرة:' : ''),
      `${!(r && r.error) ? wa : ''}<button class="btn btn-soft btn-block" type="button" data-act="ob-back">رجوع</button>`);
    return;
  }
  if (kind === 'approve') {
    ownerBoxState(ob, '✅', r.dup ? 'وصلت موافقتكم من قبل' : 'شكراً لكم، وصلت موافقتكم 🌿',
      `سيوثّق الدليل الرقم <bdi dir="ltr">${esc(formatPhone(ph))}</bdi> ونشاط «${esc(it.n)}» بعد وصول تأكيدكم ومراجعة الإدارة، وتظهر عليه علامة «موثّق».`, wa);
  } else if (say === 'card') {
    ownerBoxState(ob, '🗑', r.dup ? 'طلب الحذف وصل من قبل' : 'وصل طلب حذف البطاقة، شكراً لكم 🌿', 'ستحذفها الإدارة بعد وصول تأكيدكم. نعتذر عن الإزعاج.', wa);
  } else {
    ownerBoxState(ob, '✏️', r.dup ? 'طلب التعديل وصل من قبل' : 'وصل طلب التعديل، شكراً لكم 🌿', 'ستراجعه الإدارة وتحدّث البطاقة بعد وصول تأكيدكم.', wa);
  }
}

/** موقع المحل من جوال صاحبه وهو فيه: يُرسل سطراً في طلب التعديل (لا يُحفظ على الجهاز)، والإدارة تعتمده بزر «اعتماد الموقع».
 *  صيغة السطر ثابتة لأن الإدارة تقرؤها (LOC_RE في admin.js وowner.js). */
const locLine = (p) => `📍 موقع المحل: ${p.lat.toFixed(6)},${p.lng.toFixed(6)} (دقة ±${Math.round(p.acc)} م)`;
const SHOP_LOC_HTML = `<div class="ob-loc" style="border:1px dashed var(--line);border-radius:14px;padding:10px 12px;margin:4px 0 12px">
      <p style="margin:0 0 4px"><b>📍 موقع المحل على الخريطة</b> <em>(اختياري)</em></p>
      <p class="ob-note" style="margin:0 0 8px">⚠️ اضغطوا الزر وأنتم <b>داخل المحل أو المعمل أو العيادة أو الصيدلية نفسها</b>، لا في البيت ولا في الطريق: موقع جوالكم في هذه اللحظة هو ما سيظهر للناس على الخريطة.</p>
      <label style="display:flex;gap:8px;align-items:center;margin:0 0 8px;font-weight:600"><input type="checkbox" name="inshop" style="width:22px;height:22px;flex:none">أنا الآن داخل المحل</label>
      <button class="btn btn-soft btn-block" type="button" data-act="ob-loc">📍 أرسل موقع المحل الآن</button>
      <p class="ob-loc-st" aria-live="polite" style="margin:6px 0 0"></p>
      <input type="hidden" name="loc">
    </div>`;
function shopLocate(f) {
  const st = f.querySelector('.ob-loc-st');
  const btn = f.querySelector('[data-act="ob-loc"]');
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
      ? `حُدّد الموقع لكن بدقة ضعيفة (±${fmtNum(Math.round(p.acc))} م). شغّلوا «الموقع الدقيق» في الجوال وقفوا قرب الباب ثم أعيدوا، أو أرسلوه كما هو.`
      : `✓ حُدّد موقع المحل (دقة ±${fmtNum(Math.round(p.acc))} م). سيُرسل مع طلب التعديل.`, p.acc > 100);
    f.querySelector('.form-error').hidden = true;
  }, (err) => {
    btn.disabled = false;
    say(err.code === 1 ? 'لم يُسمح باستعمال الموقع. اسمحوا به من إعدادات المتصفح ثم أعيدوا.' : 'تعذّر تحديد الموقع. شغّلوا الموقع (GPS) في الجوال ثم أعيدوا.', true);
  }, { enableHighAccuracy: true, timeout: 25000, maximumAge: 0 });
}

function ownerEditForm(ob, it, ph) {
  ob.innerHTML = `<p><b>تعديل بيانات «${esc(it.n)}»</b></p>
    <form id="ob-edit" novalidate>
      <label class="field"><span>اسم النشاط</span><input class="input" name="name" maxlength="160" value="${esc(it.n)}"></label>
      <label class="field"><span>الرقم</span><input class="input" name="phone" inputmode="tel" dir="ltr" maxlength="20" value="${esc(ph)}"></label>
      <label class="field"><span>العنوان</span><input class="input" name="address" maxlength="400" value="${esc(it.d || '')}" placeholder="الشارع، جانب… (بلا اسم الحي)"></label>
      ${SHOP_LOC_HTML}
      <label class="field"><span>ملاحظة <em>(اختياري)</em></span><textarea class="input" name="note" maxlength="500" rows="2" placeholder="مثال: الاسم الصحيح… / رقم إضافي… / تغيّر العنوان إلى…"></textarea></label>
      <div class="form-error" hidden></div>
      <button class="btn btn-primary btn-lg btn-block" type="submit">${I('check', 'sm')}إرسال التعديل</button>
      <button class="btn btn-soft btn-block" type="button" data-act="ob-back">رجوع</button>
    </form>`;
  ob.querySelector('input[name=name]').focus();
}

/** نص طلب التعديل: ما تغيّر فقط، والملاحظة. يصل إلى «البلاغات» بنوع owner_edit */
function ownerEditText(it, ph, fd) {
  const v = (k) => String(fd.get(k) || '').replace(/\s+/g, ' ').trim();
  const lines = [];
  if (v('name') && v('name') !== it.n) lines.push(`الاسم: ${it.n} ← ${v('name')}`);
  if (v('phone') && normalizePhone(v('phone')) !== ph) lines.push(`الرقم: ${ph} ← ${normalizePhone(v('phone'))}`);
  if (v('address') !== (it.d || '')) lines.push(`العنوان: ${it.d || '—'} ← ${v('address') || '—'}`);
  if (v('note')) lines.push(`ملاحظة: ${v('note')}`);
  if (v('loc')) lines.push(v('loc'));
  return lines.join('\n');
}

// «جيران العنوان» (v1.28.0): أقرب صيدلية، ثم المعلم المذكور في العنوان، ثم الشارع محلاً بعد محل، ثم الأقرب على الخريطة.
// تُحسب الروابط مرة واحدة عند فتح أول بطاقة، وتعمل دون إنترنت
let nbFor = null; let nbFn = null;
async function drawNeighbors(id) {
  let groups; let it;
  try {
    const { buildNeighbors } = await import('./neighbors.js?v=6');
    if (nbFor !== state.items) { nbFor = state.items; nbFn = buildNeighbors(state.items, state.ruralNames, state.areas.map((a) => a.n)); }
    it = state.byId.get(id);   // من القائمة نفسها التي بُني منها: المزامنة قد تستبدلها كلها بعد فتح النافذة
    groups = (await nbFn)(it);
  } catch { return; }
  const box = $(`[data-nb="${id}"]`);
  if (!box || !groups.length) return;
  const near = groups.find((g) => g.type === 'pharm'); groups = groups.filter((g) => g !== near);
  const STEP = 4; const MORE = 20;
  const row = (x, note = '', mark = false) => { const c = catOf(x); return `<a class="nb${mark ? ' mark' : ''}" href="/?l=${x.i}"><span aria-hidden="true">${mark ? '📌' : c ? c.ic : '📍'}</span><span class="grow"><b>${esc(splitName(x.n)[0])}</b>${mark || !c ? '' : `<small>${esc(c.n)}</small>`}</span>${note ? `<small class="far">${note}</small>` : ''}</a>`; };
  const more = (k, n, text) => (n > 0 ? `<button class="nb-more" type="button" data-more="${k}">${text} (${fmtNum(n)})</button>` : '');
  const title = (g) => (g.self ? 'يذكرونه في عناوينهم' : g.mark ? `عند ${splitName(g.mark.n)[0]}` : g.type === 'mark' ? `عند ${g.label}` : g.type === 'road' ? `${g.label}، محلاً بعد محل` : g.type === 'place' ? `في ${g.label}` : g.type === 'near' ? 'الأقرب إليه على الخريطة' : `من ${areaTitle(g.label)}`);
  // ما يظهر من كل مجموعة: [من، إلى) ويتّسع بالأزرار
  const views = groups.map((g) => (g.type === 'road' && g.at >= 0 ? { a: Math.max(0, g.at - STEP), b: g.at + STEP } : { a: 0, b: g.type === 'road' ? STEP * 2 : MORE }));
  const inside = (g, v) => {
    const n = g.items.length; const rows = g.items.slice(v.a, v.b).map((x, i) => row(x, g.far ? fmtDistance(g.far[v.a + i]) : ''));
    if (g.type === 'road' && g.at >= 0) rows.splice(g.at - v.a, 0, `<div class="nb here"><span aria-hidden="true">📍</span><span class="grow"><b>${esc(splitName(it.n)[0])}</b><small>أنت هنا</small></span></div>`);
    const loose = g.loose && g.loose.length ? (v.loose ? `<p class="nb-sub">في الشارع نفسه، ولم يُحدَّد ترتيبها بعد</p>${g.loose.slice(0, v.loose).map((x) => row(x)).join('')}${more('loose', g.loose.length - v.loose, 'المزيد')}` : more('loose', g.loose.length, 'في الشارع نفسه بلا ترتيب')) : '';
    return `${g.mark ? row(g.mark, '', true) : ''}${more('a', v.a, 'المزيد قبله')}${rows.join('')}${more('b', n - v.b, g.at >= 0 ? 'المزيد بعده' : 'المزيد')}${loose}`;
  };
  // الصيدليات هي المرجع الأساسي لعناوين المدينة: أقربها إلى البطاقة في سطر واحد
  const pharm = near ? `<a class="nb-g nb" href="/?l=${near.items[0].i}"><span aria-hidden="true">💊</span><span class="grow"><b>${esc(splitName(near.items[0].n)[0])}</b><small>${near.mid ? 'أقرب صيدلية إلى موقعه التقريبي' : it.c === 4 ? 'أقرب صيدلية أخرى' : 'أقرب صيدلية'}</small></span>${near.mid ? '' : `<small class="far">${fmtDistance(near.far[0])}${near.about ? ' تقريباً' : ''}</small>`}</a>` : '';
  box.className = 'block';
  box.innerHTML = `<p class="block-title">جيرانه</p>${pharm}${groups.slice(0, 5).map((g, i) => {
    const n = g.items.length + (g.loose ? g.loose.length : 0);
    return `<details class="nb-g${g.type === 'road' ? ' road' : ''}" data-g="${i}"${i === 0 || (g.type === 'road' && g.at >= 0) ? ' open' : ''}><summary>${esc(title(g))}${n && g.type !== 'near' && g.type !== 'area' ? ` <span class="meta">(${fmtNum(n)})</span>` : ''}</summary><div>${inside(g, views[i])}</div></details>`;
  }).join('')}`;
  box.onclick = (e) => {
    const b = e.target.closest('[data-more]'); if (!b) return;
    const d = b.closest('[data-g]'); const i = Number(d.dataset.g); const v = views[i]; const k = b.dataset.more;
    if (k === 'a') v.a = Math.max(0, v.a - MORE); else v[k] = (v[k] || 0) + MORE;
    d.lastElementChild.innerHTML = inside(groups[i], v);
  };
}

/** البرامج المستقلة (docs/PROGRAMS.md): كل برنامج يصف نفسه في settings.prog_<اسمه>، ولا يعرف الدليل عنه شيئاً غير ذلك.
 *  {on, path, icon, cats, open, ask, askNote, mine, keys: {رقم البطاقة: رمز}، page: صفحة تعريف ببرنامج خارجي، نصها لها وحدها}. برنامج موقوف أو محذوف أو وصفه تالف: لا زر، ولا أثر على البطاقة */
/** تصنيف البطاقة ضمن تصنيفات البرنامج، أو في اسمها كلمة من `names` = {التصنيف: [كلمات]} (مغاسل ضمن صيانة السيارات) */
const progFits = (p, c, n) => (Array.isArray(p.cats) && p.cats.includes(c)) || (Array.isArray((p.names || {})[c]) && p.names[c].some((w) => typeof w === 'string' && w && String(n).toLowerCase().includes(w)));
function progsOf(it) {
  const out = []; const t = trade(it);
  const invite = t.work && !appLabel(it);   // من له برنامجه الخاص، أو ليس صاحب عمل: لا دعوة
  for (const [k, p] of Object.entries(state.settings)) {
    const id = (/^prog_([a-z]{2,20})$/.exec(k) || [])[1];
    if (!id || !p || p.on !== true || p.path !== `/${id}/`) continue;
    const key = (p.keys || {})[it.i]; const cards = store.get(`dh:${id}-cards`);
    const mine = Array.isArray(cards) && cards.includes(it.i);
    const open = /^[\w-]{22}$/.test(key || '') ? key : '';
    const fits = progFits(p, it.c, it.n);
    if (open || mine || (fits && invite)) out.push({ p: fits && t.job && !p.page ? { ...p, open: t.job, ask: t.ask, opens: {} } : p, open, mine, icon: /^[a-z-]{1,20}$/.test(p.icon || '') ? p.icon : 'tag' });
  }
  return out;
}
/** `idle`: قبل التفعيل زر خامل لا يُضغط ولا دعوة (صاحبه يفعّل من رابطه الخاص) */
const progIdle = (p, icon) => `<button class="btn btn-soft btn-block" type="button" disabled style="opacity:.55;cursor:default">${I(icon, 'sm')}${esc(p.ask)}</button>`;
const progOpen = (p, it) => esc((p.opens || {})[it.i] || p.open);   // نص خاص ببطاقة (مركز أشعة ضمن المخابر)
const progLine = (it) => progsOf(it).map(({ p, open, mine, icon }) => (open ? `<div style="margin-top:8px"><a class="btn btn-primary btn-block" href="${p.path}#${open}">${I(icon, 'sm')}${progOpen(p, it)}</a></div>`
  : mine ? '' : `<div style="margin-top:8px">${p.idle ? progIdle(p, icon) : `<a class="btn btn-soft btn-block" href="${p.path}#n=${it.i}">${I(icon, 'sm')}${esc(p.ask)}</a>`}</div>`)).join('');
const progHtml = (it) => progsOf(it).map(({ p, open, mine, icon }) => (open || mine
  ? `<div class="block" style="display:flex;gap:8px;flex-wrap:wrap">${open ? `<a class="btn btn-primary btn-lg" style="flex:1" href="${p.path}#${open}">${I(icon, 'sm')}${progOpen(p, it)}</a>` : ''}${mine ? `<a class="btn btn-soft btn-lg" style="flex:1" href="${p.path}#n=${it.i}">${I('edit', 'sm')}${esc(p.mine)}</a>` : ''}</div>`
  : p.idle ? `<div class="block">${progIdle(p, icon)}</div>` : `<div class="owner-note">${I(icon)}<span style="flex:1"><b>${esc(p.ask)}</b><br>${esc(p.askNote)}</span><a class="btn btn-soft" href="${p.path}#n=${it.i}">ابدأ</a></div>`)).join('');
// تفاصيل النشاط
let shownItem = '';   // ما رُسم في النافذة المفتوحة
const itemKey = (it) => (it ? JSON.stringify([it.n, it.c, it.p, it.w, it.nw, it.a, it.d, it.m, it.g, it.y, it.x, it.s, it.e, it.t, it.v, it.f, P.hook('actions', it, state.catById.get(it.c)), P.hook('line', it, state.catById.get(it.c)), appLabel(it), progLine(it)]) : `بلا بطاقة ${state.fresh}`);
/** بعد المزامنة: بطاقة مفتوحة من نسخة الجهاز وصلت الآن أو تغيّرت تُرسم من جديد، إلا إن كان الزائر يكتب فيها */
function refreshItem() {
  const id = Number(((openSheetKey || '').match(/^item:(\d+)$/) || [])[1]);
  if (!id || itemKey(state.byId.get(id)) === shownItem || sheetEls.sh.querySelector('input:focus, textarea:focus')) return;
  hideSheet();
  openItem(id);
}
function openItem(id) {
  const it = state.byId.get(id);
  shownItem = itemKey(it);
  if (!it) {
    showSheet(`item:${id}`, state.fresh ? 'غير موجود' : 'لحظة…', state.fresh
      ? '<div class="empty"><div class="big">🧐</div><p>هذا النشاط لم يعد موجوداً في الدليل أو قيد المراجعة.</p><a class="btn btn-primary" href="/">الرئيسية</a></div>'
      : '<div class="empty"><div class="big">⏳</div><p>جارٍ تحديث الدليل…</p></div>');
    return;
  }
  const cat = catOf(it);
  const wa = waNumber(it);
  const map = mapHref(it);
  const d = distOf(it);
  const isRural = !!(it.a && state.ruralNames.has(it.a));
  const phones = (it.p || []).map((p, i) => `<div class="phone-row">
      <div class="num"><bdi dir="ltr">${esc(formatPhone(p))}</bdi><span class="kind">${isMobile(p) ? 'جوال' : 'أرضي'}${i === 0 ? ' · الرقم الأساسي' : ''}</span></div>
      <button class="icon-btn" type="button" data-act="copy" data-val="${esc(p)}" aria-label="نسخ الرقم">${I('copy', 'sm')}</button>
      ${isMobile(p) && !it.nw ? `<a class="btn btn-wa" href="${waHref(p, waMsg(it, p))}" target="_blank" rel="noopener" data-act="whatsapp" data-ph="${esc(p)}" aria-label="واتساب">${I('wa', 'sm')}</a>` : ''}
      <a class="btn btn-primary" href="${telHref(p)}" data-act="call">${I('phone', 'sm')}اتصال</a>
    </div>`).join('');
  const waExtra = wa && !(it.p || []).includes(wa)
    ? `<div class="phone-row"><div class="num"><bdi dir="ltr">${esc(formatPhone(wa))}</bdi><span class="kind">واتساب</span></div><a class="btn btn-wa" href="${waHref(wa, waMsg(it, wa))}" target="_blank" rel="noopener" data-act="whatsapp" data-ph="${esc(wa)}">${I('wa', 'sm')}مراسلة</a></div>` : '';
  const cur = new URL(location.href);
  const ownerBox = cur.searchParams.get('w') === '1' ? ownerBoxHtml(it, (cur.hash.match(/^#p=(\d{4,15})$/) || [])[1] || '') : '';
  // رابط رسالة التوثيق (w=1): صاحب الرقم يرى بطاقته كما تظهر في الدليل ثم خياراته تحتها،
  // بلا أزرار الزائر (مفضلة، مشاركة، نسخ، إبلاغ، «هل هذا نشاطك؟») حتى لا تختلط بها
  const body = `<div data-id="${it.i}">
    <div class="detail-hero" style="--hue:${catHue(cat)}">
      <div class="avatar" aria-hidden="true">${cat ? cat.ic : '📍'}</div>
      <div style="min-width:0"><h3>${esc(splitName(it.n)[0])}${it.v ? `<span class="badge" title="موثّق">${I('verified')}</span>` : ''}</h3>${splitName(it.n)[1] ? `<div class="detail-sub">${esc(splitName(it.n)[1])}</div>` : ''}
        <div class="tags">${cat ? `<a class="tag brand" href="${catHref(cat.i, isRural)}" data-cat="${cat.i}">${esc(cat.n)}</a>` : ''}${it.a ? `<a class="tag" href="${areaHref(it.a)}">${I('pin', 'sm')}${esc(it.a)}</a>` : ''}${it.f ? `<span class="tag gold">${I('star', 'sm')}مميّز</span>` : ''}${(it.t || []).filter((t) => !FN_TAG.test(t)).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}</div>
      </div>
    </div>
    <div class="block"><p class="block-title">أرقام التواصل</p>
      ${phones || `<div class="no-phone" style="min-height:52px"><span>لا يوجد رقم لهذا النشاط بعد</span><button type="button" data-act="addphone">تعرفه؟ أضفه</button></div>`}${waExtra}
    </div>
    ${ownerBox ? '' : P.hook('detail', it, cat).join('') + progHtml(it)}
    ${it.d || it.a || map ? `<div class="block"><p class="block-title">العنوان والموقع</p>
      ${(() => { const o = openStatus(it); return o ? `<div class="info-row"><span aria-hidden="true">${o.open ? '🟢' : '🔴'}</span><div class="grow"><b>${esc(o.text)}</b>${o.range ? `<div class="meta"><span>ساعات العمل: ${esc(o.range)}</span></div>` : ''}</div></div>` : ''; })()}
      <div class="info-row">${I('pin')}<div class="grow">${it.d ? linkify(it.d) : esc(it.a ? `${isRural ? 'نواحي حماة' : 'حماة'}، ${it.a}` : 'الموقع على الخريطة')}${d !== null ? `<div class="meta"><span class="dist">يبعد عنك ${distText(it, d)}</span></div>` : ''}${it.y && (it.t || []).includes('موقع-تقريبي') ? `<div class="meta"><span>📍 الموقع على الخريطة تقريبي (بجوار معلم قريب)</span></div>` : ''}${it.y && it.x ? `<div class="meta"><button type="button" data-act="copy" data-val="${it.y},${it.x}" data-msg="تم نسخ الإحداثيات" aria-label="نسخ الإحداثيات" style="background:none;border:0;padding:0;color:inherit;font:inherit;cursor:pointer;display:inline-flex;gap:6px;align-items:center"><bdi dir="ltr">${it.y},${it.x}</bdi>${I('copy', 'sm')}</button></div>` : ''}</div>
      ${map ? `<a class="btn btn-soft" href="${esc(map)}" target="_blank" rel="noopener" data-act="map">${I('map', 'sm')}الخريطة</a>` : ''}</div></div>` : ''}
    ${appLabel(it) ? `<div class="block">${appBtn(it)}</div>` : ''}${sitesOf(it).slice(appLabel(it) ? 1 : 0).map((s) => `<div class="block"><div class="info-row">${s.mail ? '<span aria-hidden="true">✉️</span>' : I(s.icon)}<div class="grow"><a class="lnk" href="${esc(s.href)}"${s.mail ? '' : ' target="_blank" rel="noopener"'}${s.text === s.label ? '' : ' dir="ltr"'}>${esc(s.text)}</a>${s.text === s.label ? `<div class="meta" style="overflow-wrap:anywhere"><bdi dir="ltr">${esc(s.href.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, ''))}</bdi></div>` : ''}</div></div></div>`).join('')}
    ${it.e ? `<div class="block"><p class="block-title">نبذة</p><div class="info-row">${I('info')}<div class="grow">${linkify(it.e)}</div></div></div>` : ''}
    ${ownerBox ? '' : `<div data-nb="${it.i}"></div>`}
    ${ownerBox ? `<div style="margin-top:14px">${ownerBox}</div>` : `<div class="detail-actions">
      <button class="qa" type="button" data-act="fav" aria-pressed="${state.favs.has(it.i)}">${I('heart')}المفضلة</button>
      <button class="qa rec" type="button" data-act="rec" aria-pressed="${state.recs.has(it.i)}">👍 أنصح به${it.r ? ` <small>(${fmtNum(it.r)})</small>` : ''}</button>
      <button class="qa" type="button" data-act="share">${I('share')}مشاركة</button>
      <button class="qa" type="button" data-act="share-img">${I('share')}صورة</button>
      <button class="qa" type="button" data-act="copy-all">${I('copy')}نسخ</button>
      <button class="qa" type="button" data-act="report">${I('flag')}إبلاغ</button>
      ${adminOn() ? `<a class="qa" href="/admin/#edit/${it.i}">${I('edit')}تعديل (إدارة)</a>` : ''}
    </div>
    <div class="owner-note">${I('edit')}<span style="flex:1">هل هذا نشاطك؟ حدّث بياناته أو أضف رقماً.</span><button type="button" data-act="report" data-kind="wrong_info">طلب تعديل</button></div>`}
  </div>`;
  showSheet(`item:${id}`, cat ? `${cat.ic} ${esc(cat.n)}` : 'التفاصيل', body, { label: it.n });
  if (!ownerBox) setTimeout(() => drawNeighbors(id), 60);
  state.recent = [id, ...state.recent.filter((x) => x !== id)].slice(0, 12);
  store.set('dh:recent', state.recent);
  if (!state.viewed.has(id)) { state.viewed.add(id); track(id, 'view'); }
  document.title = `${it.n} — دليل حماة`;
}

// إضافة نشاط
function openAdd() {
  // التصنيفات الفارغة (مكرّرات قديمة) لا تُعرض: نشاط يُنشر فيها لا يراه أحد
  const catOpts = state.cats.filter((c) => state.allCounts.get(c.i)).map((c) => `<option value="${c.i}">${c.ic} ${esc(c.n)}</option>`).join('');
  const ruralAreas = state.areas.filter((a) => a.r);
  const areaOpts = state.areas.filter((a) => !a.r).map((a) => `<option>${esc(a.n)}</option>`).join('')
    + (ruralAreas.length ? `<optgroup label="نواحي حماة">${ruralAreas.map((a) => `<option>${esc(a.n)}</option>`).join('')}</optgroup>` : '');
  const body = `<form class="form" id="add-form" novalidate>
    <p style="margin:0;color:var(--ink-2)">أضف نشاطك أو أي نشاط تعرفه في حماة. نراجع الطلب ونتحقق من الرقم قبل النشر.</p>
    <label class="field"><span>اسم النشاط أو صاحب المهنة <i>*</i></span><input class="input" name="name" required minlength="2" maxlength="160" placeholder="مثال: صيدلية الشفاء"></label>
    <label class="field"><span>التصنيف <i>*</i></span><select class="input" name="category_id" required><option value="">اختر التصنيف…</option>${catOpts}</select></label>
    <div class="row2">
      <label class="field"><span>رقم الهاتف <i>*</i></span><input class="input" name="phone" type="tel" dir="ltr" inputmode="tel" required maxlength="20" placeholder="09xx xxx xxx"></label>
      <label class="field"><span>رقم إضافي <em>(اختياري)</em></span><input class="input" name="phone2" type="tel" dir="ltr" inputmode="tel" maxlength="20" placeholder="013 xxx xxxx"></label>
    </div>
    <label class="field"><span>الحي <em>(اختياري)</em></span><select class="input" name="area"><option value="">اختر الحي…</option>${areaOpts}</select></label>
    <label class="field"><span>العنوان التفصيلي <em>(اختياري)</em></span><input class="input" name="address" maxlength="400" placeholder="مثال: شارع العلمين، قرب جامع السلطان"></label>
    <div class="field"><span>الموقع على الخريطة <em>(اختياري)</em></span>
      <div style="display:flex;gap:8px"><input class="input" name="map_url" aria-label="رابط الموقع على الخريطة" dir="ltr" maxlength="1200" placeholder="رابط خرائط Google" style="flex:1"><button class="btn btn-soft" type="button" data-act="here">${I('locate', 'sm')}موقعي</button></div>
      <span class="hint">إن كنت في مكان النشاط الآن، اضغط «موقعي» لتحديده تلقائياً.</span></div>
    <label class="field"><span>الموقع الإلكتروني أو الصفحة <em>(اختياري)</em></span><input class="input" name="website" dir="ltr" maxlength="300" placeholder="facebook.com/…"></label>
    <label class="field"><span>نبذة قصيرة <em>(اختياري)</em></span><textarea class="input" name="description" maxlength="600" placeholder="الخدمات، أوقات الدوام، التخصص…"></textarea></label>
    <div class="row2">
      <label class="field"><span>اسمك <em>(لا يُنشر)</em></span><input class="input" name="submitter_name" maxlength="80"></label>
      <label class="field"><span>رقمك للتواصل <em>(لا يُنشر)</em></span><input class="input" name="submitter_phone" type="tel" dir="ltr" inputmode="tel" maxlength="20"></label>
    </div>
    <input class="hp" name="website_hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <label class="check"><input type="checkbox" name="consent" required><span>أؤكد صحة المعلومات، وأنني صاحب الرقم أو مخوّل بنشره، وأوافق على عرضه في الدليل بعد المراجعة. يمكن طلب التعديل أو الحذف في أي وقت.</span></label>
    <div class="form-error" hidden></div>
    <button class="btn btn-primary btn-lg btn-block" type="submit">${I('check', 'sm')}إرسال للمراجعة</button>
    ${(state.settings.contact || {}).whatsapp ? `<button class="btn btn-wa btn-block" type="button" data-act="add-wa">${I('wa', 'sm')}أو أرسل البيانات عبر واتساب</button>` : ''}
  </form>`;
  const sh = showSheet('add', 'أضف نشاطاً إلى الدليل', body);
  const form = sh.querySelector('#add-form');
  form.querySelector('[data-act="add-wa"]')?.addEventListener('click', () => {
    const fd = Object.fromEntries(new FormData(form));
    const cat = (state.cats.find((c) => String(c.i) === String(fd.category_id)) || {}).n || '';
    const msg = ['طلب إضافة نشاط إلى دليل حماة', `الاسم: ${fd.name || ''}`, `التصنيف: ${cat}`, `الرقم: ${[fd.phone, fd.phone2].filter(Boolean).join(' - ')}`,
      `الحي: ${fd.area || ''}`, `العنوان: ${fd.address || ''}`, fd.map_url ? `الموقع: ${fd.map_url}` : '', fd.description ? `نبذة: ${fd.description}` : ''].filter(Boolean).join('\n');
    window.open(waHref((state.settings.contact || {}).whatsapp, msg), '_blank', 'noopener');
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const err = form.querySelector('.form-error');
    const fail = (m) => { err.textContent = m; err.hidden = false; err.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };
    if ((fd.name || '').trim().length < 2) return fail('اكتب اسم النشاط.');
    if (!fd.category_id) return fail('اختر التصنيف المناسب.');
    if (normalizePhone(fd.phone).replace(/\D/g, '').length < 7) return fail('اكتب رقم هاتف صحيحاً.');
    if (!fd.consent) return fail('يرجى الموافقة على شروط النشر.');
    err.hidden = true;
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    btn.textContent = 'جارٍ الإرسال…';
    try {
      delete fd.consent;
      fd.phone = normalizePhone(fd.phone);
      fd.phone2 = normalizePhone(fd.phone2);
      const xy = String(fd.map_url || '').match(/^\s*(-?\d{1,3}\.\d{3,})[\s,،]+(-?\d{1,3}\.\d{3,})\s*$/); // إحداثيات ملصقة كما هي: كانت تُحذف بصمت
      fd.map_url = xy ? `https://www.google.com/maps?q=${xy[1]},${xy[2]}` : safeUrl(fd.map_url);
      fd.website = safeUrl(fd.website);
      const res = await rpc('submit_listing', { payload: fd });
      if (!res.ok) {
        btn.disabled = false;
        btn.textContent = 'إرسال للمراجعة';
        return fail({ rate: 'أرسلت طلبات كثيرة خلال وقت قصير، حاول بعد قليل.', phone: 'رقم الهاتف غير صحيح.', name: 'اسم النشاط غير صالح.' }[res.error] || 'تعذّر الإرسال.');
      }
      sh.querySelector('.sheet-body').innerHTML = successHtml('وصل طلبك! 🌿', res.duplicate
        ? 'شكراً لك. لاحظنا أن هذا الرقم موجود في الدليل، سنراجع الطلب ونحدّث البيانات إن لزم.'
        : 'شكراً لمساهمتك. سنراجع الطلب ونتحقق من الرقم، ثم يظهر في الدليل قريباً.');
    } catch {
      btn.disabled = false;
      btn.textContent = 'إرسال للمراجعة';
      fail('تعذّر الاتصال. تحقق من الإنترنت وحاول مجدداً.');
    }
  });
}

function successHtml(title, text) {
  return `<div class="success"><div class="tick">${I('check')}</div><h3>${title}</h3><p>${text}</p><button class="btn btn-primary btn-lg" type="button" data-act="close">تم</button></div>`;
}

// الإبلاغ
function openReport(hash) {
  const [kindKey, idStr] = hash.split('-');
  let picked = Number(idStr) || null;
  const addPhone = kindKey === 'addphone';
  const defKind = addPhone ? 'wrong_info' : (ssGet('dh:rk') || 'wrong_number');
  ssSet('dh:rk', null);
  const body = `<form class="form" id="report-form" novalidate>
    <p style="margin:0;color:var(--ink-2)">${addPhone ? 'شكراً لمساعدتك! اكتب الرقم الصحيح وسنضيفه بعد التحقق.' : 'ساعدنا في إبقاء الدليل دقيقاً. نراجع كل بلاغ ونصحّح البيانات بسرعة.'}</p>
    <div class="field"><span>النشاط المعني</span><div id="pick-box"></div></div>
    <fieldset class="field" style="border:0;padding:0;margin:0"><legend style="font-size:14px;font-weight:700;margin-bottom:6px">نوع البلاغ</legend>
      <div class="kinds">${REPORT_KINDS.map(([k, l]) => `<label><input type="radio" name="kind" value="${k}"${k === defKind ? ' checked' : ''}><span>${l}</span></label>`).join('')}</div></fieldset>
    <label class="field"><span>التفاصيل</span><textarea class="input" name="details" maxlength="1000" placeholder="${addPhone ? 'الرقم الصحيح هو: 09…' : 'ما الخطأ؟ وما المعلومة الصحيحة إن كنت تعرفها؟'}"></textarea></label>
    <label class="field"><span>وسيلة للتواصل معك <em>(اختياري)</em></span><input class="input" name="contact" maxlength="60" placeholder="رقمك أو بريدك"></label>
    <input class="hp" name="website_hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <div class="form-error" hidden></div>
    <button class="btn btn-primary btn-lg btn-block" type="submit">${I('flag', 'sm')}إرسال البلاغ</button>
  </form>`;
  const sh = showSheet(`report:${hash}`, addPhone ? 'أضف رقماً لهذا النشاط' : 'الإبلاغ عن خطأ', body);
  const box = sh.querySelector('#pick-box');
  const drawPick = () => {
    const it = picked && state.byId.get(picked);
    if (it) {
      box.innerHTML = `<div class="pick"><span class="avatar" style="width:38px;height:38px;font-size:19px;border-radius:12px;--hue:${catHue(catOf(it))}">${catOf(it)?.ic || '📍'}</span><b>${esc(it.n)}</b><button class="btn btn-ghost" type="button" data-act="unpick" style="min-height:36px;padding:0 10px">تغيير</button></div>`;
    } else {
      box.innerHTML = `<input class="input" id="pick-q" placeholder="ابحث باسم النشاط أو رقمه (اختياري)" autocomplete="off"><div class="pick-list" id="pick-list"></div>`;
      const inp = box.querySelector('#pick-q');
      const pl = box.querySelector('#pick-list');
      inp.addEventListener('input', () => {
        const r = inp.value.trim() && state.indexReady ? state.index.search(inp.value).results.slice(0, 8) : [];
        pl.innerHTML = r.map((it2) => `<button type="button" data-pick="${it2.i}">${esc(it2.n)}<small>${esc(catOf(it2)?.n || '')}${it2.p ? ' · ' + esc(it2.p[0]) : ''}</small></button>`).join('');
      });
    }
  };
  drawPick();
  box.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick]');
    if (b) { picked = Number(b.dataset.pick); drawPick(); }
    if (e.target.closest('[data-act="unpick"]')) { picked = null; drawPick(); box.querySelector('#pick-q').focus(); }
  });
  const form = sh.querySelector('#report-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(form));
    const err = form.querySelector('.form-error');
    const fail = (m) => { err.textContent = m; err.hidden = false; };
    if (!picked && (fd.details || '').trim().length < 5) return fail('اختر النشاط أو اكتب تفاصيل البلاغ.');
    if (addPhone && (fd.details || '').replace(/\D/g, '').length < 7) return fail('اكتب الرقم الصحيح في خانة التفاصيل.');
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const res = await rpc('submit_report', { payload: { ...fd, listing_id: picked } });
      if (!res.ok) { btn.disabled = false; return fail(res.error === 'rate' ? 'أرسلت بلاغات كثيرة، حاول بعد قليل.' : 'تعذّر الإرسال.'); }
      sh.querySelector('.sheet-body').innerHTML = successHtml('شكراً لك! 🙏', 'وصل بلاغك إلى فريق الدليل، وسنراجعه ونصحّح المعلومات في أقرب وقت.');
    } catch {
      btn.disabled = false;
      fail('تعذّر الاتصال. حاول مجدداً.');
    }
  });
}

// إرسال نموذج «تعديل البيانات» من نافذة صاحب الرقم (يصل إلى «البلاغات» بنوع owner_edit)
document.addEventListener('submit', (e) => {
  const f = e.target;
  if (!f || f.id !== 'ob-edit') return;
  e.preventDefault();
  const ob = f.closest('.owner-box');
  const holder = f.closest('[data-id]');
  const it = holder && state.byId.get(Number(holder.dataset.id));
  if (!ob || !it) return;
  const ph = ob.dataset.ph || '';
  const text = ownerEditText(it, ph, new FormData(f));
  const err = f.querySelector('.form-error');
  if (text.length < 5) { err.textContent = 'لم يتغيّر شيء. عدّلوا معلومة أو اكتبوا ملاحظة أو أرسلوا موقع المحل.'; err.hidden = false; return; }
  ownerSignal(ob, it, ph, 'edit', text);
});
// البحث في صفحة «كل التصنيفات»: يطابق اسم التصنيف وكلماته (كل كلمة تكتبها يجب أن توجد)
document.addEventListener('input', (e) => {
  if (!e.target || e.target.id !== 'cat-filter') return;
  const words = normalize(e.target.value).split(' ').filter(Boolean);
  let shown = 0;
  document.querySelectorAll('#cat-grid .cat').forEach((a) => {
    const c = state.catById.get(Number(a.dataset.cat));
    const hay = normalize(`${c ? c.n : ''} ${c && c.k ? c.k : ''}`);
    const hit = words.every((w) => hay.includes(w));
    a.style.display = hit ? '' : 'none';
    if (hit) shown++;
  });
  $('#cat-none').hidden = shown > 0;
});
// البحث في قائمة «الأحياء» بصفحة «كل التصنيفات»: يطابق اسم الحي (كل كلمة تكتبها يجب أن توجد)
document.addEventListener('input', (e) => {
  if (!e.target || e.target.id !== 'area-filter') return;
  const words = normalize(e.target.value).split(' ').filter(Boolean);
  document.querySelectorAll('#area-grid .pill').forEach((a) => {
    const hay = normalize(a.childNodes[0] ? a.childNodes[0].textContent : '');
    a.style.display = words.every((w) => hay.includes(w)) ? '' : 'none';
  });
});
// يختفي تنبيه «لم يتغيّر شيء» مع أول تعديل
document.addEventListener('input', (e) => {
  const f = e.target.closest && e.target.closest('form#ob-edit');
  if (f) f.querySelector('.form-error').hidden = true;
});

// ─────────────── التفاعل ───────────────

// رسالة طويلة (خطوات السماح بالموقع مثلاً) تبقى بقدر قراءتها
function toast(msg, ms = Math.min(9000, Math.max(2200, msg.length * 60))) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), ms);
}

async function copy(text, msg = 'تم النسخ') {
  try { await navigator.clipboard.writeText(text); toast(msg); } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    try { document.execCommand('copy'); toast(msg); } catch { toast('تعذّر النسخ'); }
    ta.remove();
  }
}

function itemText(it) {
  const cat = catOf(it);
  return [it.n, cat && cat.n, ...(it.p || []).map((p) => `📞 ${p}`), fullAd(it) && `📍 ${fullAd(it)}`, mapHref(it) && `🗺 ${mapHref(it)}`, ...sitesOf(it).map((s) => (s.mail ? `✉️ ${s.text}` : `🌐 ${s.href}`)), it.e && `📝 ${it.e}`].filter(Boolean).join('\n');
}

/** مشاركة البطاقة كصورة (اسم ورقم وعنوان) عبر قائمة المشاركة؛ وإن لم يدعمها المتصفح تنزل الصورة */
async function shareImage(it) {
  const W = 1080, H = 1080, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.direction = 'rtl'; g.textAlign = 'center';
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, '#0F3D2E'); grd.addColorStop(1, '#0a2a20');
  g.fillStyle = grd; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#D4AF37'; g.lineWidth = 6; g.strokeRect(36, 36, W - 72, H - 72);
  g.strokeStyle = 'rgba(212,175,55,.4)'; g.lineWidth = 2; g.strokeRect(54, 54, W - 108, H - 108);
  const wrap = (t, max, size, weight, color, y, lh) => {
    g.font = `${weight} ${size}px Plex, "Segoe UI", Tahoma, sans-serif`; g.fillStyle = color;
    const words = String(t).split(/\s+/); let line = ''; const out = [];
    for (const w of words) { const test = line ? `${line} ${w}` : w; if (g.measureText(test).width > max && line) { out.push(line); line = w; } else line = test; }
    if (line) out.push(line);
    out.slice(0, 3).forEach((l, i) => g.fillText(l, W / 2, y + i * lh));
    return y + Math.min(out.length, 3) * lh;
  };
  let y = 170;
  y = wrap('دليل حماة', 800, 44, 700, '#D4AF37', y, 56) + 40;
  y = wrap(it.n, 860, 76, 800, '#FFFFFF', y + 30, 96) + 30;
  const cat = (state.cats.find((x) => x.i === it.c) || {}).n;
  if (cat) y = wrap(cat, 800, 40, 500, '#E8D48A', y + 10, 52) + 20;
  const phs = (it.p || []).slice(0, 2).map((p) => formatPhone(p));   // كل رقم في سطره: كان الثاني ينقسم على سطرين
  if (phs.length) {
    g.direction = 'ltr'; g.font = '800 84px Plex, "Segoe UI", Tahoma, sans-serif'; g.fillStyle = '#FFC83D'; y += 70;
    for (const p of phs) { g.fillText(p, W / 2, y, 900); y += 100; }
    y += 20; g.direction = 'rtl';
  }
  const ad = fullAd(it);
  if (ad) wrap(ad, 860, 40, 500, '#F6E7B8', y + 50, 54);
  wrap(`${location.host}/?l=${it.i}`, 900, 34, 500, 'rgba(255,255,255,.75)', H - 110, 44);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  if (!blob) { toast('تعذّر إنشاء الصورة'); return; }
  track(it.i, 'share');
  const file = new File([blob], `dalil-hama-${it.i}.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: it.n, text: `${it.n} — دليل حماة\n${location.origin}/?l=${it.i}` }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('نُزّلت صورة البطاقة');
}
async function share(it) {
  const url = `${location.origin}/?l=${it.i}`;
  const text = `${itemText(it)}\nمن دليل حماة:`;
  track(it.i, 'share');
  if (navigator.share) {
    try { await navigator.share({ title: it.n, text, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  copy(`${itemText(it)}\n${url}`, 'تم نسخ الرابط والمعلومات');
}

function toggleFav(id, btn) {
  if (state.favs.has(id)) { state.favs.delete(id); toast('أُزيل من المفضلة'); } else { state.favs.add(id); toast('أُضيف إلى المفضلة ❤️'); }
  store.set('dh:favs', [...state.favs]);
  document.querySelectorAll(`[data-id="${id}"] [data-act="fav"]`).forEach((b) => {
    b.setAttribute('aria-pressed', state.favs.has(id));
    b.classList.remove('pop');
    void b.offsetWidth;
    b.classList.add('pop');
  });
  if (btn) btn.setAttribute('aria-pressed', state.favs.has(id));
  updateFavDot();
  if (params().v === 'favs') { state.viewKey = ''; sync(); }
}

function updateFavDot() {
  const dot = $('#fav-dot');
  dot.hidden = !state.favs.size;
  dot.textContent = state.favs.size > 99 ? '99+' : state.favs.size;
}

const GEO_MAX_AGE = 10 * 60 * 1000;
const geoStale = () => !state.geo || Date.now() - (state.geo.at || 0) > GEO_MAX_AGE;

// تحديد الموقع (v1.26.7، بلاغ مجيد 16/12: «أوافق فلا يفعله حتى أفعله يدوياً، ثم يطلب التفعيل من جديد»):
// رفض الإذن (code 1) غير إغلاق «الموقع» في الجوال، والرسالة تفرّق بينهما؛ وما تعذّر بالدقة العالية (code 2/3) يُعاد بالشبكة والواي فاي قبل الاستسلام،
// وإذن الموقع حين يتغيّر إلى «مسموح» أو تعود الصفحة من إعدادات الجوال يُعاد التحديد وحده بلا ضغط جديد.
let geoBusy = false;
function geoPerm() { try { return navigator.permissions && navigator.permissions.query ? navigator.permissions.query({ name: 'geolocation' }).then((ps) => ps.state).catch(() => '') : Promise.resolve(''); } catch { return Promise.resolve(''); } }
function geoOk(pos, quiet) {
  state.geo = { lat: pos.coords.latitude, lng: pos.coords.longitude, at: Date.now() };
  store.set('dh:geo', state.geo);
  const p = params();
  const showsDistance = p.v === 'near' || p.s === 'near';
  if (!quiet || (showsDistance && window.scrollY < 400)) {
    state.viewKey = '';
    sync();
  }
  const far = distance(state.geo.lat, state.geo.lng, 35.1318, 36.7578) > 40000;
  if (!quiet || far) toast(far ? 'يبدو أنك خارج حماة، رتّبنا لك حسب الأقرب على أي حال' : 'تم تحديد موقعك ✓');
}
// v1.27.2 (بلاغ مجيد 20/12: «يطلب فتح الموقع مع أنه مفتوح»): التحديد الصامت (عند فتح «القريب» أو العودة للصفحة) لا يطلب الإذن أبداً،
// وإلا عدّ كروم تجاهله رفضاً وبعد عدة مرات يحظر الموقع للأبد (يظهر «ممنوع» وإن كان إذن الجوال مفتوحاً). لا يعمل صامتاً إلا إن كان الإذن «مسموحاً» فعلاً؛ والسؤال لا يأتي إلا من ضغطة المستخدم.
function locate(quiet = false) {
  if (quiet) { geoPerm().then((st) => { if (st === 'granted') locateNow(true); }); return; }
  locateNow(false);
}
function locateNow(quiet) {
  if (!navigator.geolocation) { toast('المتصفح لا يدعم تحديد الموقع'); return; }
  if (geoBusy) return;   // ضغطتان أو نداءان معاً لا يفتحان سؤال الإذن مرتين
  geoBusy = true;
  if (!quiet) toast('جارٍ تحديد موقعك…');
  const done = () => { geoBusy = false; };
  const fail = (err) => {
    done();
    if (quiet) return;
    const btn = state.geo ? 'تحديث موقعي' : 'حدّد موقعي';   // اسم الزر الظاهر أمامه
    if (err && err.code === 1) {
      geoPerm().then((st) => toast(st === 'granted' ? `الموقع مسموح للمتصفح لكن خدمة الموقع (GPS) مغلقة في الجوال: فعّلها من شريط الإشعارات ثم اضغط «${btn}»`
        : st === 'denied' ? `كروم يحظر الموقع لهذا الدليل (قد يكون ما زال «مسموحاً» في جوالك): اضغط القفل بجانب العنوان ← الأذونات ← الموقع ← السماح (أو «إعادة تعيين الأذونات»)، ثم «${btn}». وتأكد أن تطبيق كروم مسموح له بالموقع من إعدادات الجوال`
        : `لم يُسمح بالموقع. اضغط «${btn}» واختر «السماح»`));
    } else toast(`تعذّر تحديد موقعك. تأكد أن «الموقع» مفعّل في الجوال ثم اضغط «${btn}»`);
  };
  navigator.geolocation.getCurrentPosition((pos) => { done(); geoOk(pos, quiet); }, (err) => {
    if (err && err.code === 1) { fail(err); return; }
    // دقة عالية تعذّرت أو انتهت مهلتها (داخل مبنى مثلاً): نحاول بالشبكة والواي فاي، وهي أسرع وتكفي لترتيب الأقرب
    navigator.geolocation.getCurrentPosition((pos) => { done(); geoOk(pos, quiet); }, fail, { enableHighAccuracy: false, timeout: 20000, maximumAge: 600000 });
  }, { enableHighAccuracy: true, timeout: quiet ? 8000 : 15000, maximumAge: 120000 });
}
// المستخدم سمح الآن أو عاد من إعدادات الجوال بعد تفعيل الموقع: نحدّد موقعه وحده بلا ضغطة ثانية
try { if (navigator.permissions && navigator.permissions.query) navigator.permissions.query({ name: 'geolocation' }).then((ps) => { ps.onchange = () => { if (ps.state === 'granted' && geoStale()) locate(true); }; }).catch(() => {}); } catch { /* لا يدعمه المتصفح */ }
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.geoTried && geoStale() && (params().v === 'near' || params().s === 'near')) locate(true); });

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href]');
  const act = e.target.closest('[data-act]');
  const actName = act && act.dataset.act;
  const holder = e.target.closest('[data-id]');
  const id = holder ? Number(holder.dataset.id) : null;
  const it = id ? state.byId.get(id) : null;

  if (actName === 'call' || actName === 'whatsapp' || actName === 'map' || actName === 'open') flushSearchLog();
  if (actName === 'call' || actName === 'whatsapp' || actName === 'map') {
    track(id, actName);
    if (actName === 'whatsapp' && it && !it.v && act.dataset.ph) markSent(it.i, act.dataset.ph);
    return;
  }
  if (actName === 'sos' || actName === 'web') return;
  if (e.target.closest('[data-near]') && geoStale()) { state.geoTried = true; locate(); }
  if (actName === 'reload') { location.reload(); return; }
  if (actName === 'open' && !(e.ctrlKey || e.metaKey || e.shiftKey || e.button)) { e.preventDefault(); go({ l: id }, { keep: true }); return; }
  if (actName === 'fav') { e.preventDefault(); toggleFav(id, act); return; }
  if (actName === 'share' && it) { e.preventDefault(); share(it); return; }
  if (actName === 'rec' && it) {
    e.preventDefault();
    if (state.recs.has(it.i)) { toast('شكراً، سجّلنا توصيتك من قبل 🤍'); return; }
    state.recs.add(it.i); store.set('dh:recs', [...state.recs]);
    it.r = (it.r || 0) + 1;
    act.setAttribute('aria-pressed', 'true');
    act.innerHTML = `👍 أنصح به <small>(${fmtNum(it.r)})</small>`;
    toast('شكراً لتوصيتك 🤍');
    rpc('recommend', { lid: it.i }).catch(() => {});
    return;
  }
  if (actName === 'share-img' && it) { e.preventDefault(); shareImage(it); return; }
  if (actName === 'share-site') {
    e.preventDefault();
    const d = { title: 'دليل حماة', text: '🌿 دليل حماة — حماة بين يديك\nكل أرقام وعناوين المدينة في مكان واحد: أطباء، صيدليات، مطاعم، محلات وخدمات.\nابحث واتصل بلمسة واحدة 👇', url: `${location.origin}/` };
    if (navigator.share) navigator.share(d).catch(() => {}); else copy(`${d.text}\n${d.url}`, 'تم نسخ رابط الدليل');
    return;
  }
  if (actName === 'copy') { e.preventDefault(); copy(act.dataset.val, act.dataset.msg || 'تم نسخ الرقم'); return; }
  if (actName === 'copy-all' && it) { e.preventDefault(); copy(itemText(it), 'تم نسخ معلومات النشاط'); return; }
  if (actName === 'report') {
    e.preventDefault();
    if (act.dataset.kind) ssSet('dh:rk', act.dataset.kind);
    go({ l: null, hash: it ? `report-${it.i}` : 'report' }, { keep: true, push: !history.state?.sheet });
    return;
  }
  // نافذة صاحب الرقم: خياراته للرقم الذي وصلته الرسالة (data-ph على الصندوق)
  const ob = actName && (actName.startsWith('ob-') || actName === 'rmnum' || actName === 'rmcard') ? act.closest('.owner-box') : null;
  if (ob && it) {
    e.preventDefault();
    const ph = ob.dataset.ph || act.dataset.ph || '';
    if (actName === 'ob-pick' || actName === 'ob-back') { ob.outerHTML = ownerBoxHtml(it, actName === 'ob-pick' ? act.dataset.ph : ph); return; }
    if (actName === 'ob-ok') { ownerSignal(ob, it, ph, 'approve'); return; }
    if (actName === 'ob-edit') { ownerEditForm(ob, it, ph); return; }
    if (actName === 'ob-loc') { shopLocate(act.closest('form')); return; }
    if (actName === 'ob-del') {
      const only = (it.p || []).length === 1;
      ob.innerHTML = `<p><b>حذف الرقم <bdi dir="ltr">${esc(formatPhone(ph))}</bdi> نهائياً من الدليل؟</b></p>
        <p>${only ? `هو الرقم الوحيد في بطاقة «${esc(it.n)}» فتُحذف البطاقة معه.` : `يُحذف هذا الرقم وحده وتبقى بطاقة «${esc(it.n)}» بأرقامها الأخرى.`} يُخفى الرقم عن الزوار أسبوعاً فوراً، وتحذفه الإدارة نهائياً بعد وصول تأكيدكم من واتساب فلا يُضاف مرة أخرى.</p>
        <button class="btn btn-danger btn-lg btn-block" type="button" data-act="rmnum" data-ph="${esc(ph)}">${I('x', 'sm')}نعم، الرقم خطأ — احذفوه</button>
        <button class="btn btn-soft btn-block" type="button" data-act="ob-back">رجوع</button>`;
      return;
    }
    if (actName === 'ob-delcard') {
      const only = (it.p || []).length === 1;
      ob.innerHTML = `<p><b>حذف بطاقة «${esc(it.n)}» نهائياً من الدليل؟</b></p>
        <p>${only ? 'تُخفى البطاقة عن الزوار أسبوعاً فوراً، وتحذفها الإدارة نهائياً بعد وصول تأكيدكم من واتساب فلا يُضاف رقمها مرة أخرى.' : 'يصل طلبكم إلى الإدارة فتحذف البطاقة بكل أرقامها بعد وصول تأكيدكم من واتساب.'}</p>
        <button class="btn btn-danger btn-lg btn-block" type="button" data-act="rmcard">${I('trash', 'sm')}نعم، البطاقة غير صحيحة — احذفوها</button>
        <button class="btn btn-soft btn-block" type="button" data-act="ob-back">رجوع</button>`;
      return;
    }
    if (actName === 'rmcard' && (it.p || []).length > 1) {
      // بطاقة بأكثر من رقم: طلب حذف كامل يصل إلى «البلاغات» (owner_signal edit)، والإدارة تقرّر
      ownerSignal(ob, it, ph, 'edit', '🗑 طلب حذف البطاقة كاملة: صاحب الرقم يقول إن البطاقة غير صحيحة — احذفوها نهائياً من الدليل.', 'card');
      return;
    }
    if (actName === 'rmnum' || actName === 'rmcard') {
      // يُسجَّل بلاغ «الرقم خطأ» فوراً في القاعدة (ويُخفى الرقم أسبوعاً إلا من جهاز المرسل)، ثم رسالة واتساب جاهزة من الرقم نفسه تُثبت الملكية
      const sender = ob.dataset.sender === '1';
      const wa = ownerWaBtn(it, ph, 'rm', '', actName === 'rmcard' ? 'card' : 'rm');
      ob.innerHTML = '<p>جارٍ تسجيل طلبكم…</p>';
      rpc('flag_phone', { p_listing: it.i, p_phone: ph, p_sender: sender }).catch(() => null).then((r) => {
        const ok = r && r.ok;
        ownerBoxState(ob, ok ? '✅' : '⚠️',
          ok ? (actName === 'rmcard' ? `سجّلنا طلب حذف بطاقة «${esc(it.n)}»` : `سجّلنا طلب حذف الرقم <bdi dir="ltr">${esc(formatPhone(ph))}</bdi>`) : `لم يُسجَّل الطلب تلقائياً`,
          ok ? (actName === 'rmcard' ? `${r.held ? 'أخفيناها عن الزوار أسبوعاً، و' : ''}ستحذفها الإدارة نهائياً بعد وصول تأكيدكم. نعتذر عن الإزعاج 🌿` : `${r.held ? 'أخفيناه عن الزوار أسبوعاً، و' : ''}ستحذفه الإدارة نهائياً بعد وصول تأكيدكم. نعتذر عن الإزعاج 🌿`)
            : (OB_ERR[r && r.error] || 'تعذّر الاتصال.') + (wa ? ' يمكنكم إرسال الطلب بالرسالة التالية.' : ''),
          wa);
      });
      return;
    }
  }
  if (actName === 'addphone') { e.preventDefault(); go({ l: null, hash: `addphone-${id}` }, { keep: true, push: !history.state?.sheet }); return; }
  if (actName === 'close') { e.preventDefault(); closeSheet(); return; }
  if (actName === 'back') {
    e.preventDefault();
    if (history.state && history.state.idx > 0) history.back(); else go({}, { push: false });
    return;
  }
  if (actName === 'toggle-map') { e.preventDefault(); go({ m: !params().m }, { keep: true, push: false }); return; }
  if (actName === 'locate') { e.preventDefault(); state.geoTried = true; locate(); return; }
  if (actName === 'here') {
    e.preventDefault();
    navigator.geolocation?.getCurrentPosition((pos) => {
      const inp = act.closest('.field').querySelector('input');
      inp.value = `https://www.google.com/maps?q=${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`;
      toast('تم تحديد الموقع ✓');
    }, () => toast('تعذّر تحديد الموقع'), { enableHighAccuracy: true, timeout: 12000 });
    return;
  }

  // روابط داخلية: تنقّل بدون إعادة تحميل
  if (a && !e.defaultPrevented && !(e.ctrlKey || e.metaKey || e.shiftKey) && a.origin === location.origin && !a.target) {
    const u = new URL(a.href);
    if (u.pathname !== '/' && u.pathname !== '/index.html') return;
    const raw = a.getAttribute('href');
    if (raw.startsWith('#') && !routerHash(raw)) return;
    e.preventDefault();
    const sp = u.searchParams;
    const next = {
      q: sp.get('q') || '', c: Number(sp.get('c')) || null, a: sp.get('a') || '', v: sp.get('v') || '',
      s: sp.get('s') || '', m: sp.get('m') === '1', l: Number(sp.get('l')) || null, hash: routerHash(u.hash),
      e: nearKind(sp.get('e')) ? sp.get('e') : '',
      t: sp.get('t') || '',
    };
    if (u.hash && !u.search && a.getAttribute('href').startsWith('#')) {
      go({ hash: routerHash(u.hash), l: null }, { keep: true, push: !history.state?.sheet });
    } else {
      if (sheetEls) {
        const pushed = !!(history.state && history.state.sheet);
        hideSheet();
        // بطاقة من داخل بطاقة (جار): تحلّ محلها فوق القائمة نفسها، وإغلاقها يعيد إلى القائمة لا إلى الرئيسية
        if (pushed && next.l && !next.q && !next.c && !next.a && !next.v) {
          history.replaceState(history.state, '', urlFor({ ...params(), l: next.l, hash: '' }));
          sync();
          return;
        }
        if (pushed) {
          history.replaceState({ ...history.state, sheet: false }, '', urlFor(next));
          sync();
          return;
        }
        history.replaceState({ ...(history.state || {}), sheet: false }, '', urlFor({ ...params(), l: null, hash: '' }));
      }
      go(next);
    }
  }
});

document.addEventListener('change', (e) => {
  const f = e.target.closest('[data-filter]');
  if (!f) return;
  const k = f.dataset.filter;
  const v = f.value;
  if (k === 's' && v === 'near' && geoStale()) { state.geoTried = true; locate(); }
  go({ [k]: k === 'c' ? (Number(v) || null) : v, ...(k === 'c' ? { t: '' } : {}) }, { keep: true, push: false });
});

// ─────────────── البحث ───────────────

const input = $('#q');

input.addEventListener('input', () => {
  const q = input.value;
  $('#clear-q').hidden = !q;
  const p = params();
  const wasHome = !p.q && !p.c && !p.a && !p.v;
  if (wasHome && q.trim()) {
    history.pushState({ idx: ((history.state && history.state.idx) || 0) + 1 }, '', urlFor({ ...p, q: q.trim() }));
  } else {
    history.replaceState(history.state, '', urlFor({ ...p, q: q.trim(), v: p.v === 'cats' || p.v === 'favs' ? '' : p.v }));
  }
  state.viewKey = '';
  sync();
});

$('#search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  input.blur();
  flushSearchLog();
});

$('#clear-q').addEventListener('click', () => {
  input.value = '';
  go({ q: '' }, { keep: true, push: false });
  input.focus();
});

// البحث بالصوت
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (Speech) {
  const mic = $('#mic');
  mic.hidden = false;
  let rec = null;
  mic.addEventListener('click', () => {
    if (rec) { rec.stop(); return; }
    rec = new Speech();
    rec.lang = 'ar-SY';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    mic.classList.add('listening');
    rec.onresult = (ev) => {
      input.value = [...ev.results].map((r) => r[0].transcript).join(' ');
      input.dispatchEvent(new Event('input'));
    };
    rec.onerror = () => toast('لم نتمكن من سماعك، حاول مجدداً');
    rec.onend = () => { mic.classList.remove('listening'); rec = null; };
    rec.start();
  });
}

// ─────────────── المظهر والتثبيت ───────────────

function effectiveDark() {
  const t = document.documentElement.dataset.theme;
  return t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
}
function paintThemeBtn() {
  $('#theme-btn').innerHTML = I(effectiveDark() ? 'sun' : 'moon');
}
$('#theme-btn').addEventListener('click', () => {
  const next = effectiveDark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  store.set('dh:theme', next);
  paintThemeBtn();
});
paintThemeBtn();

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.installEvt = e;
  $('#install-btn').classList.add('show');
});
// سفاري على iPhone/iPad لا يدعم beforeinstallprompt: نعرض الزر مع إرشاد «مشاركة ← إضافة إلى الشاشة الرئيسية»
const IOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const STANDALONE = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
if (IOS && !STANDALONE) $('#install-btn').classList.add('show');
$('#install-btn').addEventListener('click', async () => {
  if (!state.installEvt) {
    if (IOS) toast('للتثبيت: اضغط زر «مشاركة» ⬆️ في سفاري ثم «إضافة إلى الشاشة الرئيسية»', 7000);
    return;
  }
  state.installEvt.prompt();
  await state.installEvt.userChoice;
  state.installEvt = null;
  $('#install-btn').classList.remove('show');
});

// الشريط العلوي فوق البطل
var topbar = $('#topbar');
var hero = $('#hero');
function onScroll() { topbar.classList.toggle('on-hero', window.scrollY < hero.offsetHeight - 70); }
window.addEventListener('scroll', onScroll, { passive: true });
onScroll();

$('#year').textContent = new Intl.NumberFormat('ar-SY-u-nu-latn', { useGrouping: false }).format(new Date().getFullYear());

// ─────────────── البدء ───────────────

history.replaceState({ idx: 0 }, '');
loadData();
if (!ssGet('dh:visit')) { ssSet('dh:visit', '1'); track(null, 'visit'); }
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
