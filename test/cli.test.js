import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const skip = spawnSync('ffmpeg', ['-version']).error ? 'no ffmpeg' : false;
const cli = new URL('../scripts/cut.js', import.meta.url).pathname.replace(/%20/g, ' ');

test('command line', { skip }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rastr-')), src = join(dir, 'mon été.mp4'), out = join(dir, 'out/');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const ff = (...a) => { const r = spawnSync('ffmpeg', ['-y', '-v', 'error', ...a], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  ff('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=2', '-f', 'lavfi', '-i', 'sine=d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', src);
  const run = (...a) => spawnSync('node', [cli, ...a], { encoding: 'utf8', env: { ...process.env, INIT_CWD: dir } });
  const good = (...a) => { const r = run(...a); assert.equal(r.status, 0, r.stderr); return r; };
  const info = (f) => {
    const j = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-count_frames', '-of', 'json', f], { encoding: 'utf8' }).stdout).streams;
    const v = j.find((x) => x.codec_type === 'video');
    return { w: v.width, h: v.height, n: +v.nb_read_frames, audio: j.some((x) => x.codec_type === 'audio') };
  };

  await t.test('clips to MP4 and GIF', () => {
    good(src, '-c', '0:00.500-0:01.000', '-c', 'finale=1.5-2', '-p', 'led', '--width', '64', '--scale', '4', '-o', out);
    assert.deepEqual(readdirSync(out).map((f) => f.normalize('NFC')).sort(), ['finale-led.mp4', 'mon-été-clip01-led.mp4']);
    assert.deepEqual(info(join(out, 'mon-été-clip01-led.mp4')), { w: 256, h: 144, n: 15, audio: true });
    good(src, '-c', '0-1', '-f', 'gif', '--fps', '10', '--width', '64', '-o', join(dir, 'a.gif'));
    assert.deepEqual(info(join(dir, 'a.gif')), { w: 256, h: 144, n: 10, audio: false });
  });

  await t.test('PNG, HTML, aspect ratio, grid', () => {
    good(src, '-f', 'png', '--at', '1', '--aspect', '9:16', '--width', '80', '--scale', '2', '-o', join(dir, 'b.png'));
    assert.equal(info(join(dir, 'b.png')).h, 160);
    good(join(dir, 'b.png'), '-f', 'html', '--embed', 'snippet', '--lens', 'ascii', '-o', join(dir, 'c.html'));
    assert.match(readFileSync(join(dir, 'c.html'), 'utf8'), /^<canvas/);
    good(src, '-c', '0-0.2', '--tile-size', '200x100', '--tile', 'led,width=40', '--tile', 'bayer', '--tile', 'crt,algorithm=atkinson', '-o', join(dir, 'd.mp4'));
    assert.deepEqual(info(join(dir, 'd.mp4')), { w: 400, h: 200, n: 6, audio: true });
  });

  await t.test('rotated video', () => {
    ff('-display_rotation', '90', '-i', src, '-c', 'copy', join(dir, 'r.mp4'));
    good(join(dir, 'r.mp4'), '-c', '0-0.1', '--width', '64', '--scale', '2', '-o', join(dir, 'r-out.mp4'));
    const i = info(join(dir, 'r-out.mp4'));
    assert.deepEqual([i.w, i.h], [72, 128]);
  });

  await t.test('errors are clear, finished files are not overwritten', () => {
    for (const [args, re] of [
      [[src, '-f', 'gif', '-o', join(dir, 'a.gif')], /already exists/], [['missing.mp4'], /No such file/], [[src, '-p', 'zzz'], /No preset/],
      [[src, '--set', 'glwo=1'], /glwo/], [[src, '-c', '9-10'], /video lasts/], [[src, '-c', '2-1'], /before it starts/],
      [[src, '-o', src, '--force'], /overwrite the source/], [[src, '--settings', '{'], /not valid JSON/],
    ]) {
      const r = run(...args);
      assert.equal(r.status, 1, args.join(' '));
      assert.match(r.stderr, re);
    }
  });
});
