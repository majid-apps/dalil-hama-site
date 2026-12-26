// «اطلب بضاعتك» داخل الدليل: زر الزبون على البطاقة، وزر صاحبها، ودعوته إلى إضافة بضاعته. صفحة البرنامج نفسها: index.html وasaar.js.
import { store } from '/assets/js/core.js';

export function mount(kit) {
const { I } = kit;
/** «أسعار المحل» (settings.prices = {رقم البطاقة: رمز العرض}، migration 0041): زر للزوار، و«محلي» لصاحبها على جهازه */
const pricesKey = (id) => { const k = (kit.settings().prices || {})[id]; return /^[\w-]{22}$/.test(k || '') ? k : ''; };
const pricesHtml = (it) => {
  const id = it.i;
  const k = pricesKey(id); const mine = store.get('dh:asaar-card') === id && kit.settings().prices_off !== true;   // موقوف من الإدارة: لا زر
  return k || mine ? `<div class="block" style="display:flex;gap:8px;flex-wrap:wrap">${k ? `<a class="btn btn-primary btn-lg" style="flex:1" href="/asaar/#${k}">${I('tag', 'sm')}${kit.trade(it).order}</a>` : ''}${mine ? `<a class="btn btn-soft btn-lg" style="flex:1" href="/asaar/">${I('edit', 'sm')}محلي</a>` : ''}</div>` : '';
};
/** الدعوة لمن يبيع فقط، بكلمات مهنته (kit.trade ← assets/js/trade.js): بلا الخدمات والعيادات والصيدليات والدوائر،
 *  و«مطاعم مع خدمة» (7) برنامجها «مطعم» (طلب مجيد)، و«مطاعم سفري» (114) طلباتها هنا */
const askText = (it) => kit.trade(it).sell;
const canAsk = (it) => kit.settings().prices_off !== true && !!askText(it) && !pricesKey(it.i) && !kit.hasApp(it) && store.get('dh:asaar-card') !== it.i;
const goodsAsk = (it) => (canAsk(it)
  ? `<div class="owner-note">${I('tag')}<span style="flex:1"><b>${askText(it)}</b><br>لصاحب ${it.c === 114 ? 'المطعم' : 'المحل'}: يراها الزبائن مع أسعارها ويطلبون منك.</span><a class="btn btn-soft" href="/asaar/#n=${it.i}">أضفها</a></div>` : '');
/** في القائمة: زر عريض مكان زر الطلب (مجيد 24/12: «تحت البطاقة مثل مؤسسة شعيرة»)، بلون هادئ ليبقى «اتصال» و«اطلب» أوضح منه */
const goodsLine = (it) => (canAsk(it) ? `<div style="margin-top:8px"><a class="btn btn-soft btn-block goods-ask" href="/asaar/#n=${it.i}">${I('tag', 'sm')}${askText(it)}</a></div>` : '');
return {
  // بطاقة لها برنامج صاحبها (settings.apps): زره وحده
  line: (it) => (kit.hasApp(it) ? '' : pricesKey(it.i) ? `<div style="margin-top:8px"><a class="btn btn-primary btn-block" href="/asaar/#${pricesKey(it.i)}">${I('tag', 'sm')}${kit.trade(it).order}</a></div>` : goodsLine(it)),
  detail: (it) => pricesHtml(it) + goodsAsk(it),
};
}
