// «وظائف وأعمال» في إدارة الدليل: ما ينتظر الموافقة أولاً، ثم البقية (حذف، إعادة إظهار، حظر رقم) تحت شاشة «البرامج».
import { esc, formatPhone, normalizePhone, toLatinDigits } from '/assets/js/core.js';

export function mount(kit) {
  const { api, toast, errMsg, confirmBox } = kit;
  const call = (p_act, p_arg = {}) => api('/rest/v1/rpc/amal_admin', { method: 'POST', body: { p_act, p_arg } });
  const KIND = { need: 'مطلوب', seek: 'يبحث عن عمل' };
  const JOB = { job: 'وظيفة', day: 'يومي أو مهمة' };
  const STATE = { wait: '<b>ينتظر موافقتك</b>', live: 'منشور', done: 'تم', hidden: '<b>مخفي ببلاغات</b>' };
  // إضافة ما يصل على واتساب بلا شروط (0094): لصق الرسالة يملأ الرقم والملاحظة
  function quick(el, box) {
    const d = document.createElement('details');
    d.style.cssText = 'border-top:1px solid var(--line);padding:10px 0';
    d.dataset.quick = '';
    d.innerHTML = `<summary><b>➕ إضافة إعلان من رسالة</b></summary><form style="display:grid;gap:8px;margin-top:8px">
      <textarea name="note" class="input" rows="3" placeholder="الصق رسالة واتساب"></textarea>
      <select name="kind" class="input">${[['need','مطلوب: إصلاح/عامل/موظف'],['seek','معروض: صنعة/خبرة/ورشة']].map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
      <input name="title" class="input" required minlength="2" maxlength="60" placeholder="العمل: محاسب، ناطور…"><input name="area" class="input" maxlength="60" placeholder="الحي أو القرية (اختياري)">
      <input name="phone" class="input" dir="ltr" required placeholder="09xxxxxxxx">
      <button class="btn btn-primary">انشر</button></form>`;
    const f = d.querySelector('form');
    f.note.oninput = () => {
      const m = toLatinDigits(f.note.value).replace(/(\d)[ -](?=\d)/g, '$1').match(/(?:\+?963|00963|0)9\d{8}/);
      if (m) f.phone.value = normalizePhone(m[0]);
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const p = { kind: f.kind.value, note: f.note.value, phone: normalizePhone(toLatinDigits(f.phone.value)), title: f.title.value, area: f.area.value };
      try {
        const r = await api('/rest/v1/rpc/amal_add', { method: 'POST', body: { p } });
        if (!r.ok) { toast('تحقق من الرقم والحقول', true); return; }
        toast('نُشر الإعلان'); panel(el);
      } catch (er) { toast(errMsg(er), true); }
    };
    box.querySelector('summary').after(d);
  }
  // بوابات البرنامج في أسفل الشاشة (طلب مجيد 31/12)
  const GATES = [['need', '👔', 'يطلبون'], ['seek', '🧰', 'يعرضون'], ['add', '➕', 'أضف'], ['match', '🤝', 'مطابقات'], ['more', '⚙️', 'المزيد']];
  const gateOf = (a) => [a.kind, ...(a.status === 'wait' || a.status === 'hidden' || a.reports ? ['more'] : [])].join(' ');
  let gate = 'need';
  function showGates(box, ads) {
    const paint = () => {
      let n = 0;
      for (const r of box.querySelectorAll('[data-gate]')) { const on = r.dataset.gate.split(' ').includes(gate); r.classList.toggle('gate-off', !on); if (on && r.dataset.id) n++; }
      const search = box.querySelector('input[type=search]'); if (search) search.classList.toggle('gate-off', gate === 'add' || gate === 'more');
      const quickBox = box.querySelector('[data-quick]'); quickBox.classList.toggle('gate-off', gate !== 'add'); quickBox.open = gate === 'add';
      box.querySelector('[data-none]').hidden = n > 0 || gate === 'add';
      box.querySelector('[data-back]').classList.toggle('gate-off', gate !== 'more');
      kit.gates(GATES.map(([k, ic, l]) => [k, ic, l, k === 'add' || k === 'match' ? 0 : ads.filter((a) => gateOf(a).split(' ').includes(k)).length]), gate, (k) => {
        if (k === 'match') { location.hash = 'match?b=amal'; return; }
        gate = k; paint(); window.scrollTo(0, 0);
      });
    };
    box.querySelector('summary').insertAdjacentHTML('afterend', '<p class="muted" data-none hidden>لا شيء هنا.</p>');
    paint();
  }
  async function panel(el) {
    const q = location.hash.split('?')[1] || '';   // من «مهام اليوم»: amal
    if (q && !q.startsWith('amal')) return;
    const here = () => el.isConnected && location.hash.startsWith('#progs') && (location.hash.split('?')[1] || '') === q;   // انتقل إلى بوابة أخرى قبل وصول الرد
    let ads; let banned;
    try { [{ ads }, { banned }] = await Promise.all([call('ads'), call('list')]); } catch (e) {
      if (!here()) return;
      if (!q) { toast(errMsg(e), true); return; }
      el.innerHTML = `<div class="empty"><h3>تعذّر التحميل</h3><p>${esc(errMsg(e))}</p><button class="btn btn-soft" type="button">إعادة المحاولة</button></div>`;
      el.querySelector('button').onclick = () => panel(el); return;
    }
    if (!here()) return;
    el.querySelector('#amal-ads')?.remove();
    const box = document.createElement('details');
    box.id = 'amal-ads'; box.className = 'panel';
    const wait = ads.filter((a) => a.status === 'wait').length;
    box.open = !!q || wait > 0;
    box.innerHTML = `<summary><b>إعلانات وظائف وأعمال (${ads.length})${wait ? ` · ${wait} تنتظر` : ''}</b></summary>${ads.map((a) => `<div data-id="${a.id}" data-gate="${gateOf(a)}" style="border-top:1px solid var(--line);padding:10px 0">
        <p>${KIND[a.kind]} (${JOB[a.job]}): <b>${esc(a.title)}</b>، ${esc(a.area)}<br>${a.name ? `${esc(a.name)}، ` : ''}<bdi dir="ltr">${esc(formatPhone(a.phone))}</bdi> · ${STATE[a.status]}${a.reports ? ` · بلاغات ${a.reports}` : ''}${a.note ? `<br>${esc(a.note)}` : ''}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${a.status === 'wait' ? '<button class="btn btn-primary" type="button" data-am="ok">موافقة ونشر</button>' : ''}${a.status === 'hidden' || a.reports ? `<button class="btn btn-soft" type="button" data-am="show">${a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ'}</button>` : ''}<button class="btn btn-soft" type="button" data-am="drop">${a.status === 'wait' ? 'رفض' : 'حذف'}</button><button class="btn btn-soft" type="button" data-am="ban">حظر الرقم</button></div></div>`).join('')}
      ${q ? `<p style="margin-top:12px" data-back><a class="btn btn-soft" href="#progs">كل البرامج</a></p><style>:has(> #amal-ads) > :not(#amal-ads) { display: none; }</style>` : ''}
      ${banned.map((p) => `<p data-phone="${esc(p)}" data-gate="more" style="border-top:1px solid var(--line);padding-top:10px">محظور <bdi dir="ltr">${esc(formatPhone(p))}</bdi> <button class="btn btn-soft" type="button" data-am="unban">رفع الحظر</button></p>`).join('')}`;
    el.append(box); if (kit.filterRows) kit.filterRows(box);
    quick(el, box);
    if (q) showGates(box, ads);
    box.onclick = async (e) => {
      const b = e.target.closest('[data-am]'); if (!b) return;
      e.stopPropagation();
      const what = b.dataset.am; const row = b.closest('[data-id], [data-phone]');
      if (what === 'ban' && !(await confirmBox('حظر الرقم؟ تُحذف كل إعلاناته ولا يعلن بعدها.', { ok: 'احظر', danger: true }))) return;
      if (what === 'drop' && ads.find((x) => x.id === Number(row.dataset.id))?.status !== 'wait' && !(await confirmBox('حذف الإعلان نهائياً؟', { ok: 'احذف', danger: true }))) return;
      b.disabled = true;
      try { await call(what, row.dataset.id ? { id: Number(row.dataset.id) } : { phone: row.dataset.phone }); toast('تم'); } catch (er) { toast(errMsg(er), true); }
      panel(el);
    };
  }
  // وجهات «أضف من رسالة» في الإدارة (الخانات المطلوبة ودالة الإضافة)
  // «أضف»: صنعة أو ورشة تعرض خدمتها، وعائلة أو شخص يبحث عن عمل
  const CRAFT = /نستلم|ورش[ةه]|معلم\s|فني\s+(?!واجه)|تركيب|صيان[ةه]|تصليح|عتال[ةه]|دهان|بلاط|سباك|كهربجي/;
  const SEEK = /(أبحث|ابحث|بدور|عم دور|بدي)\s*(عن|على)?\s*(عمل|شغل|وظيفة)/;
  const NEED = /(مطلوب|بحاجة)[^\n]{0,40}(عامل|موظف|شب|شاب|صبية|آنسة|انسة|معلم|سائق|محاسب|كاشير|أجير|اجير|للعمل|للشغل|وظيفة)/;
  const goods = (t) => /للبيع|لل[إا]يجار|لل[آا]جار|طابو|نضيف|اكساء|إكساء/.test(t);
  const need = (t) => !SEEK.test(t) && !/بحاج[ةه]\s+(?:إلى\s+|الى\s+|ل)?(?:وظيف|عمل|شغل)/.test(t) && (NEED.test(t) || /(مطلوب|بدي|بحاجة)[^\n]{0,25}(إصلاح|اصلاح|تصليح|صيان[ةه]|معلم|فني|صنايعي|ورش[ةه])/.test(t)) && !goods(t);
  const WHEN = { need: { test: need }, seek: { test: (t) => !need(t) && (SEEK.test(t) || /بحاج[ةه]\s+(?:إلى\s+|الى\s+|ل)?(?:وظيف|عمل|شغل)/.test(t) || /تبحث[^\n]{0,20}(مزرعة|عمل|شغل)|للنطارة/.test(t) || (!goods(t) && /(?:^|\s)(?:نستلم|تنجيد\s(?!جديد)|تركيب\s(?!جديد)|صيان[ةه]\s|تصليح\s|ورش[ةه]\s+(?:دهان|بلاط|كهرباء|صحي|عمار|جبصين|حداد[ةه]|نجار[ةه])|(?:فني|معلم)\s+(?:دهان|بلاط|كهرباء|صحي|تكييف|تبريد|غسالات))/.test(t))) } };
  const ads = () => call('ads').then((r) => r.ads);
  const dest = () => [['need','مطلوب: إصلاح/عامل/موظف'],['seek','معروض: صنعة/خبرة/ورشة']].map(([kind, label]) => ({
    prog: 'amal', kind, ads, label, short: kind === 'need' ? '👷 مطلوب عامل/إصلاح' : '🧰 صنعة/يبحث عن عمل', match: WHEN[kind], fields: ['title', 'area'],
    add: (v) => api('/rest/v1/rpc/amal_add', { method: 'POST', body: { p: { kind, job: CRAFT.test(v.note) ? 'day' : 'job', note: v.note, phone: v.phone, title: v.title, area: v.area } } }),
  }));
  const task = () => [{ href: '#progs?amal', n: 0, rank: 1, label: 'إعلانات عمل', hint: 'تنتظر موافقتك أو عليها بلاغ', icon: 'tag', load: () => call('ads').then((r) => r.ads.filter((a) => a.status === 'wait' || a.status === 'hidden' || a.reports).length) }];
  // بنود «الوارد»: ما ينتظر الموافقة أو عليه بلاغ
  const inbox = () => call('ads').then((r) => r.ads.filter((a) => a.status === 'wait' || a.status === 'hidden' || a.reports).map((a) => ({
    at: a.at, tag: 'العمل', phone: a.phone, title: `${KIND[a.kind]}: ${a.title}`,
    text: [[a.area, a.note].filter(Boolean).join('، '), a.reports ? `بلاغات: ${a.reports}` : ''].filter(Boolean).join(' · '),
    acts: [a.status === 'wait' ? ['ok', 'موافقة ونشر', true] : ['show', a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ', true], ['drop', a.status === 'wait' ? 'رفض' : 'حذف'], ['ban', 'حظر الرقم']],
    run: async (k) => {
      if (k === 'ban' && !(await kit.confirmBox('حظر الرقم؟ تُحذف كل إعلاناته ولا يعلن بعدها.', { ok: 'احظر', danger: true }))) return false;
      if (k === 'drop' && a.status !== 'wait' && !(await kit.confirmBox('حذف الإعلان نهائياً؟', { ok: 'احذف', danger: true }))) return false;
      await call(k, { id: a.id });
      return true;
    },
  })));
  const sub = () => ['progs?amal', 'عمل'];
  return { sub, inbox, dest, progs: (el) => { panel(el); }, task };
}
