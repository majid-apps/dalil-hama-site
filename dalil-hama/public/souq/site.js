// زرا «سوق حماة» في الرئيسية: معروض ومطلوب، تحت زرّي الوظائف (طلب مجيد 29/12). لا زر له على البطاقات.
export function mount(kit) {
  const b = (hash, color, text, sub) => `<a class="btn" style="background:${color};color:#fff;flex:1;min-width:0;padding-inline:6px;font-size:14px;line-height:1.4;flex-direction:column;gap:0" href="/souq/#${hash}"><span>${text}</span><span style="font-size:12px;font-weight:400">${sub}</span></a>`;
  return {
    home: () => {
      const p = (kit.settings() || {}).prog_souq;
      return p && p.on === true ? `<div style="display:flex;gap:8px;flex-basis:100%">${b('offer', '#17734a', '🏷️ معروض', 'للبيع، للإيجار، مجاناً')}${b('want', '#a34a0b', '🛒 مطلوب', 'للشراء، للإيجار، تبرع')}</div>` : '';
    },
  };
}
