// The full path of a frame: dither → stamps → twinkle → glow.

import { ditherFrame } from './dither.js';
import { buildSpec, paint } from './looks.js';
import { applyGlow } from './glow.js';
import { applyTwinkle } from './twinkle.js';

export class Renderer {
  #key = '';
  #spec = null;
  #out = null;

  /**
   * rgba is a cols×rows frame, time is source time in seconds (twinkles depend on it).
   * The data buffer is reused: it is valid until the next call.
   */
  render(rgba, cols, rows, s, time = 0) {
    const { index, palette } = ditherFrame(rgba, cols, rows, s);
    const key = JSON.stringify([s.look, s.cell, s.background, s.dotGain, s.colorMode, s.ink, s.paper, palette]);
    if (key !== this.#key) { this.#key = key; this.#spec = buildSpec(s, palette); }
    const spec = this.#spec, width = cols * s.cell, height = rows * s.cell;
    if (this.#out?.length !== width * height * 4) this.#out = new Uint8ClampedArray(width * height * 4);
    const data = this.#out;
    paint(index, cols, rows, spec, new Uint32Array(data.buffer));
    applyTwinkle(data, width, height, index, cols, rows, spec, s.twinkle, time);
    applyGlow(data, width, height, s.cell, spec.bg, s.glow, s.glowSize);
    return { data, width, height, index, palette, spec };
  }
}

/** Shrink an RGBA frame by area averaging. */
export function shrink(rgba, w, h, w2, h2) {
  const out = new Uint8ClampedArray(w2 * h2 * 4);
  for (let y = 0; y < h2; y++) {
    const y0 = Math.floor((y * h) / h2), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / h2));
    for (let x = 0; x < w2; x++) {
      const x0 = Math.floor((x * w) / w2), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / w2));
      let r = 0, g = 0, b = 0;
      for (let v = y0; v < y1; v++)
        for (let u = x0, p = (v * w + x0) * 4; u < x1; u++, p += 4) { r += rgba[p]; g += rgba[p + 1]; b += rgba[p + 2]; }
      const n = (x1 - x0) * (y1 - y0), o = (y * w2 + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return out;
}
