/**
 * Put the plates together: captions, sound, one MP4 for X (H.264, yuv420p, 1080p60, AAC, faststart).
 *
 *   node tools/breakdown/cut.mjs steering --stills phero:200,fan:200     captioned stills to look at
 *   node tools/breakdown/cut.mjs steering out.mp4                        the film
 *
 * films/<name>.json is the cut:
 *   order     shots, in order. The last one fades to black.
 *   captions  [shot, from, to, line, small line]. Frames; `to` null runs to the end of the shot.
 *             `from` is a frame, or "min+14": counted from the first render-view frame of the shot.
 *   sounds    extra one-shots: { file, shot, at (s), gain, dur, slow }
 *
 * Most of the sound is worked out from the plates' meta.json: the engine under the game shots, the
 * same loop slowed where a shot runs under 0.6 speed, a low bed under the render view, and a crash
 * on the first frame a shot reports `hit`.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { spawn, execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, WORK, chromium, font } from './studio.mjs';

const [film, ...rest] = process.argv.slice(2);
if (!film || !rest.length) { console.error('usage: cut.mjs <film> <out.mp4> | --stills shot:frame,…'); process.exit(1); }
const here = dirname(fileURLToPath(import.meta.url));
const cut = JSON.parse(readFileSync(join(here, 'films', `${film}.json`), 'utf8'));
const DIR = join(WORK, film, 'plates');
const FPS = 60;
const shots = cut.order.map((name) => {
  const dir = join(DIR, name);
  if (!existsSync(join(dir, 'meta.json'))) throw new Error(`${name} has no plates: film it first`);
  const meta = JSON.parse(readFileSync(join(dir, 'meta.json'), 'utf8'));
  const n = readdirSync(dir).filter((f) => f.endsWith('.jpg')).length;
  if (n !== meta.length) throw new Error(`${name} has ${n} plates for ${meta.length} frames`);
  const min = meta.findIndex((m) => m.min);
  const frame = (v, d) => (v == null ? d : typeof v === 'number' ? v : min + +v.replace('min', ''));
  const captions = cut.captions.filter((c) => c[0] === name).map(([, a, b, line, small = '']) => ({ a: frame(a, -20), b: frame(b, n + 99), line, small }));
  return { name, dir, meta, n, min, captions };
});
let at = 0;
for (const s of shots) { s.t = at / FPS; at += s.n; }
const total = at / FPS;

const html = `<style>@font-face{font-family:I;src:url(data:font/woff2;base64,${font()});font-weight:100 900}</style><canvas id=c width=1920 height=1080></canvas>`;
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html);
await page.evaluate(async () => {
  await Promise.all([document.fonts.load('500 66px I'), document.fonts.load('400 42px I')]);
  const g = document.getElementById('c').getContext('2d');
  const ss = (a, b, v) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  window.draw = async (url, i, n, caps, game, black) => {
    const im = new Image(); im.src = url; await im.decode();
    // The quality governor's silent downscale, caught here if it ever gets past governor=off.
    if (im.width !== 1920) throw new Error(`plate is ${im.width} wide`);
    g.globalAlpha = 1; g.drawImage(im, 0, 0);
    for (const c of caps) {
      if (i < c.a || i > c.b) continue;
      const al = ss(c.a, c.a + 14, i) * (c.b < n ? 1 - ss(c.b - 12, c.b, i) : 1);
      // Shade under the words over the game only: on the near-black view it draws a hard edge.
      if (game) { const q = g.createLinearGradient(0, 1080, 0, 700); q.addColorStop(0, 'rgba(8,8,10,.74)'); q.addColorStop(1, 'rgba(8,8,10,0)'); g.fillStyle = q; g.fillRect(0, 700, 1920, 380); }
      g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
      g.globalAlpha = al; g.font = '500 66px I'; g.letterSpacing = '-1.5px'; g.fillText(c.line, 96, c.small ? 926 : 970);
      if (g.measureText(c.line).width > 1728) throw new Error(`caption too wide: ${c.line}`);
      if (c.small) { g.globalAlpha = al * 0.66; g.font = '400 42px I'; g.letterSpacing = '-.4px'; g.fillText(c.small, 96, 990); }
      g.globalAlpha = 1;
    }
    if (black > 0) { g.fillStyle = `rgba(0,0,0,${black})`; g.fillRect(0, 0, 1920, 1080); }
    return document.getElementById('c').toDataURL('image/jpeg', 0.95);
  };
});
const one = async (s, i) => {
  const url = `data:image/jpeg;base64,${readFileSync(join(s.dir, `${String(i).padStart(4, '0')}.jpg`)).toString('base64')}`;
  const black = s === shots.at(-1) ? Math.max(0, Math.min(1, (i - (s.n - 20)) / 18)) : 0;
  return Buffer.from((await page.evaluate((a) => draw(...a), [url, i, s.n, s.captions, !s.meta[i].min, black])).split(',')[1], 'base64');
};

if (rest[0] === '--stills') {
  mkdirSync(join(WORK, film, 'stills'), { recursive: true });
  for (const q of rest[1].split(',')) {
    const [name, i] = q.split(':');
    const f = join(WORK, film, 'stills', `${name}-${i}.jpg`);
    writeFileSync(f, await one(shots.find((s) => s.name === name), +i));
    console.log(f);
  }
  await browser.close();
  process.exit(0);
}

// --- sound ------------------------------------------------------------------------------------
const inputs = [], chain = [];
const add = (file, t, gain, { from = 0, dur = 1, fi = 0.02, fo = 0.05, fx = '', loop = false } = {}) => {
  const k = inputs.length;
  inputs.push(...(loop ? [['-stream_loop', '20', '-i', join(ROOT, 'assets/audio', file)]] : [['-i', join(ROOT, 'assets/audio', file)]]));
  chain.push(`[${k}:a]aresample=48000,aformat=channel_layouts=stereo,atrim=start=${from}:duration=${dur * 2 + 1},asetpts=PTS-STARTPTS${fx ? `,${fx}` : ''},atrim=duration=${dur},afade=t=in:d=${fi},afade=t=out:st=${Math.max(0, dur - fo)}:d=${fo},volume=${gain},adelay=${Math.round(t * 1000)}:all=1[a${k}]`);
};
const slow = (k, lp) => `asetrate=${Math.round(48000 * k)},aresample=48000,lowpass=f=${lp}`;
const ENGINE = '06_LOCO_engine_loop.m4a', CRASH = '12_IMPACT_crash_A.m4a';
shots.forEach((s, k) => {
  // Runs of one kind of frame: real speed, slowed, render view.
  const kind = (m) => (m.min ? 'min' : (m.v ?? 1) < 0.6 ? 'slow' : 'real');
  const hit = s.meta.findIndex((m) => m.hit != null);
  for (let i = 0; i < s.n;) {
    let j = i; while (j < s.n && kind(s.meta[j]) === kind(s.meta[i])) j++;
    let end = j; if (hit >= 0 && kind(s.meta[i]) === 'real') end = Math.min(j, hit);
    const t = s.t + i / FPS, dur = (end - i) / FPS, last = k === shots.length - 1 && j === s.n;
    if (dur > 0.05) {
      if (kind(s.meta[i]) === 'real') add(ENGINE, t, 0.9, { from: 1 + (k % 3) * 0.5, dur, fo: last ? 0.35 : 0.04, loop: true });
      if (kind(s.meta[i]) === 'slow') add(ENGINE, t, 0.8, { from: 1, dur: dur + 0.1, fi: 0.1, fo: 0.12, fx: slow(0.55, 1200), loop: true });
      if (kind(s.meta[i]) === 'min') add(ENGINE, t, 0.42, { from: 1, dur, fi: 0.12, fo: 0.25, fx: slow(0.36, 260), loop: true });
    }
    i = j;
  }
  if (hit >= 0) add(CRASH, s.t + hit / FPS, 1, { dur: Math.min(1.1, (s.n - hit) / FPS + 0.3), fi: 0, fo: 0.3 });
});
for (const x of cut.sounds ?? []) add(x.file, shots.find((s) => s.name === x.shot).t + x.at, x.gain ?? 0.4, { dur: x.dur ?? 0.8, fi: 0.03, fo: 0.3, fx: x.slow ? slow(x.slow, 900) : '' });
const wav = join(WORK, film, 'sound.wav');
// The game's files are mastered quiet; +15 dB into a limiter lands a film at -18 to -16 LUFS.
execFileSync('ffmpeg', ['-v', 'error', '-y', ...inputs.flat(), '-filter_complex',
  `${chain.join(';')};${inputs.map((_, i) => `[a${i}]`).join('')}amix=inputs=${inputs.length}:normalize=0,volume=15dB,alimiter=limit=.8:level=0,aresample=48000,apad,atrim=duration=${total}[o]`, '-map', '[o]', wav]);

// --- picture ----------------------------------------------------------------------------------
const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-', '-i', wav,
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-maxrate', '22M', '-bufsize', '32M',
  '-vf', 'scale=out_range=tv:out_color_matrix=bt709,format=yuv420p', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
  '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-shortest', rest[0]], { stdio: ['pipe', 'inherit', 'inherit'] });
const done = new Promise((r) => ff.on('close', r));
for (const s of shots) {
  console.log(`${s.t.toFixed(2)}s ${s.name}`);
  for (let i = 0; i < s.n; i++) if (!ff.stdin.write(await one(s, i))) await new Promise((r) => ff.stdin.once('drain', r));
}
ff.stdin.end();
const code = await done;
await browser.close();
console.log(code ? 'ffmpeg failed' : `${rest[0]}  ${total.toFixed(1)}s`);
process.exit(code);
