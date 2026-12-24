// The street's own taxi (geometry/taxi.js) on the garage's lift, in place of the close-up one.
//
// A look test (Tyler, 2026-12-24): the close-up taxi read as a different, more realistic car than the
// one you drive. `?garagetaxi=classic` is the close-up one, untouched.
//
// The close-up car stays where it was, undrawn, and every animation goes on playing on it. This one
// reads the result off it each frame: how far the bar has dropped, how big the motor has grown, where
// a wheel has slid to, how far down the paint has come. So there is one set of moves, not two.
import * as THREE from 'three';
import { createTaxiMesh, TAXI_SCALE } from '../geometry/taxi.js';
import { streetParts } from '../geometry/streettaxi.js';
import { isGhostPart } from '../geometry/ghostoutline.js';
import { TRACKS } from '../game/upgrades.js';
import { closeUpSign, RIM_LAYER } from './taximid.js';

const MAX = Object.fromEntries(TRACKS.map((t) => [t.id, t.cost.length]));
// Where the motor grows from: the middle of the hole it stands in, on the hood.
const MOTOR_FOOT = new THREE.Vector3(1.17, 1.5, 0);
// The spray comes down past the roof (2.1) to the sills (0.45). The street's paint is a color per
// corner rather than per pixel, so it changes over in one step, half way, behind the spray.
const PAINT_AT = 1.3;
const LAMP_HANG = 0.3;
const CORNERS = ['1,1', '1,-1', '-1,1', '-1,-1'];

/**
 * `mid` is the close-up taxi, `kit` its upgrades, `owned()` the level fitted of each part and
 * `ticked(id)` whether the next is being tried on. Its `setHood`, `setBoot`, `setMud` and `setLamp` are
 * passed on to this car as well, and its `sign` becomes this car's.
 */
export function createStreetTwin({ mid, kit, owned, ticked }) {
  const taxi = createTaxiMesh();
  const body = taxi.group;
  const stand = new THREE.Group();
  stand.scale.setScalar(TAXI_SCALE);
  body.scale.setScalar(1);
  stand.add(body);
  const find = (name) => body.getObjectByName(name);

  // Nothing here can hide the car from the player, and both of these would draw in the room's passes.
  const drop = [find('taxi-hit')];
  body.traverse((o) => { if (isGhostPart(o)) drop.push(o); });
  for (const o of drop) o.removeFromParent();

  // The body rides its springs in here and the wheels stay on the plate, so they come off it. The stock
  // back ones are the tail of the shell's own geometry (see `stockRears` in taxi.js).
  const shell = find('taxi-shell');
  const parts = streetParts();
  const hung = (geometry, side) => {
    const w = new THREE.Mesh(geometry, shell.material);
    w.position.set(-parts.axle, parts.wheelR(0), side * parts.wheelZ);
    w.castShadow = w.receiveShadow = true;
    return w;
  };
  const rears = [1, -1].map((side) => hung(parts.wheel(0, side), side));
  const bodyOnly = shell.geometry.attributes.position.count
    - rears.reduce((n, w) => n + w.geometry.attributes.position.count, 0);
  const fitted = mid.anchors.map((a) => {
    const mesh = find(`taxi-part-wheel-${a.front ? 'front' : 'rear'}-${a.z > 0 ? 'right' : 'left'}`);
    return { mesh, front: a.front, z: 0 };
  });
  stand.add(...rears, find('taxi-wheel-right'), find('taxi-wheel-left'),
    ...fitted.filter((w) => !w.front).map((w) => w.mesh));
  for (const w of fitted) w.z = w.mesh.position.z;
  stand.traverse((o) => { if (o.isMesh) o.layers.enable(RIM_LAYER); });

  const bar = find('taxi-part-bar');
  const motor = find('taxi-part-motor');
  const bumper = find('taxi-bumper-front');
  const bumperHome = mid.front.position.clone();

  // What the room tells the close-up car, told to this one too.
  const worn = { bumper: 0 };
  const also = (name, f) => {
    const own = mid[name];
    mid[name] = function both(v) { own.call(this, v); f(v); };
  };
  const { damage } = taxi;
  also('setHood', (a) => damage.setHood(typeof a === 'number' ? a : null));
  also('setBoot', (a) => damage.setBoot(typeof a === 'number' ? a : null));
  also('setBumper', (k) => { worn.bumper = k; });
  also('setLamp', (k) => damage.setLamp(1, -1, k > 0.05 ? LAMP_HANG : null));
  const chips = new Map();
  // Mud on the close-up one's glass; chipped paint here, which is how the street says the same.
  also('setMud', (v) => { for (const c of CORNERS) chips.set(c, v); damage.setWear(chips); });
  mid.sign = closeUpSign(taxi.sign);

  const v = new THREE.Vector3();
  /** Scale and turn `mesh` about `foot`, a point in its own space, and then move it by `y`. */
  const about = (mesh, foot, y = 0) => {
    mesh.position.copy(foot).sub(v.copy(foot).multiply(mesh.scale).applyEuler(mesh.rotation));
    mesh.position.y += y;
  };
  let wearing = '';

  return {
    group: stand,
    taxi,
    /** Where the side pipes end and which way they point, for the flames: four, level 1's doubled up. */
    mouths(level) {
      return [-1, 1].flatMap((s) => [0, 1].map((k) => {
        const j = level > 1 ? k : 0;
        return { at: new THREE.Vector3(-0.51 + j * 0.08, 0.62 - j * 0.15, s * (0.92 + j * 0.02)), to: new THREE.Vector3(-1, 0.02, s * 0.2).normalize() };
      }));
    },
    /** Put this car where the close-up one is, wearing the street's version of whatever it has on. */
    follow(yaw) {
      const own = owned();
      const block = kit.engine.userData.block;
      const grown = kit.engine.visible ? block.scale.x : 0;
      const on = {
        bar: kit.bar.visible, engine: grown > 0.01, tyres: kit.tyres.visible,
        cham: mid.livery.uStyle.value === 2 && mid.livery.uWipe.value < 0 && mid.livery.uWipeY.value < PAINT_AT,
      };
      // Every level has a look of its own on this car, so a tick shows the one being sold.
      const next = {};
      for (const id in on) next[id] = on[id] ? Math.min(MAX[id], Math.max(1, (own[id] || 0) + (ticked(id) ? 1 : 0))) : 0;
      const key = JSON.stringify(next);
      if (key !== wearing) {
        wearing = key;
        taxi.setParts(next);
        shell.geometry.setDrawRange(0, bodyOnly);
        for (const w of rears) w.visible = !next.tyres;
      }
      taxi.updatePaint(yaw);

      stand.position.copy(mid.group.position);
      body.position.copy(mid.chassis.position);
      body.rotation.copy(mid.chassis.rotation);
      bar.position.y = kit.bar.position.y;
      if (next.engine) {
        motor.scale.setScalar(grown);
        motor.rotation.set(block.rotation.x, 0, block.rotation.z);
        about(motor, MOTOR_FOOT, block.position.y - (kit.engine.userData.blockY || 0));
      }
      kit.tyres.userData.w.forEach((w, i) => {
        fitted[i].mesh.position.z = fitted[i].z + w.position.z - w.userData.home.z;
        fitted[i].mesh.rotation.z = w.rotation.z;
      });

      // The stock bumper hangs while the car is damaged, and is kicked off onto the floor by the bar.
      const old = mid.front;
      const loose = old.position.distanceToSquared(bumperHome) > 1e-6;
      damage.setBumper(worn.bumper > 0.5 && !next.bar && !loose ? 1 : 0, 1);
      if (next.bar || loose) bumper.visible = mid.frontPlate.parent.visible && loose;
      bumper.rotation.copy(old.rotation);
      bumper.scale.copy(old.scale);
      bumper.position.copy(old.position).sub(v.copy(bumperHome).multiply(old.scale).applyEuler(old.rotation));
    },
  };
}
