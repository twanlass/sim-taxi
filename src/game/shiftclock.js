/**
 * The alarm clock a shift's last ten seconds turn into: it bursts out of the
 * timer's number big and spinning, drops into the number's place, rattles harder as the seconds go, and at
 * the buzzer throws its bells off and springs open.
 *
 * Tyler, 2026-12-26: "something we can shake and rattle when shift time runs low", "the classic ⏰ but in a
 * 3d style like a shop item", and "only show it when there's like 10 seconds left ... the rest of the round
 * it can just be a simple number that'll transform into the clock".
 *
 * It comes every shift, and the wedge on its face is red only while the quota is short, green once it is in (Tyler,
 * 2026-12-30: "always show the 3d clock at the 10s mark. Only red if under rider quota").
 *
 * **It is a flipbook, not a live model.** tools/shiftclock.mjs renders the 3D clock to one sheet
 * (assets/hud/shiftclock.webp) at every angle this file plays back, and a 2D canvas draws the pieces: no
 * second GPU context, and nothing to compile in the second it appears. The one thing that changes, the
 * number and the wedge on its face, is drawn live. The sheet is shot by an orthographic camera, so a turned
 * face is exactly an affine transform of a flat one (`faceMatrix`), and the digits sit on it with no fudge.
 *
 * Everything is a function of the seconds left, so a pause freezes it mid-rattle.
 */
import { SHIFT_CLOCK as C } from '../palette.js';

/** Seconds left at which the number turns into the clock. */
export const ALARM_SECS = 10;
/** ...and at which the rattle goes from most of each second to all of it. */
const FRANTIC_SECS = 5;

/**
 * How the sheet is laid out. Lengths are the model's own units (the case is `BODY`, half its width and height): `units` a cell
 * covers, `lift` what its middle is above the case's.
 */
export const CLOCK_SHEET = Object.freeze({
  cell: 288, cols: 8, units: 3.8, lift: 0.14, pitch: 0.12, faceZ: 0.43, rest: -0.42,
  sway: 0.3, swayFrames: 9, spinFrames: 16, bell: Object.freeze({ x: 0.64, y: 0.93 }), coilY: 0.85, coilUp: 1,
});
/** The case's outline, a retro rounded rectangle (Tyler, 2026-12-29): half its width and height, and how square. */
export const BODY = { a: 1.24, b: 0.92, n: 3.3 };
/** A point on the case's outline at angle `a`, `inset` in from the edge. */
export function squircle(a, inset = 0) {
  const { n } = BODY, c = Math.cos(a), s = Math.sin(a);
  return [(BODY.a - inset) * Math.sign(c) * Math.abs(c) ** (2 / n), (BODY.b - inset) * Math.sign(s) * Math.abs(s) ** (2 / n)];
}

/** From the dial's middle to `inset` in from the case's edge, in the direction `a` clockwise from 12. */
const reach = (a, inset) => (Math.abs(Math.sin(a) / (BODY.a - inset)) ** BODY.n + Math.abs(Math.cos(a) / (BODY.b - inset)) ** BODY.n) ** (-1 / BODY.n);

const S = CLOCK_SHEET;
const SWAY = S.swayFrames * 2;
const CASE = SWAY + S.spinFrames;

/** What is in each cell, in order: the sway with the hammer on either bell, the spin, then the pieces. */
export function clockFrames() {
  const frames = [];
  for (let i = 0; i < S.swayFrames; i++) {
    const yaw = S.rest - S.sway + (2 * S.sway * i) / (S.swayFrames - 1);
    frames.push({ part: 'whole', yaw, buzz: -1 }, { part: 'whole', yaw, buzz: 1 });
  }
  for (let i = 0; i < S.spinFrames; i++) frames.push({ part: 'whole', yaw: S.rest - (i / S.spinFrames) * 2 * Math.PI, buzz: 0 });
  for (const part of ['case', 'bellL', 'bellR', 'coil']) frames.push({ part, yaw: S.rest });
  return frames;
}

/** A point on the clock's face to the picture: `[a, b, c, d, e, f]` for a canvas, y down, in model units. */
export function faceMatrix(yaw) {
  const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(S.pitch), Math.sin(S.pitch)];
  return [cy, -sy * sp, 0, cp, S.faceZ * sy, S.faceZ * cy * sp];
}

const clamp01 = (v) => Math.max(0, Math.min(1, v));

/**
 * The pose with `left` seconds to go, or `over` seconds after the buzzer: roll in radians, an offset in the
 * HUD's pixels, a scale, the yaw, and which bell the hammer is on.
 */
export function clockPose(left, over = 0, still = false) {
  if (still) return { roll: 0, x: 0, y: 0, scale: 1.14, yaw: S.rest, spin: 0, buzz: 1, open: 0 };
  if (left <= 0) {
    const fall = 1 - Math.exp(-6 * over);
    return { roll: -0.157 * fall, x: 0, y: 12 * fall, scale: 1 + 0.35 * Math.exp(-5 * over), yaw: S.rest, spin: 0, buzz: 0, open: Math.max(1e-3, over) };
  }
  const w = left * 2 * Math.PI;
  const p = Math.ceil(left) - left;
  let pose;
  if (left > FRANTIC_SECS) {
    // Rattles for the first two thirds of each second, then a breath.
    const e = p < 0.62 ? 1 : 0.15;
    pose = { roll: 0.14 * e * Math.sin(w * 9), x: 1.6 * e * Math.sin(w * 7.3), y: -3.2 * e * Math.abs(Math.sin(w * 4.5)), scale: 1.14, sway: e };
  } else {
    pose = { roll: 0.21 * Math.sin(w * 10), x: 3.4 * Math.sin(w * 6.1), y: -6.4 * Math.abs(Math.sin(w * 4)), scale: 1.28 + 0.1 * Math.exp(-6 * p), sway: 1 };
  }
  // In: out of nothing in a tenth of a second, held at a size that catches the eye, then dropped into place.
  const age = Math.max(0, ALARM_SECS - left);
  const held = age - 0.55;
  const big = held < 0 ? 1.75 : 1 + 0.75 * Math.exp(-9 * held) * Math.cos(held * 11);
  const spin = -2 * Math.PI * Math.exp(-10 * age);
  return {
    ...pose, scale: pose.scale * Math.max(0.05, (1 - Math.exp(-14 * age)) * big),
    yaw: S.rest + S.sway * pose.sway * Math.sin(w * 3.7), spin, buzz: Math.sin(w * 11) < 0 ? -1 : 1, open: 0,
  };
}

/** The canvas's side in the HUD's pixels, which leaves room for the burst and the bells; and pixels to a model unit. */
export const CLOCK_BOX = 280;
const PX = 23.5;
const BURST_SECS = 0.45;

/**
 * How far below the number's middle the clock's sits, in pixels. It hangs from the top of the screen, so the
 * bigger it is the lower it goes. Measured off the sheet: this keeps the bells on a landscape phone's screen
 * through the burst and at the top of the hardest bounce, where they just touch its edge (844 x 390, 2026-12-29).
 */
export const clockDrop = (scale) => PX * (0.62 + 1.62 * (scale - 1));

export function createShiftClock() {
  const canvas = document.createElement('canvas');
  canvas.className = 'shift-clock-alarm';
  canvas.setAttribute('aria-hidden', 'true');
  const g = canvas.getContext('2d');
  const sheet = new Image();
  sheet.src = new URL('../../assets/hud/shiftclock.webp', import.meta.url).href;
  sheet.decode?.().catch(() => {});
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const frames = clockFrames();
  const sprite = (i, x = 0, y = 0) => {
    const u = S.units;
    g.drawImage(sheet, (i % S.cols) * S.cell, Math.floor(i / S.cols) * S.cell, S.cell, S.cell, x - u / 2, y - u / 2, u, u);
  };

  function burst(age) {
    const f = age / BURST_SECS;
    if (f >= 1) return;
    g.lineCap = 'round';
    g.lineWidth = 7 * (1 - f);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 2 * Math.PI + 0.2;
      const from = 44 + 84 * Math.sqrt(f);
      const to = from + 18 * (1 - f);
      g.strokeStyle = i % 2 ? C.burst : C.burstAlt;
      g.beginPath();
      g.moveTo(from * Math.sin(a), -from * Math.cos(a));
      g.lineTo(to * Math.sin(a), -to * Math.cos(a));
      g.stroke();
    }
  }

  function dial(yaw, left, of, made) {
    g.save();
    g.transform(...faceMatrix(yaw));
    g.fillStyle = made ? C.wedgeMade : C.wedge;
    g.beginPath();
    g.moveTo(0, 0);
    const end = 2 * Math.PI * clamp01(left / of);
    for (let i = 0; i <= 72; i++) {
      const a = (end * i) / 72;
      const r = reach(a, 0.23);
      g.lineTo(r * Math.sin(a), -r * Math.cos(a));
    }
    g.fill();
    g.fillStyle = C.ink;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * 2 * Math.PI;
      g.save();
      g.rotate(a);
      g.fillRect(-0.0225, -reach(a, 0.28), 0.045, i % 3 ? 0.07 : 0.12);
      g.restore();
    }
    // Set at 100 and scaled down: a canvas font of one unit is rounded to nothing on some browsers.
    g.scale(0.0094, 0.0094);
    g.font = '700 100px "Space Grotesk", system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillText(String(Math.max(0, Math.ceil(left))), 0, 35);
    g.restore();
  }

  return {
    canvas,
    /** `left` seconds to go, `over` seconds since the buzzer, and whether the quota is in. The wedge is the clock's own ten seconds. */
    draw(left, over = 0, made = false) {
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const side = Math.round(CLOCK_BOX * dpr);
      if (canvas.width !== side) canvas.width = canvas.height = side;
      const pose = clockPose(left, over, still?.matches);
      g.setTransform(dpr, 0, 0, dpr, side / 2, side / 2);
      g.clearRect(-CLOCK_BOX / 2, -CLOCK_BOX / 2, CLOCK_BOX, CLOCK_BOX);
      if (!still?.matches && left > 0) burst(ALARM_SECS - left);
      const k = PX * pose.scale;
      g.translate(pose.x, pose.y + clockDrop(pose.scale));
      g.rotate(pose.roll);
      g.scale(k, k);
      if (!sheet.complete || !sheet.naturalWidth) return;
      let yaw = S.rest;
      if (pose.open) {
        const t = Math.min(pose.open, 1.6);
        g.save();
        g.translate(0, -S.coilY);
        g.rotate(-0.12 - 0.35 * Math.exp(-2 * t) * Math.sin(t * 13));
        g.scale(1, Math.max(0.1, 1 + 0.6 * Math.exp(-3 * t) * Math.cos(t * 22)));
        sprite(CASE + 3, 0, -S.coilUp);
        g.restore();
        sprite(CASE, 0, -S.lift);
        // Gone before they reach the canvas's edge.
        g.globalAlpha = clamp01((1.15 - t) / 0.2);
        for (const d of [-1, 1]) {
          g.save();
          g.translate(d * (S.bell.x * Math.cos(S.rest) + 2.6 * t), -S.bell.y - 3.6 * t + 6.4 * t * t);
          g.rotate(d * 6 * t);
          sprite(CASE + (d < 0 ? 1 : 2));
          g.restore();
        }
        g.globalAlpha = 1;
      } else {
        let i;
        if (pose.spin < -S.sway) i = SWAY + (Math.round((-pose.spin / (2 * Math.PI)) * S.spinFrames) % S.spinFrames);
        else {
          const f = clamp01((pose.yaw - (S.rest - S.sway)) / (2 * S.sway));
          i = 2 * Math.round(f * (S.swayFrames - 1)) + (pose.buzz > 0 ? 1 : 0);
        }
        yaw = frames[i].yaw;
        sprite(i, 0, -S.lift);
      }
      if (Math.cos(yaw) > 0.1) dial(yaw, left, ALARM_SECS, made);
    },
  };
}
