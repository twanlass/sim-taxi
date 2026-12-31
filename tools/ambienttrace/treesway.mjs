// game/treesway.js: the CPU side of the shake (the clock and the four slots the vertex shader is
// handed), through kicks that wrap the slots, a zero heading, a strength past STRENGTH_MAX and a
// long idle. The uniforms are read the way three reads them: off the objects the module assigns in
// `onBeforeCompile`, called here on a stand-in mesh (node has no GPU, so this is the WebGL branch;
// the two branches share the same uniform objects and differ only in how the shader is spelled).
import { createTreeSway, STRENGTH_MAX, TREE_SWAY } from '../../src/game/treesway.js';

export default function run(t) {
  const material = {};
  const sway = createTreeSway([{ geometry: { attributes: { aEntry: true } }, material }]);
  const shader = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>' };
  material.onBeforeCompile(shader);
  const u = shader.uniforms;
  for (let frame = 0; frame <= 1800; frame++) {
    const x = (frame % 37) * 1.25 - 20;
    const z = (frame % 23) * 2.5 - 30;
    if (frame === 10) sway.kick(x, z, 3, -4, 0.35 + 9 / 16);
    if (frame === 40) sway.kick(x, z, 0, 0);
    if (frame === 70) sway.kick(x, z, -18.7, 0.01, 0.35 + 18.7 / 16);
    if (frame > 200 && frame < 420 && frame % 20 === 0) sway.kick(x, z, Math.cos(frame * 0.3) * 7, -Math.sin(frame * 0.3) * 7, 0.35 + (frame % 17) / 16);
    if (frame === 900) sway.kick(x, z, 1, 1, 5);
    if (frame === 1000) sway.shake(x, z, 9, -3, 1.25, 7.4);
    if (frame === 1100) sway.shake(x, z, -4, 6, 0.6, 3.1);
    if (frame === 1200) sway.shake(x, z, 1, 0, 0.35, 0.2);
    sway.update(t.DT);
    if (frame % 5 === 0) {
      t.emit(frame, {
        STRENGTH_MAX, TREE_SWAY, live: sway.live(), time: u.uTreeSwayTime.value,
        sway: u.uTreeSway.value.map((w) => [w.x, w.y, w.z, w.w]),
        dir: u.uTreeSwayDir.value.map((d) => [d.x, d.y]),
      });
    }
  }
}
