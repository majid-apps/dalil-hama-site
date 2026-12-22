// «جيران العنوان» (v1.27.13، طلب مجيد 22/12): ربط البطاقات ببعضها من نص العنوان وحده، لا من الدبابيس،
// فليست كل المواقع دقيقة. بطاقتان تذكران المعلم نفسه (جانب/مقابل/بناء…) أو الشارع نفسه جارتان بالعنوان.
import { normalize } from './core.js';

const set = (s) => new Set(s.split(' '));
const REL = set('جانب بجانب جنب بجنب جوار بجوار مقابل فوق تحت خلف امام قرب ملاصق بناء بنايه مبني مجمع سنتر برج');
const TYPE = set('جامع صيدليه مشفي مدرسه ثانويه فندق حديقه مخبز فرن سينما مول بنك مصرف كليه معهد مطعم حلويات كازيه محطه ملعب كراج دوار موقف مديريه نقابه مستوصف مختبر روضه مكتبه استديو خان قلعه ملجا');
const ROAD = set('شارع سوق نزله طلعه');
const STOP = set('طابق الطابق ط ط1 ط2 ط3 محل رقم هاتف مفرق حي بين مع باتجاه باتجاهات جنوب شمال شرق غرب شرقي غربي سابقا ارضي الارضي دخله علي او اول اخر نهايه بدايه منتصف قبل بعد عند في من الى الي عقار عماره حماه سوريا ضمن داخل مباشره عام العام الرييسي الفرعي العريض رييسي فرعي وفوق وجانب ومقابل وتحت');
const EXT = set('ابو ابي ابن بن ام عبد ال الشيخ سيد');        // لا تكفي وحدها فتُضم إليها الكلمة التالية
const PLACES = new Set([1, 4, 5, 9, 24, 30, 35, 38, 39, 40, 41, 46]);   // أنواع يُعتمد وسمها المفرد اسماً لمعلم
const NEVER = set('نفس المحل المكان البيت المنزل السوق البناء القريه البلده المدينه العام اله');

const words = (s) => normalize(s).replace(/ئ/g, 'ي').replace(/ؤ/g, 'و').replace(/عبدال/g, 'عبد ال').split(/\s+/).filter(Boolean)
  .map((w) => (w === 'مسجد' ? 'جامع' : w === 'مستشفي' ? 'مشفي' : w === 'الصيدليه' ? 'صيدليه' : w));
/** كلمات المقطع مع أصلها كما كُتبت (للعرض) */
const pairs = (seg) => seg.split(/\s+/).flatMap((r) => words(r.replace(/عبدال/g, 'عبد ال')).map((n, i, l) => ({ n, r: l.length > 1 ? n : r })));
const SURE = set('جامع مشفي دوار حديقه مدرسه ثانويه فندق كليه صيدليه');   // معالم يُقبل ذكرها من حيّ مجاور
const bare = (w) => (w.length > 4 && w.startsWith('ال') ? w.slice(2) : w);
const keyOf = (ws) => ws.map(bare).join(' ');

/** معالم العنوان وشوارعه: [{ k: المفتاح, w: الكلمات كما كُتبت, road }] */
export function addressKeys(address) {
  const out = [];
  for (const seg of String(address || '').split(/[-–—،,;/\\()|\n.:_]+/)) {
    const ps = pairs(seg); const ws = ps.map((x) => x.n);
    for (let i = 0; i < ws.length; i++) {
      let t = ws[i];
      if (t.startsWith('و') && REL.has(t.slice(1))) t = t.slice(1);
      const road = ROAD.has(t), type = TYPE.has(t);
      if (!road && !type && !REL.has(t)) continue;
      let j = i + 1; const from = type || road || /^(بناء|بنايه|مجمع|سنتر|برج)$/.test(t) ? i : i + 1;
      const w = type || road ? [t] : [];
      if (!type && !road && TYPE.has(ws[j])) w.push(ws[j++]);
      const head = w.length;
      while (j < ws.length && w.length - head < 3 && !STOP.has(ws[j]) && !REL.has(ws[j]) && !ROAD.has(ws[j]) && !(TYPE.has(ws[j]) && w.length > head)) w.push(ws[j++]);
      while (w.length > head && EXT.has(w[w.length - 1])) w.pop();
      const core = w.slice(head);
      if (!core.length || (core.length === 1 && (core[0].length < 3 || NEVER.has(core[0]) || TYPE.has(bare(core[0]))))) continue;
      const k = keyOf(w);
      if (!out.some((o) => o.k === k)) out.push({ k, w, head, road, raw: ps.slice(from, from + (from === i && !type && !road ? 1 : 0) + w.length).map((x) => x.r), pre: from === i && !type && !road ? 1 : 0 });
      i = j - 1;
    }
  }
  return out;
}

/** يبني الروابط لكل البطاقات. rural: أسماء بلدات الريف (لا يُربط الريف بالمدينة) */
export function buildNeighbors(items, rural = new Set(), areas = []) {
  const AR = areas.filter((a) => !rural.has(a)).map((a) => [a, ` ${words(a).join(' ')} `]);
  const hint = (it) => (it.a ? [it.a] : AR.filter(([, k]) => ` ${words(it.d).join(' ')} `.includes(k)).map((x) => x[0]));
  const km4 = (a, b) => a.y && b.y && (Math.abs(a.y - b.y) > 0.036 || Math.abs(a.x - b.x) > 0.044);
  const isR = (it) => (it.a && rural.has(it.a) ? it.a : '');
  // أسماء البطاقات ووسومها: المعلم المذكور قد يكون له بطاقة باسمه الجديد أو القديم
  const names = new Map();
  const addName = (s, it, tag) => {
    let w = words(s);
    while (w.length > 1 && w[w.length - 1] === 'حماه') w = w.slice(0, -1);
    if (w.length > 1 && REL.has(w[0])) w = w.slice(1);
    if (!w.length || w.length > 5 || (w.length === 1 && (w[0].length < 4 || TYPE.has(bare(w[0])) || (tag && !PLACES.has(it.c))))) return;
    const k = keyOf(w); const l = names.get(k);
    if (!l) names.set(k, [it]); else if (!l.includes(it)) l.push(it);
  };
  for (const it of items) {
    const [n, ...rest] = String(it.n || '').split(/\s*(?:[—|(]| - )\s*/);
    addName(n, it);
    if (PLACES.has(it.c)) { for (const r of rest) addName(r.replace(/\)/g, ''), it, true); }
    for (const t of it.t || []) addName(t, it, true);
  }
  const ks = new Map(); const count = new Map();
  for (const it of items) {
    if (!it.d) continue;
    const l = addressKeys(it.d);
    if (l.length) ks.set(it, l);
    for (const o of l) count.set(o.k, (count.get(o.k) || 0) + 1);
  }
  // «جامع المحبة الشارع الرئيسي» ← «جامع المحبة»: يُقصّ الذيل إن كان الأقصر معروفاً
  const canon = (o) => {
    if (names.has(o.k) || (count.get(o.k) || 0) > 2) return o.k;
    for (let n = o.w.length - 1; n > o.head; n--) {
      const k = keyOf(o.w.slice(0, n));
      if (EXT.has(o.w[n - 1])) continue;
      if ((names.has(k) && n - o.head + o.head > 1) || (count.get(k) || 0) > 2) return k;
    }
    return o.k;
  };
  const resolve = (k, it) => {
    const r = isR(it);
    const l = (names.get(k) || []).filter((x) => x !== it && isR(x) === r && !km4(x, it));
    if (!l.length) return null;
    const h = hint(it);
    const same = h.length ? l.filter((x) => h.includes(x.a)) : [];
    if (same.length === 1) return same[0];
    if (l.length !== 1) return null;
    return !h.length || !l[0].a || (k.includes(' ') && SURE.has(k.split(' ')[0])) ? l[0] : null;
  };
  const groups = new Map(); const mine = new Map();
  const put = (g, it) => {
    if (!g.m.includes(it)) g.m.push(it);
    const l = mine.get(it.i);
    if (!l) mine.set(it.i, [g]); else if (!l.includes(g)) l.push(g);
  };
  const raw = [];
  for (const [it, l] of ks) for (const o of l) {
    const k = canon(o); const mark = o.road ? null : resolve(k, it);
    const id = mark ? `#${mark.i}` : `${isR(it)}|${k}`;
    let g = groups.get(id);
    if (!g) { g = { k, mark, road: o.road, label: mark ? '' : o.raw.slice(0, k.split(' ').length + o.pre).join(' '), m: [] }; groups.set(id, g); }
    raw.push([g, it]);
  }
  for (const [g, it] of raw) put(g, it);
  for (const g of groups.values()) if (g.mark) put(g, g.mark);

  /** جيران بطاقة: [{ label, road, mark, items }] المعالم أولاً ثم الشوارع */
  return (it) => (mine.get(it.i) || [])
    .map((g) => {
      const weak = !g.mark && !g.road;   // معلم بلا بطاقة: لا يُجمع حيّان مختلفان
      let m = g.m.filter((x) => x !== it && x !== g.mark && (!weak || !x.a || !it.a || x.a === it.a));
      const sh = (x) => (mine.get(x.i) || []).filter((y) => mine.get(it.i).includes(y)).length * 2 + (x.a && x.a === it.a ? 1 : 0);
      const sc = new Map(m.map((x) => [x, sh(x)]));
      m = m.sort((a, b) => sc.get(b) - sc.get(a));
      return { label: g.label, road: !!g.road, mark: g.mark === it ? null : g.mark, self: g.mark === it, items: m };
    })
    .filter((g) => g.items.length || g.mark)
    .sort((a, b) => a.road - b.road || !!b.mark - !!a.mark || a.items.length - b.items.length);
}
