/**
 * Z-fighting, found in the triangles rather than looked for in a render.
 *
 * Every z-fight this project has shipped was an exact tie between two front-facing surfaces — the
 * channel wall under the embankment kerb (#686), the bridge abutment on the channel wall, the
 * drive-through's apron on the pavement — and an exact tie resolves the same way in every headless
 * frame and differently on a phone, which is why each one was reported from a phone and fixed one
 * at a time with its own probe. A tie is a fact about geometry, so this reads the geometry
 * (src/util/zfight.js):
 *
 *   - **the city**, built through the same builders and seeds main.js uses, on several cities,
 *     with the scan aimed down the game's own fixed view so a face nothing can see is not reported;
 *   - **every model on the workshop's bench** (src/workshop/catalog.js), which is every vehicle and
 *     landmark the game draws, built through the shipped builders — so an edit the workshop's chat
 *     makes is checked by the same `npm run check` as one made by hand. A vehicle is scanned at
 *     every heading, since it drives all four ways;
 *   - **the route band**, the one overlay drawn over the city at run time that lies on a plane of its
 *     own: it is depth-tested at `ROUTE_Y`, so anything static laid flat on a road at that height
 *     fights it wherever a route runs over it (the bridge joints did, #692). A strip at that height
 *     over every road stands in for it — the band can run down any of them;
 *   - and the scanner itself, on shapes built here where the answer is known — the control.
 *
 *   node tools/zfight.mjs                 the whole check
 *   node tools/zfight.mjs --model taxi    one workshop model, every finding listed (what the
 *                                         workshop's agent runs after it edits a model)
 *   node tools/zfight.mjs --seed 23       one city, every finding listed
 *
 * **Adding to the city.** `buildCity` below is a copy of the order main.js builds the static city
 * in, because main.js boots a page and cannot be imported. A new static builder in main.js wants a
 * line here, or it is not checked. Vehicles, people and parcels are checked through their
 * workshop entries instead.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeRng } from '../src/util/rng.js';
import { propMaterial } from '../src/util/geo.js';
import { VIEW_DIR } from '../src/game/camera.js';
import { sinkShadowCaster } from '../src/game/scene.js';
import { findZFighting, describeZFighting } from '../src/util/zfight.js';
import { createLayout } from '../src/city/layout.js';
import { edgeLotsOf, fogLineOf, layByOf, planSwaps, riverBendOf, sweepsOf } from '../src/city/blockswaps.js';
import { createGround } from '../src/city/ground.js';
import { createManholes } from '../src/city/manholes.js';
import { createAsphaltPatches } from '../src/city/asphaltpatch.js';
import { createRiver, bridgeLines, bridgeSpan, waterEdges } from '../src/city/river.js';
import { createGraffiti, planGraffiti } from '../src/city/graffiti.js';
import { createHarbor } from '../src/city/harbor.js';
import { createNorthPark } from '../src/city/northpark.js';
import { createSouthShore } from '../src/city/southshore.js';
import { createParkShore } from '../src/city/parkshore.js';
import { createWestEdge } from '../src/city/westedge.js';
import { createBridge, jointParts } from '../src/geometry/bridge.js';
import { createBuildings } from '../src/city/buildings.js';
import { createProps } from '../src/city/props.js';
import { createGarage } from '../src/city/garage.js';
import { createGarageRoom, ROOM_VIEW } from '../src/geometry/garageroom.js';
import { createBurgerJoint } from '../src/city/burgerjoint.js';
import { createVetClinic } from '../src/city/vetclinic.js';
import { createDonutShop } from '../src/city/donutshop.js';
import { parkedCruiser } from '../src/sim/police.js';
import { setEdgeFogLine } from '../src/game/edgefog.js';
import { createChainlink } from '../src/city/chainlink.js';
import { createPoliceYard } from '../src/city/policestation.js';
import { BASE as LOT_BASE } from '../src/city/lots/kits.js';
import { createBillboard } from '../src/city/billboard.js';
import { createCrane } from '../src/city/crane.js';
import { planFences } from '../src/city/fences.js';
import { STREET_KINDS, createPlacedProps } from '../src/city/placedprops.js';
import { createFences } from '../src/game/fencesmash.js';
import { planHydrants } from '../src/city/hydrants.js';
import { planRiverwalk } from '../src/city/riverwalk.js';
import { createStreetProps } from '../src/game/streetprops.js';
import { createHydrants } from '../src/game/hydrants.js';
import { createGraveyard } from '../src/city/graveyard.js';
import { createCarWash } from '../src/city/carwash.js';
import { createGasStation } from '../src/city/gasstation.js';
import { planRampTrucks, standRampTruck } from '../src/game/ramptruck.js';
import { createRampTruckMesh } from '../src/geometry/ramptruck.js';
import { roadsideKind } from '../src/city/roadside.js';
import { createLTrain } from '../src/game/ltrain.js';
import { createDrawbridge } from '../src/game/drawbridge.js';
import { CATALOG } from '../src/workshop/catalog.js';
import { ROUTE_Y, routePath, bandTriangles, BAND_HALF_WIDTHS } from '../src/game/routeline.js';
import {
  GRID_I, GRID_J, DIR, lineX, lineZ, halfRoadX, halfRoadZ, HALF_SPAN_X, HALF_SPAN_Z, legalExits,
} from '../src/city/grid.js';
import { cityNetwork } from '../src/city/roadnet.js';

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 ? process.argv[i + 1] : null;
};

// Six cities to begin with: enough that a fixed landmark is met on several blocks and a random placement (two
// trees on one spot, two roofs at one height) gets a fair number of chances to happen. 30 were
// swept when this was written and found nothing these six do not.
// The last two are the ones with a V intersection (city/yjunction.js), one of each way it runs.
const SEEDS = [1, 7, 11, 16, 23, 29, 121, 296];

/** The static city, in main.js's order and off main.js's seed offsets. */
function buildCity(seed) {
  const scene = new THREE.Scene();
  const layout = planSwaps(createLayout(makeRng(seed), { sweeps: sweepsOf(seed), bend: riverBendOf(seed), lots: edgeLotsOf(seed), bay: layByOf(seed) }), seed);
  setEdgeFogLine(fogLineOf(seed));
  const add = (name, object) => {
    if (!object) return;
    object.name ||= name;
    scene.add(object);
  };
  add('ground', createGround(makeRng(seed + 11), layout));
  add('manholes', createManholes(makeRng(seed + 193)));
  add('asphalt-patches', createAsphaltPatches(makeRng(seed + 197)));
  const river = createRiver(makeRng(seed + 44), layout);
  if (river) {
    add('river', river.group);
    const bridgeRng = makeRng(seed + 55);
    for (const line of bridgeLines()) {
      const span = bridgeSpan(line);
      if (span.kind !== 'fixed') continue;
      const mesh = new THREE.Mesh(createBridge(span, bridgeRng), propMaterial());
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      sinkShadowCaster(mesh);
      add(`bridge-${line}`, mesh);
    }
    const jointRng = makeRng(seed + 58);
    const joints = bridgeLines().flatMap((line) => jointParts(bridgeSpan(line), jointRng));
    if (joints.length) add('bridge-joints', new THREE.Mesh(mergeGeometries(joints, false), propMaterial()));
  }
  add('harbor', createHarbor(makeRng(seed + 47))?.mesh);
  const northPark = createNorthPark(makeRng(seed + 53));
  if (northPark) {
    add('north-park', northPark.mesh);
    add('north-park-water', northPark.water);
  }
  add('park-shore', createParkShore()?.mesh);
  add('south-shore', createSouthShore(makeRng(seed + 61))?.mesh);
  const city = createBuildings(makeRng(seed + 22), layout);
  add('buildings', city.mesh);
  add('frames', city.frames);
  add('bank-dome', city.domeMesh);
  city.glass.forEach((glass, i) => add(`glass-${i}`, glass));
  const westEdge = createWestEdge(makeRng(seed + 59));
  if (westEdge) {
    add('west-edge-ground', westEdge.ground);
    add('west-edge-towers', westEdge.towers);
    add('west-edge-frames', westEdge.frames);
    westEdge.glass.forEach((glass, i) => add(`west-edge-glass-${i}`, glass));
  }
  const props = createProps(makeRng(seed + 33), layout);
  add('props', props.mesh);
  add('pond', props.pondMesh);
  add('court', props.courtMesh);
  add('skatepark', props.skateMesh);
  const placed = createPlacedProps(seed);
  add('fences', createFences(placed.settle(['fence'], planFences(layout, props, city.mesh))).group);
  // No height field here either, so more kerbs qualify than any one game uses.
  const hydrantScene = new THREE.Scene();
  const riverwalk = planRiverwalk();
  add('hydrants', createHydrants(hydrantScene, placed.settle(['hydrant'], [...planHydrants(makeRng(seed + 827), layout), ...riverwalk.hydrants]), { rng: makeRng(1) }).group);
  const walkProps = placed.settle(STREET_KINDS, riverwalk.props);
  if (walkProps.length) {
    const walkScene = new THREE.Scene();
    createStreetProps(walkScene, walkProps, { rng: makeRng(1) });
    add('riverwalk-props', walkScene);
  }
  if (layout.graveyardBlock) add('graveyard', createGraveyard(layout.graveyardBlock, makeRng(seed + 131)).group);
  if (layout.garageBlock) add('garage', createGarage(layout.garageBlock, makeRng(seed + 99), {}).group);
  if (layout.burgerBlock) add('burger', createBurgerJoint(layout.burgerBlock, makeRng(seed + 111)).group);
  if (city.vet) add('vet', createVetClinic(city.vet).group);
  if (city.donut) add('donut', createDonutShop(city.donut, { makeCruiser: parkedCruiser }).group);
  add('police-yard', createPoliceYard({ makeCruiser: parkedCruiser, y: LOT_BASE })?.group);
  add('chainlink', createChainlink(LOT_BASE)?.mesh);
  city.billboards.forEach((b, i) => add(`billboard-${i}`, createBillboard(b).group));
  if (city.crane) add('crane', createCrane(city.crane, makeRng(seed + 547)).group);
  if (layout.roadsideBlock) {
    const create = roadsideKind(seed) === 'gas' ? createGasStation : createCarWash;
    add('roadside', create(layout.roadsideBlock, makeRng(seed + 141)).group);
  }
  // The graffiti, on every wall it could take: placed without a sightline here, so the scan sees more
  // of them than any one game does. Untextured in node, which is fine — the scan is about planes.
  add('graffiti', createGraffiti(planGraffiti({
    towers: city.towers, edges: river ? waterEdges() : null, skatepark: props.skatepark,
    bridges: bridgeLines().map((i) => { const b = bridgeSpan(i); return { x0: b.cx - b.outer, x1: b.cx + b.outer }; }),
  })));
  // The parked ramp trucks, on the tarmac they stand on. No height field here, so more places qualify.
  for (const p of planRampTrucks(makeRng(seed + 811), layout)) {
    const rig = createRampTruckMesh();
    standRampTruck(rig, p);
    add('ramp-truck', rig);
  }
  createLTrain(scene, makeRng(seed + 421), { intro: false });
  createDrawbridge(scene, makeRng(seed + 66));
  add('route-band', routeBandStandIn());
  return scene;
}

/**
 * The route band, everywhere it could be at once: one face-up strip at `ROUTE_Y` down the full
 * width of every road. Its strips cross at the junctions, but they share one material, so the
 * scanner lets those overlaps through as identical pixels. Built after the layout, which is what
 * decides which roads are arterials and so how wide each strip is.
 */
function routeBandStandIn() {
  const strips = [];
  const strip = (x0, x1, z0, z1) => {
    const geo = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2);
    geo.translate((x0 + x1) / 2, ROUTE_Y, (z0 + z1) / 2);
    strips.push(geo);
  };
  for (let i = 0; i <= GRID_I; i++) {
    strip(lineX(i) - halfRoadZ(i), lineX(i) + halfRoadZ(i), -HALF_SPAN_Z, HALF_SPAN_Z);
  }
  for (let j = 0; j <= GRID_J; j++) {
    strip(-HALF_SPAN_X, HALF_SPAN_X, lineZ(j) - halfRoadX(j), lineZ(j) + halfRoadX(j));
  }
  const mesh = new THREE.Mesh(mergeGeometries(strips), new THREE.MeshBasicMaterial({ color: 0x33ff66, transparent: true, depthWrite: false }));
  return mesh;
}

const results = [];
const check = (name, pass, detail = '') => {
  results.push({ name, pass });
  console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const listing = (lines) => (lines.length ? `\n        ${lines.join('\n        ')}` : '');

/**
 * The route band never lies over itself.
 *
 * The scanner above cannot see this: the band is one mesh in one material, so where it folds the
 * two layers are "identical pixels" to it. They are not on screen — the band is additive and does
 * not write depth, so a fold paints twice, and the folded slivers read as a speckled seam down the
 * corner. Every right turn in the city did it (`WIDTH` in game/routeline.js), and it was reported
 * as z-fighting. So: drive a route through every legal turn at every junction, at both widths the
 * band is drawn at, and measure how much of the band's area is covered by two of its own triangles.
 * Area, not winding: the first fix flipped no triangle and still left a wedge painted twice.
 */
function overlapArea(t1, t2) {
  // Sutherland–Hodgman: clip t1 by each edge of t2. Both are triangles, so both are convex.
  const side = (a, b, p) => (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
  const wind = Math.sign(side(t2[0], t2[1], t2[2]));
  if (!wind) return 0;
  let poly = t1;
  for (let e = 0; e < 3 && poly.length; e++) {
    const a = t2[e];
    const b = t2[(e + 1) % 3];
    const out = [];
    for (let k = 0; k < poly.length; k++) {
      const p = poly[k];
      const q = poly[(k + 1) % poly.length];
      const sp = side(a, b, p) * wind;
      const sq = side(a, b, q) * wind;
      if (sp >= 0) out.push(p);
      if ((sp >= 0) !== (sq >= 0)) {
        const t = sp / (sp - sq);
        out.push({ x: p.x + (q.x - p.x) * t, z: p.z + (q.z - p.z) * t });
      }
    }
    poly = out;
  }
  let area = 0;
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k];
    const q = poly[(k + 1) % poly.length];
    area += p.x * q.z - q.x * p.z;
  }
  return Math.abs(area) / 2;
}

function checkRouteBandFolds(seed) {
  createLayout(makeRng(seed));
  const net = cityNetwork();
  let turns = 0;
  let worst = 0;
  const folds = [];
  for (let i = 0; i <= GRID_I; i++) {
    for (let j = 0; j <= GRID_J; j++) {
      for (const d of Object.values(DIR)) {
        const lane = net.laneByGrid(d, i, j);
        if (!lane || lane.degenerate) continue;
        for (const dOut of legalExits(d, i, j)) {
          if (dOut === d) continue;
          const car = { state: 'drive', lane, s: lane.length / 2, i, j, d };
          const path = routePath(car, [dOut], { onward: false });
          turns += 1;
          for (const half of BAND_HALF_WIDTHS) {
            const tris = bandTriangles(path, half)
              .map((tri) => tri.map(({ k, o }) => ({ x: path[k].x + o.x, z: path[k].z + o.z })));
            let twice = 0;
            for (let a = 0; a < tris.length; a++) {
              for (let b = a + 1; b < tris.length; b++) twice += overlapArea(tris[a], tris[b]);
            }
            worst = Math.max(worst, twice);
            // A thousandth of a square unit is well under a pixel at play zoom (1 unit ≈ 7.7px).
            if (twice > 1e-3) folds.push(`(${i}, ${j}) dir ${d} -> ${dOut} at half-width ${half.toFixed(2)}: ${twice.toFixed(3)} u² twice`);
          }
        }
      }
    }
  }
  check(`city ${seed}: the route band never paints over itself through a turn`, turns > 0 && folds.length === 0,
    `${folds.length} of ${turns * BAND_HALF_WIDTHS.length} folded, worst ${worst.toFixed(4)} u²${listing(folds.slice(0, 4))}`);
}

const box = (w, h, d, x, y, z, color = 0x808080, options = {}) => {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(x, y + h / 2, z);
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, ...options }));
  mesh.name = options.name ?? `box@${x},${z}`;
  return mesh;
};

function selfTest() {
  // Two slabs whose fronts share a plane and a patch of ground: the bug, in miniature.
  const tie = new THREE.Group();
  tie.add(box(2, 1, 1, 0, 0, 0, 0xff0000), box(2, 1, 1, 1, 0, 0, 0x00ff00));
  const tied = findZFighting(tie, { view: VIEW_DIR });
  check('scanner: a shared face is found', tied.length === 1 && Math.abs(tied[0].area - 2) < 0.05,
    tied.length ? `${tied[0].area.toFixed(2)} u², want 2 (front and top)` : 'nothing found');

  // The same pair a centimetre apart — the house idiom for laying one surface on another.
  const apart = new THREE.Group();
  apart.add(box(2, 1, 1, 0, 0, 0, 0xff0000), box(2, 1.02, 1.02, 1, -0.01, 0, 0x00ff00));
  check('scanner: 0.01 proud is not a tie', findZFighting(apart, { view: VIEW_DIR }).length === 0);

  // Same colour: a tie nobody can see.
  const same = new THREE.Group();
  same.add(box(2, 1, 1, 0, 0, 0), box(2, 1, 1, 1, 0, 0));
  check('scanner: identical pixels are not reported', findZFighting(same, { view: VIEW_DIR }).length === 0);

  // A decal declared as one.
  const decal = new THREE.Group();
  decal.add(box(2, 1, 1, 0, 0, 0, 0xff0000), box(2, 1, 1, 1, 0, 0, 0x00ff00,
    { polygonOffset: true, polygonOffsetFactor: -1 }));
  check('scanner: a polygonOffset decal is let through', findZFighting(decal, { view: VIEW_DIR }).length === 0);

  // A tie on a face the camera never sees (its -Z side), and one buried inside a third box.
  const hidden = new THREE.Group();
  hidden.add(box(1, 1, 1, 0, 0, 0, 0xff0000), box(1, 1, 1, 0, 0, -1, 0x00ff00));
  check('scanner: back faces are not reported', findZFighting(hidden, { view: VIEW_DIR }).length === 0);
  const buried = new THREE.Group();
  buried.add(box(1, 0.5, 1, 0, 0, 0, 0xff0000), box(1, 0.5, 1, 0.5, 0, 0, 0x00ff00), box(3, 1, 3, 0, 0.5, 0, 0x0000ff));
  // The two tops tie at y = 0.5, under the big box's bottom face... which is the cover.
  const buriedFound = findZFighting(buried, { view: VIEW_DIR }).filter((f) => f.normal.y > 0.9);
  check('scanner: a tie inside a solid is not reported', buriedFound.length === 0,
    describeZFighting(buriedFound).join('; '));

}

function scanCity(seed, verbose) {
  const scene = buildCity(seed);
  const fights = findZFighting(scene, { view: VIEW_DIR });
  check(`city ${seed}: no coplanar surfaces fighting`, fights.length === 0,
    `${fights.length} found${listing(describeZFighting(fights, verbose ? 100 : 6))}`);
}

/** The inside of the garage, with its lift up, from the one direction its own camera looks. */
function scanRoom() {
  const { group, lift } = createGarageRoom();
  lift.position.y = 1.5;
  const fights = findZFighting(group, { view: ROOM_VIEW });
  check('garage room: no coplanar surfaces fighting', fights.length === 0,
    `${fights.length} found${listing(describeZFighting(fights, 12))}`);
}

function scanModel(entry, verbose) {
  const { object } = entry.build(makeRng(7));
  // A landmark is built where it stands and never turns; anything else can face any way.
  const spin = entry.kind !== 'Landmarks';
  const fights = findZFighting(object, { view: VIEW_DIR, spin });
  check(`${entry.id}: no coplanar surfaces fighting`, fights.length === 0,
    `${fights.length} found${listing(describeZFighting(fights, verbose ? 100 : 4))}`);
}

const started = performance.now();
const model = arg('model');
const seed = arg('seed');
if (model) {
  const entry = CATALOG.find((e) => e.id === model);
  if (!entry) {
    console.error(`no workshop model "${model}" — one of: ${CATALOG.map((e) => e.id).join(', ')}`);
    process.exit(2);
  }
  scanModel(entry, true);
} else if (seed) {
  scanCity(Number(seed), true);
} else {
  selfTest();
  for (const s of SEEDS) scanCity(s, false);
  for (const s of SEEDS) checkRouteBandFolds(s);
  scanRoom();
  for (const entry of CATALOG) scanModel(entry, false);
}

const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed}/${results.length} checks passed · ${((performance.now() - started) / 1000).toFixed(1)}s`);
process.exit(passed === results.length ? 0 : 1);
