import * as THREE from 'three';
import { color } from '../palette.js';
import { carGeometry } from '../sim/traffic.js';
import { CAR_SCALE, SILL_Y } from '../geometry/wheels.js';
import { cloneProp, propMaterial } from '../util/geo.js';
import { alsoWarm } from '../util/warmvariants.js';
import { findRoute, junctionAhead, planOrigin, serviceLaneCost } from './route.js';
import { markOccluder } from './ssao.js';
import { createStarMaterial } from './glint.js';
import { BILLBOARD, VIEW_DIR } from './camera.js';
import { GRID_I, GRID_J, PITCH } from '../city/grid.js';

// The celebrity's photographers (game/specialriders.js, `celeb`). Tyler, on the wave game map: "I
// imagine black cars chasing you and snapping pics (camera flashes)".
//
// **Two black cars in traffic**, guests like the fire engine and the racer (`enterGuest` in
// sim/traffic.js): they queue, they stop at reds when the cross street is busy, they can be rammed
// and wrecked. They come on off screen a block or two away as the celebrity gets in, and drive at
// the taxi — the junction it is heading into (`junctionAhead`), re-planned only when that junction
// changes (CLAUDE.md: re-planning every frame stalls a car). Close to the taxi and on screen, they
// fire camera flashes: the garage glint's four-point star (game/glint.js), in white.
//
// **The drive style is losing them.** Every photographer more than LOSE_DIST off the taxi (or
// wrecked) for LOSE_TIME in a row, and the celebrity tips (CELEB_TIP in specialriders.js, paid by
// main.js through `fares.tipAboard`). Then the cars give up, drive off, and are taken off the road
// once they are out of frame — never on screen. Still on your tail at the drop-off: no tip.
//
// They are on `car.chase`, which is what lifts a cop's speed, at CHASE_SHARE of a cop's: quick
// enough to catch a cruising taxi, slow enough that Loco Mode or a run through a red leaves them.
// `paparazzi` keeps them out of the siren's scatter (`clearAhead`): they have no siren, and traffic
// does not pull over for a photographer.

/** Photographers per celebrity. */
export const PAP_CARS = 2;
/** Seconds between the celebrity getting in and each car coming on. */
export const PAP_STAGGER = [0.4, 1.6];
/** Share of a chasing cop's speed and pull (`car.chase`, sim/traffic.js). */
export const CHASE_SHARE = 0.7;
/** World units off the taxi that count as left behind, and for how long all of them have to be. */
export const LOSE_DIST = 30;
export const LOSE_TIME = 2.5;
/**
 * And how far the *taxi* has to have driven from where the last picture was taken. A parked taxi's
 * photographers keep circling, and the lap can take both of them past LOSE_DIST: in the native app on
 * 2026-12-26 one tipped $17 without the taxi ever moving. A block.
 */
export const FLEE_DIST = 20;
/**
 * **They cannot be lost before one of them has taken a picture**: a tail has to have been seen to be
 * shaken. A car this long on the road with no picture taken yet comes on again, nearer, once it is out
 * of frame. Until 2026-12-26 this long out (15s) counted as shaken off instead, and in 72 rides 17 tipped
 * with no car ever within 20 units, 10 of the 24 in a parked taxi.
 */
export const CATCH_GIVE = 8;
/**
 * In range for a picture, in world units, and the seconds between flashes. 16 until 2026-12-26: a
 * car queued at the junction behind a parked taxi sits 18 to 22 off, and 7 of 32 parked rides went 90s
 * without a flash. At 24 none did, and with FLEE_DIST none of the 32 tipped; Loco Mode loses them in
 * 32 of 32 either way, median 12.7s (14.5 at 16). That was 1.5 past a block, on a 22.5 pitch;
 * it keeps that margin, and on the 23.3 one 31 of the same 32 are photographed.
 */
export const SHOOT_DIST = PITCH + 1.5;
const SHOOT_GAP = [0.35, 0.9];
/** How far off the taxi a car may come on, at least — a block, so it arrives rather than appears. */
const ENTER_MIN = 16;
/** Retire a car that has driven off once it has been out of frame this long. */
const OFF_FRAME = 0.5;

// The flash: up fast, gone fast — a strobe, where the glint lingers. Peak radius in world units,
// larger than the glint's 1.7: a strobe has to be seen from across the frame, the glint is a
// close-up. 4 after the headless looks: 1.5 and 2.2 were specks beside a black car, and 3 held at
// its peak read as a glint on the bumper rather than a flashgun.
const FLASH_LIFE = 0.3;
const FLASH_PEAK = 0.04;
const FLASH_SIZE = 4;
// A flashgun is a burst, not a sparkle: the glint's core is a sixth of the quad (GLINT_CORE), and
// forced on at full strength over the taxi at that size it read as a speck. A third, with a halo
// out to most of the quad, is a pop of light.
const FLASH_CORE = [0.34, 0.85, 0.55];
const FLASHES = 6;
// Where on the car the camera is: out of the window on the taxi's side, at the roof line. Pulled
// toward the lens like the glint (STANDOFF there) so the body does not eat the star.
const FLASH_UP = 1.9;
const FLASH_OUT = 0.9;
const STANDOFF = 1.5;

/** The photographers' car: an ordinary car body in black, gloss and all. */
function paparazziGeometry() {
  const geometry = carGeometry();
  const tint = color('paparazziBody');
  const paint = geometry.getAttribute('color');
  for (let i = 0; i < paint.count; i++) {
    paint.setXYZ(i, paint.getX(i) * tint.r, paint.getY(i) * tint.g, paint.getZ(i) * tint.b);
  }
  return geometry;
}

/**
 * @param scene    the scene the cars and flashes are drawn in
 * @param traffic  the sim — `enterGuest`, `wearSkin`, `retireGuest`, `taxi`
 * @param rng      this module's own stream
 * @param seen     `(x, z, margin) => boolean` — on screen, `margin` world units of give (main.js `inShot`)
 * @param onLost   called once, with the fare, when the taxi shakes them off
 */
export function createPaparazzi({ scene, traffic, rng, seen = () => true, onLost = () => {} }) {
  const taxi = traffic.taxi;
  const geometry = paparazziGeometry();
  const material = propMaterial({ gloss: { geometry, floor: SILL_Y } });

  const rigs = Array.from({ length: PAP_CARS }, (_, n) => {
    const group = new THREE.Group();
    group.name = `paparazzi-${n}`;
    group.scale.setScalar(CAR_SCALE);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    group.visible = false;
    markOccluder(group);
    scene.add(group);
    return { group, mesh, car: null, due: Infinity, shootIn: 0, leaving: false, offFrame: 0, out: false, wrecked: false, age: 0 };
  });

  const flashGeometry = new THREE.PlaneGeometry(2, 2);
  const flashes = Array.from({ length: FLASHES }, (_, n) => {
    const flashMaterial = createStarMaterial('paparazziFlash', FLASH_CORE);
    const mesh = new THREE.Mesh(flashGeometry, flashMaterial);
    mesh.name = `paparazzi-flash-${n}`;
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    // Hidden on the material, never on `visible` (bloom.js; game/glint.js does the same).
    flashMaterial.visible = false;
    alsoWarm(() => { flashMaterial.visible = true; }, () => { flashMaterial.visible = false; });
    scene.add(mesh);
    return { mesh, material: flashMaterial, t: Infinity, tilt: 0.3 + n * 0.35 };
  });
  let nextFlash = 0;

  const state = {
    /** The celebrity they are after, while they are. */
    fare: null,
    /** Seconds every photographer has been left behind, toward LOSE_TIME. */
    behind: 0,
    lost: false,
    /** Flashes fired this ride. None yet, and there is nobody to lose. */
    shots: 0,
    /** Where the taxi was in the last picture (FLEE_DIST). */
    shotX: 0,
    shotZ: 0,
  };
  let aimKey = null;

  function skinFor(rig) {
    return (pos, quat) => {
      rig.group.position.copy(pos);
      rig.group.quaternion.copy(quat);
    };
  }
  function wreckFor(rig) {
    return () => {
      rig.group.updateMatrixWorld(true);
      const shell = rig.group.clone(true);
      shell.traverse((o) => { if (o.isMesh) o.material = cloneProp(o.material); });
      rig.group.matrixWorld.decompose(shell.position, shell.quaternion, shell.scale);
      shell.visible = true;
      rig.group.visible = false;
      return shell;
    };
  }

  /** Bring one car on, off screen and at least a block off. Answers whether it came. */
  function enter(rig) {
    const car = traffic.enterGuest({ x: taxi.x, z: taxi.z }, {
      isTruck: false,
      minReach: ENTER_MIN,
      accept: (lane, s) => {
        const at = lane.path.at(s);
        return !seen(at.x, at.z, 3);
      },
    });
    if (!car) return false;
    traffic.wearSkin(car, skinFor(rig), rig.group);
    car.guestWreck = wreckFor(rig);
    car.guestMend = () => { rig.group.visible = true; };
    car.paparazzi = true;
    car.route = [];
    car.chase = CHASE_SHARE;
    rig.car = car;
    rig.leaving = false;
    rig.offFrame = 0;
    rig.out = true;
    rig.age = 0;
    rig.wrecked = false;
    rig.shootIn = rng.range(SHOOT_GAP[0], SHOOT_GAP[1]);
    rig.group.position.set(car.x, 0, car.z);
    rig.group.visible = true;
    return true;
  }

  /** Drive at the junction the taxi is going into; re-plan only when that changes. */
  function chase(rig) {
    const car = rig.car;
    const target = junctionAhead(taxi, 1);
    const key = `${target.i},${target.j}`;
    if (car.route?.length && car.aimKey === key) return;
    car.aimKey = key;
    let route = findRoute(planOrigin(car), target, serviceLaneCost);
    // Already at it: aim one further on, the way the taxi is going.
    if (!route?.length) route = findRoute(planOrigin(car), junctionAhead(taxi, 2), serviceLaneCost);
    if (route?.length) { car.route = route; car.routeConsumed = false; }
  }

  /** Give up: off toward the far corner of the map from the taxi, retired once out of frame. */
  function leave(rig) {
    const car = rig.car;
    if (!car || rig.leaving) return;
    rig.leaving = true;
    car.chase = 0;
    car.route = [];
    if (car.crashed) return;
    const exit = { i: taxi.i > GRID_I / 2 ? 0 : GRID_I, j: taxi.j > GRID_J / 2 ? 0 : GRID_J };
    const route = findRoute(planOrigin(car), exit, serviceLaneCost);
    if (route?.length) { car.route = route; car.routeConsumed = false; }
  }

  function retire(rig) {
    if (rig.car) traffic.retireGuest(rig.car);
    rig.car = null;
    rig.group.visible = false;
    rig.leaving = false;
    rig.due = Infinity;
  }

  /** The celebrity is aboard: the cars are on their way. */
  function start(fare) {
    state.fare = fare;
    state.behind = 0;
    state.lost = false;
    state.shots = 0;
    rigs.forEach((rig, n) => {
      if (rig.car) retire(rig);
      rig.out = false;
      rig.wrecked = false;
      rig.due = PAP_STAGGER[n] ?? PAP_STAGGER.at(-1);
    });
  }

  /** The chase is over, one way or another: whoever is out drives off. */
  function stop() {
    state.fare = null;
    for (const rig of rigs) {
      rig.due = Infinity;
      leave(rig);
    }
  }

  function fire(rig) {
    const car = rig.car;
    const flash = flashes[nextFlash];
    nextFlash = (nextFlash + 1) % flashes.length;
    // Out of the window on the side the taxi is on.
    const toX = taxi.x - car.x;
    const toZ = taxi.z - car.z;
    const len = Math.hypot(toX, toZ) || 1;
    flash.mesh.position.set(car.x + (toX / len) * FLASH_OUT, FLASH_UP, car.z + (toZ / len) * FLASH_OUT)
      .addScaledVector(VIEW_DIR, STANDOFF);
    flash.t = 0;
    flash.tilt += 0.9;
    state.shots += 1;
    state.shotX = taxi.x;
    state.shotZ = taxi.z;
  }

  const spin = new THREE.Quaternion();
  const axis = new THREE.Vector3(0, 0, 1);
  function drawFlashes(dt) {
    for (const flash of flashes) {
      if (flash.t >= FLASH_LIFE) { flash.material.visible = false; continue; }
      flash.t += dt;
      const t = flash.t;
      const level = t >= FLASH_LIFE ? 0
        : t < FLASH_PEAK ? t / FLASH_PEAK
          : (1 - (t - FLASH_PEAK) / (FLASH_LIFE - FLASH_PEAK)) ** 2;
      flash.material.visible = level > 0;
      if (!(level > 0)) continue;
      flash.mesh.quaternion.copy(BILLBOARD).multiply(spin.setFromAxisAngle(axis, flash.tilt));
      flash.mesh.scale.setScalar(FLASH_SIZE * (0.4 + 0.6 * level));
      flash.material.uniforms.uStrength.value = level;
    }
  }

  /**
   * Once a frame. `aboard` is the fare in the taxi (or null): a celebrity starts the chase, anyone
   * else — or nobody — ends it.
   */
  function update(dt, aboard) {
    const celeb = aboard?.special === 'celeb' ? aboard : null;
    if (celeb && celeb !== state.fare) start(celeb);
    else if (!celeb && state.fare) stop();

    for (const rig of rigs) {
      if (!rig.car && state.fare && !state.lost) {
        rig.due -= dt;
        if (rig.due <= 0 && !enter(rig)) rig.due = 0.25;
      }
      const car = rig.car;
      if (!car) continue;
      // Taken off the road from under us (a reset, a wreck cleared away).
      // A wreck counts as shaken off for the rest of the ride.
      if (!traffic.cars.includes(car)) {
        rig.wrecked = !rig.leaving;
        rig.car = null;
        rig.group.visible = false;
        continue;
      }
      if (rig.leaving) {
        rig.offFrame = seen(car.x, car.z, 2) ? 0 : rig.offFrame + dt;
        if (rig.offFrame >= OFF_FRAME) retire(rig);
        continue;
      }
      // One the monster wheels flattened counts as shaken off too, though it is up and after you again.
      if (car.crashed) { rig.wrecked = true; continue; }
      chase(rig);
      const near = Math.hypot(car.x - taxi.x, car.z - taxi.z);
      rig.age += dt;
      if (!state.shots && rig.age > CATCH_GIVE && !seen(car.x, car.z, 2)) {
        retire(rig);
        rig.due = 0;
        continue;
      }
      rig.shootIn -= dt;
      if (rig.shootIn <= 0) {
        rig.shootIn = rng.range(SHOOT_GAP[0], SHOOT_GAP[1]);
        if (near < SHOOT_DIST && seen(car.x, car.z, -1)) fire(rig);
      }
    }

    // Lost them: every car is a long way back or wrecked, for long enough. Only once one has taken
    // a picture (one does for both: waiting on each took Loco Mode a median 27s, not
    // 13) and the taxi has driven off from there: a car comes on a block or more off, often further than LOSE_DIST, and a
    // tail that has not arrived yet cannot be shaken — the first cut paid the tip before either
    // car had been seen. A car still due to come on counts as on your tail for the same reason.
    if (state.fare && !state.lost) {
      const fled = state.shots > 0 && Math.hypot(taxi.x - state.shotX, taxi.z - state.shotZ) > FLEE_DIST;
      const left = rigs.every((rig) => rig.out && (rig.wrecked
        || (rig.car && fled && Math.hypot(rig.car.x - taxi.x, rig.car.z - taxi.z) > LOSE_DIST)));
      state.behind = left ? state.behind + dt : 0;
      if (state.behind >= LOSE_TIME) {
        state.lost = true;
        for (const rig of rigs) leave(rig);
        onLost(state.fare);
      }
    }
    drawFlashes(dt);
  }

  function reset() {
    state.fare = null;
    state.lost = false;
    state.behind = 0;
    for (const rig of rigs) retire(rig);
    for (const flash of flashes) { flash.t = Infinity; flash.material.visible = false; }
  }

  return {
    state,
    update,
    reset,
    /** The cars out now, for the tools. */
    cars: () => rigs.map((rig) => rig.car).filter(Boolean),
    /** True while any car is chasing (not driving off). */
    chasing: () => rigs.some((rig) => rig.car && !rig.leaving),
  };
}
