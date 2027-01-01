/**
 * The drive recorder: every free-driving step written to `drive-logs/<started>.jsonl` while
 * `?driveviz=pilot` is on under `npm run dev` (Tyler, 2026-12-24: "record some gameplay w/ the viz on
 * screen that you can analyze in a loop to improve pilot mode"). A video shows what happened; this is
 * what tools/drivereplay.mjs re-runs, because numbers can be replayed and video cannot.
 *
 * Dev only: main.js imports it behind `import.meta.env.DEV`, so the production build never holds it,
 * and the dev server's half (tools/drivelog-save.mjs) is `apply: 'serve'`. It only *reads* the sim —
 * the model, the taxi and the traffic — so recording cannot change a drive.
 *
 * The file is one JSON object per line:
 * - `{ kind: 'header', … }` first: the URL, both seeds, the tune, the stick's screen basis, and what
 *   the collider was built from (`boxes`, `posts`, `capsules`, `nudgePosts`, `edgeReach`, the
 *   graveyard wall's lengths), enough for node to build the same collider.
 * - `{ kind: 'key', t, fd, taxi, tune, basis }` every `KEY_EVERY` seconds: the model's whole state
 *   (`freeDrive.state()`) and the taxi's plain fields, so a replay can start from any of them.
 * - `{ kind: 'step', … }` every step the model drove: the inputs it read (raw stick, pedals, brake,
 *   stun), the pose before and after, the heading the stick asked for and the one steered after the
 *   pilot, the pilot's own record, wall hits and contacts, and the vehicles within `NEAR` units.
 *   `ext` is set on a step that began somewhere the last one did not leave it: something outside the
 *   model moved the taxi in between (a vehicle hit in sim/collisions.js), which a replay cannot redo.
 * - `{ kind: 'mark', t }` when the player presses `X` (or taps the REC badge): "that felt wrong".
 */

import { CAR_LEN, CAR_W, TRUCK_LEN, TRUCK_W } from '../sim/traffic.js';

const KEY_EVERY = 2;      // seconds of model clock between keyframes
const FLUSH_EVERY = 3000; // ms between posts to the dev server
const NEAR = 40;          // units: vehicles further than this are left out of a step
const r4 = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n * 1e4) / 1e4 : n);

/** The taxi's fields as plain data: numbers, booleans, strings and nulls, plus any small plain object. */
function plainTaxi(taxi) {
  const out = {};
  for (const [k, v] of Object.entries(taxi)) {
    if (v === null || ['number', 'boolean', 'string'].includes(typeof v)) { out[k] = v; continue; }
    if (typeof v !== 'object' || k === 'lane' || k === 'route' || k === 'turn' || k === 'path') continue;
    try {
      const s = JSON.stringify(v);
      if (s && s.length < 4000) out[k] = JSON.parse(s);
    } catch { /* cyclic or not data: left out */ }
  }
  return out;
}

/**
 * @param freeDrive  the model (game/freedrive.js): `debug`, `tune`, `collider`, `inputs`, `state()`
 * @param taxi       the traffic model's taxi
 * @param cars       () => the traffic model's vehicles
 * @param header     () => the header's own fields: `url`, `citySeed`, `runSeed`, `graveWall`
 */
export function createDriveRecorder({ freeDrive, taxi, cars, header }) {
  const started = new Date();
  const name = started.toISOString().replace(/[:.]/g, '-').replace('Z', '');
  let lines = [];
  let headerSent = false;
  let lastKey = -Infinity;
  let marks = 0;
  let steps = 0;
  let pre = null;
  // The pose the last step left the taxi in: anything that moved it between steps (sim/collisions.js
  // shoving it off another vehicle, a scripted beat) shows as `ext` on the next step.
  let last = null;
  let failed = false;

  const basis = () => {
    const a = freeDrive.toScreen(1, 0);
    const b = freeDrive.toScreen(0, 1);
    return { px: { x: a.x, y: a.y }, pz: { x: b.x, y: b.y } };
  };

  function writeHeader() {
    const c = freeDrive.collider;
    lines.push(JSON.stringify({
      kind: 'header', version: 1, started: started.toISOString(), ...header(),
      tune: { ...freeDrive.tune }, basis: basis(),
      collider: {
        boxes: c.boxes.map((b) => ({ cx: b.cx, cz: b.cz, hx: b.hx, hz: b.hz, ...(b.poly ? { poly: b.poly } : {}) })),
        edgeReach: c.edgeReach,
        posts: freeDrive.inputs.posts, capsules: freeDrive.inputs.capsules, nudgePosts: freeDrive.inputs.nudgePosts,
      },
    }));
    headerSent = true;
  }

  // --- The badge: top centre, a tap marks the moment like `X` does.
  const badge = document.createElement('div');
  badge.id = 'drive-rec';
  Object.assign(badge.style, {
    position: 'fixed', left: '50%', transform: 'translateX(-50%)', top: 'calc(104px + env(safe-area-inset-top, 0px))',
    padding: '4px 10px', borderRadius: '8px', zIndex: 61, cursor: 'pointer',
    font: '700 13px ui-monospace, Menlo, monospace', color: '#fff', background: 'rgba(200, 20, 30, 0.85)',
    touchAction: 'none', userSelect: 'none', webkitUserSelect: 'none',
  });
  document.body.append(badge);
  let flashUntil = 0;
  // The recorder must never stop the game: it runs inside the frame loop, and a keyframe that threw
  // (a live lane in `freeDrive.state()`, Tyler 2026-12-24 at t 13.40) took the whole run down with it.
  // Any error stops recording — what is already written still flushes — and says so on the badge, once.
  let broken = null;
  const guard = (fn) => (...args) => {
    if (broken) return;
    try { fn(...args); } catch (err) {
      broken = err;
      console.error('[drive-rec] recording stopped:', err);
      lines.push(JSON.stringify({ kind: 'error', t: freeDrive.debug?.clock ?? null, message: String(err?.message ?? err) }));
      paint();
    }
  };
  const paint = () => {
    badge.textContent = broken ? '■ REC stopped — recorder error, see console (the game is fine)'
      : failed ? '● REC — not saving (dev server?)' : `● REC  ${marks} mark${marks === 1 ? '' : 's'}  [X]`;
    badge.style.background = broken ? 'rgba(90, 90, 90, 0.9)' : performance.now() < flashUntil ? 'rgba(255, 210, 31, 0.95)' : 'rgba(200, 20, 30, 0.85)';
    badge.style.color = performance.now() < flashUntil ? '#111' : '#fff';
  };
  paint();

  function mark() {
    const t = freeDrive.debug.clock ?? 0;
    marks += 1;
    lines.push(JSON.stringify({ kind: 'mark', t: r4(t), x: r4(taxi.x), z: r4(taxi.z), wall: Date.now() }));
    flashUntil = performance.now() + 400;
    paint();
    setTimeout(paint, 420);
  }
  badge.addEventListener('touchstart', (e) => { if (e.cancelable) e.preventDefault(); mark(); }, { passive: false });
  badge.addEventListener('mousedown', (e) => { e.preventDefault(); mark(); });
  // `X` is free: the game's own keys are WASD/arrows, F, B, Space, M, V, T, I, R, P, N, Z, G, [ ] and + −.
  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.code !== 'KeyX') return;
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea')) return;
    mark();
  });

  async function flush(beacon = false) {
    if (!lines.length) return;
    const body = `${lines.join('\n')}\n`;
    lines = [];
    const url = `/__drivelog?name=${name}`;
    if (beacon && navigator.sendBeacon) { navigator.sendBeacon(url, body); return; }
    try {
      const res = await fetch(url, { method: 'POST', body, keepalive: body.length < 60000 });
      if (!res.ok) throw new Error(String(res.status));
      if (failed) { failed = false; paint(); }
    } catch {
      failed = true;
      paint();
    }
  }
  setInterval(() => flush(), FLUSH_EVERY);
  window.addEventListener('pagehide', () => flush(true));

  /** Before `freeDrive.update`: the pose and the fields the rest of the game set on the taxi. */
  function before() {
    pre = { x: taxi.x, z: taxi.z, yaw: taxi.yaw, v: taxi.v, braking: Boolean(taxi.braking), stun: taxi.stun ?? 0,
      stalled: Boolean(taxi.stalled), boost: Boolean(taxi.boost), staged: Boolean(taxi.staged), crashed: Boolean(taxi.crashed) };
  }

  /** After it: the step, if the model drove one. */
  function after(dt) {
    if (!pre || !freeDrive.active()) { pre = null; last = null; return; }
    if (!headerSent) writeHeader();
    const d = freeDrive.debug;
    const t = d.clock ?? 0;
    const p = d.pilot;
    const near = [];
    const all = cars();
  for (let k = 0; k < all.length; k++) {
    const car = all[k];
      if (car === taxi || car.crashed) continue;
      const dx = car.x - taxi.x;
      const dz = car.z - taxi.z;
      if (dx * dx + dz * dz > NEAR * NEAR) continue;
      near.push({ id: k, x: r4(car.x), z: r4(car.z), yaw: r4(car.yaw), v: r4(car.v),
        len: car.isTruck ? TRUCK_LEN : CAR_LEN, w: car.isTruck ? TRUCK_W : CAR_W, type: car.police ? 'police' : car.isTruck ? 'truck' : car.robo ? 'robo' : 'car' });
    }
    const raw = d.raw;
    const ext = last != null && (Math.abs(pre.x - last.x) > 1e-6 || Math.abs(pre.z - last.z) > 1e-6
      || Math.abs(pre.yaw - last.yaw) > 1e-6 || Math.abs(pre.v - last.v) > 1e-6);
    const fc = taxi.freeContact;
    lines.push(JSON.stringify({
      kind: 'step', t: r4(t), dt, ext,
      in: { raw: raw ? { dx: r4(raw.dx), dy: r4(raw.dy), len: r4(raw.len) } : null,
        gas: Boolean(d.gas), loco: Boolean(d.loco), braking: pre.braking, stun: r4(pre.stun), stalled: pre.stalled, boost: pre.boost },
      pre: { x: r4(pre.x), z: r4(pre.z), yaw: r4(pre.yaw), v: r4(pre.v) },
      x: r4(taxi.x), z: r4(taxi.z), yaw: r4(taxi.yaw), v: r4(taxi.v), slip: r4(taxi.freeSlip),
      drift: Boolean(taxi.freeDrift), stickYaw: r4(d.stickYaw ?? null), target: r4(d.target ?? null),
      pilot: p ? { hold: p.hold, ax: r4(p.ax), az: r4(p.az), r: p.r == null ? null : r4(p.r), vmax: p.vmax == null ? null : r4(p.vmax),
        scrub: Boolean(p.scrub), lane: { ax: r4(p.lane.ax), az: r4(p.lane.az), bx: r4(p.lane.bx), bz: r4(p.lane.bz) },
        ...(p.offset != null ? { offset: p.offset, cands: p.cands } : {}) } : null,
      wall: taxi.freeWallHit ? { hit: r4(taxi.freeWallHit), kind: freeDrive.collider.wallKind(taxi.x, taxi.z) } : null,
      contact: fc ? JSON.parse(JSON.stringify(fc, (k, v) => (typeof v === 'number' ? r4(v) : v && typeof v === 'object' && v.lane ? undefined : v))) : null,
      near,
    }));
    steps += 1;
    // After this step's own line: a replay from the keyframe starts on the step that follows it.
    if (t - lastKey >= KEY_EVERY || t < lastKey) {
      lastKey = t;
      lines.push(JSON.stringify({ kind: 'key', t, fd: freeDrive.state(), taxi: plainTaxi(taxi), tune: { ...freeDrive.tune }, basis: basis() }));
    }
    last = { x: taxi.x, z: taxi.z, yaw: taxi.yaw, v: taxi.v };
    pre = null;
  }

  return { before: guard(before), after: guard(after), mark, flush, broken: () => broken, name: () => name, steps: () => steps, marks: () => marks };
}
