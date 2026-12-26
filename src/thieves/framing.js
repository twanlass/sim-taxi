// The shared camera (Tyler, 2026-12-26: "maybe the camera can zoom and frame the cabs when come
// closer together on screen?"). One picture for everybody: tight on a chase, the whole island when the
// cabs are at opposite ends of it, and never a cab out of frame.
//
// The view never turns, so "what fits" is a rectangle on the screen plane: every point is measured on
// the camera's two ground axes, and the frame is the box round them.
import { RIGHT, UP, VIEW_DIR, VIEW_UP } from '../game/camera.js';

/** How much a unit of ground up-screen is squashed: the sine of the view's elevation. */
export const SQUASH = VIEW_DIR.y;

/** Half-heights of the frame, in world units. The game's own play zoom is 52. */
export const ZOOM_NEAR = 25;
export const ZOOM_FAR = 72;
// Room round the outermost cabs, screen units.
const PAD = 9;
// The strip the score cards cover, as a share of the frame's half-height: a share and not a distance,
// because the cards keep their size on screen however far out the camera is.
export const CARDS = 0.32;
// Seconds of travel counted as part of a cab, so the frame opens up ahead of it.
const LEAD = 0.55;
// A rider or a drop-off this near a cab is part of the scene; further off it is an arrow.
const GOAL_REACH = 34;
// Out faster than in: a cab must never leave the frame, and a quick push in reads as a lurch.
const RATE_OUT = 4.5;
const RATE_IN = 1.3;
const RATE_PAN = 3.6;

const across = (x, z) => x * RIGHT.x + z * RIGHT.z;
const upward = (x, z, y = 0) => (x * UP.x + z * UP.z) * SQUASH + y * VIEW_UP.y;

/** The ground point the camera should stand over, and the half-height that fits `points`. */
export function frameFor(points, aspect) {
  let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
  for (const p of points) {
    const sx = across(p.x, p.z);
    const sy = upward(p.x, p.z);
    x0 = Math.min(x0, sx); x1 = Math.max(x1, sx);
    y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
  }
  const zoom = Math.min(ZOOM_FAR, Math.max(ZOOM_NEAR,
    (y1 - y0 + PAD * 2) / (2 - CARDS), ((x1 - x0) / 2 + PAD) / aspect));
  const cx = (x0 + x1) / 2;
  const cy = ((y0 + y1) / 2 + (zoom * CARDS) / 2) / SQUASH;
  return { x: RIGHT.x * cx + UP.x * cy, z: RIGHT.z * cx + UP.z * cy, zoom };
}

/** What the frame is made of: the cabs with a lead on each, and any goal near enough to one. */
export function framePoints(cabs, goals) {
  const points = [];
  for (const { car, velocity } of cabs) {
    points.push({ x: car.x, z: car.z }, { x: car.x + velocity.x * LEAD, z: car.z + velocity.z * LEAD });
  }
  for (const g of goals) {
    if (cabs.some(({ car }) => Math.hypot(car.x - g.x, car.z - g.z) < GOAL_REACH)) points.push(g);
  }
  return points;
}

/** Whether a ground point is in the frame `view` ({ x, z, zoom }) at `aspect`, and clear of the cards. */
export function inFrame(view, p, aspect) {
  const up = upward(p.x - view.x, p.z - view.z);
  return Math.abs(across(p.x - view.x, p.z - view.z)) <= view.zoom * aspect
    && up >= -view.zoom && up <= view.zoom * (1 - CARDS);
}

/** The eased camera. `view` is what the page hands its controller each frame. */
export function createFraming() {
  const view = { x: 0, z: 0, zoom: ZOOM_FAR };
  return {
    view,
    snap(points, aspect) { Object.assign(view, frameFor(points, aspect)); },
    update(dt, points, aspect) {
      const want = frameFor(points, aspect);
      const pan = 1 - Math.exp(-dt * RATE_PAN);
      view.x += (want.x - view.x) * pan;
      view.z += (want.z - view.z) * pan;
      view.zoom += (want.zoom - view.zoom) * (1 - Math.exp(-dt * (want.zoom > view.zoom ? RATE_OUT : RATE_IN)));
    },
  };
}
