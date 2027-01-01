import { PLACED_PROPS, SHAPE_STASH } from '../city/blockswaps.js';
import { KERB_IN } from '../city/hydrants.js';
import { placedPlan, spotOf } from '../city/placedprops.js';
import { BENCH_HALF, CAFE_HALF, CART_HALF, MAILBOX_HALF, NEWSBOX_HALF, SANDWICH_HALF } from '../geometry/streetprops.js';

// The Destructibles tool: Edit mode's way to put down, move, turn and take away the things the taxi smashes (Tyler,
// 2026-12-31: "Add support to our ?dev editor to place destructibles"). Dev server only, beside the Fog line
// (game/fogshape.js), whose stash, button row and way to the ground it shares.
//
// **What is put down is the real thing, at once.** Each system builds one more of its own (`add`) and can take one
// out of its list (`take`, `put`), so there is nothing to rebuild: press Play and drive through it. The ones the
// generator stood are here too. Moving one is taking it away and putting its like down somewhere else, which is
// how it is written (`PLACED_PROPS`, city/blockswaps.js).
//
// The whole of the tool's state is `spots`, a list of plain objects, and `apply` makes the city match it. So Undo is
// the last list again. A drag moves the thing itself and is only written down when it is let go.

const NS = 'http://www.w3.org/2000/svg';
const PLACED = 'rgb(255, 122, 60)';
const BLUE = 'rgba(46, 108, 230, 0.92)';
const QUIET = 'rgba(255, 255, 255, 0.14)';
const css = (el, style) => Object.assign(el.style, style);
const round = (v) => Number(v.toFixed(2));

const scaled = ({ x, z }) => ({ x: x * 1.25, z: z * 1.25 });   // `PROP_SCALE`, game/streetprops.js
/**
 * `half` is the footprint, `kerb` whether it stands at the kerb facing the road, `step` how far a turn goes. One with no
 * `step` is never turned by hand: it is always square to the nearest kerb (Tyler, 2026-12-31: "instead of a turn option,
 * can we simply have newspaper + mailbox auto paralell w/ the curb?").
 */
const KINDS = {
  hydrant: { label: 'Fire hydrant', half: { x: 0.35, z: 0.35 }, kerb: true, step: 90 },
  fence: { label: 'Wood fence', step: 90 },
  mailbox: { label: 'Mailbox', half: scaled(MAILBOX_HALF), kerb: true },
  cart: { label: 'Hot dog cart', half: scaled(CART_HALF), kerb: true, step: 15 },
  newsbox: { label: 'Newspaper box', half: scaled(NEWSBOX_HALF), kerb: true },
  sandwich: { label: 'Sandwich board', half: scaled(SANDWICH_HALF), step: 15 },
  cafe: { label: 'Café table', half: scaled(CAFE_HALF), step: 15 },
  bench: { label: 'Bench', half: BENCH_HALF, step: 15 },
};
/** A new fence's length, and the least and most one can be dragged to. */
const FENCE_LEN = 4.8;
const FENCE_LENS = [2.4, 24];
/** How near the kerb line a kerbside thing is taken to stand on it, in or out. */
const KERB_PULL = 1.3;
/** How far off a kerb still turns a thing that has no turn of its own. */
const KERB_FACE = 16;
/** The rings the nearest kerb is looked for on, and how far either side of it its line is measured. */
const KERB_STEP = 0.25;
const KERB_SPAN = 0.4;
const WHY = {
  road: 'On the road: traffic would drive through it.',
  water: 'In the water.',
  wall: 'Inside a building or a wall.',
  hidden: 'A building or a tree may hide this spot from the camera.',
};
const HELP = 'Pick one, then click the map to put it down. Drag a dot to move it.';

/**
 * The kerb nearest (x, z): `{ x, z, degrees, d }`, the spot `KERB_IN` in from it, the way out to its road and how far
 * off it is. Null with none within `reach`. Read off the road itself and not the blocks' bounds, so a kerb that curves
 * (a bent street, the loading bay) answers like a straight one.
 *
 * @param onRoad  (x, z) => whether that is road
 */
export function kerbSpot(onRoad, x, z, reach = KERB_PULL) {
  const inRoad = onRoad(x, z);
  /** Where the road starts or stops between `a` and `b` along (dx, dz) from (ox, oz). */
  const crossing = (ox, oz, dx, dz, a, b) => {
    const from = onRoad(ox + dx * a, oz + dz * a);
    for (let k = 0; k < 20; k++) {
      const mid = (a + b) / 2;
      if (onRoad(ox + dx * mid, oz + dz * mid) === from) a = mid; else b = mid;
    }
    return (a + b) / 2;
  };
  let best = null;
  for (let r = KERB_STEP; !best && r < reach + KERB_STEP; r += KERB_STEP) {
    for (let k = 0; k < 72; k++) {
      const a = (k * Math.PI) / 36;
      const [dx, dz] = [Math.cos(a), Math.sin(a)];
      if (onRoad(x + dx * r, z + dz * r) === inRoad) continue;
      const d = crossing(x, z, dx, dz, 0, r);
      if (!best || d < best.d) best = { d, dx, dz };
    }
  }
  if (!best || best.d > reach) return null;
  const { d } = best;
  const [kx, kz] = [x + best.dx * d, z + best.dz * d];
  let [nx, nz] = inRoad ? [-best.dx, -best.dz] : [best.dx, best.dz];
  // The scan's way out is only good to 5 degrees, so it is squared to the kerb a box's width either side.
  const [a, b] = [-KERB_SPAN, KERB_SPAN].map((t) => {
    const [ox, oz] = [kx - nz * t, kz + nx * t];
    if (onRoad(ox - nx * KERB_SPAN, oz - nz * KERB_SPAN) || !onRoad(ox + nx * KERB_SPAN, oz + nz * KERB_SPAN)) return null;
    const out = crossing(ox, oz, nx, nz, -KERB_SPAN, KERB_SPAN);
    return [ox + nx * out, oz + nz * out];
  });
  if (a && b) {
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    [nx, nz] = [(b[1] - a[1]) / long, -(b[0] - a[0]) / long];
  }
  return { x: kx - nx * KERB_IN, z: kz - nz * KERB_IN, degrees: (Math.round((Math.atan2(-nz, nx) * 180) / Math.PI) + 360) % 360, d };
}

/**
 * @param seed      the city seed
 * @param canvas    the renderer's
 * @param toScreen  (x, z) => [px, py]
 * @param toGround  (px, py) => { x, z }
 * @param button    (text, onClick, title) => a button in Edit mode's look
 * @param look      (x, z, zoom) => point the camera
 * @param rebuild   () => reload the page and come back to this tool
 * @param placed    `createPlacedProps`'s answer
 * @param onRoad    (x, z) => whether that is road, for the kerbs
 * @param blocked   (x, z) => 'road', 'water', 'wall' or null
 * @param seen      (x, z) => whether the camera has a clear line to it
 * @param sets      `{ hydrant, fence, street }`: the three systems
 */
export function createPropPlace({ seed, canvas, toScreen, toGround, button, look, rebuild, placed, onRoad, blocked, seen, sets }) {
  const setOf = (kind) => sets[kind] ?? sets.street;
  const floor = (x, z) => placed.floor(x, z);

  // --- What there is ------------------------------------------------------------------------------
  // `homes` is what the generator stood, by id; `up` what each id has in the city now, and what it was built from.
  const homes = new Map();
  const up = new Map();
  let ids = 0;
  const key = (s) => [s.kind, s.x, s.z, s.degrees, s.more].join();
  const isHome = (s) => { const h = homes.get(s.id); return Boolean(h) && !s.gone && key(h.spot) === key(s); };

  function readSpot(p, kind) {
    const { x, z } = spotOf(p, kind);
    if (kind === 'fence') return { kind, x, z, degrees: Math.abs(p.x1 - p.x0) > Math.abs(p.z1 - p.z0) ? 0 : 90, more: Math.hypot(p.x1 - p.x0, p.z1 - p.z0) };
    if (kind === 'hydrant') return { kind, x, z, degrees: (Math.round((Math.atan2(-p.nz, p.nx) * 180) / Math.PI) + 360) % 360 };
    const more = kind === 'newsbox' ? p.coat : kind === 'cafe' ? p.canopy : undefined;
    return { kind, x, z, degrees: (Math.round(((p.turn ?? 0) * 180) / Math.PI) + 720) % 360, ...(more === undefined ? {} : { more }) };
  }
  const fromRow = ([kind, x, z, degrees, more]) => ({ id: ids++, kind, x, z, degrees, ...(more === undefined ? {} : { more }) });
  const toRow = (s) => [s.kind, round(s.x), round(s.z), s.degrees, ...(s.more === undefined ? [] : [typeof s.more === 'number' ? round(s.more) : s.more])];

  let spots = [];
  for (const [kind, list] of [['hydrant', sets.hydrant.list], ['fence', sets.fence.runs], ['street', sets.street.props]]) {
    for (const obj of list) {
      const spot = obj.row ? fromRow(obj.row) : { id: ids++, ...readSpot(obj, kind === 'street' ? obj.kind : kind) };
      if (!obj.row) homes.set(spot.id, { spot, obj });
      up.set(spot.id, { obj, kind: spot.kind, key: key(spot), home: !obj.row });
      spots.push(spot);
    }
  }
  for (const { kind, plan } of placed.dropped) {
    const spot = { id: ids++, ...readSpot(plan, kind) };
    homes.set(spot.id, { spot, obj: null, plan });
    spots.push({ ...spot, gone: true });
  }

  /** Take what `id` has standing out of the city. */
  function clear(id) {
    const at = up.get(id);
    if (!at) return;
    const { obj } = at;
    const set = setOf(at.kind);
    set.take(obj);
    if (at.home) obj.holder.position.set(homes.get(id).spot.x, obj.holder.position.y, homes.get(id).spot.z);
    else set.drop?.(obj);
    up.delete(id);
  }
  /** Make the city match the list. */
  function apply() {
    const wanted = new Map(spots.filter((s) => !s.gone).map((s) => [s.id, s]));
    for (const id of [...up.keys()]) if (!wanted.has(id) || key(wanted.get(id)) !== up.get(id).key) clear(id);
    for (const [id, s] of wanted) {
      if (up.has(id)) continue;
      const set = setOf(s.kind);
      const home = isHome(s);
      let obj;
      if (home) {
        const h = homes.get(id);
        if (h.obj) set.put(h.obj);
        // A bench of the parks' own is folded away until it is stood up.
        else { h.obj = set.add(h.plan); h.plan.standIn?.(true); }
        obj = h.obj;
      } else obj = set.add(placedPlan(toRow(s), floor));
      up.set(id, { obj, kind: s.kind, key: key(s), home });
    }
  }

  // --- The list -------------------------------------------------------------------------------------
  let past = [];
  let picked = null;
  let armed = null;
  const byId = (id) => spots.find((s) => s.id === id);
  // In one order whatever was put down first, or the list read back after a Save would differ from the source's.
  const order = Object.keys(KINDS);
  const sorted = (list) => list.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]) || a[1] - b[1] || a[2] - b[2]);
  const rows = () => ({
    add: sorted(spots.filter((s) => !s.gone && !isHome(s)).map(toRow)),
    gone: sorted(spots.filter((s) => homes.has(s.id) && !isHome(s)).map(({ id }) => { const { kind, x, z } = homes.get(id).spot; return [kind, round(x), round(z)]; })),
  });
  const inSource = () => JSON.stringify({ add: [], gone: [], ...PLACED_PROPS[seed] });
  const opened = JSON.stringify(rows());
  function store() {
    try {
      const kept = JSON.parse(localStorage.getItem(SHAPE_STASH)) ?? {};
      const now = rows();
      if (JSON.stringify(now) === inSource()) delete kept.smash;
      else kept.smash = { [seed]: now };
      if (Object.keys(kept).length) localStorage.setItem(SHAPE_STASH, JSON.stringify(kept));
      else localStorage.removeItem(SHAPE_STASH);
    } catch { /* private mode: Save still has it */ }
  }
  function change(next) {
    past.push(spots);
    if (past.length > 100) past.shift();
    spots = next;
    apply();
    store();
    sync();
  }
  const edit = (id, patch) => change(spots.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  function remove(id) {
    if (picked === id) picked = null;
    if (homes.has(id)) edit(id, { ...homes.get(id).spot, gone: true });
    else change(spots.filter((s) => s.id !== id));
  }
  function turn(by) {
    const s = byId(picked);
    if (!s || !KINDS[s.kind].step) return;
    const degrees = (s.degrees + by * KINDS[s.kind].step + 360) % (s.kind === 'fence' ? 180 : 360);
    if (!wrong({ ...s, degrees })) edit(s.id, { degrees });
    else say(WHY[wrong({ ...s, degrees })]);
  }

  // --- Where things may go -------------------------------------------------------------------------
  /** Both ends of a fence. */
  const ends = (s) => [-1, 1].map((k) => (s.degrees % 180 ? [s.x, s.z + (k * s.more) / 2] : [s.x + (k * s.more) / 2, s.z]));
  function wrong(s) {
    const at = blocked(s.x, s.z);
    if (at || s.kind !== 'fence') return at;
    const [a, b] = ends(s);
    for (let k = 0; k <= 12; k++) {
      const what = blocked(a[0] + ((b[0] - a[0]) * k) / 12, a[1] + ((b[1] - a[1]) * k) / 12);
      // Up against a wall is where a fence ends.
      if (what && what !== 'wall') return what;
    }
    return null;
  }
  /** `s` moved to (x, z), on to the kerb if it is a kerbside thing near one. `free` leaves it where it is. */
  function moved(s, x, z, free) {
    const { kerb, step } = KINDS[s.kind];
    const near = kerb && !(free && step) ? kerbSpot(onRoad, x, z, step ? KERB_PULL : KERB_FACE) : null;
    const at = near && !free && near.d <= KERB_PULL ? near : { x, z };
    // A hydrant's caps are only ever square to the map (`placedPlan`).
    const degrees = !near ? s.degrees : s.kind === 'hydrant' ? (Math.round(near.degrees / 90) * 90) % 360 : near.degrees;
    return { ...s, x: round(at.x), z: round(at.z), degrees };
  }

  // --- The drawing ----------------------------------------------------------------------------------
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'dbg-shape');
  css(svg, { position: 'fixed', inset: 0, width: '100vw', height: '100vh', zIndex: 60, pointerEvents: 'none', display: 'none' });
  document.body.append(svg);
  const add = (tag, attrs, parent = svg) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    parent.append(el);
    return el;
  };
  const outline = add('path', { fill: 'none', stroke: 'white', 'stroke-width': 2.5, 'stroke-linejoin': 'round' });
  outline.style.filter = 'drop-shadow(0 0 2px rgba(0,0,0,0.75))';
  const dots = add('g', {});
  const grips = [-1, 1].map((k) => {
    const el = add('circle', { r: 7, fill: 'white', stroke: PLACED, 'stroke-width': 3 });
    css(el, { pointerEvents: 'auto', cursor: 'grab', touchAction: 'none' });
    add('title', {}, el).textContent = 'Drag to make the fence longer or shorter';
    el.addEventListener('pointerdown', (event) => take(event, picked, k));
    return el;
  });
  /** The footprint on the ground, with a tick out of its front. */
  function trail(s) {
    const { half } = KINDS[s.kind];
    const [hx, hz] = s.kind === 'fence' ? [s.more / 2, 0.15] : [half.x + 0.12, half.z + 0.12];
    const a = (s.degrees * Math.PI) / 180;
    const put = (x, z) => toScreen(s.x + x * Math.cos(a) + z * Math.sin(a), s.z - x * Math.sin(a) + z * Math.cos(a)).map((q) => q.toFixed(1)).join(' ');
    const box = `M${put(-hx, -hz)}L${put(hx, -hz)}L${put(hx, hz)}L${put(-hx, hz)}Z`;
    if (s.kind === 'fence') return box;
    return box + (s.kind === 'bench' ? `M${put(0, hz)}L${put(0, hz + 0.6)}` : `M${put(hx, 0)}L${put(hx + 0.6, 0)}`);
  }

  // --- The pointer ------------------------------------------------------------------------------------
  let grab = null;   // `{ id, pointer, dx, dz, now, end }` while something is held
  let hover = null;  // what would be put down here
  function take(event, id, end = 0) {
    event.preventDefault();
    event.stopPropagation();
    const s = byId(id);
    if (event.button === 2 || event.altKey) { if (!end) remove(id); return; }
    if (event.button) return;
    if (s.gone) { edit(id, { gone: false }); picked = id; sync(); return; }
    arm(null);
    say('');
    picked = id;
    const at = toGround(event.clientX, event.clientY);
    const [x, z] = end ? ends(s)[(end + 1) / 2] : [s.x, s.z];
    grab = { id, pointer: event.pointerId, dx: x - at.x, dz: z - at.z, now: s, end, px: event.clientX, py: event.clientY, moving: false };
    svg.setPointerCapture(event.pointerId);
    sync();
  }
  svg.addEventListener('pointermove', (event) => {
    if (!grab || event.pointerId !== grab.pointer) return;
    if (!grab.moving) {
      if (Math.hypot(event.clientX - grab.px, event.clientY - grab.py) < 4) return;
      grab.moving = true;
      if (!grab.end) setOf(grab.now.kind).lift?.(up.get(grab.id).obj);
    }
    const at = toGround(event.clientX, event.clientY);
    const x = at.x + grab.dx;
    const z = at.z + grab.dz;
    const s = byId(grab.id);
    if (grab.end) {
      // One end goes along the fence's own line and the other stays where it is.
      const other = ends(s)[(1 - grab.end) / 2];
      const alongZ = s.degrees % 180 !== 0;
      const long = Math.min(FENCE_LENS[1], Math.max(FENCE_LENS[0], grab.end * (alongZ ? z - other[1] : x - other[0])));
      const mid = (grab.end * long) / 2;
      grab.now = { ...s, more: round(long), x: round(alongZ ? s.x : other[0] + mid), z: round(alongZ ? other[1] + mid : s.z) };
    } else {
      grab.now = moved(s, x, z, event.shiftKey);
      const { holder } = up.get(grab.id).obj;
      holder.position.set(grab.now.x, holder.position.y, grab.now.z);
    }
    say(WHY[wrong(grab.now)] ?? (seen(grab.now.x, grab.now.z) ? '' : WHY.hidden));
  });
  const letGo = (event) => {
    if (!grab || event.pointerId !== grab.pointer) return;
    const { id, now, moving } = grab;
    grab = null;
    if (!moving) return;
    const why = event.type === 'pointercancel' ? 'cancel' : wrong(now);
    // Built again either way: where it was let go, or where it came from.
    clear(id);
    if (why) { apply(); say(WHY[why] ? `${WHY[why]} Put back.` : ''); sync(); return; }
    edit(id, now);
  };
  svg.addEventListener('pointerup', letGo);
  svg.addEventListener('pointercancel', letGo);
  svg.addEventListener('contextmenu', (event) => event.preventDefault());

  // A click on the city puts one down and a drag still pans it, so these listen beside Edit mode's own (on `window`,
  // in the capture phase, where its `stopPropagation` does not reach them) and swallow nothing.
  let press = null;
  let open = false;
  const fresh = (event) => {
    const at = toGround(event.clientX, event.clientY);
    return moved({ kind: armed, ...last[armed] }, at.x, at.z, event.shiftKey);
  };
  window.addEventListener('pointerdown', (event) => {
    press = open && armed && event.target === canvas && !event.button && !event.metaKey && !event.ctrlKey
      ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  }, true);
  window.addEventListener('pointermove', (event) => {
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 5) press = null;
    if (!open || !armed) return;
    hover = event.target === canvas ? fresh(event) : null;
    if (hover) say(WHY[wrong(hover)] ?? (seen(hover.x, hover.z) ? '' : WHY.hidden));
  }, true);
  window.addEventListener('pointerup', (event) => {
    if (!press || event.pointerId !== press.id) return;
    press = null;
    if (!open || !armed) return;
    const s = { id: ids++, ...fresh(event) };
    const why = wrong(s);
    if (why) { ids -= 1; say(WHY[why]); return; }
    picked = s.id;
    change([...spots, s]);
    // The next newspaper box is the other colour, so two side by side make a stand.
    if (s.kind === 'newsbox') last.newsbox.more = 1 - s.more;
  }, true);

  // --- The panel ----------------------------------------------------------------------------------------
  const box = document.createElement('div');
  css(box, { display: 'none', width: '300px', padding: '12px 14px', borderRadius: '12px', background: 'rgba(20, 22, 28, 0.9)' });
  const help = document.createElement('div');
  help.textContent = HELP;
  css(help, { fontWeight: 500, lineHeight: 1.4, minHeight: '2.8em', marginBottom: '10px' });
  const say = (text) => { help.textContent = text || HELP; help.style.color = text ? 'rgb(255, 196, 120)' : ''; };
  /** What a new one of each kind is: the way the last one was turned. */
  const last = Object.fromEntries(Object.keys(KINDS).map((kind) => [kind, {
    degrees: 0, ...(kind === 'fence' ? { more: FENCE_LEN } : kind === 'newsbox' ? { more: 0 } : {}),
  }]));
  const palette = document.createElement('div');
  css(palette, { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' });
  const chips = Object.entries(KINDS).map(([kind, { label }]) => {
    const b = button(label, () => { arm(armed === kind ? null : kind); }, `Click the map to put down: ${label.toLowerCase()}`);
    css(b, { borderRadius: '8px', padding: '8px 6px' });
    palette.append(b);
    return [kind, b];
  });
  function arm(kind) {
    armed = kind;
    hover = null;
    if (kind) picked = null;
    sync();
  }
  const row = () => { const el = document.createElement('div'); css(el, { display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: '10px' }); return el; };
  const chosen = row();
  css(chosen, { alignItems: 'center' });
  const name = document.createElement('span');
  css(name, { flex: '1 0 100%' });
  const turner = button('Turn', () => turn(1), 'R, or Shift R the other way');
  chosen.append(name, turner, button('Remove', () => remove(picked), 'Delete, or right-click its dot'));
  const actions = row();
  const undo = button('Undo', () => {
    if (!past.length) return;
    spots = past.pop();
    if (picked !== null && !byId(picked)) picked = null;
    apply();
    store();
    sync();
  }, 'Take back the last change (⌘Z)');
  const reset = button('Reset', () => {
    const { add: put = [], gone = [] } = PLACED_PROPS[seed] ?? {};
    picked = null;
    change([
      ...[...homes.values()].map(({ spot }) => (gone.some(([kind, x, z]) => kind === spot.kind && x === round(spot.x) && z === round(spot.z)) ? { ...spot, gone: true } : spot)),
      ...put.map(fromRow),
    ]);
  }, 'Back to what the source says');
  const again = button('Rebuild', rebuild, 'Reload the city, so the people on the pavement walk round them');
  actions.append(undo, reset, again, button('Whole map', () => look(0, 0, 105), 'Fit the whole map on screen'));
  for (const b of [...chosen.querySelectorAll('button'), ...actions.children]) b.style.background = QUIET;
  box.append(help, palette, chosen, actions);

  function sync() {
    for (const [kind, b] of chips) b.style.background = kind === armed ? BLUE : QUIET;
    canvas.style.cursor = open && armed ? 'copy' : '';
    const s = byId(picked);
    chosen.style.display = s && !s.gone ? 'flex' : 'none';
    if (s) {
      name.textContent = KINDS[s.kind].label;
      turner.style.display = KINDS[s.kind].step ? '' : 'none';
      last[s.kind] = { ...last[s.kind], degrees: s.degrees };
    }
    const now = JSON.stringify(rows());
    for (const [b, on] of [[undo, past.length > 0], [reset, now !== inSource()], [again, now !== opened]]) {
      b.disabled = !on;
      css(b, { opacity: on ? 1 : 0.5, cursor: on ? 'pointer' : 'default' });
    }
  }

  function dot(id) {
    const el = add('circle', { r: 6 }, dots);
    css(el, { pointerEvents: 'auto', cursor: 'grab', touchAction: 'none' });
    add('title', {}, el);
    el.addEventListener('pointerdown', (event) => take(event, id));
    return el;
  }
  const drawn = new Map();
  /** Once a frame while the tool is open: the camera moves from input events with no hook to hear it by. */
  function trace() {
    for (const [id, el] of drawn) if (!byId(id)) { el.remove(); drawn.delete(id); }
    for (const kept of spots) {
      const s = grab?.id === kept.id ? grab.now : kept;
      if (!drawn.has(s.id)) drawn.set(s.id, dot(s.id));
      const el = drawn.get(s.id);
      const [cx, cy] = toScreen(s.x, s.z);
      const mine = !isHome(s) && !s.gone;
      const look_ = s.gone ? { fill: 'rgba(0,0,0,0.25)', stroke: 'white', 'stroke-width': 1.5, 'stroke-dasharray': '3 3' }
        : { fill: mine ? PLACED : 'white', stroke: mine ? 'white' : 'rgb(46, 108, 230)', 'stroke-width': 2, 'stroke-dasharray': 'none' };
      for (const [k, v] of Object.entries({ cx, cy, ...look_ })) el.setAttribute(k, v);
      const { label } = KINDS[s.kind];
      el.firstChild.textContent = s.gone ? `${label}, taken away. Click to put it back` : `${label}. Drag to move, right-click to take away`;
    }
    const s = grab?.now ?? hover ?? byId(picked);
    const show = s && !s.gone;
    outline.setAttribute('d', show ? trail(s) : '');
    if (show) outline.setAttribute('stroke', wrong(s) ? 'rgb(255, 80, 70)' : seen(s.x, s.z) ? 'white' : 'rgb(255, 196, 120)');
    const long = show && !hover && s.kind === 'fence';
    grips.forEach((el, k) => {
      el.style.display = long ? '' : 'none';
      if (!long) return;
      const [cx, cy] = toScreen(...ends(s)[k]);
      el.setAttribute('cx', cx);
      el.setAttribute('cy', cy);
    });
  }

  window.addEventListener('keydown', (event) => {
    if (!open || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
    const cmd = event.metaKey || event.ctrlKey;
    const pressed = event.key.toLowerCase();
    if (cmd && !event.shiftKey && pressed === 'z' && past.length) undo.click();
    else if (cmd) return;
    else if (pressed === 'escape' && (armed || picked !== null)) { arm(null); picked = null; sync(); }
    else if (pressed === 'r' && byId(picked)) turn(event.shiftKey ? -1 : 1);
    else if ((pressed === 'delete' || pressed === 'backspace') && byId(picked)) remove(picked);
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);

  return {
    box, trace,
    show(on) {
      if (on && !open) for (const set of Object.values(sets)) set.restore();   // whatever this run has knocked over
      open = on;
      if (!on) { armed = null; hover = null; picked = null; }
      svg.style.display = on ? '' : 'none';
      box.style.display = on ? 'block' : 'none';
      sync();
    },
    /** For Save, in the shape of `PLACED_PROPS`. A city nobody has touched has nothing to write. */
    live: () => { const now = rows(); return PLACED_PROPS[seed] || now.add.length || now.gone.length ? { [seed]: now } : {}; },
  };
}
