/**
 * Photograph the robo-taxi depot mocks (depots.js) in the real game's lighting. Not the game's: looks only.
 *
 *   npx vite --port 5199 &
 *   NODE_PATH=$(npm root -g) CITY=seed=296 W=1100 H=880 VIEW="2,0,12" OPTS='{"only":"hood"}' \
 *     node tools/depotsheet/shoot.mjs /tools/depotsheet/depots.js /tmp/hood.png
 *
 * `only` is a comma list of hood, tower, well, hangar. VIEW is "x,z,zoom"; 17 is phone play zoom.
 * From tools/landmarksheet/shoot.mjs on the 4x city branch (docs/landmarks.md).
 */
import { openGame } from '../rrsc.mjs';
import { writeFileSync } from 'node:fs';
const [mod, out, extra = ''] = process.argv.slice(2);
const W = +(process.env.W || 1600), H = +(process.env.H || 1000);
let [cx, cz, zoom] = (process.env.VIEW || '10,0,40').split(',').map(Number);
const t0 = Date.now();
const { browser, page } = await openGame({ base: 'http://localhost:5199', query: '?' + (process.env.CITY ?? 'city=metro&seed=296') + '&shot=0&crt=off&edgefog=classic&holiday=off&ao=on&msaa=off&governor=off' + extra, width: W, height: H, dpr: +(process.env.DPR || 1) });
page.on('console', (m) => { if (['warning', 'error'].includes(m.type()) && !/not found on geometry/.test(m.text())) console.log('[' + m.type() + ']', m.text().slice(0, 300)); });
console.log('booted', Date.now() - t0);
await page.waitForFunction(() => document.body?.dataset?.shotReady === 'true', null, { timeout: 400000 });
console.log('shot ready', Date.now() - t0);
const r = await page.evaluate(async ({ mod, sig, more }) => { const m = await import((mod.startsWith('/') ? mod : '/tools/landmarksheet/' + mod) + '?t=' + Date.now()); return m.build(window.__taxi, { sig: sig, ...more }); }, { mod, sig: Boolean(process.env.SIG), more: JSON.parse(process.env.OPTS || '{}') });
console.log('built', JSON.stringify(r), Date.now() - t0);
const sv = await page.evaluate(() => window.__stage?.view ?? null); if (sv) { [cx, cz] = sv; } else cz += await page.evaluate(() => window.__stage?.zc ?? 0);
const proj = await page.evaluate(async ({ cx, cz, zoom, W, H }) => {
  const t = window.__taxi; const raf = () => new Promise((r) => requestAnimationFrame(() => r()));
  t.controller.cutTo(cx, cz, zoom, 0, W / H);
  for (let k = 0; k < 8; k++) { t.redraw(); await raf(); await raf(); }
  let cam = null; for (const c of [t.camera?.camera, t.camera?.object, t.camera, t.controller?.camera]) if (c?.isCamera) cam = c;
  if (!cam) return Object.keys(t).filter((k) => /cam/i.test(k));
  cam.updateMatrixWorld(true);
  const n = 96; const blob = Array.from({ length: n }, (_, k) => { const a = k / n * Math.PI * 2; const x = 150 + Math.cos(a) * 58, z = 50 + Math.sin(a) * 62; return [x + 4 * Math.sin(z * 0.12), z + 3.5 * Math.sin(x * 0.1)]; });
  return window.__stage.project ? window.__stage.project(cam, blob, W, H) : null;
}, { cx, cz, zoom, W, H });
 console.log('proj', JSON.stringify(proj).slice(0, 80));
console.log('drawn', Date.now() - t0);
const url = await page.evaluate(() => Promise.race([window.__taxi.gpuCapture(), new Promise((r) => setTimeout(() => r('data:,TIMEOUT'), 240000))]));
console.log('capture', url.slice(0, 30));
writeFileSync(out, Buffer.from(url.split(',')[1], 'base64'));
console.log('shot', Date.now() - t0);
await browser.close();
