/**
 * The paint exhaust's trail for the WebGPU renderer: `TRAIL_GLSL` in util/geo.js as nodes, line for line. What
 * each term is for is written there. Run by the snow's cover (util/gpusnow.js), over the snow.
 */
import { If, clamp, float, mix, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import { liveTexture } from './gpunodes.js';
import { noise } from './gpusnow.js';

/** `U` is TRAIL_UNIFORMS. Answers `paint(out, w, up, unit, deck)`, which paints over the color var `out`. */
export function createTrailNodes(U) {
  const trail = uniform(U.uTrail.value);
  const ink = uniform(U.uTrailInk.value);
  const old = uniform(U.uTrailOld.value);
  const map = liveTexture(U, 'tTrail');
  // An explicit level: these reads are inside branches that differ between pixels, where WGSL allows no other.
  const read = (at) => map.sample(at).level(0).rg;

  const coat = (base, color, v, toward, cut, px, shine) => {
    const a = smoothstep(cut.sub(px), cut.add(px), v);
    const slope = v.sub(toward);
    const wet = color.mul(float(1).sub(smoothstep(0.02, 0.2, slope.negate()).mul(0.42)));
    const line = smoothstep(cut.add(0.07), cut.add(0.12), v).mul(float(1).sub(smoothstep(cut.add(0.17), cut.add(0.24), v)));
    return mix(base, mix(wet, vec3(1), line.mul(smoothstep(0.1, 0.2, slope)).mul(0.55).add(shine.mul(0.3))), a.mul(0.97));
  };

  return function paint(out, w, up, unit, deck) {
    If(trail.x.greaterThan(0), () => {
      If(up.greaterThanEqual(0.6).and(w.y.lessThanEqual(deck ? 100 : 0.75)).and(w.y.greaterThanEqual(-0.3)), () => {
        const at = w.xz.div(trail.z).add(0.5).toVar();
        const now = read(at).toVar();
        If(now.r.add(now.g).greaterThan(0), () => {
          const lit = read(at.add(vec2(-0.05, -0.27).div(trail.z))).toVar();
          const px = clamp(unit.mul(0.8), 0.01, 0.2).toVar();
          const n = noise(w.xz.mul(0.9)).toVar();
          If(trail.y.greaterThan(0), () => {
            const cut = float(1).sub(trail.y).mul(n.mul(0.7).add(0.3)).mul(1.4).add(0.5);
            out.assign(coat(out, old.mul(0.8), now.g, lit.g, cut, px, float(0)));
          });
          const shine = smoothstep(0.74, 0.78, n).mul(smoothstep(0.85, 0.95, now.r));
          out.assign(coat(out, ink, now.r, lit.r, float(0.5), px, shine));
        });
      });
    });
  };
}
