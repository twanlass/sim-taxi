import * as THREE from 'three';
import { cityNetwork } from '../city/roadnet.js';
import { isRiverGap } from '../city/grid.js';
import { drawbridgeLine } from '../city/river.js';
import { planLTrain, RAIL_TOP } from './ltrain.js';
import { propMaterial } from '../util/geo.js';
import { markOccluder } from './ssao.js';
import { sightlineClear } from './sightline.js';
import { sinkShadowCaster } from './scene.js';
import { STOP_SETBACK, airborneHeight, setParkedRigs } from '../sim/traffic.js';
import { beaconLit } from '../geometry/garbage.js';
import { coneGeometry, CONE_REST_Y } from '../geometry/roadworks.js';
import {
  createRampTruckMesh, RIG_LEN, RIG_W, RAMP_LEN, LIP_Y, RAMP_TH,
} from '../geometry/ramptruck.js';

// Parked ramp trucks: a flatbed with its bed tilted down to the road, coned off at the kerb (geometry/ramptruck.js;
// Tyler, 2026-12-27: "traffic sort of goes around it in the lane. But of course, you being a taxi, you
// just drive straight up and launch off the ramp").
//
// **Scenery that is a move.** One stands in the same place all run, off the city seed, so it
// is something the player learns and plans a line through, like the arched bridges, and a city with a
// far-off river still has Big Air in it. Three systems meet at one:
//  - Traffic moves over beside it and back (`setParkedRigs` in sim/traffic.js). The lane is
//    not closed and no light is any different.
//  - Free driving goes up it and off it (`ramps` in game/freedrive.js, `planRampAir` in sim/traffic.js):
//    over the cab, across the junction, and down in the street beyond.
//  - Anything else that touches it meets a capsule: the sides, and the ramp at a walking pace.
//
// Following its lanes (`?steer=classic`) the taxi goes round it as traffic does. `?ramptruck=classic`
// has none.

const PARAM = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('ramptruck')
  : globalThis.process?.env?.RAMPTRUCK;
export const RAMPTRUCK_MODE = PARAM === 'classic' ? 'classic' : 'on';

// One a city. It was two, and the app's city put both on one street: "Two on one road is to many", then
// "Just one pls" (Tyler, 2026-12-29). MIN_SEP is what would keep a second one off its neighbour.
const COUNT = 1;
const MIN_SEP = 45;            // two blocks apart
/** The ramp's toe, along the lane. Behind it the cones, in front of the truck a clear corner. */
export const TOE_S = 2.6;
const MIN_LANE = 13;           // 13.5 on an ordinary street; one beside an arterial is shorter
const KERB_GAP = 0.05;
// The window past the far junction it may land in, as Big Air's (`AIR_LAND_*` in sim/traffic.js).
const LAND_MIN = 0.8;
const LAND_HOLD = 1.5;
// A slow taxi's hop comes down this far past the truck's nose (`planRampAir`'s `hop`).
const HOP_PAST = 2.6;

// Dropped rather than set out: along the lane, and across it from the truck's middle (+ is the kerb), the
// furthest back first. Four in an even taper read as "too perfect of a line" (Tyler, 2026-12-28). The last
// has been knocked over, on the kerb side where the taxi's line up the bed misses it.
const CONES = [[0.4, -0.25], [1.95, -1.05], [1.45, 0.95, true]];
const CONE_STRAY = 0.14;
const CONE_KNOCK = 1.65;
const CONE_G = 26;
const CONE_BACK = 70;          // once the taxi is this far off, somebody has stood them up again

/**
 * Where it stands (a list, of one): `[{ lane, x, z, dx, dz, yaw, laneOff, window }]`, the toe and the way it climbs.
 * After the city's height field is built, since the ramp has to be in sight of the camera.
 */
export function planRampTrucks(rng, blocks, { keepOut = [], rails = true } = {}) {
  if (RAMPTRUCK_MODE === 'classic') return [];
  const net = cityNetwork();
  // `rails: false`: a city with the L switched off (`?ltrain=classic`), and the street truck's own checks.
  const onto = rails ? railTruck(net, keepOut) : null;
  if (onto) return [onto];
  const candidates = [];
  const span = drawbridgeLine();
  const atDrawbridge = (n) => n.gi === span && (isRiverGap(n.gj) || isRiverGap(n.gj - 1));
  for (const lane of net.lanes) {
    if (lane.degenerate || lane.path?.kind !== 'line' || lane.edge.oneway || lane.length < MIN_LANE) continue;
    const a = net.nodeById.get(lane.edge.a);
    const b = net.nodeById.get(lane.edge.b);
    if (!a || !b || (a.gi === b.gi && isRiverGap(Math.min(a.gj, b.gj)))) continue;
    // Not at the drawbridge's own corners: the barrier arms and pillars stand there, and the bridge is
    // already that junction's jump. The truck Tyler circled to remove stood with its cones at one.
    if (atDrawbridge(a) || atDrawbridge(b)) continue;
    const t = lane.path.tangentAt(0);
    const dx = Math.round(t.x);
    const dz = Math.round(t.z);
    if (Math.abs(dx - t.x) + Math.abs(dz - t.z) > 1e-3) continue;
    // Tail to the camera, which looks down the city from +X +Z and never turns. The bed climbs at 27
    // degrees and the camera looks down at 33, so parked the other way the bed is a sliver and what is
    // left is a truck and some cones.
    if (dx + dz > 0) continue;
    // Straight on, a street to come down in.
    const on = lane.exits.map((id) => net.turnById.get(id)).find((tn) => tn.hand === 'straight');
    const beyond = on && net.laneById.get(on.outLane);
    if (!beyond || beyond.path.kind !== 'line' || beyond.length < 9) continue;
    const kerb = lane.edge.halfWidth - lane.edge.laneOffset;
    const laneOff = kerb - KERB_GAP - RIG_W / 2;
    const p = lane.path.at(TOE_S);
    const x = p.x - dz * laneOff;
    const z = p.z + dx * laneOff;
    // An ordinary block beside it: the landmarks have driveways, queues and doors on their kerbs.
    const mid = { x: x + dx * RIG_LEN / 2, z: z + dz * RIG_LEN / 2 };
    const px = mid.x - dz * (RIG_W / 2 + 0.6);
    const pz = mid.z + dx * (RIG_W / 2 + 0.6);
    const block = [...blocks].find(({ bounds: r }) => r && px > r.x0 && px < r.x1 && pz > r.z0 && pz < r.z1);
    if (!block || (block.type !== 'built' && block.type !== 'park')) continue;
    let seen = true;
    for (const h of [0.4, RIG_LEN * 0.35, RIG_LEN * 0.65, RIG_LEN - 0.4]) {
      if (!sightlineClear(x + dx * h, h * 0.2 + 0.5, z + dz * h)) seen = false;
    }
    if (!seen) continue;
    if (keepOut.some((k) => {
      const along = Math.max(-TOE_S, Math.min(RIG_LEN, (k.x - x) * dx + (k.z - z) * dz));
      return Math.hypot(k.x - x - dx * along, k.z - z - dz * along) < (k.r ?? 1) + RIG_W / 2;
    })) continue;
    const q = beyond.path.at(0);
    const start = (q.x - x) * dx + (q.z - z) * dz - RAMP_LEN;
    candidates.push({
      capsule: capsuleOf({ x, z, dx, dz }),
      lane, beyond, x, z, dx, dz, laneOff, yaw: Math.atan2(-dz, dx),
      window: { min: start + LAND_MIN, max: start + Math.max(LAND_MIN, beyond.length - STOP_SETBACK - LAND_HOLD) },
    });
  }
  for (let n = candidates.length - 1; n > 0; n--) {
    const k = rng.int(0, n);
    [candidates[n], candidates[k]] = [candidates[k], candidates[n]];
  }
  // Inside the island first. The ring road runs along the fog, which is half of a jump's frame with
  // nothing in it.
  candidates.sort((a, b) => (a.lane.edge.klass === 'ring') - (b.lane.edge.klass === 'ring'));
  const out = [];
  for (const c of candidates) {
    if (out.length >= COUNT) break;
    if (out.some((o) => Math.hypot(o.x - c.x, o.z - c.z) < MIN_SEP || o.beyond === c.lane || c.beyond === o.lane)) continue;
    out.push(c);
  }
  return out;
}

// --- Onto the L -----------------------------------------------------------------------
//
// Tyler, 2026-12-30: "place it in a way that lets the taxi land on the train tracks". (A jump over the
// whole river was built first, from the bank at a shut crossing: "I don't like the spot".) The one
// truck stands under the L where the line runs straight over the road for two blocks more, and at
// speed the flight comes down on the rails, runs along them over the next junction and block, and steps
// off the end into the lane.
/** The least speed that reaches the rails: more than the gas alone has (16), so Loco or a drift kick. */
const RAIL_NEED = 19;
// The flight on, lip to rails, and the step off, rails to road, along the road.
const RAIL_ON = 11;
const RAIL_DOWN = 9;
// No further along the rails than this, toe to the lane it comes down in: about four seconds up there.
const RAIL_REACH = 100;

function railTruck(net, keepOut) {
  const line = planLTrain();
  if (!line) return null;
  const found = [];
  for (const lane of net.lanes) {
    if (lane.degenerate || lane.path?.kind !== 'line' || lane.edge.oneway || lane.length < TOE_S + RIG_LEN + 1) continue;
    const t = lane.path.tangentAt(0);
    const dx = Math.round(t.x);
    const dz = Math.round(t.z);
    // Up-screen, as every truck faces: the bed is a sliver from the front.
    if (Math.abs(dx - t.x) + Math.abs(dz - t.z) > 1e-3 || dx + dz > 0) continue;
    const a = net.nodeById.get(lane.edge.a);
    const b = net.nodeById.get(lane.edge.b);
    if (!a || !b || (a.gi === b.gi && isRiverGap(Math.min(a.gj, b.gj)))) continue;
    const laneOff = lane.edge.halfWidth - lane.edge.laneOffset - KERB_GAP - RIG_W / 2;
    const p = lane.path.at(TOE_S);
    const x = p.x - dz * laneOff;
    const z = p.z + dx * laneOff;
    // The rails overhead, running the same way (either sense): a straight piece of the line over this road.
    const seg = line.segs.find((s) => s.kind === 'line' && Math.abs(s.hx) === Math.abs(dx) && Math.abs(s.hz) === Math.abs(dz)
      && Math.abs((x - s.x) * -s.hz + (z - s.z) * s.hx) < lane.edge.halfWidth);
    if (!seg) continue;
    const along = (px, pz) => (px - seg.x) * seg.hx + (pz - seg.z) * seg.hz;
    const inSeg = (px, pz) => { const u = along(px, pz); return u > 4 && u < seg.a1 - seg.a0 - 4; };
    // Where the rails are, across the truck: + is the kerb side, as `side` in game/freedrive.js.
    const side = (seg.x - x) * -dz + (seg.z - z) * dx;
    // Where it comes off: the furthest lane on down this road, still under the same straight piece of the
    // line, within RAIL_REACH. What is in between is the L's business: junctions, and the river on its bridge.
    const ahead = (l) => { const q = l.path.at(0); return (q.x - x) * dx + (q.z - z) * dz; };
    const far = net.lanes.filter((l) => {
      if (l === lane || l.degenerate || l.path?.kind !== 'line' || l.length < 9) return false;
      const u = l.path.tangentAt(0);
      const q = l.path.at(0);
      const e = l.path.at(l.length);
      return Math.round(u.x) === dx && Math.round(u.z) === dz && Math.abs((q.x - p.x) * -dz + (q.z - p.z) * dx) < 0.5
        && ahead(l) > 30 && ahead(l) < RAIL_REACH && inSeg(e.x, e.z);
    }).sort((l, m) => ahead(m) - ahead(l))[0];
    if (!far) continue;
    let seen = true;
    for (const h of [0.4, RIG_LEN * 0.35, RIG_LEN * 0.65, RIG_LEN - 0.4]) {
      if (!sightlineClear(x + dx * h, h * 0.2 + 0.5, z + dz * h)) seen = false;
    }
    if (!seen) continue;
    if (keepOut.some((k) => {
      const h = Math.max(-TOE_S, Math.min(RIG_LEN, (k.x - x) * dx + (k.z - z) * dz));
      return Math.hypot(k.x - x - dx * h, k.z - z - dz * h) < (k.r ?? 1) + RIG_W / 2;
    })) continue;
    const q = far.path.at(0);
    const start = (q.x - x) * dx + (q.z - z) * dz - RAMP_LEN;
    const land = start + LAND_MIN + 1.5;
    found.push({
      capsule: capsuleOf({ x, z, dx, dz }),
      lane, beyond: far, x, z, dx, dz, laneOff, yaw: Math.atan2(-dz, dx), rails: true,
      apex: { need: RAIL_NEED, rail: { y: RAIL_TOP, side, up: RAIL_ON, ride: land - RAIL_ON - RAIL_DOWN, down: RAIL_DOWN } },
      window: { min: start + LAND_MIN, max: start + Math.max(LAND_MIN, far.length - STOP_SETBACK - LAND_HOLD) },
    });
  }
  // The longest ride there is.
  // ...and of two the same, the one with a street on past its corner rather than the river's bank (the
  // bank was where the river jump stood: "I don't like the spot").
  const through = (c) => (c.lane.exits.some((id) => net.turnById.get(id).hand === 'straight') ? 1 : 0);
  found.sort((a, b) => Math.round(b.apex.rail.ride - a.apex.rail.ride) || through(b) - through(a));
  return found[0] ?? null;
}

/** What free driving launches off (`ramps` in game/freedrive.js). */
export const rampTruckLaunches = (plan) => plan.map((p) => ({
  x: p.x, z: p.z, dx: p.dx, dz: p.dz, lip: RAMP_LEN, y0: LIP_Y, th: RAMP_TH, laneOff: p.laneOff, window: p.window, capsule: p.capsule,
  hop: RIG_LEN - RAMP_LEN + HOP_PAST,
  ...(p.apex ? { apex: p.apex } : {}),
}));

/** What it runs into from any other side: a capsule down the truck, flush with its flank and its ends. */
export const rampTruckCapsules = (plan) => plan.map((p) => p.capsule);

function capsuleOf(p) {
  const r = RIG_W / 2;
  const at = (h) => ({ x: p.x + p.dx * h, z: p.z + p.dz * h });
  // From where the ramp is a bumper's height off the road: below that a car just rolls onto the toe.
  const a = at(0.9 + r);
  const b = at(RIG_LEN - r);
  return { ax: a.x, az: a.z, bx: b.x, bz: b.z, r, open: false };
}

/** The lane each is in, and from where to where along it: `setParkedRigs`'s, which the native app's bake reads too. */
export const rampTruckRigs = (plan) => plan.map((p) => ({ lane: p.lane.id, s0: CONES[0][0] + 0.6, s1: TOE_S + RIG_LEN }));
/** Tell traffic to go round them. Its own call, so a tool can plan a city without moving its cars. */
export const parkRampTrucks = (plan) => setParkedRigs(rampTruckRigs(plan));

export function createRampTrucks(scene, plan, rng) {
  const group = new THREE.Group();
  group.name = 'ramp-trucks';
  scene.add(group);
  if (!plan.length) return { group, plan, cones: [], emissiveMeshes: [], update() {}, reset() {}, onKnock() {} };

  const lamps = [];
  let clock = 0;
  plan.forEach((p, n) => {
    const truck = createRampTruckMesh(p.dx ? 1 : -1);
    truck.name = `ramp-truck-${n}`;
    truck.position.set(p.x, 0, p.z);
    truck.rotation.y = p.yaw;
    // The bed is a thin plate that would shade itself in a sawtooth (`sinkShadowCaster`).
    sinkShadowCaster(truck.getObjectByName('ramp-truck-bed'), 0.5);
    lamps.push(truck.getObjectByName('ramp-truck-beacon'));
    group.add(truck);
  });

  const cones = plan.flatMap((p) => CONES.map(([s, side, tipped = false]) => {
    const h = s - TOE_S + rng.jitter(CONE_STRAY);
    const b = side + rng.jitter(CONE_STRAY);
    // The axis a tipped one fell about: across the view, so it lies side on and not base first.
    const lie = Math.PI / 4 + rng.jitter(0.5);
    return {
      home: { x: p.x + p.dx * h - p.dz * b, z: p.z + p.dz * h + p.dx * b, yaw: rng.range(0, 6.28), tipped, lie },
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, turn: 0, axis: new THREE.Vector3(1, 0, 0),
      down: false, still: true, bounces: 0,
    };
  }));
  const coneMesh = new THREE.InstancedMesh(coneGeometry(), propMaterial(), cones.length);
  coneMesh.name = 'ramp-truck-cones';
  coneMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  coneMesh.frustumCulled = false;
  coneMesh.castShadow = true;
  group.add(coneMesh);
  markOccluder(group);

  const listeners = [];
  const dummy = new THREE.Object3D();
  const yawQ = new THREE.Quaternion();
  const UP = new THREE.Vector3(0, 1, 0);

  function write() {
    cones.forEach((c, n) => {
      dummy.position.set(c.x, c.y, c.z);
      dummy.quaternion.setFromAxisAngle(c.axis, c.turn).multiply(yawQ.setFromAxisAngle(UP, c.home.yaw));
      dummy.updateMatrix();
      coneMesh.setMatrixAt(n, dummy.matrix);
    });
    coneMesh.instanceMatrix.needsUpdate = true;
  }

  function stand(c) {
    const { x, z, tipped, lie } = c.home;
    // One lying down can still be hit, so it is not `down`.
    Object.assign(c, { x, z, y: tipped ? CONE_REST_Y : 0, turn: tipped ? Math.PI / 2 : 0, down: false, still: true, bounces: 0 });
    c.axis.set(Math.cos(lie), 0, Math.sin(lie));
  }

  function reset() {
    cones.forEach(stand);
    write();
  }
  reset();

  /** Off the front of the taxi: up, on the way it was going, and out to whichever side it was hit from. */
  function knock(c, taxi) {
    const fx = Math.cos(taxi.yaw);
    const fz = -Math.sin(taxi.yaw);
    const out = Math.sign((c.x - taxi.x) * -fz + (c.z - taxi.z) * fx) || 1;
    const v = Math.min(26, Math.abs(taxi.v));
    const side = out * rng.range(2.5, 5.5);
    c.vx = fx * v * 0.55 - fz * side;
    c.vz = fz * v * 0.55 + fx * side;
    c.vy = Math.min(12, 4 + v * rng.range(0.22, 0.34));
    // End over end, about the axis square to the way it was thrown.
    c.axis.set(c.vz, 0, -c.vx).normalize();
    c.spin = rng.range(9, 15);
    c.turn = 0;
    c.down = true;
    c.still = false;
    c.bounces = 0;
    for (const cb of listeners) cb({ x: c.x, z: c.z, v });
  }

  function fly(c, dt) {
    c.vy -= CONE_G * dt;
    c.x += c.vx * dt;
    c.z += c.vz * dt;
    c.y += c.vy * dt;
    c.turn += c.spin * dt;
    if (c.y > CONE_REST_Y || c.vy > 0) return;
    c.y = CONE_REST_Y;
    c.bounces += 1;
    if (c.bounces < 3 && c.vy < -3) {
      c.vy *= -0.38;
      c.vx *= 0.5;
      c.vz *= 0.5;
      c.spin *= 0.5;
      return;
    }
    // Onto its side: the nearest quarter turn that lies flat, eased to by the slide.
    const flat = Math.PI / 2 + Math.round((c.turn - Math.PI / 2) / Math.PI) * Math.PI;
    const k = Math.min(1, dt * 14);
    c.vy = 0;
    c.spin = 0;
    c.turn += (flat - c.turn) * k;
    const drag = Math.exp(-6 * dt);
    c.vx *= drag;
    c.vz *= drag;
    if (Math.hypot(c.vx, c.vz) < 0.1 && Math.abs(flat - c.turn) < 0.01) c.still = true;
  }

  return {
    group,
    plan,
    cones,
    /** The amber lamps on the cabs, for main.js to put in the bloom. */
    emissiveMeshes: lamps,
    reset,
    onKnock: (cb) => { listeners.push(cb); },
    update(dt, taxi) {
      if (dt <= 0) return;
      clock += dt;
      for (const lamp of lamps) lamp.visible = beaconLit(clock);
      let moved = false;
      const low = airborneHeight(taxi) < 0.9 && Math.abs(taxi.v) > 2 && !taxi.staged;
      for (const c of cones) {
        const gap = Math.hypot(c.x - taxi.x, c.z - taxi.z);
        if (!c.down) {
          if (low && gap < CONE_KNOCK) { knock(c, taxi); moved = true; }
        } else if (!c.still) {
          fly(c, dt);
          moved = true;
        } else if (gap > CONE_BACK) {
          stand(c);
          moved = true;
        }
      }
      if (moved) write();
    },
  };
}
