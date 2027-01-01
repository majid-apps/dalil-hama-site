// «عروض» في إدارة الدليل (شاشة «البرامج»): إضافة عرض لأي بطاقة بتاريخ انتهاء، وحذفه. يُحفظ في settings.offers العامة.
import { esc } from '/assets/js/core.js';
import { FOOD, over } from '/ourood/site.js?v=16';

// تصغير الصورة حتى تقبلها القاعدة (65 ألف حرف)
async function shrink(file) {
  const img = await createImageBitmap(file);
  for (const side of [900, 750, 620, 520, 440, 360]) {
    const k = Math.min(1, side / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.66);
    if (url.length <= 64000) return url;
  }
  throw new Error('الصورة كبيرة');
}

export function mount(kit) {
  const { A, api, toast, errMsg, confirmBox } = kit;
  const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const read = async () => { const [s] = await api('/rest/v1/settings?key=eq.offers&select=value'); return ((s && s.value) || {}).items || []; };
  const write = (items) => api('/rest/v1/settings?on_conflict=key', { method: 'POST', body: { key: 'offers', value: { items }, is_public: true }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
  const nameOf = (c) => (A.byId.get(c) || {}).name || `#${c}`;
  const rpc = (f, body) => api(`/rest/v1/rpc/${f}`, { method: 'POST', body });
  // إعلان السوق الذي أُنشئ لحمل صورة العرض (o.x) يُحذف مع عرضه
  const dropAd = async (o) => { if (o && o.x && (o.s || o.a)) await rpc('souq_admin', { p_act: 'drop', p_arg: { id: o.s || o.a } }); };
  // عرض الطعام المنتهي يُحذف من القاعدة عند فتح الشاشة
  const prune = async () => {
    const items = await read();
    const gone = items.filter((o) => over(o) && FOOD.includes((A.byId.get(o.c) || {}).category_id));
    if (!gone.length) return items;
    for (const o of gone) await dropAd(o);
    const next = items.filter((o) => !gone.includes(o)); await write(next); A.settings.offers = { items: next };
    return next;
  };

  async function panel(el) {
    const n = document.createElement('div'); n.className = 'panel'; n.innerHTML = '<h2>🔥 عروض</h2><p class="muted">جارٍ التحميل…</p>'; el.append(n);
    const draw = (items) => {
      n.innerHTML = `<h2>🔥 عروض</h2>${items.map((o) => `<div style="border-top:1px solid var(--line);padding:8px 0;overflow-wrap:anywhere"><b>${esc(o.t)}</b><br><span class="muted">${esc(nameOf(o.c))} · حتى ${esc(o.u)}${o.h ? ` الساعة ${esc(o.h)}` : ''}${over(o) ? ' (منتهٍ)' : ''}</span><br><button class="btn btn-soft" type="button" data-del="${esc(o.id)}">حذف</button></div>`).join('')}
        <form style="display:grid;gap:8px;margin-top:12px"><input class="input" name="c" inputmode="numeric" required placeholder="رقم البطاقة"><input class="input" name="t" maxlength="80" required placeholder="العرض"><textarea class="input" name="d" maxlength="300" placeholder="تفاصيل (اختياري)"></textarea><label>ينتهي<input class="input" type="date" name="u" min="${today()}" required></label><label>الساعة (اختياري)<input class="input" type="time" name="h"></label><label>صورة (اختياري)<input class="input" type="file" name="pic" accept="image/*"></label><p class="muted">الصورة تُنشر أيضاً إعلاناً في سوق حماة برقم البطاقة. عرض الطعام المنتهي يُحذف مع صورته.</p><button class="btn btn-primary">إضافة العرض</button></form>`;
      n.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
        if (!(await confirmBox('حذف هذا العرض؟', { ok: 'احذف', danger: true }))) return;
        try { const all = await read(); await dropAd(all.find((o) => o.id === b.dataset.del)); const next = all.filter((o) => o.id !== b.dataset.del); await write(next); A.settings.offers = { items: next }; draw(next); } catch (er) { toast(errMsg(er), true); }
      }; });
      n.querySelector('form').onsubmit = async (e) => {
        e.preventDefault(); const f = e.currentTarget.elements; const c = Number(f.c.value);
        if (!A.byId.get(c)) { toast('لا بطاقة بهذا الرقم', true); return; }
        const o = { id: String(Date.now()), c, t: f.t.value.trim(), d: f.d.value.trim(), u: f.u.value, ...(f.h.value ? { h: f.h.value } : {}) };
        if (over(o)) { toast('وقت الانتهاء مضى', true); return; }
        try {
          if (f.pic.files[0]) {
            const card = A.byId.get(c); const phone = (card.phones || []).find((x) => /^09\d{8}$/.test(x));
            if (!phone) { toast('الصورة تحتاج رقم جوال على البطاقة', true); return; }
            const pic = await shrink(f.pic.files[0]);
            const ad = await rpc('souq_add', { p: { kind: 'offer', deal: 'sale', cat: 'other', title: o.t.slice(0, 60), area: card.area || '', note: o.d, phone } });
            if (!ad.ok) { toast('تعذّر رفع الصورة: العنوان من حرفين إلى 60', true); return; }
            o.s = ad.id; o.x = true;
            const put = await rpc('sq_pic_put', { p: { id: ad.id, n: 0, pic } });
            if (!put.ok) { await dropAd(o); toast('تعذّر رفع الصورة', true); return; }
          }
          const all = await read();
          for (const x of all.filter(over)) await dropAd(x);   // المنتهي لا يترك إعلان صورته منشوراً
          const next = [...all.filter((x) => !over(x)), o];
          await write(next); A.settings.offers = { items: next }; draw(next); toast('أضيف العرض');
        } catch (er) { toast(errMsg(er), true); }
      };
    };
    try { draw(await prune()); } catch (er) { n.querySelector('p').textContent = errMsg(er); }
  }
  return { progs: panel };
}
