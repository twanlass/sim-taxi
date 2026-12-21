/**
 * The iris-out that closes a run: the screen goes black from the edges in, leaving a circle on
 * whatever ended it — the wreck, the cruiser, the corner a fare ran out on — holds there for a
 * beat while the camera pushes in, and then pinches shut. The run-end card comes up on the black.
 * It replaced the polaroid on the card (Tyler, 2026-12-05); `?iris=classic` is the card with the
 * print and no iris.
 *
 * **A CSS mask, not geometry.** One fixed `<div>` over the canvas whose background is a radial
 * gradient, transparent inside the radius and black outside it: a single full-screen paint per
 * frame with nothing added to the scene, no render target and no shader to compile on the frame a
 * run ends — the frame the page hitches on anyway. It sits at z-index 29, over every HUD piece and
 * under `#run-end` (30), so the card's own fade lands on top of it.
 *
 * **In step with the crash's slow motion.** A wreck's iris closes across the replay's last cut,
 * driven by that cut's playhead in sim time (`track`, from main.js), so it shrinks exactly as slowly
 * as the blast plays at a quarter speed — about 3.4s of wall clock — and reaches the hold as the cut
 * stops. The replay then holds its last frame for the iris's hold and pinch (`lastHold` in
 * game/replay.js) and ends on black. Everything else (a bust, a timeout, a replay tapped past before
 * its last cut) runs the same curve on its own wall clock (`start`/`tick`), at IRIS_CLOSE_MS.
 *
 * **Centred on a world point, every frame.** The camera is still easing in while the circle
 * closes (main.js scales the closing shot's zoom by `zoom()`), so the subject moves on screen; the
 * centre is re-projected through `project` each frame rather than fixed at the start. The hold
 * radius is in **world units** for the same reason — a fixed pixel radius would frame the wreck
 * loosely on a landscape phone and cut both cars in half on a small portrait one.
 *
 * Wall time throughout: the slow-mo ramp has run out by the time the replay hands back, and the
 * iris is a transition rather than part of the world.
 */

// The shape of the beat, in ms. Close onto the subject, hold there, pinch shut, and leave a few
// frames of black so the card fades up out of it rather than over the last frame of the pinch.
// The close is the slow part (Tyler, 2026-12-05: "the zoom in needs to be much slower"): 620ms
// read as a wipe. 1800 is the pace when it runs on its own; on a wreck the replay's slow motion sets
// it instead. A tap anywhere skips straight to the card.
export const IRIS_CLOSE_MS = 1800;
export const IRIS_HOLD_MS = 450;
export const IRIS_SHUT_MS = 200;
export const IRIS_BLACK_MS = 100;
export const IRIS_MS = IRIS_CLOSE_MS + IRIS_HOLD_MS + IRIS_SHUT_MS + IRIS_BLACK_MS;

// The circle it holds on, in world units: two crumpled cars side by side are ~6 across, so 4.4
// leaves a margin of road round them without going back to showing the street.
export const IRIS_HOLD_RADIUS = 4.4;
// How far the camera pushes in over the beat, as a multiple of the closing shot's zoom: 26 → ~16.
// Only when the iris runs on its own clock: over the replay, the replay's cut is already pushing in.
export const IRIS_ZOOM = 0.62;

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeIn = (t) => t * t * t;

/**
 * The radius at `ms` into the beat, given the screen's half-diagonal `far` (the circle that clears
 * every corner from the centre) and the hold radius `hold`, both in px. Pure, for the checks.
 */
export function irisRadius(ms, far, hold) {
  if (ms <= 0) return far;
  if (ms < IRIS_CLOSE_MS) return far + (hold - far) * easeInOut(ms / IRIS_CLOSE_MS);
  const held = ms - IRIS_CLOSE_MS;
  if (held < IRIS_HOLD_MS) {
    // One small breath in the hold rather than a dead stop: the circle settles a few percent tighter
    // through it, so the beat reads as a held look rather than a stall.
    return hold * (1 - 0.06 * Math.sin((held / IRIS_HOLD_MS) * Math.PI * 0.5));
  }
  const shut = held - IRIS_HOLD_MS;
  if (shut < IRIS_SHUT_MS) return hold * 0.94 * (1 - easeIn(shut / IRIS_SHUT_MS));
  return 0;
}

/** The camera's zoom multiplier at `ms` in: eases from 1 to IRIS_ZOOM across the close and the hold. */
export function irisZoom(ms) {
  const t = Math.min(1, Math.max(0, ms / (IRIS_CLOSE_MS + IRIS_HOLD_MS)));
  return 1 + (IRIS_ZOOM - 1) * (1 - (1 - t) ** 2);
}

/**
 * `project(x, y, z)` answers CSS px on the page; `pxPerUnit()` is how many CSS px one world unit
 * measures at the current zoom; `size()` is the viewport as `{ width, height }`.
 */
export function createIris({ project, pxPerUnit, size, onSkip = () => {} }) {
  const node = document.createElement('div');
  node.id = 'iris';
  node.hidden = true;
  document.body.append(node);

  let spot = null;
  let ms = 0;
  let last = 0;
  // Where the last paint put the circle, in CSS px, and the hold radius it was closing to: the
  // still on the run-end card is cropped around exactly this (`frame`).
  const lastPaint = { x: 0, y: 0, hold: 0 };

  const paint = () => {
    const { width, height } = size();
    // A spot may be a getter, for a subject that moves under the iris (the taxi, through the replay).
    const at = typeof spot === 'function' ? spot() : spot;
    const c = project(at.x, at.y ?? 0.6, at.z);
    // Far enough to clear the corner furthest from the centre, wherever on screen the centre is.
    const far = Math.hypot(Math.max(c.x, width - c.x), Math.max(c.y, height - c.y)) + 2;
    const hold = IRIS_HOLD_RADIUS * pxPerUnit();
    const r = irisRadius(ms, far, hold);
    lastPaint.x = c.x;
    lastPaint.y = c.y;
    lastPaint.hold = hold;
    // A hair of soft edge, so the circle is clean on a 1x screen without reading as blurred on a 3x.
    node.style.background = r <= 0.5
      ? '#000'
      : `radial-gradient(circle at ${c.x.toFixed(1)}px ${c.y.toFixed(1)}px, transparent ${r.toFixed(1)}px, #000 ${(r + 1.2).toFixed(1)}px)`;
  };

  // The whole iris is the tap target, like the replay before it: a tap is "I've seen it".
  node.addEventListener('pointerdown', (e) => { e.preventDefault(); if (spot) { ms = IRIS_MS; onSkip(); } });
  node.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });

  return {
    /** Start closing on world point `{ x, y?, z }` (or a function answering one), from open, on its own wall clock. */
    start(at) {
      spot = at;
      ms = 0;
      last = performance.now();
      node.hidden = false;
      paint();
    },
    /**
     * Close as far as `f` (0 open, 1 at the hold) of the close, on world point `at` — the replay's
     * playhead driving it. Never opens back up, and a later `tick` carries on from here.
     */
    track(at, f) {
      if (!spot) { spot = at; node.hidden = false; }
      spot = at;
      ms = Math.max(ms, Math.min(1, Math.max(0, f)) * IRIS_CLOSE_MS);
      last = performance.now();
      paint();
    },
    /** Advance on the wall clock since the last call and repaint. Answers true once finished. */
    tick() {
      if (!spot) return false;
      const now = performance.now();
      ms = Math.min(IRIS_MS, ms + (now - last));
      last = now;
      paint();
      return ms >= IRIS_MS;
    },
    /** Running (closing, holding or shut), and not yet handed over. */
    active: () => spot !== null && ms < IRIS_MS,
    /** Has run to the end and is holding the screen black. */
    done: () => spot !== null && ms >= IRIS_MS,
    /** Closed down onto the subject: in the hold, the pinch, or the black after it. */
    held: () => spot !== null && ms >= IRIS_CLOSE_MS,
    /** The circle as last painted — centre and hold radius in CSS px — or null before the first. */
    frame: () => (spot ? { ...lastPaint } : null),
    /** The closing shot's zoom multiplier for this frame — 1 when not running. */
    zoom: () => (spot ? irisZoom(ms) : 1),
    /** Take it down: the next run starts with the screen clear. */
    reset() {
      spot = null;
      ms = 0;
      node.hidden = true;
      node.style.background = '';
    },
    /** How far in, in ms, for the checks and `__taxi`. */
    elapsed: () => ms,
  };
}
