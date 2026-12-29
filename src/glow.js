// Glow: whatever differs from the background spreads light around it. On a light background ink bleeds the same way.
// A self-contained function: its source is embedded in the HTML player.

export function applyGlow(px, W, H, cell, bg, amount, size) {
  if (!(amount > 0)) return;
  // Coarse grid: one point per cell. The radius is in cells too, so the preview and exports match.
  const cw = Math.ceil(W / cell), ch = Math.ceil(H / cell), n = cw * ch;
  const src = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  const area = cell * cell;
  for (let y = 0; y < H; y++) {
    const row = ((y / cell) | 0) * cw;
    for (let x = 0, p = y * W * 4, u = 0, i = row; x < W; x++, p += 4) {
      src[0][i] += px[p] - bg[0]; src[1][i] += px[p + 1] - bg[1]; src[2][i] += px[p + 2] - bg[2];
      if (++u === cell) { u = 0; i++; }
    }
  }
  const box = (a, b, len, stride, lines, step, r) => {
    const k = 1 / (2 * r + 1), R = Math.ceil(r), f = r - (R - 1);
    for (let l = 0; l < lines; l++) {
      const o = l * step;
      const at = (i) => (i < 0 || i >= len ? 0 : a[o + i * stride]);
      // Fractional radius: the outer points of the window get weight f, so the size slider moves smoothly.
      let sum = 0;
      for (let i = -R + 1; i < R; i++) sum += at(i);
      for (let i = 0; i < len; i++) {
        b[o + i * stride] = (sum + f * (at(i - R) + at(i + R))) * k;
        sum += at(i + R) - at(i - R + 1);
      }
    }
  };
  const blur = (a, r) => {
    let x = a, y = new Float32Array(n);
    for (let pass = 0; pass < 3; pass++) {
      box(x, y, cw, 1, ch, cw, r);
      const z = x === a ? new Float32Array(n) : x;
      box(y, z, ch, cw, cw, 1, r);
      x = z;
    }
    return x;
  };
  const sum = src.map((a) => {
    const near = blur(a, Math.max(0.3, size * 0.35)), far = blur(a, Math.max(0.6, size));
    const k = (amount * 1.1) / (area * 255);
    for (let i = 0; i < n; i++) near[i] = (near[i] * 0.8 + far[i] * 1.2) * k;
    return near;
  });
  // Upsample bilinearly to the full frame and blend as screen, so highlights do not clip to white.
  const X0 = new Int32Array(W), X1 = new Int32Array(W), FX = new Float32Array(W);
  for (let x = 0; x < W; x++) {
    const g = (x + 0.5) / cell - 0.5, i = Math.floor(g);
    X0[x] = i < 0 ? 0 : i; X1[x] = i + 1 >= cw ? cw - 1 : i + 1; FX[x] = g - i;
  }
  for (let y = 0; y < H; y++) {
    const g = (y + 0.5) / cell - 0.5, j = Math.floor(g), fy = g - j;
    const r0 = (j < 0 ? 0 : j) * cw, r1 = (j + 1 >= ch ? ch - 1 : j + 1) * cw;
    for (let x = 0, p = y * W * 4; x < W; x++, p += 4) {
      const a = X0[x], b = X1[x], f = FX[x];
      for (let c = 0; c < 3; c++) {
        const s = sum[c];
        const t = s[r0 + a] + (s[r0 + b] - s[r0 + a]) * f;
        const d = s[r1 + a] + (s[r1 + b] - s[r1 + a]) * f;
        let v = t + (d - t) * fy;
        v = v > 1 ? 1 : v < -1 ? -1 : v;
        const q = px[p + c];
        px[p + c] = v > 0 ? q + (255 - q) * v : q + q * v;
      }
    }
  }
}
