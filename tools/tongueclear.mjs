import * as THREE from 'three';
import { createTaxiMesh } from '../src/geometry/taxi.js';
import { dogIdle } from '../src/geometry/dogears.js';

// Does the dog's tongue (shop part `dog`) go into the taxi? Every edge of its bent mesh against every triangle of
// the front of the car, over the poses game/dog.js can put it in. It comes out of the car, so the first of it does
// cut the grille: `MOUTH` is how far along it that is allowed, 0..1.
export const MOUTH = 0.23;

const CELL = 0.1;
const at = (x) => Math.floor((x + 3) / CELL);
const key = (i, j, k) => (i * 1e3 + j) * 1e3 + k;

/** Whether the segment `p` `q` goes through the triangle `t` (nine numbers). */
function cuts(p, q, t) {
  const [dx, dy, dz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
  const [ex, ey, ez] = [t[3] - t[0], t[4] - t[1], t[5] - t[2]];
  const [fx, fy, fz] = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
  const [hx, hy, hz] = [dy * fz - dz * fy, dz * fx - dx * fz, dx * fy - dy * fx];
  const det = ex * hx + ey * hy + ez * hz;
  if (Math.abs(det) < 1e-10) return false;
  const [sx, sy, sz] = [p[0] - t[0], p[1] - t[1], p[2] - t[2]];
  const u = (sx * hx + sy * hy + sz * hz) / det;
  if (u < 0 || u > 1) return false;
  const [rx, ry, rz] = [sy * ez - sz * ey, sz * ex - sx * ez, sx * ey - sy * ex];
  const v = (dx * rx + dy * ry + dz * rz) / det;
  if (v < 0 || u + v > 1) return false;
  const w = (fx * rx + fy * ry + fz * rz) / det;
  return w >= 0 && w <= 1;
}

/** The furthest along the tongue anything of the car cuts it, wearing `parts`: `{ along, part, pose }`. */
export function tongueClear(parts = {}, sides = [-1.25, -0.8, -0.34, 0, 0.34, 0.8, 1.25]) {
  const car = createTaxiMesh();
  car.setParts({ dog: 1, ...parts });
  car.setDog(dogIdle(0));
  car.group.updateMatrixWorld(true);
  const home = car.group.matrixWorld.clone().invert();
  const cells = new Map();
  const range = (t, k) => [at(Math.min(t[k], t[k + 3], t[k + 6])), at(Math.max(t[k], t[k + 3], t[k + 6]))];
  const v = new THREE.Vector3();
  car.group.traverse((o) => {
    if (!o.isMesh || /ghost|dog/i.test(o.name) || o.material.visible === false) return;
    for (let p = o; p; p = p.parent) if (!p.visible) return;
    const { index, attributes: { position } } = o.geometry;
    const m = home.clone().multiply(o.matrixWorld);
    for (let i = 0; i < (index ?? position).count; i += 3) {
      const t = [0, 1, 2].flatMap((k) => v.fromBufferAttribute(position, index ? index.getX(i + k) : i + k).applyMatrix4(m).toArray());
      if (Math.max(t[0], t[3], t[6]) < 0.5) continue;
      t.name = o.name;
      const [[i0, i1], [j0, j1], [k0, k1]] = [range(t, 0), range(t, 1), range(t, 2)];
      for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) for (let c = k0; c <= k1; c++) {
        const cell = cells.get(key(a, b, c));
        if (cell) cell.push(t); else cells.set(key(a, b, c), [t]);
      }
    }
  });
  const g = car.group.getObjectByName('taxi-part-dog-tongue').geometry;
  const { u } = g.userData.flex;
  const { index, attributes: { position } } = g;
  const point = (i) => [position.getX(i), position.getY(i), position.getZ(i)];
  const worst = { along: 0, part: null, pose: null };
  for (let n = 0; n <= 10; n++) for (const side of sides) for (const tip of [-0.5, 0, 0.5]) {
    const back = n / 10;
    // Panting stretches it more than the wind does.
    for (const len of back > 0.45 ? [0.93, 1.07] : [0.85, 1.15]) {
      const pose = { back, side, tip, len, out: 1 };
      car.setDog({ ...dogIdle(0), tongue: pose });
      for (let i = 0; i < (index ?? position).count; i++) {
        const [a, b] = [i, i % 3 === 2 ? i - 2 : i + 1].map((k) => (index ? index.getX(k) : k));
        const along = Math.max(u[a], u[b]);
        if (along <= worst.along) continue;
        const [p, q] = [point(a), point(b)];
        const [[i0, i1], [j0, j1], [k0, k1]] = [0, 1, 2].map((k) => [at(Math.min(p[k], q[k])), at(Math.max(p[k], q[k]))]);
        for (let x = i0; x <= i1; x++) for (let y = j0; y <= j1; y++) for (let z = k0; z <= k1; z++) {
          const hit = cells.get(key(x, y, z))?.find((t) => cuts(p, q, t));
          if (hit && along > worst.along) Object.assign(worst, { along, part: hit.name, pose });
        }
      }
    }
  }
  return worst;
}

if (process.argv[1]?.endsWith('tongueclear.mjs')) {
  for (const parts of [{}, { bar: 1 }, { engine: 1 }, { bar: 1, engine: 1 }, { engine: 1, jet: 1 }, { bar: 1, engine: 1, jet: 1 }, { monster: 1 }]) {
    const { along, part, pose } = tongueClear(parts);
    console.log(`${along > MOUTH ? 'IN THE CAR' : 'clear'}  ${JSON.stringify(parts)}  ${along.toFixed(2)} along, ${part} ${JSON.stringify(pose)}`);
  }
}
