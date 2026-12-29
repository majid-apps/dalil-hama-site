// زر «🚗 رفيق الدرب/السفر» في الرئيسية تحت البحث مباشرة (طلب مجيد 28/12). أزرار البطاقة من settings.prog_darb كبقية البرامج.
export function mount(kit) {
  return {
    home: () => {
      const p = (kit.settings() || {}).prog_darb;
      return p && p.on === true ? '<a class="btn" style="background:#f2c230;color:#2b2300;flex:1;min-width:0;padding-inline:6px;font-size:14px;line-height:1.5" href="/darb/">🚗 رفيق الدرب<br>السفر</a>' : '';
    },
  };
}
