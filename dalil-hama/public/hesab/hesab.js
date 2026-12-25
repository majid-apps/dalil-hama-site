// «حسابي للشركات» (v1.53.0، migration 0066): صفحة تعريف وطلب، لا غير. البرنامج نفسه خارجي ولكل شركة نسختها.
//   /hesab/#n=رقم   من بطاقة شركة: التعريف وطلب التجربة    /hesab/#رمز   شركة لها نسختها: بوابتها. لا يستورد من الدليل إلا core.js.
import { rpc, esc, waHref } from '/assets/js/core.js';

const box = document.querySelector('#box');
const card = Number((/^#n=(\d{1,9})$/.exec(location.hash) || [])[1]) || null;

const key = (/^#([0-9a-f]{22})$/.exec(location.hash) || [])[1] || '';

async function staff() {
  let r;
  try { r = await rpc('hs_open', { p_key: key }); } catch { r = null; }
  const ok = r && r.ok && /^https:\/\/[a-z0-9-]+\.hesab\.majid\.cfd\/$/.test(r.url);
  box.innerHTML = `<h1>حسابي للشركات</h1>${ok && r.name ? `<p class="mut">${esc(r.name)}</p>` : ''}
    <div class="card" style="margin-top:14px"><p>${ok ? 'زبائن الشركة وموظفوها يدخلون بحساباتهم.' : r ? 'هذا الرابط لم يعد يعمل.' : 'تعذّر الاتصال. تحقق من الإنترنت.'}</p></div>
    <div class="stack">${ok ? `<a class="b main full" href="${esc(r.url)}">فتح برنامج الشركة</a>` : ''}<a class="b full" href="/">العودة إلى الدليل</a></div>`;
}

async function show() {
  if (key) return staff();
  let r;
  try { r = await rpc('hs_info', { p_card: card }); } catch { r = null; }
  if (!r || !r.ok) {
    box.innerHTML = `<div class="card"><p>${r ? 'هذه الخدمة متوقفة حالياً.' : 'تعذّر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.'}</p></div><div class="acts"><button class="b main" type="button" id="again">إعادة المحاولة</button><a class="b" href="/">الدليل</a></div>`;
    document.querySelector('#again').addEventListener('click', show);
    return;
  }
  const msg = `مرحباً، أريد تجربة «حسابي للشركات»${r.name ? ` لشركة «${r.name}» (بطاقة رقم ${card})` : ''}.`;
  box.innerHTML = `<h1>حسابي للشركات</h1>${r.name ? `<p class="mut">${esc(r.name)}</p>` : ''}
    <div class="card" style="margin-top:14px"><h2>طلبيات وفواتير وحسابات من الجوال</h2><ul>
      <li>الزبون يطلب من قائمة منتجاتك بجواله.</li>
      <li>أنت تسعّر وتجهّز، والسائق يسلّم ويقبض.</li>
      <li>حساب كل زبون: ما طلب وما دفع وما بقي.</li>
      <li>خمسة أدوار: مالك، محاسب، مبيعات، سائق، زبون، ونسخ احتياطي.</li></ul></div>
    <div class="note">البرنامج في مرحلة التجربة، ويُركَّب لكل شركة نسختها بعد الاتفاق.</div>
    <div class="stack">${r.wa ? `<a class="b wa full" href="${waHref(r.wa, msg)}" target="_blank" rel="noopener">اطلب التجربة على واتساب</a>` : ''}<a class="b full" href="/">العودة إلى الدليل</a></div>`;
}
addEventListener('hashchange', () => location.reload());
show();
