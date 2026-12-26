// تصحيح دبوس البطاقة على الخريطة: الدبوس ثابت في الوسط وتُسحب الخريطة تحته. يُحمَّل عند أول استعمال وحده (Leaflet المضمّنة وبلاطات OSM).
let ready;
function leaflet() {
  if (!ready) {
    ready = new Promise((done, fail) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = '/assets/vendor/leaflet/leaflet.css';
      const js = document.createElement('script');
      js.src = '/assets/vendor/leaflet/leaflet.js';
      js.onload = () => done(window.L);
      js.onerror = () => { js.remove(); ready = null; fail(new Error('تعذّر تحميل الخريطة. تحقق من النت وأعد المحاولة.')); };
      document.head.append(css, js);
    });
  }
  return ready;
}

const h = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * start: [lat, lng]، has: هل للبطاقة دبوس أصلاً، near: بطاقات قريبة [{name, lat, lng}] تظهر نقاطاً بأسمائها،
 * pinned: البطاقة مثبّتة سابقاً، onSave(lat, lng, pin): وعد؛ عند رفضه تبقى الخريطة مفتوحة لإعادة المحاولة.
 */
export async function pickPin({ start, has, near = [], title = '', pinned = false, saveLabel, onSave }) {
  const L = await leaflet();
  const box = document.createElement('div');
  box.className = 'pinmap';
  box.innerHTML = `<div class="pm-head"><b>${h(title || 'موقع البطاقة')}</b><button type="button" class="btn btn-soft" data-x>إلغاء</button></div>
    <div class="pm-wrap"><div class="pm-map"></div><div class="pm-pin" aria-hidden="true">📍</div></div>
    <div class="pm-foot">
      <small>اسحب الخريطة حتى يصير رأس الدبوس على المكان الصحيح</small>
      <bdi class="pm-ll" dir="ltr"></bdi>
      <label class="check"><input type="checkbox" data-pin ${pinned ? 'checked disabled' : ''}><span>ثبّته (موقع مؤكد)</span></label>
      <div class="pm-btns"><button type="button" class="btn btn-primary" data-ok>${h(saveLabel)}</button>
      <a class="btn btn-soft" data-g target="_blank" rel="noopener">خرائط غوغل</a></div>
      <p class="form-error" hidden></p>
    </div>`;
  document.body.append(box);
  const q = (s) => box.querySelector(s);
  const map = L.map(q('.pm-map'), { zoomControl: false }).setView(start, has ? 19 : 17);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19, attribution: '© OpenStreetMap' }).addTo(map);
  for (const n of near) {
    L.circleMarker([n.lat, n.lng], { radius: 5, weight: 2, color: '#fff', fillColor: '#0f766e', fillOpacity: 1 })
      .bindTooltip(h(n.name), { permanent: true, direction: 'top', className: 'pm-tip', offset: [0, -4] }).addTo(map);
  }
  if (has) L.circleMarker(start, { radius: 9, weight: 2, color: '#c2410c', fillOpacity: 0, dashArray: '4 3', interactive: false }).addTo(map);
  const at = () => { const c = map.getCenter(); return [+c.lat.toFixed(6), +c.lng.toFixed(6)]; };
  const show = () => {
    const [la, ln] = at();
    q('.pm-ll').textContent = `${la},${ln}`;
    q('[data-g]').href = `https://www.google.com/maps/search/?api=1&query=${la},${ln}`;
  };
  map.on('move', show);
  show();
  const close = () => { removeEventListener('popstate', close); removeEventListener('hashchange', close); map.remove(); box.remove(); };
  addEventListener('popstate', close);
  addEventListener('hashchange', close);
  q('[data-x]').onclick = close;
  const ok = q('[data-ok]');
  ok.onclick = async () => {
    const err = q('.form-error');
    err.hidden = true; ok.disabled = true; ok.textContent = 'جارٍ الحفظ…';
    try {
      await onSave(...at(), q('[data-pin]').checked);
      close();
    } catch (e) {
      err.textContent = `لم يُحفظ: ${e.message}`; err.hidden = false;
      ok.disabled = false; ok.textContent = saveLabel;
    }
  };
  setTimeout(() => map.invalidateSize(), 50);
}
