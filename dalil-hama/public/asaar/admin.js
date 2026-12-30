// «اطلب بضاعتك» في إدارة الدليل: زر في صف البطاقة، وشاشة طلبات النشر. دواله في القاعدة: admin_prices وadmin_goods وadmin_goods_decide.
import { esc, fmtNum, isMobile, formatPhone, waHref } from '/assets/js/core.js';

export function mount(kit) {
const { I, A, api, toast, errMsg, confirmBox, openSheet, fmtDate, ownerToken, registerOwnerLink } = kit;
/** ما يعرضه المحل بكلمة مهنته (كما في asaar.kind): وجبات المطعم وأصناف محلات الطعام ليست «بضاعة» */
const words = (c) => ([7, 114].includes(c) ? ['قائمة الوجبات', 'قائمة وجبات', 'الوجبات'] : [8, 9, 11, 62, 104].includes(c) ? ['الأصناف', 'أصناف', 'الأصناف'] : ['البضاعة', 'بضاعة', 'المواد']);
const wordsOf = (g) => words((A.byId.get(g.card) || {}).category_id);
const count = (n) => (n === 1 ? 'مادة واحدة' : n === 2 ? 'مادتان' : `${fmtNum(n)} ${n >= 3 && n <= 10 ? 'مواد' : 'مادة'}`);
const phonesHtml = (l) => (l || []).map((p) => `<bdi dir="ltr" style="white-space:nowrap">${esc(formatPhone(p))}</bdi>`).join('، ') || 'لا يوجد';
/** «أسعار المحل» على بطاقة: رابط يفتح به صاحبها لوحته (برمز صاحب الرقم نفسه)، وفصلها عن البطاقة */
async function pricesSheet(r) {
  const ph = (r.phones || []).find(isMobile) || r.phones[0];
  const link = `${location.origin}/asaar/#c=${ownerToken()}`;
  const reg = () => registerOwnerLink(r.id, ph, link.split('#c=')[1]);
  const [the, any, it] = words(r.category_id);
  const sh = openSheet(any === 'بضاعة' ? 'بضاعة المحل' : the, `<p><b>${esc(r.name)}</b></p><p>أرسل هذا الرابط لصاحب المحل وحده، أو افتحه بنفسك للتجربة. يكتب ${it} وأسعارها، فيظهر في بطاقته زر الطلب مباشرة بلا موافقة ثانية.</p>
    <div class="ops mt"><button class="btn btn-primary" type="button" id="pr-copy">${I('copy', 'sm')}نسخ الرابط</button>${isMobile(ph) ? `<a class="btn btn-wa" id="pr-wa" target="_blank" rel="noopener" href="${esc(waHref(ph, `السلام عليكم 🌿\nصار بإمكانكم عرض ${any} «${r.name}» على بطاقتكم في دليل حماة. تكتبون ${it} وأسعارها بالليرة السورية، والزبون يختار ويصلكم طلبه على واتساب.\nهذا رابطكم الخاص، لا ترسلوه لأحد:\n${link}`))}">${I('wa', 'sm')}إرسال لصاحبه</a>` : ''}</div><div class="mt" id="pr-st"></div>`);
  sh.querySelector('#pr-copy').onclick = async () => { reg(); try { await navigator.clipboard.writeText(link); toast('نُسخ الرابط'); } catch { toast('تعذّر النسخ. استعمل زر الإرسال.', true); } };
  if (sh.querySelector('#pr-wa')) sh.querySelector('#pr-wa').onclick = reg;
  const show = (s) => {
    const n = sh.querySelector('#pr-st');
    n.innerHTML = s.name ? `<p>لوحة «${esc(s.name)}» مربوطة بالبطاقة، وفيها ${count(s.items)}. آخر تحديث ${esc(fmtDate(s.at))}.</p><button class="btn btn-soft" type="button">إزالة ${the} من البطاقة</button>` : `<p>لا توجد ${any} على هذه البطاقة بعد.</p>`;
    const b = n.querySelector('button');
    if (b) b.onclick = async () => { b.disabled = true; await get(true); };
  };
  const get = (off) => api('/rest/v1/rpc/admin_prices', { method: 'POST', body: { p_listing: r.id, p_off: off } }).then(show).catch((e) => toast(errMsg(e), true));
  get(false);
}

/** «هل تريد إضافة بضاعتك؟»: من ضغطه قد لا يكون صاحب البطاقة، فلا يُنشر شيء قبل موافقة مجيد (migration 0042) */
let goods = [];
const loadGoods = () => api('/rest/v1/rpc/admin_goods', { method: 'POST', body: {} }).then((l) => { goods = l || []; return goods.length; });
async function viewGoods(el, same) {
  if (!same) el.innerHTML = '<p class="muted">جارٍ التحميل…</p>';
  try { await loadGoods(); } catch (e) { if (el.isConnected && location.hash.startsWith('#goods')) el.innerHTML = `<div class="empty"><h3>تعذّر التحميل</h3><p>${esc(errMsg(e))}</p></div>`; return; }
  if (!location.hash.startsWith('#goods')) return;   // انتقل إلى شاشة أخرى أثناء التحميل
  el.innerHTML = goods.length ? goods.map((g) => {
    const same = (g.card_phones || []).includes(g.phone);
    const wa = (g.card_phones || []).find(isMobile); const [the, any] = wordsOf(g);
    return `<div class="panel" data-g="${g.id}" data-card="${g.card}" style="margin-top:0;margin-bottom:12px"><h2>${esc(g.card_name)}</h2>
      <p>${count(g.items)}، أُرسلت ${esc(fmtDate(g.at))}. رقم المرسل ${phonesHtml([g.phone])}</p>
      <div class="warnbox" style="margin-bottom:10px"><span>${same ? 'رقم المرسل هو رقم البطاقة. كتبه بنفسه، فتأكد منه بمكالمة أو رسالة.' : `رقم المرسل <b>ليس في البطاقة</b>. أرقامها: ${phonesHtml(g.card_phones)}. تأكد من صاحبها أولاً.`}${g.taken ? ' <b>وللبطاقة قائمة منشورة من لوحة أخرى.</b>' : ''}</span></div>
      <div class="ops" style="display:flex;flex-wrap:wrap;gap:8px"><a class="btn btn-soft" target="_blank" rel="noopener" href="/asaar/#${esc(g.key)}">${I('eye', 'sm')}عرض ${the}</a>
        ${wa ? `<a class="btn btn-wa" target="_blank" rel="noopener" href="${esc(waHref(wa, `السلام عليكم 🌿\nوصلنا طلب لنشر ${any} على بطاقتكم «${g.card_name}» في دليل حماة. هل أنتم من أرسله؟`))}">${I('wa', 'sm')}اسأل صاحب البطاقة</a>` : ''}
        ${g.taken ? '' : `<button class="btn btn-primary" type="button" data-ok="1">${I('check', 'sm')}موافقة ونشر</button>`}<button class="btn btn-soft" type="button" data-ok="">رفض</button></div></div>`;
  }).join('') : '<div class="empty"><div class="big">✅</div><h3>لا طلبات الآن</h3><p>حين يضيف صاحب محل بضاعته من بطاقته ويضغط «انشر» يظهر طلبه هنا.</p></div>';
  el.onclick = async (e) => {
    const b = e.target.closest('[data-ok]'); if (!b) return;
    const p = b.closest('[data-g]'); const g = goods.find((x) => x.id === Number(p.dataset.g)); const ok = !!b.dataset.ok; const any = wordsOf(g)[1];
    if (!(await confirmBox(ok ? `نشر ${any} «${esc(g.card_name)}» للزوار؟` : `رفض نشر ${any} «${esc(g.card_name)}»؟`, { ok: ok ? 'انشر' : 'ارفض', danger: !ok }))) return;
    p.querySelectorAll('button').forEach((x) => { x.disabled = true; });
    try {
      const r = await api('/rest/v1/rpc/admin_goods_decide', { method: 'POST', body: { p_shop: g.id, p_card: g.card, p_ok: ok } });
      toast(r.ok ? (ok ? 'نُشرت. يظهر الزر على البطاقة خلال دقائق' : 'رُفض الطلب') : r.error === 'taken' ? 'للبطاقة قائمة منشورة من لوحة أخرى' : 'تغيّر هذا الطلب. راجعه من جديد', !r.ok);
    } catch (er) { toast(errMsg(er), true); }
    if (location.hash.startsWith('#goods')) viewGoods(el, true);
  };
}
/** بطاقته في شاشة «البرامج»: حاله ومفتاح تشغيله (migration 0075)، كبقية البرامج */
const off = () => (A.settings || {}).prices_off === true;
async function powerPanel(el) {
  const n = document.createElement('div'); n.className = 'panel'; n.style.marginTop = '0'; n.dataset.goodsPower = '';
  n.innerHTML = `<h2>${I('tag')}اطلب بضاعتك</h2><p class="muted">جارٍ التحميل…</p>`; el.append(n);
  const load = (p_on = null) => api('/rest/v1/rpc/admin_goods_power', { method: 'POST', body: { p_on } });
  const draw = (r) => {
    A.settings.prices_off = !r.on;
    n.innerHTML = `<h2>${I('tag')}اطلب بضاعتك</h2>${r.asks ? `<p><a href="#goods"><b>طلبات نشر تنتظر موافقتك: ${fmtNum(r.asks)}</b></a></p>` : ''}<p>${r.on ? `يعمل. مفعّل على ${fmtNum(r.live)} بطاقة.` : '<b>متوقف.</b> أزراره مخفية، وبياناته محفوظة.'}</p>
      <button class="btn btn-soft" type="button">${r.on ? 'إيقاف البرنامج' : 'تشغيل البرنامج'}</button>${r.asks ? '' : '<p class="muted" style="margin:12px 0 0">لا طلبات بانتظارك.</p>'}`;
    if (r.asks) el.prepend(n);   // ما ينتظر موافقتك أعلى شاشة «البرامج»
    n.querySelector('button').onclick = async (e) => {
      const b = e.currentTarget; const yes = !r.on;
      if (!(await confirmBox(yes ? 'تشغيل «اطلب بضاعتك»؟ تعود أزراره إلى البطاقات.' : 'إيقاف «اطلب بضاعتك»؟ تختفي أزراره من كل البطاقات وتتوقف صفحاته، ولا يُحذف شيء.', { ok: yes ? 'شغّل' : 'أوقف', danger: !yes }))) return;
      b.disabled = true;
      try { draw(await load(yes)); toast(yes ? 'عاد البرنامج إلى العمل' : 'توقف البرنامج'); } catch (er) { b.disabled = false; toast(errMsg(er), true); }
    };
  };
  try { draw(await load()); } catch (er) { n.querySelector('p').textContent = errMsg(er); }
}
return {
  view: viewGoods,
  progs: powerPanel,
  rowOps: (r) => (off() ? '' : `<button class="icon-btn" type="button" data-prices="${r.id}" aria-label="أسعار المحل" title="أسعار المحل">${I('tag', 'sm')}</button>`),
  click: (e) => {
    const b = e.target.closest('[data-prices]'); if (!b) return false;
    e.preventDefault(); const r = A.byId.get(Number(b.dataset.prices)); if (r) pricesSheet(r);
    return true;
  },
  task: () => ({ href: '#goods', n: goods.length, label: 'بضاعة بانتظار موافقتك', hint: 'محلات تريد نشر بضاعتها على بطاقتها', icon: 'tag', load: loadGoods }),
};
}
