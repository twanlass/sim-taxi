import * as THREE from 'three';
import { PALETTE, PEOPLE } from '../palette.js';

/**
 * Who the people are, and what they are built out of.
 *
 * A **look** is a plain object: how long the legs are, how wide the chest, what is on the head, which
 * colors. `CAST` holds the named ones, `dealLook(rng)` makes a stranger out of the same parts, and
 * `peopleGeometry(look)` turns either into one merged geometry whose every vertex belongs wholly to
 * one bone (geometry/blockperson.js owns the bones and how they move).
 *
 * One geometry per person rather than a mesh per box: a person here is thirty-odd boxes, and the old
 * figure's nine meshes were already nine draws in each pass.
 *
 * Units are the figure's own, before `PERSON_SCALE`, the same ones geometry/person.js always used:
 * the original figure was 3.24 tall with its hips at 1.15. `leg` is hip to ankle, and the shoe adds
 * `ANKLE` under it.
 */

/** Skeleton order. One order and one length for everybody, so every person shares one pipeline. */
export const BONES = Object.freeze([
  'pelvis', 'trunk', 'head', 'legL', 'legR', 'shinL', 'shinR', 'footL', 'footR',
  'armL', 'armR', 'foreL', 'foreR', 'handL', 'handR', 'eyeL', 'eyeR',
  'skirt', 'tail', 'gadgetA', 'gadgetB', 'prop',
]);
const BONE = Object.fromEntries(BONES.map((name, i) => [name, i]));

/** Ankle to sole. */
export const ANKLE = 0.2;

const MOVE = { bounce: 1, lean: 0.18, sway: 1.2, lift: 1, hop: 1 };
const C = PEOPLE.cast;

// `w`/`d` chest width and depth, `hip` hip width, `belly` how far the shirt pushes out, `thigh` a
// thigh's width where it is not the limb's own. `move` is how this body carries itself: a round
// person's run sways, a tall one's lopes.
//
// Tall was 1.62 in the leg when these were drawn on a page of their own. In the city that stood 3.9
// high, over the taxi's roof sign and into the marker that floats above a rider, hence 1.4.
export const CAST = Object.freeze({
  tall: { ...C.tall, do: 'flat', leg: 1.4, torso: 1.2, arm: 1.2, w: 0.78, d: 0.46, headSize: 0.54, limb: 0.24, move: { ...MOVE, bounce: 0.8, lean: 0.24, sway: 0.7 } },
  big: { ...C.big, do: 'short', leg: 1.12, torso: 1.4, arm: 1.22, w: 1.42, d: 0.82, headSize: 0.62, limb: 0.38, move: { ...MOVE, bounce: 1.2, lean: 0.14, sway: 1.9, hop: 0.5 } },
  round: { ...C.round, do: 'bald', leg: 0.78, torso: 1.12, arm: 0.92, w: 1.16, d: 0.86, belly: 0.3, bow: 0.4, headSize: 0.6, limb: 0.31, move: { ...MOVE, bounce: 1.5, lean: 0.04, sway: 2.6, hop: 0.55 } },
  long: { ...C.long, do: 'long', bareArms: true, leg: 1.18, torso: 1.08, arm: 1.0, w: 0.78, d: 0.46, hip: 1.0, headSize: 0.58, limb: 0.21, move: { ...MOVE, lift: 0.5, lean: 0.2, sway: 1.5 } },
  hijab: { ...C.hijab, do: 'hijab', maxi: true, leg: 1.2, torso: 1.1, arm: 1.0, w: 0.84, d: 0.52, hip: 0.96, headSize: 0.58, limb: 0.24, move: { ...MOVE, lift: 0.5, bounce: 0.6, lean: 0.16, sway: 0.8, hop: 0.8 } },
  gran: { ...C.gran, do: 'bun', skirtLength: 0.72, buttons: true, leg: 0.72, torso: 0.92, arm: 0.82, w: 0.86, d: 0.56, hip: 0.98, headSize: 0.58, limb: 0.23, stoop: 0.24, move: { ...MOVE, lift: 0.5, bounce: 0.6, lean: 0.24, sway: 1.7, hop: 0.45 } },
  afro: { ...C.afro, do: 'afro', bareArms: true, neckline: true, leg: 1.12, torso: 1.08, arm: 1.0, w: 0.86, d: 0.54, hip: 1.22, waist: 0.72, headSize: 0.56, limb: 0.24, thigh: 0.4, move: { ...MOVE, bounce: 1.2, lean: 0.14, sway: 2.3 } },
  turban: { ...C.turban, do: 'turban', leg: 1.22, torso: 1.22, arm: 1.08, w: 1.0, d: 0.56, headSize: 0.58, limb: 0.28, move: { ...MOVE, lean: 0.2, sway: 1, hop: 0.9 } },
  kid: { ...C.kid, do: 'mop', rugby: true, leg: 0.62, torso: 0.78, arm: 0.72, w: 0.68, d: 0.44, headSize: 0.6, limb: 0.21, move: { ...MOVE, bounce: 1.6, lean: 0.26, hop: 1.35 } },
  suit: { ...C.suit, do: 'pony', leg: 1.32, torso: 1.08, arm: 1.05, w: 0.84, d: 0.48, hip: 0.86, headSize: 0.56, limb: 0.22, move: { ...MOVE, bounce: 0.7, lean: 0.2, sway: 1.1, hop: 0.8 } },
  locs: { ...C.locs, do: 'locs', leg: 1.32, torso: 1.16, arm: 1.1, w: 0.94, d: 0.52, headSize: 0.58, limb: 0.27, move: { ...MOVE, bounce: 1.3, lean: 0.12, sway: 1.8, hop: 1.15 } },
  hood: { ...C.hood, do: 'hood', leg: 1.16, torso: 1.2, arm: 1.06, w: 0.92, d: 0.56, headSize: 0.56, limb: 0.3, stoop: 0.1, move: { ...MOVE, bounce: 1.1, lean: 0.1, sway: 1.6, hop: 0.8 } },
  builder: { ...C.builder, do: 'hardhat', leg: 1.1, torso: 1.22, arm: 1.08, w: 1.12, d: 0.62, headSize: 0.58, limb: 0.31, move: { ...MOVE, sway: 1.5, hop: 0.7 } },
  mohawk: { ...C.mohawk, do: 'mohawk', leg: 1.36, torso: 1.06, arm: 1.12, w: 0.74, d: 0.44, headSize: 0.56, limb: 0.2, move: { ...MOVE, bounce: 1.3, lean: 0.3, hop: 1.2 } },
  grandpa: { ...C.grandpa, do: 'cap', leg: 0.92, torso: 1.12, arm: 0.98, w: 0.92, d: 0.6, belly: 0.1, headSize: 0.6, limb: 0.26, stoop: 0.3, move: { ...MOVE, bounce: 0.5, lean: 0.2, sway: 1.4, hop: 0.35 } },
  expecting: { ...C.expecting, do: 'bob', leg: 1.06, torso: 1.08, arm: 1.0, w: 0.82, d: 0.5, belly: 0.4, hip: 0.96, headSize: 0.57, limb: 0.23, move: { ...MOVE, bounce: 0.6, lean: 0, sway: 2.2, hop: 0.35 } },
  chef: { ...C.chef, do: 'chef', leg: 0.98, torso: 1.2, arm: 1.0, w: 1.12, d: 0.72, belly: 0.2, headSize: 0.6, limb: 0.31, move: { ...MOVE, bounce: 1.3, lean: 0.08, sway: 2.1, hop: 0.6 } },
});
export const CAST_IDS = Object.freeze(Object.keys(CAST));

/**
 * People with something else for a head. Kept rare on purpose (Tyler, 2026-12-26): one on a corner
 * is something you spot, ten are a costume party. The celebrity is always the TV and the thrill
 * seeker always the toaster (game/specialriders.js), so the head is also how you find them; the
 * other two turn up now and then.
 *
 * A fish tank and a coffee cup were drawn too and left out: at a rider's size on a phone one is a
 * gray box and the other a white one.
 */
export const OBJECT_HEADS = Object.freeze({
  tv: { ...C.tv, object: 'tv', leg: 1.18, torso: 1.12, arm: 1.08, w: 0.9, d: 0.52, limb: 0.26, move: { ...MOVE, bounce: 0.8, lean: 0.14, sway: 0.9, hop: 0.8 } },
  cactus: { ...C.cactus, object: 'cactus', leg: 0.92, torso: 1.12, arm: 0.95, w: 1.0, d: 0.7, belly: 0.18, limb: 0.29, move: { ...MOVE, lean: 0.06, sway: 2, hop: 0.6 } },
  toaster: { ...C.toaster, object: 'toaster', leg: 1.02, torso: 1.02, arm: 0.98, w: 0.86, d: 0.54, limb: 0.25, move: { ...MOVE, bounce: 1.5, lean: 0.16, sway: 1.5, hop: 1.1 } },
  light: { ...C.light, object: 'light', leg: 1.1, torso: 1.1, arm: 1.08, w: 0.94, d: 0.52, limb: 0.27, move: { ...MOVE, bounce: 0.8, lean: 0.12, sway: 0.8, hop: 0.7 } },
});
/** The two an ordinary stranger can turn out to be. */
const STRANGE = ['cactus', 'light'];

/** The bank robber: a mask right round the head, a cap, and the sack that says why. */
export const ROBBER = Object.freeze({ ...C.robber, do: 'robber', sack: C.robber.sack, sackSize: 1, leg: 1.1, torso: 1.16, arm: 1.04, w: 0.98, d: 0.56, headSize: 0.6, limb: 0.27, move: { ...MOVE, lean: 0.26 } });

/** Santa: the round one, in the Snow Day's own colors. */
export const SANTA = Object.freeze({
  skin: PEOPLE.skin[1], hair: PALETTE.santaFur, beard: PALETTE.santaFur, top: PALETTE.santaRed, belt: PALETTE.santaBelt,
  legs: PALETTE.santaRed, shoe: PALETTE.santaBelt, sack: PALETTE.santaSack, sackSize: 1.35, do: 'santa',
  leg: 0.94, torso: 1.24, arm: 1.04, w: 1.24, d: 0.84, belly: 0.26, headSize: 0.62, limb: 0.33, move: { ...MOVE, bounce: 1.2, lean: 0.06, sway: 2 },
});

// The build everything that has to put a hand on a ball or a foot on a deck is measured against: hips,
// shoulders and arms where the original figure had them, so `handAt`, `dribblePose`, `footAt` and the
// skaters' stances (geometry/person.js) stay true to the inch.
const STANDARD = {
  leg: 0.95, torso: 1.31, arm: 0.88, upper: 0.5, w: 1.1, d: 0.56, shoulderX: 0.72, shoulderY: 1.1, hipX: 0.26,
  headSize: 0.58, limb: 0.28, move: MOVE,
};

/** A look on the standard build, dressed by the options `createPerson` has always taken. */
export function standardLook({
  body, legs, hair, hat = null, hatKind = 'hardhat', hairdo = null, skirt = false, earmuffs = null,
  skin = null, shoe = null, shorts = false, tone = 0,
}) {
  const s = skin ?? PEOPLE.skin[(tone * 4 + 2) % PEOPLE.skin.length];
  const style = { long: 'long', ponytail: 'pony' }[hairdo] ?? hairdo ?? ['short', 'flat', 'mop'][tone % 3];
  return {
    ...STANDARD, skin: s, hair, top: body, legs, shoe: shoe ?? PEOPLE.shoe[tone % PEOPLE.shoe.length],
    do: hat ? hatKind : style, hat, cap: hat, dress: skirt ? body : null, skirtLength: 0.34, earmuffs, shorts,
  };
}

/** Somebody new, out of the same parts. `object` forces an object head. */
export function dealLook(rng, { object = null } = {}) {
  const P = PEOPLE;
  const base = CAST[rng.pick(CAST_IDS)];
  const tone = rng.int(0, P.skin.length - 1);
  const look = { ...base, skin: P.skin[tone] };
  const bareLegs = base.legs === base.skin;
  const oneCloth = base.legs === base.top;
  if (bareLegs) look.legs = look.skin;
  else if (oneCloth && !look.maxi) look.legs = look.top = rng.pick(P.suit);
  else if (!look.maxi) look.legs = rng.pick(P.legs);
  if (look.lapel) look.lapel = P.cast.suit.lapel;
  if (!oneCloth) {
    look.top = rng.pick(P.top);
    if (base.dress === base.top) look.dress = look.top;
  }
  if (look.check) look.check = rng.pick(P.top.filter((c) => c !== look.top));
  if (look.stripe) look.stripe = rng.pick(P.top.filter((c) => c !== look.top));
  look.shoe = rng.pick(P.shoe);
  const hair = tone >= P.deepSkinFrom ? rng.pick(P.hair.slice(0, 2)) : rng.pick(P.hair);
  look.hair = { hijab: rng.pick(P.hijab), turban: rng.pick(P.turban), mohawk: rng.pick(P.mohawk) }[look.do] ?? hair;
  // Beards go with the hair on the head, except under a turban, where that color is the cloth.
  if (look.beard) look.beard = hair;
  if (look.tash) look.tash = hair;
  look.leg *= rng.range(0.94, 1.04);
  look.torso *= rng.range(0.97, 1.03);
  if (!object) return look;
  const head = OBJECT_HEADS[object];
  Object.assign(look, { object, do: null, beard: null, tash: null, glasses: null, pack: null, stoop: 0 });
  if (object === 'cactus') { look.skin = head.skin; if (bareLegs) look.legs = head.skin; }
  // The traffic light is the tallest head by a third; on a tall body it reaches the marker overhead.
  if (object === 'light') look.leg = Math.min(look.leg, 1.1);
  return look;
}

/**
 * A pack of strangers that hands them out one at a time and starts again when it runs dry. Dealt
 * once rather than per rider, so a spawn mid-run never builds geometry or uploads a buffer twice,
 * and nothing has to be freed. One in `strange` has an object head.
 */
export function createLookDeck(rng, size, { strange = 25 } = {}) {
  const deck = Array.from({ length: size }, (_, i) => dealLook(rng, {
    object: strange && i % strange === strange - 1 ? STRANGE[Math.floor(i / strange) % STRANGE.length] : null,
  }));
  for (let i = deck.length - 1; i > 0; i--) {
    const j = rng.int(0, i);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  let at = 0;
  return { next: () => deck[at++ % deck.length], looks: deck };
}

// ---------------------------------------------------------------- where the joints are

/** Joint positions for a look, all in figure units. */
export function lookDims(S) {
  const L = S.leg + ANKLE;
  const headHeight = S.object ? HEADS[S.object].height : S.headSize * 1.06;
  const upper = S.upper ?? S.arm / 2;
  const hand = Math.max(0.25, S.limb * 1.05);
  return {
    leg: S.leg, hipY: L, thigh: L / 2, shin: L / 2 - ANKLE,
    hipX: S.hipX ?? (S.hip || S.w) * 0.26,
    torso: S.torso, shoulderX: S.shoulderX ?? S.w / 2 + S.limb * 0.48, shoulderY: S.shoulderY ?? S.torso * 0.84,
    upper, fore: S.arm - upper, hand,
    headY: headHeight / 2 + 0.03, headHeight,
    bow: S.bow ?? 0.12, stoop: S.stoop ?? 0,
    // How far folded arms have to go round the front of this body.
    front: (S.belly || 0) + Math.max(0, S.d - 0.55),
    skirtLength: S.dress ? S.leg * (S.maxi ? 0.86 : S.skirtLength ?? 0.46) : 0,
    skirtHalf: S.dress ? skirtHalves(S) : null, legHalf: (S.thigh || S.limb * 1.28) / 2,
    eyes: eyePlace(S), tail: TAILS[S.do] ? TAILS[S.do](S.headSize) : null,
  };
}

const hipWidth = (S) => S.hip || S.w * 0.9;
/** Half width and depth of a skirt at the waist and at the hem. */
function skirtHalves(S) {
  const w = hipWidth(S);
  return {
    top: [w * 0.495, S.d / 2],
    hem: [w * (S.maxi ? 0.56 : 0.65), S.d * (S.maxi ? 0.66 : 0.8)],
  };
}

function eyePlace(S) {
  if (S.object) return HEADS[S.object].eyes;
  const H = S.headSize;
  return { x: H * 0.2, y: 0.055, z: H * 0.495, dx: 0, w: 0.085, h: 0.21 };
}

/** Hair that hangs and swings: where it is tied on, from the middle of the head. */
const TAILS = {
  pony: (H) => ({ y: H * 0.53 - 0.06, z: -H * 0.72 }),
  long: (H) => ({ y: -H * 0.32, z: -H * 0.5 }),
};

// ---------------------------------------------------------------- the boxes

const v = new THREE.Vector3();
const n = new THREE.Vector3();
const m = new THREE.Matrix4();
const q = new THREE.Quaternion();
const e = new THREE.Euler();
const one = new THREE.Vector3(1, 1, 1);
const at = new THREE.Vector3();
const color = new THREE.Color();

/** Below this a rounded corner is under a tenth of a pixel, and a plain box is a quarter the triangles. */
const SOFT_FROM = 0.13;

/**
 * Collects boxes into one indexed geometry. A box is 24 vertices either way: three per corner, one on
 * each face it touches, carrying that face's normal. Plain, the three sit on the corner. Soft, each
 * is pulled in from the edges of its own face and the gaps are bridged by chamfers that shade from
 * one face's normal to the next, which reads as a rounded edge for 44 triangles where three's
 * `RoundedBoxGeometry` at the same radius is 300.
 */
class Builder {
  constructor() {
    this.position = []; this.normal = []; this.color = []; this.bone = []; this.index = [];
  }

  /**
   * @param size  [w, h, d], or for a box whose top is another size [w, h, d, topW, topD]
   * @param turn  Euler XYZ
   */
  box(bone, size, hex, pos = [0, 0, 0], turn = null, round = 0.07) {
    const [w, h, d, tw = w, td = d] = size;
    const thin = Math.min(w, h, d, tw, td);
    const r = thin >= SOFT_FROM ? Math.min(round, thin * 0.28) : 0;
    const base = this.position.length / 3;
    q.setFromEuler(turn ? e.set(turn[0], turn[1], turn[2], 'XYZ') : e.set(0, 0, 0, 'XYZ'));
    m.compose(at.set(pos[0], pos[1], pos[2]), q, one);
    color.set(hex);
    const index = BONE[bone];
    for (let corner = 0; corner < 8; corner++) {
      const sx = corner & 1 ? 1 : -1;
      const sy = corner & 2 ? 1 : -1;
      const sz = corner & 4 ? 1 : -1;
      const hx = (sy > 0 ? tw : w) / 2;
      const hz = (sy > 0 ? td : d) / 2;
      for (let face = 0; face < 3; face++) {
        v.set(sx * (face === 0 ? hx : hx - r), sy * (face === 1 ? h / 2 : h / 2 - r), sz * (face === 2 ? hz : hz - r));
        if (face === 0) n.set(sx, (w - tw) / (2 * h), 0);
        else if (face === 1) n.set(0, sy, 0);
        else n.set(0, (d - td) / (2 * h), sz);
        v.applyMatrix4(m);
        n.normalize().applyQuaternion(q);
        this.position.push(v.x, v.y, v.z);
        this.normal.push(n.x, n.y, n.z);
        this.color.push(color.r, color.g, color.b);
        this.bone.push(index);
      }
    }
    const list = r > 0 ? SOFT_TRIS : HARD_TRIS;
    for (const i of list) this.index.push(base + i);
    return this;
  }

  build() {
    const count = this.position.length / 3;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normal, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 3));
    const skin = new Uint16Array(count * 4);
    const weight = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) { skin[i * 4] = this.bone[i]; weight[i * 4] = 1; }
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skin, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
    geo.setIndex(this.index);
    // Three would measure the bones piled at the origin. This is the person, arms up, in any pose.
    geo.boundingSphere = personSphere();
    return geo;
  }
}

/** What a posed person fits inside, in `group`'s frame, lying flat out included. */
export const personSphere = () => new THREE.Sphere(new THREE.Vector3(0, 1.2, 0), 3.4);

/** The triangles of a box, worked out once on a unit cube and wound to face outwards. */
const [HARD_TRIS, SOFT_TRIS] = (() => {
  const id = (sx, sy, sz, face) => ((sx > 0 ? 1 : 0) | (sy > 0 ? 2 : 0) | (sz > 0 ? 4 : 0)) * 3 + face;
  const place = (i) => {
    const corner = Math.floor(i / 3);
    const s = [corner & 1 ? 1 : -1, corner & 2 ? 1 : -1, corner & 4 ? 1 : -1];
    return s.map((c, axis) => c * (axis === i % 3 ? 1 : 0.8));
  };
  const facing = (a, b, c) => {
    const [A, B, D] = [a, b, c].map(place);
    const u = B.map((x, i) => x - A[i]);
    const w = D.map((x, i) => x - A[i]);
    const cross = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    // The box is convex about the origin, so outwards is away from it.
    return cross.reduce((sum, x, i) => sum + x * (A[i] + B[i] + D[i]), 0) > 0 ? [a, b, c] : [a, c, b];
  };
  const quad = (a, b, c, d) => [...facing(a, b, c), ...facing(a, c, d)];
  const pick = (axis, s, t, u) => (axis === 0 ? [s, t, u] : axis === 1 ? [u, s, t] : [t, u, s]);
  const faces = [];
  for (let axis = 0; axis < 3; axis++) {
    for (const s of [-1, 1]) {
      const p = (t, u) => id(...pick(axis, s, t, u), axis);
      faces.push(...quad(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)));
    }
  }
  const soft = [...faces];
  for (let axis = 0; axis < 3; axis++) {
    const [f1, f2] = [(axis + 1) % 3, (axis + 2) % 3];
    for (const t of [-1, 1]) {
      for (const u of [-1, 1]) {
        const p = (s, face) => id(...pick(axis, s, t, u), face);
        soft.push(...quad(p(-1, f1), p(1, f1), p(1, f2), p(-1, f2)));
      }
    }
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
    soft.push(...facing(id(sx, sy, sz, 0), id(sx, sy, sz, 1), id(sx, sy, sz, 2)));
  }
  return [faces, soft];
})();

// ---------------------------------------------------------------- a person

const built = new WeakMap();

/** The look's geometry, built once and kept as long as the look is. */
export function peopleGeometry(S) {
  let geo = built.get(S);
  if (!geo) {
    const B = new Builder();
    const D = lookDims(S);
    trunk(B, S, D);
    limbs(B, S, D);
    if (S.object) HEADS[S.object].build((bone, size, hex, pos = [0, 0, 0], turn, round) => B.box(bone, size, hex, bone === 'head' ? [pos[0], pos[1] + D.headY, pos[2]] : pos, turn, round));
    else head(B, S, D);
    if (S.object) B.box('head', [0.26, 0.26, 0.26], S.skin, [0, -0.02, 0]);
    eyes(B, D);
    if (S.sack) sack(B, S);
    geo = B.build();
    built.set(S, geo);
  }
  return geo;
}

/** Chest, belly, hips, skirt, and everything worn on them. The trunk's bone is at the hips. */
function trunk(B, S, D) {
  const W = S.w;
  const T = S.torso;
  const belly = S.belly || 0;
  const y0 = 0.12;
  const h = T - y0;
  const front = S.d / 2;
  const hw = hipWidth(S);
  const add = (size, hex, pos, turn, round) => B.box('trunk', size, hex, pos, turn, round);

  B.box('pelvis', [hw, S.maxi ? 0.35 : 0.3, S.d * 0.97], S.dress || S.legs, [0, 0.06, belly * 0.25]);
  if (S.waist) {
    add([S.waist, h * 0.66, S.d * 0.84, W, S.d], S.top, [0, y0 + h * 0.67, 0]);
    add([hw * 0.9, h * 0.36, S.d * 0.95, S.waist, S.d * 0.84], S.top, [0, y0 + h * 0.17, 0]);
  } else {
    add([W, h, S.d], S.top, [0, y0 + h / 2, 0]);
  }
  if (belly) add([W * 1.02, h * 0.62, S.d + belly], S.top, [0, y0 + h * 0.31, belly * 0.42], null, 0.16);
  if (S.check) {
    const rows = S.rugby ? [0.2, 0.46, 0.72] : [0.16, 0.42, 0.68, 0.9];
    for (const k of rows) add([W + 0.02, h * (S.rugby ? 0.13 : 0.07), S.d + 0.02], S.check, [0, y0 + h * k, 0]);
    // Uprights 0.01 further out than the rows they cross.
    if (!S.rugby) for (const x of [-0.34, 0, 0.34]) add([0.07, h * 0.96, S.d + 0.04], S.check, [x * W, y0 + h / 2, 0]);
  }
  if (S.shirt) {
    add([0.3, h * 0.55, 0.05], S.shirt, [0, y0 + h * 0.7, front + 0.005]);
    if (S.tie) add([0.1, h * 0.46, 0.05], S.tie, [0, y0 + h * 0.72, front + 0.03]);
  } else if (S.tie) {
    add([0.15, h * 0.42, 0.05], S.tie, [0, y0 + h * 0.76, front + 0.02]);
    add([0.17, h * 0.42, 0.05], S.tie, [0, y0 + h * 0.42, front + belly * 0.92 + 0.02]);
  }
  if (S.pack) {
    add([W * 0.86, h * 0.8, 0.32], S.pack, [0, y0 + h * 0.52, -front - 0.15]);
    add([W * 0.6, h * 0.3, 0.1], PEOPLE.packFlap, [0, y0 + h * 0.34, -front - 0.33]);
    for (const s of [1, -1]) add([0.1, h * 0.7, 0.04], S.pack, [s * W * 0.32, y0 + h * 0.6, front + 0.015]);
  }
  if (S.vest) {
    add([W + 0.03, h * 0.88, S.d + 0.03], S.vest, [0, y0 + h * 0.46, 0]);
    add([0.16, h * 0.84, 0.05], S.top, [0, y0 + h * 0.46, front + 0.01]);
    for (const k of [0.26, 0.56]) add([W + 0.06, 0.1, S.d + 0.09], PEOPLE.band, [0, y0 + h * k, 0]);
  }
  if (S.apron) add([W * 0.74, h * 0.66, 0.05], S.apron, [0, y0 + h * 0.4, front + belly * 0.92 + 0.02]);
  if (S.lapel) for (const s of [1, -1]) add([0.13, h * 0.56, 0.05], S.lapel, [s * 0.14, y0 + h * 0.7, front + 0.03], [0, 0, -s * 0.24]);
  if (S.stripe) add([W + 0.02, h * 0.18, S.d + 0.02], S.stripe, [0, y0 + h * 0.58, 0]);
  if (S.buttons) add([0.05, h * 0.86, 0.03], PEOPLE.button, [0, y0 + h * 0.5, front + 0.01]);
  if (S.neckline) add([0.34, 0.1, 0.05], S.skin, [0, T - 0.08, front + 0.005]);
  if (S.belt) {
    add([W + 0.05, 0.17, S.d + belly + 0.05], S.belt, [0, y0 + h * 0.2, belly * 0.42]);
    add([0.18, h * 0.9, S.d + 0.03], PALETTE.santaFur, [0, y0 + h * 0.5, 0]);
  }
  if (S.do === 'hijab') add([W * 0.98, 0.34, S.d * 1.12, S.headSize * 0.8, S.headSize * 0.8], S.hair, [0, T - 0.05, 0]);

  if (S.dress) {
    const L = D.skirtLength;
    const { top, hem } = D.skirtHalf;
    B.box('skirt', [hem[0] * 2, L, hem[1] * 2, top[0] * 2, top[1] * 2], S.dress, [0, -L / 2 + 0.02, 0]);
  }
}

function limbs(B, S, D) {
  const arm = S.limb;
  const thigh = S.thigh || arm * 1.28;
  const bare = S.legs === S.skin;
  const LAP = 0.06;
  for (const side of [-1, 1]) {
    const N = side > 0 ? 'R' : 'L';
    const sleeve = S.rugby && S.check ? S.check : S.top;
    const fore = S.bareArms || S.shorts ? S.skin : S.top;
    const calf = S.shorts ? S.skin : S.legs;
    B.box(`arm${N}`, [arm, D.upper + LAP, arm], sleeve, [0, -D.upper / 2, 0], null, 0.05);
    B.box(`fore${N}`, [arm * 0.9, D.fore + LAP, arm * 0.9], fore, [0, -D.fore / 2, 0], null, 0.05);
    B.box(`leg${N}`, [thigh, D.thigh + LAP, thigh * 1.02], S.legs, [0, -D.thigh / 2, 0], null, 0.05);
    B.box(`shin${N}`, [thigh * (bare ? 0.86 : 0.9), D.shin + LAP, thigh * (bare ? 0.86 : 0.9)], calf, [0, -D.shin / 2, 0], null, 0.05);
    // A mitten with a thumb on the inside.
    const g = D.hand;
    B.box(`hand${N}`, [g, g * 1.12, g * 0.72], S.skin, [0, -g * 0.42, 0]);
    B.box(`hand${N}`, [g * 0.32, g * 0.62, g * 0.36], S.skin, [-side * g * 0.58, -g * 0.22, g * 0.1], [0, 0, -side * 0.5]);
    // A shoe, longer in front of the ankle than behind, on a sole that is nearly always dark.
    const f = Math.max(0.29, thigh * 1.05);
    const pale = S.shoe === PEOPLE.shoe[0];
    B.box(`foot${N}`, [f, 0.2, f * 1.75], S.shoe, [0, -0.09, f * 0.36]);
    B.box(`foot${N}`, [f * 1.05, 0.06, f * 1.82], pale ? PEOPLE.solePale : PEOPLE.soleDark, [0, -0.17, f * 0.36]);
  }
}

/** The head's bone is the neck; everything here is measured from the middle of the head above it. */
function head(B, S, D) {
  const H = S.headSize;
  const hh = H * 1.06;
  const top = hh / 2;
  const hair = S.hair;
  const add = (size, hex, [x, y, z] = [0, 0, 0], turn = null, round = 0.07) => B.box('head', size, hex, [x, y + D.headY, z], turn, round);
  const slab = (w, y, thick = 0.2) => add([H * w, thick, H * w], hair, [0, y, 0]);
  const back = (tall, deep, y, z, hex = hair, w = 1.08) => add([H * w, hh * tall, H * deep], hex, [0, y, z]);

  add([H, hh, H * 0.98], S.skin);
  add([H * 0.42, 0.22, H * 0.42], S.do === 'hijab' ? hair : S.skin, [0, -top - 0.05, 0]);

  const DOS = {
    flat() { slab(1.08, top + 0.1, 0.34); },
    short() { slab(1.1, top + 0.04); back(0.5, 0.4, top - hh * 0.22, -H * 0.36, hair, 1.12); },
    bald() {
      for (const s of [1, -1]) add([0.09, hh * 0.3, H * 0.6], hair, [s * H * 0.51, 0.02, -H * 0.18]);
      add([H * 0.96, hh * 0.3, 0.09], hair, [0, 0.02, -H * 0.5]);
    },
    long() {
      slab(1.12, top + 0.03);
      add([H * 1.09, hh * 0.95, 0.16], hair, [0, 0.03, -H * 0.5]);
      for (const s of [1, -1]) add([0.12, hh, H * 0.62], hair, [s * H * 0.52, -0.02, -H * 0.2]);
      add([H * 0.62, 0.1, 0.08], hair, [H * 0.17, top - 0.035, H * 0.51]);
      B.box('tail', [H * 1.12, 0.86, 0.17], hair, [0, -0.38, 0]);
    },
    pony() {
      slab(1.1, top + 0.03);
      back(0.6, 0.4, top - hh * 0.26, -H * 0.35);
      add([0.26, 0.26, 0.24], hair, [0, top - 0.02, -H * 0.62]);
      B.box('tail', [0.2, 0.7, 0.18], hair, [0, -0.34, 0]);
    },
    bun() {
      slab(1.1, top + 0.03);
      back(0.55, 0.42, top - hh * 0.25, -H * 0.34);
      add([0.32, 0.28, 0.32], hair, [0, top + 0.24, -0.12]);
    },
    afro() {
      add([H * 1.9, hh * 1.15, H * 1.62], hair, [0, top * 0.92, -H * 0.36], null, 0.2);
      add([H * 1.6, hh * 0.42, H * 0.7], hair, [0, top + 0.1, H * 0.12], null, 0.12);
      for (const s of [1, -1]) add([0.05, 0.17, 0.17], PEOPLE.earring, [s * (H * 0.5 + 0.03), -0.2, 0.1]);
    },
    mop() {
      slab(1.14, top + 0.05, 0.26);
      back(0.5, 0.5, top - hh * 0.2, -H * 0.32, hair, 1.12);
      for (const [x, a] of [[-0.3, 0.2], [0, -0.1], [0.28, 0.25]]) add([H * 0.32, 0.2, 0.1], hair, [x * H, top - 0.06, H * 0.53], [0, 0, a]);
      add([0.16, 0.2, 0.16], hair, [0.05, top + 0.24, -0.05], [0.2, 0, 0.4]);
    },
    hijab() {
      add([H * 1.18, hh * 0.24, H * 1.18], hair, [0, top + 0.03, 0]);
      back(1.2, 0.66, -0.02, -H * 0.28, hair, 1.17);
      for (const s of [1, -1]) add([0.14, hh * 1.14, H * 1.14], hair, [s * H * 0.53, -0.03, 0]);
      add([H * 1.16, 0.18, H * 1.16], hair, [0, -top - 0.01, 0]);
    },
    turban() {
      add([H * 1.2, 0.2, H * 1.2], hair, [0, top - 0.01, 0], [0.06, 0, 0.09]);
      add([H * 1.26, 0.2, H * 1.24], hair, [0, top + 0.13, -0.01], [0.02, 0, -0.1]);
      add([H * 1.06, 0.2, H * 1.06], hair, [0, top + 0.27, -0.03], [0, 0, 0.07]);
      add([H * 0.2, 0.3, 0.07], PEOPLE.turbanPin, [0, top + 0.12, H * 0.62]);
    },
    locs() {
      slab(1.12, top + 0.04, 0.22);
      for (let i = 0; i < 9; i++) {
        const a = -2 + i / 2;
        add([0.13, 0.62 + (i % 3) * 0.1, 0.13], i % 4 === 1 ? PEOPLE.bead : hair, [Math.sin(a) * H * 0.55, -0.02 - (i % 3) * 0.05, -Math.cos(a) * H * 0.55]);
      }
    },
    mohawk() {
      for (let i = 0; i < 5; i++) add([0.13, 0.42 - Math.abs(i - 1.6) * 0.06, 0.17], hair, [0, top + 0.17 - Math.max(0, i - 3) * 0.16, H * (0.4 - i * 0.24)], [(i - 1.5) * -0.22, 0, 0]);
    },
    bob() {
      slab(1.14, top + 0.03);
      back(0.86, 0.52, 0, -H * 0.33, hair, 1.13);
      for (const s of [1, -1]) add([0.12, hh * 0.84, H * 0.98], hair, [s * H * 0.54, 0, -0.06]);
      add([H * 1.1, 0.12, 0.09], hair, [0, top - 0.03, H * 0.53]);
    },
    hood() {
      add([H * 1.22, hh * 0.24, H * 1.12], S.top, [0, top + 0.05, -0.05]);
      back(1.1, 0.5, 0.02, -H * 0.4, S.top, 1.21);
      for (const s of [1, -1]) {
        add([0.13, hh * 1.05, H * 0.95], S.top, [s * H * 0.55, 0, -0.07]);
        add([0.13, 0.28, 0.28], PEOPLE.trim, [s * (H * 0.55 + 0.1), 0.02, 0.02]);
      }
      add([H * 1.36, 0.08, 0.13], PEOPLE.trim, [0, top + 0.21, 0.02]);
    },
    hardhat() {
      const hat = S.hat ?? PEOPLE.hat;
      add([H * 1.2, 0.26, H * 1.24], hat, [0, top + 0.06, 0], null, 0.1);
      add([H * 1.3, 0.06, H * 1.6], hat, [0, top - 0.04, H * 0.1]);
      add([0.14, 0.1, H * 1.1], S.hat ? hat : PEOPLE.hatRidge, [0, top + 0.21, 0]);
      back(0.4, 0.3, 0.04, -H * 0.38, hair, 1.06);
    },
    cap() {
      add([H * 1.18, 0.16, H * 1.2], S.cap, [0, top + 0.03, -0.03], [0.05, 0, 0]);
      add([H * 1.02, 0.06, 0.3], S.cap, [0, top - 0.02, H * 0.66], [0.12, 0, 0]);
      back(0.42, 0.3, 0.03, -H * 0.38, hair, 1.06);
    },
    chef() {
      add([H * 1.1, 0.24, H * 1.1], PEOPLE.chefHat, [0, top + 0.06, 0]);
      add([H * 1.36, 0.34, H * 1.36], PEOPLE.chefHat, [0.02, top + 0.32, -0.02], [0, 0, 0.08], 0.14);
      back(0.4, 0.3, 0, -H * 0.38, hair, 1.06);
    },
    robber() {
      add([H * 1.1, 0.19, H * 1.08], S.mask, [0, 0.055, 0]);
      add([H * 1.16, 0.3, H * 1.16], S.cap, [0, top + 0.03, 0], null, 0.1);
    },
    santa() {
      const fur = PALETTE.santaFur;
      add([H * 1.24, 0.15, H * 1.24], fur, [0, top + 0.02, 0]);
      add([H * 1.02, 0.34, H * 1.02, H * 0.7, H * 0.7], PALETTE.santaRed, [0, top + 0.24, -0.02]);
      add([H * 0.62, 0.28, H * 0.62, H * 0.34, H * 0.34], PALETTE.santaRed, [0.02, top + 0.48, -0.1], [-0.4, 0, -0.2]);
      add([0.2, 0.2, 0.2], fur, [0.08, top + 0.6, -0.24]);
    },
  };
  DOS[S.do]?.();

  if (S.beard) {
    add([H * 1.06, hh * (S.do === 'turban' ? 0.5 : 0.42), H * 0.55], S.beard, [0, -hh * 0.36, H * 0.29]);
    add([H * 0.36, 0.05, 0.05], PEOPLE.lip, [0, -hh * 0.27, H * 0.565]);
  }
  if (S.tash) add([H * 0.6, 0.11, 0.1], S.tash, [0, -hh * 0.2, H * 0.51]);
  if (S.glasses) {
    const z = H * 0.53;
    for (const s of [1, -1]) {
      for (const y of [0.18, -0.08]) add([0.26, 0.04, 0.04], S.glasses, [s * 0.14, y, z]);
      add([0.04, 0.25, 0.035], S.glasses, [s * 0.255, 0.05, z]);
    }
  }
  if (S.earmuffs) {
    add([H * 1.24, 0.08, 0.13], S.earmuffs, [0, top + 0.19, 0.02]);
    for (const s of [1, -1]) {
      add([0.06, 0.4, 0.13], S.earmuffs, [s * H * 0.62, top, 0.02]);
      add([0.17, 0.3, 0.3], S.earmuffs, [s * H * 0.62, 0, 0.02]);
    }
  }
}

/** Tall, dark, and each on its own bone so it can shut. */
function eyes(B, D) {
  const { w, h } = D.eyes;
  for (const N of ['L', 'R']) B.box(`eye${N}`, [w, h, 0.05], PEOPLE.ink);
}

/** A sack hung under the left hand; the bone it is on is kept plumb. */
function sack(B, S) {
  const k = S.sackSize;
  B.box('prop', [0.54 * k, 0.52 * k, 0.48 * k], S.sack, [0, -0.32 * k, 0.04], null, 0.12);
  B.box('prop', [0.2 * k, 0.18 * k, 0.2 * k], S.sack, [0, -0.03, 0.04]);
}

/**
 * What an object-head wears. `height` places the neck under it, `eyes` the eyes on it, and the parts
 * on `gadgetA`/`gadgetB` are the ones that move: `gadgets` says where they are pinned (from the
 * middle of the head), geometry/blockperson.js what they do.
 */
export const HEADS = {
  tv: {
    height: 0.84, eyes: { x: 0.15, y: 0.02, z: 0.392, dx: -0.1, w: 0.085, h: 0.21 },
    gadgets: { a: [0.07, 0.46, -0.05], b: [-0.07, 0.46, -0.05] },
    build(add) {
      const c = PEOPLE.heads;
      add('head', [1.12, 0.84, 0.7], c.tvCase, [0, 0, 0], null, 0.1);
      add('head', [0.82, 0.68, 0.06], c.tvFrame, [-0.1, 0, 0.345]);
      add('head', [0.72, 0.58, 0.05], c.tvScreen, [-0.1, 0, 0.365]);
      for (const y of [0.2, 0.04]) add('head', [0.1, 0.1, 0.08], c.tvKnob, [0.43, y, 0.37]);
      for (const y of [-0.14, -0.21]) add('head', [0.12, 0.03, 0.04], c.tvFrame, [0.43, y, 0.355]);
      add('head', [0.34, 0.08, 0.24], c.tvFrame, [0, 0.45, -0.05]);
      for (const g of ['gadgetA', 'gadgetB']) {
        add(g, [0.055, 0.56, 0.055], c.tvAerial, [0, 0.28, 0]);
        add(g, [0.13, 0.13, 0.13], c.tvCase, [0, 0.58, 0]);
      }
    },
  },
  cactus: {
    height: 0.9, eyes: { x: 0.12, y: 0.28, z: 0.26, dx: 0, w: 0.085, h: 0.21 },
    gadgets: { a: [0.05, 0.87, 0.05], b: [0, 0, 0] },
    build(add) {
      const c = PEOPLE.heads;
      add('head', [0.52, 0.34, 0.5, 0.66, 0.62], c.pot, [0, -0.28, 0]);
      add('head', [0.74, 0.12, 0.7], c.potRim, [0, -0.11, 0]);
      add('head', [0.5, 0.98, 0.5], c.cactus, [0, 0.37, 0], null, 0.1);
      for (const x of [-0.25, 0.25]) for (const z of [-0.12, 0.12]) add('head', [0.05, 0.76, 0.07], c.cactusRib, [x, 0.37, z]);
      add('head', [0.3, 0.19, 0.2], c.cactus, [0.36, 0.3, 0]);
      add('head', [0.19, 0.46, 0.21], c.cactus, [0.47, 0.46, 0]);
      add('head', [0.26, 0.18, 0.2], c.cactus, [-0.34, 0.16, 0]);
      add('head', [0.18, 0.36, 0.21], c.cactus, [-0.43, 0.29, 0]);
      for (const [x, y] of [[-0.17, 0.62], [0.17, 0.66], [-0.02, 0.72], [0.17, 0.04], [-0.17, 0.08]]) add('head', [0.04, 0.04, 0.12], c.spine, [x, y, 0.22]);
      add('gadgetA', [0.14, 0.12, 0.14], c.pollen, [0, 0.09, 0]);
      for (const [x, z] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) add('gadgetA', [x ? 0.22 : 0.18, 0.08, z ? 0.22 : 0.18], c.petal, [x * 0.16, 0.05, z * 0.16], [z * -0.35, 0, x * 0.35]);
    },
  },
  toaster: {
    height: 0.78, eyes: { x: 0.2, y: 0.04, z: 0.325, dx: 0, w: 0.085, h: 0.21 },
    gadgets: { a: [0, 0.28, 0.12], b: [0, 0.28, -0.12] },
    build(add) {
      const c = PEOPLE.heads;
      add('head', [1.1, 0.72, 0.64], c.toaster, [0, 0.02, 0], null, 0.14);
      add('head', [1.14, 0.1, 0.68], c.toasterTrim, [0, -0.35, 0]);
      for (const z of [0.12, -0.12]) add('head', [0.78, 0.05, 0.13], c.slot, [0, 0.37, z]);
      add('head', [0.05, 0.4, 0.09], c.toasterTrim, [0.55, 0.04, 0]);
      add('head', [0.13, 0.08, 0.2], PEOPLE.trim, [0.6, 0.14, 0]);
      for (const g of ['gadgetA', 'gadgetB']) {
        add(g, [0.6, 0.56, 0.09], c.crust);
        add(g, [0.48, 0.44, 0.11], c.bread);
      }
    },
  },
  light: {
    height: 1.22, eyes: { x: 0.095, y: -0.37, z: 0.29, dx: 0, w: 0.065, h: 0.16 },
    // The two lamps that come on. Each swells out over its own dark one.
    gadgets: { a: [0, 0.37, 0.24], b: [0, -0.37, 0.24] },
    build(add) {
      const c = PEOPLE.heads;
      add('head', [0.56, 1.24, 0.42], c.light, [0, 0, 0], null, 0.08);
      add('head', [0.46, 1.14, 0.06], c.lightFace, [0, 0, 0.2]);
      for (const [y, off] of [[0.37, c.redOff], [0, c.amberOff], [-0.37, c.greenOff]]) {
        add('head', [0.31, 0.3, 0.06], off, [0, y, 0.225]);
        add('head', [0.42, 0.05, 0.24], c.light, [0, y + 0.18, 0.3]);
        for (const s of [1, -1]) add('head', [0.04, 0.2, 0.18], c.light, [s * 0.2, y + 0.09, 0.27]);
      }
      add('gadgetA', [0.32, 0.31, 0.07], c.red);
      add('gadgetB', [0.32, 0.31, 0.07], c.green);
    },
  },
};
