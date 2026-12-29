// GIF and HTML writers. They take finished renderer frames, so the page and the command line share them.

import { buildSpec } from './looks.js';
import { bitsFor, packBits, toBase64, Deflater } from './pack.js';
import { buildHtml, packHeader } from './player.js';

/** Fast colour → index map with open addressing. */
class ColorTable {
  constructor(colors) {
    this.keys = new Int32Array(1024).fill(-1);
    this.vals = new Uint8Array(1024);
    colors.forEach(([r, g, b], i) => {
      const k = (r << 16) | (g << 8) | b;
      let h = Math.imul(k, 2654435761) >>> 22;
      while (this.keys[h] !== -1) h = (h + 1) & 1023;
      this.keys[h] = k; this.vals[h] = i;
    });
  }
  get(k) {
    let h = Math.imul(k, 2654435761) >>> 22;
    while (this.keys[h] !== -1) { if (this.keys[h] === k) return this.vals[h]; h = (h + 1) & 1023; }
    return -1;
  }
}

const unique = (colors) => [...new Map(colors.map((c) => [c.join(), c])).values()];

/** GIF delays are whole hundredths of a second. The remainder is carried so long clips stay in sync. */
export const gifDelay = (i, fps) => Math.round(((i + 1) * 100) / fps) - Math.round((i * 100) / fps);

export class GifWriter {
  #prev = null;
  #i = 0;
  constructor(gifenc, fps) {
    this.lib = gifenc;
    this.gif = gifenc.GIFEncoder();
    this.fps = Math.min(50, fps || 1);
  }

  add({ data, width, height, spec }) {
    const n = width * height, idx = new Uint8Array(n);
    const base = unique([spec.bg, ...spec.colors]);
    const table = new ColorTable(base);
    const delay = this.single ? 0 : gifDelay(this.#i, this.fps) * 10;
    let extra = 0, lastKey = -2, lastVal = 0;
    for (let i = 0, p = 0; i < n; i++, p += 4) {
      const k = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
      if (k !== lastKey) { lastKey = k; lastVal = table.get(k); }
      if (lastVal < 0) extra++;
      else idx[i] = lastVal;
    }
    if (extra) this.#blend(data, idx, table, base, extra, width, height, delay);
    else this.#exact(idx, base, width, height, delay);
    this.#i++;
  }

  // All colours fit the palette: pixels unchanged since the previous frame become transparent.
  #exact(idx, base, width, height, delay) {
    const clear = base.length, palette = [...base, [0, 0, 0]];
    const key = palette.join('|');
    const same = this.#prev?.key === key ? this.#prev.idx : null;
    let out = idx;
    if (same) { out = new Uint8Array(idx.length); for (let i = 0; i < idx.length; i++) out[i] = idx[i] === same[i] ? clear : idx[i]; }
    this.gif.writeFrame(out, width, height, {
      palette: same ? undefined : palette, delay, repeat: 0, dispose: 1, transparent: !!same, transparentIndex: clear,
    });
    this.#prev = { key, idx };
  }

  // Glow adds in-between colours: the look's own colours stay exact, the rest share the remaining slots.
  #blend(data, idx, table, base, extra, width, height, delay) {
    const free = 256 - base.length, step = Math.max(1, Math.floor(extra / 60000));
    const pick = new Uint8Array(Math.ceil(extra / step) * 4), n = idx.length;
    const rest = new Uint32Array(extra);
    let m = 0, o = 0;
    for (let i = 0, p = 0, lastKey = -2, lastVal = 0; i < n; i++, p += 4) {
      const k = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2];
      if (k !== lastKey) { lastKey = k; lastVal = table.get(k); }
      if (lastVal >= 0) continue;
      if (m % step === 0) { pick[o++] = data[p]; pick[o++] = data[p + 1]; pick[o++] = data[p + 2]; pick[o++] = 255; }
      rest[m++] = i;
    }
    const palette = [...base, ...this.lib.quantize(pick, free).map((c) => c.slice(0, 3))].slice(0, 256);
    const near = new Int16Array(32768).fill(-1);
    for (let j = 0; j < m; j++) {
      const i = rest[j], p = i * 4, r = data[p], g = data[p + 1], b = data[p + 2];
      const k = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      if (near[k] < 0) {
        let best = 0, bd = Infinity;
        for (let c = 0; c < palette.length; c++) {
          const q = palette[c], d = (r - q[0]) ** 2 + (g - q[1]) ** 2 + (b - q[2]) ** 2;
          if (d < bd) { bd = d; best = c; }
        }
        near[k] = best;
      }
      idx[i] = near[k];
    }
    this.gif.writeFrame(idx, width, height, { palette, delay, repeat: 0, dispose: 1 });
    this.#prev = null;
  }

  finish() { this.gif.finish(); return this.gif.bytes(); }
}

/** Stores colour indices only: the player draws stamps and glow itself. So add accepts a ditherFrame result. */
export class HtmlWriter {
  #prev = null;
  /** opts: { settings, cols, rows, fps, count, start, title, snippet, click } */
  constructor(opts) { this.o = opts; this.z = new Deflater(); }

  async add({ index, palette }) {
    const { settings: s, cols, rows } = this.o;
    if (!this.#prev) {
      this.bits = bitsFor(palette.length);
      // Square dots without effects need only one pixel per cell: the browser scales them up.
      this.small = s.look === 'square' && !s.glow && !s.twinkle && !s.lens;
      const cell = this.small ? 1 : s.lens ? Math.max(s.cell, LENS_CELL[s.lens] ?? 1) : s.cell;
      this.cell = cell;
      const spec = buildSpec(s, palette, s.look, cell);
      this.bg = spec.bg;
      await this.z.write(packHeader({
        cols, rows, bits: this.bits, fps: this.o.fps || 1, count: this.o.count, start: this.o.start || 0,
        glow: s.glow, glowSize: s.glowSize, twinkle: s.twinkle, click: this.o.click !== false, fit: s.embedFit, spec,
        lens: s.lens ? { spec: buildSpec(s, palette, s.lens, cell), size: s.lensSize } : null,
      }));
      this.#prev = new Uint8Array(Math.ceil((cols * rows * this.bits) / 8));
    }
    const packed = packBits(index, this.bits), diff = new Uint8Array(packed.length);
    for (let i = 0; i < packed.length; i++) diff[i] = packed[i] ^ this.#prev[i];
    this.#prev = packed;
    this.added = (this.added || 0) + 1;
    await this.z.write(diff);
  }

  async finish() {
    // The frame count is already in the header: a mismatch would break the player.
    if (this.added !== this.o.count) throw new Error(`Got ${this.added || 0} frames, expected ${this.o.count}`);
    const { settings: s, cols, rows, title, snippet } = this.o;
    return buildHtml(toBase64(await this.z.finish()), {
      glow: s.glow > 0, twinkle: s.twinkle > 0, pixelated: this.small, fit: s.embedFit, bg: this.bg, title, snippet,
      width: cols * this.cell, height: rows * this.cell,
    });
  }
}
const LENS_CELL = { ascii: 6, diamond: 4, led: 3, halftone: 3, scan: 3 };
