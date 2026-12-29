// زرا «سوق حماة» في الرئيسية: معروض ومطلوب، تحت زرّي الوظائف (طلب مجيد 29/12). لا زر له على البطاقات.
export function mount(kit) {
  const b = (hash, color, text, sub) => `<a class="btn" style="background:${color};color:#fff;flex:1 0 100%;justify-content:space-between;gap:8px;padding-inline:14px;font-size:15px;white-space:nowrap" href="/souq/#${hash}"><span>${text}</span><span style="font-size:13px;font-weight:400;overflow:hidden;text-overflow:ellipsis">${sub}</span></a>`;
  return {
    home: () => {
      const p = (kit.settings() || {}).prog_souq;
      return p && p.on === true ? `<div style="display:flex;flex-wrap:wrap;gap:8px;flex-basis:100%">${b('offer', '#17734a', '🏷️ معروض', 'للبيع، للإيجار، مجاناً، للتبديل')}${b('want', '#a34a0b', '🛒 مطلوب', 'للشراء، للاستئجار، تبرع، تبديل')}</div>` : '';
    },
  };
}
