import * as THREE from 'three';
import { ROAD_Y } from '../sim/traffic.js';
import { GARAGE_ROOM, PALETTE } from '../palette.js';
import { ROOM_VIEW, createGarageRoom } from '../geometry/garageroom.js';
import { setGhostOutlines } from '../geometry/ghostoutline.js';
import { TAXI_ROCKET_PIPE, TAXI_SCALE, TAXI_SIDE_PIPES } from '../geometry/taxi.js';
import { MAGNET_TIP } from '../geometry/magnet.js';
import { dogIdle } from '../geometry/dogears.js';
import { crestIdle } from '../geometry/mohawk.js';
import { fezIdle } from '../geometry/fez.js';
import { createBobbleSwing } from '../geometry/bobbles.js';
import { BODY_EULER_ORDER } from '../util/geo.js';
import { markEmissive, setEmissiveScale } from './bloom.js';
import { inkAs } from './inkclass.js';
import { billRows } from './garagebill.js';
import { createGarageCards } from './garagecards.js';
import { FALL as WORN, createPartFall } from './partfall.js';
import { STORM, STORM_TIME, createStorm, whirlAt } from './repairstorm.js';
import { REPAIR_ID, replaces, withPart } from './upgrades.js';
import { tap as haptic } from '../util/haptics.js';

/**
 * A visit to the garage: the taxi up on the lift inside, the invoice beside it, and what each part does
 * as it goes on. docs/gameplay.md, "The garage shop".
 *
 * **It is the player's own taxi**, moved here while the city stands still, wearing whatever it has been
 * through. Parts are tried on with the same `setTaxiParts` the street uses, so what is on the lift is
 * exactly what drives out. The room is geometry/garageroom.js, hung over the island at `UP`, and a frame
 * in here is a frame of the game through another camera (`renderFrame` in main.js).
 *
 * `?garageroom=classic` is the page this replaced: a second renderer in a frame of its own, with a
 * close-up car and a realistic light rig (src/garage/). It took 8 s to open the first time and looked
 * like another game.
 *
 * Every animation is a function of the seconds since it began (`TRY`), with nothing kept outside the
 * state it writes, so one can be cut short anywhere, and the native app can run the same numbers
 * (native/RocketRides/Game/GarageRoom.swift).
 */

/** How far over the city the floor is. Above the clouds, and close enough that no float is short of digits. */
export const UP = 220;
/** Where it stands off, and how deep it sees: the city is never inside it. */
const STANDOFF = 60;
const DEPTH = 125;
/** What has to be in the clear beside the invoice, in world units across and up, and its middle's height. */
const FRAME = { wide: 8.4, tall: 7.9, y: 2.95 };
/**
 * The room's sun, high on the right so that the taxi has a lit side and a shaded one, and a low blue fill. Over
 * the camera's shoulder with a fill of 0.95 it lit every face alike: "Lighting is flat; taxi is no longer in focus".
 */
const SUN_FROM = new THREE.Vector3(0.42, 1.25, 0.4).normalize();
const SUN_POWER = 4.4;
const FILL_POWER = 1.3;
/**
 * Half the width of the shadow map in here, round the lift, seen from the lamp: the taxi, the chest and the door. Fitted
 * to the view like the street's it came out 32, and every edge was a saw (Tyler, 2026-12-28: "shadows look pretty bad").
 */
const SHADOW_HALF = 8.5;
/** How bright the sign's light on the walls and the daylight at the door are, and how far each blooms (Tyler, 2026-12-28). */
const GLOW = { sign: 0.8, door: 0.6, signBloom: 16, doorBloom: 6 };
/** The street's bloom is a smudge round a brake light; in here two lamps light the room (Tyler: "need some bloom"). */
const BLOOM = { strength: 0.15, reach: 0.85 };
/** World units in front of and behind the taxi's middle that are sharp, and that are as soft as it gets. */
const FOCUS = { sharp: 2.1, soft: 6.2, size: 0.013 };

const REST = -0.42;       // how the taxi stands when nothing is being shown
const LOW = 0.3;          // the lift down, and up
const HIGH = 1.5;
/** Which way to turn the car to see each part. */
const ANGLE = { bar: -0.55, engine: -0.45, tyres: 0.12, monster: -0.5, glove: -0.8, magnet: 2.5, oil: 2.4, eject: 2.5, spoiler: 2.5, jet: 2.5, goose: -0.4, disco: 2.5, skis: 2.5, siren: -0.6, paint: 2.4, sombrero: -0.4, beanie: -0.4, cowboy: -0.6, dog: -0.6, mohawk: 0.35, fez: 2.2, burger: -0.4, life: -0.4 };
/** Seconds each part takes to go on. */
const TRY = { bar: 0.95, engine: 1.7, tyres: 1.15, monster: 1.15, cham: 1.5, repair: STORM_TIME };
const DROP = 0.95;
const FALL = 0.32;        // of that, the part in the air
/**
 * A part only comes once the car has turned to within this many radians of the side it goes on (Tyler, 2026-12-28:
 * "rotate the camera to it so it can be seen"). They set off together at first, and a part for the back had landed
 * there with the front still showing.
 */
const FACING = 0.45;
/** Once it has landed, the rocket lights and the magnet is switched on: how long after, and how long the fire lasts. */
const LIT = { jet: 0.3, magnet: 0.26, burn: 0.6 };
const PAID_FOR = 1.2;     // how long the stamp stays down
/** And how long after it a page about what was bought comes up: a look at it on the taxi first (Tyler, 2026-12-29:
 * "a little delay between the purchase and this modal"). */
const LESSON_AFTER = 1;
/** Parts paid for together land one after another: the first this long after, and then this far apart. */
const LANDS = { first: 0.2, each: 0.23 };
const IDLE_AFTER = 2.6;   // seconds alone before the lift starts to turn by itself

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (u) => u * u * (3 - 2 * u);
/** Up past 1 and back, once. */
const spring = (u) => (u >= 1 ? 1 : 1 - Math.exp(-6 * u) * Math.cos(u * 11));

/**
 * The chameleon's paint mist: round puffs that swell and shrink away to nothing, solid the whole time. Smoke and
 * dust in here are the street's own (game/dust.js; Tyler, 2026-12-26: "replace this bubble smoke/steam w/ the same
 * stuff from in game"). White, its facets melt into a cloud; in four bright colours over the car they were tried,
 * and read as broken glass.
 */
function createPuffs(mesh, rand) {
  const N = mesh.count;
  const live = Array.from({ length: N }, () => ({ t: 0, life: 0, size: 0, p: new THREE.Vector3(), v: new THREE.Vector3() }));
  const m = new THREE.Matrix4();
  const still = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  let next = 0;
  function add(x, y, z, size, tint, life) {
    const i = next;
    next = (next + 1) % N;
    const o = live[i];
    o.t = 0;
    o.life = life * (0.8 + 0.4 * rand());
    o.size = size * (0.75 + 0.5 * rand());
    o.p.set(x, y, z);
    // Outward from the lift, and up.
    const far = Math.hypot(x, z) || 1;
    o.v.set((x / far) * 0.5 + (rand() - 0.5) * 0.5, 0.5 + rand() * 0.6, (z / far) * 0.5 + (rand() - 0.5) * 0.5);
    mesh.setColorAt(i, tint);
    mesh.instanceColor.needsUpdate = true;
  }
  function update(dt) {
    live.forEach((o, i) => {
      if (o.t >= o.life && o.life > 0) o.life = 0;
      o.t += dt;
      const u = o.life > 0 ? Math.min(1, o.t / o.life) : 1;
      o.p.addScaledVector(o.v, dt);
      o.v.multiplyScalar(Math.exp(-1.6 * dt));
      // Up fast, then away.
      const s = u >= 1 ? 0 : o.size * Math.min(1, u / 0.18) * (1 - Math.max(0, (u - 0.3) / 0.7) ** 1.7);
      mesh.setMatrixAt(i, m.compose(o.p, still, scale.setScalar(s)));
    });
    mesh.instanceMatrix.needsUpdate = true;
  }
  update(0);
  return { add, update };
}

/** Swiped, the taxi coasts (Tyler, 2026-12-28: "less friction so you can get a good spin going"): how fast it runs down, and the most radians a second. */
const SPIN = { drag: 0.7, max: 24 };

export function createGarageVisit({
  scene, sun, hemi, group, taxi, setParts, partMesh, updatePaint, damage, sparks, dust, flame, rideHeight = () => 0, setHeadlights = () => {}, setGlove = () => {}, setDog = () => {}, setMohawk = () => {}, setFez = () => {}, setBobbles = () => {}, testJet = () => {}, testMagnet = () => {},
  setShadowRoom = () => {}, setFocus = () => {}, setBloom = () => {}, glint = null, viewport, insets, cut, rand = Math.random, createMenu = createGarageCards,
}) {
  const room = createGarageRoom();
  room.group.position.y = UP;
  room.group.visible = false;
  // Once, here: three only reads the level again when something else about the mesh has changed.
  for (const [m, scale] of [[room.neon, GLOW.signBloom], [room.street, GLOW.doorBloom]]) setEmissiveScale(markEmissive(m, 'window'), scale);
  inkAs(room.neon, 'card');   // a line down each side of so thin a tube left nothing of it lit
  scene.add(room.group);
  // The repair's cloud.
  const storm = createStorm({ rand });
  storm.group.position.y = UP;
  storm.group.visible = false;
  scene.add(storm.group);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, DEPTH);
  const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

  let visit = null;      // `{ own, offer, health, cash, flat, no, sold }`
  let hooks = null;
  let on = [];           // what is being tried on, in the order it went on: never more than one from the invoice
  let lands = [];        // when each part that was paid for lands on the car, in `clock`'s seconds
  let act = null;        // `{ id, t, from }`: the part going on right now
  let paid = 0;          // seconds the stamp has left
  let cost = 0;          // what it was stamped for
  let owed = null;       // a repair paid for and not done yet
  let clock = 0;
  let leaving = false;
  let lessons = [];      // pages about what was just bought, each `show(parent, { onClose })`, once the cards have landed
  let wait = 0;          // seconds before it comes up
  let page = null;       // the same while it is up
  let rolling = false;
  let idle = 0;
  let dragging = false;
  let last = 0;
  let revs = 0;          // seconds of flame left
  let burn = 0;          // the same for the rocket
  let zapped = -1;       // seconds since the magnet was switched on
  const lift = { h: LOW, v: 0, to: LOW, spin: REST, spinV: 0, pushed: 0, aim: null };
  const body = { sus: 0, susV: 0, pitch: 0, pitchV: 0, air: 0, airV: 0 };
  const balls = { swing: createBobbleSwing(), at: REST, spin: 0, sus: 0 };
  let ride = 0;          // how far up on its wheels the car is drawn, on its way to `rideHeight`
  const was = {
    parent: null, position: new THREE.Vector3(), quaternion: new THREE.Quaternion(),
    sun: new THREE.Vector3(), aim: new THREE.Vector3(), power: 0, fill: 0, tint: new THREE.Color(), sky: new THREE.Color(), ground: new THREE.Color(), outlined: true,
  };
  const moved = [];      // `[object, position]`: what an animation has hold of, and where it lives

  // --- the car's own space, for sparks and smoke
  const at = new THREE.Vector3();
  const world = (x, y, z) => at.set(x, y, z).applyMatrix4(group.matrixWorld);
  const spark = (x, y, z, count, speed = 0, tint = null) => {
    const p = world(x, y, z);
    sparks.burst(p.x, p.y, p.z, rand() * 7, count, speed, { reach: 0.75, lift: 1.3, floor: UP + 0.05, tint });
  };
  /** One puff of the street's own dust. */
  const puff = (x, y, z, scale) => {
    const p = world(x, y, z);
    dust.add(p.x, p.z, rand() * 7, scale, 0.1, null, p.y, 0.4);
  };
  const mist = createPuffs(room.puffs, rand);
  // Parts that wore out over the shift, coming off.
  const RUST = [GARAGE_ROOM.rust, GARAGE_ROOM.rustDark].map((hex) => new THREE.Color(hex));
  const fall = createPartFall({
    group, room: room.group, rand,
    onHit: (p, speed) => {
      for (let k = 0; k < Math.min(5, speed); k++) dust.add(p.x + (rand() - 0.5), p.z + (rand() - 0.5), rand() * 7, 0.5, 0.1, null, UP + 0.15, 0.4);
    },
    onCrumb: (p) => mist.add(p.x, p.y, p.z, 0.11, RUST[Math.floor(rand() * RUST.length)], 0.6),
  });
  /** The car taking a weight: down on its springs, and in the hand by how hard. */
  const bump = (v) => {
    lift.v += v;
    body.susV += v * 0.5;
    if (v <= -1.6) haptic('fit'); else if (v <= -0.8) haptic('fit-light');
  };

  // --- putting a part on
  // Without the part that is waiting for the car to come round to it.
  const wearing = () => on.filter((id) => id !== REPAIR_ID && !(act?.wait && act.id === id)).reduce(withPart, visit.own);
  const wheels = () => {
    const found = [];
    const kind = act?.id === 'monster' ? 'taxi-part-monster-' : 'taxi-part-wheel-';
    group.traverse((o) => { if (o.name.startsWith(kind) && o.userData.side) found.push(o); });
    return found;
  };
  function hold(object) {
    if (object && !moved.some(([o]) => o === object)) moved.push([object, object.position.clone()]);
  }
  const home = (object) => moved.find(([o]) => o === object)[1];
  function letGo() {
    for (const [o, p] of moved) o.position.copy(p);
    moved.length = 0;
  }

  /** Each part's moves, `t` seconds in and `was` the frame before: what to do at a moment is `hit(when)`. */
  const play = {
    drop(id, t, hit) {
      const part = partMesh(id);
      if (!part) return;
      if (hit(0)) hold(part);
      const u = Math.min(1, t / FALL);
      const after = Math.max(0, t - FALL);
      const hop = after < 0.26 ? 0.16 * Math.sin((after / 0.26) * Math.PI) : 0;
      part.position.y = home(part).y + 2.9 * (1 - u * u) + hop;
      if (hit(FALL)) {
        bump(-2.4);
        const { x } = home(part);
        spark(x, home(part).y + 0.1 || 1.8, 0, 26, 4);
      }
      if (hit(FALL + 0.26)) bump(-0.7);
    },
    // The rocket lights, for fun (Tyler, 2026-12-28: "when attaching the rocket give it a quick fire burst out the back").
    jet(id, t, hit) {
      play.drop(id, t, hit);
      if (!hit(FALL + LIT.jet)) return;
      burn = LIT.burn;
      bump(1.5);
      body.pitchV -= 1.1;
      const x = -TAXI_ROCKET_PIPE.back / TAXI_SCALE;
      const y = TAXI_ROCKET_PIPE.height / TAXI_SCALE;
      spark(x - 0.3, y, 0, 18, 5);
      for (let i = 0; i < 8; i++) puff(x - 0.4 - rand() * 1.6, y + (rand() - 0.5) * 0.6, (rand() - 0.5) * 0.9, 0.7);
    },
    // An arc between its tips and the street's blue sparks off them (Tyler, the same evening).
    magnet(id, t, hit) {
      play.drop(id, t, hit);
      if (hit(FALL + LIT.magnet)) zapped = 0;
      for (const when of [0, 0.2]) if (hit(FALL + LIT.magnet + when)) for (const s of [-1, 1]) spark(MAGNET_TIP.x, MAGNET_TIP.y, s * 0.4, when ? 6 : 12, 4, ZAP);
    },
    bar(id, t, hit) {
      const part = partMesh(id);
      if (hit(0)) hold(part);
      const u = Math.min(1, t / FALL);
      const after = Math.max(0, t - FALL);
      const kick = after < 0.22 ? 0.12 * Math.sin((after / 0.22) * Math.PI) : 0;
      part.position.x = home(part).x + 3.2 * (1 - u * u) + kick;
      if (hit(FALL)) {
        bump(-1.6);
        body.pitchV += 0.9;
        for (const s of [-1, 1]) spark(1.8, 0.8, s * 0.5, 16, 5);
      }
    },
    engine(id, t, hit) {
      const part = partMesh(id);
      if (hit(0)) hold(part);
      const u = clamp((t - 0.1) / 0.55, 0, 1);
      part.position.y = home(part).y - 0.85 * (1 - spring(u));
      if (hit(0.12)) {
        bump(-1.8);
        spark(0.95, 1.25, 0, 30, 3);
        for (let i = 0; i < 7; i++) puff(0.9 + (rand() - 0.5) * 0.6, 1.3, (rand() - 0.5) * 0.9, 0.7);
      }
      // And it clears its throat: two barks out of the side pipes.
      for (const when of [0.78, 1.12]) if (hit(when)) { revs = when > 1 ? 0.5 : 0.2; bump(-0.9); body.pitchV -= 0.55; }
    },
    tyres(id, t, hit) {
      const all = wheels();
      if (hit(0)) { all.forEach(hold); bump(1.4); }
      all.forEach((w, i) => {
        const u = clamp((t - 0.06 * i) / 0.42, 0, 1);
        const { side } = w.userData;
        // Its own frame may be a steered wheel's, whose axle is still the car's.
        w.position.z = home(w).z + side * 2.1 * (1 - u * u);
        w.rotation.z = -side * 9 * (1 - u) ** 2;
        if (hit(0.06 * i + 0.42)) {
          bump(-0.8);
          spark((i < 2 ? 1 : -1) * 1.05, 0.6, side * 1, 9, 4);
        }
      });
    },
    monster: (...args) => play.tyres(...args),
    // The car goes round in its own spray, and comes out of it another color. The coat is on from
    // the first frame, so the blend is under the cloud before the cloud has opened.
    cham(id, t, hit) {
      const T = TRY.cham;
      lift.spin = act.from + act.turn * smooth(Math.min(1, t / T));
      lift.spinV = 0;
      const u = t / T;
      if (u < 0.72 && hit.every(0.035)) {
        const hue = MIST[Math.floor(rand() * MIST.length)];
        for (const s of [-1, 1]) {
          const p = world((rand() - 0.5) * 3.6, 0.5 + rand() * 1.1, s * 1.05).sub(room.group.position);
          mist.add(p.x, p.y, p.z, 0.6, hue, 0.55);
        }
      }
      if (hit(T * 0.9)) { bump(-1.2); spark(0, 1.9, 0, 18, 2); }
    },
    // A cartoon fight in a dust cloud: wind up, whirl, and a long ease out that stops on the resting angle.
    repair(id, t, hit) {
      const { turn, speed } = whirlAt(t);
      lift.spin = act.from + act.turn * turn;
      lift.spinV = 0;
      storm.show(t, speed * (act.turn / (STORM.up / 2 + STORM.hold + STORM.down / 3)));
      if (hit(0)) bump(2.6);
      if (t < STORM.up + STORM.hold && hit.every(0.2)) haptic('rattle');
      if (t < STORM.up + STORM.hold && hit.every(0.05)) { body.susV += (rand() - 0.5) * 2.2; body.pitchV += rand() - 0.5; }
      if (hit(STORM.mend)) { damage.preview(true); settle(); }
      if (hit(STORM_TIME)) { bump(-2.4); shine(); }
    },
  };
  /** The star off its fender, as on the way out of the garage. */
  const shine = () => glint?.fire({ dir: ROOM_VIEW, quaternion: camera.quaternion });
  const ZAP = new THREE.Color(PALETTE.magnetZap);
  const MIST = GARAGE_ROOM.mist.map((hex) => new THREE.Color(hex));

  /** How far round there is to go to `lift.aim`, the short way. */
  const toGo = () => Math.atan2(Math.sin(lift.aim - lift.spin), Math.cos(lift.aim - lift.spin));
  function begin(id) {
    act = { id, t: 0, from: lift.spin, turn: 0, wait: false };
    dragging = false;
    if (id === 'cham' || id === REPAIR_ID) {
      // Whole turns, forward, ending on the angle it rests at.
      lift.aim = null;
      const laps = id === 'cham' ? 2 : STORM.laps;
      act.turn = ((((REST - lift.spin) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) + (laps - 1) * Math.PI * 2;
    } else {
      lift.aim = ANGLE[id] ?? REST;
      act.wait = Math.abs(toGo()) > FACING;
    }
    // What came off is off; what goes on is on the car once it has come round (`arrive`).
    setParts(wearing());
  }
  /** The car has come round: on it goes. */
  function arrive() {
    if (!act.wait) return;
    act.wait = false;
    setParts(wearing());
  }
  /** One frame of the part that is going on. Its first frame has to be drawn already in the air. */
  function perform(dt) {
    if (!act) return;
    if (act.wait && lift.aim !== null && Math.abs(toGo()) > FACING) return;
    arrive();
    const { id } = act;
    const length = TRY[id] ?? DROP;
    const before = act.t === 0 ? -1 : act.t;
    act.t = Math.min(length, act.t + dt);
    const { t } = act;
    const hit = (when) => before < when && t >= when;
    hit.every = (step) => Math.floor(Math.max(0, before) / step) !== Math.floor(t / step);
    (play[id] ?? play.drop)(id, t, hit);
    if (t >= length) finish();
  }
  /** The part in its place, however far it had got. */
  function finish() {
    if (!act) return;
    arrive();
    const { id } = act;
    letGo();
    if (id === 'tyres' || id === 'monster') for (const w of wheels()) w.rotation.z = 0;
    if (id === REPAIR_ID) {
      // Only while it is being tried on, or is still to be paid in. Once paid the car really is mended, and a
      // `preview` put on top of that was never taken off: no hit flash and no red pulse for the rest of the run
      // (Tyler, 2027-01-01: "I don't think I ever saw the red flashing health state before wrecking").
      if (owed || on.includes(REPAIR_ID)) damage.preview(true);
      settle();
      if (act.t < STORM_TIME) storm.cut();
    }
    if (act.turn) lift.spin = REST;
    act = null;
    revs = Math.min(revs, 0.3);
  }
  /** With motion turned down it is there at once; a repair is one puff of dust and the star. */
  function still() {
    const { id } = act;
    finish();
    if (id === REPAIR_ID) { storm.cut(true); shine(); }
  }
  /** A repair that was paid for before the car had been seen to. */
  function settle() {
    const pay = owed;
    owed = null;
    pay?.();
  }
  function untick() {
    if (!on.length) return;
    const fixed = on.includes(REPAIR_ID);
    on = [];
    if (fixed) damage.preview(false);
    setParts(visit.own);
    offPuff();
  }
  function offPuff() {
    bump(-1.6);
    for (let k = 0; k < 5; k++) puff((rand() - 0.5) * 3, 0.9 + rand() * 0.6, (rand() - 0.5) * 1.8, 0.65);
  }

  // --- the invoice
  const priceOf = (id) => billRows(visit).find((r) => r.id === id)?.price ?? null;
  const total = () => on.reduce((sum, id) => sum + (priceOf(id) ?? 0), 0);
  function draw() {
    bill.draw({
      rows: billRows({ ...visit, on: on[0] }), no: visit.no, cash: visit.cash, roll: visit.offer.reroll,
      total: paid > 0 ? cost : total(), paid: paid > 0,
    });
  }
  /** Try a part on, or take it off again; `null` takes off whatever is on. */
  function pick(id) {
    if (!visit || leaving || paid > 0 || (id !== null && priceOf(id) === null)) return;
    finish();
    // One thing at a time: whatever else was being tried on comes off for it.
    const again = on.includes(id);
    untick();
    idle = 0;
    if (!again && id !== null) {
      on = [id];
      begin(id);
      if (calm()) still();
    }
    draw();
  }
  /** Try on exactly these, whatever was on before: the deck's way, where any number go on at once. */
  function wear(ids) {
    if (!visit || leaving) return;
    const want = ids.filter((id) => priceOf(id) !== null);
    const added = want.filter((id) => !on.includes(id));
    const off = on.some((id) => !want.includes(id));
    if (!added.length && !off) return;
    finish();
    const fixed = on.includes(REPAIR_ID);
    on = want;
    idle = 0;
    const id = added.at(-1);
    // The dents go inside the cloud, unless something else is going on over the top of it.
    if (id !== REPAIR_ID && fixed !== on.includes(REPAIR_ID)) damage.preview(!fixed);
    if (!added.length) { setParts(wearing()); offPuff(); return; }
    begin(id);
    if (calm()) still();
  }
  function pay() {
    if (!visit || leaving || page || paid > 0 || !on.length) return;
    const sum = total();
    if (sum > visit.cash) { bill.shakeTotal(); return; }
    // Buying is no reason to stop a repair that is still going, or most of them would never be seen.
    const fighting = act?.id === REPAIR_ID;
    if (!fighting) finish();
    const ids = on;
    const parts = ids.filter((id) => id !== REPAIR_ID);
    if (!fighting || act.t >= STORM.mend) hooks.onPay(ids);
    else {
      // Paid for first, and mended inside the cloud.
      if (parts.length) hooks.onPay(parts);
      owed = () => hooks.onPay([REPAIR_ID]);
    }
    if (parts.length < ids.length) visit.health = 1;
    lessons.push(...(hooks.onLesson?.(parts) ?? []));
    for (const id of parts) {
      const old = replaces(visit.own, id);
      if (old) visit.sold = visit.sold.filter((s) => s !== old);
      visit.own = withPart(visit.own, id);
    }
    visit.sold = [...visit.sold, ...ids];
    on = [];
    // The deck throws its cards at the car, and the invoice is stamped once.
    lands = bill.deck ? ids.map((_, i) => clock + LANDS.first + i * LANDS.each) : [];
    cost = sum;
    paid = PAID_FOR;
    wait = LESSON_AFTER;
    const had = visit.cash;
    visit.cash -= sum;
    draw();
    if (sum) bill.spend(had, visit.cash);
    haptic('buy');
    if (!lands.length) { bump(-2.2); spark(0, 1.9, 0, 40, 4); }
  }
  /**
   * Pay for more parts: another four on the invoice, with nothing ticked, or the two in the deck's pack, with
   * what is being tried on left where it is. The native app answers `onReroll` with a promise.
   */
  async function reroll() {
    if (!visit || leaving || paid > 0 || rolling || visit.offer.reroll === null) return;
    const price = visit.offer.reroll;
    if (price > visit.cash) { bill.shakeDice(); return; }
    rolling = true;
    finish();
    if (!bill.deck) untick();
    const mine = visit;
    const next = await hooks.onReroll(price);
    rolling = false;
    if (visit !== mine) return;
    visit.offer = next ?? visit.offer;
    const had = visit.cash;
    visit.cash -= price;
    idle = 0;
    bump(-1.2);
    bill.roll();
    draw();
    bill.spend(had, visit.cash);
  }
  /** The pages about what was just bought, one after another, and then `after`. */
  function teach(after = () => {}) {
    const show = lessons.shift();
    dragging = false;
    page = show(bill.root, { onClose() { page = null; idle = 0; bill.cover?.(null); if (lessons.length) teach(after); else after(); } });
    bill.cover?.(() => page?.tap());
  }
  function leave() {
    if (!visit || leaving || page) return;
    // Out of the door before the cards had landed: it is read on the way.
    if (lessons.length) { teach(leave); return; }
    leaving = true;
    finish();
    bill.away(true);
    lift.to = LOW;
    cut(close);
  }
  const bill = createMenu({
    onPick: pick, onWear: wear, onRoll: reroll, onPay: pay, onExit: leave,
    onDrag(px, held) {
      dragging = held;
      idle = 0;
      if (!held || act?.turn) return;
      lift.aim = null;
      const by = px * 0.009;
      lift.spin += by;
      lift.pushed += by;
    },
  });

  // --- the frame
  function aimCamera() {
    const w = viewport.width();
    const h = viewport.height();
    const clear = bill.place(w, h, insets());
    // Units to a pixel, so the taxi and the ring fit the space beside the paper.
    const frame = bill.frame ?? FRAME;
    const unit = Math.max(frame.wide / clear.w, frame.tall / clear.h);
    camera.left = (-w / 2) * unit; camera.right = (w / 2) * unit;
    camera.top = (h / 2) * unit; camera.bottom = (-h / 2) * unit;
    camera.updateProjectionMatrix();
    camera.position.copy(ROOM_VIEW).multiplyScalar(STANDOFF);
    camera.lookAt(0, 0, 0);
    // Slid sideways and up in its own plane until the lift stands in the middle of that space.
    const dx = (clear.x + clear.w / 2 - w / 2) * unit;
    const dy = (h / 2 - clear.y - clear.h / 2) * unit;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    camera.position.addScaledVector(right, -dx).addScaledVector(up, -dy);
    camera.position.y += UP + frame.y;
    camera.updateMatrixWorld();
  }
  /** The car on the plate, as the springs have it. */
  /** The sombrero's balls, off how the lift turns and what the car lands (geometry/bobbles.js). */
  function swingBalls(dt) {
    const on = act?.id === 'sombrero' ? act.t - FALL : Infinity;
    const was = balls.spin;
    const rate = Math.atan2(Math.sin(lift.spin - balls.at), Math.cos(lift.spin - balls.at)) / Math.max(dt, 0.001);
    balls.spin += (clamp(rate, -9, 9) - balls.spin) * (1 - Math.exp(-dt * 12));
    balls.at = lift.spin;
    const kick = Math.abs(body.susV - balls.sus) * 0.6 + (on >= 0 && on - dt < 0 ? 5 : 0);
    balls.sus = body.susV;
    if (calm()) return;
    // Flung up while the hat falls.
    setBobbles(balls.swing.step(dt, {
      x: 0.03 * Math.sin(clock * 1.7), z: 0.03 * Math.sin(clock * 1.3),
      spin: on < 0 ? 6 : balls.spin, twist: on < 0 ? 0 : (balls.spin - was) / Math.max(dt, 0.001), kick: Math.min(kick, 5),
    }));
  }
  function pose() {
    room.lift.position.y = lift.h;
    room.lift.rotation.y = lift.spin;
    room.lift.visible = group.visible = !storm.hidesTaxi();
    room.ram.scale.y = Math.max(0.02, lift.h - 0.3);
    // On its wheels, whose foot is the group's origin; lower by however far the springs are in.
    group.position.set(0, UP + lift.h + body.air + body.sus + ride, 0);
    group.rotation.set(0, lift.spin, body.pitch, BODY_EULER_ORDER);
    group.updateMatrixWorld(true);
    updatePaint(lift.spin);
  }
  /** The worn parts let go, and the car drops onto what they were covering. */
  function shed() {
    const high = rideHeight();
    fall.release();
    setParts(visit.own);
    body.air += Math.max(0, high - rideHeight());
    ride = rideHeight();
    body.airV = Math.min(body.airV, 0);
    bump(1.2);
    haptic('fit');
  }
  function step(dt) {
    clock += dt;
    // Down on the floor as the black lifts; then a dip, and up it goes with the car leaving the plate at the top.
    const beat = (when) => clock - dt < when && clock >= when;
    if (beat(0.55)) lift.to = 0.2;
    if (beat(0.71)) {
      lift.to = HIGH;
      dust.burst(0, 0, 0, 10, 0.25, { ring: 0.6, y: UP + 0.12 });
    }
    if (beat(0.88) && !calm()) { body.airV = 3; body.pitchV += 0.5; }
    // With something to watch fall off first, the cards wait until it is lying there.
    if (beat(visit.worn.length ? WORN.crumble - 0.35 : 1.35)) bill.away(false);
    if (visit.worn.length && beat(WORN.at)) shed();
    // The sign finds its feet: a flicker, and it holds.
    ride += (rideHeight() - ride) * (1 - Math.exp(-dt * 14));
    const power = clock < 0.25 ? 0.12 : clock < 0.32 ? 0.7 : clock < 0.48 ? 0.16 : 1;
    room.neon.material.color.setScalar(power);
    room.neonWash.material.color.setScalar(power * GLOW.sign);
    for (const m of [room.street, room.daylight]) m.material.color.setScalar(GLOW.door);


    perform(dt);
    // The tongue comes out once the ears have landed.
    if (wearing().dog) setDog(dogIdle(clock, act?.id === 'dog' ? smooth(clamp((act.t - FALL - 0.05) / 0.22, 0, 1)) : 1));
    if (wearing().mohawk) setMohawk(crestIdle(clock, act?.id === 'mohawk' ? act.t - FALL : Infinity));
    if (wearing().fez) setFez(fezIdle(clock, act?.id === 'fez' ? act.t - FALL : Infinity));
    for (const when of lands) if (beat(when)) { bump(-1.8); spark(0, 1.9, 0, 30, 4); }

    const hv = lift.v;
    lift.v += ((lift.to - lift.h) * 80 - lift.v * 5.2) * dt;
    lift.h += lift.v * dt;
    if (body.air > 0 || body.airV) {
      body.airV -= 15 * dt;
      body.air += body.airV * dt;
      if (body.air <= 0) {
        const v = body.airV;
        body.air = 0;
        body.susV += v * 0.8;
        body.pitchV += v * 0.16;
        lift.v += v * 0.35;
        body.airV = v < -1.6 ? -v * 0.34 : 0;
      }
    }
    body.susV += (-body.sus * 150 - body.susV * 5.5 - ((lift.v - hv) / Math.max(dt, 0.001)) * 0.22) * dt;
    body.sus = clamp(body.sus + body.susV * dt, -0.1, 0.24);
    body.pitchV += (-body.pitch * 120 - body.pitchV * 5) * dt;
    body.pitch = clamp(body.pitch + body.pitchV * dt, -0.09, 0.09);

    if (act?.turn) { /* the animation has the lift */ }
    else if (lift.aim !== null) {
      lift.spin += toGo() * Math.min(1, dt * 6);
      lift.spinV = 0;
    } else {
      // Measured by the frame and not by the event: a phone sends its touches 60 to 120 times a second, and
      // counting each as a thirtieth let a swipe go at a quarter of the speed the finger had.
      if (dragging || lift.pushed) lift.spinV += (clamp(lift.pushed / Math.max(dt, 0.001), -SPIN.max, SPIN.max) - lift.spinV) * (1 - Math.exp(-dt * 25));
      else {
        lift.spin += lift.spinV * dt;
        lift.spinV *= Math.exp(-dt * SPIN.drag);
      }
    }
    lift.pushed = 0;
    if (wearing().sombrero) swingBalls(dt);
    // Left alone, it keeps turning, about a minute a lap. Any tap, drag or animation stops it.
    if (act || dragging || leaving || clock < 1.4 || calm()) idle = 0;
    else idle += dt;
    if (idle > IDLE_AFTER) {
      lift.aim = null;
      lift.spin += dt * 0.1 * Math.min(1, (idle - IDLE_AFTER) / 1.5);
    }
    storm.update(dt, { h: lift.h, camera: camera.quaternion, coat: wearing().cham ? GARAGE_ROOM.whirlCham : PALETTE.taxiBody });
    pose();
    fall.update(dt);
    glint?.update(dt);

    // The sim is stopped in here, and the red pulse of a car near its end with it.
    damage.flash(dt);
    // Hurt enough to smoke, unless something is being tried on: the plume stands right where the motor goes.
    // Twice as thick as on the street, where a car this size is 30 px long and the wisps are close together.
    if (visit.health < 1 && !on.length) damage.smoke(dt * 2, visit.health, { x: 0, y: group.position.y, z: 0, yaw: lift.spin });
    revs = Math.max(0, revs - dt);
    flame.update(dt, {
      x: 0, z: 0, yaw: lift.spin, crashed: false, sidePipes: TAXI_SIDE_PIPES,
      shownLift: group.position.y - ROAD_Y, shownPitch: body.pitch,
    }, revs > 0);
    const has = wearing();
    burn = has.jet ? Math.max(0, burn - dt) : 0;
    testJet(dt, burn > 0);
    zapped = has.magnet && zapped >= 0 ? zapped + dt : -1;
    testMagnet(dt, zapped);
    sparks.update(dt);
    dust.update(dt);
    mist.update(dt);

    if (paid > 0) {
      paid -= dt;
      if (paid <= 0) { paid = 0; draw(); }
    }
    // Read once the cards are on the car, the fight over a repair is out of the way and no card is in hand.
    if (lessons.length && !page && paid <= 0 && !act && !leaving && !bill.held?.() && (wait -= dt) <= 0) teach();
    bill.readPad();
  }

  /** Lights, camera and car into the room. */
  function enter() {
    was.position.copy(group.position);
    was.quaternion.copy(group.quaternion);
    was.sun.copy(sun.position);
    was.aim.copy(sun.target.position);
    was.power = sun.intensity;
    was.fill = hemi.intensity;
    was.tint.copy(sun.color);
    was.sky.copy(hemi.color);
    was.ground.copy(hemi.groundColor);
    const reach = sun.position.distanceTo(sun.target.position);
    sun.target.position.set(0, UP, 0);
    sun.position.copy(SUN_FROM).multiplyScalar(reach).add(sun.target.position);
    sun.intensity = SUN_POWER;
    sun.color.set(GARAGE_ROOM.lamp);
    hemi.intensity = FILL_POWER;
    hemi.color.set(GARAGE_ROOM.fill);
    hemi.groundColor.set(GARAGE_ROOM.bounce);
    setFocus(FOCUS, STANDOFF);
    setBloom(BLOOM);
    setShadowRoom(SHADOW_HALF);
    setHeadlights(0);
    // Put away while the car is in here on the game's terms, and it is what the card is selling.
    setGlove(0);
    room.group.visible = true;
    storm.group.visible = true;
    // The outline that shows the car through a building shows it through a cloud of smoke as well.
    was.outlined = group.getObjectByName('ghostRim')?.visible ?? true;
    setGhostOutlines(group, false);
  }
  /** The city's light, focus and outlines as they were. */
  function dayAgain() {
    sun.position.copy(was.sun);
    sun.target.position.copy(was.aim);
    sun.intensity = was.power;
    sun.color.copy(was.tint);
    hemi.intensity = was.fill;
    hemi.color.copy(was.sky);
    hemi.groundColor.copy(was.ground);
    setFocus(null);
    setBloom(null);
    setShadowRoom(null);
    setGhostOutlines(group, was.outlined);
  }
  function close() {
    const { onLeave } = hooks;
    page?.close();
    page = null;
    lessons = [];
    bill.cover?.(null);
    if (on.includes(REPAIR_ID)) damage.preview(false);
    if (on.length) setParts(visit.own);
    on = [];
    lands = [];
    bill.open(false);
    room.group.visible = false;
    storm.clear();
    fall.clear();
    if (visit.worn.length) setParts(visit.own);
    storm.group.visible = false;
    room.lift.visible = group.visible = true;
    glint?.update(10);
    flame.update(10, { x: 0, z: 0, yaw: 0, crashed: true, sidePipes: null }, false);
    testJet(10, false);
    testMagnet(0, -1);
    sparks.update(10);
    dust.update(10);
    mist.update(10);
    group.position.copy(was.position);
    group.quaternion.copy(was.quaternion);
    dayAgain();
    visit = null;
    onLeave();
  }

  return {
    room, camera, bill,
    isOpen: () => visit !== null,
    /**
     * Open on a black screen. `visit` is `{ cash, parts, offer, health, no, flat }`: `parts` the ones fitted
     * and `offer` what is for sale (`offer()` in game/upgrades.js). `onPay(ids)` fires as the stamp comes
     * down, `onReroll(price)` as the dice are rolled and answers with the next offer, `onLeave()` with the
     * screen black again and everything back where it was, and `onLesson(parts)` answers the pages to show about what was just
     * bought, each `show(parent, { onClose })`. `worn` are the ids of parts that wore out over the shift: off the
     * car already in `parts`, and drawn falling off it.
     */
    open({ cash, parts, offer, health, no, flat = null, worn = [] }, on_) {
      if (visit) return;
      hooks = on_;
      visit = { cash, own: { ...parts }, offer, health, no, flat, sold: [], worn };
      on = []; lands = []; act = null; paid = 0; clock = 0; leaving = false; rolling = false; idle = 0; revs = 0; burn = 0; zapped = -1; dragging = false;
      Object.assign(lift, { h: LOW, v: 0, to: LOW, spin: REST, spinV: 0, pushed: 0, aim: null });
      Object.assign(body, { sus: 0, susV: 0, pitch: 0, pitchV: 0, air: 0, airV: 0 });
      enter();
      bill.open(true);
      bill.away(true);
      draw();
      last = 0;
      aimCamera();
      if (worn.length) setParts(worn.reduce(withPart, visit.own));
      ride = rideHeight();
      pose();
      if (worn.length) { fall.load(worn); }
    },
    /** One frame, at time `t` ms: the caller draws the city through `camera` after it. */
    frame(t) {
      const dt = last ? Math.min(0.04, (t - last) / 1000) : 1 / 60;
      last = t;
      aimCamera();
      step(dt);
    },
    /** The page about what was just bought, if one is up. */
    page: () => page,
    /** For the tools: `seconds` of the room in 60ths, without waiting for them. */
    advance(seconds) { for (let i = 0; i < seconds * 60 && visit; i++) step(1 / 60); },
    pick, wear, pay, reroll, leave,
    /** Draw it once unseen, so the visit does not wait for a program: `draw(camera)` is a frame of the game. */
    warm(draw3d) {
      if (visit) return;
      enter();
      aimCamera();
      // The repair's meshes are hidden until one is bought, which would leave their programs for that moment.
      const hidden = [...storm.group.children, fall.pool[0]];
      for (const m of hidden) m.visible = true;
      try { draw3d(camera); } finally {
        for (const m of hidden) m.visible = false;
        storm.group.visible = false;
        room.group.visible = false;
        dayAgain();
      }
    },
    state: () => ({ on: [...on], act: act && { ...act }, lift: { ...lift }, body: { ...body }, storm: storm.state(), fall: fall.state(), visit, paid, clock }),
  };
}
