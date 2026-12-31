// دليل حماة — لوحة الإدارة
import {
  request, ApiError, esc, fmtNum, store, debounce, normalizePhone, toLatinDigits, formatPhone, isMobile, intlNumber, waHref, telHref, timeAgo, normalize, safeUrl, distance,
} from './core.js';
import { SearchIndex } from './search.js';
import { PROGRAMS, loadPrograms, PROG_GROUPS } from './programs.js';

const ICONS = '/assets/img/icons.svg';
const I = (name, cls = '') => `<svg class="ico ${cls}" aria-hidden="true"><use href="${ICONS}#${name}"/></svg>`;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const SESSION_KEY = 'dh:admin-session';
const PAGE = 60;
const PEND_PAGE = 40;

/** خانة الموقع تحمل رابطين على الأكثر تفصلهما مسافة */
const siteUrls = (v) => String(v || '').split(/\s+/).map(webUrl).filter(Boolean);
/** رابط له اسم موقع بنقطة: «bad» و«كلام» كانت تُحفظ «https://bad/» */
function webUrl(v) { const u = safeUrl(v); return u && new URL(u).hostname.includes('.') ? u : ''; }

/** رقم قصير (رباعي) قبله مجيد: سطر يبدأ بـ«✅ رقم رباعي» في admin_note يُخرج البطاقة من «أرقام غير اعتيادية» ومن تنبيه الحفظ */
const ODD_OK = '✅ رقم رباعي';
const oddOk = (note) => String(note || '').includes(ODD_OK);
const oddPhone = (r) => !oddOk(r.admin_note) && (r.phones || []).some((p) => !/^0\d{9}$/.test(p));

const STATUS = { approved: 'منشور', pending: 'قيد المراجعة', hidden: 'مخفي', rejected: 'مرفوض' };
const REPORT_KIND = { wrong_number: 'رقم خاطئ', wrong_info: 'معلومات ناقصة/خاطئة', closed: 'مغلق نهائياً', removal: 'طلب حذف', abuse: 'إزعاج أو احتيال', other: 'أخرى', owner_ok: '✅ موافقة صاحب الرقم — للتوثيق', owner_edit: '✏️ طلب تعديل من صاحب الرقم' };
const REPORT_STATUS = { open: 'مفتوح', resolved: 'تمت المعالجة', dismissed: 'مُتجاهل' };
const FIELD_LABEL = {
  name: 'الاسم', category_id: 'التصنيف', phones: 'الأرقام', area: 'الحي', address: 'العنوان', map_url: 'رابط الخريطة', lat: 'خط العرض', lng: 'خط الطول',
  website: 'الموقع', description: 'النبذة', tags: 'الوسوم', status: 'الحالة', featured: 'مميز', verified: 'موثّق', whatsapp: 'واتساب', no_whatsapp: 'بلا واتساب', admin_note: 'ملاحظة إدارية',
};

// ─────────────── المصادقة والطلبات ───────────────

const auth = {
  session: store.get(SESSION_KEY),
  save(r) {
    // الانتهاء يُحسب بساعة الجهاز نفسه حتى لا يتأثر بفارق التوقيت مع الخادم
    const exp = r.expires_in ? Math.floor(Date.now() / 1000) + Number(r.expires_in) : r.expires_at;
    // نخزّن معرّف الحساب لا بريده: الواجهة لا تعرض البريد ولا تحتاجه
    this.session = { access_token: r.access_token, refresh_token: r.refresh_token, expires_at: exp, uid: r.user && r.user.id };
    store.set(SESSION_KEY, this.session);
  },
  clear() {
    const s = store.get(SESSION_KEY);
    if (!s || !this.session || s.refresh_token === this.session.refresh_token) store.del(SESSION_KEY);
    this.session = null;
  },
  /** معرّف الحساب المطابق لكلمة المرور: لا تعيده القاعدة إلا لكلمة صحيحة */
  async check(password) {
    let id;
    try {
      id = await request('/rest/v1/rpc/admin_login_hint', { method: 'POST', body: { p_password: password } });
    } catch (e) {
      if (/too_many_attempts/.test(e.message || '')) throw new ApiError('محاولات كثيرة خاطئة. انتظر 15 دقيقة ثم أعد المحاولة.', 429);
      throw e;
    }
    if (!id) throw new ApiError('كلمة المرور غير صحيحة.', 400);
    return id;
  },
  /** الدخول بكلمة المرور فقط، بلا بريد */
  async login(password) {
    const id = await this.check(password);
    const r = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: id, password } });
    this.save(r);
  },
  /** تجديد واحد مشترك: عدة طلبات برمز منتهٍ كانت تجدّد معاً بالرمز نفسه فيُرفض الثاني ويخرج المستخدم */
  refresh() {
    if (!this.busy) this.busy = this.renew().finally(() => { this.busy = null; });
    return this.busy;
  },
  async renew() {
    if (!this.session) throw new ApiError('no session', 401);
    // تبويب آخر جدّد الجلسة: نعتمد جلسته بدلاً من تجديد ثانٍ برمز صار ملغى
    const s = store.get(SESSION_KEY);
    if (s && s.refresh_token && s.refresh_token !== this.session.refresh_token) {
      if (s.uid !== this.session.uid) throw new ApiError('session belongs to another account', 401);
      this.session = s;
      return;
    }
    const r = await request('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: this.session.refresh_token } });
    this.save(r);
  },
  async token() {
    if (!this.session) throw new ApiError('no session', 401);
    if (this.session.expires_at * 1000 - Date.now() < 90000) await this.refresh();
    return this.session.access_token;
  },
};

/** رفضٌ صريح من الخادم للجلسة، لا انقطاع شبكة ولا عطل مؤقت (ذاك لا يُخرج المستخدم) */
const authDenied = (e) => [400, 401, 403].includes(e && e.status);
function sessionExpired() {
  if (!auth.session && $('#login-form')) return; // عدة طلبات فشلت معاً: لا نمسح ما يُكتب في شاشة الدخول
  dropSession();
  renderLogin('انتهت الجلسة، سجّل الدخول مجدداً.');
}

/** آخر الطلبات وأزمنتها، لتشخيص البطء (الصفحة #diag) */
const perf = { rows: [], push(r) { this.rows.push(r); if (this.rows.length > 60) this.rows.shift(); } };

async function api(path, opts = {}, retry = true) {
  let token;
  try {
    token = await auth.token();
  } catch (e) {
    if (authDenied(e)) sessionExpired();
    throw e;
  }
  const t0 = performance.now();
  try {
    const out = await request(path, { ...opts, token });
    perf.push({ at: new Date(), m: opts.method || 'GET', path: path.replace('/rest/v1/', '').slice(0, 60), ms: Math.round(performance.now() - t0), ok: true });
    // إعلان بوابة أضيف من أي شاشة: يُخبر البرامج (المطابقات)
    const ad = !opts.quiet && out && out.ok && /\/rpc\/(souq|amal|darb|shahn)_add$/.exec(path);
    if (ad) P.hook('added', ad[1], out.id);
    return out;
  } catch (e) {
    perf.push({ at: new Date(), m: opts.method || 'GET', path: path.replace('/rest/v1/', '').slice(0, 60), ms: Math.round(performance.now() - t0), ok: false });
    if (e.status === 401 && retry) {
      // طلب آخر جدّد الجلسة أثناء انتظار هذا: يكفي أن يُعاد بالرمز الجديد
      if (auth.session && auth.session.access_token === token) {
        try { await auth.refresh(); } catch (e2) { if (authDenied(e2)) sessionExpired(); throw authDenied(e2) ? e : e2; }
      }
      return api(path, opts, false);
    }
    throw e;
  }
}
const rest = (path, opts) => api(`/rest/v1/${path}`, opts);
const rpc = (name, args = {}) => api(`/rest/v1/rpc/${name}`, { method: 'POST', body: args });
const rep = { Prefer: 'return=representation' };
/** البلاغات: كل المفتوحة مهما قدمت + المعالَجة في آخر 60 يوماً (كان الحدّ آخر 300 فقط فتختفي المفتوحة القديمة عند كثرة البلاغات) */
const reportsQuery = () => `reports?select=*&or=(status.eq.open,created_at.gte.${encodeURIComponent(new Date(Date.now() - 60 * 86400000).toISOString())})&order=created_at.desc&limit=1000`; // 1000 = سقف PostgREST (db-max-rows)

// ─────────────── الحالة ───────────────

const A = {
  me: null, listings: [], byId: new Map(), cats: [], catById: new Map(), areas: [], settings: {}, stats: null, reports: [], excluded: [], exSet: new Set(), rev: 0, sorted: null, inboxTab: 'cand', candTab: 'todo', candQ: '', candSel: new Set(), idxDirty: false, candLimit: PEND_PAGE,
  index: new SearchIndex(), f: { q: '', cat: '', status: 'approved', flag: '', area: '', sort: 'new' }, selected: new Set(), page: 0, reportTab: 'open',
};

function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.style.background = bad ? 'var(--danger)' : '';
  t.style.color = bad ? '#fff' : '';
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), Math.min(9000, Math.max(2600, String(msg).length * 60)));
}

function errMsg(e) {
  const m = (e && e.message) || '';
  if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return 'النت بطيء ولم يصل الرد. أعد المحاولة.';
  if (/duplicate key/.test(m)) return 'القيمة موجودة مسبقاً';
  if (/violates check constraint|value too long/.test(m)) return 'قيمة غير مقبولة: قصيرة جداً أو أطول من المسموح';
  if (/violates foreign key/.test(m)) return 'لا يمكن الحذف لارتباطه ببيانات أخرى';
  if (/forbidden|permission denied|42501/.test(m)) return 'لا تملك صلاحية هذا الإجراء';
  if (/Failed to fetch|NetworkError|Load failed/.test(m)) return 'تعذّر الاتصال بالخادم';
  return m || 'حدث خطأ غير متوقع';
}

/** عدد الصفحات معروف (من الإحصاءات): تُجلب بالتوازي على دفعات من خمس بدل التتابع، فيتوفّر زمن اتصال كامل لكل صفحة */
async function fetchPagesPar(query, total) {
  const n = Math.ceil(total / 1000);
  if (n < 2) return fetchPages(query);
  const pages = new Array(n);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(5, n) }, async () => {
    while (next < n) { const k = next++; pages[k] = await rest(`${query}&offset=${k * 1000}&limit=1000`); }
  }));
  const out = pages.flat();
  return out.length >= total ? out : fetchPages(query);   // نقص أو زيادة بين الطلبات: نعيد بالتتابع المضمون
}

async function fetchPages(query) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const page = await rest(`${query}&offset=${from}&limit=1000`);
    out.push(...page);
    if (page.length < 1000) break;
  }
  return out;
}

function compact(r) {
  return { i: r.id, n: r.name, c: r.category_id, p: r.phones, a: r.area, d: r.address, t: r.tags, _row: r };
}

/** يحدّث الخريطة فقط؛ فهرس البحث (الثقيل على الجوال) يُبنى عند أول بحث فعلي في ensureIndex */
function indexListings() {
  A.rev++;
  A.byId = new Map(A.listings.map((r) => [r.id, r]));
  A.idxDirty = true;
  warmIndex();
}
/** بناء فهرس البحث وقت الخمول بعد التحميل الكامل، فيكون أول بحث فورياً (كان يبني الفهرس عند أول بحث: نحو نصف ثانية على الجوال).
 *  لا يُستدعى بعد كل تعديل (الموافقة والضم لا تبني فهرساً)؛ المؤقّت يجمع الاستدعاءات المتتالية. */
function warmIndex() {
  clearTimeout(warmIndex.t);
  warmIndex.t = setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(ensureIndex, { timeout: 15000 }) : ensureIndex()), 4000);
}

function buildIndex() {
  A.idxDirty = false;
  A.index.setData(A.listings.map(compact), A.cats.map((c) => ({ i: c.id, n: c.name, k: c.keywords, o: c.sort })), A.areas.map((a) => ({ n: a.name })));
}

// نسخة مؤقتة على الجهاز (IndexedDB): تُعرض فور الفتح ثم تُحدَّث من الخادم في الخلفية. تُمحى عند الخروج.
const cache = {
  open: () => new Promise((ok, no) => {
    const q = indexedDB.open('dh-admin', 1);
    q.onupgradeneeded = () => q.result.createObjectStore('kv');
    q.onsuccess = () => ok(q.result);
    q.onerror = () => no(q.error);
  }),
  async run(mode, fn) {
    try {
      const db = await cache.open();
      return await new Promise((ok) => {
        const tx = db.transaction('kv', mode);
        const r = fn(tx.objectStore('kv'));
        tx.oncomplete = () => { db.close(); ok(r && r.result); };
        tx.onerror = tx.onabort = () => { db.close(); ok(null); };
      });
    } catch { return null; }
  },
  read: () => cache.run('readonly', (st) => st.get('data')),
  save: () => A.me && cache.run('readwrite', (st) => st.put({ listings: A.listings, cats: A.cats, areas: A.areas, settings: A.settings, stats: A.stats, reports: A.reports, excluded: A.excluded, me: A.me }, 'data')),
  clear: () => cache.run('readwrite', (st) => st.delete('data')),
  /** حفظ مؤجَّل: ينتظر هدوء التطبيق حتى لا يعطّل النسخ الكبير الواجهة (والإخفاء/الإغلاق يحفظ فوراً) */
  later() {
    clearTimeout(cache.t);
    cache.t = setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(() => cache.save(), { timeout: 8000 }) : cache.save()), 2500);
  },
};
// A.me = null: بعد الخروج لا تُرسم شاشات الإدارة عند تغيّر العنوان، ولا يجري التحديث عند العودة إلى التطبيق
function dropSession() { auth.clear(); cache.clear(); A.me = null; }

function setExcluded(rows) {
  A.excluded = rows;
  A.exSet = new Set(rows.map((x) => x.phone));
}
function applyData(d) {
  A.listings = d.listings;
  A.cats = d.cats;
  A.catById = new Map(d.cats.map((c) => [c.id, c]));
  A.areas = d.areas;
  A.settings = d.settings;
  A.stats = d.stats;
  A.reports = d.reports;
  setExcluded(d.excluded || []);
  indexListings();
}

/** تحميل كامل، أو تحديث تفاضلي فوق نسخة محفوظة: لا يُجلب إلا ما تغيّر منذ آخر تحديث (الحمولة الكاملة كانت تستغرق دقائق على الشبكات البطيئة) */
async function loadListings(base, total) {
  if (!base || !base.length || !total) return total ? fetchPagesPar('listings?select=*&order=id.asc', total) : fetchPages('listings?select=*&order=id.asc');
  const since = new Date(Math.max(...base.map((r) => Date.parse(r.updated_at) || 0)) - 60000).toISOString();
  const map = new Map(base.map((r) => [r.id, r]));
  for (const r of await fetchPages(`listings?select=*&order=id.asc&updated_at=gte.${encodeURIComponent(since)}`)) map.set(r.id, r);
  if (map.size !== total) {
    // محذوفات أو فروقات: نقارن قائمة المعرّفات (خفيفة) وإن بقي نقص نعيد التحميل الكامل
    const ids = new Set((await fetchPages('listings?select=id&order=id.asc')).map((r) => r.id));
    for (const id of [...map.keys()]) if (!ids.has(id)) map.delete(id);
    if (map.size !== ids.size) return fetchPagesPar('listings?select=*&order=id.asc', total);
  }
  return [...map.values()].sort((a, b) => a.id - b.id);
}

/** ما أُضيف أو عُدّل أو حُذف هنا أثناء تحديث جارٍ: يُعاد فوق ما وصل من الخادم فلا يختفي من الشاشة */
const edits = { on: 0, rows: new Map(), sets: new Map() };
function setLocal(key, value) { A.settings[key] = value; if (edits.on) edits.sets.set(key, value); }
async function loadAll(base) {
  if (!edits.on++) { edits.rows.clear(); edits.sets.clear(); }
  try { await loadFresh(base); } finally { edits.on--; }
}
function withEdits(listings) {
  if (!edits.rows.size) return listings;
  const map = new Map(listings.map((r) => [r.id, r]));
  for (const [id, r] of edits.rows) {
    if (!r) map.delete(id);
    else if (!map.has(id) || !(map.get(id).updated_at > r.updated_at)) map.set(id, r);
  }
  return [...map.values()].sort((a, b) => a.id - b.id);
}
async function loadFresh(base) {
  const [cats, areas, settings, stats, reports, excluded] = await Promise.all([
    rest('categories?select=*&order=sort.asc,name.asc'),
    rest('areas?select=*&order=sort.asc,name.asc'),
    rest('settings?select=*'),
    rpc('admin_stats'),
    rest(reportsQuery()),
    rest('excluded_phones?select=*&order=created_at.desc').catch(() => []), // قبل تثبيت migration 0008
  ]);
  const total = ['approved', 'pending', 'hidden', 'rejected'].reduce((n, k) => n + (Number(stats && stats[k]) || 0), 0);
  const listings = await loadListings(base, total);
  applyData({ listings: withEdits(listings), cats, areas, settings: { ...Object.fromEntries(settings.map((s) => [s.key, s.value])), ...Object.fromEntries(edits.sets) }, stats, reports, excluded });
}

async function refreshStats() {
  try { A.stats = await rpc('admin_stats'); renderNavCounts(); } catch { /* ignore */ }
}

// فهرس البحث يُعاد بناؤه عند أول بحث فقط، لا مع كل موافقة (كان يبطّئ الموافقة والضم)
function ensureIndex() { if (A.idxDirty) buildIndex(); }
/** بحث الإدارة: برقم البطاقة («#12» أو «12»)، ثم بالاسم أو الهاتف كما في الدليل، ثم بما ورد في العنوان وبالوسم كاملاً («مثبت») (قبل النتائج التقريبية) */
function searchRows(query) {
  ensureIndex();
  const id = /^#?(\d{1,7})$/.exec(toLatinDigits(query).trim());
  const card = id && A.byId.get(Number(id[1]));
  const found = A.index.search(query);
  const n = normalize(query);
  const tag = query.trim();
  const more = /\p{L}{3}/u.test(n) ? A.index.items.filter((c) => c._adr.includes(n) || (c.t || []).includes(tag)) : [];
  const rows = (found.fuzzy ? [...more, ...found.results] : [...found.results, ...more]).map((c) => c._row);
  return [...new Set(card ? [card, ...rows] : rows)];
}
function upsertMany(rows) {
  for (const row of rows) {
    if (!row) continue; // حُذفت من جهاز آخر فلم يُعدّل الخادم شيئاً
    const old = A.byId.get(row.id);
    if (old) A.listings[A.listings.indexOf(old)] = row; else A.listings.push(row);
    A.byId.set(row.id, row);
    if (edits.on) edits.rows.set(row.id, row);
  }
  A.idxDirty = true;
  A.rev++;
  cache.later();
}
function upsertLocal(row) { upsertMany([row]); }
/** يعدّل بطاقة ويحدّث نسختها هنا. الخادم يعيد لا شيء إن حُذفت من جهاز آخر، فلا يُقال «تم» */
async function patchCard(id, body, opts = {}) {
  const [row] = await rest(`listings?id=eq.${id}`, { method: 'PATCH', body, headers: rep, ...opts });
  if (!row) { removeMany([id]); throw new Error('البطاقة لم تعد موجودة (حُذفت من جهاز آخر)'); }
  upsertLocal(row);
  return row;
}
/** أحدث نسخة من القاعدة قبل دمج أو ضمّ: ما عُدّل من جهاز آخر أو من صاحبه لا يُكتب فوقه */
async function freshRows(...ids) {
  upsertMany(await rest(`listings?select=*&id=in.(${ids.join(',')})`).then((rows) => { const gone = ids.filter((id) => !rows.some((x) => x.id === id)); if (gone.length) { removeMany(gone); throw new Error('البطاقة لم تعد موجودة (حُذفت من جهاز آخر)'); } return rows; }));
  return ids.map((id) => A.byId.get(id));
}
function removeMany(ids) {
  const gone = new Set(ids);
  A.listings = A.listings.filter((r) => !gone.has(r.id));
  gone.forEach((id) => { A.byId.delete(id); if (edits.on) edits.rows.set(id, null); });
  A.idxDirty = true;
  A.rev++;
  cache.later();
}

// ─────────────── الدخول ───────────────

/** حقل كلمة مرور بزر «عين» لإظهارها وإخفائها */
const pwInput = (attrs) => `<span class="pw-wrap"><input class="input" type="password" dir="ltr" ${attrs}><button class="pw-eye" type="button" aria-label="إظهار كلمة المرور" title="إظهار كلمة المرور">${I('eye', 'sm')}</button></span>`;
document.addEventListener('click', (e) => {
  const b = e.target.closest('.pw-eye');
  if (!b) return;
  e.preventDefault();
  const inp = b.parentElement.querySelector('input');
  const show = inp.type === 'password';
  inp.type = show ? 'text' : 'password';
  b.innerHTML = I(show ? 'eye-off' : 'eye', 'sm');
  b.setAttribute('aria-label', show ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور');
  b.title = b.getAttribute('aria-label');
  inp.focus();
});

// ─────────────── الدخول بالبصمة (بصمة الجهاز نفسه) ───────────────
// لا شيء للبصمة في الخادم: مفتاح مرور (passkey) على الجهاز بامتداد PRF لا يعطي سرّه إلا بعد البصمة، وبهذا السر تُشفَّر
// كلمة المرور على هذا الجهاز وحده (AES-GCM في dh:admin-bio). الدخول بالبصمة = فكّها ثم الدخول المعتاد بها.
// تغيير كلمة المرور يُبطل المحفوظ، ويبقى المفتاح فيُعاد التفعيل ببصمة واحدة. «خروج» لا يمسّها.
const BIO_KEY = 'dh:admin-bio';
const BIO_SKIP = 'dh:admin-bio-skip';
const b64u = {
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)),
};
// أيقونة مضمّنة لا من ملف الأيقونات: ذاك يُخزَّن يوماً كاملاً فقد تغيب عنه أيقونة جديدة
const FP = (cls = '') => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12v8"/><path d="M9 19.5V12a3 3 0 0 1 6 0v4.5"/><path d="M6 16.5V12a6 6 0 0 1 12 0v6"/><path d="M3 13.5V12a9 9 0 0 1 18 0v1.5"/></svg>`;
const bioErr = (code) => Object.assign(new Error(code), { code });
const bio = {
  get() { const b = store.get(BIO_KEY); return b && b.v === 1 && b.id && b.salt ? b : null; },
  /** البصمة مفعّلة على هذا الجهاز (كلمة المرور محفوظة مشفّرة) */
  ready() { const b = this.get(); return !!(b && b.ct && window.PublicKeyCredential); },
  async supported() {
    if (!window.PublicKeyCredential || !window.isSecureContext || !navigator.credentials || !crypto.subtle) return false;
    try {
      const c = PublicKeyCredential.getClientCapabilities ? await PublicKeyCredential.getClientCapabilities() : {};
      if (c['extension:prf'] === false) return false;
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    } catch { return false; }
  },
  /** مفتاح التشفير بعد البصمة: يُنشئ مفتاح المرور أول مرة، ثم يطلب سرّه بالبصمة (أو يأخذه من الإنشاء نفسه) */
  async key() {
    let b = this.get();
    let res = null;
    if (!b) {
      const salt = crypto.getRandomValues(new Uint8Array(32));
      const c = await navigator.credentials.create({ publicKey: {
        rp: { name: 'دليل حماة — الإدارة' },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'مدير دليل حماة', displayName: 'مدير دليل حماة' },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
        timeout: 120000,
        extensions: { prf: { eval: { first: salt } } },
      } });
      const prf = c.getClientExtensionResults().prf;
      if (!prf || !(prf.enabled || prf.results)) { forgetCredential(b64u.enc(c.rawId)); throw bioErr('unsupported'); }
      b = { v: 1, id: b64u.enc(c.rawId), salt: b64u.enc(salt), tr: (c.response.getTransports && c.response.getTransports()) || [] };
      store.set(BIO_KEY, b); // يبقى المفتاح لو تعثّر ما بعده، فلا يُنشأ مفتاح ثانٍ في المحاولة التالية
      res = prf.results;
    }
    if (!(res && res.first)) {
      const a = await navigator.credentials.get({ publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: b64u.dec(b.id), ...(b.tr && b.tr.length ? { transports: b.tr } : {}) }],
        userVerification: 'required',
        timeout: 120000,
        extensions: { prf: { eval: { first: b64u.dec(b.salt) } } },
      } });
      res = (a.getClientExtensionResults().prf || {}).results;
    }
    if (!(res && res.first)) throw bioErr('unsupported');
    const base = await crypto.subtle.importKey('raw', res.first, 'HKDF', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode('dalil-hama admin password v1') },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  },
  async seal(key, password) {
    const b = this.get();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: b64u.dec(b.id) }, key, new TextEncoder().encode(password));
    store.set(BIO_KEY, { ...b, iv: b64u.enc(iv), ct: b64u.enc(ct) });
    store.del(BIO_SKIP);
  },
  async password() {
    if (!this.ready()) throw bioErr('broken'); // لا يُنشأ مفتاح جديد عند الدخول
    const key = await this.key();
    const b = this.get();
    try {
      return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64u.dec(b.iv), additionalData: b64u.dec(b.id) }, key, b64u.dec(b.ct)));
    } catch { this.drop(); throw bioErr('broken'); }
  },
  /** إبطال كلمة المرور المحفوظة مع إبقاء مفتاح المرور (بعد تغيير كلمة المرور) */
  drop() { const b = this.get(); if (b) store.set(BIO_KEY, { v: 1, id: b.id, salt: b.salt, tr: b.tr }); },
  /** إيقاف البصمة على هذا الجهاز كلياً */
  off() { const b = this.get(); store.del(BIO_KEY); if (b) forgetCredential(b.id); },
};
// يُبلغ مدير كلمات المرور في الجهاز أن المفتاح لم يعد مستعملاً فيزيله (إن كان المتصفح يدعم ذلك)
function forgetCredential(id) {
  try {
    const p = PublicKeyCredential.signalUnknownCredential && PublicKeyCredential.signalUnknownCredential({ rpId: location.hostname, credentialId: id });
    if (p) p.catch(() => {});
  } catch { /* ignore */ }
}
function bioMsg(e) {
  if (e && e.name === 'NotAllowedError') return 'لم تكتمل البصمة. حاول مرة أخرى، أو ادخل بكلمة المرور.';
  if (e && e.code === 'unsupported') return 'هذا الجهاز أو المتصفح لا يدعم الدخول بالبصمة؛ يبقى الدخول بكلمة المرور.';
  if (e && e.code === 'broken') return 'تعذّر فتح البصمة المحفوظة. ادخل بكلمة المرور ثم فعّلها من جديد.';
  if (e && e.code === 'changed') return 'تغيّرت كلمة المرور بعد تفعيل البصمة. ادخل بكلمة المرور الجديدة، ثم فعّل البصمة من جديد.';
  if (e instanceof ApiError) return e.status === 400 ? 'كلمة المرور غير صحيحة.' : errMsg(e);
  return `تعذّر استخدام البصمة على هذا الجهاز${e && e.name && e.name !== 'Error' ? ` (${e.name})` : ''}.`;
}
/** بعد الدخول بكلمة المرور: عرض تفعيل البصمة مرة واحدة على الجهاز الذي يدعمها */
async function bioOffer(password) {
  if (!A.me || bio.ready() || store.get(BIO_SKIP) || !(await bio.supported())) return;
  const ok = await confirmBox(`<b>${FP()} الدخول بالبصمة</b><br>هل تريد الدخول في المرات القادمة ببصمة هذا الجهاز بدل كتابة كلمة المرور؟`, { ok: 'تفعيل البصمة', cancel: 'ليس الآن' });
  if (!ok) { store.set(BIO_SKIP, 1); toast('يمكنك تفعيلها متى شئت من «الإعدادات»'); return; }
  try {
    await bio.seal(await bio.key(), password);
    toast('تم تفعيل الدخول بالبصمة ✓');
  } catch (e) { toast(bioMsg(e), true); }
  renderBioPanel();
}

function renderLogin(msg = '') {
  const fp = bio.ready();
  $('#app').innerHTML = `<div class="login"><form class="login-card form" id="login-form">
      <div class="brand"><span class="mark"><svg viewBox="0 0 64 64"><use href="${ICONS}#noria"/></svg></span><span>دليل حماة<small>لوحة الإدارة</small></span></div>
      <div><h1>تسجيل الدخول</h1><p>هذه الصفحة لإدارة الدليل فقط.</p></div>
      ${fp ? `<button class="btn btn-primary btn-lg btn-block" type="button" id="bio-login">${FP()}الدخول بالبصمة</button><div class="login-or">أو بكلمة المرور</div>` : ''}
      <input type="text" name="username" value="مدير دليل حماة" autocomplete="username" hidden>
      <label class="field"><span>كلمة المرور</span>${pwInput(`name="password" autocomplete="current-password" ${fp ? '' : 'autofocus'} required`)}</label>
      <div class="form-error" ${msg ? '' : 'hidden'}>${esc(msg)}</div>
      <button class="btn ${fp ? 'btn-soft' : 'btn-primary'} btn-lg btn-block" type="submit">دخول</button>
      <a class="btn btn-ghost btn-block" href="/">${I('back', 'sm')}العودة إلى الدليل</a>
    </form></div>`;
  const bb = $('#bio-login');
  if (bb) {
    bb.addEventListener('click', async () => {
      bb.disabled = true;
      let pw;
      try { pw = await bio.password(); } catch (err) { renderLogin(bioMsg(err)); return; }
      bb.innerHTML = `${FP()}جارٍ الدخول…`;
      try {
        await auth.login(pw);
        await start();
      } catch (err) {
        dropSession();
        if (err.status === 400) { bio.drop(); renderLogin(bioMsg(bioErr('changed'))); return; }
        renderLogin(errMsg(err));
      }
    });
  }
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const btn = e.target.querySelector('[type=submit]');
    btn.disabled = true;
    btn.textContent = 'جارٍ الدخول…';
    try {
      const pw = fd.get('password');
      await auth.login(pw);
      await start();
      bioOffer(pw);
    } catch (err) {
      dropSession();
      btn.disabled = false;
      btn.textContent = 'دخول';
      const box = $('.form-error');
      box.hidden = false;
      box.textContent = err.status === 400 ? 'كلمة المرور غير صحيحة.' : errMsg(err);
    }
  });
}

// ─────────────── الهيكل والتنقل ───────────────

/** شاشة برنامج مستقل (programs.js) في مكانها من القائمة؛ لا مكان لها إن حُذف سطره */
const pv = (id) => (PROGRAMS[id] ? [PROGRAMS[id].view] : []);
const VIEWS = [
  ['wared', 'الوارد', 'inbox'],
  ['add', 'أضف إعلانات', 'plus'],
  ...pv('match'),
  ...pv('paste'),
  ...pv('fajr'),
  ['cands', 'الأرقام الواردة', 'inbox'],
  ['listings', 'البرنامج العام', 'list'],
  ['dash', 'الإدارة', 'chart'],
  ...pv('asaar'),
  ['progs', 'البرامج', 'grid'],
  ['quality', 'جودة البيانات', 'check'],
  ['-'],
  ['cats', 'التصنيفات', 'grid'],
  ['areas', 'الأحياء', 'pin'],
  ['io', 'استيراد وتصدير', 'download'],
  ['excl', 'الأرقام المستبعدة', 'x'],
  ['log', 'سجل التعديلات', 'history'],
  ...pv('tasbih'),
  ['settings', 'الإعدادات', 'settings'],
];

// الشريط السفلي (طلب مجيد 29/12): الدليل، ثم بوابتا البرنامجين (شاشة كل منهما من سطره في programs.js وتفريعاتها داخلها)، ثم الإدارة.
// GROUPS: تفريعات البوابة في شريط أعلى الشاشة [الرابط، الاسم]، وأولها جذر البوابة. البرامج تضيف تفريعها بـ sub().
const TABS = [['wared', 'الدليل', 'list'], ...pv('fajr'), ...pv('tasbih'), ['dash', 'الإدارة', 'settings']];
const GROUPS = {
  wared: () => [['wared', 'الوارد'], ['cands', 'المرشحون والبلاغات'], ...pv('match').map(([k, l]) => [k, l]), ['add', 'أضف'], ...pv('paste').map(([k, l]) => [k, l]), ['listings', 'البطاقات'], ...P.hook('sub'), ['areas', 'الأحياء'], ['cats', 'التصنيفات']],
  dash: () => [['dash', 'الرئيسية'], ['progs', 'البرامج'], ...pv('asaar').map(([k, l]) => [k, l]), ['quality', 'جودة البيانات'], ['io', 'استيراد وتصدير'], ['excl', 'الأرقام المستبعدة'], ['log', 'سجل التعديلات'], ['settings', 'الإعدادات']],
};
/** بوابة الشاشة الحالية وتفريعها: { tab, subs, at } */
function placeOf(view) {
  const q = location.hash.slice(1).split('=')[0];   // progs?x=r تفريع progs?x
  for (const [tab, list] of Object.entries(GROUPS)) {
    const subs = list(); const at = (view === 'progs' && subs.find(([h]) => h === q && h.includes('?'))) || (view === 'progs' && q.includes('?') && q !== 'progs?asks' ? null : subs.find(([h]) => h === view));
    if (at) return { tab, subs, at: at[0], label: at[1] };
  }
  return { tab: TABS.some(([x]) => x === view) ? view : 'dash', subs: [], at: view, label: '' };
}
let lastTab = 'wared';   // جذر البوابة الحالية: إليه يعود زر «رجوع»
const HOME = 'wared';   // يفتح البرنامج على ما ينتظرك
const ALIAS = { inbox: ['cands', null], pending: ['cands', 'cand'], reports: ['cands', 'rep'] };

function renderShell() {
  $('#app').innerHTML = `<div class="shell">
    <aside class="side" id="side">
      <a class="brand" href="/"><span class="mark"><svg viewBox="0 0 64 64"><use href="${ICONS}#noria"/></svg></span><span>دليل حماة<small>لوحة الإدارة</small></span></a>
      <nav class="nav" id="nav">${VIEWS.map(([k, l, ic]) => (k === '-' ? '<div class="nav-sep"></div>' : `<a href="#${k}" data-view="${k}">${I(ic)}${l}<span class="n" data-count="${k}" hidden></span></a>`)).join('')}</nav>
      <div class="side-foot">
        <div class="who">${I('user', 'sm')}<span style="overflow:hidden;text-overflow:ellipsis">لوحتك الخاصة</span></div>
        <div style="display:flex;gap:6px">
          <a class="btn btn-soft" href="/" style="flex:1">${I('external', 'sm')}الدليل</a>
          <button class="btn btn-soft" type="button" id="theme-btn" aria-label="المظهر">${I('moon', 'sm')}</button>
          <button class="btn btn-soft" type="button" id="logout" aria-label="خروج">${I('logout', 'sm')}</button>
        </div>
      </div>
    </aside>
    <div class="scrim" id="scrim" hidden></div>
    <a class="btn btn-gold add-fab" id="fab" href="#add" hidden>${I('plus', 'sm')}أضف</a>
    <nav class="tabbar" id="tabbar" aria-label="الشاشات">${TABS.map(([k, l, ic]) => `<a href="#${k}" data-tab="${k}">${I(ic)}<span>${l}</span><b class="n" data-count="${k}" hidden></b></a>`).join('')}</nav>
    <div class="main">
      <header class="bar"><button class="btn btn-soft" type="button" id="back" hidden>→ رجوع</button><button class="icon-btn menu" type="button" id="menu" aria-label="القائمة">${I('menu')}</button><h1 id="title"></h1><div id="bar-actions" style="display:flex;gap:8px"></div></header>
      <nav class="subs" id="subs" aria-label="أقسام البوابة" hidden></nav>
      <div class="content" id="content"></div>
    </div>
  </div>`;
  const side = $('#side');
  const scrim = $('#scrim');
  const closeMenu = () => { side.classList.remove('open'); scrim.hidden = true; };
  $('#menu').addEventListener('click', () => { side.classList.add('open'); scrim.hidden = false; });
  scrim.addEventListener('click', closeMenu);
  $('#nav').addEventListener('click', closeMenu);
  $('#back').addEventListener('click', () => { location.hash = lastTab; });
  $('#logout').addEventListener('click', async () => {
    try { await api('/auth/v1/logout?scope=local', { method: 'POST' }); } catch { /* ignore */ } // هذا الجهاز فقط
    dropSession();
    renderLogin();
  });
  $('#theme-btn').addEventListener('click', () => {
    const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = dark ? 'light' : 'dark';
    store.set('dh:theme', document.documentElement.dataset.theme);
  });
  renderNavCounts();
}

function renderNavCounts() {
  const s = A.stats || {};
  // الشارة الحمراء = عدد المرشحين (كل بطاقة قيد المراجعة)؛ البلاغات تظهر داخل «الأرقام»
  const { cand } = hubCounts();
  $$('[data-count="cands"]').forEach((el) => { el.hidden = !cand; el.textContent = fmtNum(cand); });
  try { if (navigator.setAppBadge) { if (cand) navigator.setAppBadge(cand); else navigator.clearAppBadge(); } } catch { /* غير مدعوم */ }
  P.hook('counts');
  inboxBadge();
  $$('[data-count="listings"]').forEach((el) => { el.hidden = !s.approved; el.textContent = fmtNum(s.approved || 0); el.classList.add('soft'); });
}

/** روابط سريعة من الدليل العام: #edit/12 يفتح تعديل النشاط، و#new يفتح نشاطاً جديداً (مع #new?name=…&phone=…) */
function deepLink() {
  const [head, query = ''] = location.hash.slice(1).split('?');
  const [v, arg] = head.split('/');
  if (v !== 'edit' && v !== 'new' && v !== 'rm' && v !== 'sig') return null;
  const q = new URLSearchParams(query);
  if (v === 'rm') return { v, id: Number(q.get('l')) || null, phone: normalizePhone(q.get('p') || '') };
  // #sig?l=ID&p=الرقم&k=ok|edit|rm: رابط رسالة واتساب التي يرسلها صاحب الرقم من رقمه (v1.14.0): تأكيد أن الطلب من صاحب الرقم
  if (v === 'sig') return { v, id: Number(q.get('l')) || null, phone: normalizePhone(q.get('p') || ''), kind: ['ok', 'edit', 'rm'].includes(q.get('k')) ? q.get('k') : null };
  return { v, id: Number(arg) || null, preset: { name: (q.get('name') || '').slice(0, 160), phones: q.get('phone') ? [normalizePhone(q.get('phone'))] : [] }, quick: q.get('quick') === '1' };
}

/** شاشة برنامج مستقل: ملفه في مجلده، وتعذّر تحميله لا يمسّ بقية الإدارة */
function viewProgram(v, el) {
  const id = P.ids.find((x) => PROGRAMS[x].view && PROGRAMS[x].view[0] === v);
  if (P.mods[id]) return P.mods[id].view(el);
  el.innerHTML = P.failed[id] ? `<div class="empty"><h3>تعذّر تحميل هذا البرنامج</h3><p>بقية الإدارة تعمل. تحقق من الاتصال ثم أعد المحاولة.</p><button class="btn btn-soft" type="button">${I('refresh', 'sm')}إعادة المحاولة</button></div>` : '<p class="muted">جارٍ التحميل…</p>';
  const b = $('button', el); if (b) b.onclick = () => location.reload();
}

function viewDiag(el) {
  $('#title').textContent = 'تشخيص السرعة';
  const rows = [...perf.rows].reverse();
  el.innerHTML = `<div class="panel"><p class="muted" style="margin-top:0">أزمنة آخر الطلبات من جوالك إلى الخادم (بالميلي ثانية). نفّذ الإجراء البطيء ثم ارجع هنا وصوّر الشاشة.</p>
    <p>عدد الأنشطة المحمّلة: <b>${fmtNum(A.listings.length)}</b></p>
    <table class="tbl"><thead><tr><th>الوقت</th><th>الطلب</th><th>المسار</th><th>ms</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r.at.toLocaleTimeString('en-GB')}</td><td>${r.m}</td><td dir="ltr" style="word-break:break-all">${esc(r.path)}</td><td><b${r.ms > 1500 ? ' style="color:var(--danger)"' : ''}>${fmtNum(r.ms)}</b>${r.ok ? '' : ' ✗'}</td></tr>`).join('') || '<tr><td colspan="4">لا طلبات بعد</td></tr>'}</tbody></table>
    <a class="btn btn-soft mt" href="#cands">رجوع</a></div>`;
}

// بحث داخل قوائم التصنيف والحي في نموذج التعديل: يُبقي الخيار المحدد ويُظهر ما يطابق الكتابة (كل كلمة يجب أن توجد)
document.addEventListener('input', (e) => {
  const t = e.target;
  if (!t || !t.classList || !t.classList.contains('sel-filter')) return;
  const sel = t.parentElement.querySelector('select');
  if (!sel) return;
  if (!sel._all) sel._all = [...sel.options].map((o) => ({ v: o.value, t: o.textContent, h: normalize(o.textContent) }));
  const cur = sel.value;
  const words = normalize(t.value).split(' ').filter(Boolean);
  sel.innerHTML = sel._all.filter((o) => o.v === cur || !words.length || words.every((w) => o.h.includes(w)))
    .map((o) => `<option value="${esc(o.v)}"${o.v === cur ? ' selected' : ''}>${esc(o.t)}</option>`).join('');
});

// بعد حفظ أو حذف يستغرق وقتاً: لا تُعاد الشاشة إن انتقل المستخدم إلى غيرها (كانت تكتب فوق الشاشة الجديدة)
const onView = (v) => (location.hash.slice(1).split('?')[0].split('/')[0] || HOME) === v;

function route() {
  if (!$('#content')) return; // شاشة الدخول ظاهرة (بعد الخروج أو انتهاء الجلسة): لا شاشة إدارة لنرسمها
  const dl = deepLink();
  let v = location.hash.slice(1).split('?')[0].split('/')[0] || HOME;
  if (dl) v = dl.v === 'rm' || dl.v === 'sig' ? 'cands' : 'listings';
  if (dl && (dl.v === 'rm' || dl.v === 'sig')) A.inboxTab = 'rep';
  if (ALIAS[v]) { if (ALIAS[v][1]) A.inboxTab = ALIAS[v][1]; v = ALIAS[v][0]; }
  if (v === 'diag') { gates(null); P.hook('shown', v); $('#back').hidden = false; $('#subs').hidden = true; $('#fab').hidden = true; delete $('#content').dataset.at; return viewDiag($('#content')); }
  const def = VIEWS.find((x) => x[0] === v) || VIEWS[0];
  $$('#nav a').forEach((a) => (a.dataset.view === def[0] ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const place = placeOf(def[0]); const { tab } = place;
  $$('#tabbar a').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  $('#title').textContent = place.at === tab ? def[1] : place.label || def[1];
  drawSubs(place);
  $('#bar-actions').innerHTML = '';
  const root = place.at === tab; lastTab = tab;
  $('#back').hidden = root; $('#menu').hidden = !root;
  P.hook('shown', def[0]);
  const fn = { wared: viewInbox, add: viewAdd, dash: viewDash, progs: viewProgs, cands: viewCands, listings: viewListings, quality: viewQuality, cats: viewCats, areas: viewAreas, io: viewIO, excl: viewExcluded, log: viewLog, settings: viewSettings }[def[0]] || ((el) => viewProgram(def[0], el));
  window.scrollTo(0, 0);
  typed = false;
  gates(null);   // بوابات البرنامج السابق
  Object.assign($('#content'), { onclick: null, onchange: null, oninput: null }); // مستمعات الشاشة السابقة لا تبقى تعمل في التالية
  const c = $('#content'); const same = c.dataset.at === location.hash; c.dataset.at = location.hash;   // same: تحديث الشاشة نفسها، فيبقى ما فيها حتى يصل الجديد
  fn(c, same);
  if (dl) {
    // نُرجع العنوان إلى القائمة حتى لا يُعاد فتح النافذة عند التحديث أو الرجوع
    history.replaceState(null, '', dl.v === 'rm' || dl.v === 'sig' ? '#cands' : '#listings');
    if (dl.v === 'sig') confirmSignal(dl);
    else if (dl.v === 'rm') {
      // رابط «الرقم خطأ» من رسالة واتساب: نافذة تأكيد واحدة لحذف الرقم
      const t = A.byId.get(dl.id);
      if (!dl.phone || !t || !(t.phones || []).includes(dl.phone)) toast('هذا الرقم لم يعد في البطاقة (حُذف سابقاً أو عُدّل)', true);
      else phoneAction(dl.phone, 'delete', dl.id, () => route());
    } else if (dl.v === 'new') { if (dl.quick && dl.preset.phones[0]) quickAddPhone(dl.preset.phones[0]); else editListing(null, dl.preset); }
    else if (A.byId.has(dl.id)) editListing(dl.id);
    else toast('لم أجد هذا النشاط في الإدارة (ربما حُذف)', true);
  }
}
/** عدد ما ينتظرك على كل تفريع: من task() في كل برنامج (ما رتبته غير 0)، ومجموع «الإدارة» على زرها السفلي */
const subN = {}; let subAt = 0; let subBusy = false;
function subBadges() {
  subN.wared = inboxTotal(); subN.cands = A.reports.filter((r) => r.status === 'open').length; subN.progs = A.progAsks || 0;
  const put = (el, n) => { el.hidden = !n; el.textContent = fmtNum(n); };
  $$('[data-sub]').forEach((el) => put(el, subN[el.dataset.sub] || 0));
  $$('#tabbar [data-count="dash"]').forEach((el) => put(el, GROUPS.dash().reduce((n, [h]) => n + (subN[h] || 0), 0)));
}
async function subCounts() {
  if (subBusy || Date.now() - subAt < 30000) return;
  subBusy = true; subAt = Date.now(); const sum = {};
  await Promise.all(P.hook('task').flat().filter((x) => x.rank !== 0).map(async (x) => {
    const h = x.href.slice(1).split('=')[0];
    try { sum[h] = (sum[h] || 0) + (await x.load() || 0); } catch { /* يبقى بلا عدد */ }
  }));
  subBusy = false; Object.assign(subN, sum); subBadges();
}
/** شريط تفريعات البوابة أعلى الشاشة، والمختار ظاهر دائماً */
function drawSubs({ subs, at }) {
  const box = $('#subs'); box.hidden = !subs.length;
  box.innerHTML = subs.map(([h, l]) => `<a href="#${h}"${h === at ? ' aria-current="page"' : ''}>${esc(l)}<b class="n" data-sub="${h}" hidden></b></a>`).join('');
  subBadges(); subCounts();
  $('#fab').hidden = !subs.length || ['add', 'settings', 'io'].includes(at);
  const on = $('[aria-current]', box);
  if (on) box.scrollLeft += on.getBoundingClientRect().left + on.offsetWidth / 2 - box.getBoundingClientRect().left - box.offsetWidth / 2;
}
/** إعادة رسم الشاشة نفسها بعد حفظ أو حذف أو تحديث، مع البقاء في موضع التمرير */
function reroute() { const y = window.scrollY; route(); window.scrollTo(0, y); }
window.addEventListener('hashchange', async (e) => {
  if (!A.me) return;
  if (sheet && sheet.guard && sheet.guard()) { // زر الرجوع ونافذة التعديل فيها ما لم يُحفظ
    const to = location.hash;
    history.replaceState(null, '', new URL(e.oldURL).hash || location.pathname);
    if (await mayClose()) { closeSheet(); if (location.hash === to) route(); else location.hash = to; }
    return;
  }
  closeSheet(); route();
});
/** كتابة في الشاشة الحالية منذ رسمها: التحديث الآتي من الخادم لا يمسحها */
let typed = false;
document.addEventListener('input', (e) => { if (e.target.closest && e.target.closest('#content')) typed = true; });

// العودة من أيقونة البرنامج وهو مفتوح (resume.js): الشاشة والبحث والموضع، ونافذة التعديل بما كُتب فيها ولم يُحفظ
const KEEP = ['f', 'page', 'inboxTab', 'candTab', 'candQ', 'reportTab'];
window.dhView = () => (window.dhResume || !A.me || !$('#content') ? null : { a: Object.fromEntries(KEEP.map((k) => [k, A[k]])), edit: sheet && sheet.draft ? sheet.draft() : null });
function resumeRoute() {
  const r = window.dhResume; window.dhResume = null;
  if (r && r.v && r.v.a) Object.assign(A, r.v.a);
  route();
  if (!r) return;
  window.scrollTo(0, r.y || 0);
  const d = r.v && r.v.edit;
  if (d && (!d.id || A.byId.has(d.id))) { editListing(d.id || null); if (sheet && sheet.fill) sheet.fill(d); }
}

async function start() {
  try { sessionStorage.removeItem('dh:preview'); } catch { /* ignore */ }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (!auth.session) return renderLogin();
  await P.ready;
  // فتح فوري من النسخة المؤقتة إن وُجدت، والتحديث من الخادم يجري في الخلفية
  const cached = await cache.read();
  const fresh = (async () => {
    // الهوية والبيانات بالتوازي (كانت متتابعة فتضيف زمن اتصال كاملاً عند كل فتح)
    const [me] = await Promise.all([rpc('admin_me'), loadAll(cached && cached.listings)]);
    A.me = me;
    if (!A.me) { dropSession(); return renderLogin('هذا الحساب لا يملك صلاحية الإدارة.'); }
    P.hook('ready');   // لوحة الحملة تبدأ بعد اكتمال بيانات الدليل لا معها
    cache.later();
  })();
  if (cached && cached.me) {
    A.me = cached.me;
    applyData(cached);
    renderShell();
    resumeRoute();
    try { await fresh; } catch (e) {
      if (authDenied(e)) sessionExpired();
      else toast('تعذّر التحديث من الخادم: تظهر بيانات آخر فتح', true);
      return; // انقطاع الاتصال: نبقى على النسخة المؤقتة
    }
    if (!A.me) return;
    renderNavCounts();
    if (!document.querySelector('.sheet, dialog[open]') && !typed && !P.hook('still').length) reroute(); // still: شاشة برنامج لا تُعاد رسمها (لوحة الحملة المضمّنة يُعاد تحميلها)
    return;
  }
  try {
    $('#app').innerHTML = `<div class="boot"><svg class="spin" viewBox="0 0 64 64"><use href="${ICONS}#noria"/></svg></div>`;
    await fresh;
    if (!A.me) return;
    renderShell();
    resumeRoute();
  } catch (e) {
    if (authDenied(e)) return sessionExpired();
    // بلا onclick مضمّن: سياسة أمان الصفحة (CSP) تمنعه فلا يعمل الزر
    $('#app').innerHTML = `<div class="login"><div class="login-card"><h1>تعذّر التحميل</h1><p>${esc(errMsg(e))}</p><button class="btn btn-primary btn-block" type="button" id="retry">إعادة المحاولة</button></div></div>`;
    $('#retry').addEventListener('click', () => location.reload());
  }
}

// ─────────────── أدوات العرض ───────────────

const catName = (id) => (A.catById.get(id) || {}).name || 'بلا تصنيف';
const catIcon = (id) => esc((A.catById.get(id) || {}).icon || '📍');
const catHue = (id) => { const c = A.catById.get(id); return c ? (c.sort * 4.7 + c.id * 31) % 360 : 170; };
// اسم لاتيني فقط ويحتاج اسماً عربياً للبحث: من أُضيف له وسم عربي (نطق/ترجمة) لم يعد يُعدّ ناقصاً
const hasArabic = (t) => /[\u0600-\u06FF]/.test(t || '');
const isLatinName = (r) => /[A-Za-z]/.test(r.name || '') && !hasArabic(r.name) && !(r.tags || []).some(hasArabic);

// ─────────────── بوابة المراجعة (بطاقات فيها إشكاليات محتملة) ───────────────
/** اسم يبدأ بكلمة تدل على نوع النشاط ⇒ تصنيفه المتوقع (يُبحث في نص اسم التصنيف). تنبيه محتمل لا حكم */
const CAT_HINTS = [
  [/^\s*(صيدلية|الصيدلية)/, /صيدليات/],
  [/^\s*(روضة|ثانوية|مدرسة)/, /مدارس/],
  [/(للسياحة والسفر|سفريات|مكتب سفر)/, /سفر|سياحة|سيارات/],
  [/(مقهى|كافيه|كافية|كافتيريا)/, /كافيه|مطاعم|وجبات|مخابز|بن/],
  [/^\s*(مطعم|مطاعم)/, /مطاعم|وجبات|كافيه|لحوم|مخابز|فنادق|صالات/],
  [/(^|\s)(عقارات|عقاري|للعقارات)/, /عقارات|مكاتب|شركات/],
  [/^\s*فندق/, /فنادق|مطاعم|وجبات/],
  [/^\s*(مشفى|مستشفى)/, /مستشفيات|عيادات|مراكز|مواد|صيدليات/],
];
const TEMP_NAME = /مراجعة|غير مذكور|تدقيق|مؤقت|؟|\?/;
function reviewIssues(r) {
  const out = [];
  const n = r.name || '';
  const cn = (A.cats.find((c) => c.id === r.category_id) || {}).name || '';
  if (CAT_HINTS.some(([nm, ct]) => nm.test(n) && !ct.test(cn))) out.push('catmis');
  const g = r.address && guessArea(r.address);
  if (r.area && g && g !== r.area && r.address.split('،').some((x) => normalize(x) === normalize(g))) out.push('areamis');
  if (!r.area && g) out.push('areasug');
  if (TEMP_NAME.test(n)) out.push('tempname');
  if (!(r.phones || []).length) out.push('nophone');
  if (oddPhone(r)) out.push('odd');
  if (isLatinName(r)) out.push('latin');
  return out;
}
const REVIEW_FLAGS = [['catmis', 'تصنيف لا يطابق الاسم'], ['areamis', 'الحي لا يطابق العنوان'], ['areasug', 'بلا حي والعنوان يذكره'], ['tempname', 'اسم مؤقت أو يحتاج مراجعة'], ['nophone', 'بلا رقم'], ['odd', 'أرقام غير اعتيادية'], ['latin', 'اسم لاتيني فقط']];
const phonesHtml = (r) => (r.phones || []).map((p) => `<bdi dir="ltr">${esc(formatPhone(p))}</bdi>`).join(' · ') || '<span style="color:var(--danger)">بلا رقم</span>';
const st = (s, map = STATUS) => `<span class="st ${s}">${map[s] || s}</span>`;
const fmtDate = (d) => new Date(d).toLocaleString('ar-SY-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });

/** أزرار التحكم بكل بطاقة: اتصال، واتساب، خريطة، عرض، دمج، حذف، تعديل */
function rowOps(r) {
  const ph = (r.phones || [])[0];
  const wa = r.whatsapp || (ph && isMobile(ph) && !r.no_whatsapp ? ph : '');
  const map = safeUrl(mapOf(r));
  const ib = (href, ic, label, extra = '') => `<a class="icon-btn" href="${href}" aria-label="${label}" title="${label}" ${extra}>${I(ic, 'sm')}</a>`;
  // رسالة إشعار صاحب الرقم (الصيغة المعتمدة + رابط التعديل/الحذف/الإبلاغ) لأي بطاقة، لا للمرشحين وحدهم
  const mob = (r.phones || []).find(isMobile);
  const tok = mob ? ownerToken() : '';
  const notice = mob ? ib(waHref(mob, CONSENT_MSG(r, ownerLink(tok))), 'megaphone', 'إشعار صاحب الرقم', `target="_blank" rel="noopener" data-owner="${r.id}" data-ph="${esc(mob)}" data-tok="${tok}"`) : '';
  return `${ph ? ib(telHref(ph), 'phone', 'اتصال') : ''}${wa ? ib(waHref(wa), 'wa', 'واتساب', 'target="_blank" rel="noopener"') : ''}${notice}${map ? ib(esc(map), 'map', 'الخريطة', 'target="_blank" rel="noopener"') : ''}`
    + `${ib(`/?l=${r.id}`, 'eye', 'عرض في الدليل')}`
    + (ph && r.status === 'approved' ? P.hook('rowOps', r).join('') : '')
    + (r.status === 'approved' ? progList().filter((p) => p.on && ((ph && progFits(p, r)) || (p.keys || {})[r.id])).map((p) => `<button class="icon-btn" type="button" data-prog="${p.id}:${r.id}" aria-label="${esc(p.title)}" title="${esc(p.title)}">${I(p.icon, 'sm')}</button>`).join('') : '')
    + `<button class="icon-btn" type="button" data-send="${r.id}" aria-label="أرسل إلى رفيق الدرب أو اشحنلي أو الوظائف" title="أرسل إلى…">${I('megaphone', 'sm')}</button>`
    + `<button class="icon-btn" type="button" data-mergerow="${r.id}" aria-label="دمج مع بطاقة أخرى" title="دمج">${I('merge', 'sm')}</button>`
    + `<button class="icon-btn danger" type="button" data-delrow="${r.id}" aria-label="حذف" title="حذف">${I('trash', 'sm')}</button>`
    + `<button class="btn btn-soft" type="button" data-edit="${r.id}">${I('edit', 'sm')}تعديل</button>`;
}

function listingRow(r, { select = true, ops = '' } = {}) {
  const flags = [r.featured && I('star', 'sm'), r.verified && I('verified', 'sm'), (r.lat || r.map_url) && I('pin', 'sm')].filter(Boolean).join('');
  return `<div class="row${A.selected.has(r.id) ? ' sel' : ''}" data-id="${r.id}">
    ${select ? `<input type="checkbox" data-sel="${r.id}" ${A.selected.has(r.id) ? 'checked' : ''} aria-label="تحديد">` : `<span class="avatar" style="width:40px;height:40px;font-size:20px;border-radius:12px;--hue:${catHue(r.category_id)}">${catIcon(r.category_id)}</span>`}
    <div style="min-width:0"><div class="nm">${select ? `${catIcon(r.category_id)} ` : ''}${esc(r.name)} <span class="flags" style="color:var(--brand)">${flags}</span></div>
      <div class="sub"><span>#${r.id}</span><span>${esc(catName(r.category_id))}</span>${r.area ? `<span>${esc(r.area)}</span>` : ''}<span>${phonesHtml(r)}</span>${r.status !== 'approved' ? st(r.status) : ''}</div></div>
    <div class="ops">${ops || rowOps(r)}</div>
  </div>`;
}

// ─────────────── البرامج المستقلة (docs/PROGRAMS.md) ───────────────
// كل برنامج يصف نفسه في settings.prog_<اسمه>، وله في القاعدة دالة واحدة للإدارة <اسمه>_admin(p_act, p_arg). لا شيء هنا يخص برنامجاً بعينه.

const progList = () => Object.entries(A.settings || {}).filter(([k, p]) => /^prog_[a-z]{2,20}$/.test(k) && p && p.path === `/${k.slice(5)}/`)
  .map(([k, p]) => ({ ...p, id: k.slice(5), title: String(p.title || k.slice(5)), icon: /^[a-z-]{1,20}$/.test(p.icon || '') ? p.icon : 'tag' }));
/** تصنيف البطاقة ضمن البرنامج، أو في اسمها كلمة من `names` (كما في app.js) */
const progFits = (p, r) => (p.cats || []).includes(r.category_id) || (Array.isArray((p.names || {})[r.category_id]) && p.names[r.category_id].some((w) => typeof w === 'string' && w && String(r.name).toLowerCase().includes(w)));
const progCall = (p, p_act, p_arg = {}) => api(`/rest/v1/rpc/${p.id}_admin`, { method: 'POST', body: { p_act, p_arg } });
/** من أعاد الإرسال بعد انقطاع له طلبان، ولوحته مع الأخير وحده: يُعرض الأخير، فلا تُقبل لوحة لا يملكها أحد */
const lastAsk = (l) => l.filter((g, i) => !l.some((x, j) => j > i && x.card === g.card && x.phone === g.phone));
/** حال كل برنامج وحده: برنامج متعطل لا يمنع عرض غيره */
async function loadProgs() {
  A.progs = await Promise.all(progList().map((p) => progCall(p, 'list').then((r) => ({ ...p, r: { ...r, asks: lastAsk(r.asks) } })).catch((e) => ({ ...p, err: errMsg(e) }))));
  A.progAsks = A.progs.reduce((n, p) => n + (p.r ? p.r.asks.length : 0), 0);
}
/** الشاشة نفسها تُحدَّث: يبقى ما فيها ظاهراً وتُعطَّل أزراره حتى يصل الجديد، فلا تومض ولا يضيع موضع التمرير */
const waiting = (el, same) => { if (same) el.querySelectorAll('button').forEach((b) => { b.disabled = true; }); else el.innerHTML = '<p class="muted">جارٍ التحميل…</p>'; };
async function viewProgs(el, same) {
  const at = location.hash;
  waiting(el, same);
  // تفريع بوابة (progs?souq): إعلاناتها وحدها، بلا انتظار بقية البرامج
  const solo = P.ids.find((id) => P.mods[id] && P.mods[id].sub && P.mods[id].sub()[0] === at.slice(1).split('=')[0]);
  if (solo) { P.mods[solo].progs(el); return; }
  await loadProgs();
  if (location.hash !== at) return;
  const askHtml = (p, g) => {
    const same = (g.card_phones || []).includes(g.phone); const wa = (g.card_phones || []).find(isMobile);
    return `<div data-g="${g.id}" data-card="${g.card}" style="border-top:1px solid var(--line);padding-top:12px;margin-top:12px"><h3 style="margin:0 0 6px">${esc(g.card_name)}</h3>
      <p>${esc(g.text)}. أُرسل ${esc(fmtDate(g.at))}. رقم المرسل <bdi dir="ltr" style="white-space:nowrap">${esc(formatPhone(g.phone))}</bdi></p>
      <div class="warnbox" style="margin-bottom:10px"><span>${same ? 'رقم المرسل هو رقم البطاقة. كتبه بنفسه، فتأكد منه بمكالمة أو رسالة.' : `رقم المرسل <b>ليس في البطاقة</b>. أرقامها: ${(g.card_phones || []).map((x) => `<bdi dir="ltr" style="white-space:nowrap">${esc(formatPhone(x))}</bdi>`).join('، ') || 'لا يوجد'}. تأكد من صاحبها أولاً.`}${g.taken ? ' <b>والبرنامج مفعّل لهذه البطاقة من جهاز آخر.</b>' : ''}</span></div>
      <div class="ops" style="display:flex;flex-wrap:wrap;gap:8px"><a class="btn btn-soft" target="_blank" rel="noopener" href="${p.path}#${esc(g.key)}">${I('eye', 'sm')}معاينة</a>
        ${wa ? `<a class="btn btn-wa" target="_blank" rel="noopener" href="${esc(waHref(wa, `السلام عليكم 🌿\nوصلنا طلب لتفعيل «${p.title}» على بطاقتكم «${g.card_name}» في دليل حماة. هل أنتم من أرسله؟`))}">${I('wa', 'sm')}اسأل صاحب البطاقة</a>` : ''}
        ${g.taken ? '' : `<button class="btn btn-primary" type="button" data-ok="1">${I('check', 'sm')}موافقة ونشر</button>`}<button class="btn btn-soft" type="button" data-ok="">رفض</button></div></div>`;
  };
  // ما ينتظر موافقتك أولاً (الأقدم قبل الأحدث)، ثم ما تعذّر تحميله، ثم المتوقف، ثم البقية
  const rank = (p) => (p.r && p.r.asks.length ? 0 : p.err ? 1 : p.r.on ? 3 : 2);
  const oldest = (p) => (rank(p) ? 0 : Math.min(...p.r.asks.map((g) => Date.parse(g.at) || 0)));
  const asked = hashParam('asks') !== null && A.progs.some((p) => rank(p) === 0);   // من مربع «طلبات البرامج»: أصحاب الطلبات وحدهم
  const shown = A.progs.filter((p) => !asked || rank(p) === 0).sort((a, b) => rank(a) - rank(b) || oldest(a) - oldest(b));
  const one = (p) => `<details class="panel prog" data-p="${p.id}"${rank(p) < 2 ? ' open' : ''}><summary>${I(p.icon)}<b>${esc(p.title)}</b><small>${p.err ? 'تعذّر' : p.r.asks.length ? `${fmtNum(p.r.asks.length)} طلب` : p.r.on ? `${fmtNum(p.r.live)} بطاقة` : 'متوقف'}</small></summary>
      ${p.err ? `<p>${esc(p.err)}</p>` : `${p.r.asks.map((g) => askHtml(p, g)).join('')}
      <p${p.r.asks.length ? ' style="border-top:1px solid var(--line);padding-top:12px;margin-top:12px"' : ''}>${p.r.on ? `يعمل. مفعّل على ${fmtNum(p.r.live)} بطاقة.` : '<b>متوقف.</b> أزراره مخفية، وبياناته محفوظة.'}</p>
      <button class="btn btn-soft" type="button" data-on="${p.r.on ? '' : 1}">${p.r.on ? 'إيقاف البرنامج' : 'تشغيل البرنامج'}</button>
      ${p.r.asks.length ? '' : `<p class="muted" style="margin:12px 0 0">${p.page ? 'من يطلبه يراسلك على واتساب.' : 'لا طلبات بانتظارك.'}</p>`}`}</details>`;
  const wait = shown.filter((p) => rank(p) < 2); const rest = shown.filter((p) => rank(p) >= 2);
  const known = PROG_GROUPS.flatMap(([, ids]) => ids);
  const groups = [['بانتظارك', wait], ...PROG_GROUPS.map(([g, ids]) => [g, rest.filter((p) => ids.includes(p.id))]), ['أخرى', rest.filter((p) => !known.includes(p.id))]];
  el.innerHTML = shown.length ? groups.filter(([, l]) => l.length).map(([g, l]) => `<section class="prog-group"><h3>${g}</h3>${l.map(one).join('')}</section>`).join('')
    : '<div class="empty"><h3>لا برامج بعد</h3></div>';
  el.onclick = async (e) => {
    const b = e.target.closest('[data-ok], [data-on]'); if (!b) return;
    const p = A.progs.find((x) => x.id === b.closest('[data-p]').dataset.p); const pw = 'on' in b.dataset; const yes = !!(pw ? b.dataset.on : b.dataset.ok);
    const g = pw ? null : p.r.asks.find((x) => x.id === Number(b.closest('[data-g]').dataset.g));
    if (!(await confirmBox(pw ? (yes ? `تشغيل «${esc(p.title)}»؟ تعود أزراره إلى البطاقات.` : `إيقاف «${esc(p.title)}»؟ تختفي أزراره من كل البطاقات وتتوقف صفحاته، ولا يُحذف شيء.`)
      : yes ? `تفعيل «${esc(p.title)}» على بطاقة «${esc(g.card_name)}»؟` : `رفض طلب «${esc(g.card_name)}»؟`, { ok: pw ? (yes ? 'شغّل' : 'أوقف') : yes ? 'انشر' : 'ارفض', danger: !yes }))) return;
    el.querySelectorAll('button').forEach((x) => { x.disabled = true; });
    try {
      const r = pw ? await progCall(p, 'power', { on: yes }) : await progCall(p, 'decide', { id: g.id, card: g.card, ok: yes });
      if (r.ok) await progKeys(p.id);
      toast(r.ok ? (pw ? (yes ? 'عاد البرنامج إلى العمل' : 'توقف البرنامج') : yes ? 'نُشر. يظهر الزر على البطاقة خلال دقائق' : 'رُفض الطلب') : r.error === 'taken' ? 'البرنامج مفعّل لهذه البطاقة من جهاز آخر' : 'تغيّر هذا الطلب. راجعه من جديد', !r.ok);
    } catch (er) { toast(errMsg(er), true); }
    if (location.hash === at) reroute();
  };
  P.hook('progs', el);   // برنامج من programs.js له مفتاحه: يضيف بطاقته بنفسه
}
/** بطاقات البرنامج المفعّلة تغيّرت: زره على صف البطاقة يتبعها دون إعادة فتح الإدارة */
const progKeys = (id) => rest(`settings?key=eq.prog_${id}&select=value`).then((l) => { if (l[0]) A.settings[`prog_${id}`] = l[0].value; }).catch(() => {});
/** برنامج على بطاقة: رابط يفتح به صاحبها لوحته بلا موافقة ثانية، وإزالته منها */
function progSheet(p, r) {
  const ph = (r.phones || []).find(isMobile) || r.phones[0]; const tok = ownerToken(); const link = `${location.origin}${p.path}#${p.page ? `n=${r.id}` : `c=${tok}`}`;   // page: صفحة تعريف ببرنامج خارجي، تعرف البطاقة برقمها
  const own = ph && (p.page || p.invite);   // بلا دعوة (شام كاش): يضيفه صاحبه من لوحته، وهنا حاله وإزالته فقط
  const sh = openSheet(esc(p.title), `<p><b>${esc(r.name)}</b></p>${own ? `<p>${p.page ? 'أرسل صفحة التعريف لصاحب البطاقة. إن أراد البرنامج راسلك منها على واتساب.' : 'أرسل هذا الرابط لصاحب البطاقة وحده، أو افتحه بنفسك للتجربة. يظهر الزر على بطاقته حين ينتهي، بلا موافقة ثانية.'}</p>
    <div class="ops mt"><button class="btn btn-primary" type="button" id="pg-copy">${I('copy', 'sm')}نسخ الرابط</button>${isMobile(ph) ? `<a class="btn btn-wa" id="pg-wa" target="_blank" rel="noopener" href="${esc(waHref(ph, `السلام عليكم 🌿\n${p.invite || p.title}\n${p.page ? `التفاصيل وطلب التجربة لبطاقة «${r.name}»:` : `هذا رابطكم الخاص لبطاقة «${r.name}»، لا ترسلوه لأحد:`}\n${link}`))}">${I('wa', 'sm')}إرسال لصاحبه</a>` : ''}</div>` : ''}<div class="mt" id="pg-st"></div>`);
  const reg = () => { if (!p.page) registerOwnerLink(r.id, ph, tok); };
  if (own) sh.querySelector('#pg-copy').onclick = async () => { reg(); try { await navigator.clipboard.writeText(link); toast('نُسخ الرابط'); } catch { toast('تعذّر النسخ. استعمل زر الإرسال.', true); } };
  if (sh.querySelector('#pg-wa')) sh.querySelector('#pg-wa').onclick = reg;
  const get = (a) => progCall(p, a, { card: r.id }).then(({ card }) => {
    const n = sh.querySelector('#pg-st'); n.innerHTML = card ? `<p>${esc(card.text)}. آخر تعديل ${esc(fmtDate(card.at))}.</p><button class="btn btn-soft" type="button">إزالته من البطاقة نهائياً</button>` : '<p>غير مفعّل على هذه البطاقة بعد.</p>';
    if (card) n.querySelector('button').onclick = async () => { if (await confirmBox(`إزالة «${esc(p.title)}» من بطاقة «${esc(r.name)}»؟ تُحذف بياناته لهذه البطاقة نهائياً.`, { ok: 'أزله', danger: true })) { if (await get('off')) { await progKeys(p.id); toast('أُزيل من البطاقة'); } } };
    return true;
  }).catch((e) => toast(errMsg(e), true));
  if (p.page) { if ((p.keys || {})[r.id]) sh.querySelector('#pg-st').innerHTML = `<p>على بطاقته الآن زر «${esc(p.open)}».</p>`; return; }
  get('card');
}

// ─────────────── النافذة (Sheet) ───────────────

let sheet = null;
function openSheet(title, body, { wide = true } = {}) {
  closeSheet();
  const bd = document.createElement('div');
  bd.className = 'backdrop';
  const sh = document.createElement('div');
  sh.className = `sheet${wide ? ' wide' : ''}`;
  sh.setAttribute('role', 'dialog');
  sh.setAttribute('aria-modal', 'true');
  sh.tabIndex = -1;
  sh.innerHTML = `<div class="grab"></div><div class="sheet-head"><h2>${title}</h2><button class="icon-btn" type="button" data-close aria-label="إغلاق">${I('x')}</button></div><div class="sheet-body">${body}</div>`;
  document.body.append(bd, sh);
  document.documentElement.style.overflow = 'hidden';
  requestAnimationFrame(() => { bd.classList.add('show'); sh.classList.add('show'); });
  bd.addEventListener('click', userClose);
  sh.querySelector('[data-close]').addEventListener('click', userClose);
  sheet = { bd, sh, guard: null, onClose: null, watch: null };
  watchBack(sheet);
  sh.focus({ preventScroll: true });
  return sh;
}
/** زر الرجوع في الجوال يغلق النافذة (CloseWatcher في أندرويد)، ويبقى يعمل إن اختار متابعة التعديل */
function watchBack(s) {
  if (typeof CloseWatcher === 'undefined') return;
  try {
    s.watch = new CloseWatcher();
    s.watch.onclose = async () => { if (sheet !== s) return; await userClose(); if (sheet === s) watchBack(s); };
  } catch { /* لا يدعمه المتصفح */ }
}
/** إغلاق من المستخدم (✕ أو الخلفية أو Escape): يسأل أولاً إن كان في النافذة ما لم يُحفظ */
const mayClose = async () => !(sheet && sheet.guard && sheet.guard()) || confirmBox('في النافذة تعديلات لم تُحفظ. هل تغلقها دون حفظ؟', { ok: 'إغلاق دون حفظ', cancel: 'متابعة التعديل', danger: true });
async function userClose() { const s = sheet; if (s && await mayClose() && sheet === s) closeSheet(); }
function closeSheet() {
  if (!sheet) return;
  const { bd, sh, onClose, watch } = sheet;
  if (watch) { watch.onclose = null; watch.destroy(); }
  bd.classList.remove('show');
  sh.classList.remove('show');
  setTimeout(() => { bd.remove(); sh.remove(); }, 300);
  sheet = null;
  document.documentElement.style.overflow = '';
  if (onClose) onClose();
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sheet && !document.querySelector('dialog[open]')) { e.preventDefault(); userClose(); } // وإلا أغلقت الضغطة نفسها سؤال التأكيد
});

function confirmBox(msg, { ok = 'تأكيد', cancel = 'إلغاء', danger = false } = {}) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'confirm';
    d.innerHTML = `<p>${msg}</p><form method="dialog" class="confirm-ops"><button value="ok" class="btn ${danger ? 'btn-danger' : 'btn-primary'}">${ok}</button><button value="" class="btn btn-soft"${danger ? ' autofocus' : ''}>${cancel}</button></form>`;
    document.body.append(d);
    d.addEventListener('close', () => { resolve(d.returnValue === 'ok'); d.remove(); });
    d.addEventListener('click', (e) => { if (e.target === d) d.close(''); });
    d.showModal();
  });
}

// ─────────────── الخريطة والإحداثيات ───────────────

const OLC = '23456789CFGHJMPQRVWX';
function olcDecode(code) {
  code = code.toUpperCase().replace('+', '');
  let lat = -90;
  let lng = -180;
  let res = 20;
  const pairs = code.slice(0, 10);
  for (let i = 0; i < pairs.length; i += 2) {
    lat += OLC.indexOf(pairs[i]) * res;
    lng += OLC.indexOf(pairs[i + 1]) * res;
    if (i + 2 < pairs.length) res /= 20;
  }
  let latRes = res;
  let lngRes = res;
  if (code.length > 10) {
    const d = OLC.indexOf(code[10]);
    latRes = res / 5;
    lngRes = res / 4;
    lat += Math.floor(d / 4) * latRes;
    lng += (d % 4) * lngRes;
  }
  return [lat + latRes / 2, lng + lngRes / 2];
}
function olcRecover(short, ref = [35.1318, 36.7578]) {
  const head = short.toUpperCase().split('+')[0];
  if (head.length >= 8) return olcDecode(short);
  const pad = 8 - head.length;
  const resolution = 20 ** (2 - pad / 2);
  let la = ref[0] + 90;
  let ln = ref[1] + 180;
  let prefix = '';
  let r = 20;
  while (prefix.length < pad) {
    prefix += OLC[Math.floor(la / r)] + OLC[Math.floor(ln / r)];
    la %= r;
    ln %= r;
    r /= 20;
  }
  let [lat, lng] = olcDecode(prefix.slice(0, pad) + short.toUpperCase());
  const half = resolution / 2;
  if (ref[0] + half < lat) lat -= resolution; else if (ref[0] - half > lat) lat += resolution;
  if (ref[1] + half < lng) lng -= resolution; else if (ref[1] - half > lng) lng += resolution;
  return [lat, lng];
}
/** حماة وريفها (سلمية ومصياف والسقيلبية خارج حدود المدينة) */
const inHama = (lat, lng) => lat >= 34.4 && lat <= 35.6 && lng >= 36.2 && lng <= 37.6;

/** إحداثيات مكتوبة وحدها «35.146302,36.776140» (تُلصق من خرائط غوغل) → [lat, lng] أو null */
const plainCoords = (t) => { const m = String(t || '').match(/^\s*(-?\d{1,3}\.\d{3,})[\s,،]+(-?\d{1,3}\.\d{3,})\s*$/); return m && inHama(+m[1], +m[2]) ? [+m[1], +m[2]] : null; };
/** اليوم بتوقيت دمشق yyyy-mm-dd (بتوقيت غرينتش كان يُكتب تاريخ الأمس بين منتصف الليل والثالثة) */
const dayDam = (t = Date.now()) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Damascus' });
const coordsUrl = (la, ln) => `https://www.google.com/maps/search/?api=1&query=${la},${ln}`;

/** يستخرج الإحداثيات والاسم من رابط خرائط أو عنوان فيه Plus Code أو إحداثيات مكتوبة */
function parseMap(text) {
  const raw = String(text || '');
  let u;
  try { u = decodeURIComponent(raw.replace(/\+/g, ' ')); } catch { u = raw.replace(/\+/g, ' '); }
  const out = { lat: null, lng: null, name: '' };
  const m1 = u.match(/^\s*(-?\d{1,3}\.\d{3,})[\s,،]+(-?\d{1,3}\.\d{3,})\s*$/) // «!3d…!4d…» هو الدبوس نفسه، و«@…» مركز الشاشة فقط (قد يبعد مئات الأمتار) فيأتي آخراً
    || u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || u.match(/[?&](?:q|query|ll|daddr|destination)=(?:loc:)?\s*(-?\d+\.\d+),\s*(-?\d+\.\d+)/)
    || u.match(/\/(?:search|place)\/(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || u.match(/@(-?\d+\.\d+),\s*(-?\d+\.\d+)/);
  if (m1) { out.lat = +m1[1]; out.lng = +m1[2]; }
  if (out.lat === null) {
    const PCX = /\b([23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3})\b/i;
    let dec = raw;
    try { dec = decodeURIComponent(raw); } catch { /* keep raw */ }
    const pc = raw.match(PCX) || dec.match(PCX);
    if (pc) [out.lat, out.lng] = olcRecover(pc[1]);
  }
  if (out.lat !== null && !inHama(out.lat, out.lng)) { out.lat = null; out.lng = null; }
  const place = u.match(/\/place\/([^/@]+)/);
  const query = u.match(/[?&]query=([^&]+)/);
  if (place && !/^\s*-?\d+[.°]/.test(place[1])) out.name = place[1].trim();
  else if (query && !/^-?\d/.test(query[1])) out.name = query[1].split(',')[0].trim();
  return out;
}

// ─────────────── الرئيسية ───────────────

function viewDash(el) {
  const s = { days: [], top: [], misses: [], searches: [], ...(A.stats || {}) };
  const days = new Map();
  for (const d of s.days) {
    if (!days.has(d.day)) days.set(d.day, {});
    days.get(d.day)[d.kind] = d.count;
  }
  const list = [];
  for (let i = 29; i >= 0; i--) {
    const day = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
    list.push([day, days.get(day) || {}]);
  }
  const sum = (k) => list.reduce((a, [, v]) => a + (v[k] || 0), 0);
  const max = Math.max(1, ...list.map(([, v]) => (v.call || 0) + (v.whatsapp || 0) + (v.view || 0)));
  const maxV = Math.max(1, ...list.map(([, v]) => v.visit || 0));
  const chart = list.map(([day, v]) => {
    const h = (n) => `${(n / max) * 100}%`;
    return `<div class="col" data-tip="${day.slice(5)}: ${v.view || 0} مشاهدة · ${v.call || 0} اتصال · ${v.whatsapp || 0} واتساب"><div class="seg" style="height:${h(v.call || 0)};background:var(--brand)"></div><div class="seg" style="height:${h(v.whatsapp || 0)};background:var(--wa)"></div><div class="seg" style="height:${h(v.view || 0)};background:var(--gold-2);opacity:.55"></div></div>`;
  }).join('');
  const chartV = list.map(([day, v]) => `<div class="col" data-tip="${day.slice(5)}: ${v.visit || 0} زيارة · ${v.search || 0} بحث"><div class="seg" style="height:${((v.visit || 0) / maxV) * 100}%;background:var(--brand)"></div></div>`).join('');
  const t = { ...hubCounts(), sender: senderReports().length, edit: A.listings.filter(isEdit).length,
    stale: A.listings.filter((r) => isCand(r) && isSent(r) && (sentDays(r) ?? 0) >= STALE_DAYS).length };
  const progTasks = P.hook('task').flat();
  const statsOpen = !!($('#dash-stats', el) || {}).open;   // التحديث الدوري لا يطوي ما فتحته
  // rank: ترتيب المهمة بين ما ينتظرك؛ 0 عدّاد للعلم (لا يُلوَّن ويبقى آخراً)
  const task = (href, n, label, hint, ic, rank) => `<a class="task${rank && n ? ' on' : ''}" data-rank="${rank}" href="${href}">${I(ic)}<b>${fmtNum(n)}</b><span>${label}<small>${hint}</small></span></a>`;
  el.innerHTML = `
    <div class="panel tasks-panel" style="margin-top:0"><h2>${I('check')}مهام اليوم</h2>
      ${backupAgeDays() === null || backupAgeDays() >= BACKUP_DAYS ? `<div class="warnbox" style="margin-bottom:10px">${I('alert', 'sm')}${backupAgeDays() === null ? 'لم تأخذ نسخة احتياطية من هذا الجهاز بعد.' : `مضى ${fmtNum(backupAgeDays())} يوماً على آخر نسخة احتياطية.`} <a href="#io" style="font-weight:700;color:var(--brand)">خذ نسخة كاملة الآن</a></div>` : ''}
      <p class="muted tasks-none" style="margin:0 0 10px" hidden>لا شيء ينتظرك الآن 🎉</p>
      <div class="tasks">
        ${task('#cands?tab=todo', t.todo, 'مرشحون للمراسلة', 'أرسل لهم رسالة الموافقة', 'wa', 5)}
        ${task('#cands?tab=sent', t.sent, 'بانتظار ردّهم', t.stale ? `منهم ${fmtNum(t.stale)} منذ أكثر من أسبوع: أعد مراسلتهم` : 'انشر من وافق منهم', 'clock', 6)}
        ${task('#cands?tab=rep', t.rep, 'بلاغات', t.sender ? `منها ${fmtNum(t.sender)} من جهاز المرسل لا صاحب الرقم` : 'صحّح أو أخفِ', 'flag', 3)}
        ${t.edit ? task('#cands?tab=edit', t.edit, 'بطاقات عُدّلت', 'أشعر أصحابها بالتعديل', 'edit', 4) : ''}
        ${progTasks.map((x) => task(x.href, x.n, x.label, x.hint, x.icon, x.rank ?? 2)).join('')}
        ${progList().length ? task('#progs?asks', A.progAsks || 0, 'طلبات البرامج', 'طلبات تفعيل تنتظر موافقتك', 'grid', 1) : ''}
        ${task('#listings', s.approved, 'منشور في الدليل', 'عدد الأنشطة الظاهرة للزوار', 'list', 0)}
      </div></div>
    <div class="quick-links">
      <a class="btn btn-primary" href="/" target="_blank" rel="noopener">${I('external', 'sm')}فتح الدليل العام</a>
      <a class="btn btn-gold" href="#new">${I('plus', 'sm')}نشاط جديد</a>
      <a class="btn btn-gold" href="#add">${I('plus', 'sm')}أضف إعلانات</a>
      ${P.hook('quick').join('')}
    </div>
    <div class="more-links">
      <a href="#quality">${I('check')}جودة البيانات</a><a href="#cats">${I('grid')}التصنيفات</a><a href="#areas">${I('pin')}الأحياء</a>
      <a href="#cands">${I('inbox')}الأرقام الواردة</a><a href="#progs">${I('grid')}البرامج</a>${[...pv('fajr'), ...pv('tasbih')].map(([k, l, ic]) => `<a href="#${k}">${I(ic)}${l}</a>`).join('')}<a href="#settings">${I('settings')}الإعدادات</a><a href="#io">${I('download')}استيراد وتصدير</a><a href="#excl">${I('x')}الأرقام المستبعدة</a><a href="#log">${I('history')}سجل التعديلات</a>
    </div>
    <details class="panel" id="dash-stats" style="margin-top:12px"${statsOpen ? ' open' : ''}><summary><b>📊 الإحصاءات</b></summary>
    <div class="kpis" style="margin-top:12px">
      <a class="kpi ${s.pending ? 'warn' : ''}" href="#pending"><small>طلبات بانتظار المراجعة</small><b>${fmtNum(s.pending)}</b></a>
      <a class="kpi ${s.reports_open ? 'warn' : ''}" href="#reports"><small>بلاغات مفتوحة</small><b>${fmtNum(s.reports_open)}</b></a>
      <a class="kpi good" href="#listings"><small>منشور</small><b>${fmtNum(s.approved)}</b></a>
      <a class="kpi" href="#listings" data-only="nophone"><small>بلا رقم هاتف</small><b>${fmtNum(s.no_phone)}</b></a>
      <a class="kpi" href="#listings" data-only="noloc"><small>بلا موقع</small><b>${fmtNum(s.no_location)}</b></a>
      <div class="kpi"><small>زيارات آخر 30 يوماً</small><b>${fmtNum(sum('visit'))}</b></div>
    </div>
    <div class="panel-grid">
      <div class="panel"><h2>${I('phone')}التواصل خلال 30 يوماً</h2><div class="chart">${chart}</div>
        <div class="legend"><span><i style="background:var(--brand)"></i>اتصال ${fmtNum(sum('call'))}</span><span><i style="background:var(--wa)"></i>واتساب ${fmtNum(sum('whatsapp'))}</span><span><i style="background:var(--gold-2)"></i>مشاهدة ${fmtNum(sum('view'))}</span><span><i style="background:var(--muted)"></i>خريطة ${fmtNum(sum('map'))}</span></div></div>
      <div class="panel"><h2>${I('chart')}الزيارات والبحث</h2><div class="chart">${chartV}</div>
        <div class="legend"><span><i style="background:var(--brand)"></i>زيارة ${fmtNum(sum('visit'))}</span><span>بحث ${fmtNum(sum('search'))}</span><span>إضافات ${fmtNum(sum('submission'))}</span><span>بلاغات ${fmtNum(sum('report'))}</span><span title="طلبات رُفضت لتجاوز حدّ المعدل (إضافة، بلاغ، «الرقم خطأ»، صاحب الرقم). إن زادت كثيراً فارفع الحدود في private.rate_limits">${sum('rate') ? '⚠️ ' : ''}رُفضت لكثرتها ${fmtNum(sum('rate'))}</span></div></div>
    </div>
    <div class="panel-grid">
      <div class="panel"><h2>${I('star')}الأكثر تواصلاً <small class="muted" style="font-weight:400;font-size:13px">(منذ البداية)</small></h2>${s.top.length ? `<ol class="rank">${s.top.map((t) => `<li><span class="grow"><a href="#" data-edit="${t.id}">${esc(t.name)}</a></span><span class="v">📞 ${fmtNum(t.calls)} · 💬 ${fmtNum(t.whatsapp)} · 👁 ${fmtNum(t.views)}</span></li>`).join('')}</ol>` : '<p class="muted">لا توجد بيانات بعد. ستظهر هنا الأنشطة التي يتصل بها الناس أكثر.</p>'}</div>
      <div class="panel"><h2>${I('search')}بحثوا ولم يجدوا</h2><p class="muted" style="margin:-6px 0 10px;font-size:13px">فرص لإضافة أنشطة ناقصة إلى الدليل.</p>${s.misses.length ? `<ol class="rank">${s.misses.map((t) => `<li><span class="grow">${esc(t.term)}</span><span class="v">${fmtNum(t.misses)} مرة</span><button class="btn btn-ghost" style="min-height:30px;padding:0 8px" data-term="${esc(t.term)}">بحث</button></li>`).join('')}</ol>` : '<p class="muted">لا توجد عمليات بحث فاشلة مسجلة.</p>'}</div>
    </div>
    <div class="panel"><h2>${I('search')}أكثر ما يُبحث عنه</h2>${s.searches.length ? `<div class="toolbar" style="margin:0">${s.searches.map((t) => `<span class="pill">${esc(t.term)} <small style="opacity:.6">${fmtNum(t.hits)}</small></span>`).join('')}</div>` : '<p class="muted">لا توجد بيانات بعد.</p>'}</div></details>`;
  /** ما فيه شيء ينتظرك أولاً بترتيب rank، ثم الفارغ، ثم العدّادات. يُعاد بعد وصول أعداد البرامج */
  const sortTasks = () => {
    const box = $('.tasks', el); if (!box) return;
    const key = (a) => Number(a.dataset.rank) + (a.dataset.rank === '0' ? 200 : a.classList.contains('on') ? 0 : 100);
    [...box.children].sort((a, b) => key(a) - key(b)).forEach((a) => box.append(a));
    $('.tasks-none', el).hidden = !!$('.task.on', box);
  };
  sortTasks();
  const setTask = (href, n) => { const a = $(`.task[href="${href}"]`, el); if (a) { a.classList.toggle('on', n > 0 && a.dataset.rank !== '0'); $('b', a).textContent = fmtNum(n); sortTasks(); } };
  loadProgs().then(() => setTask('#progs?asks', A.progAsks)).catch(() => {});
  for (const x of progTasks) x.load().then((n) => setTask(x.href, n)).catch(() => {});
  el.querySelectorAll('[data-only]').forEach((a) => a.addEventListener('click', () => { A.f = { q: '', cat: '', status: 'approved', flag: a.dataset.only, area: '', sort: 'new' }; A.page = 0; }));
  el.querySelectorAll('[data-term]').forEach((b) => b.addEventListener('click', () => { A.f = { q: b.dataset.term, cat: '', status: 'all', flag: '', area: '', sort: 'new' }; A.page = 0; location.hash = 'listings'; }));
}

// ─────────────── الوارد: كل ما ينتظرك في قائمة واحدة، وأزراره في مكانها ───────────────
// البرامج تعطي بنودها بدالة inbox() = [{ at, tag, title, text, phone, acts: [[مفتاح، نص، أساسي]], run(مفتاح) }] ولا يعرفها هذا الملف.
/** طلبات الزوار كلها، وما أُضيف خلال 3 أيام ولم يُنشر */
const inboxCards = () => A.listings.filter((r) => isCand(r) && !isSent(r) && (r.source === 'public' || Date.now() - Date.parse(r.created_at) < 3 * 86400000))
  .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
let inboxProg = 0;   // آخر عدد معروف لبنود البرامج
const loadInbox = async () => {
  const lists = await Promise.all(P.hook('inbox').map((p) => p.catch(() => null)));
  const items = lists.filter(Boolean).flat().sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
  inboxProg = items.length;
  return { items, failed: lists.some((x) => !x) };
};
const inboxTotal = () => inboxProg + inboxCards().length + A.reports.filter((r) => r.status === 'open').length;
function inboxBadge() {
  const n = inboxTotal(); subBadges();
  $$('[data-count="wared"]').forEach((el) => { el.hidden = !n; el.textContent = fmtNum(n); });
}
/** بطاقة بلا تصنيف لا تظهر في أي قسم: تُفتح ليُختار تصنيفها، وحالتها «منشور» جاهزة للحفظ */
function needsCat(r) {
  if (r.category_id) return false;
  editListing(r.id, { status: 'approved' });
  toast('اختر تصنيف البطاقة ثم احفظ لتُنشر', true);
  return true;
}
async function viewInbox(el, same) {
  waiting(el, same);
  const turn = viewInbox.turn = (viewInbox.turn || 0) + 1;
  const progs = loadProgs().catch(() => {});   // طلبات البرامج يُكتب رابطها حين تصل، ولا ينتظرها الوارد
  const { items, failed } = await loadInbox();
  if (turn !== viewInbox.turn || !el.isConnected || !onView('wared')) return;
  inboxBadge();
  const reports = A.reports.filter((r) => r.status === 'open').length;
  const cards = inboxCards();
  const catName = (id) => (A.cats.find((c) => c.id === id) || {}).name;
  const box = (head, body) => `<div class="panel" style="margin:0 0 10px">${head}${body}</div>`;
  const acts = (x) => `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">${x}</div>`;
  const tel = (p) => (p ? `<bdi dir="ltr">${esc(formatPhone(p))}</bdi>` : '');
  const wa = (p) => (p && isMobile(p) ? `<a class="btn btn-soft" target="_blank" rel="noopener" href="${esc(waHref(p))}">${I('wa', 'sm')}واتساب</a>` : '');
  const links = () => [A.progAsks ? `<a class="btn btn-primary btn-block" href="#progs?asks">طلبات تفعيل البرامج (${fmtNum(A.progAsks)})</a>` : '',
    reports ? `<a class="btn btn-primary btn-block" href="#cands?tab=rep">${I('flag', 'sm')}بلاغات مفتوحة (${fmtNum(reports)})</a>` : ''].filter(Boolean).join('');
  const itemBox = (x, i) => box(`<p style="margin:0"><span class="pill">${esc(x.tag)}</span> <b>${esc(x.title)}</b></p>`,
    `<p style="margin:4px 0 0">${x.text ? `${esc(x.text)}<br>` : ''}${tel(x.phone)}</p>${acts(x.acts.map(([k, l, main]) => `<button type="button" class="btn ${main ? 'btn-primary' : 'btn-soft'}" data-in="${i}" data-k="${k}">${esc(l)}</button>`).join('') + wa(x.phone))}`);
  const cardBox = (r) => box(`<p style="margin:0"><span class="pill">${r.source === 'public' ? 'طلب إضافة' : 'بطاقة مرشحة'}</span> <b>${esc(r.name)}</b></p>`,
    `<p style="margin:4px 0 0">${[catName(r.category_id), r.area, r.address].filter(Boolean).map(esc).join('، ')}${(r.phones || []).length ? `<br>${r.phones.map(tel).join(' · ')}` : ''}</p>${acts(`<button type="button" class="btn btn-primary" data-pub="${r.id}">نشر</button><button type="button" class="btn btn-soft" data-edit="${r.id}">${I('edit', 'sm')}تعديل</button><button type="button" class="btn btn-soft" data-no="${r.id}">استبعاد</button>${wa((r.phones || []).find(isMobile))}`)}`);
  el.innerHTML = `${failed ? '<div class="warnbox" style="margin-bottom:10px">تعذّر تحميل بعض البوابات. حدّث الصفحة.</div>' : ''}
    <div id="in-links" style="display:grid;gap:8px;margin-bottom:10px"></div>
    ${items.map(itemBox).join('')}
    ${cards.slice(0, 30).map(cardBox).join('')}
    ${cards.length > 30 ? '<a class="btn btn-soft btn-block" href="#cands">كل المرشحين</a>' : ''}
    <div class="empty" id="in-none" hidden><h3>لا شيء ينتظرك 🎉</h3></div>`;
  const drawLinks = () => { const l = $('#in-links', el); if (!l || turn !== viewInbox.turn) return; const h = links(); l.innerHTML = h; l.hidden = !h; $('#in-none', el).hidden = !!(items.length || cards.length || h || failed); };
  drawLinks();
  progs.then(() => { if (onView('wared')) { drawLinks(); subBadges(); } });
  const again = () => { renderNavCounts(); if (onView('wared')) reroute(); };
  el.onclick = async (e) => {
    const b = e.target.closest('[data-in], [data-pub], [data-no]');
    if (!b) return;
    const d = b.dataset;
    b.disabled = true;
    try {
      if (d.in !== undefined) {
        if (await items[Number(d.in)].run(d.k) === false) { b.disabled = false; return; }
        toast('تم ✓'); again(); return;
      }
      const r = A.byId.get(Number(d.pub || d.no));
      if (!r) return;
      if (d.no && (r.phones || []).length) { b.disabled = false; excludeListing(r, again); return; }
      if (d.pub && needsCat(r)) { b.disabled = false; return; }
      await patchCard(r.id, { status: d.pub ? 'approved' : 'rejected' });
      toast(d.pub ? 'تم النشر ✓' : 'تم الاستبعاد'); refreshStats(); again();
    } catch (er) { toast(errMsg(er), true); b.disabled = false; if (d.in === undefined && !A.byId.has(Number(d.pub || d.no))) again(); }
  };
}

// ─────────────── أضف: إعلان أو دفعة إعلانات، كل واحد إلى كل بوابة تناسبه (route.js) ───────────────
// الوجهات: «بطاقة في الدليل» وكل ما تعرضه البرامج في dest() = { prog, kind, short, match, fields, ads(), add(v) ← {ok,id}, pics؟(id, ملفات، kind) }.
const ADD_KEY = 'dh:add';
const routeLib = () => import('./route.js?v=7');
A.add = store.get(ADD_KEY) || { text: '', items: [], live: true };
const addSave = () => store.set(ADD_KEY, { ...A.add, items: A.add.items.map(({ files, ...x }) => x) });
const addDests = () => P.hook('dest').flat().map((d) => ({ ...d, key: `${d.prog}:${d.kind}` }));
/** يفتح الشاشة بنص جاهز ويوزعه */
function openAdd(text) {
  if (text) { A.add.text = text; A.add.go = true; }
  if (onView('add')) reroute(); else location.hash = 'add';
}
/** خانة بحث فوق قائمة طويلة من الإعلانات */
function filterRows(box) {
  const rows = $$('[data-id]', box); if (rows.length < 8) return;
  const inp = document.createElement('input');
  inp.className = 'input'; inp.type = 'search'; inp.placeholder = 'بحث بالعنوان أو الرقم'; inp.style.margin = '10px 0';
  const text = new Map(rows.map((r) => [r, normalize(r.textContent) + r.textContent.replace(/\D/g, '')]));
  inp.oninput = () => { const q = normalize(toLatinDigits(inp.value)).trim(); const d = q.replace(/\s/g, ''); rows.forEach((r) => { r.hidden = !!q && !text.get(r).includes(/^\d+$/.test(d) ? d : q); }); };
  rows[0].before(inp);
}
let addAds = {};   // إعلانات كل برنامج المنشورة، لكشف المكرر
async function addItem(text, files = null) {
  const R = await routeLib(); const { kit } = await adTools();
  const phones = R.phonesOf(text); const phone = R.mobileOf(text); const shop = R.isShop(text);
  const a = kit.parse(text); const old = A.listings.find((r) => r.status !== 'rejected' && (r.phones || []).some((p) => phones.includes(p)));
  const to = []; const dup = {}; const trip = R.tripOf(text); let cat = a.category_id || '';
  for (const d of addDests()) {
    if (!d.match || !d.match.test(text) || to.concat(Object.keys(dup)).some((k) => k.startsWith(`${d.prog}:`))) continue;
    cat = cat || d.cat || '';   // بطاقة سيارة النقل «خدمات توصيل» والسفريات «مكاتب سفر» (docs/RULES.md)
    const same = phone && (addAds[d.prog] || []).find((x) => x.phone === phone && x.status !== 'done' && R.sameAd(x, text));
    if (same) dup[d.key] = same.title || `${same.from} ← ${same.to}`; else to.push(d.key);
  }
  if (!old && (shop || (!to.length && !Object.keys(dup).length))) to.push('card');
  let title = ((to.includes('card') && a.name) || R.titleOf(text)).slice(0, 60);
  if (files && !/[\u0621-\u064A]{3}/.test(title)) title = '';   // قراءة صورة مشوّهة («ERT»): يُكتب العنوان باليد ولا يُنشر خطأ
  return { id: Date.now() + Math.random(), text, title, area: a.area || guessArea(text) || '', phone: phone || phones[0] || '', cat,
    from: trip.from, toPlace: trip.to, to, dup, old: old ? old.id : 0, done: {}, err: '', files };
}
async function addLoadAds() {
  const by = new Map(addDests().map((d) => [d.prog, d.ads]));
  await Promise.all([...by].map(async ([k, f]) => { try { addAds[k] = await f(); } catch { addAds[k] = addAds[k] || []; } }));
}
const addLeft = (x) => x.to.filter((k) => !x.done[k]);
/** ينشر بنداً في كل وجهاته، ويعيد true إن اكتمل */
async function addPublish(x) {
  x.err = '';
  const v = { note: (await routeLib()).noteOf(x.text), phone: normalizePhone(toLatinDigits(x.phone)), title: x.title.trim(), area: x.area.trim(), from: x.from.trim(), to: (x.toPlace || '').trim() };
  for (const key of addLeft(x)) {
    try {
      if (key === 'card') {
        const R = await routeLib(); const phones = [...new Set([v.phone, ...R.phonesOf(x.text)])].filter(Boolean);
        if (!v.title || !(phones.length || v.area)) { x.err = 'البطاقة يلزمها اسم ورقم'; continue; }
        const live = phones.length ? await rest(`listings?phones=ov.{${phones.join(',')}}&status=neq.rejected&select=*`) : [];
        if (live.length) { upsertMany(live); x.old = live[0].id; x.done.card = 'لها بطاقة من قبل'; continue; }
        const { kit, near } = await adTools(); const p = kit.plan(kit.parse(x.text), near, { excluded: A.exSet });
        const cat = Number(x.cat) || (p.body && p.body.category_id) || null;
        const body = { tags: [], admin_note: `➕ ${dayDam()} من إعلان`, ...(p.action === 'new' ? p.body : {}), name: v.title, area: v.area || (p.body && p.body.area) || null, phones, category_id: cat, source: 'admin',
          status: A.add.live && cat && phones.length ? 'approved' : 'pending' };
        const [row] = await rest('listings', { method: 'POST', body, headers: rep });
        upsertLocal(row); x.old = row.id; x.done.card = row.status === 'approved' ? 'نُشرت البطاقة' : 'حُفظت في «الوارد» (ينقصها التصنيف)';
        continue;
      }
      const d = addDests().find((y) => y.key === key); if (!d) { x.err = 'بوابة لم تُحمَّل، حدّث الصفحة'; continue; }
      if (!/^09\d{8}$/.test(v.phone)) { x.err = 'يلزم رقم جوال 09xxxxxxxx'; continue; }
      if (d.fields.includes('title') && v.title.length < 2) { x.err = 'اكتب العنوان'; continue; }
      const r = await d.add(v);
      if (!r || !r.ok) { x.err = `لم يُقبل في ${d.short}: تحقق من الخانات`; continue; }
      x.done[key] = 'نُشر';
      if (d.pics && x.files && x.files.length && r.id) { const n = await d.pics(r.id, x.files, d.kind); x.done[key] = n ? `نُشر مع ${n} صور` : 'نُشر، ولم تُرفع الصور'; }
    } catch (e) { x.err = errMsg(e); }
  }
  return !addLeft(x).length;
}
/** إعلان لبوابة بلا رقم جوال صالح */
const badPhone = (x) => addLeft(x).some((k) => k !== 'card') && !isMobile(normalizePhone(toLatinDigits(x.phone)));
let addBusy = false;   // نشر جارٍ: يبقى معروفاً إن خرجتَ من الشاشة وعدت، فلا يُنشر الإعلان مرتين
function viewAdd(el) {
  const S = A.add; const dests = addDests();
  const short = Object.fromEntries([...dests.map((d) => [d.key, d.short || d.label]), ['card', '📒 بطاقة في الدليل']]);
  const need = (x, f) => x.to.some((k) => { const d = dests.find((y) => y.key === k); return d && d.fields.includes(f); });
  el.innerHTML = `<div class="panel" style="margin-top:0">
      <p style="margin:0 0 8px">الصق إعلاناً أو عدة إعلانات دفعة واحدة. يذهب كل إعلان إلى كل بوابة تناسبه.</p>
      <textarea id="add-txt" class="input" rows="6" placeholder="الصق هنا رسائل واتساب أو المنشورات"></textarea>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px"><button class="btn btn-primary" type="button" id="add-go" style="flex:2">وزّع الإعلانات</button>
        <label class="btn btn-soft" style="flex:1">📷 من صورة<input type="file" id="add-img" accept="image/*" multiple hidden></label></div>
      <p class="muted" id="add-st" role="status" style="margin:8px 0 0"></p>
      <label style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="add-live"${S.live ? ' checked' : ''}> انشر البطاقات المكتملة فوراً</label></div>
    <div id="add-list" style="display:grid;gap:10px"></div>
    <div id="add-all" style="position:sticky;bottom:76px;margin-top:10px;display:flex;gap:8px"></div>`;
  const txt = $('#add-txt', el); const list = $('#add-list', el);
  txt.value = S.text;
  const item = (x, i) => {
    const left = addLeft(x); const ok = !left.length && Object.keys(x.done).length;
    const bad = badPhone(x);
    const field = (f, t, v, more = '') => `<input class="input" data-f="${f}" placeholder="${t}" value="${esc(v)}" ${more}>`;
    const old = x.old && A.byId.get(x.old);
    return `<div class="panel" data-x="${i}" style="margin:0${ok ? ';opacity:.75' : ''}"><p style="margin:0 0 8px"><b>${i + 1}. ${esc(x.title || 'بلا عنوان')}</b>${old ? `<br><span class="muted">له بطاقة:</span> <a href="#" data-edit="${old.id}">${esc(old.name)}</a>` : ''}</p>
      ${ok ? '' : `<div style="display:flex;gap:6px;flex-wrap:wrap">${Object.entries(short).filter(([k]) => x.open || !x.to.length || x.to.includes(k)).map(([k, t]) => { const on = x.to.includes(k); return `<button type="button" class="btn ${on ? 'btn-primary' : 'btn-soft'}" data-to="${k}" aria-pressed="${on}" style="min-height:36px;padding:4px 10px;font-size:13px"${x.done[k] ? ' disabled' : ''}>${on ? '✓ ' : ''}${esc(t)}</button>`; }).join('')}${x.open || !x.to.length ? '' : '<button type="button" class="btn btn-soft" data-do="more" style="min-height:36px;padding:4px 10px;font-size:13px">+ بوابة أخرى</button>'}</div>
      ${x.to.length ? '' : '<p style="color:var(--danger);margin:8px 0 0">لم تختر بوابة: اضغط زراً أو أكثر حتى يظهر عليه ✓.</p>'}
      ${Object.entries(x.dup).filter(([k]) => !x.to.includes(k)).map(([k, t]) => `<p class="warnbox" style="margin:8px 0 0">لهذا الرقم إعلان منشور في ${esc(short[k] || k)}: «${esc(t)}». إن كان هذا غرضاً آخر فاضغط الزر.</p>`).join('')}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px">
        ${need(x, 'title') || x.to.includes('card') || !x.to.length ? field('title', 'العنوان أو الاسم', x.title, 'maxlength="60" style="grid-column:1/-1"') : ''}
        ${field('phone', '09xxxxxxxx', x.phone, `dir="ltr" inputmode="tel"${bad ? ' style="border-color:var(--danger)"' : ''}`)}
        ${need(x, 'title') || x.to.includes('card') || !x.to.length ? field('area', 'الحي (اختياري)', x.area, 'maxlength="60" list="add-areas"') : ''}
        ${need(x, 'from') ? field('from', 'من (فارغ = حماة)', x.from, 'maxlength="60"') + field('toPlace', 'إلى (فارغ = حماة)', x.toPlace || '', 'maxlength="60"') : ''}
        ${x.to.includes('card') ? `<select class="input" data-f="cat" style="grid-column:1/-1"><option value="">— اختر تصنيف البطاقة —</option>${A.cats.map((c) => `<option value="${c.id}"${String(c.id) === String(x.cat) ? ' selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('')}</select>` : ''}</div>
      <details style="margin-top:8px"${bad ? ' open' : ''}><summary>نص الإعلان</summary><textarea class="input" data-f="text" rows="5" style="margin-top:6px">${esc(x.text)}</textarea>
        <button class="btn btn-soft" type="button" data-do="cut" style="margin-top:6px">✂️ اقسمه عند المؤشر</button>${i ? ' <button class="btn btn-soft" type="button" data-do="join" style="margin-top:6px">ادمجه مع السابق</button>' : ''}</details>
      <p data-nophone style="color:var(--danger);margin:8px 0 0"${bad ? '' : ' hidden'}>بلا رقم جوال: اكتبه أو احذف الإعلان.</p>`}
      ${Object.entries(x.done).map(([k, t]) => `<p style="margin:8px 0 0">✅ ${esc(short[k] || k)}: ${esc(t)}</p>`).join('')}${x.err ? `<p style="color:var(--danger);margin:8px 0 0">${esc(x.err)}</p>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">${ok ? '' : `<button class="btn btn-primary" type="button" data-do="pub"${left.length ? '' : ' disabled'}>انشر</button>
        ${x.to.some((k) => (dests.find((d) => d.key === k) || {}).pics) ? `<label class="btn btn-soft">📷 ${x.files && x.files.length ? `صور: ${x.files.length}` : 'صور'}<input type="file" accept="image/*" multiple hidden data-pics></label>` : ''}`}
        <button class="btn btn-soft" type="button" data-do="del">${ok ? 'إخفاء' : 'حذف'}</button></div></div>`;
  };
  const say = (t) => { const n = $('#add-st'); if (n) n.textContent = t; };   // الشاشة الحالية، ولو خرجتَ وعدت أثناء العمل
  const draw = () => {
    addSave();
    if (!list.isConnected) { if (onView('add')) reroute(); return; }
    list.innerHTML = S.items.map(item).join('') + `<datalist id="add-areas">${A.areas.map((a) => `<option value="${esc(a.name)}">`).join('')}</datalist>`;
    const n = S.items.filter((x) => addLeft(x).length).length; const done = S.items.filter((x) => !addLeft(x).length && Object.keys(x.done).length).length;
    $('#add-all', el).innerHTML = (n > 1 ? `<button class="btn btn-gold" type="button" data-all style="flex:1">انشر الكل (${fmtNum(n)})</button>` : '') + (done > 1 ? '<button class="btn btn-soft" type="button" data-hide>أخفِ المنشور</button>' : '');
    if (addBusy) $$('#add-list button, #add-all button', el).forEach((b) => { b.disabled = true; });
  };
  const split = async () => {
    S.text = txt.value; const raw = S.text.trim(); if (!raw) { toast('الصق نص الإعلان أولاً', true); return; }
    const go = $('#add-go', el); go.disabled = true; say('جارٍ التوزيع…');
    try {
      const [R] = await Promise.all([routeLib(), addLoadAds()]);
      const got = []; let twice = 0;
      for (const t of R.splitAds(raw)) {
        const x = await addItem(t);
        if (x.phone && [...got, ...S.items].some((y) => y.phone === x.phone && y.title === x.title)) twice += 1; else got.push(x);
      }
      S.items = [...got, ...S.items]; S.text = ''; if (txt.isConnected) txt.value = '';
      const msg = got.length ? `${fmtNum(got.length)} إعلان. راجع الأزرار الخضراء ثم انشر.${twice ? ` وتُرك ${fmtNum(twice)} مكرر.` : ''}` : 'لم أجد إعلاناً في النص.';
      draw(); say(msg);
    } catch (e) { say(''); toast(errMsg(e), true); }
    go.disabled = false;
  };
  $('#add-go', el).onclick = split;
  $('#add-live', el).onchange = (e) => { S.live = e.target.checked; addSave(); };
  $('#add-img', el).onchange = async (e) => {
    const files = [...e.target.files]; e.target.value = '';
    try {
      const { readImage } = await import('./ocr.js?v=15'); await addLoadAds();
      for (const [i, f] of files.entries()) {
        const { text } = await readImage(f, (s) => say(`صورة ${i + 1} من ${files.length}: ${s}`));
        S.items.unshift(await addItem((text || '').trim() || 'صورة بلا نص مقروء', [f])); draw();
      }
      say('راجع ما قُرئ من الصور، ولا سيما الرقم.');
    } catch (er) { say(''); toast(errMsg(er), true); }
  };
  el.oninput = (e) => {
    if (e.target === txt) { S.text = txt.value; addSave(); return; }
    const f = e.target.dataset.f; const p = e.target.closest('[data-x]'); if (!f || !p) return;
    const x = S.items[+p.dataset.x]; x[f] = e.target.value; addSave();
    // تنبيه الرقم يتغيّر في مكانه: إعادة رسم القائمة عند الخروج من الخانة كانت تبتلع أول ضغطة على «انشر»
    if (f === 'phone') { const bad = badPhone(x); e.target.style.borderColor = bad ? 'var(--danger)' : ''; $('[data-nophone]', p).hidden = !bad; }
  };
  el.onchange = (e) => {
    const p = e.target.closest('[data-x]'); if (!p) return; const x = S.items[+p.dataset.x];
    if ('pics' in e.target.dataset) { x.files = [...e.target.files]; draw(); }
  };
  const publish = async (xs) => {
    if (addBusy) return; addBusy = true; let ok = 0;
    $$('#add-list button, #add-all button', el).forEach((b) => { b.disabled = true; });
    try {
      for (const [i, x] of xs.entries()) { say(`نشر ${i + 1} من ${xs.length}…`); if (await addPublish(x).catch((e) => { x.err = errMsg(e); return false; })) ok += 1; }
    } finally { addBusy = false; }
    const msg = ok === xs.length ? `نُشر ${fmtNum(ok)} ✓` : `نُشر ${fmtNum(ok)} من ${fmtNum(xs.length)}. الباقي عليه ملاحظة حمراء.`;
    toast(msg, ok < xs.length); refreshStats(); renderNavCounts(); draw(); say(msg);
  };
  const act = async (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if ('all' in b.dataset) { publish(S.items.filter((x) => addLeft(x).length)); return; }
    if ('hide' in b.dataset) { S.items = S.items.filter((x) => addLeft(x).length || !Object.keys(x.done).length); draw(); return; }
    const p = b.closest('[data-x]'); if (!p) return; const i = +p.dataset.x; const x = S.items[i]; const what = b.dataset.do;
    if (b.dataset.to) { const k = b.dataset.to; x.open = true; x.to = x.to.includes(k) ? x.to.filter((y) => y !== k) : [...x.to, k]; draw(); }
    else if (what === 'more') { x.open = true; draw(); }
    else if (what === 'pub') publish([x]);
    else if (what === 'del') { S.items.splice(i, 1); draw(); }
    else if (what === 'join') { const q = S.items[i - 1]; S.items.splice(i - 1, 2, await addItem(`${q.text}\n${x.text}`, [...(q.files || []), ...(x.files || [])])); draw(); }
    else if (what === 'cut') {
      const t = $('[data-f="text"]', p); const at = t.selectionStart;
      if (!t.value.slice(0, at).trim() || !t.value.slice(at).trim()) { toast('ضع المؤشر أول الإعلان الثاني داخل النص', true); return; }
      S.items.splice(i, 1, await addItem(t.value.slice(0, at).trim(), x.files), await addItem(t.value.slice(at).trim())); draw();
    }
  };
  el.onclick = (e) => { act(e).catch((er) => toast(errMsg(er), true)); };
  draw();
  if (S.go) { delete S.go; split(); }
}

// ─────────────── المرشحون ───────────────

/** كل نشاط قيد المراجعة مرشح، ومنه ما أرسله الزوار (لا قسم منفصل للطلبات منذ v1.23.3) */
const isCand = (r) => r.status === 'pending';
const mapOf = (r) => r.map_url || (r.lat != null && r.lng != null ? coordsUrl(r.lat, r.lng) : '');
const CONSENT_MSG = (r, link) => `السلام عليكم ورحمة الله وبركاته 🌿\nحصلنا على رقمكم باسم «${r.name}»\n${(r.phones || []).length ? `أرقامكم: ${r.phones.join('، ')}\n` : ''}${r.address ? `عنوانكم: ${fullAd(r)}\n` : ''}${mapOf(r) ? `موقعكم: ${mapOf(r)}\n` : ''}من تطبيق «دليل حماة بين يديك»،\nفإن كان هناك أي معلومة خاطئة فيمكنكم:\n${r.status === 'pending' ? '✅ الموافقة على نشرها\nأو ' : ''}✏️ تعديلها\nأو 🗑 حذفها\nأو 🚩 إبلاغنا\n${link ? `👈 ${link}` : `بالرد علينا، أو من الموقع: https://dalil-hama.majid.cfd`}\nشاكرين لكم تعاونكم وتفهمكم 🌿`;
/** رابط شخصي لصاحب الرقم (migration 0012): رمز عشوائي 128 بت يوضع في الرسالة، ولا يُسجَّل في القاعدة إلا لحظة فتح واتساب */
const ownerToken = () => b64u.enc(crypto.getRandomValues(new Uint8Array(16)));
const ownerLink = (t) => `${location.origin}/r/#${t}`;
function registerOwnerLink(id, phone, token) {
  api('/rest/v1/rpc/admin_owner_link', { method: 'POST', body: { p_listing: id, p_phone: phone, p_token: token }, keepalive: true })
    .catch((err) => toast(`لم يُسجَّل رابط الموافقة، فلن يعمل: ${errMsg(err)}`, true));
}

const SENT = '📨';
const isSent = (r) => (r.admin_note || '').includes(SENT);
const withNote = (r, line) => ({ admin_note: `${r.admin_note ? `${r.admin_note}\n` : ''}${line}` });
const withoutNote = (r, drop) => ({ admin_note: (r.admin_note || '').split('\n').filter((l) => !drop(l)).join('\n').trim() || null });
const sentPatch = (r) => withNote(r, `${SENT} طُلبت الموافقة ${dayDam()}`);
const unsentPatch = (r) => withoutNote(r, (l) => l.includes(SENT));
/** أيام منذ آخر «طُلبت الموافقة YYYY-MM-DD» في الملاحظة (null إن لم يوجد تاريخ) */
const sentDays = (r) => {
  const ds = [...(r.admin_note || '').matchAll(new RegExp(`${SENT}[^\\n]*?(\\d{4}-\\d{2}-\\d{2})`, 'g'))].map((m) => Date.parse(m[1])).filter(Number.isFinite);
  return ds.length ? Math.floor((Date.now() - Math.max(...ds)) / 86400000) : null;
};
const STALE_DAYS = 7;
// «قائمة البحث»: مرشحون بلا رقم أو عنوان واضح يُخفَون مؤقتاً (hidden + وسم) للبحث عن بياناتهم لاحقاً، ويمكن إعادتهم للمراجعة
const LATER_TAG = 'قائمة-بحث';
const LATER_NOTE = '🔎 قائمة البحث: ينقصه رقم أو عنوان أو موقع';
const isLater = (r) => r.status === 'hidden' && (r.tags || []).includes(LATER_TAG);
const isLaterNote = (l) => l.includes('🔎 قائمة البحث');
const laterPatch = (r) => ({ status: 'hidden', tags: [...new Set([...(r.tags || []), LATER_TAG])], ...(isLaterNote(r.admin_note || '') ? {} : withNote(r, LATER_NOTE)) });
const unlaterPatch = (r) => ({ status: 'pending', tags: (r.tags || []).filter((t) => t !== LATER_TAG), ...withoutNote(r, isLaterNote) });
// «تعديل»: بطاقة منشورة عُدّلت بياناتها (من قائمة أرسلها المدير) وتنتظر إشعار صاحبها؛ علامتها سطر يبدأ بـ«✏️ تعديل» في الملاحظة، ويُزال بـ«تمت المراجعة»
const EDIT_MARK = '✏️ تعديل';
const isEdit = (r) => r.status === 'approved' && (r.admin_note || '').split('\n').some((l) => l.startsWith(EDIT_MARK));
const uneditPatch = (r) => withoutNote(r, (l) => l.startsWith(EDIT_MARK));

const APPROX_TAG = 'موقع-تقريبي';
const DUP_TAG = 'مكرر';
/** وسوم تصف الموقع نفسه لا النشاط: تتبع الموقع المختار عند الدمج */
const LOC_TAGS = [APPROX_TAG, 'مثبت', 'موقع-مؤكد', 'موقع-ارتكاز'];
/** الموقع والوسوم بعد دمج drop في keep: الدقيق يغلب التقريبي، ووسم «موقع-تقريبي» يتبع الموقع المختار */
function mergeLoc(keep, drop) {
  const has = (r, t) => (r.tags || []).includes(t);
  const rank = (r) => (r.lat == null ? 0 : has(r, 'مثبت') ? 3 : has(r, APPROX_TAG) ? 1 : 2); // المثبت يغلب، ثم دبوس المحل، ثم التقريبي
  const useDrop = rank(drop) > rank(keep);
  const src = useDrop ? drop : keep;
  const tags = [...new Set([...(keep.tags || []), ...(drop.tags || [])])].filter((t) => !LOC_TAGS.includes(t) && t !== DUP_TAG && t !== LATER_TAG);
  if (src.lat != null) tags.push(...LOC_TAGS.filter((t) => has(src, t)));
  return { lat: src.lat ?? null, lng: src.lng ?? null, tags,
    map_url: useDrop ? (drop.map_url || coordsUrl(drop.lat, drop.lng)) : (keep.map_url || drop.map_url) };
}
const locOf = ({ lat, lng, map_url, tags }) => ({ lat, lng, map_url, tags });
/** موقع أرسله صاحب الرقم من محله */
const ownerLoc = (r, g) => ({ lat: g.lat, lng: g.lng, map_url: coordsUrl(g.lat, g.lng), tags: (r.tags || []).filter((t) => t !== APPROX_TAG) });
/** إخفاء بطاقة دُمجت بدل حذفها: يمكن الرجوع إليها، وأرقامها تبقى مكتوبة في ملاحظتها */
const dropPatch = (r, keepId) => ({ status: 'hidden', phones: [], whatsapp: null, featured: false, tags: [...new Set([...(r.tags || []), DUP_TAG])],
  ...withNote(r, `🔗 ${dayDam()} دُمجت في #${keepId}${(r.phones || []).length ? `؛ أرقامها كانت: ${r.phones.join('، ')}` : ''}`) });
/** ملاحظة البطاقة الباقية: تُضاف إليها ملاحظة المدموجة */
const mergeNote = (keep, drops) => [keep.admin_note, ...drops.map((d) => `🔗 ${dayDam()} دُمجت فيها #${d.id} «${d.name}»${d.admin_note ? `:\n${d.admin_note}` : ''}`)].filter(Boolean).join('\n').slice(0, 6000);

/** ضمّ أرقام مرشح إلى بطاقة منشورة (يكمل الناقص فيها) ثم إخفاء المرشح. بلا targetId: نافذة بحث لاختيار البطاقة */
function attachCand(candId, targetId, done) {
  let c = A.byId.get(candId);
  if (!c) return;
  const run = async (tid) => {
    let t = A.byId.get(tid);
    if (!t) return;
    const add = (c.phones || []).filter((p) => !(t.phones || []).includes(p));
    if (!(await confirmBox(`ضمّ ${add.length ? `الرقم <b dir="ltr">${esc(add.join(' / '))}</b>` : 'معلومات'} «${esc(c.name)}» إلى البطاقة المنشورة «${esc(t.name)}»؟ سيظهر للزوار، ويُخفى المرشح.`, { ok: 'ضمّ' }))) return;
    try {
      [t, c] = await freshRows(t.id, c.id);
      await patchCard(t.id, {
        phones: [...new Set([...(t.phones || []), ...(c.phones || [])])],
        area: t.area || c.area, address: t.address || c.address, website: t.website || c.website,
        whatsapp: t.whatsapp || c.whatsapp || null, ...mergeLoc(t, c), admin_note: mergeNote(t, [c]),
      });
      await patchCard(c.id, dropPatch(c, t.id));
      closeSheet();
      toast('تم الضمّ ✓');
      refreshStats();
      if (done) done(); else route();
    } catch (err) { toast(errMsg(err), true); }
  };
  if (targetId) { run(targetId); return; }
  const sh = openSheet('ضمّ إلى بطاقة موجودة', `<p style="margin-top:0">اختر البطاقة المنشورة التي يتبع لها «<b>${esc(c.name)}</b>»، فتُضاف أرقامه إليها ويُخفى المرشح.</p>
    <input class="input" id="a-q" autocomplete="off" value="${esc(c.name)}"><div class="pick-list" id="a-list"></div>`);
  const draw = () => {
    const q = sh.querySelector('#a-q').value.trim();
    const res = (q ? searchRows(q) : []).filter((x) => x.status === 'approved' && x.id !== c.id).slice(0, 12);
    sh.querySelector('#a-list').innerHTML = res.map((x) => `<button type="button" data-t="${x.id}">${esc(x.name)} <small>#${x.id} · ${esc(catName(x.category_id))} · ${(x.phones || []).join(' / ') || 'بلا رقم'}</small></button>`).join('') || '<p class="muted">لا نتائج. جرّب جزءاً من الاسم.</p>';
  };
  sh.querySelector('#a-q').addEventListener('input', debounce(draw, 150));
  draw();
  sh.querySelector('#a-list').onclick = (e) => { const b = e.target.closest('[data-t]'); if (b) run(Number(b.dataset.t)); };
}

// ─────────────── إجراءات جماعية للمرشحين ───────────────

const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
/** مفتاح مقارنة الأرقام السورية: آخر 9 خانات (يتجاهل 0 و963 و+) */
const phoneKey = (p) => String(p).replace(/\D/g, '').slice(-9);

/** الأرقام المحمولة الواردة في نص ملصوق (واتساب، ملاحظات…) */
function mobilesIn(text) {
  const out = new Set();
  for (const m of text.matchAll(/(?<!\d)(?:(?:(?:\+|00)?963|0)[ \t-]?)?9(?:[ \t-]?\d){8}(?!\d)/g)) out.add(phoneKey(m[0]));
  return out;
}

/** مراسلة المحدّدين بالتتابع: كل ضغطة تفتح واتساب للتالي وتسجّله «أُرسلت»، دون الرجوع للقائمة بين رسالة وأخرى */
function messageQueue(rows, redraw) {
  const queue = rows.filter((r) => isCand(r) && !isSent(r) && (r.phones || []).some(isMobile));
  if (!queue.length) { toast('لا يوجد بين المحدّدين من لم يُراسَل وله رقم جوال', true); return; }
  let i = 0;
  let sentN = 0;
  const sh = openSheet('مراسلة جماعية', '<div id="mq"></div>');
  const mark = (r) => {
    rest(`listings?id=eq.${r.id}`, { method: 'PATCH', body: sentPatch(r), headers: rep, keepalive: true })
      .then(([row]) => { upsertLocal(row); A.candSel.delete(r.id); renderNavCounts(); }).catch((err) => toast(errMsg(err), true));
  };
  const show = () => {
    const box = sh.querySelector('#mq');
    if (i >= queue.length) { box.innerHTML = `<div class="empty"><div class="big">✅</div><h3>انتهت المراسلة</h3><p>أُرسلت ${fmtNum(sentN)} رسالة${sentN ? '، وانتقل أصحابها إلى «بانتظار الرد»' : ''}${queue.length > sentN ? ` (تُخطّي ${fmtNum(queue.length - sentN)})` : ''}.</p></div><button class="btn btn-primary btn-block" id="mq-done">تم</button>`; box.querySelector('#mq-done').onclick = () => { closeSheet(); redraw(); }; return; }
    const r = queue[i];
    const mob = r.phones.find(isMobile);
    const tok = ownerToken();
    box.innerHTML = `<p class="muted" style="margin-top:0">${fmtNum(i + 1)} من ${fmtNum(queue.length)}</p>
      <div class="req"><h3 style="margin:0 0 4px">${esc(r.name)}</h3><div class="muted"><bdi dir="ltr">${esc(mob)}</bdi> · ${esc(catName(r.category_id))}</div></div>
      <div class="ops mt"><a class="btn btn-wa btn-lg grow" id="mq-open" href="${waHref(mob, CONSENT_MSG(r, ownerLink(tok)))}" target="_blank" rel="noopener">${I('wa', 'sm')}فتح واتساب وإرسال</a>
      <button class="btn btn-soft" id="mq-skip">تخطّي</button></div>
      <p class="muted" style="font-size:13px">بعد إرسال الرسالة في واتساب ارجع هنا (زر الرجوع) ثم اضغط الزر مرة أخرى للتالي. تُسجَّل «أُرسلت» تلقائياً عند فتح واتساب.</p>`;
    box.querySelector('#mq-open').onclick = () => { registerOwnerLink(r.id, mob, tok); mark(r); sentN++; i++; setTimeout(show, 400); };
    box.querySelector('#mq-skip').onclick = () => { i++; show(); };
  };
  show();
}

/** «توثيق جماعي»: بطاقات منشورة غير موثّقة برقم جوال لم يُطلب توثيقها، الأكثر تواصلاً أولاً.
 *  كل ضغطة تفتح واتساب برسالة التوثيق (رابط w=1: موافق وتوثيق، تعديل، الرقم خطأ، حذف) وتسجّل سطر 📨 ثم تنتقل للتالي. */
const VERIFY_MARK = `${SENT} طُلب التوثيق`;
/** نص رسالة التوثيق نفسه الذي يرسله الزائر لنشاط غير موثّق (waMsg في app.js): رابط /?l=ID&w=1#p=الرقم وخيارات صاحب الرقم تحت البطاقة */
const fullAd = (r) => (!r.address ? (r.area ? `حماة، ${r.area}` : '') : r.area && !r.address.includes(r.area) ? `${r.area}، ${r.address}` : r.address);
const VERIFY_MSG = (r, ph) => {
  const link = `${location.origin}/?l=${r.id}&w=1#p=${ph}`;
  const k = Math.floor(A.listings.filter((x) => x.status === 'approved').length / 1000);
  return `السلام عليكم ورحمة الله وبركاته 🌿\n\n`
    + `حصلت على رقمكم من البرنامج الخدمي *دليل حماة «بين يديك»* 📒 باسم:\n*«${r.name}»*\n`
    + `📂 ${catName(r.category_id)}\n${fullAd(r) ? `📍 ${fullAd(r)}\n` : ''}${mapOf(r) ? `🗺 ${mapOf(r)}\n` : ''}`
    + `\n👇 *للتثبيت أو التعديل أو الحذف ادخلوا الرابط:*\n${link}\n\n`
    + `*دليل حماة «بين يديك»* دليل خدمي لحماة ونواحيها${k ? ` فيه أكثر من ${fmtNum(k)} ألف نشاط` : ''}: لتسهيل البحث والاتصال بلمسة واحدة.\n`
    + `${location.origin}\n\nنشكر لكم حسن تعاونكم، ونتمنى لكم دوام التوفيق وسعة الرزق 🌹🤍`;
};
/** سجلّ محلي بما فُتح له واتساب من «توثيق جماعي» {المعرّف: التاريخ}: يُكتب لحظة الضغط قبل أي طلب شبكة؛ لأن الجوال يجمّد الصفحة أو يغلقها عند الانتقال إلى واتساب فيضيع الطلب فتعود البطاقة وتُرسَل مرة ثانية ويبدأ العدّ من الصفر */
const VQ_KEY = 'dh:vq-sent';
const vqLoad = () => { try { return JSON.parse(localStorage.getItem(VQ_KEY)) || {}; } catch { return {}; } };
const vqSave = (m) => { try { localStorage.setItem(VQ_KEY, JSON.stringify(m)); } catch { /* ignore */ } };
const vqMarked = (r) => (r.admin_note || '').includes(VERIFY_MARK);
/** من أُرسلت له رسالة توثيق من هذا الجهاز: سجلّ «توثيق جماعي» المحلي + سجلّ الدليل العام dh:wasent (رسائل التوثيق من صفحة البطاقة) {المعرّف: yyyy-mm-dd} */
let vqSkipRaw = null;
let vqSkipMap = {};
const vqSkip = () => {
  let a = null; let b = null;
  try { a = localStorage.getItem(VQ_KEY); b = localStorage.getItem('dh:wasent'); } catch { /* ignore */ }
  const raw = `${a}|${b}`;
  if (raw === vqSkipRaw) return vqSkipMap;
  const m = {};
  try { for (const [k, t] of Object.entries(JSON.parse(b) || {})) { const id = Number(k.split(':')[0]); if (id && Number.isFinite(t)) m[id] = dayDam(t); } } catch { /* ignore */ }
  try { Object.assign(m, JSON.parse(a) || {}); } catch { /* ignore */ }
  vqSkipRaw = raw; vqSkipMap = m;
  return m;
};
const needVerify = (r) => r.status === 'approved' && !r.verified && !isSent(r) && !vqSkip()[r.id] && (r.phones || []).some(isMobile);
async function verifyQueue() {
  const sh = openSheet('توثيق جماعي', '<div id="vq"><p class="muted">جارٍ الترتيب حسب التواصل…</p></div>');
  // ما سُجّل محلياً ولم يصل إلى القاعدة (الصفحة أُغلقت قبل الطلب): نكتبه الآن ثم نكمل
  const local = vqLoad();
  const skip = vqSkip(); // المحلي + dh:wasent
  const lost = Object.keys(skip).map(Number).filter((id) => { const r = A.byId.get(id); return r && !isSent(r); });
  // التسجيل في القاعدة في الخلفية (قد يكون المئات): القائمة أدناه تستثنيهم محلياً فوراً
  if (lost.length) (async () => {
    try {
      for (const part of chunk(lost, 100)) {
        const rows = await rest(`listings?select=id,admin_note&id=in.(${part.join(',')})`);
        for (const x of rows) {
          const r = A.byId.get(x.id);
          if (isSent(x)) { if (r) r.admin_note = x.admin_note; continue; }
          const [row] = await rest(`listings?id=eq.${x.id}`, { method: 'PATCH', body: withNote(x, `${VERIFY_MARK} ${skip[x.id]}`), headers: rep });
          upsertLocal(row);
        }
      }
      renderNavCounts();
    } catch { /* نبقي السجلّ المحلي ونعيد المحاولة في المرة القادمة */ }
  })();
  const rank = new Map();
  try {
    const st = await rest('listing_stats?select=listing_id,views,calls,whatsapp&order=calls.desc,whatsapp.desc,views.desc&limit=1000');
    st.forEach((x, i) => rank.set(x.listing_id, i));
  } catch { /* بلا ترتيب: الأحدث أولاً */ }
  const rk = (r) => rank.get(r.id) ?? 1e6;
  const queue = A.listings.filter(needVerify).sort((a, b) => rk(a) - rk(b) || b.id - a.id);
  let i = 0;
  let done = 0;
  const total = () => A.listings.filter(vqMarked).length;
  const mark = (r) => {
    const day = dayDam();
    local[r.id] = day; vqSave(local); // أولاً وبلا انتظار
    rest(`listings?id=eq.${r.id}`, { method: 'PATCH', body: withNote(r, `${VERIFY_MARK} ${day}`), headers: rep, keepalive: true })
      .then(([row]) => { upsertLocal(row); delete local[r.id]; vqSave(local); renderNavCounts(); }).catch((err) => toast(errMsg(err), true));
  };
  const show = () => {
    const box = sh.querySelector('#vq');
    auth.token().catch(() => {}); // تجديد الجلسة مسبقاً كي يخرج الطلب لحظة الضغط (التجديد بعد الضغط يضيع بانتقال الصفحة إلى واتساب)
    if (!box) return;
    if (i >= queue.length) { box.innerHTML = `<div class="empty"><div class="big">✅</div><h3>انتهت القائمة</h3><p>أُرسلت ${fmtNum(done)} رسالة توثيق.</p></div><button class="btn btn-primary btn-block" id="vq-done">تم</button>`; box.querySelector('#vq-done').onclick = () => { closeSheet(); route(); }; return; }
    const r = queue[i];
    const mob = r.phones.find(isMobile);
    box.innerHTML = `<p class="muted" style="margin-top:0">${fmtNum(i + 1)} من ${fmtNum(queue.length)} · أُرسلت في هذه الجلسة ${fmtNum(done)} · المجموع ${fmtNum(total() + Object.keys(local).filter((id) => !vqMarked(A.byId.get(Number(id)) || {})).length)}</p>
      <div class="req"><h3 style="margin:0 0 4px">${esc(r.name)}</h3><div class="muted"><bdi dir="ltr">${esc(mob)}</bdi> · ${esc(catName(r.category_id))}${r.area ? ` · ${esc(r.area)}` : ''} · #${r.id}</div></div>
      <div class="ops mt"><a class="btn btn-wa btn-lg grow" id="vq-open" href="${waHref(mob, VERIFY_MSG(r, mob))}" target="_blank" rel="noopener">${I('wa', 'sm')}فتح واتساب وإرسال</a>
      <button class="btn btn-soft" id="vq-skip">تخطّي</button></div>
      <p class="muted" style="font-size:13px">بعد الإرسال ارجع هنا واضغط للتالي. يُسجَّل «${VERIFY_MARK}» في الملاحظة فلا تظهر البطاقة هنا مرة أخرى، وحين يضغط صاحبها «موافق — انشروا ووثّقوا» يصلك بلاغ في «البلاغات» فيه زر «توثيق».</p>`;
    box.querySelector('#vq-open').onclick = () => { mark(r); done++; i++; setTimeout(show, 400); };
    box.querySelector('#vq-skip').onclick = () => { i++; show(); };
  };
  show();
}

/** نشر عدة مرشحين بطلب واحد */
async function approveMany(ids) {
  const done = [];
  for (const part of chunk(ids, 150)) done.push(...await rest(`listings?id=in.(${part.join(',')})`, { method: 'PATCH', body: { status: 'approved' }, headers: rep }));
  upsertMany(done);
  return done.length;
}

/** ضمّ كل مرشح إلى البطاقة المنشورة المذكورة في ملاحظته (#رقم)؛ من لا بطاقة له يُترك */
async function attachMany(cands) {
  const plan = new Map();
  const skipped = [];
  for (const c of cands) {
    const t = [...(c.admin_note || '').matchAll(/#(\d+)/g)].map((m) => A.byId.get(Number(m[1]))).find((x) => x && x.status === 'approved' && x.id !== c.id);
    if (!t) { skipped.push(c); continue; }
    if (!plan.has(t.id)) plan.set(t.id, []);
    plan.get(t.id).push(c);
  }
  const merged = [];
  const failed = [];
  for (const [tid, cs] of plan) {
    let list = cs;
    try {
      const [t, ...now] = await freshRows(tid, ...cs.map((c) => c.id));
      list = now;
      const pick = (k) => t[k] ?? list.map((c) => c[k]).find((v) => v != null && v !== '');
      await patchCard(tid, {
        phones: [...new Set([...(t.phones || []), ...list.flatMap((c) => c.phones || [])])],
        area: t.area || pick('area'), address: t.address || pick('address'), website: t.website || pick('website'),
        whatsapp: t.whatsapp || pick('whatsapp') || null, ...locOf(list.reduce((k, c) => ({ ...k, ...mergeLoc(k, c) }), t)), admin_note: mergeNote(t, list),
      });
      for (const c of list) await patchCard(c.id, dropPatch(c, tid));
      merged.push(...list);
    } catch { failed.push(...list); }
  }
  return { merged: merged.length, skipped: skipped.length, failed: failed.length };
}

function drawCandBulk(box, { curRows, redraw, el }) {
  const draw = () => {
    if (['edit', 'later'].includes(A.candTab)) { box.innerHTML = ''; return; } // بطاقات منشورة أو مخفية: لا نشر ولا ضمّ جماعي لها
    const n = A.candSel.size;
    const tabBtn = el.querySelector('[data-ctab="sel"]');
    if (tabBtn) tabBtn.textContent = `المحدّدون (${fmtNum(n)})`;
    box.innerHTML = `<div class="bulk"><b>${n ? `${fmtNum(n)} محدد` : 'تحديد'}</b>
      <button class="btn btn-soft" data-b="all">الكل (${fmtNum(curRows().length)})</button>
      <button class="btn btn-soft" data-b="paste">من أرقام ملصوقة</button>
      ${n ? `<button class="btn btn-wa" data-b="msg">${I('wa', 'sm')}مراسلة المحدّدين</button>
      <button class="btn btn-primary" data-b="ok">${I('check', 'sm')}وافق — انشر المحدّدين</button>
      <button class="btn btn-soft" data-b="merge">${I('merge', 'sm')}ضمّ المحدّدين</button>
      <button class="btn btn-soft" data-b="later">${I('search', 'sm')}للبحث لاحقاً</button>
      <button class="btn btn-ghost" data-b="clear" style="color:inherit">إلغاء التحديد</button>` : ''}</div>`;
    el.querySelectorAll('[data-csel]').forEach((cb) => { cb.checked = A.candSel.has(Number(cb.dataset.csel)); });
  };
  el.onCandSel = draw;
  draw();
  const sel = () => [...A.candSel].map((id) => A.byId.get(id)).filter((r) => r && isCand(r));
  box.onclick = async (e) => {
    const b = e.target.closest('[data-b]');
    if (!b) return;
    const act = b.dataset.b;
    if (act === 'all') { curRows().forEach((r) => A.candSel.add(r.id)); draw(); return; }
    if (act === 'clear') { A.candSel.clear(); if (A.candTab === 'sel') A.candTab = 'sent'; redraw(); return; }
    if (act === 'paste') {
      const sh = openSheet('تحديد من أرقام ملصوقة', `<p style="margin-top:0">الصق أرقام من ردّوا «موافق» (من محادثات واتساب أو أي قائمة). أي رقم جوال في النص يُطابَق مع المرشحين.</p>
        <textarea class="input" id="p-txt" rows="8" dir="auto" style="width:100%"></textarea>
        <div class="ops mt"><button class="btn btn-primary" id="p-go">تحديد المطابقين</button></div>`);
      sh.querySelector('#p-go').onclick = () => {
        const keys = mobilesIn(sh.querySelector('#p-txt').value);
        if (!keys.size) { toast('لم أجد أرقام جوال في النص', true); return; }
        const all = A.listings.filter(isCand);
        const hit = new Set();
        for (const r of all) if ((r.phones || []).some((p) => isMobile(p) && keys.has(phoneKey(p)))) { A.candSel.add(r.id); hit.add(r.id); }
        const found = new Set(all.flatMap((r) => (r.phones || []).map(phoneKey)));
        const miss = [...keys].filter((k) => !found.has(k));
        closeSheet();
        A.candTab = 'sel';
        toast(`حُدّد ${fmtNum(hit.size)} مرشحاً${miss.length ? ` — ${fmtNum(miss.length)} رقم غير موجود بين المرشحين` : ''}`);
        redraw();
      };
      return;
    }
    let rows = sel();
    if (!rows.length) return;
    if (act === 'msg') { messageQueue(rows, redraw); return; }
    try {
      if (act === 'ok') {
        const bare = rows.filter((r) => !r.category_id).length;   // بلا تصنيف: لا تظهر في أي قسم، فتبقى ليُختار تصنيفها
        rows = rows.filter((r) => r.category_id);
        if (!rows.length) { toast('المحدّدون بلا تصنيف: افتح كل بطاقة واختر تصنيفها أولاً', true); return; }
        const noSent = rows.filter((r) => !isSent(r)).length;
        if (!(await confirmBox(`نشر ${fmtNum(rows.length)} مرشحاً في الدليل؟${bare ? ` <br><b>يُترك ${fmtNum(bare)}</b> بلا تصنيف: اختر تصنيفه أولاً.` : ''}${noSent ? ` <br><b>تنبيه:</b> ${fmtNum(noSent)} منهم لم تُرسَل لهم رسالة موافقة.` : ''}`, { ok: 'انشر الكل' }))) return;
        b.disabled = true;
        const t0 = performance.now();
        const n = await approveMany(rows.map((r) => r.id));
        rows.forEach((r) => A.candSel.delete(r.id));
        toast(`تم نشر ${fmtNum(n)} ✓ (${((performance.now() - t0) / 1000).toFixed(1)} ث)`);
      } else if (act === 'later') {
        if (!(await confirmBox(`نقل ${fmtNum(rows.length)} مرشحاً إلى «قائمة البحث» (يُخفون إلى أن تجد بياناتهم، ويمكن إعادتهم)؟`, { ok: 'انقل' }))) return;
        b.disabled = true;
        for (const r of rows) { const [row] = await rest(`listings?id=eq.${r.id}`, { method: 'PATCH', body: laterPatch(r), headers: rep }); upsertLocal(row); A.candSel.delete(r.id); }
        toast(`نُقل ${fmtNum(rows.length)} إلى قائمة البحث ✓`);
      } else if (act === 'merge') {
        if (!(await confirmBox(`ضمّ ${fmtNum(rows.length)} مرشحاً كلٌّ إلى البطاقة المنشورة المذكورة في ملاحظته (#رقم)، ثم إخفاؤهم؟ من لا بطاقة له يُترك.`, { ok: 'ضمّ الكل' }))) return;
        b.disabled = true;
        const r = await attachMany(rows);
        rows.forEach((c) => { if (!isCand(A.byId.get(c.id))) A.candSel.delete(c.id); });
        toast(`تم ضمّ ${fmtNum(r.merged)}${r.skipped ? ` — تُرك ${fmtNum(r.skipped)} بلا بطاقة مذكورة` : ''}${r.failed ? ` — فشل ${fmtNum(r.failed)}` : ''}`, !!r.failed);
      }
      refreshStats();
      renderNavCounts();
      redraw();
    } catch (err) { b.disabled = false; toast(errMsg(err), true); }
  };
}

// ─────────────── إضافة من إعلان: النص يُضاف أو يحدّث البطاقة الموجودة فور لصقه؛ القراءة والربط في ad.js وقارئ الصور في ocr.js ───────────────

let kitP = null; let kitRev = -1; let nearP = null; let nearAt = 0;
/** عدة القراءة على بيانات هذه اللحظة، وشبكة المعالم (تُبنى مرة كل 10 دقائق: من البطاقات المنشورة وحدها كما يراها الزائر) */
async function adTools() {
  const { adKit } = await import('./ad.js?v=15');
  if (!kitP || kitRev !== A.rev) { kitRev = A.rev; kitP = adKit({ listings: A.listings, cats: A.cats, areas: A.areas, parseMap, day: dayDam() }); }
  if (!nearP || Date.now() - nearAt > 600000) {
    nearAt = Date.now();
    const items = A.listings.filter((r) => r.status === 'approved').map((r) => ({ i: r.id, n: r.name, a: r.area || undefined, d: r.address || undefined, c: r.category_id, t: r.tags || [], x: r.lng ?? undefined, y: r.lat ?? undefined }));
    nearP = import('./neighbors.js?v=6').then((m) => m.buildNeighbors(items, new Set(A.areas.filter((a) => a.rural).map((a) => a.name)), A.areas.map((a) => a.name)));
    nearP.catch(() => { nearP = null; });
  }
  return { kit: kitP, near: await nearP };
}

let adOut = [];      // نتائج الجلسة، الأحدث أولاً: { id, kind, title, html, undo, act }
let adSeq = 0;
let adStatus = '';
let adAddrOnly = false;   // «للعناوين فقط»: لا بطاقة جديدة ولا تغيير اسم أو رقم، ربط العنوان وحده
/** معالم العنوان التي بلا بطاقة تُحفظ في settings.landmarks عند أول معلم له بطاقة، فيعرف البحث أين هي */
async function adLandmarks(loc) {
  const near = loc && loc.marks[0] && A.byId.get(loc.marks[0].row.i);
  const names = near ? [...new Set(loc.loose)].filter((n) => n.length > 3 && n.length < 40 && n.split(' ').length <= 5) : [];
  if (!names.length) return [];
  const [s] = await rest('settings?key=eq.landmarks&select=value');
  if (!s || !s.value || !Array.isArray(s.value.items)) return [];
  const fresh = names.filter((n) => !s.value.items.some((i) => i[0] === n));
  if (fresh.length) await rest('settings?key=eq.landmarks', { method: 'PATCH', body: { value: { ...s.value, items: [...s.value.items, ...fresh.map((n) => [n, near.id, near.address || near.area || ''])] } } });
  return fresh;
}

/** منشور للعنوان فقط: ما رُبط به، وما حُفظ من معالمه */
async function adAddress(address, loc) {
  const saved = await adLandmarks(loc);
  adPush({ kind: 'same', title: 'رُبط العنوان، بلا بطاقة جديدة', html: `${adLinksHtml({ address, area: loc.area, lat: null }, loc)}${saved.length ? `<div class="muted">حُفظت في المعالم: ${esc(saved.join('، '))}</div>` : ''}` });
  return true;
}

let adText = '';     // ما كُتب في الصندوق ولم يُضف بعد: يبقى حين تُعاد الشاشة
const adQueue = [];   // منشورات لُصقت أثناء قراءة ما قبلها
let adDrafts = [];   // صور لم يُقرأ منها رقم أو اسم، أو رقمها موجود: تنتظر ضغطة
const adBusy = { n: 0 };
const adPhoneIn = (t) => /(?:09|\+?9639|\b9)\d[\d ]{6,}/.test(toLatinDigits(t));
let adUi = null;     // الصندوق المعروض الآن: القراءة قد تطول وتُعاد رسم الشاشة تحتها
const adLink = (r) => `<a href="#edit/${r.id}" data-edit="${r.id}" class="ad-lk">${esc(r.name)} <small>#${r.id}</small></a>`;
const pinLink = (r) => (r.lat != null ? `<a href="${esc(coordsUrl(r.lat, r.lng))}" target="_blank" rel="noopener" class="ad-lk">${(r.tags || []).includes(APPROX_TAG) ? 'موقع تقريبي' : 'موقع'}</a>` : '');

/** سطور الربط: الحي والعنوان، ومعالم العنوان ببطاقاتها، وأقرب الجيران والصيدلية */
function adLinksHtml(row, loc) {
  const out = [];
  if (row.address || row.area) out.push(`<div>📍 ${esc(row.address || row.area)}${row.lat != null ? ` · ${pinLink(row)}` : ''}</div>`);
  const marks = loc ? loc.marks.map((m) => A.byId.get(m.row.i)).filter(Boolean) : [];
  if (marks.length) out.push(`<div>🔗 مربوط بـ: ${marks.map(adLink).join('، ')}</div>`);
  if (loc && loc.road && loc.road.mates.length) out.push(`<div>🛣️ ${esc(loc.road.label)}: ${fmtNum(loc.road.mates.length)} من جيرانه في الدليل</div>`);
  if (row.lat != null) {
    const near = A.listings.filter((x) => x.status === 'approved' && x.lat != null && x.id !== row.id && !marks.includes(x) && Math.abs(x.lat - row.lat) < 0.006 && Math.abs(x.lng - row.lng) < 0.007)
      .map((x) => [distance(row.lat, row.lng, x.lat, x.lng), x]).sort((a, b) => a[0] - b[0]);
    const n3 = near.filter((x) => x[0] <= 150).slice(0, 3).map((x) => x[1]); const ph = near.find(([, x]) => (x.tags || []).includes('موقع-ارتكاز'));
    if (n3.length) out.push(`<div>🏘 بجواره: ${n3.map(adLink).join('، ')}</div>`);
    if (ph && !n3.includes(ph[1])) out.push(`<div>💊 أقرب صيدلية: ${adLink(ph[1])}</div>`);
  }
  if (loc && loc.loose.length) out.push(`<div class="muted">🧭 بلا بطاقة بعد: ${esc([...new Set(loc.loose)].join('، '))}</div>`);
  return out.join('');
}

function adPush(o) { adOut.unshift({ id: ++adSeq, ...o }); adOut = adOut.slice(0, 40); }

/** ينفّذ قرار plan: يكتب في القاعدة ويسجّل النتيجة مع زر التراجع */
async function adApply(p, ad, via) {
  // عنوان بلا اسم ولا رقم، أو «للعناوين فقط»
  if (p.loc && p.address && p.action === 'bad') return adAddress(p.address, p.loc);
  // لا يحقق شروط النشر (رقم مع اسم أو نشاط، أو اسم مؤكد مع مكان) وله عنوان: يُستفاد من عنوانه وحده
  const publishable = (ad.phones.length && (ad.name || (p.body && p.body.category_id))) || (ad.sure && (ad.address || ad.map_url));
  if (p.action === 'new' && ad.address && (adAddrOnly || !publishable)) return adAddress(p.body.address || ad.address, p.loc);
  if (adAddrOnly && p.action === 'update') {
    const body = Object.fromEntries(Object.entries(p.body).filter(([k]) => ['address', 'area', 'lat', 'lng', 'map_url', 'admin_note'].includes(k)));
    if (!body.address && !body.area && body.lat == null) return adAddress(p.row.address, p.loc);
    p = { ...p, body, changes: p.changes.filter((c) => /العنوان|الحي|موقع|الخريطة/.test(c)), hints: [] };
  }
  const phones = (p.body && p.body.phones) || ad.phones;
  if (p.action === 'bad') { adPush({ kind: 'bad', html: esc(p.why) }); return false; }
  if (p.action === 'none') {
    adPush({ kind: 'same', title: 'موجود ولا جديد', row: p.row.id, hints: p.hints, html: `${adLink(p.row)}${p.changes.length ? `<div class="muted">${esc(p.changes.join('، '))}</div>` : ''}${adLinksHtml(p.row, p.loc)}` });
    return true;
  }
  if (p.action === 'update') {
    // البطاقة قد تكون عُدّلت من جهاز آخر أو من صاحبها بعد آخر تحديث: يُعاد القرار على نسختها الحالية
    const [live] = await rest(`listings?id=eq.${p.row.id}&select=*`);
    if (live && live.updated_at !== p.row.updated_at) { upsertLocal(live); const { kit, near } = await adTools(); return adApply(kit.plan(ad, near, { via, excluded: A.exSet }), ad, via); }
    const [row] = await rest(`listings?id=eq.${p.row.id}`, { method: 'PATCH', body: p.body, headers: rep });
    if (!row) throw new Error('لم تُحفظ البطاقة (ربما حُذفت)');
    upsertLocal(row);
    adPush({ kind: 'upd', title: row.status === 'approved' ? 'حُدّثت بطاقة منشورة' : 'حُدّث مرشح', row: row.id, hints: p.hints, undo: { id: row.id, before: p.before, at: row.updated_at },
      html: `${adLink(row)}<ul class="ad-ch">${p.changes.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>${adLinksHtml(row, p.loc)}` });
    return true;
  }
  const [row] = await rest('listings', { method: 'POST', body: p.body, headers: rep });
  upsertLocal(row);
  const miss = [!ad.name && 'الاسم', !row.address && 'العنوان', !phones.length && 'الرقم', !row.category_id && 'التصنيف'].filter(Boolean);
  adPush({ kind: 'new', title: p.fam ? 'أُضيف فرع (مرشح)' : 'أُضيف مرشح', row: row.id, undo: { id: row.id, created: true, at: row.updated_at }, join: p.other && p.other.status === 'approved' ? p.other.id : null,
    html: `${adLink(row)}<div>${esc(catName(row.category_id))}${(row.phones || []).length ? ` · ${phonesHtml(row)}` : ''}</div>${p.other ? `<div class="muted">الرقم موجود أيضاً في ${adLink(p.other)} ${p.fam ? 'بعنوان آخر' : 'باسم أو عنوان آخر'}، فبقيت كما هي.</div>` : ''}${adLinksHtml(row, p.loc)}${miss.length ? `<div class="need">ينقصه: ${miss.join('، ')}</div>` : ''}` });
  return true;
}

/** يقرأ نصاً ويضيفه أو يحدّث به، بكل فروعه */
async function adRun(raw, via, { ocr = false, over = null } = {}) {
  let { kit, near } = await adTools();
  const ad = { ...kit.parse(raw, { ocr }), ...(over || {}) };
  // بيانات الجوال قد تسبقها إضافة من جهاز آخر: تُجلب بطاقات هذه الأرقام من القاعدة أولاً فلا يتكرر رقم
  const all = [...new Set([...ad.phones, ...(ad.branches || []).flatMap((b) => b.phones || [])])];
  if (all.length) {
    const live = await rest(`listings?phones=ov.{${all.join(',')}}&select=*`);
    const diff = live.filter((r) => { const o = A.byId.get(r.id); return !o || o.updated_at !== r.updated_at; });
    if (diff.length) upsertMany(diff);
  }
  if (over) { ad.branches = []; ad.area = kit.areaOf(ad.address); ad.sure = !!ad.name; }
  let ok = true;
  for (const one of kit.each(ad)) {
    ({ kit, near } = await adTools());   // الفرع الثاني يرى بطاقة الأول
    ok = (await adApply(kit.plan(one, near, { via, excluded: A.exSet }), one, via)) && ok;
  }
  return ok;
}

/** تراجع: يعيد الحقول التي تغيّرت وحدها، أو يحذف البطاقة التي أُضيفت الآن. لا يمسّ بطاقة عُدّلت بعد الإضافة */
async function adUndo(o) {
  const [live] = await rest(`listings?id=eq.${o.undo.id}&select=*`);
  if (!live) throw new Error('البطاقة لم تعد موجودة');
  if (live.updated_at !== o.undo.at) throw new Error('عُدّلت البطاقة بعد الإضافة؛ افتحها وعدّلها يدوياً');
  if (o.undo.created) { await rest(`listings?id=eq.${live.id}`, { method: 'DELETE' }); removeMany([live.id]); } else {
    const [row] = await rest(`listings?id=eq.${live.id}`, { method: 'PATCH', body: o.undo.before, headers: rep }); upsertLocal(row);
  }
}

const adBoxHtml = () => `<div id="ad-box" class="adbox">
  <div class="adbox-h">${I('plus', 'sm')}<b>إضافة من إعلان</b><small class="muted">الصق المنشور فيُضاف ويُربط وحده</small></div>
  <div class="adrow"><textarea class="input" id="ad-txt" rows="4" aria-label="نص الإعلان" placeholder="الصق المنشور هنا: يُضاف فوراً، وإن كان رقمه موجوداً تُحدَّث بطاقته…"></textarea>
    <div class="adbtns"><label class="btn btn-soft adbtn" title="صور إعلانات أو لقطات شاشة" style="cursor:pointer">${I('upload', 'sm')}<span>صور</span><input type="file" id="ad-img" accept="image/*" multiple hidden></label>
    <button class="btn btn-primary adbtn" type="button" id="ad-go">${I('plus', 'sm')}<span>إضافة</span></button></div></div>
  <label class="adonly"><input type="checkbox" id="ad-only"${adAddrOnly ? ' checked' : ''}> للعناوين فقط (بلا بطاقة جديدة)</label>
  <div id="ad-st" class="ad-st" role="status" aria-live="polite" hidden></div>
  <div id="ad-drafts" class="addrafts"></div>
  <div id="ad-out" class="adout"></div></div>`;

function adBoxInit(root, redraw) {
  const out = $('#ad-out', root); const txt = $('#ad-txt', root); const dbox = $('#ad-drafts', root); const stt = $('#ad-st', root);
  const status = (t) => { adStatus = t; const el = stt.isConnected ? stt : $('#ad-st'); if (el) { el.hidden = !t; el.textContent = t; } const g = $('#ad-go'); if (g) g.disabled = !!t; };
  status(adStatus);
  const done = () => { refreshStats(); renderNavCounts(); if (root.isConnected) redraw(); };
  const drawOut = () => {
    out.innerHTML = adOut.map((o) => `<div class="ad-r ${o.kind}" data-o="${o.id}">${o.title ? `<b class="ad-t">${{ new: '✅', upd: '🔄', same: '✔️' }[o.kind] || ''} ${o.title}</b>` : ''}${o.html}
      ${(o.hints || []).map((h, i) => `<button class="btn btn-soft" type="button" data-hint="${i}">اجعل الاسم «${esc(h.name)}»</button>`).join('')}
      ${o.undo || o.join ? `<div class="ad-b">${o.row && A.byId.has(o.row) ? `<button class="btn btn-soft" type="button" data-edit="${o.row}">${I('edit', 'sm')}تعديل</button>` : ''}${o.join ? `<button class="btn btn-soft" type="button" data-join>${I('merge', 'sm')}ضمّه إلى #${o.join}</button>` : ''}${o.undo ? `<button class="btn btn-ghost" type="button" data-undo>تراجع</button>` : ''}</div>` : ''}</div>`).join('');
  };
  drawOut();
  out.onclick = async (e) => {
    const box = e.target.closest('[data-o]'); const o = box && adOut.find((x) => x.id === +box.dataset.o); const b = e.target.closest('button'); if (!o || !b) return;
    try {
      if ('undo' in b.dataset) { b.disabled = true; await adUndo(o); adOut = adOut.filter((x) => x !== o); toast('تم التراجع ✓'); done(); drawOut(); }
      else if ('join' in b.dataset) attachCand(o.row, o.join, () => { adOut = adOut.filter((x) => x !== o); done(); });
      else if (b.dataset.hint) {
        b.disabled = true; const r = A.byId.get(o.row); const name = o.hints[+b.dataset.hint].name;
        const [row] = await rest(`listings?id=eq.${r.id}`, { method: 'PATCH', headers: rep, body: { name, tags: [...new Set([...(r.tags || []), r.name.split(' — ')[0]])], ...withNote(r, `📋 ${dayDam()} الاسم من إعلان (كان: ${r.name})`) } });
        upsertLocal(row); o.hints = []; o.undo = null; o.html = `${adLink(row)}${adLinksHtml(row, null)}`; toast('تغيّر الاسم ✓'); done(); drawOut();
      }
    } catch (err) { b.disabled = false; toast(errMsg(err), true); }
  };
  const run = async (raw, via, opts) => {
    try { return await adRun(raw, via, opts); } catch (err) { adPush({ kind: 'bad', html: `لم يكتمل: ${esc(errMsg(err))}` }); return false; }
  };
  const catOpts = (sel) => `<option value="">— بلا تصنيف —</option>${A.cats.map((c) => `<option value="${c.id}"${String(c.id) === sel ? ' selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('')}`;
  const okPh = (d) => d.kit(toLatinDigits(d.f.phones || '')).length > 0;
  const drop = (d) => { if (d.url) URL.revokeObjectURL(d.url); adDrafts = adDrafts.filter((x) => x !== d); };
  const drawDrafts = () => {
    dbox.innerHTML = adDrafts.map((d) => `<div class="draft" data-d="${d.id}">
      <div class="draft-top"><img src="${d.url}" alt="صورة الإعلان" class="draft-img" data-zoom title="اضغط لتكبير الصورة"><div class="draft-hint"><b>${d.known || d.other ? '🔄 الرقم موجود' : d.doubt.length && !d.err ? '📷 راجع الرقم' : '📷 تحتاج إكمالاً'}</b><span>${d.known ? `${adLink(d.known)}: راجع ما قُرئ ثم اضغط «تحديث البطاقة».` : d.other ? `الرقم في ${adLink(d.other)} باسم أو عنوان آخر: راجع ما قُرئ، و«إضافة» تنشئ بطاقة مستقلة.` : d.err ? esc(d.err) : d.doubt.length ? `طابق الرقم مع الصورة: <bdi dir="ltr">${esc(d.doubt.join(' '))}</bdi> قُرئ مرتين باختلاف.` : 'لم يُقرأ كل شيء من الصورة؛ أكمل الناقص منها.'}</span><small>اضغط الصورة لتكبيرها</small></div></div>
      <div class="draft-form">
        <label class="field"><span>الاسم</span><input class="input" data-f="name" value="${esc(d.f.name)}" placeholder="اسم المحل أو النشاط"></label>
        <label class="field"><span>الرقم ${okPh(d) ? '' : '<em class="need">لم يُقرأ، اكتبه من الصورة</em>'}</span><input class="input${okPh(d) ? '' : ' bad'}" data-f="phones" dir="ltr" inputmode="tel" value="${esc(d.f.phones)}" placeholder="09xxxxxxxx"></label>
        <label class="field"><span>العنوان</span><input class="input" data-f="address" value="${esc(d.f.address)}" placeholder="الشارع، جانب… (بلا اسم الحي)"></label>
        <label class="field"><span>التصنيف</span><select class="input" data-f="cat">${catOpts(d.f.cat)}</select></label>
      </div>
      ${d.text ? `<details class="draft-raw"><summary>النص المقروء من الصورة</summary><div>${esc(d.text)}</div></details>` : ''}
      <div class="draft-btns"><button class="btn btn-primary" type="button" data-dadd>${I(d.known ? 'check' : 'plus', 'sm')}<span>${d.known ? 'تحديث البطاقة' : 'إضافة'}</span></button><button class="btn btn-ghost" type="button" data-ddel>تجاهل</button></div></div>`).join('');
    dbox.querySelectorAll('.draft').forEach((n) => {
      const d = adDrafts.find((x) => x.id === +n.dataset.d);
      n.querySelectorAll('[data-f]').forEach((inp) => inp.addEventListener('input', () => { d.f[inp.dataset.f] = inp.value; if (inp.dataset.f === 'phones') inp.classList.toggle('bad', !okPh(d)); }));
      $('[data-zoom]', n).onclick = () => n.classList.toggle('big');
      $('[data-ddel]', n).onclick = () => { drop(d); drawDrafts(); };
      $('[data-dadd]', n).onclick = async (e) => {
        const phones = d.kit(toLatinDigits(d.f.phones || '')); const name = d.f.name.trim(); const address = d.f.address.trim();
        if (!phones.length && !(name && address)) { toast('اكتب الرقم، أو الاسم مع العنوان', true); $('[data-f="phones"]', n).focus(); return; }
        const btn = e.currentTarget; btn.disabled = true;
        if (await run(d.text, 'صورة', { ocr: true, over: { name, phones, address, category_id: d.f.cat ? +d.f.cat : null } })) { drop(d); done(); } else btn.disabled = false;
        drawOut(); if (n.isConnected) drawDrafts();
      };
    });
  };
  drawDrafts();
  adUi = { drawOut, drawDrafts, done };

  txt.value = adText;
  let prev = adText; let timer = 0;   // ما كان في الصندوق قبل آخر تغيير
  const readText = async () => {
    clearTimeout(timer); timer = 0;
    const v = txt.value.trim();
    if (!v) { toast('الصق نص الإعلان أولاً', true); return; }
    prev = ''; txt.value = ''; adText = '';
    // إعلان لبوابة (للبيع، مطلوب للعمل…) لا يصير بطاقة: يُفتح «أضف من رسالة» بوجهته
    if (!adAddrOnly && P.hook('dest').flat().some((d) => d.match && d.match.test(v))) {
      const other = $('#ad-txt'); if (other && other !== txt && other.value.trim() === v) other.value = '';
      openAdd(v); return;
    }
    const shown = $('#ad-txt'); if (shown && shown !== txt && shown.value.trim() === v) shown.value = '';
    if (adBusy.n) { adQueue.push(v); return; }
    await readOne(v);
    while (adQueue.length && !adBusy.n) await readOne(adQueue.shift());
  };
  const readOne = async (v) => {
    adBusy.n = 1; txt.blur(); status('قراءة المنشور وربط عنوانه…');
    try {
      const ok = await run(v, 'نص');
      if (!ok && adOut[0] && adOut[0].kind === 'bad' && txt.isConnected && !txt.value) { txt.value = v; prev = v; adText = v; txt.select(); }   // يبقى النص ليُصحَّح، واللصق التالي يحلّ محله
      adUi.drawOut();
      if (ok) adUi.done();
    } finally { adBusy.n = 0; status(''); }
    const res = $('#ad-out .ad-r'); if (res) res.scrollIntoView({ block: 'center' });   // النتيجة أمامه دون تمرير
  };
  $('#ad-go', root).onclick = readText;
  $('#ad-only', root).onchange = (e) => { adAddrOnly = e.target.checked; };
  txt.addEventListener('focus', () => { adTools().catch(() => {}); }, { once: true });   // تجهيز الربط قبل اللصق فلا ينتظره

  /** الصور واحدة بعد أخرى: ما قُرئ اسمه ورقمه يُضاف فوراً، والرقم الموجود يُعرض للتأكيد لأن قراءة الصورة قد تخطئ */
  const readImages = async (files) => {
    if (!files.length) return;
    if (adBusy.n) { toast('انتظر انتهاء القراءة الجارية', true); return; }
    adBusy.n = 1; let added = 0;
    try {
      const [{ readImage }, { adPhones }] = await Promise.all([import('./ocr.js?v=15'), import('./ad.js?v=15')]);
      for (const [i, f] of files.entries()) {
        const tag = files.length > 1 ? `صورة ${i + 1} من ${files.length}: ` : '';
        let text = ''; let a = null; let err = ''; let doubt = [];
        try {
          status(`${tag}تجهيز الصورة…`);
          const { kit, near } = await adTools();
          ({ text, doubt } = await readImage(f, (s) => status(tag + s), (t) => { const q = kit.parse(t, { ocr: true }); return q.phones.length > 0 && !!q.name && !!q.address; }));
          a = kit.parse(text, { ocr: true });
          const p = kit.plan(a, near, { via: 'صورة', excluded: A.exSet });
          if (a.phones.length && a.name && p.action === 'new' && !p.other && !doubt.length) {
            status(`${tag}إضافة…`);
            if (await run(text, 'صورة', { ocr: true })) { added++; adUi.drawOut(); continue; }
          }
          if (p.action === 'none' || p.action === 'bad' && a.phones.length) { await adApply(p, a, 'صورة'); adUi.drawOut(); continue; }
          a.known = p.row || null; a.other = p.other || null;
        } catch (e2) { err = `تعذّرت قراءة الصورة: ${errMsg(e2)}`; }
        adDrafts.push({ doubt, id: ++adSeq, url: URL.createObjectURL(f), text, err, known: a && a.known, other: a && a.other, kit: adPhones, f: { name: (a && a.name) || '', phones: a ? a.phones.join(' ') : '', address: (a && a.address) || '', cat: a && a.category_id ? String(a.category_id) : '' } });
        adUi.drawDrafts();
      }
    } catch (e) { toast(errMsg(e), true); } finally { adBusy.n = 0; status(''); adUi.drawOut(); }
    if (added) adUi.done();
  };
  $('#ad-img', root).onchange = (e) => { const files = [...e.target.files]; e.target.value = ''; readImages(files); };
  const imagesOf = (dt) => [...((dt && dt.files) || [])].filter((f) => /^image\//.test(f.type));
  txt.addEventListener('paste', (e) => {
    const im = imagesOf(e.clipboardData);
    if (im.length && !(e.clipboardData.getData('text/plain') || '').trim()) { e.preventDefault(); readImages(im); return; }
    pasted = true;
  });
  // لوحات مفاتيح الجوال تُدخل النص من حافظتها كتابةً بلا حدث paste، وقد تُدخله سطراً سطراً: يُعرف اللصق من نص طويل
  // دخل بسرعة لا تبلغها الكتابة. لصق فوق نص يكتبه مجيد ينتظر زر «إضافة»، واللصق الذي يحلّ محل النص كله يُضاف
  let pasted = false; let speech = false; let from = ''; let t0 = 0; let t1 = 0;
  txt.addEventListener('input', (e) => {
    const now = performance.now(); adText = txt.value;
    if (!timer) { from = prev; t0 = now; speech = false; }
    prev = txt.value; t1 = now;
    if (/^insertFrom(?:Paste|Drop)/.test(e.inputType || '')) pasted = true;
    if (e.isComposing) speech = true;   // إملاء صوتي أو كلمة قيد التركيب
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = 0; const wasPaste = pasted; pasted = false;
      const v = txt.value; let a = 0; let b = 0; const m = Math.min(v.length, from.length);
      while (a < m && v[a] === from[a]) a++;
      while (b < m - a && v[v.length - 1 - b] === from[from.length - 1 - b]) b++;
      const put = v.slice(a, v.length - b); const phone = adPhoneIn(put);
      const over = !from.trim() || from.length - a - b >= from.length * 0.8;   // الصندوق كان فارغاً أو استُبدل ما فيه
      const fast = put.length / Math.max(t1 - t0, 100) > 0.06;
      if (over && put.trim().length >= 12 && (wasPaste || (fast && (phone || (put.length >= 25 && !speech))))) readText();
    }, 250);
  });
  const box = $('#ad-box', root);
  box.addEventListener('dragover', (e) => e.preventDefault());
  box.addEventListener('drop', (e) => { const im = imagesOf(e.dataTransfer); if (im.length) { e.preventDefault(); readImages(im); } });
}

/** ملاحظة إدارية طويلة (نص إعلان مثلاً) تُطوى في سطرها الأول */
function noteHtml(t) {
  const s = String(t || '');
  if (s.length <= 140 && s.split('\n').length <= 3) return `<span style="white-space:pre-wrap">${esc(s)}</span>`;
  return `<details class="note"><summary>${esc(s.split('\n')[0].slice(0, 90))}…</summary><div style="white-space:pre-wrap">${esc(s)}</div></details>`;
}

function viewPending(el) {
  // ترتيب البوابة: 1) إضافة من إعلان (صندوق كبير) 2) التبويبات والبحث 3) القائمة 4) توثيق جماعي (عدّاد للعلم، آخراً)
  const nv = A.listings.filter(needVerify).length;
  const top = adBoxHtml();
  const bottom = (nv ? `<button type="button" class="vq-bar" id="vq-go"><span class="vq-ic">${I('check', 'sm')}</span><span class="vq-tx"><b>توثيق جماعي</b><small>بطاقات منشورة غير موثّقة لم تُراسَل بعد</small></span><span class="vq-n">${fmtNum(nv)}</span></button>` : '');
  // إعادة الرسم بعد كل إجراء مع أعداد البوابة؛ ولا شيء إن انتقلتَ إلى شاشة أخرى قبل رد الخادم
  const again = () => { renderNavCounts(); if (el.isConnected) viewCands($('#content')); };
  const bindTop = () => { adBoxInit(el, again); const vg = $('#vq-go', el); if (vg) vg.onclick = verifyQueue; };
  const newest = (fn) => A.listings.filter(fn).sort((a, b) => b.id - a.id);
  const all = newest(isCand);
  const later = newest(isLater);
  const edits = newest(isEdit);
  if (!all.length && !later.length && !edits.length) {
    el.innerHTML = `${top}<div class="empty"><div class="big">📋</div><h3>لا يوجد مرشحون</h3><p>الصق منشوراً أو اختر صورة في الأعلى فيُضاف هنا مرشحاً قبل النشر.</p></div>${bottom}`;
    bindTop();
    return;
  }
  for (const id of A.candSel) { const r = A.byId.get(id); if (!r || !isCand(r)) A.candSel.delete(id); }
  const sent = all.filter(isSent).length;
  const tabs = [['todo', 'لم يُراسَل', all.length - sent], ['sent', 'بانتظار الرد', sent], ['all', 'الكل', all.length], ['later', 'قائمة البحث', later.length], ['edit', 'تعديل', edits.length], ['sel', 'المحدّدون', A.candSel.size]];
  el.innerHTML = `${top}<div class="ctabs"><div class="seg-tabs">${tabs.map(([k, l, n]) => `<button type="button" data-ctab="${k}" aria-pressed="${A.candTab === k}">${l} (${fmtNum(n)})</button>`).join('')}</div></div>
    <input class="input cand-q" id="cand-q" type="search" placeholder="ابحث بالاسم أو جزء من الرقم…" value="${esc(A.candQ)}"><div id="cand-bulk"></div><div id="pend-list"></div>${bottom}`;
  bindTop();
  // فهرس الأرقام المنشورة مرة واحدة بدل مسح كل الأنشطة لكل بطاقة
  const byPhone = new Map();
  for (const x of A.listings) if (x.status === 'approved') for (const p of x.phones || []) { if (!byPhone.has(p)) byPhone.set(p, []); byPhone.get(p).push(x); }
  const curRows = () => {
    const q = normalize(A.candQ);
    const qd = A.candQ.replace(/\D/g, '');
    const rows = { later, edit: edits, all, sel: all.filter((r) => A.candSel.has(r.id)) }[A.candTab] || all.filter((r) => (A.candTab === 'sent') === isSent(r));
    return rows.filter((r) => !q || normalize(r.name).includes(q) || (qd.length >= 3 && (r.phones || []).some((p) => p.includes(qd))));
  };
  const draw = () => {
    const rows = curRows();
    $('#pend-list', el).innerHTML = (rows.slice(0, A.candLimit).map((r) => {
      const dupIds = [...new Set((r.phones || []).flatMap((p) => byPhone.get(p) || []))].filter((x) => x.id !== r.id);
      const mob = (r.phones || []).find(isMobile);
      const tok = mob ? ownerToken() : '';
      const waBtn = (label, attr = '') => (mob ? `<a class="btn btn-wa" href="${waHref(mob, CONSENT_MSG(r, ownerLink(tok)))}" target="_blank" rel="noopener"${attr} data-owner="${r.id}" data-ph="${esc(mob)}" data-tok="${tok}">${I('wa', 'sm')}${label}</a>` : '');
      const callBtn = (r.phones || []).length ? `<a class="btn btn-soft" href="${telHref(r.phones[0])}">${I('phone', 'sm')}اتصال</a>` : '';
      const map = safeUrl(r.map_url);
      // بطاقات منشورة تذكرها الملاحظة (#رقم): الأرجح أن الرقم إضافي لها فيُضمّ إليها بضغطة
      const targets = [...new Set([...(r.admin_note || '').matchAll(/#(\d+)/g)].map((m) => Number(m[1])))]
        .map((id) => A.byId.get(id)).filter((x) => x && x.status === 'approved' && x.id !== r.id).slice(0, 2);
      return `<div class="req" data-id="${r.id}">
      <div class="req-head">${isCand(r) ? `<input type="checkbox" data-csel="${r.id}" aria-label="تحديد"${A.candSel.has(r.id) ? ' checked' : ''} style="width:22px;height:22px;flex:none">` : ''}<span class="avatar" style="--hue:${catHue(r.category_id)}">${catIcon(r.category_id)}</span>
        <div style="flex:1;min-width:0"><h3>${esc(r.name)}</h3><div class="muted" style="font-size:13px">${esc(catName(r.category_id))} · ${timeAgo(r.created_at)} · #${r.id}</div></div>${isEdit(r) ? '<span class="st hidden">تعديل</span>' : isLater(r) ? '<span class="st hidden">قائمة البحث</span>' : isSent(r) ? '<span class="st hidden">بانتظار الرد</span>' : st(r.status)}</div>
      <dl class="kv">
        <dt>الأرقام</dt><dd>${phonesHtml(r)}</dd>
        ${r.area || r.address ? `<dt>العنوان</dt><dd>${esc([r.area, r.address].filter(Boolean).join('، '))}</dd>` : ''}
        ${map ? `<dt>الخريطة</dt><dd><a href="${esc(map)}" target="_blank" rel="noopener" style="color:var(--brand)">فتح الرابط</a></dd>` : ''}
        ${r.lat != null && r.lng != null ? `<dt>الإحداثيات</dt><dd dir="ltr" style="text-align:right"><bdi>${esc(r.lat)},${esc(r.lng)}</bdi></dd>` : ''}
        ${r.website ? `<dt>الموقع</dt><dd dir="ltr" style="text-align:right">${esc(r.website)}</dd>` : ''}
        ${r.description ? `<dt>النبذة</dt><dd>${esc(r.description)}</dd>` : ''}
        ${r.submitter_name || r.submitter_phone ? `<dt>المُرسِل</dt><dd>${esc(r.submitter_name || '')} ${r.submitter_phone ? `<bdi dir="ltr">${esc(r.submitter_phone)}</bdi>` : ''}</dd>` : ''}
        ${r.admin_note ? `<dt>ملاحظات</dt><dd>${noteHtml(r.admin_note)}</dd>` : ''}
      </dl>
      ${dupIds.length ? `<div class="warnbox">${I('alert', 'sm')}الرقم موجود مسبقاً في: ${dupIds.map((d) => `<a href="#" data-edit="${d.id}" style="font-weight:700">${esc(d.name)}</a>`).join('، ')}</div>` : ''}
      ${isEdit(r) ? `<div class="ops">
        <button class="btn btn-primary" data-unedit="${r.id}">${I('check', 'sm')}تمت المراجعة</button>
        ${waBtn('إشعار صاحبه')}
      </div><div class="ops sub">
        ${callBtn}
        <button class="btn btn-soft" data-edit="${r.id}">${I('edit', 'sm')}تعديل</button>
      </div></div>` : isLater(r) ? `<div class="ops">
        <button class="btn btn-primary" data-unlater="${r.id}">${I('check', 'sm')}إعادة للمراجعة</button>
      </div><div class="ops sub">
        <button class="btn btn-soft" data-edit="${r.id}">${I('edit', 'sm')}أكمل البيانات</button>
        <button class="btn btn-danger" data-reject="${r.id}">${I('x', 'sm')}استبعاد</button>
        <button class="btn btn-danger" data-delrow="${r.id}">${I('trash', 'sm')}حذف نهائي</button>
      </div></div>` : `<div class="ops">
        <button class="btn btn-primary" data-approve="${r.id}">${I('check', 'sm')}وافق — انشر</button>
        ${waBtn('رسالة الموافقة', isSent(r) ? '' : ` data-wa-sent="${r.id}"`)}
      </div><div class="ops sub">
        ${callBtn}
        ${isSent(r) ? `<button class="btn btn-soft" data-sent="${r.id}">إلغاء «أُرسلت»</button>` : mob ? '' : `<button class="btn btn-soft" data-sent="${r.id}">${SENT} تواصلتُ معه</button>`}
        ${targets.map((x) => `<button class="btn btn-soft" data-attach="${r.id}" data-to="${x.id}">${I('merge', 'sm')}ضمّ إلى «${esc(x.name.slice(0, 28))}»</button>`).join('') || `<button class="btn btn-soft" data-attach="${r.id}">${I('merge', 'sm')}ضمّ لبطاقة</button>`}
        <button class="btn btn-soft" data-later="${r.id}">${I('search', 'sm')}للبحث لاحقاً</button>
        <button class="btn btn-soft" data-edit="${r.id}">${I('edit', 'sm')}تعديل</button>
        <button class="btn btn-danger" data-reject="${r.id}">${I('x', 'sm')}استبعاد</button>
        <button class="btn btn-danger" data-delrow="${r.id}">${I('trash', 'sm')}حذف نهائي</button>
      </div></div>`}`;
    }).join('') || '<div class="empty"><p>لا شيء هنا.</p></div>')
      + (rows.length > A.candLimit ? `<button class="btn btn-soft btn-block mt" type="button" data-more>عرض المزيد (${fmtNum(rows.length - A.candLimit)} متبقٍ)</button>` : '');
  };
  draw();
  drawCandBulk($('#cand-bulk', el), { curRows, redraw: again, el });
  const q = $('#cand-q', el);
  q.addEventListener('input', debounce(() => { A.candQ = q.value; A.candLimit = PEND_PAGE; draw(); el.onCandSel(); }, 200));
  // تنفيذ فوري على الشاشة ثم الحفظ في الخلفية (يُعاد الوضع السابق عند الفشل)
  const save = (r, body, msg) => {
    upsertLocal({ ...r, ...body });
    toast(msg);
    again();
    rest(`listings?id=eq.${r.id}`, { method: 'PATCH', body, headers: rep })
      .then(([row]) => { if (!row) { removeMany([r.id]); toast('البطاقة لم تعد موجودة (حُذفت من جهاز آخر)', true); again(); return; } upsertLocal(row); if (body.status) refreshStats(); })
      .catch((err) => { upsertLocal(r); toast(`لم يُحفظ: ${errMsg(err)}`, true); again(); });
  };
  el.onchange = (e) => {
    const cb = e.target.closest('[data-csel]');
    if (!cb) return;
    const id = Number(cb.dataset.csel);
    if (cb.checked) A.candSel.add(id); else A.candSel.delete(id);
    el.onCandSel();
  };
  el.onclick = (e) => {
    const b = e.target.closest('button, a');
    if (!b) return;
    const d = b.dataset;
    if (d.ctab) { A.candTab = d.ctab; A.candLimit = PEND_PAGE; viewPending(el); return; }
    if (d.more !== undefined) { A.candLimit += PEND_PAGE; draw(); return; }
    if (d.attach) { attachCand(Number(d.attach), d.to ? Number(d.to) : null, again); return; }
    const r = A.byId.get(Number(d.waSent || d.unedit || d.later || d.unlater || d.sent || d.approve || d.reject));
    if (!r) return;
    if (d.waSent) {
      // يفتح واتساب برسالة الموافقة، ويُسجَّل «أُرسلت» في الخلفية (التراجع من تبويب «بانتظار الرد»)
      if (isSent(r)) return;
      rest(`listings?id=eq.${r.id}`, { method: 'PATCH', body: sentPatch(r), headers: rep, keepalive: true })
        .then(([row]) => { upsertLocal(row); toast('سُجّلت «أُرسلت» ✓ — التراجع من «بانتظار الرد»'); again(); })
        .catch((err) => toast(errMsg(err), true));
    } else if (d.unedit) save(r, uneditPatch(r), 'خرجت من «تعديل» ✓');
    else if (d.unlater) save(r, unlaterPatch(r), 'أُعيد إلى «لم يُراسَل» ✓');
    else if (d.later) save(r, laterPatch(r), 'نُقل إلى قائمة البحث ✓');
    else if (d.sent) save(r, isSent(r) ? unsentPatch(r) : sentPatch(r), isSent(r) ? 'أُلغيت علامة التواصل' : 'سُجّل التواصل ✓ — انتقل إلى «بانتظار الرد»');
    else if (d.approve) { if (!needsCat(r)) save(r, { status: 'approved' }, 'تم النشر ✓'); }
    else if ((r.phones || []).length) excludeListing(r, again);
    else save(r, { status: 'rejected' }, 'تم الاستبعاد');
  };
}

// ─────────────── الأرقام المستبعدة نهائياً ───────────────

/** يحفظ الأرقام في قائمة الاستبعاد (لا تُنشر ولا تُستورد ثانية إلا بأمرك) ويحذف كلاً منها من بطاقاتها؛ تُرفض البطاقة فقط إن لم يبقَ فيها رقم ولا موقع ولا عنوان.
 *  يُطبَّق فوراً على الشاشة، ويعيد `done` للمزامنة مع الخادم في الخلفية (تُعاد الحالة السابقة عند الفشل) */
function excludePhones(phones, note = null) {
  const list = [...new Set(phones.map(normalizePhone).filter(Boolean))];
  if (!list.length) throw new Error('لا يوجد رقم صالح');
  const orig = A.listings.filter((r) => (r.phones || []).some((p) => list.includes(p)));
  const prevEx = A.excluded;
  const stamp = new Date().toISOString();
  setExcluded([...list.filter((p) => !A.exSet.has(p)).map((p) => ({ phone: p, name: (orig.find((r) => r.phones.includes(p)) || {}).name || null, note, created_at: stamp })), ...A.excluded]);
  upsertMany(orig.map((r) => {
    const left = r.phones.filter((p) => !list.includes(p));
    const empty = !left.length && !r.lat && !safeUrl(r.map_url) && !(r.address || '').trim();
    return { ...r, phones: left, status: empty && r.status !== 'rejected' ? 'rejected' : r.status };
  }));
  const done = (async () => {
    try {
      const ids = await rpc('admin_exclude', { p_phones: list, p_note: note });
      const [rows, ex, reps] = await Promise.all([
        ids && ids.length ? rest(`listings?select=*&id=in.(${ids.join(',')})`) : [],
        rest('excluded_phones?select=*&order=created_at.desc'),
        rest(reportsQuery()).catch(() => null),
      ]);
      upsertMany(rows);
      setExcluded(ex);
      if (reps) A.reports = reps;
      refreshStats();
      // إن فُتحت «الأرقام المستبعدة» قبل وصول ردّ الخادم: تُعاد لتظهر «إعادة الرقم لبطاقته» (سجلّها يأتي من الخادم)
      if (/^#excl/.test(location.hash) && !document.querySelector('.sheet, dialog[open]') && !document.activeElement?.closest('#ex-form')) route();
    } catch (e) {
      upsertMany(orig);
      setExcluded(prevEx);
      throw e;
    }
  })();
  return { count: list.length, done };
}

/** اختيار رقم واحد من بطاقة فيها عدة أرقام */
function pickPhone(r) {
  if (r.phones.length === 1) return Promise.resolve(r.phones[0]);
  return new Promise((ok) => {
    const sh = openSheet('أي رقم تستبعد؟', `<div class="form">${r.phones.map((p) => `<button class="btn btn-soft btn-block" type="button" data-pick="${esc(p)}"><bdi dir="ltr">${esc(formatPhone(p))}</bdi></button>`).join('')}</div>`, { wide: false });
    sh.addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) { ok(b.dataset.pick); closeSheet(); } });
    sheet.onClose = () => ok(null); // بأي طريقة أُغلقت؛ ولا أثر لها بعد الاختيار
  });
}

async function excludeListing(r, after) {
  if (!(r.phones || []).length) { toast('لا رقم في هذه البطاقة لاستبعاده', true); return; }
  const ph = await pickPhone(r);
  if (!ph) return;
  try {
    const { done } = excludePhones([ph], r.name);
    toast('استُبعد الرقم وحُفظ في القائمة ✓ — لن يظهر ثانية');
    if (after) after();
    done.catch((err) => { toast(`لم يُحفظ الاستبعاد: ${errMsg(err)}`, true); if (after) after(); });
  } catch (err) { toast(errMsg(err), true); }
}

function viewExcluded(el) {
  const rows = A.excluded;
  el.innerHTML = `<div class="warnbox" style="margin-bottom:12px">${I('info', 'sm')}الأرقام هنا لا تُنشر ولا تُقبل من الزوار أو الاستيراد أبداً، إلا إذا أزلتها من القائمة بنفسك. الاستبعاد يحذف الرقم وحده من بطاقاته، وتبقى البطاقة منشورة ما دام فيها رقم آخر أو موقع أو عنوان.</div>
    <div class="panel form" id="qd-panel" style="margin-top:0"><h2>${I('trash')}حذف رقم بالبحث</h2>
      <p class="muted" style="margin:0">لمن ردّ عليك «حذف» من واتساب: اكتب رقمه (أو آخر أرقامه) فتظهر بطاقته، ثم احذف الرقم. تبقى البطاقة إن كان فيها أرقام أخرى، وتُحذف إن لم يبقَ فيها رقم.</p>
      <label class="field"><span>رقم المُرسِل</span><input class="input" id="qd-q" dir="ltr" inputmode="tel" placeholder="مثل 0949 018 059" autocomplete="off"></label>
      <div id="qd-res"></div></div>
    <form class="panel form" id="ex-form"><h2>${I('x')}استبعاد رقم</h2>
      <label class="field"><span>الرقم <em>(أي صيغة، مثل +963 960 912 185)</em></span><textarea class="input" name="phones" dir="ltr" rows="2" placeholder="يمكن كتابة أكثر من رقم، كل رقم في سطر" required></textarea></label>
      <label class="field"><span>ملاحظة <em>(اختياري)</em></span><input class="input" name="note" maxlength="300"></label>
      <button class="btn btn-danger" type="submit">${I('x', 'sm')}استبعاد نهائي</button></form>
    <div class="panel"><h2>${I('list')}القائمة (${fmtNum(rows.length)})</h2>
      ${rows.length ? `<button class="btn btn-soft" type="button" id="ex-dl" style="margin-bottom:10px">${I('download', 'sm')}تحميل الأرقام المستبعدة (CSV)</button>` : ''}
      ${rows.length ? rows.map((x) => `<div class="row"><span class="avatar" style="width:40px;height:40px;font-size:20px;border-radius:12px">⛔</span>
        <div style="min-width:0"><div class="nm"><bdi dir="ltr">${esc(formatPhone(x.phone))}</bdi></div><div class="sub"><span>${esc(x.name || 'بلا بطاقة')}</span>${x.note ? `<span>${esc(x.note)}</span>` : ''}<span>${timeAgo(x.created_at)}</span></div></div>
        <div class="ops">${(x.removed_from || []).length ? `<button class="btn btn-primary" type="button" data-back="${esc(x.phone)}">${I('history', 'sm')}إعادة الرقم لبطاقته</button><button class="btn btn-soft" type="button" data-unex="${esc(x.phone)}">إعادة السماح فقط</button>` : `<button class="btn btn-soft" type="button" data-unex="${esc(x.phone)}">إعادة السماح</button>`}</div></div>`).join('') : '<div class="empty"><p>لا أرقام مستبعدة.</p></div>'}</div>`;
  const dl = $('#ex-dl', el);
  if (dl) dl.onclick = () => saveCsv(`excluded-numbers-${dayDam()}.csv`, [['الرقم', 'اسم البطاقة', 'ملاحظة', 'تاريخ الاستبعاد'],
    ...A.excluded.map((x) => [x.phone, x.name, x.note, (x.created_at || '').slice(0, 10)])]);
  // حذف رقم بالبحث عن آخر أرقامه (كما لو حذفه صاحبه)
  const qdIn = $('#qd-q', el), qdOut = $('#qd-res', el);
  qdIn.addEventListener('input', () => {
    const t = phoneKey(toLatinDigits(qdIn.value));
    const same = (p) => phoneKey(p).endsWith(t) || t.endsWith(phoneKey(p));
    const hits = t.length >= 6 ? A.listings.filter((r) => (r.phones || []).some(same)).slice(0, 8) : [];
    qdOut.innerHTML = t.length < 6 ? '' : hits.length ? hits.map((r) => `<div class="row"><div style="min-width:0"><div class="nm">${esc(r.name)}</div><div class="sub"><span>${(r.phones || []).map((p) => `<bdi dir="ltr">${esc(formatPhone(p))}</bdi>`).join('، ')}</span>${r.status === 'rejected' ? '<span>محذوفة</span>' : ''}</div></div>
      <div class="ops">${(r.phones || []).filter(same).map((p) => `<button class="btn btn-danger" type="button" data-qd="${r.id}" data-ph="${esc(p)}">${I('trash', 'sm')}حذف هذا الرقم</button>`).join('')}</div></div>`).join('') : '<p class="muted">لا بطاقة بهذا الرقم. إن لم تكن موجودة فاستبعده من النموذج أدناه كي لا يُنشر.</p>';
  });
  qdOut.addEventListener('click', (e) => {
    const b = e.target.closest('[data-qd]');
    if (b) phoneAction(b.dataset.ph, 'delete', Number(b.dataset.qd), () => { if ($('#ex-form', el)) viewExcluded(el); });
  });
  $('#ex-form', el).addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const phones = String(fd.get('phones')).split(/[\n،,;]+/).map((t) => t.trim()).filter(Boolean);
    try {
      const { count, done } = excludePhones(phones, String(fd.get('note') || '').trim() || null);
      toast(`استُبعد ${fmtNum(count)} رقم ✓`);
      renderNavCounts();
      viewExcluded(el);
      done.then(() => { if (el.isConnected && $('#ex-form', el)) viewExcluded(el); renderNavCounts(); })
        .catch((err) => { toast(`لم يُحفظ الاستبعاد: ${errMsg(err)}`, true); renderNavCounts(); if ($('#ex-form', el)) viewExcluded(el); });
    } catch (err) { toast(errMsg(err), true); }
  });
  el.onclick = async (e) => {
    const bk = e.target.closest('[data-back]');
    if (bk) {
      const ph = bk.dataset.back;
      if (!(await confirmBox(`إعادة الرقم <b dir="ltr">${esc(formatPhone(ph))}</b> إلى بطاقته كما كان، وإزالته من المستبعدين؟`, { ok: 'إعادة الرقم' }))) return;
      bk.disabled = true;
      toast('جارٍ إعادة الرقم…');
      try {
        const ids = await rpc('admin_restore_phone', { p_phone: ph });
        const [rows, ex] = await Promise.all([
          ids && ids.length ? rest(`listings?select=*&id=in.(${ids.join(',')})`) : [],
          rest('excluded_phones?select=*&order=created_at.desc'),
        ]);
        upsertMany(rows);
        setExcluded(ex);
        for (const x of rows) {
          const line = x.status === 'rejected' && (x.admin_note || '').split('\n').find((l) => l.startsWith(`${GONE_MARK} ${ph}`));
          const was = line && Object.keys(STATUS).find((k) => line.endsWith(`(كانت: ${STATUS[k]})`));
          if (was) await patchCard(x.id, { status: was, ...withoutNote(x, (l) => l === line) });
        }
        refreshStats();
        cache.later();
        toast(ids && ids.length ? (ids.length === 1 ? 'أُعيد الرقم إلى بطاقته ✓' : `أُعيد الرقم إلى ${fmtNum(ids.length)} بطاقات ✓`) : 'أُعيد السماح بالرقم (بطاقته لم تعد موجودة)');
        renderNavCounts();
        if ($('#ex-form', el)) viewExcluded(el);
      } catch (err) { toast(errMsg(err), true); bk.disabled = false; }
      return;
    }
    const b = e.target.closest('[data-unex]');
    if (!b) return;
    const ph = b.dataset.unex;
    if (!(await confirmBox(`إعادة السماح بالرقم <b dir="ltr">${esc(formatPhone(ph))}</b>؟ سيمكن نشره واستيراده من جديد (${(A.excluded.find((x) => x.phone === ph) || {}).removed_from?.length ? 'ولا يعود إلى بطاقته؛ لإعادته إليها اضغط «إعادة الرقم لبطاقته»' : 'لا يعود تلقائياً إلى بطاقته القديمة'}).`, { ok: 'إعادة السماح' }))) return;
    try {
      await rest(`excluded_phones?phone=eq.${encodeURIComponent(ph)}`, { method: 'DELETE' });
      setExcluded(A.excluded.filter((x) => x.phone !== ph));
      cache.later();
      toast('أُعيد السماح بالرقم');
      if ($('#ex-form', el)) viewExcluded(el);
    } catch (err) { toast(errMsg(err), true); }
  };
}

// ─────────────── الأعداد ولوحة الحملة ───────────────

function hashParam(k) { return new URLSearchParams(location.hash.split('?')[1] || '').get(k); }

/** أعداد البوابة: المرشحون (cand = للمراسلة todo + بانتظار الرد sent)، ومنهم من أرسله الزوار ولم يُراسَل (req)، والبلاغات المفتوحة (rep) */
function hubCounts() {
  const cands = A.listings.filter(isCand);
  const todo = cands.filter((r) => !isSent(r));
  return { cand: cands.length, todo: todo.length, sent: cands.length - todo.length, req: todo.filter((r) => r.source === 'public').length, rep: A.reports.filter((r) => r.status === 'open').length };
}
// ─────────────── الأرقام الواردة: بوابة واحدة (مرشحون، بلاغات، استيراد) ───────────────

function viewCands(el) {
  let tp = hashParam('tab');
  if (tp === 'req') tp = 'todo';   // رابط «طلبات انضمام» في لوحة الحملة: الطلبات صارت مرشحين
  if (['cand', 'rep', 'imp'].includes(tp)) { A.inboxTab = tp; history.replaceState(null, '', '#cands'); }
  else if (['todo', 'sent', 'all', 'later', 'edit'].includes(tp)) { A.inboxTab = 'cand'; A.candTab = tp; history.replaceState(null, '', '#cands'); }
  else if (tp === 'verify') { A.inboxTab = 'cand'; history.replaceState(null, '', '#cands'); setTimeout(verifyQueue, 0); }
  const tab = A.inboxTab;
  const c = hubCounts();
  const tile = (k, ic, l, n, hint) => `<button type="button" class="hub-tile${tab === k ? ' on' : ''}${n ? ' has' : ''}" data-itab="${k}" aria-pressed="${tab === k}">${I(ic)}<b>${n === null ? '' : fmtNum(n)}</b><span>${l}</span><small>${hint}</small></button>`;
  const tiles = [tile('cand', 'tag', 'المرشحون', c.cand, c.todo ? `${fmtNum(c.todo)} للمراسلة` : 'للمراجعة قبل النشر'),
    tile('rep', 'flag', 'البلاغات', c.rep, 'تصحيح أو إخفاء'),
    tile('imp', 'upload', 'استيراد CSV', null, 'ملف أرقام')];
  if (c.rep) [tiles[0], tiles[1]] = [tiles[1], tiles[0]];   // بلاغ مفتوح ينتظرك: أول البوابة
  el.innerHTML = `<div class="hub-tiles">${tiles.join('')}</div><div id="hub-box"></div>`;
  el.querySelectorAll('[data-itab]').forEach((b) => b.addEventListener('click', () => { A.inboxTab = b.dataset.itab; A.candQ = ''; viewCands(el); }));
  const box = $('#hub-box', el);
  // من مربع أو رابط يقصد قائمة بعينها: تظهر مباشرة دون تمرير فوق مربعات البوابة
  if (tp) requestAnimationFrame(() => box.scrollIntoView());
  if (tab === 'rep') viewReports(box);
  else if (tab === 'imp') {
    box.innerHTML = '<div class="warnbox" style="margin-bottom:12px">كل ما يُستورد هنا يُضاف «مرشحاً» للمراجعة، ولا يُنشر حتى توافق عليه.</div><div class="panel" style="margin:0"><div id="imp-c"></div></div>';
    csvImportPanel($('#imp-c', box), { forceCand: true, onDone: () => { A.inboxTab = 'cand'; A.candTab = 'todo'; if (location.hash === '#cands') reroute(); else location.hash = 'cands'; } });
  } else {
    box.innerHTML = `<div id="cand-box"></div><details class="hub-help"><summary>${I('info', 'sm')}كيف يعمل المرشحون؟</summary><p>المرشحون أرقام للمراجعة فقط، لا تظهر في الدليل. اضغط «رسالة الموافقة» فيُفتح واتساب وينتقل الرقم وحده إلى «بانتظار الرد». وحين يرد صاحب الرقم ابحث عنه بجزء من رقمه، واضغط «وافق — انشر».</p></details>`;
    viewPending($('#cand-box', box));
  }
}

// ─────────────── «الرقم خطأ»: حذف الرقم أو تأكيده (من البلاغات أو من رابط الرسالة #rm) ───────────────

/** بطاقة لها عنوان حُذفت مع آخر رقم لها: السطر يذكر حالتها، فتعود إليها مع «إعادة الرقم لبطاقته» */
const GONE_MARK = '🗑 حُذفت البطاقة مع آخر رقم لها';
/** kind: 'delete' يستبعد الرقم وحده (تبقى البطاقة إن بقي فيها رقم) ويغلق بلاغاته | 'ok' الرقم صحيح: يُعاد إظهاره ويُغلق بلاغه */
async function phoneAction(phone, kind, listingId, after) {
  const ph = normalizePhone(phone);
  const r = listingId ? A.byId.get(listingId) : A.listings.find((x) => (x.phones || []).includes(ph));
  const nm = r ? `«${esc(r.name)}»` : 'بطاقته';
  const left = r ? (r.phones || []).filter((x) => x !== ph).length : 0;
  const msg = kind === 'delete'
    ? `حذف الرقم <b dir="ltr">${esc(formatPhone(ph))}</b> نهائياً من ${nm}؟ ${r ? (left ? `تبقى البطاقة (فيها ${fmtNum(left)} رقم آخر).` : 'لا رقم آخر فيها فتُحذف البطاقة.') : ''} يمكنك التراجع من «الأرقام المستبعدة».`
    : `تأكيد أن الرقم <b dir="ltr">${esc(formatPhone(ph))}</b> صحيح؟ يُعاد إظهاره للزوار ويُغلق بلاغه ولا يُوقَف 30 يوماً.`;
  if (!(await confirmBox(msg, { ok: kind === 'delete' ? 'حذف الرقم' : 'الرقم صحيح', danger: kind === 'delete' }))) return;
  try {
    if (kind === 'delete') {
      const { done } = excludePhones([ph], r ? r.name : null);
      await done;
      const now = r && A.byId.get(r.id);
      if (now && !left && now.status !== 'rejected') await patchCard(r.id, { status: 'rejected', ...withNote(now, `${GONE_MARK} ${ph} (كانت: ${STATUS[now.status] || now.status})`) });
      toast(left || !r ? 'حُذف الرقم ✓' : 'حُذف الرقم والبطاقة ✓');
    } else {
      const ids = await rpc('admin_release_phone', { p_phone: ph, p_ok: true });
      const [rows, reps] = await Promise.all([
        ids && ids.length ? rest(`listings?select=*&id=in.(${ids.join(',')})`) : [],
        rest(reportsQuery()),
      ]);
      upsertMany(rows);
      A.reports = reps;
      toast('أُكّد الرقم وأُعيد إظهاره ✓');
    }
    refreshStats();
    renderNavCounts();
    if (after) after();
  } catch (err) { toast(`لم يكتمل: ${errMsg(err)}`, true); }
}

/** رابط #sig من رسالة واتساب وصلتك من رقم صاحب النشاط: بعد تحققك أن المحادثة من الرقم نفسه يُعلَّم البلاغ «مؤكَّداً من واتساب الرقم»
 *  (admin_confirm_signal، migration 0022؛ يُنشأ إن لم يصل من الرابط) ثم الإجراء المناسب: توثيق، أو فتح التعديل، أو حذف الرقم. */
async function confirmSignal(dl) {
  const t = A.byId.get(dl.id);
  const KIND = { ok: 'موافقة على النشر والتوثيق', edit: 'طلب تعديل', rm: 'الرقم خطأ (حذف)' };
  if (!dl.kind || !dl.phone || !t) { toast('رابط غير مكتمل أو نشاط غير موجود', true); return; }
  if (!(t.phones || []).includes(dl.phone)) { toast('هذا الرقم لم يعد في البطاقة (حُذف سابقاً أو عُدّل)', true); return; }
  const ok = await confirmBox(`<b>${KIND[dl.kind]}</b> لبطاقة «${esc(t.name)}» بالرقم <b dir="ltr">${esc(formatPhone(dl.phone))}</b>.<br><br>هل فتحت هذا الرابط من محادثة واتساب <b>مع هذا الرقم نفسه</b>؟ تحقق من رقم المحادثة ثم أكّد: يُعلَّم الطلب «مؤكَّداً من صاحب الرقم».`, { ok: 'نعم، الرسالة من رقمه' });
  if (!ok) { toast('لم يُعلَّم الطلب. تحقق من رقم المحادثة أولاً.'); return; }
  try {
    await rpc('admin_confirm_signal', { p_listing: dl.id, p_phone: dl.phone, p_kind: dl.kind });
    const [rows, reps] = await Promise.all([rest(`listings?select=*&id=eq.${dl.id}`), rest(reportsQuery())]);
    upsertMany(rows);
    A.reports = reps;
    toast('📱 عُلّم الطلب مؤكَّداً من صاحب الرقم ✓');
    refreshStats();
    renderNavCounts();
    if (onView('cands')) route();
  } catch (err) { toast(`لم يكتمل: ${errMsg(err)}`, true); return; }
  if (dl.kind === 'rm') phoneAction(dl.phone, 'delete', dl.id, () => route());
  else if (dl.kind === 'ok') {
    if (await confirmBox(`توثيق «${esc(t.name)}» الآن بموافقة صاحب الرقم <b dir="ltr">${esc(formatPhone(dl.phone))}</b>؟`, { ok: 'توثيق' })) {
      try {
        await rpc('admin_verify_phone', { p_listing: dl.id, p_phone: dl.phone });
        const [rows, reps] = await Promise.all([rest(`listings?select=*&id=eq.${dl.id}`), rest(reportsQuery())]);
        upsertMany(rows);
        A.reports = reps;
        toast('وُثّق النشاط ✓');
        refreshStats();
        renderNavCounts();
        route();
      } catch (err) { toast(`لم يكتمل: ${errMsg(err)}`, true); }
    }
  } else editListing(dl.id);
}

/** من أين جاء البلاغ: مؤكَّد من واتساب الرقم، أو من جهاز المرسل، أو من الرابط بلا تأكيد بعد. وعدّ بلاغات المصدر نفسه على بطاقات مختلفة */
function reportOrigin(r) {
  if (!r.phone || !['owner_ok', 'owner_edit', 'wrong_number'].includes(r.kind)) return '';
  const parts = [];
  if (r.confirmed_at) parts.push('<b style="color:var(--wa)">📱 مؤكَّد: وصل واتساب من الرقم نفسه</b>');
  else if (r.by_sender) parts.push('<b style="color:var(--danger)">⚠️ من جهاز المرسل، لا صاحب الرقم</b>');
  else parts.push('<span>⏳ من الرابط، لم يصل تأكيد واتساب من الرقم بعد</span>');
  if (r.src && r.status === 'open') {
    const others = new Set(A.reports.filter((x) => x.src === r.src && x.status === 'open' && x.id !== r.id && x.listing_id !== r.listing_id).map((x) => x.listing_id));
    if (others.size) parts.push(`<b style="color:var(--danger)">⚠️ المصدر نفسه أرسل بلاغات على ${fmtNum(others.size)} بطاقة أخرى</b>`);
  }
  return `<div style="font-size:13px">${parts.join(' · ')}</div>`;
}
/** طلب تعديل صاحب الرقم: أسطر «الحقل: القديم ← الجديد» (ownerEditText في app.js؛ «—» = فارغ). يُعرض مختصراً ويُعتمد بزر */
const EDIT_LINE = /^(الاسم|العنوان|الرقم): (.*) ← (.*)$/;
const EDIT_FIELD = { الاسم: 'name', العنوان: 'address', الرقم: 'phone' };
const reportEdits = (r) => (r.kind === 'owner_edit' ? (r.details || '').split('\n').map((l) => EDIT_LINE.exec(l.trim())).filter(Boolean)
  .map((m) => ({ label: m[1], field: EDIT_FIELD[m[1]], from: m[2] === '—' ? '' : m[2].trim(), to: m[3] === '—' ? '' : m[3].trim() })) : []);
/** الكلمات المتغيرة فقط: «الحاضر الصغير، دهلة من…» ← «…دخلة من…» = «دهلة» ← «دخلة» */
function wordDiff(a, b) {
  const x = a.split(/\s+/), y = b.split(/\s+/);
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i++;
  let j = 0;
  while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
  return { from: x.slice(i, x.length - j).join(' '), to: y.slice(i, y.length - j).join(' ') };
}
function editText(c) {
  if (!c.from) return `${c.label}: إضافة «${esc(c.to)}»`;
  if (!c.to) return `${c.label}: حذف «${esc(c.from)}»`;
  const d = wordDiff(c.from, c.to);
  if (d.from && d.to && d.from.length + d.to.length < c.from.length + c.to.length) return `${c.label}: استبدال «<b>${esc(d.from)}</b>» بـ«<b>${esc(d.to)}</b>»`;
  if (!d.from && d.to) return `${c.label}: إضافة «<b>${esc(d.to)}</b>»`;
  if (d.from && !d.to) return `${c.label}: حذف «<b>${esc(d.from)}</b>»`;
  return `${c.label}: «${esc(c.from)}» ← «<b>${esc(c.to)}</b>»`;
}
/** هل طُبّق التغيير على البطاقة؟ (القيمة الحالية = الجديدة) */
const editApplied = (c, l) => (c.field === 'phone' ? (l.phones || []).includes(normalizePhone(c.to)) && !(l.phones || []).includes(c.from) : (l[c.field] || '') === c.to);
/** المطلوب فقط: التغييرات مختصرة والملاحظة، والرسالة الكاملة مطويّة */
function reportBody(r) {
  if (!r.details) return '';
  const box = 'background:var(--surface-2);border-radius:12px;padding:10px 12px';
  const ed = reportEdits(r);
  const note = r.kind === 'owner_edit' ? (r.details.split('\n').find((l) => l.startsWith('ملاحظة: ')) || '') : '';
  if (!ed.length && !note) return `<div style="white-space:pre-wrap;${box}">${esc(r.details)}</div>`;
  const l = r.listing_id && A.byId.get(r.listing_id);
  return `<div style="${box}">${ed.map((c) => `<div>✏️ ${editText(c)}${l && editApplied(c, l) ? ' <span class="muted">✓ مطبّق</span>' : ''}</div>`).join('')}${note ? `<div>💬 ${esc(note)}</div>` : ''}
    <details style="margin-top:6px"><summary class="muted" style="cursor:pointer;font-size:13px">الرسالة كاملة</summary><div style="white-space:pre-wrap;font-size:13px;margin-top:4px">${esc(r.details)}</div></details></div>`;
}
const senderReports = () => A.reports.filter((r) => r.status === 'open' && r.by_sender && !r.confirmed_at);

// ─────────────── البلاغات ───────────────

/** «📍 موقع المحل: lat,lng (دقة ±N م)»: سطر يرسله صاحب الرقم من جواله وهو في المحل (app.js وowner.js)، ويُعتمد بزر */
const LOC_RE = /📍 موقع المحل: (-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)(?: \(دقة ±(\d+) م\))?/;
const reportLoc = (r) => { const m = LOC_RE.exec(r.details || ''); return m ? { lat: Number(m[1]), lng: Number(m[2]), acc: m[3] ? Number(m[3]) : null } : null; };

function viewReports(el) {
  // بعد كل إجراء تُرسم البوابة كلها ليتبع العددُ في مربعها ما بقي؛ ولا شيء إن انتقلتَ إلى شاشة أخرى
  const again = () => { renderNavCounts(); if (el.isConnected) viewCands($('#content')); };
  const tab = A.reportTab;
  const rows = A.reports.filter((r) => (tab === 'open' ? r.status === 'open' : r.status !== 'open'));
  const nSender = senderReports().length;
  el.innerHTML = `<div class="toolbar"><div class="seg-tabs">${['open', 'done'].map((t) => `<button type="button" data-tab="${t}" aria-pressed="${tab === t}">${t === 'open' ? `مفتوحة (${fmtNum(A.reports.filter((r) => r.status === 'open').length)})` : 'المعالَجة'}</button>`).join('')}</div></div>
    ${tab === 'open' && nSender ? `<div class="warnbox" style="margin-bottom:10px">${I('alert', 'sm')}${fmtNum(nSender)} ${nSender === 1 ? 'بلاغ جاء' : 'بلاغات جاءت'} من جهاز المرسل لا من صاحب الرقم: لا تعتمدها إلا إن وصلك واتساب من الرقم نفسه.</div>` : ''}
    ${rows.length ? rows.map((r) => {
    const l = r.listing_id && A.byId.get(r.listing_id);
    return `<div class="req">
      <div class="req-head"><span class="avatar" style="--hue:${l ? catHue(l.category_id) : 10}">${l ? catIcon(l.category_id) : '🚩'}</span>
        <div style="flex:1;min-width:0"><h3>${esc(REPORT_KIND[r.kind] || r.kind)}${r.listing_name ? ` — ${esc(r.listing_name)}` : ''}</h3><div class="muted" style="font-size:13px">${timeAgo(r.created_at)}${l ? ` · ${phonesHtml(l)}` : ''}${r.held && r.status === 'open' ? ' · <b style="color:var(--danger)">⏸ الرقم موقوف عن الزوار</b>' : ''}</div></div>${st(r.status, REPORT_STATUS)}</div>
      ${reportOrigin(r)}
      ${reportBody(r)}
      ${(() => {
        const g = reportLoc(r);
        if (!g) return '';
        const same = l && l.lat === g.lat && l.lng === g.lng;
        const far = l && l.lat != null && !same ? Math.round(distance(l.lat, l.lng, g.lat, g.lng)) : null;
        return `<div class="ops" style="margin-top:6px">
          <a class="btn btn-soft" href="${coordsUrl(g.lat, g.lng)}" target="_blank" rel="noopener">${I('map', 'sm')}فتح الموقع</a>
          ${l && !same ? `<button class="btn btn-primary" data-setloc="${r.id}">📍 اعتماد الموقع</button>` : ''}
          ${same ? '<span class="muted">✓ هذا موقع البطاقة الآن</span>' : ''}</div>
          ${!inHama(g.lat, g.lng) ? `<div class="warnbox">${I('alert', 'sm')}الموقع خارج حماة وريفها: ربما لم يكن صاحب الرقم في المحل.</div>` : ''}
          ${g.acc != null && g.acc > 100 ? `<div class="warnbox">${I('alert', 'sm')}دقة الموقع ضعيفة (±${fmtNum(g.acc)} م).</div>` : ''}
          ${far != null ? `<div class="muted" style="font-size:13.5px">يبعد ${fmtNum(far)} م عن الموقع الحالي للبطاقة.</div>` : ''}`;
      })()}
      ${r.contact ? `<div class="muted" style="font-size:13.5px">للتواصل مع المُبلِّغ: <bdi dir="ltr">${esc(r.contact)}</bdi></div>` : ''}
      <div class="ops">
        ${l && reportEdits(r).some((c) => !editApplied(c, l)) ? `<button class="btn btn-primary" data-applyedit="${r.id}">${I('check', 'sm')}اعتماد التعديل</button>` : ''}
        ${r.status === 'open' && r.kind === 'owner_ok' && r.phone && l && (l.phones || []).includes(r.phone) ? `<button class="btn btn-primary" data-verify="${r.id}">${I('verified', 'sm')}توثيق${l.verified ? ' (موثّق أصلاً)' : ''}</button>` : ''}
        ${r.status === 'open' && r.phone && l && (l.phones || []).includes(r.phone) ? `<button class="btn btn-danger" data-rmphone="${r.id}">${I('trash', 'sm')}حذف الرقم <bdi dir="ltr">${esc(formatPhone(r.phone))}</bdi></button>` : ''}
        ${r.status === 'open' && r.phone && r.kind === 'wrong_number' ? `<button class="btn btn-soft" data-okphone="${r.id}">${I('check', 'sm')}الرقم صحيح</button>` : ''}
        ${r.status === 'open' && r.phone && !r.confirmed_at && ['owner_ok', 'owner_edit', 'wrong_number'].includes(r.kind) && l ? `<button class="btn btn-soft" data-confirm="${r.id}">📱 وصلني واتساب من رقمه</button>` : ''}
        ${r.contact && /^[+\d][\d\s+-]{6,}$/.test(r.contact) ? `<a class="btn btn-wa" href="${waHref(normalizePhone(r.contact), `السلام عليكم، وصلنا بلاغكم عن «${r.listing_name || 'نشاط'}» في دليل حماة 🌿`)}" target="_blank" rel="noopener">${I('wa', 'sm')}ردّ على المبلِّغ</a>` : ''}
        ${l ? `<button class="btn btn-soft" data-edit="${l.id}">${I('edit', 'sm')}تعديل النشاط</button>` : ''}
        ${l && l.status === 'approved' ? `<button class="btn btn-soft" data-hide="${l.id}" data-rid="${r.id}">${I('eye-off', 'sm')}إخفاء النشاط</button>` : ''}
        ${r.status === 'open' ? `<button class="btn btn-primary" data-res="${r.id}" data-to="resolved">${I('check', 'sm')}تمت المعالجة</button><button class="btn btn-ghost" data-res="${r.id}" data-to="dismissed">تجاهل</button>`
    : `<button class="btn btn-ghost" data-res="${r.id}" data-to="open">إعادة فتح</button>`}
      </div></div>`;
  }).join('') : `<div class="empty"><div class="big">✅</div><h3>لا توجد بلاغات ${tab === 'open' ? 'مفتوحة' : 'هنا'}</h3></div>`}`;
  el.onclick = async (e) => {
    const t = e.target.closest('[data-tab]');
    if (t) { A.reportTab = t.dataset.tab; viewReports(el); return; }
    const res = e.target.closest('[data-res]');
    const hide = e.target.closest('[data-hide]');
    const rmp = e.target.closest('[data-rmphone]');
    const okp = e.target.closest('[data-okphone]');
    const vf = e.target.closest('[data-verify]');
    const cf = e.target.closest('[data-confirm]');
    const sl = e.target.closest('[data-setloc]');
    const ae = e.target.closest('[data-applyedit]');
    if (ae) {
      // اعتماد طلب تعديل صاحب الرقم: يطبّق الاسم/العنوان/الرقم الجديد على البطاقة ويغلق البلاغ، مع سطر في الملاحظة
      const rp = A.reports.find((x) => x.id === Number(ae.dataset.applyedit));
      const l0 = rp && A.byId.get(rp.listing_id);
      const ed = rp && l0 ? reportEdits(rp).filter((c) => !editApplied(c, l0)) : [];
      if (!ed.length) return;
      // إن كان في البلاغ موقع لم يُعتمد يُطبَّق معه (كان البلاغ يُغلق ويبقى الموقع معلّقاً)
      const gl = reportLoc(rp);
      const locP = gl && !(l0.lat === gl.lat && l0.lng === gl.lng) ? gl : null;
      if (!(await confirmBox(`تطبيق هذا التعديل على «${esc(l0.name)}»؟<br>${ed.map(editText).join('<br>')}${locP ? `<br>📍 وموقع المحل على الخريطة${!inHama(locP.lat, locP.lng) ? ' (<b>خارج حماة وريفها</b>)' : ''}` : ''}${rp.by_sender && !rp.confirmed_at ? '<br><b>تنبيه:</b> الطلب من جهاز المرسل ولم يصل تأكيد واتساب من الرقم.' : ''}`, { ok: 'طبّق التعديل' }))) return;
      ae.disabled = true;
      try {
        const body = {};
        for (const c of ed) {
          if (c.field === 'phone') {
            const to = normalizePhone(c.to);
            const cur = body.phones || [...(l0.phones || [])];
            const i = cur.indexOf(c.from);
            if (to && !cur.includes(to)) { if (i >= 0) cur[i] = to; else cur.push(to); } else if (!to && i >= 0) cur.splice(i, 1);
            body.phones = cur;
          } else body[c.field] = c.to || null;
        }
        Object.assign(body, withNote(l0, `✏️ ${dayDam()} اعتُمد تعديل صاحب الرقم (بلاغ #${rp.id}): ${ed.map((c) => `${c.label} «${c.from || '—'}» ← «${c.to || '—'}»`).join('؛ ')}${locP ? `؛ الموقع ${locP.lat},${locP.lng}${l0.lat != null ? ` (القديم ${l0.lat},${l0.lng})` : ''}` : ''}`));
        if (locP) Object.assign(body, ownerLoc(l0, locP));
        await patchCard(l0.id, body);
        if (rp.status === 'open') await rest(`reports?id=eq.${rp.id}`, { method: 'PATCH', body: { status: 'resolved', resolved_at: new Date().toISOString() }, headers: { Prefer: 'return=minimal' } });
        A.reports = await rest(reportsQuery());
        toast('طُبّق التعديل على البطاقة ✓');
        refreshStats();
        again();
      } catch (err) { ae.disabled = false; toast(`لم يُحفظ: ${errMsg(err)}`, true); }
      return;
    }
    if (sl) {
      // اعتماد موقع المحل الذي أرسله صاحب الرقم: الإحداثيات ورابط الخريطة منها، ويزول وسم «موقع-تقريبي»، مع سطر في الملاحظة
      const rp = A.reports.find((x) => x.id === Number(sl.dataset.setloc));
      const g = rp && reportLoc(rp);
      const l0 = rp && A.byId.get(rp.listing_id);
      if (!g || !l0) return;
      if (!(await confirmBox(`اعتماد هذا الموقع لـ«${esc(l0.name)}» على الخريطة؟${rp.by_sender ? '<br><b>تنبيه:</b> الطلب من جهاز المرسل لا صاحب الرقم.' : ''}${!inHama(g.lat, g.lng) ? '<br><b>تنبيه:</b> الموقع خارج حماة وريفها.' : ''}`, { ok: 'اعتمد الموقع' }))) return;
      sl.disabled = true;
      try {
        const note = `📍 ${dayDam()} موقع من صاحب الرقم (بلاغ #${rp.id}${g.acc != null ? `، دقة ±${g.acc} م` : ''})${l0.lat != null ? `؛ القديم ${l0.lat},${l0.lng}` : ''}`;
        await patchCard(l0.id, { ...ownerLoc(l0, g), ...withNote(l0, note) });
        toast('اعتُمد الموقع ✓ — أغلق البلاغ بـ«تمت المعالجة» إن انتهى');
        again();
      } catch (err) { sl.disabled = false; toast(`لم يُحفظ: ${errMsg(err)}`, true); }
      return;
    }
    if (cf) {
      // وصلتك رسالة واتساب من الرقم نفسه بلا رابط (أو لم يعمل الرابط): علّم البلاغ مؤكَّداً يدوياً بعد التحقق من رقم المحادثة
      const rp = A.reports.find((x) => x.id === Number(cf.dataset.confirm));
      if (!rp || !rp.phone) return;
      if (!(await confirmBox(`تحققت أن رسالة واتساب وصلتك من الرقم <b dir="ltr">${esc(formatPhone(rp.phone))}</b> نفسه؟`, { ok: 'نعم، من رقمه' }))) return;
      cf.disabled = true;
      try {
        await rpc('admin_confirm_signal', { p_listing: rp.listing_id, p_phone: rp.phone, p_kind: { owner_ok: 'ok', owner_edit: 'edit', wrong_number: 'rm' }[rp.kind] });
        A.reports = await rest(reportsQuery());
        toast('📱 عُلّم البلاغ مؤكَّداً من صاحب الرقم ✓');
        again();
      } catch (err) { cf.disabled = false; toast(`لم يكتمل: ${errMsg(err)}`, true); }
      return;
    }
    if (vf) {
      // «توثيق» (migration 0021): verified = true، الرقم مؤكَّد 30 يوماً، ويُغلق بلاغ الموافقة؛ فتعود رسالة الزائر قصيرة
      const rp = A.reports.find((x) => x.id === Number(vf.dataset.verify));
      if (!rp || !rp.phone) return;
      vf.disabled = true;
      try {
        await rpc('admin_verify_phone', { p_listing: rp.listing_id, p_phone: rp.phone });
        const [rows, reps] = await Promise.all([rest(`listings?select=*&id=eq.${rp.listing_id}`), rest(reportsQuery())]);
        upsertMany(rows);
        A.reports = reps;
        toast('وُثّق النشاط ✓');
        refreshStats();
        again();
      } catch (err) { vf.disabled = false; toast(`لم يكتمل: ${errMsg(err)}`, true); }
      return;
    }
    if (rmp || okp) {
      const rep0 = A.reports.find((x) => x.id === Number((rmp || okp).dataset.rmphone || (rmp || okp).dataset.okphone));
      if (rep0 && rep0.phone) phoneAction(rep0.phone, rmp ? 'delete' : 'ok', rep0.listing_id, again);
      return;
    }
    try {
      if (res) {
        const to = res.dataset.to;
        // «تمت المعالجة» يغلق البلاغ فقط: إن بقي فيه تعديل أو موقع لم يُطبَّق نسأل أولاً (حدث أن أُغلق طلب «القصور» بدل «اعتماد التعديل»)
        const rp0 = A.reports.find((x) => x.id === Number(res.dataset.res));
        const l1 = rp0 && A.byId.get(rp0.listing_id);
        const g1 = rp0 && reportLoc(rp0);
        const pend = l1 && to === 'resolved' ? [...reportEdits(rp0).filter((c) => !editApplied(c, l1)).map(editText), ...(g1 && !(l1.lat === g1.lat && l1.lng === g1.lng) ? ['📍 موقع المحل'] : [])] : [];
        if (pend.length && !(await confirmBox(`في هذا البلاغ ما لم يُطبَّق على البطاقة بعد:<br>${pend.join('<br>')}<br><br>«تمت المعالجة» يغلق البلاغ فقط ولا يغيّر البطاقة. لتطبيقه اضغط «اعتماد التعديل» أو «اعتماد الموقع». هل تغلقه دون تطبيق؟`, { ok: 'أغلق دون تطبيق' }))) return;
        const [row] = await rest(`reports?id=eq.${res.dataset.res}`, { method: 'PATCH', body: { status: to, resolved_at: to === 'open' ? null : new Date().toISOString() }, headers: rep });
        if (!row) throw new Error('البلاغ لم يعد موجوداً');
        A.reports = A.reports.map((x) => (x.id === row.id ? row : x));
        toast('تم التحديث');
        refreshStats();
        again();
      }
      if (hide) {
        await patchCard(Number(hide.dataset.hide), { status: 'hidden' });
        toast('تم إخفاء النشاط من الدليل');
        refreshStats();
        again();
      }
    } catch (err) { toast(errMsg(err), true); }
  };
}

// ─────────────── الأنشطة ───────────────

/** الترتيب الكامل يُحسب مرة لكل (تغيّر في البيانات + نوع الترتيب) لا مع كل ضغطة مفتاح */
function sortedAll(sort) {
  const key = `${A.rev}:${A.listings.length}:${sort}`;
  if (A.sorted && A.sorted.key === key) return A.sorted.rows;
  let rows = A.listings;
  if (sort === 'new') rows = [...rows].sort((a, b) => b.id - a.id);
  else if (sort === 'name') rows = [...rows].sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  else if (sort === 'updated') rows = [...rows].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  A.sorted = { key, rows };
  return rows;
}

function filtered(f = A.f) {
  const rows = f.q.trim() ? searchRows(f.q) : sortedAll(f.sort);
  return rows.filter((r) => {
    if (f.status === 'live' ? r.status !== 'approved' && r.status !== 'pending' : f.status !== 'all' && r.status !== f.status) return false;
    if (f.cat && r.category_id !== Number(f.cat)) return false;
    if (f.area && (f.area === '__none' ? r.area : r.area !== f.area)) return false;
    if (f.flag === 'nophone' && (r.phones || []).length) return false;
    if (f.flag === 'noloc' && (r.lat || r.map_url)) return false;
    if (f.flag === 'noarea' && r.area) return false;
    if (f.flag === 'featured' && !r.featured) return false;
    if (f.flag === 'verified' && !r.verified) return false;
    if (f.flag === 'odd' && !oddPhone(r)) return false;
    if (f.flag === 'latin' && !isLatinName(r)) return false;
    if (f.flag === 'review' && !reviewIssues(r).length) return false;
    if (['catmis', 'areamis', 'areasug', 'tempname'].includes(f.flag) && !reviewIssues(r).includes(f.flag)) return false;
    return true;
  });
}

function viewListings(el) {
  $('#bar-actions').innerHTML = `<button class="btn btn-gold" type="button" id="new-listing">${I('plus', 'sm')}نشاط جديد</button>`;
  $('#new-listing').onclick = () => editListing(null);
  const f = A.f;
  el.innerHTML = `<div class="toolbar filters">
      <input class="input grow" id="f-q" type="search" placeholder="ابحث بالاسم أو الهاتف أو العنوان أو #رقم البطاقة…" value="${esc(f.q)}">
      <select class="input" id="f-status"><option value="all">كل الحالات</option><option value="live"${f.status === 'live' ? ' selected' : ''}>المنشور والمرشحون</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${f.status === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
      <select class="input" id="f-cat"><option value="">كل التصنيفات</option>${A.cats.map((c) => `<option value="${c.id}"${String(f.cat) === String(c.id) ? ' selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('')}</select>
      <select class="input" id="f-area"><option value="">كل الأحياء</option><option value="__none"${f.area === '__none' ? ' selected' : ''}>بلا حي</option>${A.areas.map((a) => `<option${f.area === a.name ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
      <select class="input" id="f-flag"><option value="">كل البيانات</option>
        <option value="nophone"${f.flag === 'nophone' ? ' selected' : ''}>بلا رقم</option><option value="noloc"${f.flag === 'noloc' ? ' selected' : ''}>بلا موقع</option>
        <option value="noarea"${f.flag === 'noarea' ? ' selected' : ''}>بلا حي</option><option value="odd"${f.flag === 'odd' ? ' selected' : ''}>أرقام غير اعتيادية</option><option value="latin"${f.flag === 'latin' ? ' selected' : ''}>اسم لاتيني فقط</option><option value="review"${f.flag === 'review' ? ' selected' : ''}>كل ما يحتاج مراجعة</option>${REVIEW_FLAGS.slice(0, 5).map(([k, l]) => `<option value="${k}"${f.flag === k ? ' selected' : ''}>${l}</option>`).join('')}
        <option value="featured"${f.flag === 'featured' ? ' selected' : ''}>مميّز</option><option value="verified"${f.flag === 'verified' ? ' selected' : ''}>موثّق</option></select>
      <select class="input" id="f-sort"><option value="new">الأحدث</option><option value="updated"${f.sort === 'updated' ? ' selected' : ''}>آخر تعديل</option><option value="name"${f.sort === 'name' ? ' selected' : ''}>أبجدياً</option></select>
    </div>
    <div id="bulk"></div><div id="rows"></div>`;
  const draw = () => {
    const rows = filtered();
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    A.page = Math.min(A.page, pages - 1);
    const slice = rows.slice(A.page * PAGE, A.page * PAGE + PAGE);
    const others = !rows.length && A.f.status !== 'all' ? filtered({ ...A.f, status: 'all' }).length : 0;
    $('#rows').innerHTML = `<p class="muted" style="margin:0 0 10px;font-size:14px">${fmtNum(rows.length)} نتيجة <button class="btn btn-ghost" style="min-height:30px;padding:0 8px" id="sel-all">تحديد الكل في الصفحة</button></p>
      <div class="rows">${slice.map((r) => listingRow(r)).join('') || `<div class="empty"><p>لا نتائج.</p>${others ? `<button class="btn btn-soft" type="button" id="f-others">${fmtNum(others)} في الحالات الأخرى (قيد المراجعة، مخفي…)</button>` : ''}</div>`}</div>
      ${pages > 1 ? `<div class="pager"><button class="btn btn-soft" id="pg-prev" ${A.page === 0 ? 'disabled' : ''}>السابق</button><span>${fmtNum(A.page + 1)} / ${fmtNum(pages)}</span><button class="btn btn-soft" id="pg-next" ${A.page >= pages - 1 ? 'disabled' : ''}>التالي</button></div>` : ''}`;
    $('#sel-all').onclick = () => { slice.forEach((r) => A.selected.add(r.id)); draw(); };
    if (others) $('#f-others').onclick = () => { $('#f-status').value = 'all'; onF(); };
    if ($('#pg-prev')) { $('#pg-prev').onclick = () => { A.page--; draw(); window.scrollTo(0, 0); }; $('#pg-next').onclick = () => { A.page++; draw(); window.scrollTo(0, 0); }; }
    drawBulk();
  };
  const box = $('#bulk');
  const drawBulk = () => {
    const n = A.selected.size;
    $('#bulk').innerHTML = n ? `<div class="bulk"><b>${fmtNum(n)} محدد</b>
      <select class="input" id="b-cat"><option value="">نقل إلى تصنيف…</option>${A.cats.map((c) => `<option value="${c.id}">${esc(c.icon)} ${esc(c.name)}</option>`).join('')}</select>
      <select class="input" id="b-area"><option value="">تعيين الحي…</option>${A.areas.map((a) => `<option>${esc(a.name)}</option>`).join('')}</select>
      <select class="input" id="b-status"><option value="">تغيير الحالة…</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <button class="btn btn-danger" id="b-del">${I('trash', 'sm')}حذف</button>
      <button class="btn btn-ghost" id="b-clear" style="color:inherit">إلغاء التحديد</button></div>` : '';
    if (!n) return;
    const ids = [...A.selected];
    // تأكيد قبل التنفيذ (لمسة خاطئة في القائمة كانت تغيّر كل المحدّد)، وعلى دفعات فلا يطول الرابط
    const bulkPatch = async (sel, body, what, msg) => {
      if (!sel.value) return;
      if (body.status === 'approved' && ids.some((id) => !(A.byId.get(id) || {}).category_id)) { sel.value = ''; toast('بين المحدّد بطاقات بلا تصنيف: انقلها إلى تصنيف أولاً ثم انشرها', true); return; }
      if (!(await confirmBox(`${what} «<b>${esc(sel.selectedOptions[0].textContent)}</b>» لـ${fmtNum(ids.length)} نشاطاً؟`, { ok: 'تنفيذ' }))) { sel.value = ''; return; }
      try {
        for (const part of chunk(ids, 150)) {
          upsertMany(await rest(`listings?id=in.(${part.join(',')})`, { method: 'PATCH', body, headers: rep }));
          part.forEach((id) => A.selected.delete(id));
        }
        toast(msg);
      } catch (err) { toast(errMsg(err), true); }
      refreshStats();
      if (box.isConnected) draw();
    };
    $('#b-cat').onchange = (e) => bulkPatch(e.target, { category_id: Number(e.target.value) }, 'نقل إلى تصنيف', 'تم نقل التصنيف');
    $('#b-area').onchange = (e) => bulkPatch(e.target, { area: e.target.value }, 'تعيين الحي', 'تم تعيين الحي');
    $('#b-status').onchange = (e) => bulkPatch(e.target, { status: e.target.value }, 'تغيير الحالة إلى', 'تم تغيير الحالة');
    $('#b-clear').onclick = () => { A.selected.clear(); draw(); };
    $('#b-del').onclick = async () => {
      if (!(await confirmBox(`حذف ${fmtNum(ids.length)} نشاطاً نهائياً؟ لا يمكن التراجع (يمكنك بدلاً من ذلك إخفاؤها).`, { ok: 'حذف نهائي', danger: true }))) return;
      try {
        for (const part of chunk(ids, 150)) {
          await rest(`listings?id=in.(${part.join(',')})`, { method: 'DELETE' });
          removeMany(part);
          part.forEach((id) => A.selected.delete(id));
        }
        toast('تم الحذف');
      } catch (err) { toast(errMsg(err), true); }
      refreshStats();
      if (box.isConnected) draw();
    };
  };
  const onF = () => {
    A.f = { q: $('#f-q').value, status: $('#f-status').value, cat: $('#f-cat').value, area: $('#f-area').value, flag: $('#f-flag').value, sort: $('#f-sort').value };
    A.page = 0;
    A.selected.clear(); // لا نُبقي محددات مخفية عن الشاشة فتُحذف أو تُعدَّل دون قصد
    draw();
  };
  $('#f-q').addEventListener('input', debounce(onF, 300));
  ['#f-status', '#f-cat', '#f-area', '#f-flag', '#f-sort'].forEach((s) => $(s).addEventListener('change', onF));
  el.onchange = (e) => {
    const cb = e.target.closest('[data-sel]');
    if (!cb) return;
    const id = Number(cb.dataset.sel);
    if (cb.checked) A.selected.add(id); else A.selected.delete(id);
    cb.closest('.row').classList.toggle('sel', cb.checked);
    drawBulk();
  };
  draw();
}

/** إضافة رقم مباشرة من نتيجة بحث فارغة (زر «إضافة الرقم مباشرة»): مرشح بلا اسم يُكمَل بعدها؛ والرقم الموجود يفتح بطاقته بدل أن يتكرر */
async function quickAddPhone(phone) {
  const dup = A.listings.find((x) => x.status !== 'rejected' && (x.phones || []).includes(phone));
  if (dup) { toast(`الرقم موجود في «${dup.name}» (#${dup.id})`); editListing(dup.id); return; }
  try {
    const [row] = await rest('listings', { method: 'POST', headers: rep, body: { name: `نشاط جديد ${phone}`, category_id: null, phones: [phone], tags: [], status: 'pending', source: 'admin',
      admin_note: `📝 ${dayDam()}: أُضيف الرقم مباشرة من البحث؛ الاسم والتصنيف يُكمَلان.` } });
    upsertLocal(row);
    refreshStats();
    toast(`أُضيف الرقم مرشحاً #${row.id} ✓ أكمل الاسم والتصنيف`);
    editListing(row.id);
  } catch (er) { toast(errMsg(er), true); }
}

async function deleteListing(id) {
  const r = A.byId.get(id);
  if (!r || !(await confirmBox(`حذف «${esc(r.name)}» نهائياً؟ يمكنك بدلاً من ذلك تغيير حالته إلى «مخفي».`, { ok: 'حذف نهائي', danger: true }))) return;
  try {
    await rest(`listings?id=eq.${id}`, { method: 'DELETE' });
    removeMany([id]);
    A.selected.delete(id);
    closeSheet();
    toast('تم الحذف');
    refreshStats();
    reroute();
  } catch (err) { toast(errMsg(err), true); }
}

function editListing(id, preset = {}) {
  const r = id ? A.byId.get(id) : { name: '', category_id: null, phones: [], tags: [], status: 'pending', featured: false, verified: false, no_whatsapp: false, ...preset };
  if (!r) { toast('هذه البطاقة لم تعد موجودة', true); return; }
  const phones = (r.phones && r.phones.length ? r.phones : ['']);
  const [hrs, hrsX = ''] = ((A.settings.hours || {})[id] || '').split(';'); // «09:00-21:00;5» أو «24»
  const [hrsO = '', hrsC = ''] = hrs === '24' ? [] : hrs.split('-');
  const body = `<form class="form" id="edit-form" novalidate>
    ${id ? '' : `<div class="field full" style="margin-bottom:10px"><span>📋 الصق نص الإعلان <em>(يستخرج الاسم والأرقام والعنوان)</em></span><textarea class="input" id="paste-ad" rows="3" placeholder="الصق هنا نص الإعلان من فيسبوك أو واتساب"></textarea><button class="btn btn-soft" type="button" id="paste-go" style="justify-self:start;margin-top:6px">استخراج</button></div>`}
    <div class="form-grid two">
      <label class="field full"><span>الاسم <i>*</i></span><input class="input" name="name" required maxlength="160" value="${esc(r.name)}"></label>
      <label class="field"><span>التصنيف</span><input class="input sel-filter" type="search" autocomplete="off" placeholder="ابحث في التصنيفات…" aria-label="ابحث في التصنيفات" style="margin-bottom:6px"><select class="input" name="category_id"><option value="">بلا تصنيف</option>${A.cats.map((c) => `<option value="${c.id}"${r.category_id === c.id ? ' selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('')}</select></label>
      <label class="field"><span>الحالة</span><select class="input" name="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${(preset.status || r.status) === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <div class="field full"><span>الأرقام <em>(الأول هو الأساسي)</em></span><div class="phones-edit" id="phones">${phones.map((p) => phoneInput(p)).join('')}</div>
        <button class="btn btn-ghost" type="button" id="add-phone" style="justify-self:start">${I('plus', 'sm')}رقم آخر</button></div>
      <label class="field"><span>رقم واتساب مختلف <em>(اختياري)</em></span><input class="input" name="whatsapp" dir="ltr" value="${esc(r.whatsapp || '')}" placeholder="تلقائياً: أول رقم جوال"></label>
      <label class="field"><span>الحي</span><input class="input sel-filter" type="search" autocomplete="off" placeholder="ابحث في الأحياء…" aria-label="ابحث في الأحياء" style="margin-bottom:6px"><select class="input" name="area"><option value="">—</option>${r.area && !A.areas.some((a) => a.name === r.area) ? `<option selected>${esc(r.area)}</option>` : ''}${A.areas.map((a) => `<option${r.area === a.name ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <label class="field full"><span>العنوان</span><input class="input" name="address" maxlength="400" value="${esc(r.address || '')}"></label>
      <div class="field full"><span>رابط الخريطة</span><div style="display:flex;gap:8px"><input class="input" name="map_url" dir="ltr" maxlength="1200" value="${esc(r.map_url || '')}" style="flex:1"><button class="btn btn-soft" type="button" id="parse-map">استخراج الإحداثيات</button></div></div>
      <label class="field full"><span>الإحداثيات (الصق هنا: 35.142378,36.776854)</span><input class="input" name="coords" dir="ltr" inputmode="text" autocomplete="off" placeholder="35.142378,36.776854" value="${r.lat != null && r.lng != null ? `${r.lat},${r.lng}` : ''}"></label>
      <button class="btn btn-gold full" type="button" id="pin-map">${I('pin', 'sm')}صحّح الدبوس على الخريطة</button>
      <input type="hidden" name="lat" value="${r.lat ?? ''}"><input type="hidden" name="lng" value="${r.lng ?? ''}">
      <label class="field full"><span>الموقع الإلكتروني أو إنستغرام</span><input class="input" name="website" dir="ltr" maxlength="300" value="${esc((r.website || '').split(/\s+/)[0])}"></label>
      <label class="field full"><span>رابط ثانٍ <em>(فيسبوك…)</em></span><input class="input" name="website2" dir="ltr" maxlength="300" value="${esc((r.website || '').split(/\s+/)[1] || '')}"></label>
      <label class="field"><span>وسوم <em>(مفصولة بفاصلة: تخصص، خدمات…)</em></span><input class="input" name="tags" value="${esc((r.tags || []).join('، '))}"></label>
      <label class="field full"><span>نبذة تظهر للزوار</span><textarea class="input" name="description" maxlength="600">${esc(r.description || '')}</textarea></label>
      <label class="field full"><span>ملاحظة إدارية <em>(لا تظهر للزوار)</em></span><textarea class="input" name="admin_note" style="min-height:64px">${esc(r.admin_note || '')}</textarea></label>
      <div class="field full"><span>🕘 ساعات العمل <em>(تظهر «مفتوح الآن» للزوار)</em></span>
        <div class="form-grid two">
          <label class="field"><span>يفتح</span><input class="input" type="time" name="hrs_o" value="${esc(hrsO)}"></label>
          <label class="field"><span>يغلق</span><input class="input" type="time" name="hrs_c" value="${esc(hrsC)}"></label>
          <label class="field"><span>يوم العطلة</span><select class="input" name="hrs_x">${[['', 'لا عطلة'], ['5', 'الجمعة'], ['0', 'الأحد'], ['6', 'السبت'], ['1', 'الاثنين'], ['2', 'الثلاثاء'], ['3', 'الأربعاء'], ['4', 'الخميس']].map(([v, t]) => `<option value="${v}"${hrsX === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
          <label class="check" style="align-self:end"><input type="checkbox" name="hrs_24" ${hrs === '24' ? 'checked' : ''}><span>24 ساعة</span></label>
        </div></div>
      <div class="toggles full">
        <label><input type="checkbox" name="featured" ${r.featured ? 'checked' : ''}>${I('star', 'sm')}مميّز</label>
        <label><input type="checkbox" name="verified" ${r.verified ? 'checked' : ''}>${I('verified', 'sm')}موثّق</label>
        <label><input type="checkbox" name="no_whatsapp" ${r.no_whatsapp ? 'checked' : ''}>لا يملك واتساب</label>
      </div>
      ${r.submitter_name || r.submitter_phone ? `<div class="warnbox full">${I('user', 'sm')}أرسله: ${esc(r.submitter_name || '')} <bdi dir="ltr">${esc(r.submitter_phone || '')}</bdi> · ${r.source === 'public' ? 'من الزوار' : esc(r.source)}</div>` : ''}
    </div>
    <div class="form-error" hidden></div>
    ${id ? `<details><summary class="muted" style="cursor:pointer">سجل التعديلات على هذا النشاط</summary><ul class="audit mt" id="audit"><li class="muted">جارٍ التحميل…</li></ul></details>` : ''}
    <div class="form-foot">
      <button class="btn btn-primary" type="submit">${I('check', 'sm')}حفظ</button>
      ${id ? `<a class="btn btn-soft" href="/?l=${id}" target="_blank">${I('eye', 'sm')}عرض</a><button class="btn btn-soft" type="button" id="merge-btn">${I('merge', 'sm')}دمج</button><button class="btn btn-soft" type="button" id="num-btn">${I('list', 'sm')}رقم البطاقة #${id}</button>${(r.phones || []).length ? `<button class="btn btn-soft" type="button" id="excl-btn">${I('x', 'sm')}استبعاد رقم نهائياً</button>` : ''}<button class="btn btn-danger" type="button" id="del-btn" aria-label="حذف">${I('trash', 'sm')}</button>` : ''}
    </div>
  </form>`;
  const sh = openSheet(id ? `تعديل: ${esc(r.name)}` : 'نشاط جديد', body);
  const form = sh.querySelector('#edit-form');
  const pasteGo = sh.querySelector('#paste-go');
  if (pasteGo) pasteGo.onclick = async () => {
    try {
      const { kit, near } = await adTools();
      const ad = kit.parse(sh.querySelector('#paste-ad').value); const p = kit.plan(ad, near, { excluded: A.exSet }); const b = p.body && p.action === 'new' ? p.body : { ...ad, area: p.loc && p.loc.area };
      for (const k of ['name', 'address', 'area', 'category_id', 'website', 'map_url']) if (form.elements[k] && !form.elements[k].value && b[k]) form.elements[k].value = b[k];
      const own = p.loc && p.loc.spot && !p.loc.spot.approx ? p.loc.spot : null;
      if (own && !form.elements.lat.value) { form.elements.lat.value = own.lat; form.elements.lng.value = own.lng; form.elements.coords.value = `${own.lat},${own.lng}`; }
      if (ad.phones.length) sh.querySelector('#phones').innerHTML = ad.phones.map((x) => phoneInput(x)).join('');
      toast(ad.phones.length ? `استُخرج ${fmtNum(ad.phones.length)} رقم ✓ راجع الاسم والعنوان` : 'لم أجد رقماً في النص', !ad.phones.length);
    } catch (err) { toast(errMsg(err), true); }
  };
  sh.querySelector('#add-phone').onclick = () => sh.querySelector('#phones').insertAdjacentHTML('beforeend', phoneInput(''));
  sh.querySelector('#phones').onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) b.closest('.ph').remove(); };
  { // الإحداثيات حقل واحد «lat,lng»؛ اللصق في أي من الخانتين يحدّث الآخر والموقع فوراً
    const fe = form.elements, pair = (t) => { const m = String(t || '').match(/(-?\d{1,3}\.\d{3,})[\s,،]+(-?\d{1,3}\.\d{3,})/); return m ? [m[1], m[2]] : null; };
    const setLL = (la, ln) => { fe.lat.value = la; fe.lng.value = ln; };
    fe.coords.addEventListener('input', () => {
      const c = pair(fe.coords.value);
      if (c) { setLL(c[0], c[1]); fe.map_url.value = coordsUrl(c[0], c[1]); }   // الرابط يتبع الدبوس دائماً: كان رابط «?q=» القديم يبقى فيفتح الموقع السابق
      else if (!fe.coords.value.trim()) setLL('', '');
    });
    // اللصق يستبدل القديم دائماً: كان الجديد يلتصق بآخره فيُحفظ القديم
    fe.coords.addEventListener('paste', (e) => {
      const c = pair((e.clipboardData || {}).getData?.('text'));
      if (!c) return;
      e.preventDefault();
      fe.coords.value = `${c[0]},${c[1]}`;
      fe.coords.dispatchEvent(new Event('input'));
    });
    fe.coords.addEventListener('focus', () => setTimeout(() => fe.coords.select(), 0));
    fe.map_url.addEventListener('input', () => {
      const c = plainCoords(fe.map_url.value); if (!c) return;
      setLL(c[0], c[1]); fe.coords.value = `${c[0]},${c[1]}`;
    });
  }
  sh.querySelector('#parse-map').onclick = () => {
    const fe = form.elements;
    const src = fe.map_url.value || fe.address.value;
    const m = parseMap(src);
    if (m.lat === null) { toast('لم أجد إحداثيات في الرابط. الروابط المختصرة (goo.gl) لا تحتوي إحداثيات؛ افتحها وانسخ الرابط الكامل.', true); return; }
    fe.lat.value = m.lat.toFixed(6);
    fe.lng.value = m.lng.toFixed(6);
    fe.coords.value = `${fe.lat.value},${fe.lng.value}`;
    if (plainCoords(src)) fe.map_url.value = coordsUrl(fe.lat.value, fe.lng.value);
    if (!fe.name.value && m.name) fe.name.value = m.name;
    toast('تم استخراج الإحداثيات ✓');
  };
  if (id) {
    rest(`audit_log?listing_id=eq.${id}&order=created_at.desc&limit=30`).then((logs) => {
      const box = sh.querySelector('#audit');
      if (box) box.innerHTML = logs.length ? logs.map(auditItem).join('') : '<li class="muted">لا توجد تعديلات مسجلة.</li>';
    }).catch((e) => { const box = sh.querySelector('#audit'); if (box) box.innerHTML = `<li class="muted">تعذّر تحميل السجل: ${esc(errMsg(e))}</li>`; });
    const exb = sh.querySelector('#excl-btn');
    if (exb) exb.onclick = () => excludeListing(r, () => { closeSheet(); reroute(); });
    sh.querySelector('#del-btn').onclick = () => deleteListing(id);
    sh.querySelector('#num-btn').onclick = async () => { if (await mayClose()) renumberDialog(id); };
    sh.querySelector('#merge-btn').onclick = async () => {
      if (!(await mayClose())) return; // الدمج يفتح نافذة أخرى فتضيع التعديلات غير المحفوظة
      mergeDialog(id);
    };
  }
  // ما كُتب ولم يُحفظ لا يضيع بلمسة على الخلفية أو بزر الرجوع
  const snap = () => JSON.stringify([[...new FormData(form)], $$('.ph input', form).map((i) => i.value)]);
  let initial = snap();
  sheet.guard = () => snap() !== initial;
  // ما في النافذة الآن (لـresume.js): خانات النموذج بترتيبها، والأرقام
  const cells = () => [...form.elements].filter((x) => x.name);
  sheet.draft = () => ({ id: id || 0, on: snap() !== initial, ph: [...form.querySelectorAll('#phones input')].map((x) => x.value), v: cells().map((x) => [x.name, x.type === 'checkbox' ? x.checked : x.value]) });
  sheet.fill = (d) => {
    if (!d.on) return;   // لم يُكتب شيء: بيانات البطاقة الحالية أحدث
    sh.querySelector('#phones').innerHTML = (d.ph.length ? d.ph : ['']).map((x) => phoneInput(x)).join('');
    cells().forEach((x, i) => { const c = d.v[i]; if (!c || c[0] !== x.name) return; if (x.type === 'checkbox') x.checked = c[1]; else x.value = c[1]; });
  };
  let openedAt = r.updated_at;
  sh.querySelector('#pin-map').onclick = async (ev) => {
    const b = ev.currentTarget, fe = form.elements;
    b.disabled = true;
    try {
      const { pickPin } = await import('./pinmap.js?v=2');
      const has = fe.lat.value !== '' && fe.lng.value !== '';
      const others = A.listings.filter((x) => x.id !== id && x.lat != null && x.status !== 'rejected' && x.status !== 'hidden');
      const sameArea = others.filter((x) => fe.area.value && x.area === fe.area.value);
      const mid = (k) => sameArea.map((x) => x[k]).sort((a, z) => a - z)[sameArea.length >> 1];
      const start = has ? [+fe.lat.value, +fe.lng.value] : sameArea.length ? [mid('lat'), mid('lng')] : [35.1318, 36.7578];
      const dist = (x) => Math.hypot(x.lat - start[0], (x.lng - start[1]) * 0.82);
      const near = others.map((x) => [dist(x), x]).filter(([d]) => d < 0.003).sort((a, z) => a[0] - z[0]).slice(0, 40).map(([, x]) => x);
      await pickPin({
        start, has, near, title: fe.name.value, pinned: fe.tags.value.includes('مثبت'), saveLabel: id ? 'احفظ الدبوس هنا' : 'اختر هذا المكان',
        onSave: async (la, ln, pin) => {
          const fix = (tags) => [...new Set([...tags.filter((t) => t !== APPROX_TAG), ...(pin ? ['مثبت'] : [])])];
          const clean = snap() === initial;
          let row = null;
          if (id) {
            const [now] = await rest(`listings?id=eq.${id}&select=*`, { signal: AbortSignal.timeout(30000) });
            if (!now) throw new Error('البطاقة لم تعد موجودة');
            const note = `📍 ${dayDam()} دبوس مجيد من البطاقة: ${la},${ln}${now.lat != null ? ` (كان: ${now.lat},${now.lng})` : ''}`;
            const tags = fix(now.tags || []);
            [row] = await rest(`listings?id=eq.${id}`, { method: 'PATCH', headers: rep, signal: AbortSignal.timeout(30000),
              body: { lat: la, lng: ln, map_url: coordsUrl(la, ln), tags, admin_note: [now.admin_note, note].filter(Boolean).join('\n') } });
            if (!row) throw new Error('لم تُحفظ');
            upsertLocal(row);
            // ما تغيّر في البطاقة قبل الدبوس (من جهاز آخر) يبقى له تنبيه «تغيّرت» عند «حفظ»
            if (now.updated_at === openedAt) openedAt = row.updated_at;
            fe.tags.value = fix(fe.tags.value.split(/[،,]/).map((t) => t.trim()).filter(Boolean)).join('، ');
            fe.admin_note.value = [fe.admin_note.value.trim(), note].filter(Boolean).join('\n');
          } else {
            fe.tags.value = fix(fe.tags.value.split(/[،,]/).map((t) => t.trim()).filter(Boolean)).join('، ');
          }
          fe.lat.value = la; fe.lng.value = ln; fe.coords.value = `${la},${ln}`; fe.map_url.value = coordsUrl(la, ln);
          if (id && clean) initial = snap();
          if (id) { toast('حُفظ الدبوس ✓'); reroute(); }
        },
      });
    } catch (err) { toast(errMsg(err), true); }
    b.disabled = false;
  };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const err = form.querySelector('.form-error');
    const num = (v) => (v === '' || v === null || Number.isNaN(Number(v)) ? null : Number(v));
    const body = {
      name: fd.get('name').trim().replace(/\s+/g, ' '),
      category_id: Number(fd.get('category_id')) || null,
      status: fd.get('status'),
      phones: [...new Set($$('.ph input', form).map((i) => normalizePhone(i.value)).filter(Boolean))],
      whatsapp: normalizePhone(fd.get('whatsapp')) || null,
      area: fd.get('area') || null,
      address: fd.get('address').trim() || null,
      map_url: webUrl(fd.get('map_url')) || null,
      lat: num(fd.get('lat')),
      lng: num(fd.get('lng')),
      website: siteUrls(`${fd.get('website')} ${fd.get('website2')}`).join(' ') || null,
      tags: fd.get('tags').split(/[،,]/).map((t) => t.trim()).filter(Boolean),
      description: fd.get('description').trim() || null,
      admin_note: fd.get('admin_note').trim() || null,
      featured: fd.has('featured'),
      verified: fd.has('verified'),
      no_whatsapp: fd.has('no_whatsapp'),
    };
    const pc = plainCoords(fd.get('map_url'));   // إحداثيات مكتوبة في خانة الرابط: تُحفظ كموقع ورابط خرائط
    if (pc) { body.lat = pc[0]; body.lng = pc[1]; body.map_url = coordsUrl(pc[0], pc[1]); }
    // تغيّر الدبوس وبقي الرابط كما فُتحت البطاقة (مسودة مستعادة أو لصق إعلان): الرابط يتبع الدبوس
    if (body.lat !== null && body.lng !== null && (body.lat !== r.lat || body.lng !== r.lng) && body.map_url && body.map_url === safeUrl(r.map_url)) body.map_url = coordsUrl(body.lat, body.lng);
    const stop = (t) => { err.textContent = t; err.hidden = false; err.scrollIntoView({ block: 'center' }); };
    if (body.name.length < 2) return stop('الاسم مطلوب.');
    if (body.status === 'approved' && !body.category_id) return stop('اختر تصنيف البطاقة قبل نشرها: بلا تصنيف لا تظهر في أي قسم.');
    // حقل مكتوب لم يُفهم كان يُحفظ فارغاً أو بالقيمة القديمة دون علمك
    const ctext = fd.get('coords').trim();
    if (!pc && ctext && !/(-?\d{1,3}\.\d{3,})[\s,،]+(-?\d{1,3}\.\d{3,})/.test(ctext)) return stop('الإحداثيات غير مفهومة. اكتبها هكذا: 35.142378,36.776854 أو أفرغ الحقل.');
    if (!pc && fd.get('map_url').trim() && !body.map_url) return stop('رابط الخريطة غير صالح.');
    const links = `${fd.get('website')} ${fd.get('website2')}`.split(/\s+/).filter(Boolean);
    if (links.length > 2 || links.some((u) => !webUrl(u)) || (body.website || '').length > 300) return stop('رابط الموقع الإلكتروني غير صالح (رابطان على الأكثر).');
    if (!fd.get('hrs_24') && !!fd.get('hrs_o') !== !!fd.get('hrs_c')) return stop('أدخل ساعة الفتح والإغلاق معاً أو اتركهما فارغين.');
    // تنبيه عند كل إضافة: رقم حماة القديم 033 يتحوّل تلقائياً إلى 013
    const conv033 = $$('.ph input', form).filter((i) => /^(00963|963|0)?33\d{7}$/.test(toLatinDigits(i.value).replace(/\D/g, '')));
    if (conv033.length) toast(`حُوّل رقم حماة القديم 033 إلى 013 (${conv033.length})`);
    if ((body.lat === null) !== (body.lng === null)) { err.textContent = 'أدخل خط العرض والطول معاً أو اتركهما فارغين.'; err.hidden = false; return; }
    const odd = oddOk(body.admin_note) ? [] : body.phones.filter((p) => !/^0\d{9}$/.test(p));
    if (odd.length && !form.dataset.oddOk) {
      err.innerHTML = `تنبيه: رقم غير اعتيادي (<bdi dir="ltr">${esc(odd.join('، '))}</bdi>): الجوال 09 + 8 أرقام والأرضي 013 + 7 أرقام. صحّحه، أو اضغط «حفظ» مرة أخرى للمتابعة كما هو.`;
      err.hidden = false;
      form.dataset.oddOk = '1';
      return;
    }
    const dup = A.listings.find((x) => x.id !== id && x.status !== 'rejected' && (x.phones || []).some((p) => body.phones.includes(p)));
    if (dup && !form.dataset.dupOk) {
      err.innerHTML = `تنبيه: الرقم مستخدم في «${esc(dup.name)}» (#${dup.id}). اضغط «حفظ» مرة أخرى للمتابعة، أو استخدم «دمج».`;
      err.hidden = false;
      form.dataset.dupOk = '1';
      return;
    }
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      if (id && !form.dataset.staleOk) {
        const [now] = await rest(`listings?id=eq.${id}&select=*`);
        if (now && now.updated_at !== openedAt) {
          upsertLocal(now);
          form.dataset.staleOk = '1';
          err.innerHTML = 'تنبيه: تغيّرت هذه البطاقة بعد أن فتحتها. أغلق النافذة وافتحها من جديد لترى الأحدث، أو اضغط «حفظ» مرة أخرى لتكتب فوقه.';
          err.hidden = false; btn.disabled = false;
          return;
        }
      }
      const [row] = id
        ? await rest(`listings?id=eq.${id}`, { method: 'PATCH', body, headers: rep, signal: AbortSignal.timeout(45000) })
        : await rest('listings', { method: 'POST', body: { ...body, source: 'admin' }, headers: rep });
      if (!row) throw new Error('لم تُحفظ: البطاقة لم تعد موجودة (ربما حُذفت)');
      upsertLocal(row);
      let hoursErr = '';
      {
        // ساعات العمل في إعداد عام settings.hours (بلا عمود جديد)
        const rg = fd.get('hrs_24') ? '24' : (fd.get('hrs_o') && fd.get('hrs_c') ? `${fd.get('hrs_o')}-${fd.get('hrs_c')}` : '');
        const val = rg ? `${rg}${fd.get('hrs_x') ? `;${fd.get('hrs_x')}` : ''}` : '';
        const cur = (A.settings.hours || {})[row.id] || '';
        // تعذُّرها لا يُعدّ فشلاً للحفظ: البطاقة حُفظت، وإعادة «حفظ» لبطاقة جديدة كانت تنشئ نسخة ثانية
        if (val !== cur) try {
          const [hs] = await rest('settings?key=eq.hours&select=value'); // الأحدث من القاعدة: كي لا يُمحى دوام أُضيف من جهاز آخر
          const hours = { ...((hs && hs.value) || {}) };
          if (val) hours[row.id] = val; else delete hours[row.id];
          await rest('settings?on_conflict=key', { method: 'POST', body: { key: 'hours', value: hours, is_public: true }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
          setLocal('hours', hours);
        } catch (e2) { hoursErr = errMsg(e2); }
      }
      closeSheet();
      toast(hoursErr ? `حُفظت البطاقة، وتعذّر حفظ ساعات العمل: ${hoursErr}` : 'تم الحفظ ✓', !!hoursErr);
      refreshStats();
      reroute();
    } catch (er) {
      btn.disabled = false;
      err.textContent = errMsg(er);
      err.hidden = false;
    }
  });
}

function phoneInput(p) {
  return `<div class="ph"><input class="input" dir="ltr" inputmode="tel" value="${esc(p)}" placeholder="09xxxxxxxx"><button class="icon-btn" type="button" data-rm aria-label="إزالة">${I('x', 'sm')}</button></div>`;
}

function auditVal(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (Array.isArray(v)) return v.join('، ') || '—';
  if (typeof v === 'boolean') return v ? 'نعم' : 'لا';
  return String(v);
}
function auditItem(l) {
  const who = l.user_id ? 'أنت' : 'النظام'; // الإدارة لمستخدم واحد
  const act = { create: 'أضاف', update: 'عدّل', delete: 'حذف', import: 'استورد' }[l.action] || l.action;
  let chg = '';
  if (l.action === 'update' && l.changes) {
    chg = Object.entries(l.changes).filter(([, v]) => Array.isArray(v)).map(([k, [a, b]]) => {
      if (k === 'id') return `رقم البطاقة: <del>#${esc(a)}</del> ← <ins>#${esc(b)}</ins>`;
      const lab = FIELD_LABEL[k] || k;
      if (k === 'category_id') return `${lab}: <del>${esc(catName(a))}</del> ← <ins>${esc(catName(b))}</ins>`;
      if (k === 'status') return `${lab}: <del>${STATUS[a] || a}</del> ← <ins>${STATUS[b] || b}</ins>`;
      return `${lab}: <del>${esc(auditVal(a))}</del> ← <ins>${esc(auditVal(b))}</ins>`;
    }).join('<br>');
  } else if (l.action === 'import' && l.changes) {
    chg = `${fmtNum(l.changes.count || 0)} نشاط`;
  }
  return `<li><div><b>${esc(who)}</b> ${act} ${l.listing_id ? `<a href="#" data-edit="${l.listing_id}" style="color:var(--brand);font-weight:700">${esc(l.listing_name || '#' + l.listing_id)}</a>` : esc(l.listing_name || '')}</div><div class="when">${fmtDate(l.created_at)}</div>${chg ? `<div class="chg">${chg}</div>` : ''}</li>`;
}

/** يدمج drop في keep (الأرقام والمعلومات الناقصة)، ينقل بلاغاته إلى keep ثم يُخفيه */
async function mergeRows(keep, drop) {
  [keep, drop] = await freshRows(keep.id, drop.id);
  const body = {
    phones: [...new Set([...(keep.phones || []), ...(drop.phones || [])])],
    area: keep.area || drop.area,
    address: keep.address || drop.address,
    whatsapp: keep.whatsapp || drop.whatsapp || null,
    website: keep.website || drop.website,
    description: keep.description || drop.description,
    category_id: keep.category_id || drop.category_id,
    ...mergeLoc(keep, drop),
    admin_note: mergeNote(keep, [drop]),
  };
  // الاسم الآخر يبقى قابلاً للبحث في وسوم الباقية
  if (drop.name && normalize(drop.name) !== normalize(keep.name) && !TEMP_NAME.test(drop.name) && !/^نشاط جديد/.test(drop.name)) body.tags = [...new Set([...body.tags, drop.name])];
  const row = await patchCard(keep.id, body);
  await rest(`reports?listing_id=eq.${drop.id}`, { method: 'PATCH', body: { listing_id: keep.id } });
  A.reports = A.reports.map((x) => (x.listing_id === drop.id ? { ...x, listing_id: keep.id } : x));
  await patchCard(drop.id, dropPatch(drop, keep.id));
  return row;
}

/** أفضل بطاقة تُبقى من مجموعة مكررة: المنشورة أولاً، ثم الأكمل بيانات، ثم الأقدم */
function pickKeeper(rs) {
  const score = (r) => (r.status === 'approved' ? 1000 : 0) + (r.phones || []).length * 10 + (r.lat ? 5 : 0) + (r.address ? 3 : 0) + (r.area ? 2 : 0) + (r.website ? 1 : 0) + (r.description ? 1 : 0) - r.id / 1e9;
  return rs.reduce((a, b) => (score(b) > score(a) ? b : a));
}

/** دمج مجموعة مكررة كاملة بتأكيد واحد (يُنبَّه إن اختلفت عناوينها: قد تكون فروعاً مستقلة) */
async function mergeGroup(ids, after) {
  const rs = ids.map((id) => A.byId.get(id)).filter(Boolean);
  if (rs.length < 2) return;
  const keep = pickKeeper(rs);
  const drops = rs.filter((r) => r.id !== keep.id);
  const addrs = new Set(rs.map((r) => (r.address || '').trim()).filter(Boolean));
  const msg = `دمج ${fmtNum(drops.length)} ${drops.length === 1 ? 'بطاقة' : 'بطاقات'} في «<b>${esc(keep.name)}</b>» (#${keep.id})، وتُنقل أرقامها ومعلوماتها الناقصة ثم تُخفى:<br>${drops.map((d) => `• ${esc(d.name)} <small>#${d.id}${d.address ? ' · ' + esc(d.address) : ''}</small>`).join('<br>')}${addrs.size > 1 ? '<br><b style="color:var(--danger)">تنبيه: عناوينها مختلفة، فقد تكون فروعاً مستقلة. إن كانت كذلك فلا تدمجها.</b>' : ''}`;
  if (!(await confirmBox(msg, { ok: 'دمج المجموعة', danger: addrs.size > 1 }))) return;
  try {
    for (const d of drops) {
      const cur = A.byId.get(d.id);
      const k = A.byId.get(keep.id);
      if (cur && k) await mergeRows(k, cur);
    }
    toast(`تم دمج ${fmtNum(drops.length)} ✓`);
    refreshStats();
    if (after) after();
  } catch (err) { toast(`لم يكتمل الدمج: ${errMsg(err)}`, true); if (after) after(); }
}

function mergeDialog(keepId) {
  const keep = A.byId.get(keepId);
  if (!keep) return;
  const sh = openSheet('دمج نشاط مكرر', `<p style="margin-top:0">سيُحتفظ بـ «<b>${esc(keep.name)}</b>» وتُنقل إليه الأرقام والمعلومات الناقصة من النشاط المكرر، ثم يُخفى المكرر.</p>
    <input class="input" id="m-q" placeholder="ابحث عن النشاط المكرر…" autocomplete="off"><div class="pick-list" id="m-list"></div>`);
  const draw = () => {
    const q = sh.querySelector('#m-q').value.trim();
    const cur = A.byId.get(keepId) || keep;
    const sameP = A.listings.filter((x) => x.id !== keepId && (x.phones || []).some((p) => (cur.phones || []).includes(p)));
    const res = q ? searchRows(q).filter((x) => x.id !== keepId).slice(0, 10) : sameP;
    sh.querySelector('#m-list').innerHTML = res.map((x) => `<button type="button" data-m="${x.id}">${esc(x.name)} <small>#${x.id} · ${esc(catName(x.category_id))} · ${(x.phones || []).join(' / ')}</small></button>`).join('') || '<p class="muted">اكتب للبحث.</p>';
  };
  sh.querySelector('#m-q').addEventListener('input', draw);
  draw();
  sh.querySelector('#m-list').onclick = async (e) => {
    const b = e.target.closest('[data-m]');
    if (!b) return;
    let drop = A.byId.get(Number(b.dataset.m));
    let keep = A.byId.get(keepId); // الصف الحالي، لا النسخة الملتقطة عند فتح النافذة
    if (!drop || !keep) { draw(); return; }
    // دمج مرشح/طلب في بطاقة منشورة يُبقي المنشورة دائماً حتى لا تختفي من الدليل
    if (keep.status !== 'approved' && drop.status === 'approved') [keep, drop] = [drop, keep];
    if (!(await confirmBox(`دمج «${esc(drop.name)}» في «${esc(keep.name)}» ثم إخفاؤه؟`, { ok: 'دمج' }))) return;
    try {
      await mergeRows(keep, drop);
      closeSheet();
      toast('تم الدمج ✓');
      refreshStats();
      reroute();
    } catch (err) { toast(errMsg(err), true); }
  };
}

// ─────────────── جودة البيانات ───────────────

/** مجموعات مكررة «مقبولة» (فروع مستقلة): لا تُعرض ثانية. المفتاح معرّفات أعضاء المجموعة مرتّبة، فإن دخلت بطاقة جديدة على المجموعة عادت للظهور.
 *  تُحفظ في settings.dup_ok بـis_public=false فلا تُرسل للزوار (sync لا تحمل إلا العامة)، وتدخل النسخة الكاملة مع الإعدادات. */
const dupKey = (rs) => rs.map((r) => r.id).sort((a, b) => a - b).join(',');
const dupAccepted = () => new Set(Array.isArray(A.settings.dup_ok) ? A.settings.dup_ok : []);
async function saveDupOk(list) {
  await rest('settings?on_conflict=key', { method: 'POST', body: { key: 'dup_ok', value: list, is_public: false }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
  setLocal('dup_ok', list);
  cache.later();
}

// ─────────────── اقتراح الحي من العنوان ───────────────
/** كلمات (بصيغة normalize) قبل اسم الحي تجعله اسم مكان آخر لا الحي («طريق مصياف»، «مجمع شيزر»، «جامع المناخ»…) */
const AREA_NOT_AFTER = new Set(['طريق', 'اوتوستراد', 'مجمع', 'جامع', 'مسجد', 'مطعم', 'موسسه', 'مدرسه', 'مشفي', 'فندق', 'كراج', 'كراجات', 'لجنه', 'اعمار', 'جوار', 'تدقيق', 'حرش', 'صيدليه', 'مخبز', 'فرن', 'كليه', 'مصايف', 'باتجاه', 'عام', 'ضاحيه']);
let areaKeysCache = null;
function areaKeys() {
  const sig = (A.areas || []).map((a) => a.name).join('|');
  if (areaKeysCache && areaKeysCache.sig === sig) return areaKeysCache.keys;
  const keys = [];
  for (const a of A.areas || []) {
    const k = normalize(a.name || '');
    if (k.length >= 3) keys.push([a.name, k]);
    // «شارع صلاح الدين» يُذكر «صلاح الدين» وحده (لا حي بهذا الاسم: قاعدة مجيد)
    const st = k.replace(/^(شارع|حي) /, '');
    if (st !== k && st.length >= 5) keys.push([a.name, st]);
    // «حي شيخ عنبر» بلا «ال» = «الشيخ عنبر»
    if (k.startsWith('ال') && k.includes(' ')) keys.push([a.name, `حي ${k.slice(2)}`], [a.name, `بحي ${k.slice(2)}`]);
  }
  const dahia = (A.areas || []).find((a) => normalize(a.name) === normalize('ضاحية أبي الفداء'));
  if (dahia) keys.push([dahia.name, normalize('الضاحية')]); // «الضاحية» وحدها = ضاحية أبي الفداء (قاعدة مجيد 23/11)
  areaKeysCache = { sig, keys };
  return keys;
}
/** الحي المذكور أولاً في العنوان (الأطول عند التساوي)، أو null */
function guessArea(addr) {
  if (!addr) return null;
  const words = normalize(addr).split(' ').filter(Boolean);
  const n = ` ${words.join(' ')} `;
  let best = null;
  for (const [name, k] of areaKeys()) {
    let at = n.indexOf(` ${k} `);
    while (at >= 0) {
      const prev = n.slice(0, at).trim().split(' ').pop();
      if (!AREA_NOT_AFTER.has(prev)) break;
      at = n.indexOf(` ${k} `, at + 1);
    }
    if (at < 0) continue;
    if (!best || at < best.at || (at === best.at && k.length > best.len)) best = { name, at, len: k.length };
  }
  return best && best.name;
}
/** نافذة المراجعة: بطاقات بلا حي وعنوانها يذكر حياً معروفاً؛ تُحفظ المحدّدة جماعياً (حقل الحي وحده) */
function areaSuggest(done) {
  const rows = A.listings.filter((r) => (r.status === 'approved' || r.status === 'pending') && !r.area && r.address)
    .map((r) => ({ r, g: guessArea(r.address) })).filter((x) => x.g);
  if (!rows.length) { toast('لا اقتراحات: لا بطاقة بلا حي يذكر عنوانها حياً معروفاً'); return; }
  const sh = openSheet(`اقتراح الحي من العنوان (${fmtNum(rows.length)})`, `<p class="muted" style="margin-top:0">راجع الاقتراحات وألغِ تحديد الخاطئ منها، ثم احفظ. يتغير حقل الحي وحده.</p>
    <label class="check" style="margin-bottom:8px"><input type="checkbox" id="as-all" checked><span>تحديد الكل</span></label>
    <div class="as-list">${rows.map(({ r, g }) => `<label class="check" style="align-items:flex-start;padding:6px 0;border-bottom:1px solid var(--line)"><input type="checkbox" data-as="${r.id}" data-g="${esc(g)}" checked><span><b>${esc(g)}</b> ← ${esc(r.address)}<br><small class="muted">${esc(r.name)} · #${r.id}${r.status === 'pending' ? ' · مرشح' : ''}</small></span></label>`).join('')}</div>
    <button class="btn btn-primary btn-block mt" id="as-save">${I('check', 'sm')}حفظ المحدّد</button>`);
  sh.querySelector('#as-all').onchange = (e) => sh.querySelectorAll('[data-as]').forEach((c) => { c.checked = e.target.checked; });
  sh.querySelector('#as-save').onclick = async (e) => {
    const pick = [...sh.querySelectorAll('[data-as]:checked')];
    if (!pick.length) { toast('لم تحدد شيئاً', true); return; }
    const by = new Map();
    for (const c of pick) { if (!by.has(c.dataset.g)) by.set(c.dataset.g, []); by.get(c.dataset.g).push(Number(c.dataset.as)); }
    e.target.disabled = true;
    try {
      let n = 0;
      for (const [area, ids] of by) for (const part of chunk(ids, 150)) {
        const res = await rest(`listings?id=in.(${part.join(',')})&area=is.null`, { method: 'PATCH', body: { area }, headers: rep });
        upsertMany(res);
        n += res.length;
      }
      closeSheet();
      toast(`حُفظ الحي لـ${fmtNum(n)} بطاقة ✓`);
      refreshStats();
      if (done) done();
    } catch (err) { e.target.disabled = false; toast(errMsg(err), true); }
  };
}

function viewQuality(el) {
  const open = $$('details.dups', el).map((d) => d.open); // إعادة الرسم بعد قبول أو دمج: تبقى القوائم مفتوحة في موضعها
  const y = window.scrollY;
  const live = A.listings.filter((r) => r.status === 'approved' || r.status === 'pending');
  const byPhone = new Map();
  for (const r of live) for (const p of r.phones || []) { if (!byPhone.has(p)) byPhone.set(p, []); byPhone.get(p).push(r); }
  const dupPhonesAll = [...byPhone.entries()].filter(([, rs]) => rs.length > 1);
  const byName = new Map();
  for (const r of live) { const k = `${normalize(r.name)}|${r.category_id}`; if (!byName.has(k)) byName.set(k, []); byName.get(k).push(r); }
  const dupNamesAll = [...byName.values()].filter((rs) => rs.length > 1 && !dupPhonesAll.some(([, d]) => d.every((x) => rs.includes(x))));
  const ok = dupAccepted();
  const dupPhones = dupPhonesAll.filter(([, rs]) => !ok.has(dupKey(rs)));
  const dupNames = dupNamesAll.filter((rs) => !ok.has(dupKey(rs)));
  const acceptedN = dupPhonesAll.filter(([, rs]) => ok.has(dupKey(rs))).length + dupNamesAll.filter((rs) => ok.has(dupKey(rs))).length;
  const count = (fn) => live.filter(fn).length;
  const nGuess = count((r) => !r.area && r.address && guessArea(r.address));
  const group = (rs, title) => `<div class="dup-group"><b>${title}</b> <button class="btn btn-primary" type="button" data-mergegroup="${rs.map((r) => r.id).join(',')}" style="min-height:32px;padding:0 10px;margin-inline-start:8px">${I('merge', 'sm')}دمج المجموعة</button><button class="btn btn-soft" type="button" data-acceptgroup="${rs.map((r) => r.id).join(',')}" title="فروع مستقلة: لا تعرض هذه المجموعة ثانية" style="min-height:32px;padding:0 10px;margin-inline-start:6px">${I('check', 'sm')}قبول (فروع مستقلة)</button><div class="rows">${rs.map((r) => listingRow(r, { select: false, ops: `<button class="btn btn-soft" data-edit="${r.id}">${I('edit', 'sm')}تعديل</button><button class="btn btn-soft" data-merge="${r.id}">${I('merge', 'sm')}دمج</button>` })).join('')}</div></div>`;
  const rv = new Map(); let rvAny = 0;
  for (const r of live) { const is = reviewIssues(r); if (is.length) rvAny++; for (const k of is) rv.set(k, (rv.get(k) || 0) + 1); }
  el.innerHTML = `<div class="panel" style="margin-top:0"><h2>${I('check')}بوابة المراجعة</h2><p class="muted" style="margin:0 0 10px">بطاقات فيها إشكاليات محتملة (تنبيهات آلية قد تُخطئ). افتح كل نوع وراجعه.</p><div class="kpis"><button class="kpi warn" data-flag="review"><small>كل ما يحتاج مراجعة</small><b>${fmtNum(rvAny)}</b></button>${REVIEW_FLAGS.map(([k, l]) => `<button class="kpi" data-flag="${k}"><small>${l}</small><b>${fmtNum(rv.get(k) || 0)}</b></button>`).join('')}</div></div>
    ${nGuess ? `<div class="panel"><h2>${I('pin')}أحياء مقترحة من العناوين</h2><p class="muted" style="margin:0 0 10px">${fmtNum(nGuess)} بطاقة بلا حي وعنوانها يذكر حياً معروفاً.</p><button class="btn btn-primary" type="button" data-areasug>${I('check', 'sm')}مراجعة الاقتراحات وحفظها</button></div>` : ''}
    <details class="panel dups"><summary><h2>${I('merge')}أرقام مكررة بين أكثر من نشاط (${fmtNum(dupPhones.length)})</h2></summary>${dupPhones.length ? dupPhones.slice(0, 100).map(([p, rs]) => group(rs, `<bdi dir="ltr">${esc(formatPhone(p))}</bdi>`)).join('') : '<p class="muted">لا توجد أرقام مكررة 👌</p>'}${dupPhones.length > 100 ? `<p class="muted">تظهر أول 100 مجموعة؛ البقية بعد مراجعة هذه.</p>` : ''}</details>
    <details class="panel dups"><summary><h2>${I('copy')}أسماء متطابقة في نفس التصنيف (${fmtNum(dupNames.length)})</h2></summary><p class="muted" style="margin:0 0 10px">تشابه الاسم طبيعي (أفرع وأقرباء)؛ للاطلاع فقط.</p>${dupNames.length ? dupNames.slice(0, 60).map((rs) => group(rs, esc(rs[0].name))).join('') : '<p class="muted">لا توجد أسماء مكررة 👌</p>'}</details>
    ${acceptedN ? `<div class="panel"><h2>${I('check')}مجموعات مقبولة (${fmtNum(acceptedN)})</h2><p class="muted" style="margin:0 0 10px">قبلتَها كفروع مستقلة فلا تظهر أعلاه. إن دخلت بطاقة جديدة على مجموعة منها عادت للظهور.</p><button class="btn btn-soft" type="button" data-resetdup>إعادة عرض المجموعات المقبولة</button></div>` : ''}
    <div class="kpis mt">
      <button class="kpi" data-flag="noloc"><small>بلا موقع</small><b>${fmtNum(count((r) => !r.lat && !r.map_url))}</b></button>
      <button class="kpi" data-flag="noarea"><small>بلا حي</small><b>${fmtNum(count((r) => !r.area))}</b></button>
      <div class="kpi ${dupPhones.length ? 'warn' : ''}"><small>أرقام مكررة</small><b>${fmtNum(dupPhones.length)}</b></div>
      <div class="kpi"><small>أسماء مكررة</small><b>${fmtNum(dupNames.length)}</b></div>
    </div>`;
  if (open.length) { $$('details.dups', el).forEach((d, i) => { d.open = !!open[i]; }); window.scrollTo(0, y); }
  el.onclick = async (e) => {
    const ac = e.target.closest('[data-acceptgroup]');
    if (ac) {
      const key = dupKey(ac.dataset.acceptgroup.split(',').map((id) => ({ id: Number(id) })));
      const prev = Array.isArray(A.settings.dup_ok) ? A.settings.dup_ok : [];
      if (prev.includes(key)) return;
      ac.disabled = true;
      try {
        await saveDupOk([...prev, key]);
        toast('قُبلت كفروع مستقلة ✓ — لن تظهر ثانية');
        viewQuality(el);
      } catch (err) { ac.disabled = false; toast(errMsg(err), true); }
      return;
    }
    if (e.target.closest('[data-areasug]')) { areaSuggest(() => viewQuality(el)); return; }
    if (e.target.closest('[data-resetdup]')) {
      if (!(await confirmBox('إعادة عرض كل المجموعات المقبولة؟', { ok: 'إعادة العرض' }))) return;
      try { await saveDupOk([]); toast('أُعيد عرضها'); viewQuality(el); } catch (err) { toast(errMsg(err), true); }
      return;
    }
    const k = e.target.closest('[data-flag]');
    if (k) { A.f = { q: '', cat: '', status: 'live', flag: k.dataset.flag, area: '', sort: 'new' }; A.page = 0; location.hash = 'listings'; }
    const m = e.target.closest('[data-merge]');
    if (m) mergeDialog(Number(m.dataset.merge));
    const mg = e.target.closest('[data-mergegroup]');
    if (mg) mergeGroup(mg.dataset.mergegroup.split(',').map(Number), () => viewQuality(el));
  };
}

// ─────────────── التصنيفات ───────────────

function viewCats(el) {
  const counts = new Map();
  for (const r of A.listings) counts.set(r.category_id, (counts.get(r.category_id) || 0) + 1);
  el.innerHTML = `<div class="panel" style="margin-top:0"><h2>${I('plus')}تصنيف جديد</h2>
      <form class="toolbar" id="cat-new" style="margin:0"><input class="input emoji-in" name="icon" value="📍" aria-label="الأيقونة"><input class="input grow" name="name" placeholder="اسم التصنيف" required><input class="input grow" name="keywords" placeholder="كلمات بحث إضافية (اختياري)"><button class="btn btn-primary">إضافة</button></form></div>
    <div class="panel"><h2>${I('grid')}التصنيفات (${fmtNum(A.cats.length)})</h2><p class="muted" style="margin:-6px 0 12px;font-size:13px">الكلمات المفتاحية تساعد البحث: من يكتب «دكتور» يجد «عيادات وأطباء». الترتيب الأصغر يظهر أولاً.</p>
    <div class="tbl-wrap"><table class="tbl tbl-cards cat-tbl"><thead><tr><th>أيقونة</th><th>الاسم</th><th>كلمات البحث</th><th>ترتيب</th><th>عدد</th><th></th></tr></thead><tbody>
    ${A.cats.map((c) => `<tr data-cid="${c.id}"><td><input class="input emoji-in" name="icon" value="${esc(c.icon)}"></td><td><input class="input" name="name" value="${esc(c.name)}" style="min-width:150px"></td>
      <td><input class="input" name="keywords" value="${esc(c.keywords)}" style="min-width:200px"></td><td><input class="input" name="sort" type="number" value="${c.sort}" style="width:80px"></td>
      <td class="cnt"><a href="#" data-cat-filter="${c.id}" style="color:var(--brand);font-weight:700">${fmtNum(counts.get(c.id) || 0)}</a></td>
      <td style="white-space:nowrap"><button class="btn btn-soft" data-save-cat="${c.id}">حفظ</button> <button class="icon-btn" data-del-cat="${c.id}" aria-label="حذف">${I('trash', 'sm')}</button></td></tr>`).join('')}
    </tbody></table></div></div>`;
  $('#cat-new').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const [c] = await rest('categories', { method: 'POST', body: { name: fd.get('name').trim(), icon: fd.get('icon').trim() || '📍', keywords: fd.get('keywords').trim(), sort: (A.cats.at(-1)?.sort || 0) + 10 }, headers: rep });
      A.cats.push(c);
      A.catById.set(c.id, c);
      toast('تمت الإضافة ✓');
      if (onView('cats')) viewCats(el);
    } catch (err) { toast(errMsg(err), true); }
  };
  el.onclick = async (e) => {
    const sv = e.target.closest('[data-save-cat]');
    const dl = e.target.closest('[data-del-cat]');
    const cf = e.target.closest('[data-cat-filter]');
    if (cf) { e.preventDefault(); A.f = { q: '', cat: cf.dataset.catFilter, status: 'all', flag: '', area: '', sort: 'new' }; A.page = 0; location.hash = 'listings'; return; }
    if (sv) {
      const tr = sv.closest('tr');
      if (!tr.querySelector('[name=name]').value.trim()) { toast('اسم التصنيف فارغ', true); return; }
      const body = { icon: tr.querySelector('[name=icon]').value.trim() || '📍', name: tr.querySelector('[name=name]').value.trim(), keywords: tr.querySelector('[name=keywords]').value.trim(), sort: Number(tr.querySelector('[name=sort]').value) || 100 };
      try {
        const [c] = await rest(`categories?id=eq.${sv.dataset.saveCat}`, { method: 'PATCH', body, headers: rep });
        A.cats = A.cats.map((x) => (x.id === c.id ? c : x)).sort((a, b) => a.sort - b.sort);
        A.catById.set(c.id, c);
        indexListings();
        toast('تم الحفظ ✓');
      } catch (err) { toast(errMsg(err), true); }
    }
    if (dl) {
      const id = Number(dl.dataset.delCat);
      const n = counts.get(id) || 0;
      const other = A.cats.filter((c) => c.id !== id);
      const sh = openSheet('حذف تصنيف', `<p style="margin-top:0">${n ? `يحتوي هذا التصنيف على ${fmtNum(n)} نشاطاً. اختر تصنيفاً تُنقل إليه قبل الحذف:` : 'هل تريد حذف هذا التصنيف؟'}</p>
        ${n ? `<select class="input" id="move-to">${other.map((c) => `<option value="${c.id}">${esc(c.icon)} ${esc(c.name)}</option>`).join('')}</select>` : ''}
        <div style="display:flex;gap:8px;margin-top:16px"><button class="btn btn-danger" style="flex:1" id="do-del">حذف</button><button class="btn btn-soft" style="flex:1" data-close2>إلغاء</button></div>`, { wide: false });
      sh.querySelector('[data-close2]').onclick = closeSheet;
      sh.querySelector('#do-del').onclick = async () => {
        try {
          if (n) {
            const to = Number(sh.querySelector('#move-to').value);
            upsertMany(await rest(`listings?category_id=eq.${id}`, { method: 'PATCH', body: { category_id: to }, headers: rep }));
            A.listings.forEach((r) => { if (r.category_id === id) r.category_id = to; });
          }
          await rest(`categories?id=eq.${id}`, { method: 'DELETE' });
          A.cats = A.cats.filter((c) => c.id !== id);
          A.catById.delete(id);
          indexListings();
          closeSheet();
          toast('تم الحذف');
          if (onView('cats')) viewCats(el);
        } catch (err) { toast(errMsg(err), true); }
      };
    }
  };
}

// ─────────────── الأحياء ───────────────

function viewAreas(el) {
  const counts = new Map();
  for (const r of A.listings) if (r.area) counts.set(r.area, (counts.get(r.area) || 0) + 1);
  const ruralCol = A.areas.length > 0 && 'rural' in A.areas[0]; // العمود من migration 0017
  el.innerHTML = `<div class="panel" style="margin-top:0"><h2>${I('plus')}حي جديد</h2><form class="toolbar" id="area-new" style="margin:0"><input class="input grow" name="name" placeholder="اسم الحي أو البلدة" required>${ruralCol ? '<label style="display:flex;align-items:center;gap:6px;white-space:nowrap"><input type="checkbox" name="rural"> من ريف حماة</label>' : ''}<button class="btn btn-primary">إضافة</button></form></div>
    <div class="panel"><h2>${I('pin')}الأحياء (${fmtNum(A.areas.length)})</h2><div class="tbl-wrap"><table class="tbl tbl-cards area-tbl"><thead><tr><th>الاسم</th>${ruralCol ? '<th>ريف</th>' : ''}<th>ترتيب</th><th>عدد</th><th></th></tr></thead><tbody>
    ${A.areas.map((a) => `<tr data-aid="${a.id}"><td><input class="input" name="name" value="${esc(a.name)}"></td>${ruralCol ? `<td class="rur"><label class="check"><input type="checkbox" name="rural" aria-label="من ريف حماة"${a.rural ? ' checked' : ''}><span>ريف</span></label></td>` : ''}<td><input class="input" name="sort" type="number" value="${a.sort}" style="width:62px"></td><td class="cnt">${fmtNum(counts.get(a.name) || 0)}</td>
      <td style="white-space:nowrap"><button class="btn btn-soft" data-save-area="${a.id}">حفظ</button> <button class="icon-btn" data-del-area="${a.id}" aria-label="حذف">${I('trash', 'sm')}</button></td></tr>`).join('')}
    </tbody></table></div></div>`;
  $('#area-new').onsubmit = async (e) => {
    e.preventDefault();
    try {
      const fd = new FormData(e.target);
      const [a] = await rest('areas', { method: 'POST', body: { name: fd.get('name').trim(), ...(ruralCol ? { rural: !!fd.get('rural') } : {}), sort: (A.areas.at(-1)?.sort || 0) + 10 }, headers: rep });
      A.areas.push(a);
      toast('تمت الإضافة ✓');
      if (onView('areas')) viewAreas(el);
    } catch (err) { toast(errMsg(err), true); }
  };
  el.onclick = async (e) => {
    const sv = e.target.closest('[data-save-area]');
    const dl = e.target.closest('[data-del-area]');
    try {
      if (sv) {
        const tr = sv.closest('tr');
        const old = A.areas.find((a) => a.id === Number(sv.dataset.saveArea));
        const name = tr.querySelector('[name=name]').value.trim();
        if (!name) { toast('اسم الحي فارغ', true); return; }
        const [a] = await rest(`areas?id=eq.${old.id}`, { method: 'PATCH', body: { name, ...(ruralCol ? { rural: tr.querySelector('[name=rural]').checked } : {}), sort: Number(tr.querySelector('[name=sort]').value) || 100 }, headers: rep });
        if (old.name !== name) {
          upsertMany(await rest(`listings?area=eq.${encodeURIComponent(old.name)}`, { method: 'PATCH', body: { area: name }, headers: rep }));
          A.listings.forEach((r) => { if (r.area === old.name) r.area = name; });
        }
        A.areas = A.areas.map((x) => (x.id === a.id ? a : x)).sort((x, y) => x.sort - y.sort || x.name.localeCompare(y.name, 'ar'));
        indexListings();
        toast('تم الحفظ ✓');
      }
      if (dl) {
        const a = A.areas.find((x) => x.id === Number(dl.dataset.delArea));
        if (!(await confirmBox(`حذف حي «${esc(a.name)}»؟ ستبقى الأنشطة لكن بلا حي.`, { ok: 'حذف', danger: true }))) return;
        upsertMany(await rest(`listings?area=eq.${encodeURIComponent(a.name)}`, { method: 'PATCH', body: { area: null }, headers: rep }));
        A.listings.forEach((r) => { if (r.area === a.name) r.area = null; });
        await rest(`areas?id=eq.${a.id}`, { method: 'DELETE' });
        A.areas = A.areas.filter((x) => x.id !== a.id);
        indexListings();
        toast('تم الحذف');
        if (onView('areas')) viewAreas(el);
      }
    } catch (err) { toast(errMsg(err), true); }
  };
}

// ─────────────── الاستيراد والتصدير ───────────────

const CSV_COLS = [
  ['المعرف', (r) => r.id], ['الاسم', (r) => r.name], ['التصنيف', (r) => catName(r.category_id)], ['الأرقام', (r) => (r.phones || []).join(' / ')],
  ['الحي', (r) => r.area || ''], ['العنوان', (r) => r.address || ''], ['رابط الخريطة', (r) => r.map_url || ''], ['خط العرض', (r) => r.lat ?? ''], ['خط الطول', (r) => r.lng ?? ''],
  ['الموقع الإلكتروني', (r) => r.website || ''], ['نبذة', (r) => r.description || ''], ['وسوم', (r) => (r.tags || []).join('، ')], ['واتساب', (r) => r.whatsapp || ''],
  ['مميز', (r) => (r.featured ? 'نعم' : '')], ['موثق', (r) => (r.verified ? 'نعم' : '')], ['الحالة', (r) => r.status], ['تاريخ الإضافة', (r) => r.created_at.slice(0, 10)],
  ['ملاحظة إدارية', (r) => r.admin_note || ''],
];

/** صفوف (مصفوفات قيم) ← نص CSV يفتحه Excel بالعربية؛ الخلية التي تبدأ بـ= + - @ تُحصَّن فلا تُنفَّذ معادلة */
function csvText(rows) {
  const cell = (v) => {
    const t = String(v ?? '').replace(/^(?=[=+\-@\t\r])/, "'");
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  return '\ufeff' + rows.map((r) => r.map(cell).join(',')).join('\r\n');
}
const saveCsv = (name, rows) => download(name, csvText(rows), 'text/csv;charset=utf-8');
const cardsCsv = (rows) => [CSV_COLS.map(([h]) => h), ...rows.map((r) => CSV_COLS.map(([, f]) => f(r)))];

function parseCsv(text) {
  text = text.replace(/^\ufeff/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; } else cell += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim())) rows.push(row);
  const head = rows.shift() || [];
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] || '').trim().replace(/^'(?=[=+\-@\t\r])/, '')])));
}

function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ─────────────── نسخة كاملة (البيانات + البرنامج) وتنبيه النسخ ───────────────

const BACKUP_KEY = 'dh:admin-last-backup';
const BACKUP_DAYS = 14;
const markBackup = () => store.set(BACKUP_KEY, Date.now());
/** أيام منذ آخر نسخة أُخذت من هذا الجهاز (null = لم تؤخذ بعد) */
const backupAgeDays = () => { const t = Number(store.get(BACKUP_KEY)); return t ? Math.max(0, Math.floor((Date.now() - t) / 86400000)) : null; };
// ملفات الواجهة (public/) التي تدخل النسخة الكاملة كما يخدمها الموقع الآن؛ عند إضافة ملف إلى public أضفه هنا (sitemap.xml يولّده السيرفر فلا يدخل)
const SITE_FILES = ['match/admin.js', 'paste/admin.js',
  '404.html',
  'admin/index.html',
  'admin/manifest.webmanifest',
  'apple-touch-icon.png',
  'assets/css/admin.css',
  'assets/css/app.css',
  'assets/fonts/messiri-arabic-700.woff2',
  'assets/fonts/messiri-latin-700.woff2',
  'assets/fonts/plex-arabic-400.woff2',
  'assets/fonts/plex-arabic-500.woff2',
  'assets/fonts/plex-arabic-700.woff2',
  'assets/fonts/plex-latin-400.woff2',
  'assets/fonts/plex-latin-500.woff2',
  'assets/fonts/plex-latin-700.woff2',
  'assets/img/admin-192.png',
  'assets/img/admin-512.png',
  'assets/img/admin-apple-touch.png',
  'assets/img/apple-touch-icon.png',
  'assets/img/icon-192.png',
  'assets/img/icon-512.png',
  'assets/img/icon-maskable-512.png',
  'assets/img/icons.svg',
  'assets/img/og.jpg',
  'assets/img/og-dalil.jpg',
  'assets/img/og-fajr.jpg',
  'assets/js/ad.js',
  'assets/js/admin.js',
  'assets/js/app.js',
  'assets/js/config.js',
  'assets/js/core.js',
  'assets/js/programs.js', 'assets/js/qr.js', 'assets/js/resume.js',
  'fajr/site.js', 'fajr/site.css', 'fajr/admin.js',
  'tasbih/site.js', 'tasbih/site.css', 'tasbih/salawat.js', 'tasbih/admin.js',
  'asaar/index.html', 'asaar/asaar.js', 'asaar/site.js', 'asaar/admin.js',
  'lajna/index.html', 'lajna/lajna.js',
  'mawaed/index.html', 'mawaed/mawaed.js',
  'darb/index.html', 'darb/darb.js', 'darb/site.js', 'darb/admin.js', 'darb/places.js',
  'amal/index.html', 'amal/amal.js', 'amal/site.js', 'amal/admin.js',
  'assets/js/route.js', 'ourood/site.js', 'ourood/admin.js', 'souq/index.html', 'souq/souq.js', 'souq/pics.js', 'souq/site.js', 'souq/admin.js', 'souq/places.js',
  'shahn/index.html', 'shahn/shahn.js', 'shahn/site.js', 'shahn/admin.js', 'shahn/places.js',
  'tahalil/index.html', 'tahalil/tahalil.js', 'tahalil/catalog.js',
  'dawa/index.html', 'dawa/dawa.js',
  'dorak/index.html', 'dorak/dorak.js', 'dorak/catalog.js',
  'qita/index.html', 'qita/qita.js', 'qita/catalog.js',
  'islah/index.html', 'islah/islah.js', 'islah/catalog.js',
  'khidma/index.html', 'khidma/khidma.js', 'khidma/catalog.js',
  'hajz/index.html', 'hajz/hajz.js', 'hajz/catalog.js',
  'wafir/index.html', 'wafir/wafir.js',
  'sham/index.html', 'sham/sham.js',
  'sayara/index.html', 'sayara/sayara.js',
  'nadi/index.html', 'nadi/nadi.js',
  'nova/index.html', 'nova/nova.js',
  'hesab/index.html', 'hesab/hesab.js', 'mahal/index.html', 'mahal/mahal.js', 'madrasa/index.html', 'madrasa/madrasa.js',
  'assets/js/neighbors.js',
  'assets/js/specialty.js',
  'assets/js/ocr-digits.js',
  'assets/js/ocr.js',
  'assets/js/pinmap.js',
  'assets/maps/hama-streets.json',
  'assets/js/owner.js',
  'assets/js/search.js',
  'assets/js/theme.js',
  'assets/js/trade.js',
  'assets/vendor/leaflet/LICENSE',
  'assets/vendor/tesseract/LICENSE.md',
  'assets/vendor/tesseract/ara.traineddata.gz',
  'assets/vendor/tesseract/eng.traineddata.gz',
  'assets/vendor/tesseract/tesseract-core-lstm.wasm.js',
  'assets/vendor/tesseract/tesseract-core-simd-lstm.wasm.js',
  'assets/vendor/tesseract/tesseract.min.js',
  'assets/vendor/tesseract/worker.min.js',
  'assets/vendor/leaflet/images/layers-2x.png',
  'assets/vendor/leaflet/images/layers.png',
  'assets/vendor/leaflet/images/marker-icon-2x.png',
  'assets/vendor/leaflet/images/marker-icon.png',
  'assets/vendor/leaflet/images/marker-shadow.png',
  'assets/vendor/leaflet/leaflet.css',
  'assets/vendor/leaflet/leaflet.js',
  'favicon.ico',
  'favicon.svg',
  'google77f7f09103a11f54.html',
  'index.html',
  'manifest.webmanifest',
  'privacy/index.html',
  'r/index.html',
  'robots.txt',
  'sw.js',
  'release.txt',
];
const BACKUP_TABLES = [
  ['categories', 'categories?select=*&order=id.asc'], ['areas', 'areas?select=*&order=id.asc'], ['listings', 'listings?select=*&order=id.asc'],
  ['settings', 'settings?select=*&order=key.asc'], ['reports', 'reports?select=*&order=id.asc'], ['excluded_phones', 'excluded_phones?select=*&order=phone.asc'],
  ['held_phones', 'held_phones?select=*&order=phone.asc'],
  // owner_links بلا الرمز (token): كان يكفي وحده لنشر بطاقة أو حذفها. كل جدول في سطره (تعليق وسط سطر يعطّل ما بعده)
  ['owner_links', 'owner_links?select=listing_id,phone,created_at,expires_at,used_at,action&order=created_at.asc'],
  ['listing_stats', 'listing_stats?select=*&order=listing_id.asc'],
  ['daily_stats', 'daily_stats?select=*&order=day.asc,kind.asc'], ['search_terms', 'search_terms?select=*&order=term.asc'], ['audit_log', 'audit_log?select=*&order=id.asc'],
  ['admins', 'admins?select=user_id,role,created_at&order=created_at.asc'], // بلا البريد ولا كلمات المرور
];

// ZIP بلا مكتبات: كل ملف مخزَّن أو مضغوط deflate (إن دعمه المتصفح)، وأسماؤه UTF-8
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u8) => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
async function deflateRaw(u8) {
  if (typeof CompressionStream !== 'function') return null;
  try { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()); } catch { return null; }
}
async function makeZip(files) {
  const enc = new TextEncoder();
  const chunks = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    let body = f.data;
    let method = 0;
    if (f.compress) { const z = await deflateRaw(f.data); if (z && z.length < f.data.length) { body = z; method = 8; } }
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, method, true);
    h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true); h.setUint32(18, body.length, true);
    h.setUint32(22, f.data.length, true); h.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(h.buffer), name, body);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, method, true);
    c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true); c.setUint32(20, body.length, true);
    c.setUint32(24, f.data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const cdSize = central.reduce((n, a) => n + a.length, 0);
  const e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
  return new Blob([...chunks, ...central, new Uint8Array(e.buffer)], { type: 'application/zip' });
}

/** يجمع كل جداول القاعدة وكل ملفات البرنامج كما على الموقع في ملف ZIP واحد (data.json + site/ + README.txt) */
async function buildFullBackup(setStatus) {
  const enc = new TextEncoder();
  const data = {};
  const problems = [];
  for (const [name, q] of BACKUP_TABLES) {
    setStatus(`البيانات: ${name}…`);
    try { data[name] = await fetchPages(q); } catch (e) { data[name] = []; problems.push(`${name}: ${errMsg(e)}`); }
  }
  // بيانات البرامج المستقلة لا يعرضها PostgREST: كل برنامج يعطي ملفه (backup)، فيبقى عدد الجداول 13. ما لم يُحمَّل ملفه يُذكر ولا يُسكت عنه
  const extra = [];
  for (const id of P.ids) {
    if (!P.mods[id]) { problems.push(`${id}: لم يُحمَّل ملف البرنامج`); continue; }
    if (!P.mods[id].backup) continue;
    setStatus(`البيانات: ${PROGRAMS[id].view[1]}…`);
    try { const x = await P.mods[id].backup(); if (x) extra.push({ id, ...x }); } catch (e) { problems.push(`${id}: ${errMsg(e)}`); }
  }
  // أرقام البطاقات القديمة وعدّاداتها في المخطط private فتأتي من دالة (0070)، وفي ملف مستقل كالمسبحة
  setStatus('البيانات: أرقام البطاقات…');
  try {
    const d = await rpc('admin_card_numbers_export');
    extra.push({ id: 'cards', file: 'cards.json', data: d, meta: { old: d.old.length }, what: 'أرقام البطاقات القديمة (لتبقى روابطها تعمل) وعدّاد كل مجال.',
      restore: 'أرقام البطاقات: بعد إعادة البطاقات نفّذ في القاعدة select private.card_numbers_restore(\'محتوى cards.json\')، وقبل إضافة أي بطاقة أو الضغط على «نفّذ الترقيم».' });
  } catch (e) { problems.push(`cards: ${errMsg(e)}`); }
  let release = '';
  try { const r = await fetch('/release.txt', { cache: 'no-store' }); if (r.ok) release = (await r.text()).trim(); } catch { /* بلا سجل إصدار */ }
  const files = [];
  const missing = [];
  const text = /\.(html|js|css|svg|xml|webmanifest|txt|json)$/;
  let i = 0;
  for (const p of SITE_FILES) {
    setStatus(`البرنامج: ${++i} من ${SITE_FILES.length}…`);
    let got = null;
    for (let attempt = 0; attempt < 2 && !got; attempt++) { // محاولة ثانية: انقطاع عابر لا يُسقط ملفاً
      try {
        // ?bk=… يتجاوز تعارضاً في كروم مع طلب favicon.ico الذي يجريه المتصفح بنفسه
        const r = await fetch(`/${p}?bk=${Date.now()}`, { cache: 'no-store' });
        if (r.ok) got = new Uint8Array(await r.arrayBuffer());
        else if (r.status === 404) break;
      } catch { /* نعيد المحاولة */ }
    }
    if (got) files.push({ name: `site/${p}`, data: got, compress: text.test(p) }); else missing.push(p);
  }
  setStatus('جارٍ تجهيز الملف…');
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const meta = { app: 'dalil-hama', exported_at: new Date().toISOString(), release: release || null, counts, tables_with_problems: problems, site_files: files.length, site_files_missing: missing,
    ...Object.fromEntries(extra.map((x) => [x.id, x.meta])) };
  const sha = /^[0-9a-f]{40}$/.test(release) ? release : 'main';
  const readme = `نسخة كاملة من دليل حماة — ${meta.exported_at}
إصدار البرنامج على السيرفر: ${release || 'غير معروف'}

محتويات هذا الملف
- data.json : كل جداول القاعدة (${Object.keys(counts).join('، ')}) بصيغة JSON.
${extra.map((x) => `- ${x.file}: ${x.what}\n`).join('')}- site/     : كل ملفات الدليل والإدارة كما يخدمها الموقع الآن (الواجهة كاملة).
- README.txt: هذا الشرح.
${missing.length ? `ملفات لم تُجلب: ${missing.join('، ')}\n` : ''}${problems.length ? `جداول تعذّر جلبها: ${problems.join('؛ ')}\n` : ''}
ما ليس في الملف
- كلمات مرور الإدارة وبريدها ورموز روابط أصحاب الأرقام (لا تُصدَّر أصلاً)، ومفاتيح تلغرام والسيرفر.
- كود السيرفر (إعداد Caddy وسكربت النشر وتعريف القاعدة migrations): هو في GitHub، وهذا رابط الإصدار نفسه:
  https://github.com/majid-apps/dalil-hama-site/archive/${sha}.zip

الاسترجاع (يحتاج مطوراً أو جلسة Claude، ولا يُفتح بنقرة)
1) على سيرفر جديد: ثبّت الكود من رابط GitHub أعلاه ثم نفّذ sudo dalil-hama-site install-db (يبني القاعدة من migrations).
2) أعد البيانات من data.json إلى الجداول بالترتيب: categories، areas، listings، settings، ثم البقية.
3) ملفات site/ نسخة احتياطية للواجهة إن تعذّر الوصول إلى GitHub.
${extra.map((x, k) => `${k + 4}) ${x.restore}\n`).join('')}
تنبيه: الملف غير مشفّر ويحوي أرقاماً وملاحظات إدارية؛ لا تتركه في مكان عام.
`;
  const all = [
    { name: 'README.txt', data: enc.encode(readme), compress: true },
    { name: 'data.json', data: enc.encode(JSON.stringify({ meta, ...data })), compress: true },
    ...extra.map((x) => ({ name: x.file, data: enc.encode(JSON.stringify(x.data)), compress: true })),
    ...files,
  ];
  return { blob: await makeZip(all), meta, missing, problems };
}

function viewIO(el) {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const age = backupAgeDays();
  el.innerHTML = `<div class="panel" style="margin-top:0"><h2>${I('download')}نسخة كاملة: البيانات والبرنامج</h2>
      <p class="muted" style="margin-top:0">ملف ZIP واحد يُحفظ على جوالك: كل جداول القاعدة (البطاقات والبلاغات والأرقام المستبعدة وسجل روابط أصحاب الأرقام بلا رموزها والإعدادات والإحصاءات وسجل التعديلات) وبيانات المسبحة مع كل ملفات الدليل والإدارة كما هي على الموقع الآن وشرح للاسترجاع. لا يحوي كلمات المرور. الملف غير مشفّر فلا تتركه في مكان عام.</p>
      <div class="toolbar" style="margin:0"><button class="btn btn-primary" id="ex-full">${I('download', 'sm')}تنزيل النسخة الكاملة (ZIP)</button></div>
      <p class="muted" id="ex-full-st" style="margin:8px 0 0">${age === null ? 'لم تؤخذ نسخة من هذا الجهاز بعد.' : age ? `آخر نسخة من هذا الجهاز قبل ${fmtNum(age)} يوماً.` : 'أُخذت نسخة من هذا الجهاز اليوم ✓'}</p></div>
    <div class="panel"><h2>${I('download')}تصدير نسخة احتياطية</h2>
      <p class="muted" style="margin-top:0">احفظ نسخة من كل البيانات بشكل دوري. ملف CSV يفتح في Excel، وملف JSON نسخة كاملة دقيقة.</p>
      <div class="toolbar" style="margin:0"><button class="btn btn-primary" id="ex-csv">${I('download', 'sm')}تصدير CSV (${fmtNum(A.listings.length)})</button><button class="btn btn-soft" id="ex-csv-pub">CSV المنشور فقط</button><button class="btn btn-soft" id="ex-json">نسخة JSON كاملة</button></div></div>
    <div class="panel"><h2>${I('upload')}استيراد من ملف CSV</h2>
      <p class="muted" style="margin-top:0">يقبل ملف التصدير من هذه اللوحة، أو ملف مرشحين. الأنشطة التي لها «المعرف» نفسه تُحدَّث أعمدتها الموجودة في الملف وحدها، والجديدة تُضاف.</p>
      <div id="imp-host"></div></div>`;
  $('#ex-csv').onclick = () => { saveCsv(`dalil-hama-${stamp}.csv`, cardsCsv(A.listings)); markBackup(); };
  $('#ex-csv-pub').onclick = () => saveCsv(`dalil-hama-published-${stamp}.csv`, cardsCsv(A.listings.filter((r) => r.status === 'approved')));
  $('#ex-json').onclick = () => { download(`dalil-hama-${stamp}.json`, JSON.stringify({ exported_at: new Date().toISOString(), categories: A.cats, areas: A.areas, settings: A.settings, listings: A.listings }, null, 1), 'application/json'); markBackup(); };
  $('#ex-full').onclick = async (e) => {
    const btn = e.currentTarget;
    const st = $('#ex-full-st');
    btn.disabled = true;
    try {
      const { blob, meta, missing, problems } = await buildFullBackup((m) => { if (st.isConnected) st.textContent = m; });
      download(`dalil-hama-full-${stamp}.zip`, blob, 'application/zip');
      markBackup();
      const warn = missing.length || problems.length;
      if (st.isConnected) st.textContent = `تم حفظ الملف (${(blob.size / 1048576).toFixed(1)} ميغابايت): ${fmtNum(meta.counts.listings || 0)} بطاقة و${fmtNum(meta.site_files)} ملفاً من البرنامج${warn ? ` — تنبيه: ${missing.length ? `ملفات لم تُجلب (${missing.length})` : ''}${missing.length && problems.length ? ' و' : ''}${problems.length ? `جداول تعذّرت (${problems.length})` : ''}، التفاصيل في README.txt` : ''}.`;
      toast(warn ? 'حُفظت النسخة مع تنبيهات، راجع README.txt' : 'تم حفظ النسخة الكاملة ✓', !!warn);
    } catch (err) {
      if (st.isConnected) st.textContent = `تعذّر إنشاء النسخة: ${errMsg(err)}`;
      toast(`تعذّر إنشاء النسخة: ${errMsg(err)}`, true);
    }
    if (btn.isConnected) btn.disabled = false;
  };
  csvImportPanel($('#imp-host'), { onDone: () => viewIO(el) });
}

/** تغيير رقم بطاقة واحدة (0054): رقم فارغ، أو تبادل مع صاحبة الرقم بعد التأكيد، أو التالي في مجموعتها */
const RENUM_ERR = { gone: 'البطاقة غير موجودة، حدّث الصفحة', first: 'نفّذ ترقيم الدليل أولاً', nocat: 'اختر تصنيف البطاقة واحفظه أولاً', range: 'اكتب رقماً من 1 إلى 999999', same: 'هذا رقمها الحالي' };
function renumberDialog(id, done) {
  const r = A.byId.get(id);
  if (!r) return;
  const sh = openSheet('رقم البطاقة', `<form class="form" id="num-form">
    <p style="margin:0"><b>${esc(r.name)}</b><br><span class="muted">رقمها الآن <bdi dir="ltr">#${id}</bdi></span></p>
    <label class="field"><span>الرقم الجديد</span><input class="input" name="n" dir="ltr" inputmode="numeric" autocomplete="off" maxlength="7"></label>
    <p class="muted" id="num-hint" style="margin:0">الأرقام 1–999 خاصة، و1–19 تظهر أول القوائم.</p>
    <div class="form-foot"><button class="btn btn-primary">غيّر الرقم</button><button class="btn btn-soft" type="button" id="num-auto">التالي في مجموعتها</button></div></form>`);
  const form = sh.querySelector('#num-form');
  const val = () => Number(toLatinDigits(form.elements.n.value).replace(/\D/g, '')) || 0;
  form.oninput = () => {
    const o = A.byId.get(val());
    sh.querySelector('#num-hint').textContent = !val() ? 'الأرقام 1–999 خاصة، و1–19 تظهر أول القوائم.' : o ? `يحمله الآن «${o.name}»؛ يمكن أن تتبادلا الرقمين.` : 'رقم فارغ ✓';
  };
  const send = async (n, swap = false) => {
    form.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const x = await rpc('admin_card_renumber', { p_id: id, p_new: n, p_swap: swap });
      if (x.error === 'taken') {
        if (await confirmBox(`الرقم ${n} تحمله «${esc(x.name)}». هل تتبادلان؟ تأخذ هي الرقم ${id}.`, { ok: 'تبادل' })) return await send(n, true);
        return;
      }
      if (!x.ok) return toast(RENUM_ERR[x.error] || 'لم يتغير الرقم', true);
      toast(`صار رقمها ${x.id} ✓${x.swapped ? ` و«${x.swapped.name}» رقمها ${x.swapped.id}` : ''}`);
      closeSheet();
      // أرقام البطاقتين والملاحظات والإعدادات التي تذكرهما تغيّرت في القاعدة: تُجلب الفروقات
      await loadAll(A.listings).catch(() => toast('تغيّر الرقم، وتعذّر تحديث الشاشة: أعد فتح الإدارة', true));
      if (done) done(); else route();
    } catch (err) { toast(err.status === 404 ? 'يحتاج تحديث قاعدة البيانات (install-db)' : errMsg(err), true); } finally {
      form.querySelectorAll('button').forEach((b) => { b.disabled = false; });
    }
  };
  form.onsubmit = (e) => { e.preventDefault(); if (val()) send(val()); else toast(RENUM_ERR.range, true); };
  sh.querySelector('#num-auto').onclick = () => send(null);
}

/** ترقيم البطاقات حسب المجال (0050): معاينة من القاعدة، ثم التنفيذ. بعد المرة الأولى يرقّم ما بقي برقم مؤقت فوق المليون وحده */
async function numbersPanel(host) {
  let d;
  try { d = await rpc('admin_card_numbers'); } catch (err) {
    if (host.isConnected) host.innerHTML = `<p class="muted">${err.status === 404 ? 'يحتاج تحديث قاعدة البيانات (install-db).' : esc(errMsg(err))}</p>`;
    return;
  }
  if (!host.isConnected) return;
  const n = (v) => `<td style="padding:6px 4px">${fmtNum(v)}</td>`;
  host.innerHTML = `<p class="muted" style="margin:0 0 8px">${d.first ? 'هكذا ستتوزع البطاقات. لا يتغير شيء قبل أن تضغط «نفّذ الترقيم».' : d.cards ? `${fmtNum(d.cards)} بطاقة ما زال رقمها مؤقتاً (فوق المليون).` : 'كل البطاقات مرقّمة، والجديدة تأخذ رقمها وحدها.'}</p>
    <div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:14px;text-align:start"><thead><tr>${['المجموعة', 'منشور', 'مرشح', 'يبقى فارغاً'].map((t) => `<th style="padding:6px 4px;text-align:start">${t}</th>`).join('')}</tr></thead>
    <tbody>${d.groups.map((g) => `<tr style="border-top:1px solid var(--line)"><td style="padding:6px 4px"><b>${esc(g.title)}</b><br><small class="muted"><bdi dir="ltr">${g.lo} – ${g.hi}</bdi></small></td>${d.first ? n(g.approved) + n(g.pending) : `<td colspan="2" style="padding:6px 4px">${fmtNum(g.used)}${g.approved + g.pending ? ` + ${fmtNum(g.approved + g.pending)}` : ''}</td>`}${n(g.free)}</tr>`).join('')}</tbody></table></div>
    ${d.full ? `<div class="warnbox mt">لا تتسع: ${esc(d.full)}</div>` : ''}
    ${d.cards && !d.full ? `<button class="btn btn-primary mt" type="button" id="num-go">${d.first ? 'نفّذ الترقيم' : 'أعطها أرقامها'}</button>` : ''}`;
  if (!d.first) {
    host.insertAdjacentHTML('beforeend', `<form class="mt" id="num-one" style="display:flex;gap:8px;align-items:end"><label class="field" style="flex:1"><span>تغيير رقم بطاقة: اكتب رقمها الحالي</span><input class="input" name="id" dir="ltr" inputmode="numeric" autocomplete="off"></label><button class="btn btn-soft">التالي</button></form>`);
    $('#num-one', host).onsubmit = (e) => {
      e.preventDefault();
      const id = Number(toLatinDigits(e.target.elements.id.value).replace(/\D/g, ''));
      if (!A.byId.has(id)) return toast('لا توجد بطاقة بهذا الرقم', true);
      renumberDialog(id, () => { if (host.isConnected) numbersPanel(host); });
    };
  }
  const go = $('#num-go', host);
  if (go) go.onclick = async () => {
    if (!(await confirmBox(d.first ? 'تغيير أرقام كل البطاقات الآن؟ يُنفّذ مرة واحدة، ولا رجوع عنه إلا بنسخة احتياطية.' : 'إعطاء هذه البطاقات أرقامها الدائمة؟', { ok: 'نفّذ' }))) return;
    go.disabled = true; go.textContent = 'جارٍ الترقيم…';
    try {
      const r = await rpc('admin_card_numbers', { p_apply: true });
      if (!r.applied) throw new Error(r.full ? `لا تتسع: ${r.full}` : 'لم يُنفّذ');
      toast(`رُقّمت ${fmtNum(r.cards)} بطاقة ✓`);
      await loadAll().catch(() => toast('تم الترقيم، وتعذّر تحديث الشاشة: أعد فتح الإدارة', true));
      renderNavCounts();
      if (host.isConnected) numbersPanel(host);
    } catch (err) { toast(errMsg(err), true); go.disabled = false; go.textContent = 'أعد المحاولة'; }
  };
}

/** صف CSV ← حقول بطاقة. يُقرأ ما له عمود في الملف وحده: ملف ناقص الأعمدة لا يمحو بيانات البطاقات التي يحدّثها */
function csvCard(r, catByName) {
  const o = { name: (r['الاسم'] || '').replace(/\s+/g, ' ').trim() };
  const set = (field, cols, f = (v) => v || null) => {
    const vals = cols.filter((c) => c in r).map((c) => r[c]);
    if (vals.length) o[field] = f(vals.filter(Boolean).join('/'));
  };
  set('phones', ['الأرقام', 'الرقم', 'جوال إضافي', 'أرقام إضافية'], (v) => [...new Set(v.split(/[/،,;|]/).map(normalizePhone).filter(Boolean))]);
  set('area', ['الحي']);
  set('address', ['العنوان']);
  set('map_url', ['رابط الخريطة', 'الرابط'], (v) => webUrl(v) || null);
  set('website', ['الموقع الإلكتروني', 'موقع إلكتروني'], (v) => siteUrls(v).slice(0, 2).join(' ') || null);
  set('description', ['نبذة']);
  set('tags', ['وسوم'], (v) => v.split(/[،,]/).map((t) => t.trim()).filter(Boolean));
  set('whatsapp', ['واتساب'], (v) => normalizePhone(v) || null);
  set('featured', ['مميز'], (v) => v === 'نعم');
  set('verified', ['موثق'], (v) => v === 'نعم');
  set('status', ['الحالة'], (v) => (STATUS[v] ? v : (Object.entries(STATUS).find(([, t]) => t === v) || [''])[0]));
  if (!o.status) delete o.status; // حالة فارغة أو غير معروفة: لا تُنشر بطاقة ولا تتغير حالتها بسببها
  set('admin_note', ['ملاحظة إدارية']);
  const cat = catByName.get(normalize(r['التصنيف'] || ''));
  if (cat) o.category_id = cat;
  const [la, ln] = [Number(r['خط العرض']), Number(r['خط الطول'])];
  if (la && ln) { o.lat = la; o.lng = ln; }
  return o;
}

// استيراد CSV إلى host: من «استيراد وتصدير» ومن شاشة المرشحين (forceCand: كل الجديد يدخل «مرشحاً» بلا خيار)
function csvImportPanel(host, { forceCand = false, onDone } = {}) {
  host.innerHTML = `<label class="drop"><input type="file" accept=".csv,text/csv,text/plain" hidden><b>اسحب الملف هنا أو اضغط للاختيار</b><br><span class="muted">CSV بترميز UTF-8${forceCand ? ' — أعمدة: الاسم، الرقم (أو الأرقام)، التصنيف، العنوان، الحي، ملاحظة إدارية' : ''}</span></label><div class="imp-prev"></div>`;
  const drop = $('.drop', host);
  const handle = async (file) => {
    const rows = parseCsv(await file.text());
    const catByName = new Map(A.cats.map((c) => [normalize(c.name), c.id]));
    const other = A.cats.find((c) => c.name === 'أخرى');
    const updates = [];
    const added = [];
    let exCount = 0;
    let oldCount = 0;
    for (const r of rows) {
      const o = csvCard(r, catByName);
      if (o.name.length < 2) continue;
      // الأرقام المستبعدة نهائياً لا تُستورد أبداً (لا إضافة ولا تحديث)
      if ((o.phones || []).some((p) => A.exSet.has(p))) { exCount++; continue; }
      const id = Number(r['المعرف']);
      if (A.byId.has(id)) {
        if ('الرقم' in r) oldCount++; else updates.push({ id, ...o }); // ملف الدليل القديم (عموده «الرقم») لا يُحدِّث البيانات المنظّفة
        continue;
      }
      const m = o.lat ? o : parseMap(`${o.map_url || ''} ${o.address || ''}`);
      if ('الحالة' in r && !o.status) o.status = 'pending';
      const note = [o.admin_note, r['المصدر'] && `المصدر: ${r['المصدر']}`].filter(Boolean).join('\n') || null;
      added.push({ category_id: (other && other.id) || null, phones: [], tags: [], area: null, address: null, map_url: null, website: null, description: null, whatsapp: null,
        featured: false, verified: false, status: 'approved', source: 'import', ...o, lat: m.lat === null ? null : +m.lat.toFixed(6), lng: m.lat === null ? null : +m.lng.toFixed(6), admin_note: note });
    }
    // الجديد الذي يحمل رقماً موجوداً مسبقاً (منشوراً أو معلّقاً أو مخفياً) يُتجاهل افتراضياً
    const have = new Set(A.listings.filter((x) => x.status !== 'rejected').flatMap((x) => x.phones || []));
    const dupIns = new Set(added.filter((o) => o.phones.some((p) => have.has(p))));
    const badCats = [...new Set(rows.map((r) => r['التصنيف'] || '').filter((c) => c && !catByName.has(normalize(c))))];
    $('.imp-prev', host).innerHTML = `<div class="warnbox mt">${I('info', 'sm')}الملف يحتوي ${fmtNum(updates.length + added.length)} نشاطاً: ${fmtNum(updates.length)} للتحديث و${fmtNum(added.length)} جديد${exCount ? `، وتُجاهل ${fmtNum(exCount)} رقمها في «الأرقام المستبعدة»` : ''}${oldCount ? `، و${fmtNum(oldCount)} من ملف الدليل القديم موجود مسبقاً سيُتجاهل` : ''}.</div>
      ${forceCand ? '<p class="muted" style="margin:8px 0 0">سيُضاف الجدد كـ«مرشحين» للمراجعة، ولا يُنشرون حتى توافق عليهم.</p>' : `<label class="toggles mt" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="imp-cand"${rows.some((r) => 'الحالة' in r) ? '' : ' checked'}> استيرادهم كـ«مرشحين» للمراجعة (لا يُنشرون حتى توافق عليهم)</label>`}
      ${badCats.length ? `<div class="warnbox mt">${I('alert', 'sm')}تصنيفات غير معروفة ستدخل في «أخرى»: ${esc(badCats.slice(0, 8).join('، '))}</div>` : ''}
      ${dupIns.size ? `<label class="toggles mt" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="imp-skipdup" checked> تجاهل ${fmtNum(dupIns.size)} جديداً رقمه موجود مسبقاً في الدليل</label>` : ''}
      <div class="toolbar mt"><button class="btn btn-primary" id="do-import">${I('upload', 'sm')}تنفيذ الاستيراد</button></div>`;
    const sent = new Set();
    $('#do-import', host).onclick = async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'جارٍ الاستيراد…';
      const on = (id) => !!$(id, host)?.checked;
      const src = new Map();
      const fresh = added.filter((o) => !sent.has(o) && !(on('#imp-skipdup') && dupIns.has(o))).map((o) => { if (!(forceCand || on('#imp-cand'))) return o; const c = { ...o, status: 'pending' }; src.set(c, o); return c; });
      try {
        // PostgREST يطلب المفاتيح نفسها في كل صفوف الدفعة: يُجمع التحديث بحسب حقوله
        const groups = new Map();
        for (const o of updates) { const k = Object.keys(o).join(); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o); }
        const send = async (path, list, prefer) => {
          for (let i = 0; i < list.length; i += 400) {
            const part = list.slice(i, i + 400);
            await rest(path, { method: 'POST', body: part, headers: { Prefer: prefer } });
            part.forEach((o) => sent.add(src.get(o) || o)); // إن انقطع الاستيراد فإعادة الضغط تكمل الباقي ولا تكرر ما أُضيف
          }
        };
        for (const g of groups.values()) await send('listings?on_conflict=id', g, 'resolution=merge-duplicates,return=minimal');
        await send('listings', fresh, 'return=minimal');
        toast('تم الاستيراد ✓');
        // الاستيراد تمّ: تعذّر التحديث بعده لا يُعرض فشلاً للاستيراد
        await loadAll(A.listings).catch(() => toast('تم الاستيراد، وتعذّر تحديث الشاشة: أعد فتح الإدارة', true));
        renderNavCounts();
        if (onDone) onDone();
      } catch (err) {
        toast(errMsg(err), true);
        e.target.disabled = false;
        e.target.textContent = 'تنفيذ الاستيراد';
      }
    };
  };
  const safeHandle = (file) => handle(file).catch((err) => toast(`تعذّرت قراءة الملف: ${errMsg(err)}`, true));
  $('input[type=file]', host).onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) safeHandle(f); };
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) safeHandle(e.dataTransfer.files[0]); });
}

// ─────────────── السجل ───────────────

async function viewLog(el) {
  el.innerHTML = '<p class="muted">جارٍ التحميل…</p>';
  try {
    const logs = await rest('audit_log?order=created_at.desc&limit=200');
    if (!onView('log')) return;   // انتقل إلى شاشة أخرى قبل وصول السجل
    el.innerHTML = logs.length ? `<ul class="audit">${logs.map(auditItem).join('')}</ul>` : '<div class="empty"><p>لا توجد تعديلات بعد.</p></div>';
  } catch (err) { if (onView('log')) el.innerHTML = `<p class="form-error">${esc(errMsg(err))}</p>`; }
}

// ─────────────── الإعدادات ───────────────

function viewSettings(el) {
  const c = A.settings.contact || {};
  const an = A.settings.announcement || {};
  const em = A.settings.emergency || [];
  const duty = A.settings.duty || {};
  el.innerHTML = `
    <div class="panel" style="margin-top:0"><h2>${I('megaphone')}إعلان أعلى الصفحة</h2>
      <form class="form" id="s-an"><div class="toggles"><label><input type="checkbox" name="active" ${an.active ? 'checked' : ''}>إظهار الإعلان</label></div>
        <label class="field"><span>نص الإعلان</span><textarea class="input" name="text" maxlength="300">${esc(an.text || '')}</textarea></label>
        <label class="field"><span>رابط <em>(اختياري)</em></span><input class="input" name="link" dir="ltr" value="${esc(an.link || '')}"></label>
        <button class="btn btn-primary">حفظ</button></form></div>
    <div class="panel"><h2>${I('phone')}أرقام الطوارئ في الصفحة الرئيسية</h2>
      <form class="form" id="s-em"><div id="em-rows" class="form">${em.map((e) => emRow(e)).join('')}</div>
        <div class="toolbar"><button class="btn btn-ghost" type="button" id="em-add">${I('plus', 'sm')}رقم</button><button class="btn btn-primary">حفظ</button></div></form></div>
    <div class="panel"><h2>${I('pin')}الصيدليات المناوبة</h2>
      <form class="form" id="s-duty">
        <p class="muted" style="margin:0">اختر صيدليات المناوبة وتاريخ بدايتها ونهايتها، فتظهر للزوار في أعلى الرئيسية وفي صفحة الصيدليات، وتختفي وحدها بعد آخر يوم.</p>
        <div class="form-grid two">
          <label class="field"><span>من تاريخ</span><input class="input" type="date" name="from" value="${esc(duty.from || '')}"></label>
          <label class="field"><span>إلى تاريخ <em>(اختياري)</em></span><input class="input" type="date" name="to" value="${esc(duty.to || '')}"></label>
        </div>
        <label class="field"><span>ملاحظة للزوار <em>(اختياري)</em></span><input class="input" name="note" maxlength="120" value="${esc(duty.note || '')}" placeholder="مثال: مناوبة هذا الأسبوع"></label>
        <label class="field"><span>رابط جدول المناوبة <em>(مجموعة واتساب أو صفحة فيسبوك، اختياري)</em></span><input class="input" name="link" dir="ltr" value="${esc(duty.link || '')}" placeholder="https://chat.whatsapp.com/…"></label>
        ${Object.keys(duty.days || {}).length ? `<p class="muted" style="margin:0">📅 أيام مجدولة: ${Object.entries(duty.days).sort().map(([k, v]) => `${esc(k.slice(5).replace('-', '/'))} (${fmtNum(v.length)})`).join('، ')}. احفظ كل يوم أو مدى بصيدلياته فيتبدّل العرض وحده.</p>` : ''}
        <div class="field"><span>الصيدليات المناوبة</span><div id="duty-chosen"></div>
          <input class="input" id="duty-q" placeholder="ابحث باسم الصيدلية أو رقمها لإضافتها" autocomplete="off"><div id="duty-res"></div></div>
        <div class="toolbar"><button class="btn btn-primary">حفظ</button><button class="btn btn-ghost" type="button" id="duty-off">إيقاف العرض</button></div></form></div>
    <div class="panel"><h2>${I('list')}ترقيم البطاقات</h2><div id="s-num"><p class="muted">جارٍ الحساب…</p></div></div>
    <div class="panel"><h2>${I('flag')}«الرقم خطأ» من رسالة الزائر</h2>
      <form class="form" id="s-flag">
        <p class="muted" style="margin:0">من يصله واتساب من الدليل بالخطأ يضغط «الرقم خطأ»: يصلك بلاغ فوراً في «البلاغات». عند التفعيل يُخفى الرقم عن الزوار مؤقتاً (حتى 7 أيام) ولو كان رقم البطاقة الوحيد، إلى أن تحذفه أو تؤكده. ولا يُخفى رقم أكّدتَ صحته خلال 30 يوماً.</p>
        <div class="toggles"><label><input type="checkbox" name="hold" ${(A.settings.flag || {}).hold === false ? '' : 'checked'}>إخفاء الرقم مؤقتاً عند طلب حذفه</label></div>
        <button class="btn btn-primary">حفظ</button></form></div>
    <div class="panel"><h2>${I('wa')}وسائل التواصل مع الدليل</h2>
      <form class="form-grid two" id="s-ct">
        <label class="field"><span>واتساب (دولي بدون +)</span><input class="input" name="whatsapp" dir="ltr" value="${esc(c.whatsapp || '')}"></label>
        <label class="field"><span>إنستغرام (اسم المستخدم)</span><input class="input" name="instagram" dir="ltr" value="${esc(c.instagram || '')}"></label>
        <label class="field"><span>إكس / تويتر (اسم المستخدم)</span><input class="input" name="x" dir="ltr" value="${esc(c.x || '')}"></label>
        <label class="field"><span>تلغرام (اسم المستخدم)</span><input class="input" name="telegram" dir="ltr" value="${esc(c.telegram || '')}"></label>
        <label class="field full"><span>فيسبوك (رابط)</span><input class="input" name="facebook" dir="ltr" value="${esc(c.facebook || '')}"></label>
        <label class="field full"><span>مجموعة فيسبوك (رابط)</span><input class="input" name="fbgroup" dir="ltr" value="${esc(c.fbgroup || '')}" placeholder="https://www.facebook.com/groups/…"></label>
        <label class="field full"><span>قناة واتساب (رابط)</span><input class="input" name="wachannel" dir="ltr" value="${esc(c.wachannel || '')}" placeholder="https://whatsapp.com/channel/…"></label>
        <label class="field full"><span>UpScrolled (رابط)</span><input class="input" name="upscrolled" dir="ltr" value="${esc(c.upscrolled || '')}" placeholder="https://upscrolled.com/@…"></label>
        <div class="full"><button class="btn btn-primary">حفظ</button></div></form></div>
    <div class="panel"><h2>${I('settings')}تغيير كلمة المرور</h2>
      <form class="form-grid two" id="s-pw"><label class="field"><span>كلمة المرور الجديدة (8 أحرف على الأقل)</span>${pwInput('name="password" minlength="8" required autocomplete="new-password"')}</label>
        <div class="field" style="align-self:end"><button class="btn btn-primary">تحديث</button></div></form></div>
    <div class="panel" id="s-bio"><h2>${FP()}الدخول بالبصمة</h2><p class="muted">…</p></div>`;
  renderBioPanel();
  const saveSetting = async (key, value) => {
    try {
      await rest('settings?on_conflict=key', { method: 'POST', body: { key, value, is_public: true }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
      setLocal(key, value);
      cache.later();
      toast('تم الحفظ ✓ — يظهر للزوار خلال دقائق');
    } catch (err) { toast(errMsg(err), true); }
  };
  numbersPanel($('#s-num'));
  $('#s-flag').onsubmit = (e) => { e.preventDefault(); saveSetting('flag', { hold: new FormData(e.target).has('hold') }); };
  $('#s-an').onsubmit = (e) => { e.preventDefault(); const fd = new FormData(e.target); saveSetting('announcement', { active: fd.has('active'), text: fd.get('text').trim(), link: fd.get('link').trim() }); };
  // اسم مستخدم من «@name» أو رابط (x.com/name · t.me/name) ← name
  const handle = (v) => String(v || '').trim().replace(/^https?:\/\/(www\.)?(x\.com|twitter\.com|t\.me)\//i, '').replace(/^@/, '').split(/[/?#]/)[0].trim();
  // رقم واتساب الدليل بالصيغة الدولية: 09… أو +963… أو 00963… كلها تصير 9639… (كان «09…» يُحفظ كما هو فلا يفتح الرابط)
  const intl = (v) => { const p = normalizePhone(v); return isMobile(p) ? intlNumber(p) : toLatinDigits(v).replace(/\D/g, '').replace(/^00/, ''); };
  $('#s-ct').onsubmit = (e) => { e.preventDefault(); const fd = new FormData(e.target); saveSetting('contact', { whatsapp: intl(fd.get('whatsapp')), instagram: fd.get('instagram').replace(/^@/, '').trim(), x: handle(fd.get('x')), telegram: handle(fd.get('telegram')), facebook: fd.get('facebook').trim(), upscrolled: fd.get('upscrolled').trim(), wachannel: fd.get('wachannel').trim(), fbgroup: fd.get('fbgroup').trim() }); };
  // الصيدليات المناوبة: تُخزَّن معرّفاتها في الإعداد العام duty ويعرضها الدليل بين تاريخي البداية والنهاية
  let dutyIds = (duty.ids || []).filter((id) => A.byId.has(id));
  const dutyDraw = () => {
    $('#duty-chosen').innerHTML = dutyIds.map((id) => { const r = A.byId.get(id); return `<div class="phone-row" style="margin-bottom:6px"><div class="num" style="flex:1"><b>${esc(r.name)}</b><span class="kind">${esc(r.area || '')} ${phonesHtml(r)}</span></div><button class="icon-btn" type="button" data-duty-rm="${id}" aria-label="إزالة">${I('x', 'sm')}</button></div>`; }).join('')
      || '<p class="muted" style="margin:0 0 8px">لم تُختر صيدلية بعد.</p>';
  };
  dutyDraw();
  $('#duty-q').oninput = (e) => {
    const q = e.target.value.trim();
    const rows = q ? searchRows(q).filter((r) => r.status === 'approved' && !dutyIds.includes(r.id)).slice(0, 8) : [];
    $('#duty-res').innerHTML = rows.length ? `<div class="pick-list">${rows.map((r) => `<button type="button" data-duty-add="${r.id}">${esc(r.name)}<small>${esc(catName(r.category_id))}${r.area ? ' · ' + esc(r.area) : ''}</small></button>`).join('')}</div>` : '';
  };
  $('#s-duty').onclick = (e) => {
    const add = e.target.closest('[data-duty-add]');
    const rm = e.target.closest('[data-duty-rm]');
    if (add) { dutyIds.push(Number(add.dataset.dutyAdd)); $('#duty-q').value = ''; $('#duty-res').innerHTML = ''; dutyDraw(); }
    if (rm) { dutyIds = dutyIds.filter((id) => id !== Number(rm.dataset.dutyRm)); dutyDraw(); }
  };
  $('#s-duty').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    // الرابط وحده يكفي (يظهر زر الجدول دون قائمة)، ولا يُقبل إلا واتساب أو فيسبوك
    const rawLink = String(fd.get('link') || '').trim();
    const link = safeUrl(rawLink);
    let host = '';
    try { host = link ? new URL(link).hostname.replace(/^(www|m)\./, '') : ''; } catch { /* ignore */ }
    if (rawLink && !['chat.whatsapp.com', 'wa.me', 'whatsapp.com', 'facebook.com', 'fb.com', 'fb.me'].includes(host)) return toast('الرابط يجب أن يكون لمجموعة واتساب أو صفحة فيسبوك', true);
    if (!dutyIds.length && !link) return toast('اختر صيدلية واحدة على الأقل، أو ضع رابط الجدول، أو اضغط «إيقاف العرض»', true);
    const today = dayDam();
    const from = fd.get('from') || today;
    const to = fd.get('to') || from;
    if (to < from) return toast('تاريخ النهاية قبل البداية', true);
    // كل يوم في المدى يُحفظ بصيدلياته في days فيتبدّل العرض وحده يومياً؛ الأيام الماضية تُحذف
    // الأيام المجدولة تُقرأ من القاعدة الآن: لائحة أُدخلت من جهاز آخر أو من الجلسة لا تُمحى
    let cur;
    try { const [x] = await rest('settings?key=eq.duty&select=value'); cur = (x && x.value) || {}; } catch (err) { return toast(errMsg(err), true); }
    const days = {};
    for (const [k, v] of Object.entries(cur.days || {})) if (k >= today) days[k] = v;
    if (dutyIds.length) for (let i = 0, d = from; d <= to && i < 31; d = dayShift(from, ++i)) days[d] = dutyIds;
    saveSetting('duty', { from, to, ids: dutyIds, note: fd.get('note').trim(), link, days });
  };
  $('#duty-off').onclick = async () => {
    if (!(await confirmBox('إيقاف عرض الصيدليات المناوبة؟ تُحذف القائمة وكل الأيام المجدولة ورابط الجدول.', { ok: 'إيقاف', danger: true }))) return;
    dutyIds = []; dutyDraw(); $('#s-duty [name=link]').value = ''; saveSetting('duty', { ids: [], link: '', days: {} }); };
  $('#em-add').onclick = () => $('#em-rows').insertAdjacentHTML('beforeend', emRow({}));
  $('#em-rows').onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) b.closest('.ph').remove(); };
  $('#s-em').onsubmit = (e) => {
    e.preventDefault();
    const list = $$('#em-rows .ph').map((r) => ({ icon: r.querySelector('[name=icon]').value.trim(), name: r.querySelector('[name=name]').value.trim(), number: toLatinDigits(r.querySelector('[name=number]').value).trim() })).filter((x) => x.name && x.number);
    saveSetting('emergency', list);
  };
  $('#s-pw').onsubmit = async (e) => {
    e.preventDefault();
    const pw = new FormData(e.target).get('password');
    try {
      await api('/auth/v1/user', { method: 'PUT', body: { password: pw } });
      e.target.reset();
      // البصمة تحفظ كلمة المرور القديمة: تُبطل، ويُملأ نموذج إعادة تفعيلها بالجديدة فيكفي زر وبصمة
      if (bio.ready()) { bio.drop(); renderBioPanel(pw); toast('تم تغيير كلمة المرور ✓ — اضغط «تفعيل البصمة» لتعمل بالكلمة الجديدة'); }
      else toast('تم تغيير كلمة المرور ✓');
    } catch (err) { toast(errMsg(err), true); }
  };
}

/** قسم «الدخول بالبصمة» في الإعدادات: حالته على هذا الجهاز، وتفعيله بكلمة المرور الحالية، وإيقافه */
async function renderBioPanel(prefill = '') {
  const el = $('#s-bio');
  if (!el) return;
  const head = `<h2>${FP()}الدخول بالبصمة</h2>`;
  if (bio.ready()) {
    el.innerHTML = `${head}<p class="muted">مفعّل على هذا الجهاز ✓. حين يُطلب الدخول اضغط «الدخول بالبصمة» وضع إصبعك.</p>
      <button class="btn btn-soft" type="button" id="bio-off">إيقاف البصمة على هذا الجهاز</button>`;
    $('#bio-off').onclick = async () => {
      if (!(await confirmBox('إيقاف الدخول بالبصمة على هذا الجهاز؟ يبقى الدخول بكلمة المرور كما هو.', { ok: 'إيقاف' }))) return;
      bio.off();
      toast('أُوقف الدخول بالبصمة على هذا الجهاز');
      renderBioPanel();
    };
    return;
  }
  const ok = await bio.supported();
  if ($('#s-bio') !== el) return; // تغيّرت الشاشة أثناء الانتظار
  if (!ok) {
    el.innerHTML = `${head}<p class="muted">هذا المتصفح لا يدعم الدخول بالبصمة. البديل: اسمح للمتصفح بحفظ كلمة المرور حين يعرض ذلك، فيملؤها لك في المرة القادمة.</p>`;
    return;
  }
  el.innerHTML = `${head}<form class="form-grid two" id="bio-on">
      <label class="field"><span>كلمة المرور الحالية (مرة واحدة للتفعيل)</span>${pwInput('name="password" required autocomplete="current-password"')}</label>
      <div class="field" style="align-self:end"><button class="btn btn-primary">${FP('sm')}تفعيل البصمة</button></div>
      <p class="hint full">تُحفظ كلمة المرور مشفّرة على هذا الجهاز وحده، ولا تُفتح إلا ببصمتك.</p></form>`;
  if (prefill) $('#bio-on [name=password]').value = prefill;
  $('#bio-on').onsubmit = async (e) => {
    e.preventDefault();
    const pw = new FormData(e.target).get('password');
    const btn = e.target.querySelector('.btn-primary');
    btn.disabled = true;
    try {
      const key = await bio.key(); // البصمة أولاً ما دامت ضغطة الزر حديثة (بعض المتصفحات ترفضها بعد انتظار الشبكة)
      await auth.check(pw);
      await bio.seal(key, pw);
      toast('تم تفعيل الدخول بالبصمة ✓');
      renderBioPanel();
    } catch (err) {
      btn.disabled = false;
      toast(bioMsg(err), true);
    }
  };
}

/** يوم + عدد أيام (YYYY-MM-DD) */
const dayShift = (d, days) => new Date(Date.parse(`${d}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
function emRow(e) {
  return `<div class="ph" style="display:flex;gap:8px"><input class="input emoji-in" name="icon" value="${esc(e.icon || '☎️')}"><input class="input" name="name" placeholder="الاسم" value="${esc(e.name || '')}" style="flex:1 1 96px;min-width:96px"><input class="input" name="number" dir="ltr" placeholder="الرقم" value="${esc(e.number || '')}" style="flex:0 1 130px;min-width:64px"><button class="icon-btn" type="button" data-rm aria-label="إزالة">${I('x', 'sm')}</button></div>`;
}

// ─────────────── أضف من رسالة / أرسل بطاقة إلى مكانها ───────────────
// أول سطر فيه غرض: بلا تحية ولا دعاء ولا رموز
const HELLO = /^(?:(?:و?السلام عليكم(?: و ?رحمة الله)?(?: وبركاته)?|يا ?[أا]?جبار|يا ?رزاق|يا ?كريم|يا ?رب|بسم الله(?: الرحمن الرحيم)?|مرحبا|صلوا على (?:النبي|محمد)|و?بالله نستعين|العرض رقم \d+|حماة(?=\s*$)|للبيع)[\s،.!…:-]*)+/;
const titleOf = (t) => t.split('\n').map((l) => l.replace(/[^\p{L}\p{M}\p{N}\s+،.\/()-]+/gu, ' ').replace(/(?:\+|00)?\d[\d ]{7,}.*$/, '').replace(/[\uFE00-\uFE0F]/g, '').replace(/(?:ال|لل)?تواصل(?: ع| على)?[\s.]*$/, '').replace(/\s+/g, ' ').trim().replace(HELLO, '').trim()).find((l) => l.length > 1)?.slice(0, 60) || '';
// الوجهات: بطاقة مرشح، وكل ما تعرضه البرامج في dest() (label وfields وadd). id = بطاقة موجودة تملأ الخانات.
function sendDialog(id, text) {
  const r = id ? A.byId.get(id) : null;
  const dests = P.hook('dest').flat();
  const F = { title: 'العمل أو الاسم', area: 'الحي أو القرية (اختياري)', from: 'من (فارغ = حماة المدينة)', to: 'إلى (فارغ = حماة المدينة)' };
  const mob = r ? (r.phones || []).find(isMobile) || (r.phones || [])[0] || '' : '';
  const sh = openSheet(r ? `أرسل «${esc(r.name)}» إلى…` : 'أضف من رسالة', `<form id="send-form" style="display:grid;gap:8px">
    <textarea name="note" class="input" rows="4" maxlength="1500" placeholder="الصق رسالة واتساب أو الإعلان"></textarea>
    <select name="dest" class="input"><option value="">بطاقة في الدليل (مرشح)</option>${dests.map((d, i) => `<option value="${i}">${esc(d.label)}</option>`).join('')}</select>
    <input name="phone" class="input" dir="ltr" inputmode="tel" placeholder="09xxxxxxxx" value="${esc(mob)}">
    ${Object.entries(F).map(([k, t]) => `<input name="${k}" class="input" maxlength="60" placeholder="${t}">`).join('')}
    <p class="muted">الوجهة تُختار من النص ويمكنك تغييرها. إعلانات البرامج تُنشر فوراً، والبطاقة تُحفظ مرشحاً.</p>
    <button class="btn btn-primary">متابعة</button></form>`);
  const f = sh.querySelector('#send-form'); const fe = f.elements;
  if (r) { fe.title.value = r.name.slice(0, 60); fe.area.value = r.area || ''; }
  const show = () => { const d = dests[fe.dest.value]; for (const k in F) fe[k].hidden = d ? !d.fields.includes(k) : !(k === 'title' || k === 'area'); };
  show();
  let picked = false;   // اختيارك لا يغيّره النص بعده
  fe.dest.onchange = () => { picked = true; show(); };
  // الوجهة والعنوان والحي من نص الرسالة وحدها
  const guess = () => {
    if (r) return;
    const t = fe.note.value;
    if (!picked) { const i = dests.findIndex((d) => d.match && d.match.test(t)); fe.dest.value = i < 0 ? '' : String(i); show(); }
    const d = dests[fe.dest.value];
    if (d && d.fields.includes('title') && !fe.title.dataset.own) fe.title.value = titleOf(t);
    const m = t.match(/حي\s+(\S+)/); if (m && !fe.area.dataset.own) fe.area.value = m[1].replace(/[.،,]$/, '');
  };
  for (const k of ['title', 'area']) fe[k].oninput = () => { fe[k].dataset.own = '1'; };
  fe.note.oninput = () => {
    guess();
    const m = toLatinDigits(fe.note.value).replace(/(\d)[ -](?=\d)/g, '$1').match(/(?:\+?963|00963|0)9\d{8}/);
    if (m && !r) fe.phone.value = normalizePhone(m[0]);
  };
  if (text) { fe.note.value = text; fe.note.oninput(); }
  f.onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(['note', 'phone', 'title', 'area', 'from', 'to'].map((k) => [k, fe[k].value.trim()]));
    v.phone = v.phone ? normalizePhone(toLatinDigits(v.phone)) : '';
    const d = dests[fe.dest.value];
    if (!d) {
      const old = v.phone && A.listings.find((x) => x.status !== 'rejected' && (x.phones || []).includes(v.phone));
      if (old) { toast(`الرقم موجود في «${old.name}»`); editListing(old.id); return; }
      // الواضح (اسم ورقم وغير موجود) يُحفظ مرشحاً مباشرة، وغيره يُفتح لتكمله
      const go = f.querySelector('button'); go.disabled = true;
      try {
        const { kit, near } = await adTools();
        const p = v.note && !v.title ? kit.plan(kit.parse(v.note), near, { excluded: A.exSet }) : null;
        if (p && p.action === 'new' && p.body.name && p.body.phones.length && p.body.category_id) {
          const [row] = await rest('listings', { method: 'POST', body: p.body, headers: rep });
          upsertLocal(row); closeSheet(); toast(`أُضيف مرشحاً: ${row.name} #${row.id}`); reroute(); return;
        }
        if (p && p.row) { closeSheet(); toast('له بطاقة: راجعها'); editListing(p.row.id); return; }
        const b = p && p.body ? p.body : {};
        editListing(null, { ...b, name: v.title || b.name || '', area: v.area || b.area || null, phones: v.phone ? [v.phone] : b.phones || [], admin_note: b.admin_note || v.note });
      } catch (er) { toast(errMsg(er), true); go.disabled = false; }
      return;
    }
    if (!/^09\d{8}$/.test(v.phone)) { toast('يلزم رقم جوال 09xxxxxxxx', true); return; }
    const btn = f.querySelector('button'); btn.disabled = true;
    try {
      const r = await d.add(v);
      if (r.ok) { toast('نُشر الإعلان ✓'); closeSheet(); } else { toast(r.error === 'dup' ? 'لم يُنشر: مكرر' : 'تحقق من الرقم والخانات', true); btn.disabled = false; }
    } catch (er) { toast(errMsg(er), true); btn.disabled = false; }
  };
}

// ─────────────── عام ───────────────

document.addEventListener('click', (e) => {
  if (!A.me) return;
  const own = e.target.closest('[data-tok]');
  if (own) registerOwnerLink(Number(own.dataset.owner), own.dataset.ph, own.dataset.tok);
  const ed = e.target.closest('[data-edit]');
  if (ed) { e.preventDefault(); editListing(Number(ed.dataset.edit)); return; }
  const sd = e.target.closest('[data-send]');
  if (sd) { e.preventDefault(); if (Number(sd.dataset.send)) sendDialog(Number(sd.dataset.send)); else openAdd(''); return; }
  if (P.hook('click', e).length) return;
  const pg = e.target.closest('[data-prog]');
  if (pg) { e.preventDefault(); const [id, n] = pg.dataset.prog.split(':'); const r = A.byId.get(Number(n)); const p = progList().find((x) => x.id === id); if (r && p) progSheet(p, r); return; }
  const mg = e.target.closest('[data-mergerow]');
  if (mg) { e.preventDefault(); mergeDialog(Number(mg.dataset.mergerow)); return; }
  const dl = e.target.closest('[data-delrow]');
  if (dl) { e.preventDefault(); deleteListing(Number(dl.dataset.delrow)); }
});

// البرامج المستقلة (programs.js، docs/PROGRAMS.md): كل شاشة في مجلد برنامجها. دوالها: view(el)، shown(الشاشة)، ready()، still()، counts()،
// rowOps(r) وclick(e) لزر في صف البطاقة، task() وquick() في «الإدارة»، dest() وجهات «أضف من رسالة»، progs(el) في «البرامج»، backup() في النسخة الكاملة
/** بوابات البرنامج: شريط سفلي فوق شريط الإدارة كشريط «الفرسان» (طلب مجيد 31/12). items: [[مفتاح، أيقونة، اسم، عدد]]، وبلا وسيط يُزال */
function gates(items, at, pick) {
  let nav = $('#gates');
  document.body.classList.toggle('has-gates', !!items);
  if (!items) { if (nav) nav.remove(); return; }
  if (!nav) { nav = Object.assign(document.createElement('nav'), { id: 'gates', className: 'gates' }); nav.setAttribute('aria-label', 'بوابات البرنامج'); $('.shell').append(nav); }
  nav.innerHTML = items.map(([k, ic, l, n]) => `<button type="button" data-g="${k}" aria-current="${k === at}"><span>${ic}</span>${l}${n ? `<b>${fmtNum(n)}</b>` : ''}</button>`).join('');
  nav.onclick = (e) => { const b = e.target.closest('[data-g]'); if (b) pick(b.dataset.g); };
}

const P = loadPrograms('admin', {
  $, $$, I, A, api, rpc, toast, errMsg, confirmBox, openSheet, closeSheet, filterRows, fmtDate, saveCsv, onView, hubCounts, ownerToken, registerOwnerLink, gates,
}, (id) => {
  // ملف وصل متأخراً (شبكة بطيئة): تُعاد شاشته، أو الشاشة التي تعرض ما عنده (الوارد والبرامج…) ما دمت لا تكتب فيها
  if (!A.me || !$('#content')) return;
  const { view } = PROGRAMS[id];
  if (view ? onView(view[0]) : !typed && !sheet && ['wared', 'progs', 'add', 'dash'].some(onView)) reroute();
});

start();

// العودة إلى التطبيق بعد دقيقة أو أكثر: تحديث تفاضلي خفيف، لأن أصحاب الأرقام يردّون من رابط الموافقة والتطبيق في الخلفية.
// تُحدَّث الأعداد دائماً، ولا تُعاد إلا الشاشة الرئيسية (غيرها قد يكون فيه بحث أو كتابة فلا نمسحها؛ تتحدّث عند فتحها التالي)
let lastSync = Date.now();
async function resync() {
  if (!A.me || resync.busy || Date.now() - lastSync < 60000) return;
  resync.busy = true;
  try {
    await loadAll(A.listings);
    lastSync = Date.now();
    cache.later();
    renderNavCounts();
    const v = location.hash.slice(1).split('?')[0];
    if (v === 'dash' && !document.querySelector('.sheet, dialog[open]')) reroute();
  } catch { /* انقطاع الاتصال: نبقى على ما عندنا */ } finally { resync.busy = false; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') cache.save(); else resync(); });
setInterval(() => { if (document.visibilityState === 'visible') resync(); }, 90000);   // الشارة الحمراء تتحدّث وأنت فاتح الإدارة، بلا إغلاق وفتح
