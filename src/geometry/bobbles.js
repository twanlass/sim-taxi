import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, setFinish, softenNormals, FINISH } from '../util/geo.js';
import { color } from '../palette.js';
import { createSpring } from '../game/partsprings.js';

// The sombrero's balls (shop part `sombrero`; Tyler, 2026-12-28: "have the balls hang from string and give em some
// movement when the car drives or is spun"). The hat is `sombreroGeometry` in rooftoys.js. This is what swings: a ball
// on a string at each of COUNT places round the rim, all in one mesh, turned about its own knot every frame.
// What swings them is game/bobbles.js; app: Game/Bobbles.swift.

/** How many, where they are tied (off the hat's own foot), how far down the ball's middle hangs, and its size. */
export const BOBBLES = Object.freeze({ count: 14, r: 1.21, y: 0.28, drop: 0.23, ball: 0.072 });
/** The furthest one leans, and the furthest in towards the car, where the underside of the brim is. Radians. */
export const BOBBLE_MAX = 1.35;
export const BOBBLE_IN = 0.3;

const { count: COUNT, r: R, y: Y, drop: DROP, ball: BALL } = BOBBLES;
/** Round the rim from the front of the hat over its right side, as `[cos, sin]`. */
const AT = Array.from({ length: COUNT }, (_, k) => { const a = (k / COUNT) * Math.PI * 2; return [Math.cos(a), Math.sin(a)]; });

/** All of them hanging straight down, one after another, the same number of corners each. */
export function bobblesGeometry() {
  const paint = (g, name) => softenNormals(setFinish(bakeColor(g.toNonIndexed(), color(name)), FINISH.MATTE), 50);
  const parts = AT.flatMap(([c, s], k) => [
    paint(new THREE.CylinderGeometry(0.017, 0.017, DROP, 6, 1, true).translate(c * R, Y - DROP / 2, s * R), 'taxiSign'),
    paint(new THREE.SphereGeometry(BALL, 14, 10).translate(c * R, Y - DROP, s * R), k % 2 ? 'sombreroGreen' : 'taxiSign'),
  ]);
  const g = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  const { position, normal } = g.attributes;
  g.userData.hang = { position: position.array.slice(), normal: normal.array.slice() };
  position.setUsage(THREE.DynamicDrawUsage);
  normal.setUsage(THREE.DynamicDrawUsage);
  return g;
}

/** Turn each about its knot: `lean` is `[x, z]` radians off straight down, a pair a ball, in the hat's own space. */
export function swingBobbles(geometry, lean) {
  const { position, normal } = geometry.attributes;
  const { hang } = geometry.userData;
  const each = position.count / COUNT;
  for (let k = 0; k < COUNT; k++) {
    const [x, z] = [lean[k * 2], lean[k * 2 + 1]];
    const a = Math.hypot(x, z);
    const [ux, uz] = a > 1e-6 ? [x / a, z / a] : [1, 0];
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const [px, pz] = [AT[k][0] * R, AT[k][1] * R];
    for (let i = k * each; i < (k + 1) * each; i++) {
      for (const [out, from, ox, oy, oz] of [[position, hang.position, px, Y, pz], [normal, hang.normal, 0, 0, 0]]) {
        const [dx, dy, dz] = [from[i * 3] - ox, from[i * 3 + 1] - oy, from[i * 3 + 2] - oz];
        // Along the lean and up: straight down goes out along it.
        const u = dx * ux + dz * uz;
        const w = u * c - dy * s - u;
        out.setXYZ(i, ox + dx + ux * w, oy + u * s + dy * c, oz + dz + uz * w);
      }
    }
  }
  position.needsUpdate = normal.needsUpdate = true;
}

/** All of them straight down. */
export const bobblesStill = () => new Float64Array(COUNT * 2);

/**
 * The balls as pendulums, for the street and for the garage's lift. `step(dt, push)`: `push` is where they are all
 * pulled, `x` and `z` in radians in the hat's own space, how fast the car turns `spin` (rad/s) and how hard that is
 * changing `twist` (rad/s2), and a `kick` for a landing. Each has its own beat, or fourteen balls read as one hoop.
 */
export function createBobbleSwing() {
  const lean = bobblesStill();
  const springs = Array.from({ length: COUNT * 2 }, (_, n) => createSpring({ k: 135 + 38 * Math.sin((n >> 1) * 2.4), c: 3.4 }));
  return {
    lean,
    step(dt, { x = 0, z = 0, spin = 0, twist = 0, kick = 0 }) {
      const fling = Math.min(1.1, spin * spin * 0.035);
      const drag = Math.max(-0.9, Math.min(0.9, twist * 0.03));
      for (let k = 0; k < COUNT; k++) {
        const [c, s] = AT[k];
        const [sx, sz] = [springs[k * 2], springs[k * 2 + 1]];
        // A landing throws each its own way, mostly out.
        const thrown = kick * (0.6 + 0.5 * Math.sin(k * 3.1));
        sx.v += c * thrown;
        sz.v += s * thrown;
        // Out from the middle as it spins, and left behind along the rim as it speeds up.
        let lx = sx.step(x + c * fling - s * drag, dt);
        let lz = sz.step(z + s * fling + c * drag, dt);
        const out = lx * c + lz * s;
        if (out < -BOBBLE_IN) {
          // Against the brim, and off it again.
          const back = -BOBBLE_IN - out;
          lx += c * back; lz += s * back;
          const v = sx.v * c + sz.v * s;
          if (v < 0) { sx.v -= c * v * 1.4; sz.v -= s * v * 1.4; }
        }
        const far = Math.hypot(lx, lz);
        if (far > BOBBLE_MAX) { lx *= BOBBLE_MAX / far; lz *= BOBBLE_MAX / far; }
        sx.x = lean[k * 2] = lx;
        sz.x = lean[k * 2 + 1] = lz;
      }
      return lean;
    },
    reset() { for (const s of springs) s.reset(); lean.fill(0); },
  };
}
