/**
 * The static city headless, every builder main.js runs, in its order and off its seed offsets. tools/zfight.mjs
 * scans it for surfaces on one plane, and tools/nativestale.mjs fingerprints it to say when the iPhone app's bake
 * is behind the source. main.js boots a page and cannot be imported, so this is a copy of its order: a new static
 * builder there wants a line here.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeRng } from '../src/util/rng.js';
import { propMaterial } from '../src/util/geo.js';
import { sinkShadowCaster } from '../src/game/scene.js';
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
import { createBurgerJoint } from '../src/city/burgerjoint.js';
import { createVetClinic } from '../src/city/vetclinic.js';
import { createDonutShop } from '../src/city/donutshop.js';
import { parkedCruiser } from '../src/sim/police.js';
import { setEdgeFogLine } from '../src/game/edgefog.js';
import { createChainlink } from '../src/city/chainlink.js';
import { createHospitalBridge } from '../src/city/hospital.js';
import { createPoliceYard } from '../src/city/policestation.js';
import { createRoboDepot } from '../src/city/robodepot.js';
import { BASE as LOT_BASE } from '../src/city/lots/kits.js';
import { createBillboard } from '../src/city/billboard.js';
import { createCrane } from '../src/city/crane.js';
import { createPigeonLoft } from '../src/city/pigeonloft.js';
import { planFences } from '../src/city/fences.js';
import { STREET_KINDS, createPlacedProps } from '../src/city/placedprops.js';
import { createFences } from '../src/game/fencesmash.js';
import { planHydrants } from '../src/city/hydrants.js';
import { planRiverwalk } from '../src/city/riverwalk.js';
import { createStreetProps, planParkBenches } from '../src/game/streetprops.js';
import { createHydrants } from '../src/game/hydrants.js';
import { createGraveyard } from '../src/city/graveyard.js';
import { createCarWash } from '../src/city/carwash.js';
import { createGasStation } from '../src/city/gasstation.js';
import { planRampTrucks, standRampTruck } from '../src/game/ramptruck.js';
import { createRampTruckMesh } from '../src/geometry/ramptruck.js';
import { roadsideKind } from '../src/city/roadside.js';
import { createLTrain } from '../src/game/ltrain.js';
import { createDrawbridge } from '../src/game/drawbridge.js';
import { ROUTE_Y } from '../src/game/routeline.js';
import { GRID_I, GRID_J, lineX, lineZ, halfRoadX, halfRoadZ, HALF_SPAN_X, HALF_SPAN_Z } from '../src/city/grid.js';

/** The static city, in main.js's order and off main.js's seed offsets. */
export function buildCity(seed) {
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
  // A park's bench taken away by hand is folded out of the parks' mesh, as main.js folds it.
  for (const p of planParkBenches(props)) if (placed.took('bench', p.x, p.z)) p.standIn(false);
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
  add('robo-depot', createRoboDepot({ y: LOT_BASE })?.group);
  add('chainlink', createChainlink(LOT_BASE)?.mesh);
  add('hospital-bridge', createHospitalBridge({ y: LOT_BASE })?.group);
  city.billboards.forEach((b, i) => add(`billboard-${i}`, createBillboard(b).group));
  if (city.crane) add('crane', createCrane(city.crane, makeRng(seed + 547)).group);
  if (city.loft) add('pigeon-loft', createPigeonLoft(city.loft).mesh);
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
