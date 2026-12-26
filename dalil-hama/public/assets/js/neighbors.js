// «جيران العنوان»: يربط كل بطاقة بما حولها، من نص العنوان أولاً ثم من الموقع (مجيد 22/12 و23/12: «محل خلف محل»).
// بالترتيب: المعلم المذكور في العنوان ومن يذكره معها، ثم شارعها بمحلاته محلاً بعد محل، ثم المكان المسمّى، ثم الأقرب على الخريطة، ثم الحي.
// ومعها أقرب صيدلية ثابتة الموقع: الصيدليات هي المرجع الأساسي لعناوين المدينة (مجيد 23/12).
// يعمل دون إنترنت ولا يكتب شيئاً في القاعدة. يستورده app.js عند فتح أول بطاقة.
import { normalize } from './core.js';

const set = (s) => new Set(s.split(' '));
const BUILD = set('بناء بنايه مبني مجمع سنتر برج عماره');
const REL = new Set([...BUILD, ...set('جانب بجانب جنب بجنب جوار بجوار مقابل قباله فوق تحت خلف قفا ورا وراء امام قرب بقرب بالقرب ملاصق عند قبل بعد بين داخل ضمن')]);
const TYPE = set('جامع صيدليه مشفي مدرسه ثانويه فندق حديقه مخبز فرن سينما مول بنك مصرف كليه معهد مطعم حلويات كازيه محطه ملعب كراج كراجات دوار موقف مديريه نقابه مستوصف مختبر مخبر روضه مكتبه استديو خان قلعه ملجا جسر ساحه مفرق تقاطع عباره زقاق صاله نادي مسبح حمام كنيسه مقبره مخفر محكمه قصر كافيه مقهي قهوه ملحمه معمل شركه مركز موسسه معرض محمصه سوبرماركت');
const ROAD = set('شارع سوق نزله طلعه كورنيش اوتوستراد دخله');
const STOP = set('طابق الطابق ط ط1 ط2 ط3 محل رقم هاتف حي مع باتجاه باتجاهات جنوب شمال شرق غرب شرقي غربي شمالي جنوبي سابقا ارضي الارضي علي او اول ثاني تاني ثالث تالت اخر نهايه بدايه منتصف مدخل في من الى الي عقار حماه سوريا مباشره عام العام العامه رييسي الرييسي الرييسيه فرعي الفرعي العريض وفوق وجانب ومقابل وتحت متر م');
const EXT = set('ابو ابي ابن بن ام عبد ال الشيخ سيد');   // لا تكفي وحدها فتُضم إليها الكلمة التالية
const PLACES = new Set([1, 4, 5, 9, 24, 30, 35, 38, 39, 40, 41, 46]);   // تصنيفات تصلح بطاقاتها معالم
const NEVER = set('نفس المحل المكان البيت المنزل السوق البناء القريه البلده المدينه العام اله الحي الشارع الطريق الموقع الجسر الدوار');
const SURE = set('جامع مشفي دوار حديقه مدرسه ثانويه فندق كليه صيدليه سينما كراج كراجات نقابه مديريه محكمه خان ملعب كنيسه مخفر');   // معالم يُقبل ذكرها من حيّ مجاور
// كلمات لا تسمّي مكاناً بعينه
const VAGUE = set('حي الحي قريه القريه بلده ناحيه منطقه المنطقه الشارع السوق المدينه البلد البلده وسط مركز فرع وفرع مقر حول متجر الكتروني اونلاين اون لاين online store توصيل خدمه خدمات شراء متنقل موشر كهرباء البسه غسالات جميع كافه المحافظات ريف ريفها وريفها وحولها وضواحيها العنوان العقار عقاريه العقاريه مبني بناء المحل سوري السوريه الجمهوريه امتداد خارج جهه الجهه القسم الحاره حاره الشرقي الغربي الشمالي الجنوبي القبلي الشرقيه الغربيه الشماليه الجنوبيه القبليه شرقيه غربيه شماليه جنوبيه جديد الجديد الجديده القديم القديمه اولي ثانيه ثالث ثالثه رابعه خامسه زاويه مزارع الصناعه صناعيه الصناعيه البلدي');
const SAME = { مسجد: 'جامع', مستشفي: 'مشفي', ستديو: 'استديو', ستوديو: 'استديو', طريق: 'شارع', 30: 'ثلاثين', 40: 'اربعين' };
const ALIAS = { 'شارع علمين': 'طلعه علمين', 'سوق نجارين': 'شارع نجارين', 'سوق ابن رشد': 'شارع ابن رشد' };   // شارع واحد باسمين
const STREET = { مرابط: 'شارع مرابط', دباغه: 'شارع دباغه' };   // حيّان هما في الواقع شارعان (قول مجيد 22/12)
const ADJ = /^(?:تجاري|صناعي|طبي|صحي)$/;   // «مجمع طبي» وصف، و«المجمع الطبي» اسم
const AT = set('مفرق موقف ساحه حديقه تقاطع دوار');
const DISTRICT = set('مخيم مساكن');   // مكان له شارع باسمه: لا يُعدّ من فيه على الشارع
const TITLE = set('د دكتور دكتوره الدكتور الدكتوره عياده');   // «عيادة د. فلان» و«الدكتور فلان» و«د. فلان» شخص واحد
const FN_TAG = /^(?:موقع|لائحة|قائمة|بلا|دبوس)-|^(?:مثبت|مكرر)$/;   // وسوم وظيفية لا أسماء

const memo = new Map();
/** «سيتي سنتر» و«سنتر سيتي» اسم واحد: تُقدَّم كلمة «سنتر» إن لم يتبعها اسم */
const centre = (l, at = (x) => x) => {
  const i = l.findIndex((x) => at(x) === 'سنتر'); const next = i < 0 || i > l.length - 2 ? '' : at(l[i + 1]);
  if (i < 1 || REL.has(at(l[i - 1])) || kind(at(l[i - 1])) || (next && !STOP.has(next) && !REL.has(next) && !kind(next))) return l;
  return [...l.slice(0, i - 1), l[i], l[i - 1], ...l.slice(i + 1)];
};
const token = (r) => {
  let l = memo.get(r);
  if (!l) memo.set(r, l = normalize(r).replace(/عبدال/g, 'عبد ال').split(' ').filter((w) => w && !TITLE.has(w)).map((w) => SAME[w] || (w[0] === 'و' && SAME[w.slice(1)] ? `و${SAME[w.slice(1)]}` : w)));
  return l;
};
const words = (s) => centre(String(s || '').split(/\s+/).flatMap(token));
const bare = (w) => (w.length > 4 && w.startsWith('ال') ? w.slice(2) : w);
const andOf = (w) => (w && w[0] === 'و' && (REL.has(w.slice(1)) || kind(w.slice(1))) ? w.slice(1) : '');   // «وجامع»، «ومقابل»
const keyOf = (ws) => ws.map(bare).join(' ');
const kind = (w) => { const b = bare(w || ''); return ROAD.has(b) ? 'road' : TYPE.has(b) ? 'type' : ''; };
/** مقاطع العنوان؛ ما كان بين قوسين يبدأ بـ¦ */
const segments = (s) => String(s || '').replace(/\(([^)]*)\)?/g, '،¦$1،').replace(/(^|\s)د\s*\./g, '$1').split(/[-–—،,؛;/\\|+\n.:_]+/);

/** معالم العنوان وشوارعه وأماكنه: [{ k: المفتاح, w: الكلمات, head: كلمات النوع, road, place, build, main, label }].
 *  skip: مفاتيح أسماء الأحياء؛ known: هل المفتاح اسم معلم له بطاقة؟ named: هل هو اسم أي بطاقة؟ */
function addressKeys(address, skip, known, named, area = '') {
  const out = [];
  const add = (o) => { if (!out.some((x) => x.k === o.k)) out.push(o); };
  let town = area;   // الحي، ثم آخر مكان ذُكر قبل «الشارع العام»
  for (const sg of segments(address)) {
    const par = sg[0] === '¦'; let ps = [];
    for (const r of (par ? sg.slice(1) : sg).split(/\s+/)) { const l = token(r); for (const n of l) ps.push({ n, r: l.length > 1 ? n : r }); }
    ps = centre(ps, (x) => x.n);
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
      if (ws[i] === 'جنوب' && skip.has(keyOf(ws.slice(i, i + 2)))) { i++; continue; }   // «جنوب الملعب ساحة كشباش»: «الملعب» من اسم الحي
      let t = andOf(ws[i]) || ws[i];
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
      // «دوار المحطة وصيدلية الكيال» معلمان، و«مطعم وملحمة الحاج» اسم واحد إن كانت له بطاقة
      const pair = () => w.length === head && [2, 3].some((n) => named(keyOf([...w, ...ws.slice(j, j + n)])));
      while (j < ws.length && w.length - head < 3 && !STOP.has(ws[j]) && !REL.has(ws[j]) && !ROAD.has(ws[j]) && (!andOf(ws[j]) || pair()) && !(w.length > head && kind(ws[j]))) w.push(ws[j++]);
      while (w.length > head && EXT.has(w[w.length - 1])) { w.pop(); j--; }
      const core = w.slice(head);
      if (!core.length && t === 'القلعه') { add({ k: 'قلعه', w, head: 0, label: 'القلعة' }); continue; }
      if (!core.length || (core.length === 1 && (NEVER.has(core[0]) || (kind(core[0]) && !(head && known(keyOf(w)))) || (core[0].length < 3 && !(road && /^\d+$/.test(core[0])))))) continue;
      if (!head && !named(keyOf(w)) && (core.every((x) => /^\d+$/.test(x)) || (t === 'بعد' && /^\d/.test(core[0])))) continue;   // «على بعد 200 م» مسافة لا معلم
      const k = ALIAS[keyOf(w)] || keyOf(w);
      if (!skip.has(k)) add({ k, w, head, road, build, label: raw(rel && !build ? start - head : i, j) });
      i = j - 1;
    }
    if (lead) placeAt(ws.length);
    if (ws.length > from && !kind(ws[from]) && !REL.has(ws[from])) town = townAt(from, ws.length) || town;
    // معلم ورد اسمه كاملاً بلا «جانب» ولا «مقابل»: «مشفى حماة الوطني، قسم الأشعة»
    const bs = ws.map(bare);
    for (let n = Math.min(5, ws.length); n > 1; n--) for (let i = 0; i + n <= ws.length; i++) {
      const and = i > 0 && /^و..../.test(ws[i]) && !known(bs.slice(i, i + n).join(' ')) ? 1 : 0;   // «… وبيت الكهرباء»
      const w = [ws[i].slice(and), ...ws.slice(i + 1, i + n)]; const k = keyOf(w);
      if (!known(k) || skip.has(k) || out.some((o) => o.k.includes(k))) continue;
      for (let x = out.length - 1; x >= 0; x--) if (!out[x].road && k.includes(out[x].k.replace('@', ''))) out.splice(x, 1);
      out.push({ k, w, head: 0, label: raw(i, i + n).slice(and) });
    }
  }
  return out;
}

const LAT = 111320; const LNG = 91050;   // أمتار الدرجة عند خط عرض حماة
const dist = (a, b) => Math.hypot((a[0] - b[0]) * LNG, (a[1] - b[1]) * LAT);
const pos = (it) => [it.x, it.y];
const FAR = 600;   // أبعد صيدلية تصلح مرجعاً للعنوان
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

  // أسماء البطاقات ووسومها: المعلم المذكور قد يكون له بطاقة باسمه الجديد أو القديم
  const names = new Map(); const marks = new Set(); const short = new Map(); const called = new Map();
  // «معهد المراقبين الفنيين» ← «معهد المراقبين الفنيين بحماة»، و«جامع سعيد الجابي» ← «جامع الشيخ سعيد الجابي»
  const plain = (k) => k.replace(/ (?:شيخ|صحابي|حاج|شهيد)(?= )/g, '');
  const addShort = (w, it) => {
    const l = plain(keyOf(w)).split(' '); const type = kind(w[0]) === 'type';
    if (!type && l.length < 4) return;   // العنوان يأخذ من الاسم ثلاث كلمات بعد نوعه
    for (let n = type ? 2 : 3; n <= Math.min(l.length, type ? 4 : 3); n++) {
      if (EXT.has(l[n - 1]) || (n === 2 && ADJ.test(l[1]))) continue;
      const k = l.slice(0, n).join(' '); const o = short.get(k);
      if (!o) short.set(k, [it]); else if (!o.includes(it)) o.push(it);
    }
  };
  const addName = (s, it, tag) => {
    let w = words(s);
    if (w.length === 2 && w[0] === 'قلعه' && w[1] === 'حماه') { names.set('قلعه', [it]); return; }
    while (w.length > 1 && w[w.length - 1] === 'حماه') w = w.slice(0, -1);
    if (w.length > 1 && REL.has(w[0]) && !BUILD.has(w[0])) w = w.slice(1);
    if (!tag) { addShort(w, it); called.set(it, [...(called.get(it) || []), keyOf(w)]); }
    if (skip.has(keyOf(w[0] === 'حي' ? w.slice(1) : w)) || (tag && w.length === 2 && ADJ.test(w[1]))) return;   // «حي الكرامة» و«مجمع طبي» ليسا معلمين
    if (!w.length || w.length > 5 || (w.length === 1 && ((w[0].length < 4 && !/^[a-z]{3}$/.test(w[0])) || kind(w[0]) || (tag && !PLACES.has(it.c))))) return;
    const b = w.findIndex((x) => !BUILD.has(x));
    for (const k of b > 0 ? [keyOf(w), keyOf(w.slice(b))] : [keyOf(w)]) {
      const l = names.get(k);
      if (!l) names.set(k, [it]); else if (!l.includes(it)) l.push(it);
      if (PLACES.has(it.c)) marks.add(k);
    }
  };
  await each(items, (it) => {
    const [n, ...rest] = String(it.n || '').split(/\s*(?:[—|(]| - )\s*/);
    addName(n, it);
    if (PLACES.has(it.c)) for (const r of rest) if (!/^فرع /.test(r)) {   // «حلويات القحف — فرع القصور»
      addName(r.replace(/\)/g, ''), it);
      if (it.c === 4) addName(`صيدلية ${r.replace(/\)/g, '')}`, it, true);   // «صيدلية الحديثة (نور الريس)» تُكتب أيضاً «صيدلية نور الريس»
    }
    for (const t of it.t || []) if (!FN_TAG.test(t)) addName(t, it, true);
  });

  const keys = new Map(); const count = new Map();
  await each(items, (it) => {
    const own = marks.size && it.d ? (k) => marks.has(k) && names.get(k).some((x) => x !== it) : null;
    const l = own ? addressKeys(it.d, skip, own, (k) => names.has(k) || short.has(k), it.a || '') : [];
    const st = STREET[keyOf(words(it.a))];   // «المرابط» و«الدباغة» شارعان: من حيّه أحدهما فهو عليه
    if (st && !l.some((o) => o.k === st)) l.push({ k: st, w: ['شارع', keyOf(words(it.a))], head: 1, road: true, label: `شارع ${it.a}` });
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
    // «مفرق جامع الشهداء» و«موقف ملجأ الأيتام» ← المعلم نفسه إن لم يُعرفا بذاتهما
    if (AT.has(o.w[0]) && kind(o.w[1]) === 'type' && o.w.length > 2 && !names.has(o.k) && !often(o.k)) return keyOf(o.w.slice(1));
    // «جامع المحبة الشارع الرئيسي» ← «جامع المحبة»: يُقصّ الذيل إن كان الأقصر معروفاً
    if (!o.main && !names.has(o.k) && !often(o.k)) for (let n = o.w.length - 1; n > o.head; n--) {
      const k = keyOf(o.w.slice(0, n));
      if (!EXT.has(o.w[n - 1]) && ((names.has(k) && n > 1) || often(k))) { o.cut = !/^(?:و|لل|ب?\d|ب$)/.test(o.w[n]); return k; }
    }
    return o.k;
  };
  const hint = (it) => {
    if (it.a) return [it.a];
    const t = ` ${words(it.d).join(' ')} `; return cityAreas.filter(([, k]) => t.includes(k)).map((x) => x[0]);
  };
  // وسط كل حيّ: معلم في حيّ آخر يُقبل إن كان مجاوراً، فـ«دوار الصحة» في الكرامة غير الذي في جنوب الملعب
  const mid = new Map();
  await each(items, (it) => { if (it.y && it.a) { const m = mid.get(it.a) || [0, 0, 0]; m[0] += it.x; m[1] += it.y; m[2]++; mid.set(it.a, m); } });
  const about = (it) => { const m = mid.get(it.a); return it.y ? pos(it) : m ? [m[0] / m[2], m[1] / m[2]] : null; };
  /** أقرب من a متراً بدبوسيهما، أو من b متراً بوسط الحيّ لمن لا دبوس له؛ وما لا يُعرف مكانه يُقبل */
  const within = (x, y, a, b) => { const p = about(x); const q = about(y); return !p || !q || dist(p, q) < (x.y && y.y ? a : b); };

  /** محلات بالاسم نفسه (فروع أو أقرباء): الأقرب إلى البطاقة إن كان قريباً ولا يلتبس بغيره */
  const nearest = (l, it) => {
    if (!it.y || l.some((x) => !x.y && x.a === it.a)) return null;
    const s = l.filter((x) => x.y).map((x) => [dist(pos(x), pos(it)), x]).sort((a, b) => a[0] - b[0]);
    return s.length && s[0][0] < 200 && (s.length < 2 || s[1][0] > s[0][0] * 2 + 50) ? s[0][1] : null;
  };
  /** واحدة من بطاقات تحمل الاسم نفسه: وحيدة، أو هو اسمها لا وسمها، أو كلها في مكان واحد (مدرستان في مبنى) */
  const one = (l, k) => {
    if (l.length < 2) return l[0] || null;
    const own = l.filter((x) => (called.get(x) || []).some((n) => n === k || n.replace(/^(?:(?:بناء|مجمع|سنتر|برج) )+|^\S+ /, '') === k));
    if (own.length === 1) return own[0];
    const c = own.length ? own : l;
    return c.every((x) => x.y && PLACES.has(x.c) && dist(pos(x), pos(c[0])) < 150) ? c[0] : null;
  };
  /** بطاقة المعلم إن كانت واحدة لا لبس فيها */
  const resolve = (k, it, { build, cut }) => {
    const r = isR(it); const h = hint(it); const ws = k.split(' '); const many = ws.length > 1;
    const by = (x) => x.y && it.y && within(x, it, many ? 500 : 250, 0);   // «البريد» في البارودية غير الذي في ساحة العاصي
    const fit = (x) => x !== it && isR(x) === r && (r || h.includes(x.a) || within(x, it, 1000, 1500));
    // «بناء السلام» لا يعني محلاً اسمه «سلام»: كلمة واحدة بعد «بناء» تطابق بناءً فقط
    const l = (names.get(k) || []).filter((x) => fit(x) && (!build || many || words(x.n).some((w) => BUILD.has(w))));
    if (l.length > 1) { const n = nearest(l, it); if (n) return n; }
    if (l.length) {
      const same = l.filter((x) => h.includes(x.a));
      if (same.length) return one(same, k);
      if (cut) return one(l.filter(by), k);
      // «بناء الأمير» في المغيلة غير «مجمع الأمير» في ساحة العاصي: كلمة واحدة بعد «بناء» في حيّ آخر تحتاج موقعاً قريباً
      const weak = build && h.length && ws.filter((w) => !BUILD.has(w)).length < 2;
      return one(l.filter((x) => by(x) || k === 'قلعه' || (many && SURE.has(ws[0])) || (!(weak && x.a) && (many || !h.length || !x.a) && within(x, it, 500, 800))), k);
    }
    // اسم مختصر: في الحي نفسه، وإلا فباسمين مميّزين أو بموقع قريب
    const s = (short.get(plain(k)) || []).filter(fit); const here = s.filter((x) => h.includes(x.a));
    const sure = SURE.has(ws[0]) && ws.filter((w) => !EXT.has(w)).length > 2;
    return (s.length > 1 && nearest(s, it)) || one(here.length ? here : s.filter((x) => sure || by(x)), k);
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
      const mark = road || place ? null : resolve(k, it, o);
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

  // الصيدليات المرجعية: وردت في لوائح النقابة ودبوسها هو موقعها
  const anchors = items.filter((x) => x.y && (x.t || []).includes('موقع-ارتكاز'));
  const pharmacy = (it, p, mid) => {
    let m = FAR; let a = null;
    for (const x of anchors) { const d = x === it ? FAR : dist(pos(x), p); if (d < m) { m = d; a = x; } }
    return a && { type: 'pharm', items: [a], far: [m], about: !it.y || (it.t || []).includes('موقع-تقريبي'), mid };
  };

  /** جيران بطاقة: [{ type: 'mark' | 'road' | 'place' | 'near' | 'area' | 'pharm', label, mark, self, items, at, loose, far, about, mid }]
   *  وأقرب صيدلية (pharm) في الآخر، إلا إن كان العنوان يذكر صيدلية لها بطاقة؛ about: مسافتها تقريبية، mid: موقع البطاقة تقريبي في وسط شارعها فلا تُذكر المسافة */
  const around = (it) => {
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
    const c = p || (it.y ? pos(it) : null);   // موقع تقريبي في وسط الشارع
    const ph = c && !isR(it) && !out.some((g) => g.mark && g.mark.c === 4) ? pharmacy(it, c, !p) : null;
    if (p) {
      const seen = new Set([it, ph && ph.items[0], ...out.flatMap((g) => (g.type === 'mark' ? [g.mark, ...g.items] : g.at >= 0 ? g.items.slice(Math.max(0, g.at - 4), g.at + 4) : []))]);
      const l = items.filter((x) => x.y && !seen.has(x) && Math.abs(x.y - p[1]) < 0.0014 && Math.abs(x.x - p[0]) < 0.0017)
        .map((x) => [dist(pos(x), p), x]).filter((x) => x[0] <= 150).sort((a, b) => a[0] - b[0]).slice(0, 8);
      if (l.length) out.push({ type: 'near', items: l.map((x) => x[1]), far: l.map((x) => x[0]) });
    }
    if (!out.length && it.a) {
      const l = items.filter((x) => x.a === it.a && x !== it).sort((a, b) => (b.c === it.c) - (a.c === it.c) || (b.k || 0) - (a.k || 0));
      if (l.length) out.push({ type: 'area', label: it.a, items: l.slice(0, 8) });
    }
    if (ph) out.push(ph);
    return out;
  };
  /** يقرأ عنوان بطاقة ليست في القائمة (إعلان قبل حفظه، من الإدارة): [{ label, type: 'mark' | 'road' | 'place', mark: بطاقة المعلم أو null، mates: بطاقات الشارع نفسه }] */
  around.link = (it) => addressKeys(it.d, skip, (k) => marks.has(k), (k) => names.has(k) || short.has(k), it.a || '').map((o) => {
    const k = canon(o); const place = k[0] === '@'; const road = !place && (!!o.road || !!o.place);
    const g = road ? groups.get(`${isR(it)}|${k}`) : null;
    return { label: o.label, type: place ? 'place' : road ? 'road' : 'mark', mark: road || place ? null : resolve(k, it, o), mates: g ? g.m : [] };
  });
  return around;
}
