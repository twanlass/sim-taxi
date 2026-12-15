// game/manholesteam.js as main.js builds it (`createManholeSteam(scene, manholes.userData.spots,
// makeRng(seed + 194))`): three minutes of a scripted taxi crossing each vent in turn, fast (the
// plume is torn open), slow (it is not), from different sides, with stretches of no taxi at all,
// a frame of zero dt, and `dark` swinging day to night.
import * as THREE from 'three';
import { makeRng } from '../../src/util/rng.js';
import { createManholes } from '../../src/city/manholes.js';
import { createManholeSteam, PLUME_H, PLUME_W } from '../../src/game/manholesteam.js';

const SPEEDS = [0.2, 0.02, 0.35, 0.05];          // units a frame: 12, 1.2, 21 and 3 u/s
const HEADINGS = [[1, 0], [0, 1], [-1, 0], [0.6, -0.8], [-0.6, 0.8]];

export default function run(t) {
  const manholes = createManholes(makeRng(t.SEED + 193), { classic: false });
  const steam = createManholeSteam(new THREE.Scene(), manholes.userData.spots, makeRng(t.SEED + 194));
  const { uniforms, wind } = steam.mesh.userData.steam;
  const sample = (frame) => t.emit(frame, {
    PLUME_H, PLUME_W, wind,
    vents: steam.vents.map((s) => [s.x, s.z]),
    time: uniforms.uSteamTime.value,
    emissive: [steam.mesh.material.emissive.r, steam.mesh.material.emissive.g, steam.mesh.material.emissive.b],
    kick: steam.kick.map((k) => [k.amount, k.dir]),
  }, { aKick: steam.mesh.geometry.attributes.aKick.array });
  sample(-1);
  for (let frame = 0; frame <= 10800; frame++) {
    const pass = Math.floor(frame / 300);
    const f = frame % 300;
    const vent = steam.vents[pass % steam.vents.length];
    const speed = SPEEDS[pass % SPEEDS.length];
    const [hx, hz] = HEADINGS[pass % HEADINGS.length];
    const taxi = pass % 7 === 6 || f >= 240 ? null
      : { x: vent.x + (f - 100) * speed * hx, z: vent.z + (f - 100) * speed * hz };
    const dt = frame === 500 ? 0 : frame % 101 === 0 ? 0.05 : t.DT;
    const dark = Math.abs(((frame % 1800) / 900) - 1);
    steam.update(dt, taxi, dark);
    if (frame % 15 === 0) sample(frame);
  }
}
