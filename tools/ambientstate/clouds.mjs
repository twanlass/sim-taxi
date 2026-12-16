// game/clouds.js: what the pool draws from its rng and reads off each cloud's built geometry
// (createCloudGeometry takes an unknown number of draws, and `screenBox` measures the mesh), plus
// the keep-out polygon the band is built around. Built at the trace's run seed (`makeRng(run + 277)`,
// main.js L839) — the Swift side takes these as given and ports the placement.
import * as THREE from 'three';
import { createClouds, KEEP_OUT, CITY_TOP } from '../../src/game/clouds.js';
import { PALETTE } from '../../src/palette.js';

// `--run N` on tools/ambientstate.mjs: the run seed the kit's cloud meshes were built at (the trace's by default).
const at = process.argv.indexOf('--run');
export const RUN = at !== -1 ? Number(process.argv[at + 1]) : 4242;

export default function bake(ctx) {
  const clouds = createClouds(new THREE.Scene(), ctx.makeRng(RUN + 277));
  return {
    run: RUN,
    drift: clouds.state.drift,
    keepOut: KEEP_OUT.map((p) => [p.sx, p.sy]),
    cityTop: CITY_TOP,
    skyTop: ctx.linear(PALETTE.skyTop),
    skyBottom: ctx.linear(PALETTE.skyBottom),
    clouds: clouds.clouds.map((c) => ({
      yaw: c.mesh.rotation.y, reach: c.reach, drop: c.drop, rise: c.rise,
      side: c.side, depth: c.depth, speed: c.speed, altitude: c.altitude, sx: c.sx,
    })),
  };
}
