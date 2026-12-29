// زرا «سوق حماة» في الرئيسية: معروض ومطلوب، تحت زرّي الوظائف (طلب مجيد 29/12). لا زر له على البطاقات.
export function mount(kit) {
  const b = (hash, color, text) => `<a class="btn" style="background:${color};color:#fff;flex:1;min-width:0;padding-inline:6px;font-size:13px;line-height:1.5;white-space:nowrap" href="/souq/#${hash}">${text}</a>`;
  return {
    home: () => {
      const p = (kit.settings() || {}).prog_souq;
      return p && p.on === true ? `<div style="display:flex;gap:8px;flex-basis:100%">${b('offer', '#17734a', '🟢 معروض (بيع، إيجار…)')}${b('want', '#a34a0b', '🟠 مطلوب (شراء، استئجار…)')}</div>` : '';
    },
  };
}
