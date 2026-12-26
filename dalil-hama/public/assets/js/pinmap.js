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

// شوارع مدينة حماة (بلا الريف) من OpenStreetMap: ملف صغير يُنزَّل مرة ويبقى في ذاكرة عامل الخدمة فيفتح دون نت
let streetsData;
const streets = () => {
  if (!streetsData) {
    streetsData = fetch('/assets/maps/hama-streets.json?v=1')
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => { if (!d) streetsData = null; return d; });
  }
  return streetsData;
};

function streetLayer(L, map, data) {
  const lines = data.ways.map(([cls, name, f]) => {
    let a = f[0], b = f[1];
    const pts = [[a / 1e5, b / 1e5]];
    for (let i = 2; i < f.length; i += 2) { a += f[i]; b += f[i + 1]; pts.push([a / 1e5, b / 1e5]); }
    return { cls, name, pts };
  });
  const renderer = L.canvas({ padding: 0.5 });
  const group = L.layerGroup();
  const line = (l, o) => L.polyline(l.pts, { renderer, interactive: false, ...o }).addTo(group);
  for (const l of lines) if (l.cls === 5) L.polygon(l.pts, { renderer, interactive: false, stroke: false, fillColor: '#bfe0b4', fillOpacity: 1 }).addTo(group);
  for (const l of lines) {
    if (l.cls === 3) line(l, { color: '#8fc3e8', weight: 9 });
    if (l.cls === 4) line(l, { color: '#8d8a83', weight: 2, dashArray: '8 6' });
  }
  for (const l of lines) if (l.cls < 2) line(l, { color: '#b9b4a8', weight: l.cls ? 7 : 11 });
  for (const l of lines) if (l.cls < 3) line(l, { color: l.cls === 0 ? '#ffe08a' : '#fff', weight: [8, 5, 2][l.cls] });
  // أسماء الشوارع: اسم واحد لكل شارع ظاهر، عند أقرب نقطة منه إلى الوسط
  const labels = L.layerGroup().addTo(group);
  const draw = () => {
    labels.clearLayers();
    if (map.getZoom() < 16) return;
    const view = map.getBounds(), c = map.getCenter(), best = new Map();
    for (const l of lines) {
      if (!l.name) continue;
      for (const p of l.pts) {
        if (!view.contains(p)) continue;
        const d = (p[0] - c.lat) ** 2 + (p[1] - c.lng) ** 2;
        if (!best.has(l.name) || d < best.get(l.name)[0]) best.set(l.name, [d, p]);
      }
    }
    for (const [name, [, p]] of best) L.marker(p, { interactive: false, keyboard: false, icon: L.divIcon({ className: 'pm-st', html: `<span>${h(name)}</span>`, iconSize: [0, 0] }) }).addTo(labels);
  };
  map.on('moveend', draw);
  group.on('add', draw);
  return group;
}

const h = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/**
 * start: [lat, lng]، has: هل للبطاقة دبوس أصلاً، near: بطاقات قريبة [{name, lat, lng}] تظهر نقاطاً بأسمائها،
 * pinned: البطاقة مثبّتة سابقاً، onSave(lat, lng, pin): وعد؛ عند رفضه تبقى الخريطة مفتوحة لإعادة المحاولة.
 */
export async function pickPin({ start, has, near = [], title = '', pinned = false, saveLabel, onSave }) {
  const [L, data] = await Promise.all([leaflet(), streets()]);
  const box = document.createElement('div');
  box.className = 'pinmap';
  box.innerHTML = `<div class="pm-head"><b>${h(title || 'موقع البطاقة')}</b><button type="button" class="btn btn-soft" data-x>إلغاء</button></div>
    <div class="pm-wrap"><div class="pm-map"></div><div class="pm-pin" aria-hidden="true">📍</div><button type="button" class="pm-mode" hidden></button></div>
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
  map.attributionControl.addAttribution('© OpenStreetMap');
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19 });
  const inCity = !!data && start[0] >= data.box[0] && start[0] <= data.box[2] && start[1] >= data.box[1] && start[1] <= data.box[3];
  if (inCity) {
    const local = streetLayer(L, map, data).addTo(map), mode = q('.pm-mode');
    const set = (net) => {
      map.removeLayer(net ? local : tiles);
      map.addLayer(net ? tiles : local);
      q('.pm-map').classList.toggle('local', !net);
      mode.textContent = net ? 'الخريطة المحفوظة' : 'خريطة النت';
      mode.onclick = () => set(!net);
    };
    mode.hidden = false;
    set(false);
  } else tiles.addTo(map);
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
