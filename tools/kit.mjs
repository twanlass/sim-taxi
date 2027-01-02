/**
 * The kit: everything the native app draws that is not the standing city (docs/native.md). The
 * whole scene as a tree of nodes with their local transforms, and every mesh the city bake does not
 * hold, hidden ones and empty instance pools included, with the look (sun, hemisphere, haze, fog,
 * grade, the uber shader's state) of a fair afternoon. The app poses the nodes from its own
 * simulation: nothing in the kit is a frozen frame.
 *
 *   node tools/kit.mjs [--url http://localhost:5199] [--out native/RocketRides/Data/kit.bin] [--list] [--nosnow]
 *
 * `--nosnow` leaves out the snow's and the holidays' cities (the `cityVariants` grafts below), which
 * load the game three more times.
 *
 * `--nostill` skips the picture of the web's own frame (`build/kit-web.png`): on a cloud box's software adapter the
 * capture can wait for good (2026-12-31).
 *
 * Needs `node tools/bake.mjs` first (it leaves the bake's draws out by key), a dev server, and
 * Playwright on NODE_PATH. `--list` prints the tree instead of writing it.
 */
import { NATIVE_CITY } from './nativecity.mjs';
import { openGame, foldBenches, layFlagFlat, standTitleWords, standRoboFleet, NOT_PORTED, lookState, dumpScene, writeRRSC, readRRSC, graft } from './rrsc.mjs';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}
const base = arg('url', 'http://localhost:5199');
const out = arg('out', 'native/RocketRides/Data/kit.bin');
const cityPath = arg('city', 'native/RocketRides/Data/city.bin');
const list = process.argv.includes('--list');
export const KIT_SEED = NATIVE_CITY;

const city = await readRRSC(cityPath);
// The windscreen's flash (game/windshield.js \`makeFlash\`) is parked at zero scale from the start, so
// the bake took it for standing city; the game moves it on a crash, so the kit holds it too (the
// city's copy, at zero scale, draws nothing).
const KIT_TOO = new Set(['windscreen-flash']);
const cityKeys = city.header.draws.filter((d) => !KIT_TOO.has(d.name)).map((d) => d.key);
// Every bake draw, the kit-too ones included: the Snow Day pass compares against the whole bake, so
// the windscreen's flash is the same draw on both days and is neither grafted nor hidden.
const cityKeySet = new Set(city.header.draws.map((d) => d.key));
// Shot mode's city and its frozen fair afternoon, but a real run rather than a shot: `?dev` goes
// straight past the title and the opening into one, so the run's own meshes (the markers, the HUD's
// world pieces, the pools) are built. `?hour` pins the clock where shot mode holds it.
const query = `?seed=${KIT_SEED}&run=${KIT_SEED}&dev&matlite=on&msaa=off&ao=on&governor=off&fixedstep&seedrandom=1&people=classic${NOT_PORTED}${arg('query', '')}`;
// The dry, undressed city the bake holds: the holiday dressing goes by the calendar (util/shot.js
// `getHoliday`), so a bake in December would otherwise dress it. The dressed cities are the grafts below.
const dryQuery = `${query}&holiday=off`;
const { browser, page } = await openGame({ base, query: dryQuery, width: 852, height: 393, dpr: 2, adapter: arg('adapter', 'hardware') });
await page.waitForFunction(() => window.__taxi?.traffic, null, { timeout: 240000 });
// The warm-up shows and hides the garage's room itself, so the bake reads the scene after it.
await page.waitForFunction(() => performance.getEntriesByName('taxi:ready').length, null, { timeout: 240000 });
await foldBenches(page);
await layFlagFlat(page);
await standTitleWords(page);
await standRoboFleet(page);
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
// The garage's parts for the taxi (geometry/taxi.js `buildUpgrades`) are a triangle of nothing until they
// are bought, and the hood takes a hole for the motor. All four are put on once, so the hidden
// meshes hold their shapes, and taken off again; the hood with the hole stays as `taxi-bonnet-cut`,
// hidden beside the plain one, since the app shows and hides nodes (Game/TaxiParts.swift).
await page.evaluate(() => {
  const { traffic, scene } = window.__taxi;
  const on = (n) => traffic.setTaxiParts({ bar: n, engine: n, tyres: n, cham: 0 });
  on(1);
  const plain = scene.getObjectByName('taxi').getObjectByName('taxi-bonnet-chequer');
  const cut = plain.clone();
  on(0);
  if (cut.geometry === plain.geometry) throw new Error('kit: the hood has no cut for the motor');
  cut.name = 'taxi-bonnet-cut';
  cut.visible = false;
  plain.parent.add(cut);
});
// The rest of the shop's parts (Game/PartsMesh.swift), the same way. The hats go on first, by themselves:
// a hat hangs off whatever is on the roof, and the app wants it on the bare one. Two things differ from the
// web's: the glove's coil, the seat's, the goose's neck and the dog's ears and tongue and the mohawk's hair, the fez's tassel and the sombrero's balls are put back straight, as they are built, since the app
// bends them itself, and an arc's eight bolts are a node each, where the web draws a run of one geometry.
await page.evaluate(async () => {
  const { traffic, scene, magnet, ejector } = window.__taxi;
  const { gloveSpringGeometry } = await import('/src/geometry/boxingglove.js');
  const { seatSpringGeometry } = await import('/src/geometry/ejectorseat.js');
  const { gooseNeckGeometry } = await import('/src/geometry/rooftoys.js');
  const { dogEarGeometry, dogTongueGeometry } = await import('/src/geometry/dogears.js');
  const { crestGeometry } = await import('/src/geometry/mohawk.js');
  const { tasselGeometry } = await import('/src/geometry/fez.js');
  const { bobblesGeometry } = await import('/src/geometry/bobbles.js');
  const { markEmissive } = await import('/src/game/bloom.js');
  const taxi = scene.getObjectByName('taxi');
  const hats = ['sombrero', 'beanie', 'cowboy', 'dog', 'mohawk', 'fez', 'burger'];
  const all = { monster: 1, glove: 1, magnet: 1, oil: 1, eject: 1, spoiler: 1, engine: 1, jet: 1, goose: 1, disco: 1, skis: 1, paint: 1 };
  const none = Object.fromEntries([...Object.keys(all), ...hats].map((k) => [k, 0]));
  for (const id of [...hats, 'siren']) traffic.setTaxiParts({ ...none, [id]: 1 });
  traffic.setTaxiParts({ ...none, ...all });
  traffic.setTaxiParts(none);
  for (const id of hats) if (taxi.getObjectByName(`taxi-part-${id}`).parent !== taxi) throw new Error(`kit: the ${id} is not on the roof`);
  for (const [name, make] of [['taxi-part-glove-spring', gloveSpringGeometry], ['taxi-part-seat-spring', seatSpringGeometry],
    ['taxi-part-goose-neck', gooseNeckGeometry], ['taxi-part-dog-ear-left', () => dogEarGeometry(-1)],
    ['taxi-part-dog-ear-right', () => dogEarGeometry(1)], ['taxi-part-dog-tongue', dogTongueGeometry], ['taxi-part-mohawk-crest', crestGeometry], ['taxi-part-fez-tassel', tasselGeometry], ['taxi-part-sombrero-balls', bobblesGeometry]]) {
    const bent = taxi.getObjectByName(name).geometry;
    const straight = make();
    if (bent.attributes.position.count !== straight.attributes.position.count) throw new Error(`kit: ${name} is not fitted`);
    for (const k of ['position', 'normal']) bent.attributes[k].array.set(straight.attributes[k].array);
  }
  for (const arc of [magnet.zap, magnet.beam]) {
    const { boltLength } = arc.geometry.userData;
    const { index } = arc.geometry;
    if (!boltLength || index.count % boltLength) throw new Error(`kit: ${arc.name} has no bolts`);
    for (let n = 0; n * boltLength < index.count; n++) {
      // Its own vertices only: the arc's eight are laid one after another, so a bolt is a run of them.
      const run = Array.from(index.array.subarray(n * boltLength, (n + 1) * boltLength));
      const from = Math.min(...run);
      const to = Math.max(...run) + 1;
      const bolt = new arc.constructor(new arc.geometry.constructor(), arc.material);
      for (const [k, a] of Object.entries(arc.geometry.attributes)) {
        bolt.geometry.setAttribute(k, new a.constructor(a.array.slice(from * a.itemSize, to * a.itemSize), a.itemSize));
      }
      bolt.geometry.setIndex(run.map((i) => i - from));
      bolt.name = `${arc.name}-${n}`;
      bolt.position.copy(arc.position);
      bolt.visible = false;
      markEmissive(bolt, 'flame');
      arc.parent.add(bolt);
    }
    arc.removeFromParent();
  }
  // The ejected rider's flame hangs off whoever is flying, and off nobody until then.
  const flame = ejector.flame[0].parent;
  flame.visible = false;
  scene.add(flame);
  // The air behind them has no shape until somebody flies. The app lays it out itself, by the order of its
  // corners, so any triangles will do here as long as they are triangles.
  const { position } = ejector.stream.geometry.attributes;
  for (let i = 0; i < position.count; i++) position.setXYZ(i, Math.floor(i / 5), i % 5, (i % 5) ** 2 * 0.1);
  ejector.stream.geometry.computeVertexNormals();
});
// A café table swaps its geometry for one without stools once it is hit, and a bench for one without slats
// (`after` in game/streetprops.js). The app shows and hides nodes, so each gets the bare one beside it, hidden.
await page.evaluate(() => {
  for (const p of window.__taxi.street.streetProps.props) {
    if (!p.after) continue;
    const spent = p.body.clone();
    spent.geometry = p.after;
    spent.name = `streetprop-${p.kind}-spent`;
    spent.visible = false;
    p.holder.add(spent);
  }
});
// The rink's skaters (game/rink.js) are a Snow Day's, so the scene never has one at the bake. Each is
// `createPerson` in one of five coats and one of five heads of hair, and the colours are baked into
// the torso's vertices, so the app draws a skater by cloning the specimen in its coat and hair
// (Game/SnowDay.swift): all 25 here, in hidden holders under `rink-specimens`, and an empty
// `rink-skaters` group for the clones to go under, as the web's skaters do.
await page.evaluate(async () => {
  const { createPerson } = await import('/src/geometry/person.js');
  const { PALETTE } = await import('/src/palette.js');
  // game/rink.js COATS and HAIR, in its order.
  const coats = ['skaterCoatA', 'skaterCoatB', 'skaterCoatC', 'skaterCoatD', 'skaterCoatE'];
  const hair = ['#2E2520', '#6B4A33', '#B8863B', '#1C1A1A', '#8C5A3C'];
  const { scene } = window.__taxi;
  // three's Group, without importing three a second time into the page.
  const GroupOf = createPerson({ pickable: null }).group.constructor;
  const make = () => new GroupOf();
  const specimens = make();
  specimens.name = 'rink-specimens';
  specimens.visible = false;
  coats.forEach((coat, c) => hair.forEach((h, k) => {
    const person = createPerson({ body: PALETTE[coat], legs: PALETTE.skaterTrousers, hair: h, pickable: null });
    const holder = make();
    holder.name = `rink-specimen-${c}-${k}`;
    holder.add(person.group);
    specimens.add(holder);
  }));
  // The girls of the free-skating rink (game/rink.js `createFreeRink`, 2026-12-22): a skating dress
  // in the coat, tights, long hair or a ponytail and earmuffs, white or pink — every combination,
  // as `rink-girl-<coat>-<hair>-<hairdo>-<muffs>` (Game/Rink.swift `bind`).
  const muffs = ['earmuffWhite', 'earmuffPink'];
  coats.forEach((coat, c) => hair.forEach((h, k) => ['long', 'ponytail'].forEach((hairdo, d) => muffs.forEach((muff, m) => {
    const person = createPerson({
      body: PALETTE[coat], legs: PALETTE.skaterTights, hair: h, pickable: null, hairdo, skirt: true, earmuffs: PALETTE[muff],
    });
    const holder = make();
    holder.name = `rink-girl-${c}-${k}-${d}-${m}`;
    holder.add(person.group);
    specimens.add(holder);
  }))));
  // Twenty-five people are twenty-five copies of the same limbs and kits: only the torso (coat and
  // hair) and the arms (coat) differ. The dump writes a geometry once however many meshes share it,
  // so the copies are pointed at one geometry each, which takes the specimens from 8 MB to well
  // under one.
  const shared = new Map();
  specimens.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    const sig = ['position', 'normal', 'color'].map((k) => (g.attributes[k] ? Array.from(g.attributes[k].array).join(',') : '')).join('|')
      + `|${g.index ? Array.from(g.index.array).join(',') : ''}`;
    if (shared.has(sig)) o.geometry = shared.get(sig); else shared.set(sig, g);
  });
  scene.add(specimens);
  const skaters = make();
  skaters.name = 'rink-skaters';
  scene.add(skaters);
});
const look = await lookState(page);
// The tree sway's anchors (game/treesway.js reads \`aEntry.xy\` off the two meshes it moves, the
// props and the canopy fuzz, both standing city): runs of vertices sharing one, as
// [start, count, x, z]. A hundred-odd runs between them; the app checks the vertex counts.
const treeSway = await swayRuns(page);
// The switched lights' own `aLitAt` and `aLitXZ` (game/citylights.js: the lit panes, the lamp heads,
// the depot's office, the lamps' pools; one value per vertex, per instance for the pools), as runs of
// [start, count, at, x, z]. The dump keeps position, normal, colour, uv and aMat only, and the app
// first rebuilt these from the geometry with a hashed threshold in the punched panes' range: that
// lit the wrong panes, and a Snow Day's level (SNOW_DARK 0.42) lit whole shop fronts at noon where
// the web's own draws left them dark.
const litRuns = await page.evaluate(() => {
  const out = {};
  for (const name of ['litWindows', 'lampHeads', 'depotWindows', 'lampPools']) {
    const g = window.__taxi.scene.getObjectByName(name)?.geometry;
    const at = g?.attributes?.aLitAt;
    const xz = g?.attributes?.aLitXZ;
    if (!at || !xz) continue;
    const runs = [];
    for (let i = 0; i < at.count; i++) {
      const last = runs[runs.length - 1];
      const v = [at.getX(i), xz.getX(i), xz.getY(i)];
      if (last && last[2] === v[0] && last[3] === v[1] && last[4] === v[2]) last[1] += 1;
      else runs.push([i, 1, ...v]);
    }
    out[name] = { vertices: at.count, runs };
  }
  return out;
});
const dump = await dumpScene(page, { except: cityKeys, look, tree: true, still: !process.argv.includes('--nostill') });
dump.header.treeSway = treeSway;
dump.header.litRuns = litRuns;
const baseSigs = await signatures(page);
// The bake records no blending (rrsc.mjs writes it for the kit only, so the city's bake and its hash
// are untouched), and the billboard's lamp beams are standing city and additive: blended as ordinary
// transparents, their black far ends drew as solid black cones. Every bake draw that is not normal
// blending, by key, for the renderer to read over the bake's (Render/Renderer.swift).
dump.header.cityBlending = Object.fromEntries(baseSigs.filter((m) => cityKeySet.has(m.key) && m.blending !== 1).map((m) => [m.key, m.blending]));
// Likewise the bake's draws whose emissive is mapped by their own colour map (the billboard's poster:
// its art glows at POSTER_GLOW). Drawn flat, the emissive washed the whole poster pale.
dump.header.cityEmissiveMap = baseSigs.filter((m) => cityKeySet.has(m.key) && m.emissiveMapped).map((m) => m.key);
// And the bloom: the bake runs with it off and says 0 for every mesh, so the glowing billboards
// (city/glowboard.js) had no halo in the app.
dump.header.cityBloom = Object.fromEntries(baseSigs.filter((m) => cityKeySet.has(m.key) && m.bloom > 0 && m.name.startsWith('billboard-')).map((m) => [m.key, m.bloom]));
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

// --- The other cities: the snow and the holidays ------------------------------------------------------
// The bake holds the dry, undressed city. Two things build a different standing city, and they are
// independent: the snow (Story's Sunday, `?snow`: green crowns rather than autumn's, `getFall`, and
// the buildings' colours) and the holiday dressing (December and January by the device's month,
// util/shot.js `getHoliday`: the fir where the statue stood, `setHoliday`, the pond frozen into a rink
// with boards round it, and the holiday lights). So there are four cities, and the kit carries the
// three that are not the bake as differences: the same page loaded with each pair of flags, every
// standing mesh compared with the bake by key and by content (colours, the uber layer, the material),
// and what differs grafted in under a hidden top-level group the app shows for that city
// (Game/SnowDay.swift). The bake's draws each replaces are its `hides`, which the renderer leaves out
// while that city stands (`cityVariants`).
//
// The holiday lights (and the taxi's Santa hat) are the same on a dry and a snowy holiday, so they are
// grafted once each, under `holiday-dressing` and `taxi-santa-hat`, rather than once per city: the
// check below says so if they ever differ.
const VARIANTS = [
  { name: 'snowday', flags: '&snow&holiday=on' },
  { name: 'holiday', flags: '&holiday=on' },
  { name: 'snowonly', flags: '&snow&holiday=off' },
];
if (!process.argv.includes('--nosnow')) {
  dump.header.cityVariants = {};
  let lightsSig = null;
  for (const v of VARIANTS) {
    const vPage = await openGame({ base, query: `${query}${v.flags}`, width: 852, height: 393, dpr: 2, adapter: arg('adapter', 'hardware') });
    await vPage.page.waitForFunction(() => window.__taxi?.traffic, null, { timeout: 240000 });
    await foldBenches(vPage.page);
    await vPage.page.waitForTimeout(Number(arg('wait', '4000')));
    const vSigs = await signatures(vPage.page);
    const baseContent = new Map(baseSigs.filter((m) => cityKeySet.has(m.key)).map((m) => [m.key, m.content]));
    const vContent = new Map(vSigs.map((m) => [m.key, m.content]));
    const same = [...cityKeySet].filter((k) => vContent.has(k) && baseContent.has(k) && vContent.get(k) === baseContent.get(k));
    const sameSet = new Set(same);
    const hides = [...cityKeySet].filter((k) => !sameSet.has(k));
    const hiddenNames = new Set(city.header.draws.filter((d) => !sameSet.has(d.key)).map((d) => d.name));
    // The bulbs' twinkle is a grey scalar on each set's material (`holidayLights.update`): caught at 1,
    // so the app's node tint is the web's scalar itself (Game/SnowDay.swift). The twinkle is stopped
    // first: it runs every frame on a dry holiday as on a snowy one, and the frames between here and
    // the dump would otherwise set the scalar back to wherever the clock had it.
    await vPage.page.evaluate(() => {
      const lights = window.__taxi.holidayLights;
      if (lights) lights.update = () => {};
      // The star's turn likewise, from rest: the app sets its yaw every frame (`holidayStarYaw`).
      lights?.star?.rotation.set(0, 0, 0);
      for (const m of window.__taxi.scene.getObjectByName('holiday-lights')?.children ?? []) {
        if (m.name.startsWith('holiday-bulbs-')) m.material.color.setScalar(1);
      }
    });
    // This city's own props and canopy fuzz are other meshes than the bake's (the fir, green crowns),
    // so their sway anchors are their own: the app's grafted copies sway by these.
    const vSway = await swayRuns(vPage.page);
    // The taxi's Santa hat (geometry/santahat.js), grafted below on its own: its pose at rest is a
    // fresh hat's (`createSantaHat` before its first update: no lean, no sway, no squash), which is
    // what a car that has not been stepped wears (the New Move clip's stand-in, as the web's own
    // fresh `createTaxiMesh`); the game's taxi steps it from there (Game/SantaHat.swift).
    await vPage.page.evaluate(() => {
      const hat = window.__taxi.traffic.taxiGroup.getObjectByName('santaHat');
      if (!hat) return;
      const body = hat.children[0];
      body.scale.set(1, 1, 1);
      body.children.find((c) => !c.isMesh)?.rotation.set(0, 0, 0);
    });
    const vDump = await dumpScene(vPage.page, { except: same, tree: true });
    // The lights' meshes, keyed and coloured, to check they are one set across the holiday cities.
    const sig = (await signatures(vPage.page, 'holiday-lights')).map((m) => `${m.key}|${m.content}`).sort().join(',');
    await vPage.browser.close();
    const sh = vDump.header;
    const roots = [];
    let lightsAt = -1;
    sh.nodes.forEach((n, i) => {
      if (n.parent !== -1) return;
      if (n.name === 'holiday-lights') { lightsAt = i; return; }
      if (n.draw == null) return;
      const d = sh.draws[n.draw];
      if ((cityKeySet.has(d.key) && !sameSet.has(d.key)) || (!cityKeySet.has(d.key) && hiddenNames.has(d.name))) roots.push(i);
    });
    // A replaced draw nested under a group would need its world matrix carried over; none is.
    for (const d of city.header.draws.filter((x) => !sameSet.has(x.key))) {
      if (d.top !== d.name) console.warn(`${v.name}: ${d.name} (under ${d.top}) differs in this city and is not a top-level mesh: left as the dry day's`);
    }
    const blob = vDump.blob;
    const added = graft(dump, roots.map((i) => ({ header: sh, blob, root: i })), v.name);
    // A mesh this city shares with the bake sways by the bake's own anchors.
    const own = new Set(roots.map((i) => sh.draws[sh.nodes[i].draw].name));
    dump.header.cityVariants[v.name] = { hides, treeSway: Object.fromEntries(Object.entries(vSway).filter(([name]) => own.has(name))) };
    if (lightsAt >= 0) {
      if (lightsSig === null) {
        lightsSig = sig;
        graft(dump, [{ header: sh, blob, root: lightsAt }], 'holiday-dressing');
        // The hat under a hidden top-level `taxi-santa-hat` of its own, its anchor's transform the one
        // it has on the taxi; Game/TaxiMesh.swift clones it onto the kit's taxi (and so onto every copy).
        const hatAt = sh.nodes.findIndex((n) => n.name === 'santaHat');
        if (hatAt >= 0) graft(dump, [{ header: sh, blob, root: hatAt }], 'taxi-santa-hat');
        else console.warn(`${v.name}: the taxi wears no santaHat (?santahat=classic?): the app's taxi goes bare`);
        // Santa's off-duty event (game/santarun.js), built only over the holidays and posed by
        // Game/SantaRun.swift: shown whole, its own parts hidden until the event is on.
        const runAt = sh.nodes.findIndex((n) => n.parent === -1 && n.name === 'santa-run');
        if (runAt >= 0) graft(dump, [{ header: sh, blob, root: runAt }], 'graft-santa-run', { visible: true });
        else console.warn(`${v.name}: no santa-run (?santaevent=classic?): the app's Santa event has no meshes`);
      } else if (sig !== lightsSig) {
        console.warn(`${v.name}: the holiday lights differ from the first holiday city's: the app draws the first's in both`);
      }
    }
    console.log(`${v.name}: ${added} draws grafted (${roots.map((i) => sh.nodes[i].name).join(', ')}), ${hides.length} bake draws hidden (${[...hiddenNames].join(', ')})${lightsAt >= 0 ? ', with the holiday lights' : ''}`);
  }
}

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

/** The tree sway's anchors on `page` (above): `{ name: { vertices, runs } }`. */
async function swayRuns(page) {
  return page.evaluate(() => {
    const out = {};
    for (const name of ['props', 'river-sandbar', 'canopy-fuzz']) {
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
}

/**
 * Every mesh's key (tools/rrsc.mjs `keyOf`: geometry and matrices) and its content: what the key
 * leaves out and a Snow Day changes, the vertex colours, the uber layer's ids, the material. With
 * `under`, only the meshes under the node of that name.
 */
async function signatures(page, under = null) {
  return page.evaluate(async (under) => {
    const { scene } = window.__taxi;
    scene.updateMatrixWorld(true);
    const { BLOOM_INTENSITY, emissiveList } = await import('/src/game/bloom.js');
    const { glowState } = await import('/src/game/gpubloom.js');
    const marked = emissiveList();
    const bloomOf = (o) => (marked.has(o) ? (BLOOM_INTENSITY[o.userData.bloomKind] ?? 1) * glowState.intensity : 0);
    const fnv = (h, arr) => {
      const u = new Uint32Array(arr.buffer, arr.byteOffset, arr.byteLength >> 2);
      let a = h[0], b = h[1];
      for (let i = 0; i < u.length; i++) {
        a = Math.imul(a ^ u[i], 16777619) >>> 0;
        b = Math.imul(b ^ (u[i] + i), 2246822519) >>> 0;
      }
      return [a, b];
    };
    const rounded = (els) => Float32Array.from(els, (v) => Math.round(v * 1e4) / 1e4);
    const hex = (h) => h[0].toString(16).padStart(8, '0') + h[1].toString(16).padStart(8, '0');
    const out = [];
    const root = under ? scene.getObjectByName(under) : scene;
    if (!root) return [];
    root.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh) return;
      const g = o.geometry;
      if (!g.attributes.position?.count) return;
      let h = [2166136261, 84696351];
      h = fnv(h, Float32Array.from(g.attributes.position.array));
      if (g.attributes.normal) h = fnv(h, Float32Array.from(g.attributes.normal.array));
      if (g.index) h = fnv(h, Uint32Array.from(g.index.array));
      h = fnv(h, rounded(o.matrixWorld.elements));
      if (o.isInstancedMesh) h = fnv(h, rounded(o.instanceMatrix.array.subarray(0, o.count * 16)));
      let c = [2166136261, 84696351];
      for (const name of ['color', 'aMat', 'uv']) if (g.attributes[name]) c = fnv(c, Float32Array.from(g.attributes[name].array));
      if (o.isInstancedMesh && o.instanceColor) c = fnv(c, Float32Array.from(o.instanceColor.array.subarray(0, o.count * 3)));
      const m = Array.isArray(o.material) ? o.material[0] : o.material;
      const look = [m?.type, m?.color?.getHexString?.(), m?.userData?.water?.kind ?? null, m?.userData?.snow ?? null, Boolean(m?.map)];
      out.push({ key: hex(h), name: o.name || '', content: `${hex(c)}|${JSON.stringify(look)}`, blending: m?.blending ?? 1,
        emissiveMapped: Boolean(m?.emissiveMap && m.emissiveMap === m.map), bloom: bloomOf(o) });
    });
    return out;
  }, under);
}

