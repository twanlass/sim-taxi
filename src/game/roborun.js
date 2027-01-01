import { arcCurve, cubicCurve, lineCurve } from '../city/curves.js';
import { DIR, GRID_I, lineX, northRow } from '../city/grid.js';
import { cityNetwork } from '../city/roadnet.js';
import { SPEED, releaseCar, stageCar, stopDistance } from '../sim/traffic.js';
import { findRouteOnto, planOrigin, serviceLaneCost } from './route.js';

/**
 * The drive up the robo-taxi depot's ramp and out into the street, and the one back down it (city/robodepot.js): how the
 * robo-taxis come onto the map and leave it (game/robotaxi.js). Tyler, 2027-01-01: "hook it up for robos to come and go
 * naturally".
 *
 * The ramp is not on the road network, so a car on it is **staged** (sim/traffic.js `stageCar`), as the taxi is in its
 * garage: driven from here along a path, out of every simulation loop, and handed over on the lane it turns onto. Two things
 * follow, as they do for the garage and the drive-through:
 *   - **nothing on the road can see it**, so it holds at the top of the ramp until the lanes it is about to cross are
 *     empty. There is no giving up: unlike the taxi's own drive out, nobody is waiting on it. Park the taxi across the
 *     mouth and they stay in.
 *   - **it has to be given back short of its stop line**, and the street in front is one short lane each way. Past the line
 *     the sim starts a car's turn from the line anyway, and it jumps back. So the ones turning right swing out to the middle
 *     of the ramp first and turn tight (`SWING_Z`), which lands them 0.6 short, and they brake unless the junction is empty.
 *
 * They keep right on the ramp: up on the side nearer the city, down on the other.
 */

/** Up the ramp, down it, and round the turn at the top (u/s). */
const UP_V = 6;
const DOWN_V = 5.5;
const TURN_V = 4.6;
/** Round the turn with somebody near the junction it lands at. */
const CREEP_V = 2.2;
const ACCEL = 6;
const BRAKE = 11;
/** The right turn's radius, and the left's, which crosses the near lane. */
const RIGHT_R = 2.8;
const LEFT_R = 4.5;
/** How far off the ramp's middle one turning right is by the top. In from its own lane, and still a car's width off one coming down. */
const SWING_Z = 0.35;
/** Half the longest of them (5.6): its nose is at the kerb this far back. */
const NOSE = 2.9;
/** Between two on the ramp, middle to middle. */
const GAP = 7;
/** The axles, either side of the middle: what the body's height and pitch on the ramp are read at. */
const AXLE = 1.8;
/**
 * Where one starts and ends, in from the kerb. A sightline through the hole reaches 2.7 past its edge under the ground at a
 * roof's height, and the hole is 10.75 long: 16.5 puts the nose out of sight.
 */
const DEEP = 16.5;
/** Half the width of road a car takes up, for the gap check. */
const LANE_HALF = 2.2;
const AWAY = 1.8;
const AWAY_V = 1.5;
/** How close the taxi may be to the mouth, standing, and how many seconds off it. */
const TAXI_NEAR = 9;
const TAXI_AHEAD = 1.1;
/** How far past the mouth a car going home may be and still be taken in. */
const CATCH = 1.5;
/** A left in waits for a gap, so it is a little dearer than driving round to the near side. */
const LEFT_PENALTY = 0.25;

/**
 * @param site  `createRoboDepot(...).drive`: `{ kerbX, z, laneZ, heightAt(x) }`
 * @param traffic `{ cars, taxi }`
 */
export function createRoboRun({ site, traffic }) {
  const net = cityNetwork();
  const { kerbX, z: midZ, laneZ, heightAt } = site;
  const top = northRow();
  let line = 0;
  for (let i = 1; i <= GRID_I; i++) if (Math.abs(lineX(i) - kerbX - 4) < Math.abs(lineX(line) - kerbX - 4)) line = i;
  // The near lane comes down to the ring road (+Z), the far one goes up to the back street.
  const near = { d: DIR.PZ, i: line, j: top + 1, lane: net.laneByGrid(DIR.PZ, line, top + 1) };
  const far = { d: DIR.NZ, i: line, j: top, lane: net.laneByGrid(DIR.NZ, line, top) };
  near.x = near.lane.path.at(0).x;
  far.x = far.lane.path.at(0).x;
  near.along = (z) => z - near.lane.path.at(0).z;
  far.along = (z) => far.lane.path.at(0).z - z;

  const chain = (...parts) => ({
    length: parts.reduce((n, p) => n + p.length, 0),
    at(s) { for (const p of parts) { if (s <= p.length || p === parts.at(-1)) return p.at(Math.min(s, p.length)); s -= p.length; } return null; },
    tangentAt(s) { for (const p of parts) { if (s <= p.length || p === parts.at(-1)) return p.tangentAt(Math.min(s, p.length)); s -= p.length; } return null; },
  });
  const upZ = midZ + laneZ;
  const downZ = midZ - laneZ;
  /** Up and out: `turnS` is where the turn starts, `holdS` where it waits with its nose at the kerb. */
  function outPath(hand) {
    const right = hand === 'right';
    const r = right ? RIGHT_R : LEFT_R;
    const way = right ? near : far;
    const z = right ? midZ + SWING_Z : upZ;
    const from = { x: way.x - r, z };
    const deep = { x: kerbX - DEEP, z: upZ };
    const hold = { x: kerbX - NOSE, z };
    const mid = (deep.x + hold.x) / 2;
    const up = right ? cubicCurve(deep, { x: mid, z: upZ }, { x: mid, z }, hold) : lineCurve(deep, hold);
    const run = chain(up, lineCurve(hold, from));
    const arc = right ? arcCurve({ x: from.x, z: z + r }, r, -Math.PI / 2, Math.PI / 2)
      : arcCurve({ x: from.x, z: z - r }, r, Math.PI / 2, -Math.PI / 2);
    const path = chain(run, arc);
    return { hand, way, path, turnS: run.length, holdS: up.length, landS: way.along(arc.at(arc.length).z) };
  }
  /** In and down, off the near lane by a right turn or off the far one by a left across it. */
  function inPath(hand) {
    const right = hand === 'right';
    const r = right ? RIGHT_R : LEFT_R;
    const way = right ? near : far;
    const arc = right ? arcCurve({ x: way.x - r, z: downZ - r }, r, 0, Math.PI / 2)
      : arcCurve({ x: way.x - r, z: downZ + r }, r, 0, -Math.PI / 2);
    const run = lineCurve(arc.at(arc.length), { x: kerbX - DEEP, z: downZ });
    return { hand, way, path: chain(arc, run), turnS: arc.length, mouthS: way.along(arc.at(0).z) };
  }
  const outs = { right: outPath('right'), left: outPath('left') };
  const ins = { right: inPath('right'), left: inPath('left') };

  const runs = [];

  const inBox = (c, x, z0, z1) => Math.abs(c.x - x) < LANE_HALF && c.z > z0 && c.z < z1;
  const someone = (self, test) => traffic.cars.some((c) => c !== self && !c.staged && test(c));
  /** The taxi standing at the mouth, or about to be. */
  function taxiNear() {
    const { taxi } = traffic;
    if (!taxi || taxi.crashed) return false;
    return Math.hypot(taxi.x - (near.x + far.x) / 2, taxi.z - midZ) < TAXI_NEAR + Math.abs(taxi.v) * TAXI_AHEAD;
  }
  // From the back street's junction, which a car turning down here comes out of, to where the turn lands and a length on.
  // One already drawing away counts as gone a little sooner (`AWAY`): it will be, by the time this one is there.
  const nearClear = (self, z1 = midZ + RIGHT_R + 6.5) => !someone(self, (c) => inBox(c, near.x, near.lane.path.at(0).z - 4, c.v > AWAY_V ? z1 - AWAY : z1));
  const farClear = (self) => !someone(self, (c) => inBox(c, far.x, c.v > AWAY_V ? midZ - 9 + AWAY : midZ - 9, far.lane.path.at(0).z + 4)
    || (c.state === 'turn' && c.turn?.outLane === far.lane.id));
  /**
   * Whoever comes up behind one in the road sits on the brakes till it is over, on the `stun` a bumped car has, as behind
   * the police at an arrest (game/arrest.js): they cannot see it, and would drive into it.
   */
  function holdBack(run) {
    const { car } = run;
    for (const c of traffic.cars) {
      if (c === car || c.staged || c.crashed || c.isTaxi) continue;
      for (const w of run.hand === 'left' ? [near, far] : [near]) {
        if (c.lane !== w.lane && !(c.state === 'turn' && c.turn?.outLane === w.lane.id)) continue;
        // Behind it, as that lane runs, and about to close on it.
        const gap = w.along(car.z) - w.along(c.z);
        if (gap > 2 && gap < 9 + (c.v * c.v) / 20) c.stun = Math.max(c.stun ?? 0, 0.1);
      }
    }
  }
  /** One of them turning in, and one between the kerb and its lane. */
  const comingIn = () => runs.some((o) => !o.out && o.s < o.turnS + NOSE);
  const goingOut = () => runs.some((o) => o.out && o.s > o.holdS + 0.5);
  /** Nobody at the junction the right turn lands at, or about to be. */
  const ringQuiet = (self) => {
    const end = near.lane.path.at(near.lane.length);
    return !someone(self, (c) => Math.hypot(c.x - end.x, c.z - end.z - 4) < 6 + Math.abs(c.v) * 1.2);
  };

  function pose(run) {
    const { car, path } = run;
    const p = path.at(run.s);
    const t = path.tangentAt(run.s);
    car.x = p.x;
    car.z = p.z;
    car.yaw = Math.atan2(-t.z, t.x);
    const front = heightAt(p.x + t.x * AXLE);
    const back = heightAt(p.x - t.x * AXLE);
    car.kerbLift = (front + back) / 2;
    car.inDepot = p.x < kerbX + 1.5;
    run.pitch = Math.atan2(front - back, AXLE * 2);
  }

  const begin = (car, spec, out, s, v, done) => {
    const run = { car, ...spec, out, s, v, done, pitch: 0, waiting: false };
    const at = spec.path.at(s);
    const t = spec.path.tangentAt(s);
    stageCar(car, at.x, at.z, Math.atan2(-t.z, t.x));
    runs.push(run);
    pose(run);
    return run;
  };

  /** Up the ramp from out of sight and onto the street by `hand`; `done()` on the frame it is the traffic model's. */
  const leave = (car, hand, done) => begin(car, outs[hand], true, 0, UP_V, done);

  /** Room at the bottom for another to set off. */
  const roomBelow = () => !runs.some((o) => o.out && o.s < GAP);

  /**
   * Take `car` home, every frame it is on its way there: routes it, holds it short of the mouth for a gap, and answers true
   * once it has turned in. `done()` when it is out of sight below.
   */
  function home(car, done) {
    const on = Object.values(ins).find((w) => car.lane === w.way.lane && car.state === 'drive' && car.s < w.mouthS + CATCH);
    if (on) {
      const left = on.mouthS - car.s;
      const clear = !comingIn() && !goingOut() && !taxiNear() && (on.hand === 'right' || nearClear(car));
      car.roadblock = !clear && left - stopDistance(car.v) < 0.4 ? Infinity : 0;
      if (left > 0 || !clear) return false;
      begin(car, on, false, -left, car.v, done);
      return true;
    }
    if (car.roadblock) car.roadblock = 0;
    if (!car.route?.length) {
      const from = planOrigin(car);
      const best = Object.values(ins).map((w) => {
        const route = findRouteOnto(from, w.way, w.way.d, serviceLaneCost);
        return route && { route, cost: route.cost + (w.hand === 'left' ? LEFT_PENALTY : 0) };
      }).filter(Boolean).sort((a, b) => a.cost - b.cost)[0];
      if (best) { car.route = best.route; car.routeConsumed = false; }
    }
    return false;
  }

  function step(run, dt) {
    const { car } = run;
    const { length } = run.path;
    let want = run.out ? UP_V : DOWN_V;
    if (run.out) {
      if (run.s < run.holdS) {
        // Turning left it only crosses the near lane, so one that has just turned right is no bar.
        const go = !taxiNear() && !comingIn()
          // Right behind one that went left is clear of it; any other follows once the road has the one in front.
          && !runs.some((o) => o !== run && o.out && o.s > o.holdS + 0.5 && !(o.hand === 'left' && run.hand === 'right'))
          && (run.hand === 'right' ? nearClear(car) : nearClear(car, upZ + 4.2) && farClear(car));
        run.waiting = !go;
        if (!go && run.s + (run.v * run.v) / (2 * BRAKE) + 0.15 >= run.holdS) want = 0;
      }
      const slowTo = run.hand === 'right' && !ringQuiet(car) ? CREEP_V : TURN_V;
      if (run.s > run.turnS - 1.5) want = Math.min(want, slowTo);
      // Nose to tail behind the one in front, which may be standing at the top.
      for (const o of runs) if (o !== run && o.out && o.s > run.s) want = Math.min(want, Math.max(0, (o.s - run.s - GAP) * 2.5 + o.v));
    } else if (run.s < run.turnS) want = TURN_V;
    const was = run.v;
    run.v = want > run.v ? Math.min(want, run.v + ACCEL * dt) : Math.max(want, run.v - BRAKE * dt);
    const ds = ((was + run.v) / 2) * dt;
    run.s = Math.min(length, run.s + ds);
    car.v = run.v;
    car.travelled += ds;
    car.speedFactor = run.v / SPEED;
    pose(run);
    if (run.out ? run.s > run.holdS + 0.5 : run.s < run.turnS + NOSE) holdBack(run);
  }

  function update(dt) {
    for (const run of [...runs]) {
      const { car } = run;
      const drop = () => runs.splice(runs.indexOf(run), 1);
      // Taken off the road, or written off, on its way.
      if (car.crashed || !car.staged || !traffic.cars.includes(car)) { drop(); continue; }
      step(run, dt);
      if (run.s < run.path.length) continue;
      if (run.out) {
        const { way } = run;
        if (!releaseCar(car, way.d, way.i, way.j, way.lane.length - run.landS)) continue;
        car.v = run.v;
        car.prevV = run.v;
      }
      drop();
      run.done?.();
    }
  }

  return {
    runs,
    outs,
    ins,
    leave,
    roomBelow,
    home,
    update,
    taxiNear,
    /** The pitch `car` is at on the ramp, for its body (game/robotaxi.js): 0 off it. */
    pitchOf: (car) => runs.find((r) => r.car === car)?.pitch ?? 0,
    drop: (car) => { const at = runs.findIndex((r) => r.car === car); if (at !== -1) runs.splice(at, 1); },
  };
}
