// The taxi's Santa hat: an oversized one on the back of the roof, worn whenever the city is dressed
// for the holidays (the snow — Story's Snow Day, or `?snow`). Tyler, 2026-12-02: "Give the taxi a
// Santa hat, like an oversized Santa hat that sits on top of the car."
//
// **Beside the roof sign, not instead of it.** The sign is the one thing the car says about its fare
// (lit = free, gone = a rider aboard, geometry/roofsign.js), so a hat that replaced it would cost the
// player that read for a whole day. The hat takes the back of the roof and the sign moves up to the
// front of it (`SIGN_FORWARD`), so the two stand in a row: sign, then hat, its tip flopping back over
// the boot. The roof's flat top runs -0.78 to 0.48 along the car (taxi.js), the sign is 0.38 long
// with its trim and the hat's band 1.18 across, so the band hangs ~0.38 off the back edge — a brim
// over the rear window, which is what makes it read as a hat sat *on* the car rather than a cone
// glued to it.
//
// **Two meshes, two draws, smooth normals.** The fur band is one; the bent red cone and its pom-pom are the other,
// all under `propMaterial()` (`santaHatRed`, a step brighter than Santa's coat, and his `santaFur`),
// matte like every prop — no white shine on the fur. The cone leans with the car's speed changes on
// a soft spring, back under a boost and forward under a brake, overshooting so it reads as cloth
// rather than a helmet. It pivots about its own base, which sits inside the band: the band stays put
// on the roof. One merged mesh leaning about the band's foot was the first cut, and its rim sank
// through the roof by `BAND_R · sin(lean)` — 0.15 at a hard brake. No geometry is rebuilt per frame.
//
// **Sized against the camera.** At play zoom a world unit is ~7.7px and the taxi carries
// `TAXI_SCALE` 1.18, so the hat is ~14px tall over a ~31px car: big enough to be the first thing
// you see on the taxi, which is the joke. `HAT_SCALE` is the one knob.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, propMaterial, softenNormals } from '../util/geo.js';
import { color } from '../palette.js';
import { addGhostMask } from './ghostoutline.js';

/** `?santahat=classic` keeps the hat off the car even at the holidays. */
export const SANTA_HAT = typeof location === 'undefined'
  || new URLSearchParams(location.search).get('santahat') !== 'classic';

// Whether the city is dressed this load — main.js calls `setSantaHat(snowDay)` before the taxi is
// built, the way `setHoliday` tells city/props.js. Off by default, so every other caller of
// `createTaxiMesh` (the workshop, the clips) gets the everyday car.
let holiday = false;
export function setSantaHat(on) { holiday = Boolean(on); }
export const santaHatOn = () => SANTA_HAT && holiday;

/** The whole hat, about its base. 1.25 after the first shot: at 1 it read as a hat the car's size,
 *  not an oversized one. */
export const HAT_SCALE = 1.25;
/** Where the hat stands along the car (car-local x, + is the nose), and how far the roof sign moves
 *  forward to make room: from -0.075 to 0.245, which leaves its trim (0.055 to 0.435) 0.04 clear
 *  of the band (front at `HAT_X + BAND_R · HAT_SCALE` = 0.018) and 0.045 inside the roof's front edge. */
export const HAT_X = -0.57;
export const SIGN_FORWARD = 0.32;

export const BAND_R = 0.47;
const BAND_H = 0.2;
const CONE_R = 0.4;
const TIP_R = 0.045;
const POM_R = 0.17;
const RINGS = 8;
const SIDES = 10;
// The cone's spine, a quadratic Bézier in the car's xy plane: up out of the band, then over and down
// behind (-x), so the tip hangs off the back of the hat the way a real one flops.
/** Where the cone starts, inside the band: its base ring dips at most `CONE_R · LEAN_MAX` = 0.1 at
 *  full lean, which keeps it inside the band's 0..0.2. */
export const CONE_BASE = BAND_H * 0.6;
const SPINE = [
  new THREE.Vector3(0, CONE_BASE, 0),
  new THREE.Vector3(0.06, 1.1, 0),
  new THREE.Vector3(-0.75, 0.66, 0),
];
// The tip ends 0.75 behind the band's centre. It ended 0.62 behind in the first cut, which folded
// the drooping tip back into the cone's own back: the probe's winding check caught it as five faces
// whose nearest bit of spine was the tip's rather than their own.

/** A point on the cone's spine at `t` in 0..1 (written into `out`). Exported for the probe. */
export function spineAt(t, out = new THREE.Vector3()) {
  const [a, b, c] = SPINE;
  const u = 1 - t;
  return out.set(
    u * u * a.x + 2 * u * t * b.x + t * t * c.x,
    u * u * a.y + 2 * u * t * b.y + t * t * c.y,
    0,
  );
}
const radiusAt = (t) => TIP_R + (CONE_R - TIP_R) * Math.pow(1 - t, 0.85);

/**
 * The bent cone as a tube of `RINGS` rings round the spine. Each triangle is wound outward by
 * checking it against its own ring centre, rather than trusting the index order to come out right:
 * the ring frame turns through ~140° along the bend, and a hand-written strip is exactly the kind of
 * triangle CLAUDE.md asks to be asserted (tools/probe.mjs does, face by face).
 */
function coneGeometry() {
  const rings = [];
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  const z = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i <= RINGS; i++) {
    const t = i / RINGS;
    spineAt(t, p);
    spineAt(Math.min(1, t + 1e-3), q);
    const tan = q.clone().sub(spineAt(Math.max(0, t - 1e-3), new THREE.Vector3())).normalize();
    const side = new THREE.Vector3(-tan.y, tan.x, 0);
    const r = radiusAt(t);
    const ring = [];
    for (let s = 0; s < SIDES; s++) {
      const a = (s / SIDES) * Math.PI * 2;
      ring.push(p.clone().addScaledVector(side, Math.cos(a) * r).addScaledVector(z, Math.sin(a) * r));
    }
    rings.push({ centre: p.clone(), ring });
  }
  const pos = [];
  const n = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const mid = new THREE.Vector3();
  const tri = (A, B, C, centre) => {
    n.copy(e1.copy(B).sub(A)).cross(e2.copy(C).sub(A));
    mid.copy(A).add(B).add(C).divideScalar(3).sub(centre);
    const [b, c] = n.dot(mid) >= 0 ? [B, C] : [C, B];
    pos.push(A.x, A.y, A.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  for (let i = 0; i < RINGS; i++) {
    const r0 = rings[i];
    const r1 = rings[i + 1];
    const centre = r0.centre.clone().add(r1.centre).multiplyScalar(0.5);
    for (let s = 0; s < SIDES; s++) {
      const s1 = (s + 1) % SIDES;
      tri(r0.ring[s], r0.ring[s1], r1.ring[s1], centre);
      tri(r0.ring[s], r1.ring[s1], r1.ring[s], centre);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/** The fur band, about the hat's base (y = 0 at the band's underside). */
export function santaBandGeometry() {
  // Twelve sides: round enough to read as a band at 11px, few enough to keep the low-poly facets.
  const band = new THREE.CylinderGeometry(BAND_R, BAND_R, BAND_H, 12);
  band.translate(0, BAND_H / 2, 0);
  // Soft round the side, hard at the top edge: 30° between side faces, 90° to the cap.
  return softenNormals(bakeColor(band, color('santaFur')), 50);
}

/** The cone and its pom-pom, about the cone's base (`CONE_BASE`), which is its lean pivot. */
export function santaConeGeometry() {
  const pom = new THREE.IcosahedronGeometry(POM_R, 1);
  const tip = spineAt(1);
  pom.translate(tip.x, tip.y, tip.z);
  // Smooth (Tyler, 2026-12-02: "Render the normals smooth"): 36° between the tube's sides and ~40°
  // across the pom's facets, both inside the 60° crease. Softened apart, before the merge, so the pom
  // does not average into the cone where they meet.
  const parts = [
    softenNormals(bakeColor(coneGeometry(), color('santaHatRed')), 60),
    softenNormals(bakeColor(pom, color('santaFur')), 60),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  merged.translate(0, -CONE_BASE, 0);
  return merged;
}

// The lean: a soft spring toward a target set by the car's acceleration, underdamped so a brake
// throws the tip forward and it swings back past upright before it settles.
const LEAN_PER_ACCEL = 0.018;
const LEAN_MAX = 0.25;
const LEAN_K = 70;
const LEAN_DAMP = 6;
/** The idle sway at a standstill, so a parked hat is still a hat and not a traffic cone. */
const SWAY_AMP = 0.035;
const SWAY_HZ = 0.7;
// The bounce (Tyler, 2026-12-02: "give it a little bounce as the taxi locos or brakes"): a hard
// speed change — Loco's kick (BOOST_KICK, ~75 u/s² on its frame) or a brake (BRAKE 17.5, HARD_BRAKE
// 35) — knocks the whole hat into a squash that springs back past round and rings out, volume
// preserved, standing on its band. Fires on the rising edge past `BOUNCE_AT` and re-arms below
// `BOUNCE_REARM`, so holding the brake is one bounce, not a buzz. A traffic-light stop at BRAKE
// bounces it too, which is the same physics and reads as the same joke.
const BOUNCE_AT = 12;
const BOUNCE_REARM = 6;
const BOUNCE_PER_ACCEL = 0.045;
const BOUNCE_KICK_MAX = 2.6;
const BOUNCE_K = 190;
const BOUNCE_DAMP = 7;
const BOUNCE_MAX = 0.3;

/**
 * Build the hat at `(x, y)` in car-local space — `y` the roof's top face.
 * Returns `{ anchor, meshes, update, settle, state }`.
 */
export function createSantaHat({ x, y }) {
  const anchor = new THREE.Group();
  anchor.name = 'santaHat';
  // 0.02 clear of the roof and its chequer plates, so the band's underside is coplanar with neither.
  anchor.position.set(x, y + 0.02, 0);
  anchor.scale.setScalar(HAT_SCALE);
  // The bounce's squash, about the band's foot, so it stays sat on the roof.
  const body = new THREE.Group();
  anchor.add(body);
  const band = new THREE.Mesh(santaBandGeometry(), propMaterial({ smooth: true }));
  band.name = 'santaHatBand';
  body.add(band);
  const pivot = new THREE.Group();
  pivot.position.y = CONE_BASE;
  body.add(pivot);
  const cone = new THREE.Mesh(santaConeGeometry(), propMaterial({ smooth: true }));
  cone.name = 'santaHatCone';
  pivot.add(cone);
  const meshes = [band, cone];
  for (const mesh of meshes) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Out of the snow cover, like the garland (game/holidaylights.js): the cover picks its faces off
    // the screen-space face normal, so on a smooth cone it laid a patchwork of white facets over the
    // top that undid the soft shading. The hat is half white already.
    mesh.material.userData.snow = false;
    // Every opaque part of the taxi is in the ghost mask, or it occludes the shell's rim (taxi.js).
    addGhostMask(mesh);
  }

  const state = { t: 0, lean: 0, leanV: 0, bounce: 0, bounceV: 0, armed: true, lastSpeed: null };

  function pose() {
    pivot.rotation.set(0, 0, state.lean + SWAY_AMP * Math.sin(state.t * Math.PI * 2 * SWAY_HZ));
    const sy = 1 + state.bounce;
    const sxz = 1 / Math.sqrt(sy);
    body.scale.set(sxz, sy, sxz);
  }

  /** `(dt, speed)` from the traffic write, beside the roof sign's. */
  function update(dt, speed = 0) {
    if (!(dt > 0)) return;
    state.t += dt;
    // Clamped: a crash's one-frame stop is hundreds of u/s².
    const accel = state.lastSpeed === null ? 0 : (speed - state.lastSpeed) / dt;
    state.lastSpeed = speed;
    // Positive about local z leans the top back toward the boot: speeding up leaves it behind.
    const target = THREE.MathUtils.clamp(accel * LEAN_PER_ACCEL, -LEAN_MAX, LEAN_MAX);
    const jolt = Math.abs(accel);
    if (state.armed && jolt > BOUNCE_AT) {
      state.armed = false;
      // Down first: the hat is thrown into the roof, then springs up tall and settles.
      state.bounceV -= Math.min(BOUNCE_KICK_MAX, jolt * BOUNCE_PER_ACCEL);
    } else if (jolt < BOUNCE_REARM) state.armed = true;
    const steps = Math.ceil(dt / (1 / 120));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      state.leanV += (-LEAN_K * (state.lean - target) - LEAN_DAMP * state.leanV) * h;
      state.lean += state.leanV * h;
      state.bounceV += (-BOUNCE_K * state.bounce - BOUNCE_DAMP * state.bounceV) * h;
      state.bounce += state.bounceV * h;
    }
    state.bounce = THREE.MathUtils.clamp(state.bounce, -BOUNCE_MAX, BOUNCE_MAX);
    state.lean = THREE.MathUtils.clamp(state.lean, -LEAN_MAX, LEAN_MAX);
    pose();
  }

  /** Upright and still: shot mode, a run reset. */
  function settle() {
    state.lean = state.leanV = 0;
    state.bounce = state.bounceV = 0;
    state.armed = true;
    state.lastSpeed = null;
    pose();
  }

  pose();
  return { anchor, meshes, update, settle, state };
}
