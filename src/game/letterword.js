/**
 * The letter hunt's word on screen (game/letterhunt.js), under the shift bar: the street's own solid white
 * letters, small, faint until theirs is in the cab. A letter taken lands big and turns once round; the whole
 * word jumps along its length, and the row goes a beat after the event does.
 *
 * Tyler, 2026-12-30: "just show the same 3d white letters but smaller". They rock where the street's go all the
 * way round, so the word can be read at any moment: half of a full turn is a letter's back.
 *
 * Drawn on a 2D canvas a letter, from the same outlines as the street's. An extruded letter under an orthographic
 * camera is exact that way: nothing of it is ever in front of the face that looks at you, so the walls go down far
 * to near and the face goes on last. Styled by `#letter-word` in src/newspaper.css.
 */
import { LOGO_GLYPHS } from './logoglyphs.js';
import { LETTER_CAP, LETTER_DEPTH } from './letterhunt.js';
import { PALETTE } from '../palette.js';

/** A letter's height and the air round it, in the HUD's px. The canvas has room for it at any angle. */
export const CAP = 28;
const PAD = 5;
const GAP = 5;
const DEPTH = LETTER_DEPTH / LETTER_CAP;
/** Seen from a little above, as the street is. */
const PITCH = 0.3;
const ROCK = 0.55;
const ROCK_SECS = 4.2;
/** The turn a letter makes as it is taken, in seconds. */
const SPIN_SECS = 0.7;
/** Where the light comes from, in the viewer's own space: left, up, out of the screen. */
const LIGHT = [-0.36, 0.72, 0.59];
/** How long the finished row stays, whole and not. */
const HOLD_WHOLE = 2000;
const HOLD_SHORT = 1100;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** The letter's walls and face at `yaw`, far to near: `[{ shade: 0..1, rings: [[x, y], ...][] }]`, y down, in caps. */
export function letterShapes(glyph, yaw) {
  const [c, s, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(PITCH), Math.sin(PITCH)];
  const at = (x, y, z) => {
    const [dx, dy] = [x - glyph.w / 2, y - 0.5];
    const out = z * c - dx * s;
    return [dx * c + z * s, out * sp - dy * cp, out * cp + dy * sp];
  };
  // A direction the same way, then lit: how much of the white it keeps.
  const lit = (nx, ny, nz) => {
    const out = nz * c - nx * s;
    const n = [nx * c + nz * s, ny * cp - out * sp, out * cp + ny * sp];
    return { n, shade: Math.max(0, n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]) };
  };
  const d = DEPTH / 2;
  const walls = [];
  for (const ring of glyph.contours) {
    ring.forEach((p, k) => {
      const q = ring[(k + 1) % ring.length];
      const len = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      const { n, shade } = lit((p[1] - q[1]) / len, (q[0] - p[0]) / len, 0);
      if (n[2] <= 0) return;
      const quad = [at(...p, d), at(...q, d), at(...q, -d), at(...p, -d)];
      walls.push({ shade, rings: [quad], far: quad.reduce((a, v) => a + v[2], 0) });
    });
  }
  walls.sort((a, b) => a.far - b.far);
  const front = c >= 0 ? 1 : -1;
  return [...walls, { shade: Math.min(1, lit(0, 0, front).shade + 0.45), rings: glyph.contours.map((r) => r.map(([x, y]) => at(x, y, d * front))) }];
}

export function createLetterWord(root, word) {
  const [white, dark] = [rgb(PALETTE.huntLetter), rgb(PALETTE.huntLetterShade)];
  const ink = (shade) => `rgb(${white.map((w, i) => Math.round(dark[i] + (w - dark[i]) * Math.min(1, shade))).join()})`;
  const dpr = Math.min(3, Math.max(2, globalThis.devicePixelRatio || 1));
  const letters = [...word].map((ch, n) => {
    const glyph = LOGO_GLYPHS[ch];
    const canvas = document.createElement('canvas');
    const [w, h] = [Math.ceil(Math.max(glyph.w, 0.45) * CAP) + 2 * PAD, CAP + 2 * PAD];
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    canvas.style.cssText = `--n:${n};width:${w}px;height:${h}px;margin:0 ${(GAP - 2 * PAD) / 2}px`;
    root.append(canvas);
    return { glyph, canvas, g: canvas.getContext('2d'), w, h, spin: 0 };
  });
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  let going = 0;
  let t = 0;

  function draw(l, n) {
    const { g } = l;
    const u = l.spin / SPIN_SECS;
    const yaw = still?.matches ? 0.35 : ROCK * Math.sin((t / ROCK_SECS) * 2 * Math.PI - n * 0.5) - u * u * 2 * Math.PI;
    g.setTransform(dpr * CAP, 0, 0, dpr * CAP, (l.w * dpr) / 2, (l.h * dpr) / 2);
    g.clearRect(-2, -2, 4, 4);
    g.lineWidth = 0.02;
    g.lineJoin = 'round';
    for (const { shade, rings } of letterShapes(l.glyph, yaw)) {
      g.beginPath();
      for (const ring of rings) {
        ring.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
        g.closePath();
      }
      g.fillStyle = g.strokeStyle = ink(shade);
      g.fill();
      // Closes the hairline between two walls that share an edge.
      g.stroke();
    }
  }
  const say = (got) => root.setAttribute('aria-label', `${word}: ${got.filter(Boolean).length} of ${word.length} letters`);
  return {
    /** Turns the letters, while the row is up. */
    update(dt) {
      if (root.hidden) return;
      t += dt;
      letters.forEach((l, n) => { l.spin = Math.max(0, l.spin - dt); draw(l, n); });
    },
    show(got) {
      clearTimeout(going);
      root.classList.remove('is-whole', 'is-leaving');
      letters.forEach((l, n) => { l.spin = 0; l.canvas.classList.toggle('is-got', Boolean(got[n])); draw(l, n); });
      root.hidden = false;
      say(got);
    },
    take(n, got) {
      if (letters[n]) { letters[n].canvas.classList.add('is-got'); letters[n].spin = SPIN_SECS; }
      say(got);
    },
    /** The event is over: the word, if it is whole, has its moment, and the row goes. */
    finish(whole) {
      if (root.hidden) return;
      root.classList.toggle('is-whole', whole);
      clearTimeout(going);
      going = setTimeout(() => {
        root.classList.add('is-leaving');
        going = setTimeout(() => { root.hidden = true; }, 250);
      }, whole ? HOLD_WHOLE : HOLD_SHORT);
    },
    hide() { clearTimeout(going); root.hidden = true; },
  };
}
