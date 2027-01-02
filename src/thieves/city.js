// The city Fare Thieves is played in: the game's own, built off the same seed offsets as main.js, less
// everything that only a solo run needs (the shop, the bank, the weather, the people in the parks).
// main.js boots a page and cannot be imported, so this is the short version of its build order.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeRng } from '../util/rng.js';
import { propMaterial } from '../util/geo.js';
import { sinkShadowCaster } from '../game/scene.js';
import { markOccluder } from '../game/ssao.js';
import { createEdgeFogFloor } from '../game/edgefog.js';
import { buildHeightField, setCityOccluders } from '../game/sightline.js';
import { buildingBoxes } from '../game/freedrive.js';
import { createLTrain, planLTrain, LTRAIN_DIMENSIONS } from '../game/ltrain.js';
import { createDrawbridge } from '../game/drawbridge.js';
import { createLayout } from '../city/layout.js';
import { isCityConnected } from '../city/grid.js';
import { createGround } from '../city/ground.js';
import { createManholes } from '../city/manholes.js';
import { createRiver, bridgeLines, bridgeSpan } from '../city/river.js';
import { createBridge, jointParts } from '../geometry/bridge.js';
import { createHarbor } from '../city/harbor.js';
import { createNorthPark } from '../city/northpark.js';
import { createParkShore } from '../city/parkshore.js';
import { createSouthShore } from '../city/southshore.js';
import { createWestEdge } from '../city/westedge.js';
import { createHorizon } from '../city/horizon.js';
import { createBuildings } from '../city/buildings.js';
import { createProps, plantedCrowns } from '../city/props.js';
import { createGrass } from '../city/grass.js';
import { createCanopyFuzz } from '../city/canopyfuzz.js';
import { createGarage } from '../city/garage.js';
import { createBurgerJoint } from '../city/burgerjoint.js';
import { createVetClinic } from '../city/vetclinic.js';
import { createDonutShop } from '../city/donutshop.js';
import { createBillboard } from '../city/billboard.js';
import { createCrane } from '../city/crane.js';
import { createGraveyard } from '../city/graveyard.js';
import { createCarWash } from '../city/carwash.js';
import { createGasStation } from '../city/gasstation.js';
import { roadsideKind } from '../city/roadside.js';
import { skateHeight } from '../city/skatepark.js';
import { parkedCruiser } from '../sim/police.js';

const BUILDING_H = 1.2;          // the height free driving counts as a wall (FREE_SOLID_H in main.js)
const BIG_TREE_R = 0.9;          // a crown this wide has a trunk that stops a car
const TRUNK_R = 0.6;

export function createCity(scene, seed, skyUniforms) {
  // main.js's guard: a layout that cut itself in two is thrown away and rolled again.
  const rng = makeRng(seed);
  let layout = createLayout(rng);
  for (let k = 0; k < 20 && !isCityConnected(); k++) layout = createLayout(rng);

  const solid = (mesh) => { if (mesh) scene.add(markOccluder(mesh)); };
  const plain = (mesh) => { if (mesh) scene.add(mesh); };

  solid(createGround(makeRng(seed + 11), layout));
  solid(createManholes(makeRng(seed + 193)));
  plain(createEdgeFogFloor());

  const river = createRiver(makeRng(seed + 44), layout);
  if (river) {
    scene.add(river.group);
    markOccluder(river.shell);
    if (river.sandbar) markOccluder(river.sandbar.mesh);
    if (river.ramps) markOccluder(river.ramps);
    const bridgeRng = makeRng(seed + 55);
    for (const line of bridgeLines()) {
      const span = bridgeSpan(line);
      if (span.kind !== 'fixed') continue;
      const mesh = new THREE.Mesh(createBridge(span, bridgeRng), propMaterial({ smooth: true }));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      sinkShadowCaster(mesh);
      solid(mesh);
    }
    const jointRng = makeRng(seed + 58);
    const joints = bridgeLines().flatMap((line) => jointParts(bridgeSpan(line), jointRng));
    if (joints.length) {
      const mesh = new THREE.Mesh(mergeGeometries(joints, false), propMaterial());
      mesh.receiveShadow = true;
      solid(mesh);
    }
  }

  solid(createHarbor(makeRng(seed + 47))?.mesh);
  const northPark = createNorthPark(makeRng(seed + 53));
  if (northPark) { solid(northPark.mesh); plain(northPark.water); plain(northPark.fade); }
  const parkShore = createParkShore();
  if (parkShore) { solid(parkShore.mesh); plain(parkShore.fade); }
  const southShore = createSouthShore(makeRng(seed + 61));
  if (southShore) { solid(southShore.mesh); plain(southShore.fade); }

  const city = createBuildings(makeRng(seed + 22), layout);
  solid(city.mesh);
  plain(city.frames);
  solid(city.domeMesh);
  city.glass.forEach(plain);
  const westEdge = createWestEdge(makeRng(seed + 59));
  if (westEdge) {
    solid(westEdge.ground);
    solid(westEdge.towers);
    westEdge.glass.forEach(plain);
    plain(westEdge.frames);
    plain(westEdge.fade);
  }
  plain(createHorizon(makeRng(seed + 63), skyUniforms)?.mesh);

  const props = createProps(makeRng(seed + 33), layout);
  solid(props.mesh);
  plain(props.pondMesh);
  solid(props.courtMesh);
  solid(props.skateMesh);

  // The one-off blocks. Each hands back a group and the meshes in it that are really there.
  const buildings = [];
  const site = (made, meshes) => {
    if (!made) return null;
    scene.add(made.group);
    (meshes ?? []).filter(Boolean).forEach((m) => { markOccluder(m); buildings.push(m); });
    return made;
  };
  const graveyard = layout.graveyardBlock ? createGraveyard(layout.graveyardBlock, makeRng(seed + 131)) : null;
  if (graveyard) { scene.add(graveyard.group); graveyard.meshes.forEach(markOccluder); }
  const garage = layout.garageBlock ? createGarage(layout.garageBlock, makeRng(seed + 99), {}) : null;
  site(garage, garage?.meshes);
  const burger = layout.burgerBlock ? createBurgerJoint(layout.burgerBlock, makeRng(seed + 111)) : null;
  site(burger, burger?.meshes);
  const vet = city.vet ? createVetClinic(city.vet) : null;
  site(vet, [vet?.shell]);
  if (city.donut) scene.add(createDonutShop(city.donut, { makeCruiser: parkedCruiser }).group);
  city.billboards.forEach((b) => scene.add(createBillboard(b).group));
  if (city.crane) scene.add(createCrane(city.crane, makeRng(seed + 547)).group);
  if (layout.roadsideBlock) {
    const make = roadsideKind(seed) === 'gas' ? createGasStation : createCarWash;
    const roadside = make(layout.roadsideBlock, makeRng(seed + 141));
    site(roadside, roadside.meshes);
  }

  plain(createGrass(makeRng(seed + 122), layout, props, {
    rng: makeRng(seed + 123),
    areas: [northPark?.grass, parkShore?.grass, southShore?.grass, ...(river?.sandbar?.grass ?? [])].filter(Boolean),
    avoid: () => false,
  }, graveyard ? { area: graveyard.grass, rng: makeRng(seed + 124) } : null).mesh);
  plain(createCanopyFuzz(makeRng(seed + 144), plantedCrowns()).mesh);

  const ltrain = createLTrain(scene, makeRng(seed + 421), { intro: false });
  // Built and left shut: a leaf going up under a chase belongs in a later pass.
  createDrawbridge(scene, makeRng(seed + 66));

  setCityOccluders(city.mesh, props.mesh, ...(city.domeMesh ? [city.domeMesh] : []), ...buildings);

  const trunks = new Map();
  for (const c of plantedCrowns()) {
    const key = `${c.tx},${c.tz}`;
    trunks.set(key, Math.max(trunks.get(key) ?? 0, c.r));
  }
  const plan = planLTrain();
  return {
    layout,
    update: (dt) => { ltrain?.update(dt); },
    /** What `createFreeDrive` needs to know about it. */
    drive: {
      boxes: [
        ...buildingBoxes(buildHeightField(city.mesh, ...buildings), { minH: BUILDING_H }),
        ...(graveyard?.solids?.boxes ?? []),
      ],
      posts: [
        ...[...trunks].filter(([, r]) => r >= BIG_TREE_R).map(([key]) => {
          const [x, z] = key.split(',').map(Number);
          return { x, z, r: TRUNK_R };
        }),
        ...(graveyard?.solids?.posts ?? []),
      ],
      nudgePosts: plan ? plan.columns.map((c) => ({ ...plan.world(c), r: LTRAIN_DIMENSIONS.COLUMN_W / 2 })) : [],
      groundAt: props.skatepark ? (x, z) => skateHeight(props.skatepark, x, z) : () => null,
    },
  };
}
