/**
 * Lightning in the squall (Tyler, 2026-12-01: "Can you add lightning to the squall? Maybe random
 * chance it happens"). Each crossing of the squall's cell rolls once, at `CHANCE`, whether it is a
 * thunderstorm; one that is strikes every `GAP_MIN`..`GAP_MAX` seconds while the cell is up to most
 * of its strength (not while it is fading in from a corner or out past one).
 *
 * A strike is two things, both brief:
 *
 * - **The flash**, in the shader: `uCellFlash` (util/geo.js) lifts the light under the cell's shade
 *   and nowhere else, so the patch of city beneath the storm blinks white while the sunny streets
 *   beside it stay as they were. No light is added (a light would change every lit program's key),
 *   and it costs one multiply-add in a block every prop shader already runs under a squall.
 * - **The bolt**: one jagged ribbon from the cloud base to a point in the downpour, with a fork part
 *   way down. A strip of a few dozen vertices rebuilt per strike and drawn for `BOLT_LIFE`; the
 *   flash alone, from a camera looking down on the city, reads as a flicker rather than as
 *   lightning.
 *
 * The envelope is a real stroke's: a bright return stroke, a dip, then one or two weaker restrikes
 * down the same channel inside a third of a second (`STROKES`). No thunder: there is no recording of
 * one, and stand-in sounds are not shipped. Its own random stream (run seed), so it reshuffles
 * nothing else. `?lightning=classic` turns it off.
 */
import * as THREE from 'three';
import { PALETTE } from '../palette.js';
import { unlitMaterial } from '../util/geo.js';

/** Share of crossings that are thunderstorms. Untuned. */
export const CHANCE = 0.4;
/** Seconds between strikes while one is overhead. */
export const GAP_MIN = 3;
export const GAP_MAX = 9;
/** The cell has to be this far up to strength to strike — the squall fades its ends (`RAMP.fade`). */
const MIN_STRENGTH = 0.7;
/** Each stroke of a strike: when it lands (s after the first) and how bright. */
export const STROKES = [[0, 1], [0.09, 0.55], [0.22, 0.8]];
/** How fast a stroke's light dies, seconds to fall to a third. */
const STROKE_FALL = 0.06;
/** Seconds the bolt is drawn. */
export const BOLT_LIFE = 0.3;
/** The cloud base the bolt comes out of, and its width on screen. */
const BOLT_TOP = 46;
// 0.55 read as a hairline at play zoom in the first still.
const BOLT_W = 0.8;
const SEGS = 14;
const FORK_SEGS = 6;

/** The light of a strike `s` seconds after it began, 0..1. */
export function strikeLevel(s) {
  let level = 0;
  for (const [at, peak] of STROKES) {
    if (s < at) continue;
    level = Math.max(level, peak * Math.exp(-(s - at) / STROKE_FALL));
  }
  return level;
}

/**
 * @param squall  game/squall.js, read every frame: its cell and which crossing it is on.
 * @param rng     makeRng(...), this module's own stream.
 * @param scene   where the bolt is drawn; null for none (the tests).
 */
export function createLightning({ squall, rng, scene = null }) {
  const state = {
    /** Whether the crossing under way is a thunderstorm. */
    stormy: false,
    crossing: -1,
    /** Seconds to the next strike, and since the last one began (Infinity: none yet). */
    wait: 0,
    since: Infinity,
    /** The flash, 0..1, for `uCellFlash`. */
    flash: 0,
    strikes: 0,
    /** Where the last bolt came down. */
    at: { x: 0, z: 0 },
  };

  // The bolt: a ribbon of SEGS quads plus a fork of FORK_SEGS, rebuilt per strike.
  const quads = SEGS + FORK_SEGS;
  const positions = new Float32Array(quads * 6 * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = unlitMaterial({
    color: PALETTE.lightningBolt,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const bolt = new THREE.Mesh(geometry, material);
  bolt.frustumCulled = false;
  bolt.renderOrder = 5;
  bolt.name = 'lightning-bolt';   // the native port poses it by name (Game/Lightning.swift)
  bolt.visible = false;
  if (scene) scene.add(bolt);

  // The view direction, and each segment's width across it: the segment crossed with the view, so
  // every quad lies flat to the camera however the channel leans.
  const view = new THREE.Vector3(-1, -1, -1).normalize();
  const side = new THREE.Vector3();
  let q = 0;
  function quad(a, b, wa, wb) {
    side.subVectors(b, a).cross(view);
    if (side.lengthSq() < 1e-9) side.set(1, 0, 0);
    side.normalize();
    const o = q * 18;
    const ax = side.x * wa; const az = side.z * wa; const ay = side.y * wa;
    const bx = side.x * wb; const bz = side.z * wb; const by = side.y * wb;
    const v = [
      a.x - ax, a.y - ay, a.z - az, a.x + ax, a.y + ay, a.z + az, b.x + bx, b.y + by, b.z + bz,
      a.x - ax, a.y - ay, a.z - az, b.x + bx, b.y + by, b.z + bz, b.x - bx, b.y - by, b.z - bz,
    ];
    positions.set(v, o);
    q += 1;
  }
  /** A jagged channel from `from` down to `to` in `n` steps, tapering from `w0` to `w1`. */
  function channel(from, to, n, w0, w1, jag) {
    let prev = from.clone();
    for (let i = 1; i <= n; i++) {
      const u = i / n;
      const p = from.clone().lerp(to, u);
      if (i < n) {
        p.x += (rng.next() - 0.5) * jag;
        p.z += (rng.next() - 0.5) * jag;
      }
      quad(prev, p, THREE.MathUtils.lerp(w0, w1, (i - 1) / n), THREE.MathUtils.lerp(w0, w1, u));
      prev = p;
    }
  }

  function build(x, z, camera) {
    if (camera) camera.getWorldDirection(view);
    q = 0;
    const top = new THREE.Vector3(x + (rng.next() - 0.5) * 12, BOLT_TOP, z + (rng.next() - 0.5) * 12);
    const ground = new THREE.Vector3(x, 0, z);
    channel(top, ground, SEGS, BOLT_W, BOLT_W * 0.6, 3.2);
    // The fork leaves from a third of the way down and dies in the air.
    const from = top.clone().lerp(ground, 0.33);
    const end = from.clone().add(new THREE.Vector3((rng.next() - 0.5) * 16, -14 - rng.next() * 8, (rng.next() - 0.5) * 16));
    channel(from, end, FORK_SEGS, BOLT_W * 0.6, 0.05, 2.2);
    geometry.attributes.position.needsUpdate = true;
  }

  function strike(camera) {
    const { cell } = squall;
    // Down in the heavy rain: anywhere inside the core.
    const a = rng.next() * Math.PI * 2;
    const d = Math.sqrt(rng.next()) * cell.r * 0.8;
    state.at.x = cell.x + Math.cos(a) * d;
    state.at.z = cell.z + Math.sin(a) * d;
    state.since = 0;
    state.strikes += 1;
    if (scene) build(state.at.x, state.at.z, camera);
  }

  function update(dt, camera = null) {
    const { cell } = squall;
    const crossing = squall.state.crossing;
    if (crossing !== state.crossing) {
      state.crossing = crossing;
      state.stormy = crossing >= 0 && rng.next() < CHANCE;
      state.wait = GAP_MIN + rng.next() * (GAP_MAX - GAP_MIN);
    }
    const overhead = state.stormy && cell.on && (cell.strength ?? 1) >= MIN_STRENGTH;
    if (overhead) {
      state.wait -= dt;
      if (state.wait <= 0) {
        strike(camera);
        state.wait = GAP_MIN + rng.next() * (GAP_MAX - GAP_MIN);
      }
    }
    state.since += dt;
    state.flash = strikeLevel(state.since);
    const life = state.since < BOLT_LIFE ? Math.max(0, 1 - state.since / BOLT_LIFE) : 0;
    // The bolt flickers with the strokes rather than fading evenly.
    material.opacity = life * Math.min(1, 0.35 + state.flash);
    bolt.visible = life > 0;
    return state;
  }

  return {
    state,
    bolt,
    update,
    /** Strike now, wherever the cell is — `__taxi.lightning.strike()`, for looking at one. */
    strike: (camera = null) => { if (squall.cell.on) strike(camera); },
    /** No strike in the air, for a run starting again. */
    reset() { state.since = Infinity; state.flash = 0; bolt.visible = false; material.opacity = 0; },
  };
}
