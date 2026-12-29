import { applyPreset, DEFAULTS, normalize, PRESETS, settingsDiff } from './settings.js';
import { frameGeometry } from './frame.js';
import { addClip, baseName, clipFileName, formatTime, ms, parseTime, setEdge } from './clips.js';
import { toneFrame } from './dither.js';
import { pickPalette, rgbToHex } from './color.js';
import { Preview } from './preview.js';
import { demoFrame, DEMO_DURATION } from './demo.js';
import { BASIC_ROWS, buildRows, COLOR_ROWS, el, fillRange, HTML_ROWS, MORE_ROWS, segmented } from './controls.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), stage = $('stage'), canvas = $('canvas'), raw = $('raw');
const codecs = () => import('./export.js');

let s = normalize({ ...DEFAULTS, algorithm: 'atkinson', width: 320 });
let preset = null, format = 'mp4', snippet = false, showSource = false, job = null, lastSnippet = '';
// Source: demo, image or video. draw(ctx, sx, sy, sw, sh, dx, dy, dw, dh).
let src = { kind: 'demo', width: 960, height: 600, duration: DEMO_DURATION, fps: 30 };
let sel = { start: 0, end: DEMO_DURATION }, clips = [], looping = null;
let demoTime = 0, demoPlaying = !matchMedia('(prefers-reduced-motion: reduce)').matches;

/* Theme */
const themeButton = () => ($('theme').textContent = document.documentElement.dataset.theme === 'dark' ? 'Light' : 'Dark');
$('theme').onclick = () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('rastr-theme', next); } catch { /* without storage the theme is simply not remembered */ }
  themeButton();
};
themeButton();

/* Messages */
let toastTimer;
function toast(text, long) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').hidden = true), long ? 9000 : 3500);
}
const message = (e) => e?.message || String(e);

/* Time */
const now = () => (src.kind === 'video' ? video.currentTime : src.kind === 'demo' ? demoTime : 0);
const playing = () => (src.kind === 'video' ? !video.paused : src.kind === 'demo' && demoPlaying);
function seekTo(t) {
  t = Math.max(0, Math.min(src.duration - 0.001, t));
  if (src.kind === 'video') video.currentTime = t; else demoTime = t;
  invalidate();
}
async function togglePlay(on = !playing()) {
  if (src.kind === 'video') { if (on) await video.play().catch(() => {}); else video.pause(); }
  else demoPlaying = on;
  syncTransport();
}

/* Frame */
const sampler = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
const thumbSampler = document.createElement('canvas').getContext('2d', { willReadFrequently: true });

function grab(ctx, g, t) {
  if (src.kind === 'demo') {
    // The scene is computed right on the target grid; no cropping needed, a formula has no edges.
    return demoFrame(g.cols, g.rows, t, 'lights');
  }
  const c = ctx.canvas;
  if (c.width !== g.cols || c.height !== g.rows) { c.width = g.cols; c.height = g.rows; }
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, g.cols, g.rows);
  ctx.drawImage(src.kind === 'video' ? video : src.bitmap, g.src.x, g.src.y, g.src.w, g.src.h, g.dst.x, g.dst.y, g.dst.w, g.dst.h);
  return ctx.getImageData(0, 0, g.cols, g.rows).data;
}

const geometry = (set = s) => frameGeometry(src.width, src.height, set);

/** The preview uses the export cell size until the frame gets much bigger than its space on screen. */
function previewCell(g) {
  const k = Math.min(stage.clientWidth / g.cols, stage.clientHeight / g.rows) * devicePixelRatio;
  return Math.max(1, Math.min(s.cell, Math.max(Math.ceil(k * 2), s.look === 'square' ? 1 : 6)));
}

let thumbAt = 0;
function makeFrame() {
  // The video may have started reloading while this frame waited its turn: do not draw black.
  if (src.kind === 'video' && video.readyState < 2) { dirty = true; return null; }
  const g = geometry(), t = now(), rgba = grab(sampler, g, t), msg = { rgba, cols: g.cols, rows: g.rows, time: t, settings: { ...s, cell: previewCell(g) } };
  const at = performance.now();
  if (at - thumbAt > 160 || !playing()) {
    thumbAt = at;
    const tg = geometry({ ...s, width: 96 });
    msg.thumb = { rgba: grab(thumbSampler, tg, t), cols: tg.cols, rows: tg.rows };
  }
  return msg;
}

let dirty = true;
const invalidate = () => { dirty = true; };
let previewError = '';
const strip = PRESETS.map((p) => {
  const c = el('canvas');
  const b = el('button', { type: 'button', className: 'preset', onclick: () => choosePreset(p.id) }, c, el('span', { textContent: p.name }));
  b.dataset.id = p.id;
  $('strip').append(b);
  return c;
});
const preview = new Preview(canvas, strip, (r) => {
  if (r.error && r.error !== previewError) toast(`The preview could not be drawn: ${r.error}`, true);
  previewError = r.error || '';
});

function layout() {
  const g = geometry(), k = Math.min(stage.clientWidth / g.cols, stage.clientHeight / g.rows);
  const w = Math.floor(g.cols * k), h = Math.floor(g.rows * k);
  for (const c of [canvas, raw]) { c.style.width = `${w}px`; c.style.height = `${h}px`; }
  canvas.style.imageRendering = s.look === 'square' ? 'pixelated' : 'auto';
}
new ResizeObserver(() => { layout(); invalidate(); }).observe(stage);

function drawRaw() {
  const g = geometry(), w = Math.round(parseFloat(canvas.style.width) * devicePixelRatio), h = Math.round(parseFloat(canvas.style.height) * devicePixelRatio);
  if (!w || !h) return;
  if (raw.width !== w || raw.height !== h) { raw.width = w; raw.height = h; }
  const x = raw.getContext('2d'), kx = w / g.cols, ky = h / g.rows;
  x.fillStyle = '#000';
  x.fillRect(0, 0, w, h);
  if (src.kind === 'demo') x.putImageData(new ImageData(demoFrame(w, h, now(), 'lights'), w, h), 0, 0);
  else x.drawImage(src.kind === 'video' ? video : src.bitmap, g.src.x, g.src.y, g.src.w, g.src.h, g.dst.x * kx, g.dst.y * ky, g.dst.w * kx, g.dst.h * ky);
}

let last = 0, shownTime = -1;
function tick(at) {
  requestAnimationFrame(tick);
  const dt = Math.min(0.1, (at - last) / 1000);
  last = at;
  if (src.kind === 'demo' && demoPlaying) demoTime = (demoTime + dt) % DEMO_DURATION;
  if (looping && playing() && (now() >= looping.end || now() < looping.start - 0.15)) seekTo(looping.start);
  const t = now();
  if (t !== shownTime) {
    // With a set frame rate the preview updates only as often as the file will.
    const step = src.kind === 'video' && s.fps ? Math.floor(t * s.fps) !== Math.floor(shownTime * s.fps) : true;
    shownTime = t;
    if (step) dirty = true;
    $('time').value = t;
    fillRange($('time'));
    $('clock').textContent = formatTime(t);
  }
  if (dirty && !(src.kind === 'video' && video.readyState < 2)) {
    dirty = false;
    preview.show(makeFrame);
    if (showSource) drawRaw();
  }
}

/* Settings */
const api = {
  set(patch) {
    s = normalize({ ...s, ...patch });
    if (Object.keys(patch).some((k) => !['aspect', 'fit', 'width', 'fps', 'embedFit', 'lens', 'lensSize'].includes(k))) preset = null;
    sync();
  },
  swatch(i, c) { const p = [...s.palette]; p[i] = c; api.set({ palette: p }); },
  refresh: () => sync(),
  async pick(count) {
    try {
      const set = { ...s, width: 96 };
      let frames;
      if (src.kind === 'video' && src.media) frames = await (await codecs()).sampleFrames(src.media, sel, s);
      else if (src.kind === 'demo') frames = Array.from({ length: 12 }, (_, i) => demoFrame(96, 54, (i / 12) * DEMO_DURATION, 'lights'));
      else frames = [grab(thumbSampler, geometry(set), now())];
      const colors = pickPalette(frames.map((f) => toneFrame(f, s)), count).map(rgbToHex);
      if (colors.length < 2) toast('The source has a single colour, not enough for a palette'); else api.set({ palette: colors });
    } catch (e) { toast(`Could not pick colours: ${message(e)}`, true); }
  },
};
function choosePreset(id) { s = applyPreset(s, id); preset = id; sync(); }

const panels = [['basic', BASIC_ROWS], ['color', COLOR_ROWS], ['advanced', MORE_ROWS]].map(([id, rows]) => buildRows($(id), rows, api));
const htmlKind = el('div', { className: 'seg', role: 'radiogroup', ariaLabel: 'What to save' });
$('htmlopts').append(htmlKind);
const markKind = segmented(htmlKind, [['page', 'Page'], ['snippet', 'Snippet']], (v) => { snippet = v === 'snippet'; sync(); });
const syncHtml = buildRows($('htmlopts'), HTML_ROWS, api);
const markFormat = segmented($('formats'), [['mp4', 'MP4'], ['mov', 'MOV'], ['gif', 'GIF'], ['png', 'PNG'], ['html', 'HTML']], (v) => { format = v; sync(); });
const isVideoFormat = (f) => f === 'mp4' || f === 'mov';

function sync() {
  if (src.kind === 'image' && isVideoFormat(format)) format = 'png';
  const ctx = { kind: src.kind, fps: src.fps };
  for (const f of panels) f(s, ctx);
  syncHtml(s, ctx);
  markFormat(format, (f) => !(src.kind === 'image' && isVideoFormat(f)));
  markKind(snippet ? 'snippet' : 'page');
  $('htmlopts').hidden = format !== 'html';
  for (const b of $('strip').children) b.setAttribute('aria-pressed', b.dataset.id === preset);
  syncExport();
  layout();
  invalidate();
}

function syncExport() {
  const g = geometry(), real = src.kind === 'image' || !!src.media, n = format === 'png' ? 0 : clips.length;
  const hint = $('exphint');
  hint.className = 'hint';
  if (src.kind === 'demo') hint.textContent = '';
  else if (!real) { hint.textContent = src.problem || 'Reading the file…'; if (src.problem) hint.className = 'hint bad'; }
  else if (format === 'png') hint.textContent = src.kind === 'video' ? `Frame at ${formatTime(now())}, ${g.width} × ${g.height}.` : `${g.width} × ${g.height}, lossless.`;
  else if (isVideoFormat(format)) hint.textContent = s.cell < 3 ? 'Use a scale of 3× or more: compression blurs smaller dots.' : `${g.width} × ${g.height}, H.264${src.media?.hasAudio ? ' with sound' : ''}.`;
  else if (src.kind === 'image') hint.textContent = `${g.width} × ${g.height}.`;
  else hint.textContent = `${g.width} × ${g.height}, length ${formatTime(n ? clips.reduce((a, c) => a + c.end - c.start, 0) : sel.end - sel.start)}.`;
  $('export').disabled = !job && !real;
  $('export').textContent = job ? 'Stop' : n > 1 ? `Export ${n} clips` : 'Export';
  $('copycmd').disabled = src.kind === 'demo';
}

/* Transport and clips */
const ICON = { play: '<svg viewBox="0 0 12 12"><path d="M2 0l9 6-9 6z"/></svg>', pause: '<svg viewBox="0 0 12 12"><path d="M1 0h3.5v12H1zM7.5 0H11v12H7.5z"/></svg>' };
function syncTransport() {
  $('transport').hidden = src.kind === 'demo';
  $('player').hidden = src.kind !== 'video';
  $('drop').hidden = src.kind !== 'demo';
  $('reopen').hidden = src.kind === 'demo';
  $('play').innerHTML = playing() ? ICON.pause : ICON.play;
  $('play').setAttribute('aria-label', playing() ? 'Pause' : 'Play');
  $('time').max = src.duration;
  fillRange($('time'));
  $('mute').hidden = !(src.kind === 'video' && src.media?.hasAudio);
  $('mute').setAttribute('aria-pressed', !video.muted);
  const isVideo = src.kind === 'video', pos = (t) => `${(t / src.duration) * 100}%`;
  $('clips').hidden = !isVideo;
  const whole = sel.start === 0 && sel.end >= ms(src.duration);
  $('selbar').hidden = !isVideo || whole;
  $('selbar').style.left = pos(sel.start);
  $('selbar').style.width = pos(sel.end - sel.start);
  $('marks').replaceChildren(...clips.map((c) => { const m = el('div', { className: 'mark-clip' }); m.style.left = pos(c.start); m.style.width = pos(c.end - c.start); return m; }));
  if (document.activeElement !== $('inat')) $('inat').value = formatTime(sel.start);
  if (document.activeElement !== $('outat')) $('outat').value = formatTime(sel.end);
  $('inat').classList.remove('bad'); $('outat').classList.remove('bad');
  $('cliplist').replaceChildren(...clips.map((c) => el('li', { className: c === looping ? 'on' : '' },
    el('button', { type: 'button', className: 'go', title: 'Play on a loop', textContent: `${formatTime(c.start)} – ${formatTime(c.end)}`, onclick: () => { looping = c; seekTo(c.start); togglePlay(true); } }),
    el('button', { type: 'button', className: 'link', textContent: 'Remove', ariaLabel: `Remove clip ${formatTime(c.start)}`, onclick: () => { clips = clips.filter((x) => x !== c); if (looping === c) looping = null; syncTransport(); } }))));
  syncExport();
}
const edge = (which, t) => { sel = setEdge(sel, which, t, src.duration); syncTransport(); };
function keepClip() {
  const next = addClip(clips, sel);
  if (next === clips) return toast('That clip is already in the list');
  clips = next;
  sel = { start: 0, end: ms(src.duration) };
  syncTransport();
}
for (const [id, which] of [['inat', 'in'], ['outat', 'out']]) {
  const i = $(id);
  i.addEventListener('change', () => { try { edge(which, parseTime(i.value)); i.value = formatTime(which === 'in' ? sel.start : sel.end); } catch { i.classList.add('bad'); } });
  i.addEventListener('keydown', (e) => { if (e.key === 'Enter') i.blur(); });
}
$('setin').onclick = () => edge('in', now());
$('setout').onclick = () => edge('out', now());
$('addclip').onclick = keepClip;
$('play').onclick = () => togglePlay();
$('time').addEventListener('input', (e) => { if (looping) { looping = null; syncTransport(); } seekTo(+e.target.value); });
const toggleMute = () => { if (!$('mute').hidden) { video.muted = !video.muted; syncTransport(); } };
$('mute').onclick = toggleMute;
const toggleSource = () => { showSource = !showSource; raw.hidden = !showSource; $('source').setAttribute('aria-pressed', showSource); invalidate(); };
$('source').onclick = toggleSource;
for (const e of ['play', 'pause']) video.addEventListener(e, syncTransport);
for (const e of ['seeked', 'loadeddata']) video.addEventListener(e, () => { invalidate(); syncExport(); });

/* Keys: we check the key code, not the letter, so they work in any keyboard layout */
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
  const t = e.target, typing = t.matches?.('select, textarea, input:not([type=range]):not([type=checkbox])');
  if (typing) return;
  if (e.code === 'Space') { if (t.matches?.('button, summary, input[type=checkbox]')) return; e.preventDefault(); if (src.kind !== 'image') togglePlay(); return; }
  const isVideo = src.kind === 'video';
  const act = { KeyS: toggleSource, KeyM: toggleMute, KeyI: isVideo && $('setin').onclick, KeyO: isVideo && $('setout').onclick, KeyA: isVideo && keepClip }[e.code];
  if (act) { e.preventDefault(); act(); }
});
// Drop focus after a mouse click on a button: otherwise Space would press it again.
addEventListener('click', (e) => { if (e.detail) e.target.closest?.('button')?.blur(); });

/* Loading a file */
let loadId = 0;
async function load(file) {
  if (job) return toast('Wait for the export to finish, or stop it first');
  const id = ++loadId;
  try {
    const looksImage = file.type.startsWith('image/') || /\.(png|jpe?g|webp|avif|bmp|gif)$/i.test(file.name);
    let next;
    if (looksImage) {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('the browser cannot open this image'); });
      next = { kind: 'image', bitmap, width: bitmap.width, height: bitmap.height, duration: 1, fps: 1 };
    } else {
      // Try the file in a separate element first: a broken one must not disturb the video on screen.
      const url = URL.createObjectURL(file), trial = document.createElement('video');
      trial.muted = true;
      trial.preload = 'auto';
      try {
        await new Promise((ok, no) => {
          trial.onloadeddata = ok;
          trial.onerror = () => no(new Error('the browser cannot play this format'));
          trial.src = url;
        });
        if (!trial.videoWidth) throw new Error('the file has no video');
        next = { kind: 'video', url, width: trial.videoWidth, height: trial.videoHeight, duration: trial.duration, fps: 30 };
      } catch (e) {
        URL.revokeObjectURL(url);
        throw e;
      } finally {
        trial.onloadeddata = trial.onerror = null;
        trial.removeAttribute('src');
        trial.load();
      }
    }
    if (id !== loadId) { if (next.url) URL.revokeObjectURL(next.url); next.bitmap?.close(); return; }
    if (next.url) video.src = next.url;
    if (src.url && src.url !== next.url) URL.revokeObjectURL(src.url);
    src.bitmap?.close();
    if (looksImage && video.src) { video.pause(); video.removeAttribute('src'); video.load(); }
    src = { ...next, name: file.name };
    clips = []; looping = null; sel = { start: 0, end: ms(src.duration) }; shownTime = -1;
    s = normalize({ ...s, fps: 0 });
    if (src.kind === 'image' && isVideoFormat(format)) format = 'png';
    $('after').hidden = $('toast').hidden = true;
    info(); sync(); syncTransport();
    if (src.kind !== 'video') return;
    togglePlay(true);
    const mine = src;
    try {
      const media = await (await codecs()).probe(file);
      if (mine !== src) return;
      Object.assign(src, { media, fps: media.fps });
    } catch (e) { mine.problem = `Export unavailable: ${message(e)}`; }
    if (mine === src) { info(); sync(); syncTransport(); }
  } catch (e) {
    if (id !== loadId) return;
    toast(`Could not open ${file.name}: ${message(e)}`, true);
  }
}
function info() {
  const parts = [src.name, `${src.width} × ${src.height}`];
  if (src.kind === 'video') parts.push(formatTime(src.duration), ...(src.media ? [`${Math.round(src.fps * 100) / 100} fps`] : []));
  $('fileinfo').textContent = src.name;
  $('fileinfo').title = parts.join(', ');
}
$('file').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) load(f); };
let dragDepth = 0;
const dropDone = () => { $('drop').hidden = src.kind !== 'demo'; $('drop').classList.remove('over'); };
const hasFile = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', (e) => { if (hasFile(e)) { dragDepth++; $('drop').hidden = false; $('drop').classList.add('over'); } });
addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dropDone(); });
addEventListener('dragover', (e) => { if (hasFile(e)) e.preventDefault(); });
addEventListener('drop', (e) => { if (!hasFile(e)) return; e.preventDefault(); dragDepth = 0; dropDone(); if (e.dataTransfer.files[0]) load(e.dataTransfer.files[0]); });
addEventListener('paste', (e) => { const f = e.clipboardData?.files[0]; if (f) load(f); });

/* Export */
const bytes = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(1)} MB`);
function save(blob, name) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
const tag = () => preset || s.look;

async function runExport() {
  if (job) return job.abort();
  job = new AbortController();
  const { signal } = job, bar = $('progress'), base = baseName(src.name), set = { ...s };
  const files = [];
  bar.value = 0; bar.hidden = false; $('after').hidden = true; lastSnippet = '';
  syncExport();
  let error = null, mute = false;
  try {
    const x = await codecs(), common = { settings: set, format, title: base, snippet: format === 'html' && snippet };
    const out = (blob, opts) => { files.push(blob); save(blob, clipFileName(base, tag() + (common.snippet ? '-embed' : ''), format, opts)); };
    if (src.kind === 'image' || format === 'png') {
      const g = geometry(set);
      // The small frame is already on the grid, so it must not be cropped again.
      out(await x.exportStill({ ...common, rgba: grab(sampler, g, now()), width: src.width, height: src.height, time: now() }));
    } else {
      const list = clips.length ? clips : [sel];
      for (const [i, clip] of list.entries()) {
        const blob = await x.exportClip({ ...common, media: src.media, clip, signal, onProgress: (p) => (bar.value = (i + p) / list.length) });
        mute ||= blob.lostAudio;
        out(blob, { clip, i, listed: clips.length > 0 });
      }
    }
    if (common.snippet) lastSnippet = await files.at(-1).text();
  } catch (e) { error = e; }
  job = null;
  bar.hidden = true;
  if (files.length) {
    const size = bytes(files.reduce((a, b) => a + b.size, 0));
    $('result').textContent = `${files.length > 1 ? `Saved ${files.length} files, ` : 'Saved, '}${size}${mute ? '. The sound could not be kept' : ''}`;
    $('after').hidden = false;
    $('copysnip').hidden = !lastSnippet;
  }
  if (error) toast(error.name === 'AbortError' ? 'Export stopped' : `Export failed: ${message(error)}`, true);
  syncExport();
  return { files, error };
}
$('export').onclick = runExport;

const quote = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
function command() {
  const list = src.kind === 'image' ? [] : clips.length ? clips : sel.start > 0 || sel.end < ms(src.duration) ? [sel] : [];
  const parts = ['npm run cut --', quote(src.name)];
  if (format === 'png' && src.kind === 'video') parts.push('--at', formatTime(now()));
  else for (const c of list) parts.push('--clip', `${formatTime(c.start)}-${formatTime(c.end)}`);
  parts.push('--format', format);
  if (format === 'html' && snippet) parts.push('--embed', 'snippet');
  parts.push('--tag', tag(), '--settings', quote(JSON.stringify(settingsDiff(s))));
  return parts.join(' ');
}
async function copy(text, ok) {
  try { await navigator.clipboard.writeText(text); toast(ok); } catch { toast('The browser blocked access to the clipboard', true); }
}
$('copycmd').onclick = () => copy(command(), 'Command copied. Run it in the project folder');
$('copysnip').onclick = () => copy(lastSnippet, 'Snippet copied');

sync();
syncTransport();
requestAnimationFrame(tick);

if (new URLSearchParams(location.search).has('test'))
  window.__rastr = { load, api, choosePreset, runExport, command, seekTo, edge, keepClip, setFormat: (f, snip = false) => { format = f; snippet = snip; sync(); }, get s() { return s; }, get src() { return src; }, get clips() { return clips; } };
