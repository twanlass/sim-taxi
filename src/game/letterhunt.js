import * as THREE from 'three';
import { propMaterial } from '../util/geo.js';
import { PALETTE } from '../palette.js';
import { ARCH_RISE, bridgeLines, bridgeSpan, riverCrossing } from '../city/river.js';
import { PITCH, isRiverGap, medianRuns } from '../city/grid.js';
import { cityNetwork } from '../city/roadnet.js';
import { isLaneClosed } from '../sim/traffic.js';
import { markOccluder } from './ssao.js';
import { LOGO_GLYPHS } from './logoglyphs.js';
import { letterGeometry } from './titlewords.js';

// The letter hunt: an off-duty event (game/breakevents.js). Tyler, 2026-12-30: "collect letters in the
// street to spell a word Tony hawk style."
//
// While the break offers it, the word's first letter stands in the middle of a street a couple of blocks
// from the taxi, under the purple "!" (main.js). Driving through it takes it, starts the clock, and the rest
// of the word hops up out of other streets round there. Any order. Each letter pays `LETTER_PAY` as it is
// taken, the whole word `WORD_BONUS` on top, and whatever is left when the clock runs out drops back
// through the road: nothing is charged, an event never costs the run.
//
// **One letter hangs over the top of an arched bridge**, where only a taxi in the air gets it: Loco Mode over
// the hump is enough (the plain hop, `HOP_HEIGHT` in sim/traffic.js, peaks right there), and so is Big Air.
//
// The rest stand on the centreline of an ordinary two-way street, half way along it, where the camera can see
// the whole letter (`letterStreets`). A lane is 2.25 off that line, so either side of the road reaches one.
//
// No DOM and no money: main.js turns the events into cash, and game/letterword.js spells it on screen.

export const HUNT_WORD = 'DRIFT';
/** Cash a letter, and for the word: $110 for the lot, about what Santa's twelve presents come to. Untuned. */
export const LETTER_PAY = 10;
export const WORD_BONUS = 60;
/** The clock: so much a block of the shortest way round every letter, and a flat part. On the 5 s. Untuned. */
const SECONDS_PER_BLOCK = 3;
const SECONDS_FLAT = 10;

/** How big a letter is, in world units: about 25 px at play zoom. All white (Tyler, 2026-12-30: "smaller and white only"). */
export const LETTER_CAP = 3.2;
export const LETTER_DEPTH = 0.95;
/** Seconds a turn about its upright axis takes (Tyler, 2026-12-30: "a slow rotation on the Y axis"). */
export const TURN_SECS = 7;
/** Its foot over the road. Low enough to read as standing in the street, high enough to clear a bonnet. */
const FLOAT = 0.9;
/** ...and over the crest of the bridge: above any roof driving by, in the middle of the hop's arc. */
export const SKY_FLOAT = 3.7;
/** How near the taxi's middle has to come. */
export const TAKE_R = 3.4;
/** How far off the road the taxi has to be for the one over the bridge. */
export const SKY_AIR = 1.2;

/** In blocks: how far the first letter is from the taxi, the others from the first, and any two from each other. */
const OFFER_NEAR = 1.4;
const OFFER_FAR = 3.2;
const REACH = 3.6;
const APART = 1.3;

const IN = 0.5;
const IN_EVERY = 0.14;
const TAKE = 0.5;
const DROP = 0.45;

const clamp01 = (t) => Math.min(1, Math.max(0, t));
/** Up past full size and back. */
const pop = (k) => { const c = clamp01(k) - 1; return 1 + 2.7 * c ** 3 + 1.7 * c ** 2; };
export const blocksApart = (a, b) => (Math.abs(a.x - b.x) + Math.abs(a.z - b.z)) / PITCH;

/**
 * Every place a letter may stand in this city: `{ x, z, lanes }`, the middle of a straight two-way street
 * with no median and nothing standing in it, seen whole by the camera.
 *
 * @param opts.clear   (x, y, z) => can the camera see this point?
 * @param opts.blocked [{ x, z, r }] things standing in the road
 */
export function letterStreets({ clear = () => true, blocked = [] } = {}) {
  const net = cityNetwork();
  const medians = medianRuns();
  const byEdge = new Map();
  for (const lane of net?.lanes ?? []) {
    if (lane.degenerate || lane.edge.bare || lane.path?.kind !== 'line') continue;
    if (!byEdge.has(lane.edge.id)) byEdge.set(lane.edge.id, []);
    byEdge.get(lane.edge.id).push(lane);
  }
  const out = [];
  for (const lanes of byEdge.values()) {
    if (lanes.length !== 2) continue;
    const [p, q] = [net.nodeById.get(lanes[0].from), net.nodeById.get(lanes[0].to)];
    if (p.gi === q.gi && isRiverGap(Math.min(p.gj, q.gj))) continue;
    const [a, b] = lanes.map((l) => l.path.at(l.length / 2));
    const x = (a.x + b.x) / 2;
    const z = (a.z + b.z) / 2;
    if (medians.some((m) => x > m.x0 - 1 && x < m.x1 + 1 && z > m.z0 - 1 && z < m.z1 + 1)) continue;
    if (blocked.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + LETTER_CAP / 2)) continue;
    // As wide as it gets, square to the camera, along the screen's own right: (1, 0, -1).
    const half = (LETTER_CAP * 0.4) * Math.SQRT1_2;
    const seen = [-half, 0, half].every((d) => [0.1, 0.5, 1].every((h) => clear(x + d, FLOAT + h * LETTER_CAP, z - d)));
    if (seen) out.push({ x, z, lanes: lanes.map((l) => l.id) });
  }
  return out;
}

/** The top of every arched bridge, for the letter that has to be jumped for: `{ x, z, y, half }`. */
export function letterBridges() {
  return bridgeLines().filter((i) => riverCrossing(i) === 'fixed').map((i) => {
    const s = bridgeSpan(i);
    return { x: s.cx, z: (s.z0 + s.z1) / 2, y: ARCH_RISE, half: s.half };
  });
}

/** Blocks driven taking the nearest next each time, from `from`. */
export function huntBlocks(from, spots) {
  const left = [...spots];
  let at = from;
  let total = 0;
  while (left.length) {
    let best = 0;
    for (let k = 1; k < left.length; k++) if (blocksApart(at, left[k]) < blocksApart(at, left[best])) best = k;
    total += blocksApart(at, left[best]);
    [at] = left.splice(best, 1);
  }
  return total;
}
export const huntSeconds = (from, spots) => Math.ceil((huntBlocks(from, spots) * SECONDS_PER_BLOCK + SECONDS_FLAT) / 5) * 5;

/**
 * @param scene    where the letters go
 * @param rng      its own stream (makeRng)
 * @param streets  `letterStreets(...)` of this city
 * @param bridges  `letterBridges()`
 */
/** How long the shift bar's clock rings on once the time is out, in seconds. */
export const BUZZ_SECS = 1.15;
/** How long the finished hunt's time and count are kept for the bar: past the longest beat before the next shift. */
export const KEPT_SECS = 6;

export function createLetterHunt({ scene, rng, streets, bridges = [], word = HUNT_WORD }) {
  const group = new THREE.Group();
  group.name = 'letter-hunt';
  scene.add(group);
  // The camera looks at their shaded side, so they give off light of their own, as the title's do
  // (game/titlewords.js): little enough that the sun still shapes them.
  const material = propMaterial({ smooth: true });
  material.emissive = new THREE.Color(PALETTE.huntLetter);
  material.emissiveIntensity = 0.12;
  const white = { face: PALETTE.huntLetter, side: PALETTE.huntLetter };
  const letters = [...word].map((ch, n) => {
    const geometry = letterGeometry(LOGO_GLYPHS[ch], LETTER_CAP, LETTER_DEPTH, white);
    // It turns and grows about its own middle.
    geometry.translate(0, -LETTER_CAP / 2, 0);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `hunt-letter-${n}`;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.dynamicShadow = true;
    markOccluder(mesh);
    mesh.visible = false;
    group.add(mesh);
    // phase: gone | up | taken | drop
    return { ch, n, mesh, phase: 'gone', age: 0, x: 0, z: 0, y: 0, sky: null };
  });

  const state = {
    /** 'idle' | 'offer' | 'run' */
    phase: 'idle',
    clock: 0,
    limit: 0,
    elapsed: 0,
    /** `elapsed` when the last one finished. */
    over: -Infinity,
    /** Which of the word's letters are in the cab. */
    got: letters.map(() => false),
  };

  const stand = (l, spot, delay = 0) => {
    l.phase = 'up';
    l.age = -delay;
    l.x = spot.x;
    l.z = spot.z;
    l.y = spot.y ?? 0;
    l.sky = spot.half ? spot : null;
  };
  const leave = (l, phase) => {
    if (l.phase !== 'up') return;
    l.phase = l.age > 0 ? phase : 'gone';
    l.age = 0;
  };

  /** Streets nobody is digging up and no mark in `taken` stands beside. */
  const free = (taken) => streets.filter((s) => !s.lanes?.some((id) => isLaneClosed(id))
    && !taken.some((t) => Math.hypot(t.x - s.x, t.z - s.z) < PITCH * 0.45));

  /** Where the first letter stands: a couple of blocks from the taxi. */
  function chooseOffer(taxi, taken) {
    const ok = free(taken).filter((s) => {
      const b = blocksApart(s, taxi);
      return b >= OFFER_NEAR && b <= OFFER_FAR;
    });
    return ok.length ? rng.pick(ok) : null;
  }

  /** The rest of the word: one over the nearest arched bridge, the others in streets round the first. */
  function deal(first, taken) {
    const rest = letters.slice(1);
    const spots = [];
    if (bridges.length) {
      const near = bridges.reduce((a, b) => (blocksApart(b, first) < blocksApart(a, first) ? b : a));
      spots[rng.int(0, rest.length - 1)] = near;
    }
    const pool = free(taken);
    for (let k = 0; k < rest.length; k++) {
      if (spots[k]) continue;
      const placed = [first, ...spots.filter(Boolean)];
      const room = (s) => Math.min(...placed.map((o) => blocksApart(s, o)));
      const open = pool.filter((s) => blocksApart(s, first) <= REACH && room(s) >= APART);
      // A corner of the map with few streets: whatever has the most room left.
      const any = open.length ? rng.pick(open) : pool.reduce((a, b) => (!a || room(b) > room(a) ? b : a), null);
      if (any) spots[k] = any;
    }
    rest.forEach((l, k) => { if (spots[k]) stand(l, spots[k], 0.15 + k * IN_EVERY); });
    state.limit = huntSeconds(first, spots.filter(Boolean));
    state.clock = state.limit;
  }

  const up = () => letters.filter((l) => l.phase === 'up');
  const reached = (l, taxi) => (l.sky
    ? Math.abs(taxi.z - l.z) < TAKE_R && Math.abs(taxi.x - l.x) < l.sky.half && (taxi.air ?? 0) > SKY_AIR
    : Math.hypot(taxi.x - l.x, taxi.z - l.z) < TAKE_R);

  function take(l, events) {
    leave(l, 'taken');
    state.got[l.n] = true;
    events.push({ type: 'letter', n: l.n, ch: l.ch, value: LETTER_PAY, left: up().length, sky: Boolean(l.sky), x: l.x, z: l.z });
  }
  function end(events, type) {
    for (const l of letters) leave(l, 'drop');
    state.phase = 'idle';
    const got = state.got.filter(Boolean).length;
    const whole = got === letters.length;
    events.push({ type, got, of: letters.length, whole, bonus: whole ? WORD_BONUS : 0 });
  }

  function pose(l, dt) {
    l.age += dt;
    const { mesh, age } = l;
    if ((l.phase === 'taken' && age >= TAKE) || (l.phase === 'drop' && age >= DROP)) l.phase = 'gone';
    mesh.visible = l.phase !== 'gone' && age > 0;
    if (!mesh.visible) return;
    const t = state.elapsed + l.n * 0.9;
    let k = 1;
    let lift = Math.sin(t * 2.4) * 0.18;
    // Slowly round, each a little ahead of the next.
    let yaw = Math.PI / 4 + (t / TURN_SECS) * Math.PI * 2;
    if (l.phase === 'up') {
      k = pop(age / IN);
      lift += Math.sin(Math.PI * clamp01(age / IN)) * 1.6;
    } else if (l.phase === 'taken') {
      const u = age / TAKE;
      k = 1 + 0.35 * Math.sin(Math.PI * Math.min(1, u * 1.6)) - clamp01((u - 0.55) / 0.45);
      lift += 3.2 * (1 - (1 - u) ** 2);
      yaw += u * u * Math.PI * 3;
    } else {
      const u = age / DROP;
      lift -= u * u * (LETTER_CAP + FLOAT);
      k = 1 - 0.7 * u * u;
    }
    mesh.position.set(l.x, l.y + (l.sky ? SKY_FLOAT : FLOAT) + LETTER_CAP / 2 + lift, l.z);
    mesh.rotation.y = yaw;
    mesh.scale.setScalar(Math.max(0.001, k));
  }

  /**
   * @param taxi   `{ x, z, air }`, `air` its height off the road
   * @param open   may the event be offered right now (`breakEvents.open('letters')`, nothing in the way)?
   * @param taken  where other marks stand, `[{ x, z }]`
   * @param over   the run has ended
   * @returns the frame's events: 'offered', 'withdrawn', 'started', 'letter', 'finished'
   */
  function update(dt, taxi, { open = false, taken = [], over = false } = {}) {
    const events = [];
    state.elapsed += dt;
    const [first] = letters;
    if (over) {
      if (state.phase !== 'idle') end(events, 'withdrawn');
    } else if (state.phase === 'idle' && open && taxi && letters.every((l) => l.phase === 'gone')) {
      const spot = chooseOffer(taxi, taken);
      if (spot) {
        state.got.fill(false);
        stand(first, spot);
        state.phase = 'offer';
        events.push({ type: 'offered' });
      }
    } else if (state.phase === 'offer') {
      if (!open) {
        leave(first, 'drop');
        state.phase = 'idle';
        events.push({ type: 'withdrawn' });
      } else if (taxi && reached(first, taxi)) {
        state.phase = 'run';
        deal(first, taken);
        events.push({ type: 'started', seconds: state.limit });
        take(first, events);
      }
    } else if (state.phase === 'run') {
      state.clock = Math.max(0, state.clock - dt);
      if (taxi) for (const l of up()) if (l.age > 0 && reached(l, taxi)) take(l, events);
      if (!up().length || state.clock <= 0) {
        state.over = state.elapsed;
        end(events, 'finished');
      }
    }
    for (const l of letters) if (l.phase !== 'gone') pose(l, dt);
    return events;
  }

  return {
    word,
    state,
    letters,
    update,
    /** The first letter has been taken: the break's countdown holds (main.js `errand`). */
    active: () => state.phase === 'run',
    offering: () => state.phase === 'offer',
    /** The first letter, for the "!" over it. */
    offerAt: () => (state.phase === 'offer' ? { x: letters[0].x, z: letters[0].z } : null),
    /** The nearest letter still out, for the edge arrow. */
    nextMark(taxi) {
      if (state.phase !== 'run') return null;
      let best = null;
      for (const l of up()) if (!best || Math.hypot(l.x - taxi.x, l.z - taxi.z) < Math.hypot(best.x - taxi.x, best.z - taxi.z)) best = l;
      return best && { x: best.x, z: best.z };
    },
    /**
     * What the shift bar shows, in a shift's own place and with its 3D clock: the seconds left, then the letters got
     * and the word's first one as their icon (Tyler, 2027-01-01: "time first (like an active shift) and goal second").
     * Once it is over the last of both stay up, `spent`, until the next shift: the bar is about the event, and went
     * back to "Next shift in 0:02" under its result. Out of time, the clock springs open first (`BUZZ_SECS`).
     */
    timer() {
      const since = state.elapsed - state.over;
      if (state.phase !== 'run' && since >= KEPT_SECS) return null;
      const done = state.got.filter(Boolean).length;
      const spent = state.phase !== 'run' && (done === letters.length || since >= BUZZ_SECS);
      return { name: 'Letters', left: state.clock, done, goal: letters.length, mark: word[0], spent };
    },
    /** The old bars' words and clock while it runs. */
    label: () => (state.phase === 'run' ? 'Grab the letters' : null),
    seconds: () => (state.phase === 'run' ? Math.ceil(state.clock) : null),
    reset() {
      update(0, null, { over: true });
      for (const l of letters) { l.phase = 'gone'; l.mesh.visible = false; }
      state.got.fill(false);
      state.elapsed = 0;
      state.over = -Infinity;
    },
  };
}
