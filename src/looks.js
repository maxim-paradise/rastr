// Looks: each one is a set of 1-bit stamps over the same map of colour indices.
// A look's description (spec) is plain data, so the HTML player draws it with the same paint function.

import { hexToRgb, luma } from './color.js';
import { TONES } from './dither.js';

export const LOOKS = [
  ['square', 'Pixels', 1],
  ['led', 'LED dots', 3],
  ['halftone', 'Halftone', 3],
  ['diamond', 'Diamond halftone', 4],
  ['ascii', 'ASCII', 6],
  ['scan', 'Scanlines', 3],
];
export const minCell = (look) => LOOKS.find((l) => l[0] === look)?.[2] ?? 1;

export const ASCII_RAMP = ' .:-=+*#%@';
// Our own 8×8 bitmap font: a row is a byte, high bit on the left.
const FONT = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0x18, 0x18, 0],
  [0, 0x18, 0x18, 0, 0, 0x18, 0x18, 0],
  [0, 0, 0, 0x7e, 0x7e, 0, 0, 0],
  [0, 0x3c, 0x3c, 0, 0, 0x3c, 0x3c, 0],
  [0, 0x18, 0x18, 0x7e, 0x7e, 0x18, 0x18, 0],
  [0, 0x5a, 0x3c, 0x7e, 0x3c, 0x5a, 0x18, 0],
  [0x24, 0xff, 0x24, 0x24, 0x24, 0x24, 0xff, 0x24],
  [0xe3, 0xa6, 0xec, 0x18, 0x37, 0x65, 0xc7, 0x83],
  [0x7e, 0xc3, 0xdb, 0xdf, 0xdf, 0xde, 0xc0, 0x7e],
];

/** Diamond radius in cells for an ink coverage: at 0.5 corners touch, past it diamond holes remain. */
export const diamondRadius = (cov) => (cov <= 0.5 ? Math.sqrt(cov / 2) : 1 - Math.sqrt((1 - cov) / 2));

function shape(cell, fn) {
  const m = new Uint8Array(cell * cell);
  for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) m[y * cell + x] = fn(x, y) ? 1 : 0;
  return m;
}

const ink = (m) => m.reduce((n, v) => n + v, 0);

function glyph(rows, cell) {
  // Share of ink under the pixel, with a threshold of one half: glyphs stay whole at any cell size.
  const n = 4;
  return shape(cell, (x, y) => {
    let on = 0;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const u = Math.floor(((x + (i + 0.5) / n) / cell) * 8), v = Math.floor(((y + (j + 0.5) / n) / cell) * 8);
        on += (rows[v] >> (7 - u)) & 1;
      }
    return on * 2 >= n * n;
  });
}

/**
 * Round dots from an empty cell to a full one. Each takes the pixels nearest to the centre, as many as its
 * share of the cell: a circle drawn by its radius would miss the tone by up to a quarter in a small cell.
 */
function discs(cell) {
  const c = (cell - 1) / 2;
  // Pixels at the same distance join from opposite sides in turn, so the dot stays centred.
  const turn = [0, 4, 2, 6, 1, 5, 3, 7];
  const near = Array.from({ length: cell * cell }, (_, p) => {
    const x = (p % cell) - c, y = Math.floor(p / cell) - c;
    return { p, d: x * x + y * y, t: turn[Math.floor((Math.atan2(y, x) / Math.PI + 1) * 4) % 8] };
  }).sort((a, b) => a.d - b.d || a.t - b.t);
  return Array.from({ length: TONES.halftone }, (_, i) => {
    const m = new Uint8Array(cell * cell);
    for (const { p } of near.slice(0, Math.round((i / (TONES.halftone - 1)) * near.length))) m[p] = 1;
    return m;
  });
}

function shapesFor(look, cell) {
  const c = (cell - 1) / 2;
  const disc = (r) => shape(cell, (x, y) => (x - c) ** 2 + (y - c) ** 2 <= (r * cell) ** 2);
  switch (look) {
    case 'led': return [disc(0.42)];
    case 'halftone': return discs(cell);
    // By ink and not by the ramp: at some sizes # comes out heavier than %.
    case 'ascii': return FONT.map((f) => glyph(f, cell)).sort((a, b) => ink(a) - ink(b));
    case 'scan': {
      const t = Math.max(1, Math.round(cell * 0.6)), top = Math.floor((cell - t) / 2);
      return [shape(cell, (x, y) => y >= top && y < top + t)];
    }
    default: return [shape(cell, () => 1)];
  }
}

/** For each pixel of a cell and each of 9 neighbours, the smallest diamond size that covers it. */
function diamondNeeds(cell, gain) {
  const radii = Array.from({ length: TONES.diamond }, (_, i) => (i ? diamondRadius(i / (TONES.diamond - 1)) * (1 + gain * 0.5) : -1));
  const c = (cell - 1) / 2, need = new Uint8Array(9 * cell * cell).fill(255);
  for (let n = 0; n < 9; n++) {
    const ox = ((n % 3) - 1) * cell, oy = (((n / 3) | 0) - 1) * cell;
    for (let y = 0; y < cell; y++)
      for (let x = 0; x < cell; x++) {
        const d = (Math.abs(x - c - ox) + Math.abs(y - c - oy)) / cell;
        const k = radii.findIndex((r) => d <= r + 1e-6);
        if (k > 0) need[n * cell * cell + y * cell + x] = k;
      }
  }
  return need;
}

export function backgroundOf(s, palette) {
  if (s.background !== 'auto') return hexToRgb(s.background);
  return s.colorMode === 'mono' ? hexToRgb(s.paper) : [0, 0, 0];
}

/**
 * Look description: { cell, bg, colors[], shapeOf[], shapes[], need, light }.
 * colors and shapeOf follow palette indices; shapes are cell×cell masks; only diamonds have need.
 */
export function buildSpec(s, palette, look = s.look, cell = s.cell) {
  const bg = backgroundOf(s, palette);
  const mono = s.colorMode === 'mono', n = palette.length;
  const steps = TONES[look];
  const ink = hexToRgb(s.ink), inkIsDark = luma(ink) <= luma(hexToRgb(s.paper));
  const bl = luma(bg);
  // How strongly a colour is lit against the background: ink share in mono, contrast with the background otherwise.
  const lit = palette.map((c, i) => {
    if (mono) return inkIsDark ? 1 - i / (n - 1) : i / (n - 1);
    const d = Math.max(Math.abs(c[0] - bg[0]), Math.abs(c[1] - bg[1]), Math.abs(c[2] - bg[2])) / 255;
    return Math.min(1, d / Math.max(bl, 1 - bl));
  });
  const shapeOf = lit.map((v) => {
    if (!steps) return 0;
    const k = Math.round(v * (steps - 1));
    return v > 0.02 ? Math.max(1, k) : 0;
  });
  return {
    cell,
    bg,
    light: bl > 0.5,
    lit,
    colors: palette.map((c) => (mono && steps ? ink : c)),
    shapeOf,
    shapes: look === 'diamond' ? [] : shapesFor(look, cell),
    need: look === 'diamond' ? diamondNeeds(cell, s.dotGain || 0) : null,
  };
}

/**
 * Draws the index map into out32 (4-byte RGBA). The function is self-contained:
 * its source goes into the HTML export as is, so it must not reference outside names.
 */
export function paint(index, cols, rows, spec, out32) {
  const c = spec.cell, W = cols * c, cc = c * c;
  const rgb = (v) => (255 << 24) | (v[2] << 16) | (v[1] << 8) | v[0];
  const bg = rgb(spec.bg), colors = Int32Array.from(spec.colors, rgb), shapeOf = spec.shapeOf;
  const out = new Int32Array(out32.buffer, out32.byteOffset, out32.length);
  if (!spec.need) {
    const shapes = spec.shapes;
    for (let y = 0, i = 0; y < rows; y++)
      for (let x = 0; x < cols; x++, i++) {
        const k = index[i], color = colors[k], m = shapes[shapeOf[k]];
        let o = y * c * W + x * c;
        for (let v = 0, p = 0; v < c; v++, o += W - c) for (let u = 0; u < c; u++) out[o++] = m[p++] ? color : bg;
      }
    return;
  }
  // Diamonds overlap neighbouring cells: at each pixel the biggest one covering it wins.
  const need = spec.need, sizes = new Uint8Array(9), cols9 = new Int32Array(9);
  for (let y = 0; y < rows; y++)
    for (let x = 0; x < cols; x++) {
      let around = 0;
      for (let n = 0; n < 9; n++) {
        const nx = x + (n % 3) - 1, ny = y + ((n / 3) | 0) - 1;
        const inside = nx >= 0 && ny >= 0 && nx < cols && ny < rows;
        const k = inside ? index[ny * cols + nx] : 0;
        sizes[n] = inside ? shapeOf[k] : 0;
        cols9[n] = colors[k];
        around |= sizes[n];
      }
      let o = y * c * W + x * c;
      for (let v = 0, p = 0; v < c; v++, o += W - c)
        for (let u = 0; u < c; u++, p++) {
          let color = bg;
          if (around) {
            // Start with our own cell: at equal sizes the pixel stays with it.
            let best = sizes[4] >= need[4 * cc + p] ? sizes[4] : 0;
            if (best) color = cols9[4];
            for (let n = 0; n < 9; n++)
              if (sizes[n] > best && sizes[n] >= need[n * cc + p]) { best = sizes[n]; color = cols9[n]; }
          }
          out[o++] = color;
        }
    }
}
