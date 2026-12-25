// «نوفا للمطاعم» (v1.51.0، migration 0064): صفحة تعريف وطلب، لا غير. البرنامج نفسه خارجي ولكل مطعم نسخته.
//   /nova/#n=رقم   من بطاقة مطعم. لا يستورد من الدليل إلا core.js.
import { rpc, esc, waHref } from '/assets/js/core.js';

const box = document.querySelector('#box');
const card = Number((/^#n=(\d{1,9})$/.exec(location.hash) || [])[1]) || null;

async function show() {
  let r;
  try { r = await rpc('nv_info', { p_card: card }); } catch { r = null; }
  if (!r || !r.ok) {
    box.innerHTML = `<div class="card"><p>${r ? 'هذه الخدمة متوقفة حالياً.' : 'تعذّر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.'}</p></div><div class="acts"><button class="b main" type="button" id="again">إعادة المحاولة</button><a class="b" href="/">الدليل</a></div>`;
    document.querySelector('#again').addEventListener('click', show);
    return;
  }
  const msg = `مرحباً، أريد تجربة برنامج «نوفا» للمطاعم${r.name ? ` لمطعم «${r.name}» (بطاقة رقم ${card})` : ''}.`;
  box.innerHTML = `<h1>نوفا للمطاعم</h1>${r.name ? `<p class="mut">${esc(r.name)}</p>` : ''}
    <div class="card" style="margin-top:14px"><h2>طلبات الطاولات من الجوال</h2><ul>
      <li>الكرسون يختار الطاولة ويسجّل الطلب من جواله.</li>
      <li>يصل الأكل إلى المطبخ والمشروب إلى البوفيه فوراً.</li>
      <li>يُنبَّه الكرسون حين يجهز الطلب.</li>
      <li>فاتورة لكل طاولة، والمحاسب يراجع التحصيل.</li></ul></div>
    <div class="note">البرنامج في مرحلة التجربة، ويُركَّب لكل مطعم نسخته بعد الاتفاق.</div>
    <div class="stack">${r.wa ? `<a class="b wa full" href="${waHref(r.wa, msg)}" target="_blank" rel="noopener">اطلب التجربة على واتساب</a>` : ''}<a class="b full" href="/">العودة إلى الدليل</a></div>`;
}
addEventListener('hashchange', () => location.reload());
show();
