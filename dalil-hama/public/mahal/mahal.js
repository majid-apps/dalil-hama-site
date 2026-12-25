// «دفتر محل الكهرباء» (v1.54.0، migration 0067): صفحة تعريف لا غير (/mahal/#n=رقم). البرنامج نفسه خارجي. لا يستورد من الدليل إلا core.js.
import { rpc, esc, waHref } from '/assets/js/core.js';

const APP = 'https://majid-apps.github.io/kahraba-mahal/';
const box = document.querySelector('#box');
const card = Number((/^#n=(\d{1,9})$/.exec(location.hash) || [])[1]) || null;

async function show() {
  let r;
  try { r = await rpc('mh_info', { p_card: card }); } catch { r = null; }
  if (!r || !r.ok) {
    box.innerHTML = `<div class="card"><p>${r ? 'هذه الخدمة متوقفة حالياً.' : 'تعذّر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.'}</p></div><div class="stack"><button class="b main full" type="button" id="again">إعادة المحاولة</button><a class="b full" href="/">الدليل</a></div>`;
    document.querySelector('#again').addEventListener('click', show);
    return;
  }
  const msg = `مرحباً، هذا رابط طلب المواد لمحلي${r.name ? ` «${r.name}» (بطاقة رقم ${card})` : ''} لتضعه على البطاقة:`;
  box.innerHTML = `<h1>دفتر محل الكهرباء</h1>${r.name ? `<p class="mut">${esc(r.name)}</p>` : ''}
    <div class="card" style="margin-top:14px"><h2>محلك على جوالك</h2><ul>
      <li>بيع ومخزون وصندوق وديون.</li>
      <li>قائمة مواد كهربائية جاهزة، تضع أنت أسعارها.</li>
      <li>زبونك يختار المواد من رابطك ويرسل الطلب على واتساب.</li>
      <li>بياناتك تبقى على جوالك.</li></ul></div>
    <div class="note">ابدأ بـ«أنا صاحب المحل» واكتب اسم محلك ورقمه. ليظهر زر الطلب على بطاقتك: «المزيد» ثم «إرسال رابط الطلب» ثم «نسخ الرسالة»، وأرسلها لنا.</div>
    <div class="stack"><a class="b main full" href="${APP}">فتح البرنامج</a>${r.wa ? `<a class="b wa full" href="${waHref(r.wa, msg)}" target="_blank" rel="noopener">أرسل رابطك على واتساب</a>` : ''}<a class="b full" href="/">العودة إلى الدليل</a></div>`;
}
addEventListener('hashchange', () => location.reload());
show();
