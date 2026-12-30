// «عروض» (طلب مجيد 30/12): عروض المحلات بتاريخ انتهاء، من settings.offers = { items: [{ id, c: رقم البطاقة, t, d, u: 'YYYY-MM-DD' }] }.
// زر في الرئيسية، وزر على البطاقة التي لها عرض. المنتهي (بعد يوم u بتوقيت دمشق) لا يظهر. بلا قاعدة ولا صفحة مستقلة.
import { esc } from '/assets/js/core.js';

export function mount(kit) {
  const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const live = () => (((kit.settings() || {}).offers || {}).items || []).filter((o) => o && o.t && o.u >= today() && kit.item(o.c));
  const of = (id) => live().filter((o) => o.c === id);
  const day = (u) => u.split('-').reverse().join('/');
  const one = (o, link) => `<div style="border:1px solid var(--line);border-radius:14px;padding:12px;margin-bottom:10px;overflow-wrap:anywhere">
    <b>${esc(o.t)}</b>${o.d ? `<p style="margin:6px 0 0;white-space:pre-line">${esc(o.d)}</p>` : ''}
    <p class="muted" style="margin:6px 0 0">ينتهي ${day(o.u)}</p>${link ? `<a class="btn btn-soft btn-block" style="margin-top:8px" href="/?l=${o.c}">${esc(kit.item(o.c).n)}</a>` : ''}</div>`;
  const btn = (key, text, extra = '') => `<button class="btn btn-block" type="button" data-ofr="${key}" style="background:#b4232a;color:#fff;${extra}">${text}</button>`;

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-ofr]'); if (!b) return;
    e.preventDefault(); e.stopPropagation();
    const id = Number(b.dataset.ofr); const list = id ? of(id) : live();
    kit.showSheet('ofr', '🔥 عروض', list.map((o) => one(o, true)).join('') || '<p class="muted">لا عروض الآن.</p>');
  }, true);

  return {
    home: () => (live().length ? `<div style="flex-basis:100%">${btn('all', '🔥 عروض')}</div>` : ''),
    line: (it) => (of(it.i).length ? `<div style="margin-top:8px">${btn(it.i, '🔥 عروض')}</div>` : ''),
    detail: (it) => (of(it.i).length ? `<div class="block"><p class="block-title">🔥 عروض</p>${of(it.i).map((o) => one(o)).join('')}</div>` : ''),
  };
}
