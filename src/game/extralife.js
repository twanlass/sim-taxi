import * as THREE from 'three';
import { unlitMaterial } from '../util/geo.js';
import { color } from '../palette.js';
import { VIEW_DIR } from './camera.js';
import { isGhostPart } from '../geometry/ghostoutline.js';

/**
 * The extra life (shop part `life`): the wreck happens, and is not the end. The taxi's ghost lifts out of the
 * wreckage, floats up to heaven and fades, and a new taxi flashes in white on the spot, ready to drive. One use.
 * Tyler, 2026-12-27: "like a ghost version of you is dying and going to heaven, and then a new taxi is sort of
 * spawned in place".
 *
 * This is the timetable and the ghost's drawing. What a new taxi *is* (the car on the road again, its HP, its
 * parts) is main.js's `newTaxi`, called on RESPAWN. It all runs on the wall clock, as the crash's own slow
 * motion does not: the ghost floats at its own pace over a city that is barely moving.
 *
 * **The ghost is drawn with nothing new.** The camera never turns, so how edge-on a surface is to it is a dot
 * product a vertex, and that is the whole ghost look: thin where it faces you, solid at the rim. It is worked out
 * here into a colour with an alpha and drawn by the unlit material the air trails use, so a wreck builds no shader.
 * Under it goes a copy that writes depth alone, or the far door would show through the near one.
 */

/** Seconds of wall clock after the wreck. */
export const RISE = 0.4;               // the ghost lifts out, once the fireball has opened
// The wreck goes white and is gone as the ghost thickens over it: left lying there, it was hardly bent and read as a
// new taxi already, and then came another (Tyler, 2026-12-27).
export const LEAVE = RISE + 0.15;
export const RESPAWN = 2.05;           // the new taxi
export const GONE = 2.9;               // the ghost has faded
/** How long the new taxi flashes for, and nothing can hurt or bust it. */
export const FLASH = 2.2;
const FLASH_HOLD = 0.2;      // plain white first, while it pops up

const GROW = 1.3;            // and it swells as it goes, to be seen at play zoom
const HEIGHT = 15;           // units up by GONE
const FADE_FROM = 1.7;
const WAIST = 0.62;          // car-local: under this the bodywork melts into the tail
const TAIL = 2.6;            // how far down the tail hangs
const TAIL_SEGS = 40;
const TAIL_ROWS = 12;
const LOBES = 6;             // wisps along the tail's hem
const PAINT = 0.24;          // of the taxi's own colours left in it
const THIN = 0.6;            // alpha facing the camera...
const RIM = 0.55;            // ...and what the edge adds
// How far the depth-only copy stands behind the body it is a copy of. In the same place, the body is drawn only
// where the two depths tie, and the iPhone app counts a tie as hidden: its ghost was the comic ink's outline of the
// copy with nothing inside (Tyler, 2026-12-28).
const BEHIND = 0.03;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (u) => { const t = clamp01(u); return t * t * (3 - 2 * t); };
const mix = (a, b, u) => a + (b - a) * u;

/** Where the ghost is `t` seconds after the wreck: how high, how solid, and how it is swaying. */
export function soulAt(t) {
  const u = clamp01((t - RISE) / (GONE - RISE));
  return {
    // Out of the wreck slowly, then away.
    y: HEIGHT * u * u * (1.6 - 0.6 * u),
    alpha: smooth((t - RISE) / 0.3) * (1 - smooth((t - FADE_FROM) / (GONE - FADE_FROM))),
    x: Math.sin(t * 2.6) * 0.5 * u,
    yaw: Math.sin(t * 1.7) * 0.22 * u,
    roll: Math.sin(t * 2.6 + 0.9) * 0.16,
    pitch: 0.3 * smooth(u * 2.5),
  };
}
/**
 * How much of the depth-only copy is left at `t`, 1 to 0. The ink reads depth, so its lines stay black however faint
 * the ghost gets: they are taken off from the tail up, and are gone by the time it is half faded.
 */
export const linesAt = (t) => 1 - clamp01((t - FADE_FROM) / ((GONE - FADE_FROM) * 0.5));

/**
 * The new taxi `t` seconds after it appears: how white it is, 0..1, and its size against the real one's. The flashes
 * start slow and come faster and faster, and stop on its own paint: that is the frame it can be hurt again (Tyler,
 * 2026-12-27: "it can't take any damage while it's just been respawned, and then it's about to become like real").
 */
export function flashAt(t) {
  if (t >= FLASH) return { white: 0, size: 1 };
  const u = clamp01((t - FLASH_HOLD) / (FLASH - FLASH_HOLD));
  // Seven and a half turns, so it ends dark: 1.4 flashes a second at the start and 6 by the end.
  const turns = 7.5 * u * (0.37 + 0.63 * u);
  const pop = Math.min(1, t / 0.32) - 1;
  return {
    white: 0.5 + 0.5 * Math.cos(turns * Math.PI * 2),
    size: Math.max(0.05, 1 + 2.7 * pop ** 3 + 1.7 * pop ** 2),
  };
}

/** The tail's rings as triangles: `at(row, seg)` numbers a vertex. Wound to face out. */
function tailIndex(first) {
  const at = (row, seg) => first + row * TAIL_SEGS + (seg % TAIL_SEGS);
  const index = [];
  for (let row = 0; row < TAIL_ROWS; row++) {
    for (let seg = 0; seg < TAIL_SEGS; seg++) {
      index.push(at(row, seg), at(row, seg + 1), at(row + 1, seg), at(row + 1, seg), at(row, seg + 1), at(row + 1, seg + 1));
    }
  }
  return index;
}

/** The outline of the car's waist: `a` round it, 0 at the nose. A rounded box, and which way it faces. */
function waist(a, out) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const p = 2 / 5;
  out.x = Math.sign(c) * Math.abs(c) ** p * 1.72;
  out.z = Math.sign(s) * Math.abs(s) ** p * 0.86;
  const nx = Math.sign(c) * Math.abs(c) ** (2 - p) / 1.72;
  const nz = Math.sign(s) * Math.abs(s) ** (2 - p) / 0.86;
  const n = Math.hypot(nx, nz) || 1;
  out.nx = nx / n;
  out.nz = nz / n;
  return out;
}

/**
 * The corners of a geometry that are the same point of the same paint, once each. Everything on the taxi is loose
 * triangles, so there are five or six of every vertex, and the ghost works each one out every frame: 102,000 of them
 * with a goose, a motor and a magnet on. Kept by geometry; a bent tube's corners still move together.
 */
const distinct = new WeakMap();
function corners(g, n) {
  const had = distinct.get(g);
  if (had?.n === n) return had;
  const { position: p, normal: f, color: c } = g.attributes;
  const seen = new Map();
  const of = new Uint32Array(n);
  const first = [];
  const near = (v) => Math.round(v * 2000) + 40000;
  for (let i = 0; i < n; i++) {
    const at = (near(p.getX(i)) * 80021 + near(p.getY(i))) * 80021 + near(p.getZ(i));
    const paint = ((Math.round(f.getX(i) * 20) * 41 + Math.round(f.getY(i) * 20)) * 41 + Math.round(f.getZ(i) * 20)) * 4099
      + Math.round((c.getX(i) * 7 + c.getY(i) * 5 + c.getZ(i) * 3) * 200);
    const same = seen.get(at);
    const k = same?.get(paint);
    if (k !== undefined) { of[i] = k; continue; }
    if (same) same.set(paint, first.length); else seen.set(at, new Map([[paint, first.length]]));
    of[i] = first.length;
    first.push(i);
  }
  const made = { n, of, first };
  distinct.set(g, made);
  return made;
}

/** The drawn taxi as it stands, in its own space: every visible piece with paint on it, and the tail to hang under it. */
export function soulShape(group) {
  group.updateMatrixWorld(true);
  const toGroup = group.matrixWorld.clone().invert();
  const m = new THREE.Matrix4();
  const nm = new THREE.Matrix3();
  const v = new THREE.Vector3();
  const pos = [];
  const nor = [];
  const col = [];
  // 1 where the paint is kept whole: a ghost's halo is gold.
  const keep = [];
  const index = [];
  const walk = (o) => {
    if (!o.visible) return;
    const g = o.geometry;
    // Not the wheels: they are down where the tail is.
    if (o.isMesh && g?.attributes.color && g.attributes.normal && o.material.visible && !isGhostPart(o)
      && !/wheel|monster|brake|turn-/.test(o.name) && Math.abs(o.matrixWorld.determinant()) > 1e-6) {
      const { position, normal, color: paint } = g.attributes;
      m.multiplyMatrices(toGroup, o.matrixWorld);
      nm.getNormalMatrix(m);
      const { of, first } = corners(g, Math.min(position.count, g.drawRange.start + g.drawRange.count));
      const from = keep.length;
      for (const k of first) {
        v.fromBufferAttribute(position, k).applyMatrix4(m);
        pos.push(v.x, v.y, v.z);
        v.fromBufferAttribute(normal, k).applyMatrix3(nm).normalize();
        nor.push(v.x, v.y, v.z);
        col.push(paint.getX(k), paint.getY(k), paint.getZ(k));
        keep.push(o.name === 'taxi-part-life' ? 1 : 0);
      }
      for (const k of of) index.push(from + k);
    }
    for (const child of o.children) walk(child);
  };
  walk(group);
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), col: new Float32Array(col), keep: new Uint8Array(keep), index };
}

/**
 * @param scene    where the ghost goes
 * @param group    the drawn taxi
 * @param halo     its halo's Object3D (`partMesh('life')`)
 * @param setWhite 0..1: lights the whole taxi white
 */
export function createExtraLife({ scene, group, halo, setWhite, onRespawn = () => {}, onReady = () => {} }) {
  const root = new THREE.Group();
  root.name = 'extra-life';
  root.visible = false;
  scene.add(root);
  const empty = () => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(12), 4).setUsage(THREE.DynamicDrawUsage));
    g.setIndex([0, 1, 2]);
    return g;
  };
  const soulMaterial = unlitMaterial({ vertexColors: true, transparent: true, depthWrite: false });
  const depthMaterial = unlitMaterial({ vertexColors: true, transparent: true, colorWrite: false });
  // Over the fireball (6) it comes up out of, under the bump's star (20).
  const depth = new THREE.Mesh(empty(), depthMaterial);
  depth.name = 'extra-life-depth';
  depth.renderOrder = 8;
  const soul = new THREE.Mesh(empty(), soulMaterial);
  soul.name = 'extra-life-soul';
  soul.renderOrder = 9;
  for (const mesh of [depth, soul]) { mesh.frustumCulled = false; root.add(mesh); }

  const pale = color('soul').clone();
  const rim = color('soulRim').clone();
  const eye = VIEW_DIR.clone().normalize();
  const local = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const ring = { x: 0, z: 0, nx: 0, nz: 0 };
  let shape = null;
  let run = null;
  // Its real size: a wreck can land while it is mid-swallow (game/spook.js).
  const scale = group.scale.x;

  /** The taxi's shape with the halo on it, which it does not wear on the street: over the roof it was in the way of
   *  the road ahead (Tyler, 2026-12-27). A part that is off is scaled to nothing, and is left out by that. */
  function shapeWithHalo() {
    halo.visible = true;
    const s = soulShape(group);
    halo.visible = false;
    return s;
  }

  /** Lift the ghost out of the taxi as it stands this frame. Call it before the wreck crumples and scorches it. */
  function start() {
    shape = shapeWithHalo();
    const cars = shape.pos.length / 3;
    const count = cars + (TAIL_ROWS + 1) * TAIL_SEGS;
    // Solid bodywork only: what is melting into the tail would cut a hole in it.
    const solid = [];
    const body = [];
    for (let i = 0; i < shape.index.length; i += 3) {
      const [a, b, c] = [shape.index[i], shape.index[i + 1], shape.index[i + 2]];
      const low = Math.min(shape.pos[a * 3 + 1], shape.pos[b * 3 + 1], shape.pos[c * 3 + 1]);
      const high = Math.max(shape.pos[a * 3 + 1], shape.pos[b * 3 + 1], shape.pos[c * 3 + 1]);
      if (high < WAIST - 0.3) continue;
      body.push(a, b, c);
      if (low > WAIST) solid.push([low, a, b, c]);
    }
    // Highest first, so the front of the list is what is left while its lines come off (`linesAt`).
    solid.sort((p, q) => q[0] - p[0]);
    const position = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const colour = new THREE.BufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
    for (const [mesh, index] of [[depth, solid.flatMap(([, a, b, c]) => [a, b, c])], [soul, [...tailIndex(cars), ...body]]]) {
      mesh.geometry.dispose();
      mesh.geometry = new THREE.BufferGeometry();
      mesh.geometry.setAttribute('position', position);
      mesh.geometry.setAttribute('color', colour);
      mesh.geometry.setIndex(index);
    }
    run = {
      t: 0, ready: false, respawned: false, cars, position, colour,
      x: group.position.x, y: group.position.y, z: group.position.z, yaw: new THREE.Euler().setFromQuaternion(group.quaternion, 'YXZ').y,
    };
    root.visible = false;
  }

  /** The ghost's every vertex, `t` seconds after the wreck. */
  function draw(t) {
    const at = soulAt(t);
    root.visible = at.alpha > 0.002;
    if (!root.visible) return;
    root.position.set(run.x + at.x, run.y + at.y, run.z - at.x * 0.5);
    root.rotation.set(at.roll, run.yaw + at.yaw, at.pitch, 'YXZ');
    root.scale.setScalar(scale * mix(1, GROW, smooth((t - RISE) / 1)));
    local.copy(eye).applyQuaternion(quat.setFromEuler(root.rotation).invert());
    depth.position.copy(local).multiplyScalar(-BEHIND / root.scale.x);
    const lines = Math.round(depth.geometry.index.count / 3 * linesAt(t)) * 3;
    depth.visible = lines > 0;
    depth.geometry.setDrawRange(0, lines);
    const { pos, nor, col, keep } = shape;
    const P = run.position.array;
    const C = run.colour.array;
    const put = (i, x, y, z, nx, ny, nz, r, g, b, a, gold = 0) => {
      const facing = Math.max(0, nx * local.x + ny * local.y + nz * local.z);
      const edge = (1 - facing) ** 1.7;
      P[i * 3] = x; P[i * 3 + 1] = y; P[i * 3 + 2] = z;
      C[i * 4] = gold ? r : mix(mix(pale.r, r, PAINT), rim.r, edge);
      C[i * 4 + 1] = gold ? g : mix(mix(pale.g, g, PAINT), rim.g, edge);
      C[i * 4 + 2] = gold ? b : mix(mix(pale.b, b, PAINT), rim.b, edge);
      C[i * 4 + 3] = Math.min(1, (gold || THIN + RIM * edge) * a) * at.alpha;
    };
    // Cloth more than car: it ripples, and more the lower down it is.
    const ripple = (y, phase) => Math.sin(t * 6 + y * 2.4 + phase);
    for (let i = 0; i < run.cars; i++) {
      const x = pos[i * 3];
      const y = pos[i * 3 + 1];
      const z = pos[i * 3 + 2];
      const loose = 0.05 * clamp01((2.4 - y) / 1.8);
      put(i, x + ripple(y, x) * loose, y, z + ripple(y, x + 2) * loose, nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2],
        col[i * 3], col[i * 3 + 1], col[i * 3 + 2], smooth((y - WAIST + 0.25) / 0.35), keep[i]);
    }
    const long = TAIL * smooth((t - RISE) / 0.8);
    let k = run.cars;
    for (let row = 0; row <= TAIL_ROWS; row++) {
      const u = row / TAIL_ROWS;
      for (let seg = 0; seg < TAIL_SEGS; seg++) {
        const a = (seg / TAIL_SEGS) * Math.PI * 2;
        waist(a, ring);
        const lobe = 0.5 + 0.5 * Math.cos(a * LOBES + t * 1.5);
        // Each wisp drawn in as it goes down, and left behind the way it came from.
        const narrow = 1 - 0.62 * u ** 1.3;
        const sway = u * u * 0.45;
        put(k++,
          ring.x * narrow + Math.sin(t * 4.2 - u * 3.2) * sway,
          WAIST + 0.1 - long * u * (0.45 + 0.55 * lobe),
          ring.z * narrow + Math.sin(t * 5.1 - u * 3.8 + a) * sway,
          ring.nx, 0.12, ring.nz, pale.r, pale.g, pale.b, 1.35 * (1 - u) ** 0.9 * smooth(row / 2 + 0.35));
      }
    }
    run.position.needsUpdate = true;
    run.colour.needsUpdate = true;
  }

  return {
    root,
    soul,
    start,
    /** The wreck's own seconds on the wall clock, once a frame, before anything reads the taxi. */
    update(dt) {
      if (!run) return;
      run.t += dt;
      draw(run.t);
      if (!run.respawned) {
        const there = run.t < LEAVE;
        setWhite(there ? smooth((run.t - 0.15) / (RISE - 0.15)) : 0);
        group.visible = there;
      }
      if (!run.respawned && run.t >= RESPAWN) { run.respawned = true; group.visible = true; onRespawn(); }
      if (!run.respawned) return;
      const since = run.t - RESPAWN;
      const { white, size } = flashAt(since);
      setWhite(white);
      group.scale.setScalar(scale * size);
      if (since >= FLASH) { run = null; root.visible = false; onReady(); }
    },
    /** The halo is the ghost's, and the garage lift's: off the taxi on every frame of the street, whoever put the
     *  parts back on it last. */
    tuck() { halo.visible = false; },
    /** The parts have been put on again. The ghost's sums are done here, where a few tens of ms are not a hitch in the
     *  middle of a crash. */
    rest() {
      if (halo.visible) shapeWithHalo();
    },
    /** Wrecked, with a new taxi on the way. */
    waiting: () => Boolean(run && !run.respawned),
    /** Nothing can hurt or bust the taxi. */
    safe: () => run !== null,
    reset() {
      if (!run) return;
      run = null;
      root.visible = false;
      group.visible = true;
      group.scale.setScalar(scale);
      setWhite(0);
    },
  };
}
