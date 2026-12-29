// Built-in scenes: pure maths without a canvas, so they run both in the browser and in Node.
// Each one loops seamlessly over DEMO_DURATION seconds.

export const DEMO_DURATION = 8;
// x, y, swing in x and y, turns per loop, radius, colour
const LIGHTS = [
  [0.02, -0.14, 0.1, 0.07, 1, 0.3, 1, 0.42, 0.36], [0.04, 0.0, 0.08, 0.1, -1, 0.26, 0.3, 0.62, 1],
  [-0.5, 0.26, 0.07, 0.09, 1, 0.22, 0.1, 0.95, 0.58], [0.56, 0.02, 0.05, 0.13, -1, 0.22, 1, 0.86, 0.12],
  [0.3, 0.34, 0.12, 0.05, 1, 0.2, 0.5, 0.22, 0.85],
];
const TAU = Math.PI * 2;
const clamp = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

const SCENES = {
  // Coloured lights in the dark: smooth gradients show dithering best.
  lights(u, v, a) {
    const c = [0, 0, 0];
    for (const [x, y, sx, sy, k, size, r, g, b] of LIGHTS) {
      const dx = u - x - sx * Math.sin(a * k + y * 9), dy = v - y - sy * Math.cos(a * k + x * 7);
      const e = Math.exp(-(dx * dx + dy * dy) / (size * size)) * 1.15 - 0.06;
      if (e > 0) { c[0] += r * e; c[1] += g * e; c[2] += b * e; }
    }
    return c;
  },
  // Sunset over the sea.
  sea(u, v, a) {
    const sx = 0.12 * Math.sin(a), sy = -0.06 + 0.05 * Math.cos(a), d = Math.hypot(u - sx, v - sy);
    const hz = 0.17;
    if (v < hz) {
      const k = clamp((v + 0.55) / 0.72), sun = 1 - smooth(0.2, 0.215, d), halo = Math.exp(-d * 3.2);
      const cloud = smooth(0.35, 0.95, 0.5 + 0.5 * Math.sin(u * 5 + 2 * Math.sin(v * 9 + a) + a) * Math.cos(v * 17 - u * 2)) * 0.22;
      const r = 0.1 + 0.62 * k + 0.5 * halo - cloud * 0.6, g = 0.1 + 0.2 * k + 0.32 * halo - cloud * 0.5, b = 0.32 + 0.12 * k - cloud * 0.3;
      return [r + (1 - r) * sun, g + (0.86 - g) * sun, b + (0.55 - b) * sun];
    }
    const z = 0.09 / (v - hz + 0.012), depth = clamp((v - hz) * 2.6);
    const w = Math.sin(z * 9 + a * 3 + Math.sin(u * z * 5 + a) * 1.4) * 0.5 + Math.sin(u * z * 13 - a * 2 + z * 4) * 0.5;
    const path = Math.exp(-(((u - sx) / (0.11 + 0.38 * depth)) ** 2)) * smooth(-0.15, 0.75, w);
    return [0.07 + 0.95 * path + 0.05 * w, 0.1 + 0.55 * path + 0.04 * w, 0.24 + 0.22 * path - 0.1 * depth + 0.06 * w];
  },
  // A planet with a ring.
  planet(u, v, a) {
    const R = 0.29, d = Math.hypot(u, v), tilt = -0.38;
    const x = u * Math.cos(tilt) - v * Math.sin(tilt), y = u * Math.sin(tilt) + v * Math.cos(tilt);
    const e = Math.hypot(x, y / 0.24), ring = smooth(0.4, 0.42, e) * (1 - smooth(0.61, 0.63, e)) * (0.55 + 0.45 * Math.sin(e * 90));
    let c = [0.03, 0.04, 0.1 + 0.05 * (0.5 - v)];
    const h = Math.sin(Math.floor(u * 70) * 127.1 + Math.floor(v * 70) * 311.7) * 43758.5453;
    if (h - Math.floor(h) > 0.985) c = c.map((q) => q + 0.6 + 0.35 * Math.sin(a * 2 + h));
    if (d < R) {
      const nz = Math.sqrt(1 - (d / R) ** 2), nx = u / R, ny = v / R;
      const lon = Math.atan2(nx, nz) + a, light = clamp(nx * Math.cos(a) * 0.55 - ny * 0.5 + nz * 0.65 + 0.05);
      const band = 0.5 + 0.5 * Math.sin(ny * 15 + 1.1 * Math.sin(lon * 2) + 0.5 * Math.sin(lon * 5 + ny * 9));
      c = [light * (0.95 - 0.3 * band), light * (0.42 + 0.36 * band), light * (0.3 + 0.5 * band)];
    }
    if (ring > 0 && !(d < R && y < 0)) { const k = ring * 0.85; c = [c[0] + (0.95 - c[0]) * k, c[1] + (0.82 - c[1]) * k, c[2] + (0.6 - c[2]) * k]; }
    return c;
  },
  // An opening flower.
  flower(u, v, a) {
    const d = Math.hypot(u, v), t = Math.atan2(v, u);
    let c = [0.05 + 0.1 * (0.5 - v), 0.12 + 0.1 * (0.5 - v), 0.12];
    for (let k = 0; k < 4; k++) {
      const open = 0.47 - k * 0.095 + 0.025 * Math.sin(a + k), rot = t + k * 0.42 + 0.18 * Math.sin(a - k * 0.6);
      const petal = open * (0.62 + 0.38 * Math.abs(Math.cos(rot * 3)) ** 0.7);
      if (d < petal) {
        const s = d / petal, vein = 0.9 + 0.1 * Math.cos(rot * 42), lit = (0.4 + 0.65 * s) * vein * (0.85 + 0.15 * Math.cos(t + 2));
        c = [lit * (0.98 - 0.04 * k), lit * (0.28 + 0.14 * k + 0.2 * s), lit * (0.5 - 0.06 * k)];
      }
    }
    const core = 1 - smooth(0.07, 0.085, d);
    if (core) { const q = 0.7 + 0.3 * Math.sin(d * 210 + a * 2) * Math.cos(t * 11); c = [c[0] + (q - c[0]) * core, c[1] + (0.78 * q - c[1]) * core, c[2] + (0.15 - c[2]) * core]; }
    return c;
  },
};
export const DEMO_SCENES = Object.keys(SCENES);

export function demoFrame(w, h, t, scene = 'sea', out = new Uint8ClampedArray(w * h * 4)) {
  const fn = SCENES[scene], a = (t / DEMO_DURATION) * TAU, k = 1 / Math.min(w, h * 1.4);
  for (let y = 0, p = 0; y < h; y++)
    for (let x = 0; x < w; x++, p += 4) {
      const c = fn((x + 0.5 - w / 2) * k, (y + 0.5 - h / 2) * k * 1.0, a);
      out[p] = c[0] * 255; out[p + 1] = c[1] * 255; out[p + 2] = c[2] * 255; out[p + 3] = 255;
    }
  return out;
}
