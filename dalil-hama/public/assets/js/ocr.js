// قارئ صور الإعلانات (الإدارة): Tesseract محلي في المتصفح، لا شيء يُرسل خارج الموقع.
// ثلاث قراءات: النص بعتبة محلية (تصلح لأي ألوان وخلفية)، ثم الأرقام المكتوبة ٠٩٣٣ (النموذج العربي لا يعرفها)، ثم الأرقام وحدها إن لم يظهر رقم.
import { adPhones } from './ad.js?v=13';
import DIGIT_SHAPES from './ocr-digits.js?v=1';

const BASE = '/assets/vendor/tesseract';
const SIDE = 2000;   // أطول ضلع للقراءة
let lib = null; let worker = null; let idle = 0; let report = () => {};

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };

function loadLib() {
  if (window.Tesseract) return Promise.resolve();
  lib = lib || new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = `${BASE}/tesseract.min.js?v=1`; s.onload = ok;
    s.onerror = () => { lib = null; s.remove(); no(new Error('تعذّر تحميل قارئ الصور، تحقق من الاتصال')); };
    document.head.append(s);
  });
  return lib;
}
/** هل يدعم المتصفح تعليمات SIMD؟ (أسرع بمرتين ونصف؛ كل جوال منذ 2021) */
const simd = () => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch { return false; } };

/** ملفات القارئ تُنزَّل مرة واحدة وتبقى على الجهاز (الخزنة نفسها في sw.js)، بنسبة ظاهرة، وما اكتمل منها لا يُعاد بعد انقطاع.
 *  لا مهلة ثابتة: النت البطيء يُنتظر ما دام يصل منه شيء (كانت 90 ثانية لا تكفي 8 ميغابايت) */
const VAULT = 'dh-ocr-1';
async function preload(files) {
  let box = null; try { box = await caches.open(VAULT); } catch { /* نافذة خاصة: تُنزَّل كالمعتاد */ }
  const need = []; for (const f of files) if (!(box && await box.match(f[0]).catch(() => null))) need.push(f);
  if (!need.length) return;
  const got = need.map(() => 0); const total = need.reduce((n, f) => n + f[1], 0); let tell = 0;
  await Promise.all(need.map(async ([url, size], i) => {
    const stop = new AbortController(); let t;
    const alive = () => { clearTimeout(t); t = setTimeout(() => stop.abort(), 45000); };
    try {
      alive();
      const res = await fetch(url, { signal: stop.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rd = res.body.getReader(); const bits = [];
      for (;;) {
        const { done, value } = await rd.read(); alive();
        if (done) break;
        bits.push(value); got[i] = Math.min(size, got[i] + value.length);
        if (Date.now() - tell > 200) { tell = Date.now(); const n = got.reduce((a, b) => a + b, 0); report(`تنزيل قارئ الصور (أول مرة فقط)… ${Math.round(n / total * 100)}% من ${(total / 1048576).toFixed(1)} ميغابايت`); }
      }
      // ملف ناقص (انقطاع أو وسيط على الشبكة) إن خُزّن أفسد القارئ على الجهاز دائماً
      const bytes = bits.reduce((n, b) => n + b.length, 0); if (bytes !== size) throw new Error(`ناقص ${bytes}/${size}`);
      if (box) await box.put(url, new Response(new Blob(bits), { headers: { 'Content-Type': res.headers.get('Content-Type') || 'application/octet-stream' } })).catch(() => {});
    } catch (e) { throw new Error(e.name === 'AbortError' ? 'توقّف النت أثناء تنزيل قارئ الصور؛ أعد المحاولة وسيُكمل من حيث وصل' : 'تعذّر تنزيل قارئ الصور؛ تحقق من الاتصال وأعد المحاولة'); } finally { clearTimeout(t); }
  }));
}

async function getWorker() {
  clearTimeout(idle);
  if (worker) return worker;
  const start = async () => {
    // سياسة أمان الموقع (CSP) تحتاج 'wasm-unsafe-eval' وإلا يتوقف القارئ بلا خطأ
    try { new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); } catch { throw new Error('المتصفح يمنع قارئ الصور؛ حدّث المتصفح أو افتح الإدارة من Chrome'); }
    const core = `${BASE}/tesseract-core-${simd() ? 'simd-' : ''}lstm.wasm.js`;
    report('تجهيز قارئ الصور…');
    await Promise.all([loadLib(), preload([[core, simd() ? 3899472 : 3954181], [`${BASE}/ara.traineddata.gz`, 1661906], [`${BASE}/eng.traineddata.gz`, 2952873], [`${BASE}/worker.min.js`, 111307]])   /* الأحجام الفعلية: تُحدَّث مع تحديث الملفات */]);
    report('تشغيل قارئ الصور…');
    let fail; const bad = new Promise((_, no) => { fail = no; });
    const t = setTimeout(() => fail(new Error('لم يعمل قارئ الصور؛ أغلق التطبيق وافتحه ثم أعد المحاولة')), 90000);
    try {
      return await Promise.race([bad, window.Tesseract.createWorker(['ara', 'eng'], 1, { workerPath: `${BASE}/worker.min.js`, corePath: core, langPath: BASE, workerBlobURL: false, gzip: true, cacheMethod: 'none',
        errorHandler: (e) => fail(new Error(`تعذّر تشغيل قارئ الصور (${String((e && e.message) || e).slice(0, 80)})`)), logger: (m) => { if (m.status === 'recognizing text') report(`قراءة النص… ${Math.round((m.progress || 0) * 100)}%`); } })]);
    } finally { clearTimeout(t); }
  };
  // تعذّر التشغيل: يُمسح المخزَّن (قد يكون تالفاً) ويُنزَّل من جديد مرة واحدة
  worker = start().catch(async (e) => {
    if (!/تشغيل|لم يعمل/.test(e.message)) throw e;
    try { await caches.delete(VAULT); } catch { /* نافذة خاصة */ }
    report('إعادة تنزيل قارئ الصور…');
    return start();
  });
  try { return await worker; } catch (e) { worker = null; throw e; }
}
/** يُغلق القارئ بعد دقيقتين بلا صور ليحرّر ذاكرة الجوال */
function rest() { clearTimeout(idle); idle = setTimeout(kill, 120000); }
function kill() { const w = worker; worker = null; if (w) w.then((x) => x.terminate()).catch(() => {}); }

/** رمادي بعتبة محلية: كل نقطة بفرقها عن متوسط جوارها، فيصير النص أسود على أبيض مهما كانت الخلفية. flip للنص الفاتح */
function localThreshold(gray, W, H, flip) {
  const S = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) { let r = 0; for (let x = 0; x < W; x++) { r += gray[y * W + x]; S[(y + 1) * (W + 1) + x + 1] = S[y * (W + 1) + x + 1] + r; } }
  const R = Math.max(12, Math.round(Math.min(W, H) / 18)); const out = new Uint8ClampedArray(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = Math.max(0, x - R); const b = Math.min(W, x + R); const c = Math.max(0, y - R); const e = Math.min(H, y + R);
    const mean = (S[e * (W + 1) + b] - S[c * (W + 1) + b] - S[e * (W + 1) + a] + S[c * (W + 1) + a]) / ((b - a) * (e - c));
    const v = (gray[y * W + x] - mean) * (flip ? -1 : 1);
    out[y * W + x] = v < -18 ? 0 : v > 0 ? 255 : 255 + v * 14;
  }
  return out;
}
function paint(px, W, H) {
  const c = canvas(W, H); const cx = c.getContext('2d'); const im = cx.createImageData(W, H);
  for (let i = 0; i < px.length; i++) { im.data[4 * i] = im.data[4 * i + 1] = im.data[4 * i + 2] = px[i]; im.data[4 * i + 3] = 255; }
  cx.putImageData(im, 0, 0); return c;
}

// ─────────────── الأرقام ٠١٢٣٤٥٦٧٨٩ بمطابقة الأشكال ───────────────

const GW = 14; const GH = 20;
/** الأشكال المتصلة: [{ x, y, w, h, n, px }] */
function blobs(px, W, H) {
  const seen = new Uint8Array(W * H); const out = []; const st = new Int32Array(W * H);
  for (let i = 0; i < px.length; i++) {
    if (seen[i] || px[i] > 110) continue;
    let sp = 0; st[sp++] = i; seen[i] = 1; const l = []; let x0 = W; let x1 = 0; let y0 = H; let y1 = 0;
    while (sp) {
      const p = st[--sp]; const x = p % W; const y = (p - x) / W; l.push(p);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const a = x + dx; const b = y + dy; const q = b * W + a;
        if (a >= 0 && a < W && b >= 0 && b < H && !seen[q] && px[q] <= 110) { seen[q] = 1; st[sp++] = q; }
      }
    }
    if (l.length > 8 && x1 - x0 < W / 4 && y1 - y0 < H / 4) out.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, n: l.length, px: l, W });
  }
  return out;
}
const glyph = (b) => {   // الشكل في شبكة صغيرة بنسبته الأصلية
  const g = new Float32Array(GW * GH); const k = Math.min(GW / b.w, GH / b.h); const ox = (GW - b.w * k) / 2; const oy = (GH - b.h * k) / 2;
  const on = new Set(b.px);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    let s = 0; for (const [u, v] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      const sx = Math.floor((x + u - ox) / k); const sy = Math.floor((y + v - oy) / k);
      if (sx >= 0 && sx < b.w && sy >= 0 && sy < b.h && on.has((b.y + sy) * b.W + b.x + sx)) s++;
    }
    g[y * GW + x] = s / 4;
  }
  return g;
};
/** تنعيم خفيف: فرق نقطة في السماكة لا يغيّر الشكل */
const soft = (g) => {
  const o = new Float32Array(g.length);
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    let s = 0; let n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const a = x + dx; const b = y + dy; const w = dx || dy ? 1 : 3; n += w; if (a >= 0 && a < GW && b >= 0 && b < GH) s += w * g[b * GW + a]; }
    o[y * GW + x] = s / n;
  }
  return o;
};
const alike = (a, b) => { let i = 0; let u = 0; for (let k = 0; k < a.length; k++) { i += Math.min(a[k], b[k]); u += Math.max(a[k], b[k]); } return u ? i / u : 0; };
const MARGIN = 0.045;   // رقمان متقاربا الشكل: لا يُقبل الصف كله، فرقم ناقص خير من رقم خاطئ
let shapes = null;
function digitShapes() {
  if (shapes) return shapes;
  const A64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  shapes = DIGIT_SHAPES.split('|').map((x) => {
    const [d, r, a, s] = x.split(','); const g = new Float32Array(GW * GH);
    [...s].forEach((c, i) => { const v = A64.indexOf(c); for (let b = 0; b < 6 && i * 6 + b < g.length; b++) g[i * 6 + b] = (v >> (5 - b)) & 1; });
    return { d: Number(d), r: r / 100, a: a / 100, g: soft(g) };
  });
  return shapes;
}
/** أرقام ٠٩٣٣… في الصورة: صفّ أشكال متقاربة يُقرأ من اليسار ويُقبل إن كوّن رقماً سورياً صحيحاً فقط */
function indicPhones(px, W, H) {
  const all = blobs(px, W, H).filter((b) => b.h >= 5 && b.w >= 3 && b.h < 200); const T = digitShapes(); const out = [];
  if (!T.length || all.length > 6000) return out;
  const tall = all.filter((b) => b.h >= 14).sort((a, b) => a.x - b.x); const used = new Set();
  for (const s of tall) {
    if (used.has(s)) continue;
    // صفّ: يتبع بعضه بعضاً أفقياً، وارتفاعاته متقاربة (الصفر نقطة أصغر)
    const mid = s.y + s.h / 2; const row = all.filter((b) => Math.abs(b.y + b.h / 2 - mid) < s.h * 0.45 && b.h < s.h * 1.5 && b.h > s.h * 0.14 && b.w < s.h * 1.4).sort((a, b) => a.x - b.x);
    let run = []; const runs = [];
    for (const b of row) { const p = run[run.length - 1]; if (p && b.x - (p.x + p.w) > s.h * 1.3) { runs.push(run); run = []; } if (!p || b.x >= p.x + p.w * 0.4) run.push(b); }
    runs.push(run);
    for (const l of runs) {
      if (l.length < 10 || !l.includes(s)) continue;
      const top = [...l].map((b) => b.h).sort((a, b) => b - a)[1];
      const read = l.map((b) => {
        const g = soft(glyph(b)); const r = b.h / top; const a = b.w / b.h; const top1 = new Float32Array(10);
        for (const t of T) { const v = alike(g, t.g) - Math.min(0.35, Math.abs(r - t.r) * 0.5) - Math.min(0.3, Math.abs(Math.log(a / t.a)) * 0.2); if (v > top1[t.d]) top1[t.d] = v; }
        const o = [...top1.keys()].sort((x, y) => top1[y] - top1[x]);
        return [top1[o[0]], o[0], top1[o[0]] - top1[o[1]]];   // الدرجة والرقم والفرق عن أقرب رقم آخر
      });
      // مع الفراغات بين المجموعات: «٣٩٠ ٨٢٩ ٠٩٥٨» في سطر عربي تُعرض معكوسة، وadPhones يعيد ترتيبها
      const str = l.map((b, i) => `${i && b.x - (l[i - 1].x + l[i - 1].w) > top * 0.42 ? ' ' : ''}${read[i][0] > 0.3 && read[i][2] > MARGIN ? read[i][1] : '?'}`).join('');
      const sure = read.reduce((n, x) => n + x[0], 0) / read.length;
      for (const part of str.split('?')) {
        // نقطتا «للتواصل:» والفاصلة تشبهان الصفر: يُجرَّب النص بلا صفر زائد في طرفيه
        const t = part.trim(); const tries = [t, t.replace(/\s?0$/, ''), t.replace(/^0\s?/, ''), t.replace(/\s?0\s?0$/, '')];
        const hit = tries.map((x) => ([10, 12, 14].includes(x.replace(/\D/g, '').length) ? adPhones(x) : [])).find((x) => x.length === 1 && /^0(?:9|13[2-8])/.test(x[0]));
        if (hit && sure > 0.42) { out.push(hit[0]); l.forEach((b) => used.add(b)); break; }
      }
    }
  }
  return [...new Set(out)];
}

const DIGITS = '0123456789+-/ ';
/** «0955 / 013…» قد تُقرأ شرطتها 7 أو 1 فيلتصق الرقمان: يُفصلان، ويبقى السطر كله للمراجعة */
const GLUED = /(?<!\d)(?!00?963|963)\d{13,}(?!\d)/;
const unglue = (t) => t.replace(new RegExp(GLUED, 'g'), (x) => x.replace(/(?<=\d{4})[17]?(?=0(?:9|13)\d{7,}$)/, ' / '));
const phonesIn = (t) => adPhones(t).length;

/** { text: نص الصورة، doubt: أرقام لم تتطابق قراءتاها }. onStatus: سطر الحالة؛ enough(نص): هل تكفي القراءة الأولى (اسم ورقم)؟ */
export async function readImage(file, onStatus = () => {}, enough = () => false) {
  report = onStatus;
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch {
    // صيغة لا يفتحها createImageBitmap: نجرّب وسم الصورة
    const url = URL.createObjectURL(file);
    try { const im = new Image(); im.src = url; await im.decode(); bmp = im; } catch { throw new Error('صيغة الصورة غير مدعومة؛ خذ لقطة شاشة لها وأرسلها'); } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
  const w0 = bmp.width || bmp.naturalWidth; const h0 = bmp.height || bmp.naturalHeight;
  // لقطة طويلة (منشور مع تعليقات) تُقسم فلا يصغر نصّها
  const parts = Math.min(4, Math.max(1, Math.ceil(h0 / w0 / 2.4)));
  const w = await getWorker();
  const texts = []; const doubt = [];
  let turn = 0;   // القراءة تتكرر على الصورة نفسها: يظهر رقمها فلا تبدو عائدة من البداية
  try {
    for (let p = 0; p < parts; p++) {
      const glued = new Set();
      const over = p ? h0 / parts * 0.06 : 0; const sy = h0 / parts * p - over; const sh = h0 / parts + over;
      const k = Math.min(2.5, SIDE / Math.max(w0, sh));
      const cv = canvas(w0 * k, sh * k); const cx = cv.getContext('2d', { willReadFrequently: true }); cx.imageSmoothingQuality = 'high';
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(bmp, 0, sy, w0, sh, 0, 0, cv.width, cv.height);
      const W = cv.width; const H = cv.height; const d = cx.getImageData(0, 0, W, H).data; const g = new Float32Array(W * H);
      for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[4 * i] + 0.587 * d[4 * i + 1] + 0.114 * d[4 * i + 2];
      const dark = localThreshold(g, W, H, false); const light = localThreshold(g, W, H, true);
      const read = async (c, digits, sparse = false) => {
        const n = ++turn; report = (m) => onStatus(m.replace('قراءة النص', `قراءة ${n} (قد تبلغ 8، لا تغلق الشاشة)`));
        await w.setParameters({ tessedit_pageseg_mode: digits || sparse ? '11' : '3', tessedit_char_whitelist: digits ? DIGITS : '' });
        let t; const late = new Promise((_, no) => { t = setTimeout(() => no(new Error('استغرقت القراءة أكثر من دقيقتين؛ جرّب صورة أوضح أو أصغر')), 120000); });
        try {
          const raw = (await Promise.race([w.recognize(c), late])).data.text || '';
          return raw.split('\n').map((l) => { if (!GLUED.test(l)) return l; const f = unglue(l); if (!digits) adPhones(f).forEach((x) => glued.add(x)); return f; }).join('\n');
        } finally { clearTimeout(t); }
      };
      let t = await read(paint(dark, W, H), false);
      // العتبة المحلية تفرّغ الخط العريض الكبير (وهو اسم المحل غالباً)؛ القراءة الثانية بالرمادي تلتقطه
      const votes = new Map(); const vote = (l) => new Set(l).forEach((x) => votes.set(x, (votes.get(x) || 0) + 1));
      vote(adPhones(t));
      if (!enough(t)) { const t2 = await read(cv, false); vote(adPhones(t2)); t = `${t2}\n${t}`; }
      const ind = [...new Set([...indicPhones(dark, W, H), ...indicPhones(light, W, H)])];
      if (ind.length) { ind.forEach((x) => votes.set(x, 2)); t = `${t.replace(/\d[\d \-]{6,}\d/g, ' ')}\n${ind.join('\n')}`;   // ما قرأه Tesseract من هذه الأرقام خليط لا يُعتمد
      }
      // كل رقم يُقرأ مرتين بطريقتين: ما اختلفت فيه القراءتان يُعرض للمراجعة ولا يُضاف وحده
      const unsure = () => adPhones(t).filter((x) => (votes.get(x) || 0) < 2 || glued.has(x));
      // الإعلان المصمَّم (كلمات متفرقة، وكتابة فاتحة على داكن) لا تفهمه قراءة الصفحة: يُقرأ كلمات متفرقة، مباشرة ومعكوساً،
      // ويؤخذ منه السطر الذي فيه رقم أو كلمتان عربيتان، فالباقي من الزخارف
      if (!enough(t) && (!phonesIn(t) || unsure().length || (t.match(/[\u0621-\u064A]{3,}/g) || []).length < 6)) {
        for (const c of [dark, light, null]) {
          const nt = await read(c ? paint(c, W, H) : cv, false, true); vote(adPhones(nt));
          const keep = nt.split('\n').filter((l) => adPhones(l).length || (l.match(/[\u0621-\u064A]{3,}/g) || []).length >= 2);
          t += `\n${keep.join('\n')}`;
        }
      }
      if (!phonesIn(t) || unsure().length) {
        onStatus('التحقق من الأرقام…');
        for (const c of [dark, light, null]) {   // null: الصورة كما هي بألوانها
          const nt = await read(c ? paint(c, W, H) : cv, true); const n = adPhones(nt); const run = nt.replace(/\D/g, '');
          // الأرضي يُكتب غالباً بلا رمز المحافظة: تكفي خاناته السبع في القراءة الثانية
          vote([...n, ...adPhones(t).filter((x) => run.includes(x.startsWith('013') ? x.slice(3) : x))]);
          // رقم جديد يُضاف إلى المرشحين حين لا رقم موثوقاً بعد؛ ولا يُعتمد وحده إلا بقراءتين متطابقتين
          const fresh = n.filter((x) => !adPhones(t).includes(x));
          if (fresh.length && adPhones(t).every((x) => unsure().includes(x))) t += `\n${fresh.join('\n')}`;
          if (adPhones(t).some((x) => !unsure().includes(x))) break;
        }
      }
      // مشكوك فيه يشبه رقماً موثوقاً (خانة أو خانتان): هو قراءة مختلة له، فيُحذف
      const good = adPhones(t).filter((x) => !unsure().includes(x));
      const misread = unsure().filter((x) => good.some((y) => y.length === x.length && [...x].filter((ch, i) => ch !== y[i]).length <= 2));
      for (const x of misread) t = t.replace(/(?:\+|00)?\d(?:[ \-.]?\d){6,30}/g, (m) => (adPhones(m).includes(x) ? ' ' : m));
      doubt.push(...unsure());
      texts.push(t);
    }
  } catch (e) { kill(); throw e; } finally { if (bmp.close) bmp.close(); if (worker) rest(); }
  const text = texts.join('\n').trim(); const seen = adPhones(text);
  return { text, doubt: doubt.filter((x) => seen.includes(x)) };
}
