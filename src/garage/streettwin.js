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
import { SIDE_PIPE, streetParts, STREET } from '../geometry/streettaxi.js';
import { isGhostPart } from '../geometry/ghostoutline.js';
import { PARTS } from '../game/upgrades.js';
import { color } from '../palette.js';
import { FINISH } from '../util/geo.js';
import { mirrorBallMaterial } from '../geometry/mirrorball.js';
import { DISCO_R } from '../geometry/rooftoys.js';
import { createSparkles } from '../game/sparkles.js';
import { closeUpSign, RIM_LAYER, ROOM_LOOKUP, ROOM_FINISH, ROOM_SHINE, ROOM_REFLECT } from './taximid.js';

// Where the motor grows from: the middle of the hole it stands in, on the hood.
const MOTOR_FOOT = new THREE.Vector3(1.17, 1.5, 0);
// The spray comes down past the roof (2.1) to the sills (0.45). The street's paint is a color per
// corner rather than per pixel, so it changes over in one step, half way, behind the spray.
const PAINT_AT = 1.3;
const CORNERS = ['1,1', '1,-1', '-1,1', '-1,-1'];

/**
 * `mid` is the close-up taxi and `kit` its parts, by id. The ones it has no model of are empty groups
 * there: this car draws its own (`taxi.partMesh(id)`) wherever that group has been moved to. Its `setHood`, `setBoot` and `setMud` are
 * passed on to this car as well, and its `sign` becomes this car's.
 *
 * It borrows four things this close that the street has no pixels for (Tyler, 2026-12-24): the room
 * reflected in its glass and chrome, the lit lamps front and back, and the lettered plate.
 */
export function createStreetTwin({ mid, kit }) {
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

  reflectRoom(shell.material, mid.livery);
  // The mirror ball shows the room in its tiles, turns, and throws its stars (`turnDisco`).
  const discoBall = find('taxi-part-disco-ball');
  discoBall.material = mirrorBallMaterial({ room: mid.livery.tRoom });
  const stars = createSparkles({ count: 4, every: 0.3 });
  stars.mesh.visible = false;
  const ballAt = new THREE.Vector3();
  let discoTurn = 0;
  const shined = new WeakSet();
  const shine = () => stand.traverse((o) => {
    if (!o.isMesh || o.material !== shell.material || shined.has(o.geometry)) return;
    shined.add(o.geometry);
    chromed(o.geometry);
  });
  shine();

  // The close-up car's own lamps, moved over: a halogen lens each side (one of which it can smash) and
  // the round red tail lights with their glow. Sized to cover the street's.
  const borrow = (lamp, size, x, y, z) => {
    const socket = new THREE.Group();
    socket.scale.setScalar(size);
    socket.position.set(x, y, z).addScaledVector(lamp.position, -size);
    socket.add(lamp);
    body.add(socket);
  };
  for (const lamp of mid.lamps) borrow(lamp, 1.16, 1.74, 1.25, Math.sign(lamp.position.z) * 0.61);
  for (const lamp of mid.tails) borrow(lamp, 1.23, -1.735, 1.25, Math.sign(lamp.position.z) * 0.61);
  const plateOn = (parent, end, x, y) => {
    const g = new THREE.Group();
    g.scale.set(1, 0.85, 0.85);
    g.position.set(end * x, y, 0);
    mid.plate(g, end, 0, 0);
    parent.add(g);
  };
  plateOn(bumper, 1, 1.915, 0.82);
  plateOn(find('taxi-bumper-rear'), -1, 1.915, 0.82);
  // The bar's plate, and a lit lens on each of its two fog lamps: where `streetBar` puts them.
  plateOn(bar, 1, 2.145, 0.8);
  const fogR = STREET.fog * 0.8;
  const fogGlass = mid.lens(fogR);
  for (const s of [-1, 1]) {
    const g = new THREE.Group();
    const lens = mid.put(mid.dome(fogR, 0.4), fogGlass, g);
    lens.castShadow = false;
    lens.position.set(0.212, 0, 0);
    g.rotation.y = -s * 0.36;
    g.position.set(1.81 + STREET.barOut, 0.82, s * 0.7);
    bar.add(g);
  }

  // What the room tells the close-up car, told to this one too. The bumper it hangs and the lamp it
  // breaks need no telling: `follow` tilts this car's bumper the same way, and the lamp is the same lamp.
  const also = (name, f) => {
    const own = mid[name];
    mid[name] = function both(v) { own.call(this, v); f(v); };
  };
  const { damage } = taxi;
  also('setHood', (a) => damage.setHood(typeof a === 'number' ? a : null));
  also('setBoot', (a) => damage.setBoot(typeof a === 'number' ? a : null));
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
  let fittedParts = {};
  // Where each part the close-up car has no model of stands once it is on.
  const home = new Map();

  return {
    group: stand,
    taxi,
    /** The mirror ball's stars, in the room's own space. */
    stars: stars.mesh,
    /** Turn the ball and its stars on, `face` being the camera's own quaternion. Slower than on the street. */
    turnDisco(dt, face) {
      const on = Boolean(fittedParts.disco) && discoBall.scale.x > 0;
      stars.mesh.visible = on;
      if (!on) return;
      taxi.spinDisco(discoTurn += dt * 0.7);
      discoBall.getWorldPosition(ballAt);
      const radius = DISCO_R * discoBall.getWorldScale(v).x;
      stars.update(dt, { at: ballAt, radius, face, size: 0.75 });
    },
    /** Where the side pipes end and which way they point, for the four flames: two to a pipe. */
    mouths: [-1, 1].flatMap((s) => SIDE_PIPE.mouths.map(([x, out]) => (
      { at: new THREE.Vector3(x, SIDE_PIPE.y, s * out), to: new THREE.Vector3(-1, 0.02, s * Math.tan(SIDE_PIPE.splay)).normalize() }))),
    /** Put this car where the close-up one is, wearing the street's version of whatever it has on. */
    follow(yaw) {
      const block = kit.engine.userData.block;
      const grown = kit.engine.visible ? block.scale.x : 0;
      const on = {
        bar: kit.bar.visible, engine: grown > 0.01, tyres: kit.tyres.visible,
        cham: mid.livery.uStyle.value === 2 && mid.livery.uWipe.value < 0 && mid.livery.uWipeY.value < PAINT_AT,
      };
      const next = Object.fromEntries(PARTS.map(({ id }) => [id, (on[id] ?? kit[id].visible) ? 1 : 0]));
      const key = JSON.stringify(next);
      if (key !== wearing) {
        wearing = key;
        taxi.setParts(next);
        fittedParts = next;
        shell.geometry.setDrawRange(0, bodyOnly);
        for (const w of rears) w.visible = !next.tyres;
        shine();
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
      for (const { id } of PARTS) {
        const mesh = on[id] === undefined && next[id] ? taxi.partMesh?.(id) : null;
        if (!mesh) continue;
        if (!home.has(mesh)) home.set(mesh, mesh.position.clone());
        mesh.position.copy(home.get(mesh)).add(kit[id].position);
        mesh.scale.copy(kit[id].scale);
      }
      kit.tyres.userData.w.forEach((w, i) => {
        fitted[i].mesh.position.z = fitted[i].z + w.position.z - w.userData.home.z;
        fitted[i].mesh.rotation.z = w.rotation.z;
      });

      // The stock bumper hangs while the car is damaged, and is kicked off onto the floor by the bar.
      const old = mid.front;
      const loose = old.position.distanceToSquared(bumperHome) > 1e-6;
      bumper.visible = !next.bar || (loose && mid.frontPlate.parent.visible);
      bumper.rotation.copy(old.rotation);
      bumper.scale.copy(old.scale);
      bumper.position.copy(old.position).sub(v.copy(bumperHome).multiply(old.scale).applyEuler(old.rotation));
    },
  };
}

/** The close-up taxi's glass and chrome (see ROOM_REFLECT, taximid.js), on the street's paint. */
function reflectRoom(material, livery) {
  const was = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}|room`;
  material.onBeforeCompile = (shader, renderer) => {
    was.call(material, shader, renderer);
    Object.assign(shader.uniforms, livery);
    for (const [a, b] of [
      ['void main() {', `${ROOM_LOOKUP}\nvoid main() {\nfloat mud = 0.0; ${ROOM_FINISH}`],
      ['#include <lights_fragment_end>', ROOM_SHINE],
      ['#include <opaque_fragment>', ROOM_REFLECT],
    ]) {
      if (!shader.fragmentShader.includes(a)) throw new Error(`street twin: ${a}`);
      shader.fragmentShader = shader.fragmentShader.replace(a, b);
    }
  };
}

const CHROME = color('bumperChrome').clone();
const WARM = CHROME.clone().lerp(color('partChromeWarm'), STREET.warm);
/** The street's chrome leans warm against the sky it mirrors. In here it has a room to mirror instead. */
function chromed(geometry) {
  const { color: c, aFinish: f } = geometry.attributes;
  const is = (i, k) => Math.abs(c.getX(i) - k.r) + Math.abs(c.getY(i) - k.g) + Math.abs(c.getZ(i) - k.b) < 0.01;
  for (let i = 0; i < c.count; i++) {
    if (is(i, WARM)) { c.setXYZ(i, CHROME.r, CHROME.g, CHROME.b); f.setX(i, FINISH.CHROME); }
  }
  c.needsUpdate = f.needsUpdate = true;
}

