// دليل حماة — لوحة الإدارة
import {
  request, ApiError, esc, fmtNum, store, debounce, normalizePhone, toLatinDigits, formatPhone, isMobile, waHref, telHref, timeAgo, normalize, safeUrl, distance,
} from './core.js';
import { SearchIndex } from './search.js';

const ICONS = '/assets/img/icons.svg';
const I = (name, cls = '') => `<svg class="ico ${cls}" aria-hidden="true"><use href="${ICONS}#${name}"/></svg>`;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const SESSION_KEY = 'dh:admin-session';
const PAGE = 60;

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
  /** الدخول بكلمة المرور فقط: تعيد القاعدة معرّف الحساب المطابق (ولا تعيده إلا لكلمة صحيحة) ثم نطلب الجلسة */
  async login(password) {
    let id;
    try {
      id = await request('/rest/v1/rpc/admin_login_hint', { method: 'POST', body: { p_password: password } });
    } catch (e) {
      if (/too_many_attempts/.test(e.message || '')) throw new ApiError('محاولات كثيرة خاطئة. انتظر 15 دقيقة ثم أعد المحاولة.', 429);
      throw e;
    }
    if (!id) throw new ApiError('كلمة المرور غير صحيحة.', 400);
    const r = await request('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: id, password } });
    this.save(r);
  },
  async refresh() {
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

function sessionExpired() {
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
    if (e.status === 400 || e.status === 401) sessionExpired();
    throw e;
  }
  const t0 = performance.now();
  try {
    const out = await request(path, { ...opts, token });
    perf.push({ at: new Date(), m: opts.method || 'GET', path: path.replace('/rest/v1/', '').slice(0, 60), ms: Math.round(performance.now() - t0), ok: true });
    return out;
  } catch (e) {
    perf.push({ at: new Date(), m: opts.method || 'GET', path: path.replace('/rest/v1/', '').slice(0, 60), ms: Math.round(performance.now() - t0), ok: false });
    if (e.status === 401 && retry) {
      try { await auth.refresh(); } catch { sessionExpired(); throw e; }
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
  me: null, listings: [], byId: new Map(), cats: [], catById: new Map(), areas: [], settings: {}, stats: null, reports: [], excluded: [], exSet: new Set(), rev: 0, sorted: null, admins: [], inboxTab: 'cand', candTab: 'todo', candQ: '', candSel: new Set(), idxDirty: false, pendLimit: {},
  index: new SearchIndex(), f: { q: '', cat: '', status: 'approved', flag: '', area: '', sort: 'new' }, selected: new Set(), page: 0, reportTab: 'open',
};

function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg;
  t.style.background = bad ? 'var(--danger)' : '';
  t.style.color = bad ? '#fff' : '';
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2600);
}

function errMsg(e) {
  const m = (e && e.message) || '';
  if (/duplicate key/.test(m)) return 'القيمة موجودة مسبقاً';
  if (/violates foreign key/.test(m)) return 'لا يمكن الحذف لارتباطه ببيانات أخرى';
  if (/forbidden|permission denied|42501/.test(m)) return 'لا تملك صلاحية هذا الإجراء';
  if (/Failed to fetch|NetworkError/.test(m)) return 'تعذّر الاتصال بالخادم';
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
  return { i: r.id, n: r.name, c: r.category_id, p: r.phones, a: r.area, d: r.address, e: [r.description, r.admin_note, r.submitter_name].filter(Boolean).join(' '), t: r.tags, k: 0, _row: r };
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

async function loadAll(base) {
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
  applyData({ listings, cats, areas, settings: Object.fromEntries(settings.map((s) => [s.key, s.value])), stats, reports, excluded });
}

async function refreshStats() {
  try { A.stats = await rpc('admin_stats'); renderNavCounts(); } catch { /* ignore */ }
}

// فهرس البحث يُعاد بناؤه عند أول بحث فقط، لا مع كل موافقة (كان يبطّئ الموافقة والضم)
function ensureIndex() { if (A.idxDirty) buildIndex(); }
function upsertMany(rows) {
  for (const row of rows) {
    const old = A.byId.get(row.id);
    if (old) A.listings[A.listings.indexOf(old)] = row; else A.listings.push(row);
    A.byId.set(row.id, row);
  }
  A.idxDirty = true;
  A.rev++;
  cache.later();
}
function upsertLocal(row) { upsertMany([row]); }
function removeMany(ids) {
  const gone = new Set(ids);
  A.listings = A.listings.filter((r) => !gone.has(r.id));
  gone.forEach((id) => A.byId.delete(id));
  A.idxDirty = true;
  A.rev++;
  cache.later();
}
function removeLocal(id) { removeMany([id]); }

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
      <div><h1>تسجيل الدخول</h1><p>هذه الصفحة مخصصة لفريق إدارة الدليل.</p></div>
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

const VIEWS = [
  ['fajr', 'الحملة', 'moon'],
  ['cands', 'الأرقام الواردة', 'inbox'],
  ['listings', 'البرنامج العام', 'list'],
  ['dash', 'الإدارة', 'chart'],
  ['quality', 'جودة البيانات', 'check'],
  ['-'],
  ['cats', 'التصنيفات', 'grid'],
  ['areas', 'الأحياء', 'pin'],
  ['io', 'استيراد وتصدير', 'download'],
  ['excl', 'الأرقام المستبعدة', 'x'],
  ['log', 'سجل التعديلات', 'history'],
  ['tasbih', 'المسبحة', 'heart'],
  ['settings', 'الإعدادات', 'settings'],
];

// الشريط السفلي: ست شاشات (المسبحة بوابة مستقلة منذ v1.24.1). الصفحات الثانوية (جودة، تصنيفات، أحياء…) تتبع «الإدارة».
const TABS = [
  ['fajr', 'الحملة', 'moon'],
  ['cands', 'الأرقام', 'inbox'],
  ['listings', 'البرنامج', 'list'],
  ['dash', 'الإدارة', 'chart'],
  ['tasbih', 'المسبحة', 'heart'],
  ['preview', 'المعاينة', 'eye'],
];
const TAB_OF = { quality: 'dash', cats: 'dash', areas: 'dash', io: 'dash', excl: 'dash', log: 'dash', settings: 'dash' };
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
    <nav class="tabbar" id="tabbar" aria-label="الشاشات">${TABS.map(([k, l, ic]) => (k === 'preview'
    ? `<a href="/?preview=visitor" data-tab="${k}">${I(ic)}<span>${l}</span></a>`
    : `<a href="#${k}" data-tab="${k}">${I(ic)}<span>${l}</span><b class="n" data-count="${k}" hidden></b></a>`)).join('')}</nav>
    <div class="main">
      <header class="bar"><button class="icon-btn menu" type="button" id="menu" aria-label="القائمة">${I('menu')}</button><h1 id="title"></h1><div id="bar-actions" style="display:flex;gap:8px"></div></header>
      <div class="fj-full" id="fj-wrap" hidden></div>
      <div class="content" id="content"></div>
    </div>
  </div>`;
  const side = $('#side');
  const scrim = $('#scrim');
  const closeMenu = () => { side.classList.remove('open'); scrim.hidden = true; };
  $('#menu').addEventListener('click', () => { side.classList.add('open'); scrim.hidden = false; });
  scrim.addEventListener('click', closeMenu);
  $('#nav').addEventListener('click', closeMenu);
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
  const cands = A.listings.filter(isCand).length;
  const reqs = A.listings.filter((r) => isCand(r) && r.source === 'public' && !isSent(r)).length;   // مرشحون أرسلهم الزوار ولم يُراسَل أصحابهم
  // الشارة الحمراء = عدد المرشحين (كل بطاقة قيد المراجعة)؛ البلاغات تظهر داخل «الأرقام»
  const reps = s.reports_open || 0, rq = cands;
  $$('[data-count="cands"]').forEach((el) => { el.hidden = !rq; el.textContent = fmtNum(rq); el.classList.remove('soft'); });
  $$('#tabbar a[data-tab="cands"]').forEach((a) => a.setAttribute('href', reqs ? '#cands?tab=todo' : reps ? '#cands?tab=rep' : '#cands'));
  try { if (navigator.setAppBadge) { if (rq) navigator.setAppBadge(rq); else navigator.clearAppBadge(); } } catch { /* غير مدعوم */ }
  postFajr();
  $$('[data-count="listings"]').forEach((el) => { el.hidden = !s.approved; el.textContent = fmtNum(s.approved || 0); el.classList.add('soft'); });
}

/** روابط سريعة من الدليل العام: ‎#edit/12 يفتح تعديل النشاط، و‎#new يفتح نشاطاً جديداً (مع ‎#new?name=…&phone=…) */
function deepLink() {
  const [head, query = ''] = location.hash.slice(1).split('?');
  const [v, arg] = head.split('/');
  if (v !== 'edit' && v !== 'new' && v !== 'rm' && v !== 'sig') return null;
  const q = new URLSearchParams(query);
  if (v === 'rm') return { v, id: Number(q.get('l')) || null, phone: normalizePhone(q.get('p') || '') };
  // ‎#sig?l=ID&p=الرقم&k=ok|edit|rm: رابط رسالة واتساب التي يرسلها صاحب الرقم من رقمه (v1.14.0): تأكيد أن الطلب من صاحب الرقم
  if (v === 'sig') return { v, id: Number(q.get('l')) || null, phone: normalizePhone(q.get('p') || ''), kind: ['ok', 'edit', 'rm'].includes(q.get('k')) ? q.get('k') : null };
  return { v, id: Number(arg) || null, preset: { name: (q.get('name') || '').slice(0, 160), phones: q.get('phone') ? [normalizePhone(q.get('phone'))] : [] }, quick: q.get('quick') === '1' };
}

function viewDiag(el) {
  $('#title').textContent = 'تشخيص السرعة';
  const rows = [...perf.rows].reverse();
  el.innerHTML = `<div class="panel"><p class="muted" style="margin-top:0">أزمنة آخر الطلبات من جوالك إلى الخادم (بالميلي ثانية). نفّذ الإجراء البطيء ثم ارجع هنا وصوّر الشاشة.</p>
    <p>عدد الأنشطة المحمّلة: <b>${fmtNum(A.listings.length)}</b></p>
    <table class="tbl"><thead><tr><th>الوقت</th><th>الطلب</th><th>المسار</th><th>ms</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${r.at.toLocaleTimeString('en-GB')}</td><td>${r.m}</td><td dir="ltr">${esc(r.path)}</td><td><b${r.ms > 1500 ? ' style="color:var(--danger)"' : ''}>${fmtNum(r.ms)}</b>${r.ok ? '' : ' ✗'}</td></tr>`).join('') || '<tr><td colspan="4">لا طلبات بعد</td></tr>'}</tbody></table>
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
const onView = (v) => (location.hash.slice(1).split('?')[0].split('/')[0] || 'fajr') === v;

function route() {
  if (!$('#content')) return; // شاشة الدخول ظاهرة (بعد الخروج أو انتهاء الجلسة): لا شاشة إدارة لنرسمها
  const dl = deepLink();
  let v = location.hash.slice(1).split('?')[0].split('/')[0] || 'fajr';   // الافتراضية: لوحة الحملة (قرار مجيد 11/12)
  if (dl) v = dl.v === 'rm' || dl.v === 'sig' ? 'cands' : 'listings';
  if (dl && (dl.v === 'rm' || dl.v === 'sig')) A.inboxTab = 'rep';
  if (ALIAS[v]) { if (ALIAS[v][1]) A.inboxTab = ALIAS[v][1]; v = ALIAS[v][0]; }
  if (v === 'diag') return viewDiag($('#content'));
  const def = VIEWS.find((x) => x[0] === v) || VIEWS[1];
  $$('#nav a').forEach((a) => (a.dataset.view === def[0] ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  const tab = TAB_OF[def[0]] || def[0];
  $$('#tabbar a').forEach((a) => (a.dataset.tab === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  $('#title').textContent = def[1];
  $('#bar-actions').innerHTML = '';
  if (def[0] !== 'fajr') showFajr(false);
  const fn = { fajr: viewFajr, dash: viewDash, cands: viewCands, listings: viewListings, quality: viewQuality, cats: viewCats, areas: viewAreas, io: viewIO, excl: viewExcluded, log: viewLog, tasbih: viewTasbih, settings: viewSettings }[def[0]];
  window.scrollTo(0, 0);
  fn($('#content'));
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
window.addEventListener('hashchange', () => { if (A.me) { closeSheet(); route(); } });

async function start() {
  try { sessionStorage.removeItem('dh:preview'); } catch { /* ignore */ }
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
  if (!auth.session) return renderLogin();
  // فتح فوري من النسخة المؤقتة إن وُجدت، والتحديث من الخادم يجري في الخلفية
  const cached = await cache.read();
  const fresh = (async () => {
    // الهوية والبيانات بالتوازي (كانت متتابعة فتضيف زمن اتصال كاملاً عند كل فتح)
    const [me] = await Promise.all([rpc('admin_me'), loadAll(cached && cached.listings)]);
    A.me = me;
    if (!A.me) { dropSession(); return renderLogin('هذا الحساب لا يملك صلاحية الإدارة.'); }
    A.loaded = true; showFajr(onView('fajr'));   // لوحة الحملة تبدأ بعد اكتمال بيانات الدليل لا معها
    cache.later();
  })();
  if (cached && cached.me) {
    A.me = cached.me;
    applyData(cached);
    renderShell();
    route();
    try { await fresh; } catch (e) {
      if (e.status === 401 || e.status === 400) { dropSession(); renderLogin(); }
      return; // انقطاع الاتصال: نبقى على النسخة المؤقتة
    }
    if (!A.me) return;
    renderNavCounts();
    if (!document.querySelector('.sheet') && !onView('fajr')) route(); // شاشة الحملة لا تُعاد رسمها: يُعاد تحميل اللوحة المضمّنة
    return;
  }
  try {
    $('#app').innerHTML = `<div class="boot"><svg class="spin" viewBox="0 0 64 64"><use href="${ICONS}#noria"/></svg></div>`;
    await fresh;
    if (!A.me) return;
    renderShell();
    route();
  } catch (e) {
    if (e.status === 401 || e.status === 400) { dropSession(); return renderLogin(); }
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
  [/(مقهى|كافيه|كافية|كافتيريا)/, /كافيه|مطاعم|مخابز|بن/],
  [/^\s*(مطعم|مطاعم)/, /مطاعم|كافيه|لحوم|مخابز|فنادق|صالات/],
  [/(^|\s)(عقارات|عقاري|للعقارات)/, /عقارات|مكاتب|شركات/],
  [/^\s*فندق/, /فنادق|مطاعم/],
  [/^\s*(مشفى|مستشفى)/, /مستشفيات|عيادات|مراكز|مواد|صيدليات/],
];
const TEMP_NAME = /مراجعة|غير مذكور|تدقيق|مؤقت|؟|\?/;
function reviewIssues(r) {
  const out = [];
  const n = r.name || '';
  const cn = (A.cats.find((c) => c.id === r.category_id) || {}).name || '';
  if (CAT_HINTS.some(([nm, ct]) => nm.test(n) && !ct.test(cn))) out.push('catmis');
  const g = r.address && guessArea(r.address);
  if (r.area && g && g !== r.area && !normalize(r.address).includes(normalize(r.area))) out.push('areamis');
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
  const map = safeUrl(r.map_url) || (r.lat && r.lng ? `https://www.google.com/maps/search/?api=1&query=${r.lat},${r.lng}` : '');
  const ib = (href, ic, label, extra = '') => `<a class="icon-btn" href="${href}" aria-label="${label}" title="${label}" ${extra}>${I(ic, 'sm')}</a>`;
  // رسالة إشعار صاحب الرقم (الصيغة المعتمدة + رابط التعديل/الحذف/الإبلاغ) لأي بطاقة، لا للمرشحين وحدهم
  const mob = (r.phones || []).find(isMobile);
  const tok = mob ? ownerToken() : '';
  const notice = mob ? ib(waHref(mob, CONSENT_MSG(r, ownerLink(tok))), 'megaphone', 'إشعار صاحب الرقم', `target="_blank" rel="noopener" data-owner="${r.id}" data-ph="${esc(mob)}" data-tok="${tok}"`) : '';
  return `${ph ? ib(telHref(ph), 'phone', 'اتصال') : ''}${wa ? ib(waHref(wa), 'wa', 'واتساب', 'target="_blank" rel="noopener"') : ''}${notice}${map ? ib(esc(map), 'map', 'الخريطة', 'target="_blank" rel="noopener"') : ''}`
    + `${ib(`/?l=${r.id}`, 'eye', 'عرض في الدليل')}`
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
  bd.addEventListener('click', closeSheet);
  sh.querySelector('[data-close]').addEventListener('click', closeSheet);
  sheet = { bd, sh };
  sh.focus({ preventScroll: true });
  return sh;
}
function closeSheet() {
  if (!sheet) return;
  const { bd, sh } = sheet;
  bd.classList.remove('show');
  sh.classList.remove('show');
  setTimeout(() => { bd.remove(); sh.remove(); }, 300);
  sheet = null;
  document.documentElement.style.overflow = '';
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sheet && !document.querySelector('dialog[open]')) closeSheet();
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
const inHama = (lat, lng) => inHamaArea(lat, lng); // المدينة والريف: سلمية ومصياف والسقيلبية خارج حدود المدينة وكانت مواقعها تُرفض بصمت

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
  const m1 = u.match(/^\s*(-?\d{1,3}\.\d{3,})[\s,،]+(-?\d{1,3}\.\d{3,})\s*$/) || u.match(/@(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || u.match(/[?&](?:q|query|ll|daddr|destination)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || u.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/);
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
  if (place) out.name = place[1].trim();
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
  const pend = A.listings.filter((r) => r.status === 'pending');
  const t = { todo: pend.filter((r) => isCand(r) && !isSent(r)).length, sent: pend.filter((r) => isCand(r) && isSent(r)).length,
    req: pend.filter((r) => !isCand(r)).length, rep: A.reports.filter((r) => r.status === 'open').length,
    sender: senderReports().length, edit: A.listings.filter(isEdit).length,
    stale: pend.filter((r) => isCand(r) && isSent(r) && (sentDays(r) ?? 0) >= STALE_DAYS).length, verify: A.listings.filter(needVerify).length };
  const task = (href, n, label, hint, ic) => `<a class="task${n ? ' on' : ''}" href="${href}">${I(ic)}<b>${fmtNum(n)}</b><span>${label}<small>${hint}</small></span></a>`;
  el.innerHTML = `
    <div class="panel tasks-panel" style="margin-top:0"><h2>${I('check')}مهام اليوم</h2>
      ${backupAgeDays() === null || backupAgeDays() >= BACKUP_DAYS ? `<div class="warnbox" style="margin-bottom:10px">${I('alert', 'sm')}${backupAgeDays() === null ? 'لم تأخذ نسخة احتياطية من هذا الجهاز بعد.' : `مضى ${fmtNum(backupAgeDays())} يوماً على آخر نسخة احتياطية.`} <a href="#io" style="font-weight:700;color:var(--brand)">خذ نسخة كاملة الآن</a></div>` : ''}
      ${t.todo + t.sent + t.req + t.rep + t.edit ? '' : '<p class="muted" style="margin:0 0 10px">لا شيء ينتظرك الآن 🎉</p>'}
      <div class="tasks">
        ${task('#cands?tab=todo', t.todo, 'مرشحون للمراسلة', 'أرسل لهم رسالة الموافقة', 'wa')}
        ${task('#cands?tab=sent', t.sent, 'بانتظار ردّهم', t.stale ? `منهم ${fmtNum(t.stale)} منذ أكثر من أسبوع: أعد مراسلتهم` : 'انشر من وافق منهم', 'clock')}
        ${task('#cands?tab=rep', t.rep, 'بلاغات', t.sender ? `منها ${fmtNum(t.sender)} من جهاز المرسل لا صاحب الرقم` : 'صحّح أو أخفِ', 'flag')}
        ${t.edit ? task('#cands?tab=edit', t.edit, 'بطاقات عُدّلت', 'أشعر أصحابها بالتعديل', 'edit') : ''}
        ${task('#listings', s.approved, 'منشور في الدليل', 'عدد الأنشطة الظاهرة للزوار', 'list')}
      </div></div>
    <div class="quick-links">
      <a class="btn btn-primary" href="/">${I('external', 'sm')}فتح الدليل العام</a>
      <a class="btn btn-gold" href="#new">${I('plus', 'sm')}نشاط جديد</a>
      <a class="btn btn-soft" href="https://majid.cfd/fajr/admin/" target="_blank" rel="noopener">🌙 متابعة الحملة (مباشر)</a>
    </div>
    <div class="more-links">
      <a href="#quality">${I('check')}جودة البيانات</a><a href="#cats">${I('grid')}التصنيفات</a><a href="#areas">${I('pin')}الأحياء</a>
      <a href="#io">${I('download')}استيراد وتصدير</a><a href="#excl">${I('x')}الأرقام المستبعدة</a><a href="#log">${I('history')}سجل التعديلات</a><a href="#tasbih">${I('heart')}المسبحة</a><a href="#settings">${I('settings')}الإعدادات</a>
    </div>
    <div class="kpis">
      <a class="kpi good" href="#listings"><small>منشور</small><b>${fmtNum(s.approved)}</b></a>
      <a class="kpi ${s.pending ? 'warn' : ''}" href="#pending"><small>طلبات بانتظار المراجعة</small><b>${fmtNum(s.pending)}</b></a>
      <a class="kpi ${s.reports_open ? 'warn' : ''}" href="#reports"><small>بلاغات مفتوحة</small><b>${fmtNum(s.reports_open)}</b></a>
      <a class="kpi" href="#quality"><small>بلا رقم هاتف</small><b>${fmtNum(s.no_phone)}</b></a>
      <a class="kpi" href="#quality"><small>بلا موقع</small><b>${fmtNum(s.no_location)}</b></a>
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
    <div class="panel"><h2>${I('search')}أكثر ما يُبحث عنه</h2>${s.searches.length ? `<div class="toolbar" style="margin:0">${s.searches.map((t) => `<span class="pill">${esc(t.term)} <small style="opacity:.6">${fmtNum(t.hits)}</small></span>`).join('')}</div>` : '<p class="muted">لا توجد بيانات بعد.</p>'}</div>`;
  el.querySelectorAll('[data-term]').forEach((b) => b.addEventListener('click', () => { A.f = { ...A.f, q: b.dataset.term, status: 'all' }; location.hash = 'listings'; }));
}

// ─────────────── طلبات الإضافة ───────────────

/** المرشح: رقم أضافته الإدارة أو استوردته للمراجعة (لم يطلب صاحبه الإضافة). الطلب: ما أرسله الزوار بأنفسهم. */
// كل نشاط قيد المراجعة مرشح، ومنه ما أرسله الزوار (لا قسم منفصل للطلبات منذ v1.23.3)
const isCand = (r) => r.status === 'pending';
const mapOf = (r) => r.map_url || (r.lat != null && r.lng != null ? `https://www.google.com/maps?q=${r.lat},${r.lng}` : '');
const CONSENT_MSG = (r, link) => `السلام عليكم ورحمة الله وبركاته 🌿\nحصلنا على رقمكم باسم «${r.name}»\n${(r.phones || []).length ? `أرقامكم: ${r.phones.join('، ')}\n` : ''}${r.address ? `عنوانكم: ${r.address}\n` : ''}${mapOf(r) ? `موقعكم: ${mapOf(r)}\n` : ''}من تطبيق «دليل حماة بين يديك»،\nفإن كان هناك أي معلومة خاطئة فيمكنكم:\n${r.status === 'pending' ? '✅ الموافقة على نشرها\nأو ' : ''}✏️ تعديلها\nأو 🗑 حذفها\nأو 🚩 إبلاغنا\n${link ? `👈 ${link}` : `بالرد علينا، أو من الموقع: https://dalil-hama.majid.cfd`}\nشاكرين لكم تعاونكم وتفهمكم 🌿`;
/** رابط شخصي لصاحب الرقم (migration 0012): رمز عشوائي 128 بت يوضع في الرسالة، ولا يُسجَّل في القاعدة إلا لحظة فتح واتساب */
const ownerToken = () => b64u.enc(crypto.getRandomValues(new Uint8Array(16)));
const ownerLink = (t) => `${location.origin}/r/#${t}`;
function registerOwnerLink(id, phone, token) {
  api('/rest/v1/rpc/admin_owner_link', { method: 'POST', body: { p_listing: id, p_phone: phone, p_token: token }, keepalive: true })
    .catch((err) => toast(`لم يُسجَّل رابط الموافقة، فلن يعمل: ${errMsg(err)}`, true));
}

const SENT = '📨';
const isSent = (r) => (r.admin_note || '').includes(SENT);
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
const laterPatch = (r) => ({ status: 'hidden', tags: [...new Set([...(r.tags || []), LATER_TAG])], admin_note: ((r.admin_note || '').includes('🔎 قائمة البحث') ? r.admin_note : `${r.admin_note ? `${r.admin_note}\n` : ''}${LATER_NOTE}`) });
const unlaterPatch = (r) => ({ status: 'pending', tags: (r.tags || []).filter((t) => t !== LATER_TAG), admin_note: (r.admin_note || '').split('\n').filter((l) => !l.includes('🔎 قائمة البحث')).join('\n').trim() || null });
// «تعديل»: بطاقة منشورة عُدّلت بياناتها (من قائمة أرسلها المدير) وتنتظر إشعار صاحبها؛ علامتها سطر يبدأ بـ«✏️ تعديل» في الملاحظة، ويُزال بـ«تمت المراجعة»
const EDIT_MARK = '✏️ تعديل';
const isEdit = (r) => r.status === 'approved' && (r.admin_note || '').split('\n').some((l) => l.startsWith(EDIT_MARK));
const uneditPatch = (r) => ({ admin_note: (r.admin_note || '').split('\n').filter((l) => !l.startsWith(EDIT_MARK)).join('\n').trim() || null });
const PEND_PAGE = 40;

const APPROX_TAG = 'موقع-تقريبي';
const DUP_TAG = 'مكرر';
/** الموقع والوسوم بعد دمج drop في keep: الدقيق يغلب التقريبي، ووسم «موقع-تقريبي» يتبع الموقع المختار */
function mergeLoc(keep, drop) {
  const ap = (r) => (r.tags || []).includes(APPROX_TAG);
  const useDrop = drop.lat != null && (keep.lat == null || (ap(keep) && !ap(drop)));
  const src = useDrop ? drop : keep;
  const tags = [...new Set([...(keep.tags || []), ...(drop.tags || [])])].filter((t) => t !== APPROX_TAG && t !== DUP_TAG && t !== LATER_TAG);
  if (src.lat != null && ap(src)) tags.push(APPROX_TAG);
  return { lat: src.lat ?? null, lng: src.lng ?? null, tags,
    map_url: useDrop ? (drop.map_url || coordsUrl(drop.lat, drop.lng)) : (keep.map_url || drop.map_url) };
}
const locOf = ({ lat, lng, map_url, tags }) => ({ lat, lng, map_url, tags });
/** موقع أرسله صاحب الرقم من محله */
const ownerLoc = (r, g) => ({ lat: g.lat, lng: g.lng, map_url: coordsUrl(g.lat, g.lng), tags: (r.tags || []).filter((t) => t !== APPROX_TAG) });
/** إخفاء بطاقة دُمجت بدل حذفها: يمكن الرجوع إليها، وأرقامها تبقى مكتوبة في ملاحظتها */
const dropPatch = (r, keepId) => ({ status: 'hidden', phones: [], whatsapp: null, featured: false, tags: [...new Set([...(r.tags || []), DUP_TAG])],
  admin_note: `${r.admin_note ? `${r.admin_note}\n` : ''}🔗 ${dayDam()} دُمجت في #${keepId}${(r.phones || []).length ? `؛ أرقامها كانت: ${r.phones.join('، ')}` : ''}` });
/** ملاحظة البطاقة الباقية: تُضاف إليها ملاحظة المدموجة */
const mergeNote = (keep, drops) => [keep.admin_note, ...drops.map((d) => `🔗 ${dayDam()} دُمجت فيها #${d.id} «${d.name}»${d.admin_note ? `:\n${d.admin_note}` : ''}`)].filter(Boolean).join('\n').slice(0, 6000);

/** ضمّ أرقام مرشح إلى بطاقة منشورة (يكمل الناقص فيها) ثم إخفاء المرشح. بلا targetId: نافذة بحث لاختيار البطاقة */
function attachCand(candId, targetId, done) {
  const c = A.byId.get(candId);
  if (!c) return;
  const run = async (tid) => {
    const t = A.byId.get(tid);
    if (!t) return;
    const add = (c.phones || []).filter((p) => !(t.phones || []).includes(p));
    if (!(await confirmBox(`ضمّ ${add.length ? `الرقم <b dir="ltr">${esc(add.join(' / '))}</b>` : 'معلومات'} «${esc(c.name)}» إلى البطاقة المنشورة «${esc(t.name)}»؟ سيظهر للزوار، ويُخفى المرشح.`, { ok: 'ضمّ' }))) return;
    try {
      const [row] = await rest(`listings?id=eq.${t.id}`, { method: 'PATCH', headers: rep, body: {
        phones: [...new Set([...(t.phones || []), ...(c.phones || [])])],
        area: t.area || c.area, address: t.address || c.address, website: t.website || c.website,
        whatsapp: t.whatsapp || c.whatsapp || null, ...mergeLoc(t, c), admin_note: mergeNote(t, [c]),
      } });
      upsertLocal(row);
      const [hid] = await rest(`listings?id=eq.${c.id}`, { method: 'PATCH', body: dropPatch(c, t.id), headers: rep });
      upsertLocal(hid);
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
    const res = (q ? (ensureIndex(), A.index).search(q).results.map((x) => x._row) : []).filter((x) => x.status === 'approved' && x.id !== c.id).slice(0, 12);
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
  const queue = rows.filter((r) => r.status === 'pending' && !isSent(r) && (r.phones || []).some(isMobile));
  if (!queue.length) { toast('لا يوجد بين المحدّدين من لم يُراسَل وله رقم جوال', true); return; }
  let i = 0;
  const sh = openSheet('مراسلة جماعية', '<div id="mq"></div>');
  const mark = (r) => {
    const note = `${r.admin_note ? `${r.admin_note}\n` : ''}${SENT} طُلبت الموافقة ${dayDam()}`;
    rest(`listings?id=eq.${r.id}`, { method: 'PATCH', body: { admin_note: note }, headers: rep, keepalive: true })
      .then(([row]) => { upsertLocal(row); A.candSel.delete(r.id); renderNavCounts(); }).catch((err) => toast(errMsg(err), true));
  };
  const show = () => {
    const box = sh.querySelector('#mq');
    if (i >= queue.length) { box.innerHTML = `<div class="empty"><div class="big">✅</div><h3>انتهت المراسلة</h3><p>أُرسلت ${fmtNum(queue.length)} رسالة، وانتقلوا إلى «بانتظار الرد».</p></div><button class="btn btn-primary btn-block" id="mq-done">تم</button>`; box.querySelector('#mq-done').onclick = () => { closeSheet(); redraw(); }; return; }
    const r = queue[i];
    const mob = r.phones.find(isMobile);
    const tok = ownerToken();
    box.innerHTML = `<p class="muted" style="margin-top:0">${fmtNum(i + 1)} من ${fmtNum(queue.length)}</p>
      <div class="req"><h3 style="margin:0 0 4px">${esc(r.name)}</h3><div class="muted"><bdi dir="ltr">${esc(mob)}</bdi> · ${esc(catName(r.category_id))}</div></div>
      <div class="ops mt"><a class="btn btn-wa btn-lg grow" id="mq-open" href="${waHref(mob, CONSENT_MSG(r, ownerLink(tok)))}" target="_blank" rel="noopener">${I('wa', 'sm')}فتح واتساب وإرسال</a>
      <button class="btn btn-soft" id="mq-skip">تخطّي</button></div>
      <p class="muted" style="font-size:13px">بعد إرسال الرسالة في واتساب ارجع هنا (زر الرجوع) ثم اضغط الزر مرة أخرى للتالي. تُسجَّل «أُرسلت» تلقائياً عند فتح واتساب.</p>`;
    box.querySelector('#mq-open').onclick = () => { registerOwnerLink(r.id, mob, tok); mark(r); i++; setTimeout(show, 400); };
    box.querySelector('#mq-skip').onclick = () => { i++; show(); };
  };
  show();
}

/** «توثيق جماعي»: بطاقات منشورة غير موثّقة برقم جوال لم يُطلب توثيقها، الأكثر تواصلاً أولاً.
 *  كل ضغطة تفتح واتساب برسالة التوثيق (رابط w=1: موافق وتوثيق، تعديل، الرقم خطأ، حذف) وتسجّل سطر 📨 ثم تنتقل للتالي. */
const VERIFY_MARK = `${SENT} طُلب التوثيق`;
/** نص رسالة التوثيق نفسه الذي يرسله الزائر لنشاط غير موثّق (waMsg في app.js): رابط /?l=ID&w=1#p=الرقم وخيارات صاحب الرقم تحت البطاقة */
const VERIFY_MSG = (r, ph) => {
  const link = `${location.origin}/?l=${r.id}&w=1#p=${ph}`;
  const k = Math.floor(A.listings.filter((x) => x.status === 'approved').length / 1000);
  return `السلام عليكم ورحمة الله وبركاته 🌿\n\n`
    + `حصلت على رقمكم من البرنامج الخدمي *دليل حماة «بين يديك»* 📒 باسم:\n*«${r.name}»*\n`
    + `📂 ${catName(r.category_id)}\n${r.address || r.area ? `📍 ${r.address || `حماة، ${r.area}`}\n` : ''}${mapOf(r) ? `🗺 ${mapOf(r)}\n` : ''}`
    + `\n👇 *للتثبيت أو التعديل أو الحذف ادخلوا الرابط:*\n${link}\n\n`
    + `*دليل حماة «بين يديك»* دليل خدمي لحماة ونواحيها${k ? ` فيه أكثر من ${fmtNum(k)} ألف نشاط` : ''}: لتسهيل البحث والاتصال بلمسة واحدة.\n`
    + `${location.origin}\n\nنشكر لكم حسن تعاونكم، ونتمنى لكم دوام التوفيق وسعة الرزق 🌹🤍`;
};
/** سجلّ محلي بما فُتح له واتساب من «توثيق جماعي» {المعرّف: التاريخ}: يُكتب لحظة الضغط قبل أي طلب شبكة؛ لأن الجوال يجمّد الصفحة أو يغلقها عند الانتقال إلى واتساب فيضيع الطلب فتعود البطاقة وتُرسَل مرة ثانية ويبدأ العدّ من الصفر */
const VQ_KEY = 'dh:vq-sent';
const VQ_FIRST = [1, 6, 7];
/** بطاقات تُوضع مباشرة بعد بطاقة الأساس بهذا الترتيب */
const VQ_AFTER = { base: 1011235, ids: [1026, 1034] };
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
          const note = `${x.admin_note ? `${x.admin_note}\n` : ''}${VERIFY_MARK} ${skip[x.id] || dayDam()}`;
          const [row] = await rest(`listings?id=eq.${x.id}`, { method: 'PATCH', body: { admin_note: note }, headers: rep });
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
  // البداية بطلب مجيد (أهله أول من يُراسَل): البطاقات 1 و6 و7 بهذا الترتيب (6 تُعاد ولو سبق طلبها ما لم يُطلب اليوم)، ثم كل اسم فيه «شعيرة»، ثم البقية بترتيب التواصل
  const today = dayDam();
  const first = (r) => VQ_FIRST.indexOf(r.id);
  const fam = (r) => /شعير[ةه]/.test(r.name || '') || VQ_AFTER.ids.includes(r.id) ? 0 : 1;
  // بعد البطاقة الأساس مباشرة: نفس رتبتها ثم فاصل المعرّف الذي يلي معرّفها (الرتبة وحدها لا تكفي لأن بلا إحصاءات كلها 1e6)
  const rk = (r) => (VQ_AFTER.ids.includes(r.id) ? rank.get(VQ_AFTER.base) : rank.get(r.id)) ?? 1e6;
  const tie = (r) => { const k = VQ_AFTER.ids.indexOf(r.id); return k >= 0 ? -VQ_AFTER.base + 0.1 * (k + 1) : -r.id; };
  const queue = A.listings.filter((r) => (first(r) >= 0 ? !local[r.id] : !skip[r.id]) && (needVerify(r) || (first(r) >= 0 && r.status === 'approved' && !r.verified && (r.phones || []).some(isMobile) && !(r.admin_note || '').includes(`${VERIFY_MARK} ${today}`))))
    .sort((a, b) => (first(a) < 0 ? 99 : first(a)) - (first(b) < 0 ? 99 : first(b)) || fam(a) - fam(b) || rk(a) - rk(b) || tie(a) - tie(b));
  let i = 0;
  let done = 0;
  const total = () => A.listings.filter(vqMarked).length;
  const mark = (r) => {
    const day = dayDam();
    local[r.id] = day; vqSave(local); // أولاً وبلا انتظار
    const note = `${r.admin_note ? `${r.admin_note}\n` : ''}${VERIFY_MARK} ${day}`;
    rest(`listings?id=eq.${r.id}`, { method: 'PATCH', body: { admin_note: note }, headers: rep, keepalive: true })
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
  for (const [tid, list] of plan) {
    const t = A.byId.get(tid);
    const pick = (k) => t[k] ?? list.map((c) => c[k]).find((v) => v != null && v !== '');
    try {
      const [row] = await rest(`listings?id=eq.${tid}`, { method: 'PATCH', headers: rep, body: {
        phones: [...new Set([...(t.phones || []), ...list.flatMap((c) => c.phones || [])])],
        area: t.area || pick('area'), address: t.address || pick('address'), website: t.website || pick('website'),
        whatsapp: t.whatsapp || pick('whatsapp') || null, ...locOf(list.reduce((k, c) => ({ ...k, ...mergeLoc(k, c) }), t)), admin_note: mergeNote(t, list),
      } });
      upsertLocal(row);
      for (const c of list) { const [hid] = await rest(`listings?id=eq.${c.id}`, { method: 'PATCH', body: dropPatch(c, tid), headers: rep }); upsertLocal(hid); }
      merged.push(...list);
    } catch { failed.push(...list); }
  }
  return { merged: merged.length, skipped: skipped.length, failed: failed.length };
}

function drawCandBulk(box, { curRows, redraw, el }) {
  const draw = () => {
    if (A.candTab === 'edit') { box.innerHTML = ''; return; } // بطاقات منشورة: لا نشر ولا ضمّ جماعي لها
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
  const sel = () => [...A.candSel].map((id) => A.byId.get(id)).filter((r) => r && r.status === 'pending');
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
    const rows = sel();
    if (!rows.length) return;
    if (act === 'msg') { messageQueue(rows, redraw); return; }
    try {
      if (act === 'ok') {
        const noSent = rows.filter((r) => !isSent(r)).length;
        if (!(await confirmBox(`نشر ${fmtNum(rows.length)} مرشحاً في الدليل؟${noSent ? ` <br><b>تنبيه:</b> ${fmtNum(noSent)} منهم لم تُرسَل لهم رسالة موافقة.` : ''}`, { ok: 'انشر الكل' }))) return;
        b.disabled = true;
        const t0 = performance.now();
        const n = await approveMany(rows.map((r) => r.id));
        A.candSel.clear();
        toast(`تم نشر ${fmtNum(n)} ✓ (${((performance.now() - t0) / 1000).toFixed(1)} ث)`);
      } else if (act === 'later') {
        if (!(await confirmBox(`نقل ${fmtNum(rows.length)} مرشحاً إلى «قائمة البحث» (يُخفون إلى أن تجد بياناتهم، ويمكن إعادتهم)؟`, { ok: 'انقل' }))) return;
        b.disabled = true;
        for (const r of rows) { const [row] = await rest(`listings?id=eq.${r.id}`, { method: 'PATCH', body: laterPatch(r), headers: rep }); upsertLocal(row); A.candSel.delete(r.id); }
        toast(`نُقل ${fmtNum(rows.length)} إلى قائمة البحث ✓`);
      } else if (act === 'merge') {
        if (!(await confirmBox(`ضمّ ${fmtNum(rows.length)} مرشحاً كلٌّ إلى البطاقة المنشورة المذكورة في ملاحظته (#رقم)، ثم حذفهم؟ من لا بطاقة له يُترك.`, { ok: 'ضمّ الكل' }))) return;
        b.disabled = true;
        const r = await attachMany(rows);
        rows.forEach((c) => { if (!A.byId.has(c.id)) A.candSel.delete(c.id); });
        toast(`تم ضمّ ${fmtNum(r.merged)}${r.skipped ? ` — تُرك ${fmtNum(r.skipped)} بلا بطاقة مذكورة` : ''}${r.failed ? ` — فشل ${fmtNum(r.failed)}` : ''}`, !!r.failed);
      }
      refreshStats();
      renderNavCounts();
      redraw();
    } catch (err) { b.disabled = false; toast(errMsg(err), true); }
  };
}

// ─────────────── مرشح من إعلان: نص ملصوق أو صورة (قارئ الصور Tesseract محلي في assets/vendor/tesseract) ───────────────

const AD_URL = /https?:\/\/[^\s<>"'،]+/gi;
const AD_MAP = /google\.[a-z.]+\/maps|goo\.gl\/maps|maps\.app\.goo\.gl|maps\.google|g\.page/i;
const AD_LABEL = /^(العنوان|عنواننا|للتواصل|للطلب|للاستفسار|اتصل|هاتف|موبايل|واتس|تلفون|رقم|الموقع|فيسبوك|فيس|انستغرام|تلغرام|ساعات)/;
const AD_ADDR = /(شارع|حي |بجانب|مقابل|دوار|طريق|ساحة|خلف|قرب|جانب|أوتوستراد|اوتوستراد|مفرق|بناء|كراج|ضاحية|جزيرة|حارة|تقاطع|نزلة|طلعة|منطقة)/;
// سطر فيه اسم حي معروف في الدليل (4 أحرف فأكثر) يُعدّ عنواناً أيضاً («ضاحية أبي الفداء جزيرة السادسة»)
const adAddr = (l) => {
  if (AD_ADDR.test(l)) return true;
  const n = ` ${normalize(l)} `;
  return (A.areas || []).some((a) => { const k = normalize(a.name || ''); return k.length >= 4 && n.includes(` ${k} `); });
};
// سطر دعائي أو تحية لا يصلح اسماً ولا عنواناً («بسم الله نبدأ»، «عرض الثلاثية…»)
const AD_PROMO = /^(بسم الله|السلام|بفضل|عرض|عروض|حصري|خصم|تخفيض|وصل|وصلنا|وصلت|جديد|اطلب|اطلبوا|للحجز|للطلب|للتواصل|التوصيل|توصيل|اهلا|أهلا|مرحبا|جودة|كل |رابط|لا تفوت)/;
// «إسم المحل غود غيرل»: تصريح باسم النشاط، يُقتطع من سطر العنوان إن جاء فيه
const AD_NAME_CLAUSE = /(?:^|\s)[اإأ]?سم\s*(?:ال)?(?:محل|نشاط|مؤسسة|مؤسسه|شركة|شركه|مركز|مطعم|مكتب|صالون|معرض)\s*[:：-]?\s*([^\n]*)/;
// روابط مجموعات ومحادثات لا تُعدّ موقعاً للنشاط
const AD_CHAT = /(chat\.whatsapp\.com|wa\.me|t\.me|telegram\.me|whatsapp\.com\/channel)/i;
const AD_STOP = new Set(['خدمات', 'مركز', 'محل', 'محلات', 'شركه', 'شركة', 'مؤسسه', 'مؤسسة', 'حماه', 'حماة', 'سوريا', 'مواد', 'معدات', 'ادوات', 'لوازم', 'قطع', 'بيع', 'شراء', 'تجاره', 'اخرى', 'عام', 'عامه', 'جميع', 'انواع', 'شركات']);
// كلمات تدل على اسم نشاط: السطر الذي فيها أولى بالاسم من سطر دعائي («حرق الأسعار»…)
/** كلمات النص بلا «و» و«ال» و«لل» و«بال» في أولها: «والجبس» و«للديكور» = «جبس» و«ديكور» */
const adStem = (w) => {
  let x = w.length > 3 && w.startsWith('و') ? w.slice(1) : w;
  const m = /^(بال|كال|فال|لل|ال)(.{3,})$/.exec(x);
  if (m) x = m[2];
  return x;
};
const adWords = (t) => normalize(t).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(adStem);

/** يستخرج من نص إعلان: الاسم (أول سطر مفيد)، الأرقام، العنوان، رابط الموقع/الخريطة، وأقرب تصنيف */
/** أرقام سورية من نص (ملصوق أو مقروء من صورة): الأرقام المتجاورة بمسافات كثيرة منفصلة، والمكتوبة متلاصقة تُقسم،
 *  والمقلوبة من قراءة سطر عربي («7362 09534») تُجرَّب بترتيب معكوس */
const PH_OK = /^0(9\d{8}|1\d{8})$/;
function adPhones(text) {
  const out = [];
  const push = (x) => { const n = normalizePhone(x); if (PH_OK.test(n) && !out.includes(n)) out.push(n); return PH_OK.test(n); };
  for (const m of text.match(/(?:\+|00)?\d(?:[ \-.]?\d){6,30}/g) || []) {
    const groups = m.split(/[ \-.]/).filter(Boolean);
    if (push(m) || push([...groups].reverse().join(''))) continue;
    const d = m.replace(/\D/g, '');
    const runs = d.match(/0(?:9\d{8}|13\d{7})/g) || [];
    runs.forEach(push);
  }
  return out;
}
// اسم النشاط: كلمة نشاط («صالون»، «ورشة»…) وما بعدها حتى 4 كلمات، ويتوقف عند حرف جر أو فعل أو رقم
const AD_BIZ_W = 'محل|محلات|مؤسسة|مؤسسه|شركة|شركه|مركز|ورشة|ورشه|مطعم|صيدلية|صيدليه|معرض|مكتب|مكتبة|عيادة|عياده|الدكتور|مجمع|سوبر ?ماركت|فرن|حلويات|مطبعة|كافيه|مقهى|صالون|استديو|ستوديو|معمل|مصنع|مخبز|بقالية|ملحمة|جزارة|مشفى|مستوصف|مخبر|نادي|روضة|معهد|فندق|مغسلة|مشغل';
const AD_NAME_STOP = new Set(['في', 'على', 'من', 'مع', 'عن', 'الى', 'إلى', 'يوجد', 'لدينا', 'بإدارة', 'بادارة', 'يقدم', 'تقدم', 'نقدم', 'للبيع', 'رقم', 'هاتف', 'للتواصل', 'العنوان', 'تضمن', 'يضمن', 'لكل', 'جميع', 'بأسعار', 'باسعار']);
function adBizName(text) {
  const m = new RegExp(`(?:^|[^\\p{L}])((?:${AD_BIZ_W})(?:\\s+[\\p{Script=Arabic}]+){0,4})`, 'u').exec(text);
  if (!m) return '';
  const words = m[1].split(/\s+/);
  const keep = [words[0]];
  for (const w of words.slice(1)) { if (AD_NAME_STOP.has(w)) break; keep.push(w); }
  return keep.length > 1 ? keep.join(' ') : '';
}
const BIDI = /[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
/** سطر من قراءة صورة: تبقى الكلمات العربية وحدها (القراءة تضيف رموزاً وحروفاً لاتينية من الزخارف) */
const ocrClean = (l) => l.split(/\s+/).filter((t) => /[\u0621-\u064A]{2,}/.test(t)).join(' ').replace(/^[-–—:،.]+|[-–—:،.]+$/g, '').trim();
const AD_GREET = /(اهلا|أهلا|أهلاً|اهلاً)\s*و?\s*سهلا?ً?|بجميع الزبائن الكرام|بأحلى الأسعار|بأحلي الاسعار/g;
/** ocr: النص من قارئ الصور، فيُنظَّف من الرموز ويُفضَّل اسم يتكرر في الإعلان (يُكتب عادة أعلاه وأسفله) */
function parseAd(raw, ocr = false) {
  const txt = toLatinDigits(String(raw || '')).replace(/\r/g, '').replace(BIDI, '');
  const urls = [...new Set((txt.match(AD_URL) || []).map((u) => u.replace(/[).,،]+$/, '')))];
  const body = txt.replace(AD_URL, '\n');
  const phones = adPhones(body);
  const clean = (l) => l.replace(/[\p{Extended_Pictographic}️*_~#•·▪●|]+/gu, ' ').replace(/\s+/g, ' ').trim();
  const lines = body.split(/\n+/).map(clean).filter(Boolean);
  const hasNum = (l) => /\d[\d \-.]{6,}\d/.test(l);
  const nameOk = (l) => l.length >= 3 && l.length <= 80 && !hasNum(l) && !AD_LABEL.test(l) && !AD_PROMO.test(l);
  // الاسم المصرَّح به، وسطر العنوان (📍 أولاً ثم «العنوان:») قبل تخمين الاسم حتى لا يُؤخذ منه («مقابل صيدلية العلياء»)
  const nm = AD_NAME_CLAUSE.exec(body);
  const stated = nm ? clean(nm[1]).replace(/[^\p{L}\p{N}\s&'.()-]+/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 5).join(' ') : '';
  const pin = body.split(/\n+/).find((l) => /[📍📌]/u.test(l));
  const pinLine = pin ? clean(pin).replace(AD_NAME_CLAUSE, '').trim() : '';
  const labLine = lines.find((l) => /^(العنوان|عنواننا)\s*[:：-]?/.test(l)) || '';
  const addrLine = pinLine || labLine;
  let name = '';
  if (ocr) {
    const cl = lines.filter((l) => !hasNum(l)).map(ocrClean).filter((l) => l.length >= 3 && !AD_LABEL.test(l));
    const freq = new Map();
    for (const l of cl) for (const w of new Set(l.split(' '))) if (w.length >= 3) freq.set(w, (freq.get(w) || 0) + 1);
    const rep = (l) => l.split(' ').some((w) => (freq.get(w) || 0) > 1);
    const short = cl.filter((l) => l.split(' ').length <= 6);
    name = adBizName(cl.join('\n')) || short.slice(0, 6).find(rep) || short[0] || '';
  } else {
    const nl = lines.filter((l) => l !== clean(pin || '') && l !== labLine && !AD_PROMO.test(l));
    name = stated || adBizName(nl.slice(0, 4).join('\n')) || adBizName(nl.join('\n')) || (lines.length <= 2 ? lines.find(nameOk) : '') || '';
  }
  if (!name && lines.length && (ocr || lines.length <= 2)) {
    // نص في سطر واحد طويل: ما قبل أول رقم بلا التحية
    name = lines[0].split(/\d/)[0].replace(/^(السلام عليكم( ورحمة الله( وبركاته)?)?|مرحبا|يوجد|لدينا|نقدم)\s*/g, '').trim().split(/\s+/).slice(0, 6).join(' ');
  }
  name = name.replace(/[^\p{L}\p{N}\s&'.()-]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (name.length > 60) name = name.slice(0, 60).replace(/\s+\S*$/, '');
  let address = '';
  const al = addrLine || lines.find((l) => l !== name && !hasNum(l) && !AD_PROMO.test(l) && adAddr(l) && l.length < 140);
  if (al) {
    address = al.replace(AD_NAME_CLAUSE, '').replace(/^(العنوان|عنواننا)\s*[:：-]?\s*/, '').replace(/^[📍📌\s]+/u, '')
      .replace(/^حما[ةه]\s*[-–،,]?\s*/, '').replace(/\s*[-–]\s*(?=\p{L})/gu, '، ').trim().slice(0, 400);
  }
  if (ocr) {
    // سطر العنوان وما قبله إن كان فيه «حماة» أو كلمة مكان (العنوان في الإعلانات يأتي على سطرين)
    const cl = lines.map((l) => ocrClean(l.replace(AD_GREET, ' ')));
    const i = cl.findIndex((l) => l !== name && l.length >= 6 && (adAddr(l) || /^حما[ةه]\s/.test(l)));
    if (i >= 0) {
      let a2 = cl[i];
      if (/^حما[ةه]\s/.test(a2) && cl[i + 1] && AD_ADDR.test(cl[i + 1])) a2 += '، ' + cl[i + 1];
      else if (i > 0 && /حما[ةه]/.test(cl[i - 1]) && cl[i - 1].split(' ').length <= 6) a2 = cl[i - 1] + '، ' + a2;
      // السطر التالي «بجانب…/مقابل…» تكملة للعنوان
      if (cl[i + 1] && /^(بجانب|جانب|مقابل|خلف|قرب|بالقرب|قبل|بعد|غرب|شرق|شمال|جنوب)\s/.test(cl[i + 1]) && !a2.includes(cl[i + 1])) a2 += '، ' + cl[i + 1];
      address = a2.replace(/^حما[ةه]\s*[-–،,]?\s*/, '').replace(/\s+/g, ' ').trim().slice(0, 200);
    } else address = '';
  }
  const map_url = urls.find((u) => AD_MAP.test(u)) || '';
  const website = urls.find((u) => !AD_MAP.test(u) && !AD_CHAT.test(u)) || '';
  // أقرب تصنيف: كلمات كاملة (لا أجزاء كلمات)، واسم التصنيف أثقل من كلماته المفتاحية، والكلمات العامة («مواد»، «خدمات») لا تُحسب
  const tw = new Set(adWords(txt));
  const nw = new Set(adWords(name));
  let best = null, bs = 0;
  for (const c of A.cats) {
    const score = (t, k) => [...new Set(adWords(t))].filter((w) => w.length >= 3 && !AD_STOP.has(w) && tw.has(w)).length * k;
    // كلمات الاسم أثقل: «معاطف عامر» تدلّ على النشاط أكثر من عبارات الإعلان («نداء لجميع الشركات»)
    const sc = score(c.name, 2) + score(c.keywords || '', 1) + [...new Set(adWords(`${c.name} ${c.keywords || ''}`))].filter((w) => w.length >= 3 && !AD_STOP.has(w) && nw.has(w)).length * 3;
    if (sc > bs) { bs = sc; best = c; }
  }
  return { name, phones, address, map_url, website, category_id: best ? best.id : null, raw: txt.trim() };
}

/** يضيف الإعلان مرشحاً، أو ينقل الموجود في مكان آخر (طلب، مخفي، قائمة البحث) إلى المرشحين. المنشور لا يُمسّ. يُرجع سطراً للعرض */
async function addCandFromAd(raw, via, over) {
  // over: حقول صحّحها مجيد في مسودة الصورة (الاسم، الأرقام، العنوان، التصنيف) تغلب ما استُخرج من النص
  const ad = { ...parseAd(raw), ...(over || {}) };
  const day = dayDam();
  if (!ad.phones.length) return { bad: true, html: 'لم أجد رقماً في النص. صحّح النص في الخانة (أو اكتب الرقم) ثم اضغط «إضافة».' };
  const blocked = ad.phones.filter((p) => A.exSet.has(p));
  const phones = ad.phones.filter((p) => !A.exSet.has(p));
  if (!phones.length && ad.phones.length) return { bad: true, html: `«${esc(ad.name || ad.phones[0])}»: كل أرقامه في «الأرقام المستبعدة»، لم يُضف.` };
  const hits = [...new Map(A.listings.filter((x) => (x.phones || []).some((p) => phones.includes(p))).map((x) => [x.id, x])).values()];
  const link = (x) => `<a href="#edit/${x.id}" style="color:var(--brand)">${esc(x.name)} #${x.id}</a>`;
  const pub = hits.find((x) => x.status === 'approved');
  if (pub) return { bad: true, html: `${link(pub)} موجود منشوراً في الدليل، لم يُمسّ.` };
  const fill = (r) => {
    const p = { };
    const all = [...new Set([...(r.phones || []), ...phones])];
    if (all.length !== (r.phones || []).length) p.phones = all;
    if (!r.address && ad.address) p.address = ad.address;
    if (!r.website && safeUrl(ad.website)) p.website = safeUrl(ad.website);
    if (!r.map_url && safeUrl(ad.map_url)) {
      p.map_url = safeUrl(ad.map_url);
      const m = parseMap(ad.map_url);
      if (m.lat !== null && r.lat == null) { p.lat = m.lat; p.lng = m.lng; }
    }
    if (!r.category_id && ad.category_id) p.category_id = ad.category_id;
    return p;
  };
  const cand = hits.find(isCand);
  if (cand) {
    const p = fill(cand);
    if (Object.keys(p).length) { const [row] = await rest(`listings?id=eq.${cand.id}`, { method: 'PATCH', body: p, headers: rep }); upsertLocal(row); }
    return { html: `${link(cand)} موجود في المرشحين${Object.keys(p).length ? ' وأُكملت بياناته' : ''}.` };
  }
  if (hits.length) {
    const h = hits[0];
    const from = isLater(h) ? 'قائمة البحث' : h.status === 'hidden' ? 'المخفية' : h.status === 'rejected' ? 'المرفوضة' : 'طلبات الانضمام';
    const base = isLater(h) ? unlaterPatch(h) : { status: 'pending', admin_note: h.admin_note || null };
    const note = `${base.admin_note ? `${base.admin_note}\n` : ''}📥 نُقل من ${from} إلى المرشحين ${day}`;
    const [row] = await rest(`listings?id=eq.${h.id}`, { method: 'PATCH', body: { ...base, ...fill(h), source: 'admin', admin_note: note }, headers: rep });
    upsertLocal(row);
    return { html: `${link(h)} نُقل من ${from} إلى المرشحين ✓` };
  }
  const m = ad.map_url ? parseMap(ad.map_url) : { lat: null };
  const body = {
    name: ad.name || 'بلا اسم', category_id: ad.category_id, phones, address: ad.address || null,
    website: safeUrl(ad.website) || null, map_url: safeUrl(ad.map_url) || null, lat: m.lat, lng: m.lng,
    tags: [], status: 'pending', source: 'admin',
    admin_note: `📥 من إعلان (${via}) ${day}${via === 'صورة' ? ' — استُخرج من صورة، راجع الاسم والأرقام' : ''}${blocked.length ? `\nأرقام مستبعدة لم تُضف: ${blocked.join('، ')}` : ''}\n${ad.raw.slice(0, 800)}`,
  };
  const [row] = await rest('listings', { method: 'POST', body, headers: rep });
  upsertLocal(row);
  const miss = [!ad.name && 'الاسم', !phones.length && 'الرقم', !ad.address && 'العنوان'].filter(Boolean);
  return { html: `أُضيف ${link(row)} (${esc(catName(row.category_id))}) كمرشح ✓${miss.length ? ` <span class="muted">· ينقصه: ${miss.join('، ')}</span>` : ''}` };
}

const withTimeout = (ms, msg, p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(msg)), ms))]);
let tessP = null;
const loadTess = () => (window.Tesseract ? Promise.resolve() : tessP || (tessP = new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = '/assets/vendor/tesseract/tesseract.min.js?v=1';
  s.onload = ok;
  s.onerror = () => { tessP = null; no(new Error('تعذّر تحميل قارئ الصور')); };
  document.head.append(s);
})));
/** نص الصورة بالعربية (محلي في المتصفح، لا شيء يُرسل خارج الموقع). الصورة تُصغَّر إلى 2000 بكسل لتسريع القراءة */
async function ocrImage(file, onStatus) {
  // سياسة أمان الموقع (CSP) تحتاج 'wasm-unsafe-eval' وإلا يتوقف القارئ بلا خطأ: نتحقق أولاً برسالة واضحة
  try { new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); } catch {
    throw new Error('قراءة الصور تحتاج تحديث السيرفر: الصق أمر install-db بالسكربت الجديد (في الدليل HANDBOOK)');
  }
  await loadTess();
  onStatus('تجهيز الصورة…');
  const bmp = await createImageBitmap(file);
  // إعلان بنص فاتح على خلفية داكنة (الأكثر شيوعاً) يُقرأ مقلوب الألوان: القارئ يتوقع نصاً داكناً على أبيض.
  // جُرّب على إعلان «معاطف عامر»: العادي لم يجد الرقم، والمقلوب قرأه كاملاً
  const sm = document.createElement('canvas'); sm.width = 64; sm.height = 64;
  const sx = sm.getContext('2d'); sx.drawImage(bmp, 0, 0, 64, 64);
  const px = sx.getImageData(0, 0, 64, 64).data;
  let lum = 0; for (let i = 0; i < px.length; i += 4) lum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  const dark = lum / (64 * 64) < 115;
  const k = Math.min(2, 2400 / Math.max(bmp.width, bmp.height));
  const prep = async (inv) => {
    const cv = document.createElement('canvas');
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    const cx = cv.getContext('2d');
    cx.filter = inv ? 'grayscale(1) invert(1) contrast(1.6)' : 'grayscale(1) contrast(1.6)';
    cx.drawImage(bmp, 0, 0, cv.width, cv.height);
    return new Promise((ok) => cv.toBlob(ok, 'image/png'));
  };
  const base = '/assets/vendor/tesseract';
  let pass = 1;
  const w = await withTimeout(90000, 'تعذّر تشغيل قارئ الصور (تحقق من الاتصال وأعد المحاولة)', window.Tesseract.createWorker(['ara', 'eng'], 1, {
    workerPath: `${base}/worker.min.js`, corePath: `${base}/tesseract-core-lstm.wasm.js`, langPath: base, workerBlobURL: false, gzip: true,
    logger: (m) => onStatus(m.status === 'recognizing text' ? `قراءة النص${pass > 1 ? ' (محاولة ثانية بألوان مقلوبة)' : ''}… ${Math.round((m.progress || 0) * 100)}%` : 'تحميل قارئ الصور (أول مرة فقط)…'),
  }));
  try {
    const read = async (inv) => {
      const job = w.recognize(await prep(inv)).then((r) => r.data.text || '');
      const late = new Promise((_, no) => setTimeout(() => no(new Error('استغرقت القراءة أكثر من دقيقتين؛ جرّب صورة أوضح أو أصغر')), 120000));
      return Promise.race([job, late]);
    };
    const t1 = await read(dark);
    if (adPhones(toLatinDigits(t1).replace(BIDI, "")).length) return t1;
    pass = 2;
    const t2 = await read(!dark);
    // نُبقي القراءتين: الأرقام قد تأتي من إحداهما والاسم من الأخرى
    return adPhones(toLatinDigits(t2).replace(BIDI, "")).length ? `${t2}\n${t1}` : `${t1}\n${t2}`;
  } finally { w.terminate(); }
}

let lastAdOut = '';
let adDrafts = []; // مسودات الصور المقروءة: تنتظر ضغط «إضافة إلى المرشحين» (لا إضافة تلقائية)
let draftSeq = 0;
const adBoxHtml = () => `<div id="ad-box" class="adbox">
  <div class="adbox-h">${I('plus', 'sm')}<b>إضافة مرشح من إعلان</b></div>
  <div class="adrow"><textarea class="input" id="ad-txt" rows="6" aria-label="نص الإعلان" placeholder="الصق الإعلان هنا (الاسم والأرقام والعنوان)…"></textarea>
    <div class="adbtns"><label class="btn btn-soft adbtn" title="حمّل صورة إعلان" style="cursor:pointer">${I('upload', 'sm')}<span>صورة</span><input type="file" id="ad-img" accept="image/*" multiple hidden></label>
    <button class="btn btn-primary adbtn" type="button" id="ad-go">${I('plus', 'sm')}<span>قراءة</span></button></div></div>
  <div id="ad-st" class="muted" style="font-size:13px"></div>
  <div id="ad-drafts" class="addrafts"></div>
  <div id="ad-out" class="adout"></div></div>`;
/** مسودة صورة إعلان: الحقول مستخرجة من النص المقروء، ويصحّحها مجيد قبل الإضافة */
function draftFields(text, ocr = true) {
  const a = parseAd(text, ocr);
  return { name: a.name || '', phones: a.phones.join(' '), address: a.address || '', cat: a.category_id ? String(a.category_id) : '' };
}
/** رقم الإعلان موجود منشوراً أو بين المرشحين: يُرفض عند القراءة قبل أي مسودة. يُرجع سطر الرفض أو null */
function adKnown(text, ocr) {
  const ph = parseAd(text, ocr).phones;
  if (!ph.length) return null;
  const rows = ph.map((p) => A.listings.find((x) => (x.phones || []).includes(p) && (x.status === 'approved' || (x.status === 'pending' && isCand(x)))));
  if (rows.some((r) => !r)) return null;
  const r = rows[0];
  return `<a href="#edit/${r.id}" style="color:var(--brand)">${esc(r.name)} #${r.id}</a> ${r.status === 'approved' ? 'موجود منشوراً في الدليل' : 'موجود في المرشحين'}، لم تُنشأ له مسودة.`;
}
function adBoxInit(root, redraw) {
  const out = $('#ad-out', root);
  const txt = $('#ad-txt', root);
  const dbox = $('#ad-drafts', root);
  out.innerHTML = lastAdOut;
  const add = (line) => { lastAdOut = `<div${line.bad ? ' style="color:var(--danger)"' : ''}>${line.html}</div>${lastAdOut}`.slice(0, 6000); out.innerHTML = lastAdOut; };
  const done = () => { refreshStats(); renderNavCounts(); redraw(); };
  const run = async (raw, via, over) => {
    try { const r = await addCandFromAd(raw, via, over); add(r); return !r.bad || /موجود/.test(r.html); } catch (err) { add({ bad: true, html: `لم يكتمل: ${esc(errMsg(err))}` }); return false; }
  };
  const catOpts = (sel) => `<option value="">— بلا تصنيف —</option>${A.cats.map((c) => `<option value="${c.id}"${String(c.id) === sel ? ' selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('')}`;
  const okPh = (v) => adPhones(toLatinDigits(v || '')).length > 0;
  const drawDrafts = () => {
    dbox.innerHTML = adDrafts.map((d) => `<div class="draft" data-d="${d.id}">
      <div class="draft-top">${d.url ? `<img src="${d.url}" alt="صورة الإعلان" class="draft-img" data-zoom title="اضغط لتكبير الصورة"><div class="draft-hint"><b>📷 قُرئت الصورة</b><span>راجع الحقول وصحّحها من الصورة، ثم وافق على الترحيل.</span><small>اضغط الصورة لتكبيرها</small></div>` : `<div class="draft-hint"><b>📝 قُرئ النص</b><span>هذا ما استخرجه البرنامج؛ صحّحه إن لزم ثم وافق على الترحيل.</span></div>`}</div>
      <div class="draft-form">
        <label class="field"><span>الاسم</span><input class="input" data-f="name" value="${esc(d.f.name)}" placeholder="اسم المحل أو النشاط"></label>
        <label class="field"><span>الرقم ${okPh(d.f.phones) ? '' : '<em class="need">لم يُقرأ، اكتبه من الصورة</em>'}</span><input class="input${okPh(d.f.phones) ? '' : ' bad'}" data-f="phones" dir="ltr" inputmode="tel" value="${esc(d.f.phones)}" placeholder="09xxxxxxxx"></label>
        <label class="field"><span>العنوان</span><input class="input" data-f="address" value="${esc(d.f.address)}" placeholder="اختياري"></label>
        <label class="field"><span>التصنيف</span><select class="input" data-f="cat">${catOpts(d.f.cat)}</select></label>
      </div>
      <details class="draft-raw"><summary>النص المقروء من الصورة</summary><div>${esc(d.text)}</div></details>
      <div class="draft-btns"><button class="btn btn-primary" type="button" data-dadd>${I('plus', 'sm')}<span>موافق — رحّل إلى المرشحين</span></button><button class="btn btn-ghost" type="button" data-ddel>تجاهل</button></div></div>`).join('');
    dbox.querySelectorAll('.draft').forEach((n) => {
      const d = adDrafts.find((x) => x.id === +n.dataset.d);
      n.querySelectorAll('[data-f]').forEach((inp) => inp.addEventListener('input', () => {
        d.f[inp.dataset.f] = inp.value;
        if (inp.dataset.f === 'phones') inp.classList.toggle('bad', !okPh(inp.value));
      }));
      const z = $('[data-zoom]', n); if (z) z.onclick = () => n.classList.toggle('big');
      $('[data-ddel]', n).onclick = () => { if (d.url) URL.revokeObjectURL(d.url); adDrafts = adDrafts.filter((x) => x !== d); drawDrafts(); };
      $('[data-dadd]', n).onclick = async (e) => {
        const phones = adPhones(toLatinDigits(d.f.phones || ''));
        if (!phones.length) { toast('اكتب الرقم من الصورة أولاً', true); $('[data-f="phones"]', n).focus(); return; }
        const btn = e.currentTarget;
        btn.disabled = true;
        const over = { name: d.f.name.trim(), phones, address: d.f.address.trim(), category_id: d.f.cat ? +d.f.cat : null };
        if (await run(d.text, d.url ? 'صورة' : 'نص', over)) { if (d.url) URL.revokeObjectURL(d.url); adDrafts = adDrafts.filter((x) => x !== d); done(); } else { btn.disabled = false; }
      };
    });
  };
  drawDrafts();
  // النص الملصوق يُقرأ فوراً إلى مسودة تنتظر «موافق — رحّل إلى المرشحين» (لا إضافة تلقائية)
  const readText = () => {
    const v = txt.value.trim();
    if (!v) { toast('الصق نص الإعلان أولاً', true); return; }
    const known = adKnown(v, false);
    if (known) { txt.value = ''; add({ bad: true, html: known }); toast('الرقم موجود سابقاً', true); return; }
    adDrafts.push({ id: ++draftSeq, url: '', text: v, f: draftFields(v, false) });
    txt.value = '';
    drawDrafts();
    const last = dbox.lastElementChild;
    if (last) last.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  $('#ad-go', root).onclick = readText;
  txt.addEventListener('paste', () => setTimeout(() => { if (txt.value.trim().length >= 20) readText(); }, 50));
  $('#ad-img', root).onchange = async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    for (const f of files) {
      try {
        const t = await ocrImage(f, (s) => { $('#ad-st', root).textContent = s; });
        $('#ad-st', root).textContent = '';
        const known = adKnown(t, true);
        if (known) { add({ bad: true, html: known }); continue; }
        // حتى لو لم يُقرأ شيء تظهر المسودة بالصورة لتكتب الاسم والرقم منها بنفسك
        adDrafts.push({ id: ++draftSeq, url: URL.createObjectURL(f), text: t.trim(), f: draftFields(t) });
        drawDrafts();
      } catch (err) { $('#ad-st', root).textContent = ''; add({ bad: true, html: `تعذّرت قراءة الصورة: ${esc(errMsg(err))}` }); }
    }
  };
}

/** ملاحظة إدارية طويلة (نص إعلان مثلاً) تُطوى في سطرها الأول */
function noteHtml(t) {
  const s = String(t || '');
  if (s.length <= 140 && s.split('\n').length <= 3) return `<span style="white-space:pre-wrap">${esc(s)}</span>`;
  return `<details class="note"><summary>${esc(s.split('\n')[0].slice(0, 90))}…</summary><div style="white-space:pre-wrap">${esc(s)}</div></details>`;
}
function viewPending(el, mode = 'req') {
  const cand = mode === 'cand';
  const IMPD = '';
  // ترتيب البوابة: 1) إضافة من إعلان (صندوق كبير) 2) توثيق جماعي 3) التبويبات والبحث 4) القائمة
  const nv = cand ? A.listings.filter(needVerify).length : 0;
  const VQB = nv ? `<button type="button" class="vq-bar" id="vq-go"><span class="vq-ic">${I('check', 'sm')}</span><span class="vq-tx"><b>توثيق جماعي</b><small>بطاقات منشورة غير موثّقة لم تُراسَل بعد</small></span><span class="vq-n">${fmtNum(nv)}</span></button>` : '';
  const ADB = cand ? adBoxHtml() + VQB : '';
  const bindVq = () => { const vg = $('#vq-go', el); if (vg) vg.onclick = verifyQueue; };
  const all = A.listings.filter((r) => r.status === 'pending' && cand === isCand(r)).sort((a, b) => b.id - a.id);
  const later = cand ? A.listings.filter(isLater).sort((a, b) => b.id - a.id) : [];
  const edits = cand ? A.listings.filter(isEdit).sort((a, b) => b.id - a.id) : [];
  if (!all.length && !later.length && !edits.length) {
    el.innerHTML = cand
      ? `<div class="empty"><div class="big">📋</div><h3>لا يوجد مرشحون</h3><p>الأرقام التي تستوردها «كمرشحين» تظهر هنا للتواصل مع أصحابها قبل النشر.</p></div>${ADB}${IMPD}`
      : `<div class="empty"><div class="big">🎉</div><h3>لا توجد طلبات معلّقة</h3><p>كل طلبات الإضافة تمت مراجعتها.</p></div>`;
    if (cand) { adBoxInit(el, () => viewPending(el, mode)); bindVq(); }
    return;
  }
  const n = { todo: all.filter((r) => !isSent(r)).length, sent: all.filter(isSent).length, all: all.length, later: later.length, edit: edits.length };
  el.innerHTML = `${cand ? `${ADB}${IMPD}<div class="ctabs"><div class="seg-tabs">${[['todo', 'لم يُراسَل'], ['sent', 'بانتظار الرد'], ['all', 'الكل'], ['later', 'قائمة البحث'], ['edit', 'تعديل'], ['sel', 'المحدّدون']]
    .map(([k, l]) => `<button type="button" data-ctab="${k}" aria-pressed="${A.candTab === k}">${l} (${fmtNum(k === 'sel' ? A.candSel.size : n[k])})</button>`).join('')}</div>
</div><input class="input cand-q" id="cand-q" type="search" placeholder="ابحث بالاسم أو جزء من الرقم…" value="${esc(A.candQ)}"><div id="cand-bulk"></div>` : ''}<div id="pend-list"></div>`;
  if (cand) { adBoxInit(el, () => viewPending(el, mode)); bindVq(); }
  if (cand) for (const id of [...A.candSel]) { const r = A.byId.get(id); if (!r || r.status !== 'pending') A.candSel.delete(id); }
  // فهرس الأرقام المنشورة مرة واحدة بدل مسح كل الأنشطة لكل بطاقة
  const byPhone = new Map();
  for (const x of A.listings) if (x.status === 'approved') for (const p of x.phones || []) { if (!byPhone.has(p)) byPhone.set(p, []); byPhone.get(p).push(x); }
  const curRows = () => {
    let rows = cand && A.candTab === 'later' ? later : cand && A.candTab === 'edit' ? edits : all;
    if (cand) {
      const q = normalize(A.candQ);
      const qd = A.candQ.replace(/\D/g, '');
      const inTab = (r) => (['later', 'edit', 'all'].includes(A.candTab) ? true : A.candTab === 'sel' ? A.candSel.has(r.id) : (A.candTab === 'sent') === isSent(r));
      rows = rows.filter((r) => inTab(r) && (!q || normalize(r.name).includes(q) || (qd.length >= 3 && (r.phones || []).some((p) => p.includes(qd)))));
    }
    return rows;
  };
  const draw = () => {
    const rows = curRows();
    const lim = A.pendLimit[mode] || PEND_PAGE;
    $('#pend-list', el).innerHTML = (rows.slice(0, lim).map((r) => {
      const dupIds = [...new Set((r.phones || []).flatMap((p) => byPhone.get(p) || []))].filter((x) => x.id !== r.id);
      const mob = (r.phones || []).find(isMobile);
      const tok = cand && mob ? ownerToken() : '';
      // بطاقات منشورة تذكرها الملاحظة (#رقم): الأرجح أن الرقم إضافي لها فيُضمّ إليها بضغطة
      const targets = cand ? [...new Set([...(r.admin_note || '').matchAll(/#(\d+)/g)].map((m) => Number(m[1])))]
        .map((id) => A.byId.get(id)).filter((x) => x && x.status === 'approved' && x.id !== r.id).slice(0, 2) : [];
      return `<div class="req" data-id="${r.id}">
      <div class="req-head">${cand && !isEdit(r) ? `<input type="checkbox" data-csel="${r.id}" aria-label="تحديد"${A.candSel.has(r.id) ? ' checked' : ''} style="width:22px;height:22px;flex:none">` : ''}<span class="avatar" style="--hue:${catHue(r.category_id)}">${catIcon(r.category_id)}</span>
        <div style="flex:1;min-width:0"><h3>${esc(r.name)}</h3><div class="muted" style="font-size:13px">${esc(catName(r.category_id))} · ${timeAgo(r.created_at)} · #${r.id}</div></div>${isEdit(r) ? '<span class="st hidden">تعديل</span>' : isLater(r) ? '<span class="st hidden">قائمة البحث</span>' : cand && isSent(r) ? '<span class="st hidden">بانتظار الرد</span>' : st(r.status)}</div>
      <dl class="kv">
        <dt>الأرقام</dt><dd>${phonesHtml(r)}</dd>
        ${r.area || r.address ? `<dt>العنوان</dt><dd>${esc([r.area, r.address].filter(Boolean).join('، '))}</dd>` : ''}
        ${safeUrl(r.map_url) ? `<dt>الخريطة</dt><dd><a href="${esc(safeUrl(r.map_url))}" target="_blank" rel="noopener" style="color:var(--brand)">فتح الرابط</a></dd>` : ''}
        ${r.lat != null && r.lng != null ? `<dt>الإحداثيات</dt><dd dir="ltr" style="text-align:right"><bdi>${esc(r.lat)},${esc(r.lng)}</bdi></dd>` : ''}
        ${r.website ? `<dt>الموقع</dt><dd dir="ltr" style="text-align:right">${esc(r.website)}</dd>` : ''}
        ${r.description ? `<dt>النبذة</dt><dd>${esc(r.description)}</dd>` : ''}
        ${r.submitter_name || r.submitter_phone ? `<dt>المُرسِل</dt><dd>${esc(r.submitter_name || '')} ${r.submitter_phone ? `<bdi dir="ltr">${esc(r.submitter_phone)}</bdi>` : ''}</dd>` : ''}
        ${r.admin_note ? `<dt>ملاحظات</dt><dd>${noteHtml(r.admin_note)}</dd>` : ''}
      </dl>
      ${dupIds.length ? `<div class="warnbox">${I('alert', 'sm')}الرقم موجود مسبقاً في: ${dupIds.map((d) => `<a href="#" data-edit="${d.id}" style="font-weight:700">${esc(d.name)}</a>`).join('، ')}</div>` : ''}
      ${isEdit(r) ? `<div class="ops">
        <button class="btn btn-primary" data-unedit="${r.id}">${I('check', 'sm')}تمت المراجعة</button>
        ${mob ? `<a class="btn btn-wa" href="${waHref(mob, CONSENT_MSG(r, ownerLink(tok)))}" target="_blank" rel="noopener" data-owner="${r.id}" data-ph="${esc(mob)}" data-tok="${tok}">${I('wa', 'sm')}إشعار صاحبه</a>` : ''}
      </div><div class="ops sub">
        ${r.phones && r.phones[0] ? `<a class="btn btn-soft" href="${telHref(r.phones[0])}">${I('phone', 'sm')}اتصال</a>` : ''}
        <button class="btn btn-soft" data-edit="${r.id}">${I('edit', 'sm')}تعديل</button>
      </div></div>` : isLater(r) ? `<div class="ops">
        <button class="btn btn-primary" data-unlater="${r.id}">${I('check', 'sm')}إعادة للمراجعة</button>
      </div><div class="ops sub">
        <button class="btn btn-soft" data-edit="${r.id}">${I('edit', 'sm')}أكمل البيانات</button>
        <button class="btn btn-danger" data-reject="${r.id}">${I('x', 'sm')}استبعاد</button>
        <button class="btn btn-danger" data-delrow="${r.id}">${I('trash', 'sm')}حذف نهائي</button>
      </div></div>` : `<div class="ops">
        <button class="btn btn-primary" data-approve="${r.id}">${I('check', 'sm')}${cand ? 'وافق — انشر' : 'قبول ونشر'}</button>
        ${mob ? `<a class="btn btn-wa" href="${waHref(mob, cand ? CONSENT_MSG(r, ownerLink(tok)) : `مرحباً، وصلنا طلب إضافة «${r.name}» إلى دليل حماة. نود التأكد من صحة البيانات قبل النشر 🌿`)}" target="_blank" rel="noopener"${cand && !isSent(r) ? ` data-wa-sent="${r.id}"` : ''}${cand ? ` data-owner="${r.id}" data-ph="${esc(mob)}" data-tok="${tok}"` : ''}>${I('wa', 'sm')}${cand ? 'رسالة الموافقة' : 'تحقق عبر واتساب'}</a>` : ''}
      </div><div class="ops sub">
        ${r.phones && r.phones[0] ? `<a class="btn btn-soft" href="${telHref(r.phones[0])}">${I('phone', 'sm')}اتصال</a>` : ''}
        ${cand && isSent(r) ? `<button class="btn btn-soft" data-sent="${r.id}">إلغاء «أُرسلت»</button>` : ''}
        ${cand && !isSent(r) && !mob ? `<button class="btn btn-soft" data-sent="${r.id}">${SENT} تواصلتُ معه</button>` : ''}
        ${targets.map((x) => `<button class="btn btn-soft" data-attach="${r.id}" data-to="${x.id}">${I('merge', 'sm')}ضمّ إلى «${esc(x.name.slice(0, 28))}»</button>`).join('')}
        ${cand && !targets.length ? `<button class="btn btn-soft" data-attach="${r.id}">${I('merge', 'sm')}ضمّ لبطاقة</button>` : ''}
        ${cand ? `<button class="btn btn-soft" data-later="${r.id}">${I('search', 'sm')}للبحث لاحقاً</button>` : ''}
        <button class="btn btn-soft" data-edit="${r.id}">${I('edit', 'sm')}تعديل</button>
        <button class="btn btn-danger" data-reject="${r.id}">${I('x', 'sm')}${cand ? 'استبعاد' : 'رفض'}</button>
        <button class="btn btn-danger" data-delrow="${r.id}">${I('trash', 'sm')}حذف نهائي</button>
      </div></div>`}`;
    }).join('') || '<div class="empty"><p>لا شيء هنا.</p></div>')
      + (rows.length > lim ? `<button class="btn btn-soft btn-block mt" type="button" data-more>عرض المزيد (${fmtNum(rows.length - lim)} متبقٍ)</button>` : '');
  };
  draw();
  if (cand) drawCandBulk($('#cand-bulk', el), { curRows, redraw: () => viewPending(el, mode), el });
  const q = $('#cand-q', el);
  if (q) q.addEventListener('input', debounce(() => { A.candQ = q.value; A.pendLimit[mode] = PEND_PAGE; draw(); }, 200));
  // إعادة الرسم بعد كل إجراء مع تحديث العدّادات (وتبويبات «الطلبات والبلاغات» إن كنا داخلها)
  const again = () => { renderNavCounts(); if (el.id === 'hub-box') viewCands($('#content')); else viewPending(el, mode); };
  el.onchange = (e) => {
    const cb = e.target.closest('[data-csel]');
    if (!cb) return;
    const id = Number(cb.dataset.csel);
    if (cb.checked) A.candSel.add(id); else A.candSel.delete(id);
    if (el.onCandSel) el.onCandSel();
  };
  el.onclick = async (e) => {
    const tab = e.target.closest('[data-ctab]');
    if (tab) { A.candTab = tab.dataset.ctab; A.pendLimit[mode] = PEND_PAGE; viewPending(el, mode); return; }
    if (e.target.closest('[data-more]')) { A.pendLimit[mode] = (A.pendLimit[mode] || PEND_PAGE) + PEND_PAGE; draw(); return; }
    const at = e.target.closest('[data-attach]');
    if (at) { attachCand(Number(at.dataset.attach), at.dataset.to ? Number(at.dataset.to) : null, again); return; }
    const wa = e.target.closest('[data-wa-sent]');
    if (wa) {
      // يفتح واتساب برسالة الموافقة، ويُسجَّل «أُرسلت» في الخلفية (التراجع من تبويب «بانتظار الرد»)
      const r0 = A.byId.get(Number(wa.dataset.waSent));
      if (!r0 || isSent(r0)) return;
      const note = `${r0.admin_note ? `${r0.admin_note}\n` : ''}${SENT} طُلبت الموافقة ${dayDam()}`;
      rest(`listings?id=eq.${r0.id}`, { method: 'PATCH', body: { admin_note: note }, headers: rep, keepalive: true })
        .then(([row]) => { upsertLocal(row); toast('سُجّلت «أُرسلت» ✓ — التراجع من «بانتظار الرد»'); again(); })
        .catch((err) => toast(errMsg(err), true));
      return;
    }
    const ue = e.target.closest('[data-unedit]');
    if (ue) {
      const r2 = A.byId.get(Number(ue.dataset.unedit));
      if (!r2) return;
      const body = uneditPatch(r2);
      upsertLocal({ ...r2, ...body });
      toast('خرجت من «تعديل» ✓');
      again();
      rest(`listings?id=eq.${r2.id}`, { method: 'PATCH', body, headers: rep })
        .then(([row]) => upsertLocal(row))
        .catch((err) => { upsertLocal(r2); toast(`لم يُحفظ: ${errMsg(err)}`, true); again(); });
      return;
    }
    const lt = e.target.closest('[data-later],[data-unlater]');
    if (lt) {
      const r1 = A.byId.get(Number(lt.dataset.later || lt.dataset.unlater));
      if (!r1) return;
      const back = !!lt.dataset.unlater;
      const body = back ? unlaterPatch(r1) : laterPatch(r1);
      upsertLocal({ ...r1, ...body });
      toast(back ? 'أُعيد إلى «لم يُراسَل» ✓' : 'نُقل إلى قائمة البحث ✓');
      again();
      rest(`listings?id=eq.${r1.id}`, { method: 'PATCH', body, headers: rep })
        .then(([row]) => upsertLocal(row))
        .catch((err) => { upsertLocal(r1); toast(`لم يُحفظ: ${errMsg(err)}`, true); again(); });
      return;
    }
    const ms = e.target.closest('[data-sent]');
    const ap = e.target.closest('[data-approve]');
    const rj = e.target.closest('[data-reject]');
    if (!ms && !ap && !rj) return;
    const id = Number((ms || ap || rj).dataset.sent || (ms || ap || rj).dataset.approve || (ms || ap || rj).dataset.reject);
    const r = A.byId.get(id);
    if (!r) return;
    if (rj && cand && (r.phones || []).length) { excludeListing(r, again); return; }
    try {
      let body;
      if (ms) {
        const note = r.admin_note || '';
        body = { admin_note: (isSent(r) ? note.split('\n').filter((l) => !l.includes(SENT)).join('\n').trim()
          : `${note ? `${note}\n` : ''}${SENT} طُلبت الموافقة ${dayDam()}`) || null };
      } else body = { status: ap ? 'approved' : 'rejected' };
      // تنفيذ فوري على الشاشة ثم المزامنة مع الخادم في الخلفية (يُعاد الوضع السابق عند الفشل)
      const local = { ...r, ...body };
      upsertLocal(local);
      toast(ms ? (isSent(local) ? 'سُجّل التواصل ✓ — انتقل إلى «بانتظار الرد»' : 'أُلغيت علامة التواصل') : ap ? 'تم النشر ✓' : (cand ? 'تم الاستبعاد' : 'تم الرفض'));
      again();
      rest(`listings?id=eq.${id}`, { method: 'PATCH', body, headers: rep })
        .then(([row]) => { upsertLocal(row); if (!ms) refreshStats(); })
        .catch((err) => { upsertLocal(r); toast(`لم يُحفظ: ${errMsg(err)}`, true); again(); });
    } catch (err) { toast(errMsg(err), true); }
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
    sh.addEventListener('click', (e) => { const b = e.target.closest('[data-pick]'); if (b) { closeSheet(); ok(b.dataset.pick); } });
    sh.querySelector('[data-close]').addEventListener('click', () => ok(null));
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
    <form class="panel form" id="ex-form" style="margin-top:0"><h2>${I('x')}استبعاد رقم</h2>
      <label class="field"><span>الرقم <em>(أي صيغة، مثل +963 960 912 185)</em></span><textarea class="input" name="phones" dir="ltr" rows="2" placeholder="يمكن كتابة أكثر من رقم، كل رقم في سطر" required></textarea></label>
      <label class="field"><span>ملاحظة <em>(اختياري)</em></span><input class="input" name="note" maxlength="300"></label>
      <button class="btn btn-danger" type="submit">${I('x', 'sm')}استبعاد نهائي</button></form>
    <div class="panel"><h2>${I('list')}القائمة (${fmtNum(rows.length)})</h2>
      ${rows.length ? `<button class="btn btn-soft" type="button" id="ex-dl" style="margin-bottom:10px">${I('download', 'sm')}تحميل الأرقام المستبعدة (CSV)</button>` : ''}
      ${rows.length ? rows.map((x) => `<div class="row"><span class="avatar" style="width:40px;height:40px;font-size:20px;border-radius:12px">⛔</span>
        <div style="min-width:0"><div class="nm"><bdi dir="ltr">${esc(formatPhone(x.phone))}</bdi></div><div class="sub"><span>${esc(x.name || 'بلا بطاقة')}</span>${x.note ? `<span>${esc(x.note)}</span>` : ''}<span>${timeAgo(x.created_at)}</span></div></div>
        <div class="ops">${(x.removed_from || []).length ? `<button class="btn btn-primary" type="button" data-back="${esc(x.phone)}">${I('history', 'sm')}إعادة الرقم لبطاقته</button><button class="btn btn-soft" type="button" data-unex="${esc(x.phone)}">إعادة السماح فقط</button>` : `<button class="btn btn-soft" type="button" data-unex="${esc(x.phone)}">إعادة السماح</button>`}</div></div>`).join('') : '<div class="empty"><p>لا أرقام مستبعدة.</p></div>'}</div>`;
  const dl = $('#ex-dl', el);
  if (dl) dl.onclick = () => {
    const q = (v) => { const t = String(v ?? ''); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const csv = '\ufeff' + ['الرقم,اسم البطاقة,ملاحظة,تاريخ الاستبعاد', ...A.excluded.map((x) => [x.phone, x.name, x.note, (x.created_at || '').slice(0, 10)].map(q).join(','))].join('\r\n');
    download(`excluded-numbers-${dayDam()}.csv`, csv, 'text/csv;charset=utf-8');
  };
  // حذف بطاقة بالرقم: بحث بآخر الأرقام ثم «حذف نهائي» يستبعد الرقم ويرفض البطاقة (كما لو حذفها صاحبها)
  const qdIn = $('#qd-q', el), qdOut = $('#qd-res', el);
  const qdTail = (v) => String(v || '').replace(/\D/g, '').slice(-9);
  qdIn.addEventListener('input', () => {
    const t = qdTail(qdIn.value);
    const hits = t.length >= 6 ? A.listings.filter((r) => (r.phones || []).some((p) => qdTail(p).endsWith(t) || t.endsWith(qdTail(p)))).slice(0, 8) : [];
    qdOut.innerHTML = t.length < 6 ? '' : hits.length ? hits.map((r) => `<div class="row"><div style="min-width:0"><div class="nm">${esc(r.name)}</div><div class="sub"><span>${(r.phones || []).map((p) => `<bdi dir="ltr">${esc(formatPhone(p))}</bdi>`).join('، ')}</span>${r.status === 'rejected' ? '<span>محذوفة</span>' : ''}</div></div>
      <div class="ops">${(r.phones || []).filter((p) => qdTail(p).endsWith(t) || t.endsWith(qdTail(p))).map((p) => `<button class="btn btn-danger" type="button" data-qd="${r.id}" data-ph="${esc(p)}">${I('trash', 'sm')}حذف هذا الرقم</button>`).join('')}</div></div>`).join('') : '<p class="muted">لا بطاقة بهذا الرقم. إن لم تكن موجودة فاستبعده من النموذج أدناه كي لا يُنشر.</p>';
  });
  qdOut.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-qd]');
    if (!b) return;
    const r = A.listings.find((x) => x.id === Number(b.dataset.qd));
    const ph = b.dataset.ph;
    const left = r ? (r.phones || []).filter((x) => x !== ph).length : 0;
    if (!r || !(await confirmBox(`حذف الرقم <b dir="ltr">${esc(formatPhone(ph))}</b> نهائياً من «${esc(r.name)}»؟ ${left ? `تبقى البطاقة (فيها ${fmtNum(left)} رقم آخر).` : 'لا رقم آخر فيها فتُحذف البطاقة.'} يمكنك التراجع من القائمة أدناه.`, { ok: 'حذف الرقم', danger: true }))) return;
    b.disabled = true;
    try {
      const { done } = excludePhones([ph], r.name);
      await done;
      if (!left) {
        const [row] = await rest(`listings?id=eq.${r.id}`, { method: 'PATCH', body: { status: 'rejected' }, headers: rep });
        if (row) upsertLocal(row);
      }
      refreshStats();
      toast(left ? 'حُذف الرقم وبقيت البطاقة ✓' : 'حُذف الرقم والبطاقة ✓');
      renderNavCounts();
      if ($('#ex-form', el)) viewExcluded(el);
    } catch (err) { toast(`لم يكتمل الحذف: ${errMsg(err)}`, true); b.disabled = false; }
  });
  $('#ex-form', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const phones = String(fd.get('phones')).split(/[\n،,;]+/).map((t) => t.trim()).filter(Boolean);
    const btn = e.target.querySelector('[type=submit]');
    try {
      const { count, done } = excludePhones(phones, String(fd.get('note') || '').trim() || null);
      toast(`استُبعد ${fmtNum(count)} رقم ✓`);
      renderNavCounts();
      viewExcluded(el);
      done.then(() => { if (el.isConnected && $('#ex-form', el)) viewExcluded(el); renderNavCounts(); })
        .catch((err) => { toast(`لم يُحفظ الاستبعاد: ${errMsg(err)}`, true); if (el.isConnected) viewExcluded(el); });
    } catch (err) { toast(errMsg(err), true); btn.disabled = false; }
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
      viewExcluded(el);
    } catch (err) { toast(errMsg(err), true); }
  };
}

// ─────────────── المرشحون ───────────────

function hashParam(k) { return new URLSearchParams(location.hash.split('?')[1] || '').get(k); }

/** أعداد الصندوق الموحّد: المرشحون (للمراسلة / بانتظار الرد)، طلبات الانضمام، البلاغات المفتوحة */
function hubCounts() {
  const pend = A.listings.filter((r) => r.status === 'pending');
  const todo = pend.filter((r) => isCand(r) && !isSent(r)).length;
  const sent = pend.filter((r) => isCand(r) && isSent(r)).length;
  return { todo, sent, cand: todo + sent, req: pend.filter((r) => !isCand(r)).length, rep: A.reports.filter((r) => r.status === 'open').length };
}
/** الشاشة الافتراضية (منذ 11/12 مجدداً): لوحة حملة «فرسان الفجر وحور السحر» (برنامج مستقل على majid.cfd) مضمّنة بملء الشاشة بلا أزرار.
 *  الإطار يُنشأ مرة واحدة ويبقى محمّلاً في الخلفية (فيعود إليه فوراً)، ونرسل له أعداد مهام الدليل ليعرضها بعد آخر المنتسبين. */
const FAJR_ADMIN = 'https://majid.cfd/fajr/admin/';
const FAJR_ORIGIN = 'https://majid.cfd';
function hubCounts2() { const c = hubCounts(); return { t: 'dalil', todo: c.todo, sent: c.sent, req: c.req, rep: c.rep }; }
function postFajr() { const f = $('#fj-if'); if (f && f.contentWindow) f.contentWindow.postMessage(hubCounts2(), FAJR_ORIGIN); }
window.addEventListener('message', (e) => { if (e.origin === FAJR_ORIGIN && e.data && e.data.t === 'ready') postFajr(); });
function showFajr(on) {
  const w = $('#fj-wrap');
  if (!w) return;
  if (on && !$('#fj-if', w)) w.innerHTML = `<iframe id="fj-if" src="${FAJR_ADMIN}" title="لوحة الحملة" allow="clipboard-write; fullscreen"></iframe>`;
  w.hidden = !on;
}
function viewFajr(el) { el.innerHTML = ''; showFajr(true); }

// ─────────────── الأرقام الواردة: بوابة واحدة (مرشحون، طلبات انضمام، بلاغات، استيراد) ───────────────

function viewCands(el) {
  let tp = hashParam('tab');
  if (tp === 'req') tp = 'todo';   // الطلبات صارت مرشحين
  if (['cand', 'rep', 'imp'].includes(tp)) { A.inboxTab = tp; history.replaceState(null, '', '#cands'); }
  else if (['todo', 'sent', 'all', 'later', 'edit'].includes(tp)) { A.inboxTab = 'cand'; A.candTab = tp; history.replaceState(null, '', '#cands'); }
  else if (tp === 'verify') { A.inboxTab = 'cand'; history.replaceState(null, '', '#cands'); setTimeout(verifyQueue, 0); }
  const tab = A.inboxTab;
  const c = hubCounts();
  const tile = (k, ic, l, n, hint) => `<button type="button" class="hub-tile${tab === k ? ' on' : ''}${n ? ' has' : ''}" data-itab="${k}" aria-pressed="${tab === k}">${I(ic)}<b>${n === null ? '' : fmtNum(n)}</b><span>${l}</span><small>${hint}</small></button>`;
  el.innerHTML = `<div class="hub-tiles">
      ${tile('cand', 'tag', 'المرشحون', c.cand, c.todo ? `${fmtNum(c.todo)} للمراسلة` : 'للمراجعة قبل النشر')}
      ${tile('rep', 'flag', 'البلاغات', c.rep, 'تصحيح أو إخفاء')}
      ${tile('imp', 'upload', 'استيراد CSV', null, 'ملف أرقام')}</div><div id="hub-box"></div>`;
  el.querySelectorAll('[data-itab]').forEach((b) => b.addEventListener('click', () => { A.inboxTab = b.dataset.itab; A.candQ = ''; viewCands(el); }));
  const box = $('#hub-box', el);
  if (tab === 'rep') viewReports(box);
  else if (tab === 'imp') {
    box.innerHTML = '<div class="warnbox" style="margin-bottom:12px">كل ما يُستورد هنا يُضاف «مرشحاً» للمراجعة، ولا يُنشر حتى توافق عليه.</div><div class="panel" style="margin:0"><div id="imp-c"></div></div>';
    csvImportPanel($('#imp-c', box), { forceCand: true, onDone: () => { A.inboxTab = 'cand'; A.candTab = 'todo'; location.hash = 'cands'; } });
  } else if (tab === 'req') viewPending(box, 'req');
  else {
    box.innerHTML = `<div id="cand-box"></div><details class="hub-help"><summary>${I('info', 'sm')}كيف يعمل المرشحون؟</summary><p>المرشحون أرقام للمراجعة فقط، لا تظهر في الدليل. أرسل رسالة الموافقة ثم اضغط «أرسلتُ الرسالة» لينتقل إلى «بانتظار الرد». وحين يرد صاحب الرقم ابحث عنه بجزء من رقمه، واضغط «وافق — انشر».</p></details>`;
    viewPending($('#cand-box', box), 'cand');
  }
}

// ─────────────── «الرقم خطأ»: حذف الرقم أو تأكيده (من البلاغات أو من رابط الرسالة #rm) ───────────────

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
      if (r && !left) {
        const [row] = await rest(`listings?id=eq.${r.id}`, { method: 'PATCH', body: { status: 'rejected' }, headers: rep });
        if (row) upsertLocal(row);
      }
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

/** رابط ‎#sig من رسالة واتساب وصلتك من رقم صاحب النشاط: بعد تحققك أن المحادثة من الرقم نفسه يُعلَّم البلاغ «مؤكَّداً من واتساب الرقم»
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
const inHamaArea = (lat, lng) => lat >= 34.4 && lat <= 35.6 && lng >= 36.2 && lng <= 37.6; // حماة وريفها

function viewReports(el) {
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
          <a class="btn btn-soft" href="https://www.google.com/maps?q=${g.lat},${g.lng}" target="_blank" rel="noopener">${I('map', 'sm')}فتح الموقع</a>
          ${l && !same ? `<button class="btn btn-primary" data-setloc="${r.id}">📍 اعتماد الموقع</button>` : ''}
          ${same ? '<span class="muted">✓ هذا موقع البطاقة الآن</span>' : ''}</div>
          ${!inHamaArea(g.lat, g.lng) ? `<div class="warnbox">${I('alert', 'sm')}الموقع خارج حماة وريفها: ربما لم يكن صاحب الرقم في المحل.</div>` : ''}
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
      if (!(await confirmBox(`تطبيق هذا التعديل على «${esc(l0.name)}»؟<br>${ed.map(editText).join('<br>')}${locP ? `<br>📍 وموقع المحل على الخريطة${!inHamaArea(locP.lat, locP.lng) ? ' (<b>خارج حماة وريفها</b>)' : ''}` : ''}${rp.by_sender && !rp.confirmed_at ? '<br><b>تنبيه:</b> الطلب من جهاز المرسل ولم يصل تأكيد واتساب من الرقم.' : ''}`, { ok: 'طبّق التعديل' }))) return;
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
        body.admin_note = `${l0.admin_note ? `${l0.admin_note}\n` : ''}✏️ ${dayDam()} اعتُمد تعديل صاحب الرقم (بلاغ #${rp.id}): ${ed.map((c) => `${c.label} «${c.from || '—'}» ← «${c.to || '—'}»`).join('؛ ')}${locP ? `؛ الموقع ${locP.lat},${locP.lng}${l0.lat != null ? ` (القديم ${l0.lat},${l0.lng})` : ''}` : ''}`;
        if (locP) Object.assign(body, ownerLoc(l0, locP));
        const [row] = await rest(`listings?id=eq.${l0.id}`, { method: 'PATCH', body, headers: rep });
        upsertLocal(row);
        if (rp.status === 'open') await rest(`reports?id=eq.${rp.id}`, { method: 'PATCH', body: { status: 'resolved', resolved_at: new Date().toISOString() }, headers: { Prefer: 'return=minimal' } });
        A.reports = await rest(reportsQuery());
        toast('طُبّق التعديل على البطاقة ✓');
        renderNavCounts();
        viewReports(el);
      } catch (err) { ae.disabled = false; toast(`لم يُحفظ: ${errMsg(err)}`, true); }
      return;
    }
    if (sl) {
      // اعتماد موقع المحل الذي أرسله صاحب الرقم: الإحداثيات ورابط الخريطة منها، ويزول وسم «موقع-تقريبي»، مع سطر في الملاحظة
      const rp = A.reports.find((x) => x.id === Number(sl.dataset.setloc));
      const g = rp && reportLoc(rp);
      const l0 = rp && A.byId.get(rp.listing_id);
      if (!g || !l0) return;
      if (!(await confirmBox(`اعتماد هذا الموقع لـ«${esc(l0.name)}» على الخريطة؟${rp.by_sender ? '<br><b>تنبيه:</b> الطلب من جهاز المرسل لا صاحب الرقم.' : ''}${!inHamaArea(g.lat, g.lng) ? '<br><b>تنبيه:</b> الموقع خارج حماة وريفها.' : ''}`, { ok: 'اعتمد الموقع' }))) return;
      sl.disabled = true;
      try {
        const note = `${l0.admin_note ? `${l0.admin_note}\n` : ''}📍 ${dayDam()} موقع من صاحب الرقم (بلاغ #${rp.id}${g.acc != null ? `، دقة ±${g.acc} م` : ''})${l0.lat != null ? `؛ القديم ${l0.lat},${l0.lng}` : ''}`;
        const [row] = await rest(`listings?id=eq.${l0.id}`, { method: 'PATCH', body: { ...ownerLoc(l0, g), admin_note: note }, headers: rep });
        upsertLocal(row);
        toast('اعتُمد الموقع ✓ — أغلق البلاغ بـ«تمت المعالجة» إن انتهى');
        viewReports(el);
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
        viewReports(el);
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
        renderNavCounts();
        viewReports(el);
      } catch (err) { vf.disabled = false; toast(`لم يكتمل: ${errMsg(err)}`, true); }
      return;
    }
    if (rmp || okp) {
      const rep0 = A.reports.find((x) => x.id === Number((rmp || okp).dataset.rmphone || (rmp || okp).dataset.okphone));
      if (rep0 && rep0.phone) phoneAction(rep0.phone, rmp ? 'delete' : 'ok', rep0.listing_id, () => viewReports(el));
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
        A.reports = A.reports.map((x) => (x.id === row.id ? row : x));
        toast('تم التحديث');
        refreshStats();
        viewReports(el);
      }
      if (hide) {
        const [row] = await rest(`listings?id=eq.${hide.dataset.hide}`, { method: 'PATCH', body: { status: 'hidden' }, headers: rep });
        upsertLocal(row);
        toast('تم إخفاء النشاط من الدليل');
        viewReports(el);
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

function filtered() {
  const f = A.f;
  const rows = f.q.trim() ? (ensureIndex(), A.index).search(f.q).results.map((c) => c._row) : sortedAll(f.sort);
  return rows.filter((r) => {
    if (f.status !== 'all' && r.status !== f.status) return false;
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
      <input class="input grow" id="f-q" type="search" placeholder="ابحث بالاسم أو الرقم أو العنوان…" value="${esc(f.q)}">
      <select class="input" id="f-status"><option value="all">كل الحالات</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${f.status === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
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
    $('#rows').innerHTML = `<p class="muted" style="margin:0 0 10px;font-size:14px">${fmtNum(rows.length)} نتيجة <button class="btn btn-ghost" style="min-height:30px;padding:0 8px" id="sel-all">تحديد الكل في الصفحة</button></p>
      <div class="rows">${slice.map((r) => listingRow(r)).join('') || '<div class="empty"><p>لا نتائج.</p></div>'}</div>
      ${pages > 1 ? `<div class="pager"><button class="btn btn-soft" id="pg-prev" ${A.page === 0 ? 'disabled' : ''}>السابق</button><span>${fmtNum(A.page + 1)} / ${fmtNum(pages)}</span><button class="btn btn-soft" id="pg-next" ${A.page >= pages - 1 ? 'disabled' : ''}>التالي</button></div>` : ''}`;
    $('#sel-all').onclick = () => { slice.forEach((r) => A.selected.add(r.id)); draw(); };
    if ($('#pg-prev')) { $('#pg-prev').onclick = () => { A.page--; draw(); window.scrollTo(0, 0); }; $('#pg-next').onclick = () => { A.page++; draw(); window.scrollTo(0, 0); }; }
    drawBulk();
  };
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
    const bulkPatch = async (body, msg) => {
      try {
        const rows = await rest(`listings?id=in.(${ids.join(',')})`, { method: 'PATCH', body, headers: rep });
        rows.forEach((r) => { const i = A.listings.findIndex((x) => x.id === r.id); if (i > -1) A.listings[i] = r; });
        indexListings();
        A.selected.clear();
        toast(msg);
        refreshStats();
        draw();
      } catch (err) { toast(errMsg(err), true); }
    };
    $('#b-cat').onchange = (e) => e.target.value && bulkPatch({ category_id: Number(e.target.value) }, 'تم نقل التصنيف');
    $('#b-area').onchange = (e) => e.target.value && bulkPatch({ area: e.target.value }, 'تم تعيين الحي');
    $('#b-status').onchange = (e) => e.target.value && bulkPatch({ status: e.target.value }, 'تم تغيير الحالة');
    $('#b-clear').onclick = () => { A.selected.clear(); draw(); };
    $('#b-del').onclick = async () => {
      if (!(await confirmBox(`حذف ${fmtNum(ids.length)} نشاطاً نهائياً؟ لا يمكن التراجع (يمكنك بدلاً من ذلك إخفاؤها).`, { ok: 'حذف نهائي', danger: true }))) return;
      try {
        await rest(`listings?id=in.(${ids.join(',')})`, { method: 'DELETE' });
        A.listings = A.listings.filter((r) => !A.selected.has(r.id));
        indexListings();
        A.selected.clear();
        toast('تم الحذف');
        refreshStats();
        draw();
      } catch (err) { toast(errMsg(err), true); }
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

// تعديل نشاط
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

function editListing(id, preset = {}) {
  const r = id ? A.byId.get(id) : { name: '', category_id: null, phones: [], tags: [], status: 'pending', featured: false, verified: false, no_whatsapp: false, ...preset };
  if (!r) return;
  const phones = (r.phones && r.phones.length ? r.phones : ['']);
  const body = `<form class="form" id="edit-form" novalidate>
    ${id ? '' : `<div class="field full" style="margin-bottom:10px"><span>📋 الصق نص الإعلان <em>(يستخرج الاسم والأرقام والعنوان)</em></span><textarea class="input" id="paste-ad" rows="3" placeholder="الصق هنا نص الإعلان من فيسبوك أو واتساب"></textarea><button class="btn btn-soft" type="button" id="paste-go" style="justify-self:start;margin-top:6px">استخراج</button></div>`}
    <div class="form-grid two">
      <label class="field full"><span>الاسم <i>*</i></span><input class="input" name="name" required maxlength="160" value="${esc(r.name)}"></label>
      <label class="field"><span>التصنيف</span><input class="input sel-filter" type="search" autocomplete="off" placeholder="ابحث في التصنيفات…" aria-label="ابحث في التصنيفات" style="margin-bottom:6px"><select class="input" name="category_id"><option value="">بلا تصنيف</option>${A.cats.map((c) => `<option value="${c.id}"${r.category_id === c.id ? ' selected' : ''}>${esc(c.icon)} ${esc(c.name)}</option>`).join('')}</select></label>
      <label class="field"><span>الحالة</span><select class="input" name="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${r.status === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
      <div class="field full"><span>الأرقام <em>(الأول هو الأساسي)</em></span><div class="phones-edit" id="phones">${phones.map((p) => phoneInput(p)).join('')}</div>
        <button class="btn btn-ghost" type="button" id="add-phone" style="justify-self:start">${I('plus', 'sm')}رقم آخر</button></div>
      <label class="field"><span>رقم واتساب مختلف <em>(اختياري)</em></span><input class="input" name="whatsapp" dir="ltr" value="${esc(r.whatsapp || '')}" placeholder="تلقائياً: أول رقم جوال"></label>
      <label class="field"><span>الحي</span><input class="input sel-filter" type="search" autocomplete="off" placeholder="ابحث في الأحياء…" aria-label="ابحث في الأحياء" style="margin-bottom:6px"><select class="input" name="area"><option value="">—</option>${r.area && !A.areas.some((a) => a.name === r.area) ? `<option selected>${esc(r.area)}</option>` : ''}${A.areas.map((a) => `<option${r.area === a.name ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <label class="field full"><span>العنوان</span><input class="input" name="address" maxlength="400" value="${esc(r.address || '')}"></label>
      <div class="field full"><span>رابط الخريطة</span><div style="display:flex;gap:8px"><input class="input" name="map_url" dir="ltr" maxlength="1200" value="${esc(r.map_url || '')}" style="flex:1"><button class="btn btn-soft" type="button" id="parse-map">استخراج الإحداثيات</button></div></div>
      <label class="field full"><span>الإحداثيات (الصق هنا: 35.142378,36.776854)</span><input class="input" name="coords" dir="ltr" inputmode="text" autocomplete="off" placeholder="35.142378,36.776854" value="${r.lat != null && r.lng != null ? `${r.lat},${r.lng}` : ''}"></label>
      <input type="hidden" name="lat" value="${r.lat ?? ''}"><input type="hidden" name="lng" value="${r.lng ?? ''}">
      <label class="field"><span>الموقع الإلكتروني</span><input class="input" name="website" dir="ltr" maxlength="300" value="${esc(r.website || '')}"></label>
      <label class="field"><span>وسوم <em>(مفصولة بفاصلة: تخصص، خدمات…)</em></span><input class="input" name="tags" value="${esc((r.tags || []).join('، '))}"></label>
      <label class="field full"><span>نبذة تظهر للزوار</span><textarea class="input" name="description" maxlength="600">${esc(r.description || '')}</textarea></label>
      <label class="field full"><span>ملاحظة إدارية <em>(لا تظهر للزوار)</em></span><textarea class="input" name="admin_note" style="min-height:64px">${esc(r.admin_note || '')}</textarea></label>
      <div class="field full"><span>🕘 ساعات العمل <em>(تظهر «مفتوح الآن» للزوار)</em></span>
        <div class="form-grid two">
          <label class="field"><span>يفتح</span><input class="input" type="time" name="hrs_o" value="${esc(((A.settings.hours || {})[r.id] || '').split(';')[0].split('-')[0] === '24' ? '' : ((A.settings.hours || {})[r.id] || '').split(';')[0].split('-')[0] || '')}"></label>
          <label class="field"><span>يغلق</span><input class="input" type="time" name="hrs_c" value="${esc(((A.settings.hours || {})[r.id] || '').split(';')[0].split('-')[1] || '')}"></label>
          <label class="field"><span>يوم العطلة</span><select class="input" name="hrs_x">${[['', 'لا عطلة'], ['5', 'الجمعة'], ['0', 'الأحد'], ['6', 'السبت'], ['1', 'الاثنين'], ['2', 'الثلاثاء'], ['3', 'الأربعاء'], ['4', 'الخميس']].map(([v, t]) => `<option value="${v}"${((A.settings.hours || {})[r.id] || '').split(';')[1] === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
          <label class="check" style="align-self:end"><input type="checkbox" name="hrs_24" ${((A.settings.hours || {})[r.id] || '').startsWith('24') ? 'checked' : ''}><span>24 ساعة</span></label>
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
      ${id ? `<a class="btn btn-soft" href="/?l=${id}" target="_blank">${I('eye', 'sm')}عرض</a><button class="btn btn-soft" type="button" id="merge-btn">${I('merge', 'sm')}دمج</button>${(r.phones || []).length ? `<button class="btn btn-soft" type="button" id="excl-btn">${I('x', 'sm')}استبعاد رقم نهائياً</button>` : ''}<button class="btn btn-danger" type="button" id="del-btn" aria-label="حذف">${I('trash', 'sm')}</button>` : ''}
    </div>
  </form>`;
  const sh = openSheet(id ? `تعديل: ${esc(r.name)}` : 'نشاط جديد', body);
  const form = sh.querySelector('#edit-form');
  const pasteGo = sh.querySelector('#paste-go');
  if (pasteGo) pasteGo.onclick = () => {
    const txt = toLatinDigits(sh.querySelector('#paste-ad').value || '');
    const found = [...new Set((txt.match(/\+?\d[\d ]{7,}\d/g) || []).map((x) => normalizePhone(x)).filter((x) => /^0(9\d{8}|1\d{8})$/.test(x)))];
    const lines = txt.split(/\n+/).map((l) => l.replace(/[\p{Extended_Pictographic}\uFE0F*_~#]/gu, '').trim()).filter(Boolean);
    const fe = form.elements;
    if (!fe.name.value) {
      const nm = lines.find((l) => l.length >= 3 && l.length <= 80 && !/\d{7,}/.test(l) && !/^(العنوان|للتواصل|للطلب|اتصل)/.test(l));
      if (nm) fe.name.value = nm.replace(/^(افتتاح|مرحبا|أهلاً وسهلاً)[^\u0600-\u06FF]*/,'').slice(0, 160);
    }
    const ad = lines.find((l) => /^(العنوان|عنواننا|الموقع)\s*[:：-]/.test(l) || /العنوان/.test(l) && l.length < 140);
    if (ad && !fe.address.value) fe.address.value = ad.replace(/^.*?العنوان[^:：]*[:：-]?\s*/, '').slice(0, 400);
    if (found.length) { sh.querySelector('#phones').innerHTML = found.map((x) => phoneInput(x)).join(''); }
    toast(found.length ? `استُخرج ${found.length} رقم ✓ راجع الاسم والعنوان` : 'لم أجد رقماً في النص', !found.length);
  };
  sh.querySelector('#add-phone').onclick = () => sh.querySelector('#phones').insertAdjacentHTML('beforeend', phoneInput(''));
  sh.querySelector('#phones').onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) b.closest('.ph').remove(); };
  { // الإحداثيات حقل واحد «lat,lng»؛ اللصق في أي من الخانتين يحدّث الآخر والموقع فوراً
    const fe = form.elements, pair = (t) => { const m = String(t || '').match(/(-?\d{1,3}\.\d{3,})[\s,،]+(-?\d{1,3}\.\d{3,})/); return m ? [m[1], m[2]] : null; };
    const setLL = (la, ln) => { fe.lat.value = la; fe.lng.value = ln; };
    fe.coords.addEventListener('input', () => {
      const c = pair(fe.coords.value);
      if (c) { setLL(c[0], c[1]); if (!fe.map_url.value || /query=-?\d/.test(fe.map_url.value) || plainCoords(fe.map_url.value)) fe.map_url.value = coordsUrl(c[0], c[1]); }
      else if (!fe.coords.value.trim()) setLL('', '');
    });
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
    }).catch(() => {});
    const exb = sh.querySelector('#excl-btn');
    if (exb) exb.onclick = () => excludeListing(r, () => { closeSheet(); route(); });
    sh.querySelector('#del-btn').onclick = async () => {
      if (!(await confirmBox(`حذف «${esc(r.name)}» نهائياً؟ يمكنك بدلاً من ذلك تغيير حالته إلى «مخفي».`, { ok: 'حذف نهائي', danger: true }))) return;
      try { await rest(`listings?id=eq.${id}`, { method: 'DELETE' }); removeLocal(id); closeSheet(); toast('تم الحذف'); refreshStats(); route(); } catch (err) { toast(errMsg(err), true); }
    };
    // F6: الدمج يفتح نافذة أخرى، فننبّه قبل ضياع التعديلات غير المحفوظة
    const snap = () => JSON.stringify([[...new FormData(form)], $$('.ph input', form).map((i) => i.value)]);
    const initial = snap();
    sh.querySelector('#merge-btn').onclick = async () => {
      if (snap() !== initial && !(await confirmBox('لديك تعديلات غير محفوظة ستُفقد عند الانتقال إلى الدمج. متابعة؟', { ok: 'متابعة' }))) return;
      mergeDialog(id);
    };
  }
  const openedAt = id ? (A.byId.get(id) || {}).updated_at : null;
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
      map_url: safeUrl(fd.get('map_url')) || null,
      lat: num(fd.get('lat')),
      lng: num(fd.get('lng')),
      website: safeUrl(fd.get('website')) || null,
      tags: fd.get('tags').split(/[،,]/).map((t) => t.trim()).filter(Boolean),
      description: fd.get('description').trim() || null,
      admin_note: fd.get('admin_note').trim() || null,
      featured: fd.has('featured'),
      verified: fd.has('verified'),
      no_whatsapp: fd.has('no_whatsapp'),
    };
    const pc = plainCoords(fd.get('map_url'));   // إحداثيات مكتوبة في خانة الرابط: تُحفظ كموقع ورابط خرائط
    if (pc) { body.lat = pc[0]; body.lng = pc[1]; body.map_url = coordsUrl(pc[0], pc[1]); }
    if (body.name.length < 2) { err.textContent = 'الاسم مطلوب.'; err.hidden = false; return; }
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
      if (id && openedAt && !form.dataset.staleOk) {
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
        ? await rest(`listings?id=eq.${id}`, { method: 'PATCH', body, headers: rep })
        : await rest('listings', { method: 'POST', body: { ...body, source: 'admin' }, headers: rep });
      upsertLocal(row);
      if (row && row.id) {
        // ساعات العمل في إعداد عام settings.hours (بلا عمود جديد)
        const rg = fd.get('hrs_24') ? '24' : (fd.get('hrs_o') && fd.get('hrs_c') ? `${fd.get('hrs_o')}-${fd.get('hrs_c')}` : '');
        const val = rg ? `${rg}${fd.get('hrs_x') ? `;${fd.get('hrs_x')}` : ''}` : '';
        const cur = (A.settings.hours || {})[row.id] || '';
        if (val !== cur) {
          const [hs] = await rest('settings?key=eq.hours&select=value'); // الأحدث من القاعدة: كي لا يُمحى دوام أُضيف من جهاز آخر
          const hours = { ...((hs && hs.value) || {}) };
          if (val) hours[row.id] = val; else delete hours[row.id];
          await rest('settings?on_conflict=key', { method: 'POST', body: { key: 'hours', value: hours, is_public: true }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
          A.settings.hours = hours;
        }
      }
      closeSheet();
      toast('تم الحفظ ✓');
      refreshStats();
      route();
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
    chg = Object.entries(l.changes).map(([k, [a, b]]) => {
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

/** يدمج drop في keep (الأرقام والمعلومات الناقصة)، ينقل بلاغاته إلى keep ثم يحذفه */
async function mergeRows(keep, drop) {
  const body = {
    phones: [...new Set([...(keep.phones || []), ...(drop.phones || [])])],
    area: keep.area || drop.area,
    address: keep.address || drop.address,
    whatsapp: keep.whatsapp || drop.whatsapp || null,
    website: keep.website || drop.website,
    description: keep.description || drop.description,
    ...mergeLoc(keep, drop),
    admin_note: mergeNote(keep, [drop]),
  };
  const [row] = await rest(`listings?id=eq.${keep.id}`, { method: 'PATCH', body, headers: rep });
  await rest(`reports?listing_id=eq.${drop.id}`, { method: 'PATCH', body: { listing_id: keep.id } });
  const [hid] = await rest(`listings?id=eq.${drop.id}`, { method: 'PATCH', body: dropPatch(drop, keep.id), headers: rep });
  upsertLocal(row);
  upsertLocal(hid);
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
    const res = q ? (ensureIndex(), A.index).search(q).results.map((c) => c._row).filter((x) => x.id !== keepId).slice(0, 10) : sameP;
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
      route();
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
  A.settings.dup_ok = list;
  cache.later();
}

// ─────────────── اقتراح الحي من العنوان ───────────────
/** كلمات قبل اسم الحي تجعله اسم مكان آخر لا الحي («طريق مصياف»، «مجمع شيزر»، «جامع المناخ»…) */
const AREA_NOT_AFTER = new Set(['طريق', 'اوتوستراد', 'مجمع', 'جامع', 'مسجد', 'مطعم', 'مؤسسه', 'مدرسه', 'مشفى', 'فندق', 'كراج', 'كراجات', 'لجنه', 'اعمار', 'جوار', 'تدقيق', 'حرش', 'صيدليه', 'مخبز', 'فرن', 'كليه', 'مصايف', 'باتجاه', 'عام', 'الرئيسي', 'ضاحيه']);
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
  const odd = live.filter(oddPhone);
  const count = (fn) => live.filter(fn).length;
  const nGuess = count((r) => !r.area && r.address && guessArea(r.address));
  const group = (rs, title) => `<div class="dup-group"><b>${title}</b> <button class="btn btn-primary" type="button" data-mergegroup="${rs.map((r) => r.id).join(',')}" style="min-height:32px;padding:0 10px;margin-inline-start:8px">${I('merge', 'sm')}دمج المجموعة</button><button class="btn btn-soft" type="button" data-acceptgroup="${rs.map((r) => r.id).join(',')}" title="فروع مستقلة: لا تعرض هذه المجموعة ثانية" style="min-height:32px;padding:0 10px;margin-inline-start:6px">${I('check', 'sm')}قبول (فروع مستقلة)</button><div class="rows">${rs.map((r) => listingRow(r, { select: false, ops: `<button class="btn btn-soft" data-edit="${r.id}">${I('edit', 'sm')}تعديل</button><button class="btn btn-soft" data-merge="${r.id}">${I('merge', 'sm')}دمج</button>` })).join('')}</div></div>`;
  const rv = new Map(); let rvAny = 0;
  for (const r of live) { const is = reviewIssues(r); if (is.length) rvAny++; for (const k of is) rv.set(k, (rv.get(k) || 0) + 1); }
  el.innerHTML = `<div class="panel" style="margin-top:0"><h2>${I('check')}بوابة المراجعة</h2><p class="muted" style="margin:0 0 10px">بطاقات فيها إشكاليات محتملة (تنبيهات آلية قد تُخطئ). افتح كل نوع وراجعه.</p><div class="kpis"><button class="kpi warn" data-flag="review"><small>كل ما يحتاج مراجعة</small><b>${fmtNum(rvAny)}</b></button>${REVIEW_FLAGS.map(([k, l]) => `<button class="kpi" data-flag="${k}"><small>${l}</small><b>${fmtNum(rv.get(k) || 0)}</b></button>`).join('')}</div></div>
    <div class="kpis">
      <button class="kpi" data-flag="nophone"><small>بلا رقم</small><b>${fmtNum(count((r) => !(r.phones || []).length))}</b></button>
      <button class="kpi" data-flag="noloc"><small>بلا موقع</small><b>${fmtNum(count((r) => !r.lat && !r.map_url))}</b></button>
      <button class="kpi" data-flag="noarea"><small>بلا حي</small><b>${fmtNum(count((r) => !r.area))}</b></button>
      <button class="kpi" data-flag="odd"><small>أرقام غير اعتيادية</small><b>${fmtNum(odd.length)}</b></button>
      <button class="kpi" data-flag="latin"><small>اسم لاتيني فقط</small><b>${fmtNum(count(isLatinName))}</b></button>
      <div class="kpi ${dupPhones.length ? 'warn' : ''}"><small>أرقام مكررة</small><b>${fmtNum(dupPhones.length)}</b></div>
      <div class="kpi"><small>أسماء مكررة</small><b>${fmtNum(dupNames.length)}</b></div>
    </div>
    ${nGuess ? `<div class="panel"><h2>${I('pin')}أحياء مقترحة من العناوين</h2><p class="muted" style="margin:0 0 10px">${fmtNum(nGuess)} بطاقة بلا حي وعنوانها يذكر حياً معروفاً.</p><button class="btn btn-primary" type="button" data-areasug>${I('check', 'sm')}مراجعة الاقتراحات وحفظها</button></div>` : ''}
    <div class="panel"><h2>${I('merge')}أرقام مكررة بين أكثر من نشاط</h2>${dupPhones.length ? dupPhones.map(([p, rs]) => group(rs, `<bdi dir="ltr">${esc(formatPhone(p))}</bdi>`)).join('') : '<p class="muted">لا توجد أرقام مكررة 👌</p>'}</div>
    <div class="panel"><h2>${I('copy')}أسماء متطابقة في نفس التصنيف</h2>${dupNames.length ? dupNames.slice(0, 60).map((rs) => group(rs, esc(rs[0].name))).join('') : '<p class="muted">لا توجد أسماء مكررة 👌</p>'}</div>
    ${acceptedN ? `<div class="panel"><h2>${I('check')}مجموعات مقبولة (${fmtNum(acceptedN)})</h2><p class="muted" style="margin:0 0 10px">قبلتَها كفروع مستقلة فلا تظهر أعلاه. إن دخلت بطاقة جديدة على مجموعة منها عادت للظهور.</p><button class="btn btn-soft" type="button" data-resetdup>إعادة عرض المجموعات المقبولة</button></div>` : ''}`;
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
    if (k) { A.f = { q: '', cat: '', status: 'approved', flag: k.dataset.flag, area: '', sort: 'new' }; location.hash = 'listings'; }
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
    if (cf) { e.preventDefault(); A.f = { q: '', cat: cf.dataset.catFilter, status: 'all', flag: '', area: '', sort: 'new' }; location.hash = 'listings'; return; }
    if (sv) {
      const tr = sv.closest('tr');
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
            await rest(`listings?category_id=eq.${id}`, { method: 'PATCH', body: { category_id: to } });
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
    ${A.areas.map((a) => `<tr data-aid="${a.id}"><td><input class="input" name="name" value="${esc(a.name)}"></td>${ruralCol ? `<td class="rur"><label class="check"><input type="checkbox" name="rural" aria-label="من ريف حماة"${a.rural ? ' checked' : ''}><span>ريف</span></label></td>` : ''}<td><input class="input" name="sort" type="number" value="${a.sort}" style="width:80px"></td><td class="cnt">${fmtNum(counts.get(a.name) || 0)}</td>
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
        const [a] = await rest(`areas?id=eq.${old.id}`, { method: 'PATCH', body: { name, ...(ruralCol ? { rural: tr.querySelector('[name=rural]').checked } : {}), sort: Number(tr.querySelector('[name=sort]').value) || 100 }, headers: rep });
        if (old.name !== name) {
          await rest(`listings?area=eq.${encodeURIComponent(old.name)}`, { method: 'PATCH', body: { area: name } });
          A.listings.forEach((r) => { if (r.area === old.name) r.area = name; });
        }
        A.areas = A.areas.map((x) => (x.id === a.id ? a : x));
        indexListings();
        toast('تم الحفظ ✓');
      }
      if (dl) {
        const a = A.areas.find((x) => x.id === Number(dl.dataset.delArea));
        if (!(await confirmBox(`حذف حي «${esc(a.name)}»؟ ستبقى الأنشطة لكن بلا حي.`, { ok: 'حذف', danger: true }))) return;
        await rest(`listings?area=eq.${encodeURIComponent(a.name)}`, { method: 'PATCH', body: { area: null } });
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

function toCsv(rows) {
  const q = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [CSV_COLS.map((c) => c[0]).join(','), ...rows.map((r) => CSV_COLS.map(([, f]) => q(f(r))).join(','))].join('\r\n');
}

function parseCsv(text) {
  text = text.replace(/^﻿/, '');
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
const SITE_FILES = [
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
  'assets/img/og-fajr.jpg',
  'assets/js/admin.js',
  'assets/js/app.js',
  'assets/js/config.js',
  'assets/js/core.js',
  'assets/js/lajna.js',
  'assets/js/neighbors.js',
  'assets/js/owner.js',
  'assets/js/salawat.js',
  'assets/js/search.js',
  'assets/js/theme.js',
  'assets/vendor/leaflet/LICENSE',
  'assets/vendor/tesseract/LICENSE.md',
  'assets/vendor/tesseract/ara.traineddata.gz',
  'assets/vendor/tesseract/eng.traineddata.gz',
  'assets/vendor/tesseract/tesseract-core-lstm.wasm.js',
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
  'lajna/index.html',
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
  // المسبحة (migration 0024): مخطط tasbih لا يعرضه PostgREST فتأتي من دالة، وفي ملف مستقل (يبقى عدد الجداول 13)
  let tasbih = null;
  setStatus('البيانات: المسبحة…');
  try { tasbih = await rpc('admin_tasbih_export'); } catch (e) { if (!tsMissing(e)) problems.push(`tasbih: ${errMsg(e)}`); }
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
    tasbih: tasbih && { names: tasbih.names.length, weeks: tasbih.weeks.length, counter: tasbih.counter } };
  const sha = /^[0-9a-f]{40}$/.test(release) ? release : 'main';
  const readme = `نسخة كاملة من دليل حماة — ${meta.exported_at}
إصدار البرنامج على السيرفر: ${release || 'غير معروف'}

محتويات هذا الملف
- data.json : كل جداول القاعدة (${Object.keys(counts).join('، ')}) بصيغة JSON.
${tasbih ? '- tasbih.json: بيانات مسبحة جامع عبد الرحمن بن عوف (الأسماء، الأسابيع، الإجماليات، العدّاد العام، الحدود).\n' : ''}- site/     : كل ملفات الدليل والإدارة كما يخدمها الموقع الآن (الواجهة كاملة).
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
4) المسبحة: من tasbih.json إلى جداول المخطط tasbih بالترتيب names، ثم weeks وtotals وrenamed وsimilar_ok وfb_base، ثم counter وsettings.

تنبيه: الملف غير مشفّر ويحوي أرقاماً وملاحظات إدارية وروابط أصحاب الأرقام؛ لا تتركه في مكان عام.
`;
  const all = [
    { name: 'README.txt', data: enc.encode(readme), compress: true },
    { name: 'data.json', data: enc.encode(JSON.stringify({ meta, ...data })), compress: true },
    ...(tasbih ? [{ name: 'tasbih.json', data: enc.encode(JSON.stringify(tasbih)), compress: true }] : []),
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
      <p class="muted" id="ex-full-st" style="margin:8px 0 0">${age === null ? 'لم تؤخذ نسخة من هذا الجهاز بعد.' : `آخر نسخة من هذا الجهاز قبل ${fmtNum(age)} يوماً.`}</p></div>
    <div class="panel"><h2>${I('download')}تصدير نسخة احتياطية</h2>
      <p class="muted" style="margin-top:0">احفظ نسخة من كل البيانات بشكل دوري. ملف CSV يفتح في Excel، وملف JSON نسخة كاملة دقيقة.</p>
      <div class="toolbar" style="margin:0"><button class="btn btn-primary" id="ex-csv">${I('download', 'sm')}تصدير CSV (${fmtNum(A.listings.length)})</button><button class="btn btn-soft" id="ex-csv-pub">CSV المنشور فقط</button><button class="btn btn-soft" id="ex-json">نسخة JSON كاملة</button></div></div>
    <div class="panel"><h2>${I('upload')}استيراد من ملف CSV</h2>
      <p class="muted" style="margin-top:0">يقبل ملف التصدير من هذه اللوحة، أو ملف النسخة الاحتياطية من الدليل القديم. الأنشطة التي لها «المعرف» نفسه تُحدَّث، والجديدة تُضاف.</p>
      <div id="imp-host"></div></div>`;
  $('#ex-csv').onclick = () => { download(`dalil-hama-${stamp}.csv`, toCsv(A.listings), 'text/csv;charset=utf-8'); markBackup(); };
  $('#ex-csv-pub').onclick = () => { download(`dalil-hama-published-${stamp}.csv`, toCsv(A.listings.filter((r) => r.status === 'approved')), 'text/csv;charset=utf-8'); };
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

// استيراد CSV إلى host: من «استيراد وتصدير» ومن شاشة المرشحين (forceCand: كل الجديد يدخل «مرشحاً» بلا خيار)
function csvImportPanel(host, { forceCand = false, onDone } = {}) {
  host.innerHTML = `<label class="drop"><input type="file" accept=".csv,text/csv,text/plain" hidden><b>اسحب الملف هنا أو اضغط للاختيار</b><br><span class="muted">CSV بترميز UTF-8${forceCand ? ' — أعمدة: الاسم، الرقم (أو الأرقام)، التصنيف، العنوان، الحي، ملاحظة إدارية' : ''}</span></label><div class="imp-prev"></div>`;
  const drop = $('.drop', host);
  const handle = async (file) => {
    const rows = parseCsv(await file.text());
    const catByName = new Map(A.cats.map((c) => [normalize(c.name), c.id]));
    const other = A.cats.find((c) => c.name === 'أخرى');
    const mapped = rows.map((r) => {
      const old = 'الرقم' in r;
      const phones = [r['الأرقام'], r['الرقم'], r['جوال إضافي'], r['أرقام إضافية']].filter(Boolean).join('/').split(/[/،,;|]/).map(normalizePhone).filter(Boolean);
      const id = Number(r['المعرف']) || null;
      if (old && id && A.byId.has(id)) return null;
      const st0 = r['الحالة'];
      const o = {
        name: (r['الاسم'] || '').replace(/\s+/g, ' ').trim(),
        category_id: catByName.get(normalize(r['التصنيف'] || '')) || (other && other.id) || null,
        phones: [...new Set(phones)],
        ...('الحي' in r ? { area: r['الحي'] || null } : {}),
        address: r['العنوان'] || null,
        map_url: safeUrl(old ? r['الرابط'] : r['رابط الخريطة']) || null,
        website: safeUrl(old ? r['موقع إلكتروني'] : r['الموقع الإلكتروني']) || null,
        status: STATUS[st0] ? st0 : (Object.entries(STATUS).find(([, v]) => v === st0) || ['approved'])[0],
        source: 'import',
      };
      if (!old) {
        const la = Number(r['خط العرض']);
        const ln = Number(r['خط الطول']);
        if (la && ln) { o.lat = la; o.lng = ln; }
        o.description = r['نبذة'] || null;
        o.tags = (r['وسوم'] || '').split(/[،,]/).map((t) => t.trim()).filter(Boolean);
        o.whatsapp = normalizePhone(r['واتساب']) || null;
        o.featured = r['مميز'] === 'نعم';
        o.verified = r['موثق'] === 'نعم';
      } else {
        const m = parseMap(`${o.map_url || ''} ${o.address || ''}`);
        if (m.lat !== null) { o.lat = +m.lat.toFixed(6); o.lng = +m.lng.toFixed(6); }
      }
      // ملاحظة إدارية لا تظهر للزوار (مثل مصدر الرقم)، تُقرأ فقط إن وُجد عمودها حتى تتطابق مفاتيح الدفعة
      if ('ملاحظة إدارية' in r || 'المصدر' in r) {
        o.admin_note = [r['ملاحظة إدارية'], r['المصدر'] && `المصدر: ${r['المصدر']}`].filter(Boolean).join('\n').slice(0, 2000) || null;
      }
      if (id) o.id = id;
      if (old) o._old = true;
      if (!catByName.has(normalize(r['التصنيف'] || '')) && id && A.byId.has(id)) delete o.category_id;
      return o;
    }).filter((o) => o && o.name.length >= 2);
    const skipped = rows.filter((r) => 'الرقم' in r && A.byId.has(Number(r['المعرف']))).length;
    const updates = mapped.filter((o) => o.id && A.byId.has(o.id));
    let inserts = mapped.filter((o) => !(o.id && A.byId.has(o.id)));
    // الأرقام المستبعدة نهائياً لا تُستورد أبداً (لا إضافة ولا تحديث)
    const exBlocked = (o) => (o.phones || []).some((p) => A.exSet.has(p));
    const exCount = inserts.filter(exBlocked).length + updates.filter(exBlocked).length;
    inserts = inserts.filter((o) => !exBlocked(o));
    for (let i = updates.length - 1; i >= 0; i--) if (exBlocked(updates[i])) updates.splice(i, 1);
    // الجديد الذي يحمل رقماً موجوداً مسبقاً (منشوراً أو معلّقاً أو مخفياً) يُتجاهل افتراضياً
    const have = new Set(A.listings.filter((x) => x.status !== 'rejected').flatMap((x) => x.phones || []));
    const dupIns = inserts.filter((o) => (o.phones || []).some((p) => have.has(p)));
    const badCats = [...new Set(rows.map((r) => (r['التصنيف'] || '').trim()).filter((c) => c && !catByName.has(normalize(c))))];
    $('.imp-prev', host).innerHTML = `<div class="warnbox mt">${I('info', 'sm')}الملف يحتوي ${fmtNum(mapped.length + skipped)} نشاطاً: ${fmtNum(updates.length)} للتحديث و${fmtNum(inserts.length)} جديد${exCount ? `، وتُجاهل ${fmtNum(exCount)} رقمها في «الأرقام المستبعدة»` : ''}${skipped ? `، و${fmtNum(skipped)} موجود مسبقاً في الدليل سيُتجاهل (ملف الدليل القديم لا يُحدِّث البيانات المنظّفة)` : ''}.</div>
      ${forceCand ? '<p class="muted" style="margin:8px 0 0">سيُضاف الجدد كـ«مرشحين» للمراجعة، ولا يُنشرون حتى توافق عليهم.</p>' : `<label class="toggles mt" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="imp-cand"${rows.some((r) => 'الحالة' in r) ? '' : ' checked'}> استيرادهم كـ«مرشحين» للمراجعة (لا يُنشرون حتى توافق عليهم)</label>`}
      ${badCats.length ? `<div class="warnbox mt">${I('alert', 'sm')}تصنيفات غير معروفة ستدخل في «أخرى»: ${esc(badCats.slice(0, 8).join('، '))}</div>` : ''}
      ${dupIns.length ? `<label class="toggles mt" style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="imp-skipdup" checked> تجاهل ${fmtNum(dupIns.length)} جديداً رقمه موجود مسبقاً في الدليل</label>` : ''}
      <div class="toolbar mt"><button class="btn btn-primary" id="do-import">${I('upload', 'sm')}تنفيذ الاستيراد</button></div>`;
    $('#do-import', host).onclick = async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'جارٍ الاستيراد…';
      try {
        if ($('#imp-skipdup', host) && $('#imp-skipdup', host).checked) inserts = inserts.filter((o) => !dupIns.includes(o));
        if (forceCand || ($('#imp-cand', host) && $('#imp-cand', host).checked)) inserts.forEach((o) => { o.status = 'pending'; o.source = 'import'; });
        const groups = new Map();
        for (const o of updates) {
          const k = Object.keys(o).sort().join(',');
          if (!groups.has(k)) groups.set(k, []);
          groups.get(k).push(o);
        }
        for (const batch of groups.values()) {
          for (let i = 0; i < batch.length; i += 400) {
            await rest('listings?on_conflict=id', { method: 'POST', body: batch.slice(i, i + 400), headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
          }
        }
        const withId = inserts.filter((o) => o._old && o.id).map(({ _old, ...o }) => ({ tags: [], lat: null, lng: null, ...o }));
        const noId = inserts.filter((o) => !(o._old && o.id)).map(({ id, _old, ...o }) => ({ tags: [], lat: null, lng: null, ...o }));
        for (const fresh of [withId, noId]) {
          if (!fresh.length) continue;
          const keys = [...new Set(fresh.flatMap((o) => Object.keys(o)))];
          const norm = fresh.map((o) => Object.fromEntries(keys.map((k) => [k, o[k] ?? (k === 'tags' || k === 'phones' ? [] : (k === 'featured' || k === 'verified' ? false : null))])));
          for (let i = 0; i < norm.length; i += 400) {
            await rest('listings', { method: 'POST', body: norm.slice(i, i + 400), headers: { Prefer: 'return=minimal' } });
          }
        }
        toast('تم الاستيراد ✓');
        A.listings = await fetchPages('listings?select=*&order=id.asc');
        indexListings();
        refreshStats();
        if (onDone) onDone();
      } catch (err) {
        toast(errMsg(err), true);
        e.target.disabled = false;
        e.target.textContent = 'تنفيذ الاستيراد';
      }
    };
  };
  const safeHandle = (file) => handle(file).catch((err) => toast(`تعذّرت قراءة الملف: ${errMsg(err)}`, true));
  $('input[type=file]', host).onchange = (e) => e.target.files[0] && safeHandle(e.target.files[0]);
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) safeHandle(e.dataTransfer.files[0]); });
}

// ─────────────── السجل ───────────────

async function viewLog(el) {
  el.innerHTML = '<p class="muted">جارٍ التحميل…</p>';
  try {
    const logs = await rest('audit_log?order=created_at.desc&limit=200');
    el.innerHTML = logs.length ? `<ul class="audit">${logs.map(auditItem).join('')}</ul>` : '<div class="empty"><p>لا توجد تعديلات بعد.</p></div>';
  } catch (err) { el.innerHTML = `<p class="form-error">${esc(errMsg(err))}</p>`; }
}

// ─────────────── المسبحة ───────────────
// مسبحة جامع عبد الرحمن بن عوف (v1.16.0، migration 0024): بياناتها في مخطط tasbih على خادمنا بدل Firebase.
// الأسبوع من السبت إلى الجمعة بتوقيت دمشق ويحدده الخادم. كل تعديل عبر دوال admin_tasbih_* (للمدير وحده).
// تغيير الاسم أو ضمّه يترك تحويلاً على الخادم (tasbih.renamed) فيتبع جوالُ صاحبه الاسمَ الجديد.
// الأسماء المتشابهة: متطابقة بعد normalize (أ/ا، ة/ه، المسافات…)؛ «أشخاص مختلفون» يحفظ مفتاح المجموعة (الأسماء مرتبة بينها |).
// Firebase نسخة احتياطية حيّة (v1.17.0، migration 0025): الأمر tasbih-sync على السيرفر كل 10 دقائق يدفع إليه ما يُحسب هنا
// ويأخذ ما تكتبه النسخ القديمة؛ حالته في d.fb. الاستيراد من ملف بقي لربط أسماء النسخ القديمة بأجهزتها، ولا يكرر شيئاً.

const TS = { week: null, tab: 'week', q: '', show: 100, d: null, imp: null, mosque: 'awf', sel: new Set(), selMode: false };
const TS_STEP = 100;
const TS_MEDAL = ['🥇', '🥈', '🥉'];
// update يرفض الإصدار ما دامت migration جديدة لم تُطبَّق (يخرج بخطأ)، فبعده «;» لا «&&»
const TS_INSTALL = 'sudo dalil-hama-site update; curl -fsSL https://raw.githubusercontent.com/majid-apps/dalil-hama-site/main/dalil-hama/deploy/server/dalil-hama-site -o /tmp/dalil-hama-site && sudo bash /tmp/dalil-hama-site install-db';
const TS_FB_KEYS = ['nameOwners', 'allTimeTotals', 'allTimeManualTotals', 'leaderboard', 'weeklyManualAdditions', 'totalCount', 'similarityExceptions'];
const tsDay = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('ar-SY-u-nu-latn', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const tsShift = (d, days) => new Date(Date.parse(`${d}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
/** عدد من حقل كتابة: يقبل الأرقام الهندية والفواصل؛ null إن لم يكن فيه رقم */
const tsNum = (v) => { const t = toLatinDigits(v).replace(/[^\d]/g, ''); const n = Number(t); return t && Number.isSafeInteger(n) ? n : null; };
const tsMissing = (e) => e && e.status === 404 && e.body && e.body.code === 'PGRST202';

/** مجموعات الأسماء المتشابهة التي لم تُعلَّم «أشخاص مختلفون» */
/** سبب الشك في اسم (أو '' إن بدا سليماً): لاتيني، أرقام، رموز، تكرار، قصير، كلمة من حرف */
function tsSuspect(name) {
  const n = String(name || '').trim();
  if (/^محب النبي \d+$/.test(n)) return '';   // من تجاوز كتابة اسمه (0038)
  if (/[A-Za-z]/.test(n)) return 'حروف لاتينية';
  if (/[0-9٠-٩]/.test(n)) return 'أرقام';
  if (/[^\u0621-\u064A\u064B-\u0652\u0640 ]/.test(n)) return 'رموز أو حروف غير عربية';
  if (/(.)\1\1/.test(n)) return 'حرف مكرر';
  if (n.replace(/[\u064B-\u0652\u0640 ]/g, '').length < 3) return 'اسم قصير جداً';
  if (/(^| )[\u0621-\u064A]( |$)/.test(n)) return 'كلمة من حرف واحد';
  return '';
}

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
  try {
    const d = await rpc('admin_tasbih_overview', { p_week: TS.week, p_mosque: TS.mosque });
    if (!onView('tasbih')) return;
    TS.d = d;
    renderTasbih($('#content'));
    const bad = d.names.filter((x) => tsSuspect(x.name)).length;
    if (bad && TS.warned !== bad) { TS.warned = bad; toast(`🚨 ${fmtNum(bad)} اسم مشكوك به في المسبحة`, true); }
  } catch (err) {
    if (!onView('tasbih')) return;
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
  if (!TS.selMode) return `<button class="btn btn-soft" type="button" id="ts-selon">${I('check', 'sm')}تحديد وحذف ونقل</button><button class="btn btn-soft" type="button" id="ts-new">➕ اسم جديد</button>`;
  const zero = TS.d.names.filter((n) => !n.all && !n.week).length;
  return `<button class="btn btn-danger" type="button" id="ts-seldel" ${TS.sel.size ? '' : 'disabled'}>${I('trash', 'sm')}حذف المحدد (${fmtNum(TS.sel.size)})</button>
    <button class="btn btn-soft" type="button" id="ts-selzero">تحديد من لم يسبّح (${fmtNum(zero)})</button>
    <button class="btn btn-soft" type="button" id="ts-selmove" ${TS.sel.size ? '' : 'disabled'}>نقل/نسخ المحدد لمسجد آخر</button>
    <button class="btn btn-soft" type="button" id="ts-selvis">تحديد الظاهر</button>
    <button class="btn btn-ghost" type="button" id="ts-seloff">إنهاء</button>`;
}

/** الأسماء المطابقة للبحث الحالي (للتحديد) */
function tsVisibleNames() {
  const d = TS.d;
  const words = normalize(TS.q).split(' ').filter(Boolean);
  const base = TS.tab === 'week' ? d.names.filter((x) => x.week > 0) : d.names;
  return base.filter((x) => !words.length || words.every((w) => normalize(x.name).includes(w))).slice(0, TS.show).map((x) => x.name);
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
    try {
      for (const n of names) { await rpc('admin_tasbih_transfer', { p_name: n, p_from: TS.mosque, p_to: to, p_copy: copy }); ok++; TS.sel.delete(n); }
      toast(`${copy ? 'نُسخ' : 'نُقل'} ${fmtNum(ok)} اسم ✓`);
      closeSheet(); tsLoad();
    } catch (err) { toast(`توقف بعد ${fmtNum(ok)}: ${errMsg(err)}`, true); btn.disabled = false; tsLoad(); }
  };
}

/** إضافة اسم جديد يدوياً (برصيد اختياري) */
function tsNewSheet() {
  const sh = openSheet('➕ اسم جديد', `<form class="form" id="tsw">
    <label class="field"><span>الاسم</span><input class="input" name="nm" maxlength="30" required></label>
    <label class="field"><span>رصيد ابتدائي (اختياري)</span><input class="input" name="n" inputmode="numeric" dir="ltr" placeholder="0"></label>
    <button class="btn btn-primary">إضافة</button></form>`, { wide: false });
  $('#tsw', sh).onsubmit = async (e) => {
    e.preventDefault();
    const n = tsNum(e.target.n.value);
    try {
      const r = await rpc('admin_tasbih_create', { p_name: e.target.nm.value, p_mosque: TS.mosque });
      if (n > 0) await rpc('admin_tasbih_adjust', { p_name: r.name, p_delta: n, p_week: true, p_all: true, p_total: true, p_mosque: TS.mosque });
      toast('أُضيف ✓'); closeSheet(); tsLoad();
    } catch (err) { toast(errMsg(err), true); }
  };
}

async function tsDeleteSelected(w) {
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
  const d = TS.d;
  const words = normalize(TS.q).split(' ').filter(Boolean);
  const base = TS.tab === 'week' ? d.names.filter((x) => x.week > 0)
    : [...d.names].sort((a, b) => b.all - a.all || (a.name < b.name ? -1 : 1));
  const list = base.map((x, i) => ({ x, rank: i + 1 })).filter(({ x }) => !words.length || words.every((w) => normalize(x.name).includes(w)));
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
    <div class="kpis">
      <button class="kpi good" type="button" id="ts-total"><small>العدّاد العام (كل المساجد) ✏️</small><b>${fmtNum(d.total)}</b></button>
      <div class="kpi"><small>مجموع الأسبوع</small><b>${fmtNum(weekSum)}</b></div>
      <div class="kpi"><small>المشاركون في الأسبوع</small><b>${fmtNum(people)}</b></div>
      <div class="kpi"><small>كل الأسماء</small><b>${fmtNum(d.names.length)}</b></div>
    </div>
    <div class="panel">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <button class="btn btn-soft" type="button" data-wk="-7">السابق</button>
        <div style="text-align:center;min-width:0"><b>الأسبوع ${fmtNum(d.week.num)}${cur ? ' (الحالي)' : ''}</b><div class="muted" style="font-size:13px">السبت ${tsDay(d.week.start)} – الجمعة ${tsDay(d.week.end)}</div></div>
        <button class="btn btn-soft" type="button" data-wk="7" ${cur ? 'disabled' : ''}>التالي</button>
      </div>
      ${cur ? '' : `<p class="muted" style="margin:10px 0 0;font-size:13px">أسبوع سابق. الإضافة والخصم تدخل دائماً في الأسبوع الحالي. <button type="button" data-wk="0" style="color:var(--brand);font-weight:700">عودة للحالي</button></p>`}
    </div>
    ${sus.length ? `<div class="panel" style="border-color:var(--danger,#b3261e)"><h2 style="color:var(--danger,#b3261e)">🚨 أسماء مشكوك بها (${fmtNum(sus.length)})</h2>
      <p class="muted" style="margin:-6px 0 10px;font-size:13px">قد تكون عشوائية أو غير مناسبة. راجعها ثم حدّدها واحذفها أو انقلها.</p>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${sus.slice(0, 40).map((x) => `<span class="pill">${esc(x.name)} <small style="opacity:.7">${esc(tsSuspect(x.name))}</small></span>`).join('')}${sus.length > 40 ? `<span class="muted">و${fmtNum(sus.length - 40)} أخرى</span>` : ''}</div>
      <div class="ops mt"><button class="btn btn-danger" type="button" id="ts-selsus">${I('trash', 'sm')}تحديد المشكوك بها للحذف</button></div></div>` : ''}
    ${sim.length ? `<div class="panel"><h2>⚠️ أسماء متشابهة (${fmtNum(sim.length)})</h2>
      <p class="muted" style="margin:-6px 0 10px;font-size:13px">قد تكون لشخص واحد كتب اسمه بصيغتين. اختر الاسم الصحيح فيُضمّ إليه الباقي بأرصدتهم، أو «أشخاص مختلفون».</p>
      ${sim.map((g, i) => `<div class="req"><div style="display:flex;flex-wrap:wrap;gap:6px">${g.names.map((x) => `<span class="pill">${esc(x.name)} <small style="opacity:.6">${fmtNum(x.all)}</small></span>`).join('')}</div>
        <div class="ops">${g.names.map((x) => `<button class="btn btn-soft" type="button" data-sim="${i}" data-into="${esc(x.name)}">${I('merge', 'sm')}ضمّ إلى «${esc(x.name)}»</button>`).join('')}<button class="btn btn-ghost" type="button" data-simok="${i}">أشخاص مختلفون</button></div></div>`).join('')}</div>` : ''}
    <div class="panel"><h2>🎛 غرفة التحكم${mname ? ` — ${esc(mname)}` : ''}</h2>
      <p class="muted" style="margin:-6px 0 10px;font-size:13px">اختر أمراً ثم الاسم (أو الأسماء). كل أمر يطلب تأكيداً قبل التنفيذ.</p>
      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">${[
        ['new', '➕', 'إضافة اسم'], ['adj', '±', 'إضافة / طرح رصيد'], ['edit', '✏️', 'تعديل الاسم'],
        ['merge', '🔗', 'دمج'], ['move', '🔀', 'نقل لمسجد'], ['copy', '📋', 'نسخ لمسجد'],
        ['award', '🏆', 'الأوائل'], ['bulk', '📥', 'إضافة جماعية'], ['sel', '☑️', 'تحديد وحذف'],
      ].map(([k, ic, l]) => `<button class="btn btn-soft" type="button" data-cmd="${k}" style="flex-direction:column;gap:2px;padding:10px 4px;height:auto"><span style="font-size:20px">${ic}</span><span style="font-size:12.5px">${l}</span></button>`).join('')}</div></div>
    <div class="panel"><h2>📿 الأسماء${mname ? ` — ${esc(mname)}` : ''}</h2>
      <div class="toolbar"><div class="seg-tabs">${[['week', `الأسبوع (${fmtNum(people)})`], ['all', `الكل (${fmtNum(d.names.length)})`]].map(([k, l]) => `<button type="button" data-tstab="${k}" aria-pressed="${TS.tab === k}">${l}</button>`).join('')}</div>
        <input class="input grow" id="ts-q" type="search" placeholder="بحث بالاسم" value="${esc(TS.q)}" autocomplete="off"></div>
      <div class="toolbar" id="ts-selbar" style="margin-top:0">${tsSelBarHtml()}</div>
      <div class="rows" id="ts-rows">${tsRowsHtml()}</div></div>
    <div class="panel"><h2>${I('chart')}آخر الأسابيع</h2>
      ${d.weeks.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>الأسبوع (من السبت)</th><th>المجموع</th><th>المشاركون</th></tr></thead><tbody>${d.weeks.map((w) => `<tr data-wkgo="${esc(w.start)}" style="cursor:pointer${w.start === d.week.start ? ';background:var(--brand-soft)' : ''}"><td>${tsDay(w.start)}</td><td><b>${fmtNum(w.sum)}</b></td><td>${fmtNum(w.people)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">لا أسابيع مسجلة بعد.</p>'}</div>
    <div class="panel"><h2>${I('settings')}الحدود</h2>
      <form class="form-grid two" id="ts-set">
        <label class="field"><span>حدّ الإضافة اليدوية لكل اسم في الأسبوع</span><input class="input" name="manual_week" inputmode="numeric" dir="ltr" value="${esc(st.manual_week ?? '')}" required></label>
        <label class="field"><span>أقصى تسبيح بالضغط لكل اسم في اليوم <em>(يمنع العدّ الآلي)</em></span><input class="input" name="taps_day" inputmode="numeric" dir="ltr" value="${esc(st.taps_day ?? '')}" required></label>
        <div class="full"><button class="btn btn-primary">حفظ الحدود</button></div></form></div>
    ${isAwf ? `    <div class="panel"><h2>☁️ Firebase (نسخة احتياطية)</h2>
      <p class="muted" style="margin:-6px 0 10px;font-size:13.5px">السيرفر يرسل إلى Firebase كل 10 دقائق ما يُسبَّح هنا، ويأخذ منه ما تكتبه النسخ القديمة من التطبيق، بلا تكرار.</p>
      ${tsFbHtml(d.fb)}
      <p class="muted" style="margin:12px 0 10px;font-size:13.5px">الاستيراد من ملف لم يعد لازماً للأرقام؛ يفيد فقط لربط أسماء النسخ القديمة بجوالات أصحابها. في لوحة <bdi>Firebase</bdi> افتح <bdi>Realtime Database</bdi> ثم القائمة ⋮ ثم <bdi>Export JSON</bdi>، واختر الملف هنا. يُضاف ما لم تأخذه المزامنة بعد فقط.</p>
      <input type="file" id="ts-file" accept=".json,application/json" hidden>
      <button class="btn btn-soft" type="button" id="ts-imp">${I('upload', 'sm')}اختيار ملف JSON</button>
      ${imp ? `<div class="warnbox mt">${I('check', 'sm')}<span>آخر استيراد (${esc(imp.file)}): ${fmtNum(imp.r.names_new)} اسماً جديداً، و${fmtNum(imp.r.all_added)} في الإجماليات، و${fmtNum(imp.r.week_added)} في هذا الأسبوع، و${fmtNum(imp.r.total_added)} في العدّاد العام.</span></div>` : ''}</div>` : ''}
    <div class="toolbar mt"><button class="btn btn-soft" type="button" id="ts-csv">${I('download', 'sm')}تحميل الأسماء (CSV)</button><button class="btn btn-ghost" type="button" id="ts-reload">${I('refresh', 'sm')}تحديث</button></div>
    <div class="toolbar mt"><button class="btn btn-soft" type="button" id="ts-award">🏆 قائمة التكريم (نسخ)</button><button class="btn btn-soft" type="button" id="ts-bulk">${I('upload', 'sm')}إضافة جماعية</button></div>
  </div>`;
  const w = $('#ts', el);
  const rows = $('#ts-rows', w);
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
    if (t.id === 'ts-selon') { TS.selMode = true; TS.sel.clear(); $('#ts-selbar', w).innerHTML = tsSelBarHtml(); rows.innerHTML = tsRowsHtml(); return; }
    if (t.id === 'ts-seloff') { TS.selMode = false; TS.sel.clear(); $('#ts-selbar', w).innerHTML = tsSelBarHtml(); rows.innerHTML = tsRowsHtml(); return; }
    if (t.id === 'ts-selzero') { TS.d.names.filter((n) => !n.all && !n.week).forEach((n) => TS.sel.add(n.name)); $('#ts-selbar', w).innerHTML = tsSelBarHtml(); rows.innerHTML = tsRowsHtml(); return; }
    if (t.id === 'ts-selvis') { tsVisibleNames().forEach((n) => TS.sel.add(n)); $('#ts-selbar', w).innerHTML = tsSelBarHtml(); rows.innerHTML = tsRowsHtml(); return; }
    if (t.id === 'ts-seldel') return tsDeleteSelected(w);
    if (t.id === 'ts-selsus') { TS.selMode = true; TS.sel = new Set(TS.d.names.filter((x) => tsSuspect(x.name)).map((x) => x.name)); TS.tab = 'all'; TS.show = Math.max(TS.show, TS.sel.size); renderTasbih($('#content')); return $('#ts-selbar')?.scrollIntoView({ block: 'center' }); }
    if (t.dataset.cmd) return tsCommand(t.dataset.cmd, w);
    if (t.id === 'ts-selmove') return tsTransferSheet([...TS.sel]);
    if (t.id === 'ts-new') return tsNewSheet();
    if (TS.selMode && t.dataset.tn) {
      TS.sel.has(t.dataset.tn) ? TS.sel.delete(t.dataset.tn) : TS.sel.add(t.dataset.tn);
      $('#ts-selbar', w).innerHTML = tsSelBarHtml(); rows.innerHTML = tsRowsHtml(); return;
    }
    if (t.id === 'ts-more') { TS.show += TS_STEP; rows.innerHTML = tsRowsHtml(); return; }
    if (t.id === 'ts-imp') return $('#ts-file', w).click();
    if (t.id === 'ts-csv') return tsCsv();
    if (t.id === 'ts-award') return tsAwardSheet();
    if (t.id === 'ts-bulk') return tsBulkSheet();
    if (t.dataset.tn) return tsNameSheet(t.dataset.tn);
    if (t.dataset.tstab) { TS.tab = t.dataset.tstab; TS.show = TS_STEP; $$('[data-tstab]', w).forEach((b) => b.setAttribute('aria-pressed', String(b === t))); rows.innerHTML = tsRowsHtml(); return; }
    if (t.dataset.wk !== undefined || t.dataset.wkgo) {
      const step = Number(t.dataset.wk);
      TS.week = t.dataset.wkgo ? (t.dataset.wkgo === d.current.start ? null : t.dataset.wkgo) : step ? tsShift(d.week.start, step) : null;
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
      const m = l.match(/^(.+?)[\s:,،\-]+([\d,]+)\s*$/);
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
    try {
      for (const [name, n] of agg) {
        try {
          await rpc('admin_tasbih_adjust', { p_name: name, p_delta: n, p_week: true, p_all: true, p_total: true, p_mosque: TS.mosque });
          ok++;
        } catch (err) {
          if (/غير موجود/.test(errMsg(err))) missing.push(name); else throw err;
        }
      }
      toast(`أُضيف لـ ${fmtNum(ok)} اسم ✓${missing.length ? ` — غير مسجّلة: ${missing.join('، ')}` : ''}`, !!missing.length);
      closeSheet(); tsLoad();
    } catch (err) { toast(`توقف بعد ${fmtNum(ok)} اسم: ${errMsg(err)}`, true); btn.disabled = false; tsLoad(); }
  };
}

function tsCsv() {
  const d = TS.d;
  const q = (v) => { const t = String(v ?? ''); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const rows = [...d.names].sort((a, b) => b.week - a.week || b.all - a.all);
  const csv = '\ufeff' + [`الاسم,الأسبوع ${d.week.start},منه يدوي,الإجمالي,منه يدوي,آخر تسبيح,مربوط بجوال`,
    ...rows.map((x) => [x.name, x.week, x.week_manual, x.all, x.all_manual, x.last ? new Date(x.last).toLocaleString('sv-SE', { timeZone: 'Asia/Damascus' }).slice(0, 16) : '', x.bound ? 'نعم' : 'لا'].map(q).join(','))].join('\r\n');
  download(`tasbih-${d.mosque || 'awf'}-${d.week.start}.csv`, csv, 'text/csv;charset=utf-8');
}

// ─────────────── الإعدادات ───────────────

function viewSettings(el) {
  const c = A.settings.contact || {};
  const an = A.settings.announcement || {};
  const em = A.settings.emergency || [];
  const owner = A.me.role === 'owner';
  const duty = A.settings.duty || {};
  el.innerHTML = `
    <div class="panel" style="margin-top:0"><h2>${I('megaphone')}إعلان أعلى الصفحة</h2>
      <form class="form" id="s-an"><div class="toggles"><label><input type="checkbox" name="active" ${an.active ? 'checked' : ''}>إظهار الإعلان</label></div>
        <label class="field"><span>نص الإعلان</span><textarea class="input" name="text" maxlength="300">${esc(an.text || '')}</textarea></label>
        <label class="field"><span>رابط <em>(اختياري)</em></span><input class="input" name="link" dir="ltr" value="${esc(an.link || '')}"></label>
        <button class="btn btn-primary" ${owner ? '' : 'disabled'}>حفظ</button></form></div>
    <div class="panel"><h2>${I('phone')}أرقام الطوارئ في الصفحة الرئيسية</h2>
      <form class="form" id="s-em"><div id="em-rows" class="form">${em.map((e) => emRow(e)).join('')}</div>
        <div class="toolbar"><button class="btn btn-ghost" type="button" id="em-add">${I('plus', 'sm')}رقم</button><button class="btn btn-primary" ${owner ? '' : 'disabled'}>حفظ</button></div></form></div>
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
        <div class="toolbar"><button class="btn btn-primary" ${owner ? '' : 'disabled'}>حفظ</button><button class="btn btn-ghost" type="button" id="duty-off" ${owner ? '' : 'disabled'}>إيقاف العرض</button></div></form></div>
    <div class="panel"><h2>${I('flag')}«الرقم خطأ» من رسالة الزائر</h2>
      <form class="form" id="s-flag">
        <p class="muted" style="margin:0">من يصله واتساب من الدليل بالخطأ يضغط «الرقم خطأ»: يصلك بلاغ فوراً في «البلاغات». عند التفعيل يُخفى الرقم عن الزوار مؤقتاً (حتى 7 أيام) ولو كان رقم البطاقة الوحيد، إلى أن تحذفه أو تؤكده. ولا يُخفى رقم أكّدتَ صحته خلال 30 يوماً.</p>
        <div class="toggles"><label><input type="checkbox" name="hold" ${(A.settings.flag || {}).hold === false ? '' : 'checked'}>إخفاء الرقم مؤقتاً عند طلب حذفه</label></div>
        <button class="btn btn-primary" ${owner ? '' : 'disabled'}>حفظ</button></form></div>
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
        <div class="full"><button class="btn btn-primary" ${owner ? '' : 'disabled'}>حفظ</button></div></form></div>
    <div class="panel"><h2>${I('settings')}تغيير كلمة المرور</h2>
      <form class="form-grid two" id="s-pw"><label class="field"><span>كلمة المرور الجديدة (8 أحرف على الأقل)</span>${pwInput('name="password" minlength="8" required autocomplete="new-password"')}</label>
        <div class="field" style="align-self:end"><button class="btn btn-primary">تحديث</button></div></form></div>
    <div class="panel" id="s-bio"><h2>${FP()}الدخول بالبصمة</h2><p class="muted">…</p></div>`;
  renderBioPanel();
  const saveSetting = async (key, value) => {
    try {
      await rest('settings?on_conflict=key', { method: 'POST', body: { key, value, is_public: true }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
      A.settings[key] = value;
      toast('تم الحفظ ✓ — يظهر للزوار خلال دقائق');
    } catch (err) { toast(errMsg(err), true); }
  };
  $('#s-flag').onsubmit = (e) => { e.preventDefault(); saveSetting('flag', { hold: new FormData(e.target).has('hold') }); };
  $('#s-an').onsubmit = (e) => { e.preventDefault(); const fd = new FormData(e.target); saveSetting('announcement', { active: fd.has('active'), text: fd.get('text').trim(), link: fd.get('link').trim() }); };
  // اسم مستخدم من «@name» أو رابط (x.com/name · t.me/name) ← name
  const handle = (v) => String(v || '').trim().replace(/^https?:\/\/(www\.)?(x\.com|twitter\.com|t\.me)\//i, '').replace(/^@/, '').split(/[/?#]/)[0].trim();
  $('#s-ct').onsubmit = (e) => { e.preventDefault(); const fd = new FormData(e.target); saveSetting('contact', { whatsapp: fd.get('whatsapp').replace(/\D/g, ''), instagram: fd.get('instagram').replace(/^@/, '').trim(), x: handle(fd.get('x')), telegram: handle(fd.get('telegram')), facebook: fd.get('facebook').trim(), upscrolled: fd.get('upscrolled').trim(), wachannel: fd.get('wachannel').trim(), fbgroup: fd.get('fbgroup').trim() }); };
  // الصيدليات المناوبة: تُخزَّن معرّفاتها في الإعداد العام duty ويعرضها الدليل بين تاريخي البداية والنهاية
  let dutyIds = (duty.ids || []).filter((id) => A.byId.has(id));
  const dutyDraw = () => {
    $('#duty-chosen').innerHTML = dutyIds.map((id) => { const r = A.byId.get(id); return `<div class="phone-row" style="margin-bottom:6px"><div class="num" style="flex:1"><b>${esc(r.name)}</b><span class="kind">${esc(r.area || '')} ${phonesHtml(r)}</span></div><button class="icon-btn" type="button" data-duty-rm="${id}" aria-label="إزالة">${I('x', 'sm')}</button></div>`; }).join('')
      || '<p class="muted" style="margin:0 0 8px">لم تُختر صيدلية بعد.</p>';
  };
  dutyDraw();
  $('#duty-q').oninput = (e) => {
    const q = e.target.value.trim();
    ensureIndex();
    const rows = q ? A.index.search(q).results.map((x) => x._row).filter((r) => r.status === 'approved' && !dutyIds.includes(r.id)).slice(0, 8) : [];
    $('#duty-res').innerHTML = rows.length ? `<div class="pick-list">${rows.map((r) => `<button type="button" data-duty-add="${r.id}">${esc(r.name)}<small>${esc(catName(r.category_id))}${r.area ? ' · ' + esc(r.area) : ''}</small></button>`).join('')}</div>` : '';
  };
  $('#s-duty').onclick = (e) => {
    const add = e.target.closest('[data-duty-add]');
    const rm = e.target.closest('[data-duty-rm]');
    if (add) { dutyIds.push(Number(add.dataset.dutyAdd)); $('#duty-q').value = ''; $('#duty-res').innerHTML = ''; dutyDraw(); }
    if (rm) { dutyIds = dutyIds.filter((id) => id !== Number(rm.dataset.dutyRm)); dutyDraw(); }
  };
  $('#s-duty').onsubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    // الرابط وحده يكفي (يظهر زر الجدول دون قائمة)، ولا يُقبل إلا واتساب أو فيسبوك
    const rawLink = String(fd.get('link') || '').trim();
    const link = safeUrl(rawLink);
    let host = '';
    try { host = link ? new URL(link).hostname.replace(/^(www|m)\./, '') : ''; } catch { /* ignore */ }
    if (rawLink && !['chat.whatsapp.com', 'wa.me', 'whatsapp.com', 'facebook.com', 'fb.com', 'fb.me'].includes(host)) return toast('الرابط يجب أن يكون لمجموعة واتساب أو صفحة فيسبوك', true);
    if (!dutyIds.length && !link) return toast('اختر صيدلية واحدة على الأقل، أو ضع رابط الجدول، أو اضغط «إيقاف العرض»', true);
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const from = fd.get('from') || today;
    const to = fd.get('to') || from;
    if (to < from) return toast('تاريخ النهاية قبل البداية', true);
    // كل يوم في المدى يُحفظ بصيدلياته في days فيتبدّل العرض وحده يومياً؛ الأيام الماضية تُحذف
    const days = {};
    for (const [k, v] of Object.entries((A.settings.duty || duty).days || {})) if (k >= today) days[k] = v;
    if (dutyIds.length) {
      const dt = new Date(`${from}T12:00:00`);
      for (let i = 0; i < 31 && `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}` <= to; i++, dt.setDate(dt.getDate() + 1)) {
        days[`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`] = dutyIds;
      }
    }
    saveSetting('duty', { from, to, ids: dutyIds, note: fd.get('note').trim(), link, days });
  };
  $('#duty-off').onclick = () => { dutyIds = []; dutyDraw(); $('#s-duty [name=link]').value = ''; saveSetting('duty', { ids: [], link: '', days: {} }); };
  $('#em-add').onclick = () => $('#em-rows').insertAdjacentHTML('beforeend', emRow({}));
  $('#em-rows').onclick = (e) => { const b = e.target.closest('[data-rm]'); if (b) b.closest('.ph').remove(); };
  $('#s-em').onsubmit = (e) => {
    e.preventDefault();
    const list = $$('#em-rows .ph').map((r) => ({ icon: r.querySelector('[name=icon]').value.trim(), name: r.querySelector('[name=name]').value.trim(), number: r.querySelector('[name=number]').value.trim() })).filter((x) => x.name && x.number);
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
      let id;
      try {
        id = await request('/rest/v1/rpc/admin_login_hint', { method: 'POST', body: { p_password: pw } });
      } catch (err) {
        if (/too_many_attempts/.test(err.message || '')) throw new ApiError('محاولات كثيرة خاطئة. انتظر 15 دقيقة ثم أعد المحاولة.', 429);
        throw err;
      }
      if (!id) throw new ApiError('كلمة المرور غير صحيحة.', 400);
      await bio.seal(key, pw);
      toast('تم تفعيل الدخول بالبصمة ✓');
      renderBioPanel();
    } catch (err) {
      btn.disabled = false;
      toast(bioMsg(err), true);
    }
  };
}

function emRow(e) {
  return `<div class="ph" style="display:flex;gap:8px"><input class="input emoji-in" name="icon" value="${esc(e.icon || '☎️')}"><input class="input" name="name" placeholder="الاسم" value="${esc(e.name || '')}" style="flex:1"><input class="input" name="number" dir="ltr" placeholder="الرقم" value="${esc(e.number || '')}" style="width:130px"><button class="icon-btn" type="button" data-rm aria-label="إزالة">${I('x', 'sm')}</button></div>`;
}

// ─────────────── عام ───────────────

document.addEventListener('click', async (e) => {
  if (!A.me) return;
  const own = e.target.closest('[data-tok]');
  if (own) registerOwnerLink(Number(own.dataset.owner), own.dataset.ph, own.dataset.tok);
  const ed = e.target.closest('[data-edit]');
  if (ed) { e.preventDefault(); editListing(Number(ed.dataset.edit)); return; }
  const mg = e.target.closest('[data-mergerow]');
  if (mg) { e.preventDefault(); mergeDialog(Number(mg.dataset.mergerow)); return; }
  const dl = e.target.closest('[data-delrow]');
  if (dl) {
    e.preventDefault();
    const id = Number(dl.dataset.delrow);
    const r = A.byId.get(id);
    if (!r || !(await confirmBox(`حذف «${esc(r.name)}» نهائياً؟ يمكنك بدلاً من ذلك تغيير حالته إلى «مخفي».`, { ok: 'حذف نهائي', danger: true }))) return;
    try { await rest(`listings?id=eq.${id}`, { method: 'DELETE' }); removeLocal(id); toast('تم الحذف'); refreshStats(); route(); } catch (err) { toast(errMsg(err), true); }
  }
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
    if (v === 'dash' && !document.querySelector('.sheet, dialog[open]')) route();
  } catch { /* انقطاع الاتصال: نبقى على ما عندنا */ } finally { resync.busy = false; }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') cache.save(); else resync(); });
setInterval(() => { if (document.visibilityState === 'visible') resync(); }, 90000);   // الشارة الحمراء تتحدّث وأنت فاتح الإدارة، بلا إغلاق وفتح
