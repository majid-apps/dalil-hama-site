// «اطلب بضاعتك» في إدارة الدليل: زر في صف البطاقة، وشاشة طلبات النشر. دواله في القاعدة: admin_prices وadmin_goods وadmin_goods_decide.
import { esc, fmtNum, isMobile, formatPhone, waHref } from '/assets/js/core.js';

export function mount(kit) {
const { I, A, api, toast, errMsg, confirmBox, openSheet, fmtDate, ownerToken, registerOwnerLink } = kit;
/** «أسعار المحل» على بطاقة: رابط يفتح به صاحبها لوحته (برمز صاحب الرقم نفسه)، وفصلها عن البطاقة */
async function pricesSheet(r) {
  const ph = (r.phones || []).find(isMobile) || r.phones[0];
  const link = `${location.origin}/asaar/#c=${ownerToken()}`;
  const reg = () => registerOwnerLink(r.id, ph, link.split('#c=')[1]);
  const sh = openSheet('بضاعة المحل', `<p><b>${esc(r.name)}</b></p><p>أرسل هذا الرابط لصاحب المحل وحده، أو افتحه بنفسك للتجربة. يكتب مواده وأسعارها، فيظهر في بطاقته زر «اطلب بضاعتك» مباشرة بلا موافقة ثانية.</p>
    <div class="ops mt"><button class="btn btn-primary" type="button" id="pr-copy">${I('copy', 'sm')}نسخ الرابط</button>${isMobile(ph) ? `<a class="btn btn-wa" id="pr-wa" target="_blank" rel="noopener" href="${esc(waHref(ph, `السلام عليكم 🌿\nصار بإمكانكم عرض بضاعة «${r.name}» على بطاقتكم في دليل حماة. تكتبون المواد وأسعارها بالليرة أو بالدولار، والزبون يرى الليرة فقط، ويختار ويصلكم طلبه على واتساب.\nهذا رابطكم الخاص، لا ترسلوه لأحد:\n${link}`))}">${I('wa', 'sm')}إرسال لصاحبه</a>` : ''}</div><div class="mt" id="pr-st"></div>`);
  sh.querySelector('#pr-copy').onclick = async () => { reg(); try { await navigator.clipboard.writeText(link); toast('نُسخ الرابط'); } catch { toast('تعذّر النسخ. استعمل زر الإرسال.', true); } };
  if (sh.querySelector('#pr-wa')) sh.querySelector('#pr-wa').onclick = reg;
  const show = (s) => {
    const n = sh.querySelector('#pr-st');
    n.innerHTML = s.name ? `<p>لوحة «${esc(s.name)}» مربوطة بالبطاقة، وفيها ${fmtNum(s.items)} مادة. آخر تحديث ${esc(fmtDate(s.at))}.</p><button class="btn btn-soft" type="button">إزالة البضاعة من البطاقة</button>` : '<p>لا توجد بضاعة على هذه البطاقة بعد.</p>';
    const b = n.querySelector('button');
    if (b) b.onclick = async () => { b.disabled = true; await get(true); };
  };
  const get = (off) => api('/rest/v1/rpc/admin_prices', { method: 'POST', body: { p_listing: r.id, p_off: off } }).then(show).catch((e) => toast(errMsg(e), true));
  get(false);
}

/** «هل تريد إضافة بضاعتك؟»: من ضغطه قد لا يكون صاحب البطاقة، فلا يُنشر شيء قبل موافقة مجيد (migration 0042) */
let goods = [];
const loadGoods = () => api('/rest/v1/rpc/admin_goods', { method: 'POST', body: {} }).then((l) => { goods = l || []; return goods.length; });
async function viewGoods(el) {
  el.innerHTML = '<p class="muted">جارٍ التحميل…</p>';
  try { await loadGoods(); } catch (e) { if (el.isConnected && location.hash.startsWith('#goods')) el.innerHTML = `<div class="empty"><h3>تعذّر التحميل</h3><p>${esc(errMsg(e))}</p></div>`; return; }
  if (!location.hash.startsWith('#goods')) return;   // انتقل إلى شاشة أخرى أثناء التحميل
  el.innerHTML = goods.length ? goods.map((g) => {
    const same = (g.card_phones || []).includes(g.phone);
    const wa = (g.card_phones || []).find(isMobile);
    return `<div class="panel" data-g="${g.id}" data-card="${g.card}" style="margin-top:0"><h2>${esc(g.card_name)}</h2>
      <p>${fmtNum(g.items)} مادة، أُرسلت ${esc(fmtDate(g.at))}. رقم المرسل <bdi dir="ltr">${esc(formatPhone(g.phone))}</bdi></p>
      <div class="warnbox" style="margin-bottom:10px"><span>${same ? 'رقم المرسل هو رقم البطاقة. كتبه بنفسه، فتأكد منه بمكالمة أو رسالة.' : `رقم المرسل <b>ليس في البطاقة</b>. أرقامها: <bdi dir="ltr">${(g.card_phones || []).map((p) => esc(formatPhone(p))).join(' · ') || 'لا يوجد'}</bdi>. تأكد من صاحبها أولاً.`}${g.taken ? ' <b>وللبطاقة بضاعة منشورة من لوحة أخرى.</b>' : ''}</span></div>
      <div class="ops" style="display:flex;flex-wrap:wrap;gap:8px"><a class="btn btn-soft" target="_blank" rel="noopener" href="/asaar/#${esc(g.key)}">${I('eye', 'sm')}عرض البضاعة</a>
        ${wa ? `<a class="btn btn-wa" target="_blank" rel="noopener" href="${esc(waHref(wa, `السلام عليكم 🌿\nوصلنا طلب لنشر بضاعة على بطاقتكم «${g.card_name}» في دليل حماة. هل أنتم من أرسله؟`))}">${I('wa', 'sm')}اسأل صاحب البطاقة</a>` : ''}
        ${g.taken ? '' : `<button class="btn btn-primary" type="button" data-ok="1">${I('check', 'sm')}موافقة ونشر</button>`}<button class="btn btn-soft" type="button" data-ok="">رفض</button></div></div>`;
  }).join('') : '<div class="empty"><div class="big">✅</div><h3>لا طلبات الآن</h3><p>حين يضيف صاحب محل بضاعته من بطاقته ويضغط «انشر» يظهر طلبه هنا.</p></div>';
  el.onclick = async (e) => {
    const b = e.target.closest('[data-ok]'); if (!b) return;
    const p = b.closest('[data-g]'); const g = goods.find((x) => x.id === Number(p.dataset.g)); const ok = !!b.dataset.ok;
    if (!(await confirmBox(ok ? `نشر بضاعة «${esc(g.card_name)}» للزوار؟` : `رفض نشر بضاعة «${esc(g.card_name)}»؟`, { ok: ok ? 'انشر' : 'ارفض', danger: !ok }))) return;
    p.querySelectorAll('button').forEach((x) => { x.disabled = true; });
    try {
      const r = await api('/rest/v1/rpc/admin_goods_decide', { method: 'POST', body: { p_shop: g.id, p_card: g.card, p_ok: ok } });
      toast(r.ok ? (ok ? 'نُشرت. يظهر الزر على البطاقة خلال دقائق' : 'رُفض الطلب') : r.error === 'taken' ? 'للبطاقة بضاعة منشورة من لوحة أخرى' : 'تغيّر هذا الطلب. راجعه من جديد', !r.ok);
    } catch (er) { toast(errMsg(er), true); }
    viewGoods(el);
  };
}
return {
  view: viewGoods,
  rowOps: (r) => `<button class="icon-btn" type="button" data-prices="${r.id}" aria-label="أسعار المحل" title="أسعار المحل">${I('tag', 'sm')}</button>`,
  click: (e) => {
    const b = e.target.closest('[data-prices]'); if (!b) return false;
    e.preventDefault(); const r = A.byId.get(Number(b.dataset.prices)); if (r) pricesSheet(r);
    return true;
  },
  task: () => ({ href: '#goods', n: goods.length, label: 'بضاعة بانتظار موافقتك', hint: 'محلات تريد نشر بضاعتها على بطاقتها', icon: 'tag', load: loadGoods }),
};
}
