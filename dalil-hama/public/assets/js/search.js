// محرك البحث: يعمل بالكامل داخل المتصفح على كل البيانات، فالنتائج فورية مع كل حرف.
import { normalize, normalizeMap, esc, toLatinDigits } from './core.js';

const STOP = new Set(['في', 'من', 'على', 'عن', 'الى', 'قرب', 'جانب', 'مقابل', 'حي', 'و', 'ب', 'مدينه', 'حماه', 'رقم', 'هاتف', 'تلفون']);
const PREFIXES = ['وال', 'بال', 'فال', 'كال', 'لل', 'ال'];
// كلمات تصف مكاناً لا نوع نشاط: «سوق الحدادين» يبحث عن المحلات الواقعة فيه
const PLACE = new Set(['سوق', 'شارع', 'دوار', 'ساحه', 'طريق', 'جسر', 'باب', 'مدخل']);

// كلمات نسب وكنية شائعة جداً («أبو»): لا تكفي وحدها في البحث التقريبي ولا تُحسب كلمة اسمية
const WEAK = new Set(['ابو', 'ابي', 'ابن', 'ام', 'بنت', 'اخو', 'عبد', 'محل', 'متجر']);
// كلمات يتغيّر معناها لو حُذفت تاؤها المربوطة: «جامعة» ليست «جامع» (مسجد)، و«مكتبة» ليست «مكتب»، و«مدرسة» ليست «مدرس» (معلّم)
const KEEP_TA = new Set(['جامعه', 'مكتبه', 'مدرسه']);

// كلمتان بمعنى واحد في أسماء المحلات (بصيغتهما المجذّعة): «تصليح موبايل» يجد «صيانة موبايل» وبالعكس
const ALT = { تصليح: 'صيان', صيان: 'تصليح' };

// وسوم وظيفية للإدارة لا يُبحث فيها: كلمة «موقع» كانت تطابق كل بطاقة موقعها تقريبي
const FN_TAG = /^(?:موقع|لائحة|قائمة|بلا)-|^(?:مثبت|مكرر)$/;

// تصنيف «مساجد ومعاهد شرعية» (40) يُبحث فيه كتصنيفين: «معاهد» لا تعرض الجوامع، و«جامع» لا تعرض المعاهد
const MOSQUES = 40;
const SHARIA = 'sharia';
const MOSQUE_NAME = /^(?:ال)?(?:جامع|مسجد|مقام|مصل[ىي]|زاويه|ضريح)(?: |$)/;   // على الاسم الموحّد (normalize)

/** تجذيع خفيف: إزالة «ال» وأدوات الجر الملتصقة وبعض اللواحق الشائعة */
export function stem(t) {
  if (t.length > 4) {
    for (const p of PREFIXES) {
      if (t.startsWith(p) && t.length - p.length >= 3) { t = t.slice(p.length); break; }
    }
  }
  if (KEEP_TA.has(t)) return t;
  if (t.length > 4 && (t.endsWith('ات') || t.endsWith('ون') || t.endsWith('ين'))) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith('ه')) t = t.slice(0, -1);
  return t;
}

const tokens = (s) => normalize(s).split(' ').filter(Boolean);

// كلمات عامية/مرادفات إضافية ← كلمة موجودة في كلمات التصنيفات المفتاحية
const SYNONYMS = {
  دكتور: 'طبيب', دكتوره: 'طبيب', حكيم: 'طبيب', عياده: 'طبيب', مشفي: 'مشفى', مستشفي: 'مشفى', اسعاف: 'مشفى',
  فرن: 'مخبز', خبز: 'مخبز', كاتو: 'حلويات', بوظه: 'حلويات', قهوه: 'مقهى', كوفي: 'مقهى', كافتيريا: 'مطعم',
  حلاق: 'حلاق', كوافيره: 'كوافير', صالون: 'حلاق', تكسي: 'تكسي', سرفيس: 'نقل', جوال: 'موبايل', خلوي: 'موبايل',
  تلفون: 'موبايل', لابتوب: 'كمبيوتر', محامي: 'محامي', مهندس: 'مهندس', سمان: 'بقاليه', بقال: 'بقاليه', ماركت: 'بقاليه',
  جامع: 'مسجد', مناوبه: 'صيدليه', مناوب: 'صيدليه', صراف: 'صرافه', حواله: 'حوالات', بنزين: 'محروقات', كازيه: 'محروقات', فندق: 'فندق', صيدلاني: 'صيدليه',
  ميكانيكي: 'ميكانيك', تاكسي: 'تكسي', مطعم: 'مطعم', طبيب: 'طبيب', مخبز: 'مخبز', مقهى: 'مقهى', مشفى: 'مشفى', مسجد: 'مسجد', دكاتر: 'طبيب', اطباء: 'طبيب', اركيله: 'مقهى', اراكيل: 'مقهى',
};

/** المرادف للكلمة كما كُتبت أو بعد التجذيع («السمان»، «سمانة»، «الكازية»...) */
function synonym(t) {
  const st = stem(t);
  return SYNONYMS[t] || SYNONYMS[st] || SYNONYMS[st + 'ه'];
}

export class SearchIndex {
  constructor() {
    this.items = [];
    this.cats = new Map();
    this.catTokens = [];
    this.areaNames = [];
    this.rural = new Set();
    this.gen = 0;
  }

  setData(items, cats, areas) {
    this._setup(cats, areas);
    for (const it of items) this.prepare(it);
    this.items = items;
  }

  /** مثل setData لكن على دفعات تتخلّلها فترات راحة للمتصفح، فلا يتجمّد الجوال أثناء فهرسة آلاف الأنشطة.
   *  تبقى القائمة القديمة قيد الاستعمال حتى تكتمل الجديدة؛ وتعيد false إن جاء تحديث أحدث قبل اكتمالها. */
  async setDataChunked(items, cats, areas, chunk = 1000) {
    const gen = ++this.gen;
    this._setup(cats, areas);
    for (let i = 0; i < items.length; i += chunk) {
      for (let j = i; j < Math.min(i + chunk, items.length); j++) this.prepare(items[j]);
      if (i + chunk < items.length) await new Promise((r) => setTimeout(r, 0));
      if (gen !== this.gen) return false;
    }
    this.items = items;
    return true;
  }

  _setup(cats, areas) {
    this.cats = new Map(cats.map((c) => [c.i, c]));
    this.catTokens = cats.flatMap((c) => (c.i === MOSQUES ? [{ ...c, n: 'مساجد' }, { i: SHARIA, n: 'معاهد شرعية', k: '' }] : [c])).map((c) => ({
      id: c.i,
      // «عيادات وأطباء»: تُفهرس «أطباء» أيضاً من دون واو العطف
      stems: [...new Set(tokens(c.n).flatMap((t, j) => (j && t.length > 3 && t[0] === 'و' ? [t, t.slice(1)] : [t])).map(stem))],
      // الكلمات المخفية لا تُدخل نشاطاً في النتائج إلا للمرادفات المعرّفة في SYNONYMS («دكتور» ← طبيب): الشرط الصارم بقرار مجيد 28/11
      kw: [...new Set(tokens(c.k || '').map(stem))],
    }));
    this.areaNames = areas.map((a) => ({ name: a.n, norm: normalize(a.n), stems: tokens(a.n).map(stem) }));
    // بلدات «ريف حماة»: نشاط حيّه بلدة ريفية لا يظهر في قوائم المدينة بل في بوابة الريف
    this.rural = new Set(areas.filter((a) => a.r).map((a) => a.n));
  }

  prepare(it) {
    const cat = this.cats.get(it.c);
    const nm = normalize(it.n);
    it._nn = nm;
    it._r = !!(it.a && this.rural && this.rural.has(it.a));
    it._tok = nm.split(' ').map(stem);
    it._c = it.c === MOSQUES && !MOSQUE_NAME.test(nm) ? SHARIA : it.c;   // تصنيفها في البحث
    // البحث بالاسم وحده (مع اسم التصنيف والوسوم البديلة)؛ لا يُبحث في العنوان ولا النبذة ولا الحي إلا بالقواعد في search()
    it._hay = normalize([it.c !== MOSQUES ? cat?.n : it._c === SHARIA ? 'معاهد شرعية' : 'مساجد', (it.t || []).filter((t) => !FN_TAG.test(t)).join(' ')].filter(Boolean).join(' '));
    it._ext = it._hay.split(' ').map(stem);
    it._adr = normalize([it.a, it.d].filter(Boolean).join(' ')); // للعبارات المكانية فقط («سوق الحدادين»)
    it._dig = (it.p || []).map((p) => p.replace(/\D/g, '')).join(' ');
    it._hasPhone = !!(it.p && it.p.length);
    it._pop = it.k ? Math.min(4, Math.log2(1 + it.k)) : 0;
    if (it.r) it._pop += Math.min(2, Math.log2(1 + it.r) / 2);
  }

  /** بحث المدينة لا يجد شيئاً (رقم أو اسم لنشاط في الريف): نوسّع إلى كل النطاق (widened) بدل «لم نجد» */
  search(query, opts = {}) {
    const r = this.searchIn(query, opts);
    if (opts.scope === 'city' && !r.results.length && (query || '').trim()) {
      const w = this.searchIn(query, { ...opts, scope: 'all' });
      if (w.results.length) return { ...w, widened: true };
    }
    return r;
  }

  /** يعيد { results, cats: [تصنيفات مطابقة], areas: [أحياء مطابقة], fuzzy: bool }
   *  scope: 'all' (الافتراضي) | 'city' (بلا ريف حماة) | 'rural' (ريف حماة وحده). noFuzzy: بلا بحث تقريبي. */
  searchIn(query, { cat = null, area = null, scope = 'all', noFuzzy = false } = {}) {
    // علامات الاتجاه الخفية تأتي مع الأرقام المنسوخة من واتساب فتُفشل البحث بالرقم
    const q = toLatinDigits(query || '').replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').trim();
    let pool = this.items;
    if (scope === 'city') pool = pool.filter((it) => !it._r);
    else if (scope === 'rural') pool = pool.filter((it) => it._r);
    if (cat) pool = pool.filter((it) => it.c === cat);
    if (area) pool = pool.filter((it) => it.a === area);
    if (!q) return { results: pool, cats: [], areas: [], fuzzy: false, terms: [] };

    // البحث برقم الهاتف
    const digits = q.replace(/[\s\-+()]/g, '');
    if (/^\d{3,}$/.test(digits)) {
      let d = digits.replace(/^00963|^963/, '').replace(/^0+/, '').replace(/^33(\d{7})$/, '13$1');
      if (!d) d = digits;
      const results = pool.filter((it) => it._dig.includes(d));
      return { results, cats: [], areas: [], fuzzy: false, terms: [], phone: true };
    }

    const raw = tokens(q).filter((t) => !STOP.has(t));
    const terms = (raw.length ? raw : tokens(q)).slice(0, 6);
    if (!terms.length) return { results: [], cats: [], areas: [], fuzzy: false, terms: [] };   // رموز فقط («؟»، «%»، وجه تعبيري)
    const stems = terms.map((t) => { const syn = synonym(t); return stem(syn ? normalize(syn) : t); });
    const origStems = terms.map(stem);

    // التصنيفات والأحياء المطابقة لكل كلمة
    const catHits = stems.map((s, i) => {
      const set = new Set();
      const variants = new Set([s, origStems[i]]);
      const useKw = !!synonym(terms[i]);
      for (const ct of this.catTokens) {
        const xs = useKw ? [...ct.stems, ...ct.kw] : ct.stems;
        for (const v of variants) {
          if (v.length < 2) continue;
          if (xs.some((x) => x === v || (v.length >= 3 && x.startsWith(v)))) set.add(ct.id);
        }
      }
      return set;
    });
    // كلمات التصنيف المخفية لا تُدخل نشاطاً في النتائج إلا لمرادف (v1.15.24)، لكن تصنيفها يُقترح رابطاً «كل …» فوق النتائج
    // («ميكانيك» → «كل صيانة سيارات»). للكلمة التي لم تطابق اسم تصنيف فقط، ولا أثر لها في الترتيب.
    const kwHits = stems.map((s, i) => {
      const set = new Set();
      if (catHits[i].size || synonym(terms[i])) return set;
      for (const v of new Set([s, origStems[i]])) {
        if (v.length < 3) continue;
        for (const ct of this.catTokens) if (ct.kw.some((x) => x === v || x.startsWith(v))) set.add(ct.id);
      }
      return set;
    });
    const areaHits = origStems.map((s) => new Set(
      this.areaNames.filter((a) => s.length >= 3 && a.stems.some((x) => x.startsWith(s))).map((a) => a.name),
    ));

    const qn = normalize(q);
    // استعلام كله اسم حي («الحاضر»، «حي القصور»): يُعرض نشاط هذا الحي وحده، لا ما ذُكر الحي في اسمه أو عنوانه
    if (areaHits.every((s) => s.size) && catHits.every((s) => !s.size)) {
      const names = [...areaHits[0]].filter((n) => areaHits.every((s) => s.has(n)));
      if (names.length) {
        const results = pool.filter((it) => names.includes(it.a)).sort((a, b) => (b._pop - a._pop) || a.n.localeCompare(b.n, 'ar'));
        if (results.length) return { results, cats: [], areas: names.slice(0, 3), fuzzy: false, terms: origStems };
      }
    }
    // الحي يُستعمل شرطاً مع التصنيف فقط («صيدلية الحاضر»)؛ كلمة اسمية معه («كلية الشريعة») تعني بحثاً بالاسم وحده
    const useArea = areaHits.every((s, i) => s.size || catHits[i].size);
    const placeQuery = qn.includes(' ') && PLACE.has(terms[0]);
    // opt: كلمات اختيارية (كلمة تدل على تصنيف) تُتجاهل إن لم تطابق؛ تُستعمل في المحاولة الثانية فقط
    const run = (opt) => {
      const scored = [];
      for (const it of pool) {
        let total = 0;
        let ok = true;
        let hit = 0;
        // الاسم يبدأ بالعبارة كاملة («جامعة حماة»): مقصود بعينه
        const fullName = it._nn === qn || (qn.includes(' ') && it._nn.startsWith(qn + ' '));
        // «سوق الحدادين»… بالعبارة كاملة في العنوان: بحث عن مكان لا عن تصنيف
        const phrase = placeQuery && it._adr.includes(qn);
        for (let i = 0; i < stems.length; i++) {
          const s = origStems[i];
          let sc = 0;
          for (const tk of it._tok) {
            if (tk === s) { sc = Math.max(sc, 12); break; }
            if ((s.length >= 2 || stems.length === 1) && tk.startsWith(s)) sc = Math.max(sc, 8);
          }
          if (!sc && s.length >= 3 && it._nn.includes(s)) sc = 5;
          if (!sc && ALT[s] && it._tok.some((tk) => tk.startsWith(ALT[s]))) sc = 7;
          if (catHits[i].has(it._c)) sc = sc ? sc + 4 : 8;
          // الكلمة تدل على تصنيف والنشاط من تصنيف آخر: تطابق الاسم عَرَضي («دكتور بطاطا» ليس طبيباً)
          else if (sc && catHits[i].size && !fullName) sc = Math.min(sc, 7);
          if (!sc && useArea && areaHits[i].has(it.a)) sc = 5;
          // كلمة تدل على تصنيف لا تكفيها مطابقة العنوان («مقابل صيدلية...» ليس صيدلية)
          if (!sc && phrase) sc = 3;
          else if (!sc && !catHits[i].size && s.length >= 2 && it._ext.some((x) => x.startsWith(s))) sc = 3;
          if (!sc) { if (opt?.[i]) continue; ok = false; break; }
          total += sc;
          if (!opt?.[i]) hit++;
        }
        if (!ok || (opt && !hit)) continue;
        if (it._tok[0] === origStems[0]) total += 3;
        if (fullName) total += 8;
        if (it._hasPhone) total += 2;
        if (it.f) total += 4;
        if (it.v) total += 3;
        total += it._pop;
        scored.push([total, it]);
      }
      return scored;
    };
    let scored = run(null);
    // لا تطابق كامل: «بقالية أبو عبيدة» والاسم المسجّل «محل أبو عبيدة»؛ نكتفي بكلمات الاسم (كلمة التصنيف اختيارية وتزيد الترتيب)
    // فتظهر الأنشطة التي فيها «أبو عبيدة» وحدها، لا كل ما فيه «أبو» أو من تصنيف البقاليات
    let relaxed = false;
    const opt = catHits.map((c) => c.size > 0);
    if (!scored.length && stems.length > 1 && opt.some(Boolean) && !opt.every(Boolean)) {
      scored = run(opt);
      relaxed = scored.length > 0;
    }

    let fuzzy = relaxed;
    const fuzzyCat = [];
    if (!scored.length && noFuzzy) return { results: [], cats: [], areas: [], fuzzy: false, terms: origStems };
    if (!scored.length) {
      fuzzy = true;
      // فقط لكلمة لم تطابق تصنيفاً ولا حياً («كازو» حي، وليست خطأً في «كاتو»)
      origStems.forEach((s, i) => {
        fuzzyCat.push(s.length >= 4 && !catHits[i].size && !areaHits[i].size
          ? new Set(this.catTokens.filter((ct) => ct.stems.some((x) => x.length >= 4 && near(x, s))).map((ct) => ct.id))
          : new Set());
      });
      // كلمة «اسمية» = لا تدل على تصنيف ولا حيّ («الشفاء» في «صيدلية الشفاء»): إن وُجدت فلا يكفي أن يكون النشاط من التصنيف نفسه
      const nameTerm = origStems.map((s, i) => s.length >= 3 && !WEAK.has(s) && !catHits[i].size && !fuzzyCat[i].size && !areaHits[i].size);
      const needName = nameTerm.some(Boolean);
      for (const it of pool) {
        let total = 0;
        let nameHit = false;
        for (let i = 0; i < origStems.length; i++) {
          const s = origStems[i];
          if (s.length < 3) continue;
          if (catHits[i].has(it._c) || fuzzyCat[i].has(it._c)) total += 8;
          else if (it._tok.some((tk) => tk.startsWith(s))) { total += catHits[i].size || fuzzyCat[i].size ? 3 : 6; if (nameTerm[i]) nameHit = true; }
          else if (useArea && areaHits[i].has(it.a)) total += 4;
          else if (s.length >= 5 ? it._tok.some((tk) => near(tk, s)) : s.length === 4 && it._tok.some((tk) => dotNear(tk, s))) { total += s.length === 4 && it._tok.some((tk) => tk.length === 4 && dotNear(tk, s)) ? 5 : 3; if (nameTerm[i]) nameHit = true; }
          else if (it._ext.some((x) => x.startsWith(s))) total += 1;
        }
        if (total && (!needName || nameHit)) scored.push([total + (it._hasPhone ? 1 : 0) + it._pop, it]);
      }
    }

    scored.sort((a, b) => b[0] - a[0] || a[1].n.localeCompare(b[1].n, 'ar'));
    // التقريبي: يُحذف الذيل الضعيف (أقل من نصف درجة الأول) ويبقى الأقرب فقط
    if (fuzzy && scored.length > 1) { const cut = scored[0][0] * 0.5; scored = scored.filter((x) => x[0] >= cut); }
    if (fuzzy && scored.length > 40) scored.length = 40;
    const cats = [...new Set([...catHits, ...fuzzyCat, ...kwHits].flatMap((s) => [...s]).map((c) => (c === SHARIA ? MOSQUES : c)))].slice(0, 4);
    // الأحياء التي تطابقها كل كلمات البحث («الحاضر»، «حي الحاضر») فقط، لا «سوق» وحدها
    const areas = areaHits.length ? [...areaHits[0]].filter((n) => areaHits.every((s) => s.has(n))).slice(0, 3) : [];
    return { results: scored.map((x) => x[1]), cats, areas, fuzzy, terms: origStems };
  }
}

/** تشابه تقريبي: فرق حرف واحد (حذف/إضافة/استبدال) على بداية الكلمة */
function near(word, q) {
  const w = word.slice(0, q.length + 1);
  if (Math.abs(w.length - q.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < w.length && j < q.length) {
    if (w[i] === q[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (w.length > q.length) i++;
    else if (w.length < q.length) j++;
    else { i++; j++; }
  }
  return edits + (q.length - j) <= 1;
}

/** خطأ النقط في كلمة قصيرة («حامع» ← «جامع»): حرف واحد مختلف من مجموعة الحروف المتشابهة في الرسم وحدها */
const DOTS = ['جحخ', 'بتثني', 'دذ', 'رز', 'سش', 'صض', 'طظ', 'عغ', 'فق'];
function dotNear(word, q) {
  if (word.length < q.length) return false;
  let diff = 0;
  for (let i = 0; i < q.length; i++) {
    if (word[i] === q[i]) continue;
    if (++diff > 1 || !DOTS.some((g) => g.includes(word[i]) && g.includes(q[i]))) return false;
  }
  return diff === 1;
}

/** تمييز الكلمات المطابقة في الاسم */
export function highlight(text, terms) {
  if (!terms || !terms.length) return esc(text);
  const { text: n, map } = normalizeMap(text);
  const ranges = [];
  const words = [];
  let pos = 0;
  for (const w of n.split(' ')) {
    words.push([pos, w]);
    pos += w.length + 1;
  }
  for (const [start, w] of words) {
    for (const t of terms) {
      if (t.length < 2) continue;
      const idx = w.indexOf(t);
      if (idx === -1 || idx > 3) continue;
      ranges.push([start + idx, start + idx + t.length]);
      break;
    }
  }
  if (!ranges.length) return esc(text);
  let out = '';
  let last = 0;
  for (const [a, b] of ranges) {
    const oa = map[a];
    const ob = b < map.length ? map[b] : map[b - 1] + 1;
    if (oa < last) continue;
    out += esc(text.slice(last, oa)) + '<mark>' + esc(text.slice(oa, ob)) + '</mark>';
    last = ob;
  }
  return out + esc(text.slice(last));
}
