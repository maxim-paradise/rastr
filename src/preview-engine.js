// Preview drawing. The same code runs in a worker or, without one, on the main thread.

import { Renderer, shrink } from './render.js';
import { applyPreset, DEFAULTS, PRESETS } from './settings.js';

// Thumbnails: dots on the long side and cell size. All come out near 400 px, the thumbnail size on a 2× screen.
const THUMBS = { bayer: [96, 4], pocket: [80, 5], neonascii: [48, 8], led: [44, 9], crt: [48, 8] };

const surface = (canvas) => ({ canvas, ctx: canvas.getContext('2d'), renderer: new Renderer() });

function draw(o, rgba, cols, rows, s, time) {
  const f = o.renderer.render(rgba, cols, rows, s, time);
  if (o.canvas.width !== f.width || o.canvas.height !== f.height) { o.canvas.width = f.width; o.canvas.height = f.height; }
  o.ctx.putImageData(new ImageData(f.data, f.width, f.height), 0, 0);
  return f;
}

export class PreviewEngine {
  constructor(canvas, thumbs) {
    this.main = surface(canvas);
    this.thumbs = thumbs.map((c, i) => ({ ...surface(c), id: PRESETS[i].id, set: applyPreset(DEFAULTS, PRESETS[i].id) }));
  }

  draw({ rgba, cols, rows, settings, time, thumb }) {
    const t0 = performance.now();
    const f = draw(this.main, rgba, cols, rows, settings, time);
    if (thumb) for (const t of this.thumbs) {
      const [long, cell] = THUMBS[t.id], k = long / Math.max(thumb.cols, thumb.rows);
      const w = Math.max(2, Math.round(thumb.cols * k)), h = Math.max(2, Math.round(thumb.rows * k));
      draw(t, shrink(thumb.rgba, thumb.cols, thumb.rows, w, h), w, h, { ...t.set, cell }, time);
    }
    return { width: f.width, height: f.height, ms: performance.now() - t0 };
  }
}
