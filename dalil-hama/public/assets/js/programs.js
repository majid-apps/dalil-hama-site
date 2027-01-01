// سجل البرامج التي لها أزرار أو شاشة داخل الدليل (docs/PROGRAMS.md): سطر واحد لكل برنامج، وكل ما يخصه في مجلده.
// حذف برنامج = حذف مجلده وسطره هنا. تعديل ملف منه = رفع رقم ?v= في سطره وحده (وVERSION في sw.js).
// site: أزراره في الدليل. admin: شاشته في الإدارة، وview اسمها ومكانها. css: تنسيق أزراره (ومثله سطر <link> في index.html). lazy: ملف يحمّله site.js عند الضغط، ويُحفظ مسبقاً ليعمل دون إنترنت. owner: زره في صفحة صاحب الرقم (skip: تصنيفات لا تبيع، فلا يظهر لها).
// هذا الملف يُستورد بلا ?v= فيُتحقق منه مع كل فتح، ويقرؤه sw.js ليحفظ ملفات البرامج دون إنترنت: أبقِ الروابط نصوصاً صريحة.
export const PROGRAMS = {
  darb: { site: '/darb/site.js?v=6', admin: '/darb/admin.js?v=16' },
  shahn: { site: '/shahn/site.js?v=5', admin: '/shahn/admin.js?v=16' },
  amal: { site: '/amal/site.js?v=10', admin: '/amal/admin.js?v=17' },
  souq: { site: '/souq/site.js?v=9', admin: '/souq/admin.js?v=19' },
  ourood: { site: '/ourood/site.js?v=18', admin: '/ourood/admin.js?v=10' },
  match: { admin: '/match/admin.js?v=18', view: ['match', 'المطابقات', 'check'] },
  stats: { admin: '/stats/admin.js?v=2', view: ['stats', 'عداد الدليل', 'chart'] },
  paste: { admin: '/paste/admin.js?v=2', view: ['paste', 'لصق جماعي', 'plus'] },
  fajr: { site: '/fajr/site.js?v=3', css: '/fajr/site.css?v=3', admin: '/fajr/admin.js?v=1', view: ['fajr', 'فرسان الفجر', 'moon'] },
  tasbih: { site: '/tasbih/site.js?v=2', css: '/tasbih/site.css?v=4', lazy: '/tasbih/salawat.js?v=7', admin: '/tasbih/admin.js?v=5', view: ['tasbih', 'المسبحة', 'heart'] },
  asaar: { site: '/asaar/site.js?v=4', admin: '/asaar/admin.js?v=6', view: ['goods', 'طلبات نشر البضاعة', 'tag'], owner: { href: '/asaar/#c=', label: 'اعرض ما أبيعه على بطاقتي', skip: /مستشف|عياد|مراكز طبية|صيدلي|مخابر|مطاعم مع|تجميل|صيانة|سيارات|وقود|ورشات|سباك|خدمات|صالات|فنادق|سفر|عقار|محام|مهندس|محاسب|بنوك|مدارس|مدرس|مساجد|دوائر|جمعيات|رياضية|معالم|راقي|مخاتير|برمجة|إنترنت|صهاريج|خردة|غاز|تصوير/ } },
};

// ترتيب شاشة «البرامج» في الإدارة. برنامج غير مذكور هنا يظهر تحت «أخرى».
export const PROG_GROUPS = [
  ['صحة', ['mawaed', 'dawa', 'tahalil']],
  ['خدمات وحجز', ['dorak', 'khidma', 'islah', 'hajz', 'nadi']],
  ['محلات وتجارة', ['asaar', 'nova', 'wafir', 'qita', 'sayara', 'sham', 'hesab', 'mahal']],
  ['تعليم وأحياء', ['madrasa', 'lajna']],
];

/** يحمّل ملف كل برنامج وحده (part: site أو admin) ويعطيه kit من الدليل وسطره. برنامج محذوف أو معطوب يُتجاوز ولا يمنع شيئاً.
 *  ready: اكتملت الملفات، أو مضى الوقت (شبكة بطيئة) فيبدأ الدليل دونها، ويُستدعى late(id) حين يصل المتأخر أو يفشل.
 *  hook(اسم، …): نتائج كل برنامج فيه هذه الدالة، بترتيب السجل، بلا الفارغ. */
export function loadPrograms(part, kit, late = () => {}, wait = 2500) {
  const mods = {}; const failed = {};
  let started = false;
  const ids = Object.keys(PROGRAMS).filter((id) => PROGRAMS[id][part]);
  const jobs = ids.map((id) => import(PROGRAMS[id][part]).then((m) => { mods[id] = m.mount(kit, PROGRAMS[id]); })
    .catch((e) => { failed[id] = true; console.warn(`برنامج ${id} لم يُحمَّل`, e); }).then(() => { if (started) late(id); }));
  const ready = Promise.race([Promise.all(jobs), new Promise((r) => { setTimeout(r, wait); })]).then(() => { started = true; });
  const hook = (name, ...a) => ids.map((id) => {
    try { return mods[id] && mods[id][name] ? mods[id][name](...a) : null; } catch (e) { console.warn(`برنامج ${id}: ${name}`, e); return null; }
  }).filter(Boolean);
  return { ids, mods, failed, ready, hook };
}
