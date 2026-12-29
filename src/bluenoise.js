// 64×64 threshold map made with void-and-cluster. Built on first use.

const N = 64;
let cached = null;

export function blueNoise() {
  if (cached) return cached;
  const size = N * N;
  const sigma = 1.9, R = 8;
  const kernel = [];
  for (let y = -R; y <= R; y++)
    for (let x = -R; x <= R; x++) kernel.push([x, y, Math.exp(-(x * x + y * y) / (2 * sigma * sigma))]);

  const on = new Uint8Array(size);
  const energy = new Float32Array(size);
  const splat = (e, p, sign) => {
    const px = p % N, py = (p / N) | 0;
    for (const [dx, dy, w] of kernel) e[((py + dy) & (N - 1)) * N + ((px + dx) & (N - 1))] += sign * w;
  };
  // The tightest cluster among set points, or the largest void among free ones.
  const find = (mask, e, cluster) => {
    let best = -1, bv = cluster ? -Infinity : Infinity;
    for (let i = 0; i < size; i++) {
      if (cluster ? mask[i] && e[i] > bv : !mask[i] && e[i] < bv) { bv = e[i]; best = i; }
    }
    return best;
  };

  let seed = 0x2f6e2b1;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const ones = Math.floor(size / 10);
  for (let k = 0; k < ones; ) {
    const p = (rnd() * size) | 0;
    if (!on[p]) { on[p] = 1; splat(energy, p, 1); k++; }
  }
  for (let guard = 0; guard < size; guard++) {
    const c = find(on, energy, true);
    on[c] = 0; splat(energy, c, -1);
    const v = find(on, energy, false);
    on[v] = 1; splat(energy, v, 1);
    if (v === c) break;
  }

  const rank = new Uint16Array(size);
  const mask = on.slice(), e = energy.slice();
  for (let r = ones - 1; r >= 0; r--) {
    const c = find(mask, e, true);
    mask[c] = 0; splat(e, c, -1); rank[c] = r;
  }
  for (let r = ones; r < size; r++) {
    const v = find(on, energy, false);
    on[v] = 1; splat(energy, v, 1); rank[v] = r;
  }
  cached = new Float32Array(size);
  for (let i = 0; i < size; i++) cached[i] = (rank[i] + 0.5) / size;
  return cached;
}
