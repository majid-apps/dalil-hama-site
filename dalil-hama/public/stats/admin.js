// «عداد الدليل» في الإدارة (طلب مجيد 1/1): أعداد كل الأبواب، تُحسب من القاعدة كلما فُتحت الشاشة أو ضُغط «تحديث»، ومعها أعلى رقم وصل إليه كل باب.
// بلا جدول ولا دالة جديدة: «الأعلى» يُحفظ في settings.stats_peak (للإدارة وحدها)، وإعلانات البوابات تُعرف كلها منذ أولها من رقم آخر إعلان.
import { esc, fmtNum } from '/assets/js/core.js';

const PEAK = '/rest/v1/settings?key=eq.stats_peak&select=value';

export function mount(kit) {
  const { api, errMsg, A } = kit;
  const rpc = (fn, body = {}) => api(`/rest/v1/rpc/${fn}`, { method: 'POST', body, quiet: true });

  async function count() {
    const ads = (p) => rpc(`${p}_admin`, { p_act: 'ads' }).then((r) => r.ads || []).catch(() => null);
    const [s, souq, amal, darb, shahn, off] = await Promise.all([
      rpc('admin_stats'), ads('souq'), ads('amal'), ads('darb'), ads('shahn'),
      api('/rest/v1/settings?key=eq.offers&select=value', { quiet: true }),
    ]);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus' }).format(new Date());
    const items = (off[0] && off[0].value && off[0].value.items) || [];
    const num = (k) => Number(s && s[k]) || 0;
    const total = num('approved') + num('pending') + num('hidden') + num('rejected');
    // صف: [المفتاح، الاسم، الآن، كل ما دخل منذ البداية إن عُرف، فرعي]
    const board = (key, name, list, kinds) => {
      if (!list) return [[key, name, null]];
      const live = list.filter((a) => a.status === 'live');
      return [[key, name, live.length, list.reduce((m, a) => Math.max(m, Number(a.id) || 0), 0)],
        ...kinds.map(([k, label]) => [`${key}_${k}`, label, live.filter((a) => a.kind === k).length, 0, true])];
    };
    return [
      ['الدليل', [
        ['cards', 'كل البطاقات', total, total], ['approved', 'المنشورة', num('approved'), 0, true], ['pending', 'المرشحة', num('pending'), 0, true],
        ['hidden', 'المخفية', num('hidden'), 0, true], ['rejected', 'المرفوضة', num('rejected'), 0, true],
        ['phone', 'منشورة برقم هاتف', num('approved') - num('no_phone'), 0, true], ['loc', 'منشورة بموقع', num('approved') - num('no_location'), 0, true],
        ['cats', 'التصنيفات', A.cats.length], ['areas', 'الأحياء والقرى', A.areas.length]]],
      ['البوابات', [
        ['offers', '🔥 العروض السارية', new Set(items.filter((o) => !o.u || o.u >= today).map((o) => o.id)).size],
        ...board('souq', '🛒 سوق حماة', souq, [['offer', 'معروض'], ['want', 'مطلوب'], ['lost', 'مفقودات']]),
        ...board('amal', '💼 العمل', amal, [['seek', 'يبحث عن عمل'], ['need', 'مطلوب للعمل']]),
        ...board('darb', '🚗 رفيق الدرب', darb, []),
        ...board('shahn', '📦 اشحنلي', shahn, [])]],
    ];
  }

  async function view(el) {
    el.innerHTML = '<p class="muted">جارٍ العدّ…</p>';
    let groups; let peak;
    try {
      let row; [groups, [row]] = await Promise.all([count(), api(PEAK, { quiet: true })]);
      peak = { ...((row && row.value) || {}) };
    } catch (e) {
      el.innerHTML = `<div class="empty"><h3>تعذّر العدّ</h3><p>${esc(errMsg(e))}</p><button class="btn btn-soft" type="button">إعادة المحاولة</button></div>`;
      el.querySelector('button').onclick = () => view(el); return;
    }
    if (!location.hash.startsWith('#stats')) return;
    let raised = false;
    for (const [, rows] of groups) {
      for (const [key, , now, ever] of rows) {
        const top = Math.max(peak[key] || 0, now || 0, ever || 0);
        if (top > (peak[key] || 0)) { peak[key] = top; raised = true; }
      }
    }
    if (raised) api('/rest/v1/settings?on_conflict=key', { method: 'POST', quiet: true, body: { key: 'stats_peak', value: peak, is_public: false }, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } }).catch(() => {});
    const cell = 'padding:9px 6px;border-top:1px solid var(--line)';
    const table = ([title, rows]) => `<div class="panel" style="margin-top:12px"><h2>${title}</h2>
      <table style="width:100%;border-collapse:collapse"><thead><tr class="muted"><th style="text-align:start;padding:4px 6px">الباب</th><th style="padding:4px 6px">الآن</th><th style="padding:4px 6px">الأعلى</th></tr></thead><tbody>
      ${rows.map(([key, name, now, , sub]) => `<tr><td style="${cell}${sub ? ';padding-inline-start:22px' : ';font-weight:700'}">${name}</td><td style="${cell};text-align:center">${now === null ? '—' : fmtNum(now)}</td><td style="${cell};text-align:center;font-weight:700;color:var(--brand)">${peak[key] ? fmtNum(peak[key]) : '—'}</td></tr>`).join('')}
      </tbody></table></div>`;
    el.innerHTML = `<button class="btn btn-primary btn-block" type="button" data-again>🔄 تحديث الأعداد</button>
      <p class="muted" style="margin:8px 0 0">آخر تحديث: ${new Date().toLocaleTimeString('ar-SY-u-nu-latn', { hour: '2-digit', minute: '2-digit' })}</p>
      ${groups.map(table).join('')}
      <p class="muted" style="font-size:13px">«الأعلى»: في سوق حماة والعمل ورفيق الدرب واشحنلي هو كل ما أُضيف منذ تفعيلها ولو حُذف. وفي غيرها أعلى رقم سُجّل منذ تشغيل العداد.</p>`;
    el.querySelector('[data-again]').onclick = () => view(el);
  }

  const quick = () => '<a class="btn btn-soft" href="#stats">📊 عداد الدليل</a>';
  return { view, quick };
}
