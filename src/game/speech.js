// The game's one speech bubble — every line anyone says on screen goes through this: the tutorial's
// tips, the robber, dispatch, the cop's "Pull over!". The Figma file's "bubble-ui" (Taxi 🚕, node
// 180:1286): a white card with a small caps title naming who is talking, the line under it, and a
// pointer. See `.speech` in index.html for the look.
//
// **Pinned to what it is about.** Every bubble is handed a target — a function returning the point
// its pointer should touch, in viewport pixels, re-read every frame — and sits above it, the pointer
// on its bottom edge. The talker when there is one (the cop's roof, the taxi the robber is in) and
// the thing being pointed out when there is not (the rider to tap, the gas pedal). There used to be
// four fixed places a bubble could be — top centre, bottom centre, over the pill, over one car — and
// a spinning 3D avatar in each saying who was speaking. Pinning makes the avatar redundant: the
// pointer already says who, and it does it by touching them.
//
// **Off screen, it waits at the edge.** A target the camera cannot see does not take the bubble with
// it. The card clamps to the nearest edge along the line from the middle of the screen to the
// target, exactly the way the off-screen rider arrows do (game/farepointers.js), and its pointer
// moves to the middle of the side facing that edge and points straight out of it. Pan towards it and the card slides along the edge
// with the pan until the target comes into frame, when it drops onto it. The two placements agree
// at the boundary — a target sitting exactly on the band's bottom edge gets the same card from both
// — so nothing jumps as it crosses.
//
// **Typing is optional.** A bubble that is answered (the tutorial, the robber) types itself out and
// takes a tap to finish the line and a second to dismiss it; one that is not (dispatch, the cop)
// arrives whole and times itself out, because the tap the player is about to make belongs to the
// road.
//
// **Docked, with a tag on the talker — the default since the bubbles were reworked.** Pinning the
// whole card to a car made it the biggest moving thing on the screen, standing on the road the
// player was steering through, and sliding round the glass after anything that drove out of frame
// (Tyler: "they get in the way and move a lot"). So the *words* now sit in one fixed slot at the
// bottom, just over the Loco Mode fuel arc, where they never move; and the *who* is a small tag pinned to
// the target the card used to stand on — the same placement, edge-waiting and pointer as before
// (`placeSpeech` with a tag-sized box), but 24px across instead of a card. The tag earns its keep
// on the racer: with its roof flag gone, nothing else says which car is asking. Two cards up at once
// stack up from the slot in the order they opened. It sat at the top, under the cash and the stars,
// for its first build; Tyler moved it down (2026-10-20), which also lands "Hold to floor it" right
// over the pedal it is about. `?bubbles=dock` drops the tag;
// `?bubbles=classic` is the pinned card. A caller that places its own card (the New Move card,
// centred) passes `pinned: true` and keeps the old placement.
//
// **A tag waiting at the edge answers a tap like a rider's arrow does** (`onEdgeTap`): it rides the
// camera to the talker, and the player then taps the thing itself — the garage, the racer. Only
// while it is at the edge: on screen the tag sits on its talker, and a press there belongs to the
// talker (the garage's pick under it, the racer's own listener in main.js). `?tipfocus=classic`
// leaves the edge tag inert, as it was.
//
// **Torn paper, standing on the talker — the default since 2026-12-28.** Tyler, on the design canvas's
// torn-paper bubbles: "these work; build em". A line is a scrap of The Daily Fare (game/newsprint.js) in
// headline type, the word that matters struck through with a marker, and a tail on whoever is saying it;
// so the card is `perch`ed for every talker and neither the dock nor the "…" tag is used. The scrap is torn
// to the finished line's size and slapped down whole, with the letters typing onto it. An offer's "!" is a
// small purple scrap ("this one should actually be purple ... since it's special", Tyler). Cream for everyone ("lets stick w/ the cream bg, black text, and key
// things highlighted in yellow like the rider"); the racer's question is on yellow, as on the
// board. `?bubblepaper=classic` is the glass card in its dock, and so is asking for any
// older look by its own param. The story's cards (`dockFloor`) and the New Move card keep theirs.
//
// Named `speech` rather than anything with `bubble`-adjacent ad words (`popup`, `alert`, `banner`) in
// it — see CLAUDE.md on ad-blocker filter lists.

import { PALETTE } from '../palette.js';
import { loadPressFonts, pressColours, tornBubble, tornMark, tornSheet, TAIL } from './newsprint.js';

// Typing speed. ~38 chars/sec — fast enough that a reader is never waiting on the machine, slow
// enough that the line still arrives as speech rather than as a label appearing.
const TYPE_PER_CHAR = 0.026;
// A breath after punctuation, so a two-part line reads as two parts.
const TYPE_PAUSE = 0.14;
const PAUSE_AFTER = new Set([',', '.', '!', '?']);

// Matches the exit transition on `.speech` in index.html.
const CLOSE_MS = 200;

// The pointer's length, in CSS px: the file's 14 at the HUD's ×0.652.
const POINTER_H = 9.2;
// How far the pointer's base is sunk into the card. Its base corners are rounded, so a pointer
// butted against the edge shows two notches and a hairline of whatever is behind — the file tucks
// 6.2 of its 14 units inside the card (the pointer node hangs 10 below an 86-tall card, flipped,
// with 25% of its box empty), which is 4px here.
const POINTER_SINK = 4;
// How far the card stands off its target: the pointer's visible length plus a hair, so the tip
// lands just short of the point rather than on top of it.
const POINTER_GAP = POINTER_H - POINTER_SINK + 2;
// How far an on-screen pointer may lean off square to the card's edge.
const LEAN = (40 * Math.PI) / 180;

// The band a card may live in. Kept clear of the edges by `EDGE`, and of the top by the HUD's row
// (the cash total and the fuel meter: 13px + a 41px row, see `--hud-top` and `--hud-row`) so a
// bubble never sits over the money.
const EDGE = 10;
const HUD_TOP = 60;
// The tag's band, and it never flips (`placeSpeech`'s `tag`). The card's rule — no room above the
// target, so hang it below with the pointer on its top edge — turned the tag into an upside-down
// pin: a 24px "!" under the racer, pointing *up* at it (Tyler, 2026-10-22, the racer two blocks
// up-screen of the taxi in a browser tab, where the canvas starts under the URL bar). A card that
// flips is still a card; a tag that flips reads as a different symbol. So a tag stays above its
// target and may rise into the HUD row to do it — it is a disc the size of the cash's glyphs, there
// only while the talker is that near the top — and when even that runs out it comes down onto the
// target with its pointer still underneath. Only on screen: a tag waiting at the top edge for an
// off-screen talker stays clear of the HUD row, since it can wait there for as long as it likes.
const TAG_TOP = EDGE;

// How far the docked card's bottom edge stands over the top of the Loco Mode fuel arc, in CSS px
// (Tyler: "24 units above the boost bar").
const DOCK_LIFT = 24;
// Where the arc's top was last measured, in viewport px from the top, or null before the first
// read. Read off the arc itself (`#boost-meter .boost-track`) on each show and resize rather than
// worked out from the pedal's custom properties, because the arc is drawn by game/fuelarc.js and
// its extent past the pedal is that module's business. Kept across reads so a show while the pedals
// are slid away (`hud-away`, which translates them off the bottom) uses the last good value.
let arcTop = null;
function readArcTop(vh) {
  const track = typeof document !== 'undefined' && document.querySelector('#boost-meter .boost-track');
  const r = track?.getBoundingClientRect();
  if (r && r.height > 0 && r.top > 0 && r.top < vh) arcTop = r.top;
  // No pedals measured yet: about where the arc sits on a 390×844 phone.
  return arcTop ?? vh - 230;
}
// How fast a docked card's height closes on a new row, per second (an exponential ease): about
// 0.2 s to cover most of a 21 px line.
const GROW_RATE = 14;
// Between two docked cards stacked in the slot.
const DOCK_GAP = 8;
// Between a card and the reply bubbles under it (`show`'s `replies`).
const REPLY_GAP = 8;
// The replies' entrance (Tyler: "want erase pops up and then yep pops up and then nope pops up ...
// the stack has a little bit of push and pull between the items"; then: "the Want Erase chat
// bubble should be at the bottom, and then Yep pops up and it pushes that up, and then Nope pops
// up and that pushes it up further"). The card types out on its own, docked where any card docks;
// then each bubble pops in under it, REPLY_STAGGER apart, and the room it takes is added to the
// stack's height as it lands, so the card is lifted a bubble at a time with the newest reply
// standing on the dock. The lift is a spring rather than an ease (REPLY_LIFT_*), under-damped so
// it carries a few px past and settles back, which is the push and pull. A bubble not yet in hangs
// invisible under the dock with no pointer events, where the card's height does not count it.
// The pop is Web Animations rather than CSS keyframes because the card already runs a CSS
// animation (the liquid glass's rim glint) that a second stylesheet animation would replace.
const REPLY_STAGGER = 260;
const REPLY_POP_MS = 460;
// Stiffness (1/s²) and damping ratio of the lift. Stepped at 1/120s, 0.55 carries 5px past the
// 45 a bubble adds (37 tall plus its gap) and is back within a pixel after 0.29s: one clear bounce
// and no wobble after it. Worked from the integrator, not filmed — headless Chromium draws this
// scene at ~4fps, too coarse to see a bounce in.
const REPLY_LIFT_K = 320;
const REPLY_LIFT_ZETA = 0.55;
// The tag: a disc this wide, with the pointer hanging off it.
const TAG = 24;
// How far a finger may smear and still be a tap on an edge tag, in px — the fare arrows' TAP_SLOP,
// for the same reason: a touch pointer is captured to the tag it landed on, so sliding off it still
// delivers the release here, and that slide is the player saying "no".
const TAP_SLOP = 8;

// The paper card's measures, off the board. The tail's root along the card's long edges, as a fraction of
// its width; how far the card stands off its target, the tail and a hair.
const TAIL_AT = 0.42;
const PAPER_GAP = TAIL.dy + 2;
// The answers, from the tail's tip to the top left of the first ("just gave these a little room / easier to
// tap on mobile", Tyler, 2026-12-28; the gap between them is in newspaper.css).
const ANSWERS = { dx: 22.8, dy: -13 };
// Longer than this and a line is set smaller, over two rows.
const LONG_LINE = 27;
// The "!" scrap's box (the outline itself is `tornMark`'s), and how far its tail hangs next to a card's.
const SCRAP = { w: 26, h: 31, tail: 0.5 };

/** The older looks' params: any of them asks for the bubble as it was before the paper. Browser-only. */
function paperOff() {
  if (typeof window === 'undefined') return false;
  const q = new URLSearchParams(window.location.search);
  return ['bubblepaper', 'bubbleglass', 'hailbubble'].some((k) => q.get(k) === 'classic') || q.has('bubblestyle');
}

/** How a line's scrap is torn and laid down: the same line always the same way. Mirrored in the native app. */
export function scrapOf(line) {
  let h = 0;
  for (const c of line) h = (h * 31 + c.codePointAt(0)) % 9973;
  return { seed: h, tilt: [-2, -1, 1, 2][h % 4] };
}

/** `?tipfocus=classic`: a tag at the edge takes no tap. Browser-only. */
function edgeTapsOff() {
  if (typeof window === 'undefined') return true;
  return new URLSearchParams(window.location.search).get('tipfocus') === 'classic';
}

/** `?questmark=classic`: an offer's tag shows the speech dots like any other. Browser-only. */
function questMarkOff() {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('questmark') === 'classic';
}

/**
 * `?hailbubble=classic`: a talker's line docks in the slot with the "…" tag on them, as every line
 * did before `show`'s `perch`. Browser-only.
 */
export function perchOff() {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('hailbubble') === 'classic';
}

/** 'tag' (the default), 'dock' or 'classic' — `?bubbles=`. Browser-only. */
function speechMode() {
  if (typeof window === 'undefined') return 'tag';
  const v = new URLSearchParams(window.location.search).get('bubbles');
  return v === 'classic' || v === 'dock' ? v : 'tag';
}

/**
 * The docked card's look — white with black type (Tyler, 2026-10-20: the black card's white type was
 * hard to read). `?bubblestyle=classic` is the see-through black it replaced, `?bubblestyle=card`
 * the white Figma card with its blue gradient.
 */
function captionStyle() {
  if (typeof window === 'undefined') return 'white';
  const v = new URLSearchParams(window.location.search).get('bubblestyle');
  return v === 'card' ? 'card' : v === 'classic' ? 'black' : 'white';
}

/**
 * `?bubbleglass=classic`: the white card at 90% with a hairline ring, before it went to liquid glass
 * (see-through, a heavier blur and a thin glinting rim — index.html). Browser-only.
 */
function liquidOff() {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('bubbleglass') === 'classic';
}

/**
 * Pictures a line can put inside its text, by the name it uses: `{:robotaxi}` is the robo-taxi,
 * rendered from the game's own mesh by `node tools/make-inline-icons.mjs` (Tyler, 2026-11-25:
 * "render a little robo taxi inline here"). The `new URL(…, import.meta.url)` form is the one Vite
 * rewrites to the hashed asset, and it still evaluates under the headless checks, which never fetch it.
 */
export const INLINE_ICONS = {
  robotaxi: new URL('../../assets/hud/inline-robotaxi.png', import.meta.url).href,
};
// What an icon stands for in the line's plain text: one character, so it types in as one letter.
export const ICON_CHAR = '\uFFFC';

// `?texticons=classic`: the line without its pictures, as it read before they existed.
function textIconsOff() {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('texticons') === 'classic';
}

/**
 * A line with the thing it is about called out: `'Tap the {garage} for repairs'` is the text
 * "Tap the garage for repairs" with "garage" highlighted. `{:name}` puts one of `INLINE_ICONS` in
 * the text instead, counted as a single `ICON_CHAR`. Answers the plain text and its runs, each
 * `{ s, e, hl, icon }` over that text, covering it end to end.
 */
export function parseLine(line, { icons = !textIconsOff() } = {}) {
  const runs = [];
  let text = '';
  for (const [i, part] of String(line).split(/\{([^{}]*)\}/).entries()) {
    if (!part) continue;
    const icon = i % 2 === 1 && part.startsWith(':') ? part.slice(1) : null;
    if (icon !== null) {
      if (!icons || !INLINE_ICONS[icon]) {
        // An icon left out takes one of the spaces round it along, so "toasters  brake" closes up.
        if (text.endsWith(' ')) {
          text = text.slice(0, -1);
          const last = runs[runs.length - 1];
          last.e -= 1;
          if (last.e === last.s) runs.pop();
        }
        continue;
      }
      runs.push({ s: text.length, e: text.length + 1, hl: false, icon });
      text += ICON_CHAR;
      continue;
    }
    runs.push({ s: text.length, e: text.length + part.length, hl: i % 2 === 1 });
    text += part;
  }
  if (!runs.length) runs.push({ s: 0, e: 0, hl: false });
  return { text, runs };
}

// The docked cards currently up, oldest first, so a second one stacks under the first rather than
// on top of it. Each entry is that card's measured height, read live.
const dockStack = [];

/**
 * Where a docked card goes: centred across the screen with its bottom edge `DOCK_LIFT` over
 * `floor` (the fuel arc's top), `offset` px further up for
 * the cards above it. Pure, for the probe.
 */
export function placeDocked(w, h, vw, floor, insets = safe, offset = 0) {
  const minX = insets.left + EDGE;
  const maxX = vw - insets.right - EDGE;
  const left = maxX - minX >= w ? clamp(vw / 2 - w / 2, minX, maxX - w) : minX;
  return { left, top: floor - DOCK_LIFT - h - offset };
}

// The pointer, the file's own path, drawn tip-up; `place` rotates it to face the target. Inline
// rather than an <img> so it can take `currentColor`: the card is a gradient, and a pointer filled
// the card's white stood out as a detached white triangle against the blue end of it — every
// pointer on the right-hand side, which is where dispatch waits for a cop coming in off screen.
const POINTER_SVG = `<svg class="speech-pointer" viewBox="0 0 17.501 14.0374" preserveAspectRatio="none" aria-hidden="true"><path fill="currentColor" d="M6.30991 1.25543C7.50644 -0.418478 9.99456 -0.418478 11.1911 1.25543L16.9363 9.29279C18.3556 11.2783 16.9363 14.0374 14.4957 14.0374H3.00529C0.564696 14.0374 -0.854561 11.2783 0.5647 9.29279L6.30991 1.25543Z"/></svg>`;

// The card's fill: the file's gradient, white for the first 60% and running to a pale blue in the
// bottom-right corner. Set on the card from here rather than in index.html because the pointer has
// to match whatever part of it it leaves from, and one copy of the numbers can't drift from itself.
const CARD_ANGLE = 114.9;
const CARD_FROM = [0xff, 0xff, 0xff];
const CARD_TO = [0xba, 0xd6, 0xff];
const CARD_STOP0 = 0.604;
const CARD_STOP1 = 0.999;
const CARD_FILL = `linear-gradient(${CARD_ANGLE}deg, rgb(${CARD_FROM}) ${CARD_STOP0 * 100}%, rgb(${CARD_TO}) ${CARD_STOP1 * 100}%)`;

const prefersReducedMotion = () =>
  window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/**
 * The card's colour at (x, y) in a w × h card, as CSS resolves `CARD_FILL`: the gradient line runs
 * through the centre at `CARD_ANGLE` and is exactly long enough that its ends touch the far
 * corners. Pure, for the probe.
 */
export function cardColourAt(x, y, w, h) {
  const a = (CARD_ANGLE * Math.PI) / 180;
  const dx = Math.sin(a);
  const dy = -Math.cos(a);
  const len = Math.abs(w * dx) + Math.abs(h * dy);
  const t = len > 0 ? ((x - w / 2) * dx + (y - h / 2) * dy) / len + 0.5 : 0;
  const k = clamp((t - CARD_STOP0) / (CARD_STOP1 - CARD_STOP0), 0, 1);
  const c = CARD_FROM.map((v, i) => Math.round(v + (CARD_TO[i] - v) * k));
  return `rgb(${c.join(',')})`;
}

// The notch and the home indicator, off the `--safe-*` custom properties index.html sets — computed
// values, so `env()` has already been substituted. Re-read on resize because rotating moves them.
// Read on the first bubble rather than at import: the headless checks import this module (through
// radio.js) with no document to read.
const safe = { top: 0, right: 0, bottom: 0, left: 0 };
let safeWatched = false;
function readSafeInsets() {
  const style = getComputedStyle(document.documentElement);
  for (const side of Object.keys(safe)) {
    safe[side] = parseFloat(style.getPropertyValue(`--safe-${side}`)) || 0;
  }
}
function watchSafeInsets() {
  if (safeWatched) return;
  safeWatched = true;
  readSafeInsets();
  window.addEventListener('resize', readSafeInsets);
}

/**
 * Where the card goes and where its pointer sits, for a target point and a card size, in a
 * viewport. Pure, so it can be asserted on headlessly (tools/probe.mjs).
 *
 * @param tag     a tag rather than a card: it may rise into the HUD row and never flips below its
 *                target (see TAG_TOP)
 * @param gap     how far it stands off the target
 * @param tail    where along its top or bottom edge the pointer is rooted, as a fraction of the width
 * @param beside  with no room above an on-screen target, stand beside it rather than below it
 * @returns {left, top, px, py, angle, onScreen} — the card's top-left corner, the pointer's base
 *          relative to the card's top-left, and the pointer's heading in radians (0 = right)
 */
export function placeSpeech(target, w, h, vw, vh, insets = safe,
  { tag = false, beside = false, gap = POINTER_GAP, tail = 0.5 } = {}) {
  const minX = insets.left + EDGE;
  const maxX = vw - insets.right - EDGE;
  const minY = insets.top + HUD_TOP;
  const maxY = vh - insets.bottom - EDGE;

  // The span a card's *centre* may range over. On a screen narrower than the card the span
  // collapses to its middle rather than turning inside out.
  const span = (lo, hi, half) => (hi - lo >= 2 * half ? [lo + half, hi - half] : [(lo + hi) / 2, (lo + hi) / 2]);
  const [cx0, cx1] = span(minX, maxX, w / 2);

  const onScreen = target.x >= insets.left && target.x <= vw - insets.right
    && target.y >= insets.top && target.y <= vh - insets.bottom;

  let cx;
  let cy;
  // Which edge of the card carries the pointer.
  let side;
  if (onScreen) {
    // Above the target, slid sideways to stay on the glass. If there is no room above — a target
    // up under the HUD — below it instead, pointer on the top edge.
    cx = clamp(target.x - (tail - 0.5) * w, cx0, cx1);
    const roof = tag ? insets.top + TAG_TOP : minY;
    let top = target.y - gap - h;
    side = 'bottom';
    if (top < roof && beside) {
      // No room above, and the card must not cover what it is about (a perched card, standing on
      // its talker: hung below, it lands on the rider it is pointing at). So it stands beside the
      // target at its height instead — to the right while that fits, else the left.
      const right = target.x + gap + w <= maxX;
      cx = right ? target.x + gap + w / 2 : Math.max(minX + w / 2, target.x - gap - w / 2);
      side = right ? 'left' : 'right';
      cy = clamp(target.y, minY + h / 2, Math.max(minY + h / 2, maxY - h / 2));
    } else {
      if (top < roof && !tag) { top = target.y + gap; side = 'top'; }
      top = clamp(top, roof, Math.max(roof, maxY - h));
      cy = top + h / 2;
    }
  } else {
    // Clamped along the ray from the band's middle to the target, the fare pointers' rule, in a
    // band shrunk by the card's own half-size (and the pointer's length, which hangs off it) so
    // the whole thing stays on the glass.
    const [cy0, cy1] = span(minY, maxY, h / 2 + gap);
    // The 9px pointer fits in the EDGE beside the card; a longer tail needs the rest of its length too.
    const [ex0, ex1] = span(minX, maxX, w / 2 + gap - POINTER_GAP);
    const mx = (ex0 + ex1) / 2;
    const my = (cy0 + cy1) / 2;
    const dx = target.x - mx;
    const dy = target.y - my;
    const sx = Math.abs(dx) > 0.001 ? (dx > 0 ? ex1 - mx : mx - ex0) / Math.abs(dx) : Infinity;
    const sy = Math.abs(dy) > 0.001 ? (dy > 0 ? cy1 - my : my - cy0) / Math.abs(dy) : Infinity;
    const s = Math.min(sx, sy);
    cx = mx + dx * s;
    cy = my + dy * s;
    // The pointer goes on the side facing the screen edge the card is waiting at.
    side = sx <= sy ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'bottom' : 'top');
  }

  // The pointer sits in the middle of its side and only turns. It used to sit where the line from
  // the card's centre to the target left the card, which slid it along the edge every frame the
  // target moved — a card waiting at the edge for an off-screen target had its pointer crawling
  // along it as the camera panned.
  const hw = w / 2;
  const hh = h / 2;
  const ox = side === 'right' ? hw : side === 'left' ? -hw : (tail - 0.5) * w;
  const oy = side === 'bottom' ? hh : side === 'top' ? -hh : 0;
  const normal = { right: 0, bottom: Math.PI / 2, left: Math.PI, top: -Math.PI / 2 }[side];
  // On screen it leans towards the target (a card slid sideways to stay on the glass is no longer
  // square over it), but never lies along the card's edge — 40° either side of straight out. Off
  // screen it points straight out of its side: the side already says which way, and a pointer
  // leaning off a card's side edge stopped reading as a pointer and read as a broken corner.
  let angle = normal;
  if (onScreen) {
    let off = Math.atan2(target.y - (cy + oy), target.x - (cx + ox)) - normal;
    off = Math.atan2(Math.sin(off), Math.cos(off));
    angle += clamp(off, -LEAN, LEAN);
  }

  return { left: cx - hw, top: cy - hh, px: hw + ox, py: hh + oy, angle, onScreen, side };
}

/**
 * @param root      the layer the bubble lives in — an empty, full-screen, `pointer-events: none`
 *                  element in index.html (`#coach`, `#robber-talk`, `#radio`, `#cop-shout`, `#depot-call`); this
 *                  builds the card inside it
 * @param viewport  util/viewport.js — the frame the renderer draws, which on an installed iOS app
 *                  is not `window.inner*`
 * @param typing    type each line out, and answer `tap()`
 * @param onDismiss () => void — a tap on a finished line; typing bubbles only
 * @param onEdgeTap () => boolean — a tap on the tag while it waits at the screen edge; answers
 *                  whether it took the tap. Omit it and an edge tag is a decoration.
 * @param edgeTappable () => boolean — whether an edge tag takes a press *right now*, read per frame
 *                  (main.js passes `isNarrow`: above it nothing is ever off the frame to pan to)
 * @param dockFloor (vh, insets) => number — where a docked card's slot sits, in place of the fuel
 *                  arc's top: for a card with no pedals under it (the backstory, game/backstory.js)
 */
export function createSpeech(root, { viewport = null, typing = false, onDismiss = () => {}, pinned = false,
  onEdgeTap = null, edgeTappable = () => true, dockFloor = null } = {}) {
  watchSafeInsets();
  const mode = speechMode();
  const docked = !pinned && mode !== 'classic';
  const tagged = docked && mode === 'tag';
  root.classList.toggle('speech-docked', docked);
  const paper = tagged && !dockFloor && !paperOff();
  const look = paper ? 'paper' : docked ? captionStyle() : 'card';
  if (paper) {
    root.classList.add('speech-paper');
    pressColours(root);
    loadPressFonts();
  } else if (look !== 'card') root.classList.add(`speech-style-${look}`, 'speech-glass');
  if (look === 'white' && !liquidOff()) root.classList.add('speech-liquid');
  root.innerHTML = `
    <div class="speech">
      <div class="speech-body">
        <div class="speech-card">
          <div class="speech-title"></div>
          <div class="speech-text"></div>
          <div class="speech-media" hidden></div>
        </div>
        <div class="speech-replies" hidden></div>
        ${POINTER_SVG}
      </div>
    </div>${tagged ? `
    <div class="speech-tag-pin"><div class="speech-tag-body"><div class="speech-tag"><i></i><i></i><i></i><b>!</b></div>${POINTER_SVG}</div></div>` : ''}`;
  const el = root.querySelector('.speech');
  const body = root.querySelector('.speech-body');
  const card = root.querySelector('.speech-card');
  const titleEl = root.querySelector('.speech-title');
  const textEl = root.querySelector('.speech-text');
  const pointer = root.querySelector('.speech-pointer');
  const mediaEl = root.querySelector('.speech-media');
  const repliesEl = root.querySelector('.speech-replies');
  // The room the replies that have popped in take, gaps included, or 0 with none in: a docked card
  // stands this much higher, so the replies sit between it and the fuel arc rather than covering it.
  // `repliesH` is that target and `liftH` the height as drawn, sprung towards it (REPLY_LIFT_K).
  let repliesH = 0;
  let liftH = 0;
  let liftV = 0;
  const shownRepliesH = () => [...repliesEl.children]
    .filter((b) => b.classList.contains('is-shown'))
    .reduce((sum, b) => sum + b.offsetHeight + REPLY_GAP, 0);
  // Have this line's replies made their entrance yet (`popReplies`)?
  let popped = true;
  if (look === 'card') card.style.background = CARD_FILL;
  // A paper card lies at an angle; its answers hang off the tail's tip, square to the screen.
  if (paper) el.append(repliesEl);
  const tagPin = root.querySelector('.speech-tag-pin');
  const tagBody = root.querySelector('.speech-tag-body');
  const tagPointer = tagPin?.querySelector('.speech-pointer');
  // The paper under the card and under the "!", each with its tail.
  let sheet = null;
  let scrap = null;
  if (paper) {
    scrap = tornMark(PALETTE.vip);
    tagBody.prepend(scrap.svg);
  }
  // Whether the tag is waiting at the edge this frame, and whether that edge tag takes a press —
  // the one flag the stylesheet reads (`can-edge-tap`) and the handler checks.
  let atEdge = false;
  let edgeLive = false;
  const edgeTaps = Boolean(tagPin && onEdgeTap) && !edgeTapsOff();
  // The talker is off the frame and the bubble is at the edge for them: the tag's to wear, or the paper
  // card's, which has no tag.
  const edgePin = paper ? [tagPin, el] : [tagPin];
  const waitAtEdge = (on) => {
    atEdge = on;
    const taps = edgeTaps && atEdge && edgeTappable();
    if (taps === edgeLive) return;
    edgeLive = taps;
    for (const pin of edgePin) pin.classList.toggle('can-edge-tap', taps);
  };
  for (const pin of edgeTaps ? edgePin : []) {
    // A pointerdown/pointerup pair with a slop test, as on the fare arrows (game/farepointers.js
    // says why at length): the pair is what a press is on a bare div on an iPhone, and the slop
    // keeps a finger that slid off the tag from riding the camera anyway.
    let press = null;
    const hold = (on) => pin.classList.toggle('is-held', on);
    const travelled = (event) => press
      && Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP;
    pin.addEventListener('pointerdown', (event) => {
      press = event.isPrimary ? { x: event.clientX, y: event.clientY } : null;
      hold(Boolean(press && edgeLive));
    });
    pin.addEventListener('pointermove', (event) => { if (travelled(event)) hold(false); });
    pin.addEventListener('pointerup', (event) => {
      const from = press;
      const slid = travelled(event);
      press = null;
      hold(false);
      if (!from || !event.isPrimary || slid || !edgeLive || !open) return;
      // Taken here, and kept from the layer's own listener (the racer's, in main.js), which would
      // otherwise answer the same press as a tap on the car.
      if (onEdgeTap()) event.stopPropagation();
    });
    pin.addEventListener('pointercancel', () => { press = null; hold(false); });
  }
  // This card's place in `dockStack`, while it is up.
  const slot = { h: 0 };
  // This line stands on its talker rather than in the dock (`show`'s `perch`). Still `docked` in
  // every other respect — the same look, the same typing and height easing — only placed elsewhere.
  let perched = false;
  // Where a perched card points when there is no room for it above `target` — a lower point on the
  // talker, so a card stood beside them points at the figure rather than at the air over it.
  let besideTarget = null;
  let text = '';
  // The line's runs (`parseLine`), each with its own typed part and untyped rest.
  let runs = [];
  let shown = 0;
  let charT = 0;
  // Seconds a letter, `TYPE_PER_CHAR` unless the line is being spoken (`pace`).
  let perChar = TYPE_PER_CHAR;
  let hold = 0;
  let closing = null;
  let open = false;
  let target = () => null;
  // Measured on `show` and on resize, not per frame: the untyped rest of the line is laid out
  // (hidden) from the start, so nothing about the card's box changes while it types, and a read per frame would force a layout
  // behind every character.
  let size = { w: 0, h: 0 };
  // The fuel arc's top, for the docked slot. Measured with the card rather than per frame: the arc
  // throbs a percent when a pour lands, and a slot that tracked it would throb too.
  let floor = 0;
  // The docked card's box as it is this frame, while it types (`size` is the finished one).
  let live = { w: 0, h: 0 };
  // The docked card's height as drawn: eased towards `live.h`, so a line that wraps onto a new row
  // opens the card over a few frames instead of in one (Tyler, 2026-10-22). Written to the card as
  // an explicit height, so `readLive` clears it to measure the natural one underneath.
  let drawnH = 0;
  const readLive = () => {
    card.style.height = '';
    live = { w: card.offsetWidth, h: card.offsetHeight };
    if (drawnH > 0) card.style.height = `${drawnH}px`;
  };
  const measure = () => {
    size = { w: card.offsetWidth, h: card.offsetHeight };
    repliesH = repliesEl.hidden ? 0 : shownRepliesH();
    slot.h = size.h + liftH;
    const vh = viewport ? viewport.height() : window.innerHeight;
    if (docked) floor = dockFloor ? dockFloor(vh, safe) : readArcTop(vh);
  };
  /** Tears the paper for the line that is in the card, and one for each answer. Forces a layout. */
  const tear = () => {
    const { seed, tilt } = scrapOf(text);
    const asking = root.classList.contains('is-headline');
    sheet?.svg.remove();
    // A line over two rows leaves its box as wide as it was allowed to be; the scrap is torn to the words.
    card.style.width = '';
    if (root.classList.contains('is-long')) {
      const rows = card.offsetHeight;
      let [narrow, wide] = [120, card.offsetWidth];
      while (wide - narrow > 2) {
        const mid = Math.round((narrow + wide) / 2);
        card.style.width = `${mid}px`;
        if (card.offsetHeight > rows || textEl.scrollWidth > textEl.clientWidth) narrow = mid; else wide = mid;
      }
      card.style.width = `${wide}px`;
    }
    sheet = tornBubble(card.offsetWidth, card.offsetHeight, asking ? PALETTE.pressYellow : PALETTE.pressPaper, seed, { dots: asking });
    body.prepend(sheet.svg);
    body.style.setProperty('--tilt', `${asking ? -3 : tilt}deg`);
    [...repliesEl.children].forEach((reply, i) => {
      reply.querySelector('svg')?.remove();
      reply.prepend(tornSheet(reply.offsetWidth, reply.offsetHeight, i ? PALETTE.pressPaper : PALETTE.pressGreen, 11 + 3 * i));
    });
  };
  // The first line of a session can beat its typeface here; the scrap is torn again to fit when it lands.
  if (paper) document.fonts?.addEventListener?.('loadingdone', () => { if (open && !root.classList.contains('tag-only')) { tear(); measure(); } });
  window.addEventListener('resize', () => { if (open && !(docked && isTyping())) measure(); });

  const isTyping = () => shown < text.length;
  // The whole line is always in the card: what has been typed, then the rest of it hidden. So every
  // letter is laid out where it will finish from the first frame — the card does not grow, and a
  // word that is going to wrap is on its second line from the start rather than typing out on the
  // first and jumping down when it runs out of room.
  //
  // A highlighted run is its own span, so it can wear the callout and wiggle once it has been typed
  // in full (`is-said`). The caret rides the run the next letter goes into.
  const setLine = (line) => {
    ({ text, runs } = parseLine(line));
    textEl.replaceChildren(...runs.map((r) => {
      const el = document.createElement('span');
      el.className = r.hl ? 'speech-run speech-hl' : r.icon ? 'speech-run speech-icon' : 'speech-run';
      r.typed = document.createElement('span');
      r.typed.className = 'speech-typed';
      r.rest = document.createElement('span');
      r.rest.className = 'speech-rest';
      el.append(r.typed, r.rest);
      r.el = el;
      if (r.icon) {
        r.img = document.createElement('img');
        r.img.src = INLINE_ICONS[r.icon];
        r.img.alt = '';
        r.img.draggable = false;
      }
      return el;
    }));
  };
  const typeTo = (n) => {
    shown = n;
    let caret = runs[0];
    for (const r of runs) {
      const k = Math.min(Math.max(n - r.s, 0), r.e - r.s);
      if (r.img) {
        // Moved between the two halves rather than copied, so it is one element that has either
        // been typed or not, and the rest's hiding (index.html) covers it like a letter.
        (k ? r.typed : r.rest).replaceChildren(r.img);
        (k ? r.rest : r.typed).replaceChildren();
      } else {
        r.typed.textContent = text.slice(r.s, r.s + k);
        r.rest.textContent = text.slice(r.s + k, r.e);
      }
      if (r.s < n) caret = r;
      r.el.classList.toggle('is-said', k === r.e - r.s && r.e > r.s);
    }
    for (const r of runs) r.el.classList.toggle('is-caret', r === caret);
    root.classList.toggle('is-typing', n < text.length);
  };
  const finishTyping = () => typeTo(text.length);

  function placeTag(at, w, h) {
    if (!tagPin || !at) return;
    const p = paper
      ? placeSpeech(at, SCRAP.w, SCRAP.h, w, h, safe, { tag: true, gap: TAIL.dy * SCRAP.tail + 2 })
      : placeSpeech(at, TAG, TAG, w, h, safe, { tag: true });
    waitAtEdge(!p.onScreen);
    scrap?.aim(p.px, p.py, p.angle);
    tagPin.style.transform = `translate(${p.left.toFixed(1)}px, ${p.top.toFixed(1)}px)`;
    tagPointer.style.left = `${p.px.toFixed(1)}px`;
    tagPointer.style.top = `${p.py.toFixed(1)}px`;
    tagPointer.style.transform = `translate(-50%, -100%) rotate(${(p.angle + Math.PI / 2).toFixed(3)}rad) translateY(${POINTER_SINK}px)`;
    tagBody.style.transformOrigin = `${p.px.toFixed(0)}px ${p.py.toFixed(0)}px`;
  }

  /** The paper card on its talker, its answers beside the tail. See `perched` below for the rules. */
  function placePaper(w, h) {
    let at = target();
    if (!at) return;
    if (!repliesEl.hidden) {
      // A question is asked with the world stopped, and its answers have to be on the glass to be tapped:
      // the tip is kept far enough in for them, wherever the talker is.
      const wide = ANSWERS.dx + repliesEl.offsetWidth + EDGE;
      at = {
        x: clamp(at.x, safe.left + EDGE, w - safe.right - wide),
        y: clamp(at.y, safe.top + HUD_TOP, h - safe.bottom - EDGE - ANSWERS.dy - repliesEl.offsetHeight),
      };
    }
    const fits = at.y - PAPER_GAP - size.h >= safe.top + HUD_TOP && at.y <= h - safe.bottom
      && at.x >= safe.left && at.x <= w - safe.right;
    if (!fits && besideTarget) at = besideTarget() ?? at;
    const p = placeSpeech(at, size.w, size.h, w, h, safe, { beside: true, gap: PAPER_GAP, tail: TAIL_AT });
    waitAtEdge(!p.onScreen);
    el.style.transform = `translate(${p.left.toFixed(1)}px, ${p.top.toFixed(1)}px)`;
    sheet?.aim(p.px, p.py, p.angle);
    body.style.transformOrigin = `${p.px.toFixed(0)}px ${p.py.toFixed(0)}px`;
    if (repliesEl.hidden) return;
    const under = p.side === 'bottom';
    const x = under ? p.px + TAIL.dx + ANSWERS.dx : size.w * TAIL_AT;
    const y = under ? p.py + TAIL.dy + ANSWERS.dy : size.h + TAIL.dy + ANSWERS.dy;
    repliesEl.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }

  function place() {
    if (paper && perched && !root.classList.contains('tag-only')) {
      placePaper(viewport ? viewport.width() : window.innerWidth, viewport ? viewport.height() : window.innerHeight);
      return;
    }
    if (docked && perched) {
      let at = target();
      if (!at) return;
      const w = viewport ? viewport.width() : window.innerWidth;
      const h = viewport ? viewport.height() : window.innerHeight;
      // The height as drawn, not the finished one: the card opens upwards off its pointer as the
      // line wraps, so the pointer's tip stays on the talker through the whole of the typing.
      const ch = drawnH || live.h;
      // Above the talker where it fits on the glass; otherwise beside them, pointing at the lower
      // point. In Joystick mode the camera stays on the taxi, so a rider up near the top of the
      // frame is the usual case rather than the odd one, and the point over their marker is often
      // above the frame altogether.
      const fits = at.y - POINTER_GAP - ch >= safe.top + HUD_TOP && at.y <= h - safe.bottom
        && at.x >= safe.left && at.x <= w - safe.right;
      if (!fits && besideTarget) at = besideTarget() ?? at;
      const p = placeSpeech(at, size.w, ch, w, h, safe, { beside: true });
      el.style.transform = `translate(${p.left.toFixed(1)}px, ${p.top.toFixed(1)}px)`;
      pointer.style.left = `${p.px.toFixed(1)}px`;
      pointer.style.top = `${p.py.toFixed(1)}px`;
      if (look === 'card') pointer.style.color = cardColourAt(p.px, p.py, size.w, ch);
      pointer.style.transform = `translate(-50%, -100%) rotate(${(p.angle + Math.PI / 2).toFixed(3)}rad) translateY(${POINTER_SINK}px)`;
      body.style.transformOrigin = `${p.px.toFixed(0)}px ${p.py.toFixed(0)}px`;
      return;
    }
    if (docked) {
      body.style.transformOrigin = '';
      const w = viewport ? viewport.width() : window.innerWidth;
      const h = viewport ? viewport.height() : window.innerHeight;
      let offset = 0;
      for (const other of dockStack) {
        if (other === slot) break;
        offset += other.h + DOCK_GAP;
      }
      // The finished card's left edge and the card's height as it stands, so the box grows to the
      // right from where the line starts and ends centred, its bottom edge never moving.
      const p = placeDocked(size.w, (drawnH || live.h) + liftH, w, floor, safe, offset);
      el.style.transform = `translate(${p.left.toFixed(1)}px, ${p.top.toFixed(1)}px)`;
      placeTag(target(), w, h);
      return;
    }
    const at = target();
    // Nothing to point at this frame (a hidden control, a car that just left the map): hold where
    // it was rather than jumping to a corner.
    if (!at) return;
    const w = viewport ? viewport.width() : window.innerWidth;
    const h = viewport ? viewport.height() : window.innerHeight;
    const p = placeSpeech(at, size.w, size.h, w, h);
    el.style.transform = `translate(${p.left.toFixed(1)}px, ${p.top.toFixed(1)}px)`;
    pointer.style.left = `${p.px.toFixed(1)}px`;
    pointer.style.top = `${p.py.toFixed(1)}px`;
    pointer.style.color = cardColourAt(p.px, p.py, size.w, size.h);
    // Drawn tip-up, so a heading of 0 (right) is a quarter turn clockwise. The last translate is in
    // the pointer's own turned frame, where +y is back towards its base — into the card.
    pointer.style.transform = `translate(-50%, -100%) rotate(${(p.angle + Math.PI / 2).toFixed(3)}rad) translateY(${POINTER_SINK}px)`;
    // The entrance grows out of the pointer, so the card arrives from what it is pinned to.
    body.style.transformOrigin = `${p.px.toFixed(0)}px ${p.py.toFixed(0)}px`;
  }

  function leaveDock() {
    const i = dockStack.indexOf(slot);
    if (i !== -1) dockStack.splice(i, 1);
  }

  /**
   * One reply bubble, drawn as a speech card of its own (Tyler: "style both like speech bubbles"),
   * so it wears whatever the card wears — the liquid glass and its rim glint, the black, the classic
   * gradient. The label goes in a `pointer-events: none` span and the touch is cancelled, for the
   * reasons the Loco pill gives (CLAUDE.md, on iOS selection): a thumb on it must not pick out the
   * word. Pressed look as a class, answered on the release, and only while the bubbles are showing —
   * under a line still typing they are laid out but not there yet.
   */
  function replyBubble({ label, onTap }) {
    const bubble = document.createElement('div');
    bubble.className = 'speech-card speech-reply';
    bubble.setAttribute('role', 'button');
    if (look === 'card') bubble.style.background = CARD_FILL;
    const span = document.createElement('span');
    span.className = 'speech-text';
    span.textContent = label;
    bubble.append(span);
    if (paper) span.classList.add('press-headline');
    const held = (on) => bubble.classList.toggle('is-held', on);
    bubble.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); }, { passive: false });
    bubble.addEventListener('pointerdown', (e) => { e.preventDefault(); held(true); });
    bubble.addEventListener('pointerleave', () => held(false));
    bubble.addEventListener('pointercancel', () => held(false));
    bubble.addEventListener('pointerup', (e) => {
      held(false);
      // Kept from the layer's own listener (the racer's card tap, main.js).
      e.stopPropagation();
      if (!open || isTyping()) return;
      onTap();
    });
    return bubble;
  }

  /** The replies' entrance, once the line has typed out: see REPLY_STAGGER. */
  function popReplies() {
    popped = true;
    const bubbles = [...repliesEl.children];
    const still = prefersReducedMotion() || typeof Element === 'undefined' || !Element.prototype.animate;
    const land = (bubble) => {
      bubble.classList.add('is-shown');
      repliesH = shownRepliesH();
    };
    bubbles.forEach((bubble, i) => {
      if (still) { land(bubble); return; }
      setTimeout(() => {
        if (!open || !bubble.isConnected) return;
        land(bubble);
        bubble.animate([
          { opacity: 0, transform: 'scale(0.6)' },
          { opacity: 1, transform: 'scale(1.06)', offset: 0.45 },
          { transform: 'scale(0.98)', offset: 0.72 },
          { transform: 'none' },
        ], { duration: REPLY_POP_MS, easing: 'ease-out' });
      }, i * REPLY_STAGGER);
    });
  }

  function hide() {
    if (!open) return;
    open = false;
    leaveDock();
    root.classList.remove('is-open');
    root.classList.add('is-closing');
    closing = setTimeout(() => {
      root.hidden = true;
      root.classList.remove('is-closing');
      closing = null;
    }, CLOSE_MS);
  }

  return {
    isOpen: () => open,
    isTyping,
    /** Is the tag up and waiting at the screen edge, its talker off the frame? */
    atEdge: () => open && atEdge,
    /**
     * @param title   who is talking — "TIP", "POLICE DISPATCH"; set in caps by the stylesheet
     * @param line    what they say
     * @param at      () => {x, y} | null — the point the pointer touches, viewport px, per frame
     * @param media   optional element shown under the line — the New Move card's pedal row
     *                (game/newmove.js). The card widens to fit it rather than wrapping it.
     * @param tag     false for a tip about a HUD control (the boost hint over the Loco pedal): the
     *                tag's dots say someone *in the city* is talking, and a button is not a talker
     *                (Tyler, 2026-10-24). The card still docks in its slot; only the tag goes.
     * @param replies [{ label, onTap }] — answers as speech bubbles of their own, stacked under the
     *                card and lined up with its left edge (the racer's "Yep" / "Nope", main.js). They
     *                take the room under the card and wait, unseen and untappable, for the line to
     *                finish typing, then pop in.
     * @param perch   true, or `{ beside: () => {x, y} }` for the point to aim at from beside them
     *                when there is no room above: stand the card on the talker, pointer and all, instead of docking it and
     *                leaving the "…" tag on them (Tyler, 2026-12-22: "put the actual speech bubble on
     *                the marker"). Docked cards only; `?hailbubble=classic` docks it as before. A
     *                paper card stands on its talker always.
     * @param headline a paper card's question: yellow paper, bigger type, `title` as a masthead over it.
     *                Every other paper card goes without its title, the tail saying who is talking
     */
    show(title, line, at, media = null, { tag = true, replies = null, perch = false, headline = false } = {}) {
      if (closing) { clearTimeout(closing); closing = null; }
      root.classList.remove('tag-only', 'tag-quest');
      perched = paper || (docked && Boolean(perch) && !perchOff());
      besideTarget = perched && typeof perch === 'object' ? perch.beside ?? null : null;
      root.classList.toggle('speech-perched', perched);
      if (perched) leaveDock();
      root.classList.toggle('no-tag', !tag);
      titleEl.textContent = paper && !headline ? '' : title;
      if (paper) {
        root.classList.toggle('is-headline', headline);
        root.classList.toggle('is-long', parseLine(line).text.length > LONG_LINE);
        root.classList.toggle('is-asking', Boolean(replies?.length));
      }
      mediaEl.replaceChildren(...(media ? [media] : []));
      mediaEl.hidden = !media;
      card.classList.toggle('has-media', Boolean(media));
      repliesEl.replaceChildren(...(replies ?? []).map(replyBubble));
      repliesEl.hidden = !replies?.length;
      popped = !replies?.length;
      repliesH = liftH = liftV = 0;
      setLine(line);
      target = at;
      // A docked card always types itself out (Tyler, 2026-10-20), even one that is not answered:
      // dispatch and the racer type too, they just don't take a tap to finish. A pinned card types
      // only when it is answered, as before.
      charT = 0;
      hold = 0;
      perChar = TYPE_PER_CHAR;
      open = true;
      root.hidden = false;
      root.classList.remove('is-closing', 'is-open');
      // Measured with the whole line in: a docked card types without its untyped rest laid out, so
      // the box grows letter by letter, and where it *finishes* is what fixes its left edge.
      card.style.height = '';
      drawnH = 0;
      finishTyping();
      if (paper) tear();
      measure();
      if ((typing || docked) && !prefersReducedMotion()) typeTo(0);
      live = { w: card.offsetWidth, h: card.offsetHeight };
      if (docked) {
        drawnH = live.h;
        if (!paper) card.style.height = `${drawnH}px`;
        slot.h = size.h + liftH;
        if (!perched && !dockStack.includes(slot)) dockStack.push(slot);
      }
      place();
      // One frame of the closed state before the open one, or the transition has nothing to run
      // from and the bubble simply appears.
      void root.offsetWidth;
      root.classList.add('is-open');
    },
    hide,
    /**
     * Just the tag on the talker, with no card: someone has something to say and is waiting to be
     * asked (the street racer, until it is tapped). Answers false where there is no tag
     * (`?bubbles=classic`/`dock`), so the caller can say it some other way.
     *
     * `quest`: the talker is offering something the player can take or leave — a side quest — and
     * the tag says so with a yellow "!" instead of the dots, the mark an RPG hangs over an NPC with
     * a quest to give. The dots are kept for "someone is talking": the moment the offer turns into
     * a line (`show`), the tag goes back to them. `?questmark=classic` keeps the dots throughout.
     */
    showTag(at, { quest = false } = {}) {
      if (!tagged) return false;
      this.show('', '', at);
      root.classList.add('tag-only');
      perched = false;
      root.classList.remove('speech-perched');
      place();
      if (quest && !questMarkOff()) root.classList.add('tag-quest');
      leaveDock();
      return true;
    },
    /**
     * Finish the line, or dismiss a finished one. Returns false if there was nothing up to answer,
     * so the caller can tell a tap that did something from one that fell through to the game.
     */
    tap() {
      if (!typing || !open) return false;
      if (isTyping()) {
        finishTyping();
        // The docked slot is placed off the live height, so a line finished early by a tap has to
        // re-read it — or a line that wraps onto a new row in its last letters hangs off the floor.
        if (docked && !paper) readLive();
        return true;
      }
      onDismiss();
      return true;
    },
    /**
     * Type the rest of the line over `seconds`, the length of a voice reading it out (the backstory's
     * dispatch, game/backstory.js), so the words arrive with the voice rather than racing it home at
     * ~38 a second. Never faster than the usual pace. The pause after punctuation is kept, since the
     * voice takes a breath there too.
     */
    pace(seconds) {
      const rest = text.slice(shown);
      if (!rest.length) return;
      const breaths = [...rest].filter((c) => PAUSE_AFTER.has(c)).length;
      perChar = Math.max(TYPE_PER_CHAR, (seconds - breaths * TYPE_PAUSE) / rest.length);
    },
    /** Advance the typewriter and re-pin to the target. Call every frame the bubble might be up. */
    update(dt) {
      if (root.hidden) return;
      if (docked && !paper && open && drawnH !== live.h) {
        const k = prefersReducedMotion() ? 1 : 1 - Math.exp(-dt * GROW_RATE);
        drawnH += (live.h - drawnH) * k;
        if (Math.abs(live.h - drawnH) < 0.5) drawnH = live.h;
        card.style.height = `${drawnH}px`;
      }
      if (liftH !== repliesH || liftV !== 0) {
        if (prefersReducedMotion()) { liftH = repliesH; liftV = 0; } else {
          // Semi-implicit Euler in steps of at most 1/120s: stable at this stiffness, and a long
          // frame (the freeze can hand one over) cannot fling the card.
          let left = Math.min(dt, 0.1);
          const c = 2 * REPLY_LIFT_ZETA * Math.sqrt(REPLY_LIFT_K);
          while (left > 0) {
            const h = Math.min(left, 1 / 120);
            liftV += (REPLY_LIFT_K * (repliesH - liftH) - c * liftV) * h;
            liftH += liftV * h;
            left -= h;
          }
          if (Math.abs(repliesH - liftH) < 0.3 && Math.abs(liftV) < 2) { liftH = repliesH; liftV = 0; }
        }
        slot.h = size.h + liftH;
      }
      place();
      if (open && !popped && !isTyping()) popReplies();
      if (!open || !isTyping()) return;
      if (hold > 0) { hold -= dt; return; }
      charT += dt;
      while (charT >= perChar && isTyping()) {
        charT -= perChar;
        shown += 1;
        if (PAUSE_AFTER.has(text[shown - 1])) { hold = TYPE_PAUSE; break; }
      }
      typeTo(shown);
      if (docked && !paper) readLive();
    },
  };
}
