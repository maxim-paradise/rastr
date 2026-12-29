// Live preview: draws in a worker on transferred canvases. Sends one frame at a time and skips new ones while busy.

import { PreviewEngine } from './preview-engine.js';

export class Preview {
  busy = false;
  #waiting = null;

  constructor(canvas, thumbs, onDrawn) {
    this.onDrawn = onDrawn;
    if (typeof Worker !== 'undefined' && canvas.transferControlToOffscreen) {
      this.worker = new Worker(new URL('./preview-worker.js', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data }) => this.#done(data);
      this.worker.onerror = (e) => this.#done({ error: e.message || 'The preview worker did not start' });
      const off = [canvas, ...thumbs].map((c) => c.transferControlToOffscreen());
      this.worker.postMessage({ canvas: off[0], thumbs: off.slice(1) }, off);
    } else this.engine = new PreviewEngine(canvas, thumbs);
  }

  /** Waits for the previous frame to finish; of the waiting ones only the latest is kept. */
  show(make) {
    if (this.busy) { this.#waiting = make; return; }
    this.busy = true;
    const frame = make();
    if (!frame) { this.busy = false; return; }
    if (this.worker) this.worker.postMessage(frame, [frame.rgba.buffer, ...(frame.thumb ? [frame.thumb.rgba.buffer] : [])]);
    else {
      let r;
      try { r = this.engine.draw(frame); } catch (e) { r = { error: String(e.message || e) }; }
      setTimeout(() => this.#done(r));
    }
  }

  #done(r) {
    this.busy = false;
    this.onDrawn(r);
    const next = this.#waiting;
    this.#waiting = null;
    if (next) this.show(next);
  }
}
