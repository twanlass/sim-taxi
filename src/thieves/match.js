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

// Any touch between two cabs fumbles whoever is aboard either of them (Tyler, 2026-12-26, after the
// first game on the TV: "you really have to hit another taxi hard to break loose the rider. I think we
// should fumble on contact"), but not in this long after they got in, s, or a scrum passes one rider
// round on the spot.
export const HOLD = 0.7;
export const BASE_FARE = 20;
export const STEAL_BONUS = 10;
export const PICKUP_R = 4.6;
export const DROP_R = 5.6;
// The fumble (Tyler, 2026-12-26: "the rider bounces a little farther away (or based on impact speed)
// kinda like a fumbled football … that way you can re-capture the rider if you fumble"). The harder the
// hit the farther they go, each bounce kicks off its own way, and they are a loose ball from the first
// one: nobody can have them before it, and after it the cab that lost them has as good a claim as any.
export const FUMBLE_MIN = 9;     // units they travel off a touch…
export const FUMBLE_MAX = 27;    // …and the hardest, a block and a bit
const FUMBLE_PER = 0.5;          // units more for each u/s of closing speed
const FUMBLE_BOUNCES = 3;        // the touch-downs, the last of which they stay on
const FUMBLE_G = 34;
const FUMBLE_KEEP = 0.62;        // of the way they were going, kept by a bounce
const FUMBLE_HOP = 0.58;         // …and of the way up
const FUMBLE_FAN = 0.6;          // rad either side of the hit they set off
const FUMBLE_KINK = [0.35, 1.1]; // rad a bounce turns them, either way
// The island's edge, units past the ring road's centre line. The game lets a taxi out into the fog and
// brings the camera along; here one lost in it is lost to three other players as well.
const EDGE_REACH = 5.5;
const FUMBLE_ROOM = 1.6;         // clear of a wall, so a cab can always get to them
const CATCH_Y = 3;               // no higher than this off the ground to be scooped up
const ROOF = 2.2;
const RESPAWN = 1.2;
const LOCO_V = 24.2;
const REHIT = 0.4;
const BOUNCE = 0.45;
const RAM_KICK = 0.35;           // extra throw for the cab that was hit, of the closing speed
const RAM_STUN = 0.25;
const STUN_V = 8;                // what the other cab has to bring, u/s, to stun
const LAUNCH_EVERY = 1.5;        // s between launch sounds of one cab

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
      burning: false, cash: 0, rider: null, steals: 0, fares: 0 });
  });
  const cars = cabs.map((c) => c.car);
  // Everyone else on the road, for the game's own cab-against-traffic collisions. A cab on another
  // cab is this file's.
  const ambient = traffic.cars.filter((c) => !cars.includes(c));

  for (const cab of cabs) {
    cab.car.hp = 100;
    cab.car.god = true;        // traffic dents nobody in a two minute round
    cab.drive = createFreeDrive({
      ...drive, edgeReach: EDGE_REACH, net, taxi: cab.car, toScreen,
      stick: () => cab.input.stick,
      live: () => true,
      gasHeld: () => cab.input.gas || cab.input.loco,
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
      Object.assign(cab, { burning: false, launched: -9, cash: 0, rider: null, steals: 0, fares: 0 });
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
    rider.lost = null;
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

  /** Out of the roof and down the road: which way they were hit, give or take, and as far as the hit was hard. */
  function spill(rider, from, nx, nz, closing) {
    const reach = Math.min(FUMBLE_MAX, FUMBLE_MIN + Math.max(0, closing) * FUMBLE_PER);
    const up = 8 + Math.min(9, closing * 0.3);
    // How long the whole thing takes, and so how fast they set off to cover `reach` in it.
    let vy = up;
    let share = 1;
    let time = (up + Math.sqrt(up * up + 2 * FUMBLE_G * ROOF)) / FUMBLE_G;
    for (let k = 1; k < FUMBLE_BOUNCES; k++) {
      vy *= FUMBLE_HOP;
      share *= FUMBLE_KEEP;
      time += (share * 2 * vy) / FUMBLE_G;
    }
    const a = Math.atan2(nz, nx) + rng.range(-FUMBLE_FAN, FUMBLE_FAN);
    const v = reach / time;
    Object.assign(rider, {
      state: 'air', t: 0, holder: null, bounces: 0, spin: 0,
      x: from.car.x, z: from.car.z, y: ROOF, vx: Math.cos(a) * v, vz: Math.sin(a) * v, vy: up, hop: up,
    });
    from.rider = null;
  }

  /** One step of a loose rider: a bouncing ball that walls send back. */
  function tumble(r, dt) {
    const roads = cabs[0].drive.collider;
    const room = roads.distance(r.x, r.z);
    const x = r.x + r.vx * dt;
    const z = r.z + r.vz * dt;
    const next = roads.distance(x, z);
    if (next < FUMBLE_ROOM && next < room) {
      const e = 0.2;
      let gx = roads.distance(r.x + e, r.z) - roads.distance(r.x - e, r.z);
      let gz = roads.distance(r.x, r.z + e) - roads.distance(r.x, r.z - e);
      const l = Math.hypot(gx, gz) || 1;
      gx /= l; gz /= l;
      const into = r.vx * gx + r.vz * gz;
      if (into < 0) { r.vx -= 1.8 * into * gx; r.vz -= 1.8 * into * gz; }
      // Knocked out over a kerb already too tight for a cab: walked back out to where one fits.
      if (room < FUMBLE_ROOM) { r.x += gx * 8 * dt; r.z += gz * 8 * dt; }
    } else { r.x = x; r.z = z; }
    r.vy -= FUMBLE_G * dt;
    r.y += r.vy * dt;
    r.spin += dt * (5 + Math.hypot(r.vx, r.vz) * 0.5);
    if (r.y > 0) return;
    r.y = 0;
    r.bounces += 1;
    events.push({ type: 'bounce', rider: r, x: r.x, z: r.z });
    // A last touch-down somewhere a cab cannot go is not the last one.
    if (r.bounces >= FUMBLE_BOUNCES && roads.distance(r.x, r.z) >= FUMBLE_ROOM - 0.4) {
      Object.assign(r, { state: 'wait', t: 0 });
      return;
    }
    const kink = rng.range(...FUMBLE_KINK) * (rng.chance(0.5) ? 1 : -1);
    const c = Math.cos(kink) * FUMBLE_KEEP;
    const s = Math.sin(kink) * FUMBLE_KEEP;
    [r.vx, r.vz] = [r.vx * c - r.vz * s, r.vx * s + r.vz * c];
    r.hop *= FUMBLE_HOP;
    r.vy = Math.max(3, r.hop);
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
    fumble(a, b, nx, nz, closing, inB > inA, pen);
    fumble(b, a, -nx, -nz, closing, inA >= inB, pen);
    if (!fresh || closing < 3) return;
    const [thief, victim, bring, own] = inA >= inB ? [a, b, inA, inB] : [b, a, inB, inA];
    events.push({ type: 'ram', thief, victim, x: pen.cx, z: pen.cz, closing });
    if (bring >= STUN_V && bring > own) victim.car.stun = Math.max(victim.car.stun ?? 0, RAM_STUN);
  }

  /**
   * Whoever is aboard `cab` is knocked loose by `other`, which lies along (nx, nz) from it. Struck, they
   * go away from the hit; having done the striking, they carry on over the front.
   */
  function fumble(cab, other, nx, nz, closing, struck, pen) {
    const { rider } = cab;
    // The cabs roll on for a moment after the whistle, and a steal then would break a tie.
    if (!rider || rider.t < HOLD || state.phase !== 'play') return;
    const s = struck ? -1 : 1;
    spill(rider, cab, nx * s, nz * s, closing);
    rider.fare += STEAL_BONUS;
    other.steals += 1;
    rider.lost = cab;
    events.push({ type: 'steal', thief: other, victim: cab, rider, closing, x: pen.cx, z: pen.cz });
  }

  function stepRiders(dt) {
    for (const r of riders) {
      r.t += dt;
      if (r.state === 'off') { if (r.t > RESPAWN) call(r); continue; }
      if (r.state === 'air') tumble(r, dt);
      if (r.state === 'wait' || (r.state === 'air' && r.bounces > 0 && r.y < CATCH_Y)) {
        let near = null;
        for (const c of cabs) {
          if (c.rider || airborneHeight(c.car) > 1) continue;
          const d = dist(c.car, r);
          if (d < PICKUP_R && (!near || d < near.d)) near = { c, d };
        }
        if (near) {
          const back = r.lost === near.c;
          Object.assign(r, { state: 'ride', t: 0, holder: near.c, lost: null });
          near.c.rider = r;
          events.push({ type: 'pickup', cab: near.c, rider: r, back });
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
      car.stun = Math.max(0, (car.stun ?? 0) - dt);
      cab.input = play ? cab.seat(cab, dt) : { stick: null, gas: false, loco: false, brake: state.phase === 'over' };
      // Bottomless, as the game's is: a tank of it ran dry in 2.4 s and read as a broken button.
      const was = cab.burning;
      cab.burning = Boolean(cab.input.loco && !cab.input.brake);
      if (cab.burning && !was && state.clock - (cab.launched ?? -9) > LAUNCH_EVERY) {
        cab.launched = state.clock;
        events.push({ type: 'loco', cab });
      }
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
    /** The goals on the board: each waiting or tumbling rider, and each carried rider's drop-off. */
    goals: () => riders.filter((r) => r.state !== 'off')
      .map((r) => (r.state !== 'ride' ? { x: r.x, z: r.z, rider: r, kind: 'rider' }
        : { x: r.to.x, z: r.to.z, rider: r, kind: 'drop' })),
    /** Best first. Equal cash is a tie, whatever order they come in. */
    standing: () => [...cabs].sort((a, b) => b.cash - a.cash || b.steals - a.steals),
    speedOf: (cab) => Math.hypot(cab.drive.velocity().x, cab.drive.velocity().z) / SPEED,
  };
}
