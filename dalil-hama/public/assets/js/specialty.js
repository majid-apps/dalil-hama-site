// اختصاصات الأطباء: تُستخرج في المتصفح من اسم البطاقة ووسومها («د. فلان — قلبية»)، فلا عمود لها في القاعدة وتعمل دون إنترنت.
// اختصاص جديد = سطر في SPECS. أي تغيير هنا يرفع ?v= في app.js وsw.js.
import { normalize } from './core.js';

export const DOCTOR_CAT = 2;
export const DENTIST_CAT = 3;
const DOCTOR_CATS = new Set([2, 102]);
// التطبيع يحوّل «ئ» إلى «ي»، فتُكتب كلمات الجدول بصورتها المعتادة وتُطبَّع هنا وفي الأنماط
const words = (s) => new Set(normalize(s).split(' ').filter(Boolean));
const FN_TAG = /^(?:موقع|لائحة|قائمة|بلا)-|^(?:مثبت|مكرر)$/;

// k: المفتاح في الرابط، n: الاسم، re: ما يدل عليه في البطاقة (نص مطبّع: بلا همزات، والتاء المربوطة هاء)
// q: كلمات بحث صريحة تُظهر أطباء الاختصاص أول النتائج. w: كلمات لها معنى آخر أيضاً («أطفال» ألبسة، «داخلية» ألبسة):
// وحدها تعطي رابطاً مقترحاً فقط، ومع «طبيب/دكتور/أمراض/جراحة» تعمل كالصريحة.
export const SPECS = [
  { k: 'endo', ic: '🩸', n: 'غدد وسكري', re: /(?:^| )و?(?:ال|لل)?(?:غدد|غديه|سكري|وسكري|سكريه)(?: |$)/, q: 'غدد غده غديه صم صماء سكري السكر سكر درقيه', weak: 'سكر غده' },
  { k: 'heart', ic: '❤️', n: 'قلبية', re: /(?:^| )و?(?:ال|لل)?(?:قلبيه|قلب)(?: |$)/, q: 'قلبيه قلب قثطره شرايين اوعيه', weak: 'قلب شرايين اوعيه' },
  { k: 'gastro', ic: '🫃', n: 'هضمية', re: /(?:^| )و?(?:ال|لل)?(?:هضميه|هضمي)(?: |$)/, q: 'هضميه هضمي هضم معده قولون تنظير كبد', weak: 'كبد معده تنظير' },
  { k: 'skin', ic: '🧴', n: 'جلدية', re: /(?:^| )(?:ال|لل)?(?:جلديه|جلد)(?: |$)/, q: 'جلديه جلد', weak: 'جلد' },
  { k: 'kids', ic: '👶', n: 'أطفال', re: /(?:^| )(?:ال|لل)?اطفال(?: |$)/, q: 'اطفال طفل', weak: 'اطفال طفل' },
  { k: 'women', ic: '🤰', n: 'نسائية وتوليد', re: /(?:^| )و?(?:ال|لل)?(?:نساييه|توليد|وتوليد)(?: |$)/, q: 'نسائيه توليد وتوليد نسائي ولاده', weak: 'نسائيه نسائي ولاده' },
  { k: 'internal', ic: '🩺', n: 'داخلية', re: /(?:^| )(?:ال)?داخليه(?: |$)/, q: 'داخليه', weak: 'داخليه' },
  { k: 'bone', ic: '🦴', n: 'عظمية', re: /(?:^| )و?(?:ال|لل)?(?:عظميه|عظام)(?: |$)/, q: 'عظميه عظام عظم مفاصل', weak: 'عظم' },
  { k: 'ent', ic: '👂', n: 'أذن أنف حنجرة', re: /(?:^| )و?(?:ال|لل)?(?:حنجره|اذنيه|ent)(?: |$)/, q: 'اذن انف حنجره اذنيه وانف واذن وحنجره', weak: 'اذن انف' },
  { k: 'eye', ic: '👁️', n: 'عينية', re: /(?:^| )و?(?:ال|لل)?(?:عينيه|عيون)(?: |$)|تصحيح البصر/, q: 'عينيه عيون عين', weak: 'عيون عين' },
  { k: 'neuro', ic: '🧠', n: 'عصبية', re: /(?:^| )و?(?:ال|لل)?(?:عصبيه|اعصاب|دماغ)(?: |$)/, q: 'عصبيه اعصاب', weak: 'اعصاب' },
  { k: 'uro', ic: '💧', n: 'بولية وكلى', re: /(?:^| )و?(?:ال|لل)?(?:بوليه|كليه|كلي|مسالك)(?: |$)/, q: 'بوليه تناسليه وتناسليه مسالك كلي كلاوي بروستات', weak: 'كلي' },
  { k: 'chest', ic: '🫁', n: 'صدرية', re: /(?:^| )و?(?:ال|لل)?(?:صدريه|تنفسيه)(?: |$)/, q: 'صدريه تنفسيه ربو صدر', weak: 'صدر' },
  { k: 'surgery', ic: '🏥', n: 'جراحة عامة', re: /جراحه (?:ال)?عامه|(?:ال)?جراحه (?:ال)?عامه/, q: 'جراحه جراح', weak: '' },
  { k: 'vascular', ic: '🩹', n: 'أوعية دموية', re: /(?:^| )(?:ال|و)?(?:اوعيه|والاوعيه|واوعيه)(?: |$)/, q: 'اوعيه وعائيه دوالي', weak: '' },
  { k: 'plastic', ic: '✨', n: 'تجميل', re: /(?:^| )(?:ال|و|لل|ل)?(?:تجميليه|تجميلي|تجميل|والتجميل)(?: |$)/, q: 'تجميل تجميليه تجميلي', weak: 'تجميل' },
  { k: 'onco', ic: '🎗️', n: 'دم وأورام', re: /(?:^| )و?(?:ال)?اورام(?: |$)/, q: 'اورام واورام سرطان دم', weak: 'دم' },
  { k: 'rheum', ic: '🤲', n: 'روماتيزم ومفاصل', re: /روماتيزم|رثويه/, q: 'روماتيزم رثويه', weak: '' },
  { k: 'psych', ic: '💬', n: 'نفسية', re: /(?:^| )و?(?:ال|لل)?(?:نفسي|نفسيه)(?: |$)/, q: 'نفسيه نفسي', weak: '' },
  { k: 'physio', ic: '🏃', n: 'علاج فيزيائي', re: /فيزيايي|physio/, q: 'فيزيائي فيزيائيه', weak: '' },
  { k: 'general', ic: '👨‍⚕️', n: 'طب عام', re: /طب عام|طواري|طب (?:ال)?اسره|صحه عامه/, q: '', weak: '' },
].map((s) => ({ ...s, q: words(s.q), weak: words(s.weak) }));

const BY_KEY = new Map(SPECS.map((s) => [s.k, s]));
export const specOf = (k) => BY_KEY.get(k) || null;

// NFC: بعض الأسماء المنسوخة كُتبت همزتها حرفاً مستقلاً («أ» = ا + ٔ) فكان التطبيع يقطع الكلمة
const memo = new WeakMap();
/** مفاتيح اختصاصات البطاقة (قد يكون للطبيب أكثر من واحد)، وفارغة لغير الأطباء */
export function specsOf(it) {
  let r = memo.get(it);
  if (!r) {
    r = [];
    if (DOCTOR_CATS.has(it.c)) {
      const txt = [it.n, ...(it.t || []).filter((t) => !FN_TAG.test(t))].map((s) => normalize(String(s).normalize('NFC'))).join(' | ').replace(/اعصاب اطفال/g, 'اعصاب').replace(/قدم (?:ال)?سكريه/g, '');
      r = SPECS.filter((s) => s.re.test(txt)).map((s) => s.k);
    }
    memo.set(it, r);
  }
  return r;
}

export function specCounts(list) {
  const m = new Map();
  for (const it of list) for (const k of specsOf(it)) m.set(k, (m.get(k) || 0) + 1);
  return m;
}

const MEDICAL = new Set('طبيب طبيبه دكتور دكتوره حكيم دكاتره دكاتر اطباء عياده عيادات اخصائي اخصائيه اختصاصي اختصاصيه اختصاص امراض مرض علاج معالج جراحه جراح طب د'.split(' '));
const FILLER = new Set('في من حي و او افضل اقرب مدينه حماه'.split(' '));

/** «دكتور قلبية الحاضر» ← { spec, area, strong }. كل كلمة يجب أن تكون اختصاصاً أو كلمة طبية أو حيّاً؛ وإلا فالبحث بالاسم كالعادة (null). */
export function specQuery(q, areas = []) {
  const parts = normalize(String(q || '').normalize('NFC')).split(' ').filter((w) => w && !FILLER.has(w));
  let medical = false;
  const rest = [];
  const left = [];
  for (const w of parts) { if (MEDICAL.has(w)) { medical = true; if (w === 'جراحه' || w === 'جراح') left.push(w); } else rest.push(w); }
  const bare = (w) => { const x = w.replace(/^و?(?:ال|لل)/, ''); return x.length > 1 ? x : w; };
  const has = (set, w) => set.has(w) || set.has(bare(w)) || (w.length > 4 && w[0] === 'و' && set.has(w.slice(1)));
  const hits = (w, s) => has(s.q, w);
  const weakWord = (w, s) => has(s.weak, w);
  let best = null;
  for (const s of SPECS) {
    const on = rest.filter((w) => hits(w, s));
    if (on.length && (!best || on.length > best.on.length)) best = { s, on };
  }
  let off;
  if (best) off = rest.filter((w) => !best.on.includes(w));
  else if (left.length) { best = { s: BY_KEY.get('surgery'), on: left }; off = rest.filter((w) => !/^(?:ال)?عامه$/.test(w)); }
  else if (medical && rest.length && /^(?:ال)?عام$/.test(rest[0])) { best = { s: BY_KEY.get('general'), on: [rest[0]] }; off = rest.slice(1); }
  else return null;
  let area = '';
  if (off.length) {
    const an = off.join(' ');
    const a = areas.find((x) => { const n = normalize(x); return n === an || n === 'ال' + an || 'ال' + n === an; });
    if (!a) return null;
    area = a;
  }
  return { spec: best.s, area, strong: medical || best.on.length > 1 || best.on.some((w) => !weakWord(w, best.s)) };
}
