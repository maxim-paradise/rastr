#!/usr/bin/env node
// Command-line export with the same looks as the app. ffmpeg decodes and encodes.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, statSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import gifenc from 'gifenc';
import { applyPreset, DEFAULTS, normalize, PRESETS } from '../src/settings.js';
import { frameGeometry } from '../src/frame.js';
import { baseName, clipFileName, parseClip, parseTime } from '../src/clips.js';
import { ditherFrame } from '../src/dither.js';
import { Renderer } from '../src/render.js';
import { GifWriter, HtmlWriter } from '../src/encode.js';

const HELP = `Usage: npm run cut -- <file> [options]

What to cut
  -c, --clip A-B          a range, repeatable: 0:01.250-0:02.500 or name=12-14.5
      --at T              frame time for PNG (default: start of the clip)
Look
  -p, --preset ID         ${PRESETS.map((p) => p.id).join(', ')}
      --set key=value     any setting, repeatable: --set glow=0.8
      --settings JSON     settings from "Copy as command"
      --scale N           cell size in pixels
      --width N           dots on the long side
      --aspect W:H        frame aspect ratio
      --fps N             frame rate
File
  -f, --format F          mp4 (default), mov, gif, html, png; png for images
  -o, --out PATH          file or folder
      --tag TEXT          name suffix instead of the look
      --crf N             H.264 quality, default 14; lower is better
      --force             overwrite existing files
HTML
      --embed snippet     a snippet to paste instead of a page
      --lens LOOK         a second look in a circle under the pointer: ascii, led, halftone, diamond, scan, square
      --lens-size N       circle radius as a fraction of the shorter side (0.22)
Grid of several looks (mp4, mov, png)
      --tile LIST         a preset and/or settings, comma-separated, repeatable: led,width=160
      --tile-size WxH     tile size, default 960x540
      --columns N         tiles per row
  --presets, --help`;

const IMAGE = /\.(png|jpe?g|webp|avif|bmp|tiff?|heic)$/i;
class UserError extends Error {}
const fail = (m) => { throw new UserError(m); };
const number = (name, v) => { const n = Number(v); if (!(n > 0)) fail(`--${name}: needs a number above zero, not "${v}"`); return n; };

function need(tool) {
  if (spawnSync(tool, ['-version']).error) fail(`${tool} not found. Install it: brew install ffmpeg`);
}

function probe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
    'stream=width,height,avg_frame_rate,r_frame_rate,duration,sample_aspect_ratio:stream_side_data=rotation:format=duration', '-of', 'json', file], { encoding: 'utf8' });
  const v = r.status === 0 && JSON.parse(r.stdout).streams?.[0];
  if (!v) fail(`Could not read ${file}: ${(r.stderr || 'no video track').trim()}`);
  const ratio = (t) => { const [a, b] = String(t || '').split(/[:/]/).map(Number); return a > 0 && b > 0 ? a / b : 0; };
  const turn = Math.abs(v.side_data_list?.find((d) => 'rotation' in d)?.rotation || 0) % 180 === 90;
  const w = Math.round(v.width * (ratio(v.sample_aspect_ratio) || 1)), h = v.height;
  const audio = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=index', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  const image = IMAGE.test(file);
  return {
    width: turn ? h : w, height: turn ? w : h, image, hasAudio: !image && !!audio.stdout.trim(),
    fps: ratio(v.avg_frame_rate) || ratio(v.r_frame_rate) || 30,
    duration: image ? 0 : Number(v.duration) || Number(JSON.parse(r.stdout).format?.duration) || 0,
  };
}

/** cols×rows RGBA frames. ffmpeg applies rotation metadata itself. */
async function* decode(file, g, { start, fps, count, image, srcW, srcH }) {
  const n = (v) => v.toFixed(3), { src, dst } = g;
  const filters = [
    `scale=${srcW}:${srcH}`, 'setsar=1',
    ...(src.w < srcW - 0.5 || src.h < srcH - 0.5 ? [`crop=${n(src.w)}:${n(src.h)}:${n(src.x)}:${n(src.y)}`] : []),
    `scale=${dst.w}:${dst.h}:flags=area`, `pad=${g.cols}:${g.rows}:${dst.x}:${dst.y}:black`,
  ];
  if (!image) filters.unshift(`fps=${fps}:start_time=0`);
  const args = ['-v', 'error', '-nostdin', ...(image ? [] : ['-ss', String(start)]), '-i', file, '-an', '-sn', '-vf', filters.join(','),
    '-frames:v', String(count), '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'];
  const p = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => (err += d));
  const done = new Promise((ok) => p.on('close', ok));
  const size = g.cols * g.rows * 4;
  let frame = Buffer.alloc(size), at = 0, got = 0;
  try {
    for await (const chunk of p.stdout)
      for (let o = 0; o < chunk.length; ) {
        const k = Math.min(size - at, chunk.length - o);
        chunk.copy(frame, at, o, o + k);
        at += k; o += k;
        if (at === size) { yield frame; got++; frame = Buffer.alloc(size); at = 0; }
      }
    await done;
  } finally { p.kill(); }
  if (!got) fail(`ffmpeg returned no frames${err ? `: ${err.trim()}` : ''}`);
}

/** Repeat the last frame if the source ends a little early: the length must match what we declared. */
async function* exactly(frames, count) {
  let last, n = 0;
  for await (const f of frames) { if (n++ >= count) return; yield (last = f); }
  for (; n < count; n++) yield last;
}

function movieSink(out, w, h, { fps, crf, format, audio, start, length }) {
  const args = ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(fps), '-i', '-'];
  if (audio) args.push('-ss', String(start), '-t', String(length), '-i', audio, '-map', '0:v', '-map', '1:a:0', '-c:a', 'aac', '-b:a', '192k');
  args.push('-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-crf', String(crf), '-preset', 'medium',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-movflags', '+faststart', '-t', String(length), '-f', format, out);
  return pipeSink(args, out);
}
const pngSink = (out, w, h) =>
  pipeSink(['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', '-', '-frames:v', '1', '-pix_fmt', 'rgb24', '-c:v', 'png', '-f', 'image2', '-update', '1', out], out);

function pipeSink(args, out) {
  const p = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  p.stderr.on('data', (d) => (err += d));
  p.stdin.on('error', () => {}); // the reason arrives in stderr and the exit code
  const closed = new Promise((ok) => p.on('close', ok));
  return {
    async write(data) {
      // The renderer reuses its buffer, so pass a copy.
      if (!p.stdin.write(Buffer.from(data)) && p.exitCode === null) await Promise.race([new Promise((ok) => p.stdin.once('drain', ok)), closed]);
    },
    async finish() { p.stdin.end(); if ((await closed) !== 0) fail(`ffmpeg could not write ${out}: ${err.trim()}`); },
    async abort() { p.kill(); await closed; rmSync(out, { force: true }); },
  };
}

const parseSet = (pairs) => Object.fromEntries(pairs.map((t) => {
  const i = t.indexOf('=');
  if (i < 1) fail(`A setting is written as key=value: ${t}`);
  return [t.slice(0, i), t.slice(i + 1)];
}));

function parseTile(text, base) {
  const parts = text.split(',').map((t) => t.trim()).filter(Boolean);
  let s = base, name = '';
  if (parts[0] && !parts[0].includes('=')) { name = parts.shift(); s = applyPreset(s, name); }
  if (parts.some((p) => !p.includes('='))) fail(`Tile: preset first, then key=value settings: ${text}`);
  return { name, s: normalize({ ...s, ...parseSet(parts) }) };
}

/** The smallest whole cell size at which a tile covers W×H; the excess is cropped around the centre. */
export function tileGeometry(info, s, W, H) {
  const g = frameGeometry(info.width, info.height, { ...s, aspect: `${W}:${H}`, fit: 'crop' });
  return { ...g, cell: Math.max(1, Math.ceil(Math.max(W / g.cols, H / g.rows) - 1e-9)) };
}

function progress(label) {
  if (!process.stderr.isTTY) return { step() {}, end() {} };
  let last = -1;
  return {
    step(p) { const v = Math.floor(p * 100); if (v !== last) { last = v; process.stderr.write(`\r${label}: ${v}%`); } },
    end() { process.stderr.write('\r\x1b[K'); },
  };
}

async function main() {
  const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
    clip: { type: 'string', short: 'c', multiple: true, default: [] }, preset: { type: 'string', short: 'p' },
    set: { type: 'string', multiple: true, default: [] }, settings: { type: 'string' }, scale: { type: 'string' }, width: { type: 'string' },
    aspect: { type: 'string' }, fps: { type: 'string' }, format: { type: 'string', short: 'f' }, out: { type: 'string', short: 'o' },
    tag: { type: 'string' }, crf: { type: 'string', default: '14' }, force: { type: 'boolean' }, at: { type: 'string' },
    embed: { type: 'string' }, lens: { type: 'string' }, 'lens-size': { type: 'string' },
    tile: { type: 'string', multiple: true, default: [] }, 'tile-size': { type: 'string', default: '960x540' }, columns: { type: 'string' },
    presets: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } });
  if (o.presets) return PRESETS.forEach((p) => console.log(`${p.id.padEnd(12)}${p.name}`));
  if (o.help || !positionals.length) return console.log(HELP);
  if (positionals.length > 1) fail(`Expected one file, got: ${positionals.join(', ')}. Quote paths that contain spaces`);
  const file = resolve(process.env.INIT_CWD || '.', positionals[0]);
  if (!existsSync(file)) fail(`No such file: ${file}`);
  need('ffmpeg'); need('ffprobe');

  let s = normalize({});
  if (o.settings) { let j; try { j = JSON.parse(o.settings); } catch { fail('--settings: not valid JSON'); } s = normalize(j); }
  if (o.preset) s = applyPreset(s, o.preset);
  const patch = parseSet(o.set);
  for (const [flag, key] of [['scale', 'cell'], ['width', 'width'], ['aspect', 'aspect'], ['fps', 'fps'], ['lens', 'lens'], ['lens-size', 'lensSize']])
    if (o[flag] !== undefined) patch[key] = o[flag];
  s = normalize({ ...s, ...patch });

  const info = probe(file);
  const format = o.format || (info.image ? 'png' : 'mp4');
  if (!['mp4', 'mov', 'gif', 'html', 'png'].includes(format)) fail(`Format must be mp4, mov, gif, html or png, not "${format}"`);
  const movie = format === 'mp4' || format === 'mov';
  if (info.image && movie) fail('An image can become png, gif or html');
  if (o.embed && o.embed !== 'snippet') fail('--embed only accepts snippet');
  const crf = Number(o.crf);
  if (!(crf >= 0 && crf <= 51)) fail('--crf: a number from 0 to 51');

  const [tw, th] = (/^(\d+)x(\d+)$/.exec(o['tile-size']) || fail('--tile-size looks like 1920x1080')).slice(1).map(Number);
  const tiles = o.tile.map((t) => parseTile(t, s));
  if (tiles.length && !movie && format !== 'png') fail('A grid can only be saved as mp4, mov or png');
  if (tiles.length && (tw % 2 || th % 2 || !tw || !th)) fail('--tile-size: both sides must be even');

  const listed = o.clip.length > 0;
  const clips = info.image ? [{ start: 0, end: 1 }] : listed ? o.clip.map(parseClip) : [{ start: 0, end: info.duration }];
  if (!info.image) for (const c of clips) {
    if (c.start >= info.duration) fail(`The clip starts at ${c.start} s, but the video lasts ${info.duration.toFixed(3)} s`);
    c.end = Math.min(c.end, info.duration);
  }
  const base = baseName(file), snippet = o.embed === 'snippet';
  const tag = (o.tag ?? (tiles.length ? 'grid' : o.preset || s.look)) + (snippet ? '-embed' : '');
  const where = o.out && resolve(process.env.INIT_CWD || '.', o.out);
  const isDir = where && (o.out.endsWith('/') || (existsSync(where) && statSync(where).isDirectory()));
  if (where && !isDir && clips.length > 1) fail('Several clips: give -o a folder (ending in /)');
  const jobs = clips.map((clip, i) => ({ clip, out: where && !isDir ? where : join(isDir ? where : dirname(file), clipFileName(base, tag, format, { clip, i, listed })) }));
  const names = new Set();
  for (const { out } of jobs) {
    if (out === file) fail('The result would overwrite the source. Choose another name with -o or --tag');
    if (names.has(out)) fail(`Two clips would get the same name: ${out}`);
    names.add(out);
    // Check everything up front so we do not fail halfway.
    if (existsSync(out) && !o.force) fail(`File already exists: ${out}. Add --force to overwrite`);
  }

  for (const { clip, out } of jobs) {
    mkdirSync(dirname(out), { recursive: true });
    const fps = Math.min(s.fps || info.fps, format === 'gif' ? 50 : 120);
    const start = format === 'png' && o.at ? parseTime(o.at) : clip.start;
    if (format === 'png' && !info.image && start >= info.duration) fail(`--at ${o.at} is past the end of the video`);
    const count = format === 'png' || info.image ? 1 : Math.max(1, Math.floor((clip.end - clip.start) * fps + 1e-6));
    const src = { start, fps, count, image: info.image, srcW: info.width, srcH: info.height };
    const sound = { fps, crf, format, audio: info.hasAudio ? file : null, start, length: count / fps };
    const bar = progress(out.split('/').pop());
    if (tiles.length) await grid({ file, info, tiles, tw, th, src, sound, movie, out, count, columns: o.columns && number('columns', o.columns), bar });
    else await single({ file, info, s, src, sound, format, movie, out, count, title: base, snippet, bar });
    bar.end();
    console.log(`${out}  ${(statSync(out).size / 1e6).toFixed(2)} MB`);
  }
}

async function single({ file, info, s, src, sound, format, movie, out, count, title, snippet, bar }) {
  const g = frameGeometry(info.width, info.height, s), r = new Renderer();
  const sink = movie ? movieSink(out, g.width, g.height, sound) : format === 'png' ? pngSink(out, g.width, g.height) : null;
  const writer = format === 'gif' ? new GifWriter(gifenc, src.fps)
    : format === 'html' ? new HtmlWriter({ settings: s, cols: g.cols, rows: g.rows, fps: info.image ? 1 : src.fps, count, start: src.start, title, snippet }) : null;
  if (info.image && writer) writer.single = true;
  try {
    let i = 0;
    for await (const rgba of exactly(decode(file, g, src), count)) {
      const f = format === 'html' ? ditherFrame(rgba, g.cols, g.rows, s) : r.render(rgba, g.cols, g.rows, s, src.start + i / src.fps);
      if (sink) await sink.write(f.data); else await writer.add(f);
      bar.step(++i / count);
    }
    if (sink) await sink.finish(); else writeFileSync(out, await writer.finish());
  } catch (e) { await sink?.abort(); throw e; }
}

async function grid({ file, info, tiles, tw, th, src, sound, movie, out, count, columns, bar }) {
  const across = Math.min(tiles.length, Math.floor(columns || Math.ceil(Math.sqrt(tiles.length))));
  const W = across * tw, H = Math.ceil(tiles.length / across) * th, full = new Uint8Array(W * H * 4);
  for (let i = 3; i < full.length; i += 4) full[i] = 255;
  const parts = tiles.map(({ s }, i) => {
    const g = tileGeometry(info, s, tw, th);
    return { g, s: { ...s, cell: g.cell }, r: new Renderer(), it: exactly(decode(file, g, src), count), x: (i % across) * tw, y: Math.floor(i / across) * th };
  });
  const sink = movie ? movieSink(out, W, H, sound) : pngSink(out, W, H);
  try {
    for (let i = 0; i < count; i++) {
      await Promise.all(parts.map(async (p) => {
        const { value } = await p.it.next();
        const f = p.r.render(value, p.g.cols, p.g.rows, p.s, src.start + i / src.fps);
        const ox = (f.width - tw) >> 1, oy = (f.height - th) >> 1;
        for (let y = 0; y < th; y++) {
          const from = ((y + oy) * f.width + ox) * 4;
          full.set(f.data.subarray(from, from + tw * 4), ((p.y + y) * W + p.x) * 4);
        }
      }));
      await sink.write(full);
      bar.step((i + 1) / count);
    }
    await sink.finish();
  } catch (e) { await sink.abort(); throw e; } finally { for (const p of parts) await p.it.return?.(); }
}

if (import.meta.main) main().catch((e) => {
  // Show parsing and settings errors as one line, without a stack.
  console.error(process.env.DEBUG ? e : e.message);
  process.exitCode = 1;
});
