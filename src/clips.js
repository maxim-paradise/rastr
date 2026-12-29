// Clips: times, edges, sorting, file names. Times are seconds, rounded to the millisecond.

export const ms = (t) => Math.round(t * 1000) / 1000;

export function formatTime(t) {
  const total = Math.max(0, Math.round(t * 1000));
  const h = Math.floor(total / 3600000), m = Math.floor(total / 60000) % 60;
  const s = Math.floor(total / 1000) % 60, z = total % 1000;
  const tail = `${String(s).padStart(2, '0')}.${String(z).padStart(3, '0')}`;
  return h ? `${h}:${String(m).padStart(2, '0')}:${tail}` : `${m}:${tail}`;
}

export function parseTime(text) {
  const parts = String(text).trim().replace(',', '.').split(':');
  if (parts.length > 3 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) throw new Error(`Cannot read the time: ${text}`);
  return ms(parts.reduce((a, p) => a * 60 + Number(p), 0));
}

/** "1.5-3", "0:01.250-0:02.500" or "name=1.5-3". */
export function parseClip(text) {
  const eq = text.lastIndexOf('=');
  const name = eq > 0 ? text.slice(0, eq).trim() : '';
  const range = text.slice(eq + 1).split(/[-–]/);
  if (range.length !== 2) throw new Error(`A clip is written as start-end: ${text}`);
  const clip = { start: parseTime(range[0]), end: parseTime(range[1]) };
  if (clip.end <= clip.start) throw new Error(`The clip ends before it starts: ${text}`);
  return name ? { ...clip, name } : clip;
}

const MIN = 0.001;
/** Sets In or Out. If the edges cross, the other one moves to the end of the video. */
export function setEdge(sel, edge, t, duration) {
  t = ms(Math.max(0, Math.min(duration, t)));
  if (edge === 'in') {
    const start = Math.min(t, ms(duration - MIN));
    return { start, end: sel.end > start ? sel.end : ms(duration) };
  }
  const end = Math.max(t, MIN);
  return { start: sel.start < end ? sel.start : 0, end };
}

/** New list sorted by start. Exact duplicates are not added. */
export function addClip(list, clip) {
  const c = { ...clip, start: ms(clip.start), end: ms(clip.end) };
  if (c.end <= c.start || list.some((x) => x.start === c.start && x.end === c.end)) return list;
  return [...list, c].sort((a, b) => a.start - b.start || a.end - b.end);
}

const safe = (s) => s.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '') || 'rastr';
export const baseName = (file) => safe(file.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, ''));

/** name-clip01-ascii.gif; name-ascii.gif without a clip list; a named clip uses its own name. */
export function clipFileName(base, tag, ext, { clip, i = 0, listed = false } = {}) {
  const head = clip?.name ? safe(clip.name) : listed ? `${base}-clip${String(i + 1).padStart(2, '0')}` : base;
  return `${head}${tag ? '-' + safe(tag) : ''}.${ext}`;
}
