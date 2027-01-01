// «المطابقات» في إدارة الدليل (طلب مجيد 30/12): يقرن كل طلب بالعرض المناسب من إعلانات البوابات، لتبلّغ الطرفين بواتساب.
// قراءة فقط من دوال الإدارة (souq وdarb وshahn وamal) بلا جدول ولا دالة جديدة. ما أُرسل أو تُجوهل يُحفظ في الجهاز وفي settings.match_done (للإدارة وحدها) فلا يعود من جهاز آخر.
import { esc, formatPhone, normalize, telHref, toLatinDigits, waHref } from '/assets/js/core.js';

const SITE = 'https://dalil-hama.majid.cfd';
export const BOARDS = {
  souq: { label: '🛒 بيع وشراء وإيجار', page: '/souq/', want: 'صاحب الطلب', offer: 'العارض' },
  lost: { label: '🔍 مفقود وموجود', page: '/souq/', want: 'صاحب المفقود', offer: 'من وجده' },
  darb: { label: '🚗 رفيق الدرب', page: '/darb/', want: 'المسافر', offer: 'صاحب السيارة' },
  shahn: { label: '📦 اشحنلي', page: '/shahn/', want: 'صاحب البضاعة', offer: 'صاحب السيارة' },
  amal: { label: '💼 عمل', page: '/amal/', want: 'صاحب العمل', offer: 'الباحث عن عمل' },
};

// كلمات لا تدل على شيء بعينه
const STOP = new Set(('للبيع بيع شراء للشراء اشتري نشتري ايجار للايجار اجار للاجار استئجار مطلوب مفقود موجود ضايع ضاع وجدنا لقينا بدي محتاج بحاجه يبحث ابحث عن عمل شغل وظيفه عامل عمال موظف موظفين شاب شباب بنت بنات صبيه سيده '
  + 'منشتري مشتري قياس جميع انواع منزل منزلي منزليه بيت ادوات اغراض تسويق طقم كامل كامله خصم عرض عروض قديم قديمه عاطل عاطله مستلزمات مخلفات نحو معلم فني صانع كوادر خبره مع من الي علي في او ثم كل غير جديد جديده مستعمل مستعمله نظيف نظيفه نضيف بحاله ممتازه ممتاز جيده جيد شبه اصلي سعر السعر للتواصل تواصل واتساب واتس خاص حماه المدينه سوريه سوريا يلزمنا يلزم لدينا يوجد متوفر قطع قطعه نوع صغير صغيره كبير كبيره محل').split(' ').map(normalize));
// واو العطف تلتصق بالكلمة («وعجانة»): تُحسب الكلمة بها ودونها
export const words = (...s) => new Set(normalize(s.filter(Boolean).join(' ')).split(' ')
  .flatMap((w) => (w.length > 3 && w[0] === 'و' ? [w, w.slice(1)] : [w]))
  .map((w) => w.replace(/^(?:وال|بال|لل|ال)(?=..)/, '').replace(/(?:ات|ين|ون)(?=$)/, '').replace(/ه$/, ''))
  .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w)));
const shared = (a, b) => [...a].filter((w) => b.has(w));
/** الأغراض التي يسمّيها العنوان: أول كلمة دالّة، وما عُطف عليها بالواو («عجانة وفرن»).
 *  كلمة لاحقة وصفٌ لا غرض: «مغسلة مع خلاط نحاس» ليست نحاساً. و«غرفة نوم» غير «غرفة ضيوف» */
export function items(title) {
  // «جرة غاز» غير «الغاز» (الفرن)
  if (/^جره /.test(normalize(title))) return new Set([/غاز/.test(normalize(title)) ? 'جره غاز' : 'جره']);
  const raw = normalize(title).split(' '); const out = new Set(); let first = true;
  raw.forEach((w, i) => {
    const joined = w.length > 3 && w[0] === 'و';
    const k = [...words(joined ? w.slice(1) : w)][0];
    if (!k || !(first || joined)) return;
    first = false;
    const next = k === 'غرف' && [...words(raw[i + 1] || '')][0];
    out.add(next ? `${k} ${next}` : k);
  });
  return out;
}
// الكلمة كما كتبها صاحبها، لا جذرها
const spelled = (title, stems) => title.replace(/(^|\s)و(?=\S{3})/g, '$1').split(/\s+/).filter((w) => stems.some((s) => [...words(w.replace(/^و(?=...)/, ''))][0] === s.split(' ')[0])).join('، ') || stems.join('، ');
// مشترٍ للتالف لا يُعرض عليه الجديد
const BROKEN = /عاطل|خربان|معطل|محروق|خرد|تالف|سكراب/;
// «دفعة واحدة»: لا يُعرض على من يطلب قطعة منها
const LOT = /دفعه واحده|جمله واحده|كامله واحده/;
const WHOLE = /بضاع|سوبرماركت|ماركت|بقالي/;
// «عفش بيت» و«أدوات منزلية»: دفعة أغراض لا غرض بعينه
const HOUSE = /عفش|(?:اغراض|ادوات) منزلي/;

// الأماكن خارج المدينة وما يُفهم من النص
const PLACES = [['مطار', /مطار/], ['دمشق', /دمشق|الشام/], ['حلب', /حلب(?!وني)/], ['بيروت', /بيروت|لبنان/], ['عمّان', /عمان|الاردن/], ['تركيا', /تركيا|معابر|معبر|باب الهوي|اعزاز/],
  ['حمص', /حمص/], ['طرطوس', /طرطوس/], ['اللاذقية', /اللاذقيه/], ['إدلب', /ادلب/], ['سلمية', /سلميه/], ['مصياف', /مصياف/], ['محردة', /محرده/], ['السقيلبية', /السقيلبيه/]];
const places = (a) => {
  const t = normalize(`${a.from} ${a.to} ${a.note || ''}`).replace(/طريق (?:حلب|حمص|دمشق|مصياف|سلميه|محرده)/g, ' ');
  return new Set(PLACES.filter(([, re]) => re.test(t)).map(([n]) => n));
};
/** يعيد سبب التوافق أو '' */
function route(w, o) {
  if (!w.daily && !o.daily && w.day && o.day && Math.abs(Date.parse(w.day) - Date.parse(o.day)) > 86400000) return '';
  // صاحب سيارة يعمل لكل الوجهات أو داخل حماة كلها (طلب مجيد 31/12): يقابل كل مسافر على هذا النطاق
  if (/جميع|كل المحافظات/.test(o.to)) return 'يعمل لكل الوجهات';
  const p = places(w); const q = places(o);
  // الخانتان الفارغتان تُحفظان «حماة المدينة»، فمن سمّى مدينة في ملاحظته ليس داخلياً
  if (o.from === 'حماة المدينة' && o.to === 'حماة المدينة' && !w.outer && !p.size && !q.size) return 'يعمل داخل حماة';
  if (p.size || q.size) {
    const hit = shared(p, q);
    // المطار وحده لا يكفي إن سمّى الطرفان مدينتين مختلفتين
    const cities = (s) => new Set([...s].filter((x) => x !== 'مطار'));
    if (!hit.length || (cities(p).size && cities(q).size && !shared(cities(p), cities(q)).length)) return '';
    return `المكان: ${hit.join('، ')}`;
  }
  const hit = shared(words(w.from, w.to), words(o.from, o.to));
  return hit.length ? `المنطقة: ${hit.join('، ')}` : '';
}

// نوع العقار من أول كلمة تدل عليه: «مكتب طابق رابع» مكتب لا شقة، و«شقة» و«بيت» و«منزل» سكن واحد
const ESTATE = [/شق[ةه]|شقق|طابق|(?<![\u0621-\u064A])(?:بيت|بيوت|دار|منزل|منازل|حوش|فيلا)(?![\u0621-\u064A])|غرف\S* (?:كبيره |كبيرة )?وصالون/, /محل|دكان/, /[أا]رض|محضر|مزرع/, /مكتب/, /مستودع|قبو/, /غرف[ةه]/];
const estateKind = (t) => ESTATE.map((re, i) => [t.search(re), i]).filter(([at]) => at >= 0).sort((a, b) => a[0] - b[0])[0]?.[1] ?? -1;
// فروق جوهرية وحدها (طلب مجيد 30/12: دون تشديد). من يشتري المستعمل لا يُعرض عليه محل أو تفصيل أو جديد
const USED = /مستعمل|من البيت|بدها شغل|نشتري/;
const NEW = /^(?:تفصيل|تسويق|معرض)|معرض |مفروشات|(?<![\u0621-\u064A])جديد/;
const CARPET = [/ستاو/, /تسعاو/, /طنعشاو/];
function differs(w, o) {
  const wt = normalize(`${w.title} ${w.note || ''}`); const ot = normalize(`${o.title} ${o.note || ''}`);
  if (USED.test(wt) && NEW.test(normalize(o.title))) return true;
  if (/سجاد/.test(wt)) {
    const sizes = (t) => CARPET.map((re) => re.test(t));
    const q = sizes(wt); const h = sizes(ot);
    if (q.includes(true) && h.includes(true) && !q.some((x, i) => x && h[i])) return true;
    if (/صوف/.test(wt) && !/صوف/.test(ot)) return true;
  }
  return /براد واجه/.test(wt) && !/واجه/.test(ot);
}
// تدقيق 31/12: مشتري المستعمل لا يُعرض عليه عرض محل، ولا ما هو خارج المحافظة
const SHOP = /(?<![\u0621-\u064A])(?:ال)?(?:عرض|عروض|تفصيل|معرض|تصافي)|راس السنه|الكميه/;
const FAR = /حلب|دمشق|حمص|ادلب|طرطوس|اللاذقيه/;
// السكن المطلوب: عدد الغرف (المذكور أو أكثر بواحدة) والطابق والفرش
const ROOMS = [[/غرفت(?:ان|ين)/, 2], [/(?:ثلاث|تلات|تلت) غرف/, 3], [/اربع غرف/, 4], [/خمس غرف/, 5]];
export function rooms(t) {
  const n = t.match(/(\d+) ?غرف/); if (n) return +n[1];
  const w = ROOMS.find(([re]) => re.test(t)); if (w) return w[1];
  return /غرفه/.test(t) ? 1 : 0;
}
// الطابق المذكور: 0 أرضي، 1 أول… و-1 غير مذكور. «أول شارع كذا» ليس طابقاً
const FLOORS = [[/ارضي/, 0], [/(?:طابق )(?:ال)?اول|اول فني/, 1], [/(?:طابق )(?:ال)?ثان|ثاني فني|تاني (?:فني|طابق)/, 2], [/(?:طابق )(?:ال)?ثالث|ثالث فني/, 3], [/(?:طابق )(?:ال)?رابع|رابع فني/, 4], [/قبو/, 0.5]];
const floor = (t) => { const f = FLOORS.find(([re]) => re.test(t)); return f ? f[1] : -1; };
const dunum = (t) => { const m = t.match(/(\d+)(?: (\d+))? ?دونم/); return m ? [+m[1], +(m[2] || m[1])] : null; };
const textOf = (a) => normalize(toLatinDigits(`${a.title} ${a.note || ''}`));
function unfit(w, o) {
  const wt = textOf(w); const ot = textOf(o);
  if (estateKind(w.title) === 0) {
    if ((/(?<!فوق ال)قبو/.test(ot) || /ملحق/.test(normalize(o.title))) && !/قبو|ملحق/.test(wt)) return true;
    if (/طالبات/.test(ot) !== /طالبات/.test(wt)) return true;
    const need = rooms(wt); const has = rooms(ot); const f = floor(wt); const g = floor(ot);
    if (need && has && !(has >= need && (has <= need + 1 || /علي الاقل|فما فوق/.test(wt)))) return true;
    if (f >= 0 && f !== g) return true;   // من سمّى الطابق لا يقابله عرض لا يذكره
    if (/صالون/.test(wt) && !/صالون|صاله/.test(ot) && has) return true;
    if (f >= 1 && /عربي/.test(ot)) return true;
    // عرض بلا تفاصيل لا يقابل طلباً محدداً
    if ((need || f >= 0) && !has && !(f >= 0 && f === g)) return true;
    if (/مفروش/.test(wt) !== /مفروش/.test(ot)) return true;
    if (/ع[ظض]م|هيكل/.test(wt) && !/ع[ظض]م|هيكل|سبر/.test(ot)) return true;
    if (/(?:علي ال|^| )ع[ظض]م/.test(ot) && !/ع[ظض]م|هيكل/.test(wt)) return true;
  }
  // الطريق المسمّى يلزم، والمساحة بالدونم قريبة من المطلوب
  const road = wt.match(/طريق (\S+)/); if (road && !ot.includes(road[1])) return true;
  const a = dunum(wt); const b = dunum(ot);
  if (a && (!b || b[1] < a[0] * 0.7 || b[0] > a[1] * 1.3)) return true;
  return /ارض/.test(normalize(w.title)) && /مزرع/.test(normalize(o.title));
}
// من سمّى طرازاً للسيارة لا يُعرض عليه غيره
const MODELS = ['سابا', 'ريو', 'افانتي', 'فيرنا', 'سورنتو', 'سانتافي', 'ماكس كروز', 'سيراتو', 'اكسنت', 'النترا', 'لانسر', 'كورولا'];
const otherModel = (w, o) => { const want = MODELS.filter((m) => textOf(w).includes(m)); return want.length > 0 && !want.some((m) => textOf(o).includes(m)); };

// من طلب حياً بعينه لا يقابله إلا عرض يذكره
const sameArea = (w, o) => w.area === 'حماة المدينة' || normalize(`${o.area} ${o.title} ${o.note || ''}`).includes(normalize(w.area));
// «عدة مطعم» تقابل طلب العجانة والمخمر والفرن ولو لم تشترك معه بكلمة
// «محضرة طعام» جهاز بيت لا معدة فرن (1/1)
const KITCHEN = /عده (?:مطعم|مطاعم|فرن|افران|معجنات|حلويات)|عجان|مخمر|خفاق/;
const kitchen = (a) => KITCHEN.test(normalize(`${a.title} ${a.note || ''}`));
// قاموس الأغراض: الشيء الواحد بأسمائه، فـ«دواوين» تقابل «ديوانان» و«جرة غاز» غير «غاز» الطبخ
const THINGS = [['غرفة نوم', /غرف\S* (?:\S+ )?(?:ال)?نوم/], ['غرفة ضيوف', /غرف\S* ضيوف|نوم وضيوف/], ['ديوان', /ديوان|دواوين/], ['خزانة', /خزان[هة](?! (?:احذيه|حديد))|خزاين|(?:^|\s)و?(?:ال)?خزن(?= |$)(?! مطبخ)/], ['خزنة', /(?:^|\s)و?(?:ال)?خزنه(?= |$)/], ['خزن مطبخ', /خزن مطبخ/], ['خزانة حديد', /خزان[هة] حديد/],
  ['ماكينة قهوة', /اكسبريس|اسبريسو|(?:ماكينه|مكنه) (?:ال)?قهوه/], ['ماكينة خياطة', /(?:ماكينه|مكنه) (?:ال)?خياطه/], ['ماكينة تغليف', /تغليف|تعبيه/],
  ['جرة غاز', /جر[هة] غاز|جرار غاز/], ['غاز', /(?:^|\s)و?(?:غاز|بوتوغاز)(?= |$)/], ['غسالة', /غسال/], ['فريزة', /فريز/],
  ['براد', /براد/], ['مكيف', /مكيف/], ['كمبيوتر', /كمبيوتر|لابتوب|حاسوب/], ['مولدة', /مولده/], ['أظان نحاس', /اظان|قازان نحاس/], ['أنتيكا', /انتيك/],
  ['سجاد', /(?<!لمامه )(?<!\S)سجاد/], ['بطارية', /بطاري/], ['خردة', /خرد|سكراب/], ['حلابة', /حلاب/], ['تراكتور', /تراكتور|جرار زراعي/], ['أغراض منزلية', /عفش|جميع (?:ال)?اغراض|(?:اغراض|ادوات) منزلي|اغراض (?:ال)?مستعمل/]];
// غاز التدفئة والجرة ليسا غاز الطبخ
const HEAT = /(?:جر[هة]|جرار|دفايه|مدفاه|مدافي|صوب\S*|غيزر|سخان) غاز/g;
const things = (t) => THINGS.filter(([n, re]) => re.test(n === 'غاز' ? t.replace(HEAT, ' ') : t)).map(([n]) => n);
// من كلامه «برادات محروقة» في الملاحظة لا يريد السليم منها
const BROKEN_WORD = /\S+ (?:عاطل|خربان|معطل|محروق|تالف)\S*/g;
// مشتري المستعمل: من البيوت، لا من محل أو تاجر
const BUYER = /مستعمل|من البيت|(?:بدها|بحاجه) شغل|نشتري|^شراء|للشراء|عفش|^مطلوب غرف نوم/;
const FIRM = /كفال|مكفول|مركز|معرض|محل |عروض|راس السنه|ليومين|كميه محدوده/;   // بائع تاجر ولو قال «مستعمل»
const DEALER = /شرك[هة]|انتاج|للمفروشات|(?:ال)?معرض|تفصيل|جمله|وكيل|^غرف نوم|خصم|كفاله|بكل المقاسات|تشكيله/;
const LIKE_NEW = /اخت الجديد|اخو الجديد|مستعمل/;
const COLD_SHOW = /واجه|كولا|اجبان|بوظه|مكتبه|عرض/;
// مشتري الحديد والصوف والنحاس تاجر خردة: لا يُعرض عليه جهاز شغال (تدقيق 31/12 الثاني)
const SCRAP = /خرد|سكراب|حديد|بلاستيك|صوف/;
const REPAIR = /صيان|بدها شغل|بحاجه شغل|تحتاج/;
// كلمة عامة لا تكفي وحدها: «ماكينة» التغليف غير «ماكينة» القهوة
const VAGUE = new Set(['ماكينه', 'مكنه', 'جهاز', 'غرف', 'فرن', 'عده', 'مجموع', 'معدات', 'باب', 'لوح', 'سياره'].map((w) => [...words(w)][0]));
const headOf = (t) => t.split(/ مع /)[0];   // «طرنبة غسيل مع مولدة» طرنبة لا مولدة
const style = (t) => [/تركي/.test(t), /حموي/.test(t)];
function goods(w, o) {
  const rent = (d) => d === 'rent' || d === 'loan';
  if (rent(w.deal) !== rent(o.deal)) return '';
  if (w.cat === 'estate' || o.cat === 'estate') {
    const k = estateKind(w.title);
    return w.cat === o.cat && k >= 0 && k === estateKind(o.title) && sameArea(w, o) && !unfit(w, o) ? `عقار من النوع نفسه، ${o.area}` : '';
  }
  const wt = normalize(w.title); const ot = normalize(o.title); const wa = textOf(w); const oa = textOf(o); const oh = headOf(ot);
  if ((w.cat === 'car') !== (o.cat === 'car')) return '';
  if (FAR.test(normalize(o.area || '')) && !FAR.test(wa.replace(/حمصي\S*/g, ' '))) return '';
  // التالف والخردة لمن يطلبها وحده، ومن يطلب التالف لا يُعرض عليه السليم
  if (BROKEN.test(ot) && !BROKEN.test(wa)) return '';
  if (BROKEN.test(wt) && !BROKEN.test(oa)) return '';
  if (SCRAP.test(wt) && BUYER.test(wa) && !BROKEN.test(oa) && !SCRAP.test(ot) && !REPAIR.test(oa) && !/نحاس/.test(ot)) return '';
  if (LOT.test(oa)) return WHOLE.test(wa) ? 'البضاعة كاملة' : '';
  if (w.cat === 'car') {
    if (otherModel(w, o)) return '';
    const hit = shared(items(w.title), items(o.title));
    return hit.length ? `الغرض: ${spelled(w.title, hit)}` : '';
  }
  if (BUYER.test(wa) && !BROKEN.test(wt) && !LIKE_NEW.test(oa) && (DEALER.test(oa) || SHOP.test(oa) || /جديد/.test(ot))) return '';
  if (BUYER.test(wa) && /(?:^| )جدد(?: |$)/.test(ot)) return '';
  if (BUYER.test(wa) && !BROKEN.test(wt) && (o.trader || FIRM.test(oa))) return '';
  const [wT, wH] = style(wa); const [oT, oH] = style(oa); if (wT !== wH && oT !== oH && wT !== oT) return '';
  if (/براد/.test(ot) && COLD_SHOW.test(ot) && !COLD_SHOW.test(wa)) return '';
  if (differs(w, o) && !COLD_SHOW.test(ot)) return '';
  if (/براد واجه/.test(wt) && !/واجه|كولا|اجبان/.test(ot)) return '';
  const wants = things(`${wt} | ${normalize(toLatinDigits(w.note || '')).replace(BROKEN.test(wt) ? /$^/ : BROKEN_WORD, ' ')}`);
  const hit = shared(new Set(wants.length ? wants : things(wa)), new Set(things(BROKEN.test(ot) ? oa : oh)));
  if (hit.length) return `الغرض: ${hit.join('، ')}`;
  if (kitchen(w) && kitchen(o) && !/محضره/.test(ot) && /عجان|مخمر|خفاق|(?:ال)?فرن|افران|معجنات|حلويات/.test(oa)) return 'معدات مطاعم وأفران';
  // ما ليس في القاموس: الغرض الذي يسمّيه العنوان
  if (things(wa).length || (w.cat !== o.cat && w.cat !== 'other' && o.cat !== 'other')) return '';
  const same = shared(items(w.title), items(o.title));
  if (!same.length || (same.every((x) => VAGUE.has(x)) && shared(words(w.title, w.note), words(o.title)).length <= same.length)) return '';
  return `الغرض: ${spelled(w.title, same)}`;
}
// المفقود والموجود: نوع الغرض نفسه من العنوان، لا كلمة عابرة في الشرح
const LOST_KIND = [['موبايل', /موبايل|جوال|تلفون|هاتف|بوكو|ايفون|سامسونج/], ['محفظة أو جزدان', /جزدان|محفظ|شنط|شنت|حقيب/], ['أوراق', /هوي[هة]|جواز|اوراق|دفتر|شهاد|رخص/], ['مفاتيح', /مفتاح|مفاتيح/],
  ['دراجة أو متور', /متور|دراج|موتور|بسكليت/], ['ذهب', /ذهب|خاتم|اسوار|سوار|حلق|عقد/], ['مال', /مبلغ|مال|مصاري|نقود/], ['حيوان', /قط[هة]|كلب|طير|حمام|ببغاء|خروف/], ['شخص', /طفل|ولد|بنت|رجل|امرا/]];
const lostKind = (a) => (LOST_KIND.find(([, re]) => re.test(normalize(a.title))) || [''])[0];
const thing = (w, o) => {
  const k = lostKind(w); const q = lostKind(o);
  if (k || q) return k === q ? `الغرض: ${k}` : '';
  const hit = shared(words(w.title), words(o.title)); return hit.length ? `كلمة مشتركة: ${hit.join('، ')}` : '';
};

// العمل: طالب العامل يقابله من يبحث عن وظيفة، لا ورشة أو محل يعرض خدمته (كلاهما عارض)
const SERVICE = /ورش[هة]|تفصيل|صالون (?!حلاقه)|مركز|تركيب|تعهد|جاهزون|تشطيب|تمديد|ديكور|تسويق|صيانه/;
const JOBS = [['حراسة', /حراس|ناطور|نطار/], ['سائق وتوصيل', /سايق|توصيل|شوفير/], ['معجنات وفرن', /معجنات|لحم بعجين|خباز|(?:^|\s)فرن/], ['خياطة', /خياط|درزه|حبكه/],
  ['نجارة أثاث', /نجار(?! باطون)|موبيليا/], ['نجارة باطون', /نجار\S* (?:ال)?باطون/], ['صب باطون', /صب\S* (?:ال)?باطون|عمال باطون/], ['حدادة', /حداد/], ['ميكانيك', /ميكانيك/], ['كهرباء', /كهرب/], ['دهان', /دهان/], ['بلاط', /بلاط|سيراميك/], ['تنظيف', /تنظيف/], ['عتالة', /عتال|تحميل/], ['قصاب ومشاوي', /قصاب|شك كباب|مشاوي|ملحمه/], ['حلاقة', /حلاق/], ['تمريض', /ممرض|تمريض/], ['تدريس', /مدرس|معلمه/], ['مبيعات', /مبيعات|كاشير/]];
const PLAIN = new Set(['صب باطون', 'تنظيف', 'عتالة']);   // يكفيه من يقبل أي عمل
const jobs = (t) => JOBS.filter(([, re]) => re.test(t)).map(([n]) => n);
function trade(w, o) {
  const wt = textOf(w); const ot = textOf(o);
  if (/عايله/.test(normalize(o.title)) && /شاب|شبان|شباب/.test(normalize(w.title))) return '';
  if (SERVICE.test(ot) && !/ورش[هة]/.test(normalize(w.title))) return '';
  // ما في عنوان الطلب هو العمل المطلوب، والشرح لمن لم يسمّ عنوانُه عملاً
  const need = jobs(normalize(w.title)).length ? jobs(normalize(w.title)) : jobs(wt);
  // من يطلب معلماً أو خبرة لا يقابله من لا يذكرها
  const skilled = /معلم(?!ه)|خبره|شيف/;
  if (skilled.test(wt) && !skilled.test(ot)) return '';
  const hit = shared(new Set(need), new Set(jobs(ot)));
  if (hit.length) return `العمل: ${hit.join('، ')}`;
  if (/اي (?:شغل|عمل)/.test(ot) && !/صالون|حلاق/.test(ot) && need.every((j) => PLAIN.has(j)) && /^(?:مطلوب )?(?:شاب|شبان|شباب|عمال|عامل)/.test(normalize(w.title))) return 'يقبل أي عمل';
  const same = shared(words(w.title), words(o.title));
  return same.length && !need.length ? `العمل: ${same.join('، ')}` : '';
}

// إعلان وُضع في الجهة الخطأ لا يُقابَل: عرض عنوانه «مطلوب»، وطلب عنوانه «للبيع»، ومسوّق يعرض خدمته
const ASKS = /^(?:مطلوب|نشتري|شراء|اشتري|بدي|ابحث|يلزم)/;
const misplacedWant = (a) => (/للبيع/.test(normalize(a.title)) && !ASKS.test(normalize(a.title))) || /تسويق/.test(normalize(a.title));
const misplacedOffer = (a) => ASKS.test(normalize(a.title)) || /^تسويق/.test(normalize(a.title));

/** وقت النشر: في السوق والعمل at تاريخ؛ وفي رفيق الدرب واشحنلي دقائق اليوم، فيُقدَّر من تاريخ الانتهاء (30 يوماً) ثم رقم الإعلان */
const when = (a) => (typeof a.at === 'string' && Date.parse(a.at)) || (a.until ? Date.parse(a.until) - 30 * 86400000 + a.id : a.id);
// عرض المحل الجديد (نايس هوم) إعلان لمحله لا يُقابَل (مجيد 1/1): ما له عرض على بطاقة في «عروض»، وليس في إعلانات
// البطاقة ما يدل على المستعمل. ومحل المستعمل والعقار يبقيان.
export function shopAds(souq, offers) {
  const byId = new Map(souq.map((a) => [a.id, a]));
  const cards = new Map();
  for (const o of offers) { const a = byId.get(o.s || o.a); if (o.c && a && a.kind === 'offer' && a.cat !== 'estate') cards.set(o.c, [...(cards.get(o.c) || []), a]); }
  return new Set([...cards.values()].filter((l) => !l.some((a) => /مستعمل|نظيف|من البيت|اخت الجديد|اخو الجديد|شغال|بحاله|مكسور/.test(textOf(a)))).flat().map((a) => a.id));
}
/** أزواج الطلب والعرض [{ key, board, why, want, offer }] من الإعلانات المنشورة، الأحدث أولاً، وزوج واحد لكل رقمين */
export function findPairs({ souq = [], darb = [], shahn = [], amal = [], offers = [] }) {
  const out = [];
  // من له ستة أغراض معروضة، أو ثلاثة من النوع نفسه، تاجر لا صاحب بيت
  const count = {}; for (const a of souq) if (a.status === 'live' && a.kind === 'offer' && a.cat !== 'estate') count[a.phone] = (count[a.phone] || 0) + 1;
  const same = {}; for (const a of souq) if (a.status === 'live' && a.kind === 'offer') for (const t of things(normalize(a.title))) { const k = `${a.phone}:${t}`; same[k] = (same[k] || 0) + 1; if (same[k] >= 3) count[a.phone] = 9; }
  const shop = shopAds(souq, offers);
  const goodsAds = souq.filter((a) => !shop.has(a.id)).map((a) => ({ ...a, trader: count[a.phone] >= 6 }));
  const pair = (board, list, isWant, isOffer, test) => {
    const live = list.filter((a) => a.status === 'live');
    const offers = live.filter((a) => isOffer(a) && !misplacedOffer(a));
    for (const w of live.filter((a) => isWant(a) && !misplacedWant(a))) for (const o of offers) {
      if (w.phone === o.phone) continue;
      const why = test(w, o);
      if (why) out.push({ key: `${board}:${w.id}:${o.id}`, board, why, want: w, offer: o });
    }
  };
  pair('souq', goodsAds, (a) => a.kind === 'want', (a) => a.kind === 'offer', goods);
  pair('lost', souq, (a) => a.kind === 'lost' && a.deal === 'lost', (a) => a.kind === 'lost' && a.deal === 'found', thing);
  pair('darb', darb, (a) => a.kind === 'want', (a) => a.kind === 'offer', route);
  pair('shahn', shahn, (a) => a.kind === 'load', (a) => a.kind === 'truck', route);
  pair('amal', amal, (a) => a.kind === 'need', (a) => a.kind === 'seek', trade);
  const at = (m) => Math.max(when(m.want), when(m.offer));
  const one = new Map();
  for (const m of out.sort((a, b) => at(b) - at(a))) if (!one.has(pairKey(m))) one.set(pairKey(m), m);
  return [...one.values()];
}
/** مقابلة يطلبها مجيد بين إعلان طلب وبطاقات من الدليل (مجيد 1/1: فضلات الفري ← منتجو الفري): settings.match_cards = { رقم إعلان السوق: [أرقام بطاقات] } */
export function cardPairs(souq, links = {}, cardsList = []) {
  const byId = new Map(cardsList.map((c) => [c.id, c]));
  return souq.filter((a) => a.status === 'live' && a.kind === 'want').flatMap((w) => (links[w.id] || []).map((id) => byId.get(id)).filter((c) => c && c.phones?.[0])
    // الرقم السالب يميّز البطاقة عن أرقام الإعلانات
    .map((c) => ({ key: `souq:${w.id}:c${c.id}`, board: 'souq', why: 'من بطاقات الدليل', want: w, offer: { id: -c.id, card: true, kind: 'offer', title: c.name, area: c.area || '', phone: c.phones[0] } })));
}
/** بطاقة واحدة لمن يقابله عدة أطراف، طالباً كان أو عارضاً (مجيد 1/1):
 *  { key, board, why, hub: 'want'|'offer', want, offer, all: [أزواج] }؛ hub هو الطرف الواحد ورسالته فيها أرقام الجميع */
export function cards(pairs, log = {}) {
  let open = pairs.filter((m) => !isDone(m, log));
  let closed = pairs.filter((m) => isDone(m, log) && !(log[`d:${pairKey(m)}`] > 0));
  const out = []; const node = (m, h) => `${m.board}:${h}:${m[h].id}`;
  while (open.length) {
    // العرض الذي يطلبه أكثر من واحد يُجمع على صاحبه أولاً (غرفة النوم)، ثم يُجمع الباقي على الطالب.
    // العدّ يشمل ما رُوسل، فلا تتفكك البطاقة بعد أول رسالة
    const n = {}; for (const m of [...open, ...closed]) n[node(m, 'offer')] = (n[node(m, 'offer')] || 0) + 1;
    const top = open.filter((m) => n[node(m, 'offer')] > 1).sort((a, b) => n[node(b, 'offer')] - n[node(a, 'offer')])[0];
    const hub = top ? 'offer' : 'want'; const first = top || open[0];
    const k = node(first, hub);
    const mine = open.filter((m) => node(m, hub) === k);
    const past = closed.filter((m) => node(m, hub) === k);
    open = open.filter((m) => !mine.includes(m));
    closed = closed.filter((m) => !past.includes(m));
    // من رُوسل من الطرفين يبقى سطره ظاهراً ما دام في البطاقة غيره
    const all = [...mine, ...past];
    out.push({ ...first, key: k, hub, all, why: all.length > 1 ? `${first.why} · يقابله ${all.length}` : first.why });
  }
  return out.sort((a, b) => pairs.indexOf(a.all[0]) - pairs.indexOf(b.all[0]));
}
export const findMatches = (ads) => cards(findPairs(ads));

// البحث: كل كلمات السؤال في أحد الإعلانين (الغرض والمكان والملاحظة والرقم)
const plain = (s) => normalize(toLatinDigits(s));
export function hit(m, query) {
  const text = plain((m.all || [m]).flatMap((x) => [x.want, x.offer]).map((a) => [a.title, a.from, a.to, a.area, a.goods, a.note, a.phone].filter(Boolean).join(' ')).join(' '));
  return plain(query).split(' ').every((w) => text.includes(w));
}

// لكل طرف رسالته (طلب مجيد 31/12): «راسل» يُنهي ذلك الطرف وحده ويبقى الآخر، ولا تنتهي البطاقة إلا بمراسلة الطرفين أو بـ«لا تناسب».
// السجل { 's:want|offer:لوحة:رقم الطالب:رقم العارض': أُرسل للطرف، 'd:…': أُخفي الزوج، 'p:رقم': رُوسل من قبل }، والقيمة وقت، والسالب إلغاء. الأحدث يغلب عند الدمج بين الأجهزة.
const MAX = 12;
export const pairKey = (m) => `${m.board}:${m.want.phone}:${m.offer.phone}`;
export const sentTo = (m, k, log) => log[`s:${k}:${pairKey(m)}`] > 0;
export const isDone = (m, log) => log[`d:${pairKey(m)}`] > 0 || (sentTo(m, 'want', log) && sentTo(m, 'offer', log));
export const merge = (a, b) => { const out = { ...a }; for (const [k, v] of Object.entries(b || {})) if (Math.abs(v) > Math.abs(out[k] || 0)) out[k] = v; return out; };
/** ما فيه رقم أُرسل له من قبل يأتي بعد غيره (أولوية ثانية) */
export function rank(list, log) {
  const half = (m) => (m.all || [m]).some((x) => sentTo(x, 'want', log) || sentTo(x, 'offer', log));   // بقي طرف: تأتي أولاً
  const again = (m) => (half(m) ? -1 : log[`p:${m.want.phone}`] > 0 ? 2 : log[`p:${m.offer.phone}`] > 0 ? 1 : 0);
  return [...list].sort((a, b) => again(a) - again(b));
}

// عنوان الطلب يبدأ بـ«مطلوب» دائماً، فلا يبدو الطرفان عارضين
const title = (board, a) => (board === 'darb' || board === 'shahn' ? `من ${a.from} إلى ${a.to}`
  : (a.kind === 'want' || a.kind === 'need') && !/مطلوب|نشتري|شراء/.test(a.title) ? `مطلوب: ${a.title}` : a.title);
const detail = (a) => [a.area, a.goods, a.price ? `${Number(a.price).toLocaleString('en-US')} ل.س` : '', a.note].filter(Boolean).join('، ');
// ما يقال لكل طرف: من نحن، ولماذا وصلته الرسالة
const WHY = {
  souq: { want: 'وجدنا من يعرض ما تبحث عنه', offer: 'وجدنا من يبحث عما تعرضه' },
  lost: { want: 'وجدنا إعلاناً عن شيء وُجد، وقد يكون هو ما فقدته', offer: 'وجدنا من يبحث عن شيء فقده، وقد يكون هو ما وجدته' },
  darb: { want: 'وجدنا سيارة قد تناسب مشوارك', offer: 'وجدنا من يبحث عن مقعد على طريقك' },
  shahn: { want: 'وجدنا سيارة قد تنقل بضاعتك', offer: 'وجدنا بضاعة تحتاج إلى نقل على طريقك' },
  amal: { want: 'وجدنا من يبحث عن عمل وقد يناسب طلبك', offer: 'وجدنا صاحب عمل قد يناسبك طلبه' },
};
const intro = `السلام عليكم ورحمة الله،\nمعك دليل حماة «بين يديك»، دليل خدمي يسهّل الحصول على أرقام وعناوين نشاطات حماة.`;
const outro = `تنبيه: المطابقة مبنية على نص الإعلانين، فاسأل عن التفاصيل.\n\nالدليل يعرّف الطرفين ببعضهما فقط، ولا يطلب الأجر إلا من الله ﷻ.\n\n⭐ بعض من خدماتنا الأخرى:\n📖 أرقام وعناوين حماة والصيدليات المناوبة\n🛒 البيع والشراء والإيجار\n💼 العمل والوظائف\n🚗 رفيق الدرب والسفر\n🚚 اشحنلي لنقل البضائع\n\n🔗 ${SITE}/`;
const mineOf = (board, me) => (title(board, me) === 'من حماة المدينة إلى حماة المدينة' ? (me.note || '').slice(0, 60) : title(board, me));
const infoOf = (board, a) => [title(board, a), detail(a)].filter((x) => x && x !== 'من حماة المدينة إلى حماة المدينة').join('\n');

/** رسالة لأحد الطرفين فيها إعلان الآخر ورقمه */
export function message(m, side) {
  const other = m[side === 'want' ? 'offer' : 'want'];
  // صاحب البطاقة لم ينشر إعلاناً: يُخاطَب بنشاطه
  if (side === 'offer' && m.offer.card) return `${intro}\n\nنكتب لك بخصوص نشاطك «${m.offer.title}» المذكور في الدليل: وجدنا من يطلب شيئاً قد يكون عندك.\n\n📌 الإعلان (${BOARDS[m.board].want}):\n${infoOf(m.board, other)}\n📞 للتواصل معه مباشرة: ${other.phone}\n\n${outro}`;
  return `${intro}\n\nنكتب لك بخصوص إعلانك «${mineOf(m.board, m[side])}»: ${WHY[m.board][side]}.\n\n📌 الإعلان (${BOARDS[m.board][side === 'want' ? 'offer' : 'want']}):\n${infoOf(m.board, other)}\n📞 للتواصل معه مباشرة: ${other.phone}\n\n${outro}`;
}
/** رسالة واحدة للطرف الواحد فيها كل من يقابله وأرقامهم */
export function messageAll(list, hub = 'want') {
  const { board } = list[0]; const other = hub === 'want' ? 'offer' : 'want';
  // رابط واتساب محدود الطول: اثنا عشر إعلاناً مختصراً على الأكثر
  const short = (a) => { const t = (infoOf(board, a) || title(board, a)).replace(/\n/g, '، '); return t.length > 95 ? `${t.slice(0, 94)}…` : t; };
  const lines = list.slice(0, MAX).map((m, i) => `📌 ${i + 1}) ${short(m[other])}\n📞 ${m[other].phone}`).join('\n\n');
  const found = hub === 'want' ? 'وجدنا أكثر من إعلان قد يناسبك' : 'وجدنا أكثر من شخص قد يناسبه ما تعرضه';
  return `${intro}\n\nنكتب لك بخصوص إعلانك «${mineOf(board, list[0][hub])}»: ${found}، وتواصلك مع أصحابها مباشرة:\n\n${lines}${list.length > MAX ? `\n\nوغيرها: ${SITE}${BOARDS[board].page}` : ''}\n\n${outro}`;
}

export function mount(kit) {
  const { api, toast, errMsg } = kit;
  const LOG = 'dh:match:log'; const REMOTE = '/rest/v1/settings?key=eq.match_done&select=value';
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* التخزين ممتلئ: تبقى نسخة الذاكرة والخادم */ } };
  let log = read(LOG, {});
  const put = (more) => { log = merge(merge(read(LOG, {}), log), more); write(LOG, log); };
  const done = (m) => (m.all || [m]).every((x) => isDone(x, log));
  // الحفظ على الخادم: يُدمج مع ما كتبه جهاز آخر، ويبقى أحدث 4000
  let saving = Promise.resolve();
  const save = () => { saving = saving.then(async () => {
    const [row] = await api(REMOTE, { quiet: true });
    put(row && row.value);
    const value = Object.fromEntries(Object.entries(log).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 4000));
    await api('/rest/v1/settings?on_conflict=key', { method: 'POST', quiet: true, body: { key: 'match_done', value, is_public: false }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
  }).catch(() => { /* بلا اتصال: يُعاد مع أول ضغطة أو فتح */ }); return saving; };
  // من لم يُراسل الطرفُ الواحد بأرقامهم بعد
  const unsent = (c) => c.all.filter((m) => !isDone(m, log) && !sentTo(m, c.hub, log));
  const otherOf = (c) => (c.hub === 'want' ? 'offer' : 'want');
  // الطرف الواحد: رسالة بكل الأرقام. وغيره: كل رقم بزره
  const send = (c, k, key) => {
    const now = Date.now(); const list = k === c.hub ? unsent(c) : c.all.filter((m) => m.key === key); if (!list.length) return;
    put({ [`p:${list[0][k].phone}`]: now, ...Object.fromEntries(list.map((m) => [`s:${k}:${pairKey(m)}`, now])) }); save();
  };
  /** «لا تناسب» تُخفي البطاقة كلها، و«أعدها» تعيدها بطرفيها */
  const hide = (c, on = true) => {
    const now = Date.now() * (on ? 1 : -1);
    put(Object.fromEntries(c.all.flatMap((m) => (on ? ['d:'] : ['d:', 's:want:', 's:offer:']).map((k) => [k + pairKey(m), now])))); save();
  };
  // ما أُرسل أو أُخفي في الإصدارات السابقة على هذا الجهاز
  const adopt = (pairs) => {
    const old = read('dh:match', null); const sent = read('dh:match:sent', null); if (!old && !sent) return;
    const more = {};
    for (const m of pairs) { const s = (old || {})[m.key]; if (s && (s.x || s.want || s.offer)) more[`d:${pairKey(m)}`] = 1; }
    for (const k of Object.keys((sent && sent.pairs) || {})) more[`d:${k}`] = 1;
    for (const k of Object.keys((sent && sent.phones) || {})) more[`p:${k}`] = 1;
    put(more);
  };

  let cache = null; let at = 0;
  async function load(fresh) {
    if (!fresh && cache && Date.now() - at < 30000) return cache;
    at = Date.now();
    cache = (async () => {
      const boards = ['souq', 'darb', 'shahn', 'amal'];
      // بوابة محذوفة أو متعطلة لا تمنع الباقي
      const got = await Promise.all(boards.map((b) => api(`/rest/v1/rpc/${b}_admin`, { method: 'POST', body: { p_act: 'ads', p_arg: {} } }).then((r) => r.ads).catch(() => null)));
      if (got.every((x) => !x)) throw new Error('تعذّر تحميل الإعلانات');
      const [row] = await api(REMOTE, { quiet: true }).catch(() => []);
      put(row && row.value);
      const [shop] = await api('/rest/v1/settings?key=eq.offers&select=value', { quiet: true }).catch(() => []);
      const [picked] = await api('/rest/v1/settings?key=eq.match_cards&select=value', { quiet: true }).catch(() => []);
      const links = picked?.value || {}; const ids = [...new Set(Object.values(links).flat())];
      const chosen = ids.length ? await api(`/rest/v1/listings?select=id,name,area,phones&status=eq.approved&id=in.(${ids.join(',')})`, { quiet: true }).catch(() => []) : [];
      const pairs = [...cardPairs(got[0] || [], links, chosen || []), ...findPairs({ ...Object.fromEntries(boards.map((b, i) => [b, got[i] || []])), offers: shop?.value?.items || [] })];
      adopt(pairs);
      if (Object.keys(log).some((k) => !row || !row.value || Math.abs(log[k]) > Math.abs(row.value[k] || 0))) save();
      return pairs;
    })();
    cache.catch(() => { cache = null; });
    return cache;
  }
  // العروض الجديدة وحدها تظهر لمن رُوسل من قبل، وفي آخر القائمة
  const todoOf = (pairs) => rank(cards(pairs, log), log);
  const open = async (fresh) => todoOf(await load(fresh));

  // الطرف الذي رُوسل يبقى ظاهراً بتفاصيله (مجيد 1/1: كل مطابقة عملية شراء مستقلة)
  const person = (board, k, a, text, sent, { label = '', attr = '', x = '', short = false } = {}) => `<div style="margin-top:8px"><p style="margin:0">${label ? `<small class="muted">${label}${sent ? ' · ✓ أُرسلت' : ''}</small><br>` : ''}<b>${esc(title(board, a))}</b>${detail(a) ? `<br><small>${esc(detail(a))}</small>` : ''}${!label && sent ? ' <small class="muted">✓ أُرسلت</small>' : ''}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px"><a class="btn ${sent ? 'btn-soft' : 'btn-primary'}" ${sent ? '' : `data-wa="${k}" ${attr} `}href="${esc(waHref(a.phone, text))}" target="_blank" rel="noopener">${sent ? 'راسله ثانية' : short ? 'راسل' : `راسل ${BOARDS[board][k]}`}</a><a class="btn btn-soft" href="${esc(telHref(a.phone))}"><bdi dir="ltr">${esc(formatPhone(a.phone))}</bdi></a>${x}</div></div>`;
  const sides = (c) => {
    const over = done(c); const { hub, board } = c; const other = otherOf(c); const many = c.all.length > 1;
    const list = over ? [] : unsent(c);
    // رسالة الطرف الواحد فيها كل الأرقام المقابلة، ومنها من رُوسل (مجيد 1/1)
    const text = many ? messageAll(c.all, hub) : message(c, hub);
    const head = person(board, hub, c[hub], text, !list.length, { label: `${BOARDS[board][hub]}${many ? ` · رسالة واحدة فيها ${Math.min(c.all.length, MAX)} أرقام` : ''}` });
    const rows = c.all.map((m) => person(board, other, m[other], message(m, other), over || isDone(m, log) || sentTo(m, other, log), {
      label: many ? '' : BOARDS[board][other],
      attr: `data-p="${esc(m.key)}"`, short: many,
      x: many && !over && !isDone(m, log) ? `<button class="btn btn-ghost" type="button" data-one="${esc(m.key)}" style="margin-inline-start:auto;padding-inline:12px" aria-label="لا يناسب">✕</button>` : '',
    })).join('');
    return `${head}${many ? `<p class="muted" style="margin:12px 0 0;border-top:1px solid var(--line, #ddd);padding-top:8px">يقابله ${c.all.length}، كلٌّ برسالته:</p>` : ''}${rows}`;
  };

  const card = (m) => `<div class="panel" data-key="${esc(m.key)}"><p style="margin:0"><b>${BOARDS[m.board].label}</b> · <small class="muted">${esc(m.why)}</small></p>${sides(m)}
        <p style="margin:10px 0 0"><button class="btn btn-ghost" type="button" data-x>${done(m) ? 'أعدها إلى القائمة' : 'لا تناسب، أخفها'}</button></p></div>`;
  /** نقرة على بطاقة: «راسل» يُنهي طرفه وحده، ثم يُعاد الرسم بالترتيب نفسه فلا تقفز البطاقة من مكانها */
  const act = (e, list, redraw) => {
    const box = e.target.closest('[data-key]'); if (!box) return;
    const wa = e.target.closest('[data-wa]'); const one = e.target.closest('[data-one]'); if (!wa && !one && !e.target.closest('[data-x]')) return;
    const c = list().find((x) => x.key === box.dataset.key && done(x) === !!box.closest('details')); if (!c) return;
    if (wa) send(c, wa.dataset.wa, wa.dataset.p); else if (one) hide({ all: c.all.filter((m) => m.key === one.dataset.one) }); else hide(c, !done(c));
    setTimeout(redraw, wa ? 300 : 0);
  };
  const keep = (list, order) => { const at = (m) => { const i = order.indexOf(m.key); return i < 0 ? 1e6 : i; }; const out = [...list].sort((a, b) => at(a) - at(b)); order.splice(0, order.length, ...out.map((m) => m.key)); return out; };

  // فور إضافة إعلان من الإدارة: تُعرض مطابقاته ورسائلها الجاهزة دون انتظار
  async function added(board, id) {
    let all; try { all = await load(true); } catch { return; }
    const pairs = all.filter((m) => (m.board === 'lost' ? 'souq' : m.board) === board && (m.want.id === id || m.offer.id === id) && !isDone(m, log));
    const order = []; let list = keep(todoOf(pairs), order);
    if (!list.length) { toast('نُشر، ولا يقابله إعلان الآن'); return; }
    write('dh:match:seen', [...read('dh:match:seen', []), ...list.flatMap(keysOf)].slice(-2000));
    if (document.querySelector('.sheet')) { toast(`🔔 وجدنا ${list.length} مطابقة: انظر «المطابقات»`); return; }
    const sh = kit.openSheet(`🔔 وجدنا ${list.length} مطابقة`, '<div data-list></div>');
    const box = sh.querySelector('[data-list]');
    const draw = () => { list = keep(todoOf(pairs), order); box.innerHTML = list.map(card).join('') || '<p class="muted">انتهت المطابقات.</p>'; };
    draw();
    box.onclick = (e) => act(e, () => list, draw);
  }

  let tab = ''; let query = '';
  async function view(el) {
    let all;
    try { all = await load(true); } catch (e) {
      el.innerHTML = `<div class="empty"><h3>تعذّر التحميل</h3><p>${esc(errMsg(e))}</p><button class="btn btn-soft" type="button">إعادة المحاولة</button></div>`;
      el.querySelector('button').onclick = () => view(el); return;
    }
    if (!location.hash.startsWith('#match')) return;
    const from = new URLSearchParams(location.hash.split('?')[1] || '').get('b');   // من بوابة «مطابقات» في أحد البرامج
    if (from !== null) { tab = from; history.replaceState(null, '', '#match'); }
    const GATES = [['', '🤝', 'الكل'], ['souq', '🛒', 'السوق'], ['lost', '🔍', 'مفقود'], ['darb', '🚗', 'الدرب'], ['shahn', '📦', 'اشحنلي'], ['amal', '💼', 'العمل']];
    let shown = []; const order = [];
    const draw = () => {
      if (!location.hash.startsWith('#match')) return;
      const todo = keep(todoOf(all), order); const up = new Set(todo.flatMap((c) => c.all.map((m) => m.key)));   // ما ظهر في بطاقة مفتوحة لا يتكرر
      const old = cards(all.filter((m) => isDone(m, log) && !up.has(m.key)));
      shown = [...todo, ...old];
      const list = todo.filter((m) => !tab || m.board === tab);
      kit.gates(GATES.map(([k, ic, l]) => [k, ic, l, todo.filter((m) => !k || m.board === k).length]), tab, (k) => { tab = k; draw(); window.scrollTo(0, 0); });
      const ask = 'Notification' in window && Notification.permission === 'default';
      el.innerHTML = `<input class="input" type="search" data-q placeholder="ابحث: غرض أو حي أو رقم" value="${esc(query)}" style="margin-bottom:10px">
        <p class="muted" data-none hidden>لا نتيجة لهذا البحث.</p>
        ${ask ? '<p><button class="btn btn-gold" type="button" data-notify>🔔 فعّل إشعار الجهاز</button></p>' : ''}
        <p class="muted" style="font-size:13px">المطابقة بالكلمات والمكان، فاقرأ الإعلانين قبل المراسلة. الرسالة تُفتح في واتساب ولك أن تعدّلها.</p>
        ${list.map(card).join('') || '<div class="empty"><h3>لا مطابقات الآن</h3></div>'}
        ${old.length ? `<details class="panel"><summary><b>المنتهية (${old.length})</b></summary>${old.map(card).join('')}</details>` : ''}`;
      filter();
    };
    // يخفي ما لا يوافق البحث دون إعادة رسم، فلا تضيع لوحة المفاتيح
    const filter = () => {
      let n = 0;
      for (const c of el.querySelectorAll('[data-key]')) {
        const m = shown.find((x) => x.key === c.dataset.key && done(x) === !!c.closest('details'));
        if (!m) continue;
        c.hidden = !hit(m, query); if (!c.hidden) n++;
      }
      const old = el.querySelector('details'); if (old && query) old.open = true;
      const none = el.querySelector('[data-none]'); if (none) none.hidden = !query || n > 0;
    };
    draw();
    el.oninput = (e) => { if (e.target.matches('[data-q]')) { query = e.target.value; filter(); } };
    el.onclick = (e) => {
      if (e.target.closest('[data-notify]')) { Notification.requestPermission().then(() => draw()); return; }
      act(e, () => shown, draw);
    };
  }

  const keysOf = (c) => c.all.map((x) => x.key);
  const head = (c) => title(c.board, c[c.hub]);
  // إشعار بالجديد وحده: مرة لكل مطابقة
  async function announce() {
    let list; try { list = await open(true); } catch { return; }
    const seen = new Set(read('dh:match:seen', []));
    const fresh = list.filter((m) => keysOf(m).some((k) => !seen.has(k)));
    if (!fresh.length) return;
    write('dh:match:seen', [...seen, ...fresh.flatMap(keysOf)].slice(-2000));
    const text = fresh.length === 1 ? `${BOARDS[fresh[0].board].label}: ${head(fresh[0])}` : `${fresh.length} مطابقات جديدة`;
    toast(`🔔 مطابقة: ${text}`);
    if ('Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
      navigator.serviceWorker.ready.then((r) => r.showNotification('دليل حماة: طلب وعرض متوافقان', { body: text, tag: 'dh-match', dir: 'rtl', lang: 'ar', icon: '/assets/img/admin-apple-touch.png', data: { url: '/admin/#match' } })).catch(() => {});
    }
  }
  let timer;
  const ready = () => { announce(); timer = timer || setInterval(announce, 180000); };

  const task = () => [{ href: '#match', n: 0, rank: 1, label: 'مطابقات طلب وعرض', hint: 'بلّغ الطرفين', icon: 'check', load: () => open().then((l) => l.length) }];
  // بنود «الوارد»: فيدخل عددها في الشارة الحمراء
  const inbox = () => open(true).then((l) => l.map((m) => ({
    at: new Date(when(m.want)).toISOString(), tag: 'مطابقة', phone: m[m.hub].phone, title: `${BOARDS[m.board].label}: ${head(m)}`,
    text: `يقابله: ${title(m.board, m[m.hub === 'want' ? 'offer' : 'want'])} · ${m.why}`,
    acts: [['open', 'افتح وبلّغ', true], ['x', 'لا تناسب']],
    run: async (k) => {
      if (k === 'open') { tab = m.board; location.hash = 'match'; return false; }
      hide(m); return true;
    },
  })));
  return { view, task, inbox, ready, added };
}
