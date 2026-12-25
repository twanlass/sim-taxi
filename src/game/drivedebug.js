/**
 * The steering debug overlay for free driving: what the stick asked for, what the assists did to
 * it, and why (Tyler, 2026-11-25: "add some debug lines and viz on the taxi to visualize magnets,
 * lane snapping, steer assist, and joystick adjustment/squash"). `V`, the Drive panel's Viz button,
 * or `?driveviz` turns it on. Reads `freeDrive.debug`, which the model fills every frame, and never
 * writes to anything the model reads.
 *
 * **On the ground, round the taxi** (drawn over everything, depth test off):
 * - the *stick ring*: every thumb angle, placed at the ground heading it asks for. Solid street
 *   colour where that push snaps to a street, dim where it is a free heading. With the tilt
 *   corrected out the four snap arcs are even; at `stickCorrect` 1 they bunch up.
 * - headings from the taxi: the nose (white), the push read exactly as drawn (grey), the push with
 *   the tilt correction (blue), the street it snapped to (street colour), and the heading finally
 *   steered for after lane assist (yellow). Where two agree they lie on top of each other.
 * - lane assist: the lane it is pulling toward (green) and a red tick from that lane's centre to
 *   the taxi, the offset it is correcting.
 * - the lane the city thinks the taxi is on (`taxi.lane`, cyan), which the router and cops use.
 * - backing up (brake-to-reverse): a pink arrow off the tail.
 * - the turn detent (Tyler, 2026-12-01: "hard time telling that this turn assist is on"), magenta.
 *   While it **holds**: a thick line down the street it caught, a ring round the taxi, the stick
 *   window that keeps it (from `DETENT` short of the street to `DETENT_BREAK` past it) as an arc,
 *   and a white tick at the stick heading it caught with the `DETENT_MOVE` either side that lets it
 *   go. While a corner has swung far enough to **arm** it but the nose is not yet near a street:
 *   the catch window (`DETENT` either side of the nearest street) as a dim arc. The frame it lets
 *   go, the ring flashes red. A pill at the top of the screen says the same in words, with why it
 *   let go last. `?driveviz=turn` draws only this, the nose and the final heading.
 *   `?driveviz=pilot` draws only the corner pilot and the nose, with the pilot's numbers in the pill
 *   (Tyler, 2026-12-24: "turn off all the other viz but the pilot so we can see what's going on").
 *
 * **On screen, top left, while a pad is steering**: the stick itself. The ring is the same snap map in thumb angles, the
 * dotted rays are where each street is *drawn* on screen, the white dot is the push, and the blue
 * ray is where the corrected heading is drawn — the gap between the white dot and the blue ray is
 * the squash correction, in the units the thumb feels it.
 */
import * as THREE from 'three';
import { screenToGround, stickMagnet, magnet, viewSquash, DETENT_ANGLES } from './freedrive.js';
import { KNOB_TRAVEL } from './joystick.js';

// One colour per street direction (yaw 0 = +X, π/2 = −Z, π = −X, −π/2 = +Z), the same in both
// halves of the overlay. Debug-only, so these stay here rather than in palette.js.
const STREET_COLOURS = [0xff9a3c, 0x2cc3ad, 0x57c157, 0xa97cf0];
const FREE = 0x9aa1ad;
const NOSE = 0xffffff;
const EXACT = 0x9aa1ad;
const CORRECTED = 0x4d8bff;
const TARGET = 0xffd21f;
const LANE_KEEP = 0x3ddc84;
const LANE_OFF = 0xff5a4a;
const LANE_CITY = 0x3fd8ff;
const REVERSE = 0xff3b6b;
const DETENT_ON = 0xff4fd8;
const DETENT_ARMED = 0x8a3a7c;
// The corner pilot (`cornerPilot` in game/freedrive.js): the exit lane it chose, the arc it steers,
// green while it steers and amber while it holds off a turn pushed too early; red once it scrubs.
const PILOT_LANE = 0x3fd8ff;
const PILOT_ARC = 0x3ddc84;
const PILOT_HOLD = 0xffb020;
const PILOT_SCRUB = 0xff3b30;
const DETENT_LET_GO = 0xff3b30;
// How long the let-go flash and the pill's last-event line stay up, seconds of model clock.
const EVENT_SHOW = 1.2;

const RING_R = 9;
const RING_STEP = 2;            // degrees of thumb per ring sample
const LIFT = 0.35;              // above the road, under nothing (depth test is off anyway)
const MAX_SEGMENTS = 2048;

const css = (hex) => `#${hex.toString(16).padStart(6, '0')}`;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const quarterOf = (yaw) => ((Math.round(yaw / (Math.PI / 2)) % 4) + 4) % 4;

/**
 * @param scene      where the ground lines go
 * @param taxi       the traffic model's taxi (`x`, `z`, `yaw`, `lane`, `s`)
 * @param freeDrive  the free-driving model: `debug`, `tune`, `toScreen`, `active()`
 * @param on         start switched on
 * @param only       `'turn'` draws only the turn detent (`?driveviz=turn`), `'pilot'` only the
 *                   corner pilot (`?driveviz=pilot`)
 */
export function createDriveDebug({ scene, taxi, freeDrive, on = false, only = null }) {
  let enabled = on;
  const turnOnly = only === 'turn';
  const pilotOnly = only === 'pilot';

  // --- The ground lines: one dynamic LineSegments, rebuilt each frame it is visible.
  const positions = new Float32Array(MAX_SEGMENTS * 2 * 3);
  const colours = new Float32Array(MAX_SEGMENTS * 2 * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3).setUsage(THREE.DynamicDrawUsage));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    vertexColors: true, depthTest: false, depthWrite: false, transparent: true, toneMapped: false, fog: false,
  }));
  lines.renderOrder = 999;
  // Its vertices move every frame; a bounding sphere latched once would cull it (see CLAUDE.md).
  lines.frustumCulled = false;
  lines.visible = false;
  lines.userData.zfight = false; // debug lines, drawn over everything by design
  scene.add(lines);

  let n = 0;
  const colour = new THREE.Color();
  function seg(x0, z0, x1, z1, hex, y = LIFT) {
    if (n >= MAX_SEGMENTS) return;
    colour.setHex(hex);
    const i = n * 6;
    positions.set([x0, y, z0, x1, y, z1], i);
    colours.set([colour.r, colour.g, colour.b, colour.r, colour.g, colour.b], i);
    n++;
  }
  // A heading from the taxi, `len` long, with a small head. Yaw: 0 = +X, π/2 = −Z.
  function ray(yaw, len, hex, y = LIFT) {
    const fx = Math.cos(yaw);
    const fz = -Math.sin(yaw);
    const ex = taxi.x + fx * len;
    const ez = taxi.z + fz * len;
    // Three strands across, for the same one-pixel reason as the ring.
    const sx = -fz * 0.06;
    const sz = fx * 0.06;
    for (const o of [-1, 0, 1]) seg(taxi.x + sx * o, taxi.z + sz * o, ex + sx * o, ez + sz * o, hex, y);
    for (const side of [-1, 1]) {
      const a = yaw + Math.PI - side * 0.45;
      seg(ex, ez, ex + Math.cos(a) * 0.9, ez - Math.sin(a) * 0.9, hex, y);
    }
  }

  // An arc round the taxi at radius `r` from heading `a0` to `a1` (radians, either order), `rings` thick.
  function arc(a0, a1, r, hex, rings = 1) {
    const lo = Math.min(a0, a1);
    const hi = Math.max(a0, a1);
    const steps = Math.max(2, Math.ceil((hi - lo) / 0.05));
    for (let q = 0; q < rings; q++) {
      const rr = r + q * 0.08;
      for (let k = 0; k < steps; k++) {
        const u0 = lo + ((hi - lo) * k) / steps;
        const u1 = lo + ((hi - lo) * (k + 1)) / steps;
        seg(taxi.x + Math.cos(u0) * rr, taxi.z - Math.sin(u0) * rr,
          taxi.x + Math.cos(u1) * rr, taxi.z - Math.sin(u1) * rr, hex);
      }
    }
  }

  function drawDetent(d) {
    const A = DETENT_ANGLES;
    const since = d.detentEvent ? freeDrive.debug.clock - d.detentEvent.t : Infinity;
    if (d.detentAt != null) {
      const at = d.detentAt;
      const sg = d.detentSign || 1;
      // The street it holds: five strands down the middle of it, long enough to run past the corner.
      const fx = Math.cos(at);
      const fz = -Math.sin(at);
      for (let o = -2; o <= 2; o++) {
        const ox = -fz * 0.07 * o;
        const oz = fx * 0.07 * o;
        seg(taxi.x + ox, taxi.z + oz, taxi.x + fx * 16 + ox, taxi.z + fz * 16 + oz, DETENT_ON);
      }
      arc(0, Math.PI * 2, 2.8, DETENT_ON, 4);
      // The stick window that keeps it.
      arc(at - sg * A.catch, at + sg * A.break, 6.5, DETENT_ON, 5);
      if (d.detentStick != null) {
        arc(d.detentStick - A.move, d.detentStick + A.move, 7.4, NOSE, 3);
        const s = d.detentStick;
        seg(taxi.x + Math.cos(s) * 7, taxi.z - Math.sin(s) * 7, taxi.x + Math.cos(s) * 8.2, taxi.z - Math.sin(s) * 8.2, NOSE);
      }
    } else if (d.detentArmed != null) {
      arc(d.detentArmed - A.catch, d.detentArmed + A.catch, 6.5, DETENT_ARMED, 3);
    }
    if (d.detentAt == null && d.detentEvent && d.detentEvent.why !== 'caught' && since < EVENT_SHOW * 0.5) {
      arc(0, Math.PI * 2, 2.8, DETENT_LET_GO, 4);
    }
  }

  // --- The turn assist pill, top centre: what the detent is doing, in words.
  const pill = document.createElement('div');
  pill.id = 'drive-debug-detent';
  Object.assign(pill.style, {
    // Centred at the top on its own; under the stick panel beside it, which a phone is too narrow to share a row with.
    position: 'fixed', textAlign: 'center',
    ...(turnOnly || pilotOnly
      ? { left: '50%', transform: 'translateX(-50%)', top: 'calc(64px + env(safe-area-inset-top, 0px))' }
      : { left: 'calc(12px + env(safe-area-inset-left, 0px))', top: 'calc(64px + 346px + 8px + env(safe-area-inset-top, 0px))', textAlign: 'left' }),
    padding: '6px 12px', borderRadius: '10px', pointerEvents: 'none', zIndex: 60, display: 'none',
    font: '600 12px ui-monospace, Menlo, monospace', color: '#fff', whiteSpace: 'pre',
    background: 'rgba(14, 16, 20, 0.72)',
  });
  document.body.append(pill);
  let pillText = '';
  let pillBg = '';
  function drawPill(d) {
    const deg = (a) => `${Math.round(Math.abs((a * 180) / Math.PI))}°`;
    const from = DETENT_ANGLES.from;
    let line;
    let bg;
    if (pilotOnly) {
      const p = d.pilot;
      line = !p ? 'pilot  idle'
        : p.hold ? 'PILOT  HOLDING  the way is shut'
        : `PILOT  arc ${p.r.toFixed(1)}u  max ${p.vmax.toFixed(1)} u/s${p.scrub ? '  SCRUB' : ''}`;
      bg = !p ? 'rgba(14, 16, 20, 0.72)' : css(p.hold ? PILOT_HOLD : p.scrub ? PILOT_SCRUB : PILOT_ARC);
    } else if (!freeDrive.tune.turnDetent) {
      line = 'TURN ASSIST off';
      bg = 'rgba(14, 16, 20, 0.72)';
    } else if (d.detentAt != null) {
      line = `TURN ASSIST  HOLDING  street ${deg(((d.detentAt % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI))}`;
      bg = css(DETENT_ON);
    } else if (d.detentArmed != null) {
      line = `armed  nose ${deg(d.detentOff)} off street (catches under ${deg(DETENT_ANGLES.catch)})`;
      bg = css(DETENT_ARMED);
    } else {
      line = `turn assist  corner ${deg(d.cornerSwept ?? 0)} / ${deg(from)}`;
      bg = 'rgba(14, 16, 20, 0.72)';
    }
    const e = d.detentEvent;
    const since = e ? d.clock - e.t : Infinity;
    if (!pilotOnly && e && since < EVENT_SHOW) line += `\n${e.why === 'caught' ? 'caught' : `let go: ${e.why}`}`;
    if (line !== pillText) { pill.textContent = line; pillText = line; }
    if (bg !== pillBg) { pill.style.background = bg; pillBg = bg; }
  }

  // --- The stick, on screen.
  const SIZE = 236;
  const canvas = document.createElement('canvas');
  canvas.id = 'drive-debug-stick';
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = SIZE * dpr;
  canvas.height = (SIZE + 110) * dpr;
  Object.assign(canvas.style, {
    position: 'fixed', left: 'calc(12px + env(safe-area-inset-left, 0px))', top: 'calc(64px + env(safe-area-inset-top, 0px))',
    width: `${SIZE}px`, height: `${SIZE + 110}px`, pointerEvents: 'none', zIndex: 60,
    background: 'rgba(14, 16, 20, 0.72)', borderRadius: '12px',
  });
  // `display`, not `hidden`: the page's `canvas { display: block }` outranks the attribute, and the
  // empty panel stayed on screen with the overlay off.
  canvas.style.display = 'none';
  document.body.append(canvas);
  const ctx = canvas.getContext('2d');

  /** What a thumb at screen angle `t` (0 = right, π/2 = up) does: its ground heading, and the street it snaps to or -1. */
  function thumbResult(t) {
    const { tune, toScreen, debug } = freeDrive;
    const sx = Math.cos(t);
    const sy = -Math.sin(t);
    const g = screenToGround(sx, sy, toScreen, tune.stickCorrect);
    if (!g) return null;
    const yaw = Math.atan2(-g.z, g.x);
    let snap = null;
    if (tune.magnetOnStick) snap = stickMagnet(sx, sy, toScreen, tune.stickCorrect, debug.assistRad);
    else {
      const m = magnet(yaw, debug.assistRad);
      if (m !== yaw) snap = m;
    }
    return { yaw, street: snap == null ? -1 : quarterOf(snap) };
  }

  function drawGround() {
    n = 0;
    const d = freeDrive.debug;
    if (turnOnly) {
      drawDetent(d);
      ray(taxi.yaw, 4.5, NOSE);
      if (d.target != null) ray(d.target, 12.5, TARGET);
      geometry.setDrawRange(0, n * 2);
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.color.needsUpdate = true;
      return;
    }
    if (pilotOnly) {
      ray(taxi.yaw, 4.5, NOSE);
      // The heading the stick asked for, before the pilot touched it.
      if (d.stickYaw != null) ray(d.stickYaw, 9, TARGET);
      drawPilot(d);
      geometry.setDrawRange(0, n * 2);
      geometry.attributes.position.needsUpdate = true;
      geometry.attributes.color.needsUpdate = true;
      return;
    }
    // The stick ring — only meaningful where the stick picks a heading, not a turn.
    if (!d.turnMode) {
      let prev = null;
      for (let deg = 0; deg <= 360; deg += RING_STEP) {
        const r = thumbResult((deg * Math.PI) / 180);
        if (!r) { prev = null; continue; }
        const px = taxi.x + Math.cos(r.yaw) * RING_R;
        const pz = taxi.z - Math.sin(r.yaw) * RING_R;
        if (prev && Math.abs(wrap(r.yaw - prev.yaw)) < 0.6) {
          const hex = r.street >= 0 ? STREET_COLOURS[r.street] : FREE;
          // WebGL lines are one pixel whatever `linewidth` says, so a thick arc is several rings: a
          // snap arc six of them across half a unit, a free one two.
          const rings = r.street >= 0 ? 6 : 2;
          for (let q = 0; q < rings; q++) {
            const k = (RING_R + q * 0.1) / RING_R;
            seg(taxi.x + (prev.x - taxi.x) * k, taxi.z + (prev.z - taxi.z) * k,
              taxi.x + (px - taxi.x) * k, taxi.z + (pz - taxi.z) * k, hex);
          }
        }
        prev = { x: px, z: pz, yaw: r.yaw };
      }
    }
    // The city's lane, for the router and the cops.
    const lane = taxi.lane;
    if (lane?.path) {
      const a = lane.path.at(0);
      const b = lane.path.at(lane.length);
      seg(a.x, a.z, b.x, b.z, LANE_CITY, LIFT - 0.05);
    }
    // Lane assist: the lane it pulls toward, and the offset from it.
    if (d.keep) {
      const k = d.keep;
      seg(k.ax, k.az, k.bx, k.bz, LANE_KEEP);
      const len = Math.hypot(k.bx - k.ax, k.bz - k.az) || 1;
      const tx = (k.bx - k.ax) / len;
      const tz = (k.bz - k.az) / len;
      const along = (taxi.x - k.ax) * tx + (taxi.z - k.az) * tz;
      seg(k.ax + tx * along, k.az + tz * along, taxi.x, taxi.z, LANE_OFF);
    }
    // Headings, shortest first so the longer ones read past them.
    ray(taxi.yaw, 4.5, NOSE);
    // Backing up: an arrow off the tail, the way the car is moving.
    if (d.reverse) ray(taxi.yaw + Math.PI, 6, REVERSE);
    if (d.exact != null) ray(d.exact, 9, EXACT);
    if (d.corrected != null) ray(d.corrected, 10, CORRECTED);
    if (d.snapped != null) ray(d.snapped, 11, STREET_COLOURS[quarterOf(d.snapped)]);
    if (d.target != null) ray(d.target, 12.5, TARGET);
    drawDetent(d);
    drawPilot(d);
    geometry.setDrawRange(0, n * 2);
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.color.needsUpdate = true;
  }

  /**
   * The corner pilot: the exit lane (three lines across, so it reads at play zoom), a cross on the aim
   * point, and the line it is flying — pure pursuit's arc from the nose to the aim point when it
   * steers (red if it is scrubbing speed to make it), the straight line it found shut when it holds.
   */
  function drawPilot(d) {
    const p = d.pilot;
    if (!p) return;
    const l = p.lane;
    const len = Math.hypot(l.bx - l.ax, l.bz - l.az) || 1;
    const nx = -(l.bz - l.az) / len;
    const nz = (l.bx - l.ax) / len;
    // Run the lane on past its end to the aim point, which can sit beyond it.
    const tx = -nz;
    const tz = nx;
    const far = Math.max(len, (p.ax - l.ax) * tx + (p.az - l.az) * tz);
    for (const o of [-0.15, 0, 0.15]) seg(l.ax + nx * o, l.az + nz * o, l.ax + tx * far + nx * o, l.az + tz * far + nz * o, PILOT_LANE);
    for (const [cx, cz] of [[1, 1], [1, -1]]) seg(p.ax - cx * 0.8, p.az - cz * 0.8, p.ax + cx * 0.8, p.az + cz * 0.8, NOSE);
    if (p.hold) {
      for (const o of [-0.1, 0.1]) seg(taxi.x + o, taxi.z + o, p.ax + o, p.az + o, PILOT_HOLD);
      return;
    }
    // The arc: tangent to the way the nose points, through the aim point.
    const h = taxi.yaw - (taxi.freeLean ?? 0);
    const dx = p.ax - taxi.x;
    const dz = p.az - taxi.z;
    const dist = Math.hypot(dx, dz);
    const alpha = wrap(Math.atan2(-dz, dx) - h);
    const k = (2 * Math.sin(alpha)) / Math.max(dist, 1e-6);
    const total = Math.abs(alpha) > 1e-3 ? (2 * alpha) / k : dist;
    const hex = p.scrub ? PILOT_SCRUB : PILOT_ARC;
    let x = taxi.x;
    let z = taxi.z;
    let a = h;
    const steps = 24;
    for (let i = 0; i < steps; i++) {
      const ds = total / steps;
      const nx2 = x + Math.cos(a + (k * ds) / 2) * ds;
      const nz2 = z - Math.sin(a + (k * ds) / 2) * ds;
      for (const o of [-0.1, 0, 0.1]) seg(x + o, z, nx2 + o, nz2, hex);
      x = nx2;
      z = nz2;
      a += k * ds;
    }
  }

  // The panel only while a pad is steering (`pad-active`, game/gamepad.js). On the touch stick the
  // real control is on screen under the thumb, so the drawn one and its numbers were only in the
  // way (Tyler, 2026-12-05: "Hide the thumb stick viz here when using touch stick", then of the
  // numbers left behind: "I don't need any of this").
  const padSteering = () => document.body.classList.contains('pad-active');

  function drawStick() {
    const { tune, toScreen, debug: d } = freeDrive;
    const w = SIZE;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, w + 110);
    drawDial(d, tune, toScreen, w);
    drawNumbers(d, tune, toScreen, d.push, w - 6);
  }

  /**
   * The pilot view's panel, for every input (touch, pad, WASD) and big enough to read in a screen
   * recording: the run clock, the raw push (direction and how far, against the knob's travel), the
   * heading the stick asked for (yellow), the street the pilot read from it (cyan), the nose
   * (white), and the pedals.
   */
  function drawPilotStick() {
    const d = freeDrive.debug;
    const { toScreen } = freeDrive;
    const w = SIZE;
    const h = SIZE + 110;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#fff';
    ctx.font = '700 22px ui-monospace, Menlo, monospace';
    ctx.fillText(`t ${(d.clock ?? 0).toFixed(2)}`, 12, 10);
    ctx.font = '600 14px ui-monospace, Menlo, monospace';
    ctx.fillText(`${Math.abs(taxi.v).toFixed(1)} u/s`, w - 84, 16);
    const cx = w / 2;
    const cy = 44 + (w - 60) / 2;
    const R = (w - 60) / 2;
    ctx.beginPath();
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // A ground heading drawn as the screen shows it.
    const spoke = (yaw, hex, len, width) => {
      const s = toScreen(Math.cos(yaw), -Math.sin(yaw));
      const l = Math.hypot(s.x, s.y) || 1;
      ctx.beginPath();
      ctx.strokeStyle = css(hex);
      ctx.lineWidth = width;
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + (s.x / l) * R * len, cy + (s.y / l) * R * len);
      ctx.stroke();
    };
    spoke(taxi.yaw, NOSE, 0.45, 3);
    if (d.pilot) {
      const l = d.pilot.lane;
      spoke(Math.atan2(-(l.bz - l.az), l.bx - l.ax), PILOT_LANE, 1.05, 4);
    }
    if (d.stickYaw != null) spoke(d.stickYaw, TARGET, 0.8, 2.5);
    const p = d.raw;
    if (p) {
      const k = Math.min(1, p.len / KNOB_TRAVEL);
      const l = Math.hypot(p.dx, p.dy) || 1;
      const px = cx + (p.dx / l) * R * k;
      const py = cy + (p.dy / l) * R * k;
      ctx.beginPath();
      ctx.strokeStyle = 'rgba(255,255,255,0.6)';
      ctx.lineWidth = 1.5;
      ctx.moveTo(cx, cy);
      ctx.lineTo(px, py);
      ctx.stroke();
      ctx.beginPath();
      ctx.fillStyle = '#fff';
      ctx.arc(px, py, 9, 0, Math.PI * 2);
      ctx.fill();
    }
    // The pedals, lit while held.
    const y = cy + R + 14;
    const pedals = [['GAS', d.gas, '#3ddc84'], ['BRAKE', taxi.braking, '#ff3b30'], ['LOCO', d.loco, '#ff4fd8'], ['DRIFT', d.drifting, '#ffb020']];
    const pw = (w - 24 - 3 * 6) / 4;
    ctx.font = '700 12px ui-monospace, Menlo, monospace';
    pedals.forEach(([label, on, col], i) => {
      const x = 12 + i * (pw + 6);
      ctx.fillStyle = on ? col : 'rgba(255,255,255,0.08)';
      ctx.fillRect(x, y, pw, 24);
      ctx.fillStyle = on ? '#111' : 'rgba(255,255,255,0.5)';
      ctx.fillText(label, x + (pw - ctx.measureText(label).width) / 2, y + 6);
    });
    ctx.font = '12px ui-monospace, Menlo, monospace';
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    const deg = (a) => (a == null ? '—' : `${Math.round((((a * 180) / Math.PI) % 360 + 360) % 360)}°`);
    const thumb = p ? `${deg(Math.atan2(-p.dy, p.dx))} ${Math.round(Math.min(1, p.len / KNOB_TRAVEL) * 100)}%` : 'centred';
    ctx.fillText(`stick ${thumb}  nose ${deg(taxi.yaw)}`, 12, y + 34);
  }

  function drawDial(d, tune, toScreen, w) {
    const cx = w / 2;
    const cy = w / 2;
    const R = w / 2 - 22;
    // The snap map in thumb angles. Canvas y runs down, thumb angles run up.
    if (!d.turnMode) {
      for (let deg = 0; deg < 360; deg += RING_STEP) {
        const r = thumbResult(((deg + RING_STEP / 2) * Math.PI) / 180);
        if (!r) continue;
        ctx.beginPath();
        ctx.strokeStyle = css(r.street >= 0 ? STREET_COLOURS[r.street] : FREE);
        ctx.lineWidth = r.street >= 0 ? 9 : 4;
        ctx.arc(cx, cy, R + 8, (-deg * Math.PI) / 180, (-(deg + RING_STEP + 0.3) * Math.PI) / 180, true);
        ctx.stroke();
      }
    }
    ctx.beginPath();
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1;
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    // Where each street is drawn on screen: dotted.
    ctx.setLineDash([2, 3]);
    for (let q = 0; q < 4; q++) {
      const yaw = (q * Math.PI) / 2;
      const s = toScreen(Math.cos(yaw), -Math.sin(yaw));
      const l = Math.hypot(s.x, s.y) || 1;
      ctx.beginPath();
      ctx.strokeStyle = css(STREET_COLOURS[q]);
      ctx.lineWidth = 1.5;
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + (s.x / l) * (R + 14), cy + (s.y / l) * (R + 14));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    // The push, and where its corrected heading is drawn.
    const p = d.push;
    if (p && !d.turnMode) {
      const l = Math.hypot(p.dx, p.dy) || 1;
      if (d.corrected != null) {
        const s = toScreen(Math.cos(d.corrected), -Math.sin(d.corrected));
        const sl = Math.hypot(s.x, s.y) || 1;
        ctx.beginPath();
        ctx.strokeStyle = css(CORRECTED);
        ctx.lineWidth = 2.5;
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + (s.x / sl) * R, cy + (s.y / sl) * R);
        ctx.stroke();
      }
      if (d.target != null) {
        const s = toScreen(Math.cos(d.target), -Math.sin(d.target));
        const sl = Math.hypot(s.x, s.y) || 1;
        ctx.beginPath();
        ctx.strokeStyle = css(TARGET);
        ctx.lineWidth = 2;
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + (s.x / sl) * R * 0.8, cy + (s.y / sl) * R * 0.8);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.fillStyle = '#fff';
      ctx.arc(cx + (p.dx / l) * R * 0.92, cy + (p.dy / l) * R * 0.92, 6, 0, Math.PI * 2);
      ctx.fill();
    } else if (p && d.turnMode) {
      ctx.beginPath();
      ctx.fillStyle = '#fff';
      const k = Math.max(-1, Math.min(1, p.dx / 34));
      ctx.arc(cx + k * R, cy, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawNumbers(d, tune, toScreen, p, top) {
    const squash = viewSquash(toScreen);
    const deg = (a) => (a == null ? '—' : `${Math.round((((a * 180) / Math.PI) % 360 + 360) % 360)}°`);
    const thumb = p ? deg(Math.atan2(-p.dy, p.dx)) : '—';
    const rows = d.turnMode
      ? [['mode', 'turn'], ['push', p ? (p.dx / 34).toFixed(2) : '—']]
      : [
        ['squash', `${squash ? squash.toFixed(3) : '—'}  correct ${tune.stickCorrect.toFixed(2)}`],
        ['thumb', `${thumb}  magnet ±${Math.round((d.assistRad * 180) / Math.PI)}° ${tune.magnetOnStick ? 'stick' : 'ground'}`],
        ['heading', `exact ${deg(d.exact)}  corr ${deg(d.corrected)}`],
        ['snap', d.snapped != null ? `street ${deg(d.snapped)}` : 'free'],
        ['slide', `${Math.abs(d.slip ?? 0).toFixed(1)} u/s sideways${d.drifting ? '  DRIFT' : ''}`],
        ['reverse', d.reverse ? 'backing up' : d.reverseClock > 0 ? `brake held ${d.reverseClock.toFixed(2)}s` : '—'],
        ['lane', d.keep ? `${d.keep.lat.toFixed(2)}u off → ${((d.keep.bend * 180) / Math.PI).toFixed(1)}° (${Math.round(d.keep.share * 100)}%)` : '—'],
        ['pilot', !d.pilot ? '—' : d.pilot.hold ? 'holding: the way is shut'
          : `arc ${d.pilot.r.toFixed(1)}u  max ${d.pilot.vmax.toFixed(1)} u/s${d.pilot.scrub ? '  SCRUB' : ''}`],
      ];
    ctx.font = '11px ui-monospace, Menlo, monospace';
    ctx.textBaseline = 'top';
    rows.forEach(([k, v], i) => {
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.fillText(k, 10, top + i * 15);
      ctx.fillStyle = '#fff';
      ctx.fillText(v, 62, top + i * 15);
    });
  }

  function update() {
    const show = enabled && freeDrive.active() && !taxi.crashed;
    lines.visible = show;
    const panel = show && !turnOnly && (pilotOnly || padSteering());
    canvas.style.display = panel ? 'block' : 'none';
    pill.style.display = show ? 'block' : 'none';
    if (!show) return;
    drawGround();
    drawPill(freeDrive.debug);
    if (panel) (pilotOnly ? drawPilotStick : drawStick)();
  }

  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key !== 'v' && event.key !== 'V') return;
    if (event.target instanceof HTMLElement && event.target.closest('input[type="text"], input[type="search"], textarea')) return;
    enabled = !enabled;
    onToggle?.();
  });
  let onToggle = null;

  return {
    update,
    on: () => enabled,
    set(v) { enabled = Boolean(v); },
    /** Called when `V` flips it, so the Drive panel can repaint its button. */
    onToggle(fn) { onToggle = fn; },
  };
}
