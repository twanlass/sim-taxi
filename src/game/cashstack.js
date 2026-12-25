/**
 * The cash stack: a loose pile of banknotes beside the cash total. Notes flutter onto it as fares
 * come in, fly off it when the player spends, and a tall pile sways like it is riding on the
 * dash (Tyler, 2026-12-24: "a little stack of cash next to the cash counter UI that increases in
 * height as you collect fares; once it gets big give it some lean and tilt wobble maybe synced w/
 * the car as it corners"). `?cashstack=classic` leaves the counter bare; `?cashstack=side` looks at
 * the pile nearly edge-on.
 *
 * ## What it reads
 *
 * The **counter's** number, not the run's: main.js hands it `shownMoney` from `rollMoneyTo`, so
 * notes leave as a charge rolls the digits down. The one thing it is told about is a payout, because
 * the notes for that come from somewhere: `burst` flies them up from the number mid-screen, and the
 * digits start rolling when the first one lands. Money from anywhere else drops in from above.
 *
 * ## Why it is drawn like this
 *
 * The first cut was a CSS stack of solid green slabs in paper-banded bundles, and it read as green
 * bricks. Three things make this one money: a printed face (`drawBill`: pale paper, dark border,
 * portrait oval, a number in each corner), notes that are **loose**, each turned and slid a little
 * so corners of the ones below show their print, and paper that bends in the air.
 *
 * It is a 2D canvas, not a second WebGL one. The view is orthographic like the game's, and under an
 * orthographic view a flat rectangle in 3D is exactly a parallelogram on screen, so one
 * `setTransform` + `drawImage` places a note at any angle. A bent note is a few flat strips.
 *
 * ## The sway
 *
 * Two damped springs driven by the taxi's *lateral* acceleration in its own frame (`speed × yaw
 * rate`): `tilt` leans the whole pile about its base, and `bend` slides each note sideways by the
 * square of its height, so the top swings more than the bottom and lags behind it. Turning left
 * throws the pile right. A crash adds a kick and hops the top notes off the pile. The sway is scaled
 * by `bigness`: 0 for a short pile, 1 by `BIG_FROM + BIG_SPAN` notes.
 *
 * Two clocks, on purpose. Notes in the air run on their own rAF, like the counter's roll they
 * belong to, so money spent while the world is held still leaves there and then. The sway runs on
 * the sim's dt, so it slows and stops with the car.
 */

import { PALETTE } from '../palette.js';

const cashParam = () => (typeof window === 'undefined' ? null
  : new URLSearchParams(window.location.search).get('cashstack'));
export const cashStackOn = () => typeof window !== 'undefined' && cashParam() !== 'classic';

/** Notes in a full pile: past this it would leave the top of the screen. */
export const MAX_NOTES = 36;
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
// At full strength: radians of tilt, and CSS px of bend at the top note.
const MAX_TILT = 0.12;
const MAX_BEND = 9;
// A loss of speed faster than this (u/s²) is a hit, and kicks the stack: braking measured 27, driving
// into something 700 and up.
const KICK_DECEL = 60;

// A note, in CSS px: long side, short side.
const BILL_L = 50;
const BILL_D = 23;
// The two views: how far the eye is above the pile (rad), the gap between notes, how far each note
// may be turned (rad) and slid (px) out of square, and how much a resting note curls up at its ends.
const VIEWS = {
  pile: { pitch: 0.74, gap: 1.65, turn: 0.2, slide: 2.6, curl: 0.6 },
  side: { pitch: 0.2, gap: 1.7, turn: 0.16, slide: 3, curl: 2.4 },
};
// The canvas, in CSS px, and the point in it that sits level with the middle of the counter's digits.
// The pile is centred on that point and grows both ways from it (Tyler, 2026-12-24), so a full one
// is about 32px either side: the row's middle is 33px off the top of the screen, which is the room
// there is, and what MAX_NOTES and the views' `gap` are sized to.
const CANVAS_W = 120;
const CANVAS_H = 112;
const BASE_X = 50;
const MID_Y = 60;
// How fast the pile re-centres as notes land and leave (1/s).
const CENTRE_RATE = 9;
// A note's fall from off the top of the screen, how long until the next one lets go, and the longest
// a whole pour may take to let go.
const FALL_T = 0.72;
const FALL_GAP = 0.075;
const POUR_T = 1.1;
// A payout's bills, from the number mid-screen to the pile: one bill's flight, the most time between
// two leaving, and the longest the whole payout may take to leave.
const FLY_T = 0.95;
const FLY_GAP = 0.055;
const FLY_SPAN = 0.6;
// How big a bill is as it leaves the number. Small, because that is the middle of the road the player
// is driving down; it grows to the pile's size on the way there.
const FLY_SIZE = 0.4;
/** Bills in a payout's flight: enough that $8 is a few and $60 is a shower. */
const billsFor = (amount) => Math.min(16, Math.max(4, Math.round(3 + amount / 6)));
// A spent note's flight off the top.
const LEAVE_T = 0.5;
const LEAVE_GAP = 0.03;
// A crash hops this many notes off the top, this high, for this long.
const HOP_NOTES = 6;
const HOP_PX = 13;
const HOP_T = 0.42;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** A fixed −1..1 per note and slot, so the pile's mess does not shimmer. Not Math.random. */
const scatter = (i, k) => {
  const s = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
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
    /** Crashes felt so far; the pile hops its top notes when this moves. */
    hits: 0,
    v: 0,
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
        if (decel > KICK_DECEL) {
          sway.kick(Math.min(3, decel / KICK_DECEL) * 2.5 * strength);
          sway.hits += 1;
        }
      }
      lastYaw = taxi.yaw;
      lastV = v;
      sway.v = v;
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

// The printed note's texture: 2.17:1 like the note, and about twice the pixels it is drawn at on a
// 3x phone, so it minifies cleanly.
const TEX_W = 288;
const TEX_H = 132;

/** One side of a note, printed. `back` is the plain green side a tumbling note flashes. */
function drawBill(back) {
  const c = document.createElement('canvas');
  c.width = TEX_W;
  c.height = TEX_H;
  const g = c.getContext('2d');
  const { billPaper: paper, billTint: tint, billInk: ink } = PALETTE;
  g.fillStyle = paper;
  g.fillRect(0, 0, TEX_W, TEX_H);
  // The frame: a heavy band inside a paper margin. The margin is what separates one note from the
  // next in the pile, and the band is most of what shows of the ones below.
  g.strokeStyle = ink;
  g.lineWidth = 11;
  g.strokeRect(15, 15, TEX_W - 30, TEX_H - 30);
  g.fillStyle = tint;
  g.fillRect(27, 27, TEX_W - 54, TEX_H - 54);
  // A number in each corner, on paper.
  g.font = '700 40px "Space Grotesk", system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const [x, y] of [[46, 40], [TEX_W - 46, 40], [46, TEX_H - 38], [TEX_W - 46, TEX_H - 38]]) {
    g.fillStyle = paper;
    g.beginPath();
    g.ellipse(x, y, 23, 20, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = ink;
    g.fillText('$', x, y + 2);
  }
  // The portrait: a paper oval ringed in ink, with a head and shoulders in it (or the back's big $).
  g.beginPath();
  g.ellipse(TEX_W / 2, TEX_H / 2, 45, 50, 0, 0, Math.PI * 2);
  g.fillStyle = paper;
  g.fill();
  g.lineWidth = 7;
  g.stroke();
  g.fillStyle = ink;
  if (back) {
    g.font = '700 86px "Space Grotesk", system-ui, sans-serif';
    g.fillText('$', TEX_W / 2, TEX_H / 2 + 5);
  } else {
    g.save();
    g.beginPath();
    g.ellipse(TEX_W / 2, TEX_H / 2, 42, 47, 0, 0, Math.PI * 2);
    g.clip();
    g.beginPath();
    g.ellipse(TEX_W / 2, TEX_H / 2 - 12, 18, 21, 0, 0, Math.PI * 2);
    g.ellipse(TEX_W / 2, TEX_H / 2 + 50, 36, 34, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  return c;
}

/**
 * @param {HTMLElement} host  the `.money` wrapper; the pile hangs off its right edge.
 * @param {{ reducedMotion?: boolean, view?: 'pile' | 'side' }} [opts]
 */
export function createCashStack(host, {
  reducedMotion = false, view = cashParam() === 'side' ? 'side' : 'pile',
} = {}) {
  const look = VIEWS[view];
  const cosP = Math.cos(look.pitch);
  const sinP = Math.sin(look.pitch);
  const canvas = document.createElement('canvas');
  canvas.className = 'cash-stack';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.width = `${CANVAS_W}px`;
  canvas.style.height = `${CANVAS_H}px`;
  const ctx = canvas.getContext('2d');
  let face = drawBill(false);
  let back = drawBill(true);
  host.append(canvas);

  // `fall`, `leave` and `hop` count down in seconds; more than the move's own length is waiting.
  const notes = Array.from({ length: MAX_NOTES }, (_, i) => ({
    shown: false, due: false, fall: 0, leave: 0, hop: 0,
    turn: scatter(i, 1) * look.turn, x: scatter(i, 2) * look.slide, z: scatter(i, 3) * 1.6,
    curl: look.curl * (0.35 + 0.65 * Math.abs(scatter(i, 4))),
    side: scatter(i, 5) < 0 ? -1 : 1, phase: scatter(i, 6) * Math.PI,
  }));
  const state = { count: 0 };
  const sway = createSway();
  // A payout's bills in the air, and the page-wide canvas they are drawn on while there are any.
  let flights = [];
  let skyW = 0;
  let skyH = 0;
  const sky = document.createElement('canvas');
  sky.className = 'cash-sky';
  sky.setAttribute('aria-hidden', 'true');
  const skyCtx = sky.getContext('2d');
  let raf = 0;
  let notesAt = 0;
  let drawnAt = 0;
  let hits = 0;
  // The pile's base below MID_Y, in CSS px: half its height, eased.
  let drop = 0;
  let still = false;

  // The corner numbers want the game's face, which may land after the first draw.
  document.fonts?.load?.('700 40px "Space Grotesk"').then(() => {
    face = drawBill(false);
    back = drawBill(true);
    draw();
  }, () => {});

  /** Runs the notes' own clock until nothing is in the air. */
  function wake() {
    if (raf) return;
    notesAt = performance.now();
    raf = requestAnimationFrame(stepNotes);
  }

  function stepNotes(now) {
    // Clamped: the first frame's stamp can be earlier than the call that asked for it.
    const dt = Math.min(0.1, Math.max(0, (now - notesAt) / 1000));
    notesAt = now;
    stepFlights(dt);
    let busy = flights.length > 0 || drop !== dropGoal();
    for (const n of notes) {
      const landing = n.fall > 0 && n.fall <= dt;
      n.fall = Math.max(0, n.fall - dt);
      n.leave = Math.max(0, n.leave - dt);
      n.hop = Math.max(0, n.hop - dt);
      // Each landing nudges a tall pile.
      if (landing) sway.kick(0.35 * bigness(state.count));
      busy ||= n.fall > 0 || n.leave > 0 || n.hop > 0;
    }
    // `update` has usually drawn this frame already; this draws while the world is held still.
    if (!busy || now - drawnAt > 60) draw();
    raf = busy ? requestAnimationFrame(stepNotes) : 0;
  }

  /**
   * The counter's number now, and the one it is rolling to; notes join or leave the top to match.
   * A payout's notes are already here (`burst`); any other rise drops them in from above.
   */
  function setMoney(money, target = money) {
    const want = notesFor(money);
    const was = state.count;
    if (want === was) return;
    // The pile already counts the bills on their way up (`burst`), so a roll that is still climbing
    // to them must not take them off again.
    if (want < was && money < target) return;
    state.count = want;
    if (want > was) {
      // The digits' roll asks for a few at a time, so queue behind whatever is still to let go.
      let wait = 0;
      for (const n of notes) if (n.shown) wait = Math.max(wait, n.fall - FALL_T + FALL_GAP);
      for (let i = was; i < want; i += 1) {
        notes[i].shown = true;
        notes[i].leave = 0;
        notes[i].fall = reducedMotion ? 0 : FALL_T + Math.min(POUR_T, wait + (i - was) * FALL_GAP);
      }
    } else {
      for (let i = want; i < was; i += 1) {
        // One that had not reached the pile yet simply never comes.
        notes[i].leave = reducedMotion || notes[i].due || notes[i].fall > 0 ? 0 : LEAVE_T + (was - 1 - i) * LEAVE_GAP;
        notes[i].fall = 0;
        notes[i].shown = false;
        notes[i].due = false;
      }
    }
    draw();
    wake();
  }

  /** Back to an empty counter at once: a new run. */
  function reset() {
    state.count = 0;
    drop = 0;
    sway.reset();
    for (const n of notes) { n.shown = n.due = false; n.fall = n.leave = n.hop = 0; }
    flights = [];
    sky.remove();
    draw();
  }

  /**
   * @param {number} dt  sim seconds, so slow motion slows the wobble too.
   * @param {{ yaw: number, v: number }} taxi  the driven taxi.
   */
  function update(dt, taxi) {
    const big = reducedMotion ? 0 : bigness(state.count);
    sway.step(dt, taxi, big);
    if (sway.hits !== hits) {
      hits = sway.hits;
      if (!reducedMotion) {
        for (let k = 0; k < Math.min(HOP_NOTES, state.count); k += 1) {
          const n = notes[state.count - 1 - k];
          if (n.fall === 0 && !n.due) n.hop = HOP_T * (1 - 0.09 * k);
        }
        wake();
      }
    }
    if (state.count === 0 && !raf) return;
    // Nothing on the pile moving and nothing in the air: leave the canvas as it is.
    const moving = raf || big > 0 || (sway.v > 1 && !reducedMotion);
    if (moving || !still) draw();
    still = !moving;
  }

  /**
   * One note, on `g`. `x, y, z` is its middle in CSS px (y up, z toward the eye), `turn` spins it flat
   * on the pile, `roll` tips its long side, `tip` its short one, and `curl` lifts its two ends.
   */
  function bill(g, { x, y, z, turn, roll, tip, curl, strips, size }, shade) {
    const L = BILL_L * size;
    const D = BILL_D * size;
    const ct = Math.cos(turn), st = Math.sin(turn);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const cp = Math.cos(tip), sp = Math.sin(tip);
    // The note's three axes in the pile's frame: along it, out of it, and across it.
    const project = (u, h, w) => {
      const x1 = u * cr - h * sr;
      const y1 = u * sr + h * cr;
      const y2 = y1 * cp - w * sp;
      const z2 = y1 * sp + w * cp;
      const X = x + x1 * ct + z2 * st;
      const Z = z - x1 * st + z2 * ct;
      return [X, -(y + y2) * cosP + Z * sinP];
    };
    const lift = (t) => curl * (2 * t - 1) * (2 * t - 1);
    for (let k = 0; k < strips; k += 1) {
      const t0 = k / strips, t1 = (k + 1) / strips;
      const [ax, ay] = project((t0 - 0.5) * L, lift(t0), -D / 2);
      const [bx, by] = project((t1 - 0.5) * L, lift(t1), -D / 2);
      const [cx, cy] = project((t0 - 0.5) * L, lift(t0), D / 2);
      const ex = bx - ax, ey = by - ay, fx = cx - ax, fy = cy - ay;
      const area = ex * fy - ey * fx;
      if (Math.abs(area) < 0.05) continue;
      g.save();
      g.transform(ex, ey, fx, fy, ax, ay);
      const over = k < strips - 1 ? 0.02 : 0;
      g.drawImage(area > 0 ? face : back, t0 * TEX_W, 0, TEX_W / strips, TEX_H, 0, 0, 1 + over, 1);
      // Light from above: a strip standing up is darker than one lying flat.
      const flat = Math.min(1, Math.abs(area) * strips / (L * D * Math.max(sinP, 0.35)));
      const dark = shade + 0.3 * (1 - flat);
      if (dark > 0.01) {
        g.globalAlpha *= dark;
        g.fillStyle = PALETTE.billInk;
        g.fillRect(0, 0, 1 + over, 1);
      }
      g.restore();
    }
  }

  /** The sway as the pile wears it this frame. */
  function posture() {
    const big = reducedMotion ? 0 : bigness(state.count);
    // A tall pile breathes a little even standing still.
    const idle = big * 0.06 * Math.sin(sway.t * 2.1);
    return {
      lean: (sway.tilt + idle) * MAX_TILT,
      push: (sway.bend + idle) * MAX_BEND,
      wind: reducedMotion ? 0 : Math.min(1, sway.v / 20),
    };
  }

  /** Where note `i` lies on the pile, before anything it is doing in the air. */
  function rest(i, { push, wind }) {
    const n = notes[i];
    const up = Math.min(1, i / Math.max(1, state.count - 1));
    const pose = {
      x: n.x + push * up * up,
      y: i * look.gap,
      z: n.z,
      turn: n.turn + push * up * 0.012 * n.side,
      // Rolled with the curve it is part of, so a bent pile is not a staircase.
      roll: -push * up * 0.02,
      tip: 0,
      curl: n.curl,
      strips: n.curl > 1 ? 4 : 1,
      size: 1,
    };
    const depth = state.count - 1 - i;
    if (wind > 0.05 && depth < 3) {
      // The top few lift at the ends in the wind of driving.
      pose.curl += wind * (3 - depth) * (0.9 + 0.7 * Math.sin(sway.t * (13 + depth * 3) + n.phase));
      pose.strips = 5;
    }
    return pose;
  }

  /** Half the height of what is actually on the pile; bills still in the air do not count yet. */
  function dropGoal() {
    let top = state.count - 1;
    while (top > 0 && (notes[top].due || notes[top].fall > 0)) top -= 1;
    return (Math.max(0, top) * look.gap * cosP) / 2;
  }

  /** Sizes a canvas to `w` × `h` CSS px, clears it, and leaves its context in CSS px. */
  function clean(cv, g, w, h, scale) {
    const pw = Math.round(w * scale), ph = Math.round(h * scale);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; }
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, w, h);
    g.imageSmoothingQuality = 'high';
  }

  function draw() {
    const now = performance.now();
    const goal = dropGoal();
    const near = reducedMotion ? 1 : 1 - Math.exp(-CENTRE_RATE * Math.min(0.1, (now - drawnAt) / 1000));
    drop = Math.abs(goal - drop) < 0.05 ? goal : drop + (goal - drop) * near;
    drawnAt = now;
    clean(canvas, ctx, CANVAS_W, CANVAS_H, Math.min(3, window.devicePixelRatio || 1));
    const landed = notes.filter((n) => n.shown && !n.due && n.fall === 0).length;
    if (state.count === 0 && !notes.some((n) => n.leave > 0)) return;

    const how = posture();
    ctx.translate(BASE_X, MID_Y + drop);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
    if (landed > 0) {
      ctx.beginPath();
      ctx.ellipse(1, 1.5, BILL_L * 0.54, BILL_D * 0.62 * Math.max(sinP, 0.3), 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.rotate(how.lean);
    for (let i = 0; i < MAX_NOTES; i += 1) {
      const n = notes[i];
      if (!n.shown && n.leave === 0) continue;
      // Still on its way up from the payout, on the flight's canvas; or waiting its turn to fall.
      if (n.due || n.fall > FALL_T) continue;
      const pose = rest(i, how);
      const depth = state.count - 1 - i;
      if (n.fall > 0) {
        // Down like paper: rocking side to side, tipping with each swing, straightening out to land.
        const f = n.fall / FALL_T;
        const swing = Math.sin((1 - f) * 9.5 + n.phase) * Math.min(1, f * 1.8);
        pose.y += (MID_Y + drop + 24 - i * look.gap * cosP) / cosP * f ** 1.35;
        pose.x += n.side * swing * 13;
        pose.roll += n.side * Math.cos((1 - f) * 9.5 + n.phase) * 0.75 * Math.min(1, f * 2.2);
        pose.tip = 0.7 * swing * f;
        pose.turn += n.side * f * 1.3;
        pose.curl += 5 * f + 2 * Math.sin((1 - f) * 14) * f;
        pose.strips = 6;
      } else if (n.leave > 0) {
        const f = 1 - Math.min(1, n.leave / LEAVE_T);
        pose.y += (MID_Y + drop + 20) / cosP * f * f;
        pose.x += 16 * f + 8 * Math.sin(f * 8 + n.phase) * f;
        pose.roll += n.side * f * 2.4;
        pose.turn += f * 1.6;
        pose.curl += 6 * f;
        pose.strips = 6;
      } else if (n.hop > 0) {
        const f = Math.min(1, n.hop / HOP_T);
        const h = 4 * f * (1 - f);
        pose.y += HOP_PX * h * (1 - depth * 0.12);
        pose.roll += n.side * 0.5 * h;
        pose.curl += 3 * h;
        pose.strips = 5;
      }
      // Everything under the top note sits in its shade a little, which keeps the layers apart.
      const top = n.fall > 0 || n.leave > 0 || depth === 0;
      bill(ctx, pose, top ? 0 : 0.1 + 0.05 * (i % 2));
    }
  }

  /**
   * A payout's number coming apart into bills that fly up and land on the pile (Tyler, 2026-12-24:
   * "go from the amount center screen to cash bills fluttering up and stacking").
   *
   * The pile grows by √money, so a $30 fare on a tall one is worth a note or none. The flight is
   * sized by the **payout** instead (`billsFor`), and the notes the pile is owed are shared out among
   * its bills; the rest come down on the top note, square over it, and are gone under the next.
   *
   * @param {{ left: number, top: number, width: number }} from  the number's box, in the viewport.
   * @param {number} amount  the payout.
   * @param {number} total   what the counter will read once it is in.
   * @param {(ms: number) => void} onLand  the first bill is down; the last lands `ms` later.
   * @returns {number} ms over which the bills leave, left to right across the number, or 0 when
   *   there is nowhere to fly to and the caller should do something else.
   */
  function burst(from, amount, total, onLand) {
    if (reducedMotion || !(canvas.getBoundingClientRect().width > 0)) return 0;
    const was = state.count;
    const grow = Math.max(0, notesFor(total) - was);
    const n = Math.max(grow, billsFor(amount));
    const gap = Math.min(FLY_GAP, FLY_SPAN / n);
    for (let i = was; i < was + grow; i += 1) {
      Object.assign(notes[i], { shown: true, due: true, leave: 0, fall: 0, hop: 0 });
    }
    state.count = was + grow;
    for (let k = 0; k < n; k += 1) {
      const owed = Math.floor(((k + 1) * grow) / n) > Math.floor((k * grow) / n);
      flights.push({
        t: -k * gap,
        x: from.left + from.width * ((k + 0.5) / n),
        y: from.top,
        note: owed ? was + Math.floor(((k + 1) * grow) / n) - 1 : -1,
        s: [1, 2, 3, 4].map((c) => scatter(k + was, c + 10)),
        land: k === 0 ? () => onLand((n - 1) * gap * 1000) : null,
      });
    }
    if (!sky.isConnected) document.body.append(sky);
    draw();
    wake();
    return n * gap * 1000;
  }

  /** The bills in the air, on a canvas of their own over the page. */
  function stepFlights(dt) {
    if (flights.length === 0) return;
    const box = canvas.getBoundingClientRect();
    const k = box.width / CANVAS_W;
    // The pile's base in the viewport: every pose below is in the pile's own frame, off this.
    const bx = box.left + BASE_X * k;
    const by = box.top + (MID_Y + drop) * k;
    const how = posture();
    // Only ever grows while anything is up: resizing a canvas reallocates it.
    for (const f of flights) { skyW = Math.max(skyW, f.x + 130); skyH = Math.max(skyH, f.y + 90); }
    const w = Math.ceil(Math.max(skyW, bx + 90 * k));
    const h = Math.ceil(Math.max(skyH, by + 30));
    // 2x is plenty for something this small moving this fast.
    clean(sky, skyCtx, w, h, Math.min(2, window.devicePixelRatio || 1));
    sky.style.width = `${w}px`;
    sky.style.height = `${h}px`;
    skyCtx.translate(bx, by);
    skyCtx.scale(k, k);
    for (const f of flights) {
      f.t += dt;
      if (f.t < 0) continue;
      const t = Math.min(1, f.t / FLY_T);
      // The note it is owed may have been spent while it was in the air: then it is one of the rest.
      const owed = f.note >= 0 && f.note < state.count && notes[f.note].due;
      let top = state.count - 1;
      while (top > 0 && notes[top].due) top -= 1;
      const pose = rest(owed ? f.note : Math.max(0, top), how);
      if (t >= 1) {
        f.done = true;
        if (owed) notes[f.note].due = false;
        sway.kick(0.35 * bigness(state.count));
        f.land?.();
        continue;
      }
      const [s1, s2, s3, s4] = f.s;
      // From the number, tossed up and out; then over the pile, and down onto it.
      const x0 = (f.x - bx) / k, y0 = (by - f.y) / k / cosP;
      const x1 = x0 + 22 * s1, y1 = y0 + 50 + 18 * s2;
      const x2 = pose.x + 26 + 22 * s3, y2 = pose.y + 58 + 14 * s4;
      const e = 0.35 * t + 0.65 * t * t * (3 - 2 * t);
      const q = 1 - e;
      const mix = (a, b, c, d) => q * q * q * a + 3 * q * q * e * b + 3 * q * e * e * c + e * e * e * d;
      // Paper: rocking all the way up, and quiet by the time it is down.
      const loose = Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.14)) ** 0.8;
      const beat = t * (10 + 2.5 * s4) + s3 * 3;
      pose.x = mix(x0, x1, x2, pose.x) + 9 * Math.sin(beat) * loose;
      pose.y = mix(y0, y1, y2, pose.y);
      pose.z *= e;
      pose.roll += (s1 < 0 ? -1 : 1) * 0.75 * Math.cos(beat) * loose;
      pose.tip = 0.65 * Math.sin(beat + 0.8) * loose;
      pose.turn += (1.1 * s2 + 0.5 * Math.sin(beat * 0.6)) * loose;
      pose.curl += (3 + 3 * Math.sin(beat * 1.4)) * loose;
      pose.strips = 6;
      pose.size = FLY_SIZE + (1 - FLY_SIZE) * e ** 1.4;
      skyCtx.save();
      skyCtx.rotate(how.lean * e);
      skyCtx.globalAlpha = Math.min(1, 0.3 + t * 12);
      bill(skyCtx, pose, 0);
      skyCtx.restore();
    }
    flights = flights.filter((f) => !f.done);
    if (flights.length === 0) { sky.remove(); skyW = skyH = 0; }
  }

  draw();
  return { setMoney, burst, update, reset, state, sway };
}
