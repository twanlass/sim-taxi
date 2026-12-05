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
// 1.3s all told — it lands after the replay, so on a run of quick wrecks it is the price paid
// every time; a tap anywhere skips straight to the card.
export const IRIS_CLOSE_MS = 620;
export const IRIS_HOLD_MS = 420;
export const IRIS_SHUT_MS = 170;
export const IRIS_BLACK_MS = 90;
export const IRIS_MS = IRIS_CLOSE_MS + IRIS_HOLD_MS + IRIS_SHUT_MS + IRIS_BLACK_MS;

// The circle it holds on, in world units: two crumpled cars side by side are ~6 across, so 4.4
// leaves a margin of road round them without going back to showing the street.
export const IRIS_HOLD_RADIUS = 4.4;
// How far the camera pushes in over the beat, as a multiple of the closing shot's zoom: 26 → ~16.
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
export function createIris({ project, pxPerUnit, size }) {
  const node = document.createElement('div');
  node.id = 'iris';
  node.hidden = true;
  document.body.append(node);

  let spot = null;
  let ms = 0;

  const paint = () => {
    const { width, height } = size();
    const c = project(spot.x, spot.y ?? 0.6, spot.z);
    // Far enough to clear the corner furthest from the centre, wherever on screen the centre is.
    const far = Math.hypot(Math.max(c.x, width - c.x), Math.max(c.y, height - c.y)) + 2;
    const r = irisRadius(ms, far, IRIS_HOLD_RADIUS * pxPerUnit());
    // A hair of soft edge, so the circle is clean on a 1x screen without reading as blurred on a 3x.
    node.style.background = r <= 0.5
      ? '#000'
      : `radial-gradient(circle at ${c.x.toFixed(1)}px ${c.y.toFixed(1)}px, transparent ${r.toFixed(1)}px, #000 ${(r + 1.2).toFixed(1)}px)`;
  };

  // The whole iris is the tap target, like the replay before it: a tap is "I've seen it".
  node.addEventListener('pointerdown', (e) => { e.preventDefault(); if (spot) ms = IRIS_MS; });
  node.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });

  return {
    /** Start closing on world point `{ x, y?, z }`. */
    start(at) {
      spot = at;
      ms = 0;
      node.hidden = false;
      paint();
    },
    /** Advance by `dtMs` of wall time and repaint. Answers true on the frame it has finished. */
    update(dtMs) {
      if (!spot) return false;
      ms = Math.min(IRIS_MS, ms + dtMs);
      paint();
      return ms >= IRIS_MS;
    },
    /** Running (closing, holding or shut), and not yet handed over. */
    active: () => spot !== null && ms < IRIS_MS,
    /** Has run to the end and is holding the screen black. */
    done: () => spot !== null && ms >= IRIS_MS,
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
