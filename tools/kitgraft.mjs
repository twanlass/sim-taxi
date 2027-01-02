/**
 * Grafts a new feature's nodes into the committed kit without re-baking it (docs/native.md).
 *
 *   node tools/kitgraft.mjs --names turf,turf-tracks [--url http://localhost:5199] [--kit native/RocketRides/Data/kit.bin]
 *     [--flags '&holiday=on']   the city flags to load with, in place of kit.mjs's dry `&holiday=off`: Santa's
 *                               run (`--names santa-run`) is only built over the holidays
 *     [--worn beanie,oil]       shop parts: each is fitted once, and a copy of `taxi-part-<id>` grafted (one mesh, as
 *                               the hats are), or of the group `taxi-<id>` if it has one, which Game/PartsMesh.swift
 *                               puts on the taxi.
 *                               `dog` brings its tongue too, and its ears and tongue go in straight, as kit.mjs has them. The rocket brings the steel trunk it is sunk in and its red hood
 *                               on it. The monster wheels are `monster-front-left` and so on, and `monster-frame` (Game/TaxiParts.swift)
 *                               (`siren` is the whole light, `taxi-siren`: its cord, its lamp and its beams)
 *     [--over]                  with --worn: the kit has the part already and its shape has changed, so it is
 *                               rewritten where it hangs on the taxi, as --swap does for a top-level node. A mesh it
 *                               no longer has stays in the kit, hidden, as `retired-...`, until the next full bake
 *     [--again]                 with --names: the kit has them, and their tree has changed, so the old ones come out first
 *     [--still]                 stop the game's frames before the dump: a pool the traffic writes every frame (the
 *                               sirens, the police car) otherwise moves between the dump's two passes and comes out with no draw
 *     [--swap drawbridge]       a web change to the shape of something the kit already has: its subtree is
 *                               rewritten in place, node for node, so the two trees must match by name and order
 *
 * A full `tools/kit.mjs` re-bake brings in every web change since the last one, and a mesh the app
 * has no code for yet draws as a standing, unposed thing. When a port adds a pool or two and nothing
 * else, this loads the game as kit.mjs does (the same dry city, the same run), dumps the named
 * top-level nodes and their subtrees, and grafts them under a visible top-level group
 * `graft-<first name>` in the existing kit, so `kit.node(name)` finds them as it would after a bake.
 * A name the kit already has is refused: re-bake instead. The next full bake carries the same nodes
 * in the ordinary way, and nothing in the app can tell the difference.
 *
 * The glove's coil, the seat's, the goose's neck, the mohawk's hair, the fez's tassel and the sombrero's balls go in straight, as kit.mjs has it, since the app bends them itself.
 *
 * Needs a dev server and Playwright on NODE_PATH, as kit.mjs does.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { openGame, NOT_PORTED, dropSubtree, standTitleWords, dumpScene, readRRSC, writeRRSC, graft, swapSubtree, compact, standRoboFleet } from './rrsc.mjs';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}
const base = arg('url', 'http://localhost:5199');
const kitPath = arg('kit', 'native/RocketRides/Data/kit.bin');
const worn = arg('worn', '').split(',').filter(Boolean);
const names = arg('names', '').split(',').filter(Boolean);
const swaps = arg('swap', '').split(',').filter(Boolean);
if (!names.length && !worn.length && !swaps.length) throw new Error('--names a,b: the top-level nodes to graft, or --swap a,b: the ones to rewrite');

const kit = await readRRSC(kitPath);
// A group that was baked with nothing in it (a feature its `=classic` had switched off) gives its name up to the real one.
kit.header.nodes.forEach((n, i) => {
  if (names.includes(n.name) && n.draw == null && !kit.header.nodes.some((c) => c.parent === i)) n.name = `${n.name}-empty`;
});
const have = new Set(kit.header.nodes.map((n) => n.name));
const refuse = (list) => {
  const clash = list.filter((n) => have.has(n));
  if (clash.length) throw new Error(`the kit already has ${clash.join(', ')}: re-bake with tools/kit.mjs instead`);
};
if (!process.argv.includes('--again')) refuse(names);

// kit.mjs's own query, so the nodes come from the same city and run the kit was baked off.
const query = `?seed=${NATIVE_CITY}&run=${NATIVE_CITY}&dev&matlite=on&msaa=off&ao=on&governor=off&fixedstep&seedrandom=1${arg('flags', '&holiday=off')}&people=classic${NOT_PORTED}`;
const { browser, page } = await openGame({ base, query, width: 852, height: 393, dpr: 2, adapter: arg('adapter', 'hardware') });
await page.waitForFunction(() => window.__taxi?.traffic, null, { timeout: 240000 });
// The warm-up shows and hides the garage's room itself, so a graft has to come after it.
await page.waitForFunction(() => performance.getEntriesByName('taxi:ready').length, null, { timeout: 240000 });
await page.waitForTimeout(Number(arg('wait', '4000')));
if (names.includes('title-words')) await standTitleWords(page);
if (names.some((n) => n.startsWith('robofleet-'))) await standRoboFleet(page);
// A part on the taxi is a triangle of nothing until it is fitted, and it hangs under the taxi: the graft wants
// it at the scene's top.
const fitted = await page.evaluate(async (ids) => {
  const { traffic, scene } = window.__taxi;
  const { dogEarGeometry, dogTongueGeometry } = await import('/src/geometry/dogears.js');
  const { crestGeometry } = await import('/src/geometry/mohawk.js');
  const { tasselGeometry } = await import('/src/geometry/fez.js');
  const { bobblesGeometry } = await import('/src/geometry/bobbles.js');
  const { gloveSpringGeometry } = await import('/src/geometry/boxingglove.js');
  const { seatSpringGeometry } = await import('/src/geometry/ejectorseat.js');
  const { gooseNeckGeometry } = await import('/src/geometry/rooftoys.js');
  const bends = {
    'taxi-part-dog-ear-left': () => dogEarGeometry(-1), 'taxi-part-dog-ear-right': () => dogEarGeometry(1),
    'taxi-part-dog-tongue': dogTongueGeometry, 'taxi-part-mohawk-crest': crestGeometry, 'taxi-part-fez-tassel': tasselGeometry,
    'taxi-part-sombrero-balls': bobblesGeometry,
  };
  // These keep their own geometry and take the straight one's corners, as in kit.mjs.
  const coils = { 'taxi-part-glove-spring': gloveSpringGeometry, 'taxi-part-seat-spring': seatSpringGeometry, 'taxi-part-goose-neck': gooseNeckGeometry };
  const taxi = scene.getObjectByName('taxi');
  // What a part puts on the taxi beside itself, and the part it has to be on with to do it.
  const besides = { jet: { on: { engine: 1 }, meshes: ['taxi-part-jet-mount', 'taxi-part-hood-rocket'] }, dog: { on: {}, meshes: ['taxi-part-dog-tongue'] },
    glove: { on: {}, meshes: ['taxi-part-glove-plate'] } };
  const called = { engine: 'motor' };
  return ids.flatMap((id) => {
    const also = besides[id] ?? { on: {}, meshes: [] };
    // The monster wheels are five meshes of one part.
    const fit = id.startsWith('monster-') ? 'monster' : id;
    traffic.setTaxiParts({ ...also.on, [fit]: 1 });
    // The group itself: a copy of its fire is not on the bloom's list, and this page is thrown away.
    const part = taxi.getObjectByName(`taxi-${id}`) ?? taxi.getObjectByName(`taxi-part-${called[id] ?? id}`).clone();
    const all = [part, ...also.meshes.map((name) => taxi.getObjectByName(name).clone())];
    traffic.setTaxiParts({ ...Object.fromEntries(Object.keys(also.on).map((k) => [k, 0])), [fit]: 0 });
    for (const p of all) {
      p.traverse((o) => {
        if (coils[o.name]) {
          const straight = coils[o.name]();
          if (o.geometry.attributes.position.count !== straight.attributes.position.count) throw new Error(`${o.name} is not fitted`);
          for (const k of ['position', 'normal']) o.geometry.attributes[k].array.set(straight.attributes[k].array);
        } else if (bends[o.name]) o.geometry = bends[o.name]();
        // Its ghost mask draws the same corners, so the app's bend has to reach it too.
        else if (bends[o.parent?.name]) o.geometry = o.parent.geometry;
      });
      p.visible = false;
      scene.add(p);
    }
    return all.map((p) => p.name);
  });
}, worn);
if (process.argv.includes('--over')) swaps.push(...fitted);
else { refuse(fitted); names.push(...fitted); }
// `tree` for the keys too: a mesh that is hidden now (a pool util/emptypools.js hides while it is
// empty, a part shown only while its event is on) has none otherwise. The graft keeps each node's
// visibility as it stands, for the app to show (Game/GameFx.swift `pose`).
if (process.argv.includes('--still')) {
  await page.evaluate(() => { window.requestAnimationFrame = () => 0; });
  await page.waitForTimeout(500);
}
const keys = await dumpScene(page, { keysOnly: true, tree: true });
const want = new Set([...names, ...swaps]);
const only = keys.filter((k) => want.has(k.top)).map((k) => k.key);
const part = await dumpScene(page, { only, tree: true });
await browser.close();

const rootOf = (name) => {
  const i = part.header.nodes.findIndex((n) => n.parent === -1 && n.name === name);
  if (i < 0) throw new Error(`the game has no top-level node ${name}`);
  return { header: part.header, blob: part.blob, root: i };
};
const dump = { header: kit.header, blob: Buffer.from(kit.blob) };
if (process.argv.includes('--again')) for (const name of names) dropSubtree(dump, name);
for (const name of swaps) {
  // Several top-level nodes of one name (the three police cruisers): each of the kit's is rewritten from the
  // game's at the same place in the order. The ones done are set aside under another name for the rest.
  const tops = (nodes) => nodes.flatMap((n, i) => (n.parent === -1 && n.name === name ? [i] : []));
  const mine = tops(dump.header.nodes);
  const theirs = tops(part.header.nodes);
  const many = mine.length > 1 && mine.length === theirs.length ? mine.length : 1;
  for (let k = 0; k < many; k++) {
    const drawn = swapSubtree(dump, rootOf(name), name, { worn: fitted.includes(name) });
    console.log(`${kitPath}: rewrote ${name} in place (${drawn} draws)`);
    if (many > 1) { dump.header.nodes[mine[k]].name = `${name}\u0000`; part.header.nodes[theirs[k]].name = `${name}\u0000`; }
  }
  if (many > 1) for (const [nodes, list] of [[dump.header.nodes, mine], [part.header.nodes, theirs]]) for (const i of list) nodes[i].name = name;
}
const added = names.length ? graft(dump, names.map(rootOf), `graft-${names[0]}`, { visible: true }) : 0;
if (added < names.length) throw new Error(`grafted ${added} draws for ${names.length} names: one of them drew nothing`);
// Counted a name at a time as well: the ambulance went in with no mesh at all, and its crew's fifty draws made up the sum.
for (const name of names) {
  const { nodes } = dump.header;
  const seen = new Set([nodes.findLastIndex((n) => n.name === name)]);
  nodes.forEach((n, i) => { if (seen.has(n.parent)) seen.add(i); });
  if (![...seen].some((i) => nodes[i].draw != null)) throw new Error(`${name} has no draw: it moved between the dump's two passes, graft it with --still`);
}
// The same shape built more than once among what this run wrote (the three cruisers' bodies) is kept once.
const mine = new Set([...names, ...swaps]);
const cut = compact(dump, { merge: (d) => mine.has(d.top) });
if (cut) console.log(`${kitPath}: cut ${(cut / 1048576).toFixed(1)} MB no draw uses`);
await writeRRSC(kitPath, dump.header, dump.blob);
if (names.length) console.log(`${kitPath}: grafted ${names.join(', ')} (${added} draws), ${(dump.blob.length / 1048576).toFixed(1)} MB blob`);
