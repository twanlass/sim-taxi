import * as THREE from 'three';
import { color } from '../palette.js';
import { CABIN_TOP, CABIN_X, CAR_LEN, CAR_W, carGeometry } from '../sim/traffic.js';
import { CAR_SCALE, SILL_Y, wheelAnchors, wheelGeometry } from '../geometry/wheels.js';
import { shooterGeometry, SHOOTER_EYE } from '../geometry/shooter.js';
import { cloneProp, propMaterial } from '../util/geo.js';
import { alsoWarm } from '../util/warmvariants.js';
import { findRoute, junctionAhead, planOrigin, serviceLaneCost } from './route.js';
import { markOccluder } from './ssao.js';
import { createStarMaterial } from './glint.js';
import { BILLBOARD, VIEW_DIR } from './camera.js';
import { cityNetwork } from '../city/roadnet.js';
import { dirSign, GRID_I, GRID_J, isXAxis, PITCH } from '../city/grid.js';

// The celebrity's photographers (game/specialriders.js, `celeb`). Tyler, on the wave game map: "I
// imagine black cars chasing you and snapping pics (camera flashes)".
//
// **Four black cars in traffic**, guests like the fire engine and the racer (`enterGuest` in
// sim/traffic.js): they queue, they stop at reds when the cross street is busy, they can be rammed
// and wrecked. They mob the star at the kerb first (Tyler, 2027-01-01: "you should have like, 3 or 4 black
// cars chasing you and cameras flashing like crazy"): off screen they come on as the star turns up, and
// lap the block, so the whole crowd is there when the taxi is. Coming on only at the pickup, from a
// screen away, took them ten seconds to arrive, most of the ride. Then they drive at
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
// A photographer leans out of each car's side window with a camera (geometry/shooter.js), on whichever side
// the taxi is, which is what tells these from any other dark car at play zoom. Each car takes an ordinary one's place on the road (`room`).
//
// `paparazzi` keeps them out of the siren's scatter (`clearAhead`): they have no siren, and traffic
// does not pull over for a photographer.

const asked = (typeof location !== 'undefined' ? new URLSearchParams(location.search).get('paparazzi') : null)
  ?? globalThis.process?.env?.PAPARAZZI ?? null;
/** `?paparazzi=classic`: two cars that come on after the pickup, nobody out of the window, single flashes. */
export const PAP_CLASSIC = asked === 'classic';

/** Photographers per celebrity. */
export const PAP_CARS = PAP_CLASSIC ? 2 : 4;
/** Seconds between the celebrity turning up (or, with no wait at the kerb, getting in) and each car coming on. */
export const PAP_STAGGER = PAP_CLASSIC ? [0.4, 1.6] : [0.2, 0.5, 1.5, 3];
/** Share of a chasing cop's speed and pull (`car.chase`, sim/traffic.js). */
export const CHASE_SHARE = 0.7;
/** And while a car has not been near the taxi yet: it arrives, then it tails. */
const HURRY_SHARE = PAP_CLASSIC ? CHASE_SHARE : 1.2;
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
export const CATCH_GIVE = PAP_CLASSIC ? 8 : 4;
/**
 * In range for a picture, in world units, and the seconds between bursts. As far as LOSE_DIST: a car on
 * the taxi's tail is always shooting, and one that has been shaken never is. The pair's range was 16 until 2026-12-26: a
 * car queued at the junction behind a parked taxi sits 18 to 22 off, and 7 of 32 parked rides went 90s
 * without a flash. At 24 none did, and with FLEE_DIST none of the 32 tipped; Loco Mode loses them in
 * 32 of 32 either way, median 12.7s (14.5 at 16). That was 1.5 past a block, on a 22.5 pitch;
 * it keeps that margin, and on the 23.3 one 31 of the same 32 are photographed.
 */
export const SHOOT_DIST = PAP_CLASSIC ? PITCH + 1.5 : LOSE_DIST;
const SHOOT_GAP = PAP_CLASSIC ? [0.35, 0.9] : [0.15, 0.5];
/** Flashes a burst, and the seconds between two of them. */
const BURST = PAP_CLASSIC ? [1, 1] : [2, 4];
const BURST_GAP = 0.12;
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
const FLASH_SIZE = PAP_CLASSIC ? 4 : 5;
// A flashgun is a burst, not a sparkle: the glint's core is a sixth of the quad (GLINT_CORE), and
// forced on at full strength over the taxi at that size it read as a speck. A third, with a halo
// out to most of the quad, is a pop of light.
const FLASH_CORE = [0.34, 0.85, 0.55];
const FLASHES = PAP_CLASSIC ? 6 : 16;
// Where on the car the camera is: out of the window on the taxi's side, at the roof line. Pulled
// toward the lens like the glint (STANDOFF there) so the body does not eat the star.
const FLASH_UP = 1.9;
const FLASH_OUT = 0.9;
const STANDOFF = 1.5;
// What a flash throws on the road: the same star laid flat with no core and all halo.
const POOL_CORE = [0.02, 0.98, 0.8];
const POOL_SIZE = 5.5;
const POOL_LEVEL = 0.55;
const POOL_OUT = 2.2;
const POOL_Y = 0.12;
// How fast the photographer swings round, as a share of the way left a second.
const SHOOTER_TURN = 9;
// The window they are out of, car-local: on the sill, at the flank, with the body tipped this far outward.
// Out of the roof at first; Tyler (2027-01-01): "could we have them leaning out a side window".
const WINDOW_X = CABIN_X - 0.1;
const WINDOW_Y = CABIN_TOP - 0.5;
const WINDOW_Z = CAR_W / 2 - 0.05;
const LEAN = 0.45;
// Ducking in and coming out of the other window: each way takes this long, and only once the subject is this far
// over on the other side, so one dead ahead does not have them hopping from window to window.
const DUCK_TIME = 0.15;
const SIDE_GIVE = 2;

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

  // The body carries its rear wheels only: on every car the front pair steers, so it is meshes of its own.
  const wheelGeo = wheelGeometry();
  const wheelMaterial = propMaterial({ gloss: { geometry: wheelGeo } });
  const fronts = wheelAnchors(CAR_LEN, CAR_W).filter((a) => a.front);

  const shooterGeo = PAP_CLASSIC ? null : shooterGeometry();
  const shooterMaterial = PAP_CLASSIC ? null : propMaterial();

  const rigs = Array.from({ length: PAP_CARS }, (_, n) => {
    const group = new THREE.Group();
    group.name = `paparazzi-${n}`;
    group.scale.setScalar(CAR_SCALE);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    const wheels = fronts.map((at, k) => {
      const wheel = new THREE.Mesh(wheelGeo, wheelMaterial);
      wheel.name = `paparazzi-wheel-${n}-${k}`;
      wheel.position.set(at.x, at.y, at.z);
      wheel.castShadow = true;
      wheel.receiveShadow = true;
      group.add(wheel);
      return wheel;
    });
    let shooter = null;
    if (!PAP_CLASSIC) {
      shooter = new THREE.Mesh(shooterGeo, shooterMaterial);
      shooter.name = `paparazzi-shooter-${n}`;
      shooter.castShadow = true;
      shooter.receiveShadow = true;
      group.add(shooter);
    }
    group.visible = false;
    markOccluder(group);
    scene.add(group);
    return { n, group, mesh, wheels, shooter, aim: 0, side: 1, lean: 0, car: null, due: Infinity, shootIn: 0, burst: 0, leaving: false, offFrame: 0, out: false, wrecked: false, arrived: false, age: 0, lap: 0 };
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
    let pool = null;
    if (!PAP_CLASSIC) {
      const poolMaterial = createStarMaterial('paparazziFlash', POOL_CORE);
      pool = new THREE.Mesh(flashGeometry, poolMaterial);
      pool.name = `paparazzi-flash-pool-${n}`;
      pool.frustumCulled = false;
      pool.renderOrder = 5;
      pool.rotation.x = -Math.PI / 2;
      poolMaterial.visible = false;
      alsoWarm(() => { poolMaterial.visible = true; }, () => { poolMaterial.visible = false; });
      scene.add(pool);
    }
    return { mesh, pool, material: flashMaterial, t: Infinity, tilt: 0.3 + n * 0.35 };
  });
  let nextFlash = 0;

  const state = {
    /** The celebrity they are after, while they are. */
    fare: null,
    /** The celebrity they are round while that one waits at the kerb, and where. */
    stake: null,
    kerb: null,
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
    return (pos, quat, car) => {
      rig.group.position.copy(pos);
      rig.group.quaternion.copy(quat);
      for (const wheel of rig.wheels) wheel.rotation.y = car.wheelAngle;
    };
  }
  function wreckFor(rig) {
    return () => {
      rig.group.updateMatrixWorld(true);
      const shell = rig.group.clone(true);
      shell.traverse((o) => { if (o.isMesh) o.material = cloneProp(o.material); });
      rig.group.matrixWorld.decompose(shell.position, shell.quaternion, shell.scale);
      // Whoever was out of the window has ducked.
      const ducked = shell.children.find((o) => o.name.startsWith('paparazzi-shooter'));
      if (ducked) shell.remove(ducked);
      shell.visible = true;
      rig.group.visible = false;
      return shell;
    };
  }

  /** Bring one car on, off screen and at least a block off. Answers whether it came. */
  function enter(rig) {
    const near = state.stake ? state.kerb : taxi;
    const car = traffic.enterGuest({ x: near.x, z: near.z }, {
      isTruck: false,
      minReach: state.stake ? 0 : ENTER_MIN,
      ...(PAP_CLASSIC ? null : { clearance: ENTER_MIN, tries: 4 }),
      accept: (lane, s) => {
        const at = lane.path.at(s);
        if (seen(at.x, at.z, 3)) return false;
        if (PAP_CLASSIC || state.stake) return true;
        // Coming this way, within 60 degrees: nobody starts by driving off.
        const toX = taxi.x - at.x;
        const toZ = taxi.z - at.z;
        const d = cityNetwork().dirOfLane(lane);
        return dirSign(d) * (isXAxis(d) ? toX : toZ) > 0.5 * Math.hypot(toX, toZ);
      },
    });
    if (!car) return false;
    traffic.wearSkin(car, skinFor(rig), rig.group);
    car.guestWreck = wreckFor(rig);
    car.guestMend = () => { rig.group.visible = true; };
    car.paparazzi = true;
    car.route = [];
    car.chase = state.stake ? 0 : HURRY_SHARE;
    rig.car = car;
    rig.leaving = false;
    rig.offFrame = 0;
    rig.out = true;
    rig.age = 0;
    rig.arrived = false;
    rig.lap = 0;
    rig.burst = 0;
    rig.wrecked = false;
    rig.lean = 0;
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

  /**
   * Round and round the block the celebrity is standing on, a corner apart, at an ordinary car's pace
   * and lights and all. Clockwise from above, which on the right of the road is the lane beside their
   * pavement and nothing but right turns. The block is the one up and left of the junction, or the
   * first one in at the map's edge (fares.js `cornerFor`).
   */
  function circle(rig) {
    const car = rig.car;
    if (car.route?.length) return;
    const { i, j } = state.stake.pickup;
    const di = i === 0 ? 1 : -1;
    const dj = j === 0 ? 1 : -1;
    const ring = [[0, 0], [di, 0], [di, dj], [0, dj]];
    if (di !== dj) ring.reverse();
    const [ci, cj] = ring[(rig.n + rig.lap) % 4];
    rig.lap += 1;
    const route = findRoute(planOrigin(car), { i: i + ci, j: j + cj }, serviceLaneCost);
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
    // Already round the kerb they got in at: the same cars, after the taxi now.
    const here = state.stake === fare;
    state.stake = null;
    state.fare = fare;
    state.behind = 0;
    state.lost = false;
    state.shots = 0;
    rigs.forEach((rig, n) => {
      if (here && rig.car && !rig.leaving) {
        rig.age = 0;
        rig.arrived = false;
        rig.car.aimKey = null;
        rig.car.route = [];
        return;
      }
      if (rig.car) retire(rig);
      rig.out = false;
      rig.wrecked = false;
      rig.due = PAP_STAGGER[n] ?? PAP_STAGGER.at(-1);
    });
  }

  /** A celebrity at the kerb: the photographers turn up round them, before the taxi does. */
  function stakeOut(fare, kerb) {
    state.stake = fare;
    state.kerb = kerb;
    state.lost = false;
    rigs.forEach((rig, n) => {
      if (rig.car) retire(rig);
      rig.out = false;
      rig.wrecked = false;
      rig.due = PAP_STAGGER[n];
    });
  }

  /** The chase is over, one way or another: whoever is out drives off. */
  function stop() {
    state.fare = null;
    state.stake = null;
    for (const rig of rigs) {
      rig.due = Infinity;
      leave(rig);
    }
  }

  /** Keep the camera on whoever it is, however the car under it turns, out of the window on their side. */
  function turnShooter(rig, subject, dt) {
    if (!rig.shooter) return;
    const car = rig.car;
    const toX = subject.x - car.x;
    const toZ = subject.z - car.z;
    // How far over to the car's right (+Z in its own frame) they are.
    const over = toX * Math.sin(car.yaw) + toZ * Math.cos(car.yaw);
    const swap = over * rig.side < (rig.lean > 0 ? -SIDE_GIVE : -1e-6);
    rig.lean = Math.max(0, Math.min(1, rig.lean + (swap ? -dt : dt) / DUCK_TIME));
    if (swap && rig.lean === 0) rig.side = -rig.side;
    const want = Math.atan2(-toZ, toX) - car.yaw;
    const off = Math.atan2(Math.sin(want - rig.aim), Math.cos(want - rig.aim));
    rig.aim += off * Math.min(1, dt * SHOOTER_TURN);
    // Rx(lean) · Ry(aim), three's default order: turned on their own feet, then tipped out of the car.
    rig.shooter.rotation.set(rig.side * LEAN, rig.aim, 0);
    rig.shooter.position.set(WINDOW_X, WINDOW_Y, rig.side * WINDOW_Z);
    rig.shooter.scale.setScalar(Math.max(rig.lean, 1e-3));
  }

  /** Where the camera is, in the car's own space: `SHOOTER_EYE` through the shooter's transform. */
  function eyeOf(rig, out) {
    const tip = rig.side * LEAN;
    const z = -Math.sin(rig.aim) * SHOOTER_EYE.x;
    return out.set(
      WINDOW_X + Math.cos(rig.aim) * SHOOTER_EYE.x,
      WINDOW_Y + SHOOTER_EYE.y * Math.cos(tip) - z * Math.sin(tip),
      rig.side * WINDOW_Z + SHOOTER_EYE.y * Math.sin(tip) + z * Math.cos(tip),
    );
  }
  const eye = new THREE.Vector3();

  function fire(rig) {
    const car = rig.car;
    const flash = flashes[nextFlash];
    nextFlash = (nextFlash + 1) % flashes.length;
    // Out of the window on the side the taxi is on.
    const subject = state.stake ? state.kerb : taxi;
    const toX = subject.x - car.x;
    const toZ = subject.z - car.z;
    const len = Math.hypot(toX, toZ) || 1;
    if (rig.shooter) {
      eyeOf(rig, eye);
      const c = Math.cos(car.yaw);
      const s = Math.sin(car.yaw);
      flash.mesh.position.set(
        car.x + (c * eye.x + s * eye.z) * CAR_SCALE,
        eye.y * CAR_SCALE,
        car.z + (c * eye.z - s * eye.x) * CAR_SCALE,
      );
    } else flash.mesh.position.set(car.x + (toX / len) * FLASH_OUT, FLASH_UP, car.z + (toZ / len) * FLASH_OUT);
    flash.mesh.position.addScaledVector(VIEW_DIR, STANDOFF);
    flash.pool?.position.set(car.x + (toX / len) * POOL_OUT, POOL_Y, car.z + (toZ / len) * POOL_OUT);
    flash.t = 0;
    flash.tilt += 0.9;
    if (state.stake) return;
    state.shots += 1;
    state.shotX = taxi.x;
    state.shotZ = taxi.z;
  }

  const dark = (flash) => {
    flash.material.visible = false;
    if (flash.pool) flash.pool.material.visible = false;
  };
  const spin = new THREE.Quaternion();
  const axis = new THREE.Vector3(0, 0, 1);
  function drawFlashes(dt) {
    for (const flash of flashes) {
      if (flash.t >= FLASH_LIFE) { dark(flash); continue; }
      flash.t += dt;
      const t = flash.t;
      const level = t >= FLASH_LIFE ? 0
        : t < FLASH_PEAK ? t / FLASH_PEAK
          : (1 - (t - FLASH_PEAK) / (FLASH_LIFE - FLASH_PEAK)) ** 2;
      flash.material.visible = level > 0;
      if (flash.pool) {
        flash.pool.material.visible = level > 0;
        flash.pool.scale.setScalar(POOL_SIZE);
        flash.pool.material.uniforms.uStrength.value = level * POOL_LEVEL;
      }
      if (!(level > 0)) continue;
      flash.mesh.quaternion.copy(BILLBOARD).multiply(spin.setFromAxisAngle(axis, flash.tilt));
      flash.mesh.scale.setScalar(FLASH_SIZE * (0.4 + 0.6 * level));
      flash.material.uniforms.uStrength.value = level;
    }
  }

  /**
   * Once a frame. `aboard` is the fare in the taxi (or null): a celebrity starts the chase, anyone
   * else — or nobody — ends it. `waiting` is the celebrity at the kerb, if there is one, and `kerb`
   * where they stand.
   */
  function update(dt, aboard, waiting = null, kerb = null) {
    const celeb = aboard?.special === 'celeb' ? aboard : null;
    const stake = PAP_CLASSIC || celeb ? null : waiting;
    if (celeb && celeb !== state.fare) start(celeb);
    else if (!celeb && state.fare) stop();
    else if (state.stake && !celeb && stake !== state.stake) stop();
    if (stake && stake !== state.stake) stakeOut(stake, kerb);
    const subject = state.stake ? state.kerb : taxi;

    for (const rig of rigs) {
      if (!rig.car && (state.fare || state.stake) && !state.lost) {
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
      if (state.stake) circle(rig);
      else chase(rig);
      const near = Math.hypot(car.x - subject.x, car.z - subject.z);
      rig.age += dt;
      if (near < SHOOT_DIST && !state.stake) rig.arrived = true;
      car.chase = state.stake ? 0 : rig.arrived ? CHASE_SHARE : HURRY_SHARE;
      turnShooter(rig, subject, dt);
      if (!state.stake && !(PAP_CLASSIC ? state.shots : rig.arrived) && rig.age > CATCH_GIVE && !seen(car.x, car.z, 2)) {
        retire(rig);
        rig.due = 0;
        continue;
      }
      rig.shootIn -= dt;
      if (rig.shootIn <= 0) {
        if (rig.burst <= 0) rig.burst = PAP_CLASSIC ? 1 : rng.int(BURST[0], BURST[1]);
        rig.burst -= 1;
        rig.shootIn = rig.burst > 0 ? BURST_GAP : rng.range(SHOOT_GAP[0], SHOOT_GAP[1]);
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
    state.stake = null;
    state.lost = false;
    state.behind = 0;
    for (const rig of rigs) retire(rig);
    for (const flash of flashes) { flash.t = Infinity; dark(flash); }
  }

  return {
    state,
    update,
    reset,
    /** The cars out now, for the tools. */
    cars: () => rigs.map((rig) => rig.car).filter(Boolean),
    /** How many cars' room they take on the road (main.js `applyWorldPressure`). */
    room: () => (PAP_CLASSIC ? 0 : rigs.filter((rig) => rig.car || rig.due < Infinity).length),
    /** True while any car is chasing (not driving off). */
    chasing: () => rigs.some((rig) => rig.car && !rig.leaving),
  };
}
