import * as THREE from 'three';
import { PALETTE } from '../palette.js';
import { SNOW_UNIFORMS } from '../util/geo.js';
import { MAX_SPAN, SANDBAR } from '../city/grid.js';
import { EDGE_REACH } from './freedrive.js';
import { gpuMaterials } from '../util/gpu.js';
import { flakeTwin } from './gpusnowfall.js';
import { PHONE_PX_PER_UNIT } from './camera.js';

/**
 * A snowstorm — the holiday weather (`getSnow` in util/shot.js). It stands in for the squall for
 * the whole of a run: the sky goes to a flat pale overcast, snow falls, the city whitens, and every
 * car carves tracks through it that the snow slowly fills back in.
 *
 * Three parts, and none of them is geometry on the city:
 *
 * 1. **The cover** (`SNOW_UNIFORMS`, util/geo.js). One mix on the diffuse colour of every lit
 *    `propMaterial()`, by how far a face points up: roofs, pavements, lawns, crowns and streets all
 *    go white off the same few lines. `state.level` is how deep it is: patchy noise at half, solid
 *    past one. It builds while it is snowing (`BUILD`) from the dusting the run opens on (`START`).
 * 2. **The tracks** (`stamp`, `tracks`). A `TRACK_RES`² byte map over `TRACK_EXTENT` units of
 *    ground, painted **on the CPU** where every car's four tyres have rolled, and uploaded a few
 *    times a second (`UPLOAD`). The ground reads it at street level and turns the snow back into
 *    dark slush there. A CPU map rather than a GPU render target because it is one code path for
 *    both renderers, costs no render pass (the phone's budget is draw calls), and can be asked on
 *    the CPU what it holds — which is what tools/snow.mjs does. Snowfall fills a track back in
 *    over `REFILL` seconds, so the lanes the traffic keeps using stay carved and a street nobody
 *    drove down goes white again.
 * 3. **The fall** (`flakes`). Soft round flakes, instanced quads animated wholly in the vertex
 *    shader in a box that wraps round the middle of the frame (the rain's arrangement), drifting
 *    on the wind and swaying as they go; `state.fall` thins them to a flurry between gusts.
 *
 * Plus `GRIP`, which main.js hands the traffic model the way the rain does: every car brakes a
 * little softer on snow, and plans its stops against the softer brake, so nobody runs a red.
 */

/**
 * What braking is worth on full snow cover, as a fraction of dry — a little less than the wet's 0.6.
 * The rest of the slippery is the taxi's own: its tail steps out through corners (`setSlip` in
 * sim/traffic.js), which main.js drives off the same cover.
 */
export const GRIP = 0.55;

/** The cover the run opens on (it snowed overnight), and the seconds of snowfall to add one more. */
const START = 0.6;
const BUILD = 150;
const LEVEL_MAX = 1.1;

/**
 * The track map: resolution and extent. It covers everywhere a wheel can get to, which is
 * `EDGE_REACH` past the ring road plus the wheels' own 1.3 off the car's middle: the open snow on
 * the apron, out into the fog. It was `MAX_SPAN + 10` until 2026-12-27, half a unit past the ring
 * road's kerb on the two long sides, and a taxi that slid out over the apron there painted the
 * map's last row, which the clamped texture then drew as straight streaks all the way to the fog.
 * 640 over 187 units is 0.29 a texel (what 512 was over 148), so a 0.5-wide tread is nearly two
 * texels and the pair of tracks under one car (1.4 apart) stays two tracks at play zoom, where a
 * unit is ~7.7 px. The sandbar river's map is 14 units taller, so it takes 704 to stay at 0.29.
 */
export const TRACK_RES = SANDBAR ? 704 : 640;
export const TRACK_EXTENT = MAX_SPAN + 2 * (EDGE_REACH + 3);
const TEXEL = TRACK_EXTENT / TRACK_RES;
const TREAD = 0.5;
/** Seconds of steady snowfall to fill a fresh track back in, and how often the map is uploaded. */
export const REFILL = 60;
const UPLOAD = 1 / 12;
/** A wheel that moved further than this in a frame was teleported (a respawn), not driven. */
const JUMP = 4;
/** Where the wheels sit on a car, as fractions of its length and its half-width (CAR_W 1.7). */
const AXLE = 0.31;
const HALF_TRACK = 0.7;

/** The flakes: how many, the box they wrap in, how fast they fall and drift. */
const FLAKES = 9000;
const BOX = new THREE.Vector3(140, 45, 140);
const FALL = 3.4;
const WIND = new THREE.Vector2(2.6, 1.3);
const FLAKE_SIZE = 0.24;
const FLAKE_OPACITY = 0.9;
/**
 * The clearing round the taxi (Tyler, 2026-12-03: "a snow safe region around the taxi to make seeing
 * easier"): the flakes fade to `CLEAR_KEEP` of their alpha inside `CLEAR_IN` and are back to full by
 * `CLEAR_OUT`, both as shares of the frame's shorter half-side, so it is the same patch of screen at
 * any zoom and in either orientation. Measured in view space, where the flake is drawn, rather than
 * on the ground: a flake 30 units up lands on screen a long way from the street below it, and it is
 * the screen that the player is reading. Untuned past the first look.
 */
export const CLEAR_IN = 0.3;
export const CLEAR_OUT = 0.8;
export const CLEAR_KEEP = 0.15;
/*
 * And the flakes are sized to the screen (Tyler, 2026-12-03: "size to screen too"): the px a flake
 * measures on a portrait phone at play zoom (`FLAKE_SIZE` at `PHONE_PX_PER_UNIT`), whatever the
 * zoom. In world units they grew with every zoom in: Joystick mode plays ~1.45x closer (11.7 pt a
 * unit in Tyler's still against 8.1), and that read as blobs over the taxi as much as their number
 * did. Sizing to a share of the frame's height instead was tried first and lost the snow: a phone
 * held landscape is less than half as tall, and the flakes went to specks. Held off with the
 * clearing, under the same `?snowclear=classic`.
 */

/** How dark the city reads to its lights: most windows and every headlight on, the sky still day. */
export const SNOW_DARK = 0.42;
/**
 * The route band over snow: painted rather than added (white plus anything is white), at more than
 * the dry road's ROUTE_OPACITY 0.38 so the clock's colour survives the pale ground.
 */
export const SNOW_ROUTE_OPACITY = 0.62;
/** The haze under falling snow (HAZE_TOP is the clear afternoon's). */
export const SNOW_HAZE = 0.3;

const tmp = new THREE.Color();

/**
 * `held`: the cover is somebody else's to set (`state.level`), as the weather turning over an Arcade
 * run does (game/weather.js); it opens on bare ground and the fall at nothing (`state.fallScale`)
 * rather than on the Snow Day's overnight dusting.
 */
export function createSnow({ pin = null, held = false, clear = true } = {}) {
  const state = {
    t: 0,
    level: held ? 0 : pin ?? START,
    fall: 1,
    /** The share of the fall that is coming down at all: 1 on a Snow Day, eased in by the weather. */
    fallScale: held ? 0 : 1,
    pinned: pin !== null,
    held,
    stamps: 0,
  };

  // --- the track map ----------------------------------------------------------------------------

  const data = new Uint8Array(TRACK_RES * TRACK_RES);
  const texture = new THREE.DataTexture(data, TRACK_RES, TRACK_RES, THREE.RedFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  SNOW_UNIFORMS.tSnowTracks.value = texture;
  SNOW_UNIFORMS.uSnow.value.set(state.level, 1, TRACK_EXTENT, 0);
  let dirty = false;
  let sinceUpload = 0;
  let refillDebt = 0;

  /** The texel a world point falls in, as fractional texel coordinates. */
  const toTexel = (w) => (w / TRACK_EXTENT + 0.5) * TRACK_RES - 0.5;

  /**
   * A tread from (ax, az) to (bx, bz): every texel within `TREAD / 2` of the segment goes to full,
   * with a one-texel soft edge so the linear filter has something to blend. Max, never add: a
   * track driven twice is no deeper than one driven once. Never the map's outermost texels: the
   * texture clamps, so anything in them is drawn from there to the horizon.
   */
  function tread(ax, az, bx, bz, width = TREAD) {
    const r = width / 2 / TEXEL;
    const x0 = toTexel(ax), z0 = toTexel(az), x1 = toTexel(bx), z1 = toTexel(bz);
    const lo = (a, b) => Math.max(1, Math.floor(Math.min(a, b) - r - 1));
    const hi = (a, b) => Math.min(TRACK_RES - 2, Math.ceil(Math.max(a, b) + r + 1));
    const dx = x1 - x0, dz = z1 - z0;
    const len2 = dx * dx + dz * dz;
    for (let j = lo(z0, z1); j <= hi(z0, z1); j++) {
      for (let i = lo(x0, x1); i <= hi(x0, x1); i++) {
        const u = len2 > 0 ? Math.min(1, Math.max(0, ((i - x0) * dx + (j - z0) * dz) / len2)) : 0;
        const d = Math.hypot(i - (x0 + u * dx), j - (z0 + u * dz));
        const v = Math.min(1, Math.max(0, r + 0.5 - d));
        if (v <= 0) continue;
        const k = j * TRACK_RES + i;
        const byte = Math.round(255 * v);
        if (byte > data[k]) { data[k] = byte; dirty = true; }
      }
    }
  }

  // Each car's wheels where they were last frame, to draw the tread between.
  const last = new WeakMap();
  const wheels = new Float32Array(8);

  /**
   * Press every car's tyres into the snow. `cars` is anything with `x`, `z`, `yaw`, `isTruck`; a
   * car `crashed`, `parked` or `airborne(car)` leaves nothing, and neither does one that jumped.
   */
  function stamp(cars, { airborne = () => 0, lift = () => 0 } = {}) {
    for (const car of cars) {
      if (!car || car.crashed || car.parked || airborne(car) > 0.1 || lift(car) > 0.3) {
        if (car) last.delete(car);
        continue;
      }
      const half = (car.isTruck ? 5.6 : 3.4) * AXLE;
      const fx = Math.cos(car.yaw), fz = -Math.sin(car.yaw);
      const rx = Math.sin(car.yaw), rz = Math.cos(car.yaw);
      let n = 0;
      for (const along of [half, -half]) {
        for (const side of [HALF_TRACK, -HALF_TRACK]) {
          wheels[n++] = car.x + fx * along + rx * side;
          wheels[n++] = car.z + fz * along + rz * side;
        }
      }
      const prev = last.get(car);
      if (prev && Math.hypot(prev[0] - wheels[0], prev[1] - wheels[1]) < JUMP) {
        for (let w = 0; w < 8; w += 2) tread(prev[w], prev[w + 1], wheels[w], wheels[w + 1]);
        state.stamps++;
      }
      if (prev) prev.set(wheels);
      else last.set(car, Float32Array.from(wheels));
    }
  }

  /** How carved the snow is at a world point, 0 untouched to 1 a fresh track. For tools. */
  function trackAt(x, z) {
    const i = Math.round(toTexel(x)), j = Math.round(toTexel(z));
    if (i < 0 || j < 0 || i >= TRACK_RES || j >= TRACK_RES) return 0;
    return data[j * TRACK_RES + i] / 255;
  }

  /** Snowfall filling the tracks back in: a linear fill over `REFILL` seconds at full fall. */
  function refill(dt) {
    refillDebt += (255 * dt * state.fall) / REFILL;
    if (refillDebt < 1) return;
    const step = Math.floor(refillDebt);
    refillDebt -= step;
    let changed = false;
    for (let k = 0; k < data.length; k++) {
      const v = data[k];
      if (v) { data[k] = v > step ? v - step : 0; changed = true; }
    }
    if (changed) dirty = true;
  }

  // --- the flakes -------------------------------------------------------------------------------

  const centre = new THREE.Vector3();
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('corner', new THREE.Float32BufferAttribute([-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1], 2));
  geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(18), 3));
  const seeds = new Float32Array(FLAKES * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  geo.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.instanceCount = FLAKES;
  const uniforms = {
    uTime: { value: 0 },
    uCentre: { value: centre },
    uBox: { value: BOX.clone() },
    uFall: { value: FALL },
    uWind: { value: WIND.clone() },
    uSize: { value: FLAKE_SIZE },
    uDensity: { value: 1 },
    uOpacity: { value: FLAKE_OPACITY },
    uColor: { value: new THREE.Color(PALETTE.snowFlake) },
    // The clearing: the taxi's view-space x, y, then the two radii in view units (z 0: none).
    uClear: { value: new THREE.Vector4(0, 0, 0, 1) },
    // The cover's own, shared: a snow spreading from a point (game/weather.js) falls only around and
    // behind its edge.
    uSnow: SNOW_UNIFORMS.uSnow,
    uSnowFront: SNOW_UNIFORMS.uSnowFront,
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uCentre;
      uniform vec3 uBox;
      uniform float uFall;
      uniform vec2 uWind;
      uniform float uSize;
      uniform float uDensity;
      uniform vec4 uSnow;
      uniform vec4 uSnowFront;
      uniform vec4 uClear;
      attribute vec2 corner;
      attribute vec4 seed;
      varying vec2 vCorner;
      varying float vAlpha;
      void main() {
        float speed = 0.7 + 0.6 * seed.w;
        vec3 raw = seed.xyz * uBox + vec3(uWind.x, -uFall, uWind.y) * speed * uTime;
        // Each flake sways on its own slow cycle, so the fall reads as snow and not as rain slowed.
        raw.x += sin(uTime * (0.9 + seed.w) + seed.x * 40.0) * 0.8;
        raw.z += cos(uTime * (0.7 + seed.z) + seed.y * 40.0) * 0.8;
        vec2 xz = uCentre.xz + mod(raw.xz - uCentre.xz + 0.5 * uBox.xz, uBox.xz) - 0.5 * uBox.xz;
        vec3 p = vec3(xz.x, mod(raw.y, uBox.y), xz.y);
        vec4 v = viewMatrix * vec4(p, 1.0);
        // Thinned round the taxi on screen (CLEAR_IN in game/snow.js); uClear.z 0 is no clearing.
        float clear = uClear.z > 0.0
          ? mix(${CLEAR_KEEP.toFixed(3)}, 1.0, smoothstep(uClear.z, uClear.w, length(v.xy - uClear.xy))) : 1.0;
        v.xy += corner * uSize * (0.55 + 0.9 * fract(seed.w * 13.7));
        gl_Position = projectionMatrix * v;
        vCorner = corner;
        // Thinned to the moment's share between gusts; faded into the ground rather than cut off.
        vAlpha = (0.6 + 0.4 * seed.z) * smoothstep(0.0, 2.5, p.y) * clear;
        // Only around and behind a spreading snow's edge, a little ahead of where it lies (0.12 of
        // depth is ~80 units at the weather's rate), so it is seen falling before it settles.
        float near = uSnowFront.z > 0.0
          ? smoothstep(-0.12, 0.04, uSnow.x - uSnowFront.z * length(p.xz - uSnowFront.xy)) : 1.0;
        if (fract(seed.w * 91.7 + seed.x * 37.3) > uDensity * near) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vCorner;
      varying float vAlpha;
      void main() {
        float a = (1.0 - smoothstep(0.3, 1.0, length(vCorner))) * vAlpha * uOpacity;
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });
  const flakes = new THREE.Mesh(geo, gpuMaterials() ? flakeTwin(material) : material);
  flakes.frustumCulled = false;
  flakes.renderOrder = 2;
  flakes.name = 'snow-flakes';

  // --- the grade --------------------------------------------------------------------------------

  const top = new THREE.Color(PALETTE.snowSkyTop);
  const bottom = new THREE.Color(PALETTE.snowSkyBottom);
  const sun = new THREE.Color(PALETTE.snowSun);
  const hemiSky = new THREE.Color(PALETTE.snowHemiSky);
  const hemiGround = new THREE.Color(PALETTE.snowHemiGround);

  /**
   * A flat, pale overcast over any hour, scaled by the day's own brightness so a snowy night is
   * still night. Lighter than the rain's lid: snow light is soft and bright, the shadows go faint
   * rather than the whole frame going dark, and the ground throws light back up.
   */
  // `mix`: how far the storm has come in, for the weather turning to it mid-run (game/weather.js).
  function grade(look, mix = 1) {
    if (mix <= 0) return;
    const bright = Math.min(1, look.fill / 1.2);
    const sky = (0.3 + 0.7 * bright) * 0.85;
    look.top.lerp(tmp.copy(top).multiplyScalar(sky), 0.7 * mix);
    look.bottom.lerp(tmp.copy(bottom).multiplyScalar(sky), 0.7 * mix);
    look.sun.lerp(sun, 0.5 * mix);
    look.hemiSky.lerp(tmp.copy(hemiSky).multiplyScalar(sky), 0.65 * mix);
    look.hemiGround.lerp(tmp.copy(hemiGround).multiplyScalar(sky), 0.7 * mix);
    // Dimmed past the first cut (0.55 and 1.15, Tyler: "dim the light a lil"): a snowstorm afternoon
    // is a low, grey one, and the holiday lights want a frame they can glow against.
    look.power *= 1 - 0.58 * mix;
    look.fill *= 1 - 0.05 * mix;
  }

  // --- the loop ---------------------------------------------------------------------------------

  const camDir = new THREE.Vector3();

  /** Gusts: the fall swells and thins on two slow, unrelated cycles, never quite stopping. */
  const gust = (t) => THREE.MathUtils.clamp(0.62 + 0.38 * Math.sin(t * 0.09) * Math.sin(t * 0.037 + 1.3), 0.3, 1);

  const clearView = new THREE.Vector3();

  /**
   * `taxi`: where the clearing is, {x, z} on the ground (null for none). `viewH`: the canvas's CSS
   * height, for sizing the flakes to the screen (0: world units, as the tests run).
   */
  function update(dt, camera = null, light = 1, taxi = null, viewH = 0) {
    state.t += dt;
    state.fall = (state.pinned ? 1 : gust(state.t)) * state.fallScale;
    // Left visible with nothing falling (every flake is thrown out of the clip volume at density 0):
    // hidden, its program would link on the frame the snow starts rather than behind the load bar.
    if (!state.pinned && !state.held) state.level = Math.min(LEVEL_MAX, state.level + (dt * state.fall) / BUILD);
    SNOW_UNIFORMS.uSnow.value.x = state.level;
    refill(dt);
    sinceUpload += dt;
    if (dirty && sinceUpload >= UPLOAD) {
      texture.needsUpdate = true;
      dirty = false;
      sinceUpload = 0;
    }
    uniforms.uTime.value = state.t;
    uniforms.uDensity.value = state.fall;
    // Display values (no colour-space chunk, like the rain): dimmed with the light so a flake at
    // dusk is not a white dot on a dark street.
    uniforms.uColor.value.set(PALETTE.snowFlake).convertLinearToSRGB().multiplyScalar(light);
    if (camera) {
      camera.updateMatrixWorld();
      camera.getWorldDirection(camDir);
      if (Math.abs(camDir.y) > 1e-4) centre.copy(camera.position).addScaledVector(camDir, -camera.position.y / camDir.y);
    }
    const c = uniforms.uClear.value;
    if (clear && taxi && camera?.isOrthographicCamera) {
      // At roof height: the car the player is looking at, not the road under it.
      clearView.set(taxi.x, 1, taxi.z).applyMatrix4(camera.matrixWorldInverse);
      const half = Math.min(camera.right - camera.left, camera.top - camera.bottom) / (2 * camera.zoom);
      c.set(clearView.x, clearView.y, CLEAR_IN * half, CLEAR_OUT * half);
    } else c.z = 0;
    // View units per CSS px, times the px a flake is on the reference phone.
    uniforms.uSize.value = clear && viewH > 0 && camera?.isOrthographicCamera
      ? FLAKE_SIZE * PHONE_PX_PER_UNIT * ((camera.top - camera.bottom) / camera.zoom / viewH) : FLAKE_SIZE;
  }

  return {
    state,
    flakes,
    grade,
    stamp,
    update,
    trackAt,
    /**
     * A swath `width` across from (ax, az) to (bx, bz), cleared to the slush a tread leaves: the
     * snowplow's blade (game/plow.js). It fills back in on the same `REFILL` as a tread.
     */
    plow(ax, az, bx, bz, width) { tread(ax, az, bx, bz, width); },
    texture,
    centre,
    /** Hold the cover at `v` (null to let it build again). */
    pin(v) {
      state.pinned = v !== null;
      if (v !== null) state.level = v;
      SNOW_UNIFORMS.uSnow.value.x = state.level;
    },
    /** Back to bare ground with nothing falling — a held snow, for the next run. */
    reset() {
      state.level = 0;
      state.fallScale = 0;
      SNOW_UNIFORMS.uSnow.value.x = 0;
      data.fill(0);
      dirty = true;
    },
    /** Fill every track in at once. */
    clearTracks() {
      data.fill(0);
      dirty = true;
    },
  };
}
