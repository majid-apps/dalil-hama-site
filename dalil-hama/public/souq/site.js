// أزرار «سوق حماة» في الرئيسية: معروض ومطلوب ومفقودات (طلب مجيد 31/12)، تحت زرّي الوظائف (طلب مجيد 29/12). لا زر له على البطاقات.
export function mount(kit) {
  const b = (hash, color, text) => `<a class="btn" style="background:${color};color:#fff;flex:1;min-width:0;padding-inline:6px;font-size:14px;line-height:1.5" href="/souq/#${hash}">${text}</a>`;
  return {
    home: () => {
      const p = (kit.settings() || {}).prog_souq;
      return p && p.on === true ? `<div style="display:flex;gap:8px;flex-basis:100%">${b('offer', '#23855a', '🟢 معروض للبيع / آجار')}${b('want', '#cc6a2c', '🟠 مطلوب للشراء / آجار')}</div><div style="display:flex;flex-basis:100%">${b('lost', '#6b4fa0', '🔍 مفقودات وموجودات')}</div>` : '';
    },
  };
}
