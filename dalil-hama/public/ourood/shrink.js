// تصغير الصورة حتى تقبلها القاعدة (65 ألف حرف)
export async function shrink(file) {
  const img = await createImageBitmap(file);
  for (const side of [900, 750, 620, 520, 440, 360]) {
    const k = Math.min(1, side / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.66);
    if (url.length <= 64000) return url;
  }
  throw new Error('الصورة كبيرة');
}
