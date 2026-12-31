import { FOG_LINES, SHAPE_STASH, fogLineOf } from '../city/blockswaps.js';
import { fogCurve } from './fogline.js';
import { FOG_LINE_AT, ringFogDist, setEdgeFogLine } from './edgefog.js';

// The Fog line tool: Edit mode's handles for where the fog of war begins (Tyler, 2026-12-30: "can you make a tool so I
// can edit the fog boundary line?"). Dev server only, beside Shape the map (game/mapshape.js), which it shares its
// button row, its way from the screen to the ground and its stash with.
//
// The fog itself moves under the drag: the line is redrawn into the one small texture the bank is measured from
// (`setEdgeFogLine`), at most once a frame. What was *planted* by it waits for Rebuild, the trees and grass that keep out
// of the fog. Every drop is kept in the stash, so a reload does not lose it, and Save writes it into `FOG_LINES`.

const NS = 'http://www.w3.org/2000/svg';
const LINE = 'rgb(255, 122, 60)';
/** The fewest points a loop is left with. */
const FEWEST = 8;
/** How far out a point can go, either way: the map the shaders read ends 35 beyond that (`FOG_MAP_SPAN`). */
const FURTHEST = 125;
const css = (el, style) => Object.assign(el.style, style);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const copy = (points) => points.map((p) => [...p]);

/** The loop a city with none drawn starts from: its ring road's own. */
function ringLoop(n = 32) {
  return Array.from({ length: n }, (_, k) => {
    const a = (k / n) * 2 * Math.PI;
    let r = 60;
    while (ringFogDist(r * Math.cos(a), r * Math.sin(a)) < FOG_LINE_AT) r += 0.1;
    return [r * Math.cos(a), r * Math.sin(a)].map((v) => Number(v.toFixed(1)));
  });
}

/**
 * @param seed      the city seed
 * @param toScreen  (x, z) => [px, py]
 * @param toGround  (px, py) => { x, z }
 * @param button    (text, onClick, title) => a button in Edit mode's look
 * @param look      (x, z, zoom) => point the camera
 * @param rebuild   () => reload the page and come back to this tool
 */
export function createFogShape({ seed, toScreen, toGround, button, look, rebuild }) {
  const built = fogLineOf(seed);
  let points = copy(built ?? ringLoop());
  let touched = Boolean(built);
  const opened = JSON.stringify(points);
  let past = [];
  let moved = false;

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'dbg-shape');
  css(svg, { position: 'fixed', inset: 0, width: '100vw', height: '100vh', zIndex: 60, pointerEvents: 'none', display: 'none' });
  document.body.append(svg);
  const path = (attrs) => {
    const el = document.createElementNS(NS, 'path');
    for (const [k, v] of Object.entries({ fill: 'none', 'stroke-linejoin': 'round', ...attrs })) el.setAttribute(k, v);
    svg.append(el);
    return el;
  };
  const seen = path({ stroke: LINE, 'stroke-width': 3 });
  // A wide one nobody sees, to press on: a point goes in where the line is taken hold of.
  const hold = path({ stroke: 'transparent', 'stroke-width': 18 });
  css(hold, { pointerEvents: 'stroke', cursor: 'copy' });
  const dots = document.createElementNS(NS, 'g');
  svg.append(dots);

  // --- The points ---------------------------------------------------------------------------------
  function store() {
    try {
      const kept = JSON.parse(localStorage.getItem(SHAPE_STASH)) ?? {};
      if (JSON.stringify(points) === JSON.stringify(FOG_LINES[seed])) delete kept.fog;
      else kept.fog = { [seed]: points };
      if (Object.keys(kept).length) localStorage.setItem(SHAPE_STASH, JSON.stringify(kept));
      else localStorage.removeItem(SHAPE_STASH);
    } catch { /* private mode: Save still has it */ }
  }
  /** Before a change: remember what it changes. */
  const mark = () => { past.push(copy(points)); if (past.length > 100) past.shift(); };
  function changed() {
    touched = true;
    moved = true;
  }
  function put(k, x, z) {
    points[k] = [clamp(x, -FURTHEST, FURTHEST), clamp(z, -FURTHEST, FURTHEST)]
      .map((v) => Number(v.toFixed(1)));
    changed();
  }
  function remove(k) {
    if (points.length <= FEWEST) return;
    mark();
    points.splice(k, 1);
    changed();
    store();
  }

  // One gesture for both: a point taken hold of, or one put in the line and held from then on.
  let grab = null;
  function take(event, k) {
    const at = toGround(event.clientX, event.clientY);
    grab = { k, id: event.pointerId, dx: points[k][0] - at.x, dz: points[k][1] - at.z, fresh: true };
    svg.setPointerCapture(event.pointerId);
  }
  svg.addEventListener('pointermove', (event) => {
    if (!grab || event.pointerId !== grab.id) return;
    if (grab.fresh) { if (!grab.added) mark(); grab.fresh = false; }
    const at = toGround(event.clientX, event.clientY);
    put(grab.k, at.x + grab.dx, at.z + grab.dz);
  });
  const drop = (event) => {
    if (!grab || event.pointerId !== grab.id) return;
    if (!grab.fresh || grab.added) store();
    grab = null;
  };
  svg.addEventListener('pointerup', drop);
  svg.addEventListener('pointercancel', drop);
  svg.addEventListener('contextmenu', (event) => event.preventDefault());
  hold.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    event.preventDefault();
    const { x, z } = toGround(event.clientX, event.clientY);
    // The curve's samples run a fixed number to each point, so the nearest says which two it goes between.
    const curve = fogCurve(points);
    let best = 0;
    curve.forEach((p, n) => { if (Math.hypot(p[0] - x, p[1] - z) < Math.hypot(curve[best][0] - x, curve[best][1] - z)) best = n; });
    mark();
    const k = Math.floor(best / (curve.length / points.length)) + 1;
    points.splice(k, 0, [0, 0]);
    put(k, x, z);
    take(event, k);
    grab.added = true;
  });

  function dot(k) {
    const el = document.createElementNS(NS, 'circle');
    for (const [name, v] of Object.entries({ r: 8, fill: LINE, stroke: 'white', 'stroke-width': 2.5 })) el.setAttribute(name, v);
    css(el, { pointerEvents: 'auto', cursor: 'grab', touchAction: 'none' });
    const tip = document.createElementNS(NS, 'title');
    tip.textContent = 'Drag to move the fog. Right-click or Alt-click to take the point out';
    el.append(tip);
    el.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (event.button === 2 || event.altKey) remove(k);
      else if (!event.button) take(event, k);
    });
    dots.append(el);
  }
  /** Once a frame while the tool is open: the camera moves from input events with no hook to hear it by. */
  function trace() {
    if (moved) {
      moved = false;
      setEdgeFogLine(points);
      sync();
    }
    while (dots.childElementCount < points.length) dot(dots.childElementCount);
    while (dots.childElementCount > points.length) dots.lastChild.remove();
    const d = `${fogCurve(points).map(([x, z], n) => `${n ? 'L' : 'M'}${toScreen(x, z).map((q) => q.toFixed(1)).join(' ')}`).join('')}Z`;
    seen.setAttribute('d', d);
    hold.setAttribute('d', d);
    points.forEach(([x, z], k) => {
      const [cx, cy] = toScreen(x, z);
      dots.children[k].setAttribute('cx', cx);
      dots.children[k].setAttribute('cy', cy);
    });
  }

  // --- The panel ----------------------------------------------------------------------------------
  const box = document.createElement('div');
  css(box, { display: 'none', width: '280px', padding: '12px 14px', borderRadius: '12px', background: 'rgba(20, 22, 28, 0.9)' });
  const help = document.createElement('div');
  help.textContent = 'Drag a point to move the fog. Press on the line to add one. Right-click or Alt-click a point to remove it.';
  css(help, { fontWeight: 500, lineHeight: 1.4, marginBottom: '10px' });
  const row = document.createElement('div');
  css(row, { display: 'flex', flexWrap: 'wrap', gap: '8px' });
  const undo = button('Undo', () => { points = past.pop() ?? points; changed(); store(); }, 'Take back the last change (⌘Z)');
  const reset = button('Reset', () => {
    mark();
    points = copy(FOG_LINES[seed] ?? ringLoop());
    changed();
    touched = Boolean(FOG_LINES[seed]);
    store();
  }, 'Back to the line in the source');
  const replant = button('Rebuild', rebuild, 'Reload the city, so the trees and grass keep to the new line');
  row.append(undo, reset, replant, button('Whole map', () => look(0, 0, 105), 'Fit the whole line on screen'));
  box.append(help, row);
  function sync() {
    const now = JSON.stringify(points);
    for (const [b, on] of [[undo, past.length > 0], [reset, now !== JSON.stringify(FOG_LINES[seed] ?? ringLoop())], [replant, now !== opened]]) {
      b.disabled = !on;
      css(b, { opacity: on ? 1 : 0.5, cursor: on ? 'pointer' : 'default' });
    }
  }
  for (const b of row.children) b.style.background = 'rgba(255, 255, 255, 0.14)';

  let open = false;
  window.addEventListener('keydown', (event) => {
    if (!open || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.key.toLowerCase() !== 'z' || !past.length) return;
    event.preventDefault();
    undo.click();
  });

  return {
    box, trace,
    show(on) {
      open = on;
      svg.style.display = on ? '' : 'none';
      box.style.display = on ? 'block' : 'none';
      if (on) sync();
    },
    /** For Save, in the shape of `FOG_LINES`. A city whose fog nobody has touched has nothing to write. */
    live: () => (touched ? { [seed]: points } : {}),
  };
}
