import { alsoWarm } from '../util/warmvariants.js';
import * as THREE from 'three';
import { abs, float, length, min, smoothstep, uv, vec2 } from 'three/tsl';
import { gpuMaterials } from '../util/gpu.js';
import { unlitTwin } from '../util/gpunodes.js';
import { color } from '../palette.js';
import { BILLBOARD, VIEW_DIR } from './camera.js';

// A glint off the taxi's front-right fender as it leaves the garage: three four-point stars, one
// after another, starting on the corner by the headlight and catching two more spots along the car
// as it rolls into the light (`STARS`). It plays on the way out of the
// run's opening and on the way out of every repair, which is the point of it — the car rolling out
// of the door looking new.
//
// **A star on a quad, not a highlight in the paint.** The paint version is the obvious one and it
// does not read: that corner is about 5×5 pixels at play zoom, and even at the door's zoom (15
// against 52) a specular hotspot on it is a slightly paler patch of yellow. A glint is a shape the
// eye knows — two thin crossed streaks and a hot core — and it has to stand off the surface to be
// one. It is still drawn by a shader rather than a texture: the streaks are two falloffs in the
// fragment, so there is nothing to load and the edges stay crisp at any zoom.
//
// **It fires as the nose clears the curtain**, not at the kerb. That is the last moment the camera is
// still on the door (`DOOR_ZOOM`); by the kerb drop it has started pulling out to play zoom and the
// car is shrinking under it. The camera looks down the (+X, +Z) diagonal and the taxi leaves heading
// +X, so the front-right corner is the corner nearest the lens — the one place on the car that is
// always in view on the way out.
//
// `?glint=classic` builds none of it.

// The three stars: where each sits on the car, in the taxi group's own frame (+X the nose, +Z its
// right; the group's TAXI_SCALE is applied on top by `localToWorld`), when it starts after `fire`, and
// its size as a share of SIZE. The first is the one Tyler asked for — the top of the nose at its outer
// corner, the body's shoulder line just above the headlight. The other two are smaller and later, on
// faces the camera always sees on the way out (it looks down the +X/+Z diagonal and the car leaves
// heading +X): the bonnet's leading edge toward the middle, then back along the right-hand shoulder
// by the windscreen. Each one further from the first and smaller, so the eye follows a light running
// over the paint rather than three equal flashes; staggered by a third of a life so two are never at
// full size together, which is what kept three from reading as busy.
const STARS = [
  { at: new THREE.Vector3(1.62, 1.12, 0.78), delay: 0, size: 1 },
  { at: new THREE.Vector3(1.35, 1.18, 0.05), delay: 0.24, size: 0.62 },
  { at: new THREE.Vector3(0.45, 1.2, 0.82), delay: 0.46, size: 0.8 },
];
// Pulled toward the camera so the quad clears the body it is sitting on. Under an orthographic
// projection this moves nothing on screen; it only stops the bonnet's depth eating half the star.
const STANDOFF = 1.5;

// The whole life, in seconds, and where in it the star is at full size. Quick up, slower down:
// a glint is a flash that catches the eye and then lingers for a beat, not a pulse. 0.55 was over
// before the eye found it.
const LIFE = 0.7;
const PEAK = 0.14;
// Radius of the star's long arms at the peak, in world units. At 1.1 the first headless take on a
// 390pt phone drew a star about 10pt across — a speck by the wheel arch. The arms fade over their
// last half, so the visible star is about half the quad: this puts it at ~25pt, against a car
// ~60pt wide in the doorway.
const SIZE = 1.7;
// A small turn across the life, so the arms sweep rather than sit — about 25°.
const SPIN = 0.45;
// Tilt at rest, so the cross is not a plus sign squared to the screen. Stepped per star so the three
// do not stamp out the same cross.
const TILT = 0.3;
const TILT_STEP = 0.35;

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv * 2.0 - 1.0;
    vec4 at = vec4(position, 1.0);
    #ifdef USE_INSTANCING
      at = instanceMatrix * at;
    #endif
    gl_Position = projectionMatrix * modelViewMatrix * at;
  }
`;

// Two streaks along the quad's axes, each a thin falloff across and a long one along, plus a short
// diagonal pair at half length and a hot core. Additive, so "colour times strength" is the light.
const FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uStrength;
  uniform vec3 uCore;
  varying vec2 vUv;
  float streak(vec2 p, float len, float width) {
    float along = 1.0 - smoothstep(0.0, len, abs(p.x));
    float across = 1.0 - smoothstep(0.0, width * (1.0 - abs(p.x) / len), abs(p.y));
    return along * along * across;
  }
  void main() {
    vec2 p = vUv;
    vec2 d = mat2(0.7071, 0.7071, -0.7071, 0.7071) * p;
    float a = streak(p, 1.0, 0.07) + streak(p.yx, 1.0, 0.07)
      + 0.55 * (streak(d, 0.45, 0.05) + streak(d.yx, 0.45, 0.05));
    float r = length(p);
    a += 0.9 * (1.0 - smoothstep(0.0, uCore.x, r));
    a += uCore.z * (1.0 - smoothstep(0.0, uCore.y, r));
    gl_FragColor = vec4(uColor * min(a, 1.4) * uStrength, 1.0);
  }
`;

// FRAG as nodes, for WebGPURenderer (util/gpunodes.js).
function glintNodes(u) {
  const streak = (p, len, width) => {
    const along = float(1).sub(smoothstep(0.0, len, abs(p.x)));
    const across = float(1).sub(smoothstep(0.0, float(1).sub(abs(p.x).div(len)).mul(width).max(1e-5), abs(p.y)));
    return along.mul(along).mul(across);
  };
  const p = uv().mul(2).sub(1).toVar();
  const d = vec2(p.x.sub(p.y), p.x.add(p.y)).mul(0.7071).toVar();
  const r = length(p);
  const a = streak(p, 1.0, 0.07).add(streak(p.yx, 1.0, 0.07))
    .add(streak(d, 0.45, 0.05).add(streak(d.yx, 0.45, 0.05)).mul(0.55))
    .add(float(1).sub(smoothstep(0.0, u.uCore.x, r)).mul(0.9))
    .add(float(1).sub(smoothstep(0.0, u.uCore.y, r)).mul(u.uCore.z));
  return { color: u.uColor.mul(min(a, 1.4)).mul(u.uStrength) };
}

/** The glint's hot middle: core radius, halo radius and halo weight, as shares of the quad. */
export const GLINT_CORE = Object.freeze([0.16, 0.42, 0.25]);

/**
 * One star's material: additive, `uStrength` 0..1 on its uniforms, drawn on a 2×2 quad. Shared with
 * the paparazzi's camera flashes (game/paparazzi.js), which are the same four-point star in white
 * with a much fatter middle (`core`, as GLINT_CORE). Same source whatever the colour and the core,
 * so three compiles every one of them to one program.
 */
export function createStarMaterial(colourKey = 'glint', core = GLINT_CORE) {
  const glsl = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: color(colourKey) },
      uStrength: { value: 0 },
      uCore: { value: new THREE.Vector3(...core) },
    },
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  return gpuMaterials() ? unlitTwin(glsl, glintNodes, { display: true }) : glsl;
}

/** The taxi's own gold star at a fixed strength, for the mirror ball's sparkles (game/sparkles.js). */
export function starMaterial(strength = 0) {
  const material = createStarMaterial('glint');
  material.uniforms.uStrength.value = strength;
  return material;
}

/**
 * @param scene     the scene the stars are drawn in
 * @param taxiGroup the player's car mesh, which the stars ride
 */
export function createGlint({ scene, taxiGroup }) {
  const geometry = new THREE.PlaneGeometry(2, 2);
  // One material each, for the strength.
  const stars = STARS.map((star, n) => {
    const material = createStarMaterial('glint');
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `taxi-glint-${n}`;
    mesh.frustumCulled = false;
    // With the sparks and the repair glow: light, drawn over what it lands on.
    mesh.renderOrder = 6;
    // Hidden by material rather than by `visible`, the way bloom.js asks of anything that switches —
    // and there is no light under it, so nothing else in the scene notices either way.
    material.visible = false;
    // Which also hides it from the warm-up, so the first star of a run built its pipeline as it
    // fired. All three, not one for the lot: they share a pipeline, but three builds each
    // material's nodes for itself and that is a frame's worth of JavaScript on a phone.
    alsoWarm(() => { material.visible = true; }, () => { material.visible = false; });
    scene.add(mesh);
    return { ...star, tilt: TILT + TILT_STEP * n, mesh, material };
  });
  const END = Math.max(...STARS.map((star) => star.delay)) + LIFE;

  const at = new THREE.Vector3();
  const spin = new THREE.Quaternion();
  const axis = new THREE.Vector3(0, 0, 1);
  let t = Infinity;
  let towards = VIEW_DIR;
  let facing = BILLBOARD;

  /** Play the run of three once, from the start. `view` is a camera of its own, for the garage's room. */
  function fire(view = null) {
    t = 0;
    towards = view?.dir ?? VIEW_DIR;
    facing = view?.quaternion ?? BILLBOARD;
  }

  function update(dt) {
    if (t >= END) {
      for (const star of stars) star.material.visible = false;
      return;
    }
    t += dt;
    taxiGroup.updateWorldMatrix(true, false);
    for (const star of stars) {
      const local = t - star.delay;
      // Up on an ease-out to PEAK, then down on a slower ease-in to nothing.
      const level = local <= 0 || local >= LIFE ? 0
        : local < PEAK ? 1 - (1 - local / PEAK) ** 2
          : (1 - (local - PEAK) / (LIFE - PEAK)) ** 1.6;
      star.material.visible = level > 0;
      if (!(level > 0)) continue;
      at.copy(star.at);
      taxiGroup.localToWorld(at);
      star.mesh.position.copy(at).addScaledVector(towards, STANDOFF);
      star.mesh.quaternion.copy(facing)
        .multiply(spin.setFromAxisAngle(axis, star.tilt + SPIN * (local / LIFE)));
      star.mesh.scale.setScalar(SIZE * star.size * (0.35 + 0.65 * level));
      star.material.uniforms.uStrength.value = level;
    }
  }

  return {
    fire,
    update,
    /** True while any star is up — for the headless check. */
    active: () => t < END,
    meshes: stars.map((star) => star.mesh),
  };
}
