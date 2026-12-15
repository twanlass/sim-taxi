// game/cardamage.js on tools/trace.mjs's city and traffic (`createTraffic(makeRng(seed + 44))`,
// 24 cars) at main.js's rng (`makeRng(runSeed + 137)`), sparks recorded. The traffic drives at
// 1/60 and the taxi's bumps are scripted: every corner, the same car again (the bumper), a hard
// one (`closing` past BUMPER_CLOSING), more cars than the pool holds (the furthest gives its rig
// up), a truck, and a reset. Each sample has the rigs (lids, lamps, the bumper on `car.wear`) and
// the four pools.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE, ROAD_Y } from '../../src/sim/traffic.js';
import { createCarDamage } from '../../src/game/cardamage.js';

const CORNERS = [[1.4, 0.8], [1.4, -0.8], [-1.4, 0.8], [-1.4, -0.8], [0.2, 0.9], [-0.1, -0.9]];

/** Which car each frame's bump lands on (an index into `traffic.cars`), where, and how hard. */
export function bumps(cars) {
  const out = {};
  const pick = (n) => {
    // The n-th car that is not the taxi, a guest, a skin or a cop: what `hit` would take.
    const ok = cars.map((c, k) => (!c.isTaxi && !c.guest && !c.skin && !c.police ? k : -1)).filter((k) => k >= 0);
    return ok[n % ok.length];
  };
  const truck = cars.findIndex((c) => c.isTruck);
  let n = 0;
  for (let frame = 20; frame < 1500; frame += 37) {
    const car = frame === 390 && truck >= 0 ? truck : pick(n % 5 === 4 ? n - 1 : n);
    out[frame] = { car, corner: CORNERS[n % CORNERS.length], closing: n % 7 === 3 ? 21 : 4 + (n % 5) * 2 };
    n += 1;
  }
  return out;
}

export default function run(t) {
  createLayout(makeRng(t.SEED));
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(t.SEED + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  for (let f = 0; f < 120; f++) traffic.update(t.DT);
  let calls = [];
  const sparks = { burst: (x, y, z, yaw, count, speed) => calls.push([x, y, z, yaw, count, speed]) };
  const rng = makeRng(t.RUN + 137);
  const damage = createCarDamage({ scene, traffic, sparks, roadY: ROAD_Y, rng: () => rng.next() });
  const plan = bumps(traffic.cars);
  const hitCars = new Set();
  for (let frame = 0; frame <= 1600; frame++) {
    const b = plan[frame];
    if (b) {
      const car = traffic.cars[b.car];
      const [lx, lz] = b.corner;
      // Car-local (x along the nose, z to the right) to world, the way `hit` undoes it.
      const c = Math.cos(car.yaw), s = Math.sin(car.yaw);
      damage.hit(car, car.x + lx * c + lz * s, car.z - lx * s + lz * c, { closing: b.closing });
      hitCars.add(b.car);
    }
    if (frame === 1550) damage.reset();
    traffic.update(t.DT);
    damage.update(frame % 40 < 4 ? t.DT * 0.3 : t.DT);
    if (frame % 4 === 0 || b) {
      const rigs = [...hitCars].sort((a, b2) => a - b2).map((k) => {
        const car = traffic.cars[k];
        const rig = damage.rigOf(car);
        if (!rig) return { car: k, rig: null, wear: car.wear ? 1 : 0 };
        const lamps = Object.fromEntries([...rig.lamps].map(([key, l]) => [key, [l.angle, l.v, l.roadIn]]));
        const lid = (l) => (l ? [l.angle, l.v, l.roadIn, l.rest] : null);
        return {
          car: k, slot: rig.slot, hits: rig.hits, phase: rig.phase, worst: [rig.worst.end, rig.worst.side], sparkIn: rig.sparkIn,
          hood: lid(rig.hood), boot: lid(rig.boot), lamps, bumper: rig.wear.bumper, wearLamps: Object.fromEntries(rig.wear.lamps),
          matrix: rig.wear.matrix.elements,
        };
      });
      t.emit(frame, { active: damage.active(), rigs, calls }, Object.fromEntries(damage.meshes.map((m) => [m.name, t.pool(m)])));
      calls = [];
    }
  }
}
