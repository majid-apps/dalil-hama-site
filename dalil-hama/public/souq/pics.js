// صور إعلانات السوق: تصغيرها قبل الرفع، وعرضها. يستعملها souq.js وadmin.js.
export async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const im = new Image(); im.src = url; await im.decode();
    for (const [max, qual] of [[900, 0.65], [800, 0.55], [720, 0.5], [640, 0.45], [520, 0.45], [420, 0.4]]) {
      const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
      const d = c.toDataURL('image/jpeg', qual);
      if (d.length <= 60000) return d;
    }
  } catch { /* ليست صورة يفتحها المتصفح */ } finally { URL.revokeObjectURL(url); }
  return '';
}

/** يملأ into بصور الإعلان. get(n) يعيد رد sq_pic */
export async function showPics(into, ns, get) {
  into.textContent = 'جارٍ التحميل…';
  const all = await Promise.all(ns.map(get));
  const ok = all.filter((r) => r && r.ok && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(r.pic));
  into.textContent = ok.length ? '' : 'تعذّر تحميل الصور';
  for (const r of ok) {
    const im = document.createElement('img'); im.src = r.pic; im.alt = 'صورة الإعلان';
    im.style.cssText = 'display:block;width:100%;border-radius:10px;margin-top:8px';
    into.append(im);
  }
}
