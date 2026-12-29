// «سوق حماة» في إدارة الدليل: ما ينتظر الموافقة أولاً، ثم البقية (حذف، إعادة إظهار، حظر رقم) تحت شاشة «البرامج».
import { esc, formatPhone, normalizePhone, toLatinDigits } from '/assets/js/core.js';

export function mount(kit) {
  const { api, toast, errMsg, confirmBox } = kit;
  const call = (p_act, p_arg = {}) => api('/rest/v1/rpc/souq_admin', { method: 'POST', body: { p_act, p_arg } });
  const KIND = { offer: 'معروض', want: 'مطلوب', lost: 'مفقودات' };
  const DEAL = { sale: 'بيع وشراء', rent: 'إيجار', free: 'تبرع', swap: 'تبديل', loan: 'إعارة', lost: 'مفقود', found: 'موجود' };
  const STATE = { wait: '<b>ينتظر موافقتك</b>', live: 'منشور', done: 'تم', hidden: '<b>مخفي ببلاغات</b>' };
  const KINDS = [['offer', 'معروض (للبيع، للإيجار…)'], ['want', 'مطلوب (للشراء، للاستئجار…)'], ['lost', 'مفقود أو موجود']];
  // النوع والقسم من نص الرسالة
  const DEALS = [['rent', /إيجار|ايجار|آجار|اجار|استئجار|للأجرة/], ['free', /مجان|تبرع|لوجه الله/], ['swap', /تبديل|للبدل|مبادلة/], ['loan', /إعارة|اعارة|استعارة/]];
  const CATS = [['estate', /بيت|شقة|منزل|محل|أرض|ارض|عقار|مزرعة|مستودع/], ['car', /سيارة|دراجة|موتور|بسكليت/], ['device', /موبايل|جوال|لابتوب|كمبيوتر|شاشة|تلفزيون|راوتر/],
    ['medical', /كرسي متحرك|سرير مشفى|عكاز|طبي|أكسجين|اكسجين/], ['home', /براد|غسالة|غرفة|كنباي|طقم|فرن|مروحة|مكيف|سجاد/], ['work', /مكنة|ماكينة|معدات|فترينة|رفوف|مولدة/]];
  const pick = (list, text, other) => (list.find(([, re]) => re.test(text)) || [other])[0];
  const add = (kind, v) => api('/rest/v1/rpc/souq_add', { method: 'POST', body: { p: { kind, deal: kind === 'lost' ? (/لقيت|وجدت|وجدنا|عثر|موجود/.test(v.note) && !/مفقود|ضاع|فقد/.test(v.note) ? 'found' : 'lost') : pick(DEALS, `${v.note} ${v.title}`, 'sale'), cat: pick(CATS, `${v.title} ${v.note}`, 'other'), note: v.note, phone: v.phone, title: v.title, area: v.area } } });
  // إضافة ما يصل على واتساب بلا شروط (0094): لصق الرسالة يملأ الرقم والملاحظة
  function quick(el, box) {
    const d = document.createElement('details');
    d.style.cssText = 'border-top:1px solid var(--line);padding:10px 0';
    d.innerHTML = `<summary><b>➕ إضافة إعلان من رسالة</b></summary><form style="display:grid;gap:8px;margin-top:8px">
      <textarea name="note" class="input" rows="3" placeholder="الصق رسالة واتساب"></textarea>
      <select name="kind" class="input">${KINDS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>
      <input name="title" class="input" required minlength="2" maxlength="60" placeholder="الغرض: براد، بيت…"><input name="area" class="input" maxlength="60" placeholder="الحي أو القرية (اختياري)">
      <input name="phone" class="input" dir="ltr" required placeholder="09xxxxxxxx">
      <button class="btn btn-primary">انشر</button></form>`;
    const f = d.querySelector('form');
    f.note.oninput = () => {
      const m = toLatinDigits(f.note.value).replace(/(\d)[ -](?=\d)/g, '$1').match(/(?:\+?963|00963|0)9\d{8}/);
      if (m) f.phone.value = normalizePhone(m[0]);
    };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const v = { note: f.note.value, phone: normalizePhone(toLatinDigits(f.phone.value)), title: f.title.value, area: f.area.value };
      try {
        const r = await add(f.kind.value, v);
        if (!r.ok) { toast('تحقق من الرقم والحقول', true); return; }
        toast('نُشر الإعلان'); panel(el);
      } catch (er) { toast(errMsg(er), true); }
    };
    box.querySelector('summary').after(d);
  }
  async function panel(el) {
    const q = location.hash.split('?')[1] || '';   // من «مهام اليوم»: souq
    if (q && !q.startsWith('souq')) return;
    let ads; let banned;
    try { [{ ads }, { banned }] = await Promise.all([call('ads'), call('list')]); } catch (e) { toast(errMsg(e), true); return; }
    if (!el.isConnected || !location.hash.startsWith('#progs')) return;
    el.querySelector('#souq-ads')?.remove();
    const box = document.createElement('details');
    box.id = 'souq-ads'; box.className = 'panel';
    const wait = ads.filter((a) => a.status === 'wait').length;
    box.open = !!q || wait > 0;
    box.innerHTML = `<summary><b>إعلانات سوق حماة (${ads.length})${wait ? ` · ${wait} تنتظر` : ''}</b></summary>${ads.map((a) => `<div data-id="${a.id}" style="border-top:1px solid var(--line);padding:10px 0">
        <p>${KIND[a.kind]} (${DEAL[a.deal]}): <b>${esc(a.title)}</b>، ${esc(a.area)}<br>${a.name ? `${esc(a.name)}، ` : ''}<bdi dir="ltr">${esc(formatPhone(a.phone))}</bdi> · ${STATE[a.status]}${a.reports ? ` · بلاغات ${a.reports}` : ''}${a.price ? `<br>السعر ${Number(a.price).toLocaleString('en-US')} ل.س` : ''}${a.note ? `<br>${esc(a.note)}` : ''}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap">${a.status === 'wait' ? '<button class="btn btn-primary" type="button" data-sq="ok">موافقة ونشر</button>' : ''}${a.status === 'hidden' || a.reports ? `<button class="btn btn-soft" type="button" data-sq="show">${a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ'}</button>` : ''}<button class="btn btn-soft" type="button" data-sq="drop">${a.status === 'wait' ? 'رفض' : 'حذف'}</button><button class="btn btn-soft" type="button" data-sq="ban">حظر الرقم</button></div></div>`).join('')}
      ${q ? `<p style="margin-top:12px"><a class="btn btn-soft" href="#progs">كل البرامج</a></p><style>:has(> #souq-ads) > :not(#souq-ads) { display: none; }</style>` : ''}
      ${banned.map((p) => `<p data-phone="${esc(p)}" style="border-top:1px solid var(--line);padding-top:10px">محظور <bdi dir="ltr">${esc(formatPhone(p))}</bdi> <button class="btn btn-soft" type="button" data-sq="unban">رفع الحظر</button></p>`).join('')}`;
    el.append(box);
    quick(el, box);
    box.onclick = async (e) => {
      const b = e.target.closest('[data-sq]'); if (!b) return;
      e.stopPropagation();
      const what = b.dataset.sq; const row = b.closest('[data-id], [data-phone]');
      if (what === 'ban' && !(await confirmBox('حظر الرقم؟ تُحذف كل إعلاناته ولا يعلن بعدها.', { ok: 'احظر', danger: true }))) return;
      b.disabled = true;
      try { await call(what, row.dataset.id ? { id: Number(row.dataset.id) } : { phone: row.dataset.phone }); toast('تم'); } catch (er) { toast(errMsg(er), true); }
      panel(el);
    };
  }
  // وجهات «أضف من رسالة» في الإدارة (الخانات المطلوبة ودالة الإضافة)
  const WHEN = { lost: /مفقود|ضاع|ضايع|فقدت|فقدنا|عثرت|عثرنا|لقيت|لقينا/, want: /(مطلوب|بدي|بحاجة)[^\n]{0,40}(للشراء|شراء|اشتري|أشتري|استئجار|للإيجار|للايجار|للآجار|تبرع)/, offer: /للبيع|للإيجار|للايجار|للآجار|للاجار|للتبديل|معروض|مجاناً|مجانا/ };
  const dest = () => [['lost', KINDS[2][1]], ['want', KINDS[1][1]], ['offer', KINDS[0][1]]].map(([kind, label]) => ({
    label, match: WHEN[kind], fields: ['title', 'area'], add: async (v) => (await add(kind, v)).ok,
  }));
  const task = () => [{ href: '#progs?souq', n: 0, rank: 1, label: 'إعلانات السوق', hint: 'تنتظر موافقتك أو عليها بلاغ', icon: 'tag', load: () => call('ads').then((r) => r.ads.filter((a) => a.status === 'wait' || a.status === 'hidden' || a.reports).length) }];
  // بنود «الوارد»: ما ينتظر الموافقة أو عليه بلاغ
  const inbox = () => call('ads').then((r) => r.ads.filter((a) => a.status === 'wait' || a.status === 'hidden' || a.reports).map((a) => ({
    at: a.at, tag: 'السوق', phone: a.phone, title: `${KIND[a.kind]} (${DEAL[a.deal]}): ${a.title}`,
    text: [[a.area, a.note].filter(Boolean).join('، '), a.reports ? `بلاغات: ${a.reports}` : ''].filter(Boolean).join(' · '),
    acts: [a.status === 'wait' ? ['ok', 'موافقة ونشر', true] : ['show', a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ', true], ['drop', a.status === 'wait' ? 'رفض' : 'حذف'], ['ban', 'حظر الرقم']],
    run: async (k) => {
      if (k === 'ban' && !(await kit.confirmBox('حظر الرقم؟ تُحذف كل إعلاناته ولا يعلن بعدها.', { ok: 'احظر', danger: true }))) return false;
      await call(k, { id: a.id });
      return true;
    },
  })));
  return { inbox, dest, progs: (el) => { panel(el); }, task };
}
