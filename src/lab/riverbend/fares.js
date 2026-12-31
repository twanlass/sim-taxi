// Riders and fares on the River Bend map, for the lab page.
//
// The game's fare loop (game/fares.js) stands riders on junction corners and routes the taxi along
// the grid, neither of which this map has. It does not need them: with the Joystick the player
// drives anywhere, so a rider can wait at any kerb and a fare is two points and the straight-line
// distance between them. This is that loop and no more: up to three riders waiting, pull up beside
// one to pick them up, a drop-off across town, pay by distance, an arrow at the screen's edge
// toward whatever is next. No clocks, combo, special riders or strikes yet.

import * as THREE from 'three';
import { createPerson } from '../../geometry/person.js';
import { createTargetRing } from '../../geometry/targetring.js';
import { createRiderGlyph } from '../../geometry/riderglyph.js';
import plan from './plan.json' with { type: 'json' };

const inPoly = (poly, x, z) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i, i += 1) {
    const [xi, zi] = poly[i]; const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};

const STOP_PITCH = 11;      // one stop about every this far along a pavement's edge
const STOP_INSET = 1.1;     // how far in from the kerb a rider stands
const ROAD_PROBE = 5;       // this far out from the kerb has to be road, not water or the rim

/**
 * Where a rider can wait or be dropped: points just inside the kerb, all round every pavement that
 * is not a park, clear of the buildings, with dry road in front. `{ x, z, hood, nx, nz }`, the
 * normal pointing out at the street.
 */
export function kerbStops() {
  const stops = [];
  const wet = [...plan.riverFull, ...plan.sand];
  for (const block of plan.blocks) {
    if (block.park) continue;
    const poly = block.poly;
    let area = 0;
    for (let i = 0; i < poly.length; i += 1) { const a = poly[i]; const b = poly[(i + 1) % poly.length]; area += a[0] * b[1] - b[0] * a[1]; }
    const out = area > 0 ? 1 : -1;            // which way the outward normal turns off an edge
    let carry = STOP_PITCH / 2;
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i]; const b = poly[(i + 1) % poly.length];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-6) continue;
      const tx = (b[0] - a[0]) / len; const tz = (b[1] - a[1]) / len;
      const nx = tz * out; const nz = -tx * out;
      for (; carry < len; carry += STOP_PITCH) {
        const x = a[0] + tx * carry - nx * STOP_INSET; const z = a[1] + tz * carry - nz * STOP_INSET;
        const rx = x + nx * (STOP_INSET + ROAD_PROBE); const rz = z + nz * (STOP_INSET + ROAD_PROBE);
        if (!inPoly(poly, x, z) || !inPoly(plan.land, rx, rz) || wet.some((w) => inPoly(w, rx, rz))) continue;
        if (plan.blocks.some((o) => inPoly(o.poly, rx, rz))) continue;       // a kink in the kerb, not a street
        if (plan.units.some((u) => Math.hypot(u.c[0] - x, u.c[1] - z) < u.w / 2 + 1.3)) continue;
        // A lot is a square turned to its neighbourhood's grid: its corner circle, to be clear at any angle.
        if (plan.lots.some((l) => Math.hypot(l.c[0] - x, l.c[1] - z) < l.h * Math.SQRT2 + 0.8)) continue;
        stops.push({ x, z, hood: block.hood, nx, nz });
      }
      carry -= len;
    }
  }
  return stops;
}

const WAITING = 3;
const REACH = 5.2;          // the taxi's centre this near a rider or a drop-off, and...
const SLOW = 7;             // ...this slow, is pulled up
const NEAR = [40, 150];     // a new rider appears this far from the taxi
const SHORT = [60, 110];    // a short hop, and...
const LONG = [120, 260];    // ...a cross-town fare, picked 35% of the time each way round
const LONG_SHARE = 0.65;
const BASE_PAY = 3; const PAY_PER_UNIT = 0.085;
const GREEN = '#35D07F'; const PINK = '#FF5FA2';

/**
 * @param scene  where the figures and rings go
 * @param taxi   read for x, z, v
 * @param rng    a `makeRng`
 * @param camera the fixed view, for turning each rider's icon to face it
 */
export function createLabFares({ scene, taxi, rng, camera }) {
  const stops = kerbStops();
  const riders = [];                        // { stop, person, ring, t }
  let aboard = null;                        // { from, to, pay, ring }
  let cash = 0; let trips = 0; let clock = 0;
  const events = [];

  const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  const pickStop = (from, [lo, hi], ok = () => true) => {
    const pool = stops.filter((s) => { const d = dist(s, from); return d >= lo && d <= hi && ok(s); });
    return pool.length ? rng.pick(pool) : null;
  };
  const ringAt = (stop, color) => {
    const ring = createTargetRing(color);
    // Out on the road in front of the kerb, where the taxi pulls up, not under the rider's feet.
    // In a holder: the ring animates its own group's scale, and this one is drawn a little small.
    const holder = new THREE.Group();
    holder.position.set(stop.x + stop.nx * 3.2, 0.06, stop.z + stop.nz * 3.2);
    holder.scale.setScalar(0.72);
    holder.add(ring.group); scene.add(holder);
    ring.settle();
    return { holder, update: (dt) => ring.update(dt) };
  };
  const drop = (ring) => { scene.remove(ring.holder); };
  // A figure's poses write its own group's transform (root motion), so where it stands is a holder's.
  const stand = (stop, tone) => {
    const person = createPerson({ tone });
    const holder = new THREE.Group();
    holder.position.set(stop.x, 0.12, stop.z);
    holder.rotation.y = Math.atan2(stop.nx, stop.nz);
    holder.scale.setScalar(1.15);
    holder.add(person.group);
    // The game's own rider icon, the green head, over them: at play zoom a figure on a shaded
    // pavement is a dozen pixels and nobody finds it. The view never turns, so it is faced once.
    const icon = createRiderGlyph('group1', GREEN).mesh;
    icon.quaternion.copy(holder.quaternion).invert().multiply(camera.quaternion);
    icon.scale.setScalar(1.5);
    holder.add(icon); scene.add(holder);
    return { holder, wave: (t) => { person.wave(t); icon.position.y = 5.6 + Math.sin(t * 3) * 0.25; } };
  };

  function spawn() {
    const stop = pickStop(taxi, NEAR, (s) => riders.every((r) => dist(r.stop, s) > 30) && (!aboard || dist(aboard.to, s) > 20))
      ?? pickStop(taxi, [20, 400], (s) => riders.every((r) => dist(r.stop, s) > 20));
    if (!stop) return;
    riders.push({ stop, person: stand(stop, rng.int(0, 5)), ring: ringAt(stop, GREEN), t: rng.range(0, 6) });
  }

  function update(dt) {
    clock += dt;
    while (riders.length < WAITING) { const n = riders.length; spawn(); if (riders.length === n) break; }
    for (const r of riders) { r.t += dt; r.person.wave(r.t); r.ring.update(dt); }
    aboard?.ring.update(dt);
    const pulledUp = Math.abs(taxi.v) < SLOW;
    if (!aboard) {
      const k = riders.findIndex((r) => dist({ x: r.stop.x + r.stop.nx * 3.2, z: r.stop.z + r.stop.nz * 3.2 }, taxi) < REACH);
      if (k >= 0 && pulledUp) {
        const [r] = riders.splice(k, 1);
        scene.remove(r.person.holder); drop(r.ring);
        const to = r.to ?? pickStop(r.stop, rng.next() < LONG_SHARE ? LONG : SHORT, (s) => s.hood !== r.stop.hood)
          ?? pickStop(r.stop, [50, 400]) ?? r.stop;
        const pay = Math.round(BASE_PAY + dist(r.stop, to) * PAY_PER_UNIT);
        aboard = { from: r.stop, to, pay, ring: ringAt(to, PINK) };
        events.push({ kind: 'pickup', pay, hood: to.hood });
      }
    } else if (dist({ x: aboard.to.x + aboard.to.nx * 3.2, z: aboard.to.z + aboard.to.nz * 3.2 }, taxi) < REACH && pulledUp) {
      cash += aboard.pay; trips += 1; drop(aboard.ring);
      events.push({ kind: 'dropoff', pay: aboard.pay });
      aboard = null;
    }
  }

  return {
    update,
    stops,
    /** Where the player is headed: the drop-off with a rider aboard, the nearest rider without. */
    target() {
      if (aboard) return { x: aboard.to.x, z: aboard.to.z, kind: 'dropoff', pay: aboard.pay, hood: aboard.to.hood };
      let best = null;
      for (const r of riders) if (!best || dist(r.stop, taxi) < dist(best.stop, taxi)) best = r;
      return best ? { x: best.stop.x, z: best.stop.z, kind: 'rider' } : null;
    },
    /** For a script filming a fare: one rider at `from`, who will ask for `to`. */
    stage(from, to) {
      for (const r of riders.splice(0)) { scene.remove(r.person.holder); drop(r.ring); }
      riders.push({ stop: from, person: stand(from, 1), ring: ringAt(from, GREEN), t: 0, to });
    },
    cash: () => cash, trips: () => trips, aboard: () => aboard, riders: () => riders,
    takeEvents: () => events.splice(0),
  };
}

export const HOOD_NAMES = { industrial: 'the Works', campus: 'Campus', uptown: 'Uptown', chinatown: 'Chinatown', oldtown: 'Old Town', mision: 'La Misión', harbor: 'the Harbor' };
