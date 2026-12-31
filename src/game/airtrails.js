import * as THREE from 'three';
import { unlitMaterial } from '../util/geo.js';
import { TAXI_TAILPIPE_BACK, TAXI_DECK_Y, TAXI_ROLL_PIVOT } from '../geometry/taxi.js';
import { onDriftLaunch, airborneHeight, ROAD_Y } from '../sim/traffic.js';
import { VIEW_DIR } from './camera.js';

// The wind off the taxi's back corners through Big Air (Tyler, 2026-12-26: "can we add some wind tips
// (like the plane) to the taxi when doing a max air barrel roll"). The plane's streamers
// (geometry/plane.js) in colour, taper and fade, but not in kind: those are two straight ribbons that
// travel with the wing, and a car turning over inside a pair of those is a car with two sticks on it.
// These are left behind in the air, a line through where each corner has been, so the barrel roll winds
// the two of them round each other into a helix along the arc.
//
// Off an arch only: Mega Air, off the drawbridge, flies level (`?bridgeair=classic` flips it) and has none.
//
// What is kept is the path rather than the ribbon: every point of the run's last few flights, with the
// sim time it was laid at. The ribbon is a closed form of that and a time, so the highlight reel
// (game/highlights.js) draws the wind that was there by asking for the clip's own second.

/** Where the wind comes off, in the drawn taxi's own space: the back corners, level with the deck. */
export const CORNER = { back: TAXI_TAILPIPE_BACK - 0.15, y: TAXI_DECK_Y, side: 1.03 };
/** How long the air stays marked, in sim seconds: about 18 units of it at a first kick's 31 u/s. */
export const TRAIL_LIFE = 0.6;
// One point every this many units flown. The roll turns once in about 17, so 0.4 is 8° a step.
const STEP = 0.4;
// The last several flights at a point every STEP. Older ones fall off the end, but for those a reel clip
// has kept (`keeps`): its flights are the best of a whole run, and the first of them can be an hour old.
const KEEP = 1200;
// How many rows of the ribbon are drawn, whatever was laid: at 30 fps a frame is a whole unit of flight and
// 20° of the roll, and a ribbon straight from point to point had corners in it. A curve through the points
// (Catmull-Rom) has not.
const ROWS = 48;
// Half-widths, head and tail: the plane's, near enough. The alpha is well over its 0.5, because a car's
// wind lies over pale bridge deck and burning plume rather than dark street.
const HEAD_W = 0.28;
const TAIL_W = 0.09;
const ALPHA = 0.8;
// The ribbon comes up to full strength a little way behind the corner, so it reads as coming off the
// car and not as part of it; the plane's TRAIL_RISE and TRAIL_DECAY.
const RISE = 0.1;
const DECAY = 1.6;
// Strength by height off the road, so a flight fades its wind in as it leaves and out as it lands.
const LOW = 0.4;
const HIGH = 1.6;

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const strengthAt = (height) => { const k = clamp01((height - LOW) / (HIGH - LOW)); return k * k * (3 - 2 * k); };

/** @param keeps () => the `{ from, to }` stretches of sim time whose wind may still be asked for */
export function createAirTrails(scene, { keeps = () => [] } = {}) {
  const verts = ROWS * 2 * 2;
  const position = new THREE.BufferAttribute(new Float32Array(verts * 3), 3).setUsage(THREE.DynamicDrawUsage);
  // Four components, for the alpha: the plane's streamers' recipe, and so their shader.
  const colour = new THREE.BufferAttribute(new Float32Array(verts * 4).fill(1), 4).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', colour);
  const index = [];
  for (let side = 0; side < 2; side++) {
    for (let k = 0; k < ROWS - 1; k++) {
      const a = (side * ROWS + k) * 2;
      index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  }
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, unlitMaterial({
    vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
  }));
  mesh.name = 'air-trails';
  mesh.frustumCulled = false;      // rewritten every frame, and three measures a geometry once
  mesh.visible = false;
  scene.add(mesh);

  /** Oldest first: `{ t, flight, strength, at: [left, right] }`. */
  let points = [];
  let flight = 0;
  let flying = false;
  const rows = Array.from({ length: ROWS }, () => ({ at: new THREE.Vector3(), age: 0, strength: 0 }));
  const along = new THREE.Vector3();
  const across = new THREE.Vector3();

  /**
   * Where a back corner is: the arc, the pitch and the roll alone. Off the drawn body it would carry
   * Loco's shiver too, a quarter of a unit up and down a frame, which a car wears as power and a line
   * behind it wears as a kink.
   */
  function cornerOf(car, side) {
    const roll = car.shownBarrel ?? 0;
    const up = CORNER.y - TAXI_ROLL_PIVOT;
    const y = TAXI_ROLL_PIVOT + up * Math.cos(roll) - side * CORNER.side * Math.sin(roll);
    const z = up * Math.sin(roll) + side * CORNER.side * Math.cos(roll);
    const pitch = car.shownPitch ?? 0;
    const x = -CORNER.back * Math.cos(pitch) - y * Math.sin(pitch);
    return new THREE.Vector3(
      car.x + x * Math.cos(car.yaw) + z * Math.sin(car.yaw),
      ROAD_Y + (car.shownLift ?? 0) - CORNER.back * Math.sin(pitch) + y * Math.cos(pitch),
      car.z - x * Math.sin(car.yaw) + z * Math.cos(car.yaw),
    );
  }

  function lay(t, car, strength) {
    const at = [cornerOf(car, -1), cornerOf(car, 1)];
    const last = points[points.length - 1];
    const before = points[points.length - 2];
    // The newest point rides the corner; it is left behind once it is STEP on from the one before.
    if (last?.flight === flight && before?.flight === flight && last.at[0].distanceTo(before.at[0]) < STEP) points.pop();
    points.push({ t, flight, strength, at });
    if (points.length > KEEP) {
      const old = points.length - KEEP / 2;
      const kept = keeps();
      points = points.filter((p, k) => k >= old || kept.some(({ from, to }) => p.t >= from - TRAIL_LIFE && p.t <= to));
    }
  }

  /** The ribbons as they hung at sim time `t`, turned to face a camera looking down `-view`. */
  function draw(t, view = VIEW_DIR) {
    let hi = points.length;
    while (hi > 0 && points[hi - 1].t > t + 1e-6) hi--;
    const of = points[hi - 1]?.flight;
    let lo = hi;
    while (lo > 0 && points[lo - 1].flight === of && t - points[lo - 1].t < TRAIL_LIFE) lo--;
    const n = hi - lo;
    mesh.visible = n > 1;
    if (!mesh.visible) return;
    const point = (i) => points[Math.min(hi - 1, Math.max(lo, i))];
    for (let side = 0; side < 2; side++) {
      for (let k = 0; k < ROWS; k++) {
        const f = (k / (ROWS - 1)) * (n - 1);
        const i = lo + Math.min(n - 2, Math.floor(f));
        const u = f - (i - lo);
        const p = point(i);
        const q = point(i + 1);
        const row = rows[k];
        row.at.set(0, 0, 0)
          .addScaledVector(point(i - 1).at[side], (-u + 2 * u * u - u * u * u) / 2)
          .addScaledVector(p.at[side], (2 - 5 * u * u + 3 * u * u * u) / 2)
          .addScaledVector(q.at[side], (u + 4 * u * u - 3 * u * u * u) / 2)
          .addScaledVector(point(i + 2).at[side], (u * u * u - u * u) / 2);
        row.age = clamp01((t - (p.t + (q.t - p.t) * u)) / TRAIL_LIFE);
        row.strength = p.strength + (q.strength - p.strength) * u;
      }
      for (let k = 0; k < ROWS; k++) {
        const { at, age, strength } = rows[k];
        along.subVectors(rows[Math.min(k + 1, ROWS - 1)].at, rows[Math.max(k - 1, 0)].at);
        across.crossVectors(along, view);
        // Straight at the camera there is no way round to turn it, and nothing of it to see.
        if (across.lengthSq() > 1e-8) across.normalize().multiplyScalar(HEAD_W + (TAIL_W - HEAD_W) * age);
        const alpha = ALPHA * strength * Math.min(1, age / RISE) * (1 - age) ** DECAY;
        const v = (side * ROWS + k) * 2;
        position.setXYZ(v, at.x + across.x, at.y + across.y, at.z + across.z);
        position.setXYZ(v + 1, at.x - across.x, at.y - across.y, at.z - across.z);
        colour.setW(v, alpha);
        colour.setW(v + 1, alpha);
      }
    }
    position.needsUpdate = true;
    colour.needsUpdate = true;
  }

  return {
    mesh,
    /** After the taxi has moved. `t` is the sim clock the replay's tape is stamped with. */
    update(t, taxi) {
      const up = onDriftLaunch(taxi) && taxi.hopKind !== 'bridge' && !taxi.crashed;
      if (up && !flying) flight++;
      flying = up;
      if (up) lay(t, taxi, strengthAt(airborneHeight(taxi)));
      draw(t);
    },
    draw,
    /** A new run: nothing of the last one's to play back. */
    reset() { points = []; flying = false; mesh.visible = false; },
  };
}
