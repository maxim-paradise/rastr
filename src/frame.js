// Frame geometry: aspect ratio, crop or bars, number of dots on the long side.

export const ASPECTS = [
  ['original', 'Same as source'],
  ['16:9', '16:9'], ['9:16', '9:16'], ['1:1', '1:1'], ['4:5', '4:5'], ['4:3', '4:3'], ['21:9', '21:9'],
];

export const MAX_SIDE = 4096;

export function aspectRatio(aspect, srcW, srcH) {
  if (!aspect || aspect === 'original') return srcW / srcH;
  const m = /^(\d+(?:\.\d+)?)[:x/](\d+(?:\.\d+)?)$/.exec(aspect);
  if (!m || !(+m[1] > 0) || !(+m[2] > 0)) throw new Error(`Cannot read the aspect ratio: ${aspect}`);
  return m[1] / m[2];
}

const even = (v) => Math.max(2, Math.round(v / 2) * 2);

/**
 * → { cols, rows, cell, width, height, src:{x,y,w,h}, dst:{x,y,w,h} }
 * src is a rectangle in source pixels, dst is where it lands in the cols×rows grid.
 * Grid sides are even: H.264 does not accept odd sizes.
 */
export function frameGeometry(srcW, srcH, s) {
  const ratio = aspectRatio(s.aspect, srcW, srcH);
  const long = Math.max(8, s.width);
  const cols = even(ratio >= 1 ? long : long * ratio);
  const rows = even(ratio >= 1 ? long / ratio : long);
  const r = cols / rows, sr = srcW / srcH;
  const src = { x: 0, y: 0, w: srcW, h: srcH }, dst = { x: 0, y: 0, w: cols, h: rows };
  if (s.fit === 'fit') {
    if (s.aspect !== 'original') {
      if (sr > r) { dst.h = Math.max(1, Math.round(cols / sr)); dst.y = Math.floor((rows - dst.h) / 2); }
      else { dst.w = Math.max(1, Math.round(rows * sr)); dst.x = Math.floor((cols - dst.w) / 2); }
    }
  } else if (sr > r) { src.w = srcH * r; src.x = (srcW - src.w) / 2; }
  else { src.h = srcW / r; src.y = (srcH - src.h) / 2; }
  return { cols, rows, cell: s.cell, width: cols * s.cell, height: rows * s.cell, src, dst };
}
