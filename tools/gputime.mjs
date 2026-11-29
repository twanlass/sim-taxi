/**
 * What a frame costs the GPU, from the GPU's own clock — WebGPU timestamp queries, one flag set
 * per page load. Meant for a real GPU (an Apple-silicon Mac is the same tile-based family as the
 * iPhone); tools/gpucost.mjs is the SwiftShader relative of this.
 *
 *   node tools/gputime.mjs [--url http://localhost:5173/] [--frames 60] [--rounds 2] \
 *     [--flags "ao=off" "ao=on&bloom=off" ...]
 *
 * Freezes shot 0 at play zoom (`?shot=0&view=0,0,52`, 390×844 at DPR 2, `msaa=off`), then
 * redraws it `--frames` times through `__taxi.gpuTime()` (`?gputime` in main.js), which sums every
 * render pass's begin/end timestamps per frame and reports the span from the first pass's start to
 * the last one's end (a sum overcounts passes that overlap on a tile-based GPU). Rows are medians in ms. The flag sets run
 * interleaved for `--rounds` rounds, so a GPU that clocks up or warms over the run drifts every
 * row together rather than the later ones alone.
 *
 * Headless Chrome with the real adapter: it never presents (`__gpuOffscreen`, game/gpucapture.js),
 * which is exactly what a headless WebGPU page needs. The adapter is printed first — if it says
 * SwiftShader the numbers are not a GPU's.
 */
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9423;
const argv = process.argv.slice(2);
const arg = (n, f) => { const i = argv.indexOf(`--${n}`); return i !== -1 ? argv[i + 1] : f; };
const BASE = arg('url', 'http://localhost:5173/');
const FRAMES = Number(arg('frames', 60));
const ROUNDS = Number(arg('rounds', 2));
const VIEW = arg('view', '0,0,52');
const fi = argv.indexOf('--flags');
const SETS = fi === -1 ? ['ao=off', 'ao=on'] : argv.slice(fi + 1).filter((a) => !a.startsWith('--'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = await mkdtemp(join(tmpdir(), 'taxi-gputime-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=390,844', '--no-first-run', '--disable-extensions',
  '--enable-unsafe-webgpu', '--enable-dawn-features=allow_unsafe_apis', '--disable-dawn-features=timestamp_quantization',
  ...(process.env.CHROME_FLAGS ? process.env.CHROME_FLAGS.split(' ').filter(Boolean) : []),
  'about:blank',
], { stdio: 'ignore' });

let target = null;
for (let i = 0; i < 100 && !target; i++) {
  try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page'); } catch { await sleep(200); }
}
if (!target) throw new Error('chrome never came up');
const ws = new WebSocket(target.webSocketDebuggerUrl);
const pending = new Map();
let nextId = 1;
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (!m.id || !pending.has(m.id)) return;
  const { res, rej } = pending.get(m.id);
  pending.delete(m.id);
  m.error ? rej(new Error(m.error.message)) : res(m.result);
});
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = nextId++;
  pending.set(id, { res, rej });
  ws.send(JSON.stringify({ id, method, params }));
});
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Page.addScriptToEvaluateOnNewDocument', { source: 'globalThis.__gpuOffscreen = true;' });

const results = new Map(SETS.map((s) => [s, []]));
try {
  for (let round = 0; round < ROUNDS; round++) {
    for (const set of SETS) {
      const url = `${BASE}?shot=0&view=${VIEW}&msaa=off&gputime${set ? `&${set}` : ''}`;
      await send('Page.navigate', { url });
      let ready = false;
      for (let i = 0; i < 600 && !ready; i++) {
        await sleep(250);
        ready = await ev("document.body.dataset.shotReady === 'true'").catch(() => false);
      }
      await sleep(1500);
      if (round === 0 && set === SETS[0]) {
        console.log('adapter:', JSON.stringify(await ev(`(async () => {
          const a = await navigator.gpu?.requestAdapter();
          return a ? { vendor: a.info?.vendor, architecture: a.info?.architecture, description: a.info?.description,
            timestamps: a.features.has('timestamp-query') } : null;
        })()`)));
      }
      const r = await ev(`window.__taxi.gpuTime(${FRAMES})`);
      if (!r) { console.log(set, 'no timing (WebGL fallback?)'); continue; }
      results.get(set).push(r.median);
      console.log(`round ${round + 1}  ${set.padEnd(48)} span ${r.median.toFixed(3)} ms  min ${r.min.toFixed(3)} ms  (pass sum ${r.sumMedian.toFixed(3)}, ${r.passes} passes)`);
    }
  }
} finally {
  ws.close();
  chrome.kill();
  await sleep(500);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}

console.log('\nmedian of rounds (ms GPU / frame):');
const base = results.get(SETS[0]);
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
for (const [set, ms] of results) {
  if (!ms.length) continue;
  const m = med(ms);
  const d = base.length ? m - med(base) : 0;
  console.log(`  ${set.padEnd(48)} ${m.toFixed(3)}  (${d >= 0 ? '+' : ''}${d.toFixed(3)} vs first row)`);
}
