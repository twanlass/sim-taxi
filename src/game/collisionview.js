// Edit mode's Collision button: what the free-driven taxi cannot drive into, painted over the city (Tyler, 2026-12-31:
// "can we add a collision view to the editor?"). Dev server only, beside Destructibles (game/propplace.js).
//
// It is the collider's own field (`createCollider`, game/freedrive.js) and not a copy of it: a pixel is painted where
// `distance` is negative, in the colour of what `wallKind` says is there. So paint with nothing drawn under it is a wall
// the player cannot see, and a wall with no paint is one the car drives through. `?driveviz=walls` (game/wallviz.js)
// draws the same field as lines in the scene; this one fills it, and follows what comes and goes.
//
// The camera is orthographic, so the ground goes to the screen by one affine matrix: the field is painted once into a
// canvas laid flat on the ground (y = 0) and the browser moves it with the camera. Nothing of it is in the scene, so
// the renderer and the effects do not know it is there. A building is painted over its base, not its roof.

import { HYDRANT_R } from './hydrants.js';

const NS = 'http://www.w3.org/2000/svg';
const css = (el, style) => Object.assign(el.style, style);

/** What `wallKind` answers, as drawn: [label, [r, g, b], how solid the fill is]. */
export const KINDS = {
  building: ['Building', [255, 60, 70], 0.42],
  wall: ['Breakable wall', [255, 150, 40], 0.55],
  tree: ['Tree', [70, 220, 90], 0.6],
  car: ['Parked car, truck', [200, 90, 255], 0.5],
  river: ['Water', [50, 140, 255], 0.38],
  edge: ['Edge of the map', [255, 255, 255], 0.22],
};
const SMASH = 'rgb(255, 214, 60)';
/** How far out from the middle of the map is painted, a tile's side, and the grid the field is read on, in units. */
const SPAN = 120;
export const TILE = 8;
const CELL = 0.25;
/** Canvas pixels to a unit, and how wide the line along a wall is, in units. */
const PX = 8;
const EDGE = 0.14;
/** Milliseconds a frame for painting. */
const BUDGET = 8;
/** The drawn taxi, as the things it smashes measure it (`TAXI_HALF_LEN`, `TAXI_HALF_W` in game/streetprops.js). */
const BODY = [2, 1];

/**
 * One tile of the field from (x0, z0), as RGBA `TILE * PX` to a side, or null where there is nothing to paint.
 *
 * @param bodyR  the taxi's radius: a faint line where its middle stops
 */
export function paintTile(collider, x0, z0, bodyR) {
  // Nothing within the tile's own corner of its middle, with room over: the field is a distance, near enough.
  if (collider.distance(x0 + TILE / 2, z0 + TILE / 2) > TILE * 1.1 + bodyR) return null;
  const n = TILE / CELL;
  const d = new Float32Array((n + 1) * (n + 1));
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) d[j * (n + 1) + i] = collider.distance(x0 + i * CELL, z0 + j * CELL);
  const side = TILE * PX;
  const out = new Uint8ClampedArray(side * side * 4);
  const each = PX * CELL;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * (n + 1) + i;
      const [a, b, c, e] = [d[k], d[k + 1], d[k + n + 1], d[k + n + 2]];
      const low = Math.min(a, b, c, e);
      if (low > bodyR + EDGE) continue;
      const kind = low < 0 ? KINDS[collider.wallKind(x0 + (i + 0.5) * CELL, z0 + (j + 0.5) * CELL)] ?? KINDS.building : null;
      for (let q = 0; q < each; q++) {
        for (let p = 0; p < each; p++) {
          const [u, v] = [(p + 0.5) / each, (q + 0.5) / each];
          const at = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + e * u) * v;
          const o = ((j * each + q) * side + i * each + p) * 4;
          if (at < 0) {
            out.set(kind[1], o);
            out[o + 3] = 255 * (at > -EDGE ? 0.95 : kind[2]);
          } else if (Math.abs(at - bodyR) < EDGE / 2) out.set([255, 255, 255, 90], o);
        }
      }
    }
  }
  return out;
}

/**
 * @param collider    `createCollider`'s answer
 * @param bodyR       () => the taxi's radius
 * @param gate        () => the drawbridge's arms while they are down, `{ cx, cz, hx, hz }`, or null
 * @param breakables  the graveyard's wall, `{ chunks, bounds }`, or null
 * @param capsules    what is parked; one with `open` set is out of the way
 * @param columns     the L's, which the taxi is steered round: `[{ x, z, r }]`
 * @param taxi        `{ x, z, yaw }`
 * @param sets        `{ hydrant, fence, street }`: what it smashes
 * @param fog         () => the fog line, as something to tell a change by
 * @param toScreen    (x, z) => [px, py]
 * @param toGround    (px, py) => { x, z }
 * @param button      (text, onClick, title) => a button in Edit mode's look
 */
export function createCollisionView({ collider, bodyR, gate, breakables, capsules, columns, taxi, sets, fog, toScreen, toGround, button }) {
  let on = false;
  let frame = 0;
  let canvas = null;
  let ctx = null;
  let marks = null;
  let queue = [];

  // --- What has moved since it was painted ------------------------------------------------------------
  /** `[key, rect]` for each thing that comes and goes. A rect is where its paint can have changed. */
  function moving() {
    const box = gate?.() ?? null;
    return [
      ['gate', box ? 1 : 0, box && { x0: box.cx - box.hx, x1: box.cx + box.hx, z0: box.cz - box.hz, z1: box.cz + box.hz }],
      ...(breakables ? [['wall', breakables.chunks.reduce((sum, c) => sum + (c.alive ? 1 : 0), 0), breakables.bounds]] : []),
      ...capsules.map((c, k) => [`capsule${k}`, c.open ? 1 : 0,
        { x0: Math.min(c.ax, c.bx) - c.r, x1: Math.max(c.ax, c.bx) + c.r, z0: Math.min(c.az, c.bz) - c.r, z1: Math.max(c.az, c.bz) + c.r }]),
    ];
  }
  const painted = new Map();   // key -> [state, rect]
  let line = '';
  let lineAt = 0;
  function ask(rect) {
    const pad = bodyR() + 1;
    const [i0, i1, j0, j1] = [rect.x0 - pad, rect.x1 + pad, rect.z0 - pad, rect.z1 + pad].map((v) => Math.floor((v + SPAN) / TILE));
    const most = (2 * SPAN) / TILE - 1;
    for (let j = Math.max(0, j0); j <= Math.min(most, j1); j++) {
      for (let i = Math.max(0, i0); i <= Math.min(most, i1); i++) {
        if (!queue.some((t) => t.i === i && t.j === j)) queue.push({ i, j });
      }
    }
    // What is on screen first.
    const mid = toGround(window.innerWidth / 2, window.innerHeight / 2);
    const far = ({ i, j }) => Math.hypot((i + 0.5) * TILE - SPAN - mid.x, (j + 0.5) * TILE - SPAN - mid.z);
    queue.sort((a, b) => far(a) - far(b));
  }
  const everything = () => ask({ x0: -SPAN, x1: SPAN, z0: -SPAN, z1: SPAN });
  function watch(now) {
    for (const [key, state, rect] of moving()) {
      const was = painted.get(key);
      if (was && was[0] !== state) ask(rect ?? was[1]);
      if (!was || was[0] !== state) painted.set(key, [state, rect ?? was?.[1]]);
    }
    // A fog line being dragged moves the edge of the whole map, so it is painted again once it has come to rest.
    const at = fog();
    if (at !== line) { line = at; lineAt = now; } else if (lineAt && now - lineAt > 300) { lineAt = 0; everything(); }
  }
  function paint() {
    const until = performance.now() + BUDGET;
    while (queue.length && performance.now() < until) {
      const { i, j } = queue.shift();
      const side = TILE * PX;
      const data = paintTile(collider, i * TILE - SPAN, j * TILE - SPAN, bodyR());
      if (data) ctx.putImageData(new ImageData(data, side, side), i * side, j * side);
      else ctx.clearRect(i * side, j * side, side, side);
    }
  }

  // --- What is drawn afresh every frame -----------------------------------------------------------------
  const f = (v) => v.toFixed(2);
  const boxPath = (x, z, hx, hz, turn) => {
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    return `M${[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => `${f(x + a * hx * c + b * hz * s)} ${f(z - a * hx * s + b * hz * c)}`).join('L')}Z`;
  };
  const ring = (x, z, r) => `M${f(x - r)} ${f(z)}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
  function smashable() {
    let d = '';
    for (const { holder, state } of sets.hydrant.list) if (state === 'up') d += ring(holder.position.x, holder.position.z, HYDRANT_R);
    for (const p of sets.street.props) {
      if (p.state !== 'standing') continue;
      const k = p.kind === 'bench' ? 1 : 1.25;   // `scaleOf`, game/streetprops.js
      d += boxPath(p.holder.position.x, p.holder.position.z, p.half.x * k, p.half.z * k, p.turn ?? 0);
    }
    for (const run of sets.fence.runs) {
      if (!run.hit) d += boxPath(run.holder.position.x, run.holder.position.z, run.len / 2, 0.18, Math.atan2(-run.tz, run.tx));
    }
    return d;
  }
  function build() {
    canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2 * SPAN * PX;
    ctx = canvas.getContext('2d');
    const svg = document.createElementNS(NS, 'svg');
    const flat = document.createElementNS(NS, 'g');
    const path = (attrs) => {
      const el = document.createElementNS(NS, 'path');
      for (const [k, v] of Object.entries({ fill: 'none', 'vector-effect': 'non-scaling-stroke', 'stroke-width': 2, ...attrs })) el.setAttribute(k, v);
      flat.append(el);
      return el;
    };
    marks = {
      svg, flat,
      columns: path({ stroke: 'white', 'stroke-dasharray': '3 3', d: columns.map((c) => ring(c.x, c.z, c.r)).join('') }),
      smash: path({ stroke: SMASH, fill: 'rgba(255, 214, 60, 0.3)' }),
      body: path({ stroke: 'white', 'stroke-width': 2.5 }),
      box: path({ stroke: SMASH, 'stroke-dasharray': '4 3' }),
    };
    svg.append(flat);
    // Under the tools' own handles. The class keeps them in Edit mode's clean view (index.html).
    for (const el of [canvas, svg]) {
      el.setAttribute('class', 'dbg-shape');
      css(el, { position: 'fixed', left: 0, top: 0, zIndex: 59, pointerEvents: 'none', maxWidth: 'none' });
    }
    css(canvas, { transformOrigin: '0 0' });
    css(svg, { width: '100vw', height: '100vh' });
    document.body.append(canvas, svg);
  }
  function tick(now) {
    watch(now);
    paint();
    const [ox, oy] = toScreen(0, 0);
    const [ax, ay] = toScreen(100, 0).map((v, k) => (v - [ox, oy][k]) / 100);
    const [bx, by] = toScreen(0, 100).map((v, k) => (v - [ox, oy][k]) / 100);
    marks.flat.setAttribute('transform', `matrix(${ax} ${ay} ${bx} ${by} ${ox} ${oy})`);
    canvas.style.transform = `matrix(${[ax / PX, ay / PX, bx / PX, by / PX, ox - SPAN * (ax + bx), oy - SPAN * (ay + by)].join()})`;
    marks.smash.setAttribute('d', smashable());
    marks.body.setAttribute('d', ring(taxi.x, taxi.z, bodyR()));
    marks.box.setAttribute('d', boxPath(taxi.x, taxi.z, ...BODY, taxi.yaw));
    frame = requestAnimationFrame(tick);
  }

  // --- The button and what the colours are ----------------------------------------------------------------
  const key = document.createElement('div');
  css(key, { display: 'none', width: '300px', boxSizing: 'border-box', padding: '10px 14px', borderRadius: '12px', background: 'rgba(20, 22, 28, 0.9)', fontWeight: 500, gridTemplateColumns: '1fr 1fr', gap: '5px 10px' });
  const row = (label, color, style, title) => {
    const el = document.createElement('div');
    el.title = title;
    css(el, { display: 'flex', alignItems: 'center', gap: '7px' });
    const swatch = document.createElement('span');
    css(swatch, { width: '11px', height: '11px', flex: 'none', boxSizing: 'border-box', borderRadius: '3px', border: `2px solid ${color}`, ...style });
    el.append(swatch, label);
    key.append(el);
  };
  for (const [label, rgb] of Object.values(KINDS)) row(label, `rgb(${rgb})`, { background: `rgba(${rgb}, 0.45)` }, 'Stops the taxi');
  row('Destructible', SMASH, { background: 'rgba(255, 214, 60, 0.3)' }, 'Smashed by the taxi’s dashed box');
  row('L train column', 'white', { borderStyle: 'dashed', borderRadius: '50%' }, 'The taxi is steered round it');
  row('The taxi', 'white', { borderRadius: '50%' }, 'The circle is what walls stop. Its middle goes no further than the faint white line');
  const toggle = button('Collision', () => set(!on), 'Show what the taxi cannot drive into. It stays on in Play');
  function set(want) {
    on = want;
    if (on && !canvas) build();
    if (on) { painted.clear(); queue = []; line = fog(); lineAt = 0; everything(); }
    for (const el of canvas ? [canvas, marks.svg] : []) el.style.display = on ? '' : 'none';
    key.style.display = on ? 'grid' : 'none';
    toggle.textContent = on ? 'Hide collision' : 'Collision';
    cancelAnimationFrame(frame);
    if (on) frame = requestAnimationFrame(tick);
  }
  return { key, toggle, set, on: () => on, painting: () => queue.length };
}
