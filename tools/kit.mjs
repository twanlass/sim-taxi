/**
 * The kit: everything the native app draws that is not the standing city (docs/native.md). The
 * whole scene as a tree of nodes with their local transforms, and every mesh the city bake does not
 * hold, hidden ones and empty instance pools included, with the look (sun, hemisphere, haze, fog,
 * grade, the uber shader's state) of a fair afternoon. The app poses the nodes from its own
 * simulation: nothing in the kit is a frozen frame.
 *
 *   node tools/kit.mjs [--url http://localhost:5199] [--out native/RocketRides/Data/kit.bin] [--list]
 *
 * Needs `node tools/bake.mjs` first (it leaves the bake's draws out by key), a dev server, and
 * Playwright on NODE_PATH. `--list` prints the tree instead of writing it.
 */
import { openGame, lookState, dumpScene, writeRRSC, readRRSC } from './rrsc.mjs';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}
const base = arg('url', 'http://localhost:5199');
const out = arg('out', 'native/RocketRides/Data/kit.bin');
const cityPath = arg('city', 'native/RocketRides/Data/city.bin');
const list = process.argv.includes('--list');
export const KIT_SEED = 71624;

const city = await readRRSC(cityPath);
// The windscreen's flash (game/windshield.js \`makeFlash\`) is parked at zero scale from the start, so
// the bake took it for standing city; the game moves it on a crash, so the kit holds it too (the
// city's copy, at zero scale, draws nothing).
const KIT_TOO = new Set(['windscreen-flash']);
const cityKeys = city.header.draws.filter((d) => !KIT_TOO.has(d.name)).map((d) => d.key);
// Shot mode's city and its frozen fair afternoon, but a real run rather than a shot: `?dev` goes
// straight past the title and the opening into one, so the run's own meshes (the markers, the HUD's
// world pieces, the pools) are built. `?hour` pins the clock where shot mode holds it.
const query = `?seed=${KIT_SEED}&run=${KIT_SEED}&dev&matlite=on&msaa=off&ao=on&governor=off&fixedstep&seedrandom=1${arg('query', '')}`;
const { browser, page } = await openGame({ base, query, width: 852, height: 393, dpr: 2, adapter: arg('adapter', 'hardware') });
await page.waitForFunction(() => window.__taxi?.traffic, null, { timeout: 240000 });
await page.waitForTimeout(Number(arg('wait', '4000')));
// The roadworks crew (game/roadwork.js `buildWorkers`) is built per zone, a minute or more into a
// run, so the scene never has a worker in it at the bake. The native app draws them by cloning this
// one (Game/Roadwork.swift `workerHolder`): the same `createPerson` call, in a hidden holder at the
// top of the scene. It is the bake's alone; the game never builds it. The hi-vis and the hard hat
// are baked into the torso's vertex colours, which is why no other figure in the kit will do.
await page.evaluate(async () => {
  const { createPerson } = await import('/src/geometry/person.js');
  const { PALETTE } = await import('/src/palette.js');
  const person = createPerson({ body: PALETTE.hiVis, hat: PALETTE.hardHat, pickable: null });
  const holder = new person.group.constructor();
  holder.name = 'roadwork-specimen-worker';
  holder.visible = false;
  holder.add(person.group);
  window.__taxi.scene.add(holder);
});
const look = await lookState(page);
// The tree sway's anchors (game/treesway.js reads \`aEntry.xy\` off the two meshes it moves, the
// props and the canopy fuzz, both standing city): runs of vertices sharing one, as
// [start, count, x, z]. A hundred-odd runs between them; the app checks the vertex counts.
const treeSway = await page.evaluate(() => {
  const out = {};
  for (const name of ['props', 'canopy-fuzz']) {
    const a = window.__taxi.scene.getObjectByName(name)?.geometry?.attributes?.aEntry;
    if (!a) continue;
    const runs = [];
    for (let i = 0; i < a.count; i++) {
      const last = runs[runs.length - 1];
      if (last && last[2] === a.getX(i) && last[3] === a.getY(i)) last[1] += 1;
      else runs.push([i, 1, a.getX(i), a.getY(i)]);
    }
    out[name] = { vertices: a.count, runs };
  }
  return out;
});
const dump = await dumpScene(page, { except: cityKeys, look, tree: true, still: true });
dump.header.treeSway = treeSway;
// The road's wear (game/roadpaint.js): the splat map the ground's shader reads, as RGBA8 after the blob.
const wear = await page.evaluate(async () => {
  const geo = await import('/src/util/geo.js');
  const tex = geo.PAINT_UNIFORMS.tRoadPaint.value;
  const d = tex.image.data;
  let bin = '';
  for (let i = 0; i < d.length; i += 0x8000) bin += String.fromCharCode.apply(null, d.subarray(i, i + 0x8000));
  return { width: tex.image.width, height: tex.image.height, linear: tex.magFilter === 1006, data: btoa(bin) };
});
if (wear.width > 1) {
  const bytes = Buffer.from(wear.data, 'base64');
  dump.header.look.roadPaint = { width: wear.width, height: wear.height, linear: wear.linear, offset: dump.blob.length };
  dump.blob = Buffer.concat([dump.blob, bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
}
await browser.close();

const h = dump.header;
if (list) {
  const depth = (n) => { let d = 0; for (let p = n.parent; p >= 0; p = h.nodes[p].parent) d += 1; return d; };
  for (const n of h.nodes) {
    const d = n.draw != null ? h.draws[n.draw] : null;
    const tag = n.baked ? ' [baked]' : d ? ` [mesh ${d.material}${d.instanced ? ` x${d.instances}/${d.capacity}` : ''}${d.hidden ? ' hidden-fx' : ''}${d.transparent ? ' transp' : ''}]` : '';
    console.log(`${'  '.repeat(depth(n))}${n.name || '·'} (${n.type})${n.visible ? '' : ' (invisible)'}${tag}`);
  }
} else {
  const header = { ...h, kind: 'kit', name: 'kit' };
  const sha = await writeRRSC(out, header, dump.blob);
  // The web's own frame at the moment of the bake, for the frozen-kit parity still (`-frozen 1`).
  if (dump.still) {
    const { writeFile, mkdir } = await import('node:fs/promises');
    await mkdir('native/RocketRides/build', { recursive: true });
    await writeFile('native/RocketRides/build/kit-web.png', Buffer.from(dump.still.split(',')[1], 'base64'));
  }
  console.log(`${out}: ${h.nodes.length} nodes, ${h.draws.length} meshes, ${h.geometries.length} geometries, ${(dump.blob.length / 1e6).toFixed(1)} MB, sha256 ${sha.slice(0, 12)}`);
}
