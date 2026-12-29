import { copCarGeometry, copWheelGeometry, copCarGloss, COP_CLASSIC } from '../geometry/copcar.js';
import * as THREE from 'three';
import { PALETTE } from '../palette.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { skipWhenEmpty } from '../util/emptypools.js';
import { BODY_EULER_ORDER, propMaterial, unlitMaterial } from '../util/geo.js';
import { CAR_BODY_TOP } from '../geometry/mirrors.js';
import { SILL_Y, wheelAnchors, wheelGeometry } from '../geometry/wheels.js';
import { inkAs } from './inkclass.js';
import { BILLBOARD } from './camera.js';
import { createSparkles } from './sparkles.js';
import { createSpookFx, fill } from './spookfx.js';
import { laneOpen } from './route.js';
import { sightlineClear } from './sightline.js';
import { cityNetwork } from '../city/roadnet.js';
import { LANE, PITCH, laneOffsetFor } from '../city/grid.js';
import { deckHeightAt } from '../city/river.js';
import { touching } from '../sim/collisions.js';
import {
  CABIN_TOP, CABIN_X, CAR_LEN, CAR_W, CHOMP_POP, CHOMP_SHUT, chompPitch, POLICE_FLEET, POLICE_REINFORCEMENTS, ROAD_Y, airborneHeight, carGeometry, isLaneClosed,
} from '../sim/traffic.js';

/**
 * The getaway's easter egg (Tyler, 2026-12-26): "you hit a glowing orb/pellet in the road and then cops
 * visibly change and start running away from the taxi for a bit".
 *
 * One orb a getaway, floating in the road somewhere the player cannot see from where they are (Tyler,
 * 2026-12-27: "you should have to probably drive around the map a little bit to find it"). Nothing
 * announces it: no tip, no marker, no arrow. Driving through it turns the whole fleet into ghosts,
 * purple with a white face, shaking, and running (`spook` in game/robbery.js, which does the driving).
 * While that lasts the taxi eats them: its nose pops up, comes down on the cop and pops it like a bubble,
 * and it is off the map for the rest of the getaway, for cash. (Two earlier takes, both 2026-12-27: a touch
 * threw the cop through the air, which kept it in play; then it was shrunk and drawn in under the nose,
 * which Tyler read as a vacuum.) One the boxing glove gets to first still flies, and is out of the chase all the same.
 *
 * This module owns the orb, the ghosts' look and the eating. Heat chase only; `?spook=classic` has none of it.
 */

/** Seconds the police run for. */
export const SPOOK_TIME = 8;
/** What each cop caught on one orb pays. Four cars in the fleet, so $50 is the lot. */
export const SPOOK_PAY = [5, 10, 15, 20];
/**
 * How far off it turns up, in world units: always out of frame, so it is a drive, and anywhere in the
 * ring, so there is no one corner to check. The farther half of the map was tried and put it 107 to 159
 * units away from a taxi in a corner, which is longer than the whole getaway.
 */
const ORB_NEAR = 2.5 * PITCH;
const ORB_FAR = 5 * PITCH;
/**
 * How near the taxi's middle has to come. The orb floats on the centreline of a street and a lane is
 * 2.25 off it, so driving past in either lane takes it.
 */
const ORB_REACH = 3;
const ORB_R = 0.95;
const ORB_Y = 1.5;
const GROW = 0.45;
/** Daylight at which the taxi bites: before the bodies meet, so there is a cop there for the nose to go over. */
const BITE_SLACK = 0.9;
/** How far ahead of the taxi's middle the cop is flattened, and how far behind it the rear axle is, which the nose swings about. */
const UNDER = 2.2;
const REAR = 1.3;

/** A soft disc of light on the road: brightest in the middle, nothing at the rim, added on. */
function glowDisc(radius) {
  const geometry = new THREE.RingGeometry(0.01, radius, 32, 8);
  geometry.rotateX(-Math.PI / 2);
  const colour = new THREE.Color(PALETTE.spookGlow);
  const { position } = geometry.attributes;
  const rgb = new Float32Array(position.count * 3);
  for (let k = 0; k < position.count; k++) {
    const out = Math.min(1, Math.hypot(position.getX(k), position.getZ(k)) / radius);
    const level = 0.55 * (1 - out) ** 2;
    rgb.set([colour.r * level, colour.g * level, colour.b * level], k * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  return new THREE.Mesh(geometry, unlitMaterial({
    vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  }));
}

/** At most the whole getaway fleet, reinforcements and all. */
const GHOSTS = POLICE_FLEET + POLICE_REINFORCEMENTS;

/** Painted into the vertices: `unlitMaterial({ vertexColors })` reads it. */
function painted(geometry, colour) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(flat.attributes)) if (name !== 'position') flat.deleteAttribute(name);
  const c = new THREE.Color(colour);
  const rgb = new Float32Array(flat.attributes.position.count * 3);
  for (let k = 0; k < rgb.length; k += 3) rgb.set([c.r, c.g, c.b], k);
  flat.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  return flat;
}

/**
 * The frightened face, car-local: two big round eyes standing on the glass and a zigzag mouth under
 * them. Once on the nose and once on the tail, since the camera is fixed and a car always shows it
 * exactly one of the two.
 */
function ghostFace() {
  const parts = [];
  const { spookFace: white, spookEye: dark } = PALETTE;
  const roof = CABIN_TOP;
  for (const [sign, glass, end] of [[1, CABIN_X + CAR_LEN / 4, CAR_LEN / 2], [-1, CABIN_X - CAR_LEN / 4, -CAR_LEN / 2]]) {
    for (const z of [-0.4, 0.4]) {
      parts.push(painted(new THREE.SphereGeometry(1, 16, 12).scale(0.24, 0.46, 0.33)
        .translate(glass, roof - 0.12, z), white));
      parts.push(painted(new THREE.SphereGeometry(1, 12, 8).scale(0.1, 0.19, 0.15)
        .translate(glass + sign * 0.19, roof - 0.12, z), dark));
    }
    // The mouth: five strokes up and down across the bodywork, over the bumper.
    const from = -0.62;
    const step = 0.31;
    for (let k = 0; k < 4; k++) {
      const up = k % 2 ? 1 : -1;
      const stroke = new THREE.BoxGeometry(0.06, 0.13, 0.4);
      stroke.rotateX(up * 0.75);
      stroke.translate(end + sign * 0.03, CAR_BODY_TOP - 0.3, from + step * (k + 0.5));
      parts.push(painted(stroke, white));
    }
  }
  const merged = mergeGeometries(parts, false);
  parts.forEach((part) => part.dispose());
  return merged;
}

function instanced(name, geometry, material, count) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = name;
  mesh.frustumCulled = false;       // it moves (CLAUDE.md)
  fill(mesh, 0);
  return skipWhenEmpty(mesh);
}

/** The glow a ghost wears: its own body again, a touch bigger, added on over the paint and put in the bloom. */
function glowShells() {
  const geometry = COP_CLASSIC ? carGeometry({ bumpers: false, wheels: false }) : copCarGeometry({ wheels: false });
  for (const name of Object.keys(geometry.attributes)) {
    if (name !== 'position' && name !== 'normal') geometry.deleteAttribute(name);
  }
  geometry.translate(0, -0.7, 0).scale(1.05, 1.07, 1.1).translate(0, 0.7, 0);
  const mesh = instanced('spook-shells', geometry, unlitMaterial({
    color: PALETTE.spookShell, transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending,
  }), GHOSTS);
  mesh.renderOrder = 2;
  return mesh;
}

/** Stand-ins for the ones being flattened: the real car is off the map on the frame it is bitten. */
function gulpBodies() {
  // `carGeometry` leaves out the front pair, which the traffic draws apart so that they can steer.
  // The police car as the traffic draws it (geometry/copcar.js), or the swap shows.
  const parts = [COP_CLASSIC ? carGeometry() : copCarGeometry(), ...wheelAnchors(CAR_LEN, CAR_W).filter((a) => a.front)
    .map((a) => (COP_CLASSIC ? wheelGeometry() : copWheelGeometry()).translate(a.x, a.y, a.z))];
  const geometry = mergeGeometries(parts, false);
  // The traffic's own finish, or the swap shows: the hubcaps went dark on the frame of the bite.
  const mesh = instanced('spook-gulp', geometry, COP_CLASSIC
    ? propMaterial({ gloss: { geometry, floor: SILL_Y } })
    : propMaterial({ smooth: true, gloss: copCarGloss() }), GHOSTS);
  parts.forEach((part) => part.dispose());
  const paint = new THREE.Color(PALETTE.copSpooked);
  for (let k = 0; k < GHOSTS; k++) mesh.setColorAt(k, paint);
  mesh.castShadow = true;
  return inkAs(mesh, 'traffic');
}

/**
 * Everywhere the orb could float: the middle of every straight, open block of road the camera can see,
 * off the bridges. On the centreline of an ordinary street, and in the lane where a median is in the way.
 */
export function orbSpots() {
  const net = cityNetwork();
  const spots = [];
  for (const lane of net.lanes) {
    if (lane.degenerate || lane.length < 9 || isLaneClosed(lane.id) || !laneOpen(lane)) continue;
    const a = lane.path.at(lane.length * 0.4);
    const b = lane.path.at(lane.length * 0.6);
    const p = lane.path.at(lane.length / 2);
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const fx = (b.x - a.x) / len;
    const fz = (b.z - a.z) / len;
    // Straight down an axis: the curved roads have centrelines of their own.
    if (Math.max(Math.abs(fx), Math.abs(fz)) < 0.999) continue;
    const d = net.dirOfLane(lane);
    const to = net.nodeById.get(lane.to);
    const off = to?.gi === undefined ? Infinity : laneOffsetFor(d, to.gi, to.gj);
    const side = off <= LANE + 1e-6 ? off : 0;
    const x = p.x + fz * side;
    const z = p.z - fx * side;
    if (deckHeightAt(x, z).y > 0.01 || !sightlineClear(x, ORB_Y, z)) continue;
    spots.push({ x, z });
  }
  return spots;
}

/**
 * @param robbery  game/robbery.js: `state`, `spook`, `eat`, `beat`
 * @param fxRng    the effects' own stream, so a mote never moves where the next orb turns up
 * @param inShot   `(x, z) => boolean`, could the player be looking at that point
 */
export function createSpook({ scene, taxi, traffic, robbery, rng, fxRng = rng, inShot = () => false }) {
  const group = new THREE.Group();
  group.name = 'spook-orb';
  const core = new THREE.Mesh(new THREE.SphereGeometry(ORB_R, 24, 16), unlitMaterial({ color: PALETTE.spookOrb }));
  core.name = 'spook-orb-core';
  core.position.y = ORB_Y;
  const glow = glowDisc(3);
  glow.name = 'spook-orb-glow';
  glow.position.y = 0.06;
  const stars = createSparkles({ every: 0.3 });
  stars.mesh.name = 'spook-orb-stars';
  group.add(core, glow, stars.mesh);
  group.visible = false;
  const fx = createSpookFx({ scene, taxi, rng: fxRng });
  const shells = glowShells();
  const faces = instanced('spook-faces', ghostFace(), unlitMaterial({ vertexColors: true }), GHOSTS);
  const bodies = gulpBodies();
  scene.add(group, shells, faces, bodies);
  /** Being flattened right now: `{ t, down, x, z, yaw }`, the pose in the taxi's own frame as it was bitten. */
  const gulps = [];
  const at = new THREE.Matrix4();
  const middle = new THREE.Vector3(0, ORB_Y, 0);

  const state = {
    /** Where the orb is, or null. */
    orb: null,
    /** Has this getaway's been taken? */
    taken: false,
    /** Cops eaten on it so far. */
    caught: 0,
    t: 0,
    age: 0,
  };
  const listeners = { take: [], catch: [], shut: [], pop: [] };
  const tell = (what, event) => { for (const cb of listeners[what]) cb(event); };
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, BODY_EULER_ORDER);
  const size = new THREE.Vector3();

  /** Somewhere out of frame, a few blocks away in any direction. Null if nowhere will do. */
  function pick() {
    const spots = orbSpots().filter(({ x, z }) => {
      const d = Math.hypot(x - taxi.x, z - taxi.z);
      return d >= ORB_NEAR && d <= ORB_FAR && !inShot(x, z);
    });
    return spots.length ? rng.pick(spots) : null;
  }

  function put(spot) {
    state.orb = spot ? { x: spot.x, z: spot.z } : null;
    state.age = 0;
    group.visible = Boolean(spot);
    if (spot) group.position.set(spot.x, 0, spot.z);
  }

  function pose(dt) {
    state.t += dt;
    state.age += dt;
    const k = Math.min(1, state.age / GROW);
    // In with a little overshoot, then a slow breath.
    const grown = 1 + 2.2 * (k - 1) ** 3 + 1.2 * (k - 1) ** 2;
    const breath = 1 + 0.13 * Math.sin(state.t * 5);
    group.scale.setScalar(Math.max(0.001, grown));
    core.scale.setScalar(breath);
    glow.scale.setScalar(breath * breath);
    middle.y = core.position.y = ORB_Y + 0.18 * Math.sin(state.t * 2.4);
    stars.update(dt, { at: middle, radius: ORB_R * 1.3, face: BILLBOARD, size: 1.9 });
  }

  function take() {
    const { x, z } = state.orb;
    put(null);
    state.taken = true;
    state.caught = 0;
    const cops = robbery.spook(SPOOK_TIME);
    dress(0);
    fx.take(x, z);
    for (const cop of traffic.policeCars) if (cop.scared && inShot(cop.x, cop.z)) fx.turn(cop.x, cop.z);
    tell('take', { x, z, cops });
  }

  /** The taxi's nose up, and a stand-in for the cop it is about to come down on. */
  function bite(cop) {
    const c = Math.cos(taxi.yaw);
    const sn = Math.sin(taxi.yaw);
    const dx = cop.x - taxi.x;
    const dz = cop.z - taxi.z;
    if (!robbery.eat(cop)) return false;
    gulps.push({ t: 0, down: false, x: dx * c - dz * sn, z: dx * sn + dz * c, yaw: cop.yaw - taxi.yaw });
    taxi.chompT = 0;
    return true;
  }

  /** The face and the glow on every cop painted scared, and the ones going down with them. */
  function dress(dt) {
    let n = 0;
    for (const cop of traffic.policeCars) {
      if (!cop.scared || cop.crashed || n >= GHOSTS) continue;
      traffic.mesh.getMatrixAt(cop.instanceIndex, at);
      at.elements[3] = 0;           // the ink's police mark (game/inkclass.js)
      shells.setMatrixAt(n, at);
      faces.setMatrixAt(n++, at);
    }
    let m = 0;
    const c = Math.cos(taxi.yaw);
    const sn = Math.sin(taxi.yaw);
    for (let k = gulps.length - 1; k >= 0; k--) {
      const g = gulps[k];
      g.t += dt;
      if (!g.down && g.t >= CHOMP_SHUT) {
        g.down = true;
        tell('shut', { x: taxi.x + c * UNDER, z: taxi.z - sn * UNDER });
      }
      if (g.t >= CHOMP_POP) {
        gulps.splice(k, 1);
        fx.pop(taxi.x + c * UNDER, taxi.z - sn * UNDER);
        tell('pop', { x: taxi.x + c * UNDER, z: taxi.z - sn * UNDER });
        continue;
      }
      if (n >= GHOSTS) continue;
      // The taxi drives on until the cop is under its raised nose, at full size...
      const u = Math.min(1, g.t / 0.2);
      const pull = u * u * (3 - 2 * u);
      const x = g.x + (UNDER - g.x) * pull;
      const z = g.z * (1 - pull);
      // ...and the nose, once it is on the roof, presses it flat: down by as much as there is room for,
      // and out at the sides, with a wobble while the taxi sits on it.
      const room = g.t < 0.2 ? Infinity : 0.3 + (UNDER + REAR) * Math.sin(chompPitch(g.t));
      const tall = Math.min(1, room / CABIN_TOP);
      const wide = 1 + 0.75 * (1 - tall) + (g.down ? 0.12 * Math.sin((g.t - CHOMP_SHUT) * 70) : 0);
      size.set(wide, tall, wide);
      pos.set(taxi.x + x * c + z * sn, ROAD_Y, taxi.z - x * sn + z * c);
      quat.setFromEuler(euler.set(g.down ? 0 : 0.12 * Math.sin(g.t * 60), taxi.yaw + g.yaw, 0));
      at.compose(pos, quat, size);
      bodies.setMatrixAt(m++, at);
      shells.setMatrixAt(n, at);
      faces.setMatrixAt(n++, at);
    }
    fill(bodies, m);
    fill(shells, n);
    fill(faces, n);
  }

  function catchCops() {
    if (taxi.crashed || taxi.staged || airborneHeight(taxi) > 0.8) return;
    for (const cop of [...traffic.policeCars]) {
      if (!cop.spooked || cop.crashed) continue;
      const { x, z } = cop;
      // One the boxing glove got to first counts, and is in the air already.
      const eaten = !cop.gloved;
      if (eaten ? !touching(taxi, cop, BITE_SLACK) || !bite(cop) : !robbery.beat(cop)) continue;
      const pay = SPOOK_PAY[Math.min(state.caught, SPOOK_PAY.length - 1)];
      state.caught += 1;
      tell('catch', { cop, eaten, pay, count: state.caught, x, z });
    }
  }

  /** Light for the pill while it floats, and off the taxi while the police are scared of it: guttering as it runs out. */
  function glimmer(dt) {
    const left = robbery.state.active ? robbery.state.spook : 0;
    const pill = state.orb && { x: state.orb.x, y: middle.y, z: state.orb.z, grown: group.scale.x };
    fx.update(dt, pill, left > 2 ? 1 : left > 0 ? 0.35 : 0);
  }

  function update(dt) {
    hunt(dt);
    glimmer(dt);
  }

  function hunt(dt) {
    const chase = robbery.state;
    if (!chase.active || !chase.heatChase) {
      // What is already in the air is left to finish.
      if (state.orb || state.taken) clear();
      return;
    }
    if (chase.spook > 0) catchCops();
    dress(dt);
    if (state.taken || !chase.alarmed || !chase.spotted) return;
    if (!state.orb) {
      put(pick());
      return;
    }
    pose(dt);
    const d = Math.hypot(taxi.x - state.orb.x, taxi.z - state.orb.z);
    if (d < ORB_REACH && !taxi.crashed && !taxi.staged && airborneHeight(taxi) < 1.5) take();
  }

  function reset() {
    clear();
    fx.reset();
  }

  function clear() {
    put(null);
    gulps.length = 0;
    for (const mesh of [shells, faces, bodies]) fill(mesh, 0);
    state.taken = false;
    state.caught = 0;
  }

  return {
    state,
    fx,
    group,
    update,
    reset,
    /** 'take' ({ x, z, cops }) and 'catch' ({ cop, eaten, pay, count, x, z }) , 'shut' ({ x, z }), the nose landing on it, and 'pop' ({ x, z }). */
    listen: (what, cb) => { listeners[what].push(cb); },
    /** The tools: put it here now, or wherever it would go. */
    put: (at = pick()) => { state.taken = false; put(at); },
    /** For the bloom (main.js). */
    emissiveMeshes: [{ mesh: core, kind: 'crystal' }, { mesh: shells, kind: 'ring' }, ...fx.meshes],
  };
}
