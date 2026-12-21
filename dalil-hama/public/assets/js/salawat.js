// دليل حماة — «المسبحة المليارية» (الصلاة على خير البرية ﷺ) من الصفحة الرئيسية.
// عميل لمسبحة السيرفر الموجودة (tasbih_claim / tasbih_sync): يُسجَّل الاسم في مسجد من مساجد الدليل (p_mosque = 'd' + رقمه)
// فتدخل العدّة في عدّاد المسجد الأسبوعي وفي العدّاد العام الواحد. لا شيء جديد في القاعدة.
import { rpc, esc, fmtNum, store, distance, fmtDistance, normalize } from './core.js';

const KEY = 'dh:salawat';
const NAME_RE = /^[ء-يً-ْـ ]{3,30}$/;
const rnd = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
const CLAIM_ERR = {
  name: 'اكتب اسماً عربياً من ٣ أحرف فأكثر بلا أرقام ولا تكرار.',
  taken: 'هذا الاسم محجوز في هذا المسجد لجهاز آخر، اختر اسماً آخر.',
  rate: 'محاولات كثيرة، جرّب بعد قليل.',
  mosque: 'هذا المسجد غير مفعَّل في المسبحة بعد.',
  device: 'تعذّر تعريف الجهاز، أعد المحاولة.',
};

export function mountSalawat(root, { mosques = [], geo = null } = {}) {
  const S = { dev: '', name: '', mid: 0, mname: '', acc: 0, queue: [], total: 0, me: null, board: null, err: '', session: 0, ...store.get(KEY, {}) };
  if (!/^[\x21-\x7E]{6,64}$/.test(S.dev || '')) S.dev = `dv_${rnd(20)}`;
  const persist = () => store.set(KEY, { dev: S.dev, name: S.name, mid: S.mid, mname: S.mname, acc: S.acc, queue: S.queue });
  const pending = () => S.acc + S.queue.reduce((a, o) => a + o.n, 0);
  let busy = false;
  let again = false;
  let picked = S.mid ? { i: S.mid, n: S.mname } : null;

  // ───── الإعداد: الاسم + أقرب مسجد ─────
  function viewSetup(msg = '') {
    const nz = (t) => normalize(t).replace(/(^| )ابن( |$)/g, '$1بن$2');
    const list = mosques.map((m) => ({ ...m, k: nz(`${m.n} ${m.a || ''}`) }));
    root.innerHTML = `<div class="sal-setup">
      <p class="sal-lead">اكتب اسمك واختر مسجدك الأقرب، فتُحسب صلاتك على النبي ﷺ لقائمة مسجدك هذا الأسبوع ولعدّاد المسبحة المليارية.</p>
      <label class="sal-f">اسمك<input id="sal-name" type="text" maxlength="30" autocomplete="off" value="${esc(S.name)}" placeholder="مثال: أبو محمد"></label>
      <div class="sal-f">أقرب مسجد إليك<div class="sal-pick" id="sal-picked" ${picked ? '' : 'hidden'}></div>
        <input id="sal-q" type="search" autocomplete="off" placeholder="ابحث باسم الجامع أو الحي…">
        <button class="sal-near" id="sal-near" type="button">📍 الأقرب إليّ</button>
        <div class="sal-list" id="sal-list"></div></div>
      <p class="sal-err" id="sal-err" role="alert">${esc(msg)}</p>
      <button class="sal-go" id="sal-go" type="button">ابدأ الصلاة على النبي ﷺ</button></div>`;
    const $ = (s) => root.querySelector(s);
    let pos = geo;
    const drawPicked = () => { const b = $('#sal-picked'); b.hidden = !picked; if (picked) b.innerHTML = `🕌 ${esc(picked.n)} <button type="button" aria-label="تغيير">✕</button>`; };
    const draw = () => {
      const q = nz($('#sal-q').value.trim()).split(' ').filter(Boolean);
      let rows = q.length ? list.filter((m) => q.every((t) => m.k.includes(t))) : list.slice();
      if (pos) rows.forEach((m) => { m.d = m.y && m.x ? distance(pos.lat, pos.lng, m.y, m.x) : 1e9; });
      rows.sort((a, b) => (pos ? a.d - b.d : a.n.localeCompare(b.n, 'ar')));
      rows = rows.slice(0, 40);
      $('#sal-list').innerHTML = rows.length ? rows.map((m) => `<button type="button" class="sal-row${picked && picked.i === m.i ? ' on' : ''}" data-i="${m.i}"><b>${esc(m.n)}</b><small>${esc(m.a || '')}${pos && m.d < 1e8 ? ` · ${fmtDistance(m.d)}` : ''}</small></button>`).join('') : '<p class="sal-none">لا مسجد بهذا الاسم.</p>';
    };
    drawPicked(); draw();
    $('#sal-q').addEventListener('input', draw);
    $('#sal-list').addEventListener('click', (e) => {
      const r = e.target.closest('[data-i]'); if (!r) return;
      const m = mosques.find((x) => x.i === Number(r.dataset.i)); picked = { i: m.i, n: m.n }; drawPicked(); draw();
    });
    $('#sal-picked').addEventListener('click', () => { picked = null; drawPicked(); draw(); $('#sal-q').focus(); });
    $('#sal-near').addEventListener('click', () => {
      if (!navigator.geolocation) { $('#sal-err').textContent = 'متصفحك لا يدعم تحديد الموقع.'; return; }
      $('#sal-near').textContent = '… جارٍ التحديد';
      navigator.geolocation.getCurrentPosition((p) => { pos = { lat: p.coords.latitude, lng: p.coords.longitude }; $('#sal-near').textContent = '📍 الأقرب إليّ'; draw(); const f = $('.sal-row'); if (f && !picked) f.click(); },
        () => { $('#sal-near').textContent = '📍 الأقرب إليّ'; $('#sal-err').textContent = 'لم نستطع تحديد موقعك، ابحث باسم الجامع.'; }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 120000 });
    });
    $('#sal-go').addEventListener('click', async () => {
      const name = $('#sal-name').value.replace(/\s+/g, ' ').trim();
      const err = $('#sal-err');
      if (!NAME_RE.test(name)) { err.textContent = CLAIM_ERR.name; return; }
      if (!picked) { err.textContent = 'اختر مسجدك الأقرب من القائمة.'; return; }
      const btn = $('#sal-go'); btn.disabled = true; err.textContent = '';
      try {
        const r = await rpc('tasbih_claim', { p_device: S.dev, p_name: name, p_mosque: `d${picked.i}` });
        if (r && r.ok) {
          if (S.name !== r.name || S.mid !== picked.i) { S.queue = []; S.acc = 0; S.me = null; S.board = null; }
          S.name = r.name; S.mid = picked.i; S.mname = picked.n; S.err = ''; persist(); viewCount(); flush(true);
        } else { err.textContent = CLAIM_ERR[(r && r.error) || 'device'] || CLAIM_ERR.device; btn.disabled = false; }
      } catch { err.textContent = 'لا اتصال بالإنترنت الآن، أعد المحاولة.'; btn.disabled = false; }
    });
  }

  // ───── العدّ ─────
  function viewCount() {
    root.innerHTML = `<div class="sal-count">
      <p class="sal-who">🕌 <b>${esc(S.mname)}</b> · ${esc(S.name)} <button class="sal-link" id="sal-chg" type="button">تغيير</button></p>
      <p class="sal-dua">اللهم صلِّ وسلِّم وبارك على سيدنا محمد</p>
      <button class="sal-tap" id="sal-tap" type="button" aria-label="صلِّ على النبي ﷺ"><span>ﷺ</span><i></i></button>
      <div class="sal-nums">
        <div><b id="n-ses">٠</b><small>في هذه الجلسة</small></div>
        <div><b id="n-wk">٠</b><small>لك هذا الأسبوع</small></div>
        <div><b id="n-all">٠</b><small>مجموعك</small></div></div>
      <p class="sal-tot">العدّاد العام للمسبحة المليارية: <b id="n-tot">…</b></p>
      <p class="sal-net" id="sal-net" hidden>لا اتصال الآن — عدّتك محفوظة وتُرسل تلقائياً.</p>
      <p class="sal-err" id="sal-err2" role="alert">${esc(S.err)}</p>
      <button class="sal-link big" id="sal-bd" type="button">🏆 قائمة مسجدك هذا الأسبوع</button>
      <div class="sal-board" id="sal-board" hidden></div></div>`;
    const $ = (s) => root.querySelector(s);
    $('#sal-tap').addEventListener('click', () => {
      S.acc++; S.session++; persist();
      const t = $('#sal-tap'); t.classList.remove('hit'); void t.offsetWidth; t.classList.add('hit');
      if (navigator.vibrate) navigator.vibrate(8);
      paint();
    });
    $('#sal-chg').addEventListener('click', async () => { await flush(); viewSetup(); });
    $('#sal-bd').addEventListener('click', async () => { const b = $('#sal-board'); b.hidden = !b.hidden; if (!b.hidden) { b.textContent = '…'; await flush(true); } });
    paint();
  }
  function paint() {
    const $ = (s) => root.querySelector(s); if (!$('#n-ses')) return;
    const p = pending();
    $('#n-ses').textContent = fmtNum(S.session);
    $('#n-wk').textContent = fmtNum(((S.me && S.me.week) || 0) + p);
    $('#n-all').textContent = fmtNum(((S.me && S.me.all) || 0) + p);
    $('#n-tot').textContent = S.total ? fmtNum(S.total + p) : '…';
    const e = $('#sal-err2'); if (e) e.textContent = S.err;
    const b = $('#sal-board');
    if (b && !b.hidden && S.board) {
      const rows = S.board.slice(0, 10);
      const rank = S.board.findIndex((r) => r[0] === S.name) + 1;
      b.innerHTML = (rank ? `<p class="sal-rank">ترتيبك في مسجدك: <b>${fmtNum(rank)}</b></p>` : '') +
        (rows.length ? `<ol>${rows.map((r) => `<li${r[0] === S.name ? ' class="me"' : ''}><span>${esc(r[0])}</span><b>${fmtNum(r[1])}</b></li>`).join('')}</ol>` : '<p class="sal-none">كن أول المصلّين هذا الأسبوع 🤍</p>');
    }
  }

  // ───── المزامنة ─────
  async function flush(board = false, keepalive = false) {
    if (!S.name || !S.mid) return;
    if (busy) { again = true; return; }
    while (S.acc > 0) { const n = Math.min(S.acc, 5000); S.queue.push({ id: `${S.dev.slice(-8)}${Date.now().toString(36)}${rnd(4)}`, n }); S.acc -= n; }
    persist();
    busy = true;
    const call = () => rpc('tasbih_sync', { p_device: S.dev, p_name: S.name, p_ops: S.queue.slice(0, 300), p_board: !!board || (root.querySelector('#sal-board') && !root.querySelector('#sal-board').hidden), p_mosque: `d${S.mid}` }, { keepalive });
    try {
      let r = await call();
      if (r && r.claim) {
        const c = await rpc('tasbih_claim', { p_device: S.dev, p_name: S.name, p_mosque: `d${S.mid}` });
        if (!c || !c.ok) { S.err = CLAIM_ERR[(c && c.error) || 'device']; S.name = ''; persist(); viewSetup(S.err); return; }
        r = await call();
      }
      if (r && !r.error) {
        const gone = new Set([...(r.done || []), ...(r.bad || []).filter((b) => b.why !== 'owner').map((b) => b.id)]);
        S.queue = S.queue.filter((o) => !gone.has(o.id));
        if ((r.bad || []).some((b) => b.why === 'owner')) { S.err = CLAIM_ERR.taken; S.name = ''; S.queue = []; persist(); viewSetup(S.err); return; }
        if ((r.bad || []).some((b) => b.why === 'limit')) S.err = 'بلغتَ الحد اليومي للعدّ في هذا الجهاز، بارك الله فيك.'; else S.err = '';
        if (r.renamed && r.me) S.name = r.me.name;
        S.total = r.total || S.total; S.me = r.me || S.me; if (r.board) S.board = r.board;
        persist();
      } else if (r && r.error === 'mosque') { S.err = CLAIM_ERR.mosque; }
      const net = root.querySelector('#sal-net'); if (net) net.hidden = true;
    } catch {
      const net = root.querySelector('#sal-net'); if (net) net.hidden = false;
    } finally {
      busy = false;
      paint();
      if (again) { again = false; setTimeout(() => flush(), 0); }
    }
  }
  const timer = setInterval(() => {
    if (!root.isConnected) { clearInterval(timer); document.removeEventListener('visibilitychange', onHide); flush(false, true); return; }
    if (pending() > 0 || !S.me) flush();
  }, 4000);
  const onHide = () => { if (document.hidden) flush(false, true); };
  document.addEventListener('visibilitychange', onHide);

  if (S.name && S.mid && mosques.some((m) => m.i === S.mid)) { viewCount(); flush(); } else viewSetup();
}
