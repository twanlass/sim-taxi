import { poseSpill, spillSeconds } from './spillrun.js';
import * as THREE from 'three';
import { PALETTE } from '../palette.js';
import { createPerson } from '../geometry/person.js';
import { shiftClockFor } from './waves.js';
import { firstShift, planned } from './shiftplan.js';

/**
 * Special riders: a rider who asks for a different way of driving, marked by a glyph over their
 * head in place of the pie (geometry/riderglyph.js).
 *
 * Tyler, 2026-12-24, on the wave game map: rider pick order "has proven to be a hard thing to nail
 * and probably just isn't fun. Instead, we're leaning into the chaotic driving experience + special
 * riders that maybe require different drive styles". The first ones, and the order they are built:
 *
 *   group   2 or 3 friends on one kerb, all going to the same place — "we'll have 2-3 people on
 *           the curb waiting". One stop counts 2 or 3 toward the shift's quota, and each pays.
 *   thrill  a thrill seeker. They get in shouting a move and won't say where they are going until
 *           you land it — "you have to complete said combo before their dropoff location appears".
 *           Then the drop-off appears and they tip big. A detour that costs shift clock.
 *   celeb   a celebrity, with photographers on their tail — "black cars chasing you and snapping
 *           pics (camera flashes)". Two black cars come after the taxi (game/paparazzi.js); shake
 *           them off and the celebrity tips CELEB_TIP.
 *
 * **Arcade's timed shifts only** (game/waves.js `timed`). Every special rider here is a change to
 * how a trip is driven, and timed shifts are the mode where a trip has no clock of its own to
 * fight with that — a thrill seeker's detour costs the *shift's* clock, which is the gamble.
 * Story, `?timedshift=classic` and `?arcade=classic` never see one (nor any headless tool that does
 * not play timed shifts).
 *
 * **When:** from shift SPECIAL_FROM_SHIFT, the first rider to spawn once SPECIAL_AFTER seconds of
 * the shift have gone is special, up to `perShift` of them a shift and never two on the board at
 * once (wave game map: "one per shift, then more"; "add one new thing per shift, never two").
 * How many is the shift plan's (shiftplan.js): shift 3 is about nothing else, 4 and 5 have none, and they are
 * back from 6. Which kind is a draw over KINDS that never repeats the last one, and goes through all
 * three before a shift sees one again, off this module's own stream so
 * handing them out does not reshuffle where riders spawn.
 *
 * `?special=group|thrill|celeb` forces that kind from shift 1 (after the tutorial fare), one at a time,
 * for testing; `?special=off` (or `?specialriders=classic`) turns them off.
 *
 * Pure bookkeeping plus the group's extra figures; game/fares.js asks it at spawn, pickup and
 * drop-off, and main.js tells it about landed moves.
 */

/** The kinds that can turn up, in the order they were built. */
export const KINDS = Object.freeze(['group', 'thrill', 'celeb']);

/** First shift with special riders. */
export const SPECIAL_FROM_SHIFT = firstShift('vips');
/** Seconds into a shift before its special rider may turn up — never on the shift's first kerb. */
export const SPECIAL_AFTER = 15;
/** Special riders per shift, at most: the next only turns up once the last is off the board. */
export const perShift = (shift) => planned('vips', shift);

/** The mark over each kind: which glyph and which fixed hue (palette.js `special*`). */
export function markOf(fare) {
  if (!fare?.special) return null;
  if (fare.special === 'group') {
    // `plain`: a Prism can be after them (game/robotaxi.js), and then they wear its cyan.
    return { glyph: `group${fare.party}`, colour: fare.party > 2 ? PALETTE.specialGroup3 : PALETTE.specialGroup2, plain: true };
  }
  if (fare.special === 'thrill') return { glyph: 'thrill', colour: PALETTE.specialThrill };
  if (fare.special === 'celeb') return { glyph: 'celeb', colour: PALETTE.specialCeleb };
  return null;
}

/**
 * An ordinary rider's mark in a timed shift: one head, the first step of the count the groups carry
 * on with. The pie is a clock, and nobody has one there (game/waves.js `clocksHeld`), so it stood
 * full for the whole run (Tyler, 2026-12-26: "do rider urgency matter at all now that the game is
 * shift based?"). Its hue is the fresh clock's green, which is what the route band and the drop-off
 * ring already wear for a fare whose clock never drains. `plain` leaves it open to a robo-taxi's
 * claim, which no special rider can be under. `?riderpin=classic` keeps the pie.
 */
export const PLAIN_MARK = Object.freeze({ glyph: 'group1', colour: PALETTE.urgency.at(-1), plain: true });

// --- Group fare -------------------------------------------------------------------------------

/** How many riders a group is: 2 or 3, even odds. */
export const PARTY_SIZES = Object.freeze([2, 3]);
/**
 * How far the leader's friends stand from them along the kerb, in world units. The figure is about
 * 1.1 across at the shoulders; both kerbs run diagonally across this camera's view, so 1.4 read as
 * one huddle on screen and 1.8 as two or three people. It stays on the
 * pavement: each friend steps along one of the two kerbs the corner sits between (`show` below),
 * never diagonally into the block.
 */
export const PARTY_SPACING = 1.8;
/**
 * What a group's stop pays, as a multiple of the trip's ordinary price (Tyler, 2027-01-01: "1.5x for 2 and
 * 3x for 3. No number above the rider icon", of a first try at 3x and 5x with the number over their heads).
 * Each rider counts one toward the quota whatever they pay. `?grouppay=classic` is a fare per seat, 2x and
 * 3x, paid in one lump sum.
 */
export const GROUP_PAY_CLASSIC = ((typeof location !== 'undefined' ? new URLSearchParams(location.search).get('grouppay') : null)
  ?? globalThis.process?.env?.GROUPPAY) === 'classic';
const PARTY_MULT = Object.freeze({ 2: 1.5, 3: 3 });
export const partyMult = (party) => (GROUP_PAY_CLASSIC ? party : PARTY_MULT[party] ?? party);
export const partyPay = (value, party) => Math.round(value * partyMult(party));

// --- Thrill seeker ------------------------------------------------------------------------------

/** How many things a thrill seeker wants smashed. One is an accident: there is a post box on most blocks. */
export const THRILL_SMASHES = 3;
/**
 * The moves a thrill seeker asks for, by the key main.js lands them under, what they shout, and how
 * many it takes (`need`). Three and no more (Tyler, 2027-01-01: "Keep it simple, just those 3"):
 *
 *   launch  a Big Air off a ramp truck or an arched bridge (a Mega Air off the drawbridge counts too).
 *   smash   anything that breaks: a post box, a hot dog cart, a fence (main.js `smashed`).
 *   drift   only while the taxi wears the Chromies (`chromies`), which are what a drift pays on.
 */
export const THRILL_MOVES = Object.freeze([
  { key: 'drift', ask: 'Drift for me!', accepts: ['drift'], need: 1, chromies: true },
  { key: 'launch', ask: 'Show me a Big Air!', accepts: ['launch', 'megaair'], need: 1 },
  { key: 'smash', ask: `Smash ${THRILL_SMASHES} things!`, accepts: ['smash'], need: THRILL_SMASHES },
]);
/** The tip for landing it, as a multiple of the trip's price. */
export const THRILL_TIP = 2;
/**
 * Seconds aboard before a thrill seeker gives up and just names the drop-off (no tip). Without it a
 * ride with no bridge in reach and no room to drift would hold the seat for the rest of the shift.
 * About a third of SHIFT_CLOCK: long enough to go and find the move, short enough that a missed one
 * still leaves the shift playable.
 */
export const THRILL_PATIENCE = 40;

// --- Celebrity ----------------------------------------------------------------------------------

/** The celebrity's tip for shaking the photographers off, as a share of the fare (game/paparazzi.js). */
export const CELEB_TIP = 1.5;

const params = new URLSearchParams(typeof location !== 'undefined' ? location.search : '');
const PARAM = params.get('special') ?? globalThis.process?.env?.SPECIAL ?? null;
/** `?special=off` or `?specialriders=classic`: no special riders. */
export const SPECIALS_OFF = PARAM === 'off' || params.get('specialriders') === 'classic';
/** `?riderpin=classic`: an ordinary rider in a timed shift wears the pie. */
export const PLAIN_HEADS = (params.get('riderpin') ?? globalThis.process?.env?.RIDERPIN) !== 'classic';
/** `?special=<kind>`: every eligible spawn from shift 1 on is that kind, one at a time. */
export const FORCED = KINDS.includes(PARAM) ? PARAM : null;

/**
 * The spawn policy. `rng` is its own stream (main.js hands one off the run seed).
 */
export function createSpecialRiders({ rng, forced = FORCED, off = SPECIALS_OFF } = {}) {
  const state = { shift: 0, given: 0, last: null, dealt: [] };
  return {
    state,
    /**
     * The kind this spawn should be, or null. `wave` is game/waves.js's live object (timed only),
     * `first` the run's tutorial fare, `board` the fare list (a special already on it, waiting or
     * aboard, holds the next one back).
     */
    draw({ wave, first, board }) {
      if (off || first || !wave?.timed || wave.state.shiftLeft === null) return null;
      if (board.some((f) => f.special)) return null;
      const shift = wave.state.wave;
      if (shift !== state.shift) { state.shift = shift; state.given = 0; state.dealt = []; }
      if (!forced) {
        if (state.given >= perShift(shift)) return null;
        // The clock counts down from the shift's length; this is how much of it has gone.
        const gone = shiftClockFor(shift) - wave.state.shiftLeft;
        if (gone < SPECIAL_AFTER) return null;
      }
      const other = KINDS.filter((k) => k !== state.last);
      const fresh = other.filter((k) => !state.dealt.includes(k));
      const kind = forced ?? rng.pick(fresh.length ? fresh : other);
      state.dealt.push(kind);
      state.given += 1;
      state.last = kind;
      return kind;
    },
    /** A party size and a thrill move, drawn at spawn off the same stream. */
    partySize: () => rng.pick(PARTY_SIZES),
    thrillMove: ({ chromies = false } = {}) => rng.pick(THRILL_MOVES.filter((m) => chromies || !m.chromies)),
    reset() { Object.assign(state, { shift: 0, given: 0, last: null, dealt: [] }); },
  };
}

// --- The group's extra figures ------------------------------------------------------------------

/**
 * The leader's friends, for one fare slot: up to two more figures hung off the pin's `postGroup`
 * beside the leader, so they show, hide, pop and move with the pin for free. Built the first time
 * a slot holds a group, and kept (the slot is pooled).
 *
 * Every pose is the leader's with the friend's own offset taken out: `board` and `exit` are
 * animations from a figure's own origin to a point given as an offset, so a friend standing
 * `PARTY_SPACING` along the kerb runs to the same door from where *they* stand.
 */
const SPILL_GAP = 0.16;
export function createParty(postGroup) {
  const friends = [];
  let count = 0;
  const ensure = (n) => {
    while (friends.length < n) {
      const holder = new THREE.Group();
      holder.name = 'partyFriend';
      const figure = createPerson();
      holder.add(figure.group);
      holder.visible = false;
      postGroup.add(holder);
      friends.push({ holder, figure, dx: 0, dz: 0 });
    }
  };
  return {
    /** How many friends are standing with the leader (0 when the fare is not a group). */
    count: () => count,
    /** Who each of them is (geometry/people.js). */
    looks: () => friends.slice(0, count).map((f) => f.figure.lookNow?.()),
    /**
     * Show `n` friends at a kerb corner. `sx`, `sz` are the signs of the corner's offset from its
     * junction: the corner is a block's corner, and its two kerbs run off it along +sx (beside the
     * street that runs in x) and +sz (beside the one that runs in z), away from the crossing. The
     * first friend steps along one kerb, the second along the other.
     * `look()` says who each of them is.
     */
    show(n, sx, sz, look = null) {
      ensure(n);
      count = n;
      friends.forEach((f, k) => {
        const on = k < n;
        f.holder.visible = on;
        if (!on) return;
        f.dx = k === 0 ? sx * PARTY_SPACING : 0;
        f.dz = k === 0 ? 0 : sz * PARTY_SPACING;
        f.holder.position.set(f.dx, 0, f.dz);
        if (look) f.figure.setLook?.(look());
        f.figure.rest?.();
        f.figure.setLuggage?.(null);
      });
    },
    hide() {
      count = 0;
      for (const f of friends) { f.holder.visible = false; f.figure.rest?.(); }
    },
    wave(elapsed) {
      friends.forEach((f, k) => { if (k < count) f.figure.wave(elapsed + 0.37 * (k + 1)); });
    },
    highlight(glow) {
      friends.forEach((f, k) => { if (k < count) f.figure.highlight(glow); });
    },
    /** `board(t, runX, runZ, inX, inZ)` with each friend's offset taken out of both points. */
    board(t, rx, rz, ix, iz) {
      friends.forEach((f, k) => {
        if (k < count) f.figure.board(t, rx - f.dx, rz - f.dz, ix - f.dx, iz - f.dz);
      });
    },
    /** `exit(t, dx, dz)`: the run from the taxi, offset to each friend's own spot. */
    exit(t, dx, dz) {
      friends.forEach((f, k) => { if (k < count) f.figure.exit(t, dx - f.dx, dz - f.dz); });
    },
    /** Knocked out of a robo-taxi with the leader (game/spillrun.js), one popping out after the next. */
    spill(t, dx, dz) {
      friends.forEach((f, k) => {
        if (k >= count) return;
        const at = t - SPILL_GAP * (k + 1);
        f.holder.visible = at > 0;
        if (at > 0) poseSpill(f.figure, at, dx - f.dx, dz - f.dz);
      });
    },
    /** Seconds until the last of them is on the kerb. */
    spillSeconds: (dx, dz) => friends.slice(0, count)
      .reduce((most, f, k) => Math.max(most, SPILL_GAP * (k + 1) + spillSeconds(dx - f.dx, dz - f.dz)), 0),
    rest() { for (const f of friends) f.figure.rest?.(); },
  };
}
