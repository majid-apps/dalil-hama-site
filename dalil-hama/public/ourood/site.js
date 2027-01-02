// «عروض» (طلب مجيد 30/12): عروض المحلات بتاريخ انتهاء، من settings.offers = { items: [{ id, c: رقم البطاقة, t, d, u: 'YYYY-MM-DD' }] }.
// زر صغير في الشريط العلوي بين اسم الدليل و«الأقرب إليك»، وزر على البطاقة التي لها عرض يحل محل دعوة «اعرض بضاعتك» فلا تكبر البطاقة. المنتهي (بعد يوم u بتوقيت دمشق) لا يظهر. بلا قاعدة ولا صفحة مستقلة.
import { esc, rpc, formatPhone, telHref, waHref, normalizePhone, toLatinDigits } from '/assets/js/core.js';

// أصناف الطعام: عرضها يُحذف من القائمة بعد انتهائه (الإدارة تستورد الاثنين)
export const FOOD = [7, 8, 9, 11, 62, 104, 114];
// انتهى العرض بتوقيت دمشق: بعد يوم u، أو في يومه عند الساعة h إن ذُكرت
export function over(o) {
  const now = new Date(Date.now() + 3 * 3600e3).toISOString();
  return o.u < now.slice(0, 10) || (o.u === now.slice(0, 10) && Boolean(o.h) && o.h <= now.slice(11, 16));
}

export function mount(kit) {
  // بطاقة العرض إن كانت منشورة. المرشحة لا تظهر بعد: يظهر عرضها باسم صاحبه ورقمه (n وp)، وينتقل إلى بطاقته حين تُنشر
  const card = (o) => o.c && kit.item(o.c);
  const live = () => (((kit.settings() || {}).offers || {}).items || []).filter((o) => o && o.t && !over(o) && (card(o) || o.p));
  const of = (id) => live().filter((o) => o.c === id);
  const day = (u) => u.split('-').reverse().join('/');
  // صورة العرض (اختيارية): o.s = رقم إعلان سوق حماة الذي رُفعت صورته. تُطلب عند ظهور العرض على الشاشة وحده، فلا يثقل الموقع.
  const pics = new Map();
  const picOf = (id) => {
    if (!pics.has(id)) pics.set(id, rpc('sq_pic', { p_id: id, p_n: 0 }).then((r) => (r && r.ok && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(r.pic) ? r.pic : ''), () => { pics.delete(id); return ''; }));
    return pics.get(id);
  };
  const eye = new IntersectionObserver((list) => list.forEach(async ({ isIntersecting, target }) => {
    if (!isIntersecting) return;
    eye.unobserve(target);
    const src = await picOf(Number(target.dataset.ofrPic));
    if (src) target.src = src; else target.remove();
  }), { rootMargin: '200px' });
  new MutationObserver(() => document.querySelectorAll('img[data-ofr-pic]:not([data-seen])').forEach((im) => { im.dataset.seen = '1'; eye.observe(im); }))
    .observe(document.body, { childList: true, subtree: true });
  const one = (o, link) => `<div style="border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px;overflow-wrap:anywhere">
    ${o.s ? `<img data-ofr-pic="${Number(o.s)}" alt="${esc(o.t)}" style="display:block;width:100%;aspect-ratio:1;object-fit:contain;background:var(--line);border-radius:10px;margin-bottom:10px">` : ''}<b>${esc(o.t)}</b>${o.d ? `<p style="margin:6px 0 0;white-space:pre-line">${esc(o.d)}</p>` : ''}
    <p class="muted" style="margin:6px 0 0">ينتهي ${day(o.u)}${o.h ? ` الساعة ${esc(o.h)}` : ''}</p>${link && card(o) ? `<a class="btn btn-soft btn-block" style="margin-top:8px" href="/?l=${o.c}">${esc(card(o).n)}</a>` : ''}${card(o) || !o.p ? '' : `<p style="margin:6px 0 0">${esc(o.n)} · <bdi dir="ltr">${esc(formatPhone(o.p))}</bdi></p><div style="display:flex;gap:8px;margin-top:8px"><a class="btn btn-soft" style="flex:1" href="${esc(telHref(o.p))}">اتصال</a><a class="btn btn-soft" style="flex:1" target="_blank" rel="noopener" href="${esc(waHref(o.p))}">واتساب</a></div>`}</div>`;
  const btn = (key, text) => `<button class="btn btn-block" type="button" data-ofr="${key}" style="background:#b4232a;color:#fff">${text}</button>`;

  // زر العرض وأزرار البرامج في سطر واحد: .card-extra في app.css
  document.head.insertAdjacentHTML('beforeend', `<style>
    .ofr-top{display:flex;align-items:center;justify-content:center;gap:2px;white-space:nowrap;height:38px;flex:none;border:0;border-radius:12px;background:#b4232a;color:#fff;font:700 13px/1 var(--font);padding:0 7px}
    @media (max-width:520px){.topbar .wrap{gap:6px}.topnav .near-top{padding:0 6px;font-size:12.5px;gap:2px}.topnav .icon-btn{width:30px}.topbar .wrap,.topbar .topnav{gap:4px}}
    @media (max-width:520px){.topbar .brand{white-space:nowrap;font-size:clamp(21px,calc(21px + (100vw - 378px) * .22),28px)}.topbar .brand small{font-size:clamp(12.5px,calc(12.5px + (100vw - 378px) * .08),15px)}}</style>`);
  const header = () => {
    const near = document.querySelector('.topnav .near-top'); if (!near) return;
    const on = live().length > 0; const b = document.querySelector('.ofr-top');
    if (on && !b) near.insertAdjacentHTML('beforebegin', '<button class="ofr-top" type="button" data-ofr="all" aria-label="عروض"><span aria-hidden="true">🔥</span>عروض</button>');
    else if (!on && b) b.remove();
  };

  // تبويبات نافذة العروض بتصنيف البطاقة: بوابة لكل نوع، تظهر ولو كانت فارغة (طلب مجيد 31/12)
  const TABS = [['🍽 طعام', FOOD], ['🏠 عقار وآجار', [32]], ['🚗 سيارات', [22, 23, 24, 115]], ['🍳 أدوات منزلية', [109]], ['🛋 مفروشات', [17]], ['🔌 كهربائيات', [16]], ['👕 ألبسة', [12]], ['🛒 بقاليات', [10, 20]], ['🕋 عمرة ورحلات', [31]], ['✨ غيرها', null]];
  const tabOf = (o) => { const c = card(o) && card(o).c; const i = TABS.findIndex((t) => t[1] && t[1].includes(c)); return i < 0 ? TABS.length - 1 : i; };
  // زر «عروض» في البطاقة يعرض عروضها وحدها (own)، والتبويبات و«أضف عرضك» في العروض العامة وحدها (طلب مجيد 2/1)
  // من البطاقة (طلب مجيد 2/1): العرض ينتظر المراجعة ثم يظهر في العروض العامة، ولا يصل البطاقة إلا بإثبات الرقم:
  // رابط صاحب الرقم (يُرسل إلى رقم البطاقة وحده) أو نقل الإدارة له بعد التأكد
  const askLink = (it) => {
    const wa = ((kit.settings() || {}).contact || {}).whatsapp;
    return wa ? `<a class="btn btn-wa btn-block" target="_blank" rel="noopener" href="${esc(waHref(wa, `السلام عليكم، أنا صاحب بطاقة «${it.n}» في دليل حماة (رقمها ${it.i}). أريد نشر عرضي على بطاقتي، أرسلوا الرابط إلى رقمها.`))}">اطلب نشره على بطاقتك</a>` : '';
  };
  const mine = (it) => (it ? `<button class="btn btn-soft btn-block" type="button" data-ofr-own="${Number(it.i)}">➕ أدخل عرضك (لصاحب الرقم)</button>` : '');
  let back = null;
  let tabs = false;   // مربعات الأنواع مطوية تحت زرها حتى تظهر العروض مباشرة
  window.addEventListener('popstate', () => setTimeout(() => {
    if (!back || ((history.state && history.state.idx) || 0) !== back.idx) return;
    const { list, tab, y } = back; back = null; sheet(list, tab, false, { y });
  }, 0));
  const sheet = (list, tab = -1, own = false, at = null) => {
    if (own) { kit.showSheet('ofr', '🔥 عروض', (list.map((o) => one(o)).join('') || '<p class="muted">لا عروض الآن.</p>') + mine(list[0] && card(list[0]))); document.querySelector('[data-ofr-own]')?.addEventListener('click', (e) => form(kit.item(Number(e.currentTarget.dataset.ofrOwn)))); return; }
    const used = TABS.map((t, i) => i);   // كل نوع له بوابته ولو كانت فارغة الآن
    // مربعات متساوية: أربعة في السطر، الرمز فوق الاسم
    const chip = (i, text) => { const [ic, ...w] = text.split(' '); return `<button class="btn ${i === tab ? 'btn-primary' : 'btn-soft'}" type="button" data-ofr-tab="${i}" style="display:flex;flex-direction:column;justify-content:center;gap:4px;height:72px;min-width:0;padding:4px 2px;font-size:12px;line-height:1.25;white-space:normal;text-align:center"><span aria-hidden="true" style="font-size:22px;line-height:1">${ic}</span><span>${w.join(' ')}</span></button>`; };
    const sh = kit.showSheet('ofr', '🔥 عروض', `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:10px"><button class="btn btn-soft" type="button" data-ofr-new>➕ أضف عرضك</button><button class="btn btn-soft" type="button" data-ofr-tabs aria-expanded="${tabs}">${tab < 0 ? '⚙️ الأنواع' : TABS[tab][0]}</button></div><div data-ofr-chips style="display:${tabs ? 'grid' : 'none'};grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-bottom:12px">${chip(-1, '🔥 الكل')}${used.map((i) => chip(i, TABS[i][0])).join('')}</div>`
      + `<div data-ofr-list>${list.filter((o) => tab < 0 || tabOf(o) === tab).map((o) => one(o, true)).join('') || '<p class="muted">لا عروض الآن.</p>'}</div>`);
    const body = sh.querySelector('.sheet-body') || sh;
    // فتح بطاقة من العروض: يُحفظ المكان ليعود إليه «×» أو زر الرجوع (طلب مجيد 2/1)
    body.addEventListener('click', (e) => { if (e.target.closest('[data-ofr-list] a[href^="/?l="]')) back = { list, tab, y: body.scrollTop, idx: (history.state && history.state.idx) || 0 }; }, true);
    sh.querySelector('[data-ofr-new]').onclick = () => form();
    sh.querySelector('[data-ofr-tabs]').onclick = (e) => { tabs = !tabs; sh.querySelector('[data-ofr-chips]').style.display = tabs ? 'grid' : 'none'; e.currentTarget.setAttribute('aria-expanded', tabs); };
    // اختيار تبويب يسحب عروضه إلى أعلى النافذة (طلب مجيد 2/1)
    sh.querySelectorAll('[data-ofr-tab]').forEach((b) => { b.onclick = () => { tabs = false; sheet(list, Number(b.dataset.ofrTab), false, { to: '[data-ofr-list]' }); }; });
    if (at) {
      const now = sh.querySelector('.sheet-body') || sh; const el = at.to && now.querySelector(at.to);
      now.scrollTop = el ? now.scrollTop + el.getBoundingClientRect().top - now.getBoundingClientRect().top : at.y || 0;
    }
  };

  // أي شخص يضيف عرضاً (migration 0102): يراجعه المشرف قبل ظهوره، ولا يُربط ببطاقة
  const ERR = { rate: 'محاولات كثيرة. حاول غداً.', max: 'لك عرضان ينتظران المراجعة.', banned: 'هذا الرقم موقوف عن النشر.', bad: 'تحقق من الاسم والعنوان ورقم الجوال (09…).' };
  const form = (own) => {
    const field = (label, html) => `<label style="display:grid;gap:4px;font-weight:700">${label}${html}</label>`;
    const sh = kit.showSheet('ofr', '➕ أضف عرضك', `<form style="display:grid;gap:10px">${field('اسمك', `<input class="input" name="name" maxlength="40" value="${own ? esc(own.n.slice(0, 40)) : ''}" required>`)}${field('رقم الجوال', '<input class="input" name="phone" inputmode="tel" dir="ltr" maxlength="14" placeholder="09xxxxxxxx" required>')}
      ${field('العرض أو المطلوب', '<input class="input" name="title" maxlength="80" required>')}${field('التفاصيل (اختياري)', '<textarea class="input" name="note" maxlength="300" rows="3"></textarea>')}
      ${field('المدة', '<select class="input" name="days"><option value="1">يوم</option><option value="3">3 أيام</option><option value="7" selected>أسبوع</option></select>')}${field('صورة (اختياري)', '<input class="input" type="file" name="photo" accept="image/*">')}
      <p class="muted" style="margin:0">${own ? 'يظهر في العروض العامة بعد مراجعته، وعلى بطاقتك بعد التأكد أنك صاحب رقمها.' : 'يظهر بعد مراجعته. صاحب المحل ينشر على بطاقته من رابطه الخاص.'}</p><p data-st role="status" style="margin:0"></p><button class="btn btn-primary btn-block">أرسل العرض</button></form>`);
    const f = sh.querySelector('form');
    f.onsubmit = async (e) => {
      e.preventDefault();
      const btn = f.querySelector('button'); const st = f.querySelector('[data-st]'); const fd = new FormData(f); const p = {};
      for (const [k, v] of fd) if (k !== 'photo') p[k] = String(v).trim();
      p.phone = normalizePhone(toLatinDigits(p.phone));
      btn.disabled = true; st.textContent = 'جارٍ الإرسال…';
      const file = fd.get('photo');
      if (file && file.size) {
        p.pic = await (await import('/ourood/shrink.js?v=1')).shrink(file).catch(() => '');
        if (!p.pic) { btn.disabled = false; st.textContent = 'تعذّرت قراءة الصورة، اختر غيرها.'; return; }
      }
      const r = await rpc('offer_add', { p }).catch(() => null);
      if (r && r.ok) f.innerHTML = '<p><b>وصل عرضك ✓</b><br>يظهر بعد مراجعته.</p>' + (own ? askLink(own) : '');
      else { btn.disabled = false; st.textContent = ERR[r && r.error] || 'تعذّر الإرسال. حاول لاحقاً.'; }
    };
  };

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ofr]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const id = Number(b.dataset.ofr); sheet(id ? of(id) : live(), -1, !!id);
  }, true);

  return {
    home: () => { header(); return ''; },
    line: (it) => (of(it.i).length ? `<div class="ofr-line" style="margin-top:8px">${btn(it.i, '🔥 عروض')}</div>` : ''),
    detail: (it) => (of(it.i).length ? `<div class="block"><p class="block-title">🔥 عروض</p>${of(it.i).map((o) => one(o)).join('')}</div>` : ''),
  };
}
