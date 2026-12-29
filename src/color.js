// Colour: hex parsing, luma, OKLab.

export function hexToRgb(hex) {
  let h = String(hex).trim().replace(/^#/, '');
  if (h.length === 3) h = h.replace(/./g, '$&$&');
  if (!/^[0-9a-f]{6}$/i.test(h)) throw new Error(`Cannot read the colour: ${hex}`);
  const n = parseInt(h, 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}

export const rgbToHex = (c) =>
  '#' + c.slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

export const luma = (c) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;

export const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));

const LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  LINEAR[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function rgbToOklab(r, g, b) {
  const lr = LINEAR[r], lg = LINEAR[g], lb = LINEAR[b];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function oklabToRgb([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((c) => {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.max(c, 0) ** (1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(v * 255)));
  });
}

// OKLab of every node of the 64³ grid, computed once: it does not depend on the palette.
let grid = null;
function labGrid() {
  if (grid) return grid;
  grid = new Float32Array(64 * 64 * 64 * 3);
  let p = 0;
  const up = (v) => (v << 2) | (v >> 4);
  for (let r = 0; r < 64; r++)
    for (let g = 0; g < 64; g++)
      for (let b = 0; b < 64; b++) {
        const lab = rgbToOklab(up(r), up(g), up(b));
        grid[p++] = lab[0]; grid[p++] = lab[1]; grid[p++] = lab[2];
      }
  return grid;
}

/** 64³ table: key (r>>2)<<12 | (g>>2)<<6 | b>>2 → index of the nearest palette colour in OKLab. */
export function buildNearestLut(palette) {
  const g = labGrid();
  const labs = palette.map((c) => rgbToOklab(...c));
  const lut = new Uint8Array(64 * 64 * 64);
  for (let i = 0, p = 0; i < lut.length; i++, p += 3) {
    let best = 0, bd = Infinity;
    for (let k = 0; k < labs.length; k++) {
      const q = labs[k];
      const x = g[p] - q[0], y = g[p + 1] - q[1], z = g[p + 2] - q[2];
      const d = x * x + y * y + z * z;
      if (d < bd) { bd = d; best = k; }
    }
    lut[i] = best;
  }
  return lut;
}

/** Pick a palette from RGBA frames: k-means in OKLab, with no randomness in the result. */
export function pickPalette(frames, count) {
  const bins = new Map();
  for (const f of frames)
    for (let i = 0; i < f.length; i += 4) {
      const key = ((f[i] >> 3) << 10) | ((f[i + 1] >> 3) << 5) | (f[i + 2] >> 3);
      const e = bins.get(key);
      if (e) { e[0] += f[i]; e[1] += f[i + 1]; e[2] += f[i + 2]; e[3]++; }
      else bins.set(key, [f[i], f[i + 1], f[i + 2], 1]);
    }
  const pts = [...bins.values()].map((e) => {
    const rgb = [0, 1, 2].map((k) => Math.round(e[k] / e[3]));
    return { lab: rgbToOklab(...rgb), w: e[3] };
  });
  if (!pts.length) return [];
  const dist = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  // Starting centres: the most common colour, then each time the most different one, weighted by count.
  const centers = [pts.reduce((a, b) => (b.w > a.w ? b : a)).lab.slice()];
  const near = pts.map((p) => dist(p.lab, centers[0]));
  while (centers.length < Math.min(count, pts.length)) {
    let bi = 0, bs = -1;
    for (let i = 0; i < pts.length; i++) {
      const s = near[i] * Math.sqrt(pts[i].w);
      if (s > bs) { bs = s; bi = i; }
    }
    if (bs <= 0) break;
    centers.push(pts[bi].lab.slice());
    for (let i = 0; i < pts.length; i++) near[i] = Math.min(near[i], dist(pts[i].lab, pts[bi].lab));
  }
  for (let it = 0; it < 16; it++) {
    const sum = centers.map(() => [0, 0, 0, 0]);
    for (const p of pts) {
      let b = 0, bd = Infinity;
      for (let k = 0; k < centers.length; k++) {
        const d = dist(p.lab, centers[k]);
        if (d < bd) { bd = d; b = k; }
      }
      const s = sum[b];
      s[0] += p.lab[0] * p.w; s[1] += p.lab[1] * p.w; s[2] += p.lab[2] * p.w; s[3] += p.w;
    }
    sum.forEach((s, k) => { if (s[3]) centers[k] = [s[0] / s[3], s[1] / s[3], s[2] / s[3]]; });
  }
  const out = centers.sort((a, b) => a[0] - b[0]).map(oklabToRgb);
  return [...new Map(out.map((c) => [c.join(), c])).values()];
}
