// «عروض» في إدارة الدليل (شاشة «البرامج»): إضافة عرض لأي بطاقة بتاريخ انتهاء، وحذفه. يُحفظ في settings.offers العامة.
import { esc } from '/assets/js/core.js';

export function mount(kit) {
  const { A, api, toast, errMsg, confirmBox } = kit;
  const today = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);
  const read = async () => { const [s] = await api('/rest/v1/settings?key=eq.offers&select=value'); return ((s && s.value) || {}).items || []; };
  const write = (items) => api('/rest/v1/settings?on_conflict=key', { method: 'POST', body: { key: 'offers', value: { items }, is_public: true }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
  const nameOf = (c) => (A.byId.get(c) || {}).name || `#${c}`;

  async function panel(el) {
    const n = document.createElement('div'); n.className = 'panel'; n.innerHTML = '<h2>🔥 عروض</h2><p class="muted">جارٍ التحميل…</p>'; el.append(n);
    const draw = (items) => {
      n.innerHTML = `<h2>🔥 عروض</h2>${items.map((o) => `<div style="border-top:1px solid var(--line);padding:8px 0;overflow-wrap:anywhere"><b>${esc(o.t)}</b><br><span class="muted">${esc(nameOf(o.c))} · حتى ${esc(o.u)}${o.u < today() ? ' (منتهٍ)' : ''}</span><br><button class="btn btn-soft" type="button" data-del="${esc(o.id)}">حذف</button></div>`).join('')}
        <form style="display:grid;gap:8px;margin-top:12px"><input class="input" name="c" inputmode="numeric" required placeholder="رقم البطاقة"><input class="input" name="t" maxlength="80" required placeholder="العرض"><textarea class="input" name="d" maxlength="300" placeholder="تفاصيل (اختياري)"></textarea><label>ينتهي<input class="input" type="date" name="u" min="${today()}" required></label><button class="btn btn-primary">إضافة العرض</button></form>`;
      n.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
        if (!(await confirmBox('حذف هذا العرض؟', { ok: 'احذف', danger: true }))) return;
        try { const next = (await read()).filter((o) => o.id !== b.dataset.del); await write(next); A.settings.offers = { items: next }; draw(next); } catch (er) { toast(errMsg(er), true); }
      }; });
      n.querySelector('form').onsubmit = async (e) => {
        e.preventDefault(); const f = e.currentTarget.elements; const c = Number(f.c.value);
        if (!A.byId.get(c)) { toast('لا بطاقة بهذا الرقم', true); return; }
        try {
          const next = [...(await read()).filter((o) => o.u >= today()), { id: String(Date.now()), c, t: f.t.value.trim(), d: f.d.value.trim(), u: f.u.value }];
          await write(next); A.settings.offers = { items: next }; draw(next); toast('أضيف العرض');
        } catch (er) { toast(errMsg(er), true); }
      };
    };
    try { draw(await read()); } catch (er) { n.querySelector('p').textContent = errMsg(er); }
  }
  return { progs: panel };
}
