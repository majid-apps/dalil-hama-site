// عامل الخدمة: يجعل الدليل يعمل بسرعة وحتى دون إنترنت بعد أول زيارة.
const VERSION = 'dh-v173';
const SHELL = [
  '/',
  '/assets/css/app.css?v=35',
  '/assets/js/theme.js?v=3',
  '/assets/js/app.js?v=89',
  '/assets/js/salawat.js?v=4',
  '/assets/js/neighbors.js?v=1',
  '/assets/js/core.js',
  '/assets/js/search.js',
  '/assets/js/config.js',
  '/assets/img/icons.svg',
  '/assets/fonts/plex-arabic-400.woff2',
  '/assets/fonts/plex-arabic-700.woff2',
  '/manifest.webmanifest',
];

const OWN = /^\/(?:assets\/|manifest\.webmanifest$|favicon\.svg$)/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  // لوحة الإدارة: تُعرض النسخة المحفوظة فوراً ثم تُحدَّث في الخلفية (تظهر النسخة الجديدة عند الفتح التالي)
  if (url.pathname === '/admin' || url.pathname === '/admin/' || url.pathname === '/admin/index.html') {
    e.respondWith(staleWhileRevalidate(req, '/admin/'));
    return;
  }
  if (url.pathname.startsWith('/admin')) return;
  if (OWN.test(url.pathname) && /\.(?:js|css)$/.test(url.pathname)) {
    // الدليل العام (v1.23.4): الملف المرقَّم ?v= لا يتغير أبداً فيُخدم من المحفوظ فوراً دون انتظار الشبكة؛ وغير المرقَّم (core/search/config) من المحفوظ مع تحديث في الخلفية
    e.respondWith(fromAdmin(e).then((yes) => (yes ? staleWhileRevalidate(req) : url.searchParams.has('v') ? cacheFirst(req) : staleWhileRevalidate(req))));
    return;
  }

  // الصفحة الرئيسية للدليل (بأي ?q= أو ?c= أو ?l=): تُفتح من المحفوظ فوراً ويُحدَّث المحفوظ في الخلفية (كانت تنتظر الشبكة في كل فتح فتبدو بطيئة)
  if (req.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html')) {
    e.respondWith((async () => {
      const cache = await caches.open(VERSION);
      const hit = await cache.match('/');
      const net = fetch(url.search ? '/' : req).then((res) => {
        const html = (res.headers.get('content-type') || '').includes('text/html');
        if (res.ok && html) cache.put('/', res.clone());
        return res;
      });
      if (hit) { net.catch(() => {}); return hit; }
      return net.catch(() => new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body dir="rtl" style="font-family:sans-serif;text-align:center;padding:48px 16px"><h2>لا يوجد اتصال بالإنترنت</h2><p>تحقق من الاتصال ثم أعد المحاولة.</p></body>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
    })());
    return;
  }

  // الصفحات الأخرى: الشبكة أولاً ثم النسخة المحفوظة
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          // لا يُحفظ كواجهة للعمل دون اتصال إلا الصفحة الرئيسية السليمة
          const html = (res.headers.get('content-type') || '').includes('text/html');
          if (res.ok && html && !url.search && (url.pathname === '/' || url.pathname === '/index.html')) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put('/', copy));
          }
          return res;
        })
        .catch(() => (url.pathname === '/' || url.pathname === '/index.html'
          ? caches.match('/')
          : new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body dir="rtl" style="font-family:sans-serif;text-align:center;padding:48px 16px"><h2>لا يوجد اتصال بالإنترنت</h2><p>تحقق من الاتصال ثم أعد المحاولة.</p></body>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }))),
    );
    return;
  }

  // ما عدا الصفحات لا نتعامل إلا مع ملفات الدليل الثابتة؛ أي طلب آخر على النطاق
  // (مثل /api/ إن أُعيد الموقع القديم يوماً) يذهب إلى الشبكة مباشرة دون تخزين
  if (!OWN.test(url.pathname)) return;

  // الخطوط والصور: المحفوظ فوراً مع التحديث في الخلفية
  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const hit = await cache.match(req);
      const net = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => hit);
      return hit || net;
    }),
  );
});

/** هل الطلب صادر من لوحة الإدارة؟ (الصفحة نفسها أو سكربت يستورده) */
async function fromAdmin(e) {
  try {
    if (e.request.referrer && new URL(e.request.referrer).pathname.startsWith('/admin')) return true;
    if (e.clientId) {
      const c = await self.clients.get(e.clientId);
      return !!c && new URL(c.url).pathname.startsWith('/admin');
    }
  } catch { /* ignore */ }
  return /\/admin\.(?:js|css)$/.test(new URL(e.request.url).pathname);
}

// السكربتات والأنماط للدليل العام: الشبكة أولاً حتى لا تختلط وحدات JS قديمة بجديدة بعد كل تحديث
function networkFirst(req) {
  return fetch(req)
    .then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(VERSION).then((c) => c.put(req, copy));
      }
      return res;
    })
    .catch(() => caches.match(req));
}

async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

async function staleWhileRevalidate(req, key = req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(key);
  const net = fetch(req).then((res) => {
    if (res.ok && !res.redirected) cache.put(key, res.clone());
    return res;
  }).catch(() => hit);
  return hit || net;
}
