import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GARAGE_ROOM as C, PALETTE } from '../palette.js';
import { FINISH, bakeColor, propMaterial, unlitMaterial } from '../util/geo.js';
import { bench, wrench } from './garageroom.js';
import { CAR_SCALE } from './wheels.js';
import { inkAs, inkStamp } from '../game/inkclass.js';

/**
 * What the garage's repair is drawn with: a cartoon fight in a dust cloud (docs/gameplay.md, "The garage
 * shop"). game/repairstorm.js runs it.
 *
 * It was made for the garage's first page (src/garage/shop.js, `storm`), out of two shaders of its own. Here
 * the looks are baked into vertices instead, which the garage allows because its camera never turns: no
 * program is added to the city's, and the native app draws the same meshes from its kit with no shader
 * written twice.
 *
 * A group of its own beside the room's rather than inside it, so it can be grafted into a kit that already
 * has the room (tools/kitgraft.mjs).
 */

/** How many lumps the cloud is made of. */
export const LUMPS = 74;
/** The car on the street is drawn this much over its own numbers, and so is the smear of it. */
const CAR = CAR_SCALE;

const fract = (x) => x - Math.floor(x);
const hash = (x, y) => fract(Math.sin(x * 41.3 + y * 289.1) * 43758.5);
/** Smooth noise that meets itself after `lap` cells of `x`, for wrapping round the car. */
function noise(x, y, lap) {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [fract(x), fract(y)].map((f) => f * f * (3 - 2 * f));
  const h = (a, b) => hash(((a % lap) + lap) % lap, b);
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
}

/** The car swept round its middle, as `[radius, height, band]` up its side. Each band runs to the next row. */
const CORE = [
  [0.3, 0.05, 'under'], [0.95, 0.08, 'under'], [0.98, 0.68, 'body'], [0.985, 0.74, 'trim'], [0.985, 0.86, 'body'],
  [0.98, 1.16, 'body'], [0.92, 1.24, 'glass'], [0.86, 1.7, 'body'], [0.78, 1.84, 'body'], [0.4, 1.86, 'sign'],
  [0.4, 2.12, 'sign'], [0, 2.14, null],
];
/** And its corners, which only reach out this far for part of each turn: thinner, and seen through. */
const HALO = [
  [1.38, 0.0, 'under'], [1.62, 0.1, 'under'], [1.72, 0.62, 'body'], [1.74, 0.74, 'trim'], [1.74, 0.84, 'body'],
  [1.6, 1.12, 'body'], [1.25, 1.24, null],
];
const BANDS = {
  under: [C.whirlTyre, C.whirlGrey, 0.62], trim: [C.whirlTrim, C.whirlGrey, 0.7],
  glass: [C.whirlGlass, C.whirlGrey, 0.62], sign: [C.whirlSign, C.whirlTyre, 0.72],
};

/**
 * One turned surface with streaks along the way it turns, of the bands `keep` picks. The body's band is
 * white, for the paint to be laid over: it is the only one that changes with the taxi.
 */
function swept(profile, keep, { around = 80, step = 0.03, alpha = null } = {}) {
  const position = [];
  const normal = [];
  const colour = [];
  const index = [];
  const [one, two] = [new THREE.Color(), new THREE.Color()];
  for (let k = 0; k + 1 < profile.length; k++) {
    const [r0, y0, band] = profile[k];
    const [r1, y1] = profile[k + 1];
    if (!band || !keep(band)) continue;
    const long = Math.hypot(r1 - r0, y1 - y0);
    const rows = Math.max(1, Math.round(long / step));
    const [nr, ny] = [(y1 - y0) / long, -(r1 - r0) / long];
    const base = position.length / 3;
    for (let j = 0; j <= rows; j++) {
      const r = r0 + ((r1 - r0) * j) / rows;
      const y = y0 + ((y1 - y0) * j) / rows;
      for (let i = 0; i <= around; i++) {
        const w = (i % around) / around;
        const a = w * Math.PI * 2;
        // The long smears, the fine ones, and the wander that keeps a band from being a hoop.
        const smear = noise(w * 7, y * 13, 7);
        const fine = noise(w * 4, y * 30 + 9, 4);
        position.push(Math.cos(a) * r, y + (noise(w * 5, y * 3, 5) - 0.5) * 0.09, Math.sin(a) * r);
        normal.push(Math.cos(a) * nr, ny, Math.sin(a) * nr);
        if (band === 'body') one.setScalar(1 - 0.5 * smear * smear);
        else {
          const [from, to, at] = BANDS[band];
          one.set(from).lerp(two.set(to), THREE.MathUtils.smoothstep(fine, at - 0.12, at + 0.12));
        }
        colour.push(one.r, one.g, one.b);
        if (alpha !== null) colour.push(alpha * (0.45 + 0.55 * smear));
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < around; i++) {
        const a = base + j * (around + 1) + i;
        const b = a + around + 1;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colour, alpha === null ? 3 : 4));
  g.setIndex(index);
  g.scale(CAR, CAR, CAR);
  return g;
}

/** The swellings on a lump, `[x, y, radius]` over a round one, and the way to the lamp from in front of it. */
const SWELLS = [[0, 0, 0.8], [-0.46, 0.34, 0.46], [0.4, 0.44, 0.42], [0.52, -0.22, 0.42], [-0.32, -0.46, 0.44], [0.08, 0.06, 0.62]];
const LAMP = new THREE.Vector3(0.5, 0.72, 0.48).normalize();

/**
 * One lump of dust: a shallow dome of swellings that faces +Z, for the game to turn to the camera. It is solid
 * in the middle and gone at the rim, faded over its *radius on the screen* (on the cosine of its angle the
 * whole fade lands in the last few pixels: CLAUDE.md, "A rim fade"), and lit from the lamp's side.
 */
function lumpGeometry() {
  const [rings, around] = [12, 30];
  const height = (x, y) => SWELLS.reduce((top, [sx, sy, r], k) => {
    const left = r * r - (x - sx) ** 2 - (y - sy) ** 2;
    return left > 0 ? Math.max(top, Math.sqrt(left) + (k ? 0.22 : 0)) : top;
  }, 0);
  const [shade, lit, one] = [new THREE.Color(C.stormShade), new THREE.Color(C.stormLit), new THREE.Color()];
  const n = new THREE.Vector3();
  const position = [];
  const colour = [];
  const index = [];
  for (let j = 0; j <= rings; j++) {
    const rho = j / rings;
    for (let i = 0; i < around; i++) {
      const a = (i / around) * Math.PI * 2;
      const [x, y] = [Math.cos(a) * rho, Math.sin(a) * rho];
      const rim = 1 + 0.09 * Math.sin(3 * a + 0.6) + 0.07 * Math.sin(5 * a + 2.1);
      position.push(x * rim, y * rim, 0.7 * height(x, y));
      const e = 0.09;
      n.set(height(x - e, y) - height(x + e, y), height(x, y - e) - height(x, y + e), 2 * e).normalize();
      one.copy(shade).lerp(lit, THREE.MathUtils.clamp(0.5 + 0.62 * n.dot(LAMP) - 0.12, 0, 1));
      colour.push(one.r, one.g, one.b, 1 - THREE.MathUtils.smoothstep(rho, 0.5, 0.98));
    }
  }
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < around; i++) {
      const [a, b] = [j * around + i, j * around + ((i + 1) % around)];
      if (j) index.push(a, a + around, b);
      index.push(b, a + around, b + around);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colour, 4));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/** What gets thrown out of the cloud, each about its own middle, with how big it is drawn. */
const TOOLS = [
  ['wrench', 1.4, (b) => wrench(b, 0.8)],
  ['hammer', 1.35, (b) => {
    b.cyl(0.05, 0.8, C.handle, 0, -0.1, 0, { finish: FINISH.MATTE, sides: 12 });
    b.box(0.42, 0.2, 0.2, C.iron, 0, 0.34, 0, { finish: FINISH.METAL });
  }],
  ['driver', 1.35, (b) => {
    b.cyl(0.09, 0.36, C.driver, 0, -0.26, 0, { finish: FINISH.PAINT, sides: 12 });
    b.cyl(0.032, 0.5, C.steel, 0, 0.15, 0, { finish: FINISH.METAL, sides: 8 });
  }],
  ['nut', 1.35, (b) => b.put(new THREE.TorusGeometry(0.17, 0.09, 6, 6), C.brass, 0, 0, 0, { finish: FINISH.METAL })],
  ['cone', 1.35, (b) => {
    b.cyl(0.02, 0.5, C.cone, 0, 0.08, 0, { r2: 0.2, finish: FINISH.MATTE });
    b.cyl(0.125, 0.1, C.conePale, 0, 0.06, 0, { r2: 0.16, finish: FINISH.MATTE });
    b.box(0.46, 0.05, 0.46, C.cone, 0, -0.19, 0, { finish: FINISH.MATTE });
  }],
  ['spanner', 1.1, (b) => wrench(b, 0.8, C.hazard)],
  ['spring', 1.35, (b) => {
    const coil = Array.from({ length: 60 }, (_, i) => new THREE.Vector3(Math.cos(i * 0.6) * 0.13, (i / 59 - 0.5) * 0.6, Math.sin(i * 0.6) * 0.13));
    b.put(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(coil), 90, 0.026, 5), C.steel, 0, 0, 0, { soft: 80, finish: FINISH.METAL });
  }],
  ['wheel', 1.1, (b) => {
    const flat = { turn: [Math.PI / 2, 0, 0] };
    b.put(new THREE.TorusGeometry(0.3, 0.13, 10, 26), C.rubber, 0, 0, 0, { soft: 60, finish: FINISH.TYRE });
    b.cyl(0.24, 0.16, C.chrome, 0, 0, 0, { ...flat, finish: FINISH.METAL });
    b.cyl(0.08, 0.2, C.iron, 0, 0, 0, { ...flat, finish: FINISH.METAL, sides: 12 });
  }],
];

/** The lines of speed round the outside: radius, height, and how much of a turn each covers. */
const LINES = [[2.75, 0.5, 2.2], [2.6, 1.5, 1.5], [2.35, 2.3, 1.9], [2.9, 1, 1.2]];

/**
 * `paint`, `trim` and `halo` are the car as a smear (`paint` takes its colour), `lumps` the cloud, `depth` where it
 * stands, `lines` the speed lines, and `tools` what flies out, each `{ mesh, size }`. All of it is hidden until it is wanted.
 */
export function createRepairStorm() {
  const group = new THREE.Group();
  group.name = 'garage-storm';
  const add = (mesh, name, { cast = false, order = 0 } = {}) => {
    mesh.name = `garage-storm-${name}`;
    mesh.castShadow = cast;
    mesh.userData.dynamicShadow = true;
    mesh.renderOrder = order;
    mesh.visible = false;
    for (const m of [mesh.material].flat()) m.userData.snow = false;
    group.add(mesh);
    return mesh;
  };
  const seeThrough = () => unlitMaterial({ vertexColors: true, transparent: true, depthWrite: false });

  // It fades in, and once it is in it has to hide what is behind it, itself included: so it blends, and still
  // writes its depth.
  const solid = () => Object.assign(propMaterial({ smooth: true, ao: false }), { transparent: true });
  const isBody = (band) => band === 'body';
  const paint = add(new THREE.Mesh(swept(CORE, isBody), solid()), 'paint', { cast: true, order: 1 });
  const trim = add(new THREE.Mesh(swept(CORE, (b) => !isBody(b)), solid()), 'trim', { cast: true, order: 1 });
  const halo = add(new THREE.Mesh(swept(HALO, isBody, { alpha: 0.62 }), seeThrough()), 'halo', { order: 2 });
  const haloTrim = add(new THREE.Mesh(swept(HALO, (b) => !isBody(b), { alpha: 0.5 }), seeThrough()), 'halo-trim', { order: 2 });
  for (const m of [paint, halo]) m.material.color.set(PALETTE.taxiBody);
  // A blur has no outlines: its roof sign came out of the top of the cloud as a ring in ink.
  for (const m of [paint, trim]) inkAs(m, 'card');

  const lumps = add(new THREE.InstancedMesh(lumpGeometry(), seeThrough(), LUMPS), 'lumps', { order: 3 });
  lumps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  lumps.frustumCulled = false;   // the pool moves, and its bounds are taken once (CLAUDE.md)
  for (let i = 0; i < LUMPS; i++) lumps.setColorAt(i, new THREE.Color('#ffffff'));
  lumps.instanceColor.setUsage(THREE.DynamicDrawUsage);

  // The garage blurs by depth and dust writes none, so the cloud would be as soft as the wall behind it. This
  // draws nothing and writes the depth the cloud stands at. The ink draws by depth too, and drew it as a glass ball
  // round the taxi (Tyler, 2026-12-28), so it is stamped as a thing that takes no line, and hides the room's behind it.
  const depth = add(new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), Object.assign(seeThrough(), { vertexColors: false, depthWrite: true, opacity: 0.004 })), 'depth', { order: 5 });
  inkStamp(depth.material, 'card');

  const lines = LINES.map(([r, y, arc], i) => {
    const g = bakeColor(new THREE.TorusGeometry(r, 0.028, 5, 30, arc).rotateX(Math.PI / 2 + 0.1 * Math.sin(i * 4)).translate(0, y, 0), C.stormLine);
    return add(new THREE.Mesh(g, seeThrough()), `line-${i}`, { order: 4 });
  });

  const tools = TOOLS.map(([name, size, make]) => {
    const b = bench();
    make(b);
    const g = mergeGeometries(b.lists.metal);
    const mesh = add(new THREE.Mesh(g, propMaterial({ gloss: { geometry: g }, smooth: true })), name, { cast: true });
    mesh.receiveShadow = true;
    return { mesh, size };
  });
  return { group, paint, trim, halo, haloTrim, lumps, depth, lines, tools };
}
