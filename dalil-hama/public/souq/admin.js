// «سوق حماة» في إدارة الدليل: ما ينتظر الموافقة أولاً، ثم البقية (حذف، إعادة إظهار، حظر رقم) تحت شاشة «البرامج».
import { esc, formatPhone, normalizePhone, toLatinDigits, normalize } from '/assets/js/core.js';

export function mount(kit) {
  const { api, toast, errMsg, confirmBox } = kit;
  const call = (p_act, p_arg = {}) => api('/rest/v1/rpc/souq_admin', { method: 'POST', body: { p_act, p_arg } });
  const KIND = { offer: 'معروض', want: 'مطلوب', lost: 'مفقودات' };
  const DEAL = { sale: 'بيع وشراء', rent: 'إيجار', free: 'تبرع', swap: 'تبديل', loan: 'إعارة', lost: 'مفقود', found: 'موجود' };
  const STATE = { wait: '<b>ينتظر موافقتك</b>', live: 'منشور', done: 'تم', hidden: '<b>مخفي ببلاغات</b>' };
  const KINDS = [['offer', 'معروض (للبيع، للإيجار…)'], ['want', 'مطلوب (للشراء، للاستئجار…)'], ['lost', 'مفقود أو موجود']];
  // النوع والقسم من نص الرسالة
  const DEALS = [['rent', /إيجار|ايجار|آجار|اجار|استئجار|للأجرة/], ['free', /مجان|تبرع|لوجه الله/], ['swap', /تبديل|للبدل|مبادلة/], ['loan', /إعارة|اعارة|استعارة/]];
  // «التوصيل مجاني» ليس تبرعاً
  const dealOf = (t) => pick(DEALS, t.replace(/(?:ال)?(?:توصيل|تركيب|نقل|فحص|استشارة)\S*(?: \S+)? مجان\S*/g, ''), 'sale');
  // كلمة كاملة (مع ال وو ولل وبال): «منزلية» ليست «منزل»
  const word = (list) => new RegExp(`(?:^|[\\s(«])(?:و)?(?:ال|لل|بال)?(?:${list})(?=$|[\\s،.,:)»])`);
  const CATS = [['estate', word('بيت|شقه|شق[ةه]|شقتين|منزل|محل|محلين|[أا]رض|عقار|مزرع[ةه]|مستودع|دار|حوش|ملحق|دكان|محضر|فيلا|طابو|مكتب|مكاتب|قبو')], ['home', /(?:كرسي|عرباي[ةه]|سرير) (?:سيارة|اطفال|أطفال)/], ['other', /بطاري[ةه] (?:ال)?سيارة/], ['car', /سيارة|دراجة|موتور|بسكليت|[أا]فانتي|كولف/], ['device', /موبايل|جوال|لابتوب|كمبيوتر|شاشة|تلفزيون|راوتر/],
    ['medical', /كرسي متحرك|سرير مشفى|عكاز|طبي(?!ع)|أكسجين|اكسجين/], ['home', /براد|غسال|غرف[ةه]|غرف نوم|كنب|كنباي|طقم|فرن|مروحة|مكيف|سجاد|مفروشات|مطابخ|خزان[ةه]|ديوان|دفاي[ةه]|صوبي?[ةه]|مغسل[ةه]|طاول[ةه]|تخت|سرير|فرام[ةه]|شمعدان/], ['work', /مكنة|ماكينة|معدات|فترينة|رفوف|مولدة/]];
  const pick = (list, text, other) => (list.find(([, re]) => re.test(text)) || [other])[0];
  // الغرض يُحكم به أولاً، ثم نص الرسالة («البيع من بيت» ليس عقاراً)
  const catOf = (title, note) => pick(CATS, title, '') || pick(CATS, String(note).replace(/من (?:ال)?بيت/g, '').replace(/(?:جانب|مقابل|قرب|خلف) (?:محل|بيت|منزل)/g, '').replace(/(?:تواصل|اتصال)\S* (?:على |ع )?(?:ال)?(?:موبايل|جوال)/g, ''), 'other');
  const bag = (a) => new Set(normalize(`${a.title} ${a.note}`).split(' ').filter((w) => w.length > 2));
  /** إعلان منشور للرقم نفسه يشبهه في معظم كلماته */
  const twin = (ads, p) => ads.find((a) => {
    if (a.phone !== p.phone || a.deal !== p.deal) return false;
    const x = bag(a); const y = bag(p);
    return [...x].filter((w) => y.has(w)).length >= 0.7 * Math.min(x.size, y.size);
  });
  const add = async (kind, v) => {
    const p = { kind, deal: kind === 'lost' ? (/لقيت|وجدت|وجدنا|عثر|موجود/.test(v.note) && !/مفقود|ضاع|ضايع|ضائع|فقد/.test(v.note) ? 'found' : 'lost') : dealOf(`${v.note} ${v.title}`), cat: catOf(v.title, v.note), note: v.note, phone: v.phone, title: v.title, area: v.area };
    const old = twin((await call('ads')).ads, p);
    if (old && !(await kit.confirmBox(`للرقم إعلان يشبهه: «${old.title}». أتنشره مع ذلك؟`, { ok: 'انشره' }))) return { ok: false, error: 'dup' };
    return api('/rest/v1/rpc/souq_add', { method: 'POST', body: { p } });
  };
  // إضافة ما يصل على واتساب بلا شروط (0094): لصق الرسالة يملأ الرقم والملاحظة
  function quick(el, box) {
    const d = document.createElement('details');
    d.style.cssText = 'border-top:1px solid var(--line);padding:10px 0';
    d.dataset.quick = '';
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
        if (!r.ok) { toast(r.error === 'dup' ? 'لم يُنشر: مكرر' : 'تحقق من الرقم والحقول', true); return; }
        toast('نُشر الإعلان'); panel(el);
      } catch (er) { toast(errMsg(er), true); }
    };
    box.querySelector('summary').after(d);
  }
  const picLib = () => import('./pics.js?v=1');
  const pic = (id, n) => api('/rest/v1/rpc/sq_pic', { method: 'POST', body: { p_id: id, p_n: n } });
  const CAT = { estate: 'عقار', car: 'سيارات', device: 'أجهزة', home: 'منزل', medical: 'طبي', work: 'عدة وعمل', other: 'غيرها' };
  /** لا دالة تعديل في القاعدة: يُنشر الإعلان من جديد في مكانه الصحيح، ثم تُنقل صوره وعرضه، ثم يُحذف القديم */
  async function moveAd(a, kind, cat) {
    const r = await api('/rest/v1/rpc/souq_add', { method: 'POST', body: { p: { kind, cat, deal: kind === 'lost' ? (a.deal === 'found' ? 'found' : 'lost') : (['lost', 'found'].includes(a.deal) ? 'sale' : a.deal), title: a.title, area: a.area, note: a.price ? `${a.note || ''} السعر ${Number(a.price).toLocaleString('en-US')} ل.س`.trim() : a.note, phone: a.phone } } });
    if (!r.ok) throw new Error('bad');
    try {
      for (const n of a.pics || []) {
        const got = await pic(a.id, n); const data = got && (got.pic || got);
        if (typeof data !== 'string' || !(await api('/rest/v1/rpc/sq_pic_put', { method: 'POST', body: { p: { id: r.id, n, pic: data } } })).ok) throw new Error('pic');
      }
      const [s] = await api('/rest/v1/settings?key=eq.offers&select=value');
      const items = (s && s.value && s.value.items) || [];
      if (items.some((o) => o.s === a.id)) await api('/rest/v1/settings?on_conflict=key', { method: 'POST', body: { key: 'offers', value: { items: items.map((o) => (o.s === a.id ? { ...o, s: r.id } : o)) }, is_public: true }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
    } catch (er) { await call('drop', { id: r.id }); throw er; }
    await call('drop', { id: a.id });
  }
  function askMove(a, done) {
    const d = document.createElement('dialog');
    d.style.cssText = 'width:min(94vw,420px);border:0;border-radius:14px;padding:14px';
    const opt = (map, on) => Object.entries(map).map(([v, t]) => `<option value="${v}"${v === on ? ' selected' : ''}>${t}</option>`).join('');
    d.innerHTML = `<form method="dialog" style="display:grid;gap:8px"><b>${esc(a.title)}</b><label>النوع<select name="kind" class="input">${opt(KIND, a.kind)}</select></label><label>القسم<select name="cat" class="input">${opt(CAT, a.cat)}</select></label>
      <button class="btn btn-primary" value="ok">انقله</button><button class="btn btn-soft" value="">إلغاء</button></form>`;
    d.addEventListener('close', async () => {
      const f = d.querySelector('form'); const kind = f.kind.value; const cat = f.cat.value; const ok = d.returnValue === 'ok'; d.remove();
      if (!ok || (kind === a.kind && cat === a.cat)) return;
      try { await moveAd(a, kind, cat); toast('نُقل إلى مكانه'); } catch (er) { toast(errMsg(er), true); }
      done();
    });
    document.body.append(d); d.showModal();
  }
  async function viewPics(a) {
    const { showPics } = await picLib();
    const d = document.createElement('dialog');
    d.style.cssText = 'width:min(94vw,460px);border:0;border-radius:14px;padding:14px';
    d.innerHTML = `<div style="display:flex;gap:8px"><button class="btn btn-primary" type="button" data-x>إغلاق</button><button class="btn btn-soft" type="button" data-del>احذف الصور</button></div><div></div>`;
    d.addEventListener('close', () => d.remove());
    d.querySelector('[data-x]').onclick = () => d.close();
    d.querySelector('[data-del]').onclick = async () => {
      try { for (const n of a.pics) await api('/rest/v1/rpc/sq_pic_put', { method: 'POST', body: { p: { id: a.id, n, pic: '' } } }); toast('حُذفت الصور'); d.close(); } catch (er) { toast(errMsg(er), true); }
    };
    document.body.append(d); d.showModal();
    showPics(d.lastElementChild, a.pics, (n) => pic(a.id, n));
  }
  /** يصغّر الصور ويرفعها في الأماكن الفارغة، ويعيد عدد ما رُفع */
  async function putPics(id, files, kind, free = kind === 'want' ? [0] : [0, 1, 2]) {
    const { shrink } = await picLib();
    let n = 0;
    for (const file of [...files].slice(0, free.length)) {
      const d = await shrink(file);
      if (d && (await api('/rest/v1/rpc/sq_pic_put', { method: 'POST', body: { p: { id, n: free[n], pic: d } } })).ok) n += 1;
    }
    return n;
  }
  function pickPics(a, done) {
    const free = (a.kind === 'want' ? [0] : [0, 1, 2]).filter((n) => !(a.pics || []).includes(n));
    if (!free.length) { toast('صوره مكتملة. احذفها أولاً', true); return; }
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = free.length > 1;
    inp.onchange = async () => {
      try {
        const n = await putPics(a.id, inp.files, a.kind, free);
        toast(n ? `أضيفت ${n} صور` : 'لم تُرفع أي صورة', !n);
      } catch (er) { toast(errMsg(er), true); }
      done();
    };
    inp.click();
  }
  // بوابات البرنامج في أسفل الشاشة (طلب مجيد 31/12)
  const GATES = [['offer', '🏷️', 'معروض'], ['want', '🙋', 'مطلوب'], ['lost', '🔍', 'مفقود'], ['add', '➕', 'أضف'], ['match', '🤝', 'مطابقات'], ['more', '⚙️', 'المزيد']];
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
        if (k === 'match') { location.hash = 'match?b=souq'; return; }
        gate = k; paint(); window.scrollTo(0, 0);
      });
    };
    box.querySelector('summary').insertAdjacentHTML('afterend', '<p class="muted" data-none hidden>لا شيء هنا.</p>');
    paint();
  }
  async function panel(el) {
    const q = location.hash.split('?')[1] || '';   // من «مهام اليوم»: souq
    if (q && !q.startsWith('souq')) return;
    const here = () => el.isConnected && location.hash.startsWith('#progs') && (location.hash.split('?')[1] || '') === q;   // انتقل إلى بوابة أخرى قبل وصول الرد
    let ads; let banned;
    try { [{ ads }, { banned }] = await Promise.all([call('ads'), call('list')]); } catch (e) {
      if (!here()) return;
      if (!q) { toast(errMsg(e), true); return; }
      el.innerHTML = `<div class="empty"><h3>تعذّر التحميل</h3><p>${esc(errMsg(e))}</p><button class="btn btn-soft" type="button">إعادة المحاولة</button></div>`;
      el.querySelector('button').onclick = () => panel(el); return;
    }
    if (!here()) return;
    el.querySelector('#souq-ads')?.remove();
    const box = document.createElement('details');
    box.id = 'souq-ads'; box.className = 'panel';
    const wait = ads.filter((a) => a.status === 'wait').length;
    box.open = !!q || wait > 0;
    box.innerHTML = `<summary><b>إعلانات سوق حماة (${ads.length})${wait ? ` · ${wait} تنتظر` : ''}</b></summary>${ads.map((a) => `<div data-id="${a.id}" data-gate="${gateOf(a)}" style="border-top:1px solid var(--line);padding:10px 0">
        <p>${KIND[a.kind]} (${DEAL[a.deal]}): <b>${esc(a.title)}</b>، ${esc(a.area)}<br>${a.name ? `${esc(a.name)}، ` : ''}<bdi dir="ltr">${esc(formatPhone(a.phone))}</bdi> · ${STATE[a.status]}${a.reports ? ` · بلاغات ${a.reports}` : ''}${a.price ? `<br>السعر ${Number(a.price).toLocaleString('en-US')} ل.س` : ''}${a.note ? `<br>${esc(a.note)}` : ''}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn btn-soft" type="button" data-sq="move">✏️ صحّح مكانه</button><button class="btn btn-soft" type="button" data-sq="addpic">📷 أضف صور</button>${a.pics && a.pics.length ? `<button class="btn btn-soft" type="button" data-sq="pics">الصور (${a.pics.length})</button>` : ''}${a.status === 'wait' ? '<button class="btn btn-primary" type="button" data-sq="ok">موافقة ونشر</button>' : ''}${a.status === 'hidden' || a.reports ? `<button class="btn btn-soft" type="button" data-sq="show">${a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ'}</button>` : ''}<button class="btn btn-soft" type="button" data-sq="drop">${a.status === 'wait' ? 'رفض' : 'حذف'}</button><button class="btn btn-soft" type="button" data-sq="ban">حظر الرقم</button></div></div>`).join('')}
      ${q ? `<p style="margin-top:12px" data-back><a class="btn btn-soft" href="#progs">كل البرامج</a></p><style>:has(> #souq-ads) > :not(#souq-ads) { display: none; }</style>` : ''}
      ${banned.map((p) => `<p data-phone="${esc(p)}" data-gate="more" style="border-top:1px solid var(--line);padding-top:10px">محظور <bdi dir="ltr">${esc(formatPhone(p))}</bdi> <button class="btn btn-soft" type="button" data-sq="unban">رفع الحظر</button></p>`).join('')}`;
    el.append(box); if (kit.filterRows) kit.filterRows(box);
    quick(el, box);
    if (q) showGates(box, ads);
    box.onclick = async (e) => {
      const b = e.target.closest('[data-sq]'); if (!b) return;
      e.stopPropagation();
      const what = b.dataset.sq;
      if (what === 'move') { askMove(ads.find((x) => x.id === Number(b.closest('[data-id]').dataset.id)), () => panel(el)); return; }
      if (what === 'addpic' || what === 'pics') {
        const ad = ads.find((x) => x.id === Number(b.closest('[data-id]').dataset.id));
        if (what === 'pics') viewPics(ad); else pickPics(ad, () => panel(el));
        return;
      }
      const row = b.closest('[data-id], [data-phone]');
      if (what === 'ban' && !(await confirmBox('حظر الرقم؟ تُحذف كل إعلاناته ولا يعلن بعدها.', { ok: 'احظر', danger: true }))) return;
      if (what === 'drop' && ads.find((x) => x.id === Number(row.dataset.id))?.status !== 'wait' && !(await confirmBox('حذف الإعلان نهائياً؟', { ok: 'احذف', danger: true }))) return;
      b.disabled = true;
      try { await call(what, row.dataset.id ? { id: Number(row.dataset.id) } : { phone: row.dataset.phone }); toast('تم'); } catch (er) { toast(errMsg(er), true); }
      panel(el);
    };
  }
  // وجهات «أضف من رسالة» في الإدارة (الخانات المطلوبة ودالة الإضافة)
  // «للبيع» وأخواتها، أو غرض منزلي معروف مع سعر أو وصف مستعمل
  const GOODS = /(?<!\p{L})(?:غرف[ةه] (?:نوم|لف|ضيوف|شبابي)|خزان[ةه]|براد|غسال[ةه]|غاز|صوبي|صوبتين|طقم|كنباي|فاترينا|شقتين|شق[ةه]|كرفان[ةه]|بطاري[ةه]|العقار|غرفتين|دراج[ةه]|حرامات|سجاد[ةه]?|فرش[ةه]|فرشات|فرشتين|فرشتان|تخت|مكيف|مدفأ[ةه]|مدافئ|طاول[ةه]|ديوان(?:ين)?|كراسي|موبايل|لابتوب)/u;
  const SOLD = /سعر|مليون|نضيف|نظيف|نضاف|طابو|موجود|تواصل|مستعمل|مكفول|نوع (?:اول|أول|أوّل)|(?:أخو|اخو|أخت|اخت) (?:ال)?(?:جديد|جديد[ةه])/;
  // «عندي مازوت»، «يوجد حرامات»: عرض ولو بلا «للبيع»
  const HAVE = /(?:^|\s)(?:عندي|لدي|يوجد|موجود)\s+(?:مازوت|حطب|عد[ةه]|حرامات|غرف[ةه]|صوبي)|حطب سنديان/;
  // وصف حالة المستعمل بيعٌ ولو بلا «للبيع»
  const USED = /بحال[ةه]\s+(?:ال)?(?:ممتاز|جيد|وكال)|شبه جديد|استعمال (?:خفيف|قليل|نظيف)/;
  // محل يعلن بضاعة وصلته («توفر غسالات»): عرض للبيع
  const STOCK = /(?<![\u0621-\u064A])(?:توفر+|يتوفر|متوفر[ةه]?|وصلنا|وصل حديثا)(?![\u0621-\u064A])[^]{0,30}?(?:غسالات|غسال[ةه]|برادات|براد|شاشات|مكيفات|مراوح|صوبيات|مدافئ|غازات|أفران|فرشات|سجاد|موبايلات|أجهزة)/;
  const STRONG = /لل?بيي?ع|للإيجار|للايجار|للآجار|للاجار|للأجار|للتبديل|معروض للا?|مجاناً|مجانا/;
  // إعلان محل بلا «للبيع»: خصم أو عرض أو سعر أو تثبيت طلب. يُقرأ بعد فك الوسوم والحروف الممطوطة
  const DEALING = /خصم\s*\d|(?<![\u0621-\u064A])(?:عرض|عروض|العرض|تشكيل[ةه]|بسعر|السعر)(?![\u0621-\u064A])|\d\s*ليرة|للتثبيت|من ماركة|للحجز و ?الشحن|(?<![\u0621-\u064A])(?:فرام[ةه]|طقم شمعدان)|وصلت ل/;
  const flat = (t) => String(t).replace(/[_#]+/g, ' ').replace(/([\u0621-\u064A])\1{2,}/g, '$1');
  const offer = (raw) => { const t = flat(raw); return !/رحلتنا|للسياح[ةه]|تعليم|دورات|عيادة|دكتور/.test(t) && ((DEALING.test(t) && !/مطلوب|بدي|توصيلة|سفر/.test(t)) || STRONG.test(t) || (HAVE.test(t) && !/مطلوب|بدي/.test(t)) || (STOCK.test(t) && !/مطلوب|بدي/.test(t)) || (USED.test(t) && !/مطلوب|بدي|توصيل|معرض|لدينا/.test(t)) || (GOODS.test(t) && SOLD.test(t) && !/توصيل|معرض|كفال[ةه]|لدينا/.test(t))); };
  const LOST = /(?<!\p{L})(?:مفقود|ضاع|ضاعت|ضايع|فقدت|فقدنا|فقدان|عثرت|عثرنا|لقيت|لقينا|تم العثور)/u;
  const WANT = /(?:^|\s)(?:نشتري|منشتري|بنشتري)\s|(?:مطلوب|بدي|بحاج[ةه]|محتاج)[^\n]{0,40}(?:للشراء|شراء|اشتري|أشتري|استئجار|للإيجار|للايجار|للآجار|للاجار|تبرع)|(?:مطلوب|بدي|بحاج[ةه])\s+(?:عد[ةه]|معدات|فرن|عجان[ةه]|ماكين[ةه]|مكن[ةه]|ثلاج[ةه]|مكيف|طاولة|طاولات|كرسي|كراسي|فار[ةه]|براد|غسال[ةه]|غاز|شق[ةه]|بيت|محل|دكان|أرض|ارض|سيارة|موبايل|لابتوب|غرف[ةه]|خزان[ةه]|صوبي|دراج[ةه]|بطاري[ةه]|مولد[ةه])/;
  // «مطلوب سبّاية…»: كل مطلوب ليس عاملاً ولا عملاً ولا سيارة أجرة هو مطلوب للشراء
  const THING = /(?:^|\s)مطلوب\s+(?!(?:ل?ل?عمل|عمل|شغل|عامل|عمال|موظف|معلم|صانع|شغيل|سائق|شوفير|شاب|صبي|صبية|بنت|فتا[ةه]|سيد[ةه]|آنسة|[أا]نسة|مدرس|معلمة|محاسب|مندوب|ممرض|خياط|حلاق|كادر|موزع|للتوظيف|سيارة)(?:ين|ون|[ةه])?(?=\s|$))[\u0621-\u064A]{3,}/;
  const WHEN = { lost: LOST, want: { test: (t) => (WANT.test(t) || THING.test(t)) && !/سيارة (?:شحن|نقل|ركاب)/.test(t) }, offer: { test: offer } };
  const ads = () => call('ads').then((r) => r.ads);
  const dest = () => [['lost', KINDS[2][1]], ['want', KINDS[1][1]], ['offer', KINDS[0][1]]].map(([kind, label]) => ({
    prog: 'souq', kind, ads, pics: putPics, label, short: { lost: '🔍 مفقود/موجود', want: '🟠 مطلوب للشراء/آجار', offer: '🟢 معروض للبيع/آجار' }[kind], match: WHEN[kind], fields: ['title', 'area'], add: (v) => add(kind, v),
  }));
  const task = () => [{ href: '#progs?souq', n: 0, rank: 1, label: 'إعلانات السوق', hint: 'تنتظر موافقتك أو عليها بلاغ', icon: 'tag', load: () => call('ads').then((r) => r.ads.filter((a) => a.status === 'wait' || a.status === 'hidden' || a.reports).length) }];
  // بنود «الوارد»: ما ينتظر الموافقة أو عليه بلاغ
  const inbox = () => call('ads').then((r) => r.ads.filter((a) => a.status === 'wait' || a.status === 'hidden' || a.reports).map((a) => ({
    at: a.at, tag: 'السوق', phone: a.phone, title: `${KIND[a.kind]} (${DEAL[a.deal]}): ${a.title}`,
    text: [[a.area, a.note].filter(Boolean).join('، '), a.reports ? `بلاغات: ${a.reports}` : ''].filter(Boolean).join(' · '),
    acts: [a.status === 'wait' ? ['ok', 'موافقة ونشر', true] : ['show', a.status === 'hidden' ? 'أعد إظهاره' : 'تجاهل البلاغ', true], ['drop', a.status === 'wait' ? 'رفض' : 'حذف'], ['ban', 'حظر الرقم'], ...(a.pics && a.pics.length ? [['pics', `الصور (${a.pics.length})`]] : [])],
    run: async (k) => {
      if (k === 'pics') { viewPics(a); return false; }
      if (k === 'ban' && !(await kit.confirmBox('حظر الرقم؟ تُحذف كل إعلاناته ولا يعلن بعدها.', { ok: 'احظر', danger: true }))) return false;
      if (k === 'drop' && a.status !== 'wait' && !(await kit.confirmBox('حذف الإعلان نهائياً؟', { ok: 'احذف', danger: true }))) return false;
      await call(k, { id: a.id });
      return true;
    },
  })));
  const sub = () => ['progs?souq', 'بيع وشراء'];
  return { sub, inbox, dest, progs: (el) => { panel(el); }, task };
}
