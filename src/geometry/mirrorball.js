import * as THREE from 'three';
import { atan, dot, float, floor, fract, max, mix, normalize, reflect, sin, smoothstep, transformDirection, vec3, attribute, modelWorldMatrix, varying } from 'three/tsl';
import { gpuMaterials } from '../util/gpu.js';
import { unlitTwin } from '../util/gpunodes.js';
import { FINISH, bakeColor, setFinish } from '../util/geo.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { color } from '../palette.js';
import { VIEW_DIR } from '../game/camera.js';

/**
 * The mirror ball on the roof (shop part `disco`): what it is made of and how it catches the light.
 *
 * **Every tile is one flat mirror, and that is the whole effect.** A tile has a single normal, a few
 * degrees off true because real ones are glued on by hand, so the whole tile shows one point of the
 * world at a time. As the ball turns each tile steps through sky, wall, road and sun on its own clock,
 * which is what a twinkle is. Smooth normals, the house rule, would turn it into a ball bearing.
 *
 * **The world it reflects is made up**: sky over a ring of house fronts over road, in a few lines of
 * shader, with the real sun in its real place and four coloured lamps where a dance floor would hang
 * them. A true reflection would be a second render of the city for something eight pixels wide.
 * The garage does have a room in a cube map already, so in there the tiles show that (`room`).
 */

/** Shared by every ball: game/disco.js writes the light, and the materials read it. */
export const MIRROR_LIGHT = {
  uSun: { value: new THREE.Vector3(0.6, 0.23, 0.77) },
  /** 1 at dusk, in rain or at night, 0 in full sun: the street dims and the lamps come up. */
  uDark: { value: 0 },
};

// How far a tile's normal is off the sphere's, radians.
const WOBBLE = 0.1;
const RINGS = 12;
// The share of its square a tile fills. The rest shows the dark core behind it, as the grout.
const FILL = 0.9;

/** Two units of nothing much: a repeatable 0 to 1 out of a number. */
const hash = (n) => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };

/**
 * The ball about its own middle: rings of square tiles, fewer toward the poles so that they stay
 * square, over a dark core.
 */
export function mirrorBallGeometry(radius) {
  const positions = []; const normals = []; const colors = [];
  // Nearly all plain silver: the colour on a mirror ball is what it is looking at. A few pink and blue
  // ones, because at eight pixels a few tinted tiles are what say "disco" while it stands still.
  const tones = ['discoBright', 'discoBright', 'discoSilver', 'discoBright', 'discoSilver', 'discoBright', 'discoPink', 'discoBright', 'discoBlue']
    .map((n) => color(n).clone().convertLinearToSRGB());
  const step = Math.PI / RINGS;
  const at = (lat, lon) => new THREE.Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
  let n = 0;
  for (let ring = 0; ring < RINGS; ring++) {
    const lat = -Math.PI / 2 + (ring + 0.5) * step;
    const count = Math.max(4, Math.round((2 * Math.PI * Math.cos(lat)) / step));
    const wide = (Math.PI / count) * FILL;
    const tall = (step / 2) * FILL;
    for (let k = 0; k < count; k++, n++) {
      const lon = ((k + (ring % 2) / 2) / count) * Math.PI * 2;
      const normal = at(lat + (hash(n + 1) - 0.5) * 2 * WOBBLE, lon + ((hash(n + 701) - 0.5) * 2 * WOBBLE) / Math.max(0.3, Math.cos(lat)));
      const [a, b, c, d] = [at(lat - tall, lon - wide), at(lat + tall, lon - wide), at(lat + tall, lon + wide), at(lat - tall, lon + wide)];
      const tone = tones[Math.floor(hash(n + 1301) * tones.length)];
      for (const corner of [a, b, c, a, c, d]) {
        positions.push(corner.x * radius, corner.y * radius, corner.z * radius);
        normals.push(normal.x, normal.y, normal.z);
        colors.push(tone.r, tone.g, tone.b);
      }
    }
  }
  const tiles = new THREE.BufferGeometry();
  for (const [name, list] of [['position', positions], ['normal', normals], ['color', colors]]) {
    tiles.setAttribute(name, new THREE.Float32BufferAttribute(list, 3));
  }
  setFinish(tiles, FINISH.METAL);
  // The shader multiplies what a surface reflects by its colour, so the core only has to be nearly black.
  const core = setFinish(bakeColor(new THREE.SphereGeometry(radius * 0.965, 18, 12), color('discoGrout')), FINISH.METAL);
  for (const name of Object.keys(core.attributes)) if (!tiles.attributes[name]) core.deleteAttribute(name);
  return mergeGeometries([tiles, core.index ? core.toNonIndexed() : core]);
}

const VERT = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vAt;
  varying vec3 vTile;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vAt = world.xyz;
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vTile = color;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const FRAG = /* glsl */ `
  uniform vec3 uSky, uHaze, uRoad, uWallA, uWallB, uWallC, uLampA, uLampB, uLampC, uLampD, uSun;
  uniform float uDark;
  varying vec3 vNormalWorld;
  varying vec3 vAt;
  varying vec3 vTile;
  #ifdef ROOM
    uniform samplerCube tRoom;
  #endif
  float lamp(vec3 r, vec3 d) { return smoothstep(0.93, 0.975, dot(r, d)); }
  void main() {
    vec3 n = normalize(vNormalWorld);
    vec3 toEye = isOrthographic ? vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]) : normalize(cameraPosition - vAt);
    vec3 r = reflect(-toEye, n);
    #ifdef ROOM
      vec3 seen = textureLod(tRoom, r, 1.5).rgb;
      // The room is stored in light, not in screen colours. Kept steeper than the screen's own curve: a dark
      // tile beside a bright one is the look, and the true curve lifts them all to the same pale grey.
      seen = pow(seen / (seen + 0.45), vec3(0.85)) * 1.45;
      float dim = 1.0;
    #else
      float slot = atan(r.z, r.x) * 2.8648;
      float house = fract(sin(floor(slot) * 12.9898) * 43758.5453);
      vec3 wall = house < 0.34 ? uWallA : house < 0.67 ? uWallB : uWallC;
      vec3 sky = mix(uHaze, uSky, smoothstep(0.1, 0.8, r.y));
      vec3 seen = r.y < -0.12 ? uRoad : r.y < 0.1 + 0.35 * house ? wall * (0.72 + 0.4 * max(0.0, dot(r, uSun))) : sky;
      float dim = mix(1.0, 0.6, uDark);
    #endif
    float hot = smoothstep(0.955, 0.985, dot(r, uSun)) * (1.0 - 0.45 * uDark);
    vec3 lamps = uLampA * lamp(r, vec3(0.28, 0.95, 0.14)) + uLampB * lamp(r, vec3(-0.42, 0.78, 0.46))
      + uLampC * lamp(r, vec3(0.9, 0.36, -0.25)) + uLampD * lamp(r, vec3(0.1, 0.2, 0.975));
    vec3 lit = (seen * dim + lamps * (0.55 + 0.75 * uDark)) * vTile + vec3(1.15) * hot * step(0.3, vTile.b);
    gl_FragColor = vec4(lit, 1.0);
  }
`;

// FRAG's street half as nodes, for WebGPURenderer. The garage is WebGL, so the room is not ported.
function mirrorNodes(u) {
  const n = normalize(varying(transformDirection(attribute('normal', 'vec3'), modelWorldMatrix)));
  const tile = varying(attribute('color', 'vec3'));
  // The game's camera never turns and is orthographic: the way to the eye is one direction.
  const r = reflect(vec3(-VIEW_DIR.x, -VIEW_DIR.y, -VIEW_DIR.z), n).toVar();
  const lamp = (x, y, z) => smoothstep(0.93, 0.975, dot(r, vec3(x, y, z)));
  const house = fract(sin(floor(atan(r.z, r.x).mul(2.8648)).mul(12.9898)).mul(43758.5453)).toVar();
  const wall = house.lessThan(0.34).select(u.uWallA, house.lessThan(0.67).select(u.uWallB, u.uWallC));
  const sky = mix(u.uHaze, u.uSky, smoothstep(0.1, 0.8, r.y));
  const seen = r.y.lessThan(-0.12).select(u.uRoad, r.y.lessThan(house.mul(0.35).add(0.1)).select(
    wall.mul(max(0, dot(r, u.uSun)).mul(0.4).add(0.72)), sky));
  const hot = smoothstep(0.955, 0.985, dot(r, u.uSun)).mul(float(1).sub(u.uDark.mul(0.45)));
  const lamps = u.uLampA.mul(lamp(0.28, 0.95, 0.14)).add(u.uLampB.mul(lamp(-0.42, 0.78, 0.46)))
    .add(u.uLampC.mul(lamp(0.9, 0.36, -0.25))).add(u.uLampD.mul(lamp(0.1, 0.2, 0.975)));
  const glint = tile.z.greaterThan(0.3).select(hot, 0);
  return { color: seen.mul(mix(1, 0.6, u.uDark)).add(lamps.mul(u.uDark.mul(0.75).add(0.55))).mul(tile).add(vec3(1.15).mul(glint)) };
}

/** The shader writes the canvas's own numbers, so its colours go in as they are written in palette.js. */
const shown = (name) => ({ value: color(name).clone().convertLinearToSRGB() });

/** @param room the garage's cube map uniform (`{ value }`), and the tiles show that instead of a street */
export function mirrorBallMaterial({ room = null } = {}) {
  const glsl = new THREE.ShaderMaterial({
    uniforms: {
      uSky: shown('skyTop'), uHaze: shown('discoHaze'), uRoad: shown('discoRoad'),
      uWallA: shown('discoWallA'), uWallB: shown('discoWallB'), uWallC: shown('discoWallC'),
      uLampA: shown('discoPink'), uLampB: shown('discoBlue'), uLampC: shown('discoGold'), uLampD: shown('discoGreen'),
      ...MIRROR_LIGHT,
      ...(room ? { tRoom: room } : {}),
    },
    defines: room ? { ROOM: 1 } : {},
    vertexShader: VERT,
    fragmentShader: FRAG,
    vertexColors: true,
  });
  return gpuMaterials() && !room ? unlitTwin(glsl, mirrorNodes, { display: true }) : glsl;
}
