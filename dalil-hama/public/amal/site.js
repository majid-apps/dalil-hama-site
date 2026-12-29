// زرا «وظائف وأعمال» في الرئيسية تحت «رفيق الدرب» و«شحنلي» (طلب مجيد 29/12). لا زر له على البطاقات.
export function mount(kit) {
  const b = (hash, color, text, hint) => `<a class="btn" style="background:${color};color:#fff;flex:1;min-width:0;padding-inline:6px;font-size:14px;line-height:1.4;flex-direction:column;gap:0" href="/amal/#${hash}">${text}<small style="font-size:11px;font-weight:400">${hint}</small></a>`;
  return {
    home: () => {
      const p = (kit.settings() || {}).prog_amal;
      return p && p.on === true ? `<div style="display:flex;gap:8px;flex-basis:100%">${b('need', '#0f5e9c', '👷 مطلوب عامل / موظف', 'عندي عمل')}${b('seek', '#5b3f8c', '🔎 أبحث عن عمل / وظيفة', 'أعرض نفسي')}</div>` : '';
    },
  };
}
