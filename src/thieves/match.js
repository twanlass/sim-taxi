// Fare Thieves: two to four cabs, fewer riders than cabs, and a rider belongs to whoever is still
// holding them at the drop-off. No page, no meshes: tools/thieves.mjs plays whole rounds of this in
// node, and src/thieves/main.js draws it.
//
// Each cab is the game's own Joystick mode (`createFreeDrive`) on a car of its own, so a player drives
// exactly what they drive in the game. Player one is the traffic model's taxi; the rest are guests in
// traffic (`enterGuest`), which is what lets ambient cars queue behind them.
import { createFreeDrive } from '../game/freedrive.js';
import { createCollisions, penetration } from '../sim/collisions.js';
import { placeCar, airborneHeight, SPEED } from '../sim/traffic.js';
import { RIGHT, UP, VIEW_DIR } from '../game/camera.js';

export const ROUND_SECONDS = 120;
export const COUNTDOWN = 3;

// A ram takes the rider when the other cab brings at least this much speed into the contact, u/s, and
// more of it than the carrier does: a carrier who turns and hits first keeps the rider. The gas alone
// tops out at 16, so a square hit on the gas is enough and a brush past is not.
export const STEAL_V = 8;
export const BASE_FARE = 20;
export const STEAL_BONUS = 10;
export const PICKUP_R = 4.6;
export const DROP_R = 5.6;
const THROW_TIME = 0.75;
const THROW_REACH = 8;
const VICTIM_LOCK = 1.3;         // s before the cab that lost them can pick them back up
const RESPAWN = 1.2;
const LOCO_SECONDS = 2.4;
const LOCO_REFILL = 6;
const LOCO_MIN = 0.12;           // of a tank, to light it
const LOCO_V = 24.2;
const REHIT = 0.4;
const BOUNCE = 0.45;
const RAM_KICK = 0.35;           // extra throw for the cab that was hit, of the closing speed
const RAM_STUN = 0.45;

/** Ground to screen, any scale: the view never turns, so it is two dot products (y is down). */
export const toScreen = (dx, dz) => ({
  x: (dx * RIGHT.x + dz * RIGHT.z) * 8,
  y: -(dx * UP.x + dz * UP.z) * VIEW_DIR.y * 8,
});

/**
 * @param seats   one a cab: `(cab, dt) => { stick: {dx,dy,len}|null, gas, loco, brake }`
 * @param spots   where riders stand and are taken to, `[{ x, z }]`
 * @param drive   what `createFreeDrive` needs of the city: boxes, nudgePosts, capsules, groundAt
 */
export function createMatch({ traffic, net, rng, seats, spots, drive = {}, seconds = ROUND_SECONDS }) {
  const events = [];
  const cabs = [];
  const riders = [];
  const lastHit = new Map();
  const state = { phase: 'ready', t: COUNTDOWN, clock: 0 };

  const middle = { x: 0, z: 0 };
  seats.forEach((_, index) => {
    const car = index === 0 ? traffic.taxi
      : traffic.enterGuest(middle, { isTruck: false, clearance: 6, tries: 6 });
    if (!car) throw new Error('no road for a cab');
    cabs.push({ index, car, seat: seats[index], input: { stick: null, gas: false, loco: false, brake: false },
      fuel: 1, burning: false, cash: 0, rider: null, lock: 0, steals: 0, fares: 0 });
  });
  const cars = cabs.map((c) => c.car);
  // Everyone else on the road, for the game's own cab-against-traffic collisions. A cab on another
  // cab is this file's.
  const ambient = traffic.cars.filter((c) => !cars.includes(c));

  for (const cab of cabs) {
    cab.car.hp = 100;
    cab.car.god = true;        // traffic dents nobody in a two minute round
    cab.drive = createFreeDrive({
      ...drive, net, taxi: cab.car, toScreen,
      stick: () => cab.input.stick,
      live: () => true,
      gasHeld: () => cab.input.gas,
      locoHeld: () => cab.burning,
      locoSpeed: () => LOCO_V,
      nearby: () => traffic.cars,
    });
    cab.hits = createCollisions([cab.car, ...ambient], cab.car, { hitType: true });
    cab.hits.onBump((e) => events.push({ type: 'bump', cab, x: e.x, z: e.z, closing: e.closing }));
  }

  /** Line the cabs up on roads near the middle of the map, a block or so apart. */
  function lineUp() {
    const lanes = net.lanes.filter((l) => l.path && !l.degenerate && l.path.kind === 'line' && l.length > 9)
      .map((lane) => ({ lane, p: lane.path.at(lane.length / 2) }))
      .sort((a, b) => Math.hypot(a.p.x, a.p.z) - Math.hypot(b.p.x, b.p.z));
    const taken = [];
    for (const cab of cabs) {
      const spot = lanes.find(({ p }) => taken.every((q) => Math.hypot(p.x - q.x, p.z - q.z) > 13)) ?? lanes[cab.index];
      taken.push(spot.p);
      const { lane } = spot;
      const node = net.nodeById.get(lane.to);
      placeCar(cab.car, net.dirOfLane(lane), node.gi, node.gj, lane.length / 2);
      const t = lane.path.tangentAt(lane.length / 2);
      Object.assign(cab.car, { x: spot.p.x, z: spot.p.z, yaw: Math.atan2(-t.z, t.x), v: 0, stun: 0, free: true });
      cab.drive.place(cab.car.x, cab.car.z, cab.car.yaw);
      Object.assign(cab, { fuel: 1, burning: false, cash: 0, rider: null, lock: 0, steals: 0, fares: 0 });
    }
    // Nobody starts the round parked inside a car: whatever is standing where a cab goes moves on.
    for (const other of ambient) {
      if (cars.some((c) => Math.hypot(c.x - other.x, c.z - other.z) < 7)) {
        const free = lanes.filter(({ p }) => [...cars, ...ambient].every((c) => c === other
          || Math.hypot(c.x - p.x, c.z - p.z) > 9));
        const to = free[free.length - 1];
        if (!to) continue;
        const node = net.nodeById.get(to.lane.to);
        placeCar(other, net.dirOfLane(to.lane), node.gi, node.gj, to.lane.length / 2);
        other.x = to.p.x; other.z = to.p.z;
      }
    }
  }

  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const centre = () => ({
    x: cabs.reduce((s, c) => s + c.car.x, 0) / cabs.length,
    z: cabs.reduce((s, c) => s + c.car.z, 0) / cabs.length,
  });

  /**
   * A new rider: on a kerb as near as can be to the same distance from every cab, so nobody is handed
   * it, and off to a drop-off two to four blocks on, so there is time to be robbed.
   */
  function call(rider) {
    const mid = centre();
    const busy = (s) => riders.some((r) => r !== rider && (dist(r, s) < 20 || (r.to && dist(r.to, s) < 14)));
    let best = null;
    for (const s of spots) {
      if (busy(s)) continue;
      const ds = cabs.map((c) => dist(c.car, s));
      if (Math.min(...ds) < 16) continue;
      const score = (Math.max(...ds) - Math.min(...ds)) + Math.abs(dist(mid, s) - 34) * 0.6 + rng.next() * 14;
      if (!best || score < best.score) best = { s, score };
    }
    const at = best?.s ?? rng.pick(spots);
    const far = spots.filter((s) => { const d = dist(at, s); return d > 45 && d < 88 && !busy(s); });
    rider.x = at.x; rider.z = at.z; rider.y = 0;
    rider.to = far.length ? rng.pick(far) : rng.pick(spots.filter((s) => dist(at, s) > 30));
    rider.fare = BASE_FARE;
    rider.state = 'wait';
    rider.holder = null;
    rider.t = 0;
    rider.looks = (rider.looks ?? -1) + 1;
    events.push({ type: 'call', rider });
  }

  function reset() {
    riders.length = 0;
    lineUp();
    // Always one fewer rider than cabs, up to two: somebody has to steal.
    for (let n = 0; n < Math.min(2, cabs.length - 1); n++) riders.push({ id: n, state: 'off', t: 0, x: 0, z: 0, y: 0 });
    for (const r of riders) call(r);
    lastHit.clear();
    events.length = 0;
    state.phase = 'ready';
    state.t = COUNTDOWN;
  }

  /** Out of the roof and onto the nearest ground a cab can reach, roughly the way they were hit. */
  function spill(rider, from, nx, nz) {
    const roads = from.drive.collider;
    let land = null;
    for (const reach of [THROW_REACH, THROW_REACH * 0.7, 4]) {
      for (let k = 0; k < 12 && !land; k++) {
        const a = Math.atan2(nz, nx) + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 6);
        const p = { x: from.car.x + Math.cos(a) * reach, z: from.car.z + Math.sin(a) * reach };
        if (roads.distance(p.x, p.z) > 1.6) land = p;
      }
      if (land) break;
    }
    land ??= { x: from.car.x, z: from.car.z };
    Object.assign(rider, { state: 'air', t: 0, from: { x: from.car.x, z: from.car.z }, land, holder: null });
    from.rider = null;
    from.lock = VICTIM_LOCK + THROW_TIME;
  }

  function ram(a, b, dt) {
    if (airborneHeight(a.car) > 1 || airborneHeight(b.car) > 1) return;
    if (Math.abs(a.car.x - b.car.x) > 6 || Math.abs(a.car.z - b.car.z) > 6) return;
    const pen = penetration(a.car, b.car);
    if (!pen) return;
    const { nx, nz, depth } = pen;       // from a into b
    const va = a.drive.velocity();
    const vb = b.drive.velocity();
    const inA = va.x * nx + va.z * nz;       // a's speed into b
    const inB = -(vb.x * nx + vb.z * nz);    // b's into a
    const closing = inA + inB;
    const key = a.index * 4 + b.index;
    const fresh = state.clock - (lastHit.get(key) ?? -9) > REHIT;
    lastHit.set(key, state.clock);
    let ja = 0;
    let jb = 0;
    if (closing > 0) {
      // Equal weights, a springy knock, and a cartoon extra for whoever was hit rather than hitting.
      const j = (closing * (1 + BOUNCE)) / 2;
      const extra = fresh && closing > 4 ? closing * RAM_KICK : 0;
      ja = j + (inB > inA ? extra : 0);
      jb = j + (inA >= inB ? extra : 0);
    }
    a.drive.shove(-nx * depth / 2, -nz * depth / 2, va.x - nx * ja, va.z - nz * ja);
    b.drive.shove(nx * depth / 2, nz * depth / 2, vb.x + nx * jb, vb.z + nz * jb);
    if (!fresh || closing < 3) return;
    const [thief, victim, bring, own] = inA >= inB ? [a, b, inA, inB] : [b, a, inB, inA];
    events.push({ type: 'ram', thief, victim, x: pen.cx, z: pen.cz, closing });
    if (bring >= STEAL_V && bring > own) {
      victim.car.stun = Math.max(victim.car.stun ?? 0, RAM_STUN);
      if (victim.rider) {
        const rider = victim.rider;
        const s = thief === a ? 1 : -1;
        spill(rider, victim, nx * s, nz * s);
        rider.fare += STEAL_BONUS;
        thief.steals += 1;
        events.push({ type: 'steal', thief, victim, rider, x: pen.cx, z: pen.cz });
      }
    }
  }

  function stepRiders(dt) {
    for (const r of riders) {
      r.t += dt;
      if (r.state === 'off') { if (r.t > RESPAWN) call(r); continue; }
      if (r.state === 'air') {
        const u = Math.min(1, r.t / THROW_TIME);
        r.x = r.from.x + (r.land.x - r.from.x) * u;
        r.z = r.from.z + (r.land.z - r.from.z) * u;
        r.y = 2 + 5.5 * Math.sin(Math.PI * u) - 2 * u;
        if (u >= 1) { r.state = 'wait'; r.t = 0; r.y = 0; }
        continue;
      }
      if (r.state === 'wait') {
        let near = null;
        for (const c of cabs) {
          if (c.rider || c.lock > 0 || airborneHeight(c.car) > 1) continue;
          const d = dist(c.car, r);
          if (d < PICKUP_R && (!near || d < near.d)) near = { c, d };
        }
        if (near) {
          r.state = 'ride';
          r.holder = near.c;
          near.c.rider = r;
          events.push({ type: 'pickup', cab: near.c, rider: r });
        }
        continue;
      }
      if (r.state === 'ride') {
        const cab = r.holder;
        r.x = cab.car.x; r.z = cab.car.z;
        if (dist(cab.car, r.to) < DROP_R && airborneHeight(cab.car) < 1) {
          cab.cash += r.fare;
          cab.fares += 1;
          cab.rider = null;
          events.push({ type: 'deliver', cab, rider: r, fare: r.fare, x: r.to.x, z: r.to.z });
          Object.assign(r, { state: 'off', t: 0, holder: null });
        }
      }
    }
  }

  function update(dt) {
    state.clock += dt;
    state.t -= dt;
    if (state.phase === 'ready' && state.t <= 0) {
      state.phase = 'play';
      state.t = seconds;
      events.push({ type: 'go' });
    } else if (state.phase === 'play' && state.t <= 0) {
      state.phase = 'over';
      state.t = 0;
      events.push({ type: 'over' });
    }
    const play = state.phase === 'play';
    for (const cab of cabs) {
      const { car } = cab;
      cab.lock = Math.max(0, cab.lock - dt);
      car.stun = Math.max(0, (car.stun ?? 0) - dt);
      cab.input = play ? cab.seat(cab, dt) : { stick: null, gas: false, loco: false, brake: state.phase === 'over' };
      const wants = cab.input.loco && !cab.input.brake && !(car.stun > 0);
      const was = cab.burning;
      cab.burning = wants && (was ? cab.fuel > 0 : cab.fuel > LOCO_MIN);
      if (cab.burning && !was) events.push({ type: 'loco', cab });
      cab.fuel = Math.min(1, Math.max(0, cab.fuel + (cab.burning ? -dt / LOCO_SECONDS : dt / LOCO_REFILL)));
      car.boost = cab.burning;
      car.braking = Boolean(cab.input.brake);
      car.hp = 100;
      cab.drive.update(dt);
    }
    for (let a = 0; a < cabs.length; a++) for (let b = a + 1; b < cabs.length; b++) ram(cabs[a], cabs[b], dt);
    traffic.update(dt);
    for (const cab of cabs) cab.hits.update(dt);
    if (play) stepRiders(dt);
  }

  /** Take the cabs that are not the taxi off the road, so another match can be made on the same traffic. */
  function leave() {
    for (const cab of cabs) if (cab.index > 0) traffic.retireGuest(cab.car);
  }

  return {
    leave,
    state, cabs, riders, reset, update,
    /** What happened since the last call: rams, steals, pickups, deliveries. */
    drain: () => events.splice(0),
    /** The goals on the board: each waiting rider, and each carried rider's drop-off. */
    goals: () => riders.filter((r) => r.state === 'wait' || r.state === 'ride')
      .map((r) => (r.state === 'wait' ? { x: r.x, z: r.z, rider: r, kind: 'rider' }
        : { x: r.to.x, z: r.to.z, rider: r, kind: 'drop' })),
    /** Best first. Equal cash is a tie, whatever order they come in. */
    standing: () => [...cabs].sort((a, b) => b.cash - a.cash || b.steals - a.steals),
    speedOf: (cab) => Math.hypot(cab.drive.velocity().x, cab.drive.velocity().z) / SPEED,
  };
}
