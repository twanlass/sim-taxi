/**
 * Run a script inside the filming copy of the game and print what it returns: finding a stretch of
 * road that shows the feature, or sweeping test cases for a number to put on screen.
 *
 *   node tools/breakdown/probe.mjs sweep.js [--keep]
 *
 * The file is the body of an async function with `K` (the page kit) and `__taxi` in scope. Return
 * `{ log, shots }`; `shots` are data URLs (`K.frame(cam)`, `K.min(cam)`) and land beside the log.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { prepare, serve, launch, open, WORK } from './studio.mjs';

const file = process.argv[2];
if (!file) { console.error('usage: probe.mjs <script.js> [--keep]'); process.exit(1); }
if (!process.argv.includes('--keep') || !existsSync(join(WORK, 'game'))) prepare();
const stop = await serve();
const b = await launch();
let failed = false;
try {
  const page = await open(b);
  const r = await page.evaluate(`(async () => {${readFileSync(file, 'utf8')}\n})()`);
  mkdirSync(join(WORK, 'probe'), { recursive: true });
  r?.shots?.forEach((d, i) => { const f = join(WORK, 'probe', `${i}.jpg`); writeFileSync(f, Buffer.from(d.split(',')[1], 'base64')); console.log(f); });
  console.log(JSON.stringify(r?.log ?? null, null, 1));
} catch (e) { console.error(e.message); failed = true; }
await b.close(); stop(); process.exit(failed ? 1 : 0);
