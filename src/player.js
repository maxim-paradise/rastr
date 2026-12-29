// HTML export: a page or a snippet with a canvas and a small player, no dependencies.

import { paint } from './looks.js';
import { applyGlow } from './glow.js';
import { applyTwinkle } from './twinkle.js';

/**
 * The player. A self-contained function: its source goes into the file, outside names are unavailable.
 * lib — { paint, glow?, twinkle? }.
 */
export function runtime(canvas, b64, lib) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let playing = !still, seen = true, last = 0, clock = 0;
  const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).arrayBuffer().then((buffer) => {
    const head = new DataView(buffer).getUint32(0, true);
    const m = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, head)));
    const data = new Uint8Array(buffer, 4 + head);
    const n = m.cols * m.rows, size = Math.ceil((n * m.bits) / 8), mask = (1 << m.bits) - 1;
    const W = m.cols * m.spec.cell, H = m.rows * m.spec.cell;
    const cur = new Uint8Array(size), index = new Uint8Array(n);
    let shown = -1;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const layer = (spec) => {
      const bits = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0) - 48);
      spec.shapes = spec.shapes.map(bits);
      if (spec.need) spec.need = bits(spec.need);
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const x = c.getContext('2d'), img = x.createImageData(W, H), px = new Uint32Array(img.data.buffer);
      return {
        c,
        draw(t) {
          lib.paint(index, m.cols, m.rows, spec, px);
          if (lib.twinkle) lib.twinkle(img.data, W, H, index, m.cols, m.rows, spec, m.twinkle, t);
          if (lib.glow) lib.glow(img.data, W, H, spec.cell, spec.bg, m.glow, m.glowSize);
          x.putImageData(img, 0, 0);
        },
      };
    };
    const base = layer(m.spec), over = m.lens ? layer(m.lens.spec) : null;
    // Frames are stored as differences from the previous one, so we go in order and start from zero on each loop.
    const seek = (f) => {
      if (f === shown) return false;
      if (f < shown) { cur.fill(0); shown = -1; }
      while (shown < f) for (let i = 0, p = ++shown * size; i < size; i++) cur[i] ^= data[p + i];
      for (let i = 0, p = 0; i < n; i++, p += m.bits)
        index[i] = (((cur[p >> 3] << 8) | (cur[(p >> 3) + 1] || 0)) >> (16 - m.bits - (p & 7))) & mask;
      return true;
    };
    let lx = W * 0.62, ly = H * 0.45, tx = lx, ty = ly, touched = -1e9;
    const blit = (now) => {
      ctx.drawImage(base.c, 0, 0);
      if (!over) return;
      const r = Math.min(W, H) * m.lens.size;
      if (!still && now - touched > 2500) {
        tx = W * (0.5 + 0.3 * Math.sin(now / 2900)); ty = H * (0.5 + 0.26 * Math.sin(now / 2100 + 1));
      }
      lx += (tx - lx) * 0.14; ly += (ty - ly) * 0.14;
      ctx.save();
      ctx.beginPath(); ctx.arc(lx, ly, r, 0, 7); ctx.clip();
      ctx.drawImage(over.c, 0, 0);
      ctx.restore();
    };
    const show = (now) => {
      const f = Math.floor(clock * m.fps + 1e-6) % m.count;
      const fresh = seek(f);
      if (fresh) { const t = m.start + f / m.fps; base.draw(t); if (over) over.draw(t); }
      if (fresh || over) blit(now);
    };
    const tick = (now) => {
      // The canvas left the page: stop drawing and let it be freed.
      if (canvas.isConnected === false) return;
      requestAnimationFrame(tick);
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      if (!seen) return;
      if (playing && m.count > 1) clock = (clock + dt) % (m.count / m.fps);
      show(now);
    };
    if (over) canvas.addEventListener('pointermove', (e) => {
      const b = canvas.getBoundingClientRect();
      const k = Math[m.fit === 'cover' ? 'max' : 'min'](b.width / W, b.height / H);
      tx = (e.clientX - b.left - (b.width - W * k) / 2) / k; ty = (e.clientY - b.top - (b.height - H * k) / 2) / k;
      touched = performance.now();
    });
    if (over) canvas.addEventListener('pointerdown', (e) => canvas.dispatchEvent(new PointerEvent('pointermove', e)));
    if (m.click && m.count > 1) canvas.addEventListener('click', () => { playing = !playing; });
    if (typeof IntersectionObserver !== 'undefined')
      new IntersectionObserver((list) => { seen = list[list.length - 1].isIntersecting; }).observe(canvas);
    show(0);
    requestAnimationFrame((now) => { last = now; tick(now); });
  });
}

// Exports need no comments or indentation. These functions have no "//" inside code lines.
const source = (fn) => fn.toString().replace(/^\s*\/\/.*$/gm, '').replace(/^\s+/gm, '');

const plain = (spec) => ({
  ...spec,
  shapes: spec.shapes.map((m) => Array.from(m).join('')),
  // Diamond sizes 1..15 and "never", one character per pixel.
  need: spec.need && Array.from(spec.need, (v) => String.fromCharCode(48 + Math.min(v, 16))).join(''),
  lit: spec.lit.map((v) => Math.round(v * 1000) / 1000),
});

/** Stream header: length and JSON. Frames follow. */
export function packHeader(meta) {
  const json = new TextEncoder().encode(JSON.stringify({
    ...meta, spec: plain(meta.spec), lens: meta.lens && { ...meta.lens, spec: plain(meta.lens.spec) },
  }));
  const out = new Uint8Array(4 + json.length);
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  return out;
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function buildHtml(b64, { glow, twinkle, pixelated, fit, bg, title = 'Rastr', snippet, width, height }) {
  const lib = [`paint:${source(paint)}`];
  if (glow) lib.push(`glow:${source(applyGlow)}`);
  if (twinkle) lib.push(`twinkle:${source(applyTwinkle)}`);
  const size = fit === 'cover' ? 'width:100%;height:100%;object-fit:cover' : 'max-width:100%;max-height:100%;width:100%;object-fit:contain';
  const style = `display:block;${size}${pixelated ? ';image-rendering:pixelated' : ''}`;
  const canvas = `<canvas width="${width}" height="${height}" role="img" aria-label="${escapeHtml(title)}" style="${style}"></canvas>`;
  // currentScript, so several snippets on a page do not look each other up by id.
  const script = `<script>(${source(runtime)})(document.currentScript.previousElementSibling,"${b64}",{${lib.join(',')}})</script>`;
  if (snippet) return `${canvas}${script}\n`;
  const pageStyle = `html,body{margin:0;height:100%;background:rgb(${bg.join()})}body{overflow:hidden}canvas{height:100%}`;
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${pageStyle}</style></head>\n<body>${canvas}${script}</body></html>\n`;
}
