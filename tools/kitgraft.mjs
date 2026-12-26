/**
 * Grafts a new feature's nodes into the committed kit without re-baking it (docs/native.md).
 *
 *   node tools/kitgraft.mjs --names turf,turf-tracks [--url http://localhost:5199] [--kit native/RocketRides/Data/kit.bin]
 *
 * A full `tools/kit.mjs` re-bake brings in every web change since the last one, and a mesh the app
 * has no code for yet draws as a standing, unposed thing. When a port adds a pool or two and nothing
 * else, this loads the game as kit.mjs does (the same dry city, the same run), dumps the named
 * top-level nodes and their subtrees, and grafts them under a visible top-level group
 * `graft-<first name>` in the existing kit, so `kit.node(name)` finds them as it would after a bake.
 * A name the kit already has is refused: re-bake instead. The next full bake carries the same nodes
 * in the ordinary way, and nothing in the app can tell the difference.
 *
 * Needs a dev server and Playwright on NODE_PATH, as kit.mjs does.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { openGame, dumpScene, readRRSC, writeRRSC, graft } from './rrsc.mjs';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}
const base = arg('url', 'http://localhost:5199');
const kitPath = arg('kit', 'native/RocketRides/Data/kit.bin');
const names = arg('names', '').split(',').filter(Boolean);
if (!names.length) throw new Error('--names a,b: the top-level nodes to graft');

const kit = await readRRSC(kitPath);
const have = new Set(kit.header.nodes.map((n) => n.name));
const clash = names.filter((n) => have.has(n));
if (clash.length) throw new Error(`the kit already has ${clash.join(', ')}: re-bake with tools/kit.mjs instead`);

// kit.mjs's own query, so the nodes come from the same city and run the kit was baked off.
const query = `?seed=${NATIVE_CITY}&run=${NATIVE_CITY}&dev&matlite=on&msaa=off&ao=on&governor=off&fixedstep&seedrandom=1&holiday=off`;
const { browser, page } = await openGame({ base, query, width: 852, height: 393, dpr: 2, adapter: arg('adapter', 'hardware') });
await page.waitForFunction(() => window.__taxi?.traffic, null, { timeout: 240000 });
// The warm-up shows and hides the garage's room itself, so a graft has to come after it.
await page.waitForFunction(() => performance.getEntriesByName('taxi:ready').length, null, { timeout: 240000 });
await page.waitForTimeout(Number(arg('wait', '4000')));
// A pool registered with util/emptypools.js is hidden while it is empty, and a hidden mesh has no
// key. Shown for the dump and put back as it was in the graft, as kit.mjs's pools are (hidden, and
// shown by the app: Game/GameFx.swift `pose`).
const wasVisible = await page.evaluate((names) => names.map((n) => {
  const o = window.__taxi.scene.getObjectByName(n);
  const v = o?.visible ?? true;
  if (o) o.visible = true;
  return v;
}), names);
// `tree`, or a mesh that is hidden until it is wanted (the repair's cloud) would not be listed.
const keys = await dumpScene(page, { keysOnly: true, tree: true });
const want = new Set(names);
const only = keys.filter((k) => want.has(k.top)).map((k) => k.key);
const part = await dumpScene(page, { only, tree: true });
await browser.close();

const roots = names.map((name, k) => {
  const i = part.header.nodes.findIndex((n) => n.parent === -1 && n.name === name);
  if (i < 0) throw new Error(`the game has no top-level node ${name}`);
  part.header.nodes[i].visible = wasVisible[k];
  return { header: part.header, blob: part.blob, root: i };
});
const dump = { header: kit.header, blob: Buffer.from(kit.blob) };
const added = graft(dump, roots, `graft-${names[0]}`, { visible: true });
if (added < names.length) throw new Error(`grafted ${added} draws for ${names.length} names: one of them drew nothing`);
await writeRRSC(kitPath, dump.header, dump.blob);
console.log(`${kitPath}: grafted ${names.join(', ')} (${added} draws), ${(dump.blob.length / 1048576).toFixed(1)} MB blob`);
