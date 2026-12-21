/**
 * The polaroid on the run-end screen: one frame of the ending, copied off the game's own canvas.
 *
 * The canvas is not `preserveDrawingBuffer` (it costs a full-screen copy every frame), so a frame
 * can only be read in the same task that drew it — `grab` is called straight after a
 * `renderFrame()`, the way moveclip.js freezes its stills. It copies a centred square into a small
 * 2D canvas, which is what the card then shows. Small on purpose: the print is ~190 CSS pixels
 * wide at most, and a full-resolution copy of a 3x phone canvas is ~30MB of pixels to throw away.
 *
 * **Which frame.** A grab carries a priority and a lower one never replaces the print already
 * taken, so the shots can be offered in any order and the best one that actually rendered wins
 * (an equal one does replace it: main.js keeps offering the replay's frames until one is far
 * enough past the hit):
 *
 *   - `LIVE` — the live beat's last frame, pulled in on the wreck as the replay cuts in. The
 *     fallback for a replay tapped past before its last cut.
 *   - `REPLAY` — the replay's last and tightest cut, just past the impact, with the fireball at
 *     its biggest. The shot the whole replay is built to land on, so it is the one worth keeping.
 *   - `END` — a bust or a firing, grabbed as the card comes up: there is no single instant to pick
 *     there, and the frame the pull-in ended on is the ending. Also a wreck with no replay.
 *   - `HOLD` — the frame the iris closes down onto (game/iris.js), cropped around its circle. The
 *     card's still (`wide`) is this one whenever the iris got that far: it is the shot the player
 *     was just looking at, pushed in, so the card picks up where the ending left off.
 *
 * **Two shapes.** The polaroid (`?iris=classic`) is a centred square. The still under the title
 * (`wide`, the default since 2026-12-21: Tyler, "still frame the zoom in and place it here below
 * the wreck text") is a 16:10 letterbox — a cut of the game rather than a print — and a grab can
 * name the point to centre it on and how tight to frame (`at`, the iris's own circle).
 */
export const PHOTO = { END: 0, LIVE: 1, REPLAY: 2, HOLD: 3 };

// The square's side as a fraction of the canvas's shorter side. Every ending frames its subject
// in the middle of the screen (the replay centres between the taxi and the impact, the live beat
// and a bust pull in on the taxi), so a centred crop keeps it; the trim loses the empty road at
// the edges that a print this small cannot afford.
const CROP = 0.72;
const SIDE = 360;   // device pixels of the print — ~2x its largest CSS size

// The still: 16:10, ~2x its largest CSS width (300px on a landscape phone).
export const STILL_ASPECT = 1.6;
const STILL_W = 640;
// How tall the still frames the iris's circle, in hold radii: the circle is 2 across, so 2.6 keeps
// a little street above and below the wreck, and at 16:10 the sides show the road it happened on.
const STILL_FRAME = 2.6;
// With no circle to frame (the live beat, a bust drawn without the iris): this much of the
// canvas's height, centred — every ending frames its subject in the middle.
const STILL_CROP = 0.6;

/**
 * The crop for the still, in canvas px: `w`×`h` at 16:10, round `at` (CSS px, with `hold` the
 * iris's radius) or the centre, shrunk to fit and then slid back inside the canvas so it never
 * reads past an edge. Pure, for the checks.
 */
export function stillCrop(cw, ch, scale, at = null) {
  let h = at ? at.hold * STILL_FRAME * scale : ch * STILL_CROP;
  let w = h * STILL_ASPECT;
  const fit = Math.min(1, cw / w, ch / h);
  w *= fit;
  h *= fit;
  const cx = at ? at.x * scale : cw / 2;
  const cy = at ? at.y * scale : ch / 2;
  const x = Math.min(cw - w, Math.max(0, cx - w / 2));
  const y = Math.min(ch - h, Math.max(0, cy - h / 2));
  return { x, y, w, h };
}

export function createSnapshot(source, { wide = false } = {}) {
  let print = null;
  let rank = -1;

  return {
    /**
     * Copy the frame just drawn, unless the print already held was taken at a higher priority.
     * `at` (wide only) centres the still on a point in CSS px and frames `at.hold` around it.
     */
    grab(priority, at = null) {
      if (priority < rank) return false;
      const w = source.width;
      const h = source.height;
      if (!w || !h) return false;
      print ??= document.createElement('canvas');
      const ctx = print.getContext('2d');
      if (wide) {
        // Canvas px per CSS px: the backing store is the CSS size times the render scale.
        const scale = w / (source.clientWidth || w);
        const crop = stillCrop(w, h, scale, at);
        print.width = Math.round(Math.min(STILL_W, crop.w));
        print.height = Math.round(print.width / STILL_ASPECT);
        ctx.drawImage(source, crop.x, crop.y, crop.w, crop.h, 0, 0, print.width, print.height);
      } else {
        const side = Math.round(Math.min(w, h) * CROP);
        print.width = print.height = Math.min(SIDE, side);
        ctx.drawImage(source, (w - side) / 2, (h - side) / 2, side, side, 0, 0, print.width, print.height);
      }
      rank = priority;
      return true;
    },
    /** The print to put on the card, or null if nothing was ever grabbed. */
    photo: () => (rank >= 0 ? print : null),
    /** Play again on the same page (main.js `rerun`): no print held. A new canvas, since the old
     * one may still be drawn on the card that is going away. */
    reset: () => { print = null; rank = -1; },
        /** Which priority the held print was taken at (-1 for none). For the checks. */
    rank: () => rank,
  };
}
