// The settings panel is built from a description: each row knows its field and when to show.

import { ALGORITHMS, isDiffusion, sizeIsTone } from './dither.js';
import { LOOKS, minCell } from './looks.js';
import { ASPECTS } from './frame.js';
import { DEFAULTS, PALETTES } from './settings.js';

const pct = { min: 0, max: 1, step: 0.01, scale: 100, unit: '%' };
const mono = (s) => s.colorMode === 'mono', pal = (s) => s.colorMode === 'palette';

const off = (v) => (v ? `${Math.round(v * 100)}%` : 'Off');
const signed = { offset: 1, max: 2, show: (v) => { const n = Math.round((v - 1) * 100); return n > 0 ? `+${n}` : String(n); } };

// The essentials: what gets changed most often.
export const BASIC_ROWS = [
  { key: 'look', label: 'Shape', type: 'select', options: LOOKS },
  { key: 'algorithm', label: 'Dither', type: 'select', options: ALGORITHMS },
  { key: 'width', label: 'Detail', type: 'range', min: 16, max: 1280, step: 2 },
  { key: 'contrast', label: 'Contrast', type: 'range', ...pct, ...signed },
  { key: 'glow', label: 'Glow', type: 'range', ...pct, show: off },
  { key: 'twinkle', label: 'Twinkle', type: 'range', ...pct, show: off },
];

export const COLOR_ROWS = [
  { key: 'colorMode', type: 'seg', label: 'Colour mode', options: [['mono', 'Mono'], ['palette', 'Palette'], ['original', 'Original']] },
  { type: 'inkpaper', when: mono },
  { type: 'palette', when: pal },
  { key: 'saturation', label: 'Saturation', type: 'range', ...pct, ...signed, when: (s) => !mono(s) },
];

export const MORE_ROWS = [
  { key: 'cell', label: 'Export scale', type: 'range', min: (s) => minCell(s.look), max: 32, step: 1, show: (v) => `${v}×` },
  { key: 'glowSize', label: 'Glow size', type: 'range', min: 0.5, max: 8, step: 0.1, show: (v) => `${v.toFixed(1)} cells` },
  { key: 'levels', label: 'Levels', type: 'range', min: 2, max: 8, step: 1, show: (v) => (v === 2 ? '1-bit' : String(v)), when: (s) => mono(s) && !sizeIsTone(s.look) },
  { key: 'channelLevels', label: 'Levels per channel', type: 'range', min: 2, max: 6, step: 1, show: (v) => `${v}, ${v ** 3} colours`, when: (s) => s.colorMode === 'original' },
  { key: 'amount', label: 'Amount', type: 'range', ...pct, when: (s) => s.algorithm !== 'threshold' },
  { key: 'dotGain', label: 'Dot gain', type: 'range', ...pct, show: off, when: (s) => s.look === 'diamond' },
  { key: 'brightness', label: 'Brightness', type: 'range', ...pct, min: -1, show: (v) => { const n = Math.round(v * 100); return n > 0 ? `+${n}` : String(n); } },
  { key: 'gamma', label: 'Gamma', type: 'range', min: 0.2, max: 4, step: 0.05, show: (v) => v.toFixed(2) },
  { key: 'threshold', label: 'Threshold', type: 'range', ...pct },
  { key: 'serpentine', label: 'Serpentine scan', type: 'check', when: (s) => isDiffusion(s.algorithm) },
  { key: 'invert', label: 'Invert', type: 'check' },
  { key: 'background', label: 'Background', type: 'background' },
  { key: 'aspect', label: 'Aspect ratio', type: 'select', options: ASPECTS },
  { key: 'fit', type: 'seg', label: 'Fit', options: [['crop', 'Crop to fill'], ['fit', 'Fit with bars']], when: (s) => s.aspect !== 'original' },
  { key: 'fps', label: 'Frame rate', type: 'fps', when: (s, ctx) => ctx.kind === 'video' },
];

export const HTML_ROWS = [
  { key: 'embedFit', type: 'seg', label: 'Fit in container', options: [['contain', 'Contain'], ['cover', 'Cover']] },
  { key: 'lens', label: 'Lens', type: 'select', options: [['', 'None'], ...LOOKS.map((l) => [l[0], l[1]])] },
  { key: 'lensSize', label: 'Lens size', type: 'range', ...pct, min: 0.05, max: 0.6, when: (s) => !!s.lens },
];

/** The filled part of a slider runs up to the thumb: --p holds the fraction of the way. */
export const fillRange = (r) => r.style.setProperty('--p', (r.value - r.min) / Math.max(1e-6, r.max - r.min));

export const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids);
  return n;
};

/** Toggle buttons with arrow-key control. */
export function segmented(box, options, onpick) {
  const btns = options.map(([v, t]) => el('button', { type: 'button', role: 'radio', textContent: t, onclick: () => onpick(v) }));
  box.append(...btns);
  box.addEventListener('keydown', (e) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d) return;
    e.preventDefault();
    const live = btns.filter((b) => !b.disabled), n = live[(live.indexOf(document.activeElement) + d + live.length) % live.length];
    n.focus(); n.click();
  });
  return (value, enabled = () => true) => btns.forEach((b, i) => {
    const on = options[i][0] === value;
    b.setAttribute('aria-checked', on);
    b.tabIndex = on ? 0 : -1;
    b.disabled = !enabled(options[i][0]);
  });
}

let uid = 0;
/** A settings row: { node, sync(s, ctx) }. */
function buildRow(r, api) {
  const id = `c${++uid}`, set = (v, key = r.key) => api.set({ [key]: v });
  const label = r.label && el('label', { htmlFor: id, textContent: r.label });
  const color = (key, name) => el('input', { type: 'color', ariaLabel: name, oninput: (e) => set(e.target.value, key) });

  if (r.type === 'range') {
    const k = r.scale || 1, zero = r.offset || 0, show = r.show || ((v) => `${Math.round(v * k * 100) / 100}${r.unit || ''}`);
    let value = 0;
    const range = el('input', { type: 'range', id, step: r.step, oninput: () => set(+range.value) });
    // The value can be typed in: on focus we show the bare number, without signs or units.
    const num = el('input', { className: 'val', inputMode: 'decimal', ariaLabel: `${r.label}, value` });
    const plain = () => String(Math.round((value - zero) * k * 100) / 100);
    num.addEventListener('focus', () => { num.value = plain(); num.select(); });
    num.addEventListener('blur', () => {
      const v = parseFloat(num.value.replace(',', '.'));
      if (Number.isFinite(v) && num.value !== plain()) set(v / k + zero);
      num.value = show(value);
    });
    num.addEventListener('keydown', (e) => { if (e.key === 'Enter') num.blur(); if (e.key === 'Escape') { num.value = plain(); num.blur(); } });
    return { node: el('div', { className: 'slide' }, el('div', {}, label, num), range), sync(s) {
      value = s[r.key];
      range.min = typeof r.min === 'function' ? r.min(s) : r.min;
      range.max = r.max;
      range.value = value;
      range.setAttribute('aria-valuetext', show(value));
      fillRange(range);
      if (document.activeElement !== num) num.value = show(value);
    } };
  }
  if (r.type === 'select') {
    const sel = el('select', { id, onchange: () => set(sel.value) }, ...r.options.map(([v, t]) => el('option', { value: v, textContent: t })));
    return { node: el('div', { className: 'pick' }, label, sel), sync: (s) => (sel.value = s[r.key]) };
  }
  if (r.type === 'check') {
    const box = el('input', { type: 'checkbox', id, onchange: () => set(box.checked) });
    return { node: el('div', { className: 'pick' }, label, box), sync: (s) => (box.checked = s[r.key]) };
  }
  if (r.type === 'seg') {
    const box = el('div', { className: 'seg', role: 'radiogroup', ariaLabel: r.label }), mark = segmented(box, r.options, (v) => set(v));
    return { node: box, sync: (s) => mark(s[r.key]) };
  }
  if (r.type === 'background') {
    const auto = el('input', { type: 'checkbox', id, onchange: () => set(auto.checked ? 'auto' : c.value) }), c = color('background', 'Background colour');
    return { node: el('div', { className: 'pick' }, el('span', { textContent: r.label }), el('div', { className: 'checks' }, el('label', {}, auto, 'Auto'), c)), sync(s) {
      auto.checked = s.background === 'auto';
      if (!auto.checked) c.value = s.background;
      c.disabled = auto.checked;
    } };
  }
  if (r.type === 'inkpaper') {
    const ink = color('ink', 'Ink'), paper = color('paper', 'Paper');
    const link = (text, onclick) => el('button', { type: 'button', className: 'link', textContent: text, onclick });
    return { node: el('div', { className: 'inks' }, el('label', {}, 'Ink', ink), el('label', {}, 'Paper', paper),
      link('Swap', () => api.set({ ink: paper.value, paper: ink.value })), link('Reset', () => api.set({ ink: DEFAULTS.ink, paper: DEFAULTS.paper }))),
      sync(s) { ink.value = s.ink; paper.value = s.paper; } };
  }
  if (r.type === 'fps') {
    const sel = el('select', { id, onchange: () => set(+sel.value) });
    return { node: el('div', { className: 'pick' }, label, sel), sync(s, ctx) {
      const list = [...new Set([0, 60, 50, 30, 25, 24, 15, 12, 10, 8, s.fps])];
      sel.replaceChildren(...list.map((f) => el('option', { value: f, textContent: f ? String(f) : `Source (${Math.round(ctx.fps * 100) / 100})` })));
      sel.value = s.fps;
    } };
  }
  // Palette: ready-made sets, colour editing, picking from the source.
  const sel = el('select', { id, onchange: () => { const p = PALETTES.find((x) => x[0] === sel.value); if (p) api.set({ palette: [...p[2]] }); } },
    ...PALETTES.map(([v, t]) => el('option', { value: v, textContent: t })), el('option', { value: 'own', textContent: 'Custom' }));
  const box = el('div', { className: 'swatches' });
  const count = el('input', { className: 'num', value: '6', ariaLabel: 'How many colours to pick' });
  const pick = el('button', { type: 'button', className: 'link', textContent: 'Pick from source', onclick: () => api.pick(Math.max(2, Math.min(16, parseInt(count.value, 10) || 6))) });
  let drawn = '';
  return { node: el('div', {}, el('div', { className: 'pick' }, el('label', { htmlFor: id, textContent: 'Preset' }), sel), box, el('div', { className: 'pickn' }, pick, count)), sync(s) {
    const key = s.palette.join();
    sel.value = PALETTES.find((p) => p[2].join() === key)?.[0] ?? 'own';
    if (key === drawn) return;
    const edit = (f) => { const p = [...s.palette]; f(p); api.set({ palette: p }); };
    // While a colour is being changed in an open picker we do not rebuild the row: that would close it.
    if (box.contains(document.activeElement) && document.activeElement.type === 'color' && box.querySelectorAll('.sw').length === s.palette.length) return;
    drawn = key;
    box.replaceChildren(...s.palette.map((c, i) => el('span', { className: 'sw' },
      el('input', { type: 'color', value: c, ariaLabel: `Colour ${i + 1}`, oninput: (e) => api.swatch(i, e.target.value) }),
      ...(s.palette.length > 2 ? [el('button', { type: 'button', textContent: '×', ariaLabel: `Remove colour ${i + 1}`, onclick: () => edit((p) => p.splice(i, 1)) })] : []))),
      ...(s.palette.length < 16 ? [el('button', { type: 'button', className: 'add', textContent: '+', ariaLabel: 'Add colour', onclick: () => edit((p) => p.push('#808080')) })] : []));
  } };
}

export function buildRows(host, rows, api) {
  const built = rows.map((r) => ({ r, ...buildRow(r, api) }));
  host.append(...built.map((b) => b.node));
  return (s, ctx) => built.reduce((any, b) => {
    const show = !b.r.when || b.r.when(s, ctx);
    b.node.hidden = !show;
    if (show) b.sync(s, ctx);
    return any || show;
  }, false);
}
