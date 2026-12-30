// Dither core. In: an RGBA frame (one pixel = one cell). Out: colour indices and a palette.
// The same core runs in the preview, in exports and on the command line.

import { hexToRgb, luma, mix, buildNearestLut } from './color.js';
import { blueNoise } from './bluenoise.js';

export const ALGORITHMS = [
  ['threshold', 'Threshold'],
  ['bayer2', 'Bayer 2×2'],
  ['bayer4', 'Bayer 4×4'],
  ['bayer8', 'Bayer 8×8'],
  ['bluenoise', 'Blue noise'],
  ['floyd', 'Floyd–Steinberg'],
  ['atkinson', 'Atkinson'],
  ['jarvis', 'Jarvis–Judice–Ninke'],
  ['stucki', 'Stucki'],
  ['sierralite', 'Sierra Lite'],
];

// [dx, dy, share of the error]
const KERNELS = {
  floyd: [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]],
  atkinson: [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]],
  jarvis: [
    [1, 0, 7 / 48], [2, 0, 5 / 48],
    [-2, 1, 3 / 48], [-1, 1, 5 / 48], [0, 1, 7 / 48], [1, 1, 5 / 48], [2, 1, 3 / 48],
    [-2, 2, 1 / 48], [-1, 2, 3 / 48], [0, 2, 5 / 48], [1, 2, 3 / 48], [2, 2, 1 / 48],
  ],
  stucki: [
    [1, 0, 8 / 42], [2, 0, 4 / 42],
    [-2, 1, 2 / 42], [-1, 1, 4 / 42], [0, 1, 8 / 42], [1, 1, 4 / 42], [2, 1, 2 / 42],
    [-2, 2, 1 / 42], [-1, 2, 2 / 42], [0, 2, 4 / 42], [1, 2, 2 / 42], [2, 2, 1 / 42],
  ],
  sierralite: [[1, 0, 2 / 4], [-1, 1, 1 / 4], [0, 1, 1 / 4]],
};

export const isDiffusion = (a) => a in KERNELS;

const matrices = {};
/** Threshold matrix: { size, data } with values in (0, 1). */
export function thresholdMatrix(algorithm) {
  if (matrices[algorithm]) return matrices[algorithm];
  if (algorithm === 'bluenoise') return (matrices.bluenoise = { size: 64, data: blueNoise() });
  const m = /^bayer([248])$/.exec(algorithm);
  if (!m) return null;
  const size = +m[1];
  let a = [0];
  for (let s = 1; s < size; s *= 2) {
    const b = new Array(s * s * 4);
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) {
        const v = a[y * s + x] * 4;
        b[y * 2 * s + x] = v;
        b[y * 2 * s + x + s] = v + 2;
        b[(y + s) * 2 * s + x] = v + 3;
        b[(y + s) * 2 * s + x + s] = v + 1;
      }
    a = b;
  }
  return (matrices[algorithm] = { size, data: Float32Array.from(a, (v) => (v + 0.5) / (size * size)) });
}

/** 256-entry tone table: gamma, contrast, brightness, invert. */
export function toneLut({ brightness = 0, contrast = 1, gamma = 1, invert = false }) {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    let v = (i / 255) ** (1 / gamma);
    v = (v - 0.5) * contrast + 0.5 + brightness;
    v = v < 0 ? 0 : v > 1 ? 1 : v;
    lut[i] = invert ? 1 - v : v;
  }
  return lut;
}

/** The frame after tone and saturation, as RGBA. Used for picking palettes. */
export function toneFrame(rgba, s) {
  const lut = toneLut(s), out = new Uint8ClampedArray(rgba.length), sat = s.saturation ?? 1;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = lut[rgba[i]], g = lut[rgba[i + 1]], b = lut[rgba[i + 2]];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    out[i] = (y + (r - y) * sat) * 255;
    out[i + 1] = (y + (g - y) * sat) * 255;
    out[i + 2] = (y + (b - y) * sat) * 255;
    out[i + 3] = 255;
  }
  return out;
}

/** One channel 0..1 → levels 0..levels-1. */
export function ditherChannel(src, w, h, levels, algorithm, amount, serpentine, out = new Uint8Array(w * h)) {
  const top = levels - 1;
  const m = thresholdMatrix(algorithm);
  if (m) {
    const { size, data } = m, mask = size - 1;
    for (let y = 0, i = 0; y < h; y++) {
      const row = (y & mask) * size;
      for (let x = 0; x < w; x++, i++) {
        const v = Math.floor(src[i] * top + 0.5 + amount * (data[row + (x & mask)] - 0.5));
        out[i] = v < 0 ? 0 : v > top ? top : v;
      }
    }
    return out;
  }
  const kernel = KERNELS[algorithm];
  if (!kernel) {
    for (let i = 0; i < out.length; i++) {
      const v = Math.floor(src[i] * top + 0.5);
      out[i] = v < 0 ? 0 : v > top ? top : v;
    }
    return out;
  }
  const buf = Float32Array.from(src);
  for (let y = 0; y < h; y++) {
    const back = serpentine && y & 1, dir = back ? -1 : 1;
    for (let n = 0, x = back ? w - 1 : 0; n < w; n++, x += dir) {
      const i = y * w + x;
      let q = Math.floor(buf[i] * top + 0.5);
      q = q < 0 ? 0 : q > top ? top : q;
      out[i] = q;
      const err = (buf[i] - q / top) * amount;
      if (err === 0) continue;
      for (let k = 0; k < kernel.length; k++) {
        const nx = x + kernel[k][0] * dir, ny = y + kernel[k][1];
        if (nx >= 0 && nx < w && ny < h) buf[ny * w + nx] += err * kernel[k][2];
      }
    }
  }
  return out;
}

let palCache = { key: '' };
function paletteTools(palette) {
  const key = palette.join('|');
  if (palCache.key !== key)
    palCache = { key, lut: buildNearestLut(palette), lum: palette.map(luma), plans: null, planKey: '' };
  return palCache;
}

const clampByte = (v) => (v < 0 ? 0 : v > 255 ? 255 : v);

function ditherPalette(r, g, b, w, h, palette, algorithm, amount, serpentine) {
  const out = new Uint8Array(w * h);
  const tools = paletteTools(palette);
  const { lut, lum } = tools;
  const key = (x, y, z) => ((clampByte(x) >> 2) << 12) | ((clampByte(y) >> 2) << 6) | (clampByte(z) >> 2);
  const m = thresholdMatrix(algorithm);

  if (m) {
    // Knoll pattern dithering: for each colour, collect a mix of n palette colours that averages
    // to it, sort them by luma and take the one the matrix points at.
    const n = m.size === 2 ? 4 : m.size === 4 ? 16 : 32;
    const planKey = `${n}/${amount}`;
    if (tools.planKey !== planKey) {
      tools.planKey = planKey;
      tools.plans = { data: new Uint8Array(64 * 64 * 64 * n), done: new Uint8Array(64 * 64 * 64) };
    }
    const { data, done } = tools.plans;
    const plan = new Array(n);
    const mask = m.size - 1;
    for (let y = 0, i = 0; y < h; y++) {
      const row = (y & mask) * m.size;
      for (let x = 0; x < w; x++, i++) {
        const k = key(r[i], g[i], b[i]);
        if (!done[k]) {
          const R = (k >> 12) * 255 / 63, G = ((k >> 6) & 63) * 255 / 63, B = (k & 63) * 255 / 63;
          let er = 0, eg = 0, eb = 0;
          for (let j = 0; j < n; j++) {
            const c = lut[key(R + er * amount, G + eg * amount, B + eb * amount)];
            plan[j] = c;
            er += R - palette[c][0]; eg += G - palette[c][1]; eb += B - palette[c][2];
          }
          plan.sort((p, q) => lum[p] - lum[q] || p - q);
          data.set(plan, k * n);
          done[k] = 1;
        }
        out[i] = data[k * n + Math.floor(m.data[row + (x & mask)] * n)];
      }
    }
    return out;
  }

  const kernel = KERNELS[algorithm];
  if (!kernel) {
    for (let i = 0; i < out.length; i++) out[i] = lut[key(r[i], g[i], b[i])];
    return out;
  }
  for (let y = 0; y < h; y++) {
    const back = serpentine && y & 1, dir = back ? -1 : 1;
    for (let n = 0, x = back ? w - 1 : 0; n < w; n++, x += dir) {
      const i = y * w + x;
      // Clamp the accumulated colour: on narrow palettes the error would otherwise grow without limit.
      const R = clampByte(r[i]), G = clampByte(g[i]), B = clampByte(b[i]);
      const c = lut[key(R, G, B)];
      out[i] = c;
      const er = (R - palette[c][0]) * amount, eg = (G - palette[c][1]) * amount, eb = (B - palette[c][2]) * amount;
      for (let k = 0; k < kernel.length; k++) {
        const nx = x + kernel[k][0] * dir, ny = y + kernel[k][1];
        if (nx < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx, f = kernel[k][2];
        r[j] += er * f; g[j] += eg * f; b[j] += eb * f;
      }
    }
  }
  return out;
}

/** Looks where the shape of a dot is the tone: how many shapes each has, from an empty cell to the fullest. */
export const TONES = { halftone: 16, diamond: 16, ascii: 10 };

/** How many tone levels a look needs: one for every shape, or as many as Levels says. */
export const monoLevels = (s) => TONES[s.look] ?? Math.max(2, Math.min(8, Math.round(s.levels)));

/** The palette for these settings. In mono it runs from dark to light. */
export function settingsPalette(s) {
  if (s.colorMode === 'mono') {
    const ink = hexToRgb(s.ink), paper = hexToRgb(s.paper);
    const [dark, light] = luma(ink) <= luma(paper) ? [ink, paper] : [paper, ink];
    const n = monoLevels(s);
    return Array.from({ length: n }, (_, i) => mix(dark, light, i / (n - 1)));
  }
  if (s.colorMode === 'original') {
    const n = Math.max(2, Math.min(6, Math.round(s.channelLevels))), out = [];
    const v = (i) => Math.round((i / (n - 1)) * 255);
    for (let r = 0; r < n; r++) for (let g = 0; g < n; g++) for (let b = 0; b < n; b++) out.push([v(r), v(g), v(b)]);
    return out;
  }
  return s.palette.map(hexToRgb);
}

// Keep tone in 0..1: otherwise a threshold shift would build up diffusion error and smear it past edges.
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** The main function: a w×h RGBA frame → { index, palette }. */
export function ditherFrame(rgba, w, h, s) {
  const n = w * h, lut = toneLut(s), bias = 0.5 - s.threshold;
  const palette = settingsPalette(s);
  if (s.colorMode === 'mono') {
    const y = new Float32Array(n);
    for (let i = 0, p = 0; i < n; i++, p += 4)
      y[i] = clamp01(lut[Math.round(0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2])] + bias);
    return { index: ditherChannel(y, w, h, palette.length, s.algorithm, s.amount, s.serpentine), palette };
  }
  const ch = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const sat = s.saturation, scale = s.colorMode === 'palette' ? 255 : 1;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = lut[rgba[p]], g = lut[rgba[p + 1]], b = lut[rgba[p + 2]];
    const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    ch[0][i] = clamp01(y + (r - y) * sat + bias) * scale;
    ch[1][i] = clamp01(y + (g - y) * sat + bias) * scale;
    ch[2][i] = clamp01(y + (b - y) * sat + bias) * scale;
  }
  if (s.colorMode === 'palette')
    return { index: ditherPalette(...ch, w, h, palette, s.algorithm, s.amount, s.serpentine), palette };
  const L = Math.max(2, Math.min(6, Math.round(s.channelLevels)));
  const [r, g, b] = ch.map((c) => ditherChannel(c, w, h, L, s.algorithm, s.amount, s.serpentine));
  const index = new Uint8Array(n);
  for (let i = 0; i < n; i++) index[i] = (r[i] * L + g[i]) * L + b[i];
  return { index, palette };
}
