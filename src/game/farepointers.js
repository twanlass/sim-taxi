import * as THREE from 'three';
import { DEPTH_PER_SCREEN_UNIT, MARKER_OUTLINE_PX } from './camera.js';
import { sliceKnockScale } from './faremarker.js';
import { PIE_SLICES } from '../geometry/diamond.js';

// Off-screen fare pointers.
//
// Arrows that ride the viewport edge, each rotated to point at a fare that has slipped off the
// frame — the map is bigger than the frame on portrait and the player has been panning, so losing
// sight of where to drive costs a beat.
//
// There are two kinds, and two shapes — the drop-off keeps the arrow and a waiting rider is their own
// 3D icon slid to the edge (`edgePie`, below; `?edgepie=classic` is a pin with their pie in it, and
// `?markers=classic` with it arrows for both):
//
//   - **The drop-off**, while a fare is aboard. One arrow, aimed at the ring the taxi is meant to
//     reach. The drop-off no longer floats a marker above the rooftops, so this is the only thing
//     that reports it off-frame.
//   - **Every rider still on the kerb — but only while the seat is free.** One arrow each, aimed at
//     the corner they are standing on.
//     This used to be the [rider-finder chips](riderfinder.js)' job, and the chips did it by
//     answering the question outright: a row of portraits with their own clocks, one tap to
//     dispatch, no need to ever find the pin. That made the whole board readable — and pickable —
//     without looking at the city, which is the opposite of the game. The arrow says *which
//     direction* and *how urgent* and stops there; finding the rider and judging whether they are
//     worth the drive is back to being something the player does on the map.
//
// **The two kinds are exclusive, and that is the whole of the rule.** With a rider aboard there is
// exactly one arrow on screen and it is the drop-off's. An arrow is a *go here*, and a kerbside
// rider is the one thing on the board the player is not allowed to go to while carrying one
// (`markDirected` in game/fares.js refuses the tap) — so a ring of them around the frame is three
// or four invitations to do the one thing the game will not accept, which is what the board's
// [step-back](gameplay.md) is already spending a glow and a bounce to say. Enforced here rather
// than by the caller passing an empty list: it is one rule about arrows, and it belongs with them.
//
// What it costs is real and is the reason it took a playtest to settle: a waiting rider off the
// side of the frame has *no* mark while you are carrying, so their clock is only readable by
// panning to them. Their disc is still on the tarmac at their corner, and the arrow is back the
// instant the seat empties — but on a phone, mid-trip, "off frame" and "invisible" are the same
// thing. It is the deliberate price of the frame saying one thing at a time.
//
// **They wear the fare's colour, which is that rider's clock** (see game/urgency.js) — passed in
// per frame rather than read from a palette, because the thing each one stands in for changes
// colour as the clock drains and an arrow left on a fixed hue would be the one mark on the screen
// disagreeing about how much trouble the player is in. Set through `style.color` against a
// `fill: currentColor` polygon: one property write, and the SVG's own markup stays a shape with no
// colour of its own.
//
// The drop-off's arrow is drawn a little larger than a waiting rider's (`.is-dropoff`). The two
// are otherwise identical, and they have to be told apart: while carrying, three or four arrows can
// be up at once and only one of them is the trip actually under way. Colour cannot carry that —
// colour is already spoken for by the clocks.
//
// ## A tap rides the camera to the mark — on a narrow viewport only
//
// The arrow says *which direction*, and on a phone the only way to act on that was to drag the map
// that way, by hand, guessing when to stop, on a clock that is draining. So a press on one glides
// the camera onto the mark it is pointing at (`onTap`), and the arrow then takes itself down
// because the thing it stood in for is in frame.
//
// **It moves the camera and nothing else.** The chips this replaced dispatched the taxi in the same
// tap, and that is precisely what made the board playable off the HUD without ever looking at the
// city (see above). Snapping the view is not that: the player still has to read the corner, judge
// whether the fare is worth the drive, and tap the pin. What the arrow hands over is the *pan* —
// the part that was never a decision.
//
// It is a deliberate pan, so it keeps the camera (`releaseCameraToPlayer` in main.js) rather than
// peeking and riding home the way a chip tap did: the player asked to look at that corner, and a
// camera that slid back off it a beat later would undo the thing they pressed for. The way home is
// the taxi-finder chip (game/taxifinder.js), which is up 0.4s after the car goes fully off-frame —
// the two affordances are each other's return leg.
//
// Narrow only, for the same reason drag-to-pan and the follow-cams are: above `NARROW_VIEWPORT` the
// whole city is in frame, so nothing is ever off it to point at and there is no pan to save. The
// arrows keep `pointer-events: none` there, which is also what keeps them out of the way of the
// map — an arrow lives at the frame edge, over the canvas, and while it is inert every press on it
// goes to `attachDragPan` and the route band as before.
//
// At z-index 16 it sits *under* the HUD (the pedals and the pause button are 20 and 24), so a thumb
// sliding onto the brake still gets the brake. What it does outrank is the canvas underneath it,
// route band included: a press within ~25px of an arrow belongs to the arrow. That is the cost, and
// it is paid twice — the band is already hardest to grab out at the frame edge, and a *swipe* that
// starts on an arrow does not pan the map either, because a touch pointer is captured to the element
// it landed on and the canvas never sees the rest of the gesture. Four 51px squares against a whole
// frame of map, and the swipe is still there one thumb-width away.
//
// The pool grows on demand and is never shrunk: at most MAX_FARES riders plus one drop-off, so it
// tops out at a handful of 42px divs.

const EDGE_MARGIN = 36;   // px kept clear from the viewport edge, so an arrow lives on the HUD
                          // rather than sliced by it. An arrow is centred on its clamp point, so
                          // this has to stay above half the largest arrow — 21px, the drop-off's
                          // 42 — or the edge cuts the one mark that says where the trip is.

// The viewport's edges are no longer the *usable* edges: with `viewport-fit=cover` the page runs
// under the status bar and the home indicator, and an arrow clamped 36px from the raw edge parks
// itself beneath either one. `env()` is CSS-only, so the values come off the `--safe-*` custom
// properties index.html sets on :root — computed values, so `env()` has already been substituted
// and they read back as plain px. Re-read on resize because rotating the phone moves the notch
// to a side.
const safe = { top: 0, right: 0, bottom: 0, left: 0 };
export function readSafeInsets() {
  const style = getComputedStyle(document.documentElement);
  for (const side of Object.keys(safe)) {
    safe[side] = parseFloat(style.getPropertyValue(`--safe-${side}`)) || 0;
  }
  return safe;
}

// The arrow's art, wrapped so the press dip has something of its own to scale. The wrapper is
// what moves: the arrow div's `transform` is written from JS every frame (the clamp point and the
// rotation), and the individual `scale` property composes *after* that `translate(-50%, -50%)` —
// so scaling the div would scale it about a point half a box away from its centre and the arrow
// would slide as it dipped. The span carries no transform of its own, so its origin is its middle.
// `pointer-events: none` on both, in the stylesheet, so the press has no inner node to hit-test
// onto and `event.target` is the div the listener is on.
const ARROW_SVG = '<span><svg viewBox="-16 -16 32 32"><polygon points="13,0 -9,-10 -4,0 -9,10" /></svg></span>';

// A waiting rider's mark: a round pin with a nub aimed at the corner, and inside it a small pie
// that drains slice by slice with the pie over the rider's head. Its head sits on the div's centre,
// so the per-frame rotation swings the nub round the head and the head itself never moves.
//
// The teardrop is a circle of radius 10 with two tangents meeting at the tip, 15.5 out along +x:
// the tangent points are at acos(10 / 15.5) = 49.8 degrees either side of the axis, so
// (10 cos, 10 sin) = (6.45, 7.64). The large arc runs the long way round through the back.
// The pie (`.pin-pie`) is drawn by `pieWedge` and counter-rotated every frame so it stays upright
// with its first slice at twelve o'clock, whichever way the nub is pointing.
const PIN_SVG = '<span><svg viewBox="-16 -16 32 32">'
  + '<path class="pin-body" d="M15.5 0 L6.45 7.64 A10 10 0 1 1 6.45 -7.64 Z" />'
  + '<circle class="pin-well" r="6.6" />'
  + '<g class="pin-face"><path class="pin-pie" /></g>'
  + '</svg></span>';
// Radius of the pie inside the well — 0.9 of dark ring left round it at a full clock, so a full
// pie still reads as a pie in a pin rather than a pin with no hole in it.
const PIN_PIE_R = 5.7;

// `?markers=classic`: every off-screen mark is the arrow, the drop-off's only a size up — the way
// they were before a waiting rider got a pin of their own (Tyler, 2026-12-05: "different shaped
// off screen markers for potential pickups and a dropoff. For dropoff the arrow works.").
const CLASSIC_MARKERS = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('markers') === 'classic';

// A waiting rider's pin comes down the moment the rider is **on screen at all**, not once their
// disc is inside the arrows' band. The band is where an arrow is *parked* — 72px in, under Joystick
// mode, to clear the thumbs — and using it as the test for "can the player see this" left a pin
// sitting beside a rider standing in plain view at the top of the frame, and beside one stood next
// to the stick (Tyler, 2026-12-23: "Don't show the marker when the rider is visible on screen").
// So the test is the frame itself, less the hardware's corners, less `RIDER_SEEN_INSET`: about the
// disc's own radius at play zoom (2.25 units at ~7.7px a unit), so a rider counts as seen once their
// disc is, rather than once a sliver of it is. The drop-off keeps the band — its ring is the only
// mark of the trip, and the arrow there is what says which one it is.
//
// What it gives up: a rider right at the top edge can have the pie over their head cut off by the
// frame, and the pin was the one other place that clock was drawn. Their disc still wears the
// clock's colour, which is the urgency read the pie's slices only refine. `?pinhide=classic` keeps
// the band for riders too.
const RIDER_SEEN_INSET = 16;

// ## The edge pie (default since 2026-12-23; `?edgepie=classic` is the flat pin)
//
// A waiting rider out of frame keeps **their own 3D pie**, slid to the frame edge, with a small
// arrow beside it aimed at their corner (no arrow since 2026-12-26, `EDGE_ARROW` below) (Tyler: "the 3d pie with a separate arrow element … seamlessly
// transition from the marker pie to the rider pie"). There is no second clock to hand over to: the
// crystal over the rider's head *is* the edge mark, moved. Each frame its resting point is projected,
// clamped into the band the pointers park in, and the difference unprojected back into a world
// offset (`marker.setShift`) — so the moment the resting point is inside the band the offset is zero
// and the pie is over the rider's head, and the glide between is just the clamp letting go.
//
// Two things ride the same offset so the hand-off has no seam:
//   - **It comes toward the camera** (`edgePieLift`). Under the orthographic camera that changes
//     nothing on screen, and it is what stops a pie parked on the edge from going behind whatever
//     building stands at that pixel — it is depth-tested like the rest of the city.
//   - **It is resized to the arrow** at the edge: `EDGE_PIE_PX` across, the arrow's own 32px, so
//     the pie and the arrow read as one small mark rather than a big clock with a tag on it
//     (Tyler, 2026-12-23: "the pies are too big … scaled down to match the arrow when off screen";
//     the first cut grew it 1.5x). Measured on screen every frame, since zoom changes the pie's size.
//
// Both ramp in over the first `EDGE_PIE_RAMP_PX` of offset, so neither steps.
//
// The arrow is its own small element at the pie's rim, pointing from the pie to the rider's disc. It
// fades on the rider's disc rather than on the pie: it is the "which way", and once the rider is in
// frame (`RIDER_SEEN_INSET`) there is no way left to point. A pie still shifted at that moment — a
// rider at the very top edge, whose head is cut off — stays on screen as the clock, which is the gap
// the hide rule alone could not close.
const EDGE_PIE = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('edgepie') !== 'classic';
// **No arrow beside it** (Tyler, 2026-12-26: "off screen marker I think needs to change to use the icon
// + color; prob doesn't need to arrow either"). The icon parks on the side of the frame nearest its
// rider and slides along it, so where it sits is already the direction. The div stays, empty and
// centred on the icon, as the thing a thumb lands on where a press pans the camera (`can-tap`).
// The bank's rider is the exception: nothing stands over them in the world, so with no arrow they
// would have no edge mark at all. `?edgearrow=classic` puts the arrow back on every rider.
const EDGE_ARROW = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('edgearrow') === 'classic';
// With no arrow outside it the icon parks nearer the glass than Joystick mode's 72px: that far in, on
// its own, it read as a rider standing on whatever street was under it. 30px is half the icon and a
// little air. The top keeps clear of the cash, the shift bar and the pause button.
const EDGE_ICON_MARGIN = 30;
const EDGE_ICON_TOP = 64;
// The sides are measured from the glass, not from the safe area. Held sideways an iPhone reports 62px
// of inset on *both* sides, which put the icon 92px in: over the fog on a side of the map, a green head
// with no street under it, reported as a rogue marker (Tyler, 2026-12-26). Only one side has the
// camera cutout, and only across the middle of it, so the icon steps in for those rows alone
// (`cutoutStep`). The top and bottom keep their insets: the HUD and the home bar are really there.
const CUTOUT_GAP = 22;         // px past the cutout's end before the icon may be on the glass: half of it and air
const CUTOUT_EASE = 40;        // rows over which it steps in, so it slides round rather than jumping
const CUTOUT_CLEAR = 10;       // px in from the safe inset where it stands beside the cutout
/** Half the cutout's length down the side: a Dynamic Island's (insets of 59 and up), else a notch's. */
const cutoutHalf = (inset) => (inset > 55 ? 63 : 105);
/**
 * How far from the glass an icon's centre stands on a side with the cutout, at row `y` of `h`.
 * EDGE_ICON_MARGIN clear of the cutout, just inside the safe area beside it.
 */
export function cutoutStep(y, h, inset) {
  if (inset <= 0) return EDGE_ICON_MARGIN;
  const past = (Math.abs(y - h / 2) - cutoutHalf(inset) - CUTOUT_GAP) / CUTOUT_EASE;
  const t = Math.min(1, Math.max(0, 1 - past));
  return EDGE_ICON_MARGIN + (inset + CUTOUT_CLEAR - EDGE_ICON_MARGIN) * t * t * (3 - 2 * t);
}
/** Which side the cutout is on, held sideways: 'left', 'right', or null upright. */
function cutoutSide() {
  const angle = window.orientation ?? window.screen?.orientation?.angle ?? 0;
  if (angle === 90) return 'left';
  return angle === -90 || angle === 270 ? 'right' : null;
}
const EDGE_PIE_LIFT = 60;      // world units toward the camera at full offset, over the ground at that pixel
/**
 * How far toward the camera a slid pie comes. `ramp` is 0 to 1 over the first of the slide; `down` is
 * how far down the frame it was slid, in world units of screen height.
 *
 * Sliding along the screen keeps the rider's own depth, and the ground at the top of the frame is
 * nearer the camera than the ground a far rider stands on, by DEPTH_PER_SCREEN_UNIT for every unit
 * slid down. A flat 60 ran out about 39 units past the frame: with the taxi at the near corner of the
 * map every rider across it was parked *under the street*, and no mark showed at all (Tyler,
 * 2026-12-29). So the slide's own depth is paid back first, and the 60 is on top of it. Slid up or
 * sideways there is nothing to pay: the ground there is as far away or farther.
 */
export const edgePieLift = (ramp, down) => EDGE_PIE_LIFT * ramp + DEPTH_PER_SCREEN_UNIT * Math.max(0, down);
const EDGE_PIE_PX = 32;        // the pie's diameter on the edge, in px: the arrow's size (.is-edge)
const EDGE_PIE_RAMP_PX = 36;   // offset over which the lift and the growth come in
const EDGE_ARROW_FADE_PX = 24; // how far past RIDER_SEEN_INSET the disc goes before the arrow is solid
const EDGE_ARROW_GAP = 6;      // px between the pie's rim and the arrow's centre, past half the arrow
// **The farther the rider, the smaller their edge mark** (Tyler, 2026-12-26: "when multiple riders are
// available it's hard to tell who's closest by looking at just the off screen marker"). The pie and its
// arrow go from full size at EDGE_NEAR to EDGE_FAR_SCALE of it at EDGE_FAR, linearly. Distance is
// |dx| + |dz| from the taxi, which is what the streets charge, and it moves smoothly where a routed
// length would step at every junction. Measured on the ground rather than ranked, so two riders about
// as far off look about the same. It cannot be confused with the 75% pie of a rider who can't be taken
// (BACKGROUND_SCALE, game/faremarker.js): that is only while the seat is full, when no rider has an
// edge mark. `?edgesize=classic` draws every one at full size.
const EDGE_NEAR = 40;          // two blocks: about where a rider first drops out of frame
const EDGE_FAR = 120;          // six blocks
const EDGE_FAR_SCALE = 0.6;    // 32px down to 19: any smaller and the pie's slices stop reading
// Size alone was not enough (Tyler, 2026-12-26: "maybe vibrancy or opacity too?"), so the mark turns
// see-through on the same distance, down to 55%. Draining the colour toward grey was tried beside it:
// the black outline carries most of the mark at this size and stayed at full strength, and an orange
// clock went the colour of the road. Fading keeps the hue, which is the clock.
const EDGE_FAR_FADE = 0.45;
const EDGE_SIZE = typeof window === 'undefined'
  || new URLSearchParams(window.location.search).get('edgesize') !== 'classic';
// **The drop-off's arrow stays out from under the thumbs** (2026-12-29: on an iPhone it parked under the
// gas and the brake). The 72px band clears the glass and not the controls, which stand 100px deep in
// the two bottom corners, so each corner of the band is cut off by a straight line: from beside the
// boost arc over the gas to left of the brake, and from over the stick to right of it. The arrow slides
// along that line on the same ray from the middle, so it never jumps and still points true.
const CONTROL_CLEAR = 35;      // half the drop-off's 62px arrow, and air
const ARC_OVER_GAS = 23;       // px the boost arc stands over the gas (`itemSlot` in the native HUDLayout)
const CUT_RUN = 116;           // px out past the brake or the stick along the bottom, which keeps the slope off both
const ROW_RUN = 90;           // px the line past the end of what is aboard takes to come down
/** The cut corners of a band: `gas`, `brake` and `stick` are resting rects ({ left, right, top }), or null. */
export function controlCuts({ minX, maxX, maxY, cx, cy }, { gas, brake, stick, aboard = null }) {
  const cuts = [];
  // Never as high as the middle, where the ray starts: a phone 320 high has no room for the whole gap.
  const over = (top) => Math.max(cy + 8, top - CONTROL_CLEAR);
  if (gas && brake) cuts.push({ ax: maxX, ay: over(gas.top - ARC_OVER_GAS), bx: brake.left - CUT_RUN, by: maxY });
  if (stick) cuts.push({ ax: minX, ay: over(stick.top), bx: stick.right + CUT_RUN, by: maxY });
  const kept = cuts.filter((c) => c.ay < c.by);
  // Whoever and whatever is aboard, right of the stick: over the row, then down past the end of it. A row that ends right
  // of the middle is level all the way across: a line going down from there lies along the rays, and the arrow jumped 136px.
  if (aboard) {
    const y = over(aboard.top);
    const x = aboard.right + CONTROL_CLEAR;
    if (y < maxY) kept.push({ ax: minX, ay: y, bx: maxX, by: y, and: x < cx ? { ax: x, ay: y, bx: x + ROW_RUN, by: maxY } : null });
  }
  return kept;
}
/** How much of the ray from (cx, cy) by (rx, ry) is left before it meets a cut, 0 to 1. */
export function clipToCuts(cx, cy, rx, ry, cuts) {
  // The stretch of the ray that is below a line: [where it goes under, where it comes out].
  const below = ({ ax, ay, bx, by }) => {
    const down = Math.sign(bx - ax);
    const past = (x, y) => ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) * down;
    const from = past(cx, cy);
    const to = past(cx + rx, cy + ry);
    const meets = from / (from - to);
    if (from >= 0) return to >= 0 ? [0, 1] : [0, meets];
    return to > 0 ? [meets, 1] : [1, 1];
  };
  let t = 1;
  for (const cut of cuts) {
    const [into, out] = below(cut);
    // A cut of two lines (`and`) is what is below both.
    const [into2, out2] = cut.and ? below(cut.and) : [0, 1];
    if (Math.max(into, into2) < Math.min(out, out2)) t = Math.min(t, Math.max(into, into2));
  }
  return t;
}
/** How see-through an edge mark is for a rider `d` street-units away, 0 up to EDGE_FAR_FADE. */
export const edgeFadeFor = (d) => (EDGE_FAR_FADE * (1 - edgeSizeFor(d))) / (1 - EDGE_FAR_SCALE);
/** Size of an edge mark for a rider `d` street-units from the taxi, 1 down to EDGE_FAR_SCALE. */
export function edgeSizeFor(d) {
  if (!EDGE_SIZE) return 1;
  const t = Math.min(1, Math.max(0, (d - EDGE_NEAR) / (EDGE_FAR - EDGE_NEAR)));
  return 1 + (EDGE_FAR_SCALE - 1) * t;
}
const PIE_WORLD_R = 1.2;       // geometry/diamond.js PIE_R, for the pie's rim on screen
// Two riders off in nearly the same direction clamp to nearly the same spot on the band, and their
// pies and arrows stack into one mark with a double edge (Tyler, 2026-12-24: "Need to visually
// separate two off screen rider markers"). So the parked pies are spread along the band: each one's
// place is a distance round the band's perimeter, and any run of them closer than `EDGE_PIE_SEP`
// is laid out at exactly that spacing about the run's own middle (`spreadAlongBand`). It is
// continuous — a pair just at the spacing is moved by nothing, so they ease apart rather than jump —
// and order-free: two pies crossing swap places through a point where both stand still.
// 48px is the pie's 32 plus room for the arrows, which point outward past the edge and so mostly
// stand off the band rather than along it.
const EDGE_PIE_SEP = 48;

/**
 * Spread parked pies along the band. `items` carry `px`/`py` on the band's rectangle (and `off`,
 * how far the clamp moved them; a pie at 0 is over its rider and takes no part). Moves them in place.
 */
export function spreadAlongBand(items, minX, maxX, minY, maxY, sep = EDGE_PIE_SEP) {
  const W = maxX - minX;
  const H = maxY - minY;
  const P = 2 * (W + H);
  if (W <= 0 || H <= 0) return;
  // Clockwise from the top-left corner. A clamped point is on one side of the rectangle by
  // construction; the nearest side is taken so a point on a corner reads the same either way.
  const along = (x, y) => {
    const dTop = Math.abs(y - minY); const dRight = Math.abs(x - maxX);
    const dBottom = Math.abs(y - maxY); const dLeft = Math.abs(x - minX);
    const m = Math.min(dTop, dRight, dBottom, dLeft);
    if (m === dTop) return x - minX;
    if (m === dRight) return W + (y - minY);
    if (m === dBottom) return W + H + (maxX - x);
    return 2 * W + H + (maxY - y);
  };
  const place = (t) => {
    const u = ((t % P) + P) % P;
    if (u < W) return [minX + u, minY];
    if (u < W + H) return [maxX, minY + (u - W)];
    if (u < 2 * W + H) return [maxX - (u - W - H), maxY];
    return [minX, maxY - (u - 2 * W - H)];
  };
  const parked = items.filter((it) => it.off >= 0.01).map((it) => ({ it, t: along(it.px, it.py) }));
  if (parked.length < 2) return;
  parked.sort((a, b) => a.t - b.t);
  // The perimeter is a loop and `t` starts at its top-left corner, so two pies either side of that
  // corner are neighbours a whole lap apart. Start counting from the widest gap instead.
  let first = 0;
  let widest = parked[0].t + P - parked[parked.length - 1].t;
  for (let i = 1; i < parked.length; i++) {
    const gap = parked[i].t - parked[i - 1].t;
    if (gap > widest) { widest = gap; first = i; }
  }
  for (const p of parked.splice(0, first)) parked.push({ it: p.it, t: p.t + P });
  // Runs closer than `sep`, merged until none overlap: each laid out at `sep` about its mean.
  let runs = parked.map((p) => ({ members: [p], mean: p.t }));
  for (let merged = true; merged;) {
    merged = false;
    for (let i = 0; i + 1 < runs.length; i++) {
      const a = runs[i]; const b = runs[i + 1];
      const aEnd = a.mean + ((a.members.length - 1) / 2) * sep;
      const bStart = b.mean - ((b.members.length - 1) / 2) * sep;
      if (bStart - aEnd < sep) {
        const members = a.members.concat(b.members);
        runs.splice(i, 2, { members, mean: members.reduce((sum, p) => sum + p.t, 0) / members.length });
        merged = true;
        break;
      }
    }
  }
  for (const run of runs) {
    if (run.members.length < 2) continue;
    run.members.forEach((p, k) => {
      [p.it.px, p.it.py] = place(run.mean + (k - (run.members.length - 1) / 2) * sep);
    });
  }
}
const CLASSIC_PIN_HIDE = typeof window !== 'undefined'
  && new URLSearchParams(window.location.search).get('pinhide') === 'classic';

/** The pie as a path: `slices` of `total`, clockwise from twelve o'clock, in the pin's viewBox. */
export function pieWedge(slices, total = PIE_SLICES, r = PIN_PIE_R) {
  if (slices <= 0) return '';
  if (slices >= total) return `M0 ${-r} A${r} ${r} 0 1 1 0 ${r} A${r} ${r} 0 1 1 0 ${-r} Z`;
  const a = (slices / total) * 2 * Math.PI;
  const x = (r * Math.sin(a)).toFixed(3);
  const y = (-r * Math.cos(a)).toFixed(3);
  return `M0 0 L0 ${-r} A${r} ${r} 0 ${slices / total > 0.5 ? 1 : 0} 1 ${x} ${y} Z`;
}

// The nudge's phase step between pooled slots, in seconds: the period (1.3s, `fare-pointer-nudge` in
// index.html) times the golden ratio's fraction, so however many arrows are up no two land on the
// same beat and none sits exactly half a beat off another (which reads as a see-saw, not a glance).
const NUDGE_PHASE_STEP = 1.3 * 0.618;

// How far a finger may smear and still be a tap, in px. The same 8 as `PAN_SLOP` in game/camera.js
// — every selection on a phone lands with 2-4px of travel — and it is here for a reason that is
// specific to a pointer the element *keeps*: see the press handler below.
const TAP_SLOP = 8;

// The slice knock, carried to the arrow: when the pie over a rider steps down an eighth, the arrow
// standing in for it off-frame knocks on the same beat at the same strength (`sliceKnockScale` in
// game/faremarker.js — quiet early, loud on the last three slices). Same length as the crystal's
// kick envelope, peaking early, so the two read as one gesture.
//
// It **replaces** the nudge for its 0.36s rather than adding to it. A script animation sits above
// a CSS one in the effect stack, and its start and end keyframes are left implicit, so it lifts
// off whatever the nudge is showing at that instant and hands back to it where the nudge has got
// to — no jump, and no swell on top of a swell. `?slicepulse=classic` and Reduce Motion skip it
// (the marker gives no knocks to follow).
const KNOCK_MS = 360;
const KNOCK_PEAK_AT = 0.3;

/**
 * @param onTap     (x, z) => void — a press on an arrow, handed the world point it was aiming at.
 *                  main.js glides the camera there. Omit it and the arrows stay decorative.
 * @param tappable  whether a press does anything *right now* — `isNarrow`, re-read every frame so
 *                  a resize flips it without a reload, the same way every other narrow-only
 *                  affordance is gated. See the header.
 */
export function createFarePointers({ camera, pinLocation, viewport = null, onTap = null,
  tappable = () => false, edgeMargin = EDGE_MARGIN }) {
  const host = document.getElementById('fare-pointers');
  if (!host) return { update: () => {} };
  // The arrow's outline weight, from the one constant every marker is outlined by. A CSS variable
  // read by a `non-scaling-stroke`, so it is screen px whatever size the arrow is drawn at — the
  // drop-off's larger arrow and the press dip included. Written on the root rather than on the host
  // because the speech tags (the quest "!", the white "…") read it too.
  document.documentElement.style.setProperty('--marker-outline', `${MARKER_OUTLINE_PX}px`);

  readSafeInsets();
  window.addEventListener('resize', readSafeInsets);
  // `?arrowpulse=classic`: the arrows hold still, as they did before the nudge. Read here rather
  // than at module scope, which the headless suite imports with no `window`.
  host.classList.toggle('no-nudge',
    new URLSearchParams(window.location.search).get('arrowpulse') === 'classic');

  const projected = new THREE.Vector3();
  const unprojected = new THREE.Vector3();
  const viewDir = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  // Markers this module slid on the last frame, so one it stops being handed (picked up, expired,
  // the seat filled) goes back over its rider instead of staying parked on the edge.
  let shifted = new Set();
  // Where the pedals and the stick stand, read twice a second: they come and go with the controls' settings.
  let controls = { gas: null, brake: null, stick: null, aboard: null };
  let controlsAge = 0;
  let shiftedNow = new Set();

  // Whether a press on an arrow does anything, and the single source for it: the same boolean sets
  // the host class the stylesheet reads (which is what actually lets a thumb land on one) and
  // guards the handler below. Two copies of this rule is how one of them ends up stale.
  let interactive = false;

  // One arrow per pool slot, each remembering the last hex written to it: a colour that only steps
  // four times over a clock shouldn't be a style write on every frame the arrow is up.
  const arrows = [];
  function arrowAt(index) {
    if (arrows[index]) return arrows[index];
    const el = document.createElement('div');
    el.className = 'fare-pointer';
    el.hidden = true;
    el.innerHTML = ARROW_SVG;
    // A negative delay starts the loop part-way through rather than holding the arrow still first.
    el.style.setProperty('--nudge-delay', `${(-index * NUDGE_PHASE_STEP).toFixed(3)}s`);
    host.appendChild(el);
    // `atX`/`atZ` rather than the point `pinLocation` handed back: one pooled div answers for a
    // different fare from one frame to the next, so the destination has to be read at press time.
    // A listener closed over whoever held the slot when it was created would ride the camera to a
    // rider who was picked up two blocks ago.
    const arrow = { el, painted: null, dropoff: null, atX: 0, atZ: 0, aimed: false,
      marker: null, knocks: 0, pin: false, face: null, pie: -1, edge: false };
    // Not a `<button>`, and the host keeps its `aria-hidden`: a focusable control inside an
    // aria-hidden subtree is one a keyboard can reach and a screen reader cannot describe (the
    // same trap `taxifinder.js` spends a `disabled` on avoiding). This is a redundant affordance —
    // the rider's own pin is still on the map, and the arrow only exists on a viewport where the
    // map can be dragged — so it stays a decoration that happens to answer a thumb.
    //
    // A `pointerdown`/`pointerup` pair rather than `click`, for two reasons that both come back to
    // this being a bare div on an iPhone. WebKit only synthesises a click on a non-interactive
    // element that passes its own "is this clickable" test — a listener plus `cursor: pointer`
    // satisfies it today, but it is a heuristic and this is the one platform the game has to work
    // on. And the pair is explicit about what a press *is*: the pointer is the whole gesture, and
    // nothing here has to guess.
    //
    // The pairing is load-bearing in both directions. A bare `pointerup` would answer a drag that
    // began on the map and happened to finish over an arrow. And the travel test is not belt and
    // braces: a touch pointer is *implicitly captured* to the element its `pointerdown` landed on,
    // so a finger that presses an arrow and then slides away still delivers its `pointerup` here,
    // and without the slop check sliding off an arrow would ride the camera anyway — the one
    // gesture a player makes to mean "no".
    //
    // The dip that reports the press is a class rather than `:active`, and here that is not the
    // usual reason (a press sliding between two controls — see the pedals in index.html) but the
    // same implicit capture: `:active` stays pinned to this element for as long as the finger is
    // down, wherever it has gone, so an arrow abandoned mid-press would sit there looking pressed
    // and then do nothing on release. `hold(false)` on the frame the travel passes the slop makes
    // the dip mean exactly what the release will do.
    let press = null;
    const hold = (on) => el.classList.toggle('is-held', on);
    el.addEventListener('pointerdown', (event) => {
      // Single finger only, the same rule the map's drag and the route band both keep: a second
      // touch belongs to a pinch.
      press = event.isPrimary ? { x: event.clientX, y: event.clientY } : null;
      hold(Boolean(press));
    });
    const travelled = (event) => press
      && Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP;
    el.addEventListener('pointermove', (event) => { if (travelled(event)) hold(false); });
    el.addEventListener('pointerup', (event) => {
      // Read *before* the press is cleared: `travelled` measures against `press`, so nulling it
      // first turns the slop test into a constant false and every abandoned press acts.
      const from = press;
      const slid = travelled(event);
      press = null;
      hold(false);
      if (!from || !event.isPrimary || slid) return;
      if (!interactive || el.hidden || !arrow.aimed || !onTap) return;
      onTap(arrow.atX, arrow.atZ);
    });
    el.addEventListener('pointercancel', () => { press = null; hold(false); });
    arrows[index] = arrow;
    return arrow;
  }

  /** The steering stick's layout at rest. `offset*` rather than a client rect: a press scales the pedals and the HUD's entrance slides them. */
  function readControls() {
    const on = document.body.classList.contains('steer-stick');
    const box = (id) => {
      const el = on ? document.getElementById(id) : null;
      return el?.offsetWidth ? { left: el.offsetLeft, right: el.offsetLeft + el.offsetWidth, top: el.offsetTop } : null;
    };
    // The riders' disc and the loads' (game/ridechip.js, game/loaddiscs.js), heads and all.
    const row = () => {
      const up = document.querySelectorAll('#ride-chip.is-on, #cargo-chip.is-on');
      const dock = document.getElementById('cargo-dock');
      if (!up.length || !dock?.offsetWidth) return null;
      const ends = [...up].map((el) => [dock.offsetLeft + el.offsetLeft + el.offsetWidth, dock.offsetTop + el.offsetTop - 12]);
      return { right: Math.max(...ends.map((e) => e[0])), top: Math.min(...ends.map((e) => e[1])) };
    };
    controls = { gas: box('boost'), brake: box('brake'), stick: box('stick'), aboard: on ? row() : null };
  }

  /**
   * Aim one arrow at a world point, or hide it if that point is comfortably in frame.
   *
   * @returns true if the arrow ended up on screen
   */
  function aim(arrow, world, color, isDropoff) {
    // The frame the renderer actually draws — `window.inner*` stops short of it on an installed
    // iOS app (see util/viewport.js), and an arrow clamped to the short edge floats mid-screen.
    const w = viewport ? viewport.width() : window.innerWidth;
    const h = viewport ? viewport.height() : window.innerHeight;
    // Aimed at the mark on the road — the drop-off ring, or the disc under the rider's feet. Both
    // sit on the tarmac; the crystal over a rider's head is not what the arrow stands in for.
    projected.set(world.x, 0.1, world.z).project(camera);
    const sx = (projected.x * 0.5 + 0.5) * w;
    const sy = (-projected.y * 0.5 + 0.5) * h;

    // The band the arrow may live in: the viewport, less the hardware's corners, less the margin.
    const minX = safe.left + edgeMargin;
    const maxX = w - safe.right - edgeMargin;
    // ...and less whatever hangs under the shift bar just now (`world.top`: the letter hunt's word).
    const minY = safe.top + Math.max(edgeMargin, world.top ?? 0);
    const maxY = h - safe.bottom - edgeMargin;

    // Fully on-screen with a small margin: the marker itself is visible, no arrow needed. A waiting
    // rider is measured against the frame rather than the band (`RIDER_SEEN_INSET`, above).
    const seenIn = isDropoff || CLASSIC_PIN_HIDE ? edgeMargin : RIDER_SEEN_INSET;
    if (sx >= safe.left + seenIn && sx <= w - safe.right - seenIn
      && sy >= safe.top + seenIn && sy <= h - safe.bottom - seenIn) {
      arrow.el.hidden = true;
      arrow.aimed = false;
      return false;
    }
    arrow.el.hidden = false;
    arrow.atX = world.x;
    arrow.atZ = world.z;
    arrow.aimed = true;

    if (arrow.edge) {
      // This pooled div was an edge pie's arrow: back to whatever the kind below asks for.
      arrow.edge = false;
      arrow.el.classList.remove('is-edge', 'is-bare');
      arrow.el.style.opacity = '';
      arrow.el.style.removeProperty('--edge-pad');
      arrow.el.innerHTML = ARROW_SVG;
      arrow.pin = false;
      arrow.face = null;
      arrow.dropoff = null;
    }
    if (arrow.dropoff !== isDropoff) {
      arrow.dropoff = isDropoff;
      arrow.el.classList.toggle('is-dropoff', isDropoff);
      // One pooled div answers for the drop-off on one trip and a rider on the next, so the art
      // follows the kind. A swap is an innerHTML write, and it happens once per pickup or drop.
      const pin = !isDropoff && !CLASSIC_MARKERS;
      if (pin !== arrow.pin) {
        arrow.pin = pin;
        arrow.el.innerHTML = pin ? PIN_SVG : ARROW_SVG;
        arrow.el.classList.toggle('is-pin', pin);
        arrow.face = pin ? arrow.el.querySelector('.pin-face') : null;
        arrow.pie = -1;
      }
    }
    if (color) {
      const hex = `#${color.getHexString()}`;
      if (hex !== arrow.painted) {
        arrow.painted = hex;
        arrow.el.style.color = hex;
      }
    }

    // Clamp along the line from the viewport centre to the projected point, so the arrow sits
    // where the marker would exit the frame. The distance to each edge is asymmetric now — the
    // safe band is not centred on the viewport — so the reach depends on the direction of travel.
    const cx = w / 2;
    const cy = h / 2;
    const dx = sx - cx;
    const dy = sy - cy;
    const reachX = dx > 0 ? maxX - cx : cx - minX;
    const reachY = dy > 0 ? maxY - cy : cy - minY;
    // Guard the divide when the projected point coincides with the centre.
    const scale = Math.min(
      Math.abs(dx) > 0.001 ? reachX / Math.abs(dx) : Infinity,
      Math.abs(dy) > 0.001 ? reachY / Math.abs(dy) : Infinity,
    );
    const clip = isDropoff ? clipToCuts(cx, cy, dx * scale, dy * scale, controlCuts({ minX, maxX, maxY, cx, cy }, controls)) : 1;
    const px = cx + dx * scale * clip;
    const py = cy + dy * scale * clip;
    const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;

    arrow.el.style.left = `${px}px`;
    arrow.el.style.top = `${py}px`;
    arrow.el.style.transform = `translate(-50%, -50%) rotate(${angleDeg.toFixed(2)}deg)`;
    // The pie stands still while the nub swings: undo the div's rotation on the face alone.
    if (arrow.face) arrow.face.setAttribute('transform', `rotate(${(-angleDeg).toFixed(2)})`);
    return true;
  }

  /**
   * The edge pie for one waiting rider: slide their crystal into the band and stand the arrow at
   * its rim. See the header.
   *
   * @returns true if the arrow ended up on screen
   */
  function frameBand() {
    const w = viewport ? viewport.width() : window.innerWidth;
    const h = viewport ? viewport.height() : window.innerHeight;
    const side = EDGE_ARROW ? edgeMargin : Math.min(edgeMargin, EDGE_ICON_MARGIN);
    const top = EDGE_ARROW ? edgeMargin : EDGE_ICON_TOP;
    if (!EDGE_ARROW) {
      return { w, h, minX: side, maxX: w - side, cutout: cutoutSide(),
        minY: safe.top + top, maxY: h - safe.bottom - side };
    }
    return { w, h, minX: safe.left + side, maxX: w - safe.right - side,
      minY: safe.top + top, maxY: h - safe.bottom - side };
  }

  /**
   * The crystal's resting point, clamped into the band axis by axis, so it slides along the edge
   * nearest to where it really is as the camera pans rather than swinging round the centre. The
   * first half of `edgePie`, split out so every rider's pie is placed before `spreadAlongBand`.
   */
  function edgeClamp(fare, band) {
    const a = fare.slot.marker.anchorPoint();
    projected.copy(a).project(camera);
    const sx = (projected.x * 0.5 + 0.5) * band.w;
    const sy = (-projected.y * 0.5 + 0.5) * band.h;
    const px = Math.min(band.maxX, Math.max(band.minX, sx));
    const py = Math.min(band.maxY, Math.max(band.minY, sy));
    return { a, z: projected.z, sx, sy, px, py, off: Math.hypot(px - sx, py - sy) };
  }

  /** The parked icon round the camera cutout, after the spread (`cutoutStep`). */
  function clearCutout(placed, band) {
    if (band.cutout === 'left') placed.px = Math.max(placed.px, cutoutStep(placed.py, band.h, safe.left));
    if (band.cutout === 'right') placed.px = Math.min(placed.px, band.w - cutoutStep(placed.py, band.h, safe.right));
  }

  function edgePie(arrow, fare, world, color, band, placed, size, fade) {
    const marker = fare.slot.marker;
    const { w, h } = band;
    const { a, sx, sy, px, py } = placed;
    // Measured after the spread, so a pie pushed along the band grows into its edge size too.
    const off = Math.hypot(px - sx, py - sy);
    const ramp = Math.min(1, off / EDGE_PIE_RAMP_PX);
    // The pie's rim on screen at its natural size, measured rather than assumed: zoom changes it.
    camRight.setFromMatrixColumn(camera.matrixWorld, 0);
    unprojected.copy(a).addScaledVector(camRight, PIE_WORLD_R).project(camera);
    const naturalRim = Math.max(1, Math.abs((unprojected.x * 0.5 + 0.5) * w - sx));
    const edgeScale = (EDGE_PIE_PX * size) / 2 / naturalRim;
    const scale = 1 + (edgeScale - 1) * ramp;
    if (off < 0.01) {
      marker.setShift(0, 0, 0, 1);
    } else {
      unprojected.set((px / w) * 2 - 1, -((py / h) * 2 - 1), placed.z).unproject(camera).sub(a);
      camera.getWorldDirection(viewDir);
      const down = ((py - sy) / h) * ((camera.top - camera.bottom) / camera.zoom);
      unprojected.addScaledVector(viewDir, -edgePieLift(ramp, down));
      marker.setShift(unprojected.x, unprojected.y, unprojected.z, scale, fade * ramp);
      shiftedNow.add(marker);
    }

    // The arrow: from the pie to the disc, faded on how far the disc is out of frame.
    projected.set(world.x, 0.1, world.z).project(camera);
    const dx = (projected.x * 0.5 + 0.5) * w;
    const dy = (-projected.y * 0.5 + 0.5) * h;
    const out = Math.max(
      safe.left + RIDER_SEEN_INSET - dx, dx - (w - safe.right - RIDER_SEEN_INSET),
      safe.top + RIDER_SEEN_INSET - dy, dy - (h - safe.bottom - RIDER_SEEN_INSET), 0,
    );
    const alpha = Math.min(1, out / EDGE_ARROW_FADE_PX);
    if (alpha <= 0) {
      arrow.el.hidden = true;
      arrow.aimed = false;
      return false;
    }
    if (!arrow.edge) {
      arrow.edge = true;
      arrow.pin = false;
      arrow.face = null;
      arrow.dropoff = null;
      arrow.el.innerHTML = ARROW_SVG;
      arrow.el.classList.remove('is-pin', 'is-dropoff');
      arrow.el.classList.add('is-edge');
    }
    arrow.el.hidden = false;
    arrow.atX = world.x;
    arrow.atZ = world.z;
    arrow.aimed = true;
    if (color) {
      const hex = `#${color.getHexString()}`;
      if (hex !== arrow.painted) {
        arrow.painted = hex;
        arrow.el.style.color = hex;
      }
    }
    const bare = !EDGE_ARROW && (marker.hasIcon?.() ?? true);
    arrow.el.classList.toggle('is-bare', bare);
    if (bare) {
      arrow.el.style.left = `${px}px`;
      arrow.el.style.top = `${py}px`;
      arrow.el.style.opacity = '';
      arrow.el.style.transform = 'translate(-50%, -50%)';
      arrow.el.style.removeProperty('--edge-pad');
      return true;
    }
    const rimPx = naturalRim * scale;
    const box = arrow.el.offsetWidth || 24;
    const half = (box * size) / 2;
    const ang = Math.atan2(dy - py, dx - px);
    // A rider with no icon (the bank's) has nothing parked there to stand beside, so their arrow
    // takes the icon's own place, which is already clear of the shift bar and the camera cutout. Out past
    // a rim nobody draws, it went under the shift bar at the top and behind the Dynamic Island at the side.
    const reach = EDGE_ARROW ? rimPx + EDGE_ARROW_GAP + half : 0;
    // Kept whole inside the frame: the pie is parked at the band, and the arrow sits on its outer
    // side, so on the 36px band it would otherwise hang off the edge it is pointing past.
    const ax = Math.min(w - half, Math.max(half,
      px + Math.cos(ang) * reach));
    const ay = Math.min(h - half, Math.max(half,
      py + Math.sin(ang) * reach));
    arrow.el.style.left = `${ax}px`;
    arrow.el.style.top = `${ay}px`;
    arrow.el.style.opacity = (alpha * (1 - fade)).toFixed(3);
    arrow.el.style.transform = `translate(-50%, -50%) rotate(${((ang * 180) / Math.PI).toFixed(2)}deg) scale(${size.toFixed(3)})`;
    // The hit pad is inside the scaled box, so it is let out by what the scale takes: a far rider's
    // arrow is smaller to look at and no harder to press.
    arrow.el.style.setProperty('--edge-pad', `${(-((box + 16) / size - box) / 2).toFixed(1)}px`);
    return true;
  }

  /**
   * Take an arrow down, and with it whatever it was aiming at — a pooled div that kept its last
   * destination could answer a press with a pan to a fare that has expired.
   */
  function hide(arrow) {
    arrow.el.hidden = true;
    arrow.aimed = false;
    arrow.marker = null;
  }

  /**
   * Follow the fare's marker: knock if its pie has stepped down since the last frame this arrow
   * was aimed at the same marker. A pooled arrow that has just changed hands only takes the count —
   * the step it would be reporting happened to someone else's clock.
   */
  function followKnocks(arrow, fare, onScreen) {
    const marker = fare?.slot?.marker;
    if (!onScreen || !marker?.knockCount) {
      arrow.marker = null;
      return;
    }
    const count = marker.knockCount();
    if (arrow.marker === marker && count > arrow.knocks) {
      const peak = 1 + sliceKnockScale(marker.slicesLeft());
      arrow.el.firstElementChild?.firstElementChild?.animate?.(
        [{ offset: KNOCK_PEAK_AT, transform: `translateX(0) scale(${peak.toFixed(3)})`, easing: 'ease-in-out' }],
        { duration: KNOCK_MS, easing: 'ease-out' },
      );
    }
    arrow.marker = marker;
    arrow.knocks = count;
  }

  /**
   * Step the pin's pie to the slices the rider's own pie is showing. A rider with no pie (the bank
   * robber on the steps wears the quest "!" instead) gets a full one: the pin still says "a rider",
   * and the colour still carries the clock.
   */
  function paintPie(arrow, fare) {
    if (!arrow.face) return;
    const marker = fare?.slot?.marker;
    const left = marker?.slicesLeft ? marker.slicesLeft() : PIE_SLICES;
    if (left === arrow.pie) return;
    arrow.pie = left;
    arrow.face.firstElementChild.setAttribute('d', pieWedge(left));
  }

  /**
   * @param aboard   the fare in the car, or null — its drop-off gets the large arrow, and while it
   *                 is set it gets the *only* arrow (see the header)
   * @param waiting  the fares still on the kerb; one arrow each, at their own corner, and ignored
   *                 entirely while `aboard` is riding
   * @param colorOf  `fares.colorOf`, so every arrow reads its clock off the one urgency scale
   * @param from     where the taxi is ({ x, z }), which sizes the edge pies; omitted, all are full size
   */
  function update(aboard, waiting = [], colorOf = null, from = null) {
    let slot = 0;
    if (controlsAge-- <= 0) { controlsAge = 30; readControls(); }
    shiftedNow.clear();
    // The edge pie unprojects a screen point into the world on this frame's camera, and three only
    // refreshes the view matrix inside `render`: a pie placed off last frame's matrix lags a pan by
    // a frame and swims along the edge.
    if (EDGE_PIE) camera.updateMatrixWorld();
    try {
      slot = place(aboard, waiting, colorOf, from);
    } finally {
      // Any crystal slid last frame and not this one goes home over its rider.
      for (const marker of shifted) if (!shiftedNow.has(marker)) marker.setShift(0, 0, 0, 1);
      [shifted, shiftedNow] = [shiftedNow, shifted];
    }
    for (let i = slot; i < arrows.length; i++) hide(arrows[i]);
  }

  /** The body of `update`; returns the first pooled slot left unused. */
  function place(aboard, waiting, colorOf, from) {
    let slot = 0;

    // Re-read every frame, not latched at construction: a rotation or a resized window crosses
    // NARROW_VIEWPORT without a reload, and the arrows have to follow it the way the pan and the
    // follow-cams do.
    const canTap = Boolean(onTap) && tappable();
    if (canTap !== interactive) {
      interactive = canTap;
      host.classList.toggle('can-tap', canTap);
    }

    // A robber still hot has no drop-off to point at (`reveal` in game/fares.js).
    // A thrill seeker who has not named their drop-off yet has no arrow to point (fares.js `veiled`).
    if (aboard && aboard.stage === 'riding' && !aboard.hot && !aboard.veiled) {
      // `at`: a stand-in with a world point of its own rather than a kerb corner (an off-duty
      // event's mark, main.js `offDutyPointer`).
      const c = aboard.at ?? pinLocation(aboard.target.i, aboard.target.j);
      const arrow = arrowAt(slot);
      followKnocks(arrow, aboard, aim(arrow, c, colorOf ? colorOf(aboard) : null, true));
      slot += 1;
    }

    // One seat, one arrow: with someone aboard the drop-off above is the whole of it — see the
    // header. `slot` is left at 1, so the sweep at the bottom hides every other arrow in the pool.
    if (aboard && aboard.stage === 'riding') return slot;

    // Sorted by slot index rather than by time left, the same way the chips were: an arrow that
    // swapped which rider it belonged to whenever two clocks crossed would move for a reason
    // nothing on screen explains. Their positions are set by where the riders are anyway — the
    // ordering only decides which pooled div ends up where.
    const kerb = waiting.slice().sort((a, b) => a.slot.index - b.slot.index);
    // The edge pies are placed in two passes: every rider's clamp, then the spread that keeps two
    // in the same direction from stacking, then each one drawn where it ended up.
    const band = frameBand();
    const placements = new Map();
    const edgeFare = (fare) => fare.stage === 'waiting' && EDGE_PIE && !CLASSIC_MARKERS
      && fare.slot?.marker?.setShift && fare.slot.marker.group?.visible;
    for (const fare of kerb) if (edgeFare(fare)) placements.set(fare, edgeClamp(fare, band));
    spreadAlongBand([...placements.values()], band.minX, band.maxX, band.minY, band.maxY);
    for (const placed of placements.values()) clearCutout(placed, band);
    for (const fare of kerb) {
      if (fare.stage !== 'waiting') continue;
      // The bank rider stands on the bank's steps rather than a kerb corner (`kerbFor`, game/fares.js).
      const c = fare.stand ?? pinLocation(fare.target.i, fare.target.j);
      const arrow = arrowAt(slot);
      const colour = colorOf ? colorOf(fare) : null;
      // The edge pie needs the real marker to slide; a headless stand-in without one gets the pin.
      if (placements.has(fare)) {
        // No knock to follow: the pie that knocks is the one on the edge.
        arrow.marker = null;
        const away = from ? Math.abs(c.x - from.x) + Math.abs(c.z - from.z) : 0;
        edgePie(arrow, fare, c, colour, band, placements.get(fare), edgeSizeFor(away), edgeFadeFor(away));
        slot += 1;
        continue;
      }
      const shown = aim(arrow, c, colour, false);
      if (shown) paintPie(arrow, fare);
      followKnocks(arrow, fare, shown);
      slot += 1;
    }
    return slot;
  }

  return { update };
}
