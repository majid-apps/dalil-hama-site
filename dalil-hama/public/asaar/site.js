// «اطلب بضاعتك» داخل الدليل: زر الزبون على البطاقة، وزر صاحبها، ودعوته إلى إضافة بضاعته. صفحة البرنامج نفسها: index.html وasaar.js.
import { store } from '/assets/js/core.js';

export function mount(kit) {
const { I } = kit;
/** التسميات حسب التصنيف (مثلها asaar.kind في 0043 وWORDS في asaar.js): مطعم، أو محل طعام آخر، أو غيرهما */
const FOOD_CATS = new Set([7, 114]);
const FOODS = new Set([8, 9, 11, 62, 104]);
const orderLabel = (it) => (FOOD_CATS.has(it.c) ? 'اطلب وجبتك' : FOODS.has(it.c) ? 'اطلب الآن' : 'اطلب بضاعتك');
/** «أسعار المحل» (settings.prices = {رقم البطاقة: رمز العرض}، migration 0041): زر للزوار، و«محلي» لصاحبها على جهازه */
const pricesKey = (id) => { const k = (kit.settings().prices || {})[id]; return /^[\w-]{22}$/.test(k || '') ? k : ''; };
const pricesHtml = (it) => {
  const id = it.i;
  const k = pricesKey(id); const mine = store.get('dh:asaar-card') === id;
  return k || mine ? `<div class="block" style="display:flex;gap:8px;flex-wrap:wrap">${k ? `<a class="btn btn-primary btn-lg" style="flex:1" href="/asaar/#${k}">${I('tag', 'sm')}${orderLabel(it)}</a>` : ''}${mine ? `<a class="btn btn-soft btn-lg" style="flex:1" href="/asaar/">${I('edit', 'sm')}محلي</a>` : ''}</div>` : '';
};
/** تصنيفات تبيع بضاعة، فيُعرض على أصحابها إضافتها من البطاقة ومن القائمة: محلات الطعام، والمحلات التجارية، والمعامل والشركات.
 *  بلا الخدمات والعيادات والصيدليات والدوائر */
const GOODS_CATS = new Set([114, 8,   // «مطاعم مع خدمة» (7) برنامجها «نوفا» (طلب مجيد)، و«مطاعم سفري» (114) طلباتها هنا
   9, 10, 11, 62, 104, 6, 12, 13, 14, 15, 16, 17, 18, 19, 20, 36, 37, 44, 99, 101, 103, 105, 106, 107, 109, 112, 113]);
const canAsk = (it) => GOODS_CATS.has(it.c) && !pricesKey(it.i) && !kit.hasApp(it) && store.get('dh:asaar-card') !== it.i;
const askText = (it) => (FOOD_CATS.has(it.c) ? 'أضف قائمة وجباتك واعرض أسعارك' : FOODS.has(it.c) ? 'أضف أصنافك واعرض أسعارك' : 'هل تريد إضافة بضاعتك؟');
const goodsAsk = (it) => (canAsk(it)
  ? `<div class="owner-note">${I('tag')}<span style="flex:1"><b>${askText(it)}</b><br>لصاحب ${FOOD_CATS.has(it.c) ? 'المطعم' : 'المحل'}: يراها الزبائن مع أسعارها ويطلبون منك.</span><a class="btn btn-soft" href="/asaar/#n=${it.i}">أضفها</a></div>` : '');
/** في القائمة: زر عريض مكان زر الطلب (مجيد 24/12: «تحت البطاقة مثل مؤسسة شعيرة»)، بلون هادئ ليبقى «اتصال» و«اطلب» أوضح منه */
const goodsLine = (it) => (canAsk(it) ? `<div style="margin-top:8px"><a class="btn btn-soft btn-block goods-ask" href="/asaar/#n=${it.i}">${I('tag', 'sm')}${askText(it)}</a></div>` : '');
return {
  // بطاقة لها برنامج صاحبها (settings.apps): زره وحده
  line: (it) => (kit.hasApp(it) ? '' : pricesKey(it.i) ? `<div style="margin-top:8px"><a class="btn btn-primary btn-block" href="/asaar/#${pricesKey(it.i)}">${I('tag', 'sm')}${orderLabel(it)}</a></div>` : goodsLine(it)),
  detail: (it) => pricesHtml(it) + goodsAsk(it),
};
}
