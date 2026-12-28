/**
 * Snow on the city for the WebGPU renderer: `SNOW_GLSL` in util/geo.js as nodes, run at the prop
 * node material's diffuse-colour seam (util/gpumaterial.js). What each term is for is written
 * there; this is the same arithmetic, line for line.
 */
import {
  If, abs, cross, dFdx, dFdy, dot, float, floor, fract, fwidth, length, mix, normalize, positionWorld, smoothstep, uniform, vec2,
  vec3,
} from 'three/tsl';
import { liveTexture } from './gpunodes.js';

const hash = (p0) => {
  const p = fract(p0.mul(vec2(123.34, 456.21))).toVar();
  p.addAssign(dot(p, p.add(45.32)));
  return fract(p.x.mul(p.y));
};
export const noise = (p) => {
  const i = floor(p).toVar();
  const f0 = fract(p).toVar();
  const f = f0.mul(f0).mul(float(3).sub(f0.mul(2))).toVar();
  return mix(mix(hash(i), hash(i.add(vec2(1, 0))), f.x),
    mix(hash(i.add(vec2(0, 1))), hash(i.add(vec2(1, 1))), f.x), f.y);
};

/**
 * `U` is SNOW_UNIFORMS. Answers `cover(base)`, the diffuse colour with the snow on it, and over that the paint
 * exhaust's trail (`trail`, util/gputrail.js).
 */
export function createSnowNodes(U, trail) {
  const snow = uniform(U.uSnow.value);
  const color = uniform(U.uSnowColor.value);
  const front = uniform(U.uSnowFront.value);
  const tracks = liveTexture(U, 'tSnowTracks');

  return function cover(base, deck = false) {
    const w = positionWorld;
    // The derivatives outside the branch: WGSL wants them in uniform control flow.
    const up = abs(normalize(cross(dFdx(w), dFdy(w))).y).toVar();
    const unit = length(fwidth(w.xz)).toVar();
    const out = vec3(base).toVar();
    // Dry: skipped on a uniform, as the GLSL returns early (`snowCompiledIn` in util/geo.js).
    If(snow.x.greaterThan(0), () => {
      const face = smoothstep(0.5, 0.85, up);
      const depth = front.w.min(snow.x.sub(front.z.mul(length(w.xz.sub(front.xy)))));
      const n = noise(w.xz.mul(0.21)).mul(0.65).add(noise(w.xz.mul(1.3).add(7.0)).mul(0.35)).toVar();
      const amt = face.mul(smoothstep(0.0, 0.12, depth.mul(1.15).sub(n.mul(0.9))));
      const low = deck ? float(1) : float(1).sub(smoothstep(0.3, 0.6, w.y));
      const track = snow.y.mul(low).mul(tracks.sample(w.xz.div(snow.z).add(0.5)).r);
      const road = deck ? float(1) : float(1).sub(smoothstep(0.08, 0.2, w.y));
      const white = color.mul(n.mul(0.07).add(0.93)).mul(float(1).sub(road.mul(n.mul(0.12).add(0.08))));
      const baseLum = dot(base, vec3(0.299, 0.587, 0.114));
      const wet = base.mul(float(0.085).div(baseLum.max(0.001)).min(1.0));
      const slush = mix(wet.mul(0.6), color.mul(0.45), 0.3);
      out.assign(mix(base, mix(white, slush, smoothstep(0.05, 0.65, track)), amt));
    });
    trail(out, w, up, unit, deck);
    return out;
  };
}
