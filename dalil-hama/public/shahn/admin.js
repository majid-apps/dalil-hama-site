// «اشحنلي» في إدارة الدليل: إعلانات اللوحة (حذف، إعادة إظهار، حظر رقم) تحت شاشة «البرامج». طلبات أصحاب السيارات في بطاقة البرنامج العامة.
import { esc, formatPhone, normalizePhone, toLatinDigits } from '/assets/js/core.js';

export function mount(kit) {
  const { api, toast, errMsg, confirmBox } = kit;
  const call = (p_act, p_arg = {}) => api('/rest/v1/rpc/shahn_admin', { method: 'POST', body: { p_act, p_arg } });
  const KIND = { truck: 'سيارة فاضية', load: 'بضاعة' };
  // إضافة ما يصل على واتساب بلا شروط (0094): لصق الرسالة يملأ الرقم والملاحظة
  function quick(el, box) {
    const d = document.createElement('details');
    d.style.cssText = 'border-top:1px solid var(--line);padding:10px 0';
    d.dataset.quick = '';
    d.innerHTML = `<summary><b>➕ إضافة إعلان من رسالة</b></summary><form style="display:grid;gap:8px;margin-top:8px">
      <textarea name="note" class="input" rows="3" placeholder="الصق رسالة واتساب"></textarea>
      <select name="kind" class="input">${[['truck','صندوقي فاضي'],['load','عندي بضاعة']].map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
      <input name="from" class="input" maxlength="60" placeholder="من (فارغ = حماة المدينة)"><input name="to" class="input" maxlength="60" placeholder="إلى (فارغ = حماة المدينة)">
      <input name="phone" class="input" dir="ltr" required placeholder="09xxxxxxxx">
      <button class="btn btn-primary">انشر</button></form>`;
    const f = d.querySelector('form');
    f.note.oninput = () => {
      const m = toLatinDigits(f.note.value).replace(/(\d)[ -](?=\d)/g, '$1').match(/(?:\+?963|00963|0)9\d{8}/);
      if (m) f.phone.value = normalizePhone(m[0]);
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const p = { kind: f.kind.value, note: f.note.value, phone: normalizePhone(toLatinDigits(f.phone.value)), from: f.from.value, to: f.to.value };
      try {
        const r = await api('/rest/v1/rpc/shahn_add', { method: 'POST', body: { p } });
        if (!r.ok) { toast('تحقق من الرقم والحقول', true); return; }
        toast('نُشر الإعلان'); panel(el);
      } catch (er) { toast(errMsg(er), true); }
    };
    box.querySelector('summary').after(d);
  }
  // بوابات البرنامج في أسفل الشاشة (طلب مجيد 31/12)
  const GATES = [['truck', '🚚', 'سيارات'], ['load', '📦', 'بضائع'], ['add', '➕', 'أضف'], ['match', '🤝', 'مطابقات'], ['more', '⚙️', 'المزيد']];
  const gateOf = (a) => [a.kind, ...(a.status === 'wait' || a.status === 'hidden' || a.reports ? ['more'] : [])].join(' ');
  let gate = 'truck';
  function showGates(box, ads) {
    const paint = () => {
      let n = 0;
      for (const r of box.querySelectorAll('[data-gate]')) { const on = r.dataset.gate.split(' ').includes(gate); r.classList.toggle('gate-off', !on); if (on && r.dataset.id) n++; }
      const search = box.querySelector('input[type=search]'); if (search) search.classList.toggle('gate-off', gate === 'add' || gate === 'more');
      const quickBox = box.querySelector('[data-quick]'); quickBox.classList.toggle('gate-off', gate !== 'add'); quickBox.open = gate === 'add';
      box.querySelector('[data-none]').hidden = n > 0 || gate === 'add';
      box.querySelector('[data-back]').classList.toggle('gate-off', gate !== 'more');
      kit.gates(GATES.map(([k, ic, l]) => [k, ic, l, k === 'add' || k === 'match' ? 0 : ads.filter((a) => gateOf(a).split(' ').includes(k)).length]), gate, (k) => {
        if (k === 'match') { location.hash = 'match?b=shahn'; return; }
        gate = k; paint(); window.scrollTo(0, 0);
      });
    };
    box.querySelector('summary').insertAdjacentHTML('afterend', '<p class="muted" data-none hidden>لا شيء هنا.</p>');
    paint();
  }
  async function panel(el) {
    const q = location.hash.split('?')[1] || '';   // من «مهام اليوم»: shahn أو shahn=r (البلاغات وحدها)
    if (q && !q.startsWith('shahn')) return;
    const solo = q.startsWith('shahn'); const flagged = q === 'shahn=r';
    const here = () => el.isConnected && location.hash.startsWith('#progs') && (location.hash.split('?')[1] || '') === q;   // انتقل إلى بوابة أخرى قبل وصول الرد
    let ads; let banned;
    try { [{ ads }, { banned }] = await Promise.all([call('ads'), call('list')]); } catch (e) {
      if (!here()) return;
      if (!q) { toast(errMsg(e), true); return; }
      el.innerHTML = `<div class="empty"><h3>تعذّر التحميل</h3><p>${esc(errMsg(e))}</p><button class="btn btn-soft" type="button">إعادة المحاولة</button></div>`;
      el.querySelector('button').onclick = () => panel(el); return;
    }
    if (!here()) return;
    el.querySelector('#shahn-ads')?.remove();
    const box = document.createElement('details');
    box.id = 'shahn-ads'; box.className = 'panel';
    const hidden = ads.filter((a) => a.status === 'hidden').length;
    box.open = solo || hidden > 0;
    const list = flagged ? ads.filter((a) => a.reports || a.status === 'hidden') : ads;
    box.innerHTML = `<summary><b>إعلانات اشحنلي (${ads.length})${hidden ? ` · ${hidden} مخفي ببلاغات` : ''}</b></summary>${flagged && !list.length ? '<p style="margin-top:10px">لا بلاغات.</p>' : ''}${list.map((a) => `<div data-id="${a.id}" data-gate="${gateOf(a)}" style="border-top:1px solid var(--line);padding:10px 0">
        <p>${KIND[a.kind]}: ${esc(a.from)} ← ${esc(a.to)}، <bdi dir="ltr">${esc(formatPhone(a.phone))}</bdi>${a.reports ? ` · بلاغات ${a.reports}` : ''}${a.goods ? `<br>${esc(a.goods)}` : ''}${a.note ? `<br>${esc(a.note)}` : ''}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${a.status === 'hidden' || a.reports ? `<button class="btn btn-soft" type="button" data-sn="show">${a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ'}</button>` : ''}<button class="btn btn-soft" type="button" data-sn="drop">حذف</button><button class="btn btn-soft" type="button" data-sn="ban">حظر الرقم</button></div></div>`).join('')}
      ${solo ? `<p style="margin-top:12px" data-back><a class="btn btn-soft" href="#progs">كل البرامج</a></p><style>:has(> #shahn-ads) > :not(#shahn-ads) { display: none; }</style>` : ''}
      ${(flagged ? [] : banned).map((p) => `<p data-phone="${esc(p)}" data-gate="more" style="border-top:1px solid var(--line);padding-top:10px">محظور <bdi dir="ltr">${esc(formatPhone(p))}</bdi> <button class="btn btn-soft" type="button" data-sn="unban">رفع الحظر</button></p>`).join('')}`;
    el.append(box); if (kit.filterRows) kit.filterRows(box);
    quick(el, box);
    if (solo && !flagged) showGates(box, ads);
    box.onclick = async (e) => {
      const b = e.target.closest('[data-sn]'); if (!b) return;
      e.stopPropagation();
      const what = b.dataset.sn; const row = b.closest('[data-id], [data-phone]');
      if (what === 'ban' && !(await confirmBox('حظر الرقم؟ تُحذف كل إعلاناته ولا يعلن بعدها.', { ok: 'احظر', danger: true }))) return;
      if (what === 'drop' && ads.find((x) => x.id === Number(row.dataset.id))?.status !== 'wait' && !(await confirmBox('حذف الإعلان نهائياً؟', { ok: 'احذف', danger: true }))) return;
      b.disabled = true;
      try { await call(what, row.dataset.id ? { id: Number(row.dataset.id) } : { phone: row.dataset.phone }); toast('تم'); } catch (er) { toast(errMsg(er), true); }
      panel(el);
    };
  }
  // عدّادان في «مهام اليوم»: البلاغات تُلوَّن حين توجد، والإعلانات للعلم
  let got;
  const ads = () => { got = got || call('ads').then((r) => r.ads); return got; };
  // وجهات «أضف من رسالة» في الإدارة (الخانات المطلوبة ودالة الإضافة)
  const WHEN = { truck: { test: (t) => !/للبيع/.test(t) && (/(صندوق|صندوقي|سيارة|سوزوكي|بيك ?[اآأ]ب|شاحنة|براد)[^\n]{0,15}(فاضي|فاضية)/.test(t) || /سيارة\s*(?:ل|لل)?نقل|(?:بيك ?[اآأ]ب|سوزوكي|شاحنة|هونداي|بورتر)[^\n]{0,20}(?:لل?نقل|لل?شحن)|نقل\s+(?:ال)?(?:عفش|[أا]ثاث|بضائع|بضاعة)|شحن\s+(?:ال)?(?:بضائع|بضاعة)|النقل\s+والشحن|نقل\s+و ?توزيع/.test(t)) }, load: /(عندي|معي)\s*(بضاعة|حمولة|نقلة)|(بدي|مطلوب)\s*(شحن|سيارة شحن|سيارة نقل)/ };
  const dest = () => [['truck','اشحنلي: صندوقي فاضي'],['load','اشحنلي: عندي بضاعة']].map(([kind, label]) => ({
    prog: 'shahn', kind, ads: () => call('ads').then((r) => r.ads), label, short: kind === 'truck' ? '📦 سيارة نقل فاضية' : '📦 عنده بضاعة', match: WHEN[kind], fields: ['from', 'to'], cat: kind === 'truck' ? 28 : 0,
    add: (v) => api('/rest/v1/rpc/shahn_add', { method: 'POST', body: { p: { kind, note: v.note, phone: v.phone, from: v.from, to: v.to } } }),
  }));
  const task = () => {
    got = null;
    return [
      { href: '#progs?shahn=r', n: 0, label: 'بلاغات اشحنلي', hint: '', icon: 'flag', load: () => ads().then((l) => l.filter((a) => a.reports || a.status === 'hidden').length) },
      { href: '#progs?shahn', n: 0, rank: 0, label: 'إعلانات اشحنلي', hint: '', icon: 'grid', load: () => ads().then((l) => l.length) },
    ];
  };
  // بنود «الوارد»: ما ينتظر الموافقة أو عليه بلاغ
  const inbox = () => call('ads').then((r) => r.ads.filter((a) => a.status === 'hidden' || a.reports).map((a) => ({
    at: '', tag: 'اشحنلي', phone: a.phone, title: `من ${a.from} إلى ${a.to}`,
    text: [a.note || '', a.reports ? `بلاغات: ${a.reports}` : ''].filter(Boolean).join(' · '),
    acts: [a.status === 'wait' ? ['ok', 'موافقة ونشر', true] : ['show', a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ', true], ['drop', a.status === 'wait' ? 'رفض' : 'حذف'], ['ban', 'حظر الرقم']],
    run: async (k) => {
      if (k === 'ban' && !(await kit.confirmBox('حظر الرقم؟ تُحذف كل إعلاناته ولا يعلن بعدها.', { ok: 'احظر', danger: true }))) return false;
      if (k === 'drop' && a.status !== 'wait' && !(await kit.confirmBox('حذف الإعلان نهائياً؟', { ok: 'احذف', danger: true }))) return false;
      await call(k, { id: a.id });
      return true;
    },
  })));
  const sub = () => ['progs?shahn', 'اشحنلي'];
  return { sub, inbox, dest, progs: (el) => { panel(el); }, task };
}
