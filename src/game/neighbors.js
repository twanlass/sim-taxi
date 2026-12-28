import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { propMaterial } from '../util/geo.js';
import { KERB_H } from '../city/ground.js';
import { SIDEWALK_EXTRA } from '../city/grid.js';
import { BENCH_SEAT_Y, parkPlots } from '../city/props.js';
import { createPerson, PEOPLE_CLASSIC } from '../geometry/person.js';
import { BONES, createLookDeck, dealLook, peopleGeometry } from '../geometry/people.js';
import { stampGhostMask } from '../geometry/ghostoutline.js';
import { createDodger } from './scatter.js';

// The neighbors: people who live here and do not want a taxi (Tyler, 2026-12-26: "Can we also add
// some filler people to the city? on the sidewalks, waiting at shops, sitting in the park etc?").
// `?neighbors=classic` for the city without them.
//
// Scenery on the hoopers' terms (game/hoopers.js): no collisions, nothing the fare loop knows about,
// off the run seed because who is out is the situation and not the map. One rule keeps them from
// costing the player anything: **a neighbor never raises an arm.** A raised arm is a rider, and it
// is the thing you scan the board for. They also keep off the corners, which is where riders stand,
// and a walker who comes up to a rider on a corner turns round.
//
// Four kinds of place, worked out once from the city (`planNeighbors`): round a block on its
// sidewalk, in line at a shop door, on a park bench, and stood on the grass talking.
//
// **Drawn in batches.** Everybody on their own would be a mesh each in the main pass, the AO prepass
// and the shadow map, for scenery. Six at a time share one `SkinnedMesh` (every vertex already
// belongs to one bone, geometry/people.js), grouped by where they are so that a batch off the
// screen is a batch not drawn. The figures are not in the scene graph at all: their bones are
// updated here, by hand, and only for people who can be seen, so fifty skeletons cost nothing while
// the camera is somewhere else.

export const NEIGHBORS_CLASSIC = PEOPLE_CLASSIC || (typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('neighbors') === 'classic');

/**
 * How many of each. A walker has a stretch of sidewalk to themselves, so nobody has to be steered
 * round anybody. The first build had 32 people in all, which put three on a phone's screen: a city
 * with nobody in it, still.
 */
const WALKERS = 24;
const LINES = 5;
const SITTERS = 12;
const CHATS = 5;
/** To a batch, and how many batches: rows down the city, then halves across it. */
const PER_BATCH = 6;
const BATCHES = 9;

/** How far in from the kerb a walker walks: just short of the middle of a walk (0.85 and the extra). */
const WALK_IN = 0.75 + (SIDEWALK_EXTRA - 0.75) / 2;
/** Corners are walked round, not turned on the spot. */
const CORNER_R = 0.7;
const PATH_STEP = 0.25;
/** A stretch of clear sidewalk shorter than this is not a walk. */
const MIN_RUN = 6;
const WALK_SPEED = [1.0, 1.5];
/** Standing at the end of a stretch before turning round. */
const PAUSE = [1.5, 4];
/** Nearer than this to a waiting rider, a walker turns back. */
const RIDER_ROOM = 2.0;
/** People standing still keep at least this far from a corner, where riders turn up. */
const CORNER_ROOM = 3.4;

const STAND_Y = KERB_H + 0.01;
/** A figure's radius for keeping out of things. */
const BODY = 0.42;
/**
 * ...and on a sidewalk, where the field it is tested against has already rounded the shopfront out by
 * up to half a unit (game/sightline.js). At the full radius under half of a built block's sidewalk
 * tested clear; at this, 80 to 95% of it.
 */
const TIGHT = 0.2;

// ---------------------------------------------------------------- where they go

/**
 * @param blocks    the layout
 * @param benches   from `createProps`
 * @param doors     from `entrances` (game/citylights.js)
 * @param clear     (x, z, r) => nothing standing there
 * @returns `{ walkers: [{ path, from, to, loop, at }], spots: [{ x, z, yaw, act, ... }] }`
 */
export function planNeighbors(rng, { blocks, benches = [], doors = [], clear }) {
  const spots = [];
  const used = new Set();
  const nearCorner = (x, z, b) => Math.min(Math.abs(x - b.x0), Math.abs(x - b.x1)) < CORNER_ROOM
    && Math.min(Math.abs(z - b.z0), Math.abs(z - b.z1)) < CORNER_ROOM;
  const built = blocks.filter((b) => b.type === 'built' && squareBlock(blocks, b));

  // Lines at shop doors the camera can see into: along the shopfront, beside the door rather than
  // across it, the first of them facing it and the rest facing the one in front.
  const inBlock = (d) => built.find((b) => d.x > b.bounds.x0 && d.x < b.bounds.x1 && d.z > b.bounds.z0 && d.z < b.bounds.z1);
  for (const door of shuffled(rng, doors.filter((d) => d.nx + d.nz > 0))) {
    if (spots.filter((s) => s.act === 'line' && s.place === 0).length >= LINES) break;
    const block = inBlock(door);
    if (!block || used.has(block)) continue;
    const want = rng.int(2, 3);
    const line = [1, -1].map((side) => {
      const out = [];
      for (let k = 0; k < want; k++) {
        const along = side * (door.half + 0.35 + k * 1.25);
        const x = door.x + door.nx * 0.85 + door.nz * along;
        const z = door.z + door.nz * 0.85 + door.nx * along;
        if (nearCorner(x, z, block.bounds) || !clear(x, z, 0.1)) break;
        // Facing back along the line towards the door; the first has turned to the shop.
        const back = Math.atan2(-door.nz * side, -door.nx * side);
        const shop = Math.atan2(-door.nx, -door.nz);
        out.push({ x, z, yaw: k === 0 ? shop + side * 0.5 * (door.nx ? 1 : -1) : back, act: 'line', place: k });
      }
      return out;
    }).sort((a, b) => b.length - a.length)[0];
    if (line.length < 2) continue;
    used.add(block);
    spots.push(...line);
  }

  // Benches, two people on some of them.
  for (const bench of shuffled(rng, benches)) {
    if (spots.filter((s) => s.act === 'sit').length >= SITTERS) break;
    const pair = rng.chance(0.45);
    const kind = rng.int(0, 2);
    for (const side of pair ? [-1, 1] : [rng.pick([-1, 1])]) {
      const off = side * 0.47;
      spots.push({
        x: bench.x + Math.cos(bench.yaw) * off, z: bench.z - Math.sin(bench.yaw) * off,
        yaw: bench.yaw, act: 'sit', bench, kind: pair ? side > 0 ? 1 : 0 : kind,
      });
    }
  }

  // Twos on the grass, face to face.
  const plots = parkPlots(blocks);
  for (let tries = 0, found = 0; plots.length && tries < 60 && found < CHATS; tries++) {
    const { bounds: b } = rng.pick(plots);
    const x = rng.range(b.x0 + 2.6, b.x1 - 2.6);
    const z = rng.range(b.z0 + 2.6, b.z1 - 2.6);
    // Side-on to the camera as often as not, so both faces show.
    const a = rng.range(0, Math.PI);
    const [dx, dz] = [Math.sin(a) * 0.72, Math.cos(a) * 0.72];
    if (nearCorner(x, z, b) || !clear(x, z, 1.4)) continue;
    if (spots.some((s) => Math.hypot(s.x - x, s.z - z) < 3)) continue;
    found += 1;
    spots.push({ x: x - dx, z: z - dz, yaw: a, act: 'chat', turn: 0 }, { x: x + dx, z: z + dz, yaw: a + Math.PI, act: 'chat', turn: 1 });
  }

  // A walker to each clear stretch of sidewalk, the longest first, two to a block at most.
  const walkers = [];
  const rings = [...built.filter((b) => !used.has(b)).map((b) => b.bounds), ...plots.filter((p) => !p.central).map((p) => p.bounds)];
  const stretches = shuffled(rng, rings).map((bounds) => {
    const path = ringPath(bounds);
    return clearStretches(path, (p) => clear(p.x, p.z, TIGHT)
      && !spots.some((s) => Math.hypot(s.x - p.x, s.z - p.z) < 0.9)).filter((s) => s.length >= MIN_RUN).map((s) => ({ path, ...s }));
  });
  for (const stretch of [0, 1].flatMap((k) => stretches.map((s) => s[k]).filter(Boolean))) {
    if (walkers.length >= WALKERS) break;
    walkers.push({ ...stretch, at: rng.range(0, stretch.length), dir: rng.pick([-1, 1]), speed: rng.range(...WALK_SPEED) });
  }

  return { walkers, spots };
}

/** Not a block a Y or V junction has cut a corner off: its real kerb is not its bounds. */
export const squareBlock = (blocks, block) => !(blocks.bends ?? [])
  .some((b) => b.lower?.includes(block) || (b.bentEdge?.(block) ?? null) !== null);

function shuffled(rng, list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The walk round a block as evenly spaced points, corners rounded, clockwise seen from above. */
export function ringPath(b) {
  const [x0, x1, z0, z1] = [b.x0 + WALK_IN, b.x1 - WALK_IN, b.z0 + WALK_IN, b.z1 - WALK_IN];
  const r = CORNER_R;
  const rough = [];
  for (const [cx, cz, from] of [[x1 - r, z0 + r, -90], [x1 - r, z1 - r, 0], [x0 + r, z1 - r, 90], [x0 + r, z0 + r, 180]]) {
    for (let k = 0; k <= 6; k++) {
      const a = THREE.MathUtils.degToRad(from + k * 15);
      rough.push({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r });
    }
  }
  rough.push(rough[0]);
  const points = [];
  let left = 0;
  for (let i = 0; i + 1 < rough.length; i++) {
    const [p, n] = [rough[i], rough[i + 1]];
    const len = Math.hypot(n.x - p.x, n.z - p.z);
    let s = left;
    for (; s < len; s += PATH_STEP) points.push({ x: p.x + (n.x - p.x) * (s / len), z: p.z + (n.z - p.z) * (s / len) });
    left = s - len;
  }
  return points;
}

/** The unbroken clear stretches of a closed path, longest first: `{ start, length, loop }`, length in units. */
function clearStretches(path, ok) {
  const free = path.map(ok);
  const n = path.length;
  if (free.every(Boolean)) return [{ start: 0, length: n * PATH_STEP, loop: true }];
  const out = [];
  for (let i = 0; i < n; i++) {
    if (!free[i] || free[(i + n - 1) % n]) continue;
    let k = 1;
    while (k < n && free[(i + k) % n]) k += 1;
    out.push({ start: i, length: (k - 1) * PATH_STEP, loop: false });
  }
  return out.sort((a, b) => b.length - a.length);
}

/** A walker's place `s` units along their stretch, with the heading for somebody going forwards. */
export function onPath(walker, s, out = {}) {
  const { path, start } = walker;
  const n = path.length;
  const at = start + s / PATH_STEP;
  const i = Math.floor(at);
  const a = path[((i % n) + n) % n];
  const b = path[(((i + 1) % n) + n) % n];
  const k = at - i;
  out.x = a.x + (b.x - a.x) * k;
  out.z = a.z + (b.z - a.z) * k;
  out.yaw = Math.atan2(b.x - a.x, b.z - a.z);
  return out;
}

// ---------------------------------------------------------------- who they are

/**
 * @param places     `planNeighbors`' answer
 * @param watch      the taxi watch (game/scatter.js), or null to stand their ground
 * @param reachable  () => whether the taxi can leave the road at all: following its lanes it never
 *                   touches the sidewalk, and nobody should flinch at a taxi turning a corner
 * @param ridersAt   () => where riders are waiting, `[{ x, z }]`
 * @param benchUp    (x, z) => whether the bench there is still standing (game/streetprops.js)
 * @param groundAt   (x, z) => height of the ground, for somebody chased off the sidewalk
 */
export function createNeighbors(scene, rng, places, {
  watch = null, reachable = () => true, ridersAt = () => [], groundAt = () => STAND_Y, clear = () => true, dancingAt = null, benchUp = () => true,
} = {}) {
  const group = new THREE.Group();
  group.name = 'neighbors';
  const everybody = [
    ...places.walkers.map((walk) => ({ walk, ...onPath(walk, walk.at) })),
    ...places.spots,
  ].slice(0, PER_BATCH * BATCHES);
  if (!everybody.length) return { group, people: [], entryObjects: [], update() {}, batches: [] };

  // One of them has a cactus where a head should be, and nobody mentions it.
  const deck = createLookDeck(rng, everybody.length, { strange: 0 });
  const odd = rng.int(0, everybody.length - 1);
  const material = stampGhostMask(propMaterial({ smooth: true }));

  const people = everybody.map((place, i) => {
    const look = i === odd ? dealLook(rng, { object: rng.pick(['cactus', 'light']) }) : deck.next();
    const person = createPerson({ look, pickable: null, batched: true });
    // The entrance wave scales this one, and `root` inside it is where they are.
    const holder = new THREE.Group();
    holder.position.set(place.x, STAND_Y, place.z);
    const root = new THREE.Group();
    holder.add(root);
    root.add(person.group);
    const p = {
      ...place, person, holder, root, look,
      x: place.x, z: place.z, yaw: place.yaw, home: { x: place.x, z: place.z },
      t: rng.range(0, 40), cycles: rng.next(), pause: 0, going: place.walk?.dir ?? 1, seen: true,
      gone: place.walk?.at ?? 0,
    };
    if (watch) {
      p.dodge = createDodger({
        person,
        onEnd: ({ x, z, yaw }) => { p.x = x; p.z = z; p.yaw = yaw; p.pause = 0.6; },
      });
    }
    p.env = {
      horizon: WARNING, reachable, groundY: groundAt, home: () => p.home,
      free: (x, z) => clear(x, z, TIGHT),
    };
    return p;
  });

  // Down the city in rows and across it in halves, so a batch is a neighborhood.
  const byRow = [...people].sort((a, b) => a.z - b.z);
  const perRow = PER_BATCH * 2;
  const batches = [];
  for (let i = 0; i < byRow.length; i += perRow) {
    const row = byRow.slice(i, i + perRow).sort((a, b) => a.x - b.x);
    for (let k = 0; k < row.length; k += PER_BATCH) batches.push(createBatch(row.slice(k, k + PER_BATCH), material));
  }
  for (const batch of batches) group.add(batch.mesh);
  scene.add(group);

  const spot = {};
  const frustum = new THREE.Frustum();
  const view = new THREE.Matrix4();
  const ball = new THREE.Sphere(new THREE.Vector3(), 3.2);

  /** Walk, or stand at the end of the stretch for a moment and turn round. */
  function stepWalk(p, dt, riders) {
    const { walk } = p;
    if (p.pause > 0) { p.pause -= dt; return; }
    const next = p.gone + p.going * walk.speed * dt;
    onPath(walk, next, spot);
    const meets = riders.some((r) => Math.hypot(r.x - spot.x, r.z - spot.z) < RIDER_ROOM
      && Math.hypot(r.x - spot.x, r.z - spot.z) < Math.hypot(r.x - p.home.x, r.z - p.home.z));
    if (meets || (!walk.loop && (next < 0 || next > walk.length))) {
      p.going *= -1;
      p.pause = meets ? 0.4 : rng.range(...PAUSE);
      return;
    }
    p.gone = next;
    p.home.x = spot.x;
    p.home.z = spot.z;
    p.x = spot.x;
    p.z = spot.z;
    p.heading = spot.yaw + (p.going < 0 ? Math.PI : 0);
    p.cycles += p.person.strollRate(walk.speed) * dt;
  }

  /** Turn towards `to` at a walking person's rate rather than snapping round. */
  const ease = (from, to, dt) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * Math.min(1, dt * 7);

  function poseOf(p) {
    const { person, t } = p;
    if (dancingAt?.(p.x, p.z)) { person.dance(t); return; }
    if (p.walk) {
      if (p.pause > 0) person.loiter(p.phone ? 'phone' : 'idle', t);
      else person.stroll(p.cycles, t);
    } else if (p.unseated) person.loiter(p.phone ? 'phone' : 'idle', t);
    else if (p.act === 'sit') person.sit(t, BENCH_SEAT_Y + 0.035, p.kind);
    else if (p.act === 'chat') person.loiter(Math.floor(t / 5 + p.turn) % 2 ? 'chat' : 'idle', t);
    else person.loiter(['tapping', 'phone', 'idle'][p.place % 3], t);
  }

  /**
   * The taxi has had somebody's bench: they are left standing in front of where it was, and sit down again once
   * there is a new one and nobody is looking.
   */
  function stepSeat(p) {
    const up = benchUp(p.bench.x, p.bench.z);
    if (up === !p.unseated) return;
    if (!up) {
      // In front of it, or on the walk behind if a tree or the like is there. The walk has less room.
      const [sx, sz] = [Math.sin(p.home.yaw), Math.cos(p.home.yaw)];
      const step = clear(p.home.x + sx * 1.5, p.home.z + sz * 1.5, TIGHT) ? 1.5 : -1.1;
      const [fx, fz] = [sx * Math.sign(step), sz * Math.sign(step)];
      p.unseated = { x: p.home.x, z: p.home.z };
      p.home.x += sx * step;
      p.home.z += sz * step;
      if (p.dodge && !p.dodge.state.phase) p.dodge.startle(p.x, p.z, p.yaw, fx, fz, 1.5);
    } else if (!p.seen && !p.dodge?.state.phase) {
      Object.assign(p.home, p.unseated);
      p.x = p.home.x;
      p.z = p.home.z;
      p.yaw = p.home.yaw;
      p.unseated = null;
    }
  }

  /** @param camera  whose view decides who is worth posing; without one, everybody is. */
  function update(dt, camera = null) {
    const riders = ridersAt();
    if (camera) frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const p of people) {
      p.t += dt;
      if (p.act === 'sit') stepSeat(p);
      const dodging = p.dodge ? p.dodge.update(dt, p.x, p.z, p.yaw, watch, p.env) : false;
      if (dodging) {
        p.x = p.dodge.state.x;
        p.z = p.dodge.state.z;
      } else if (p.walk) {
        stepWalk(p, dt, riders);
        p.yaw = ease(p.yaw, p.heading ?? p.yaw, dt);
      } else p.yaw = ease(p.yaw, p.home.yaw ?? p.yaw, dt);
      ball.center.set(p.x, 1.4, p.z);
      p.seen = !camera || frustum.intersectsSphere(ball);
      if (!p.seen) continue;
      if (dodging) {
        p.dodge.apply(p.root, groundAt(p.x, p.z) - STAND_Y);
      } else {
        poseOf(p);
        p.root.position.set(p.x, 0, p.z);
        p.root.rotation.set(0, p.yaw, 0);
      }
      // `holder` stands where they started, for the entrance wave to grow them out of; `root` is
      // measured from it.
      p.root.position.x -= p.holder.position.x;
      p.root.position.z -= p.holder.position.z;
      p.holder.updateMatrixWorld(true);
    }
    for (const batch of batches) batch.settle();
  }

  for (const p of people) {
    p.home.yaw = p.walk ? undefined : p.yaw;
    p.phone = rng.chance(0.5);
  }
  update(0);

  /** Something has gone off at (x, z): anybody on foot within `r` of it runs, hands to their head once clear. */
  function startle(x, z, r) {
    for (const p of people) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d >= r || d < 1e-3 || !p.dodge || p.act === 'sit') continue;
      p.dodge.startle(p.x, p.z, p.yaw, (p.x - x) / d, (p.z - z) / d, r - d);
    }
  }

  return {
    group, people, batches, update, startle,
    entryObjects: people.map((p, i) => ({ object: p.holder, x: p.x, z: p.z, rand: (i * 0.37) % 1 })),
  };
}

/** Seconds of warning a neighbor gets. The parks' players get 1.2; at that the whole sidewalk jumps every time the taxi turns a corner. */
const WARNING = 0.55;

/** Up to `PER_BATCH` people on one mesh. Short of that, the skeleton is padded so every batch shares one pipeline. */
function createBatch(people, material) {
  const parts = people.map((p, k) => {
    const geo = peopleGeometry(p.look).clone();
    const skin = geo.attributes.skinIndex;
    for (let i = 0; i < skin.count; i++) skin.setX(i, skin.getX(i) + k * BONES.length);
    return geo;
  });
  const geometry = mergeGeometries(parts, false);
  parts.forEach((geo) => geo.dispose());
  const bones = people.flatMap((p) => p.person.bones);
  while (bones.length < PER_BATCH * BONES.length) bones.push(new THREE.Bone());
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = 'neighbors-batch';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.bind(new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4())), new THREE.Matrix4());
  // Round whoever is in it, wherever they have walked to. Shared by the two things that cull by it:
  // three, off the mesh, and the shadow cull (game/shadowcull.js), off the geometry.
  const sphere = new THREE.Sphere();
  mesh.boundingSphere = sphere;
  geometry.boundingSphere = sphere;
  const box = new THREE.Box3();
  const at = new THREE.Vector3();
  return {
    mesh, people,
    settle() {
      box.makeEmpty();
      let seen = false;
      for (const p of people) { box.expandByPoint(at.set(p.x, 1.4, p.z)); seen ||= p.seen; }
      box.getBoundingSphere(sphere);
      sphere.radius += 3;
      mesh.visible = seen;
    },
  };
}
