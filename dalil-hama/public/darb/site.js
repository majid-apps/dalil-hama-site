// زر «رفيق الدرب أو السفر» في الرئيسية تحت «الأقرب إليك الآن» (طلب مجيد 28/12). أزرار البطاقة من settings.prog_darb كبقية البرامج.
export function mount(kit) {
  return {
    home: () => {
      const p = (kit.settings() || {}).prog_darb;
      return p && p.on === true ? '<section class="section" style="margin-top:12px"><a class="btn btn-primary btn-block btn-lg" href="/darb/">🚗 رفيق الدرب أو السفر</a></section>' : '';
    },
  };
}
