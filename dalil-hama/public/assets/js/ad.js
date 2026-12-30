// «إضافة من إعلان» (الإدارة): قراءة نص المنشور، وربط عنوانه بمعالم الدليل، وتقرير ما يُكتب في القاعدة.
// دوال خالصة بلا شبكة ولا واجهة: تُختبر في Node على بيانات الدليل. الكتابة والعرض في admin.js.
import { normalize, normalizePhone, toLatinDigits, distance, safeUrl } from './core.js';

const BIDI = /[\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
const AD_URL = /https?:\/\/[^\s<>"'،]+/gi;
const BARE_URL = /(?<![@\w/.-])(?:www\.|wa\.me\/|t\.me\/|(?:[a-z0-9-]+\.)?facebook\.com\/|instagram\.com\/|fb\.com\/)[^\s<>"'،]*/gi;
const AD_MAP = /google\.[a-z.]+\/maps|goo\.gl\/maps|maps\.app\.goo\.gl|maps\.google|g\.page/i;
const AD_CHAT = /(chat\.whatsapp\.com|wa\.me|api\.whatsapp\.com|t\.me|telegram\.me|whatsapp\.com\/channel|facebook\.com\/(?:groups|share|photo|story)|fb\.watch)/i;   // محادثات ومجموعات ومنشورات: ليست موقعاً للنشاط
const AR = '\\u0621-\\u064A';
const W0 = `(?<![${AR}])`; const W1 = `(?![${AR}])`;

export const APPROX = 'موقع-تقريبي';
const ANCHOR = 'موقع-ارتكاز';
const DUTY = 'لائحة-المناوبة';
const tagged = (r, t) => (r.tags || []).includes(t);

// ─────────────── الأرقام ───────────────

const PH_OK = /^0(9\d{8}|1\d{8})$/;
// خانات المقاسم المستعملة فعلاً في حماة: رقم من 7 خانات بلا 013 يُقبل إن بدأ بإحداها («2500000» سعر لا هاتف)
const EXCHANGE = /^2(?:2[0-9]|3[1-35]|4[0-478]|5[0-48]|6[67]|7[5-7])/;
const PRICE = /^\s*(?:ل\s*\.?\s*س|ليرة|ليره|ألف|الف|مليون|\$|دولار|كيلو|كغ|متر)/;
/** أرقام سورية من نص (ملصوق أو مقروء من صورة): الأرقام المتجاورة بمسافات كثيرة منفصلة، والمكتوبة متلاصقة تُقسم،
 *  والمقلوبة من قراءة سطر عربي («7362 09534») تُجرَّب بترتيب معكوس */
export function adPhones(raw) {
  const text = toLatinDigits(String(raw || '')).replace(BIDI, '')
    .replace(/(?:wa\.me\/|whatsapp\.com\/send\/?\?phone=)\+?(\d{9,14})/gi, ' +$1 ')
    .replace(/\(?\b(0?(?:13|33))\)?\s*[-–/ ]\s*(?=2\d{2}[ -]?\d{2}[ -]?\d{2}(?!\d))/g, ' $1');
  const out = [];
  const push = (x) => { const n = normalizePhone(x); if (PH_OK.test(n) && !out.includes(n)) out.push(n); return PH_OK.test(n); };
  for (const m of text.matchAll(/(?:\+|00)?\d(?:[ \-.]?\d){6,30}/g)) {
    const t = m[0]; const d = t.replace(/\D/g, '');
    if (d.length === 7 && (!EXCHANGE.test(d) || PRICE.test(text.slice(m.index + t.length)) || /(?:سعر|السعر|بسعر|ب)\s*[:：]?\s*$/.test(text.slice(Math.max(0, m.index - 8), m.index)))) continue;
    if (push(t) || push(t.split(/[ \-.]/).filter(Boolean).reverse().join(''))) continue;
    // «9xx xxx xxx» بلا صفر، وأرقام متلاصقة
    // ما ينتهي في وسط مجموعة وبعده بقية ليست رقماً آخر («095 954535487») قراءة مختلة: لا يُقتطع منها رقم
    const ends = new Set(); t.split(/[ \-.]/).reduce((n, g) => { const e = n + g.replace(/\D/g, '').length; ends.add(e); return e; }, 0);
    for (const x of d.matchAll(/0(?:9\d{8}|13\d{7})|9639\d{8}/g)) {
      const end = x.index + x[0].length;
      if (ends.has(end) || /^(?:09|013|9639|00)/.test(d.slice(end))) push(x[0]);
    }
  }
  return out;
}

// ─────────────── العنوان ───────────────

/** إحداثيات أو رمز Plus Code مكتوبان في النص، بلا الأرقام الهاتفية */
const PIN_TXT = /(?<![\d.])(3[45]\.\d{3,})\s*[,،\s]\s*(3[67]\.\d{3,})(?!\d)/;
const PLUS_TXT = /(?<![A-Z0-9])([23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{2,3})(?![A-Z0-9])/i;
// رموز تضعها بعض الأدلة لمركز المدينة أو الحي بدل موقع المحل (docs/START-HERE.md 4-ب)
const PUBLIC_CODES = /(?:4QR4\+934|4QR4\+84G|4Q77\+7QW|4QRF\+RGH|4QR6\+F3Q|4QJ5\+G34|4R33\+J7|4Q86\+3V2)/i;

// أحياء الوسط متداخلة: اختلاف اسمين منها ليس اختلاف مكان (قول مجيد 22/12)
const CENTRE = new Set(['الحاضر', 'الأميرية', 'المرابط', 'الدباغة', 'ساحة العاصي', 'المدينة', 'سوق الشجرة', 'شارع 15 آذار', 'شارع صلاح الدين', 'شارع ابن رشد', 'سوق الطويل', 'سوق الحدادين', 'طلعة العلمين', 'البارودية', 'أبي الفداء', 'المغيلة', 'باب البلد', 'حارة الجسر', 'باب قبلي', 'الجراجمة']);
// أسماء تُكتب في العناوين وأحياؤها (CLAUDE.md وSTART-HERE 4-ب)
const AREA_ALIAS = [
  [/البعث/, 'الكرامة'], [/الصناع(?:ة|ه|ية|يه)/, 'المنطقة الصناعية'], [/المساكن/, 'جنوب الملعب'], [/الضاحية|الضاحيه/, 'ضاحية أبي الفداء'],
  [/الزاغة|الزاغه/, 'الصابونية'], [/كراج البولمان|مشفى الحوراني/, 'كرم الحوراني'], [/دوار النجدة/, 'البياض'], [/المصافي/, 'طريق حمص'],
  [/الفيحاء|الحسنيات/, 'الأربعين'], [/الجوازات|حي تشرين/, 'طريق حلب'], [/الباشورة|الطوافرة/, 'أبي الفداء'], [/جورة حوا/, 'شارع 15 آذار'],
  [/سوق الهال/, 'عين اللوزة'], [/مدخل القلعة/, 'شارع ابن رشد'], [/شارع المتنبي/, 'المغيلة'], [/العليليات/, 'عليليات'], [/الحاضر الصغير/, 'المرابط'],
  [/المزارب|الرقيطة|الجاجية|جبرين|عين الباد/, 'قرى أخرى'],
  [/(?:سوق|شارع) (?:ابن (?:ال)?رشد|النجارين)/, 'شارع ابن رشد'],
];
const NOT_AREA_AFTER = /(?:^|\s)(?:جامع|مسجد|دوار|مدرسة|ثانوية|صيدلية|مشفى|مستشفى|شركة|مطعم|حلويات|جسر|حديقة|مؤسسة|محل|سوبرماركت|معهد|بناء|صالة|فرن|مخبز|مركز|مجمع|ملعب|نادي|مستوصف|عيادة|باب|محلات|مكتبة|روضة|كازية|محطة|كلية)\s+$/;
const RELW = 'جانب|بجانب|جنب|بجنب|جوار|بجوار|مقابل|قبال|قبالة|فوق|تحت|خلف|وراء|ورا|أمام|امام|قرب|بقرب|بالقرب من|ملاصق|قبل|بعد|بين|داخل|ضمن|شمال|جنوب|شرق|غرب|نهاية|بداية|آخر|اخر|أول|اول|مدخل|موقف|مفرق|نزلة|طلعة';
const ROADW = 'شارع|طريق|دوار|ساحة|أوتوستراد|اوتوستراد|كورنيش|سوق|حارة|زقاق|تقاطع|دخلة|بناء|بناية|مجمع|كراج|ضاحية|حي|قرية|طابق|الطابق|مول|سنتر';
const REL_RE = new RegExp(`${W0}[وب]?(?:${RELW})${W1}\\s+[${AR}]`);
const ROAD_RE = new RegExp(`${W0}[وب]?(?:ال)?(?:${ROADW})${W1}\\s*[${AR}\\d]`);
const NOT_ADDR = /عن طريق|مواد (?:ال)?بناء|بعد الظهر|قبل الظهر|قبل نفاد|بعد البيع|خدمات? ما بعد|بين يديكم|من بعد|طريقك|فوق ال?\d+ (?:ألف|الف)|بعد التجربة|قبل الشراء|داخل وخارج|ضمن (?:مواصفات|أفضل|افضل)/;
const HOURS = /(?:^|[\s،,.\-–])(?:و?(?:ال)?دوام|دوامنا|أوقات|اوقات|ساعات|من الساعة|من الساعه|الساع[ةه](?=\s*\d)|يومياً|يوميا|نستقبل\S*|ل?لتواصل|تواصل|متابع\S*|موجو[دت]\S*|جمل[ةه] ومفرق|بتشرفونا|بدلك|للحجز|للاستفسار|للطلب|هاتف|موبايل|جوال|واتس\S*|واتساب|تلفون|تليفون|رقم(?=\s*(?:[:：]|(?:ال)?(?:هاتف|موبايل|جوال|واتس)))|ارقام|أرقام|اتصل\S*|أسعار\S*|اسعار\S*|بأسعار|باسعار|عروض|خصم|حسم|توصيل|السعر|سعر|بسعر|يوجد|لدينا|أهلا|اهلا|بانتظاركم|ننتظركم|تفضلوا|شرفونا|متوفر|صفحتنا|تابعونا|انستا\S*|فيس\S*)(?=[\s:：،,.]|$)[\s\S]*$/;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const loose = (s) => esc(s).replace(/[أإآا]/g, '[أإآا]').replace(/[ةه](?=\s|$)/g, '[ةه]').replace(/[يى](?=\s|$)/g, '[يى]').replace(/\s+/g, '\\s+');

/** الصيغة الموحّدة للعنوان (CLAUDE.md): «الحي، الشارع، جانب/مقابل المعلم، البناء، الطابق» */
export function tidyAddress(raw, areas = []) {
  let t = ` ${toLatinDigits(String(raw || '')).replace(BIDI, '').replace(/[\p{Extended_Pictographic}\ufe0f*_~#•·▪●|"«»“”!؟?]+/gu, ' ').replace(/\.{2,}|…/g, ' ')} `;
  t = t.replace(/^\s*(?:ال)?(?:عنوان|عنواننا|موقعنا|موقع|مكاننا|مكان|مقرنا)\s*(?:الجديد)?\s*[:：\-–]?\s*/, ' ').replace(HOURS, ' ').replace(new RegExp(`${W0}(?:بشكل )?مباشر(?:ةً?|ه)?(?=\\s*(?:[،,.\\-–\\n]|$))`, 'g'), ' ')
    .replace(new RegExp(`${W0}(ب?)اول${W1}`, 'g'), '$1أول').replace(new RegExp(`${W0}(ب?)اخر${W1}`, 'g'), '$1آخر');
  t = t.replace(/^\s*(?:ال)?(?:عنوان|محل)\s*[:：\-–]?\s*(?=\S)/, ' ');   // «الموقع: عنوان البياض…» و«العنوان المحل حماه…»
  t = t.replace(/(?:\+|00)?\d[\d\s\-./]{5,}\d/g, ' ');
  t = t.replace(/(?<![\u0621-\u064A])لل?(?:تسجيل|تواصل|استفسار|حجز|طلب)(?![\u0621-\u064A])[\s:|.\-]*(?=$|\n)/g, ' ');   // «… جامع كذا للتسجيل»
  t = t.replace(new RegExp(`${W0}(?:سوريا|سورية|محافظة حما[ةه]|مدينة حما[ةه])${W1}`, 'g'), '،').replace(new RegExp(`(^|[،,\\-–/:.])\\s*(?:في\\s+|ب)?حما[ةه]\\s*(?=[،,\\-–/:.]|$|\\s(?:حي|شارع|${RELW.replace(/\|شمال.*$/, '')}))`, 'g'), '$1');
  t = t.replace(/(?<![\u0621-\u064A])نفس (?=بناء|بناية|مجمع)/g, '، ').replace(/(?<![\u0621-\u064A])بعدو(?![\u0621-\u064A])/g, 'بعده').replace(/\s+بتطلع(?:\s+(?:شي\s+)?\S+\s+درج(?:ات|ة|ه)?)?/g, '، ');
  t = t.replace(/^\s*(?:في\s+)?حما[ةه]\s+(?=[\u0621-\u064A])/, ' ');
  for (const a of areas) if (!/^حي /.test(a)) t = t.replace(new RegExp(`(^|[\\s،,\\-–])في\\s+(?:حي\\s+)?(${loose(a)})${W1}`), '$1$2');
  t = t.replace(/(^|[\s،,\-–/])حي\s+البعث/g, '$1الكرامة').replace(/مجمع الأسد الطبي/g, 'مجمع الأطفال')
    .replace(new RegExp(`(شارع|ساحة)?\\s*(?:8|18|الثامن من|الثامن عشر من)\\s*(?:من\\s*)?[آأا]ذار`, 'g'), (m, w) => ` ${w || 'شارع'} 15 آذار`)
    .replace(new RegExp(`${W0}(و?)(ال)?مسجد${W1}`, 'g'), (m, w, al) => `${w}${al || ''}جامع`)
    .replace(new RegExp(`${W0}(و?)(?:ب?جانب|ب?جنب|ب?جوار)${W1}`, 'g'), '$1جانب').replace(new RegExp(`${W0}(و?)(?:بالقرب من|بالقرب|بقرب)${W1}`, 'g'), '$1قرب')
    .replace(new RegExp(`${W0}(?:قبال|قبالة|أمام|امام)${W1}`, 'g'), 'مقابل').replace(new RegExp(`${W0}(?:ورا|وراء)${W1}`, 'g'), 'خلف')
    .replace(new RegExp(`${W0}مستشفى${W1}`, 'g'), 'مشفى');
  // فاصلة قبل كل علاقة: «شارع العلمين مقابل البريد» ← «شارع العلمين، مقابل البريد»
  t = t.replace(new RegExp(`([${AR}\\d)])\\s+و?(جانب|مقابل|خلف|قرب|فوق|تحت|ملاصق)${W1}(?=\\s+[${AR}])`, 'g'), '$1، $2');
  t = t.replace(/(?<![\u0621-\u064A])ب\s+(?=\d)/g, 'بـ');   // «بـ 20 متر»
  const seen = new Set();
  const seg = t.split(/\s*(?:[،,;؛\\\n]|(?<!\d)\/|\/(?!\d))+\s*|\s+[-–—]+\s+|\s*[-–—]+\s+|\s+[-–—]+\s*|(?<=[^\d]{2})(?<!(?:^|\s)د)\.(?=\s|$)|(?<!سابقاً|سابقا):/).map((s) => s.replace(/^[\s\-–—.()]+(?=[^\d])|[\s\-–—.:]+$/g, '').replace(/\s+/g, ' ').trim())
    .map((s) => { const m = /^حي\s+(.+)$/.exec(s); return m && areas.some((a) => normalize(a) === normalize(m[1])) ? m[1] : s; })
    .filter((s) => s.length > 1 && !/^(?:و|في|من|على|حما[ةه]|الى|إلى)$/.test(s) && !seen.has(normalize(s)) && seen.add(normalize(s)));
  return seg.join('، ').slice(0, 300);
}

// ─────────────── القراءة والتقرير ───────────────

const LABEL = /^(?:ال)?(?:عنوان|عنواننا|للتواصل|للطلب|للاستفسار|للحجز|اتصل|هاتف|موبايل|جوال|واتس|واتساب|تلفون|رقم|ارقام|أرقام|الموقع|موقعنا|فيسبوك|فيس|انستغرام|تلغرام|ساعات|الدوام|دوام|السعر|للشحن|الشحن|شحن|قناة|قناتنا|تابعونا|تابعنا|تابعوا)/;
const PROMO = /^(?:تركي مستورد|للتثبيت|نعتذر|موجود|بجامة|بيجامة|اللهم|للهم|اقل من|أقل من|تشكيلة|تشكيله|نقطة|نقطه|وبالله|بالله|العرض|إشارة|اشارة|تمتع|استمتع|كفالة|كفاله|ضمان|صناعة |البيع |بسعر|وبسعر|وبأسعار|وباسعار|أرخص|ارخص|بسم الله|السلام|بفضل|عرض|عروض|حصري|خصم|حسم|تخفيض|تنزيلات|التنزيلات|التخفيضات|العروض|وصل|وصلنا|وصلت|جديد|جديدنا|الآن|الان|قريبا|اطلب|اطلبوا|توصيل|التوصيل|اهلا|أهلا|مرحبا|جودة|كل |رابط|لا تفوت|انتظرونا|يسرنا|نعلن|تم افتتاح|تم بعون|متوفر|يوجد|لدينا|نقدم|اسعار|أسعار|باسعار|بأسعار|للبيع|مطلوب|صباح|مساء|جمعة|هل |لا |اذا |إذا |عندك|بدك|محتاج|زوروا|تفضلوا|شاهد|عرض المزيد|ترجمة|أعجبني|اعجبني|تعليق|مشاركة|متابعة|نشر |قبل |منذ |رجع |رجعت |رجعنا |عدنا |عاد |عادت |نفس |بنفس |توفر |توفرت |نزل |نزلت |شحن |الكمية |كمية )/;
/** حرف مكرر ثلاثاً («الغاااالي») أو كلمات عرض: نداء ترويج لا اسم */
const CRY = /([\u0621-\u064A])\1{2,}/;
const NAME_CLAUSE = /(?:^|\s)[اإأ]?سم\s*(?:ال)?(?:محل|نشاط|مؤسسة|مؤسسه|شركة|شركه|مركز|مطعم|مكتب|صالون|معرض)\s*[:：-]?\s*([^\n]*)/;
const BIZ = 'فرقة|هدايا|متجر|ملبوسات|محل|محلات|مؤسسة|مؤسسه|شركة|شركه|مركز|ورشة|ورشه|مطعم|صيدلية|صيدليه|معرض|مكتب|مكتبة|مكتبه|عيادة|عياده|الدكتور|الدكتورة|دكتور|دكتورة|المهندس|المحامي|مجمع|سوبر ?ماركت|ماركت|ميني ?ماركت|فرن|مخبز|مخابز|حلويات|مطبعة|مطبعه|كافيه|مقهى|صالون|استديو|ستوديو|معمل|مصنع|بقالية|ملحمة|جزارة|مشفى|مستوصف|مخبر|مختبر|نادي|روضة|معهد|فندق|مغسلة|مشغل|بوتيك|أزياء|ازياء|مفروشات|موبيليا|مجوهرات|عطورات|ألبسة|البسة|أحذية|احذية|ستائر|بصريات|نظارات|موبايلات|كوافير|كوافيرة|محمصة|بن|مطابخ|ديكور|صالة|مزرعة|مشتل|كازية|معلم|تكسي|مغسل|عسل|مدرسة|حضانة|أكاديمية|اكاديمية|فروج|شاورما|بوظة|سناك|كهربائيات|أدوات|ادوات';
const NAME_STOP = new Set(['في', 'على', 'من', 'مع', 'عن', 'الى', 'إلى', 'يوجد', 'لدينا', 'بإدارة', 'بادارة', 'يقدم', 'تقدم', 'نقدم', 'للبيع', 'رقم', 'هاتف', 'للتواصل', 'العنوان', 'عنواننا', 'تضمن', 'يضمن', 'لكل', 'جميع', 'بأسعار', 'باسعار', 'يعلن', 'تعلن', 'يرحب', 'ترحب', 'بحماة', 'حماة', 'حماه', 'مقابل', 'جانب', 'بجانب', 'قرب', 'خلف', 'فوق', 'حي', 'شارع', 'يوفر', 'توفر', 'نوفر', 'لدى', 'هو', 'هي', 'الآن', 'الان', 'وصل', 'وصلنا', 'افتتاح', 'بمناسبة', 'خصم', 'عروض', 'يتوفر', 'متوفر', 'كل', 'بكل', 'التي', 'الذي', 'حيث', 'نحن', 'ونحن', 'جاهز', 'جاهزون', 'مستعد', 'أفضل', 'افضل', 'بخبرة', 'خبرة', 'دوام', 'الدوام', 'صارت', 'صار', 'انتقل', 'انتقلت', 'بشارع', 'بحي', 'أهلا', 'اهلا', 'يسرنا', 'يسعدنا', 'عند', 'داخل', 'ضمن', 'اختصاصي', 'اختصاص', 'أخصائي', 'اخصائي', 'أخصائية', 'اختصاصية', 'عنوان', 'الفرع', 'فرع', 'السعر', 'ب', 'بس', 'فقط', 'بكرا', 'بكرة', 'بكره', 'اليوم', 'غدا', 'غداً', 'لغاية', 'بدلك', 'ونحنا', 'نحنا', 'قبالو', 'موجود', 'لطب', 'لجراحة', 'لأمراض', 'لتقويم', 'طبيب', 'طبيبة', 'جراح', 'جراحة', 'شاطر', 'ممتاز']);
/** جملة عرض أو كلام للزبون لا اسم محل */
const SPEECH = new RegExp(`${W0}(?:بس|سعر|السعر|والسعر|بسعر|حرق|لغاية|لغايه|بتشرفونا|شرفونا|للتواصي|مشمولة|المشمولة|بكرا+|بكر[ةه]|الجمع[ةه]|الخميس|بدلك|ونحنا|نحنا|قبالو|بحر|تريند|التريند|العروض|المقاسات|المراحل|مبروك|اسألي?|اسئلي?|للبيع|تفصيل|أسرع|اسرع|نشتري|كافة|المحل لساعة|مديل|موديل|مكفول[ةه]?|غرف لف)${W1}|\\d+\\s*(?:ألف|الف|ليرة|ليره|ل\\.?س)`);
const TRADES = 'مليس|دهان|دهانات|بلاط|بليط|نجار|حداد|كهربجي|كهربائي|سباك|صحية|تمديدات|جبصين|جبسبورد|جبس بورد|ديكور|المنيوم|ألمنيوم|زجاج|عزل|تنجيد|تبريد|تكييف|طينة|توريق|بصمات|بصمة|ترميم|تكسير|نقل أثاث';
const GENERIC = /^(?:(?:ال)?(?:محل|محلات|مركز|شركة|شركه|مكتب|ورشة|ورشه|معلم|عيادة|معرض|مطعم|مؤسسة|معمل|صالون)\s*)$/;
const JUNK_NAME = /(?:^| )(?:يا ?جبار|تصافي|تصفي[ةه]|ب?[أا]سعار|العنوان|ولا يهمك|[أا]نا|بالخدم[ةه]|عجزان)(?= |$)/;
const FILLER = /^(?:ولادي|ولاديه?|رجالي|رجاليه?|نسائي|نسواني|بناتي|شبابي|شتوي|شتوية|صيفي|صيفية|للبيع|جديد|مستعمل|كبير|صغير|كامل|تجاري|تجارية|مميز|متخصص|متخصصة|لبيع|بيع|لصيانة)$/;
/** سطر من قراءة صورة: تبقى الكلمات العربية وحدها (القراءة تضيف رموزاً وحروفاً لاتينية من الزخارف) */
const ocrClean = (l) => l.split(/\s+/).filter((t) => /^[-–،:]$/.test(t) || new RegExp(`[${AR}]{2,}`).test(t) || /^\d{1,2}$/.test(t)).join(' ').replace(/^[-–—:،.\d\s]+|[-–—:،.\s]+$/g, '').trim();
const clean = (l) => l.replace(/[\p{Extended_Pictographic}\ufe0f\u200d*_~#•·▪●|«»"“”✦✧★☆♡❀]+/gu, ' ').replace(/\s+/g, ' ').trim();

const STOPW = new Set(['خدمات', 'مركز', 'محل', 'محلات', 'شركه', 'شركات', 'موسسه', 'حماه', 'سوريا', 'مواد', 'معدات', 'ادوات', 'لوازم', 'قطع', 'بيع', 'شراء', 'تجاره', 'اخري', 'عام', 'عامه', 'جميع', 'انواع']);
const stem = (w) => {
  const x = w.length > 3 && w.startsWith('و') ? w.slice(1) : w;
  const m = /^(بال|كال|فال|لل|ال)(.{3,})$/.exec(x);
  return m ? m[2] : x;
};
const wordsOf = (t) => normalize(t).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1).map(stem);
const uniq = (a) => [...new Set(a)];
export const baseName = (n) => String(n || '').split(/\s+[—–-]\s+/)[0].replace(/\s*\([^)]*\)/g, '').trim();
const NAME_NOISE = new Set(['متجر', 'ستور', 'محل', 'محلات', 'مركز', 'شركه', 'موسسه', 'مكتب', 'معرض', 'حماه', 'دكتور', 'دكتوره', 'عياده', 'ورشه', 'صيدليه', 'مطعم', 'بن', 'ابو', 'لصاحبها', 'لصاحبه']);
/** تشابه اسمين 0–1: نصيب الكلمات المميّزة المشتركة من الأقصر */
export function sameName(a, b) {
  const f = (s) => { const w = uniq(wordsOf(s)); const c = w.filter((x) => !NAME_NOISE.has(x)); return c.length ? c : w; };
  const x = f(a); const y = f(b);
  if (!x.length || !y.length) return 0;
  return x.filter((w) => y.includes(w)).length / Math.min(x.length, y.length);
}

const NEAR_CATS = new Set([40, 4, 1, 5, 24, 111]);   // «الأقرب إليك»: لا يُقدَّر لها موقع
const DOCTORS = new Set([2, 3, 102]);
const NEAR_NAME = /(?:^|\s)(?:ال)?(?:فرن|أفران|افران|مخبز|مخابز|كازي[ةه])(?:\s|$)|معتمد غاز|مركز غاز/;
const WIDE = /^(?:شارع|طريق)?\s*(?:حلب|حمص|القصور|الصناعة|سلمية|محردة|مصياف|العام|الرئيسي)/;
const metres = (a, b) => distance(a.lat, a.lng, b.lat, b.lng);
const at = (x) => ({ lat: x.y, lng: x.x });
export const pinUrl = (p) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
const near6 = (n) => Math.round(n * 1e6) / 1e6;
/** إزاحة ثابتة 12–30 م حول المعلم حتى لا تتراكب البطاقات */
function beside(p, seed) {
  let h = 7; for (const c of String(seed)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const a = (h % 360) * Math.PI / 180; const d = 12 + (h >>> 9) % 19;
  return { lat: near6(p.lat + Math.sin(a) * d / 111320), lng: near6(p.lng + Math.cos(a) * d / 91050) };
}

/** اختصاص الطبيب: «اختصاصي أمراض الأطفال» ← «أمراض الأطفال» */
function specialty(txt) {
  const m = new RegExp(`(?:[اأ]?خ?ختصاص\\S*|[أا]خصائي\\S*)\\s+(?:في\\s+|ب)?((?:[${AR}]+)(?:[ \\t]+[${AR}]+){0,4})`).exec(txt) || new RegExp(`(?:ل|في )((?:طب|جراحة|تقويم|تجميل|زراعة)[ \\t]+[${AR}]+)`).exec(txt);
  if (!m) return '';
  const w = []; for (const x of m[1].split(/\s+/)) { if (NAME_STOP.has(x)) break; w.push(x); }
  return w.join(' ');
}

/** عدة الإعلان على بيانات الدليل الحالية.
 *  data: { listings, cats, areas: [{ name, rural }], parseMap, day }؛ near: ناتج buildNeighbors (أو null قبل اكتماله) */
export function adKit({ listings, cats, areas, parseMap, day }) {
  const areaNames = areas.map((a) => a.name).filter((n) => n && n !== 'أخرى' && n !== 'قرى أخرى');
  const rural = new Set(areas.filter((a) => a.rural).map((a) => a.name));
  const areaRe = areaNames.map((n) => [n, new RegExp(`${W0}(?:[وب]|لل)?${loose(n).replace(/^(?:\[أإآا\])ل/, '(?:[أإآا]?ل)?')}${W1}`)]).sort((a, b) => b[0].length - a[0].length);

  /** الحي من نص العنوان: بلدة ريفية أولاً، ثم «حي X»، ثم أول حيّ مذكور لا يتبع اسم معلم («جامع الشريعة»)، ثم الأسماء الدارجة */
  function areaOf(text) {
    const t = ` ${String(text || '')} `;
    if (/الحاضر الصغير/.test(t)) return 'المرابط';
    const hits = []; let road = '';
    for (const [n, re] of areaRe) {
      const m = re.exec(t);
      if (!m) continue;
      const before = t.slice(0, m.index);
      const hay = new RegExp('(?:^|[\\s،,])(?:حي|في حي|منطقة)\\s+$').test(before);
      if (!hay && NOT_AREA_AFTER.test(before)) continue;
      if ((n === 'المدينة' || n === 'المحطة' || n === 'الشفاء' || n === 'الجنان' || n === 'النصر' || n === 'المناخ') && !hay && !/^\s*$|[،,]\s*$/.test(before)) continue;   // كلمات عامة
      if (rural.has(n) && /(?:^|\s)(?:طريق|شارع|كراج|كراجات|مخبز|موقف|مفرق|باصات|سرافيس|اتجاه|باتجاه)\s+$/.test(before)) { road = road || n; continue; }   // «طريق مصياف» في المدينة ليس مصياف
      if (hits.some((h) => h.i <= m.index && h.i + h.len >= m.index + m[0].length)) continue;   // داخل اسم أطول
      hits.push({ n, i: m.index, len: m[0].length, hay, r: rural.has(n) });
    }
    hits.sort((a, b) => b.r - a.r || a.i - b.i);
    if (hits.length && !(hits[0].n === 'النصر')) return hits[0].n;
    const al = AREA_ALIAS.filter(([, n]) => areas.some((a) => a.name === n)).find(([re]) => { const m = new RegExp(`${W0}(?:ب|بال)?(?:${re.source})${W1}`).exec(t); return m && !NOT_AREA_AFTER.test(t.slice(0, m.index)); });
    return al ? al[1] : hits.length ? hits[0].n : '';
  }

  /** كم يشبه السطر عنواناً */
  const addrScore = (l) => {
    if (NOT_ADDR.test(l) || l.length > 260) return 0;
    let s = 0;
    if (REL_RE.test(l)) s += 2;
    if (ROAD_RE.test(l)) s += 2;
    if (areaOf(l)) s += 2;
    if (PROMO.test(l) || /سعر|موديل|قياس|وزن/.test(l)) s -= 1;
    return s;
  };

  // التصنيف: من أسماء بطاقات الدليل نفسها (كل كلمة وتصنيفات البطاقات التي تحملها)، ومعها كلمات التصنيف المفتاحية
  let model = null;
  function learn() {
    const word = new Map(); const total = new Map(); let n = 0;
    for (const r of listings) {
      if (!r.category_id || r.status === 'rejected') continue;
      n++; total.set(r.category_id, (total.get(r.category_id) || 0) + 1);
      for (const w of uniq(wordsOf(`${r.name} ${(r.tags || []).filter((t) => !/-/.test(t)).join(' ')}`))) {
        let m = word.get(w); if (!m) word.set(w, m = new Map());
        m.set(r.category_id, (m.get(r.category_id) || 0) + 1);
      }
    }
    model = { word, total, n };
  }
  // صنعة صريحة في الاسم أو النص: تسبق تخمين التصنيف من كلمات البطاقات
  const SURE_CATS = [[/[إا]سمنت/, 'مواد بناء وخردوات'], [/(?<![\u0621-\u064A])(?:جينز|كنزة|بجامة|سليبرات|ألبسة)(?![\u0621-\u064A])/, 'ملابس وأحذية'], [/للبيع[ _]+شق[ةه]/, 'عقارات'], [/تعليم (?:ال)?(?:قياد|سياق|سواق)/, 'مدرسون ومعاهد'], [/عراض[ةه]|للعرض[ةه] الشامي/, 'صالات ومناسبات'], [/زيوت (?:ال)?محرك|زيت (?:ال)?محرك/, 'صيانة سيارات']];
  function categoryOf(name, text) {
    const hard = SURE_CATS.find(([re]) => re.test(`${name} ${text}`)); const sc = hard && cats.find((c) => c.name === hard[1]);
    if (sc) return sc.id;
    if (!model) learn();
    const nw = uniq(wordsOf(name)); const tw = uniq(wordsOf(text)).filter((w) => !nw.includes(w)).slice(0, 60);
    if (/^(?:د\s*[./]|(?:ال)?دكتور)/.test(name)) return /[أا]سنان|تقويم|زرع/.test(`${name} ${text}`) ? 3 : 2;
    const score = new Map(); let peak = 0;
    const add = (c, v) => { score.set(c, (score.get(c) || 0) + v); peak = Math.max(peak, v); };
    const vote = (w, k) => {
      const m = model.word.get(w); if (!m) return;
      let sum = 0; for (const v of m.values()) sum += v;
      if (sum < 3) return;
      for (const [c, v] of m) { const p = v / sum; if (p >= 0.12) add(c, k * p * p * Math.min(1, sum / 8)); }   // كلمة موزعة على تصنيفات كثيرة لا تكاد تصوّت
    };
    nw.forEach((w) => vote(w, 4)); tw.forEach((w) => vote(w, 1));
    for (const c of cats) {
      const cn = uniq(wordsOf(c.name)).filter((w) => w.length >= 3 && !STOPW.has(w)); const ck = uniq(wordsOf(c.keywords || '')).filter((w) => w.length >= 3 && !STOPW.has(w));
      for (const w of uniq([...cn, ...ck])) { if (nw.includes(w)) add(c.id, 2.2); else if (tw.includes(w)) add(c.id, cn.includes(w) ? 0.9 : 0.6); }
    }
    const l = [...score].sort((a, b) => b[1] - a[1]);
    return l.length && l[0][1] >= 0.8 && peak >= 0.55 ? l[0][0] : null;
  }

  /** اسم النشاط من سطر: كلمة نشاط وما بعدها حتى 5 كلمات، ولا يُؤخذ بعد «جانب/مقابل…» لأنه معلم لا الاسم */
  function bizName(text, bad = () => false) {
    for (const m of text.matchAll(new RegExp(`(?:^|[^\\p{L}])((?:ال)?(?:${BIZ})(?:[ \\t]+(?:[\\p{Script=Arabic}]+\\.?|[A-Za-z][\\w&'.]*|&|-)){1,6})`, 'gu'))) {
      const before = text.slice(0, m.index + 1);
      if (new RegExp(`${W0}[وب]?(?:${RELW}|شارع|دوار|عن طريق|عن|عند|في|على|(?:قريب[ةه]?|القرب|أمتار|امتار|متر|دقائق)\\s+من)\\s*$`).test(before)) continue;
      const w = m[1].split(/\s+/); const keep = [w[0]];
      for (const x of w.slice(1)) { if (NAME_STOP.has(x) || NAME_STOP.has(x.replace(/(.)\1+/g, '$1')) || x === '-') break; keep.push(x); if (keep.length > 5) break; }
      while (keep.length > 1 && /^(?:و|&|-|أو|او|ل)$/.test(keep[keep.length - 1])) keep.pop();
      if (keep.length > 1 && !FILLER.test(keep[1]) && !bad(keep.join(' ')) && !(keep.length === 2 && /^(?:البيع|الشراء|بيع|طبي|المحل|كهربائي|كهربائية|منزلية|جديدة?)$/.test(keep[1]))) return keep.join(' ');
    }
    return '';
  }

  /** إعلان عقار في جملة واحدة: المهم المكتب وعنوانه، لا الشقة المعروضة (تبقى في النص المحفوظ بالملاحظة) */
  const AGENCY = new RegExp(`(?:^|\\s)(مكتب\\s+(?:[${AR}]+\\s+){0,3}?(?:(?:ال)?عقاري[ةه]?|للعقارات))(?=\\s|$)`);

  /** يستخرج من نص إعلان: الاسم ودرجة الثقة به، الأرقام، العنوان والحي، رابط الخرائط والموقع، والتصنيف، وفروعه إن عدّدها */
  function parse(raw, { ocr = false } = {}) {
    const txt = toLatinDigits(String(raw || '')).replace(/\r/g, '').replace(BIDI, '').replace(/[ـ\u064B-\u0652]+/g, '').replace(/\u00a0/g, ' ').replace(/[\[\]]/g, ' ').replace(/(?<![\u0621-\u064A])متواجد(?:ين)?\s+(?:يوميا\s+)?(?:في\s+|ب(?=ال))/g, '\nالعنوان: ').replace(/#[^\s#]+/g, (h) => h.replace(/_/g, ' ')).replace(/[ \t]_+[ \t]/g, ' - ').replace(BARE_URL, (u) => `https://${u}`)
      .replace(/((?:^|\n)[^\p{L}\n]*(?:ال)?دكتور[ةه]?(?:[ \t]+الجراح[ةه]?)?)[ \t]*\n+/gu, '$1 ')   // «الدكتورة» في سطر واسمها تحته
      .replace(/(?<![\u0621-\u064A])(مجمع|مقابل|جانب|خلف|قرب)[ \t]*\n[ \t]*(?=[\u0621-\u064A])/g, '$1 ')   // عنوان انكسر سطره: «مقابل مجمع / المعاهد»
      .replace(/(?<![\w.])@[\u0621-\u064A]+/g, ' ')   // «@إشارة»
      .replace(/(?<![\u0621-\u064A])ب?لقبو+(?![\u0621-\u064A])/g, 'بالقبو').replace(/[ \t]*\.{2,}[ \t]*/g, '\n');   // «هدايا دنيا ..حماه.. الدباغة»
    const urls = uniq((txt.match(AD_URL) || []).map((u) => u.replace(/[).,،]+$/, '')));
    const phones = adPhones(txt);
    const four = [...txt.matchAll(/رباعي\D{0,12}(\d{4})(?!\d)/g)].map((m) => m[1]);
    // سطر واحد فيه كل شيء يُقسم عند علاماته
    const inline = areaNames.length ? txt.replace(new RegExp(`[ \\t]العنوان[ \\t]+(?=(?:${areaNames.map(esc).join('|')})${W1})`, 'g'), '\nالعنوان: ') : txt;
    const body = inline.replace(AD_URL, '\n').replace(/([📍📌🏠🏢☎📞📱📲🕐🕘⏰💬✅🔴🔵▪•])/gu, '\n$1')
      .replace(new RegExp(`${W0}((?:ال)?(?:عنوان|عنواننا|موقعنا)\\s*(?:الجديد)?\\s*[:：-]|عنواننا|للتواصل|للحجز|للاستفسار|للطلب|هاتف|موبايل|جوال|واتساب|تلفون|للاتصال)${W1}`, 'g'), '\n$1');   // «للاتصالات» اسم لا علامة اتصال
    let agency = '';
    const rawLines = body.split(/\n+/).map((l) => {
      const g = AGENCY.exec(l); if (!g) return l;
      agency = agency || clean(g[1]);
      return /شق[ةه]|منزل|بيت|محل|[أا]رض|للبيع|لل[إا]?يجار|للأجار|بناء|مزرع/.test(l.slice(0, g.index)) ? l.slice(g.index) : l;
    });
    const lines = rawLines.map(clean).filter(Boolean);
    const hasNum = (l) => /\d[\d \-./]{5,}\d/.test(l);

    // العنوان: 📍 أو «العنوان:» (وتكملته في السطر التالي)، وإلا أقوى سطر
    const list = rawLines.map((l) => ({ pin: /[📍📌]/u.test(l), t: ocr ? ocrClean(clean(l)) : clean(l) })).filter((x) => x.t);
    const lab = /^(?:ال)?(?:عنوان|عنواننا|موقعنا|مكاننا|مقرنا)(?![\u0621-\u064A])\s*(?:الجديد)?\s*[:：\-–]?\s*/;
    const branchRe = new RegExp(`^(?:ال)?فرع(?:نا)?\\s+(?:(?:ال)?(?:أول|اول|ثاني|تاني|ثالث|رابع|رئيسي|جديد)|[${AR}]+(?:\\s+[${AR}]+)?|\\d)\\s*[:：\\-–]\\s*`);
    const used = new Set(); let lead = '';   // lead: ما قبل العنوان في سطره نفسه («مكتبة القلم - سلمية - …»)
    const takeFrom = (i) => {
      used.add(i);
      let a = list[i].t.replace(lab, '').replace(NAME_CLAUSE, ' ');
      if (a.length < 4 && list[i + 1]) { a = list[i + 1].t; used.add(i + 1); i++; }
      // سطر فيه اسم الحي وحده («حي كذا»): العنوان في السطر الذي بعده
      const only = normalize(a.replace(/^حي\s+/, '').trim());
      if (areaNames.some((n) => normalize(n) === only) && list[i + 1] && !hasNum(list[i + 1].t) && addrScore(list[i + 1].t) >= 2) { a += `، ${list[i + 1].t}`; used.add(i + 1); i++; }
      const nx = list[i + 1];
      if (nx && !nx.pin && !hasNum(nx.t) && nx.t.length < 90 && !LABEL.test(nx.t) && new RegExp(`^و?(?:${RELW})${W1}`).test(nx.t) && !NOT_ADDR.test(nx.t)) { a += `، ${nx.t}`; used.add(i + 1); }
      return a;
    };
    let addr = ''; const branches = [];
    // «فرع X: العنوان» في سطر واحد، أو «فرع X:» وحده وعنوانه في السطر التالي
    const headRe = /^(?:ال)?فرع(?:نا)?\s+([^:：\d]{2,40}?)\s*[:：]\s*$/;
    const bl = [];
    list.forEach((x, i) => {
      const h = headRe.exec(x.t); const nx = list[i + 1];
      if (h && nx && !headRe.test(nx.t) && addrScore(nx.t) >= 2) bl.push({ i, at: i + 1, a: nx.t, label: h[1] });
      else if (!h && branchRe.test(x.t) && addrScore(x.t.replace(branchRe, '')) >= 2) bl.push({ i, at: i, a: x.t.replace(branchRe, ''), label: '' });
    });
    if (bl.length > 1) {
      for (const { i, at, a, label } of bl) {
        used.add(i); used.add(at);
        const nx = list[at + 1];
        const near = [list[at], ...(nx && !branchRe.test(nx.t) && !headRe.test(nx.t) && hasNum(nx.t) ? [nx] : [])];
        branches.push({ address: tidyAddress(a, areaNames), phones: adPhones(near.map((y) => y.t).join('\n')), label });
      }
      addr = '';
    } else {
      let i = list.findIndex((x) => x.pin && (addrScore(x.t) >= 2 || lab.test(x.t)));
      if (i < 0) i = list.findIndex((x) => lab.test(x.t) && (addrScore(x.t) >= 2 || (x.t.replace(lab, '').length < 4 && list[0])));
      if (i < 0) i = list.findIndex((x) => x.pin && x.t.length < 140 && /[\u0621-\u064A]{3}/.test(x.t));
      if (i >= 0) addr = takeFrom(i);
      else {
        let best = -1; let bs = 1;
        list.forEach((x, k) => { const s = addrScore(x.t); if (s > bs) { bs = s; best = k; } });
        if (best >= 0) {
          addr = takeFrom(best);
          // عبارة داخل جملة طويلة: من أول كلمة مكان
          const words = addr.split(' ');
          if (words.length > 5) {
            let k = words.findIndex((w, j) => new RegExp(`^[وب]?(?:ال)?(?:${ROADW}|${RELW})$`).test(w) && words[j + 1] && !NOT_ADDR.test(words.slice(j, j + 3).join(' ')));
            const ar = areaOf(addr); const ka = ar ? words.findIndex((w) => normalize(w).replace(/^(?:ب|و|لل)?(?:ال)?/, '') === normalize(ar.split(' ')[0]).replace(/^ال/, '')) : -1;
            if (ka >= 0 && (k < 0 || ka < k)) k = ka;
            if (k > 0) lead = words.slice(0, k).join(' ');
            if (k > 0) addr = words.slice(k).join(' ').replace(/^ب(?=ال)/, '').replace(/^ب(?=(?:شارع|حي|دوار|ساحة|سوق))/, '');
          }
        }
      }
    }
    const address = tidyAddress(addr, areaNames);

    // الاسم: مصرَّح به، ثم كلمة نشاط خارج سطر العنوان، ثم أول سطر قصير
    const nm = NAME_CLAUSE.exec(body);
    // صيغة الحقول «* الاسم: …» (أو «الاسم …» أول السطر): ما بعدها هو الاسم، وكلمة «الاسم» ليست منه
    const field = /(?:^|\n)[^\p{L}\n]*(?:(?:ال)?[اإأ]سم(?:[ \t]+(?:المحل|النشاط|التجاري))?[ \t*]*[:：]|الاسم(?=[ \t]))[ \t*]*([^\n*(]+)/u.exec(txt);
    const given = field && !/^\s*غير\s/.test(field[1]) ? clean(field[1]).replace(/[\s.،,:\-–]+$/, '').slice(0, 60) : '';
    const stated = given || (agency || !nm ? agency : clean(nm[1]).replace(/[^\p{L}\p{N}\s&'.()-]+/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 5).join(' '));
    const free = list.filter((x, i) => !used.has(i) && !x.pin).map((x) => x.t.replace(/(?:\+|00)?\d[\d \-./]{5,}\d/g, ' ').trim()).filter((l) => l && !LABEL.test(l));
    if (lead && !LABEL.test(lead)) free.unshift(lead.replace(/(?:\+|00)?\d[\d \-./]{5,}\d/g, ' ').replace(/[\s\-–—:،,]+$/, ''));
    const people = new Set([...list.filter((x) => hasNum(x.t)).map((x) => x.t), ...rawLines.filter((l) => /^\s*[📞☎📱📲]/u.test(l)).map(clean)].map((x) => x.replace(/(?:\+|00)?\d[\d \-./]{5,}\d/g, ' ').trim()));   // «رقم + اسم شخص»: جهة اتصال لا اسم محل
    const heads = free.map((l) => l.replace(/^.{0,60}?(?:افتتاح|انطلاق)\s+(?!قريب)/, '')).filter((l) => l && !PROMO.test(l) && !CRY.test(l));
    // اسم الحي أو المدينة، أو معلم يذكره النص («مقابل صالون كذا»)، أو جملة عرض: ليست اسم المحل
    const flat = ` ${normalize(txt).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
    const REL_N = [...new Set(RELW.split('|').map(normalize))].join('|');
    const bad = (n) => {
      const k = normalize(n).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      if (!k || /^(?:مدينه )?حماه$/.test(k) || areaNames.some((a) => normalize(a) === k)) return true;
      return new RegExp(`(?:^| )[وب]?(?:${REL_N}) (?:(?:عياده|عياده الدكتور|الدكتور|محل) )?${esc(k)}(?: |$)`).test(flat);
    };
    const noName = (n) => bad(n) || SPEECH.test(n) || CRY.test(n);
    const dr = free.map((l) => new RegExp(`(?:^|\\s)((?:د\\s*[./]\\s*|الدكتورة?\\s+|دكتورة?\\s+)[${AR}]{2,}(?:\\s+[${AR}]{2,}){1,3})`).exec(l)).find((x) => x && !bad(x[1].trim()));
    const branchOf = free.map((l) => new RegExp(`^(.{3,40}?)\\s*[-–—:]?\\s*فرع\\s+(?:ال)?[${AR}]{3,}`).exec(l)).find((x) => x && !noName(x[1]) && !LABEL.test(x[1]) && !PROMO.test(x[1]) && x[1].split(' ').length <= 5);
    const latin = (() => { const c = new Map(); for (const w of (body.match(/[A-Z][A-Za-z&'’]{3,}(?: [A-Z][A-Za-z&'’]+)?/g) || [])) c.set(w, (c.get(w) || 0) + 1); return ([...c].sort((a, b) => b[1] - a[1]).find((x) => x[1] > 1 && new RegExp(`${W0}(?:من|مع|عند|لدى)\\s+${esc(x[0])}`).test(body) && !/^(?:whats|face|insta|tele)/i.test(x[0])) || [''])[0]; })();
    let name = ''; let sure = false; let job = '';
    if (stated && !GENERIC.test(stated)) { name = stated; sure = !ocr; }
    if (!name && dr) { name = dr[1].replace(/^(?:د\s*[./]\s*|(?:ال)?دكتور[ةه]?\s+)/, 'د. ').replace(/^د\. (?:ال)?جراح[ةه]? /, 'د. ').split(' ').reduce((l, w) => (l.end || (l.length > 1 && NAME_STOP.has(w)) ? Object.assign(l, { end: true }) : (l.push(w), l)), []).join(' '); sure = !ocr; job = specialty(txt); }
    if (!name) {
      const b = (branchOf && clean(branchOf[1])) || bizName(heads.slice(0, 5).join('\n'), noName) || bizName(free.join('\n'), noName) || latin;
      if (b) { name = b; sure = !ocr; }
      // توقيع صاحب الصنعة «أخوكم أبو فلان» مع اسم صنعته
      const sign = !b && (new RegExp(`${W0}[أا]خو(?:كم|كن|ك[مو]?)\\s+((?:[أا]بو\\s+)?[${AR}]{2,})`).exec(txt)
        || new RegExp(`(?:^|\\n)[ \\t]*([أا]بو[ \\t]+[${AR}]{2,})(?=[ \\t]+(?:حما[ةه]|الصناع))`).exec(txt));   // «أبو فلان حماه الصناعة…»
      if (sign) {
        const job1 = new RegExp(`${W0}(?:(?:ال)?(?:معلم|فني)\\s+)?(${TRADES})${W1}`).exec(txt);
        const who = sign[1].replace(/^ابو/, 'أبو');
        name = who; job = job1 ? job1[1] : ''; sure = !ocr;
      }
      const short = heads.filter((l) => l.split(' ').length <= 6 && /[\p{L}]{3}/u.test(l) && !NOT_ADDR.test(l) && addrScore(l) < 2 && !noName(l) && !(people.has(l) && l.split(' ').length < 3) && !/\d|^(?:إعلان|اعلان|نحنا|نحن|لاقي|تابع|تابعوا|شو|ليش|صار|وين)(?:\s|$)/.test(l) && !NAME_STOP.has(l.split(' ')[0]));
      if (ocr) {
        // اسم المحل يتكرر عادة أعلى الإعلان وأسفله
        const freq = new Map(); for (const l of heads) for (const w of uniq(l.split(' '))) if (w.length >= 3) freq.set(w, (freq.get(w) || 0) + 1);
        name = name || short.slice(0, 6).find((l) => l.split(' ').some((w) => (freq.get(w) || 0) > 1)) || short[0] || '';
      } else if (!name) name = short[0] || '';   // جملة من كلام الإعلان ليست اسماً: البطاقة تأخذ اسم تصنيفها ويُقال «ينقصه: الاسم»
    }
    // آخر ما يُلجأ إليه: اسم القناة أو الصفحة اللاتيني («قناة X على واتساب»)
    if (!name) name = (/(?:قناة|صفحة)\s+([A-Z][A-Za-z&' ]{2,30}?)\s+على/.exec(txt) || [])[1] || '';
    name = name.replace(/[^\p{L}\p{N}\s&'.()-]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s.\-–]+|[\s.\-–:]+$/g, '').trim();
    if (name.length > 60) name = name.slice(0, 60).replace(/\s+\S*$/, '');
    // ضع مسافة بين اللاتيني والعربي الملتصقين
    name = name.replace(new RegExp(`([A-Za-z])([${AR}])`, 'g'), '$1 $2').replace(new RegExp(`([${AR}])([A-Za-z])`, 'g'), '$1 $2');
    if (name.length < 2 || (!stated && !ocr && noName(name))) { name = ''; sure = false; }
    if (!stated && JUNK_NAME.test(name)) { name = ''; sure = false; }
    if (name && job && !name.includes(job)) name = `${name} — ${job}`.slice(0, 100);

    const map_url = urls.find((u) => AD_MAP.test(u)) || '';
    const website = urls.find((u) => !AD_MAP.test(u) && !AD_CHAT.test(u)) || '';
    let pin = null;
    const m = map_url ? parseMap(map_url) : { lat: null };
    if (m.lat != null) pin = { lat: m.lat, lng: m.lng };
    else {
      const c = PIN_TXT.exec(txt); const pc = PLUS_TXT.exec(txt);
      const q = c ? parseMap(`${c[1]},${c[2]}`) : pc && !PUBLIC_CODES.test(pc[1]) ? parseMap(pc[1]) : { lat: null };
      if (q.lat != null) pin = { lat: near6(q.lat), lng: near6(q.lng) };
    }
    // «اسم المنطقة: …» أو «الحي: …» سطر مستقل
    const zone = /(?:^|\n)[^\p{L}\n]*(?:اسم المنطقة|المنطقة|الحي)[ \t*]*[:：][ \t*]*([^\n(]+)/u.exec(txt);
    const area = areaOf(address) || (zone ? areaOf(`حي ${zone[1]}`) : '');
    const courier = /[أا]مانات/.test(txt) && /بوصلك|توصيل|دليفري/.test(txt) && cats.find((c) => c.name === 'خدمات توصيل');
    if (courier && !stated) { name = name || 'خدمة توصيل طلبات'; }
    return { name, sure, phones, four, address, area, branches, map_url, website, pin, category_id: courier ? courier.id : categoryOf(name, [...free, ...lines.filter((l) => PROMO.test(l))].join(' ').replace(/(?:المنطقة\s+الصناعي[ةه]|(?<=حما[ةه]\s)الصناع[ةه])/g, ' ').replace(/(?:صناعة|صنع)\s+[\u0621-\u064A]+(?:ي|ية|يه)(?![\u0621-\u064A])/g, ' ')), raw: txt.trim(), ocr };
  }

  /** معالم العنوان وموقعه: { marks, road, loose: معالم بلا بطاقة, area, spot: { lat, lng, why, approx } | null } */
  function locate(ad, near, { name = ad.name, category_id = ad.category_id } = {}) {
    const out = { marks: [], loose: [], road: null, area: ad.area, spot: null, note: '' };
    if (near && ad.address) {
      const it = { i: 0, n: name, a: ad.area || undefined, d: ad.address, c: category_id, t: [] };
      if (ad.pin) { it.x = ad.pin.lng; it.y = ad.pin.lat; }
      for (const k of near.link(it)) {
        if (k.type === 'road') { if (!out.road) out.road = k; continue; }
        if (k.type === 'place') continue;
        const before = ad.address.slice(0, Math.max(0, ad.address.indexOf(k.label)));
        const rel = (/(جانب|مقابل|خلف|فوق|تحت|قرب|ملاصق|بناء|مجمع)\s*$/.exec(before.replace(/[،\s]+$/, '')) || /^(بناء|مجمع)/.exec(k.label) || [])[1] || '';
        if (k.mark) out.marks.push({ row: k.mark, label: k.label, rel, firm: !!k.mark.y && !(k.mark.t || []).includes(APPROX), sure: (k.mark.t || []).some((t) => t === 'مثبت' || t === ANCHOR) }); else out.loose.push(k.label);
      }
    }
    // الحي من المعلم إن لم يذكره العنوان
    if (!out.area) { const m = out.marks.find((x) => x.row.a && x.row.a !== 'النصر'); if (m) { out.area = m.row.a; out.note = `الحي من معلم العنوان «${m.row.n}»`; } }
    const bio = NEAR_CATS.has(category_id) || NEAR_NAME.test(name);
    const doctor = DOCTORS.has(category_id);
    const ok = out.marks.filter((m) => m.firm && (!doctor || (m.sure && /^(?:فوق|جانب|مقابل|بناء|مجمع)$/.test(m.rel))));
    const lead = ok.find((m) => m.sure) || ok[0];
    if (ad.pin) {
      const far = lead && lead.sure ? metres(ad.pin, at(lead.row)) : 0;
      if (far > 700 && !bio) {   // العنوان هو المرجع عند التعارض (قول مجيد 23/12)
        out.spot = { ...beside(at(lead.row), name), approx: true, why: `موقع تقريبي عند «${lead.row.n}» #${lead.row.i}؛ الموقع المرفق بالإعلان (${ad.pin.lat},${ad.pin.lng}) يبعد عنه ${Math.round(far)} م فلم يُعتمد`, mark: lead.row };
      } else out.spot = { ...ad.pin, approx: false, why: 'الموقع المرفق بالإعلان', own: true };
    } else if (lead && !bio) {
      const two = ok.find((m) => m !== lead && metres(at(m.row), at(lead.row)) < 250);
      const p = two ? { lat: (lead.row.y + two.row.y) / 2, lng: (lead.row.x + two.row.x) / 2 } : at(lead.row);
      out.spot = { ...beside(p, name), approx: true, mark: lead.row, why: two ? `موقع تقريبي بين «${lead.row.n}» #${lead.row.i} و«${two.row.n}» #${two.row.i}` : `موقع تقريبي عند «${lead.row.n}» #${lead.row.i}` };
    } else if (out.road && !out.marks.length && !bio && !doctor && !WIDE.test(out.road.label)) {
      // شارع قصير: 80% من بطاقاته المثبّتة ضمن 250 م من وسطه (موافقة مجيد 23/12)
      const l = out.road.mates.filter((x) => x.y && !(x.t || []).includes(APPROX));
      const mid = (f) => l.map(f).sort((a, b) => a - b)[l.length >> 1];
      if (l.length >= 4) {
        const c = { lat: mid((x) => x.y), lng: mid((x) => x.x) }; const d = l.map((x) => [metres(at(x), c), x]).sort((a, b) => a[0] - b[0]);
        const areasOf = new Set(l.map((x) => x.a));
        if (d.filter((x) => x[0] <= 250).length >= l.length * 0.8 && (!ad.area || areasOf.has(ad.area))) out.spot = { ...beside(at(d[0][1]), name), approx: true, mark: d[0][1], why: `وسط الشارع: موقع تقريبي في وسط «${out.road.label}» عند «${d[0][1].n}» #${d[0][1].i}` };
      }
    }
    return out;
  }

  /** العنوان النهائي: بلا اسم الحي، فالحي في خانته (طلب مجيد 26/12) */
  function fullAddress(ad, area) {
    if (!ad.address) return '';
    const seg = ad.address.split('، ');
    for (let i = 0; i < seg.length; i++) {   // «حي الشريعة طابق ثاني» و«كازو الشارع العام»: الحي مقطع وحده
      const m = new RegExp(`^(?:حي\\s+)?(${loose(area || '-')})\\s+(?=(?:ال)?(?:شارع|طابق|نزلة|طلعة|دخلة|سوق|ساحة|دوار|بناء|كورنيش|أول|آخر|بداية|نهاية|مدخل)${W1})(.+)$`).exec(seg[i]);
      if (m) seg.splice(i, 1, m[1], m[2]);
    }
    const isA = (s) => normalize(s) === normalize(area) || areaOf(s) === area && normalize(s).split(' ').length <= normalize(area).split(' ').length;
    if (!area || area === 'قرى أخرى') return ad.address;
    const rest = seg.filter((s) => !isA(s));
    return rest.join('، ');
  }

  const general = (r) => { const w = normalize(r.address || '').replace(/(?:^|\s)(?:حماه|سوريا|حي|متجر الكتروني|مدينه)(?=\s|$)/g, ' ').trim(); return !w || w === normalize(r.area || '') || w === normalize(areaOf(r.address)); };

  /** هل عنوان الإعلان هو مكان البطاقة نفسه؟ 'same' | 'fill' (البطاقة بلا عنوان) | 'merge' (يكمّله) | 'other' (مكان آخر) */
  function place(r, ad, loc) {
    if (!ad.address && !ad.pin) return 'same';
    // «التتان» قسم من «غرب المشتل» (قول مجيد 27/12): اختلافهما ليس اختلاف مكان
    const whole = (a) => (a === 'التتان' ? 'غرب المشتل' : a);
    const ra = whole(r.area || areaOf(r.address)); const aa = whole(loc.area);
    const p = r.lat != null ? { lat: r.lat, lng: r.lng } : null; const q = loc.spot;
    const far = p && q ? metres(p, q) : null;
    if (ad.address && !general(r) && !(ra && aa && ra !== aa && !(CENTRE.has(ra) && CENTRE.has(aa)))) {   // العنوان نفسه مكتوباً: لا يغلبه بُعد دبوس
      const x = uniq(wordsOf(r.address)); const y = uniq(wordsOf(ad.address));
      if (y.length > 1 && y.every((w) => x.includes(w))) return 'same';
      if (x.length > 2 && x.every((w) => y.includes(w))) return 'merge';
    }
    if (general(r)) return ra && aa && ra !== aa && !(CENTRE.has(ra) && CENTRE.has(aa)) && !(far != null && far < 500) ? 'other' : 'fill';
    if (!ad.address) return far != null && far > 700 ? 'other' : 'same';
    const share = wordsOf(r.address).some((w) => w.length > 2 && !STOPW.has(w) && wordsOf(ad.address).includes(w));
    if ((!ra || !aa) && far == null && !share) return 'other';   // لا شيء يجمع العنوانين
    if (ra && aa && ra !== aa) {
      if (far != null) return far < 400 ? 'merge' : 'other';
      if (!(CENTRE.has(ra) && CENTRE.has(aa))) return 'other';
    }
    if (far != null && far > 700) return 'other';
    const a = uniq(wordsOf(r.address)); const b = uniq(wordsOf(ad.address));
    if (b.every((w) => a.includes(w))) return 'same';
    return 'merge';
  }

  const mergeAddress = (old, add) => {
    const a = new Set(wordsOf(old)); const b = new Set(wordsOf(add));
    if ([...a].every((w) => b.has(w))) return add;
    const extra = add.split('، ').filter((s) => { const w = wordsOf(s); return w.length && /(?:^| )[وب]?(?:جانب|بجانب|مقابل|خلف|قرب|فوق|تحت|بعد|قبل)(?: |$)/.test(s) && w.filter((x) => a.has(x)).length < w.length * 0.6; });
    return extra.length ? [old, ...extra].join('، ').slice(0, 400) : old;
  };

  const withNote = (r, lines) => [r.admin_note, ...lines].filter(Boolean).join('\n').slice(0, 6000);

  /** يقرر ما يُفعل بالإعلان: { action: 'new' | 'update' | 'none' | 'bad', row?, before?, body?, changes: [نصوص], hints: [{ name }], loc, why } */
  function plan(ad, near, { via = 'نص', excluded = new Set(), branch = '' } = {}) {
    const phones = ad.phones.filter((p) => !excluded.has(p)); const blocked = ad.phones.filter((p) => excluded.has(p));
    if (ad.phones.length && !phones.length) return { action: 'bad', why: 'كل أرقامه في «الأرقام المستبعدة»، فلم يُضف.' };
    const all = [...phones, ...ad.four];
    const loc = locate(ad, near);
    const address = fullAddress(ad, loc.area);
    // بلا رقم ولا اسم وفيه عنوان: يُضاف باسم نشاطه، فالعنوان نفسه يفيد الربط (قول مجيد 25/12)
    const known = ad.name || ad.category_id;   // عنوان وحده بلا نشاط ولا اسم ليس بطاقة
    if (!all.length && !(known && (ad.address || ad.map_url || ad.pin))) return { action: 'bad', loc, address, why: ad.name ? 'لم أجد رقماً ولا عنواناً في النص.' : 'لم أجد اسماً ولا رقماً في النص.' };

    // المنشور نفسه لُصق من قبل (بلا رقم يُعرف به): لا بطاقة ثانية
    const squash = (t) => String(t || '').replace(/\s+/g, '');
    const twin = !phones.length && squash(ad.raw).length > 40 && listings.find((r) => !tagged(r, 'مكرر') && squash(r.admin_note).includes(squash(ad.raw.slice(0, 800))));
    const unfilled = twin && !twin.address && !!address;   // البطاقة الأولى دخلت بلا عنوان: تُكمَّل
    if (twin && !unfilled) return { action: 'none', row: twin, changes: ['المنشور نفسه أُضيف من قبل'], hints: [], loc };
    let hits = all.length ? listings.filter((r) => (r.phones || []).some((p) => phones.includes(p))) : [];
    // بلا رقم: الاسم الكامل نفسه في الحي نفسه فقط
    // أو الاسم نفسه والعنوان نفسه تقريباً (ثلاثة أرباع كلمات الأقصر)، ولو كان الاسم غير مؤكد
    const sameSpot = (r) => { const x = uniq(wordsOf(r.address)); const y = uniq(wordsOf(ad.address)); const m = Math.min(x.length, y.length); return m >= 3 && x.filter((w) => y.includes(w)).length >= m * 0.75; };
    if (!phones.length && ad.name) hits = listings.filter((r) => r.status !== 'rejected' && !tagged(r, 'مكرر') && normalize(baseName(r.name)) === normalize(ad.name) && ((ad.sure && r.area && r.area === loc.area) || sameSpot(r)));
    const RANK = { same: 3, merge: 2, fill: 1, other: -4 }; const ST = { approved: 1, pending: 0.6, hidden: 0.2, rejected: 0 };
    const scored = hits.map((r) => { const pl = place(r, { ...ad, address: ad.address && address }, loc); return { r, pl, s: RANK[pl] + sameName(r.name, ad.name) * 3 + (r.phones || []).filter((p) => phones.includes(p)).length + ST[r.status] }; }).sort((a, b) => b.s - a.s || a.r.id - b.r.id);
    const top = scored[0];
    const moved = [];
    if (loc.note) moved.push(`🏘 ${day} ${loc.note}`);
    if (loc.loose.length) moved.push(`🧭 ${day} معالم في العنوان بلا بطاقة: ${uniq(loc.loose).join('، ')}`);
    const rawNote = ad.raw.slice(0, 800);
    if (unfilled) return update(twin, 'fill');

    // اسم آخر ونشاط آخر ولا عنوان يجمعهما («عيادة…» و«محل هدايا» بالرقم نفسه): بطاقة مستقلة لا تغيير اسم
    // اسم البطاقة القديمة مذكور في نص الإعلان نفسه: هي المقصودة ولو قُرئ للإعلان اسم أو تصنيف آخر
    const quoted = top && (() => { const w = uniq(wordsOf(baseName(top.r.name))); const t = new Set(wordsOf(ad.raw)); return w.length >= 2 && w.filter((x) => t.has(x)).length >= w.length * 0.6; })();
    const alien = top && !quoted && ad.name && !/^بلا اسم/.test(top.r.name) && top.r.category_id && ad.category_id && top.r.category_id !== ad.category_id && sameName(top.r.name, ad.name) < 0.5
      && (top.pl === 'fill' || !ad.address) && !(top.r.tags || []).some((t) => normalize(t) === normalize(ad.name));
    if (top && top.pl !== 'other' && !(alien && ad.sure)) return update(top.r, top.pl);

    // بطاقة جديدة، أو فرع لمحل رقمه موجود بعنوان آخر
    let name = ad.name || (ad.category_id ? (cats.find((c) => c.id === ad.category_id) || {}).name : '') || 'بلا اسم';
    let fam = null;
    if (top && (!ad.name || sameName(top.r.name, ad.name) >= 0.5)) {
      fam = top.r; name = ad.name && ad.sure ? ad.name : baseName(top.r.name);
    }
    // «فرع أول/ثاني» لا يدل على مكان: يُسمّى الفرع بحيّه
    const label = /^(?:ال)?(?:[أا]ول|ثاني|تاني|ثالث|رابع|رئيسي|جديد|\d)$/.test(ad.branch || '') ? '' : ad.branch;
    const tail = branch || label || ((fam || ad.isBranch) && loc.area) || '';
    if (tail && !normalize(name).includes(normalize(tail))) name = `${name} — فرع ${tail}`;
    const s = loc.spot;
    const note = [`📥 من إعلان (${via}) ${day}${ad.ocr ? ' — استُخرج من صورة، راجع الاسم والأرقام' : ''}`,
      top && `ℹ️ رقمه موجود أيضاً في #${top.r.id} «${top.r.name}» ${alien ? 'باسم ونشاط آخر' : `بعنوان آخر (${top.r.address || top.r.area || 'بلا عنوان'})`}`,
      blocked.length && `أرقام مستبعدة لم تُضف: ${blocked.join('، ')}`, ad.four.length && `✅ رقم رباعي ${ad.four.join('، ')}`, s && `📍 ${day} ${s.why}`, ...moved, rawNote].filter(Boolean).join('\n');
    const body = {
      name: name.slice(0, 160), category_id: (fam && fam.category_id) || ad.category_id, phones: all, area: loc.area || null, address: address || null,
      website: (safeUrl(ad.website) || '').slice(0, 300) || null, map_url: safeUrl(ad.map_url) || (s ? pinUrl(s) : null), lat: s ? s.lat : null, lng: s ? s.lng : null,
      tags: s && s.approx ? [APPROX] : [], status: 'pending', source: 'admin', admin_note: note,
    };
    return { action: 'new', body, loc, changes: [], hints: [], other: top ? top.r : null, fam };

    function update(r, pl) {
      const p = {}; const changes = []; const log = []; const hints = [];
      const duty = tagged(r, DUTY); const locked = tagged(r, 'مثبت') || tagged(r, ANCHOR);
      const set = (k, v, label, old) => { p[k] = v; changes.push(label); if (old) log.push(`${label} (كان: ${old})`); };
      const fresh = all.filter((x) => !(r.phones || []).includes(x));
      if (fresh.length) { p.phones = [...(r.phones || []), ...fresh]; changes.push(`أُضيف الرقم ${fresh.join('، ')}`); log.push(`أُضيف الرقم ${fresh.join('، ')}`); }
      let tags = [...(r.tags || [])];
      // الاسم: «الجديد (القديم)» والاسمان في الوسوم
      const nameless = !r.name || /^بلا اسم/.test(r.name);
      const inAddr = ad.name && normalize(r.address || '').includes(normalize(ad.name.split(' — ')[0]));   // معلم في عنوان البطاقة لا اسمها
      if (ad.name && !inAddr && (nameless || sameName(r.name, ad.name) < 0.5) && normalize(ad.name) !== normalize(r.name) && !tags.some((t) => normalize(t) === normalize(ad.name))) {
        const nn = nameless ? ad.name : `${ad.name} (${baseName(r.name)})`.slice(0, 160);
        if (ad.sure && !duty && !r.verified && (nameless || r.status !== 'approved')) { set('name', nn, `الاسم صار «${nn}»`, nameless ? '' : r.name); if (!nameless) tags = uniq([...tags, baseName(r.name)]); } else hints.push({ name: nn });
      }
      if (ad.address && !duty) {
        // عنوان عام في البطاقة («القصور») لا يُستبدل بسطر لا يذكره: يُكمَّل به ولا يُمحى
        const old = normalize(r.address || ''); const keeps = !old || old === normalize('حماة') || normalize(address).includes(old);
        const na = pl === 'fill' && keeps ? address : pl === 'fill' || pl === 'merge' ? mergeAddress(r.address, address) : r.address;
        if (na && na !== r.address) set('address', na, `العنوان صار «${na}»`, r.address);
      }
      if (!r.area && loc.area) set('area', loc.area, `الحي: ${loc.area}`);
      // الموقع: لا يُمسّ المثبّت ولا الارتكاز؛ ودبوس الإعلان يغلب التقريبي والفارغ والمخالف
      const s = loc.spot; const has = r.lat != null;
      if (s && !locked && !(duty && has)) {
        const d = has ? metres({ lat: r.lat, lng: r.lng }, s) : null;
        if (!has || (s.own && (tagged(r, APPROX) || d > 60))) {
          p.lat = s.lat; p.lng = s.lng; p.map_url = safeUrl(ad.map_url) || pinUrl(s);
          tags = tags.filter((t) => t !== APPROX && !(has && t === 'موقع-مؤكد')); if (s.approx) tags.push(APPROX);
          changes.push(has ? 'حُدّث الموقع' : s.approx ? 'وُضع له موقع تقريبي' : 'وُضع له موقع'); log.push(`📍 ${s.why}${has ? ` (كان: ${r.lat},${r.lng})` : ''}`);
        }
      } else if (s && s.own && locked && metres({ lat: r.lat, lng: r.lng }, s) > 60) changes.push('موقعه مثبّت فلم يُغيَّر');
      if (!p.map_url && safeUrl(ad.map_url) && !r.map_url) set('map_url', safeUrl(ad.map_url), 'أُضيف رابط الخريطة');
      // خانة الرابط قد تحوي أكثر من رابط: الموجود لا يُكتب ثانية، والجديد لا يمحو روابط المواقع الأخرى
      const web = (safeUrl(ad.website) || '').slice(0, 300);
      const bare = (u) => u.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
      const host = (u) => bare(u).split('/')[0];
      const links = String(r.website || '').split(/\s+/).filter(Boolean);
      if (web && !links.some((u) => bare(u) === bare(web))) {
        const all2 = [web, ...links.filter((u) => host(u) !== host(web))].join(' ');
        if (all2.length <= 300) set('website', all2, 'حُدّث الرابط', r.website);
      }
      if (!r.category_id && ad.category_id) set('category_id', ad.category_id, 'أُضيف التصنيف');
      if (tags.join('|') !== (r.tags || []).join('|')) p.tags = tags;
      const back = r.status === 'hidden' || r.status === 'rejected';
      if (back) { p.status = 'pending'; p.tags = (p.tags || tags).filter((t) => t !== 'قائمة-بحث'); changes.push('أُعيد إلى المرشحين'); log.push('أُعيد إلى المرشحين'); }
      if (!Object.keys(p).length) return { action: 'none', row: r, changes, hints, loc };
      const keep = back ? { admin_note: (r.admin_note || '').split('\n').filter((l) => !l.includes('🔎 قائمة البحث')).join('\n').trim() } : r;
      p.admin_note = withNote(keep, [`📋 ${day} من إعلان (${via}): ${log.join('؛ ') || changes.join('؛ ')}`, ad.four.length && !String(r.admin_note).includes('✅ رقم رباعي') ? `✅ رقم رباعي ${ad.four.join('، ')}` : '', ...moved]);
      const before = Object.fromEntries(Object.keys(p).map((k) => [k, r[k] ?? null]));
      return { action: 'update', row: r, body: p, before, changes, hints, loc };
    }
  }

  /** الإعلان بفروعه: كل فرع يُعامل عنواناً مستقلاً */
  const each = (ad) => (ad.branches.length > 1
    ? ad.branches.map((b) => ({ ...ad, branches: [], address: b.address, area: areaOf(b.address), phones: b.phones.length ? b.phones : ad.phones, branch: b.label, pin: null, map_url: '', isBranch: true }))
    : [ad]);

  return { parse, plan, locate, each, areaOf, categoryOf };
}
