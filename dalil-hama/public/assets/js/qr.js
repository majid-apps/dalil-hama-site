// رمز QR لرابط قصير (بايت، تصحيح M، حتى 106 أحرف). يعيد مصفوفة صفوف من 0/1 بلا الهامش الأبيض. بلا مكتبة ولا إنترنت.
const V = [[16, 10, 1], [28, 16, 1], [44, 26, 1], [32, 18, 2], [43, 24, 2], [27, 16, 4]];   // [بيانات الكتلة، تصحيحها، عدد الكتل]
const EXP = []; const LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x > 255) x ^= 0x11d; }
const mul = (a, b) => (a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0);

function ecc(data, n) {
  let g = [1];
  for (let i = 0; i < n; i++) { const t = [...g, 0]; g.forEach((c, j) => { t[j + 1] ^= mul(c, EXP[i]); }); g = t; }
  const r = [...data, ...Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const f = r[i]; if (f) g.forEach((c, j) => { r[i + j] ^= mul(c, f); }); }
  return r.slice(data.length);
}
const MASK = [(r, c) => (r + c) % 2, (r) => r % 2, (r, c) => c % 3, (r, c) => (r + c) % 3, (r, c) => ((r >> 1) + Math.floor(c / 3)) % 2,
  (r, c) => ((r * c) % 2) + ((r * c) % 3), (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2];

function penalty(m) {
  const n = m.length; let p = 0; let dark = 0;
  const T = m[0].map((_, c) => m.map((r) => r[c]));
  for (const g of [m, T]) for (const row of g) {
    const s = row.join('');
    for (const x of s.match(/0{5,}|1{5,}/g) || []) p += x.length - 2;
    for (let i = 0; i <= n - 11; i++) { const w = s.substr(i, 11); if (w === '10111010000' || w === '00001011101') p += 40; }
  }
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    dark += m[r][c];
    if (r && c && m[r][c] === m[r - 1][c] && m[r][c] === m[r][c - 1] && m[r][c] === m[r - 1][c - 1]) p += 3;
  }
  return p + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const v = V.findIndex(([d, , b]) => d * b >= bytes.length + 2) + 1;
  if (!v) throw new Error('الرابط طويل على QR');
  const [d, e, b] = V[v - 1];
  let bits = `0100${bytes.length.toString(2).padStart(8, '0')}${bytes.map((x) => x.toString(2).padStart(8, '0')).join('')}0000`;
  const cw = bits.match(/.{8}/g).map((x) => parseInt(x, 2));
  for (let i = 0; cw.length < d * b; i++) cw.push(i % 2 ? 17 : 236);
  const blocks = Array.from({ length: b }, (_, i) => cw.slice(i * d, (i + 1) * d));
  const ec = blocks.map((x) => ecc(x, e));
  const out = [];
  for (let i = 0; i < d; i++) blocks.forEach((x) => out.push(x[i]));
  for (let i = 0; i < e; i++) ec.forEach((x) => out.push(x[i]));
  bits = out.map((x) => x.toString(2).padStart(8, '0')).join('');

  const n = 17 + 4 * v;
  const m = Array.from({ length: n }, () => Array(n).fill(null));   // null = موضع بيانات
  const finder = (R, C) => {
    for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) if (m[R + r] && m[R + r][C + c] !== undefined) {
      const k = Math.max(Math.abs(r - 3), Math.abs(c - 3)); m[R + r][C + c] = k === 2 || k === 4 ? 0 : 1;
    }
  };
  finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
  if (v > 1) for (let r = -2; r < 3; r++) for (let c = -2; c < 3; c++) m[n - 7 + r][n - 7 + c] = Math.max(Math.abs(r), Math.abs(c)) === 1 ? 0 : 1;
  for (let i = 8; i < n - 8; i++) { m[6][i] = 1 - (i % 2); m[i][6] = 1 - (i % 2); }
  const fmt = (g, mask) => {   // M = 00
    let x = mask << 10; for (let i = 14; i > 9; i--) if (x & (1 << i)) x ^= 0x537 << (i - 10);
    const f = ((mask << 10) | x) ^ 0x5412; const bit = (i) => (f >> i) & 1;
    for (let i = 0; i < 6; i++) { g[i][8] = bit(i); g[8][5 - i] = bit(9 + i); }
    g[7][8] = bit(6); g[8][8] = bit(7); g[8][7] = bit(8);
    for (let i = 0; i < 8; i++) g[8][n - 1 - i] = bit(i);
    for (let i = 8; i < 15; i++) g[n - 15 + i][8] = bit(i);
    g[n - 8][8] = 1;
  };
  fmt(m, 0);
  const free = [];
  for (let c = n - 1, up = true; c > 0; c -= 2, up = !up) {
    if (c === 6) c = 5;
    for (let i = 0; i < n; i++) for (const cc of [c, c - 1]) { const r = up ? n - 1 - i : i; if (m[r][cc] === null) free.push([r, cc]); }
  }
  let best = null;
  MASK.forEach((f, k) => {
    const g = m.map((r) => [...r]);
    free.forEach(([r, c], i) => { g[r][c] = Number(bits[i] || 0) ^ (f(r, c) === 0 ? 1 : 0); });
    fmt(g, k);
    const p = penalty(g);
    if (!best || p < best.p) best = { p, g };
  });
  return best.g;
}
