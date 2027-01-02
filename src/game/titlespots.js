import {
  GRID_I, GRID_J, HALF_SPAN_X, HALF_SPAN_Z, isBendEnd, isBentSegment, isRiverGap, isSegmentClosed, isYStem, lineX, lineZ,
  halfRoadX, halfRoadZ, medianRuns, DIR, HALF_ROAD, LANE,
} from '../city/grid.js';
import { cityNetwork } from '../city/roadnet.js';
import { CAR_W } from '../sim/traffic.js';
import { LOGO_GLYPHS } from './logoglyphs.js';
import { RIGHT, VIEW_UP, UP } from './camera.js';

/**
 * Where the title's words stand (game/titlewords.js), worked out for whatever city this load got.
 *
 * No THREE meshes and no DOM in here, so tools/probe.mjs can plan every seed it likes.
 *
 * **They stand on the centreline of a street.** The lanes leave 1.35 units either side of it clear
 * of any car, so a word up to about two units deep has traffic driving past both faces of it and
 * nothing has to be closed. The exception is Play, which is longer than a block and stands across a
 * junction: what drives *along* its street still goes by, and what would cut across it is shut out
 * (`crossLanes`) for as long as the word is up.
 *
 * **Credits stands along a far kerb instead**, with the block behind it, and most wants the river
 * lawn's across the avenue from Play. That kerb has a bike lane, so the word stands past it, in the
 * middle of the car lane: "between the bike lane and flower divider" (Tyler, 2026-12-28), the divider
 * being the planted median where the road is a main one. That one lane is shut with Play's. Along a kerb
 * with no bike lane it takes the strip of road between the kerb and the cars (`KERBSIDE`) and nothing is
 * shut. A city that has no such spot free gets it on a centreline like Settings.
 *
 * **Scores is fitted in last**, on a centreline like Settings, in the street below the garage (Tyler's red
 * mark, 2026-12-29). Only a player signed in to Game Center has it, and that can settle with the title
 * already up, so it may neither move the other three nor widen the frame: it stands where they leave
 * room for it inside the frame they make (`fitScores`), or nowhere.
 *
 * **Readable is measured, not assumed.** Every letter is sampled over its own ink and each sample
 * asked whether the camera can see it (`clear`, the city's height field and the L). Some of a letter
 * may stand behind a roof, which is the look; a letter that loses its shape is a spot thrown out.
 */

/** Letter spacing, in cap heights: the logo's (game/splashlogo.js). */
export const TRACK = 0.16;
export const WORDS = {
  play: { text: 'PLAY', cap: 7.5, depth: 1.6 },
  settings: { text: 'SETTINGS', cap: 2.1, depth: 0.6 },
  credits: { text: 'CREDITS', cap: 2.1, depth: 0.6 },
  // A shade under the other two: at 2.1 its last letter went behind the L's track in the app's city.
  scores: { text: 'SCORES', cap: 1.9, depth: 0.6 },
};
/** Fractions of a word's ink the camera has to see: the worst letter, and the whole word. */
const SEEN = { play: { letter: 0.5, word: 0.78 }, small: { letter: 0.9, word: 0.96 } };

/**
 * Where the small words would like to be from the middle of Play, in screen units (right, up), and
 * what a unit off it costs. A preference: the city decides.
 */
const LIKES = {
  wide: { settings: [5.9, -13.1], credits: [26.7, 0.9], scores: [21.4, -13.7] },
  tall: { settings: [2, -18], credits: [2, -28], scores: [2, -23] },
};
/** From a kerb with no bike lane to the middle of a word standing along it: 0.3 clear of the kerb, and of a truck in the lane. */
const KERBSIDE = 0.6;
/** What a far kerb is worth to Credits over a centreline, and the river lawn's over any other. */
const KERB_BONUS = 0.7;
const RIVER_BONUS = 0.5;
/** How far off the place it is wanted a small word can be, in screen units, before it costs as much as a hidden word. */
const MISS = 10;
/** How many readable places for each small word are tried with each Play. */
const NEAREST = 10;
/** How many readable places for Play are tried with every place for the other two. */
const PLAYS = 24;
/** The tightest the frame gets, as a frustum half-height: the look the words were picked at. */
export const MIN_ZOOM = 15.7;
/** Air round the words, as a share of the frame, and what the small print along the foot takes. */
const MARGIN = 0.07;
const FOOT = 0.09;

export const wordWidth = (text) => [...text].reduce((w, ch) => w + LOGO_GLYPHS[ch].w, 0) + TRACK * (text.length - 1);

/** A point in the world, in screen units about the origin: right and up. */
export const toScreen = (x, y, z) => [
  RIGHT.x * x + RIGHT.z * z,
  VIEW_UP.x * x + VIEW_UP.y * y + VIEW_UP.z * z,
];
/** ...and the ground under a point of the screen plane. */
export function groundAt(sx, sy) {
  const up = VIEW_UP.x * UP.x + VIEW_UP.z * UP.z;
  return { x: RIGHT.x * sx + UP.x * (sy / up), z: RIGHT.z * sx + UP.z * (sy / up) };
}

function insideGlyph(contours, x, y) {
  let hit = false;
  for (const c of contours) {
    for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
      const [ax, ay] = c[i];
      const [bx, by] = c[j];
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) hit = !hit;
    }
  }
  return hit;
}

/** A word's ink as sample points per letter: along from its middle and up, in cap heights. */
const inkCache = new Map();
function inkOf(text) {
  if (inkCache.has(text)) return inkCache.get(text);
  const letters = [];
  let pen = -wordWidth(text) / 2;
  for (const ch of text) {
    const g = LOGO_GLYPHS[ch];
    const pts = [];
    for (let y = 0.07; y < 1; y += 0.123) {
      for (let x = 0.05; x < g.w; x += 0.1) if (insideGlyph(g.contours, x, y)) pts.push([pen + x, y]);
    }
    letters.push(pts);
    pen += g.w + TRACK;
  }
  inkCache.set(text, letters);
  return letters;
}

/** A point of a standing word in the world: `a` along it, `h` up, `d` out of its front. */
export function wordPoint(spot, a, h, d) {
  return spot.axis === 'z'
    ? [spot.x + d, spot.y + h, spot.z - a]
    : [spot.x + a, spot.y + h, spot.z + d];
}

/** The word's silhouette corners on screen: front face, and the back edge along the top and the left end. */
export function wordCorners(spot) {
  const l = spot.length / 2;
  const d = spot.depth / 2;
  const out = [];
  for (const [a, h, e] of [[-l, 0, d], [l, 0, d], [l, 0, -d], [l, spot.cap, -d], [l, spot.cap, d], [-l, spot.cap, -d],
    [-l, spot.cap, d], [-l, 0, -d]]) out.push(toScreen(...wordPoint(spot, a, h, e)));
  return out;
}

function seen(spot, clear, want) {
  let all = 0;
  let good = 0;
  for (const pts of inkOf(spot.text)) {
    let ok = 0;
    for (const [a, h] of pts) if (clear(...wordPoint(spot, a * spot.cap, h * spot.cap, spot.depth / 2))) ok += 1;
    if (ok < pts.length * want.letter) return 0;
    all += pts.length;
    good += ok;
  }
  return good / all >= want.word ? good / all : 0;
}

const place = (key, axis, x, z, scale = 1) => {
  const w = WORDS[key];
  const cap = w.cap * scale;
  return { key, text: w.text, axis, x, y: 0, z, cap, depth: w.depth * scale, length: wordWidth(w.text) * cap };
};

/** The ground a word stands on, grown by `pad`. */
export function footprint(s, pad = 0) {
  const l = s.length / 2 + pad;
  const d = s.depth / 2 + pad;
  return s.axis === 'z'
    ? { x0: s.x - d, x1: s.x + d, z0: s.z - l, z1: s.z + l }
    : { x0: s.x - l, x1: s.x + l, z0: s.z - d, z1: s.z + d };
}
const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;

/** Can a word stand on the gap from junction k to k + 1 of this street? Its two ends, kerb to kerb, or null. */
function gap(axis, line, k) {
  const alongZ = axis === 'z';
  if (k < 0 || k >= (alongZ ? GRID_J : GRID_I)) return null;
  const i = alongZ ? line : k;
  const j = alongZ ? k : line;
  const d = alongZ ? DIR.PZ : DIR.PX;
  const [i1, j1] = alongZ ? [line, k + 1] : [k + 1, line];
  if (isSegmentClosed(i, j, d) || isBentSegment(i, j, d) || isYStem(i, j, d)) return null;
  if (isBendEnd(i, j) || isBendEnd(i1, j1)) return null;
  if (alongZ && isRiverGap(k)) return null;
  return alongZ
    ? { from: lineZ(k) + halfRoadX(k), to: lineZ(k + 1) - halfRoadX(k + 1) }
    : { from: lineX(k) + halfRoadZ(k), to: lineX(k + 1) - halfRoadZ(k + 1) };
}

/**
 * Every straight two-way street that runs square to the map, off the network's own lanes: its
 * centreline, and how far along it a word can go without standing in a junction. Off the network
 * rather than the grid because a street that ends at the Y or the V stops where the junction was moved to.
 */
function streets(bikes) {
  const net = cityNetwork();
  const byEdge = new Map();
  for (const lane of net.lanes) {
    if (lane.degenerate || lane.edge.bare || lane.path?.kind !== 'line') continue;
    const a = lane.path.at(0);
    const b = lane.path.at(lane.length);
    const axis = Math.abs(a.x - b.x) < 1e-3 ? 'z' : Math.abs(a.z - b.z) < 1e-3 ? 'x' : null;
    if (!axis) continue;
    const ends = axis === 'z' ? [a.z, b.z] : [a.x, b.x];
    const here = { axis, id: lane.id, line: axis === 'z' ? a.x : a.z, from: Math.min(...ends), to: Math.max(...ends) };
    const other = byEdge.get(lane.edge.id);
    byEdge.set(lane.edge.id, other ? {
      axis, line: (other.line + here.line) / 2, from: Math.max(other.from, here.from), to: Math.min(other.to, here.to), both: true,
      // The up-screen kerb: a lane is the same distance off its own kerb on every width of road.
      kerb: Math.min(other.line, here.line) - (HALF_ROAD - LANE),
      // ...and the lane beside it.
      far: other.line < here.line ? other : here,
    } : here);
    const [p, q] = [net.nodeById.get(lane.from), net.nodeById.get(lane.to)];
    if (axis === 'z' && isRiverGap(Math.min(p.gj, q.gj))) byEdge.get(lane.edge.id).bridge = true;
    if (axis === 'x' && p.gj === q.gj && isRiverGap(p.gj - 1)) byEdge.get(lane.edge.id).river = true;
    // Whether that kerb has a bike lane along it (`pickBikeLines`, city/markings.js): a bank road has
    // one on its river side only, and the street along Z that has one has it on both.
    if (bikes && (axis === 'z' ? p.gi === bikes.z && q.gi === bikes.z : byEdge.get(lane.edge.id).river && bikes.banks.includes(p.gj))) {
      byEdge.get(lane.edge.id).bike = true;
    }
  }
  return [...byEdge.values()].filter((s) => s.both && !s.bridge);
}

/** Would shutting these lanes leave some other lane with nowhere to go? A car with every exit shut takes one of them anyway. */
function strands(ids) {
  return cityNetwork().lanes.some((lane) => !lane.degenerate && !ids.has(lane.id)
    && lane.onward.length > 0 && lane.onward.every((o) => ids.has(o?.id)));
}

/**
 * The lanes to shut while a word stands across junction (i, j) of a street along `axis`: the crossing
 * street's, in and out. Null where shutting them `strands` another.
 */
function crossLanes(axis, i, j) {
  const net = cityNetwork();
  const at = `${i},${j}`;
  const ids = new Set(net.lanes.filter((l) => !l.degenerate && (l.to === at || l.from === at) && l.path
    && (Math.abs(l.path.tangentAt(0).x) > 0.5) === (axis === 'z')).map((l) => l.id));
  return strands(ids) ? null : [...ids];
}

/**
 * Plan the words, or null for a city with no room for them, which gets the plain menu.
 *
 * @param opts.clear   (x, y, z) => can the camera see this point?
 * @param opts.clearTrack  the same with no train on the L, which is all Scores asks: a train is past in a second,
 *                     and a car in the street hides as much. `clear` by default.
 * @param opts.near    { x, z } the garage door, which Play would like to stand by: pressing it goes there.
 * @param opts.aspect  the frame's width over its height.
 * @param opts.blocked [{ x, z, r }] things already in the road.
 * @param opts.bikes   { z, banks } the lines with a bike lane (`bikeLines`, city/markings.js), or null.
 */
export function planTitleWords({ clear, clearTrack = clear, near = { x: 0, z: 0 }, aspect, blocked = [], bikes = null }) {
  const medians = medianRuns();
  const free = (spot) => {
    const f = footprint(spot, 0.3);
    if (medians.some((m) => overlaps(m, f))) return false;
    return !blocked.some((b) => b.x > f.x0 - b.r && b.x < f.x1 + b.r && b.z > f.z0 - b.r && b.z < f.z1 + b.r);
  };

  // Play: across each junction of each street, slid along it.
  const tries = [];
  for (const scale of [1, 0.86]) {
    for (const axis of ['z', 'x']) {
      const alongZ = axis === 'z';
      for (let line = 1; line < (alongZ ? GRID_I : GRID_J); line++) {
        for (let k = 1; k < (alongZ ? GRID_J : GRID_I); k++) {
          const a = gap(axis, line, k - 1);
          const b = gap(axis, line, k);
          if (!a || !b) continue;
          let lanes;
          const half = (WORDS.play.cap * scale * wordWidth('PLAY')) / 2;
          for (let c = a.from + half; c <= b.to - half; c += 1.2) {
            const spot = alongZ ? place('play', axis, lineX(line), c, scale) : place('play', axis, c, lineZ(line), scale);
            const away = Math.hypot(spot.x - near.x, spot.z - near.z);
            if (away > 75 || !free(spot)) continue;
            lanes ??= crossLanes(axis, ...(alongZ ? [line, k] : [k, line])) ?? false;
            if (!lanes) break;
            tries.push({ spot, lanes, junction: alongZ ? [line, k] : [k, line],
              score: -away / 22 - (alongZ ? 0 : 0.35) - (scale < 1 ? 0.4 : 0) });
          }
        }
      }
    }
  }
  // Looking is the dear part (a hundred sightlines a spot), so the likeliest are looked at first and it
  // stops at enough of them.
  tries.sort((p, q) => q.score - p.score);
  const plays = [];
  for (const t of tries) {
    if (plays.length >= PLAYS) break;
    const sight = seen(t.spot, clear, SEEN.play);
    if (sight) plays.push({ ...t, score: t.score + sight * 3 });
  }

  // The small words: along the middle of every straight street, looked at once each.
  const small = { settings: [], credits: [], scores: [] };
  for (const street of streets(bikes)) {
    for (const key of ['settings', 'credits', 'scores']) {
      const spare = (street.to - street.from - wordWidth(WORDS[key].text) * WORDS[key].cap) / 2;
      if (spare < 0) continue;
      const mid = (street.from + street.to) / 2;
      const spot = street.axis === 'z' ? place(key, 'z', street.line, mid) : place(key, 'x', mid, street.line);
      const spots = [spot];
      // Slid along the kerb too: it has a tree or a lamp in front of it here and not there.
      for (const slide of [0, -0.6, 0.6]) {
        const at = mid + slide * spare;
        // Past a bike lane is the car lane, which is Credits' to shut; the others have the centreline there.
        if (street.bike && key !== 'credits') continue;
        const off = street.bike ? street.far.line : street.kerb + KERBSIDE;
        spots.push({ ...(street.bike ? { lanes: [street.far.id] } : {}), ...(street.axis === 'z' ? place(key, 'z', off, at) : place(key, 'x', at, off)),
          bonus: key === 'credits' ? KERB_BONUS + (street.river ? RIVER_BONUS : 0) : 0 });
      }
      // Scores as far along as the street goes, either way: the L crosses the one Tyler marked, and the word fits beside it.
      if (key === 'scores') {
        for (const slide of [-1, 1]) spots.push(street.axis === 'z' ? place(key, 'z', street.line, mid + slide * spare) : place(key, 'x', mid + slide * spare, street.line));
      }
      for (const s of spots) {
        if (!free(s)) continue;
        s.box = boxOf(s);
        small[key].push(s);
      }
    }
  }
  const sightOf = (spot) => (spot.sight ??= seen(spot, spot.key === 'scores' ? clearTrack : clear, SEEN.small));

  const wide = aspect >= 1;
  const likes = wide ? LIKES.wide : LIKES.tall;
  const ranked = (key, px, py) => small[key].map((s) => {
    const [x, y] = middle(s.box);
    return { s, cost: Math.hypot(x - px - likes[key][0], y - py - likes[key][1]) / MISS };
  }).filter((c) => c.cost < 45 / MISS).sort((a, b) => a.cost - (a.s.bonus ?? 0) - b.cost + (b.s.bonus ?? 0));
  let best = null;
  for (const play of plays) {
    play.spot.box = boxOf(play.spot);
    const [px, py] = middle(play.spot.box);
    // The nearest few to where it is wanted, and only those are looked at.
    const near2 = (key) => {
      const out = [];
      for (const { s, cost } of ranked(key, px, py)) {
        if (out.length >= NEAREST) break;
        if (!overlaps(footprint(s, 1), footprint(play.spot, 1)) && !collide(s, play.spot) && sightOf(s)) out.push({ s, cost });
      }
      return out;
    };
    const sets = near2('settings');
    const creds = near2('credits');
    for (const a of sets) {
      for (const b of creds) {
        if (a.s.x === b.s.x && a.s.z === b.s.z) continue;
        if (overlaps(footprint(a.s, 1), footprint(b.s, 1)) || collide(a.s, b.s)) continue;
        const lanes = b.s.lanes ? [...new Set([...play.lanes, ...b.s.lanes])] : play.lanes;
        if (lanes !== play.lanes && strands(new Set(lanes))) continue;
        const frame = frameOf([play.spot, a.s, b.s], aspect);
        const score = play.score - offIsland(frame, aspect) * 5 + a.s.sight + b.s.sight - a.cost - b.cost + (b.s.bonus ?? 0) - (frame.zoom / MIN_ZOOM - 1) * (wide ? 2.2 : 1.2);
        if (!best || score > best.score) best = { score, words: [play.spot, a.s, b.s], lanes, junction: play.junction, off: [a.cost * MISS, b.cost * MISS] };
      }
    }
  }
  if (best) fitScores();
  return best;

  /** The readable place nearest where Scores is wanted that clears the other words and is inside their frame. */
  function fitScores() {
    // The plan is kept for every screen of its shape, and a squarer one is cut closer at the sides.
    const frames = (wide ? [aspect, Math.min(aspect, 4 / 3)] : [aspect]).map((a) => ({ a, f: frameOf(best.words, a) }));
    const inside = (b) => frames.every(({ a, f }) => {
      const [x, y] = toScreen(f.x, 0, f.z);
      const w = f.zoom * a * (1 - 2 * MARGIN);
      return b.x0 > x - w && b.x1 < x + w && b.y0 > y - f.zoom * (1 - 2 * MARGIN - FOOT) && b.y1 < y + f.zoom * (1 - 2 * MARGIN);
    });
    const [px, py] = middle(best.words[0].box);
    const spot = ranked('scores', px, py).find(({ s }) => inside(s.box)
      && best.words.every((w) => !overlaps(footprint(s, 1), footprint(w, 1)) && !collide(s, w)) && sightOf(s));
    if (!spot) return;
    best.words.push(spot.s);
    best.off.push(spot.cost * MISS);
  }
}

/**
 * What else uses a kerb, for `blocked`: the drive-through's way in and out, which traffic is waved over
 * while the title is up, and the cruiser parked at the donut shop.
 */
export function kerbTraffic({ burger, donut }) {
  const out = (donut?.carPoints ?? []).map(({ x, z }) => ({ x, z, r: 2 }));
  const path = burger?.path;
  for (let s = 0; path && s <= path.length; s += 1) out.push({ ...path.at(s), r: 1.3 });
  return out;
}

/** How much of the frame has run out over the island's edge into the fog, 0 to 1. */
function offIsland(f, aspect) {
  let off = 0;
  for (let u = -1; u <= 1; u += 0.25) {
    for (let v = -1; v <= 1; v += 0.25) {
      const g = groundAt(u * f.zoom * aspect, v * f.zoom);
      if (Math.abs(f.x + g.x) > HALF_SPAN_X + 7 || Math.abs(f.z + g.z) > HALF_SPAN_Z + 7) off += 1;
    }
  }
  return off / 81;
}

function boxOf(spot) {
  const c = wordCorners(spot);
  const xs = c.map((p) => p[0]);
  const ys = c.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}
const middle = (b) => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];

/** Do two words touch on screen? Their front faces, sampled against each other's slanted outline. */
function collide(a, b, pad = 1.2) {
  if (a.box && b.box && (a.box.x0 > b.box.x1 + pad || b.box.x0 > a.box.x1 + pad
    || a.box.y0 > b.box.y1 + pad || b.box.y0 > a.box.y1 + pad)) return false;
  const inside = (s, [x, y]) => {
    // A standing word is a parallelogram on screen: its ends upright, its foot on a slant.
    const [lx, ly] = toScreen(...wordPoint(s, -s.length / 2, 0, 0));
    const [rx, ry] = toScreen(...wordPoint(s, s.length / 2, 0, 0));
    const thick = s.depth * 0.75 + pad;
    if (x < lx - thick || x > rx + thick) return false;
    const foot = ly + ((ry - ly) * (x - lx)) / (rx - lx);
    return y > foot - thick && y < foot + s.cap * VIEW_UP.y + thick;
  };
  const hits = (s, t) => {
    for (let u = 0; u <= 1; u += 0.05) {
      for (const h of [0, 0.5, 1]) if (inside(t, toScreen(...wordPoint(s, (u - 0.5) * s.length, h * s.cap, 0)))) return true;
    }
    return false;
  };
  return hits(a, b) || hits(b, a);
}

/** The frame that holds every word: the ground at its middle and its half-height. */
export function frameOf(words, aspect) {
  const boxes = words.map(boxOf);
  const x0 = Math.min(...boxes.map((b) => b.x0));
  const x1 = Math.max(...boxes.map((b) => b.x1));
  const y0 = Math.min(...boxes.map((b) => b.y0));
  const y1 = Math.max(...boxes.map((b) => b.y1));
  const zoom = Math.max(MIN_ZOOM, (y1 - y0) / 2 / (1 - 2 * MARGIN - FOOT), (x1 - x0) / 2 / aspect / (1 - 2 * MARGIN));
  // Aimed a little below the words' middle, so the small print has the foot to itself.
  return { ...groundAt((x0 + x1) / 2, (y0 + y1) / 2 - zoom * FOOT), zoom };
}

/** Is a car's body anywhere on a word's ground? For the probe. */
export const carOnWord = (spot, x, z) => {
  const f = footprint(spot, CAR_W / 2 - 0.05);
  return x > f.x0 && x < f.x1 && z > f.z0 && z < f.z1;
};
