import * as THREE from 'three';
import { propMaterial } from '../util/geo.js';
import { ANKLE, BONES, HEADS, lookDims, peopleGeometry, personSphere } from './people.js';
import * as moves from './blockmoves.js';

const { clamp, lerp } = moves;

/**
 * The skeleton of a block person, and everything that turns a pose into joints.
 *
 * Every person is one `SkinnedMesh` on the same 22 bones, each vertex wholly on one of them, so a
 * whole person is one draw per pass where the old figure was nine and a shadow proxy. Changing who
 * somebody is (`setLook`) swaps the geometry and moves the joints; the mesh, the material and the
 * pipeline stay.
 *
 * Two kinds of pose land on these joints. The new ones (geometry/blockmoves.js) say where hands and
 * feet *are* and `solve` works the elbows and knees out. The game's older ones (geometry/person.js:
 * skating, shooting hoops, the dive, the tumble) write limb angles directly; `begin` clears what a
 * solved pose left behind before one of those and `finish` dresses it afterwards with the parts it
 * never knew about: level feet, a head that looks where it is going, a skirt clear of the knees.
 */

const v = new THREE.Vector3();
const u = new THREE.Vector3();
const w = new THREE.Vector3();
const dir = new THREE.Vector3();
const X = new THREE.Vector3();
const Y = new THREE.Vector3();
const Z = new THREE.Vector3();
const basis = new THREE.Matrix4();
const q = new THREE.Quaternion();
const r = new THREE.Quaternion();
const e = new THREE.Euler();
const local = new THREE.Matrix4();
const ray = new THREE.Ray();
const hit = new THREE.Vector3();
const BODY = new THREE.Box3(new THREE.Vector3(-0.6, 0, -0.45), new THREE.Vector3(0.6, 3, 0.45));

/** Pitch, turn and tilt the way a body does them: turned first, then tipped along its own axes. */
const turn = (out, x, y, z) => out.setFromEuler(e.set(x, y, z, 'YXZ'));

let built = 0;

/**
 * @param parent   the scaled rig group the figure stands in (geometry/person.js)
 * @param batched  bones only, for somebody drawing several people as one mesh (game/neighbors.js)
 */
export function createBlockBody(look, parent, { batched = false } = {}) {
  const J = {};
  for (const name of [...BONES, 'chest', 'bagPivot']) {
    J[name] = new THREE.Bone();
    J[name].name = name;
  }
  const { pelvis, chest, trunk, head, skirt, tail, bagPivot } = J;
  parent.add(pelvis, chest, J.legL, J.legR);
  pelvis.add(skirt);
  chest.add(trunk, head, J.armL, J.armR);
  head.add(tail, J.eyeL, J.eyeR, J.gadgetA, J.gadgetB);
  const SIDES = [['L', -1], ['R', 1]].map(([n, s]) => {
    J[`leg${n}`].add(J[`shin${n}`]);
    J[`shin${n}`].add(J[`foot${n}`]);
    J[`arm${n}`].add(J[`fore${n}`]);
    J[`fore${n}`].add(J[`hand${n}`]);
    return {
      n, s, leg: J[`leg${n}`], shin: J[`shin${n}`], foot: J[`foot${n}`],
      arm: J[`arm${n}`], fore: J[`fore${n}`], hand: J[`hand${n}`], eye: J[`eye${n}`],
      knee: new THREE.Vector3(), ankle: new THREE.Vector3(),
    };
  });
  J.foreL.add(bagPivot);
  bagPivot.add(J.prop);

  const bones = BONES.map((name) => J[name]);
  const mesh = batched ? null : createSkin(peopleGeometry(look), bones, parent);

  const seed = (built++ * 0.618) % 1;
  let S = look;
  let D = lookDims(look);
  let solved = false;
  let mad = 0;
  let open = 1;

  /** Everything back on its hinge. */
  function seat() {
    pelvis.position.set(0, D.hipY, 0);
    pelvis.quaternion.identity();
    chest.position.set(0, D.hipY, 0);
    chest.quaternion.identity();
    trunk.scale.set(1, 1, 1);
    head.position.set(0, D.torso, 0);
    head.quaternion.identity();
    for (const k of SIDES) {
      k.leg.position.set(k.s * D.hipX, D.hipY, 0);
      k.shin.position.set(0, -D.thigh, 0);
      k.foot.position.set(0, -D.shin, 0);
      k.arm.position.set(k.s * D.shoulderX, D.shoulderY, 0);
      k.fore.position.set(0, -D.upper, 0);
      k.hand.position.set(0, -D.fore, 0);
      k.hand.quaternion.identity();
      k.foot.quaternion.identity();
    }
  }

  function place() {
    seat();
    skirt.position.set(0, 0, 0);
    skirt.scale.setScalar(D.skirtLength ? 1 : 1e-3);
    const eyes = D.eyes;
    for (const k of SIDES) k.eye.position.set(k.s * eyes.x + eyes.dx, D.headY + eyes.y, eyes.z);
    if (D.tail) tail.position.set(0, D.headY + D.tail.y, D.tail.z);
    const pins = S.object ? HEADS[S.object].gadgets : null;
    J.gadgetA.position.set(...(pins?.a ?? [0, 0, 0])).y += D.headY;
    J.gadgetB.position.set(...(pins?.b ?? [0, 0, 0])).y += D.headY;
    bagPivot.position.set(0, -D.fore - D.hand * 0.55, 0);
    // The luggage was drawn for a hand 1.25 off the ground (geometry/luggage.js). A short person's is
    // at 0.7 and the case would be half in the pavement, so they carry a smaller one.
    const reach = D.hipY + D.shoulderY - D.upper - D.fore - D.hand * 0.55;
    bagPivot.scale.setScalar(S.sack ? 1 : clamp(reach / 1.25, 0.55, 1.1));
  }

  /**
   * Two bones from `from` to `to`, in the parent's frame. `side` is which way the joint points, and
   * `hinge` +1 for a knee (which folds backwards) and −1 for an elbow. Out of reach, the limb
   * points at it and stops short.
   */
  function reach(upper, lower, a, b, from, to, pole, hinge) {
    dir.subVectors(to, from);
    const L = clamp(dir.length(), Math.abs(a - b) + 0.02, (a + b) * 0.999);
    dir.normalize();
    X.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
    const cosA = clamp((a * a + L * L - b * b) / (2 * a * L), -1, 1);
    // The upper bone runs down its own −Y, off the straight line towards the pole.
    Y.copy(dir).multiplyScalar(-cosA).addScaledVector(X, -Math.sqrt(1 - cosA * cosA));
    Z.copy(X).multiplyScalar(hinge);
    Z.addScaledVector(Y, -Z.dot(Y)).normalize();
    X.crossVectors(Y, Z);
    upper.quaternion.setFromRotationMatrix(basis.makeBasis(X, Y, Z));
    const inside = Math.acos(clamp((a * a + b * b - L * L) / (2 * a * b), -1, 1));
    lower.rotation.set(hinge * (Math.PI - inside), 0, 0);
  }

  /** Put the figure in a pose from geometry/blockmoves.js. */
  function solve(p) {
    solved = true;
    mad = p.mad;
    open = p.open;
    // Drawn with the raised hand on the other side, so everything sideways is mirrored here.
    const ln = p.ln + D.stoop;
    const hp = p.hp - D.stoop * 0.7;
    const hipY = ANKLE + D.leg * (1 - p.cr) + p.y;
    pelvis.position.set(-p.hx, hipY, p.hz);
    turn(pelvis.quaternion, 0, -p.ht, p.sd * 0.8);
    chest.position.copy(pelvis.position);
    turn(chest.quaternion, ln, -p.tw, -p.sd);
    const tall = 1 + p.sq;
    trunk.scale.set(1 - p.sq * 0.55, tall, 1 - p.sq * 0.55);
    head.position.set(0, D.torso * tall, 0);
    turn(q, hp + ln * 0.4, -p.hy - p.tw * 0.4, -p.hr);
    head.quaternion.copy(chest.quaternion).invert().multiply(q);

    for (const k of SIDES) {
      const N = k.n;
      const foot = N.toLowerCase();
      // Arms, in the chest's frame. Folded across, they go round a big front rather than into it.
      k.arm.position.set(k.s * D.shoulderX, D.shoulderY * tall, 0);
      let hx = p[`${N}x`];
      let hy = p[`${N}y`];
      let hz = p[`${N}z`];
      if (D.front && hz > 0) {
        const round = clamp(0.4 - hx, 0, 0.8) / 0.8;
        hz += D.front * 1.1 * round;
        hx *= 1 - 0.35 * round;
        hy += 0.12 * round;
      }
      const span = D.upper + D.fore;
      v.set(k.s * hx, hy, hz);
      if (v.length() > 1) v.normalize();
      v.multiplyScalar(span).add(k.arm.position);
      reach(k.arm, k.fore, D.upper, D.fore, k.arm.position, v, w.set(k.s * 0.7, -0.4, -0.8), -1);
      k.hand.quaternion.identity();

      // Legs, in the rig's.
      k.leg.position.set(k.s * D.hipX, 0, 0).applyQuaternion(pelvis.quaternion).add(pelvis.position);
      v.set(k.s * (D.hipX + p[`${foot}x`] * D.leg), Math.max(ANKLE * 0.8, ANKLE + p.y + p[`${foot}y`] * D.leg), p[`${foot}z`] * D.leg);
      reach(k.leg, k.shin, D.thigh, D.shin, k.leg.position, v, w.set(k.s * D.bow, 0, 1), 1);
      turn(q, p[`${foot}t`], k.s * 0.16, 0);
      k.foot.quaternion.copy(k.leg.quaternion).multiply(k.shin.quaternion).invert().multiply(q);
    }
  }

  /** Before a pose that writes limb angles itself. */
  function begin() {
    if (solved) seat();
    solved = false;
    chest.quaternion.identity();
    mad = 0;
    open = 1;
  }

  /** Where a knee and an ankle are in the rig, whichever kind of pose put them there. */
  function kneeAndAnkle(k) {
    k.knee.set(0, -D.thigh, 0).applyQuaternion(k.leg.quaternion).add(k.leg.position);
    q.copy(k.leg.quaternion).multiply(k.shin.quaternion);
    k.ankle.set(0, -D.shin, 0).applyQuaternion(q).add(k.knee);
  }

  /** Turn a foot flat to the ground under a leg somebody else posed, keeping which way it points. */
  function levelFoot(k) {
    q.copy(k.leg.quaternion).multiply(k.shin.quaternion).invert();
    k.foot.quaternion.copy(q).multiply(turn(r, 0, k.s * 0.16, 0));
  }

  /**
   * After any pose. `feet` is `'flat'` for a figure standing on something, `'loose'` for one in the
   * air. `pitch` is how far the whole figure is tipped forward by whatever carries it.
   */
  function finish({ feet = 'flat', pitch = 0 } = {}) {
    const t = clock();
    if (!solved) {
      const fold = e.setFromQuaternion(chest.quaternion, 'YXZ').x;
      const down = fold + pitch;
      turn(head.quaternion, clamp(-0.65 * down, -0.75, 0.4), 0, 0);
      for (const k of SIDES) {
        if (feet === 'flat') levelFoot(k);
        else turn(k.foot.quaternion, 0.45, k.s * 0.1, 0);
      }
    }
    const nod = e.setFromQuaternion(q.copy(chest.quaternion).multiply(head.quaternion), 'YXZ').x + pitch;
    const running = solved && S.move && chest.quaternion.x > 0.04;
    if (D.skirtLength) hangSkirt(t);
    if (D.tail) {
      // Hangs plumb, never into the back of the head; streams on the move.
      const stream = running ? 0.35 + 0.18 * Math.sin(t * 15 + seed * 6) : 0.05 * Math.sin(t * 2 + seed * 6);
      tail.rotation.set(clamp(stream - nod, -0.04, 1.4), 0, 0.12 * Math.sin(t * 3.1 + seed * 6));
    }
    blink(t);
    if (S.object) gadgets(t);
  }

  /** The hem follows the knees, swings a little behind them, and is always wide enough for both. */
  function hangSkirt() {
    const L = D.skirtLength;
    for (const k of SIDES) kneeAndAnkle(k);
    r.copy(pelvis.quaternion).invert();
    u.set(0, 0, 0);
    for (const k of SIDES) u.add(v.subVectors(k.knee, pelvis.position).applyQuaternion(r));
    // Sat down, the skirt lies along the thighs; otherwise it only leans after them.
    const thighs = Math.atan2(u.z / 2, Math.max(0.05, -u.y / 2));
    const lap = clamp((thighs - 0.7) * 2.5);
    turn(skirt.quaternion, -lerp(clamp(thighs * 0.4, -0.3, 0.3), thighs, lap), 0, 0);
    q.copy(pelvis.quaternion).multiply(skirt.quaternion).invert();
    const { top, hem } = D.skirtHalf;
    const clear = D.legHalf + 0.09;
    let sx = 1;
    let sz = 1;
    for (const k of SIDES) {
      for (const joint of [k.knee, k.ankle]) {
        v.subVectors(joint, pelvis.position).applyQuaternion(q);
        if (joint === k.ankle && -v.y > L) continue;
        const d = clamp(-v.y / L, 0.15, 1);
        sx = Math.max(sx, (Math.abs(v.x) + clear) / lerp(top[0], hem[0], d));
        sz = Math.max(sz, (Math.abs(v.z) + clear) / lerp(top[1], hem[1], d));
      }
    }
    // A long skirt shortens over the ground rather than going into it.
    const fall = lerp(clamp((pelvis.position.y - 0.12) / L, 0.45, 1), 1, lap);
    skirt.scale.set(Math.min(sx, 1.5), fall, lerp(Math.min(sz, 1.9), 1, lap));
  }

  /** Shut for a seventh of a second every couple of seconds, no two people together. */
  function blink(t) {
    const beat = (t * 0.41 + seed * 7) % 1;
    const lid = beat > 0.945 ? Math.max(0.08, Math.abs(beat - 0.9725) / 0.0275) : 1;
    const wide = open > 1.05 ? 1.2 : 1;
    for (const k of SIDES) {
      k.eye.scale.set(wide > 1 ? 1.12 : 1, lid * lerp(wide * Math.min(1, open), 0.62, mad), 1);
      k.eye.rotation.z = k.s * 0.4 * mad;
    }
  }

  function gadgets(t) {
    const { a, b } = HEADS[S.object].gadgets;
    const wag = solved ? chest.quaternion.y * 1.6 : 0;
    if (S.object === 'tv') {
      J.gadgetA.rotation.z = -0.42 + 0.1 * Math.sin(t * 9 + seed) - wag;
      J.gadgetB.rotation.z = 0.42 + 0.1 * Math.sin(t * 9.7 + 1) - wag;
    } else if (S.object === 'cactus') {
      J.gadgetA.scale.setScalar(1 - 0.95 * mad);
      J.gadgetA.rotation.z = -wag;
    } else if (S.object === 'toaster') {
      // Down for a few seconds, then up they come.
      const c = (t * 0.28 + seed) % 1;
      const up = mad > 0.5 ? 0.05 : c < 0.45 ? 0.08 : 0.08 + 0.32 * moves.over((c - 0.45) * 9) * (1 - moves.ease((c - 0.9) * 10));
      J.gadgetA.position.y = D.headY + a[1] - 0.12 + up;
      J.gadgetB.position.y = D.headY + b[1] - 0.12 + up * 0.92;
    } else if (S.object === 'light') {
      // Red on the way to losing patience, green while there is still time.
      J.gadgetA.scale.setScalar(Math.max(1e-3, mad > 0.4 ? 1 : 0));
      J.gadgetB.scale.setScalar(Math.max(1e-3, mad > 0.4 ? 0 : 1));
    }
  }

  /** Keep what hangs from the left hand hanging: undo every turn above it but the way we face. */
  function plumb(facing) {
    q.copy(facing).multiply(chest.quaternion).multiply(J.armL.quaternion).multiply(J.foreL.quaternion);
    r.set(0, facing.y, 0, facing.w);
    if (r.lengthSq() < 1e-6) r.identity(); else r.normalize();
    bagPivot.quaternion.copy(q.invert()).multiply(r);
  }

  function setLook(next) {
    if (next === S) return;
    S = next;
    D = lookDims(next);
    if (mesh) mesh.geometry = peopleGeometry(next);
    place();
    solved = true;   // whatever comes next starts from a clean seat
  }

  place();
  return {
    joints: J, bones, mesh, solve, begin, finish, plumb, setLook, levelFoot: () => levelFoot(SIDES[0]),
    get look() { return S; },
    get dims() { return D; },
    get move() { return S.move; },
  };
}

/** The one mesh of a person, on their bones. */
function createSkin(geometry, bones, parent) {
  const mesh = new THREE.SkinnedMesh(geometry, propMaterial({ smooth: true }));
  mesh.name = 'torso';   // what the rest of the game calls the one mesh of a figure it can count on
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  // Fixed, so it is culled against the sun and the camera like any mesh without three walking the
  // bones to find out how big a person is.
  mesh.boundingSphere = personSphere();
  mesh.bind(new THREE.Skeleton(bones, bones.map(() => new THREE.Matrix4())), new THREE.Matrix4());
  // A box round the body. Three's own skinned raycast tests a sphere it measures once, in whatever
  // pose the figure was in at the time.
  mesh.raycast = (caster, hits) => {
    if (!parent.parent) return;
    local.copy(parent.matrixWorld).invert();
    ray.copy(caster.ray).applyMatrix4(local);
    if (!ray.intersectBox(BODY, hit)) return;
    const point = hit.clone().applyMatrix4(parent.matrixWorld);
    const distance = caster.ray.origin.distanceTo(point);
    if (distance >= caster.near && distance <= caster.far) hits.push({ distance, point, object: mesh });
  };
  return mesh;
}

/** One clock for lids and hair, so nothing has to be told what time it is. */
const clock = () => (typeof performance === 'undefined' ? 0 : performance.now() / 1000);
