import test from 'node:test';
import assert from 'node:assert/strict';
import { ALGORITHMS, ditherFrame, ditherChannel, thresholdMatrix, settingsPalette, TONES } from '../src/dither.js';
import { blueNoise } from '../src/bluenoise.js';
import { buildNearestLut, pickPalette, hexToRgb, rgbToHex, rgbToOklab, oklabToRgb } from '../src/color.js';
import { normalize, applyPreset, PRESETS, PALETTES, DEFAULTS, settingsDiff } from '../src/settings.js';
import { ASCII_RAMP, buildSpec, paint, diamondRadius, LOOKS } from '../src/looks.js';
import { applyGlow } from '../src/glow.js';
import { applyTwinkle } from '../src/twinkle.js';
import { Renderer, shrink } from '../src/render.js';
import { frameGeometry } from '../src/frame.js';
import { demoFrame, DEMO_DURATION, DEMO_SCENES } from '../src/demo.js';
import * as clips from '../src/clips.js';

const flat = (w, h, r, g = r, b = r) => {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < a.length; i += 4) { a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = 255; }
  return a;
};
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;

test('Bayer matrices are permutations, blue noise is even', () => {
  for (const a of ['bayer2', 'bayer4', 'bayer8']) {
    const { size, data } = thresholdMatrix(a);
    assert.equal(new Set(data).size, size * size);
  }
  const b = blueNoise();
  assert.equal(new Set(b).size, 4096);
  // Neighbours in blue noise differ more than in white noise (where the mean is 1/3).
  let d = 0;
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) d += Math.abs(b[y * 64 + x] - b[y * 64 + ((x + 1) & 63)]);
  assert.ok(d / 4096 > 0.38, String(d / 4096));
});

test('every algorithm except threshold keeps the mean tone', () => {
  const w = 64, h = 64;
  for (const [a] of ALGORITHMS) {
    if (a === 'threshold') continue;
    for (const v of [0.3, 0.5, 0.7]) for (const levels of [2, 4]) {
      const out = ditherChannel(new Float32Array(w * h).fill(v), w, h, levels, a, 1, true);
      // Atkinson drops a quarter of the error on purpose, and a 2×2 matrix has only five steps between levels.
      assert.ok(Math.abs(mean(out) / (levels - 1) - v) < (a === 'atkinson' ? 0.12 : a === 'bayer2' ? 0.13 : 0.03), `${a} ${v} ${levels} → ${mean(out) / (levels - 1)}`);
    }
  }
});

test('black and white stay clean in every mode', () => {
  for (const [a] of ALGORITHMS) for (const colorMode of ['mono', 'original', 'palette']) for (const v of [0, 255]) {
    const { index, palette } = ditherFrame(flat(24, 16, v), 24, 16, normalize({ algorithm: a, colorMode, ink: '#000000', paper: '#ffffff' }));
    assert.equal(new Set(index).size, 1, `${a} ${colorMode}`);
    assert.deepEqual(palette[index[0]], [v, v, v]);
  }
});

test('mono does not turn into a negative with light ink on dark paper', () => {
  const s = normalize({ look: 'halftone', ink: '#ffffff', paper: '#000000' });
  const r = new Renderer(), bright = mean(r.render(flat(8, 8, 230), 8, 8, s).data), dark = mean(r.render(flat(8, 8, 20), 8, 8, s).data);
  assert.ok(bright > dark);
});

test('threshold, invert and level count', () => {
  const lit = (o) => mean(ditherFrame(flat(16, 16, 128), 16, 16, normalize(o)).index);
  assert.ok(lit({ threshold: 0.2 }) > lit({}) && lit({}) > lit({ threshold: 0.8 }));
  assert.equal(mean(ditherFrame(flat(8, 8, 0), 8, 8, normalize({ invert: true })).index), 1);
  assert.equal(settingsPalette(normalize({ levels: 5 })).length, 5);
  for (const look in TONES) assert.equal(settingsPalette(normalize({ levels: 2, look })).length, TONES[look]);
  assert.equal(TONES.ascii, ASCII_RAMP.length);
  assert.equal(settingsPalette(normalize({ colorMode: 'original', channelLevels: 6 })).length, 216);
});

test('pattern dithering averages to the right colour', () => {
  const s = normalize({ colorMode: 'palette', palette: ['#000000', '#ff0000', '#00ff00', '#0000ff', '#ffffff'], algorithm: 'bayer8' });
  const { index, palette } = ditherFrame(flat(64, 64, 120, 90, 60), 64, 64, s);
  const avg = [0, 1, 2].map((c) => mean(Array.from(index, (i) => palette[i][c])));
  [120, 90, 60].forEach((v, c) => assert.ok(Math.abs(avg[c] - v) < 14, avg.join()));
});

test('colour: hex, OKLab, nearest, palette picking', () => {
  assert.equal(rgbToHex(hexToRgb('#1af')), '#11aaff');
  assert.throws(() => hexToRgb('#12'));
  for (const c of [[0, 0, 0], [255, 255, 255], [12, 200, 77]]) assert.deepEqual(oklabToRgb(rgbToOklab(...c)), c);
  const pal = PALETTES.find((p) => p[0] === 'ega')[2].map(hexToRgb), lut = buildNearestLut(pal);
  pal.forEach((c, i) => assert.equal(lut[((c[0] >> 2) << 12) | ((c[1] >> 2) << 6) | (c[2] >> 2)], i));
  const two = new Uint8ClampedArray([...flat(10, 10, 250, 10, 10), ...flat(4, 4, 10, 10, 240)]);
  const picked = pickPalette([two], 2).map((c) => c.join()).sort();
  assert.deepEqual(picked, ['10,10,240', '250,10,10']);
});

test('settings: presets, ranges, errors', () => {
  for (const p of PRESETS) assert.equal(applyPreset(DEFAULTS, p.id).colorMode, p.set.colorMode ?? 'mono');
  const s = applyPreset(normalize({ aspect: '1:1', glow: 1, invert: true }), 'bayer');
  assert.deepEqual([s.aspect, s.glow, s.invert], ['1:1', 0, false]);
  assert.equal(normalize({ look: 'ascii', cell: 2 }).cell, 6);
  const big = normalize({ cell: 32, width: 1280 });
  assert.ok(big.cell * big.width <= 4096);
  assert.throws(() => normalize({ glwo: 1 }), /glwo/);
  assert.throws(() => normalize({ look: 'nope' }), /nope/);
  assert.throws(() => normalize({ glow: 'lots' }), /glow/);
  assert.throws(() => normalize({ aspect: '0:5' }));
  assert.deepEqual(normalize(settingsDiff(s)), s);
});

test('diamond area equals ink coverage', () => {
  for (const cov of [0.1, 0.4, 0.5, 0.7, 0.85, 0.95]) {
    const N = 400, D = diamondRadius(cov);
    let b = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = (x + 0.5) / N - 0.5, v = (y + 0.5) / N - 0.5;
      let hit = false;
      for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) hit ||= Math.abs(u - i) + Math.abs(v - j) <= D;
      if (hit) b++;
    }
    assert.ok(Math.abs(b / N / N - cov) < 0.01, `diamond ${cov}: ${b / N / N}`);
  }
  assert.equal(diamondRadius(0.5), 0.5);
});

test('halftone in mono: dots of many sizes, and their area is the tone at every scale and Levels', () => {
  const N = 48, black = 0xff000000;
  for (const cell of [3, 4, 5, 8, 13]) for (const levels of [2, 8]) {
    const s = normalize({ look: 'halftone', cell, levels, ink: '#000000', paper: '#ffffff' });
    const sizes = new Set();
    for (let v = 0; v <= 255; v += 15) {
      const { index, palette } = ditherFrame(flat(N, N, v), N, N, s);
      const spec = buildSpec(s, palette), out = new Uint32Array(N * N * cell * cell);
      paint(index, N, N, spec, out);
      const ink = out.reduce((n, p) => n + (p === black), 0) / out.length;
      // Half a pixel of the cell is lost to rounding, and a little to the dither matrix.
      assert.ok(Math.abs(ink - (1 - v / 255)) < 0.5 / cell ** 2 + 0.01, `cell ${cell}, tone ${v}: ${ink}`);
      for (const k of index) sizes.add(spec.shapeOf[k]);
    }
    assert.equal(sizes.size, 16, `cell ${cell}, levels ${levels}`);
  }
});

test('in mono every shape of a look gets used, and each has more ink than the one before', () => {
  const ramp = Uint8ClampedArray.from({ length: 256 * 8 * 4 }, (_, p) => (p % 4 === 3 ? 255 : (p >> 2) % 256));
  for (const look of ['halftone', 'ascii']) for (const cell of [6, 8, 10]) {
    const s = normalize({ look, cell }), { index, palette } = ditherFrame(ramp, 256, 8, s), spec = buildSpec(s, palette);
    const ink = [...new Set(Array.from(index, (k) => spec.shapeOf[k]))].sort((a, b) => a - b).map((k) => mean(spec.shapes[k]));
    assert.equal(ink.length, TONES[look], look);
    for (let i = 1; i < ink.length; i++) assert.ok(ink[i] >= ink[i - 1], `${look} ${cell}: ${ink}`);
  }
});

test('looks: more tone means more ink, colours only from the palette', () => {
  for (const [look] of LOOKS) for (const cell of [8, 10, 12, 16]) {
    const s = normalize({ look, cell, ink: '#000000', paper: '#ffffff', levels: 8 });
    const pal = settingsPalette(s), spec = buildSpec(s, pal), out = new Uint32Array(25 * cell * cell);
    const cover = pal.map((_, i) => {
      paint(new Uint8Array(25).fill(i), 5, 5, spec, out);
      const b = new Uint8Array(out.buffer), known = new Set([...spec.colors, spec.bg].map(String));
      for (let p = 0; p < b.length; p += 4) assert.ok(known.has(String([b[p], b[p + 1], b[p + 2]])));
      return mean(b.filter((_, k) => k % 4 === 0));
    });
    for (let i = 1; i < cover.length; i++) assert.ok(cover[i] >= cover[i - 1], `${look} ${cell}: ${cover}`);
    assert.ok(cover.at(-1) === 255, look);
  }
});

test('a big diamond reaches its neighbour, dot gain adds ink', () => {
  const dark = (gain, idx) => {
    const s = normalize({ look: 'diamond', cell: 10, ink: '#000000', paper: '#ffffff', dotGain: gain });
    const spec = buildSpec(s, settingsPalette(s)), out = new Uint32Array(9 * 100);
    paint(Uint8Array.from(idx), 3, 3, spec, out);
    return out;
  };
  const one = [15, 15, 15, 15, 0, 15, 15, 15, 15], black = 0xff000000;
  const o = dark(0, one);
  assert.equal(o[15 * 30 + 9], black, 'the black diamond extends past its cell');
  const count = (a) => a.reduce((n, v) => n + (v === black), 0);
  assert.ok(count(dark(1, Array(9).fill(9))) > count(dark(0, Array(9).fill(9))));
});

test('glow lightens on dark, darkens on light, leaves an empty background alone', () => {
  const W = 40, H = 40;
  const run = (bg, dot) => {
    const px = flat(W, H, bg);
    for (let y = 16; y < 24; y++) for (let x = 16; x < 24; x++) px.fill(dot, (y * W + x) * 4, (y * W + x) * 4 + 3);
    applyGlow(px, W, H, 4, [bg, bg, bg], 1, 2);
    return px[(20 * W + 28) * 4];
  };
  assert.ok(run(0, 255) > 5);
  assert.ok(run(255, 0) < 250);
  assert.equal(run(80, 80), 80);
});

test('glow does not depend on cell size', () => {
  const at = (cell) => {
    const n = 16 * cell, px = flat(n, n, 0);
    for (let y = 6 * cell; y < 9 * cell; y++) for (let x = 6 * cell; x < 9 * cell; x++) px.fill(255, (y * n + x) * 4, (y * n + x) * 4 + 3);
    applyGlow(px, n, n, cell, [0, 0, 0], 1, 2);
    return px[((7.5 * cell | 0) * n + (10.5 * cell | 0)) * 4];
  };
  assert.ok(Math.abs(at(4) - at(12)) <= 4, `${at(4)} ${at(12)}`);
});

test('twinkle is repeatable, depends on time and fades', () => {
  const s = normalize({ look: 'led', cell: 6, ink: '#ffffff', paper: '#000000', twinkle: 1 });
  const idx = new Uint8Array(60 * 40).fill(1), spec = buildSpec(s, settingsPalette(s));
  const run = (t, amount = 1) => { const px = flat(360, 240, 0); const n = applyTwinkle(px, 360, 240, idx, 60, 40, spec, amount, t); return [n, mean(px)]; };
  assert.deepEqual(run(1.3), run(1.3));
  assert.ok(run(1.3)[0] > 0);
  assert.notEqual(run(1.3)[1], run(1.9)[1]);
  assert.equal(run(1.3, 0)[0], 0);
});

test('geometry: even sides, crop and bars', () => {
  for (const [w, h] of [[1920, 1080], [1080, 1920], [333, 777], [50, 4000]])
    for (const aspect of ['original', '16:9', '9:16', '1:1', '21:9']) for (const fit of ['crop', 'fit']) {
      const g = frameGeometry(w, h, normalize({ aspect, fit, width: 101, cell: 3 }));
      assert.ok(g.cols % 2 === 0 && g.rows % 2 === 0 && g.rows > 0);
      assert.ok(g.src.x >= 0 && g.src.y >= 0 && g.src.x + g.src.w <= w + 1e-6 && g.src.y + g.src.h <= h + 1e-6);
      assert.ok(g.dst.x >= 0 && g.dst.x + g.dst.w <= g.cols && g.dst.y >= 0 && g.dst.y + g.dst.h <= g.rows);
    }
  const a = frameGeometry(1920, 1080, normalize({ width: 160 })), b = frameGeometry(1080, 1920, normalize({ width: 160 }));
  assert.deepEqual([a.cols, a.rows], [b.rows, b.cols]);
});

test('clips: time, edges, list, names', () => {
  assert.equal(clips.formatTime(3.25), '0:03.250');
  assert.equal(clips.formatTime(3725.0004), '1:02:05.000');
  assert.equal(clips.parseTime('2:47.779'), 167.779);
  assert.throws(() => clips.parseTime('abc'));
  assert.deepEqual(clips.parseClip('lilies=2:47.779-2:55.749'), { start: 167.779, end: 175.749, name: 'lilies' });
  assert.throws(() => clips.parseClip('5-3'));
  assert.deepEqual(clips.setEdge({ start: 1, end: 3 }, 'in', 5, 10), { start: 5, end: 10 });
  assert.deepEqual(clips.setEdge({ start: 4, end: 8 }, 'out', 2, 10), { start: 0, end: 2 });
  let l = clips.addClip([], { start: 5, end: 6 });
  l = clips.addClip(l, { start: 1, end: 2 });
  assert.deepEqual(l.map((c) => c.start), [1, 5]);
  assert.equal(clips.addClip(l, { start: 1, end: 2 }), l);
  assert.equal(clips.clipFileName('trip', 'ascii', 'gif', { i: 0, listed: true }), 'trip-clip01-ascii.gif');
  assert.equal(clips.clipFileName('trip', 'led', 'mp4', { clip: { name: 'lilies' } }), 'lilies-led.mp4');
  assert.equal(clips.baseName('/a/mon été.final.mov'), 'mon-été.final');
});

test('demo scenes loop', () => {
  for (const sc of DEMO_SCENES) {
    const a = demoFrame(40, 24, 0, sc), b = demoFrame(40, 24, DEMO_DURATION, sc), c = demoFrame(40, 24, 2, sc);
    let d = 0, e = 0;
    for (let i = 0; i < a.length; i++) { d += Math.abs(a[i] - b[i]); e += Math.abs(a[i] - c[i]); }
    assert.ok(d / a.length < 0.5, `${sc}: ${d / a.length}`);
    assert.ok(e / a.length > 1, sc);
  }
  assert.equal(shrink(flat(9, 7, 77), 9, 7, 4, 3)[0], 77);
});
