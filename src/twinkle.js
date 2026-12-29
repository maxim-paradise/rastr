// Twinkle: now and then a lit cell flares into a small star and fades.
// A hash of the cell and source time decides which and when, so preview, exports and player match.
// A self-contained function: its source is embedded in the HTML player.

export function applyTwinkle(px, W, H, index, cols, rows, spec, amount, time) {
  if (!(amount > 0)) return 0;
  const PERIOD = 2.4, LIFE = 0.7, cell = spec.cell;
  const hash = (x, y, k) => {
    let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(k + 7, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    h = Math.imul(h ^ (h >>> 16), 2246822519);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  };
  // The number of flares barely depends on grid density.
  const chance = amount * Math.min(0.03, 260 / (cols * rows));
  let count = 0;
  for (let y = 0, i = 0; y < rows; y++)
    for (let x = 0; x < cols; x++, i++) {
      const phase = hash(x, y, -3) * PERIOD;
      const slot = Math.floor((time + phase) / PERIOD);
      const roll = hash(x, y, slot);
      if (roll >= chance) continue;
      const k = index[i];
      if (spec.lit[k] < 0.4) continue;
      const age = time + phase - slot * PERIOD;
      if (age >= LIFE) continue;
      const env = age < 0.08 ? age / 0.08 : Math.pow(1 - (age - 0.08) / (LIFE - 0.08), 2);
      const power = env * (0.55 + 0.45 * amount) * (0.6 + 0.4 * (roll / chance));
      if (power < 0.01) continue;
      count++;
      // On a dark background a flare pulls towards white, on a light one it deepens the ink.
      const base = spec.colors[k];
      const target = spec.light ? base.map((v) => v * 0.35) : base.map((v) => v + (255 - v) * 0.75);
      const mx = (x + 0.5) * cell, my = (y + 0.5) * cell, R = 2.4 * cell;
      const x0 = Math.max(0, Math.floor(mx - R)), x1 = Math.min(W, Math.ceil(mx + R));
      const y0 = Math.max(0, Math.floor(my - R)), y1 = Math.min(H, Math.ceil(my + R));
      for (let v = y0; v < y1; v++)
        for (let u = x0, p = (v * W + x0) * 4; u < x1; u++, p += 4) {
          const dx = Math.abs(u + 0.5 - mx) / cell, dy = Math.abs(v + 0.5 - my) / cell, d2 = dx * dx + dy * dy;
          if (d2 > 5.76) continue;
          const rays = Math.exp(-dx * 2 - dy * 9) + Math.exp(-dy * 2 - dx * 9);
          let a = power * (1.1 * Math.exp(-d2 * 7) + rays + 0.3 * Math.exp(-d2 * 0.9)) * (1 - d2 / 5.76);
          if (a > 1) a = 1;
          px[p] += (target[0] - px[p]) * a;
          px[p + 1] += (target[1] - px[p + 1]) * a;
          px[p + 2] += (target[2] - px[p + 2]) * a;
        }
    }
  return count;
}
