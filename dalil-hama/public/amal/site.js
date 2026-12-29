// زرا «وظائف وأعمال» في الرئيسية تحت «رفيق الدرب» و«اشحنلي» (طلب مجيد 29/12). لا زر له على البطاقات.
export function mount(kit) {
  const b = (hash, color, text) => `<a class="btn" style="background:${color};color:#fff;flex:1;min-width:0;padding-inline:4px;font-size:13px;line-height:1.6" href="/amal/#${hash}">${text}</a>`;
  return {
    home: () => {
      const p = (kit.settings() || {}).prog_amal;
      return p && p.on === true ? `<div style="display:flex;gap:8px;flex-basis:100%">${b('need', '#2471a8', '🔍 مطلوب:<br>إصلاح/عامل/موظف')}${b('seek', '#546e86', '🧰 معروض:<br>صنعة/خبرة/ورشة')}</div>` : '';
    },
  };
}
