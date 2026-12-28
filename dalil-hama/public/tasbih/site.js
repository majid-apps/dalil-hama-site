// «المسبحة المليارية» داخل الدليل: زر الرئيسية (في index.html بين علامتي «برنامج: tasbih») ونافذة اختيار المسجد (salawat.js).
// المسبحة نفسها في مستودعها aposamir/ibn-awf-Tasbih، وبياناتها في مخطط tasbih.
import { store } from '/assets/js/core.js';

export function mount(kit, me) {
/** «المسبحة المليارية» (الصلاة على النبي ﷺ): واجهة لمسبحة السيرفر الموجودة، تُحمَّل عند أول فتح فقط */
const MASBAHA_URL = 'https://aposamir.github.io/ibn-awf-Tasbih/';
/** الاختيار المحفوظ: {mid, n} مسجد، أو {skip: 1} تجاوز. url: رابط المسبحة أو '' إن لم يُختر شيء بعد */
function salawatPick() {
  const s = store.get('dh:salawat', null) || {};
  const it = s.mid ? kit.item(s.mid) : null;
  const n = (it && it.n) || s.n || '';
  return { mid: s.mid, n, url: s.mid ? `${MASBAHA_URL}?m=${s.mid}${n ? `&n=${encodeURIComponent(n)}` : ''}` : s.skip ? `${MASBAHA_URL}?m=0` : '' };
}
/** زر المليارية: يُسأل عن المسجد مرة واحدة فقط، وبعدها يفتح الزر المسبحة مباشرة، واسم المسجد داخله وعلى زاويته «تغيير» */
function drawSalawatBtn() {
  const btn = document.querySelector('.btn-sal'); const ch = document.querySelector('#sal-chg');
  if (!btn || !ch) return;
  const { mid, n, url } = salawatPick();
  btn.href = url || '#salawat';
  if (url) { btn.target = '_blank'; btn.rel = 'noopener'; } else { btn.removeAttribute('target'); btn.removeAttribute('rel'); }
  ch.hidden = !url;
  let name = btn.querySelector('.sal-in');
  if (!name) { name = document.createElement('span'); name.className = 'sal-in'; btn.append(name); }
  name.textContent = url ? (mid ? n || 'مسجدك' : 'بلا مسجد') : '';
  btn.classList.toggle('named', !!url);
}
function openSalawat() {
  const sh = kit.showSheet('salawat', '<span class="sal-title">ﷺ المسبحة المليارية</span>', '<div id="sal-root"><p class="empty">…</p></div>', { label: 'المسبحة المليارية: الصلاة على خير البرية' });
  const mosques = kit.items().filter((it) => it.c === 40).map((it) => ({ i: it.i, n: it.n, a: it.a || '', y: it.y, x: it.x }));
  import(me.lazy).then((m) => m.mountSalawat(sh.querySelector('#sal-root'), { mosques, geo: kit.geo() || null, masbaha: MASBAHA_URL, onChange: drawSalawatBtn, onOpen: () => setTimeout(kit.closeSheet, 400) }))
    .catch(() => { sh.querySelector('#sal-root').innerHTML = '<p class="empty">تعذّر فتح المسبحة الآن، أعد المحاولة.</p>'; });
}
drawSalawatBtn();   // قبل وصول البيانات: من اختار أمس يفتح المسبحة من أول ضغطة
return { data: drawSalawatBtn, sheets: () => ({ salawat: openSalawat }) };
}
