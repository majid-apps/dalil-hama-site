// عامل الخدمة: يجعل الدليل يعمل بسرعة وحتى دون إنترنت بعد أول زيارة.
const VERSION = 'dh-v316';
/** قارئ صور الإعلانات (نحو 9 ميغابايت): يبقى على الجهاز بين الإصدارات فلا يُنزَّل مع كل تحديث. يتغير الرقم مع ocr.js إن تغيّرت ملفاته */
const VAULT = 'dh-ocr-1';
/** شوارع حماة لخريطة الدبوس في الإدارة: تبقى على الجهاز بين الإصدارات. يتغير ?v= في pinmap.js مع تغيّر الملف */
const MAPS = 'dh-maps-1';
const SHELL = [
  '/',
  '/assets/css/app.css?v=44',
  '/assets/js/theme.js?v=3',
  '/assets/js/resume.js?v=2',
  '/assets/js/app.js?v=125',
  '/assets/js/trade.js?v=4',
  '/assets/js/programs.js',
  '/assets/js/specialty.js?v=1',
  '/assets/js/neighbors.js?v=6',
  '/assets/js/core.js',
  '/assets/js/search.js',
  '/assets/js/config.js',
  '/assets/img/icons.svg',
  '/assets/fonts/plex-arabic-400.woff2',
  '/assets/fonts/plex-arabic-700.woff2',
  '/manifest.webmanifest',
];

// ملفات الدليل، وملفات js/css لبرنامج في مجلده (/fajr/site.js)
const OWN = /^\/(?:assets\/|[a-z]+\/[\w-]+\.(?:js|css)$|manifest\.webmanifest$|favicon\.svg$)/;

/** أزرار البرامج من سجلها programs.js (site وcss وlazy): كل ملف وحده، وملف محذوف لا يوقف تثبيت الدليل */
async function programs(c) {
  const list = (await (await c.match('/assets/js/programs.js')).text()).matchAll(/\b(?:site|css|lazy): '([^']+)'/g);
  await Promise.all([...list].map((m) => c.add(m[1]).catch(() => {})));
}

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL).then(() => programs(c))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== VAULT && k !== MAPS).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  if (url.pathname.startsWith('/assets/vendor/tesseract/')) { e.respondWith(cacheFirst(req, VAULT)); return; }

  if (url.pathname.startsWith('/assets/maps/')) { e.respondWith(cacheFirst(req, MAPS)); return; }

  // لوحة الإدارة: تُعرض النسخة المحفوظة فوراً ثم تُحدَّث في الخلفية (تظهر النسخة الجديدة عند الفتح التالي)
  if (url.pathname === '/admin' || url.pathname === '/admin/' || url.pathname === '/admin/index.html') {
    e.respondWith(staleWhileRevalidate(req, '/admin/').then((r) => r || offline()));   // بلا نت ولا نسخة محفوظة (بعد تحديث مثلاً): رسالة واضحة لا خطأ المتصفح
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
      return net.catch(offline);
    })());
    return;
  }

  // الصفحات الأخرى (الخصوصية، اللجنة، رابط صاحب الرقم): من الشبكة دائماً، وبلا اتصال رسالة واضحة
  if (req.mode === 'navigate') { e.respondWith(fetch(req).catch(offline)); return; }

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

const offline = () => new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body dir="rtl" style="font-family:sans-serif;text-align:center;padding:48px 16px"><h2>لا يوجد اتصال بالإنترنت</h2><p>تحقق من الاتصال ثم أعد المحاولة.</p></body>', { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });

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

async function cacheFirst(req, box = VERSION) {
  const cache = await caches.open(box);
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

// الضغط على إشعار الإدارة يفتح صفحته
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => {
    const c = list.find((x) => new URL(x.url).pathname.startsWith('/admin/'));
    return c ? c.focus().then(() => c.navigate(url)) : self.clients.openWindow(url);
  }));
});
