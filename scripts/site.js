#!/usr/bin/env node
// Builds the showcase site/index.html from site/pieces/<work>-<number>-<look>-embed.html.
// Until you add your own pieces, it makes four demo scenes.

import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyPreset, DEFAULTS, normalize, PRESETS } from '../src/settings.js';
import { LOOKS } from '../src/looks.js';
import { frameGeometry } from '../src/frame.js';
import { ditherFrame } from '../src/dither.js';
import { HtmlWriter } from '../src/encode.js';
import { DEMO_DURATION, DEMO_SCENES, demoFrame } from '../src/demo.js';

const path = (p) => fileURLToPath(new URL('../site/' + p, import.meta.url));
const NAME = /^(.+)-(\d+)-([a-z0-9]+)-embed\.html$/;
const list = () => readdirSync(path('pieces')).filter((f) => NAME.test(f)).sort();

async function demo() {
  const fps = 12, count = DEMO_DURATION * fps;
  const kinds = [['led', { lens: 'ascii' }], ['neonascii', { lens: 'square' }], ['bayer', { width: 240, lens: 'diamond' }]];
  for (const scene of DEMO_SCENES) for (const [id, extra] of kinds) {
    const s = normalize({ ...applyPreset(DEFAULTS, id), ...extra, embedFit: 'cover' });
    const g = frameGeometry(16, 9, s);
    const w = new HtmlWriter({ settings: s, cols: g.cols, rows: g.rows, fps, count, title: scene, snippet: true, click: false });
    for (let i = 0; i < count; i++) await w.add(ditherFrame(demoFrame(g.cols, g.rows, i / fps, scene), g.cols, g.rows, s));
    const file = `${scene}-1-${id}-embed.html`, html = await w.finish();
    writeFileSync(path('pieces/' + file), html);
    console.log(`${file}  ${(html.length / 1e6).toFixed(2)} MB`);
  }
}

mkdirSync(path('pieces'), { recursive: true });
if (process.argv.includes('--demo') || !list().length) await demo();
const pieces = list().map((file) => {
  const [, work, n, look] = NAME.exec(file);
  return { file, work, n: +n, look, name: PRESETS.find((p) => p.id === look)?.name ?? LOOKS.find((l) => l[0] === look)?.[1] ?? look };
});
const json = JSON.stringify(pieces).replace(/</g, '\\u003c');
writeFileSync(path('index.html'), readFileSync(path('template.html'), 'utf8').replace('/*PIECES*/[]', () => json));
console.log(`site/index.html: ${new Set(pieces.map((p) => `${p.work}-${p.n}`)).size} works, ${pieces.length} files`);
