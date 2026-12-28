import { CAR_LEN, CAR_W } from '../sim/traffic.js';
import { TAXI_SCALE } from '../geometry/taxi.js';
import { DIVE_RISE_SHIFT } from '../geometry/person.js';

// Getting out of the taxi's way (Tyler, 2026-12-06: "can we make sure that bball players and
// skaters scatter when the taxi nears so that a player can never run over a block person?").
//
// The people playing in the parks — the hoopers (game/hoopers.js), the skaters (game/skaters.js)
// and the skaters on a Snow Day's rink (game/rink.js) — are scenery with no collisions, and in
// Joystick mode the taxi drives anywhere a building is not standing: onto the court, across the
// skatepark's flat, over the ice. It used to drive straight through them. Now each of them carries
// a `dodger` that watches the taxi and, when it is coming, takes the figure out of its own little
// simulation, gets it clear, and hands it back once the taxi has gone.
//
// **Three layers, and the last one cannot fail.**
//
//   1. *Run.* The taxi's path is projected `HORIZON` seconds ahead along its velocity and along its
//      nose (a drift travels one way and points another). A figure inside the swept strip, or
//      within arm's reach of the body, runs for the near edge of it — square to the taxi's line,
//      which is the shortest way out — and on past it by `RUN_PAST`.
//   2. *Dive.* Where a run cannot clear the strip before the bumper arrives — Loco through a
//      drift kick is ~28 u/s, and a Big Air coming down is a car arriving out of the sky — the
//      figure throws itself flat out sideways instead (`DIVE_SPEED`, about twice the sprint), lies
//      there a beat, and gets up.
//   3. *The guard.* Every frame, whatever the first two did, a figure whose feet are inside the
//      taxi's footprint (one frame extrapolated, since the scenery is stepped on last frame's taxi)
//      is put on the edge of it and sent into a dive from there. It is a teleport of at most a car's
//      half-width, and the only thing that can call it is a car appearing within ~0.3s of someone
//      — the reaction above starts at 1.2s. It exists so that "never" is a guarantee rather than a
//      tuning claim, and `scatter.guarded` counts how often it had to act.
//
// **Back to play only once the taxi has gone.** A figure that has got clear turns to watch the
// taxi (hands on head for a beat) and stays out of the way while it is within `CLEAR` of them or
// of where they want to be — so a taxi parked on the court is stared at, not walked into — then
// walks back and hands over to its own simulation where it left off.
//
// `?scatter=classic` drives through them as it always did.

export const SCATTER = new URLSearchParams(globalThis.location?.search ?? '').get('scatter') !== 'classic';

/** The drawn taxi: the sim's 3.4 × 1.7 under the mesh's `TAXI_SCALE` (CLAUDE.md, "The drawn taxi"). */
export const TAXI_HALF_L = (CAR_LEN / 2) * TAXI_SCALE;
export const TAXI_HALF_W = (CAR_W / 2) * TAXI_SCALE;

/** How far round the feet a figure counts as occupying: a shoulder's width. */
const BODY_R = 0.45;
/** Room kept either side of the swept strip on top of that, so a near miss still looks like a miss. */
const MARGIN = 0.6;
/** How far ahead the taxi's path is projected. At the Loco top (18.7) that is 22 units of warning. */
const HORIZON = 1.2;
/** Within this of the taxi's middle, a moving taxi is a threat whatever way it is pointed. */
const NEAR = TAXI_HALF_L + BODY_R + 0.5;
/** Slower than this the taxi is not coming at anyone; it is parked, and only the guard applies. */
const STILL = 0.4;
/** Sprint, in u/s — the hoopers chase a loose ball at 3.4, and this is not a loose ball. */
const RUN_SPEED = 5.2;
/** How far past the strip's edge a run carries on, so they end up clear rather than on the line. */
const RUN_PAST = 1.3;
/** The dive: how fast, how far at most, and how long in the air. */
const DIVE_SPEED = 9;
const DIVE_MIN = 1.6;
const DIVE_MAX = 3.4;
const DOWN_TIME = 0.55;
const RISE_TIME = 0.5;
/** Back to play once the taxi is this far from them and from where they are going. */
const CLEAR = 5.5;
/** ...and has stayed so this long. */
const CLEAR_HOLD = 0.8;
/** The walk back, and how long the hands go to the head once they are clear. */
const WALK_SPEED = 1.7;
const SHOCK_TIME = 1.1;
/** A taxi this high (Big Air) passes over a figure 3.24 tall with room to spare. */
const OVERHEAD = 3.6;

const ease = (t) => t * t * (3 - 2 * t);

/**
 * The taxi as the dodgers see it, measured once a frame: where it is, which way it points, and its
 * velocity off the change in position — which is right in every mode, the lane model, free driving,
 * a drift, reversing, a Big Air, and needs no knowledge of any of them.
 */
export function createTaxiWatch() {
  const w = {
    live: false, x: 0, z: 0, vx: 0, vz: 0, speed: 0, fx: 1, fz: 0, y: 0, dt: 1 / 60,
    /** How many times the guard has had to put a figure outside the taxi. */
    guarded: 0,
    /** Every dive and every run started, for the probe. */
    dives: 0,
    runs: 0,
  };
  let px = null;
  let pz = 0;
  w.update = (dt, taxi, height = 0) => {
    if (!taxi || dt <= 0) { w.live = false; return; }
    if (px !== null) {
      const vx = (taxi.x - px) / dt;
      const vz = (taxi.z - pz) / dt;
      // A teleport (a reset, the garage, a replay cut) is not a speed.
      if (Math.hypot(vx, vz) < 60) { w.vx = vx; w.vz = vz; } else { w.vx = 0; w.vz = 0; }
    }
    px = taxi.x;
    pz = taxi.z;
    w.x = taxi.x;
    w.z = taxi.z;
    w.dt = dt;
    w.speed = Math.hypot(w.vx, w.vz);
    w.fx = Math.cos(taxi.yaw ?? 0);
    w.fz = -Math.sin(taxi.yaw ?? 0);
    w.y = height;
    w.live = true;
  };
  /** Place the taxi by hand — for the probe and the tools. */
  w.set = ({ x, z, yaw, vx = 0, vz = 0, y = 0, dt = 1 / 60 }) => {
    Object.assign(w, { x, z, vx, vz, y, dt, live: true });
    w.speed = Math.hypot(vx, vz);
    w.fx = Math.cos(yaw);
    w.fz = -Math.sin(yaw);
    px = x;
    pz = z;
  };
  return w;
}

/**
 * Whether the taxi is coming for (px, pz), and the way out if so: `{ tc, need, nx, nz, lat }` —
 * seconds until the bumper reaches them, how far they have to go along (nx, nz) to be out of its
 * strip, and their offset from its line. Null if nothing is coming.
 */
export function assess(px, pz, w, horizon = HORIZON) {
  if (!w.live || w.speed < STILL) return null;
  const rx = px - w.x;
  const rz = pz - w.z;
  let best = null;
  const lines = [[w.vx / w.speed, w.vz / w.speed, w.speed]];
  // The nose too, when the car is sliding one way and pointing another, at the speed it carries
  // along it.
  const along = w.vx * w.fx + w.vz * w.fz;
  if (along > STILL) lines.push([w.fx, w.fz, along]);
  else if (along < -STILL) lines.push([-w.fx, -w.fz, -along]);
  for (const [ax, az, v] of lines) {
    // The footprint as it sweeps along this line: a car sliding sideways sweeps a strip as wide as
    // its body is long, not as wide as it is wide — the first cut measured the strip off the
    // half-width alone and the guard had to act on one drift pass in three.
    const c = Math.abs(ax * w.fx + az * w.fz);
    const sn = Math.sqrt(Math.max(0, 1 - c * c));
    const halfLat = TAXI_HALF_W * c + TAXI_HALF_L * sn;
    const halfAlong = TAXI_HALF_L * c + TAXI_HALF_W * sn;
    const reach = halfLat + BODY_R + MARGIN;
    const a = rx * ax + rz * az;
    const lat = -rx * az + rz * ax;
    if (Math.abs(lat) >= reach) continue;
    const front = a - halfAlong - BODY_R;
    if (a < -halfAlong - BODY_R) continue;             // behind it
    const tc = front <= 0 ? 0 : front / v;
    if (tc > horizon) continue;
    if (best && best.tc <= tc) continue;
    const side = lat >= 0 ? 1 : -1;
    best = { tc, need: reach - Math.abs(lat), nx: -az * side, nz: ax * side, lat, ax, az, reach };
  }
  const d = Math.hypot(rx, rz);
  if (!best && d < NEAR) {
    const k = d > 1e-6 ? 1 / d : 0;
    best = { tc: 0, need: NEAR - d, nx: rx * k || 1, nz: rz * k, lat: d, ax: 0, az: 0, reach: NEAR };
  }
  return best;
}

/**
 * Whether (px, pz) is under the taxi this frame or the next, and if so the nearest point on the
 * footprint's edge, out along the car's own side (or its ends, if those are nearer).
 */
export function underTaxi(px, pz, w) {
  if (!w.live || w.y > OVERHEAD) return null;
  const hx = TAXI_HALF_L + BODY_R;
  const hz = TAXI_HALF_W + BODY_R;
  let x = px;
  let z = pz;
  let hit = false;
  // Now and one frame on: the scenery steps on last frame's taxi.
  for (const lead of [0, 1, 0]) {
    const cx = w.x + w.vx * w.dt * lead;
    const cz = w.z + w.vz * w.dt * lead;
    const rx = x - cx;
    const rz = z - cz;
    const a = rx * w.fx + rz * w.fz;
    const l = -rx * w.fz + rz * w.fx;
    if (Math.abs(a) >= hx || Math.abs(l) >= hz) continue;
    hit = true;
    const sl = l >= 0 ? 1 : -1;
    const sa = a >= 0 ? 1 : -1;
    let na = a;
    let nl = l;
    if (hz - Math.abs(l) <= hx - Math.abs(a)) nl = sl * (hz + 0.02);
    else na = sa * (hx + 0.02);
    x = cx + na * w.fx - nl * w.fz;
    z = cz + na * w.fz + nl * w.fx;
  }
  return hit ? { x, z } : null;
}

/**
 * One figure's dodge.
 *
 * @param person   the figure (geometry/person.js)
 * @param onBegin  called as the figure is taken out of its simulation — drop the ball, leave the board
 * @param onEnd    called with `{ x, z, yaw }` as it is handed back
 *
 * `update(dt, x, z, yaw, w, env)` is called every frame with where the simulation has the figure,
 * and returns true while the dodge owns it — in which case the caller does not step or pose it, and
 * calls `apply(root)` instead. `env` is `{ groundY(x, z), free(x, z), home(), reachable() }`, any of
 * which may be left out: `free` says a spot can be run to (not into a ramp, not into the pond),
 * `home` is where to walk back to before handing over (null hands over on the spot), and
 * `reachable` false means the figure is somewhere the taxi cannot get to and need not look, and
 * `horizon` is how many seconds of warning this one gets in place of `HORIZON`.
 */
export function createDodger({ person, onBegin = () => {}, onEnd = () => {} }) {
  const d = {
    phase: null, t: 0, x: 0, z: 0, yaw: 0, y: 0,
    tx: 0, tz: 0, fromX: 0, fromZ: 0, dirX: 1, dirZ: 0, len: 0, dur: 0,
    clearFor: 0, cadence: 0, lookYaw: 0, shock: 0,
  };

  function startRun(threat) {
    const len = threat.need + RUN_PAST;
    d.phase = 'run';
    d.t = 0;
    d.dirX = threat.nx;
    d.dirZ = threat.nz;
    d.tx = d.x + threat.nx * len;
    d.tz = d.z + threat.nz * len;
    d.yaw = Math.atan2(threat.nx, threat.nz);
  }

  function startDive(threat, w) {
    w.dives += 1;
    const len = Math.min(DIVE_MAX, Math.max(DIVE_MIN, threat.need + 0.3));
    d.phase = 'fly';
    d.t = 0;
    d.fromX = d.x;
    d.fromZ = d.z;
    d.dirX = threat.nx;
    d.dirZ = threat.nz;
    d.len = len;
    d.dur = len / DIVE_SPEED;
    d.yaw = Math.atan2(threat.nx, threat.nz);
  }

  /** Run or dive for it, whichever gets them out of the strip before the bumper arrives. */
  function react(threat, w, env) {
    let t = threat;
    // Which side: away from the line unless that side is blocked and the other is not — and the
    // other only if there is time to cross the line first.
    if (env.free && !env.free(d.x + t.nx * (t.need + RUN_PAST), d.z + t.nz * (t.need + RUN_PAST))) {
      const across = t.reach + Math.abs(t.lat);
      const ox = -t.nx;
      const oz = -t.nz;
      if (env.free(d.x + ox * (across + RUN_PAST), d.z + oz * (across + RUN_PAST))
        && across / RUN_SPEED < t.tc * 0.8) {
        t = { ...t, need: across, nx: ox, nz: oz };
      }
    }
    if (t.need / RUN_SPEED <= t.tc * 0.85) { w.runs += 1; startRun(t); } else startDive(t, w);
  }

  function begin(x, z, yaw) {
    d.x = x;
    d.z = z;
    d.yaw = yaw;
    d.clearFor = 0;
    d.shock = 0;
    onBegin();
  }

  /** Something other than the taxi, coming from (-nx, -nz): run from it, as from a car. */
  function startle(x, z, yaw, nx, nz, far) {
    if (d.phase) return;
    begin(x, z, yaw);
    startRun({ nx, nz, need: far });
  }

  function isClear(w, env) {
    if (!w.live) return true;
    if (Math.hypot(w.x - d.x, w.z - d.z) < CLEAR) return false;
    const h = env.home?.();
    if (h && Math.hypot(w.x - h.x, w.z - h.z) < CLEAR) return false;
    return true;
  }

  function update(dt, x, z, yaw, w, env = {}) {
    if (!d.phase) {
      if (env.reachable && !env.reachable()) return false;
      const under = underTaxi(x, z, w);
      if (under) {
        w.guarded += 1;
        w.lastGuard = 'idle';
        begin(under.x, under.z, yaw);
        const threat = assess(under.x, under.z, w)
          ?? { need: DIVE_MIN, nx: Math.sin(yaw), nz: Math.cos(yaw) };
        startDive(threat, w);
        return true;
      }
      const threat = assess(x, z, w, env.horizon);
      if (!threat) return false;
      begin(x, z, yaw);
      react(threat, w, env);
    } else {
      step(dt, w, env);
    }
    // The guard, on whatever the steps above left.
    if (d.phase) {
      const under = underTaxi(d.x, d.z, w);
      if (under) {
        w.guarded += 1;
        w.lastGuard = d.phase;
        d.x = under.x;
        d.z = under.z;
        if (d.phase !== 'fly') {
          const threat = assess(d.x, d.z, w) ?? { need: DIVE_MIN, nx: d.dirX, nz: d.dirZ };
          startDive(threat, w);
        } else {
          d.fromX = d.x - d.dirX * d.len * ease(Math.min(1, d.t / d.dur));
          d.fromZ = d.z - d.dirZ * d.len * ease(Math.min(1, d.t / d.dur));
        }
      }
    }
    return d.phase !== null;
  }

  function step(dt, w, env) {
    d.t += dt;
    // Re-read the taxi wherever the figure can still move: it may have turned toward them.
    if (d.phase === 'run' || d.phase === 'look' || d.phase === 'back' || d.phase === 'down') {
      const threat = assess(d.x, d.z, w, env.horizon);
      if (threat) {
        const goal = d.phase === 'run' ? assess(d.tx, d.tz, w, env.horizon) : threat;
        if (d.phase !== 'run' || goal || threat.need / RUN_SPEED > threat.tc * 0.85) {
          if (d.phase === 'down') startDive(threat, w);
          else react(threat, w, env);
        }
        d.clearFor = 0;
      }
    }
    if (d.phase === 'run') {
      d.cadence += dt * 24;
      const dx = d.tx - d.x;
      const dz = d.tz - d.z;
      const l = Math.hypot(dx, dz);
      const s = RUN_SPEED * Math.min(1, 0.45 + d.t * 4) * dt;
      if (l <= s) {
        d.x = d.tx;
        d.z = d.tz;
        toLook(w);
      } else {
        d.x += (dx / l) * s;
        d.z += (dz / l) * s;
        d.yaw = Math.atan2(dx, dz);
      }
    } else if (d.phase === 'fly') {
      const k = Math.min(1, d.t / d.dur);
      const e = 1 - (1 - k) * (1 - k);
      d.x = d.fromX + d.dirX * d.len * e;
      d.z = d.fromZ + d.dirZ * d.len * e;
      if (k >= 1) { d.phase = 'down'; d.t = 0; }
    } else if (d.phase === 'down') {
      if (d.t >= DOWN_TIME) { d.phase = 'rise'; d.t = 0; }
    } else if (d.phase === 'rise') {
      if (d.t >= RISE_TIME) {
        d.x += d.dirX * DIVE_RISE_SHIFT;
        d.z += d.dirZ * DIVE_RISE_SHIFT;
        toLook(w);
      }
    } else if (d.phase === 'look') {
      if (w.live) d.lookYaw = Math.atan2(w.x - d.x, w.z - d.z);
      d.shock = Math.min(SHOCK_TIME, d.shock + dt);
      d.clearFor = isClear(w, env) ? d.clearFor + dt : 0;
      if (d.clearFor >= CLEAR_HOLD && d.shock >= SHOCK_TIME) {
        d.phase = 'back';
        d.t = 0;
      }
    } else if (d.phase === 'back') {
      if (!isClear(w, env)) { d.phase = 'look'; d.clearFor = 0; return; }
      const h = env.home?.();
      const dx = h ? h.x - d.x : 0;
      const dz = h ? h.z - d.z : 0;
      const l = Math.hypot(dx, dz);
      const s = WALK_SPEED * dt;
      if (l <= s) {
        if (h) { d.x = h.x; d.z = h.z; }
        d.phase = null;
        onEnd({ x: d.x, z: d.z, yaw: d.yaw });
      } else {
        d.cadence += dt * 8;
        d.x += (dx / l) * s;
        d.z += (dz / l) * s;
        d.yaw = Math.atan2(dx, dz);
      }
    }
  }

  function toLook(w) {
    d.phase = 'look';
    d.t = 0;
    d.clearFor = 0;
    d.lookYaw = w.live ? Math.atan2(w.x - d.x, w.z - d.z) : d.yaw;
  }

  /**
   * Put the figure where the dodge has it: `root` is whatever carries `person.group` in the world
   * (its position and heading are set; its parent must be the scene's frame).
   */
  function apply(root, groundY = 0) {
    root.position.set(d.x, groundY, d.z);
    let yaw = d.yaw;
    if (d.phase === 'run') {
      root.position.y += person.run(d.cadence);
    } else if (d.phase === 'fly') {
      person.dive('fly', Math.min(1, d.t / d.dur));
    } else if (d.phase === 'down') {
      person.dive('down', d.t);
    } else if (d.phase === 'rise') {
      person.dive('rise', Math.min(1, d.t / RISE_TIME));
    } else if (d.phase === 'look') {
      // Turn to the taxi, hands to the head for a beat, then just watch it.
      const k = Math.min(1, d.t / 0.3);
      let dy = d.lookYaw - d.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      yaw = d.yaw + dy * ease(k);
      if (k >= 1) d.yaw = d.lookYaw;
      const hands = d.shock < SHOCK_TIME ? Math.sin(Math.PI * d.shock / SHOCK_TIME) : 0;
      person.stand(d.t, { hands });
    } else if (d.phase === 'back') {
      root.position.y += person.walk(d.cadence);
    }
    root.rotation.set(0, yaw, 0);
  }

  return {
    update, apply, startle, state: d,
    active: () => d.phase !== null,
    position: () => ({ x: d.x, z: d.z }),
  };
}
