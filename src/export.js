// Export in the browser. The codecs are heavy, so this whole module loads on first use.

import { ALL_FORMATS, BlobSource, BufferTarget, CanvasSink, Conversion, Input, MovOutputFormat, Mp4OutputFormat, Output, Quality } from 'mediabunny';
import * as gifenc from 'gifenc';
import { ditherFrame } from './dither.js';
import { Renderer } from './render.js';
import { frameGeometry } from './frame.js';
import { GifWriter, HtmlWriter } from './encode.js';

export const TYPES = { mp4: 'video/mp4', mov: 'video/quicktime', gif: 'image/gif', png: 'image/png', html: 'text/html' };

/** Size, duration, frame rate and audio. Rotation metadata is already applied to width and height. */
export async function probe(blob) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(blob) });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new Error('The file has no video track');
  if (!(await track.canDecode())) throw new Error(`The browser cannot decode ${(await track.getCodec()) || 'this codec'}`);
  const [width, height, duration, first, stats, audio] = await Promise.all([
    track.getDisplayWidth(), track.getDisplayHeight(), track.computeDuration(), track.getFirstTimestamp(),
    track.computePacketStats(120), input.getPrimaryAudioTrack(),
  ]);
  return { input, track, width, height, duration, first, fps: Math.round(stats.averagePacketRate * 1000) / 1000 || 30, hasAudio: !!audio };
}

/** Draws the source into a cols×rows grid and returns RGBA. draw(ctx, sx, sy, sw, sh, dx, dy, dw, dh). */
export function cellSampler(g) {
  const c = new OffscreenCanvas(g.cols, g.rows), ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingQuality = 'high';
  return (draw) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, g.cols, g.rows);
    draw(ctx, g.src.x, g.src.y, g.src.w, g.src.h, g.dst.x, g.dst.y, g.dst.w, g.dst.h);
    return ctx.getImageData(0, 0, g.cols, g.rows).data;
  };
}

const stopped = () => new DOMException('Export stopped', 'AbortError');

export function pngBlob(frame) {
  const c = new OffscreenCanvas(frame.width, frame.height);
  c.getContext('2d').putImageData(new ImageData(frame.data, frame.width, frame.height), 0, 0);
  return c.convertToBlob({ type: 'image/png' });
}

/** Image → PNG, single-frame GIF or HTML. */
export async function exportStill({ rgba, width, height, settings: s, format, time = 0, title, snippet }) {
  const g = frameGeometry(width, height, s), frame = new Renderer().render(rgba, g.cols, g.rows, s, time);
  if (format === 'png') return pngBlob(frame);
  if (format === 'gif') { const w = new GifWriter(gifenc, 1); w.single = true; w.add(frame); return new Blob([w.finish()], { type: TYPES.gif }); }
  const w = new HtmlWriter({ settings: s, cols: g.cols, rows: g.rows, fps: 1, count: 1, start: time, title, snippet });
  await w.add(frame);
  return new Blob([await w.finish()], { type: TYPES.html });
}

export async function exportClip({ media, settings: s, clip, format, title, snippet, onProgress = () => {}, signal }) {
  const g = frameGeometry(media.width, media.height, s), sample = cellSampler(g), renderer = new Renderer();
  if (format === 'mp4' || format === 'mov') return exportMovie({ media, s, clip, format, g, sample, renderer, onProgress, signal });

  // A GIF frame lasts at least 0.02 s, so it cannot play faster than 50 frames per second.
  const fps = Math.min(s.fps || media.fps, format === 'gif' ? 50 : 60);
  const count = Math.max(1, Math.floor((clip.end - clip.start) * fps + 1e-6));
  const times = Array.from({ length: count }, (_, i) => clip.start + i / fps);
  const writer = format === 'gif' ? new GifWriter(gifenc, fps)
    : new HtmlWriter({ settings: s, cols: g.cols, rows: g.rows, fps, count, start: clip.start, title, snippet });
  const sink = new CanvasSink(media.track, { poolSize: 2 });
  let rgba = null, i = 0;
  // Nudge the request forward: rounding could otherwise return the previous frame.
  for await (const w of sink.canvasesAtTimestamps(times.map((t) => Math.max(media.first, t + 1e-4)))) {
    if (signal?.aborted) throw stopped();
    if (w) rgba = sample((ctx, ...r) => ctx.drawImage(w.canvas, ...r));
    if (!rgba) throw new Error('Could not decode the first frame');
    await writer.add(format === 'html' ? ditherFrame(rgba, g.cols, g.rows, s) : renderer.render(rgba, g.cols, g.rows, s, times[i]));
    onProgress(++i / count);
    if (i % 4 === 0) await new Promise((r) => setTimeout(r));
  }
  return new Blob([await writer.finish()], { type: TYPES[format] });
}

async function exportMovie({ media, s, clip, format, g, sample, renderer, onProgress, signal }) {
  const target = new BufferTarget();
  const output = new Output({ format: format === 'mov' ? new MovOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const canvas = new OffscreenCanvas(g.width, g.height), ctx = canvas.getContext('2d');
  const fps = s.fps || media.fps;
  const conversion = await Conversion.init({
    input: media.input, output, tracks: 'primary', trim: { start: clip.start, end: clip.end }, showWarnings: false,
    video: {
      codec: 'avc', forceTranscode: true, allowTransformationMetadata: false,
      frameRate: s.fps || undefined, keyFrameInterval: 2,
      // Small sharp dots compress badly, so the bitrate has plenty of headroom. It must be an integer, and rates like 29.97 are not.
      quality: new Quality({ bitrate: Math.round(Math.min(80e6, Math.max(4e6, g.width * g.height * fps * 0.4))) }),
      processedWidth: g.width, processedHeight: g.height,
      process(v) {
        const rgba = sample((c, ...r) => v.draw(c, ...r));
        // Frame time here counts from the start of the clip, while twinkles need source time.
        const f = renderer.render(rgba, g.cols, g.rows, s, clip.start + Math.max(0, v.timestamp));
        ctx.putImageData(new ImageData(f.data, f.width, f.height), 0, 0);
        return canvas;
      },
    },
  });
  if (!conversion.isValid || !conversion.utilizedTracks.some((t) => t.type === 'video')) {
    const why = conversion.discardedTracks.map((d) => d.reason).join(', ');
    throw new Error(`The browser cannot encode ${g.width}×${g.height} as H.264${why ? ` (${why})` : ''}. Try a smaller export scale`);
  }
  conversion.onProgress = onProgress;
  const cancel = () => conversion.cancel();
  signal?.addEventListener('abort', cancel);
  try {
    if (signal?.aborted) throw stopped();
    await conversion.execute();
  } catch (e) {
    throw signal?.aborted ? stopped() : e;
  } finally { signal?.removeEventListener('abort', cancel); }
  const blob = new Blob([target.buffer], { type: TYPES[format] });
  blob.lostAudio = media.hasAudio && !conversion.utilizedTracks.some((t) => t.type === 'audio');
  return blob;
}

/** Twelve frames across the range, for picking a palette. */
export async function sampleFrames(media, clip, s, n = 12) {
  const g = frameGeometry(media.width, media.height, { ...s, width: 96 }), sample = cellSampler(g), out = [];
  const sink = new CanvasSink(media.track, { poolSize: 2 });
  const times = Array.from({ length: n }, (_, i) => Math.max(media.first, clip.start + ((i + 0.5) / n) * (clip.end - clip.start)));
  for await (const w of sink.canvasesAtTimestamps(times)) if (w) out.push(sample((ctx, ...r) => ctx.drawImage(w.canvas, ...r)).slice());
  return out;
}
