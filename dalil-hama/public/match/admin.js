// «المطابقات» في إدارة الدليل (طلب مجيد 30/12): يقرن كل طلب بالعرض المناسب من إعلانات البوابات، لتبلّغ الطرفين بواتساب.
// قراءة فقط من دوال الإدارة (souq وdarb وshahn وamal) بلا جدول ولا دالة جديدة. ما أُرسل أو تُجوهل يُحفظ في هذا الجهاز.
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
const spelled = (title, stems) => title.split(/\s+/).filter((w) => stems.some((s) => [...words(w.replace(/^و(?=...)/, ''))][0] === s.split(' ')[0])).join('، ') || stems.join('، ');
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
  if (o.from === 'حماة المدينة' && o.to === 'حماة المدينة' && !w.outer) return 'يعمل داخل حماة';
  const p = places(w); const q = places(o);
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
const ESTATE = [/شق[ةه]|طابق|(?<![\u0621-\u064A])(?:بيت|دار|منزل|حوش|فيلا)(?![\u0621-\u064A])/, /محل|دكان/, /[أا]رض|محضر|مزرع/, /مكتب/, /مستودع|قبو/, /غرف[ةه]/];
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
    if (/صوف/.test(wt) && /مخمل/.test(ot) && !/صوف/.test(ot)) return true;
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
const textOf = (a) => normalize(toLatinDigits(`${a.title} ${a.note || ''}`));
function unfit(w, o) {
  const wt = textOf(w); const ot = textOf(o);
  if (estateKind(w.title) === 0) {
    const need = rooms(wt); const has = rooms(ot);
    if (need && !(has >= need && has <= need + 1)) return true;
    if (/ارضي/.test(wt) ? !/ارضي/.test(ot) : /طابق اول/.test(wt) && !/ارضي|طابق اول|اول فني/.test(ot)) return true;
    if (/مفروش/.test(wt) && !/مفروش|فرش/.test(ot)) return true;
  }
  // أرض بالدونم لا تقابلها مزرعة أو قطعة بالأمتار
  return /دونم/.test(wt) && !/دونم/.test(ot) || /ارض/.test(normalize(w.title)) && /مزرع/.test(normalize(o.title));
}
// من سمّى طرازاً للسيارة لا يُعرض عليه غيره
const MODELS = ['سابا', 'ريو', 'افانتي', 'فيرنا', 'سورنتو', 'سانتافي', 'ماكس كروز', 'سيراتو', 'اكسنت', 'النترا', 'لانسر', 'كورولا'];
const otherModel = (w, o) => { const want = MODELS.filter((m) => textOf(w).includes(m)); return want.length > 0 && !want.some((m) => textOf(o).includes(m)); };

// من طلب حياً بعينه لا يقابله إلا عرض يذكره
const sameArea = (w, o) => w.area === 'حماة المدينة' || normalize(`${o.area} ${o.title} ${o.note || ''}`).includes(normalize(w.area));
// «عدة مطعم» تقابل طلب العجانة والمخمر والفرن ولو لم تشترك معه بكلمة
const KITCHEN = /عده (?:مطعم|مطاعم|فرن|افران|معجنات|حلويات)|عجان|مخمر|خفاق/;
const kitchen = (a) => KITCHEN.test(normalize(`${a.title} ${a.note || ''}`));
function goods(w, o) {
  const rent = (d) => d === 'rent' || d === 'loan';
  if (rent(w.deal) !== rent(o.deal)) return '';
  if (w.cat !== o.cat && w.cat !== 'other' && o.cat !== 'other') return '';
  if (w.cat === 'estate' || o.cat === 'estate') {
    const kind = (a) => estateKind(a.title);
    const k = kind(w);
    return k >= 0 && k === kind(o) && sameArea(w, o) && !unfit(w, o) ? `عقار من النوع نفسه، ${o.area}` : '';
  }
  if (differs(w, o) || (w.cat === 'car' && otherModel(w, o))) return '';
  if (USED.test(textOf(w)) && SHOP.test(textOf(o))) return '';
  if (FAR.test(normalize(o.area || '')) && !FAR.test(textOf(w))) return '';
  // الغرض نفسه لا أي كلمة مشتركة. والخردة لا تُعرض على من يطلب غرضاً يستعمله
  const wt = normalize(w.title); const ot = normalize(o.title);
  if (/خرد/.test(ot) && !/خرد/.test(wt)) return '';
  if (BROKEN.test(wt) && !BROKEN.test(normalize(`${o.title} ${o.note || ''}`))) return '';
  if (LOT.test(normalize(`${o.title} ${o.note || ''}`))) return WHOLE.test(normalize(`${w.title} ${w.note || ''}`)) ? 'البضاعة كاملة' : '';
  // من يجمع أغراض البيوت لا يُعرض عليه محل مفروشات
  if (HOUSE.test(wt)) return HOUSE.test(ot) ? 'أغراض منزلية' : '';
  const hit = shared(items(w.title), items(o.title));
  if (hit.length) return `الغرض: ${spelled(w.title, hit)}`;
  return kitchen(w) && kitchen(o) ? 'معدات مطاعم وأفران' : '';
}
const thing = (w, o) => { const hit = shared(words(w.title, w.note), words(o.title, o.note)); return hit.length ? `كلمة مشتركة: ${hit.join('، ')}` : ''; };

// في العمل تكفي الصنعة في العنوانين: «معلم» وحدها لا تجمع النجار بالمليّس
// والنجار الباطون غير نجار الموبيليا
const trade = (w, o) => { if (/باطون/.test(textOf(w)) !== /باطون/.test(textOf(o))) return ''; const hit = shared(words(w.title), words(o.title)); return hit.length ? `الصنعة: ${hit.join('، ')}` : ''; };

/** [{ key, board, why, want, offer }] من قوائم الإعلانات المنشورة، الأحدث أولاً */
export function findMatches({ souq = [], darb = [], shahn = [], amal = [] }) {
  const out = [];
  const pair = (board, list, isWant, isOffer, test) => {
    const live = list.filter((a) => a.status === 'live');
    const offers = live.filter(isOffer);
    for (const w of live.filter(isWant)) for (const o of offers) {
      if (w.phone === o.phone) continue;
      const why = test(w, o);
      if (why) out.push({ key: `${board}:${w.id}:${o.id}`, board, why, want: w, offer: o });
    }
  };
  pair('souq', souq, (a) => a.kind === 'want', (a) => a.kind === 'offer', goods);
  pair('lost', souq, (a) => a.kind === 'lost' && a.deal === 'lost', (a) => a.kind === 'lost' && a.deal === 'found', thing);
  pair('darb', darb, (a) => a.kind === 'want', (a) => a.kind === 'offer', route);
  pair('shahn', shahn, (a) => a.kind === 'load', (a) => a.kind === 'truck', route);
  pair('amal', amal, (a) => a.kind === 'need', (a) => a.kind === 'seek', trade);
  const at = (m) => Math.max(Date.parse(m.want.at) || m.want.id, Date.parse(m.offer.at) || m.offer.id);
  // بطاقة واحدة لكل طالب وعارض (مجيد 31/12: «بطاقة مكررة»): يبقى أحدث إعلان، ويُذكر كم له غيره
  const one = new Map();
  for (const m of out.sort((a, b) => at(b) - at(a))) {
    const k = pairKey(m); const first = one.get(k);
    if (first) first.more.add(m.offer.id); else one.set(k, { ...m, more: new Set() });
  }
  return [...one.values()].map(({ more, ...m }) => { more.delete(m.offer.id); return more.size ? { ...m, why: `${m.why} · وللعارض ${more.size} غيره يناسب` } : m; });
}

// البحث: كل كلمات السؤال في أحد الإعلانين (الغرض والمكان والملاحظة والرقم)
const plain = (s) => normalize(toLatinDigits(s));
export function hit(m, query) {
  const text = plain([m.want, m.offer].map((a) => [a.title, a.from, a.to, a.area, a.goods, a.note, a.phone].filter(Boolean).join(' ')).join(' '));
  return plain(query).split(' ').every((w) => text.includes(w));
}

// مجرد الإرسال لأحد الطرفين يُنهي المطابقة نهائياً (طلب مجيد 31/12)، ولو أُعيد نشر أحد الإعلانين برقم جديد.
// sent = { pairs: {لوحة:رقم الطالب:رقم العارض}, phones: {رقم أُرسل له} }
export const pairKey = (m) => `${m.board}:${m.want.phone}:${m.offer.phone}`;
export const isDone = (m, marks, sent) => { const s = marks[m.key]; return !!(s && (s.x || s.want || s.offer)) || !!sent.pairs[pairKey(m)]; };
/** ما فيه رقم أُرسل له من قبل يأتي بعد غيره (أولوية ثانية)، ويبقى الأحدث أولاً في كل قسم */
export function rank(list, sent) {
  const again = (m) => (sent.phones[m.want.phone] || sent.phones[m.offer.phone] ? 1 : 0);
  return [...list].sort((a, b) => again(a) - again(b));
}

const title = (board, a) => (board === 'darb' || board === 'shahn' ? `من ${a.from} إلى ${a.to}` : a.title);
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
  return `${intro}\n\nنكتب لك بخصوص إعلانك «${mineOf(m.board, m[side])}»: ${WHY[m.board][side]}.\n\n📌 الإعلان (${BOARDS[m.board][side === 'want' ? 'offer' : 'want']}):\n${infoOf(m.board, other)}\n📞 للتواصل معه مباشرة: ${other.phone}\n\n${outro}`;
}
/** رسالة واحدة لصاحب طلب فيها كل ما يقابله */
export function messageAll(list) {
  const { board, want } = list[0];
  const lines = list.map((m, i) => `📌 ${i + 1}) ${infoOf(board, m.offer) || title(board, m.offer)}\n📞 ${m.offer.phone}`).join('\n\n');
  return `${intro}\n\nنكتب لك بخصوص إعلانك «${mineOf(board, want)}»: وجدنا أكثر من إعلان قد يناسبك، وتواصلك مع أصحابها مباشرة:\n\n${lines}\n\n${outro}`;
}

export function mount(kit) {
  const { api, toast, errMsg } = kit;
  const KEY = 'dh:match';
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* التخزين ممتلئ */ } };
  const marks = () => read(KEY, {});
  const SENT = 'dh:match:sent';
  const sentLog = () => ({ pairs: {}, phones: {}, ...read(SENT, {}) });
  const done = (m) => isDone(m, marks(), sentLog());
  const mark = (key, what) => { const all = marks(); all[key] = { ...all[key], [what]: Date.now() }; write(KEY, all); };
  const sentTo = (m, k) => {
    mark(m.key, k);
    const log = sentLog(); log.pairs[pairKey(m)] = log.phones[m[k].phone] = Date.now(); write(SENT, log);
  };
  // ما أُرسل قبل هذا التعديل (لطرف واحد أو لطرفين) يُنقل إلى سجل الأرقام
  const adopt = (all) => {
    const s = marks(); const log = sentLog();
    for (const m of all) for (const k of ['want', 'offer']) if (s[m.key]?.[k]) { log.pairs[pairKey(m)] = log.phones[m[k].phone] = s[m.key][k]; }
    write(SENT, log);
    return all;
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
      return adopt(findMatches(Object.fromEntries(boards.map((b, i) => [b, got[i] || []]))));
    })();
    cache.catch(() => { cache = null; });
    return cache;
  }
  const open = async (fresh) => { const all = await load(fresh); return rank(all.filter((m) => !done(m)), sentLog()); };

  const side = (m, k, s) => {
    const a = m[k]; const sent = s && s[k];
    return `<div style="margin-top:8px"><p style="margin:0"><small class="muted">${BOARDS[m.board][k]}</small><br><b>${esc(title(m.board, a))}</b>${detail(a) ? `<br><small>${esc(detail(a))}</small>` : ''}</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px"><a class="btn ${sent ? 'btn-soft' : 'btn-primary'}" data-wa="${k}" href="${esc(waHref(a.phone, message(m, k)))}" target="_blank" rel="noopener">${sent ? '✓ أُرسلت' : `راسل ${BOARDS[m.board][k]}`}</a><a class="btn btn-soft" href="${esc(telHref(a.phone))}"><bdi dir="ltr">${esc(formatPhone(a.phone))}</bdi></a></div></div>`;
  };

  const card = (m, s) => `<div class="panel" data-key="${esc(m.key)}"><p style="margin:0"><b>${BOARDS[m.board].label}</b> · <small class="muted">${esc(m.why)}</small></p>${side(m, 'want', s[m.key])}${side(m, 'offer', s[m.key])}
        <p style="margin:10px 0 0"><button class="btn btn-ghost" type="button" data-x>${done(m) ? 'أعدها إلى القائمة' : 'لا تناسب، أخفها'}</button></p></div>`;
  /** نقرة على بطاقة مطابقة: صحيح إن لزم إعادة الرسم */
  const act = (e, all, redraw) => {
    const box = e.target.closest('[data-key]'); if (!box) return;
    const key = box.dataset.key; const wa = e.target.closest('[data-wa]');
    if (wa) { sentTo(all.find((x) => x.key === key), wa.dataset.wa); setTimeout(redraw, 300); return; }
    if (e.target.closest('[data-x]')) {
      const m = all.find((x) => x.key === key);
      if (done(m)) {
        const s = marks(); delete s[key]; write(KEY, s);
        const log = sentLog(); delete log.pairs[pairKey(m)]; write(SENT, log);
      } else mark(key, 'x');
      redraw();
    }
  };

  // فور إضافة إعلان من الإدارة: تُعرض مطابقاته ورسائلها الجاهزة دون انتظار
  async function added(board, id) {
    let all; try { all = await load(true); } catch { return; }
    const list = all.filter((m) => (m.board === 'lost' ? 'souq' : m.board) === board && (m.want.id === id || m.offer.id === id) && !done(m));
    if (!list.length) { toast('نُشر، ولا يقابله إعلان الآن'); return; }
    write('dh:match:seen', [...read('dh:match:seen', []), ...list.map((m) => m.key)].slice(-500));
    const sh = kit.openSheet(`🔔 وجدنا ${list.length} مطابقة`, '<div data-list></div>');
    const box = sh.querySelector('[data-list]');
    const draw = () => {
      const s = marks();
      const many = list.length > 1 && list.every((m) => m.want.id === list[0].want.id);
      box.innerHTML = (many ? `<p><a class="btn btn-primary" data-all href="${esc(waHref(list[0].want.phone, messageAll(list)))}" target="_blank" rel="noopener">راسل ${BOARDS[list[0].board].want} برسالة واحدة فيها الكل</a></p>` : '') + list.map((m) => card(m, s)).join('');
    };
    draw();
    box.onclick = (e) => {
      if (!e.target.closest('[data-all]')) { act(e, list, draw); return; }
      for (const m of list) sentTo(m, 'want');
      setTimeout(draw, 300);
    };
  }

  let tab = ''; let query = '';
  async function view(el) {
    let all;
    try { all = await load(true); } catch (e) {
      el.innerHTML = `<div class="empty"><h3>تعذّر التحميل</h3><p>${esc(errMsg(e))}</p><button class="btn btn-soft" type="button">إعادة المحاولة</button></div>`;
      el.querySelector('button').onclick = () => view(el); return;
    }
    if (!location.hash.startsWith('#match')) return;
    const draw = () => {
      const s = marks();
      const todo = rank(all.filter((m) => !done(m)), sentLog()); const old = all.filter((m) => done(m));
      const list = todo.filter((m) => !tab || m.board === tab);
      const chip = (k, label, n) => `<button class="btn ${tab === k ? 'btn-primary' : 'btn-soft'}" type="button" data-tab="${k}">${label} (${n})</button>`;
      const ask = 'Notification' in window && Notification.permission === 'default';
      el.innerHTML = `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">${chip('', 'الكل', todo.length)}${Object.entries(BOARDS).map(([k, b]) => chip(k, b.label, todo.filter((m) => m.board === k).length)).join('')}</div>
        <input class="input" type="search" data-q placeholder="ابحث: غرض أو حي أو رقم" value="${esc(query)}" style="margin-bottom:10px">
        <p class="muted" data-none hidden>لا نتيجة لهذا البحث.</p>
        ${ask ? '<p><button class="btn btn-gold" type="button" data-notify>🔔 فعّل إشعار الجهاز</button></p>' : ''}
        <p class="muted" style="font-size:13px">المطابقة بالكلمات والمكان، فاقرأ الإعلانين قبل المراسلة. الرسالة تُفتح في واتساب ولك أن تعدّلها.</p>
        ${list.map((m) => card(m, s)).join('') || '<div class="empty"><h3>لا مطابقات الآن</h3></div>'}
        ${old.length ? `<details class="panel"><summary><b>المنتهية (${old.length})</b></summary>${old.map((m) => card(m, s)).join('')}</details>` : ''}`;
      filter();
    };
    // يخفي ما لا يوافق البحث دون إعادة رسم، فلا تضيع لوحة المفاتيح
    const filter = () => {
      let n = 0;
      for (const c of el.querySelectorAll('[data-key]')) {
        const m = all.find((x) => x.key === c.dataset.key);
        c.hidden = !hit(m, query); if (!c.hidden) n++;
      }
      const old = el.querySelector('details'); if (old && query) old.open = true;
      const none = el.querySelector('[data-none]'); if (none) none.hidden = !query || n > 0;
    };
    draw();
    el.oninput = (e) => { if (e.target.matches('[data-q]')) { query = e.target.value; filter(); } };
    el.onclick = (e) => {
      const t = e.target.closest('[data-tab]');
      if (t) { tab = t.dataset.tab; draw(); return; }
      if (e.target.closest('[data-notify]')) { Notification.requestPermission().then(() => draw()); return; }
      act(e, all, draw);
    };
  }

  // إشعار بالجديد وحده: مرة لكل مطابقة
  async function announce() {
    let list; try { list = await open(true); } catch { return; }
    const seen = new Set(read('dh:match:seen', []));
    const fresh = list.filter((m) => !seen.has(m.key));
    if (!fresh.length) return;
    write('dh:match:seen', [...seen, ...fresh.map((m) => m.key)].slice(-500));
    const text = fresh.length === 1 ? `${BOARDS[fresh[0].board].label}: ${title(fresh[0].board, fresh[0].want)}` : `${fresh.length} مطابقات جديدة`;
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
    at: m.want.at || '', tag: 'مطابقة', phone: m.want.phone, title: `${BOARDS[m.board].label}: ${title(m.board, m.want)}`,
    text: `يقابله: ${title(m.board, m.offer)} · ${m.why}`,
    acts: [['open', 'افتح وبلّغ', true], ['x', 'لا تناسب']],
    run: async (k) => {
      if (k === 'open') { tab = m.board; location.hash = 'match'; return false; }
      mark(m.key, 'x'); return true;
    },
  })));
  return { view, task, inbox, ready, added };
}
