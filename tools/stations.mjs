/**
 * The parity stations (docs/native.md): named, frozen frames the web and the app both draw.
 *
 *   node tools/stations.mjs --url http://localhost:5199 [--only city,river] [--look bare] [--adapter hardware] [--out native/RocketRides/stations]
 *
 * A station is a shot-mode framing (util/shot.js `SHOTS`, which pins the city and run seeds, warms
 * the sim to a set moment and freezes it) under the phone's renderer tier with occlusion on, drawn
 * by the WebGPU renderer headless at 852x393 points, 2x. For each one this writes, into
 * `<out>/<name>/`:
 *
 *   web.png      the web renderer's own frame
 *   station.bin  an RRSC file holding the camera, sun, hemisphere and clock, and every draw
 *                that is *not* in the city bake (tools/bake.mjs): the frozen movers and effects.
 *
 * The app draws `city.bin` plus `station.bin` (`-station <dir> -still <png>`), and
 * tools/paritysheet.py scores the two pictures. The station also counts how many of the bake's
 * draws it found in its own scene. Fewer than all means shot mode built a different city from the
 * bake, and the comparison would be measuring that rather than the renderer.
 *
 * `--look <rung>` draws the same stations with layers of the look switched off on the web, through
 * the game's own `?<feature>=classic` toggles (`LOOKS` below), and writes `web-<rung>.png` and
 * `station-<rung>.bin` beside the full ones. The app follows what the station's header says is on,
 * so the port can be brought to parity a layer at a time.
 *
 * Station files are test data: they live outside the app bundle and are git-ignored.
 */
import { openGame, lookState, dumpScene, writeRRSC, readRRSC, writeDataUrl } from './rrsc.mjs';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const base = arg('url', 'http://localhost:5173');
const outDir = arg('out', 'native/RocketRides/stations');
const cityPath = arg('city', 'native/RocketRides/Data/city.bin');

// Four framings that between them hold most of the look. Two are wide: the whole island (sky,
// edge fog, the cloud ring, every building) and the river with its bridges (water, the
// drawbridge). Two are close: the depot (glass, lamps, car paint, the taxi) and the duck pond
// (grass, trees, still water). At 852 points wide the island fills a shot's frame at every
// play-zoom framing, so `depot-far` and `pond-far` were near-copies of `city`.
export const STATIONS = [
  { name: 'city', shot: 0 },
  { name: 'river', shot: 14 },
  { name: 'depot', shot: 34 },
  { name: 'pond', shot: 30 },
];

// Close-ups on one vehicle each, for the paint (util/gpupaint.js) and its rim line: a shot's frozen
// frame with the camera cut onto the first visible mesh of `cut` (an instance pool's instance
// `instance`, else the mesh itself), `zoom` units high. Not in the default set: `--only` names them.
export const CLOSE_STATIONS = [
  { name: 'taxi-close', shot: 0, cut: ['taxi'], zoom: 7 },
  { name: 'car-close', shot: 0, cut: ['cars'], instance: 'nearest', zoom: 7 },
  { name: 'truck-close', shot: 7, cut: ['trucks'], instance: 'nearest', zoom: 9 },
  { name: 'cop-close', shot: 7, cut: ['police-cruiser-body', 'carPoliceCab'], instance: 'nearest', zoom: 7 },
];

// The rungs of the ladder, barest first. Each names the web toggles that take layers off.
export const LOOKS = {
  full: '',
  // Lighting, shadows, the haze and the sky alone.
  bare: '&crt=classic&bloom=off&grade=classic&rim=off&ao=off&edgefog=classic&painterly=classic',
};
const lookName = arg('look', 'full');
// `--adapter hardware` draws the web's stills on this machine's GPU instead of SwiftShader. On the
// Mac that is the reference that means something: the game's noise is a `fract(sin(x) * 43758)`
// hash, and a sine that differs in its fifth decimal place gives a different hash, so SwiftShader's
// fog bank and Apple's share a shape and none of their billows (measured: 4.7/255 of the city
// station's 7.7 was the bank alone). The iOS Simulator draws on the Mac's GPU, so this is the pair
// whose differences are the port's.
const adapter = arg('adapter', 'swiftshader');
if (!(lookName in LOOKS)) throw new Error(`--look: one of ${Object.keys(LOOKS).join(', ')}`);
const suffix = lookName === 'full' ? '' : `-${lookName}`;

const only = arg('only', '') ? arg('only', '').split(',') : null;
const city = await readRRSC(cityPath);
const cityKeys = city.header.draws.map((d) => d.key);

for (const st of [...STATIONS, ...CLOSE_STATIONS].filter((s) => (only ? only.includes(s.name) : !s.cut))) {
  const t0 = Date.now();
  const query = `?shot=${st.shot}&matlite=on&msaa=off&ao=on&governor=off&fixedstep&seedrandom=1&holiday=off&people=classic${NOT_PORTED}${LOOKS[lookName]}`;
  const { browser, page } = await openGame({ base, query, width: 852, height: 393, dpr: 2, adapter });
  await page.waitForFunction(() => document.body.dataset.shotReady, null, { timeout: 240000 });
  // Shot mode draws once and stops; give the offscreen frame time to land before reading it.
  await page.waitForTimeout(3000);
  if (st.cut) {
    // The cut (`controller.cutTo`, as the replay's jump cuts), then a redraw now and one two frames
    // later: three redraws the sun's map at most once a frame (main.js, the shot's second render).
    const at = await page.evaluate(async ({ cut, instance, rank = 0, zoom }) => {
      const t = window.__taxi;
      const visible = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
      let found = null;
      for (const name of cut) {
        const o = t.scene.getObjectByName(name);
        if (!o || !visible(o) || (o.isInstancedMesh && o.count === 0)) continue;
        o.updateWorldMatrix(true, false);
        const p = new o.position.constructor();
        if (o.isInstancedMesh) {
          // The instance nearest the middle of the island (well inside the edge fog), or the
          // `rank`-th nearest where the nearest is hidden behind something.
          const m = new o.matrixWorld.constructor();
          const seen = [];
          for (let i = 0; i < o.count; i++) {
            o.getMatrixAt(i, m);
            m.premultiply(o.matrixWorld);
            const q = new o.position.constructor().setFromMatrixPosition(m);
            // A parked slot is scaled to nothing at the origin.
            if (new o.position.constructor().setFromMatrixColumn(m, 0).lengthSq() < 1e-6) continue;
            if (instance === 'nearest' || i === instance) seen.push({ d: Math.hypot(q.x, q.z), q });
          }
          seen.sort((a, b) => a.d - b.d);
          const pick = seen[Math.min(rank, seen.length - 1)];
          if (!pick) continue;
          p.copy(pick.q);
        } else {
          o.getWorldPosition(p);
        }
        found = { name, x: p.x, z: p.z };
        break;
      }
      if (!found) return null;
      t.controller.cutTo(found.x, found.z, zoom, t.controller.state.yaw, innerWidth / innerHeight);
      t.redraw();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      t.redraw();
      await new Promise((r) => requestAnimationFrame(r));
      return found;
    }, st);
    if (!at) throw new Error(`${st.name}: none of ${st.cut.join(', ')} is in shot ${st.shot}`);
    console.log(`${st.name}: cut onto ${at.name} at (${at.x.toFixed(2)}, ${at.z.toFixed(2)})`);
    await page.waitForTimeout(1000);
  }
  const present = new Set((await dumpScene(page, { keysOnly: true })).map((d) => d.key));
  const found = cityKeys.filter((k) => present.has(k)).length;
  const missing = city.header.draws.filter((d) => !present.has(d.key)).map((d) => `${d.top}/${d.name}`);
  const look = await lookState(page);
  const dump = await dumpScene(page, { except: cityKeys, still: true, look });
  await browser.close();
  const dir = `${outDir}/${st.name}`;
  const header = { ...dump.header, kind: 'station', name: st.name, shot: st.shot, look: { ...dump.header.look, rung: lookName }, cityFound: found, cityDraws: cityKeys.length,
    // The bake's draws this frame does not have (a rung with a layer off can build a city part differently): the app leaves them out.
    cityMissing: cityKeys.filter((k) => !present.has(k)) };
  await writeRRSC(`${dir}/station${suffix}.bin`, header, dump.blob);
  if (dump.still) await writeDataUrl(`${dir}/web${suffix}.png`, dump.still);
  const ok = found === cityKeys.length || lookName !== 'full';
  console.log(`${st.name}: ${dump.header.draws.length} mover/effect draws, city ${found}/${cityKeys.length}${ok ? '' : ` MISMATCH (not in this frame: ${missing.join(', ')})`}, ` +
    `hour ${dump.header.station?.hour?.toFixed(2)}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
