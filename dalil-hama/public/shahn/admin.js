// «شحنلي» في إدارة الدليل: إعلانات اللوحة (حذف، إعادة إظهار، حظر رقم) تحت شاشة «البرامج». طلبات أصحاب السيارات في بطاقة البرنامج العامة.
import { esc, formatPhone } from '/assets/js/core.js';

export function mount(kit) {
  const { api, toast, errMsg, confirmBox } = kit;
  const call = (p_act, p_arg = {}) => api('/rest/v1/rpc/shahn_admin', { method: 'POST', body: { p_act, p_arg } });
  const KIND = { truck: 'سيارة فاضية', load: 'بضاعة' };
  async function panel(el) {
    const q = location.hash.split('?')[1] || '';   // من «مهام اليوم»: shahn أو shahn=r (البلاغات وحدها)
    if (q && !q.startsWith('shahn')) return;
    const solo = q.startsWith('shahn'); const flagged = q === 'shahn=r';
    let ads; let banned;
    try { [{ ads }, { banned }] = await Promise.all([call('ads'), call('list')]); } catch (e) { toast(errMsg(e), true); return; }
    if (!el.isConnected || !location.hash.startsWith('#progs')) return;
    el.querySelector('#shahn-ads')?.remove();
    const box = document.createElement('details');
    box.id = 'shahn-ads'; box.className = 'panel';
    const hidden = ads.filter((a) => a.status === 'hidden').length;
    box.open = solo || hidden > 0;
    const list = flagged ? ads.filter((a) => a.reports || a.status === 'hidden') : ads;
    box.innerHTML = `<summary><b>إعلانات شحنلي (${ads.length})${hidden ? ` · ${hidden} مخفي ببلاغات` : ''}</b></summary>${flagged && !list.length ? '<p style="margin-top:10px">لا بلاغات.</p>' : ''}${list.map((a) => `<div data-id="${a.id}" style="border-top:1px solid var(--line);padding:10px 0">
        <p>${KIND[a.kind]}: ${esc(a.from)} ← ${esc(a.to)}، <bdi dir="ltr">${esc(formatPhone(a.phone))}</bdi>${a.reports ? ` · بلاغات ${a.reports}` : ''}${a.goods ? `<br>${esc(a.goods)}` : ''}${a.note ? `<br>${esc(a.note)}` : ''}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${a.status === 'hidden' || a.reports ? `<button class="btn btn-soft" type="button" data-sn="show">${a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ'}</button>` : ''}<button class="btn btn-soft" type="button" data-sn="drop">حذف</button><button class="btn btn-soft" type="button" data-sn="ban">حظر الرقم</button></div></div>`).join('')}
      ${solo ? `<p style="margin-top:12px"><a class="btn btn-soft" href="#progs">كل البرامج</a></p><style>:has(> #shahn-ads) > :not(#shahn-ads) { display: none; }</style>` : ''}
      ${(flagged ? [] : banned).map((p) => `<p data-phone="${esc(p)}" style="border-top:1px solid var(--line);padding-top:10px">محظور <bdi dir="ltr">${esc(formatPhone(p))}</bdi> <button class="btn btn-soft" type="button" data-sn="unban">رفع الحظر</button></p>`).join('')}`;
    el.append(box);
    box.onclick = async (e) => {
      const b = e.target.closest('[data-sn]'); if (!b) return;
      e.stopPropagation();
      const what = b.dataset.sn; const row = b.closest('[data-id], [data-phone]');
      if (what === 'ban' && !(await confirmBox('حظر الرقم؟ تُحذف كل إعلاناته ولا يعلن بعدها.', { ok: 'احظر', danger: true }))) return;
      b.disabled = true;
      try { await call(what, row.dataset.id ? { id: Number(row.dataset.id) } : { phone: row.dataset.phone }); toast('تم'); } catch (er) { toast(errMsg(er), true); }
      panel(el);
    };
  }
  // عدّادان في «مهام اليوم»: البلاغات تُلوَّن حين توجد، والإعلانات للعلم
  let got;
  const ads = () => { got = got || call('ads').then((r) => r.ads); return got; };
  const task = () => {
    got = null;
    return [
      { href: '#progs?shahn=r', n: 0, label: 'بلاغات شحنلي', hint: '', icon: 'flag', load: () => ads().then((l) => l.filter((a) => a.reports || a.status === 'hidden').length) },
      { href: '#progs?shahn', n: 0, rank: 0, label: 'إعلانات شحنلي', hint: '', icon: 'grid', load: () => ads().then((l) => l.length) },
    ];
  };
  return { progs: (el) => { panel(el); }, task };
}
