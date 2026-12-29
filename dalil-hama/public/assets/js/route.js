// توزيع الإعلانات (شاشة «أضف»): يقسم ما لُصق إلى إعلانات، ويستخرج رقم كل إعلان وعنوانه وطريقه.
// دوال نصية بلا شاشة ولا اتصال، تُختبر بـ node. الوجهات نفسها من dest() في كل برنامج، فلا يُذكر هنا برنامج باسمه.
const DIGITS = { '٠': 0, '١': 1, '٢': 2, '٣': 3, '٤': 4, '٥': 5, '٦': 6, '٧': 7, '٨': 8, '٩': 9 };
const latin = (s) => String(s || '').replace(/[٠-٩]/g, (d) => DIGITS[d]).replace(/ـ/g, '').replace(/(?:[اأإ]رضي|هاتف)(\s*:?\s*)(\d{7})(?!\d)/g, 'أرضي$1013$2').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
// رابط واتساب يصير رقماً، فلا يُحسب إعلاناً ثانياً
const link = (s) => s.replace(/(?:https?:\/\/)?(?:wa\.me\/|(?:api|web)\.whatsapp\.com\/send\/?\?phone=)(?:\+|%2B|00)?(?:963)?0?(9\d{8})\S*/gi, '0$1');
const PHONE = /(?<!\d)(?:(?:\+|00)?963[ -]?0?9(?:[ -]?\d){8}|09(?:[ -]?\d){8}|0(?:13|33)[ -]?(?:[ -]?\d){7})(?!\d)/g;
const fix = (p) => p.replace(/\D/g, '').replace(/^(00)?963(?=0?9)/, '').replace(/^9/, '09').replace(/^033/, '013');
export const phonesOf = (t) => [...new Set((link(latin(t)).match(PHONE) || []).map(fix))];
export const mobileOf = (t) => phonesOf(t).find((p) => p.startsWith('09')) || '';

const HELLO = /^(?:السلام\s+و?عليكم(?:\s+ورحم[هة]\s+الله(?:\s+تعالى)?(?:\s+وبركات[هة])?)?(?:\s+(?:جميعا+|يا\s*جماع[ةه]))?|بسم\s*الله(?:\s+الرحمن\s+الرحيم)?(?:\s+ما\s*شاء\s*الله)?|ما\s*شاء\s*الله|توكلت على الله|يا\s*جبار(?:\s+يا\s*رب)?|يارب|(?:مساء|صباح)\s+الخير|من بعد [إا]ذن[^\n]*|تنويه|اعلان هام|إعلان هام)[\s:،,.!]*/;
// أول إعلان جديد بعد رقم الإعلان السابق
const START = /^(?:السلام\s+عليكم|بسم\s*الله|يا\s*جبار|(?:ا?ل?معروض\s+)?لل(?:بيع|بييع|إيجار|ايجار|آجار|اجار|أجار|تبديل)|مطلوب|مفقود|معروض|يوجد|موجود|عندي|بدي|غرف[ةه]|خزان[ةه]|براد|غسال[ةه]|غاز|صوبي|شق[ةه]|بيت|دكان|محل|أرض|ارض|سيارة|فرصة|عرض|هنالك|تركيب|من\s+مكتب|تعلن)/;
const TAIL = /^(?:و?واتس|و?وتس|و?وتساب|[إا]تصال|و?[أا]و\s|للتواصل|التواصل|تواصل|فقط|حصرا|مع العلم|العنوان|عنوان|الموقع|نقط[ةه]|بالتعليقات|ملاحظ[ةه]|@|#)/;
// بداية إعلان ثانٍ داخل قطعة لا رقم في أولها: تحية أو «للبيع» أول السطر بعد كلام كافٍ
const AGAIN = /^(?:السلام\s+عليكم|بسم\s*الله|يا\s*جبار|لل(?:بيع|بييع|إيجار|ايجار|آجار|اجار|أجار)|هنالك|من\s+مكتب|تعلن)/;
// «للبيع مستعمل بـ…» سطر سعر، و«موجود بحماة الحاضر» سطر مكان: كلاهما تتمة للإعلان لا إعلان جديد
const PRICE = /^لل(?:بيع|بييع)\s+(?:(?:ال)?مستعمل|ب\s|بسعر|فقط|\d)/;
const PLACE = /^(?:موجود|متواجد)[ةه]?\s+[^\n]{0,8}(?:حما|حي\s|شارع|الحاضر|طريق)/;
const SKIP = /^(?:رقم المنشور|(?:ال)?عرض رقم|و?ترقبوا|و?نستقبل|https?(?:\s|$)|مرخص|متواجد|موجود صور|موجودة بحما|[إا]ذا\s|وانت|عم تدور|[أا]عتذر|التجمع|العنوان|الموقع|يوجد شحن|لو سمحت$)/;
const bare = (l) => l.replace(/[^\p{L}\p{N}#@\s]/gu, ' ').replace(/\s+/g, ' ').trim();

/** يقسم النص إلى إعلانات: كل إعلان ينتهي برقمه وما يتبعه (العنوان، واتس…). سطر «---» يفصل حتماً */
export function splitAds(raw) {
  const out = [];
  for (const part of link(latin(raw)).replace(/\r/g, '').replace(/^\[?\d{1,2}[/.]\d{1,2}[^\]\n]{0,25}[\]-]\s*[^:\n]{1,40}:\s*/gm, '\n---\n').split(/^\s*[-=*_~]{3,}\s*$/m)) {
    let from = 0; const hits = [...part.matchAll(PHONE)];
    for (let i = 0; i < hits.length; i++) {
      const end = hits[i].index + hits[i][0].length; const next = hits[i + 1];
      const gap = part.slice(end, next ? next.index : part.length);
      // رقمان متتاليان لإعلان واحد
      if (next && bare(gap).length < 32 && !gap.split('\n').some((l) => START.test(bare(l)))) continue;
      // رقم ثانٍ لا يفصله عن الأول إلا «أو للتواصل عبر الواتساب»
      if (next && gap.split('\n').every((l) => { const b = bare(l); return !b || (!b.startsWith('#') && b.length < 70 && !START.test(b) && TAIL.test(b)); })) continue;
      let at = end; let stop = false;
      const lines = gap.split(/(?<=\n)/);
      for (const [n, l] of lines.entries()) {
        const b = bare(l); const greet = b.replace(HELLO, '');
        const glued = b.length > 40 ? l.search(/(?<=\S)(?<!\s)لل(?:بيع|إيجار|ايجار|اجار|آجار)|(?<=\S\s.*)لل(?:بيع|إيجار|ايجار|اجار|آجار)/) : -1;
        if (glued > 0 && TAIL.test(b)) { if (b.startsWith('#')) at += glued; stop = true; break; }
        if (PLACE.test(b)) { at += l.length; continue; }
        if (START.test(b) || (b && greet !== b)) { stop = true; break; }
        if (!b || TAIL.test(b) || (n === 0 && b.length < 14) || !next && b.length) { at += l.length; continue; }
        stop = true; break;
      }
      if (!stop && !next) at = part.length;
      out.push(part.slice(from, at)); from = at;
    }
    out.push(part.slice(from));
  }
  const seen = new Set();
  const more = out.flatMap((t) => {
    const parts = ['']; let size = 0;
    for (const l of t.split(/(?<=\n)/)) {
      if (size > 60 && AGAIN.test(bare(l)) && !PRICE.test(bare(l))) { parts.push(''); size = 0; }
      parts[parts.length - 1] += l; size += bare(l).length;
    }
    return parts;
  });
  // قطعة لا شيء فيها غير الرقم تتبع ما قبلها
  for (let i = more.length - 1; i > 0; i--) if (phonesOf(more[i]).length && bare(more[i]).replace(/[^\p{L}]/gu, '').length < 6) { more[i - 1] += more[i]; more.splice(i, 1); }
  return more.map((t) => t.replace(/\n{3,}/g, '\n\n').trim()).filter((t) => {
    const key = bare(t).replace(/\s/g, '');
    if (key.length < 6 || seen.has(key)) return false;
    seen.add(key); return true;
  });
}

/** عنوان قصير: أول جملة تصف الغرض، بلا تحية ولا رقم ولا سعر */
export function titleOf(t, max = 60) {
  for (const l of latin(t).split('\n')) {
    let s = bare(l.replace(PHONE, ' ').replace(/[_]/g, ' ').replace(/#/g, ' ').replace(/[/]/g, ' / ')).replace(/\s+/g, ' ').trim();
    for (let i = 0; i < 3; i++) s = s.replace(HELLO, '').trim();
    s = s.replace(/^(?:معروض\s+)?للبيي?ع\s*(?:فقط)?\s*/, '').replace(/^من بيت\s*/, '')
      .split(/\s(?:السعر|بسعر|سعر|للتواصل|التواصل|تواصل|للاستفسار|للحجز|اتصال|واتس|وتس|على الرقم|عالرقم)(?=\s|$)/)[0].trim();
    s = s.replace(/^لو سمحت\s+/, '');
    if (SKIP.test(s) || /^(?:السعر|بسعر|سعر|للتواصل|التواصل|تواصل|اتصال|واتس|وتس)(?:\s|$)/.test(s) || s.replace(/[^\p{L}]/gu, '').length < 4) continue;
    if (s.length > max) s = s.slice(0, max + 1).replace(/\s+\S*$/, '');
    return s;
  }
  return '';
}

const JUNK = /^(?:و?ترقبوا|و?نستقبل\s+(?:كاف[ةه]|جميع|كل)|و?[أا]و\s+للتواصل|للتواصل|التواصل|تواصل|للاستفسار|و?اتصال|و?واتس|و?وتس|و?رابط)/;
/** نص الإعلان للنشر: بلا تحية ولا رقم ولا رابط ولا وسوم ولا عبارات ترويج */
export function noteOf(t) {
  const out = [];
  for (const l of link(latin(t)).split('\n')) {
    let s = l.replace(PHONE, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/[#_]/g, ' ').replace(/[^\p{L}\p{N}\p{M}\s.,،؛:;()/%+×x*"«»!؟?$-]/gu, ' ').replace(/\s+/g, ' ').trim();
    const b = bare(s); if (!b || !b.replace(HELLO, '').trim() || (b.length < 45 && JUNK.test(b))) continue;
    for (let i = 0; i < 3; i++) s = s.replace(HELLO, '').trim();
    s = s.replace(/^[\s.,،:/-]+|[\s،,:/-]+$/g, ''); if (s) out.push(s);
  }
  return out.join('، ').replace(/([.!؟:؛])، /g, '$1 ') || String(t).trim();
}

/** أهو الإعلان المنشور نفسه؟ صاحب المكتب ينشر إعلانات كثيرة برقم واحد، فلا يكفي الرقم: أغلب كلمات المنشور في النص */
export function sameAd(ad, text) {
  const words = (s) => bare(latin(s).replace(/[_#]/g, ' ')).split(' ').filter((w) => w.length > 2 || /\d/.test(w));
  const w = [...new Set(words(`${ad.title || ''} ${ad.note || ''}`))]; if (!ad.title || w.length < 2) return true;
  const have = new Set(words(text)); return w.filter((x) => have.has(x)).length / w.length >= 0.6;
}

const CITIES = [['دمشق', 'دمشق|الشام'], ['حلب', 'حلب'], ['حمص', 'حمص'], ['اللاذقية', 'اللاذقي[ةه]'], ['طرطوس', 'طرطوس'], ['إدلب', '[إا]دلب'], ['درعا', 'درعا'], ['السويداء', 'السويداء?'], ['القنيطرة', 'القنيطر[ةه]'],
  ['دير الزور', 'دير الزور'], ['الرقة', 'الرق[ةه]'], ['الحسكة', 'الحسك[ةه]'], ['بيروت', 'بيروت'], ['لبنان', 'لبنان']]
  // «طريق حلب» و«شارع حمص» أحياء في حماة لا سفر
  .map(([n, re]) => [n, new RegExp(`(?<!(?:طريق|شارع|حي|دوار|كراج|مفرق|ساح[ةه]|باب|جسر)\\s)(?<!\\p{L})(?:و|ل|ب|لل)?(?:${re})(?!\\p{L})`, 'u')]);
const place = (s) => (/^حما[ةه](?!\p{L})/u.test(s) ? 'حماة المدينة' : (CITIES.find(([, re]) => re.test(s)) || [s])[0]);
/** «من حماة إلى دمشق» ← {from, to}. وبلا «من» (كلام مكاتب السفر والشحن): الوجهة ما ذُكر من المحافظات */
export function tripOf(t) {
  const b = bare(latin(t));
  const m = b.match(/(?:^|\s)من\s+(\S+(?:\s\S+)?)\s+(?:إلى|الى|على|ع)\s+(\S+(?:\s\S+)?)/);
  const said = m && !/\d|الساع[ةه]|صباح|مساء|السبت|[اأ]حد|[اإ]ثنين|الثلاثاء|[اأ]ربعاء|الخميس|الجمع[ةه]|حما[ةه] و|سنوات|عمر/.test(`${m[1]} ${m[2]}`);
  const from = said ? place(m[1]) : '';
  const all = /(?:جميع|كل|كاف[ةه]|سائر)\s+(?:ال)?(?:محافظات|المناطق السوري[ةه])|حما[ةه]\s+وخارجها|خارج\s+(?:حما[ةه]|المحافظ[ةه])/.test(b);
  const far = all ? ['جميع المحافظات'] : CITIES.map(([n, re]) => [n, b.search(re)]).filter(([n, at]) => at >= 0 && n !== from).sort((x, y) => x[1] - y[1]).map(([n]) => n);
  const to = said && place(m[2]) === 'حماة المدينة' ? 'حماة المدينة' : far.slice(0, 5).join('، ') || (said ? place(m[2].split(' ')[0]) : '') || (/مطار/.test(b) ? 'المطارات' : '');
  return { from, to };
}

/** إعلان محل أو خدمة ثابتة: له بطاقة في الدليل، ولو ناسب بوابة أيضاً */
const SHOP = /(?:^|\s)(?:مكتب|سفريات|معرض|مركز|ورش[ةه]|شرك[ةه]|مؤسس[ةه]|عياد[ةه]|مطعم|ملبوسات|[أا]زياء|[أا]حذي[ةه]|صيدلي[ةه]|متجر|هدايا|مأكولات|بقالي[ةه]|مشغل|مغسل[ةه]|صيان[ةه]|تصليح|تركيب|تنجيد|نشتري|خدم[ةه]|نستلم|للمستعمل|للمفروشات|للاتصالات|جمل[ةه]\s+ومفرق|عندنا|لدينا|ضمن حما[ةه]|توصيل)(?=\s|$)/;
// «عدة مطعم للبيع» بيع أغراض لا محل
const GEAR = /(?:^|\s)(?:عد[ةه]|معدات|ديكور(?:ات)?)\s+(?:ال)?(?:مطعم|محل|كافي[ةه]|صالون|مخبز|فرن|معمل|ورش[ةه]|عياد[ةه])/;
const PRIVATE = /(?:^|\s)(?:شق[ةه]|بيت|حوش|قبو|ملحق|مفقود|ضاع|لقيت|من المالك|من صاحب)(?=\s|$)/;
export const isShop = (t) => { const b = bare(latin(t)).replace(/_/g, ' ').replace(/#/g, ''); return SHOP.test(b) && !GEAR.test(b) && !(PRIVATE.test(b) && !/(?:^|\s)مكتب\s/.test(b)); };
