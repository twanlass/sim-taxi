/**
 * Special riders (game/specialriders.js), checked headless.
 *
 *   node tools/specials.mjs
 *
 * Three layers, each the thing that would break quietly:
 *
 * - **The glyphs.** Every face of every glyph faces outwards — computed from the winding, per
 *   triangle (CLAUDE.md: a reversed triangle on these lights wrong rather than vanishing, and
 *   `computeVertexNormals` would launder it).
 * - **The policy.** None before SPECIAL_FROM_SHIFT, none in a shift's first SPECIAL_AFTER seconds,
 *   `perShift` of them a shift, never two on the board, never the same kind twice running, and
 *   nothing at all off timed shifts.
 * - **The ride.** Timed Arcade shifts played by tools/autoplay.mjs's perfect player with each kind
 *   forced: a group's drop-off counts its party toward the quota and pays per seat; a thrill
 *   seeker's drop-off is never reached while it is veiled, gives up after THRILL_PATIENCE, and
 *   pays the tip when the move lands; a celebrity brings PAP_CARS photographers, who catch the
 *   taxi, shoot, are never "lost" before one has taken a picture, pay the tip when shaken off, and
 *   leave the road once the ride is over.
 */
import * as THREE from 'three';
import { glyphPartGeometries, GLYPH_KINDS } from '../src/geometry/riderglyph.js';
import {
  createSpecialRiders, perShift, SPECIAL_FROM_SHIFT, SPECIAL_AFTER, KINDS, THRILL_PATIENCE, THRILL_TIP, THRILL_MOVES, THRILL_SMASHES,
  markOf, CELEB_TIP, PLAIN_MARK,
} from '../src/game/specialriders.js';
import { priceFor } from '../src/game/fares.js';
import { createPaparazzi, PAP_CARS, LOSE_TIME, SHOOT_DIST } from '../src/game/paparazzi.js';
import { kerbFor } from '../src/game/fares.js';
import { createWaves, shiftClockFor } from '../src/game/waves.js';
import { nativeLayout } from './nativelayout.mjs';
import { findRoute, planOrigin } from '../src/game/route.js';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE } from '../src/sim/traffic.js';
import { makeRng } from '../src/util/rng.js';
import { PALETTE } from '../src/palette.js';
import { play } from './autoplay.mjs';

let passed = 0;
let total = 0;
/** The celebrity at the kerb, as main.js hands them to the photographers. */
const star = (fares) => fares.state.fares.find((f) => f.special === 'celeb' && f.stage === 'waiting') ?? null;
function check(name, ok, detail = '') {
  total += 1;
  if (ok) passed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? `  (${detail})` : ''}`);
}

// --- Glyphs -----------------------------------------------------------------------------------
// Per part, as the question mark's probe check does it: a cap's normal points away from its part's
// middle in z, and every wall's lies in the screen plane.
for (const kind of GLYPH_KINDS) {
  for (const rim of [false, true]) {
    let caps = 0;
    let walls = 0;
    let wrong = 0;
    for (const geo of glyphPartGeometries(kind, rim)) {
      const pos = geo.attributes.position;
      const idx = geo.index;
      const count = idx ? idx.count : pos.count;
      geo.computeBoundingBox();
      const midZ = (geo.boundingBox.min.z + geo.boundingBox.max.z) / 2;
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      const c = new THREE.Vector3();
      const n = new THREE.Vector3();
      const e = new THREE.Vector3();
      for (let k = 0; k < count; k += 3) {
        const at = (q) => (idx ? idx.getX(k + q) : k + q);
        a.fromBufferAttribute(pos, at(0));
        b.fromBufferAttribute(pos, at(1));
        c.fromBufferAttribute(pos, at(2));
        n.copy(b).sub(a).cross(e.copy(c).sub(a));
        if (n.lengthSq() < 1e-12) continue;
        n.normalize();
        if (Math.abs(a.z - b.z) < 1e-6 && Math.abs(a.z - c.z) < 1e-6) {
          caps += 1;
          if (n.z * (a.z - midZ) <= 0.99 * Math.abs(a.z - midZ)) wrong += 1;
        } else {
          walls += 1;
          if (Math.abs(n.z) > 1e-4) wrong += 1;
        }
      }
    }
    check(`${kind} glyph${rim ? ' outline' : ''}: every face faces outwards`, caps > 0 && walls > 0 && wrong === 0,
      `${caps} cap, ${walls} wall, ${wrong} wrong`);
  }
}

// Whoever stands behind stands clear of the front bust's outline, or their face covers the line between them,
// and every bust stands on one baseline.
for (const kind of ['group2', 'group3']) {
  const box = (rim) => glyphPartGeometries(kind, rim).map((g) => { g.computeBoundingBox(); return g.boundingBox; });
  const fills = box(false);
  const front = Math.max(...fills.map((b) => b.max.z));
  const lineBack = Math.min(...box(true).filter((_, n) => n < fills.length && fills[n].max.z > front - 1e-6).map((b) => b.min.z));
  const rear = fills.filter((b) => b.max.z < front - 1e-6);
  const feet = fills.filter((_, n) => n % 2).map((b) => b.min.y);
  check(`${kind}: the busts behind clear the front one's outline, on one baseline`,
    rear.length === fills.length - 2 && rear.every((b) => b.max.z < lineBack - 0.05) && Math.max(...feet) - Math.min(...feet) < 1e-6,
    `${(lineBack - Math.max(...rear.map((b) => b.max.z))).toFixed(3)} clear`);
}

check('every special kind has a mark', KINDS.every((k) => markOf({ special: k, party: 3 })));
// One, two and three heads: a glyph each, and a hue each no other mark on the board wears.
{
  const heads = [PLAIN_MARK, markOf({ special: 'group', party: 2 }), markOf({ special: 'group', party: 3 })];
  const others = ['thrill', 'celeb'].map((k) => markOf({ special: k }).colour);
  const hues = new Set([...heads.map((m) => m.colour), ...others, PALETTE.roboGlow, PALETTE.vip]);
  check('one, two and three heads each have a glyph and a hue of their own',
    heads.every((m, n) => m.glyph === `group${n + 1}` && GLYPH_KINDS.includes(m.glyph)) && hues.size === 7,
    heads.map((m) => m.colour).join(' '));
}

// --- Policy -----------------------------------------------------------------------------------
{
  const waves = createWaves({ timed: true });
  const specials = createSpecialRiders({ rng: makeRng(7), forced: null, off: false });
  const at = (shift, gone) => {
    waves.state.wave = shift;
    waves.state.shiftLeft = shiftClockFor(shift) - gone;
  };
  at(SPECIAL_FROM_SHIFT - 1, 60);
  check('no special rider before their shift', specials.draw({ wave: waves, first: false, board: [] }) === null);
  at(SPECIAL_FROM_SHIFT, SPECIAL_AFTER - 1);
  check('none in a shift\'s opening seconds', specials.draw({ wave: waves, first: false, board: [] }) === null);
  at(SPECIAL_FROM_SHIFT, SPECIAL_AFTER + 1);
  const first = specials.draw({ wave: waves, first: false, board: [] });
  check('one turns up after them', KINDS.includes(first), String(first));
  const dealt = [first];
  for (let k = 0; k < 6; k++) { const kind = specials.draw({ wave: waves, first: false, board: [] }); if (kind) dealt.push(kind); }
  check('and only perShift a shift, one of each kind before any repeats',
    dealt.length === perShift(SPECIAL_FROM_SHIFT) && new Set(dealt).size === Math.min(KINDS.length, dealt.length),
    `perShift(${SPECIAL_FROM_SHIFT}) = ${perShift(SPECIAL_FROM_SHIFT)}: ${dealt.join(', ')}`);
  at(SPECIAL_FROM_SHIFT + 1, 30);
  check('none in the robo-taxis\' own shift', specials.draw({ wave: waves, first: false, board: [] }) === null);
  at(SPECIAL_FROM_SHIFT + 2, 30);
  check('nor in the packages\'', specials.draw({ wave: waves, first: false, board: [] }) === null);
  at(SPECIAL_FROM_SHIFT + 3, 30);
  check('never two on the board', specials.draw({ wave: waves, first: false, board: [{ special: 'group' }] }) === null);
  const second = specials.draw({ wave: waves, first: false, board: [] });
  check('never the same kind twice running', second && second !== dealt.at(-1), `${dealt.at(-1)} then ${second}`);
  check('never the tutorial fare', specials.draw({ wave: waves, first: true, board: [] }) === null);
  const untimed = createWaves({ timed: false });
  untimed.state.wave = 6;
  check('never off timed shifts', specials.draw({ wave: untimed, first: false, board: [] }) === null);
  check('never with no waves (Story, classic)', specials.draw({ wave: null, first: false, board: [] }) === null);
}

{
  const specials = createSpecialRiders({ rng: makeRng(7), forced: null, off: false });
  const asks = (chromies) => [...new Set(Array.from({ length: 60 }, () => specials.thrillMove({ chromies }).key))].sort().join(' ');
  check('a thrill seeker asks for a Big Air or a smash', asks(false) === 'launch smash', asks(false));
  check('and for a drift too once the taxi has the Chromies', asks(true) === 'drift launch smash', asks(true));
  check('the smash takes several', THRILL_MOVES.find((m) => m.key === 'smash').need === THRILL_SMASHES && THRILL_SMASHES > 1, `${THRILL_SMASHES}`);
}

// --- Rides ------------------------------------------------------------------------------------
// These are about the ride, so the shift never gets to 0:00 under one: the buzzer takes whoever is
// aboard (game/fares.js), and a ride cut off there says nothing about its rider.
const holdClock = (waves) => {
  if (waves.state.shiftLeft !== null) waves.state.shiftLeft = Math.max(30, waves.state.shiftLeft);
};
function ride(kind, seed, { land = false } = {}) {
  const waves = createWaves({ timed: true });
  const seen = { picked: [], delivered: [], gaveUp: 0, landed: 0, stops: 0, deliveredWhileVeiled: 0, quota: [], wore: new Set(), early: 0, asked: new Set() };
  let veiledSince = null;
  let landAt = null;
  play(900 + seed, 3000 + seed, {
    fares: 12, robbery: false, pick: 'nearest',
    fareOptions: { race: () => true, waves: () => waves, forceSpecial: kind },
    onEvents(events, fares, elapsed) {
      holdClock(waves);
      for (const f of fares.state.fares) {
        if (f.stage === 'waiting') seen.wore.add(`${f.special ?? 'plain'}${f.special === 'group' ? f.party : ''}:${f.slot.marker.glyphMesh()?.name.slice(6) ?? 'pie'}`);
      }
      for (const { type, fare } of events) {
        if (type === 'pickup' && fare.special) {
          seen.picked.push(fare);
          if (fare.veiled) veiledSince = elapsed;
          if (land) landAt = elapsed + 5;
        }
        if (type === 'delivered') seen.stops += 1;
        if (type === 'delivered' && fare.special) {
          if (fare.veiled) seen.deliveredWhileVeiled += 1;
          seen.delivered.push({ fare, before: seen.quota.at(-1) ?? null, after: waves.state.cleared });
        }
        if (type === 'thrill-gave-up') { seen.gaveUp += 1; seen.patience = elapsed - veiledSince; }
        if (type === 'thrill-landed') seen.landed += 1;
      }
      if (events.length) seen.quota.push(waves.state.cleared);
      if (landAt !== null && elapsed >= landAt) {
        landAt = null;
        const fare = fares.carrying();
        const move = fare?.thrill;
        // One short of what they asked for is not it.
        for (let k = 1; k < (move?.need ?? 1); k++) fares.moveLanded(move.accepts[0]);
        if (move && !fare.veiled) seen.early += 1;
        if (move) seen.asked.add(move.key);
        fares.moveLanded(move?.accepts[0] ?? 'none');
      }
    },
  });
  return seen;
}

{
  let counted = 0;
  let paid = 0;
  let groups = 0;
  let stops = 0;
  let quota = 0;
  const wore = new Set();
  for (let k = 0; k < 3; k++) {
    const seen = ride('group', k);
    stops += seen.stops - 1;   // the tutorial fare starts the clock and counts for nothing
    quota += seen.quota.at(-1);
    seen.wore.forEach((w) => wore.add(w));
    for (const { fare } of seen.delivered) {
      groups += 1;
      if (fare.party >= 2 && fare.party <= 3) counted += 1;
      if (fare.basePay === Math.round(priceFor(fare.pickup, fare.dropoff) * { 2: 1.5, 3: 3 }[fare.party])) paid += 1;
    }
  }
  check('group fares get picked up and dropped off', groups > 0, `${groups} groups`);
  check('a rider alone wears one head, a group one each',
    wore.has('plain:group1') && [...wore].every((w) => ['plain:group1', 'group2:group2', 'group3:group3'].includes(w)),
    [...wore].join(' '));
  check('every group is 2 or 3 riders', counted === groups, `${counted}/${groups}`);
  check('a group counts as one drop-off toward the quota', quota === stops && groups > 1, `${quota} counted over ${stops} stops, ${groups} of them groups`);
  check('a pair pays 1.5x and a group of three 3x', paid === groups, `${paid}/${groups}`);
}
{
  let picked = 0;
  let early = 0;
  let gaveUp = 0;
  let patience = [];
  for (let k = 0; k < 3; k++) {
    const seen = ride('thrill', k);
    picked += seen.picked.length;
    early += seen.deliveredWhileVeiled;
    gaveUp += seen.gaveUp;
    if (seen.patience) patience.push(seen.patience);
  }
  check('thrill seekers get picked up', picked > 0, `${picked}`);
  check('a thrill seeker\'s drop-off is never reached while veiled', early === 0, `${early}`);
  check('an unlanded thrill seeker gives up after their patience', gaveUp > 0
    && patience.every((p) => Math.abs(p - THRILL_PATIENCE) < 0.5), patience.map((p) => p.toFixed(1)).join(' '));
}
{
  let landed = 0;
  let tipped = 0;
  let short = 0;
  const asked = new Set();
  for (let k = 0; k < 3; k++) {
    const seen = ride('thrill', k, { land: true });
    landed += seen.landed;
    short += seen.early;
    seen.asked.forEach((key) => asked.add(key));
    for (const { fare } of seen.delivered) {
      if (fare.tip && Math.abs(fare.tip - Math.round((fare.basePay - fare.tip) * THRILL_TIP)) <= 1) tipped += 1;
    }
  }
  check('and not before they have all they asked for', short === 0, `${short}`);
  check('nobody asks for a drift without the Chromies', asked.size > 0 && !asked.has('drift'), [...asked].join(' '));
  check('landing the move names the drop-off', landed > 0, `${landed}`);
  check('and the drop-off pays the tip', tipped > 0 && tipped <= landed, `${tipped}/${landed}`);
}

{
  // The celebrity: the perfect player never boosts, so the photographers should catch it. "On
  // screen" stands in as 40 units of the taxi, about a phone's frame at play zoom.
  const LONG_RIDE = 15;
  let long = 0;
  let picked = 0;
  let came = 0;
  let mobbed = 0;
  let caught = 0;
  let shot = 0;
  let early = 0;
  let gone = 0;
  let ended = 0;
  for (let k = 0; k < 5; k++) {
    let pap = null;
    let ride = null;
    let doneAt = null;
    const waves = createWaves({ timed: true });
    const stats = { most: 0, caught: false, shots: 0, early: false, gone: false };
    play(950 + k, 3100 + k, {
      fares: 6, robbery: false, pick: 'nearest',
      fareOptions: { race: () => true, waves: () => waves, forceSpecial: 'celeb' },
      onEvents(events, fares, elapsed, { traffic, dt }) {
        holdClock(waves);
        pap ??= createPaparazzi({
          scene: new THREE.Scene(), traffic, rng: makeRng(61 + k),
          seen: (x, z) => Math.hypot(x - traffic.taxi.x, z - traffic.taxi.z) < 40,
        });
        for (const { type, fare } of events) {
          if (type === 'pickup' && fare.special === 'celeb' && !ride) { ride = fare; picked += 1; stats.from = elapsed; stats.mob = pap.cars().length; }
          if (type === 'delivered' && fare === ride) doneAt = elapsed;
        }
        pap.update(dt, fares.carrying(), star(fares), star(fares) && kerbFor(star(fares)));
        if (ride && doneAt === null) {
          stats.near = Math.min(stats.near ?? Infinity, ...pap.cars().map((c) => Math.hypot(c.x - traffic.taxi.x, c.z - traffic.taxi.z)));
          stats.most = Math.max(stats.most, pap.cars().length);
          stats.caught ||= pap.state.shots > 0 || pap.cars().some((c) => Math.hypot(c.x - traffic.taxi.x, c.z - traffic.taxi.z) < 20);
          stats.shots = pap.state.shots;
          if (pap.state.lost && !pap.state.shots) stats.early = true;
        }
        if (doneAt !== null && !stats.gone && pap.cars().length === 0) { stats.gone = true; stats.goneIn = elapsed - doneAt; }
      },
    });
    console.log(`     celebrity ${k}: ${((doneAt ?? 0) - (stats.from ?? 0)).toFixed(1)}s aboard, closest ${stats.near?.toFixed(1)}, ${stats.shots} shots`);
    if (stats.most === PAP_CARS) came += 1;
    if (stats.mob > 0) mobbed += 1;
    // A short ride can be over before they arrive; one of LONG_RIDE or more cannot.
    if ((doneAt ?? Infinity) - stats.from >= LONG_RIDE) {
      long += 1;
      if (stats.caught) caught += 1;
      if (stats.shots > 0) shot += 1;
    }
    if (stats.early) early += 1;
    if (doneAt !== null) ended += 1;
    if (stats.gone) gone += 1;
  }
  check('celebrities get picked up', picked === 5, `${picked}/5`);
  check(`and ${PAP_CARS} photographers come after them`, came === picked, `${came}/${picked}`);
  check('some of them round the star before the pickup', mobbed === picked, `${mobbed}/${picked}`);
  check(`they catch a taxi that never boosts, on a ride of ${LONG_RIDE}s or more`, long > 0 && caught === long, `${caught}/${long}`);
  check('and take pictures', long > 0 && shot === long, `${shot}/${long}`);
  check(`never lost before one has taken a picture`, early === 0, `${early}`);
  check('they leave the road after the drop-off', gone === ended && ended > 0, `${gone}/${ended}`);
}
{
  // Shaking them off pays, once: wreck every car once they are on the taxi's tail.
  // The first of a few runs whose celebrity rides long enough for them all to catch up, and for the
  // LOSE_TIME after: which one does moves with the map.
  let tip = 0;
  let calls = 0;
  let value = 0;
  for (let k = 0; k < 6 && !calls; k++) {
    let pap = null;
    let wrecked = false;
    const close = new Set();
    const waves = createWaves({ timed: true });
    play(951 + k, 3101 + k, {
      fares: 6, robbery: false, pick: 'nearest',
      fareOptions: { race: () => true, waves: () => waves, forceSpecial: 'celeb' },
      onEvents(events, fares, elapsed, { traffic, dt }) {
        holdClock(waves);
        pap ??= createPaparazzi({
          scene: new THREE.Scene(), traffic, rng: makeRng(62),
          seen: (x, z) => Math.hypot(x - traffic.taxi.x, z - traffic.taxi.z) < 40,
          onLost: () => { calls += 1; value = fares.carrying()?.value ?? 0; tip = fares.tipAboard(CELEB_TIP); },
        });
        pap.update(dt, fares.carrying(), star(fares), star(fares) && kerbFor(star(fares)));
        for (const c of pap.cars()) if (Math.hypot(c.x - traffic.taxi.x, c.z - traffic.taxi.z) < 20) close.add(c);
        if (!wrecked && pap.cars().length === PAP_CARS && pap.cars().every((c) => close.has(c))) {
          for (const car of pap.cars()) car.crashed = true;
          console.log(`     wrecked every photographer at ${elapsed.toFixed(1)}s`);
          wrecked = elapsed;
        }
      },
    });
  }
  check('wrecking the photographers loses them, and the celebrity tips', calls === 1 && tip > 0
    && tip === Math.round(value * CELEB_TIP), `${calls} call, $${tip} on $${value}, ${LOSE_TIME}s after the wreck`);
}
{
  // A parked taxi: photographed wherever it stops, and no tip for sitting still. Six of the 32 rides
  // behind SHOOT_DIST and FLEE_DIST: the first three were never photographed at 16 units, the rest
  // tipped without moving. Last in this file, because it installs its own city.
  nativeLayout(296);
  let flashed = 0;
  let tipped = 0;
  const wheels = [];
  const out = [];
  const rides = [8, 15, 24, 26, 28, 30];
  for (const n of rides) {
    const traffic = createTraffic(makeRng(100 + n), new THREE.Scene(), 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
    const { taxi } = traffic;
    const pick = makeRng(n + 5);
    const scene = new THREE.Scene();
    const pap = createPaparazzi({
      scene, traffic, rng: makeRng(n + 61),
      seen: (x, z, m) => Math.abs(x - taxi.x) < SHOOT_DIST + m && Math.abs(z - taxi.z) < SHOOT_DIST + m,
      onLost: () => { tipped += 1; },
    });
    const fare = { special: 'celeb' };
    for (let step = 0; step < 60 * 90; step++) {
      const parked = step >= 60 * 8;
      if (!parked && !taxi.route.length) {
        const route = findRoute(planOrigin(taxi), { i: pick.int(0, 5), j: pick.int(0, 6) });
        if (route?.length) { taxi.route = route; taxi.routeConsumed = false; }
      }
      const { s } = taxi;
      if (parked) taxi.v = 0;
      traffic.update(1 / 60);
      if (parked) { taxi.s = s; taxi.v = 0; pap.update(1 / 60, fare); }
    }
    if (pap.state.shots > 0) flashed += 1;
    for (let k = 0; k < PAP_CARS; k++) {
      const car = scene.getObjectByName(`paparazzi-${k}`);
      if (!car.visible) continue;
      wheels.push(car.children.filter((o) => o.name.startsWith('paparazzi-wheel')).length);
      const { position, rotation, scale } = scene.getObjectByName(`paparazzi-shooter-${k}`);
      // Tipped outward, at the flank of whichever side they are on.
      if (scale.x > 0.99) out.push(Math.abs(position.z) > 0.7 && rotation.x * position.z > 0);
    }
  }
  // One may get away with it. Ride 26 stops in the middle of a turn, the cars lap it, and on the 23.3
  // pitch none of the laps comes nearer than 25.3 in 90 seconds.
  check(`a parked taxi is photographed (within ${SHOOT_DIST} units)`, flashed >= rides.length - 1, `${flashed}/${rides.length}`);
  check('their cars have front wheels (the body carries the rear pair only)', wheels.length > 0 && wheels.every((w) => w === 2), `${wheels}`);
  check('and the photographer leans out of a side window', out.length > 0 && out.every(Boolean), `${out.length}`);
  check('and never tips without driving off', tipped === 0, `${tipped}`);
}

console.log(`\n${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
