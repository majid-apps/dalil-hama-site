// «وظائف وأعمال» في إدارة الدليل: ما ينتظر الموافقة أولاً، ثم البقية (حذف، إعادة إظهار، حظر رقم) تحت شاشة «البرامج».
import { esc, formatPhone } from '/assets/js/core.js';

export function mount(kit) {
  const { api, toast, errMsg, confirmBox } = kit;
  const call = (p_act, p_arg = {}) => api('/rest/v1/rpc/amal_admin', { method: 'POST', body: { p_act, p_arg } });
  const KIND = { need: 'مطلوب', seek: 'يبحث عن عمل' };
  const JOB = { job: 'وظيفة', day: 'يومي أو مهمة' };
  const STATE = { wait: '<b>ينتظر موافقتك</b>', live: 'منشور', done: 'تم', hidden: '<b>مخفي ببلاغات</b>' };
  async function panel(el) {
    const q = location.hash.split('?')[1] || '';   // من «مهام اليوم»: amal
    if (q && !q.startsWith('amal')) return;
    let ads; let banned;
    try { [{ ads }, { banned }] = await Promise.all([call('ads'), call('list')]); } catch (e) { toast(errMsg(e), true); return; }
    if (!el.isConnected || !location.hash.startsWith('#progs')) return;
    el.querySelector('#amal-ads')?.remove();
    const box = document.createElement('details');
    box.id = 'amal-ads'; box.className = 'panel';
    const wait = ads.filter((a) => a.status === 'wait').length;
    box.open = !!q || wait > 0;
    box.innerHTML = `<summary><b>إعلانات وظائف وأعمال (${ads.length})${wait ? ` · ${wait} تنتظر` : ''}</b></summary>${ads.map((a) => `<div data-id="${a.id}" style="border-top:1px solid var(--line);padding:10px 0">
        <p>${KIND[a.kind]} (${JOB[a.job]}): <b>${esc(a.title)}</b>، ${esc(a.area)}<br>${a.name ? `${esc(a.name)}، ` : ''}<bdi dir="ltr">${esc(formatPhone(a.phone))}</bdi> · ${STATE[a.status]}${a.reports ? ` · بلاغات ${a.reports}` : ''}${a.note ? `<br>${esc(a.note)}` : ''}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${a.status === 'wait' ? '<button class="btn btn-primary" type="button" data-am="ok">موافقة ونشر</button>' : ''}${a.status === 'hidden' || a.reports ? `<button class="btn btn-soft" type="button" data-am="show">${a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ'}</button>` : ''}<button class="btn btn-soft" type="button" data-am="drop">${a.status === 'wait' ? 'رفض' : 'حذف'}</button><button class="btn btn-soft" type="button" data-am="ban">حظر الرقم</button></div></div>`).join('')}
      ${q ? `<p style="margin-top:12px"><a class="btn btn-soft" href="#progs">كل البرامج</a></p><style>:has(> #amal-ads) > :not(#amal-ads) { display: none; }</style>` : ''}
      ${banned.map((p) => `<p data-phone="${esc(p)}" style="border-top:1px solid var(--line);padding-top:10px">محظور <bdi dir="ltr">${esc(formatPhone(p))}</bdi> <button class="btn btn-soft" type="button" data-am="unban">رفع الحظر</button></p>`).join('')}`;
    el.append(box);
    box.onclick = async (e) => {
      const b = e.target.closest('[data-am]'); if (!b) return;
      e.stopPropagation();
      const what = b.dataset.am; const row = b.closest('[data-id], [data-phone]');
      if (what === 'ban' && !(await confirmBox('حظر الرقم؟ تُحذف كل إعلاناته ولا يعلن بعدها.', { ok: 'احظر', danger: true }))) return;
      b.disabled = true;
      try { await call(what, row.dataset.id ? { id: Number(row.dataset.id) } : { phone: row.dataset.phone }); toast('تم'); } catch (er) { toast(errMsg(er), true); }
      panel(el);
    };
  }
  const task = () => [{ href: '#progs?amal', n: 0, rank: 1, label: 'إعلانات عمل', hint: 'تنتظر موافقتك أو عليها بلاغ', icon: 'tag', load: () => call('ads').then((r) => r.ads.filter((a) => a.status === 'wait' || a.status === 'hidden' || a.reports).length) }];
  return { progs: (el) => { panel(el); }, task };
}
