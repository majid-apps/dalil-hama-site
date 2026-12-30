// «عروض» (طلب مجيد 30/12): عروض المحلات بتاريخ انتهاء، من settings.offers = { items: [{ id, c: رقم البطاقة, t, d, u: 'YYYY-MM-DD' }] }.
// زر صغير في الشريط العلوي تحت «الأقرب إليك»، وزر على البطاقة التي لها عرض يحل محل دعوة «اعرض بضاعتك» فلا تكبر البطاقة. المنتهي (بعد يوم u بتوقيت دمشق) لا يظهر. بلا قاعدة ولا صفحة مستقلة.
import { esc } from '/assets/js/core.js';

export function mount(kit) {
  const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const live = () => (((kit.settings() || {}).offers || {}).items || []).filter((o) => o && o.t && o.u >= today() && kit.item(o.c));
  const of = (id) => live().filter((o) => o.c === id);
  const day = (u) => u.split('-').reverse().join('/');
  const one = (o, link) => `<div style="border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px;overflow-wrap:anywhere">
    <b>${esc(o.t)}</b>${o.d ? `<p style="margin:6px 0 0;white-space:pre-line">${esc(o.d)}</p>` : ''}
    <p class="muted" style="margin:6px 0 0">ينتهي ${day(o.u)}</p>${link ? `<a class="btn btn-soft btn-block" style="margin-top:8px" href="/?l=${o.c}">${esc(kit.item(o.c).n)}</a>` : ''}</div>`;
  const btn = (key, text) => `<button class="btn btn-block" type="button" data-ofr="${key}" style="background:#b4232a;color:#fff">${text}</button>`;

  // البطاقة التي لها عرض: الزر مكان الدعوة (.goods-ask)، وإن كان لها زر طلب مفعّل فالاثنان في سطر واحد
  const pair = '.card:has(.ofr-line + div > .btn-primary)';
  document.head.insertAdjacentHTML('beforeend', `<style>.card:has(.ofr-line) div:has(> .goods-ask){display:none}
    ${pair}{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr)}${pair}>*{grid-column:1/-1}${pair}>.ofr-line,${pair}>.ofr-line+div{grid-column:auto}
    ${pair}>.ofr-line+div>.btn{font-size:13.5px;padding-inline:6px;min-width:0;gap:4px}
    .ofr-col{display:flex;flex-direction:column;align-items:stretch;gap:3px}.ofr-col>.near-top{height:28px;justify-content:center;font-size:13.5px}
    .ofr-col>.ofr-top{background:#b4232a;color:#fff;box-shadow:none;border:0}</style>`);
  const header = () => {
    const near = document.querySelector('.topnav .near-top'); if (!near) return;
    let col = near.closest('.ofr-col'); const on = live().length > 0;
    if (on && !col) {
      col = document.createElement('span'); col.className = 'ofr-col'; near.before(col); col.append(near);
      col.insertAdjacentHTML('beforeend', '<button class="near-top ofr-top" type="button" data-ofr="all">🔥 عروض</button>');
    } else if (!on && col) { col.before(near); col.remove(); }
  };

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ofr]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const id = Number(b.dataset.ofr); const list = id ? of(id) : live();
    kit.showSheet('ofr', '🔥 عروض', list.map((o) => one(o, true)).join('') || '<p class="muted">لا عروض الآن.</p>');
  }, true);

  return {
    home: () => { header(); return ''; },
    line: (it) => (of(it.i).length ? `<div class="ofr-line" style="margin-top:8px">${btn(it.i, '🔥 عروض')}</div>` : ''),
    detail: (it) => (of(it.i).length ? `<div class="block"><p class="block-title">🔥 عروض</p>${of(it.i).map((o) => one(o)).join('')}</div>` : ''),
  };
}
