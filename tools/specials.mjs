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
 *   pays the tip when the move lands.
 */
import * as THREE from 'three';
import { glyphPartGeometries, GLYPH_KINDS } from '../src/geometry/riderglyph.js';
import {
  createSpecialRiders, perShift, SPECIAL_FROM_SHIFT, SPECIAL_AFTER, KINDS, THRILL_PATIENCE, THRILL_TIP,
  markOf,
} from '../src/game/specialriders.js';
import { createWaves, shiftClockFor } from '../src/game/waves.js';
import { makeRng } from '../src/util/rng.js';
import { play } from './autoplay.mjs';

let passed = 0;
let total = 0;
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

check('every special kind has a mark', KINDS.every((k) => markOf({ special: k, party: 3 })));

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
  check('and only perShift a shift', specials.draw({ wave: waves, first: false, board: [] }) === null,
    `perShift(${SPECIAL_FROM_SHIFT}) = ${perShift(SPECIAL_FROM_SHIFT)}`);
  at(SPECIAL_FROM_SHIFT + 1, 30);
  check('never two on the board', specials.draw({ wave: waves, first: false, board: [{ special: 'group' }] }) === null);
  const second = specials.draw({ wave: waves, first: false, board: [] });
  check('never the same kind twice running', second && second !== first, `${first} then ${second}`);
  check('never the tutorial fare', specials.draw({ wave: waves, first: true, board: [] }) === null);
  const untimed = createWaves({ timed: false });
  untimed.state.wave = 6;
  check('never off timed shifts', specials.draw({ wave: untimed, first: false, board: [] }) === null);
  check('never with no waves (Story, classic)', specials.draw({ wave: null, first: false, board: [] }) === null);
}

// --- Rides ------------------------------------------------------------------------------------
function ride(kind, seed, { land = false } = {}) {
  const waves = createWaves({ timed: true });
  const seen = { picked: [], delivered: [], gaveUp: 0, landed: 0, deliveredWhileVeiled: 0, quota: [] };
  let veiledSince = null;
  let landAt = null;
  play(900 + seed, 3000 + seed, {
    fares: 12, robbery: false, pick: 'nearest',
    fareOptions: { race: () => true, waves: () => waves, forceSpecial: kind },
    onEvents(events, fares, elapsed) {
      for (const { type, fare } of events) {
        if (type === 'pickup' && fare.special) {
          seen.picked.push(fare);
          if (fare.veiled) veiledSince = elapsed;
          if (land) landAt = elapsed + 5;
        }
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
        fares.moveLanded(fares.carrying()?.thrill?.accepts[0] ?? 'none');
      }
    },
  });
  return seen;
}

{
  let counted = 0;
  let paid = 0;
  let groups = 0;
  for (let k = 0; k < 3; k++) {
    const seen = ride('group', k);
    for (const { fare } of seen.delivered) {
      groups += 1;
      if (fare.party >= 2 && fare.party <= 3) counted += 1;
      if (fare.basePay % fare.party === 0) paid += 1;
    }
  }
  check('group fares get picked up and dropped off', groups > 0, `${groups} groups`);
  check('every group is 2 or 3 riders', counted === groups, `${counted}/${groups}`);
  check('a group pays per seat', paid === groups, `${paid}/${groups}`);
}
{
  // The quota side, without the drive: a group of three's drop-off is three toward the shift.
  const waves = createWaves({ timed: true });
  waves.delivered({ margin: 1, elapsed: 0 });   // the tutorial fare starts the clock
  waves.delivered({ margin: 1, elapsed: 1, count: 3 });
  check('a group of three counts three toward the quota', waves.state.cleared === 3, `${waves.state.cleared}`);
  waves.state.cleared = 0;
  check('a group aboard on the buzzer can make the last ride',
    waves.buzzer({ aboard: true, count: waves.quota(), elapsed: 2 }) === 'last-ride');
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
  for (let k = 0; k < 3; k++) {
    const seen = ride('thrill', k, { land: true });
    landed += seen.landed;
    for (const { fare } of seen.delivered) {
      if (fare.tip && Math.abs(fare.tip - Math.round((fare.basePay - fare.tip) * THRILL_TIP)) <= 1) tipped += 1;
    }
  }
  check('landing the move names the drop-off', landed > 0, `${landed}`);
  check('and the drop-off pays the tip', tipped > 0 && tipped <= landed, `${tipped}/${landed}`);
}

console.log(`\n${passed}/${total} checks passed`);
if (passed !== total) process.exit(1);
