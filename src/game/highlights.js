/**
 * The highlight reel: the run's best few moments, cut together and played in the run-end card's
 * little frame (Tyler, 2026-12-25: "capture a few cool moves (max air, close calls, cool drifts)
 * and then cut them together in a cool short montage… shown automatic in the little frame next to
 * your stats after the wreck cam"). A tap on the frame plays it full screen. `?reel=classic` is the
 * card with only the still of the ending in it.
 *
 * Three parts:
 *
 *   - **The spotter** (`createSpotter`) watches the taxi for the length of the run and scores what
 *     it does: a flight by how high, a drift by how far round and how long, a close call by how
 *     little daylight at what closing speed, and only one the player steered out of. Those are read
 *     off positions and the stick; what the game already knows happened (a drop-off, a smash, a car
 *     landed on) main.js tells it.
 *   - **The shelf** (`createShelf`) keeps the best CLIPS of them, each as a stretch lifted off the
 *     crash replay's tape (`lift` in game/replay.js). It is the recording, so the smoke, the
 *     traffic and the other car are the ones that were there. Nothing is video: the reel is drawn
 *     by the game from new camera angles, which is what makes slow motion and a low angle possible.
 *   - **The reel** (`createReel`) is the edit: which clips in what order, where each is shot from,
 *     and the speed ramp into each one's peak.
 *
 * Like the crash replay, the rest of the world stands where the run left it, so what the tape does
 * not hold (a rider on a kerb, rubber on the road) is as it was at the end.
 */

import * as THREE from 'three';
import { VIEW_DIR } from './camera.js';
import { clearToward, skyInFrame, TAPE_SECONDS } from './replay.js';
import { contact } from '../sim/collisions.js';
import { CIRCLE_R, MPH_PER_UNIT, airborneHeight } from '../sim/traffic.js';

// --- The spotter --------------------------------------------------------------------------------

// The game's own scale, off the speedometer: a unit is ~4.3 ft.
const FEET = MPH_PER_UNIT * 5280 / 3600;

// A slide counts as a drift from SLIDE_MIN of angle between the nose and the way the car is going,
// held for DRIFT_TIME, at a speed worth the name. Over the 16° the tail hangs out down a straight for
// as long as the brake is held (`driftIce` in game/freedrive.js), which is only the end of one. SLIDE_GAP bridges the moment a chained drift
// passes through straight. A car in a normal turn peaks at ~10° (see SLIP_CATCH in freedrive.js).
const SLIDE_MIN = THREE.MathUtils.degToRad(20);
const DRIFT_TIME = 0.35;
const DRIFT_V = 9;
const SLIDE_GAP = 0.18;
// A close call: less than NEAR of daylight at more than NEAR_CLOSING of closing speed. Two cars
// passing in their own lanes are ~2.2 apart, so ordinary traffic never comes near it.
//
// Near is not enough (Tyler, 2026-12-26: "just driving near cars though is not a highlight moment…
// some joystick movement during the close call (active driving) or a slight scrape or sparks"). So a
// pass has to be *steered*: the stick moved STICK_TURN or more round it, and one of
//   - a **dodge**: on the line the taxi was on DODGE_FROM..DODGE_TO seconds earlier, it would have hit;
//   - **sideways**: past it mid drift;
//   - **threaded**: another car as near on the other side, within THREAD seconds.
// A corner turned in front of a waiting car is on a line to hit it too, so a dodge that swung the
// nose more than DODGE_TURN does not count. A tap-a-rider taxi has no stick and so no close calls.
const NEAR = 0.65;
const NEAR_CLOSING = 13;
const NEAR_V = 11;
// How far off a car has to be again before the pass is over and can be judged, and how soon after a
// pass a bump takes it back: clipping the next car is not a close call.
const NEAR_CLEAR = 2.6;
const NEAR_REACH = 9;
// Off Loco a contact is resolved without a bump (sim/collisions.js), which leaves the two bodies
// exactly at the envelope: that is a touch, not a miss.
const TOUCHED = 0.05;
const STICK_TURN = THREE.MathUtils.degToRad(12);
const DODGE_FROM = 0.9;
const DODGE_TO = 0.25;
const DODGE_TURN = THREE.MathUtils.degToRad(50);
const THREAD = 0.45;
// A scrape: a contact spending less than this share of the taxi's speed into the other car, that did
// not stop it. Another bump inside SCRAPE_CLEAN is a crash into something, not a scrape past it.
const SCRAPE_SLANT = 0.6;
const SCRAPE_V = 14;
const SCRAPE_CLEAN = 0.6;
// A drop-off within this of the slide it came in on is a drift drop-off, and so is one the slide
// starts within this after: the rider is out as the taxi enters the corner, which is as often before
// the tail has let go as after.
const DROP_SLIDE = 0.8;
// ...and one with this much or less of the shift's clock left is a buzzer beater.
const BUZZER = 5;
// A flight that starts within this of the end of a slide is that drift carried into Big Air: the exit
// kick is what flew it. Longer and the slide would be off the front of the clip.
const DRIFT_AIR = 0.8;
// Losing the cops. Nothing much is on screen when it happens (that is what losing them is), so what is
// shown is the closest shave of the chase it ended: a cop within HUNT_NEAR, scored by how near, how
// fast and how sideways. A chase that never had one is not a highlight. The tape is far shorter than a
// chase, so the shave is lifted as it goes by and held until they are lost, or never used.
const HUNT_NEAR = 7;
const HUNT_WORTH = 0.3;
// Being spotted happens beside a cop. It is only a shave once that cop has been after the taxi a while.
const HUNT_FROM = 1.5;
const HUNT_SETTLE = 0.6;     // seconds without a better one before a shave is called
const HUNT_BETTER = 1.15;    // and how much better a later one has to be, each being a copy off the tape
// Sim seconds kept either side of a move. The run-up is what makes it readable at a glance.
const LEAD = { air: 0.35, drift: 0.35, boost: 0.3, near: 0.75, drop: 0.3, smash: 0.8, cops: 1.1, wreck: 0.7 };
const TAIL = { air: 0.45, drift: 0.35, boost: 0.8, near: 0.6, drop: 1.1, smash: 0.75, cops: 0.9, wreck: 0.45 };
/** The longest a clip may be, in sim seconds: inside the tape's ring with time left to lift it. */
export const CLIP_MAX = 2.6;
// Under this a move is not worth showing. A flat hop off an arch scores ~0.28, a small slide ~0.4.
const WORTH = 0.45;
// What each move is worth beside the others (Tyler, 2026-12-29: "only the coolest shit… drift boosts, epic
// wrecks where the driver goes flying, max airs"). A flight is its height over TEN, so an arch is 1 to 1.2;
// the drawbridge's Mega Air flies flatter for being on real physics and is worth MEGA on top. A drift boost
// starts level with an arch and climbs with the chain and the charge. Everything else sits under those
// unless it is the best of its kind.
const TEN = 10;
const MEGA = 0.7;
const BOOST = 1;
const BOOST_TIER = 0.12;
const BOOST_CHARGE = 0.12;
// A slide that paid nothing is style and no more.
const SLIDE_TOP = 0.8;
// How long after the tail is back in line a kick is still that slide's.
const KICK_LATE = 0.5;

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Called once a sim step with the clock the tape is stamped in. `onMoment` gets
 * `{ kind, score, from, to, peak, label, value }` on the frame a move is over. One with `held` set is
 * a shave from a chase that is not won yet; `onClaim` gets the score, label and value it turned out
 * to be worth if it is.
 */
export function createSpotter({ onMoment, onClaim = () => {} }) {
  let last = null;
  let air = null;
  let drift = null;
  let near = new Map();
  let bumpedAt = -Infinity;
  let trail = [];          // the taxi and the stick over the last DODGE_FROM and a bit
  let lastPass = null;     // the last near pass, for a car on the other side
  let scrape = null;       // a scrape waiting to see whether it was clean
  let slid = null;         // the last slide that ended, for a drop-off just after it
  let paidOut = null;      // the last drop-off that was not in a slide, for a slide just after it

  let paid = 0;            // `taxi.drifts` as last seen

  let hunt = null;         // the police chase going on, and its closest shave so far

  function emit(kind, start, end, peak, score, label, value, extra = {}) {
    if (score < WORTH) return;
    let from = start - LEAD[kind];
    let to = end + TAIL[kind];
    // Too long to keep whole: the stretch round its peak.
    if (to - from > CLIP_MAX) {
      from = Math.min(Math.max(from, peak - CLIP_MAX * 0.55), to - CLIP_MAX);
      to = from + CLIP_MAX;
    }
    onMoment({ kind, score, from, to, peak, label, value, ...extra });
  }

  function endAir(t) {
    const d = air.slide;
    // Always over the drift it came from, which may have been called already: `covers` takes it back.
    const height = air.top / TEN + (air.bridge && air.big ? MEGA : 0);
    const score = d ? Math.max(height + 0.3, (d.score ?? 0) + 0.02) : height;
    const start = d ? d.start : air.start;
    const extra = d ? { covers: d.called ?? d.peak } : {};
    // Coming down on a car is the better half of the flight, so that is what it slows down for.
    if (air.crushed) emit('air', start, t + 0.4, air.crushedAt, score + 0.4 + 0.1 * Math.min(3, air.crushed), "Crushin' It", air.crushed > 1 ? `${air.crushed} cars` : `from ${Math.round(air.top * FEET)} ft`, extra);
    else if (d) emit('air', start, t, air.peak, score, `Drift to ${air.bridge ? 'Mega' : 'Big'} Air`, `${Math.round(air.top * FEET)} ft`, extra);
    else emit('air', air.start, t, air.peak, score, air.bridge ? 'Mega Air' : 'Big Air', `${Math.round(air.top * FEET)} ft`);
    air = null;
  }

  function endDrift() {
    const d = drift;
    drift = null;
    slid = d;
    if (d.dropped || (!d.kick && d.last - d.start < DRIFT_TIME)) return;
    d.score = d.kick ? kickScore(d) : Math.min(SLIDE_TOP, d.sum * 0.95);
    if (paidOut && d.start >= paidOut.t && d.start - paidOut.t < DROP_SLIDE) {
      emit('drop', paidOut.t, d.last, d.peak, Math.max(0.95, d.score + 0.02), 'Drift drop-off', `$${paidOut.pay}`);
      paidOut = null;
      return;
    }
    call(d);
  }

  const kickScore = (d) => BOOST + BOOST_TIER * (d.kick.tier - 1) + BOOST_CHARGE * d.kick.charge + Math.min(0.15, d.sum * 0.1);

  /** A slide, on its own or with the kick it paid: the kick is what the clip slows down for. */
  function call(d) {
    const deg = `${Math.round(THREE.MathUtils.radToDeg(d.top))}°`;
    const extra = d.called !== undefined ? { covers: d.called } : {};
    d.called = d.kick?.t ?? d.peak;
    if (d.kick) emit('boost', d.start, d.kick.t, d.kick.t, d.score, 'Drift boost', deg, extra);
    else emit('drift', d.start, d.last, d.peak, d.score, 'Drift', deg);
  }

  /** The exit kick went off (`taxi.drifts` counts them): it belongs to the slide it came out of. */
  function kicked(t, taxi) {
    const d = drift ?? slid;
    if (!d || d.kick || t - d.last > KICK_LATE) return;
    d.kick = { t, tier: Math.max(1, taxi.driftTier ?? 1), charge: taxi.kickCharge ?? 0 };
    // Called already, as a plain slide: called again for what it turned out to be.
    if (d === drift || d.dropped || air) return;
    d.score = kickScore(d);
    call(d);
  }

  /** One step of a chase: `cops` are the cars in it. */
  function chased(t, taxi, cops, speed, angle) {
    hunt ??= { start: t, best: 0, shave: null };
    let gap = Infinity;
    for (const cop of cops) {
      if (Math.abs(cop.x - taxi.x) < 12 && Math.abs(cop.z - taxi.z) < 12) gap = Math.min(gap, contact(taxi, cop).d - 2 * CIRCLE_R);
    }
    const q = Math.max(0, 1 - Math.max(0, gap) / HUNT_NEAR) * Math.min(1.2, speed / 20) * (1 + 0.6 * Math.min(1, angle / 0.6));
    if (t - hunt.start > HUNT_FROM && q > HUNT_WORTH && q > hunt.best * HUNT_BETTER && q > (hunt.shave?.q ?? 0)) hunt.shave = { q, t };
    if (hunt.shave && t - hunt.shave.t > HUNT_SETTLE) callShave();
  }

  function callShave() {
    const { q, t } = hunt.shave;
    hunt.best = q;
    hunt.shave = null;
    emit('cops', t, t, t, 1, '', '', { held: true });
  }

  /** How far the stick has swung over the stretch of `trail` from `from` to `to`, radians. */
  function stickSwing(from, to) {
    let first = null;
    let lo = 0;
    let hi = 0;
    for (const s of trail) {
      if (s.t < from || s.t > to || s.stick === null) continue;
      first ??= s.stick;
      const d = wrapAngle(s.stick - first);
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
    return hi - lo;
  }

  /** Whether the line the taxi was on before `pass` ran into the car it then missed. */
  function dodged(pass) {
    const end = trail.reduce((a, b) => (Math.abs(b.t - pass.at) < Math.abs(a.t - pass.at) ? b : a));
    return trail.some((s) => {
      const ahead = pass.at - s.t;
      if (ahead < DODGE_TO || ahead > DODGE_FROM || Math.abs(wrapAngle(end.yaw - s.yaw)) > DODGE_TURN) return false;
      for (let e = -0.3; e <= 0.3; e += 0.05) {
        const a = { x: s.x + s.vx * (ahead + e), z: s.z + s.vz * (ahead + e), yaw: s.yaw };
        const b = { x: pass.x0 + pass.cvx * e, z: pass.z0 + pass.cvz * e, yaw: pass.yaw };
        if (contact(a, b).d < 2 * CIRCLE_R - TOUCHED) return true;
      }
      return false;
    });
  }

  function endPass(pass, car) {
    if (!(pass.gap < NEAR && pass.gap > TOUCHED && pass.closing > NEAR_CLOSING && pass.at - bumpedAt > 0.5)) return;
    const other = lastPass;
    lastPass = pass;
    if (stickSwing(pass.at - DODGE_FROM, pass.at + 0.15) < STICK_TURN) return;
    const threaded = other && other.side !== pass.side && Math.abs(other.at - pass.at) < THREAD;
    if (!threaded && !pass.sliding && !dodged(pass)) return;
    const score = 0.85 * (0.45 + 0.55 * (1 - pass.gap / NEAR)) * Math.min(1.25, pass.closing / 28) * (threaded ? 1.25 : 1);
    emit('near', pass.at, pass.at, pass.at, score, threaded ? 'Threaded' : 'Close call',
      threaded ? '2 cars' : pass.gap * FEET < 1 ? `${Math.max(1, Math.round(pass.gap * FEET * 12))} in` : `${(pass.gap * FEET).toFixed(1)} ft`,
      { car });
  }

  return {
    /** `live` is false whenever the driving is not the player's: a cut scene, the title, the end. */
    update(t, taxi, cars, live, stick = null, cops = null) {
      const dt = last ? t - last.t : 0;
      if (!live) { last = null; air = null; drift = null; near.clear(); trail = []; scrape = null; slid = null; hunt = null; return; }
      if (last && dt <= 1e-6) return;
      const was = last;
      last = { t, x: taxi.x, z: taxi.z };
      if (!was) { paid = taxi.drifts ?? 0; return; }
      const vx = (taxi.x - was.x) / dt;
      const vz = (taxi.z - was.z) / dt;
      const speed = Math.hypot(vx, vz);
      if (speed > 80) { air = null; drift = null; near.clear(); trail = []; return; }   // moved, not driven
      trail.push({ t, x: taxi.x, z: taxi.z, vx, vz, yaw: taxi.yaw, stick });
      while (trail[0].t < t - 2) trail.shift();
      if (scrape && t - scrape.t > SCRAPE_CLEAN) {
        const { t: at, v } = scrape;
        scrape = null;
        emit('near', at, at, at, 0.45 + Math.min(0.4, v / 75), 'Scrape', `${Math.round(v * MPH_PER_UNIT)} mph`);
      }

      const height = airborneHeight(taxi);
      if (taxi.hopFrom != null) {
        if (!air) {
          const d = drift ?? slid;
          const carried = taxi.hopBig && d && t - d.last < DRIFT_AIR && d.last - d.start > DRIFT_TIME * 0.6;
          air = { start: t, top: 0, peak: t, bridge: taxi.hopKind === 'bridge', big: Boolean(taxi.hopBig), slide: carried ? d : null };
          // The slide is the flight's now, and not a drift of its own as well.
          if (carried) { drift = null; slid = null; }
        }
        if (height > air.top) { air.top = height; air.peak = t; }
      } else if (air) endAir(t);

      // +yaw is anticlockwise from above with +z towards the camera, hence the sign.
      const slide = speed > DRIFT_V && height < 0.05 ? Math.abs(wrapAngle(Math.atan2(-vz, vx) - taxi.yaw)) : 0;
      // Past a right angle it is reversing or the far half of a U-turn's spin: still a slide, but
      // worth no more than sideways.
      const angle = Math.min(slide, Math.PI - slide);
      if (angle > SLIDE_MIN) {
        drift ??= { start: t, last: t, sum: 0, top: 0, peak: t, kick: null };
        drift.last = t;
        drift.sum += angle * dt * Math.min(1.2, speed / 18);
        if (angle > drift.top) { drift.top = angle; drift.peak = t; }
      } else if (drift && t - drift.last > SLIDE_GAP) endDrift();
      if ((taxi.drifts ?? 0) > paid) kicked(t, taxi);
      paid = taxi.drifts ?? 0;

      if (cops) chased(t, taxi, cops, speed, angle);
      else hunt = null;

      for (const car of cars) {
        if (car === taxi || car.isTaxi || car.crashed) continue;
        // Thrown clear by the boxing glove (game/tumble.js): it was hit, whatever the gap says.
        if (car.gloved) { near.delete(car); continue; }
        const pass = near.get(car);
        const far = Math.abs(car.x - taxi.x) > NEAR_REACH || Math.abs(car.z - taxi.z) > NEAR_REACH;
        if (far && !pass) continue;
        const gap = far ? Infinity : contact(taxi, car).d - 2 * CIRCLE_R;
        const cvx = pass ? (car.x - pass.x) / dt : 0;
        const cvz = pass ? (car.z - pass.z) / dt : 0;
        if (!pass) { near.set(car, { x: car.x, z: car.z, gap, at: t, closing: 0, seen: 1 }); continue; }
        pass.x = car.x;
        pass.z = car.z;
        // Over the top of it is the flight's moment, not a close call.
        if (height > 1) { near.delete(car); continue; }
        if (gap < pass.gap) {
          pass.gap = gap;
          pass.at = t;
          pass.closing = speed > NEAR_V ? Math.hypot(vx - cvx, vz - cvz) : 0;
          Object.assign(pass, { x0: car.x, z0: car.z, yaw: car.yaw, cvx, cvz, sliding: angle > SLIDE_MIN });
          pass.side = Math.sign(vx * (car.z - taxi.z) - vz * (car.x - taxi.x));
        }
        if (gap < NEAR_CLEAR && gap < Infinity) continue;
        if (gap > pass.gap + 0.5) {
          near.delete(car);
          endPass(pass, car);
        }
      }
    },
    /**
     * The taxi hit something: whatever it was in the middle of on the ground does not count. `slant`
     * is the share of its speed `v` that went into the other car; a slanting hit it drove on from is
     * a scrape, and that does.
     */
    bumped(t, { v = 0, slant = 1, stalled = true } = {}) {
      const clean = !scrape && t - bumpedAt > SCRAPE_CLEAN;
      bumpedAt = t;
      near.clear();
      drift = null;
      slid = null;
      scrape = last && clean && !stalled && slant < SCRAPE_SLANT && v > SCRAPE_V ? { t, v } : null;
    },
    /** A flight came down on `count` cars. */
    crushed(t, count) {
      if (!air) return;
      air.crushedAt = t;
      air.crushed = count;
    },
    /** A rider was dropped off for `pay`; `clock` is what the shift had left if they were needed for it. */
    dropped(t, pay, clock = null) {
      if (!last) return;
      const d = drift ?? slid;
      const sliding = d && t - d.last < DROP_SLIDE && d.last - d.start > DRIFT_TIME * 0.6;
      const beat = clock !== null && clock <= BUZZER;
      // Any shift can end on one, and on its own it is a car stopping: it has to be sideways to be the best thing here.
      if (beat) emit('drop', sliding ? d.start : t - 0.9, t, t, sliding ? 1.3 : 0.85, 'Buzzer beater', `${clock.toFixed(1)}s left`);
      // Always over the drift it is the end of, whether that has been called yet or not.
      else if (sliding) emit('drop', d.start, t, t, Math.max(0.95, (d.score ?? 0) + 0.02), 'Drift drop-off', `$${pay}`);
      if (sliding) d.dropped = true;
      paidOut = sliding || beat ? null : { t, pay };
    },
    /** The police have lost the taxi, `score` being what kind of chase it was. */
    lost(t, score) {
      if (!hunt) return;
      if (hunt.shave) callShave();
      const { best, start } = hunt;
      hunt = null;
      if (best) onClaim({ score: score + 0.15 * Math.min(1, best), label: 'Lost the cops', value: `${Math.round(t - start)}s chase` });
    },
    /** Something driven through on purpose: a roadworks barricade, a robo-taxi with a rider in it. `also` is
     * a spot to keep in the picture beside the taxi: the cop spinning out behind it. */
    smashed(t, label, v, score, also = null) {
      if (last) emit('smash', t, t, t, score, label, `${Math.round(v * MPH_PER_UNIT)} mph`, also ? { also } : {});
    },
    reset() {
      last = null; air = null; drift = null; near = new Map(); bumpedAt = -Infinity;
      trail = []; lastPass = null; scrape = null; slid = null; paidOut = null; hunt = null; paid = 0;
    },
  };
}

/**
 * The wreck that threw the driver, as a moment: always in the reel, and always what it ends on. Any other
 * wreck is not here, the crash replay having just shown it three times. `airTime` is the throw's.
 */
export function wreckMoment(t0, airTime, closing) {
  return {
    kind: 'wreck', final: true, score: 2, t0, label: 'Ejected', value: `${Math.round(closing * MPH_PER_UNIT)} mph`,
    // The hit, then the driver leaving: slowest on the second.
    from: t0 - LEAD.wreck, peak: t0 + 0.14, to: Math.min(t0 + airTime + TAIL.wreck, t0 - LEAD.wreck + CLIP_MAX),
  };
}

// --- The shelf ----------------------------------------------------------------------------------

/** How many clips a run keeps, the wreck's aside. Memory is what it costs (see `bytes`). */
export const CLIPS = 4;
// What a second and a third of the same kind are worth beside a first, so a run with ten close
// calls and one drift shows the drift.
const REPEAT = [1, 0.62, 0.4, 0.25];
// Two moves nearer than this are one piece of driving and make one clip.
const SAME = 1.2;

/** The best `n` of `moments`, repeats of a kind discounted. Pure, for the checks. */
export function pickBest(moments, n = CLIPS) {
  const left = [...moments].sort((a, b) => b.score - a.score);
  const taken = [];
  const count = {};
  while (left.length && taken.length < n) {
    let best = 0;
    let bestValue = -Infinity;
    left.forEach((m, k) => {
      const value = m.score * (REPEAT[count[m.kind] ?? 0] ?? REPEAT[REPEAT.length - 1]);
      if (value > bestValue) { bestValue = value; best = k; }
    });
    const [m] = left.splice(best, 1);
    count[m.kind] = (count[m.kind] ?? 0) + 1;
    taken.push(m);
  }
  return taken;
}

export function createShelf(tape) {
  let kept = [];
  let waiting = [];        // spotted, their tail still being recorded
  let lifting = null;      // { moment, job }
  let lived = Infinity;    // the last clock the run was still going at

  let ending = null;       // the wreck's own clip: its tail is taped after the run is over
  let endingJob = null;

  let shave = null;        // a chase's closest shave: lifted, on the way, or waiting, and not yet won

  /** Clear the shelf of the same piece of driving. False if what is there already is the better of it. */
  const beats = (moment) => {
    const rivals = [...kept, ...waiting, ...(lifting ? [lifting.moment] : [])]
      .filter((m) => m !== moment && !m.held && (Math.abs(m.peak - moment.peak) < SAME || m.peak === moment.covers));
    if (rivals.some((m) => m.score >= moment.score)) return false;
    kept = kept.filter((m) => !rivals.includes(m));
    waiting = waiting.filter((m) => !rivals.includes(m));
    if (rivals.includes(lifting?.moment)) lifting = null;
    // Only a move that would make the reel is worth the copy.
    return pickBest([...kept, moment]).includes(moment);
  };

  const add = (moment) => {
    if (moment.final) { ending = moment; endingJob = null; return; }
    if (moment.held) {
      waiting = waiting.filter((m) => m !== shave);
      shave = moment;
    } else if (!beats(moment)) return;
    waiting.push(moment);
  };

  /** The chase the shave is from was won: it is a move like any other now, worth `worth`. */
  const claim = (worth) => {
    const moment = shave;
    shave = null;
    if (!moment) return;
    Object.assign(moment, worth, { held: false });
    if (!beats(moment)) {
      waiting = waiting.filter((m) => m !== moment);
      if (lifting?.moment === moment) lifting = null;
    } else if (moment.clip) kept = pickBest([...kept, moment]);
  };

  function updateEnding(t, count) {
    if (!ending || ending.clip || t < ending.to || lifting || waiting.length) return;
    endingJob ??= tape.lift(ending.from, ending.to);
    if (!endingJob.step(count)) return;
    ending.clip = endingJob.clip;
    if (!ending.clip) ending = null;
  }

  function update(t, all = false) {
    if (!all) { lived = t; updateEnding(t, 8); }
    if (!lifting && waiting.length && (all || t >= waiting[0].to)) {
      const moment = waiting.shift();
      lifting = { moment, job: tape.lift(moment.from, moment.to) };
    }
    if (!lifting) return;
    if (!lifting.job.step(all ? Infinity : 4)) return;
    const { moment, job } = lifting;
    lifting = null;
    if (!job.clip) return;
    moment.clip = job.clip;
    // Held until its chase is won (`claim`), and let go of if a better one has come along since.
    if (moment.held) return;
    kept = pickBest([...kept, moment]);
  }

  return {
    add,
    claim,
    update,
    /**
     * The run is over: finish whatever is part way. A move whose tail was still being recorded is cut
     * where the run was, or a close call a moment before the wreck ends in the wreck's fireball.
     */
    flush(t) {
      waiting = waiting.filter((m) => !m.held);
      if (lifting?.moment.held) lifting = null;
      shave = null;
      for (const m of waiting) m.to = Math.min(m.to, lived);
      while (lifting || waiting.length) update(t, true);
    },
    /** Whether the wreck's clip is still to come. */
    pending: () => Boolean(ending && !ending.clip),
    /** Stop waiting for it: whatever of it is on the tape by `t` is the clip. */
    finish(t) {
      if (!ending || ending.clip) return;
      if (!endingJob) ending.to = Math.min(ending.to, t);
      updateEnding(Infinity, Infinity);
    },
    clips: () => (ending?.clip ? [...kept, ending] : kept),
    bytes: () => [...kept, ...(ending?.clip ? [ending] : [])].reduce((sum, m) => sum + m.clip.bytes(), 0),
    reset() { kept = []; waiting = []; lifting = null; shave = null; ending = null; endingJob = null; lived = Infinity; },
  };
}

// --- The edit -----------------------------------------------------------------------------------

// How each kind is shot. `zoom` is the frustum half-height at the start and at the end; `slow` the
// playback rate at the peak, reached over `ramp` sim seconds either side of it; `pitches` the camera
// heights to try, in degrees (the game's own is 33); `orbit` how far round it drifts, in degrees.
// The flight is shot from low down, where ten units of air reads as height against the skyline; from
// the play camera's height a car that high just looks further up the road.
const SHOOT = {
  air: { zoom: [10.5, 8], slow: 0.3, ramp: 0.2, pitches: [17, 24, 33], orbit: 16 },
  drift: { zoom: [7.5, 5.6], slow: 0.42, ramp: 0.22, pitches: [24, 33], orbit: 20 },
  // From behind and low, wide enough for the flame to run out of the pipe.
  boost: { zoom: [7.5, 6], slow: 0.35, ramp: 0.2, pitches: [18, 26, 33], orbit: 22 },
  near: { zoom: [7, 5], slow: 0.22, ramp: 0.13, pitches: [22, 33], orbit: 9 },
  drop: { zoom: [7.5, 5.4], slow: 0.45, ramp: 0.3, pitches: [24, 33], orbit: 16 },
  smash: { zoom: [8.5, 6], slow: 0.25, ramp: 0.18, pitches: [20, 33], orbit: 12 },
  // Wide enough for the cop as well.
  cops: { zoom: [10, 7.5], slow: 0.35, ramp: 0.25, pitches: [24, 33], orbit: 16 },
  // Follows the driver out through the windscreen and down the road (`thrown`).
  wreck: { zoom: [8, 5], slow: 0.28, ramp: 0.24, pitches: [18, 26, 33], orbit: 14 },
};
const YAW_STEP = 15;
// As the replay's: a view square to the streets flattens the city into a plan.
const MIN_OFF_GRID = 20;
// Away from the peak a clip runs a touch over life speed, so the ramp down has something to fall from.
const CRUISE = 1.1;
// The montage needs at least this many cuts; a run with fewer clips shows its best again, tighter
// and from another side.
const MIN_CUTS = 3;
// A lap is 5 to 10 seconds however long the run was (Tyler, 2026-12-29: "because you can play many shifts now,
// we need to trim the highlight reel to something like ~5-10s max"), in wall seconds, slow motion and all: a cut
// is CUT_MAX, the one it ends on longer, and only as many are taken as fit in REEL_MAX.
const CUT_MAX = 1.5;
const LAST_MAX = 2.2;
const WRECK_MAX = 2.8;
export const REEL_MAX = 7.5;
// And only what stands up beside the run's best: a move under this share of it is left out, though there be room.
const BAR = 0.6;
// Then the still of the ending, for this long.
export const END_HOLD = 1;
// The narrowest the frame may be against the zoom, as in replay.js: a portrait phone full screen.
const MIN_ASPECT = 0.8;

// Further than this from the taxi, what a move is also of is not in its picture.
const ALSO_REACH = 20;

const Y_AXIS = new THREE.Vector3(0, 1, 0);

/** The unit direction to a camera swung `yaw` off the fixed diagonal, `pitch` radians up. */
function viewAt(yaw, pitch, out) {
  out.copy(VIEW_DIR).applyAxisAngle(Y_AXIS, yaw);
  const flat = Math.cos(pitch) / Math.hypot(out.x, out.z);
  return out.set(out.x * flat, Math.sin(pitch), out.z * flat);
}

/** Playback rate `u` sim seconds from the peak. */
export function reelRate(u, { slow, ramp }) {
  const near = Math.exp(-((u / (ramp * 1.6)) ** 2));
  return CRUISE + (slow - CRUISE) * near;
}

/** Wall seconds the stretch from `from` to `to` takes to play. */
export function cutSeconds({ kind, peak }, from, to) {
  let wall = 0;
  const step = 0.01;
  for (let t = from; t < to; t += step) wall += Math.min(step, to - t) / reelRate(t + step / 2 - peak, SHOOT[kind]);
  return wall;
}

/** A cut of `moment` no longer than `seconds` on the wall, drawn in round its peak from both ends. */
function trim(moment, from, to, seconds, tight = false) {
  const { peak } = moment;
  let lo = 0;
  let hi = 1;
  const at = (f) => [peak - (peak - from) * f, peak + (to - peak) * f];
  if (cutSeconds(moment, from, to) > seconds) {
    for (let k = 0; k < 12; k++) {
      const f = (lo + hi) / 2;
      if (cutSeconds(moment, ...at(f)) > seconds) hi = f; else lo = f;
    }
  } else lo = 1;
  const [a, b] = at(lo);
  return { moment, from: a, to: b, tight, seconds: cutSeconds(moment, a, b) };
}

/**
 * The cuts, in order: worst first, so it builds, and the best one last, or the wreck if it threw the
 * driver. Each entry is `{ moment, from, to, tight, seconds }`. Pure, for the checks.
 */
export function planCuts(moments) {
  const wreck = moments.find((m) => m.final) ?? null;
  const picked = pickBest(moments.filter((m) => !m.final));
  if (!picked.length && !wreck) return [];
  const cuts = [];
  let left = REEL_MAX;
  const take = (cut) => { left -= cut.seconds; cuts.push(cut); };
  const last = wreck ? trim(wreck, wreck.from, wreck.to, WRECK_MAX) : trim(picked[0], picked[0].from, picked[0].to, LAST_MAX);
  take(last);
  const best = picked[0]?.score ?? 0;
  // A second of a kind has to clear it at what a second is worth, so five big jumps make two cuts and not five.
  const seen = {};
  const rest = picked.filter((m) => {
    const value = m.score * (REPEAT[seen[m.kind] ?? 0] ?? 0);
    seen[m.kind] = (seen[m.kind] ?? 0) + 1;
    return value >= best * BAR && (wreck || m !== picked[0]);
  });
  const others = [];
  for (const m of rest) {
    const cut = trim(m, m.from, m.to, CUT_MAX);
    if (cut.seconds <= left) { left -= cut.seconds; others.push(cut); }
  }
  others.sort((a, b) => a.moment.score - b.moment.score);
  cuts.unshift(...others);
  // Too few to be a montage: the best ones again, closer in and from another side, opening just short of the peak.
  const again = [...cuts].reverse().map((c) => c.moment);
  for (let k = 0; cuts.length < MIN_CUTS; k++) {
    const m = again[k % again.length];
    take(trim(m, Math.max(m.from, m.peak - 0.4), Math.min(m.to, m.peak + 0.5), CUT_MAX, true));
  }
  return cuts;
}

/**
 * @param tape, controller, wreckage, scrub, taxiGroup   as `createCrashReplay`
 * @param shelf   where the clips are
 * @param hide    () => the objects taken out of the picture while it plays (markers, clouds)
 * @param aspect  () => the aspect it is being drawn at: the little frame's, or the screen's
 * @param onFrame (t, dir) => draw whatever is a closed form of sim time at `t`, seen from `dir`; -Infinity once the
 *                reel is over
 * @param onCut   called as each cut opens with its moment, and with null for the closing still
 * @param blocked (x, y, z, dir) => is something that is not a building in the way: the L's deck
 * @param thrown  () => where the thrown driver was last posed (game/ejection.js), or null
 * @param endHold () => wall seconds on that still before it goes round again
 */
export function createReel({
  tape, shelf, controller, wreckage, taxiGroup, aspect, hide = () => [], scrub = [], onFrame = () => {}, onCut = () => {},
  endHold = () => END_HOLD, blocked = () => false, thrown = () => null,
}) {
  let run = null;
  const at = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const beside = new THREE.Vector3();

  /** What a cut is of at `t`, and how far that reaches past the taxi: the driver too, once they are out of it. */
  function subject(moment, t, out) {
    if (!moment.clip.positionAt(taxiGroup, t, out)) return null;
    out.spread = 0;
    let other = null;
    let share = 0.5;
    if (moment.kind === 'wreck' && t > moment.t0) {
      for (const s of scrub) s.seek(t - moment.t0);
      other = thrown();
      // Goes with the driver, and leaves the fire to run out of the back of the shot.
      share = 0.75 * THREE.MathUtils.smoothstep(t - moment.t0, 0, 0.35);
    } else if (moment.also) {
      other = beside.set(moment.also.x, out.y, moment.also.z);
      if (other.distanceTo(out) > ALSO_REACH) other = null;
    }
    if (!other) return out;
    const gap = Math.hypot(other.x - out.x, other.z - out.z);
    out.spread = gap * Math.max(share, 1 - share) * (moment.also ? 1 : 0.15);
    out.lerp(other, share);
    return out;
  }

  /** Where a cut is shot from: the view that sees the most of the move, all the way through it. */
  function pickView(cut, avoid) {
    const { moment } = cut;
    const shoot = SHOOT[moment.kind];
    const points = [];
    // The whole of the cut, and the stretch in slow motion again: that is where the time is spent.
    for (const t of [0, 0.25, 0.5, 0.75, 1].map((f) => cut.from + (cut.to - cut.from) * f)
      .concat([-0.15, 0, 0.15].map((f) => THREE.MathUtils.clamp(moment.peak + f, cut.from, cut.to)))) {
      const p = subject(moment, t, new THREE.Vector3());
      if (p) points.push({ p, t });
    }
    points.sort((a, b) => a.t - b.t);
    if (!points.length) return { yaw: 0, pitch: Math.asin(VIEW_DIR.y) };
    const travel = points[points.length - 1].p.clone().sub(points[0].p).setY(0).normalize();
    const mid = points[points.length >> 1].p;
    let best = null;
    let bestScore = -Infinity;
    for (let deg = 0; deg < 360; deg += YAW_STEP) {
      const offDiagonal = Math.abs(((deg + 45) % 90) - 45);
      if (45 - offDiagonal < MIN_OFF_GRID) continue;
      const yaw = THREE.MathUtils.degToRad(deg);
      const sky = skyInFrame(mid.x, mid.z, yaw);
      for (const pitchDeg of shoot.pitches) {
        const pitch = THREE.MathUtils.degToRad(pitchDeg);
        viewAt(yaw, pitch, dir);
        let score = 0;
        for (const { p } of points) {
          let seen = 0;
          for (const side of [-1.5, 0, 1.5]) {
            const px = p.x + travel.x * side;
            const pz = p.z + travel.z * side;
            if (clearToward(px, p.y + 0.8, pz, dir) && !blocked(px, p.y + 0.8, pz, dir)) seen++;
          }
          score += seen / 3;
        }
        score -= sky * 2.5;
        // The front three-quarter, except in the air, which is a profile.
        const facing = (dir.x * travel.x + dir.z * travel.z) / Math.cos(pitch);
        score += moment.kind === 'air' ? 0.8 * (1 - Math.abs(facing)) : 0.5 * facing;
        // Low is the better picture wherever it can see.
        score += (33 - pitchDeg) * 0.03;
        if (avoid !== null) {
          const apart = Math.abs(wrapAngle(yaw - avoid));
          score -= 1.5 * Math.max(0, 1 - apart / THREE.MathUtils.degToRad(70));
        }
        if (score > bestScore) { bestScore = score; best = { yaw, pitch }; }
      }
    }
    return best;
  }

  function begin(index) {
    const cut = run.cuts[index];
    run.index = index;
    run.cut = cut;
    if (!cut) { run.held = 0; onCut(null, index); return; }
    run.t = cut.from;
    if (!cut.view) cut.view = pickView(cut, index > 0 ? run.cuts[index - 1].view.yaw : null);
    cut.turn = index % 2 ? 1 : -1;
    onCut(cut.moment, index);
    frame();
  }

  function frame() {
    const { cut, t } = run;
    const { moment, view } = cut;
    const shoot = SHOOT[moment.kind];
    moment.clip.apply(t);
    // The end of the run undone: the paint unburnt, the struck car's shell and the thrown driver away.
    // Its own clip is that end, scrubbed as the replay scrubs it.
    const since = moment.kind === 'wreck' ? t - moment.t0 : -1;
    wreckage.seek(since);
    for (const { o } of run.hidden) o.visible = false;

    const k = (t - cut.from) / Math.max(1e-6, cut.to - cut.from);
    const ease = k * k * (3 - 2 * k);
    // Framed a little up the road, so the taxi drives into the shot rather than sitting on a pin.
    subject(moment, Math.min(cut.to, t + 0.12), ahead);
    if (!subject(moment, t, at)) return;
    const { spread } = at;
    at.lerp(ahead, 0.5);
    // Last, `subject` having moved them to look.
    for (const s of scrub) s.seek(since);
    const yaw = view.yaw + cut.turn * THREE.MathUtils.degToRad(shoot.orbit) * (ease - 0.5);
    // The camera only ever aims at the ground, so a car in the air is framed by aiming at the point
    // on the ground behind it along the view.
    viewAt(yaw, view.pitch, dir);
    onFrame(t, dir);
    const y = at.y + 0.7;
    const ratio = aspect();
    const [from, to] = shoot.zoom;
    const zoom = Math.max((from + (to - from) * ease) * (cut.tight ? 0.72 : 1), spread + 3) * Math.max(1, MIN_ASPECT / ratio);
    // What the controller scales on top of `zoom` (a landscape phone's fit, a held push-in) is about
    // play, not about this.
    const { state } = controller;
    const scaled = controller.viewZoom() / state.zoom;
    controller.cutTo(at.x - dir.x * (y / dir.y), at.z - dir.z * (y / dir.y), zoom / scaled, yaw, ratio, view.pitch);
  }

  /** Start from the top. False if the run left nothing to show. */
  function start() {
    if (run) return true;
    const cuts = planCuts(shelf.clips());
    if (!cuts.length) return false;
    const { target, zoom } = controller.state;
    run = {
      cuts, index: 0, cut: null, t: 0, held: 0, laps: 0,
      live: { x: target.x, z: target.z, zoom },
      // Hidden now or not: a clip may have been taped while it showed.
      hidden: hide().filter(Boolean).map((o) => ({ o, was: o.visible })),
    };
    tape.capture();
    controller.state.shake = 0;
    begin(0);
    return true;
  }

  /** Tick on wall time. Answers whether there is a new frame of it to draw. */
  function update(wallDt) {
    if (!run) return false;
    if (!run.cut) {
      run.held += wallDt;
      if (run.held < endHold()) return false;
      run.laps++;
      begin(0);
      return true;
    }
    const { moment } = run.cut;
    const shoot = SHOOT[moment.kind];
    run.t += wallDt * reelRate(run.t - moment.peak, shoot);
    if (run.t >= run.cut.to) {
      begin(run.index + 1);
      return Boolean(run.cut);
    }
    frame();
    return true;
  }

  /** Hand the world back as the end of the run left it. */
  function stop() {
    if (!run) return;
    const { live, hidden } = run;
    run = null;
    tape.restore();
    wreckage.seek();
    for (const s of scrub) s.seek();
    for (const { o, was } of hidden) o.visible = was;
    onFrame(-Infinity, dir);
    controller.cutTo(live.x, live.z, live.zoom, 0, aspect());
  }

  return {
    start, update, stop,
    active: () => Boolean(run),
    /** How long a lap plays for, the still at its end aside. */
    seconds: () => run?.cuts.reduce((sum, c) => sum + c.seconds, 0) ?? 0,
    /** Back to the first cut, for the full-screen showing. */
    rewind: () => { if (run) begin(0); },
    /** Draw the cut again where it stands: the frame has changed shape under it. */
    redraw: () => { if (run?.cut) frame(); },
    progress: () => (run ? {
      cut: run.index, of: run.cuts.length, kind: run.cut?.moment.kind ?? 'end', t: run.t, laps: run.laps,
      u: run.cut ? run.t - run.cut.moment.peak : 0, view: run.cut?.view ?? null,
    } : null),
  };
}

if (CLIP_MAX + 0.6 > TAPE_SECONDS) throw new Error('highlights: a clip outlasts the tape');
