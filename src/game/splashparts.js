import * as THREE from 'three';
import { DISCO_R } from '../geometry/rooftoys.js';
import { dogIdle } from '../geometry/dogears.js';
import { SPIKE_COUNT } from '../geometry/mohawk.js';
import { fezIdle } from '../geometry/fez.js';
import { BOBBLES, bobblesStill } from '../geometry/bobbles.js';
import { createSparkles } from './sparkles.js';
import { jetLit } from './jet.js';
import { PARTS } from './upgrades.js';

/**
 * The shop part the startup screen's taxi comes down wearing (Tyler, 2026-12-27: "drop with a random
 * shop item on each load"). One part, off the shop's own list, so a part added there turns up here by
 * itself, and never the one the last load had. It is only for show: the run still starts in a stock taxi.
 *
 * `?splashpart=<id>` picks one (the ids are `PARTS` in game/upgrades.js), and `?splashpart=classic`
 * is the bare taxi.
 */
export const LAST_KEY = 'simTaxi.splashPart';
const IDS = PARTS.filter((p) => p.built && !p.found).map((p) => p.id);

/** The part for this load, or null for none. `store` may be missing or refuse; then a repeat is possible. */
export function pickSplashPart(search, store = null, random = Math.random) {
  const asked = new URLSearchParams(search).get('splashpart');
  if (asked === 'classic') return null;
  if (IDS.includes(asked)) return asked;
  let last = null;
  try { last = store?.getItem(LAST_KEY) ?? null; } catch { /* storage refused */ }
  const from = IDS.filter((id) => id !== last);
  const id = from[Math.floor(random() * from.length)];
  try { store?.setItem(LAST_KEY, id); } catch { /* storage refused */ }
  return id;
}

const smooth = (u) => { const k = Math.max(0, Math.min(1, u)); return k * k * (3 - 2 * k); };
const RING = [1, 0.5, 0.22];

/**
 * How a part hangs on the car `t` seconds into the timeline: thrown up by the fall, slammed down by the
 * landing and each bounce, dragged back by the launch. Worked out from `t` alone, so a still held at `t`
 * and a live run draw the same thing. `at` is the timeline: `{ from, land, touchdowns, burn, ignite }`.
 *
 * - `up`     0..1, how hard the wind of the fall has hold of it
 * - `ring`   the landings' wobble, + down, 1 at the slam
 * - `drag`   0..1, thrown back by the launch
 * - `hop`    how far something only resting on the car has come off it: 1 at the top of the fall
 * - `look`   0..1, a glance at the camera while the car sits
 * - `punch`  0..1, the glove going out as Loco lights
 */
export function splashPartPose(t, at) {
  const up = t < at.land ? smooth((t - at.from) / 0.16) : Math.exp(-(t - at.land) * 16);
  let ring = 0;
  let hop = t < at.land ? up : 0;
  at.touchdowns.forEach((t0, n) => {
    const s = t - t0;
    if (s < 0) return;
    ring += RING[n] * Math.exp(-s * 5) * Math.sin(s * 21);
    // Still coming down when the car has stopped, then a bounce of its own.
    if (n === 0) hop = Math.max(hop, s < 0.09 ? 1 - (s / 0.09) ** 2 : 0.55 * Math.exp(-(s - 0.09) * 7) * Math.abs(Math.sin((s - 0.09) * 13)));
  });
  const s = t - at.ignite;
  const drag = s < 0 ? 0 : 1 - Math.exp(-s * 10);
  const look = smooth((t - at.touchdowns[1]) / 0.22) * (1 - smooth((t - at.burn) / 0.2));
  let punch = 0;
  if (s >= 0) punch = s < 0.07 ? Math.sin((s / 0.07) * Math.PI / 2) : s < 0.2 ? 1 : Math.max(0, Math.cos(Math.min(1, (s - 0.2) / 0.16) * Math.PI / 2));
  return { up, ring, drag, hop, look, punch };
}

/**
 * Puts `id` on `taxi` (geometry/taxi.js) and answers what moves it: `(t, pose)`, the timeline's time and
 * the car's `splashPose`, every frame. `spin` is how far a burning-out back wheel has turned, in units.
 */
export function wearSplashPart(taxi, id, at) {
  taxi.setParts({ [id]: 1 });
  const part = taxi.partMesh(id);
  const x = part?.position.x ?? 0;
  const y = part?.position.y ?? 0;
  let along = 0;
  let last = null;
  const moves = {
    glove: (p) => taxi.setGlove(p.punch, {
      sway: 0, nod: 0.55 * p.up - 0.45 * p.ring + 0.25 * p.drag, push: 0.3 * p.up + 0.3 * p.ring - 0.12 * p.drag * (1 - p.punch), aim: 0, cock: 0,
    }),
    magnet: (p) => taxi.rockMagnet(0.35 * p.ring + 0.3 * p.drag, 0, 1 + 0.2 * p.up - 0.25 * p.ring),
    // Its seat faces off the back of the car, so back for the seat is forward for the car.
    eject: (p) => taxi.setSeat({ up: 0.4 * p.up - 0.16 * p.ring, lean: 0.12 * p.ring - 0.22 * p.drag, sway: 0, hat: 0 }),
    // Screaming all the way down, a look at whoever is watching, and screaming again as it goes.
    goose: (p) => taxi.poseGoose({
      yaw: -1.25 * p.look, pitch: 1.25 + 0.3 * p.up - 0.12 * p.ring + 0.75 * p.drag,
      neck: 0.68 + 0.5 * p.up - 0.2 * p.ring + 0.12 * p.drag,
      jaw: 0.95 * Math.max(p.up, p.drag), level: 1, head: 1 + 0.45 * p.up + 0.3 * p.drag,
    }),
    // It lights as the plume would, and rocks on its bolts under the landings.
    jet: (p, t) => {
      const { frame, flames } = taxi.jet;
      frame.rotation.z = 0.09 * p.ring + 0.06 * p.drag;
      const lit = jetLit(t - at.ignite, flames.length);
      flames.forEach((m, n) => { m.visible = n === lit?.n; });
      if (lit) flames[lit.n].scale.set(lit.long, lit.wide, lit.wide);
    },
    // The can rocks out of its rack as it lands, and leans back as it burns away. Nothing pours.
    oil: (p) => taxi.poseOil({ tip: Math.min(1, 0.12 * p.up + 0.3 * Math.abs(p.ring) + 0.3 * p.drag) }),
    disco: (p, t) => taxi.spinDisco(t * 2.6),
    // Bolted down, so it only rattles.
    skis: (p) => {
      part.position.y = y + 0.05 * p.hop;
      part.rotation.z = 0.045 * p.ring + 0.03 * p.drag;
    },
    // The halo is on nothing: it is left behind by the fall and the launch, and catches the car up.
    life: (p) => {
      part.position.set(x - 0.5 * p.drag, y + 0.5 * p.up - 0.22 * p.ring, 0);
      part.rotation.z = 0.5 * p.drag + 0.1 * p.ring;
    },
    cham: (p, t, pose) => taxi.updatePaint(pose.yaw + t * 1.1),
    monster: (...args) => moves.tyres(...args),
    tyres: (p, t, pose) => {
      const dt = last === null ? 0 : t - last;
      const rolled = pose.along - along;
      // The back pair spin against the brake through the burnout, and on while they lay rubber.
      const burning = t >= at.burn && t < at.ignite + 0.25;
      taxi.rollWheels(rolled, burning ? Math.max(rolled, 9 * dt) : rolled);
      along = pose.along;
      last = t;
    },
  };
  const hat = (p) => {
    part.position.y = y + 0.42 * p.hop;
    part.rotation.z = 0.12 * p.hop + 0.16 * p.drag;
  };
  // Ears flung up on the way down, and both of them and the tongue out behind as it goes.
  moves.dog = (p, t) => {
    hat(p);
    const { ears, tongue } = dogIdle(t);
    const flap = Math.sin(t * 24);
    ears.forEach((ear, n) => {
      ear.back += 1.5 * p.up - 0.4 * p.ring + (0.95 + 0.08 * flap) * p.drag;
      ear.out += 0.5 * p.up + 0.45 * Math.abs(p.ring) + 0.25 * p.drag;
      ear.tip += 0.3 * p.ring + 0.3 * p.drag * (n ? flap : -flap);
    });
    tongue.back = Math.max(tongue.back, 0.62 * p.up, p.drag);
    tongue.tip += 0.5 * p.ring + 0.3 * p.drag * flap;
    taxi.setDog({ ears, tongue });
  };
  // The hair stands on end on the way down, and is flattened out behind it as it goes.
  moves.mohawk = (p, t) => {
    hat(p);
    taxi.setMohawk(Array.from({ length: SPIKE_COUNT }, (_, n) => ({
      back: -0.18 * p.up + 0.3 * p.ring + (0.8 - 0.035 * n) * p.drag + 0.06 * p.drag * Math.sin(t * 23 - n * 0.9),
      side: 0.22 * p.ring * Math.sin(n * 1.7),
    })));
  };
  // The tassel is up over the hat on the way down, swings round as it lands, and is out behind as it goes.
  moves.fez = (p, t) => {
    hat(p);
    const still = fezIdle(t);
    taxi.setFez({
      yaw: still.yaw + 1.1 * p.ring + (Math.PI - 2.2) * p.drag + 0.14 * p.drag * Math.sin(t * 13),
      lift: still.lift + 1.6 * p.up + 0.5 * Math.abs(p.ring) + (1.1 + 0.12 * Math.sin(t * 21)) * p.drag,
      trail: 0.25 * p.ring,
    });
  };
  // The balls stand out all round on the way down, bounce as it lands, and stream back as it goes.
  moves.sombrero = (p, t) => {
    hat(p);
    const lean = bobblesStill();
    for (let k = 0; k < BOBBLES.count; k++) {
      const a = (k / BOBBLES.count) * Math.PI * 2;
      const out = 1.05 * p.up + 0.45 * Math.abs(p.ring);
      lean[k * 2] = Math.cos(a) * out - (0.85 + 0.1 * Math.sin(t * 19 + k * 1.3)) * p.drag;
      lean[k * 2 + 1] = Math.sin(a) * out + 0.1 * p.drag * Math.sin(t * 15 + k * 2.1);
    }
    taxi.setBobbles(lean);
  };
  const move = moves[id] ?? (PARTS.find((q) => q.id === id)?.spot === 'hat' ? hat : null);
  return (t, pose) => move?.(splashPartPose(t, at), t, pose);
}

/**
 * The long arms of a full-size star here, world units (the street's 4 is for a ball eight pixels across),
 * and how often one pops: quicker than the street's 0.45 s, because the car is only on screen for about 3 s.
 */
const STAR = 2.4;
const STAR_EVERY = 0.3;

/**
 * The mirror ball's stars (game/sparkles.js), the street's own, off the ball as it falls, sits and leaves:
 * `{ mesh, update(t, face) }`, the timeline's time and the camera's quaternion. Stepped by 1/60 at most, so
 * a still held at `t` has the stars a live run would. Call `update` once the car is posed.
 */
export function createSplashStars(taxi, from) {
  const stars = createSparkles({ every: STAR_EVERY });
  const ball = taxi.partMesh('disco').getObjectByName('taxi-part-disco-ball');
  const at = new THREE.Vector3();
  let clock = from;
  stars.mesh.visible = false;
  return {
    mesh: stars.mesh,
    update(t, face) {
      stars.mesh.visible = t > from;
      ball.getWorldPosition(at);
      while (clock < t - 1e-9) {
        const dt = Math.min(1 / 60, t - clock);
        stars.update(dt, { at, radius: DISCO_R, face, size: STAR });
        clock += dt;
      }
    },
  };
}
