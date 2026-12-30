import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import gifenc from 'gifenc';
import { Renderer } from '../src/render.js';
import { normalize } from '../src/settings.js';
import { packBits, unpackBits, bitsFor } from '../src/pack.js';
import { GifWriter, HtmlWriter, gifDelay } from '../src/encode.js';
import { demoFrame } from '../src/demo.js';

test('bit packing round-trips at 1–8 bits', () => {
  for (let bits = 1; bits <= 8; bits++) {
    const src = Uint8Array.from({ length: 77 }, (_, i) => (i * 37 + 11) % (1 << bits));
    assert.deepEqual(unpackBits(packBits(src, bits), bits, new Uint8Array(77)), src);
  }
  assert.deepEqual([2, 3, 16, 17, 216].map(bitsFor), [1, 2, 4, 5, 8]);
});

test('GIF delays do not build up error', () => {
  let sum = 0;
  for (let i = 0; i < 300; i++) sum += gifDelay(i, 30);
  assert.equal(sum, 1000);
});

const COLS = 24, ROWS = 14, FPS = 5, COUNT = 4;

async function html(settings, opts = {}) {
  const s = normalize(settings), r = new Renderer(), expected = [];
  const w = new HtmlWriter({ settings: s, cols: COLS, rows: ROWS, fps: FPS, count: COUNT, start: 1.5, title: 'a"<b>', ...opts });
  for (let i = 0; i < COUNT; i++) {
    const t = 1.5 + i / FPS, f = r.render(demoFrame(COLS, ROWS, t * 2), COLS, ROWS, s, t);
    expected.push({ data: f.data.slice(), index: f.index, width: f.width, height: f.height });
    await w.add(f);
  }
  return { text: await w.finish(), expected };
}

/** Runs the exported script with a fake DOM and returns the frames it showed. */
async function play(text, { reduced = false, ticks = 8 } = {}) {
  const script = /<script>([\s\S]*)<\/script>/.exec(text)[1];
  const shown = [], raf = [], listeners = {};
  const canvas = () => {
    const c = { style: {}, addEventListener: (k, f) => (listeners[k] = f), getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) };
    c.getContext = () => ({
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: (i) => (c.img = i.data.slice()),
      drawImage: (src) => shown.push({ data: src.img, width: src.width, height: src.height }),
      save() {}, restore() {}, beginPath() {}, arc() {}, clip() {},
    });
    return c;
  };
  const main = canvas();
  const ctx = {
    document: { currentScript: { previousElementSibling: main }, createElement: canvas },
    matchMedia: () => ({ matches: reduced }), requestAnimationFrame: (f) => raf.push(f), performance,
    atob, Blob, Response, DecompressionStream, TextDecoder, Uint8Array, Uint8ClampedArray, Uint32Array, Int32Array, Float32Array, DataView, JSON,
    IntersectionObserver: class { observe() {} },
  };
  await vm.runInNewContext(script, ctx);
  for (let i = 0; i < ticks; i++) raf.shift()?.(i * 100 + 1);
  return { shown, main, listeners };
}

for (const [name, set] of [
  ['halftone', { look: 'halftone', cell: 5 }],
  ['diamonds', { look: 'diamond', cell: 5 }],
  ['LED with glow and twinkle', { look: 'led', cell: 5, colorMode: 'original', glow: 0.6, twinkle: 1 }],
  ['ASCII', { look: 'ascii', cell: 8, levels: 8, ink: '#00ff88', paper: '#000000' }],
  ['palette and scanlines', { look: 'scan', cell: 3, colorMode: 'palette', glow: 0.3 }],
]) test(`the HTML player draws the same as the renderer: ${name}`, async () => {
  const { text, expected } = await html(set);
  const { shown } = await play(text, { ticks: 12 });
  // Time advances by 0.1 s and a frame lasts 0.2 s: all frames must pass and a new loop must start.
  const frames = shown.map((s) => expected.findIndex((e) => e.data.length === s.data.length && Buffer.compare(Buffer.from(e.data), Buffer.from(s.data)) === 0));
  assert.deepEqual(frames.slice(0, 5), [0, 1, 2, 3, 0]);
});

test('pixels without effects are stored one pixel per cell', async () => {
  const { text, expected } = await html({ cell: 6, colorMode: 'original' });
  assert.match(text, /width="24" height="14"/);
  assert.match(text, /image-rendering:pixelated/);
  const { shown } = await play(text);
  const big = expected[0], px = (d, i) => [d[i], d[i + 1], d[i + 2]].join();
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++)
    assert.equal(px(shown[0].data, (y * COLS + x) * 4), px(big.data, (y * 6 * big.width + x * 6) * 4));
});

test('reduced motion: a single frame until clicked', async () => {
  const { text } = await html({ look: 'led', cell: 4 });
  const { shown, listeners } = await play(text, { reduced: true });
  assert.equal(shown.length, 1);
  assert.equal(typeof listeners.click, 'function');
});

test('snippet, title, lens', async () => {
  const page = await html({ look: 'led', cell: 4 });
  assert.match(page.text, /<title>a&quot;&lt;b&gt;<\/title>/);
  const { text } = await html({ look: 'square', cell: 4, lens: 'ascii', embedFit: 'cover' }, { snippet: true, click: false });
  assert.doesNotMatch(text, /<html/);
  assert.match(text, /object-fit:cover/);
  assert.match(text, new RegExp(`width="${COLS * 6}"`), 'the cell grew to the ASCII minimum');
  const { shown, listeners } = await play(text);
  assert.ok(shown.length >= 2 && listeners.pointermove && !listeners.click);
});

test('HTML with a wrong frame count is refused', async () => {
  const s = normalize({}), w = new HtmlWriter({ settings: s, cols: COLS, rows: ROWS, fps: 5, count: 3 });
  await w.add(new Renderer().render(demoFrame(COLS, ROWS, 0), COLS, ROWS, s));
  await assert.rejects(w.finish(), /Got 1 frames/);
});

test('GIF: header, size, every frame', () => {
  for (const set of [{ look: 'square', cell: 3, colorMode: 'original', channelLevels: 6 }, { look: 'led', cell: 5, glow: 0.8, twinkle: 1, colorMode: 'original' }]) {
    const s = normalize(set), r = new Renderer(), g = new GifWriter(gifenc, 10);
    let f;
    for (let i = 0; i < 3; i++) { f = r.render(demoFrame(COLS, ROWS, i), COLS, ROWS, s, i); g.add(f); }
    const b = g.finish();
    assert.equal(String.fromCharCode(...b.slice(0, 6)), 'GIF89a');
    assert.deepEqual([b[6] | (b[7] << 8), b[8] | (b[9] << 8)], [f.width, f.height]);
    let n = 0;
    for (let i = 0; i < b.length - 3; i++) if (b[i] === 0x21 && b[i + 1] === 0xf9 && b[i + 2] === 4) n++;
    assert.ok(n >= 3);
    assert.equal(b.at(-1), 0x3b);
  }
});
