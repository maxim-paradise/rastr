// Defaults, presets, palettes and value checks. Shared by the page and the command line.

import { ALGORITHMS } from './dither.js';
import { LOOKS, minCell } from './looks.js';
import { hexToRgb, rgbToHex } from './color.js';
import { aspectRatio, MAX_SIDE } from './frame.js';

export const DEFAULTS = Object.freeze({
  look: 'square', cell: 4, background: 'auto', glow: 0, glowSize: 2, twinkle: 0, dotGain: 0,
  algorithm: 'bayer8', levels: 2, amount: 1, serpentine: true,
  brightness: 0, contrast: 1, gamma: 1, threshold: 0.5, invert: false,
  colorMode: 'mono', ink: '#000000', paper: '#ffffff', channelLevels: 3, saturation: 1,
  palette: ['#000000', '#ff0000', '#00ff00', '#0000ff', '#ffff00', '#ff00ff', '#00ffff', '#ffffff'],
  aspect: 'original', fit: 'crop', width: 240, fps: 0,
  embedFit: 'contain', lens: '', lensSize: 0.22,
});

// A preset first resets these fields, then sets its own. It leaves frame shape and timing alone,
// except for the number of dots: for ASCII and LED it is part of the look.
const STYLE = ['look', 'cell', 'background', 'glow', 'glowSize', 'twinkle', 'dotGain', 'algorithm', 'levels', 'amount',
  'serpentine', 'brightness', 'contrast', 'gamma', 'threshold', 'invert', 'colorMode', 'ink', 'paper', 'channelLevels',
  'saturation', 'palette'];

export const PRESETS = [
  { id: 'bayer', name: 'Bayer', set: { algorithm: 'bayer8', colorMode: 'original', channelLevels: 3, cell: 4, width: 320 } },
  { id: 'pocket', name: 'Pocket', set: { algorithm: 'bayer4', levels: 4, ink: '#1b1c1e', paper: '#dcdedb', contrast: 1.15, cell: 6, width: 200 } },
  { id: 'neonascii', name: 'Neon ASCII', set: { look: 'ascii', algorithm: 'bayer4', levels: 8, amount: 0.7, ink: '#ff5fa8', paper: '#0b0610', contrast: 1.2, cell: 10, width: 128, glow: 0.7, glowSize: 1.6, twinkle: 0.4 } },
  { id: 'led', name: 'LED wall', set: { look: 'led', algorithm: 'bayer8', colorMode: 'original', channelLevels: 5, saturation: 1.25, contrast: 1.1, cell: 8, width: 144, glow: 0.55, glowSize: 1.8 } },
  { id: 'crt', name: 'CRT', set: { look: 'scan', algorithm: 'bluenoise', colorMode: 'original', channelLevels: 6, saturation: 1.15, cell: 5, width: 240, glow: 0.45, glowSize: 2.4 } },
];

export const PALETTES = [
  ['rgb8', 'RGB 8', DEFAULTS.palette],
  ['cmyk', 'CMY + K', ['#00aeef', '#ec008c', '#fff200', '#111111', '#ffffff']],
  ['cga', 'CGA', ['#000000', '#55ffff', '#ff55ff', '#ffffff']],
  ['ega', 'EGA 16', ['#000000', '#0000aa', '#00aa00', '#00aaaa', '#aa0000', '#aa00aa', '#aa5500', '#aaaaaa',
    '#555555', '#5555ff', '#55ff55', '#55ffff', '#ff5555', '#ff55ff', '#ffff55', '#ffffff']],
  ['green', 'Green 4', ['#0f380f', '#306230', '#8bac0f', '#c4d65a']],
  ['sepia', 'Sepia 4', ['#2b1a10', '#7a4e2d', '#c79a63', '#f4e4c4']],
  ['riso', 'Riso', ['#f7f3ea', '#ff665e', '#0078bf', '#ffe800', '#2a2a35']],
  ['ice', 'Ice', ['#07142b', '#1f4e8c', '#6fb7e0', '#e8f8ff']],
  ['ember', 'Ember', ['#120508', '#6b1220', '#e2491f', '#ffb347', '#fff1c9']],
];

export function applyPreset(s, id) {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) throw new Error(`No preset "${id}". Available: ${PRESETS.map((x) => x.id).join(', ')}`);
  const out = { ...s };
  for (const k of STYLE) out[k] = DEFAULTS[k];
  return normalize({ ...out, ...p.set });
}

const RANGES = {
  cell: [1, 32], glow: [0, 1], glowSize: [0.5, 8], twinkle: [0, 1], dotGain: [0, 1],
  levels: [2, 8], amount: [0, 1], brightness: [-1, 1], contrast: [0, 3], gamma: [0.2, 4], threshold: [0, 1],
  channelLevels: [2, 6], saturation: [0, 3], width: [16, 1280], fps: [0, 60], lensSize: [0.05, 0.6],
};
const WHOLE = new Set(['cell', 'levels', 'channelLevels', 'width']);
const CHOICES = {
  look: LOOKS.map((l) => l[0]), algorithm: ALGORITHMS.map((a) => a[0]), colorMode: ['mono', 'original', 'palette'],
  fit: ['crop', 'fit'], embedFit: ['contain', 'cover'], lens: ['', ...LOOKS.map((l) => l[0])],
};

/** Brings settings into range. Unknown fields and nonsense values are errors, not silent replacements. */
export function normalize(input) {
  const s = { ...DEFAULTS };
  for (const [k, v] of Object.entries(input)) {
    if (!(k in DEFAULTS)) throw new Error(`Unknown setting: ${k}`);
    if (k in RANGES) {
      const n = Number(v);
      if (v === '' || !Number.isFinite(n)) throw new Error(`${k}: needs a number, not "${v}"`);
      const [a, b] = RANGES[k], c = Math.max(a, Math.min(b, n));
      s[k] = WHOLE.has(k) ? Math.round(c) : c;
    } else if (k in CHOICES) {
      if (!CHOICES[k].includes(v)) throw new Error(`${k}: no option "${v}". Available: ${CHOICES[k].filter(Boolean).join(', ')}`);
      s[k] = v;
    } else if (typeof DEFAULTS[k] === 'boolean') s[k] = v === true || v === 'true' || v === '1' || v === 1;
    else if (k === 'palette') {
      const list = (Array.isArray(v) ? v : String(v).split(',')).map((c) => rgbToHex(hexToRgb(c)));
      if (list.length < 2 || list.length > 16) throw new Error('palette: needs 2 to 16 colours');
      s[k] = list;
    } else if (k === 'aspect') { aspectRatio(v, 1, 1); s[k] = v; }
    else s[k] = k === 'background' && v === 'auto' ? v : rgbToHex(hexToRgb(v));
  }
  s.cell = Math.max(s.cell, minCell(s.look));
  // The long side stays within 4096: most encoders refuse more.
  if (s.cell * s.width > MAX_SIDE) s.width = Math.max(16, Math.floor(MAX_SIDE / s.cell / 2) * 2);
  return s;
}

/** Only what differs from the defaults, to keep the command short. */
export const settingsDiff = (s) =>
  Object.fromEntries(Object.entries(s).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(DEFAULTS[k])));
