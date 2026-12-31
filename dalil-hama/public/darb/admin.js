// «رفيق الدرب» في إدارة الدليل: إعلانات اللوحة (حذف، إعادة إظهار، حظر رقم) تحت شاشة «البرامج». طلبات السائقين والمدارس في بطاقة البرنامج العامة.
import { esc, formatPhone, normalizePhone, toLatinDigits } from '/assets/js/core.js';

export function mount(kit) {
  const { api, toast, errMsg, confirmBox } = kit;
  const call = (p_act, p_arg = {}) => api('/rest/v1/rpc/darb_admin', { method: 'POST', body: { p_act, p_arg } });
  const KIND = { offer: 'معه سيارة', want: 'يبحث', school: 'مدارس' };
  // إضافة ما يصل على واتساب بلا شروط (0094): لصق الرسالة يملأ الرقم والملاحظة
  function quick(el, box) {
    const d = document.createElement('details');
    d.style.cssText = 'border-top:1px solid var(--line);padding:10px 0';
    d.dataset.quick = '';
    d.innerHTML = `<summary><b>➕ إضافة إعلان من رسالة</b></summary><form style="display:grid;gap:8px;margin-top:8px">
      <textarea name="note" class="input" rows="3" placeholder="الصق رسالة واتساب"></textarea>
      <select name="kind" class="input">${[['offer','معي سيارة'],['want','أبحث عن سيارة']].map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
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
        const r = await api('/rest/v1/rpc/darb_add', { method: 'POST', body: { p } });
        if (!r.ok) { toast('تحقق من الرقم والحقول', true); return; }
        toast('نُشر الإعلان'); panel(el);
      } catch (er) { toast(errMsg(er), true); }
    };
    box.querySelector('summary').after(d);
  }
  // بوابات البرنامج في أسفل الشاشة (طلب مجيد 31/12)
  const GATES = [['offer', '🚗', 'سيارات'], ['want', '🙋', 'ركاب'], ['add', '➕', 'أضف'], ['match', '🤝', 'مطابقات'], ['more', '⚙️', 'المزيد']];
  const gateOf = (a) => [a.kind, ...(a.status === 'wait' || a.status === 'hidden' || a.reports ? ['more'] : [])].join(' ');
  let gate = 'offer';
  function showGates(box, ads) {
    const paint = () => {
      let n = 0;
      for (const r of box.querySelectorAll('[data-gate]')) { const on = r.dataset.gate.split(' ').includes(gate); r.classList.toggle('gate-off', !on); if (on && r.dataset.id) n++; }
      const search = box.querySelector('input[type=search]'); if (search) search.classList.toggle('gate-off', gate === 'add' || gate === 'more');
      const quickBox = box.querySelector('[data-quick]'); quickBox.classList.toggle('gate-off', gate !== 'add'); quickBox.open = gate === 'add';
      box.querySelector('[data-none]').hidden = n > 0 || gate === 'add';
      box.querySelector('[data-back]').classList.toggle('gate-off', gate !== 'more');
      kit.gates(GATES.map(([k, ic, l]) => [k, ic, l, k === 'add' || k === 'match' ? 0 : ads.filter((a) => gateOf(a).split(' ').includes(k)).length]), gate, (k) => {
        if (k === 'match') { location.hash = 'match?b=darb'; return; }
        gate = k; paint(); window.scrollTo(0, 0);
      });
    };
    box.querySelector('summary').insertAdjacentHTML('afterend', '<p class="muted" data-none hidden>لا شيء هنا.</p>');
    paint();
  }
  async function panel(el) {
    const q = location.hash.split('?')[1] || '';   // من «مهام اليوم»: darb أو darb=r (البلاغات وحدها)
    if (q && !q.startsWith('darb')) return;
    const solo = q.startsWith('darb'); const flagged = q === 'darb=r';
    const here = () => el.isConnected && location.hash.startsWith('#progs') && (location.hash.split('?')[1] || '') === q;   // انتقل إلى بوابة أخرى قبل وصول الرد
    let ads; let banned;
    try { [{ ads }, { banned }] = await Promise.all([call('ads'), call('list')]); } catch (e) {
      if (!here()) return;
      if (!q) { toast(errMsg(e), true); return; }
      el.innerHTML = `<div class="empty"><h3>تعذّر التحميل</h3><p>${esc(errMsg(e))}</p><button class="btn btn-soft" type="button">إعادة المحاولة</button></div>`;
      el.querySelector('button').onclick = () => panel(el); return;
    }
    if (!here()) return;
    el.querySelector('#darb-ads')?.remove();
    const box = document.createElement('details');
    box.id = 'darb-ads'; box.className = 'panel';
    const hidden = ads.filter((a) => a.status === 'hidden').length;
    box.open = solo || hidden > 0;
    const list = flagged ? ads.filter((a) => a.reports || a.status === 'hidden') : ads;
    box.innerHTML = `<summary><b>إعلانات رفيق الدرب (${ads.length})${hidden ? ` · ${hidden} مخفي ببلاغات` : ''}</b></summary>${flagged && !list.length ? '<p style="margin-top:10px">لا بلاغات.</p>' : ''}${list.map((a) => `<div data-id="${a.id}" data-gate="${gateOf(a)}" style="border-top:1px solid var(--line);padding:10px 0">
        <p>${KIND[a.kind]}: ${esc(a.from)} ← ${esc(a.to)}، <bdi dir="ltr">${esc(formatPhone(a.phone))}</bdi>${a.reports ? ` · بلاغات ${a.reports}` : ''}${a.note ? `<br>${esc(a.note)}` : ''}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${a.status === 'hidden' || a.reports ? `<button class="btn btn-soft" type="button" data-rf="show">${a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ'}</button>` : ''}<button class="btn btn-soft" type="button" data-rf="drop">حذف</button><button class="btn btn-soft" type="button" data-rf="ban">حظر الرقم</button></div></div>`).join('')}
      ${solo ? `<p style="margin-top:12px" data-back><a class="btn btn-soft" href="#progs">كل البرامج</a></p><style>:has(> #darb-ads) > :not(#darb-ads) { display: none; }</style>` : ''}
      ${(flagged ? [] : banned).map((p) => `<p data-phone="${esc(p)}" data-gate="more" style="border-top:1px solid var(--line);padding-top:10px">محظور <bdi dir="ltr">${esc(formatPhone(p))}</bdi> <button class="btn btn-soft" type="button" data-rf="unban">رفع الحظر</button></p>`).join('')}`;
    el.append(box); if (kit.filterRows) kit.filterRows(box);
    quick(el, box);
    if (solo && !flagged) showGates(box, ads);
    box.onclick = async (e) => {
      const b = e.target.closest('[data-rf]'); if (!b) return;
      e.stopPropagation();
      const what = b.dataset.rf; const row = b.closest('[data-id], [data-phone]');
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
  // العمرة والحج ليست «رفيق الدرب» (طلب مجيد 31/12): بطاقة مكتب سفر وعرض في السوق
  const HAJJ = /(?<![\u0621-\u064A])(?:ال)?(?:عمرة|العمره|حج|الحج)(?![\u0621-\u064A])/;
  const WHEN = { want: /(أبحث|ابحث|بدي|مطلوب|محتاج)\s*(عن|على)?\s*(سيارة ركاب|توصيلة|مقعد|سيارة (?:على|ع|إلى|الى) )/, offer: { test: (t) => !/للبيع|مطلوب (?:سائق|شوفير)/.test(t) && !HAJJ.test(t) && (/(مقعد|مقاعد)\s*(فاضي|شاغر|متوفر)|(رايح|طالع|نازل|مسافر)\s+(من|على|ع|إلى|الى)\s/.test(t) || /(?<![\u0621-\u064A])(?:تكسي|تاكسي|سرفيس|فان|سفريات)(?![\u0621-\u064A])[^]*(?:المطار|مطار|دمشق|الشام|حلب|حمص|بيروت|طرطوس|اللاذقية|إدلب|ادلب|جامعة|مدارس|طلبات)/.test(t) || /سفريات[^]*(?:تأجير|تاجير)\s+(?:ال)?سيارات/.test(t)) } };
  const dest = () => [['offer','رفيق الدرب: معي سيارة'],['want','رفيق الدرب: أبحث عن سيارة']].map(([kind, label]) => ({
    prog: 'darb', kind, ads: () => call('ads').then((r) => r.ads), label, short: kind === 'offer' ? '🚗 سيارة ركاب' : '🚗 يبحث عن سيارة', match: WHEN[kind], fields: ['from', 'to'], cat: kind === 'offer' ? 31 : 0,
    add: (v) => api('/rest/v1/rpc/darb_add', { method: 'POST', body: { p: { kind, note: v.note, phone: v.phone, from: v.from, to: v.to } } }),
  }));
  const task = () => {
    got = null;
    return [
      { href: '#progs?darb=r', n: 0, label: 'بلاغات رفيق الدرب', hint: '', icon: 'flag', load: () => ads().then((l) => l.filter((a) => a.reports || a.status === 'hidden').length) },
      { href: '#progs?darb', n: 0, rank: 0, label: 'إعلانات رفيق الدرب', hint: '', icon: 'pin', load: () => ads().then((l) => l.length) },
    ];
  };
  // بنود «الوارد»: ما ينتظر الموافقة أو عليه بلاغ
  const inbox = () => call('ads').then((r) => r.ads.filter((a) => a.status === 'hidden' || a.reports).map((a) => ({
    at: '', tag: 'رفيق الدرب', phone: a.phone, title: `من ${a.from} إلى ${a.to}`,
    text: [a.note || '', a.reports ? `بلاغات: ${a.reports}` : ''].filter(Boolean).join(' · '),
    acts: [a.status === 'wait' ? ['ok', 'موافقة ونشر', true] : ['show', a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ', true], ['drop', a.status === 'wait' ? 'رفض' : 'حذف'], ['ban', 'حظر الرقم']],
    run: async (k) => {
      if (k === 'ban' && !(await kit.confirmBox('حظر الرقم؟ تُحذف كل إعلاناته ولا يعلن بعدها.', { ok: 'احظر', danger: true }))) return false;
      if (k === 'drop' && a.status !== 'wait' && !(await kit.confirmBox('حذف الإعلان نهائياً؟', { ok: 'احذف', danger: true }))) return false;
      await call(k, { id: a.id });
      return true;
    },
  })));
  const sub = () => ['progs?darb', 'رفيق الدرب'];
  return { sub, inbox, dest, progs: (el) => { panel(el); }, task };
}
