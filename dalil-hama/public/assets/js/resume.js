// العودة إلى الشاشة نفسها (طلب مجيد 26/12): الضغط على أيقونة البرنامج وهو مفتوح يفتح رابط البداية من جديد، فتضيع الشاشة والبطاقة.
// آخر شاشة تُحفظ في sessionStorage: تعيش ما دام البرنامج مفتوحاً، وتزول بإغلاقه (زر الرجوع أو إزالته من البرامج المفتوحة) فيبدأ من الرئيسية.
// app.js وadmin.js يضعان dhView() (موضعهما وما كُتب ولم يُحفظ)، ويقرآن dhResume عند الفتح. سكربت عادي في <head> كي ينتقل قبل الرسم.
(function () {
  var K = 'dh:last', B = 'dh:back', S, L = null, here = location.pathname + location.search + location.hash;
  try { S = sessionStorage; L = JSON.parse(S.getItem(K) || 'null'); } catch (e) { if (!S) return; }
  function get(k) { try { return S.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { if (v === null) S.removeItem(k); else S.setItem(k, v); } catch (e) { /* ممتلئ أو ممنوع */ } }
  var nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0] || {}).type;
  // فُتح من الأيقونة: رابط البداية نفسه. والإدارة إن كانت هي آخر شاشة (زر «لوحة الإدارة» من الدليل يفتح رئيسيتها كما كان)
  var icon = nav === 'navigate' && (here === '/?source=pwa' || (here === '/admin/' && L && L.u.indexOf('/admin/') === 0));
  var going = false;
  // الإدارة (طلب مجيد 26/12): أندرويد قد يقتل المتصفح أثناء واتساب فتضيع sessionStorage؛ نسخة في localStorage تُستعاد خلال ساعة
  var admin = location.pathname.indexOf('/admin/') === 0;
  if (admin && !L && nav !== 'back_forward') {
    try {
      var M = JSON.parse(localStorage.getItem(K) || 'null');
      if (M && Date.now() - M.t < 3600000 && M.u.indexOf('/admin/') === 0 && (!location.hash || M.u === here)) {
        window.dhResume = M;
        if (M.u !== here) { history.replaceState(history.state, '', M.u); here = M.u; }
      }
    } catch (e) { /* بلا استعادة */ }
  }
  // رجوع طلبناه نحن قبل ثوانٍ: إلى أي رابط؟
  function asked() { var b = (get(B) || '').split(' '); return Date.now() - b[0] < 6000 ? b[1] : ''; }
  function go(u) { going = true; document.documentElement.style.visibility = 'hidden'; put(B, Date.now() + ' ' + u); location.replace(u); }
  if (icon && L && L.u && L.u.charAt(0) === '/' && L.u !== here) {
    going = true; put(B, Date.now() + ' ' + L.u);
    document.documentElement.style.visibility = 'hidden';
    var t = setTimeout(function () { location.replace(L.u); }, 900);
    addEventListener('pagehide', function () { clearTimeout(t); });
    // الرجوع خطوة يعيد الصفحة نفسها كما تُركت (بما كُتب فيها)؛ وإن لم يرجع فتح الرابط المحفوظ
    if (history.length > 1) history.back(); else { clearTimeout(t); location.replace(L.u); }
  } else if (asked() && asked() !== here && nav === 'back_forward') go(asked());   // الرجوع وصل إلى شاشة أقدم
  else if (L && L.u === here && (icon || asked() === here || document.wasDiscarded || (admin && nav === 'reload'))) window.dhResume = L;
  if (!going) put(B, null);
  function save() {
    if (going) return;
    var v = null; try { v = window.dhView ? window.dhView() : null; } catch (e) { /* الموضع وحده */ }
    if (window.dhResume && !v) return;   // أُغلقت قبل أن تكتمل الاستعادة: يبقى المحفوظ
    var now = { u: location.pathname + location.search + location.hash, y: Math.round(scrollY), v: v, t: Date.now() };
    put(K, JSON.stringify(now));
    if (admin && v) try { localStorage.setItem(K, JSON.stringify(now)); } catch (e) { /* ممتلئ */ }
  }
  addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') save(); });
  addEventListener('pageshow', function (e) { if (!e.persisted) return; var u = asked(); if (u && u !== location.pathname + location.search + location.hash) go(u); else put(B, null); });
})();
