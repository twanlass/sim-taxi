/**
 * The cash stack: a little pile of notes beside the cash total that grows as fares come in and
 * shrinks when the player spends, and that sways like it is riding on the dash once it is tall
 * (Tyler, 2026-12-24: "a little stack of cash next to the cash counter UI that increases in height
 * as you collect fares; once it gets big give it some lean and tilt wobble maybe synced w/ the car
 * as it corners"). `?cashstack=classic` leaves the counter bare.
 *
 * ## What it reads
 *
 * The **counter's** number, not the run's: main.js hands it `shownMoney` from `rollMoneyTo`, so
 * notes land one at a time as the digits roll up, and come off the top as a charge (the burger, a
 * repair, the garage shop) rolls them down. The two can never disagree about which way the money
 * went, and nothing here has to know what a fare, a charge or a shop is.
 *
 * ## How tall
 *
 * `notesFor`: about √money, so every early fare visibly adds a note and a long run cannot climb off
 * the top of the screen. $9 is 3 notes, $100 is 9, $400 is 18, $1,000 is 29; the cap is `MAX_NOTES`.
 * Every full ten notes is a **bundle** and wears a paper band across its front, which is what makes
 * a green stripe read as money rather than as a stack of green.
 *
 * ## The sway
 *
 * Two damped springs driven by the taxi's *lateral* acceleration in its own frame (`speed × yaw
 * rate`): `tilt` rotates the whole stack about its base, and `bend` pushes each note sideways by
 * the square of its height up the pile, so the top swings more than the bottom and lags behind it —
 * the bend spring is the softer of the two. Turning left throws the stack right, the way a pile on
 * a dashboard would go. A crash (a sharp loss of speed) adds a kick on top; braking does not. All
 * of it is scaled by `bigness`, which is 0 for a short stack and 1 by
 * `BIG_FROM + BIG_SPAN` notes: a few notes sit still, a tall pile is a liability.
 *
 * DOM, not WebGL: it is HUD, it rides #hud's slide in and out for free, and ~40 transforms a frame
 * cost nothing next to a second render. A pile too short to sway writes nothing between payouts.
 *
 * Two clocks, on purpose. Notes landing and leaving run on their own rAF, like the counter's roll
 * they belong to, so money spent while the world is held still (a shop, a bubble) comes off the
 * pile there and then. The sway runs on the sim's dt, so it slows and stops with the car.
 */

import { PALETTE } from '../palette.js';

export const cashStackOn = () => typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('cashstack') !== 'classic';

/** Notes in a full stack. At `NOTE_H` that is 58px of notes plus the 9px top face. */
export const MAX_NOTES = 36;
/** One note's edge on screen, in CSS px. */
const NOTE_H = 1.6;
/** Notes per paper-banded bundle. */
const BUNDLE = 10;
/** Where the sway starts, and how many notes more until it is at full strength. */
const BIG_FROM = 10;
const BIG_SPAN = 16;

/** How many notes `money` buys: ~√money, at least one for any money at all. */
export function notesFor(money) {
  if (!(money > 0)) return 0;
  return Math.min(MAX_NOTES, Math.max(1, Math.round(0.92 * Math.sqrt(money))));
}

// Lateral acceleration that counts as a full corner. Measured in Joystick mode over eight 90°
// turns: 25 u/s² for a gentle one, 57-59 for a hard one at the gas. Above this the springs saturate.
const FULL_LAT = 45;
// The springs: angular frequency (rad/s) and damping ratio. The bend is softer and wobblier, so it
// lags the tilt and overshoots it, which is the wobble.
const TILT_W = 10, TILT_Z = 0.32;
const BEND_W = 6.5, BEND_Z = 0.16;
// At full strength: degrees of tilt and pixels of bend at the top note.
const MAX_TILT = 7;
const MAX_BEND = 9;
// A loss of speed faster than this (u/s²) is a hit, and kicks the stack: braking measured 27, driving
// into something 700 and up.
const KICK_DECEL = 60;
// A new note drops this far onto the pile, over this long.
const DROP_PX = 14;
const DROP_T = 0.22;
// A spent note lifts off and fades over this long.
const LEAVE_T = 0.3;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Angle a − b wrapped into (−π, π]. */
const angleDiff = (a, b) => {
  let d = a - b;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d <= -Math.PI) d += 2 * Math.PI;
  return d;
};

/** 0 for a pile too short to sway, 1 for one that swings all the way. */
const bigness = (n) => smooth(BIG_FROM, BIG_FROM + BIG_SPAN, n);

/** The two springs, on their own so `tools/probe.mjs` can drive them without a page. +1 is right. */
export function createSway() {
  let lastYaw = null;
  let lastV = 0;
  let tiltV = 0;
  let bendV = 0;
  let kickSide = 1;
  const sway = {
    tilt: 0,
    bend: 0,
    t: 0,
    /** Shoves the pile, one way and then the other. Not Math.random: that stream is shared. */
    kick(size) {
      kickSide = -kickSide;
      bendV += kickSide * size;
    },
    reset() {
      sway.tilt = sway.bend = tiltV = bendV = 0;
      lastYaw = null;
    },
    /** `strength` is how much of the full swing this pile takes, 0..1. */
    step(dt, taxi, strength) {
      if (!(dt > 0)) return;
      sway.t += dt;
      const v = Math.abs(taxi.v ?? 0);
      let lat = 0;
      if (lastYaw !== null) {
        lat = (v * angleDiff(taxi.yaw, lastYaw)) / dt;
        const decel = (lastV - v) / dt;
        if (decel > KICK_DECEL) sway.kick(Math.min(3, decel / KICK_DECEL) * 2.5 * strength);
      }
      lastYaw = taxi.yaw;
      lastV = v;
      // Yaw rising is a left turn, which throws the pile right.
      const target = strength * Math.max(-1, Math.min(1, lat / FULL_LAT));
      const steps = Math.ceil(dt * 120);
      const h = dt / steps;
      for (let k = 0; k < steps; k += 1) {
        tiltV += (TILT_W * TILT_W * (target - sway.tilt) - 2 * TILT_Z * TILT_W * tiltV) * h;
        sway.tilt += tiltV * h;
        bendV += (BEND_W * BEND_W * (target - sway.bend) - 2 * BEND_Z * BEND_W * bendV) * h;
        sway.bend += bendV * h;
      }
    },
  };
  return sway;
}

/**
 * @param {HTMLElement} host  the `.money` wrapper; the stack hangs off its right edge.
 * @param {{ reducedMotion?: boolean }} [opts]
 */
export function createCashStack(host, { reducedMotion = false } = {}) {
  const root = document.createElement('div');
  root.className = 'cash-stack';
  root.setAttribute('aria-hidden', 'true');
  root.style.setProperty('--note', PALETTE.cashNote);
  root.style.setProperty('--note-pale', PALETTE.cashPale);
  root.style.setProperty('--note-back', PALETTE.cashBack);
  const pile = document.createElement('div');
  pile.className = 'cash-pile';
  root.append(pile);

  // Fixed per note so the pile's mess does not shimmer: a little sideways slop and a shade.
  const notes = [];
  for (let i = 0; i < MAX_NOTES; i += 1) {
    const el = document.createElement('div');
    el.className = 'cash-note';
    el.style.bottom = `${i * NOTE_H}px`;
    const slop = Math.sin(i * 12.9898) * 43758.5453;
    notes.push({ el, jitter: ((slop - Math.floor(slop)) - 0.5) * 2.2, shown: false, drop: 0, leave: 0 });
    pile.append(el);
  }
  const top = document.createElement('div');
  top.className = 'cash-top';
  pile.append(top);
  host.append(root);

  const state = { count: 0 };
  const sway = createSway();
  let raf = 0;
  let notesAt = 0;

  function setBundles() {
    const banded = Math.floor(state.count / BUNDLE) * BUNDLE;
    notes.forEach((n, i) => n.el.classList.toggle('is-banded', i < banded));
  }

  /** The counter's number now; notes join or leave the top to match. */
  function setMoney(money) {
    const want = notesFor(money);
    if (want === state.count) return;
    if (want > state.count) {
      for (let i = state.count; i < want; i += 1) {
        // Staggered so a big payout pours on rather than appearing as one slab.
        notes[i].drop = reducedMotion ? 0 : DROP_T + (i - state.count) * 0.035;
        notes[i].leave = 0;
        notes[i].shown = true;
      }
      // Each landing settles the pile a little.
      if (!reducedMotion) sway.kick(1.5 * bigness(want));
    } else {
      for (let i = want; i < state.count; i += 1) {
        notes[i].leave = reducedMotion ? 0 : LEAVE_T;
        notes[i].drop = 0;
        notes[i].shown = false;
      }
    }
    state.count = want;
    setBundles();
    draw();
    if (!raf) { notesAt = performance.now(); raf = requestAnimationFrame(stepNotes); }
  }

  /** Lands and lifts notes until none is in the air. */
  function stepNotes(now) {
    const dt = Math.max(0, (now - notesAt) / 1000);
    notesAt = now;
    let busy = false;
    for (const n of notes) {
      n.drop = Math.max(0, n.drop - dt);
      n.leave = Math.max(0, n.leave - dt);
      busy ||= n.drop > 0 || n.leave > 0;
    }
    draw();
    raf = busy ? requestAnimationFrame(stepNotes) : 0;
  }

  /** Back to an empty counter at once — a new run. */
  function reset() {
    state.count = 0;
    sway.reset();
    for (const n of notes) { n.shown = false; n.drop = 0; n.leave = 0; }
    setBundles();
    draw();
  }

  /**
   * @param {number} dt  sim seconds, so slow motion slows the wobble too.
   * @param {{ yaw: number, v: number }} taxi  the driven taxi.
   */
  function update(dt, taxi) {
    const big = reducedMotion ? 0 : bigness(state.count);
    sway.step(dt, taxi, big);
    // A short pile never sways, so there is nothing to write until notes move it (`stepNotes`).
    if (big > 0 || Math.abs(sway.tilt) + Math.abs(sway.bend) > 0.002) draw();
  }

  function draw() {
    const big = reducedMotion ? 0 : bigness(state.count);
    const n = Math.max(1, state.count);
    // A tall pile breathes a little even standing still.
    const idle = big * 0.06 * Math.sin(sway.t * 2.1);
    pile.style.transform = `rotate(${((sway.tilt + idle) * MAX_TILT).toFixed(2)}deg)`;
    const span = Math.max(1, n - 1);
    let topX = 0;
    let topY = 0;
    let topShown = false;
    let topI = 0;
    for (let i = 0; i < MAX_NOTES; i += 1) {
      const note = notes[i];
      const visible = note.shown || note.leave > 0;
      if (!visible) {
        if (note.el.style.display !== 'none') note.el.style.display = 'none';
        continue;
      }
      if (note.el.style.display === 'none') note.el.style.display = '';
      const up = Math.min(1, i / span);
      let x = note.jitter + (sway.bend + idle) * MAX_BEND * up * up;
      let y = 0;
      let alpha = 1;
      if (note.drop > 0) {
        // Waiting its turn in the stagger: not there yet. Then falling the last DROP_T.
        const f = Math.min(1, note.drop / DROP_T);
        if (note.drop > DROP_T) alpha = 0;
        y = -DROP_PX * f * f;
      } else if (note.leave > 0) {
        const f = 1 - note.leave / LEAVE_T;
        y = -DROP_PX * 1.4 * f;
        x += 6 * f;
        alpha = 1 - f;
      }
      note.el.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`;
      note.el.style.opacity = alpha === 1 ? '' : alpha.toFixed(2);
      // The face rides the highest note actually on the pile, so it does not blink out while a
      // pour is still staggering notes on above it.
      if (alpha > 0.5) { topX = x; topY = y; topI = i; topShown = true; }
    }
    if (topShown) {
      top.style.display = '';
      top.style.bottom = `${(topI + 1) * NOTE_H}px`;
      top.style.transform = `translate(${topX.toFixed(2)}px, ${topY.toFixed(2)}px)`;
    } else top.style.display = 'none';
  }

  draw();
  return { setMoney, update, reset, state, sway };
}
