import * as THREE from 'three';
import { createParcelPin, createParcelDropPin } from '../geometry/marker.js';
import { createPerson } from '../geometry/person.js';
import { createSleigh, presentGeometry, PRESENT_H, PRESENT_SIZE } from '../geometry/sleigh.js';
import { KERB_H } from '../city/ground.js';
import { cityNetwork } from '../city/roadnet.js';
import { deckHeightAt } from '../city/river.js';
import { propMaterial, bakeColor } from '../util/geo.js';
import { skipWhenEmpty } from '../util/emptypools.js';
import { PALETTE } from '../palette.js';
import { allIntersections } from './route.js';
import { markOccluder } from './ssao.js';
import { ARRIVE_RADIUS, blockDistance, cornerFor, intersectionCentre } from './fares.js';
import { offDutyCorner } from './lunchrush.js';
import { BUZZ_SECS, KEPT_SECS } from './letterhunt.js';

// Santa's sleigh: an off-duty event for the holidays (game/breakevents.js). Tyler, 2026-12-24:
// "help return presents to santa!", and "visually we have santa fly over the city and presents
// rain down landing in the streets for collection. even more fun if the ground is covered in snow!!"
//
// While the break offers it, a present stands on a corner a couple of blocks from the taxi under
// the purple "!", and the snow starts sweeping in from a corner of the island (main.js asks the
// weather for it on 'offered'). Drive onto the present and the sleigh comes in low over the taxi,
// throwing `PRESENTS` presents that arc down and bounce into the streets round it, and Santa turns up
// on a corner two or three blocks off. The taxi picks up whatever it drives through, and the presents
// are paid for when they are handed back to him, `PRESENT_PAY` each — any number of trips, inside
// `COLLECT_SECONDS`. Anything still in the road or the cab when the clock runs out melts into the
// snow: it pays nothing, and an event never costs the run.
//
// Presents land on lanes (the road network's own paths), never on a roof or in the river: a present
// the taxi cannot reach is a promise the event cannot keep. Integrated per frame like the box
// truck's spilt load (game/boxspill.js), because a present can land on an arched bridge.
//
// No DOM and no money: main.js turns the events into cash and cards.

/** Presents thrown in one pass. */
export const PRESENTS = 12;
/** Cash for each one handed back. Twelve is $120, the robbery's money for a clean sweep. */
export const PRESENT_PAY = 10;
/** Seconds from the present being taken to the last one melting. Untuned. */
export const COLLECT_SECONDS = 40;
/** How near the taxi's centre a present has to be to be collected, in world units. */
export const COLLECT_R = 2.6;

// The pass. Low over the rooftops (the tallest tower is 16), fast enough to be an event, from far
// enough out that it flies in rather than appearing.
const ALT = 19;
const SPEED = 30;
const RUN_IN = 95;
/** Presents are thrown while the sleigh is within this of the taxi, along its line. */
const DROP_HALF = 26;
/** How far from the taxi presents land, and how far apart. */
const LAND_R = 34;
const LAND_APART = 3.2;
/** A present's fall: seconds in the air, gravity, and the bounces off the road. */
const FALL_T = [1.0, 1.5];
const GRAVITY = 30;
const BOUNCES = 2;
const BOUNCE = 0.42;
const BOUNCE_MIN_VY = 1.5;
const SCATTER = 1.4;
const TUMBLE = [5, 11];
const SETTLE = 0.25;
/** How long a collected present takes to pop, and a missed one to melt. */
const POP_T = 0.3;
const MELT_T = 0.6;
/** Offer corner, in blocks from the taxi. */
const OFFER_NEAR = 2;
const OFFER_FAR = 3;

const UP = new THREE.Vector3(0, 1, 0);
const smoothstep = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.min(1, Math.max(0, t));

/** A wrapped present on its own, for the offer's corner: the pool's two halves in one colour. */
function standingPresent() {
  const { paper, ribbon } = presentGeometry();
  const group = new THREE.Group();
  group.name = 'santa-offer-present';
  const inner = new THREE.Group();
  inner.scale.setScalar(1.25);
  group.add(inner);
  const material = propMaterial();
  inner.add(new THREE.Mesh(bakeColor(paper, new THREE.Color(PALETTE.presentWraps[0])), material));
  inner.add(new THREE.Mesh(ribbon, material));
  for (const m of inner.children) m.castShadow = true;
  return {
    group,
    idle: (t) => { inner.rotation.y = t * 1.2; inner.position.y = 0.12 + 0.12 * Math.abs(Math.sin(t * 3)); },
    rest: () => { inner.rotation.y = 0; inner.position.y = 0.12; },
  };
}

/**
 * @param scene  where everything goes
 * @param rng    its own stream (makeRng)
 */
export function createSantaRun({ scene, rng }) {
  const group = new THREE.Group();
  group.name = 'santa-run';
  scene.add(group);

  const offer = createParcelPin(standingPresent);
  offer.group.visible = false;
  group.add(offer.group);

  // Santa on his corner, where the presents go back: a courier drop pad with him standing on it.
  const santaPin = createParcelDropPin();
  const santaFigure = createPerson({ pickable: null });
  santaFigure.setSanta?.(true);
  santaFigure.group.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  santaPin.postGroup.add(santaFigure.group);
  santaPin.group.visible = false;
  group.add(santaPin.group);

  const sleigh = createSleigh();
  sleigh.group.visible = false;
  group.add(sleigh.group);

  // The presents: one instanced mesh for the paper (a wrap colour per slot) and one for the ribbon.
  const { paper, ribbon } = presentGeometry();
  const paperMesh = skipWhenEmpty(new THREE.InstancedMesh(paper, propMaterial(), PRESENTS));
  const ribbonMesh = skipWhenEmpty(new THREE.InstancedMesh(ribbon, propMaterial(), PRESENTS));
  for (const mesh of [paperMesh, ribbonMesh]) {
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // They go all over the city: see CLAUDE.md on a moving InstancedMesh.
    mesh.frustumCulled = false;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  paperMesh.name = 'santa-presents';
  ribbonMesh.name = 'santa-ribbons';
  const tint = new THREE.Color();
  for (let n = 0; n < PRESENTS; n++) {
    paperMesh.setColorAt(n, tint.set(PALETTE.presentWraps[n % PALETTE.presentWraps.length]));
  }
  markOccluder(group);

  const presents = Array.from({ length: PRESENTS }, () => ({
    phase: 'free',          // free | wait | air | rest | pop | melt
    x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, tx: 0, tz: 0,
    bounces: 0, age: 0, yaw: 0,
    axis: new THREE.Vector3(1, 0, 0), spin: 0,
    quat: new THREE.Quaternion(), qLand: new THREE.Quaternion(),
  }));

  const state = {
    /** 'idle' | 'offer' | 'run' */
    phase: 'idle',
    /** The offer's corner, `{ i, j }`. */
    spot: null,
    clock: 0,
    collected: 0,
    /** Presents in the cab, not yet handed back. */
    held: 0,
    returned: 0,
    /** Santa's corner, `{ i, j }`. */
    home: null,
    thrown: 0,
    elapsed: 0,
    /** When the time ran out, for `timer`. */
    /** `elapsed` when the last one finished. */
    over: -Infinity,
    // The pass: where it is aimed (the taxi when the present was taken), its heading, how far along.
    cx: 0, cz: 0, dx: 1, dz: 0, s: 0,
    targets: [],
  };

  let lastTaken = [];
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const qTmp = new THREE.Quaternion();
  const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  const ground = (x, z) => deckHeightAt(x, z).y;

  function place(pin, spot) {
    const centre = intersectionCentre(spot.i, spot.j);
    const corner = cornerFor(spot.i, spot.j);
    pin.group.position.set(centre.x, 0.12, centre.z);
    pin.postGroup.position.set(corner.x - centre.x, KERB_H, corner.z - centre.z);
    pin.group.visible = true;
    pin.ring?.appear();
  }

  function placeOffer(spot) {
    const centre = intersectionCentre(spot.i, spot.j);
    const corner = cornerFor(spot.i, spot.j);
    offer.group.position.set(centre.x, 0.12, centre.z);
    offer.postGroup.position.set(corner.x - centre.x, KERB_H, corner.z - centre.z);
    offer.group.visible = true;
    offer.ring?.appear();
    offer.standing?.rest?.();
  }

  /** A corner two or three blocks from (x, z) that an off-duty mark may stand on. */
  function chooseOffer(taxi, taken) {
    let here = null;
    let best = Infinity;
    const all = allIntersections();
    for (const s of all) {
      const c = intersectionCentre(s.i, s.j);
      const d = Math.hypot(c.x - taxi.x, c.z - taxi.z);
      if (d < best) { best = d; here = s; }
    }
    const ok = all.filter((s) => {
      const b = blockDistance(s, here);
      return b >= OFFER_NEAR && b <= OFFER_FAR && offDutyCorner(s, taken);
    });
    return ok.length ? rng.pick(ok) : null;
  }

  /** `PRESENTS` points on lanes within `LAND_R` of (x, z), spread apart. */
  function chooseTargets(x, z) {
    const lanes = (cityNetwork()?.lanes ?? []).filter((l) => l.path && l.length > 2);
    const candidates = [];
    for (const lane of lanes) {
      for (let s = 1; s < lane.length - 1; s += 2.5) {
        const p = lane.path.at(s);
        if (Math.hypot(p.x - x, p.z - z) < LAND_R) candidates.push(p);
      }
    }
    const out = [];
    for (let tries = 0; out.length < PRESENTS && tries < 400 && candidates.length; tries++) {
      const p = rng.pick(candidates);
      if (out.every((o) => Math.hypot(o.x - p.x, o.z - p.z) >= LAND_APART)) out.push({ x: p.x, z: p.z });
    }
    return out;
  }

  function sleighAt(s) {
    return { x: state.cx + state.dx * s, y: ALT, z: state.cz + state.dz * s };
  }

  function throwPresent(p, from, target) {
    const T = rng.range(FALL_T[0], FALL_T[1]);
    const gy = ground(target.x, target.z);
    p.phase = 'air';
    p.x = from.x; p.y = from.y - 1; p.z = from.z;
    p.vx = (target.x - p.x) / T;
    p.vz = (target.z - p.z) / T;
    p.vy = (gy - p.y + 0.5 * GRAVITY * T * T) / T;
    p.tx = target.x; p.tz = target.z;
    p.bounces = BOUNCES;
    p.age = 0;
    p.axis.set(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize();
    p.spin = rng.range(TUMBLE[0], TUMBLE[1]);
    p.quat.identity();
    p.yaw = rng.range(0, Math.PI * 2);
  }

  function land(p, g) {
    p.y = g;
    if (p.bounces > 0 && -p.vy > BOUNCE_MIN_VY) {
      p.bounces -= 1;
      p.vy = -p.vy * BOUNCE;
      // A bounce keeps a present near where it was thrown: a little scatter, not the throw's speed.
      p.vx = rng.range(-SCATTER, SCATTER);
      p.vz = rng.range(-SCATTER, SCATTER);
      p.spin *= 0.5;
      return;
    }
    p.phase = 'rest';
    p.age = 0;
    p.qLand.copy(p.quat);
  }

  function stepPresent(p, dt) {
    p.age += dt;
    if (p.phase === 'air') {
      p.vy -= GRAVITY * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      qTmp.setFromAxisAngle(p.axis, p.spin * dt);
      p.quat.premultiply(qTmp);
      const g = ground(p.x, p.z);
      if (p.vy < 0 && p.y <= g) land(p, g);
    } else if (p.phase === 'rest') {
      p.y = ground(p.x, p.z);
      qTmp.setFromAxisAngle(UP, p.yaw);
      p.quat.copy(p.qLand).slerp(qTmp, smoothstep(clamp01(p.age / SETTLE)));
    } else if ((p.phase === 'pop' && p.age >= POP_T) || (p.phase === 'melt' && p.age >= MELT_T)) {
      p.phase = 'free';
    }
  }

  function write() {
    for (let n = 0; n < PRESENTS; n++) {
      const p = presents[n];
      if (p.phase === 'free' || p.phase === 'wait') {
        paperMesh.setMatrixAt(n, ZERO);
        ribbonMesh.setMatrixAt(n, ZERO);
        continue;
      }
      let k = 1;
      let lift = 0;
      // A collected present jumps up and shrinks away; a missed one sinks into the snow.
      if (p.phase === 'pop') { const t = clamp01(p.age / POP_T); k = 1 + 0.6 * t - 1.6 * t * t; lift = 1.6 * t; }
      if (p.phase === 'melt') { const t = clamp01(p.age / MELT_T); k = 1 - smoothstep(t); }
      // The geometry stands on y = 0; tumbling in the air it turns about its own middle.
      const mid = (PRESENT_H * PRESENT_SIZE) / 2;
      pos.set(0, -mid * k, 0).applyQuaternion(p.quat);
      pos.x += p.x;
      pos.y += p.y + mid + lift;
      pos.z += p.z;
      scl.setScalar(Math.max(0, k));
      m.compose(pos, p.quat, scl);
      paperMesh.setMatrixAt(n, m);
      ribbonMesh.setMatrixAt(n, m);
    }
    paperMesh.instanceMatrix.needsUpdate = true;
    ribbonMesh.instanceMatrix.needsUpdate = true;
  }
  write();

  function endRun(events, type) {
    for (const p of presents) {
      if (p.phase === 'air' || p.phase === 'rest' || p.phase === 'wait') { p.phase = 'melt'; p.age = 0; }
    }
    events.push({ type, returned: state.returned, lost: state.thrown - state.returned, thrown: state.thrown });
    state.held = 0;
    if (type === 'finished') state.over = state.elapsed;
    santaPin.ring?.vanish();
    state.phase = 'idle';
  }

  /**
   * @param open   may the event be offered right now (`breakEvents.open('santa')`, nothing in the way)?
   * @param taken  corners other marks stand on, `[{ i, j }]`
   * @param over   the run has ended
   * @returns the frame's events: 'offered', 'withdrawn', 'started', 'thrown', 'collected', 'returned',
   *          'finished'
   */
  function update(dt, taxi, { open = false, taken = [], over = false } = {}) {
    lastTaken = taken;
    const events = [];
    state.elapsed += dt;
    if (over) {
      if (state.phase === 'offer') { offer.ring?.hideNow(); offer.group.visible = false; state.phase = 'idle'; events.push({ type: 'withdrawn' }); }
      if (state.phase === 'run') endRun(events, 'withdrawn');
    } else if (state.phase === 'idle' && open && taxi) {
      const spot = chooseOffer(taxi, taken);
      if (spot) {
        state.spot = spot;
        placeOffer(spot);
        state.phase = 'offer';
        events.push({ type: 'offered' });
      }
    } else if (state.phase === 'offer') {
      const c = intersectionCentre(state.spot.i, state.spot.j);
      if (!open) {
        offer.ring?.vanish();
        state.phase = 'idle';
        events.push({ type: 'withdrawn' });
      } else if (taxi && Math.hypot(taxi.x - c.x, taxi.z - c.z) < ARRIVE_RADIUS) {
        offer.ring?.vanish();
        state.phase = 'run';
        state.clock = COLLECT_SECONDS;
        state.collected = 0;
        state.held = 0;
        state.returned = 0;
        state.thrown = 0;
        // Santa two or three blocks from where the present was, clear of it and of the other marks.
        state.home = chooseOffer(taxi, [state.spot, ...lastTaken]) ?? state.spot;
        place(santaPin, state.home);
        // Aimed at the taxi, on a heading off the street grid so it reads as flying over the city
        // rather than down a road.
        state.cx = taxi.x;
        state.cz = taxi.z;
        const a = rng.range(0, Math.PI * 2);
        state.dx = Math.cos(a);
        state.dz = Math.sin(a);
        state.s = -RUN_IN;
        state.targets = chooseTargets(taxi.x, taxi.z);
        sleigh.group.visible = true;
        sleigh.group.rotation.y = -a;
        events.push({ type: 'started', presents: state.targets.length });
      }
    }

    if (state.phase === 'run') {
      state.clock = Math.max(0, state.clock - dt);
      // Throw on the pass, spread evenly over the stretch nearest the taxi.
      const span = 2 * DROP_HALF;
      const due = Math.min(state.targets.length,
        Math.floor(((state.s + DROP_HALF) / span) * state.targets.length) + (state.s >= -DROP_HALF ? 1 : 0));
      while (state.thrown < due) {
        const p = presents[state.thrown];
        throwPresent(p, sleighAt(state.s), state.targets[state.thrown]);
        state.thrown += 1;
        events.push({ type: 'thrown', left: state.targets.length - state.thrown });
      }
      if (taxi) {
        for (const p of presents) {
          if ((p.phase !== 'air' && p.phase !== 'rest') || p.y - ground(p.x, p.z) > 2.2) continue;
          if (Math.hypot(p.x - taxi.x, p.z - taxi.z) >= COLLECT_R) continue;
          p.phase = 'pop';
          p.age = 0;
          state.collected += 1;
          state.held += 1;
          events.push({ type: 'collected', held: state.held, x: p.x, z: p.z });
        }
        const home = intersectionCentre(state.home.i, state.home.j);
        if (state.held > 0 && Math.hypot(taxi.x - home.x, taxi.z - home.z) < ARRIVE_RADIUS) {
          events.push({ type: 'returned', count: state.held, value: state.held * PRESENT_PAY });
          state.returned += state.held;
          state.held = 0;
        }
      }
      const allOut = state.thrown >= state.targets.length;
      const lying = presents.some((p) => p.phase === 'air' || p.phase === 'rest');
      if (allOut && !lying && state.held === 0) endRun(events, 'finished');
      else if (state.clock <= 0) endRun(events, 'finished');
    }

    // The sleigh flies its pass whatever the event is doing, and is gone once it is well past.
    if (sleigh.group.visible) {
      state.s += SPEED * dt;
      const at = sleighAt(state.s);
      sleigh.group.position.set(at.x, at.y, at.z);
      sleigh.bob(state.elapsed);
      if (state.s > RUN_IN * 1.6) sleigh.group.visible = false;
    }
    for (const p of presents) stepPresent(p, dt);
    write();
    if (santaPin.group.visible) {
      santaPin.ring?.update(state.elapsed);
      santaFigure.group.rotation.y = Math.PI / 4 + 0.25 * Math.sin(state.elapsed * 2);
      if (santaPin.ring && !santaPin.ring.group.visible && !santaPin.ring.isLeaving()) santaPin.group.visible = false;
    }
    if (offer.group.visible) {
      offer.standing?.idle?.(state.elapsed);
      offer.ring?.update(state.elapsed);
      if (offer.ring && !offer.ring.group.visible && !offer.ring.isLeaving()) offer.group.visible = false;
    }
    return events;
  }

  return {
    state,
    update,
    /** The present has been taken: the break's countdown holds (main.js `errand`). */
    active: () => state.phase === 'run',
    offering: () => state.phase === 'offer',
    offerAt: () => (state.spot && state.phase === 'offer' ? cornerFor(state.spot.i, state.spot.j) : null),
    /** The sleigh's position while it is up, for a camera or a label. */
    sleighAt: () => (sleigh.group.visible ? sleigh.group.position : null),
    /** Santa's corner while there are presents in the cab to hand back, for the "!" over him. */
    homeAt: () => (state.phase === 'run' && state.held > 0 ? cornerFor(state.home.i, state.home.j) : null),
    /**
     * Where the edge arrow points: the nearest present still in the road, or Santa once the road is
     * clear and the cab still has some aboard. `{ x, z }`.
     */
    nextMark(taxi) {
      const p = this.nearestPresent(taxi);
      if (p) return p;
      return state.phase === 'run' && state.held > 0 ? cornerFor(state.home.i, state.home.j) : null;
    },
    /** The nearest present still lying in the road, `{ x, z }`. */
    nearestPresent(taxi) {
      let best = null;
      let bestD = Infinity;
      for (const p of presents) {
        if (p.phase !== 'rest' && p.phase !== 'air') continue;
        const d = taxi ? Math.hypot(p.x - taxi.x, p.z - taxi.z) : 0;
        if (d < bestD) { bestD = d; best = p; }
      }
      return best && { x: best.x, z: best.z };
    },
    /** As the lunch rush's: the presents picked up, of all that fall, and once it is over the ones Santa got back. */
    timer() {
      const on = state.phase === 'run';
      const since = state.elapsed - state.over;
      if (!on && since >= KEPT_SECS) return null;
      const goal = state.targets.length;
      const spent = !on && (state.returned === goal || since >= BUZZ_SECS);
      return { name: 'Presents', left: state.clock, done: on ? state.collected : state.returned, goal, mark: 'present', spent };
    },
    label() {
      if (state.phase !== 'run') return null;
      return `Presents · ${state.held} aboard`;
    },
    seconds: () => (state.phase === 'run' ? Math.ceil(state.clock) : null),
    settleMarkers() { offer.ring?.settle?.(); },
    reset() {
      update(0, null, { over: true });
      for (const p of presents) p.phase = 'free';
      sleigh.group.visible = false;
      santaPin.ring?.hideNow();
      santaPin.group.visible = false;
      write();
      state.elapsed = 0;
      state.over = -Infinity;
    },
  };
}
