// زر «📦 اشحنلي/صندوقي فاضي» في الرئيسية تحت البحث مباشرة (طلب مجيد 28/12). أزرار البطاقة من settings.prog_shahn كبقية البرامج.
export function mount(kit) {
  return {
    home: () => {
      const p = (kit.settings() || {}).prog_shahn;
      return p && p.on === true ? '<a class="btn" style="background:#9a6a3f;color:#fff;flex:1;min-width:0;padding-inline:6px;font-size:14px;line-height:1.5" href="/shahn/">📦 اشحنلي<br>صندوقي فاضي</a>' : '';
    },
  };
}
