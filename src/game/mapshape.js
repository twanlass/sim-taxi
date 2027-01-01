import * as THREE from 'three';
import { ROAD_SWEEPS, RIVER_BENDS, SHAPE_STASH, riverBendOf, sweepsOf } from '../city/blockswaps.js';
import { BEND_LIMITS, bendLines, fitBend, onEase } from '../city/sandbar.js';
import { SWEEP_ANGLE, SWEEP_LIMITS } from '../city/sweep.js';
import { HALF_ROAD, PITCH, lineX, lineZ } from '../city/grid.js';
import { createCollisionView } from './collisionview.js';
import { createFogShape } from './fogshape.js';
import { createPropPlace } from './propplace.js';

// Shape the map: handles and sliders in Edit mode for the river's bend and the hand-curved street (Tyler,
// 2026-12-30: "can you give me a tool to adjust the bend / curve?"). Dev server only, like Save.
//
// **A drag moves an outline, not the city.** The road network, the ground, the trees, the leaves, the
// collision and the boats' course are all built off these numbers at boot, so the new shape is drawn as
// lines over the frozen frame at once and `Rebuild` reloads the page to build it, with the camera put back
// where it was. The unsaved numbers wait in `SHAPE_STASH`, which `riverBendOf` and `sweepsOf` read under
// `?dev`; Save (game/tunesave.js) writes them into `RIVER_BENDS` and `ROAD_SWEEPS`.
//
// The lines come from the city's own arithmetic (`bendLines`, sandbar.js) and every number is held to what
// the map has room for (`fitBend`, `SWEEP_LIMITS`), so an outline that can be drawn can be built.

const VIEW = 'simtaxi-mapshape-view';
const NS = 'http://www.w3.org/2000/svg';
const clamp = (v, [lo, hi]) => Math.min(hi, Math.max(lo, v));
const snap = (v, step) => Math.round(v / step) * step;
const css = (el, style) => Object.assign(el.style, style);

const RIVER_ROWS = [
  ['x', 'Starts at', 0.25, 'Where the river begins to turn'],
  ['drop', 'Length', 0.5, 'How far down the map it runs'],
  ['turn', 'Slant', 1, 'How steeply the middle runs, in degrees'],
  ['inner', 'Roundness', 0.5, 'How wide the two turns are'],
  ['wideStart', 'Width: start', 0.1, 'How wide the river is where it starts to turn'],
  ['wideMiddle', 'Width: middle', 0.1, 'How wide it is half way'],
  ['wideEnd', 'Width: end', 0.1, 'How wide it is where it ends'],
];

/**
 * @param inspect     Edit mode (game/inspect.js)
 * @param controller  the city camera
 * @param canvas      the renderer's canvas
 * @param aspect      () => viewport aspect ratio
 * @param seed        the city seed
 * @param ready       () => true once the city has finished arriving, so freezing it does not freeze it half built
 * @param smash       the city's destructibles, for game/propplace.js
 * @param solid       what the taxi runs into, for game/collisionview.js, or null where nothing steers
 */
export function createMapShape({ inspect, controller, canvas, aspect, seed, ready, smash: smashables = null, solid = null }) {
  const river = riverBendOf(seed);
  if (river) delete river.clear;   // from a stash older than the fog's own line
  const roads = sweepsOf(seed).map((s) => ({ ...s, angle: s.angle ?? SWEEP_ANGLE }));
  const draft = { river: river && { ...river }, roads: roads.map((r) => ({ ...r })) };
  const built = structuredClone(draft);
  const rebuilt = () => JSON.stringify(draft) === JSON.stringify(built);
  // Which tool is open: 'shape', 'fog' (game/fogshape.js), 'smash' (game/propplace.js) or none.
  let open = null;

  // --- Where things are on screen ---------------------------------------------------------------
  const v = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const toScreen = (x, z) => {
    const box = canvas.getBoundingClientRect();
    v.set(x, 0, z).project(controller.camera);
    return [box.left + ((v.x + 1) / 2) * box.width, box.top + ((1 - v.y) / 2) * box.height];
  };
  const toGround = (px, py) => {
    const box = canvas.getBoundingClientRect();
    v.set(((px - box.left) / box.width) * 2 - 1, 1 - ((py - box.top) / box.height) * 2, 0).unproject(controller.camera);
    controller.camera.getWorldDirection(dir);
    const t = -v.y / dir.y;
    return { x: v.x + dir.x * t, z: v.z + dir.z * t };
  };

  // --- The numbers ------------------------------------------------------------------------------
  function setRiver(key, value) {
    const step = RIVER_ROWS.find(([k]) => k === key)[2];
    draft.river = fitBend({ ...draft.river, [key]: snap(value, step) });
    draw();
  }
  function setRoad(k, angle) {
    draft.roads[k].angle = clamp(snap(angle, 1), SWEEP_LIMITS);
    draw();
  }
  /** The slant that puts the middle of the leg nearest `x`. */
  function slantAt(x) {
    let best = draft.river.turn;
    let gap = Infinity;
    for (let turn = BEND_LIMITS.turn[0]; turn <= BEND_LIMITS.turn[1]; turn += 1) {
      const { shape } = bendLines({ ...draft.river, turn });
      const d = Math.abs((shape.x + shape.x1) / 2 - x);
      if (d < gap) { gap = d; best = turn; }
    }
    return best;
  }
  /** The street's edge `off` from its middle, and its middle at 0, from its first junction to the ring. */
  function streetLine({ i, j, angle }, off) {
    const a = (angle * Math.PI) / 180;
    const R = PITCH / Math.sin(a);
    return Array.from({ length: 31 }, (_, k) => {
      const t = (a * k) / 30;
      return [lineX(i) + R - (R + off) * Math.cos(t), lineZ(j) + (R + off) * Math.sin(t)];
    });
  }

  // --- The outline and its handles ----------------------------------------------------------------
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'dbg-shape');
  css(svg, { position: 'fixed', inset: 0, width: '100vw', height: '100vh', zIndex: 60, pointerEvents: 'none', display: 'none' });
  document.body.append(svg);
  const line = (dash) => {
    const el = document.createElementNS(NS, 'path');
    for (const [k, val] of Object.entries({ fill: 'none', stroke: 'white', 'stroke-width': dash ? 1.5 : 3, 'stroke-linejoin': 'round', opacity: dash ? 0.6 : 0.95, ...(dash ? { 'stroke-dasharray': '5 6' } : {}) })) el.setAttribute(k, val);
    el.style.filter = 'drop-shadow(0 0 2px rgba(0,0,0,0.75))';
    svg.append(el);
    return { put: (pts) => el.setAttribute('d', pts.map(([x, z], n) => `${n ? 'L' : 'M'}${toScreen(x, z).map((q) => q.toFixed(1)).join(' ')}`).join('')) };
  };
  // The big blue ones move a point; the small white ones, on the banks, set how wide the river is there.
  const handle = (title, cursor, onDrag, small = false) => {
    const el = document.createElementNS(NS, 'circle');
    for (const [k, val] of Object.entries({ r: small ? 7 : 11, fill: small ? 'white' : 'rgb(46, 108, 230)', stroke: small ? 'rgb(46, 108, 230)' : 'white', 'stroke-width': 3 })) el.setAttribute(k, val);
    css(el, { pointerEvents: 'auto', cursor, touchAction: 'none' });
    const tip = document.createElementNS(NS, 'title');
    tip.textContent = title;
    el.append(tip);
    let grab = null;
    el.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
      el.setPointerCapture(event.pointerId);
      // Held where it was taken, so the first move does not jump it onto the pointer.
      const at = toGround(event.clientX, event.clientY);
      grab = { x: el.at[0] - at.x, z: el.at[1] - at.z };
    });
    el.addEventListener('pointermove', (event) => {
      if (!grab) return;
      const at = toGround(event.clientX, event.clientY);
      onDrag({ x: at.x + grab.x, z: at.z + grab.z });
    });
    const drop = () => { grab = null; };
    el.addEventListener('pointerup', drop);
    el.addEventListener('pointercancel', drop);
    svg.append(el);
    return { put: (x, z) => { el.at = [x, z]; const [cx, cy] = toScreen(x, z); el.setAttribute('cx', cx); el.setAttribute('cy', cy); } };
  };
  const riverUi = river && {
    north: line(), south: line(), middle: line(true),
    start: handle('Where the river starts to turn', 'ew-resize', ({ x }) => setRiver('x', x)),
    leg: handle('How steeply the middle runs', 'ew-resize', ({ x }) => setRiver('turn', slantAt(x))),
    end: handle('How far down it runs', 'ns-resize', ({ z }) => setRiver('drop', draft.river.drop + z - riverUi.endZ)),
    endZ: 0,
    // Two to a point, one on each bank: dragged square to the river, and both banks move.
    widths: ['wideStart', 'wideMiddle', 'wideEnd'].flatMap((key, n) => [1, -1].map((out) => ({
      n, out, tie: line(true),
      dot: handle('How wide the river is here', 'grab', ({ x, z }) => {
        const at = riverUi.at[n];
        setRiver(key, 2 * out * ((x - at.x) * at.nx + (z - at.z) * at.nz));
      }, true),
    }))),
    at: [],
  };
  const roadUi = roads.map((_, k) => ({
    a: line(), b: line(), middle: line(true),
    end: handle('Where the street meets the ring road', 'ew-resize', ({ x }) => {
      setRoad(k, (2 * Math.atan((x - lineX(draft.roads[k].i)) / PITCH) * 180) / Math.PI);
    }),
  }));

  function trace() {
    if (riverUi) {
      const { shape, north, south, middle, widths } = bendLines(draft.river);
      riverUi.at = widths;
      for (const { n, out, tie, dot } of riverUi.widths) {
        const { x, z, nx, nz, wide } = widths[n];
        const by = (out * wide) / 2;
        // The south one sits on the bank as built, which has a curve of its own into the first turn.
        const at = out < 0 ? onEase(shape, [x + nx * by, z + nz * by]) : [x + nx * by, z + nz * by];
        tie.put([[x, z], at]);
        dot.put(...at);
      }
      riverUi.north.put(north);
      riverUi.south.put(south);
      riverUi.middle.put(middle);
      const { midZ } = shape;
      riverUi.start.put(shape.x, midZ);
      riverUi.leg.put(widths[1].x, widths[1].z);
      riverUi.endZ = midZ + shape.drop;
      riverUi.end.put(shape.x1, riverUi.endZ);
    }
    roadUi.forEach((ui, k) => {
      const road = draft.roads[k];
      ui.a.put(streetLine(road, HALF_ROAD));
      ui.b.put(streetLine(road, -HALF_ROAD));
      const middle = streetLine(road, 0);
      ui.middle.put(middle);
      ui.end.put(...middle[middle.length - 1]);
    });
  }

  // --- The panel ----------------------------------------------------------------------------------
  const wrap = document.createElement('div');
  wrap.className = 'dbg-shape';   // kept by Edit mode's clean view (index.html)
  css(wrap, {
    position: 'fixed', left: 'calc(var(--safe-left, 0px) + 10px)', bottom: 'calc(var(--safe-bottom, 0px) + 10px)', zIndex: 62,
    display: 'none', flexDirection: 'column', alignItems: 'flex-start', gap: '8px', color: '#fff',
    font: '600 13px var(--game-font, system-ui)', userSelect: 'none',
  });
  const button = (text, onClick, title = '') => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.title = title;
    css(b, { border: 0, borderRadius: '999px', padding: '9px 14px', font: 'inherit', color: '#fff', cursor: 'pointer', background: 'rgba(20, 22, 28, 0.82)' });
    b.addEventListener('click', () => { b.blur(); onClick(); });
    return b;
  };
  const box = document.createElement('div');
  css(box, { display: 'none', width: '280px', padding: '12px 14px', borderRadius: '12px', background: 'rgba(20, 22, 28, 0.9)' });
  const syncs = [];
  const group = (title, x, z, zoom) => {
    const head = button(`${title} ⌖`, () => look(x, z, zoom), 'Go there');
    css(head, { display: 'block', padding: '2px 0', margin: '2px 0 6px', background: 'transparent' });
    box.append(head);
  };
  const slider = (label, title, [min, max], step, get, set) => {
    const row = document.createElement('label');
    row.title = title;
    css(row, { display: 'grid', gridTemplateColumns: '92px 1fr 40px', alignItems: 'center', gap: '8px', margin: '4px 0', fontWeight: 500 });
    const name = document.createElement('span');
    name.textContent = label;
    const input = document.createElement('input');
    Object.assign(input, { type: 'range', min, max, step });
    css(input, { width: '100%', minWidth: 0 });
    const value = document.createElement('span');
    value.style.textAlign = 'right';
    input.addEventListener('input', () => set(Number(input.value)));
    syncs.push(() => { input.value = get(); value.textContent = String(Number(get().toFixed(2))); });
    row.append(name, input, value);
    box.append(row);
  };
  if (river) {
    group('River bend', -66, 26, 34);
    for (const [key, label, step, title] of RIVER_ROWS) slider(label, title, BEND_LIMITS[key], step, () => draft.river[key], (n) => setRiver(key, n));
  }
  roads.forEach(({ i, j }, k) => {
    group(roads.length > 1 ? `Street curve ${k + 1}` : 'Street curve', lineX(i) + 4, lineZ(j) + PITCH / 2, 24);
    slider('Angle', 'How far off its line the street arrives at the ring road, in degrees', SWEEP_LIMITS, 1, () => draft.roads[k].angle, (n) => setRoad(k, n));
  });
  const actions = document.createElement('div');
  css(actions, { display: 'flex', gap: '8px', marginTop: '10px' });
  const rebuild = button('Rebuild', () => reload(), 'Reload the city in this shape, with the camera left where it is');
  const undo = button('Undo', () => {
    draft.river = built.river && { ...built.river };
    draft.roads = built.roads.map((r) => ({ ...r }));
    draw();
  }, 'Back to the shape the city has now');
  actions.append(rebuild, undo);
  box.append(actions);
  const flip = (tool) => () => { open = open === tool ? null : tool; show(); };
  const toggle = button('Shape the map', flip('shape'), 'Drag the river’s bend and the curved street');
  if (!river && !roads.length) toggle.style.display = 'none';
  const fogToggle = button('Fog line', flip('fog'), 'Drag the line where the fog begins');
  const fog = createFogShape({ seed, toScreen, toGround, button, look, rebuild: () => reload() });
  const smashToggle = button('Destructibles', flip('smash'), 'Put down, move and take away the things the taxi smashes');
  const smash = smashables && createPropPlace({ seed, canvas, toScreen, toGround, button, look, rebuild: () => reload(), ...smashables });
  // Not a tool of its own: it stays up under whichever one is open, and in Play.
  const collision = solid && createCollisionView({ ...solid, fog: () => JSON.stringify(fog.live()), toScreen, toGround, button });
  const tools = document.createElement('div');
  css(tools, { display: 'flex', gap: '8px' });
  tools.append(toggle, fogToggle, ...(smash ? [smashToggle] : []), ...(collision ? [collision.toggle] : []));
  wrap.append(...(collision ? [collision.key] : []), box, fog.box, ...(smash ? [smash.box] : []), tools);
  document.body.append(wrap);

  function look(x, z, zoom) {
    controller.state.target.set(x, 0, z);
    controller.state.zoom = zoom;
    controller.update(aspect());
  }
  function draw() {
    for (const sync of syncs) sync();
    const same = rebuilt();
    for (const b of [rebuild, undo]) { b.disabled = same; b.style.opacity = same ? 0.5 : 1; b.style.cursor = same ? 'default' : 'pointer'; }
    rebuild.style.background = same ? 'rgba(255, 255, 255, 0.14)' : 'rgba(46, 108, 230, 0.92)';
    undo.style.background = 'rgba(255, 255, 255, 0.14)';
    trace();
  }
  // The camera moves from input events with no hook to hear it by, so the outline is laid again each frame.
  let frame = 0;
  const follow = () => { if (open === 'fog') fog.trace(); else if (open === 'smash') smash.trace(); else trace(); frame = requestAnimationFrame(follow); };
  function show() {
    const on = inspect.state.on;
    wrap.style.display = on ? 'flex' : 'none';
    box.style.display = open === 'shape' ? 'block' : 'none';
    svg.style.display = on && open === 'shape' ? '' : 'none';
    fog.show(on && open === 'fog');
    smash?.show(on && open === 'smash');
    toggle.textContent = open === 'shape' ? 'Done shaping' : 'Shape the map';
    fogToggle.textContent = open === 'fog' ? 'Done with the fog' : 'Fog line';
    smashToggle.textContent = open === 'smash' ? 'Done placing' : 'Destructibles';
    cancelAnimationFrame(frame);
    if (on && open) { if (open === 'shape') draw(); follow(); }
  }
  inspect.watch(show);

  // --- Rebuilding -----------------------------------------------------------------------------------
  /** Only what differs from the source, so a number left alone goes on following it. */
  function differing() {
    const off = (now, src) => Object.fromEntries(Object.entries(now ?? {}).filter(([k, n]) => src?.[k] !== n));
    const bend = off(draft.river, RIVER_BENDS[seed]);
    const streets = draft.roads.map((r, k) => off(r, ROAD_SWEEPS[seed]?.[k]));
    return {
      ...(Object.keys(bend).length ? { rivers: { [seed]: bend } } : {}),
      ...(streets.some((s) => Object.keys(s).length) ? { roads: { [seed]: streets } } : {}),
    };
  }
  function reload() {
    const { target } = controller.state;
    try {
      // The fog's own line and what was put down are kept as they change (game/fogshape.js, game/propplace.js).
      const { fog: line, smash: put } = JSON.parse(localStorage.getItem(SHAPE_STASH)) ?? {};
      const changed = { ...differing(), ...(line ? { fog: line } : {}), ...(put ? { smash: put } : {}) };
      if (Object.keys(changed).length) localStorage.setItem(SHAPE_STASH, JSON.stringify(changed));
      else localStorage.removeItem(SHAPE_STASH);
      sessionStorage.setItem(VIEW, JSON.stringify({ x: target.x, z: target.z, tall: controller.camera.top, tool: open, solid: collision?.on() }));
    } catch {
      toggle.textContent = 'This browser will not keep the shape';
      return;
    }
    location.reload();
  }
  let view = null;
  try { view = JSON.parse(sessionStorage.getItem(VIEW)); sessionStorage.removeItem(VIEW); } catch { /* nothing kept */ }
  if (view) {
    const wait = setInterval(() => {
      if (!ready()) return;
      clearInterval(wait);
      open = view.tool === undefined ? 'shape' : view.tool;
      if (view.solid) collision?.set(true);
      inspect.set(true, { keep: true });
      look(view.x, view.z, controller.state.zoom);
      // The size it was drawn at, not the zoom behind it: free driving scales the frame as well (`fit`, main.js).
      look(view.x, view.z, (controller.state.zoom * view.tall) / controller.camera.top);
    }, 100);
  }
  show();

  // For Save: what the source says and what is on the sliders, in the shape of the two consts.
  return {
    fog,
    smash,
    collision,
    rivers: () => (draft.river ? { [seed]: draft.river } : {}),
    roads: () => (!draft.roads.length ? {} : { [seed]: { ...draft.roads.map(({ angle }) => ({ angle })) } }),
  };
}
