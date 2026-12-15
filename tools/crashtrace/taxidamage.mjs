// game/taxidamage.js on the traffic's own taxi (`traffic.taxiDamage`, `traffic.taxiGroup`, as
// main.js L4095 wires it; `rng` is Math.random, seeded here), over tools/trace.mjs's city and
// traffic at 1/60. The taxi's hp is stepped down the way collisions.js charges it, with bumps at
// every corner and on both flanks (the mirrors), a rear-end (the bonnet), a scuff, a repair
// (`reset`) and a wreck (`taxi.crashed`). Sparks and dust are recorders. Each sample has every
// damage part the handle poses (found off `damage.screen`'s place in the group), the light pods,
// the mirrors, the flash and wear levels it was handed, and the group's pose after the lean.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createLayout } from '../../src/city/layout.js';
import { createTraffic, TRUCK_CHANCE, CLASSIC_CHANCE, ROAD_Y } from '../../src/sim/traffic.js';
import { TAXI_HP } from '../../src/sim/collisions.js';
import { createTaxiDamage } from '../../src/game/taxidamage.js';

export const PODS = ['taxi-brake-0', 'taxi-brake-1', 'taxi-turn-left-0', 'taxi-turn-left-1', 'taxi-turn-right-0', 'taxi-turn-right-1'];
// frame: [local x, local z, hp lost, rearEnd]
export const HITS = {
  30: [1.9, 0.6, 8, false], 90: [-1.9, -0.7, 9, true], 150: [0.2, 1.1, 6, false], 200: [1.8, -0.5, 4, false],
  260: [-0.3, -1.1, 12, false], 330: [1.9, 0.6, 7, false], 400: [-1.9, 0.8, 9, false], 470: [1.7, -0.6, 10, true],
  540: [-1.8, -0.6, 8, false], 600: [0.5, 1.2, 9, false],
};

export default function run(t) {
  createLayout(makeRng(t.SEED));
  const scene = new THREE.Scene();
  const traffic = createTraffic(makeRng(t.SEED + 44), scene, 24, 24, TRUCK_CHANCE, 1, CLASSIC_CHANCE);
  const { taxi, taxiGroup: group, taxiDamage: handle } = traffic;
  taxi.hp = TAXI_HP;
  const pods = PODS.map((name) => group.getObjectByName(name));
  t.input({ pods: pods.map((p) => ({ name: p.name, position: [p.position.x, p.position.y, p.position.z] })) });
  // The parts, in buildDamage's order around the broken screen.
  const b = group.children.indexOf(handle.screen);
  const part = (k) => group.children[b + k];
  const parts = {
    bootHinge: part(-14), hole: part(-13), hoodHinge: part(-12), bay: part(-11), bonnetChequer: part(-10), bootChequer: part(-9),
    housings: [0, 2, 4, 6].map((k) => part(-8 + k)), wires: [1, 3, 5, 7].map((k) => part(-8 + k)), screen: part(0), bumperHinge: part(1),
  };
  if (parts.bumperHinge.rotation.order !== 'YXZ' || parts.bootHinge.isGroup !== true) throw new Error('taxidamage: the parts moved');
  let flash = 0;
  let wear = {};
  const setFlash = handle.setFlash.bind(handle);
  handle.setFlash = (a) => { flash = a; setFlash(a); };
  const setWear = handle.setWear.bind(handle);
  handle.setWear = (levels) => { wear = Object.fromEntries([...levels].sort()); setWear(levels); };
  let calls = [];
  const sparks = { burst: (x, y, z, yaw, count, speed) => calls.push(['spark', x, y, z, yaw, count, speed]) };
  const dust = { add: (x, z, yaw, scale, spread, tint, y, drift) => calls.push(['dust', x, z, yaw, scale, spread, tint.r, tint.g, tint.b, y, drift]) };
  for (let f = 0; f < 60; f++) traffic.update(t.DT);
  t.seedRandom(31);
  const damage = createTaxiDamage({ damage: handle, group, taxi, maxHp: TAXI_HP, sparks, dust, roadY: ROAD_Y });
  for (let frame = 0; frame <= 900; frame++) {
    const h = HITS[frame];
    if (h) {
      taxi.hp = Math.max(1, taxi.hp - h[2]);
      const c = Math.cos(taxi.yaw), s = Math.sin(taxi.yaw);
      damage.hit(taxi.x + h[0] * c + h[1] * s, taxi.z - h[0] * s + h[1] * c, { rearEnd: h[3] });
    }
    if (frame === 680) damage.scuff(taxi.x + 1, taxi.z - 1);
    if (frame === 720) { damage.reset(); taxi.hp = TAXI_HP; }
    if (frame === 760) { taxi.hp = 30; damage.hit(taxi.x + 2, taxi.z); }
    if (frame === 840) taxi.crashed = true;
    traffic.update(t.DT);
    damage.update(frame % 50 < 5 ? t.DT * 0.3 : t.DT);
    if (frame % 3 === 0 || h) {
      t.emit(frame, {
        tier: damage.tier(), boot: damage.bootAngle(), hood: damage.hoodAngle(),
        lamps: [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([e, s]) => damage.lampAngle(e, s)),
        v: taxi.v, hp: taxi.hp, flash, wear, calls,
        group: t.node(group),
        parts: {
          bootHinge: t.node(parts.bootHinge), hole: t.node(parts.hole), hoodHinge: t.node(parts.hoodHinge), bay: t.node(parts.bay),
          bonnetChequer: parts.bonnetChequer.visible, bootChequer: parts.bootChequer.visible,
          housings: parts.housings.map(t.node), wires: parts.wires.map(t.node), screen: t.node(parts.screen), bumperHinge: t.node(parts.bumperHinge),
        },
        pods: pods.map((p) => [p.position.x, p.position.y, p.position.z, p.rotation.z]),
        mirrors: [handle.mirrors.get(1).visible, handle.mirrors.get(-1).visible],
      });
      calls = [];
    }
  }
}
