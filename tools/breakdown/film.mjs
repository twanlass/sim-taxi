/**
 * Film a breakdown's shots to plates: one JPEG a frame, plus a meta.json the cut reads its sound from.
 *
 *   node tools/breakdown/film.mjs steering                      every shot, every frame
 *   node tools/breakdown/film.mjs steering --every 30           a rough look, a few frames a shot
 *   node tools/breakdown/film.mjs steering phero lahero         only these shots
 *   --workers 3   browsers at once (four fits a 4-core box; each is a software-rendered game)
 *   --keep        reuse the patched copy of the game rather than taking a new one
 *
 * Four workers on the cloud box took 15 minutes for the 36 s steering film and 4 for a rough pass;
 * a game frame costs about four times a render-view one, and opening the game about 40 s a piece.
 */
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prepare, serve, launch, open, WORK } from './studio.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args.splice(i, 2)[1]; };
const flag = (n) => { const i = args.indexOf(`--${n}`); if (i >= 0) args.splice(i, 1); return i >= 0; };
const every = +opt('every', 1), workers = +opt('workers', 4), keep = flag('keep');
const [film, ...only] = args;
const here = dirname(fileURLToPath(import.meta.url));
const script = resolve(film?.endsWith('.js') ? film : join(here, 'films', `${film}.js`));
if (!film || !existsSync(script)) { console.error('usage: film.mjs <film> [shots…] [--every n] [--workers n] [--keep]'); process.exit(1); }
const name = script.split('/').pop().replace(/\.js$/, '');
const out = join(WORK, name, every > 1 ? 'rough' : 'plates');

if (!keep || !existsSync(join(WORK, 'game'))) prepare();
const stop = await serve();
const browsers = [];
let failed = false;
try {
  // A look at the shot list, on a page of its own. `K.film` is `{ seed, extra, shots }`.
  browsers.push(await launch());
  const probe = await open(browsers[0], { scripts: [script] });
  const list = await probe.evaluate(() => Object.entries(K.film.shots).map(([k, s]) => [k, s.n]));
  const { seed, extra } = await probe.evaluate(() => ({ seed: K.film.seed, extra: K.film.extra }));
  await probe.close();
  for (const s of only) if (!list.some(([k]) => k === s)) throw new Error(`no shot called ${s}`);
  // Long shots are cut into pieces for different workers. Every piece simulates the shot from its
  // first frame and only draws its own, so the pieces join without a seam.
  const PIECE = 200;
  const jobs = list.filter(([k]) => !only.length || only.includes(k)).flatMap(([k, n]) => {
    rmSync(join(out, k), { recursive: true, force: true });
    mkdirSync(join(out, k), { recursive: true });
    const parts = every > 1 ? 1 : Math.ceil(n / PIECE);
    return Array.from({ length: parts }, (_, i) => ({ k, n, a: Math.round(n * i / parts), b: Math.round(n * (i + 1) / parts) }));
  });
  const total = jobs.length;
  while (browsers.length < Math.min(workers, total)) browsers.push(await launch());
  await Promise.all(browsers.map(async (b) => {
    for (let j; (j = jobs.shift());) {
      const t0 = Date.now();
      // A fresh game for every piece: in a long session the taxi picks a rider up, and the pin,
      // the route band and the discs all turn up in frame.
      const page = await open(b, { seed, extra, scripts: [script] });
      await page.evaluate((k) => K.shot(k), j.k);
      const meta = [];
      for (let i = 0; i < j.b; i++) {
        const r = await page.evaluate(([i, on]) => K.fr(i, on), [i, i >= j.a && i % every === 0]);
        meta.push(r.m);
        if (r.d) writeFileSync(join(out, j.k, `${String(i).padStart(4, '0')}.jpg`), Buffer.from(r.d.split(',')[1], 'base64'));
      }
      if (j.b === j.n) writeFileSync(join(out, j.k, 'meta.json'), JSON.stringify(meta));
      await page.close();
      console.log(`${j.k} ${j.a}-${j.b}  ${((Date.now() - t0) / 1000).toFixed(0)}s  (${jobs.length} left)`);
    }
  }));
  console.log(`plates in ${out}`);
} catch (e) { console.error(e.message); failed = true; }
await Promise.all(browsers.map((b) => b.close().catch(() => {})));
stop();
process.exit(failed ? 1 : 0);
