// «جيران العنوان»: يربط كل بطاقة بما حولها، من نص العنوان أولاً ثم من الموقع (مجيد 22/12 و23/12: «محل خلف محل»).
// بالترتيب: المعلم المذكور في العنوان ومن يذكره معها، ثم شارعها بمحلاته محلاً بعد محل، ثم المكان المسمّى، ثم الأقرب على الخريطة، ثم الحي.
// يعمل دون إنترنت ولا يكتب شيئاً في القاعدة. يستورده app.js عند فتح أول بطاقة.
import { normalize } from './core.js';

const set = (s) => new Set(s.split(' '));
const BUILD = set('بناء بنايه مبني مجمع سنتر برج عماره');
const REL = new Set([...BUILD, ...set('جانب بجانب جنب بجنب جوار بجوار مقابل قباله فوق تحت خلف قفا ورا وراء امام قرب بقرب بالقرب ملاصق عند قبل بعد بين داخل ضمن')]);
const TYPE = set('جامع صيدليه مشفي مدرسه ثانويه فندق حديقه مخبز فرن سينما مول بنك مصرف كليه معهد مطعم حلويات كازيه محطه ملعب كراج كراجات دوار موقف مديريه نقابه مستوصف مختبر مخبر روضه مكتبه استديو خان قلعه ملجا جسر ساحه مفرق تقاطع عباره زقاق صاله نادي مسبح حمام كنيسه مقبره مخفر محكمه قصر كافيه مقهي قهوه ملحمه معمل شركه مركز موسسه معرض محمصه سوبرماركت');
const ROAD = set('شارع سوق نزله طلعه كورنيش اوتوستراد دخله');
const STOP = set('طابق الطابق ط ط1 ط2 ط3 محل رقم هاتف حي مع باتجاه باتجاهات جنوب شمال شرق غرب شرقي غربي شمالي جنوبي سابقا ارضي الارضي علي او اول اخر نهايه بدايه منتصف مدخل في من الى الي عقار حماه سوريا مباشره عام العام العامه رييسي الرييسي الرييسيه فرعي الفرعي العريض وفوق وجانب ومقابل وتحت متر م');
const EXT = set('ابو ابي ابن بن ام عبد ال الشيخ سيد');   // لا تكفي وحدها فتُضم إليها الكلمة التالية
const PLACES = new Set([1, 4, 5, 9, 24, 30, 35, 38, 39, 40, 41, 46]);   // تصنيفات تصلح بطاقاتها معالم
const NEVER = set('نفس المحل المكان البيت المنزل السوق البناء القريه البلده المدينه العام اله الحي الشارع الطريق الموقع الجسر الدوار');
const SURE = set('جامع مشفي دوار حديقه مدرسه ثانويه فندق كليه صيدليه');   // معالم يُقبل ذكرها من حيّ مجاور
// كلمات لا تسمّي مكاناً بعينه
const VAGUE = set('حي الحي قريه القريه بلده ناحيه منطقه المنطقه الشارع السوق المدينه البلد البلده وسط مركز فرع وفرع مقر حول متجر الكتروني اونلاين اون لاين online store توصيل خدمه خدمات شراء متنقل موشر كهرباء البسه غسالات جميع كافه المحافظات ريف ريفها وريفها وحولها وضواحيها العنوان العقار عقاريه العقاريه مبني بناء المحل سوري السوريه الجمهوريه امتداد خارج جهه الجهه القسم الحاره حاره الشرقي الغربي الشمالي الجنوبي القبلي الشرقيه الغربيه الشماليه الجنوبيه القبليه شرقيه غربيه شماليه جنوبيه جديد الجديد الجديده القديم القديمه اولي ثانيه ثالث ثالثه رابعه خامسه زاويه مزارع الصناعه صناعيه الصناعيه');
const SAME = { مسجد: 'جامع', مستشفي: 'مشفي', ستديو: 'استديو', ستوديو: 'استديو', طريق: 'شارع', 30: 'ثلاثين', 40: 'اربعين' };
const ALIAS = { 'شارع علمين': 'طلعه علمين', 'سوق نجارين': 'شارع نجارين', 'سوق ابن رشد': 'شارع ابن رشد' };   // شارع واحد باسمين
const STREET = { مرابط: 'شارع مرابط', دباغه: 'شارع دباغه' };   // حيّان هما في الواقع شارعان (قول مجيد 22/12)
const DISTRICT = set('مخيم مساكن');   // مكان له شارع باسمه: لا يُعدّ من فيه على الشارع
const FN_TAG = /^(?:موقع|لائحة|قائمة|بلا|دبوس)-|^(?:مثبت|مكرر)$/;   // وسوم وظيفية لا أسماء

const memo = new Map();
const token = (r) => {
  let l = memo.get(r);
  if (!l) memo.set(r, l = normalize(r).replace(/عبدال/g, 'عبد ال').split(' ').filter(Boolean).map((w) => SAME[w] || w));
  return l;
};
const words = (s) => String(s || '').split(/\s+/).flatMap(token);
const bare = (w) => (w.length > 4 && w.startsWith('ال') ? w.slice(2) : w);
const keyOf = (ws) => ws.map(bare).join(' ');
const kind = (w) => { const b = bare(w || ''); return ROAD.has(b) ? 'road' : TYPE.has(b) ? 'type' : ''; };
/** مقاطع العنوان؛ ما كان بين قوسين يبدأ بـ¦ */
const segments = (s) => String(s || '').replace(/\(([^)]*)\)?/g, '،¦$1،').split(/[-–—،,؛;/\\|+\n.:_]+/);

/** معالم العنوان وشوارعه وأماكنه: [{ k: المفتاح, w: الكلمات, head: كلمات النوع, road, place, build, main, label }].
 *  skip: مفاتيح أسماء الأحياء؛ known: هل المفتاح اسم معلم له بطاقة؟ */
function addressKeys(address, skip, known) {
  const out = [];
  const add = (o) => { if (!out.some((x) => x.k === o.k)) out.push(o); };
  let town = '';   // آخر مكان ذُكر قبل «الشارع العام»
  for (const sg of segments(address)) {
    const par = sg[0] === '¦'; const ps = [];
    for (const r of (par ? sg.slice(1) : sg).split(/\s+/)) { const l = token(r); for (const n of l) ps.push({ n, r: l.length > 1 ? n : r }); }
    const ws = ps.map((x) => x.n);
    const raw = (a, b) => ps.slice(a, b).map((x) => x.r).join(' ');
    // «الغاب سلحب» ← «سلحب»، و«قرية بسيرين» ← «بسيرين»
    const townAt = (a, b) => {
      let i = a;
      while (i < b - 1 && (/^(?:حي|(?:ال)?قريه)$/.test(ws[i]) || (skip.has(bare(ws[i])) && !skip.has(keyOf(ws.slice(i, b)))))) i++;
      return b - i <= 3 ? raw(i, b) : '';
    };
    // «النقارنة»، «المزارب»: مكان ليس في قائمة الأحياء يجمع من يذكره
    const placeAt = (b) => {
      let i = 0;
      for (let n = Math.min(4, b); n; n--) {
        const k = keyOf(ws.slice(0, n));
        if (!skip.has(k) || /^ال(?:كبير|صغير|جديده|قديمه)$/.test(ws[n] || '')) continue;
        if (STREET[k]) add({ k: STREET[k], w: ['شارع', k], head: 1, road: true, label: `شارع ${raw(0, n)}` });
        i = n; break;
      }
      const from = i; while (i < b && VAGUE.has(ws[i])) i++;
      const w = ws.slice(i, b); const k = keyOf(w);
      if (!par && w.length && w.length < 4 && k.length > 2 && !skip.has(k) && !w.some((x) => (VAGUE.has(x) && x !== 'الجديده') || STOP.has(x) || kind(x) || /\d/.test(x))) add({ k: `@${k}`, w, head: 0, place: true, label: raw(from, b) });
    };
    let from = 0; let lead = true;
    for (let i = 0; i < ws.length; i++) {
      let t = ws[i];
      if (t.startsWith('و') && REL.has(t.slice(1))) t = t.slice(1);
      let kd = kind(t);
      if (!kd && !REL.has(t)) continue;
      if (lead) { if (i) placeAt(i); lead = false; }
      if (kd === 'road' && /^(?:ال)?(?:عام|رييسي)$/.test(ws[i + 1] || '')) {
        // «الخالدية، الشارع العام»: شارع البلدة أو الحي نفسه
        const pl = (i > from && townAt(from, i)) || town;
        if (pl) add({ k: `شارع رييسي ${keyOf(words(pl))}`, w: ['شارع'], head: 1, road: true, main: true, label: `الشارع الرئيسي في ${pl}` });
        i++; from = i + 1; continue;
      }
      const rel = !kd; const build = BUILD.has(t);
      let j = i + 1;
      if (rel && kind(ws[j])) { t = ws[j++]; kd = kind(t); }
      const w = kd ? [bare(t)] : []; const head = w.length; const road = kd === 'road';
      if (!head) while (/^(?:من|محل|محلات|باب|مدخل)$/.test(ws[j] || '') && ws[j + 1] && !STOP.has(ws[j + 1])) j++;
      const start = j;
      while (j < ws.length && w.length - head < 3 && !STOP.has(ws[j]) && !REL.has(ws[j]) && !ROAD.has(ws[j]) && !(kind(ws[j]) && w.length > head)) w.push(ws[j++]);
      while (w.length > head && EXT.has(w[w.length - 1])) { w.pop(); j--; }
      const core = w.slice(head);
      if (!core.length && t === 'القلعه') { add({ k: 'قلعه', w, head: 0, label: 'القلعة' }); continue; }
      if (!core.length || (core.length === 1 && (NEVER.has(core[0]) || kind(core[0]) || (core[0].length < 3 && !(road && /^\d+$/.test(core[0])))))) continue;
      const k = ALIAS[keyOf(w)] || keyOf(w);
      if (!skip.has(k)) add({ k, w, head, road, build, label: raw(rel && !build ? start - head : i, j) });
      i = j - 1;
    }
    if (lead) placeAt(ws.length);
    if (ws.length > from && !kind(ws[from]) && !REL.has(ws[from])) town = townAt(from, ws.length) || town;
    // معلم ورد اسمه كاملاً بلا «جانب» ولا «مقابل»: «مشفى حماة الوطني، قسم الأشعة»
    const bs = ws.map(bare);
    for (let n = Math.min(5, ws.length); n > 1; n--) for (let i = 0; i + n <= ws.length; i++) {
      const k = bs.slice(i, i + n).join(' ');
      if (!known(k) || skip.has(k) || out.some((o) => o.k.includes(k))) continue;
      for (let x = out.length - 1; x >= 0; x--) if (!out[x].road && k.includes(out[x].k.replace('@', ''))) out.splice(x, 1);
      out.push({ k, w: ws.slice(i, i + n), head: 0, label: raw(i, i + n) });
    }
  }
  return out;
}

const LAT = 111320; const LNG = 91050;   // أمتار الدرجة عند خط عرض حماة
const dist = (a, b) => Math.hypot((a[0] - b[0]) * LNG, (a[1] - b[1]) * LAT);
const pos = (it) => [it.x, it.y];
const GAP = 500;   // محلان متتاليان في الشارع نفسه لا يفصلهما أكثر من هذه الأمتار
const RANK = { mark: 0, road: 1, place: 2 };

/** يرتّب نقاط شارع محلاً بعد محل، ويفصل ما تباعد منها: يعيد [[أرقام النقاط بالترتيب], ...] الأكبر أولاً.
 *  الشارع قد ينحني: أقصر شبكة تصل النقاط، وأطول مسار فيها هو امتداد الشارع، وكل نقطة تأخذ موضع أقرب نقطة منه. */
function streetOrder(ps) {
  const n = ps.length; const link = ps.map(() => []);
  const best = Array(n).fill(Infinity); const from = Array(n).fill(-1); const done = Array(n).fill(false);
  best[0] = 0;
  for (let s = 0; s < n; s++) {
    let u = -1;
    for (let i = 0; i < n; i++) if (!done[i] && (u < 0 || best[i] < best[u])) u = i;
    done[u] = true;
    if (from[u] >= 0 && best[u] <= GAP) { link[u].push([from[u], best[u]]); link[from[u]].push([u, best[u]]); }
    for (let i = 0; i < n; i++) if (!done[i]) { const d = dist(ps[u], ps[i]); if (d < best[i]) { best[i] = d; from[i] = u; } }
  }
  const walk = (a) => {
    const d = new Map([[a, 0]]); const back = new Map(); const todo = [a]; let end = a;
    while (todo.length) {
      const u = todo.pop(); if (d.get(u) > d.get(end)) end = u;
      for (const [v, m] of link[u]) if (!d.has(v)) { d.set(v, d.get(u) + m); back.set(v, u); todo.push(v); }
    }
    return { d, back, end };
  };
  const seen = new Set(); const parts = [];
  for (let i = 0; i < n; i++) {
    if (seen.has(i)) continue;
    const a = walk(i); for (const v of a.d.keys()) seen.add(v);
    const b = walk(a.end); const path = [];
    for (let v = b.end; v !== undefined; v = b.back.get(v)) path.push(v);
    const at = (v) => { let m = path[0]; for (const p of path) if (dist(ps[p], ps[v]) < dist(ps[m], ps[v])) m = p; return b.d.get(m); };
    parts.push([...a.d.keys()].map((v) => [at(v), v]).sort((x, y) => x[0] - y[0]).map((x) => x[1]));
  }
  return parts.sort((a, b) => b.length - a.length);
}

/** يبني الروابط لكل البطاقات على دفعات فلا يتجمّد الجوال، ويعيد دالة: البطاقة ← مجموعات جيرانها.
 *  rural: أسماء بلدات الريف (لا يُربط الريف بالمدينة)؛ areas: كل أسماء الأحياء */
export async function buildNeighbors(items, rural = new Set(), areas = []) {
  const each = async (list, fn) => {
    for (let i = 0; i < list.length; i += 600) {
      for (const x of list.slice(i, i + 600)) fn(x);
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  // حيّ هو شارع أو سوق («سوق الطويل») يُعامل شارعاً؛ أما «طريق حلب» و«طريق حمص» فمنطقتان واسعتان
  const roadArea = new Map(areas.filter((a) => ROAD.has(a.split(' ')[0].replace('ة', 'ه'))).map((a) => [a, keyOf(words(a))]));
  const skip = new Set(areas.filter((a) => !roadArea.has(a)).map((a) => keyOf(words(a))));
  const cityAreas = areas.filter((a) => !rural.has(a)).map((a) => [a, ` ${words(a).join(' ')} `]);
  const isR = (it) => (it.a && rural.has(it.a) ? it.a : '');
  const far = (a, b) => a.y && b.y && dist(pos(a), pos(b)) > 4000;

  // أسماء البطاقات ووسومها: المعلم المذكور قد يكون له بطاقة باسمه الجديد أو القديم
  const names = new Map(); const marks = new Set();
  const addName = (s, it, tag) => {
    let w = words(s);
    if (w.length === 2 && w[0] === 'قلعه' && w[1] === 'حماه') { names.set('قلعه', [it]); return; }
    while (w.length > 1 && w[w.length - 1] === 'حماه') w = w.slice(0, -1);
    if (w.length > 1 && REL.has(w[0]) && !BUILD.has(w[0])) w = w.slice(1);
    if (!w.length || w.length > 5 || (w.length === 1 && (w[0].length < 4 || kind(w[0]) || (tag && !PLACES.has(it.c))))) return;
    for (const k of BUILD.has(w[0]) && w.length > 1 ? [keyOf(w), keyOf(w.slice(1))] : [keyOf(w)]) {
      const l = names.get(k);
      if (!l) names.set(k, [it]); else if (!l.includes(it)) l.push(it);
      if (PLACES.has(it.c)) marks.add(k);
    }
  };
  await each(items, (it) => {
    const [n, ...rest] = String(it.n || '').split(/\s*(?:[—|(]| - )\s*/);
    addName(n, it);
    if (PLACES.has(it.c)) for (const r of rest) addName(r.replace(/\)/g, ''), it, true);
    for (const t of it.t || []) if (!FN_TAG.test(t)) addName(t, it, true);
  });

  const keys = new Map(); const count = new Map();
  await each(items, (it) => {
    const own = marks.size && it.d ? (k) => marks.has(k) && names.get(k).some((x) => x !== it) : null;
    const l = own ? addressKeys(it.d, skip, own) : [];
    const ra = roadArea.get(it.a);
    if (ra && !l.some((o) => o.k === ra)) l.push({ k: ra, w: words(it.a), head: 1, road: true, label: it.a });
    if (l.length) keys.set(it, l);
    for (const o of l) count.set(o.k, (count.get(o.k) || 0) + 1);
  });

  const often = (k) => (count.get(k) || 0) > 2;
  const canon = (o) => {
    if (o.place) {   // «ابن رشد»، «صلاح الدين»: شارع ذُكر بلا كلمة «شارع»
      const n = o.k.slice(1); if (DISTRICT.has(n)) return o.k;
      const r = [...ROAD].map((x) => ALIAS[`${x} ${n}`] || `${x} ${n}`).sort((a, b) => (count.get(b) || 0) - (count.get(a) || 0))[0];
      return often(r) && count.get(r) > count.get(o.k) ? r : o.k;
    }
    // «جامع المحبة الشارع الرئيسي» ← «جامع المحبة»: يُقصّ الذيل إن كان الأقصر معروفاً
    if (!o.main && !names.has(o.k) && !often(o.k)) for (let n = o.w.length - 1; n > o.head; n--) {
      const k = keyOf(o.w.slice(0, n));
      if (!EXT.has(o.w[n - 1]) && ((names.has(k) && n > 1) || often(k))) return k;
    }
    return o.k;
  };
  const hint = (it) => (it.a ? [it.a] : cityAreas.filter(([, k]) => ` ${words(it.d).join(' ')} `.includes(k)).map((x) => x[0]));
  /** بطاقة المعلم إن كانت واحدة لا لبس فيها */
  const resolve = (k, it, build) => {
    const r = isR(it);
    // «بناء السلام» لا يعني محلاً اسمه «سلام»: كلمة واحدة بعد «بناء» تطابق بناءً فقط
    const l = (names.get(k) || []).filter((x) => x !== it && isR(x) === r && !far(x, it) && (!build || k.includes(' ') || words(x.n).some((w) => BUILD.has(w))));
    if (!l.length) return null;
    const h = hint(it);
    const same = h.length ? l.filter((x) => h.includes(x.a)) : [];
    if (same.length === 1) return same[0];
    if (l.length !== 1) return null;
    return !h.length || !l[0].a || k === 'قلعه' || (k.includes(' ') && SURE.has(k.split(' ')[0])) ? l[0] : null;
  };

  const groups = new Map(); const mine = new Map(); const pin = new Map(); const marked = new Set();
  const put = (g, it) => {
    if (!g.m.includes(it)) g.m.push(it);
    const l = mine.get(it);
    if (!l) mine.set(it, [g]); else if (!l.includes(g)) l.push(g);
  };
  await each([...keys], ([it, l]) => {
    for (const o of l) {
      const k = canon(o); const place = k[0] === '@'; const road = !place && (!!o.road || !!o.place);
      const mark = road || place ? null : resolve(k, it, o.build);
      const id = mark ? `#${mark.i}` : place ? k : `${isR(it)}|${k}`;
      const cut = o.place ? 0 : o.k.split(' ').length - k.split(' ').length;
      const label = cut > 0 ? o.label.split(' ').slice(0, -cut).join(' ') : o.label;
      let g = groups.get(id);
      if (!g) { g = { mark, road, place, labels: new Map(), m: [] }; groups.set(id, g); }
      if (!road || o.road) g.labels.set(label, (g.labels.get(label) || 0) + 1);
      put(g, it);
      if (!road && !place) marked.add(it);
      if (mark && mark.y && !pin.has(it)) pin.set(it, pos(mark));
    }
  });
  for (const g of groups.values()) {
    if (g.mark) put(g, g.mark);
    g.label = [...g.labels].reduce((a, b) => (b[1] > a[1] ? b : a), ['', 0])[0];   // الصيغة الأكثر وروداً
  }
  // موضع البطاقة: دبوسها، أو دبوس المعلم المذكور في عنوانها. والتقريبي بلا معلم في عنوانه («وسط الشارع») لا يدل على ترتيب
  const spot = (it) => (it.y && (marked.has(it) || !(it.t || []).includes('موقع-تقريبي')) ? pos(it) : pin.get(it) || null);

  /** محلات الشارع: { items: بالترتيب، at: موضع البطاقة بينها أو -1، loose: ما لم يُعرف موضعه } */
  const street = (g, it) => {
    if (!g.parts) { const on = g.m.filter(spot); g.parts = on.length ? streetOrder(on.map(spot)).map((p) => p.map((i) => on[i])) : []; }
    // شارعان متباعدان بالاسم نفسه: ما فيه البطاقة، أو ما فيه أكثر حيّها، أو الأكبر لمن لا حيّ له
    const mates = (p) => p.filter((x) => x.a === it.a).length;
    const part = g.parts.find((p) => p.includes(it)) || (it.a ? g.parts.filter(mates).sort((a, b) => mates(b) - mates(a))[0] : g.parts[0]) || [];
    const ok = new Set([it.a, ...part.map((x) => x.a)]);
    return { items: part.filter((x) => x !== it), at: part.indexOf(it), loose: g.m.filter((x) => x !== it && !spot(x) && (!x.a || !it.a || ok.has(x.a))) };
  };

  /** جيران بطاقة: [{ type: 'mark' | 'road' | 'place' | 'near' | 'area', label, mark, self, items, at, loose, far }] */
  return (it) => {
    const gs = mine.get(it) || [];
    const out = gs.map((g) => {
      if (g.road) return { type: 'road', label: g.label, ...street(g, it) };
      if (g.place) return { type: 'place', label: g.label, items: g.m.filter((x) => x !== it) };
      // معلم بلا بطاقة: لا يُجمع حيّان مختلفان
      const m = g.m.filter((x) => x !== it && x !== g.mark && (g.mark || !x.a || !it.a || x.a === it.a));
      const sc = new Map(m.map((x) => [x, mine.get(x).filter((y) => gs.includes(y)).length * 2 + (x.a && x.a === it.a ? 1 : 0)]));
      m.sort((a, b) => sc.get(b) - sc.get(a));
      return { type: 'mark', label: g.label, mark: g.mark === it ? null : g.mark, self: g.mark === it, items: m };
    }).filter((g) => g.items.length || g.mark || (g.loose && g.loose.length))
      .sort((a, b) => RANK[a.type] - RANK[b.type] || !!b.mark - !!a.mark || a.items.length - b.items.length);
    const p = spot(it);
    if (p) {
      const seen = new Set([it, ...out.flatMap((g) => (g.type === 'mark' ? [g.mark, ...g.items] : g.at >= 0 ? g.items.slice(Math.max(0, g.at - 4), g.at + 4) : []))]);
      const l = items.filter((x) => x.y && !seen.has(x) && Math.abs(x.y - p[1]) < 0.0014 && Math.abs(x.x - p[0]) < 0.0017)
        .map((x) => [dist(pos(x), p), x]).filter((x) => x[0] <= 150).sort((a, b) => a[0] - b[0]).slice(0, 8);
      if (l.length) out.push({ type: 'near', items: l.map((x) => x[1]), far: l.map((x) => x[0]) });
    }
    if (!out.length && it.a) {
      const l = items.filter((x) => x.a === it.a && x !== it).sort((a, b) => (b.c === it.c) - (a.c === it.c) || (b.k || 0) - (a.k || 0));
      if (l.length) out.push({ type: 'area', label: it.a, items: l.slice(0, 8) });
    }
    return out;
  };
}
