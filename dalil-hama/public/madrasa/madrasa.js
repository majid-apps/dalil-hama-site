// «برنامج المدرسة والمعهد» (v1.55.0، migration 0068): صفحة تعريف وطلب، لا غير. البرنامج نفسه خارجي ولكل مدرسة أو معهد نسخته.
//   /madrasa/#n=رقم   من بطاقة مدرسة أو معهد: التعريف وطلب التجربة    /madrasa/#رمز   من له نسخته: باب الدخول. لا يستورد من الدليل إلا core.js.
import { rpc, esc, waHref } from '/assets/js/core.js';

const box = document.querySelector('#box');
const card = Number((/^#n=(\d{1,9})$/.exec(location.hash) || [])[1]) || null;
const key = (/^#([0-9a-f]{22})$/.exec(location.hash) || [])[1] || '';

async function enter() {
  let r;
  try { r = await rpc('md_open', { p_key: key }); } catch { r = null; }
  const ok = r && r.ok && /^https:\/\/[a-z0-9-]+(\.madrasa)?\.majid\.cfd\/$/.test(r.url);
  box.innerHTML = `<h1>${ok && r.name ? esc(r.name) : 'برنامج المدرسة والمعهد'}</h1>
    <div class="card" style="margin-top:14px"><p>${ok ? 'الطلاب والمعلمون والإدارة يدخلون بحساباتهم.' : r ? 'هذا الرابط لم يعد يعمل.' : 'تعذّر الاتصال. تحقق من الإنترنت.'}</p></div>
    <div class="stack">${ok ? `<a class="b main full" href="${esc(r.url)}">الدخول إلى البرنامج</a>` : ''}<a class="b full" href="/">العودة إلى الدليل</a></div>`;
}

async function show() {
  if (key) return enter();
  let r;
  try { r = await rpc('md_info', { p_card: card }); } catch { r = null; }
  if (!r || !r.ok) {
    box.innerHTML = `<div class="card"><p>${r ? 'هذه الخدمة متوقفة حالياً.' : 'تعذّر الاتصال. تحقق من الإنترنت ثم أعد المحاولة.'}</p></div><div class="stack"><button class="b main full" type="button" id="again">إعادة المحاولة</button><a class="b full" href="/">الدليل</a></div>`;
    document.querySelector('#again').addEventListener('click', show);
    return;
  }
  const inst = /معهد|أكاديمي|academy|مركز|شرعي|تكية|مدرسة الصناعة|ثانوي.*(?:صناع|زراع|فني|فنون|تجار|مهني|نسوي|بيطر)/i.test(r.name || '');   // كما في madrasa.config.names، والثانويات الشرعية والفنية كالمعاهد (مجيد 26/12)
  const title = inst ? 'برنامج المعهد' : r.name ? 'برنامج المدرسة' : 'برنامج المدرسة والمعهد';
  const msg = `مرحباً، أريد تجربة ${title}${r.name ? ` لـ«${r.name}» (بطاقة رقم ${card})` : ''}.`;
  box.innerHTML = `<h1>${title}</h1>${r.name ? `<p class="mut">${esc(r.name)}</p>` : ''}
    <div class="card" style="margin-top:14px"><h2>الحضور والدرجات والجدول من الجوال</h2><ul>
      <li>المعلم يسجّل حضور حصصه ودرجات مواده.</li>
      <li>الطالب يرى جدوله ودرجاته وغيابه.</li>
      <li>الإدارة تقبل طلبات التسجيل وتنظّم ${inst ? 'الدورات' : 'الصفوف'} والمواد.</li>${inst ? '\n      <li>الطالب يسجَّل في أكثر من دورة معاً.</li>' : r.name ? '' : '\n      <li>في المعهد: دورات بدل الصفوف، والطالب في أكثر من دورة معاً.</li>'}
      <li>خمسة أدوار: مدير، أمين سر، موجه، معلم، طالب.</li>
      <li>الترتيب والمسابقات، والإدخال يعمل دون إنترنت ثم يُرسل وحده.</li></ul></div>
    <div class="note">${inst ? 'تُركَّب للمعهد نسخته' : r.name ? 'تُركَّب للمدرسة نسختها' : 'تُركَّب لكل مدرسة أو معهد نسخته'} بعد الاتفاق، وبيانات الطلاب فيها وحدها ولا تصل إلى الدليل.</div>
    <div class="stack">${r.wa ? `<a class="b wa full" href="${waHref(r.wa, msg)}" target="_blank" rel="noopener">اطلب التجربة على واتساب</a>` : ''}<a class="b full" href="/">العودة إلى الدليل</a></div>`;
}
addEventListener('hashchange', () => location.reload());
show();
