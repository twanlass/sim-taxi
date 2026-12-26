/**
 * What a block person does, as numbers: pure functions of time or phase, no scene and no skeleton,
 * so they can be mixed into one another. geometry/blockperson.js turns one into joint angles.
 *
 * A pose is a flat object. Hands are in arm lengths from the shoulder (`x` outward, `y` up, `z`
 * forward), feet in leg lengths from where they stand, angles in radians. `R` is the figure's +X
 * hand, the one that hails; bags hang from `L`.
 *
 *   y, cr, sq       body lift, crouch (share of the leg), squash and stretch of the trunk
 *   hx, hz, ht      hips: sideways, forward, turned
 *   ln, sd, tw      chest: folded forward, tipped sideways, turned
 *   hp, hy, hr      head: nodded, turned, tilted
 *   Lx..Rz          hands
 *   lx..rt          feet, and `t` a foot's own pitch (+ is toes down)
 *   open, mad       eyes: 1 is open, 0..1 how cross the lids are
 *
 * Shoulders turning against hips is most of what makes this read as a body and the old figure as a
 * stick: every moving pose here writes `ht` and `tw` with opposite signs.
 */
const { sin, cos, max, min, PI } = Math;
export const clamp = (x, a = 0, b = 1) => min(b, max(a, x));
export const lerp = (a, b, k) => a + (b - a) * k;
export const ease = (k) => { const c = clamp(k); return c * c * (3 - 2 * c); };
/** 0 to 1 past 1 and back: a pose that arrives with weight. */
export const over = (k) => { const c = clamp(k) - 1; return 1 + 2.9 * c ** 3 + 1.9 * c ** 2; };
const span = (t, a, b) => clamp((t - a) / (b - a));

const REST = Object.freeze({
  y: 0, cr: 0.03, sq: 0, hx: 0, hz: 0, ht: 0, ln: 0, sd: 0, tw: 0, hp: 0, hy: 0, hr: 0,
  Lx: 0.2, Ly: -0.93, Lz: 0.1, Rx: 0.2, Ry: -0.93, Rz: 0.1,
  lx: 0, ly: 0, lz: 0, lt: 0, rx: 0, ry: 0, rz: 0, rt: 0, open: 1, mad: 0,
});
export const pose = (o) => ({ ...REST, ...o });
export const mix = (a, b, k) => {
  const o = {};
  for (const key in REST) o[key] = lerp(a[key], b[key], k);
  return o;
};

/** Flagging a cab: the arm waves from the elbow, the body leans out after it, and every few seconds a hop. */
export function hail(t, move) {
  const w = t * 8.4;
  const u = t % 3.6;
  const wave = pose({
    hx: -0.07, ht: 0.12, sd: 0.13, ln: 0.12 + 0.03 * sin(w), tw: -0.25 + 0.08 * sin(w),
    Rx: 0.52 + 0.34 * sin(w), Ry: 0.82, Rz: 0.12, Lx: 0.42, Ly: -0.46, Lz: 0.02,
    lx: 0.12, ly: 0.04, lz: 0.06, lt: 0.35 + 0.2 * sin(t * 4.2),
    hp: -0.12, hy: 0.35 * sin(t * 1.7), hr: -0.1 + 0.05 * sin(w), sq: 0.02 * sin(w),
  });
  if (u < 2.35) return wave;
  const low = pose({ cr: 0.3, ln: 0.42, Rx: 0.35, Ry: -0.6, Rz: -0.6, Lx: 0.35, Ly: -0.6, Lz: -0.6, hp: -0.35, sq: -0.1 });
  const high = pose({
    cr: 0, ln: -0.12, Rx: 0.5, Ry: 0.86, Rz: 0.05, Lx: 0.5, Ly: 0.86, Lz: 0.05,
    lx: 0.15, ly: 0.2, lz: -0.35, lt: 0.9, rx: 0.1, ry: 0.06, rz: 0.1, rt: 0.8, hp: -0.25, sq: 0.1,
  });
  if (u < 2.6) return mix(wave, low, ease(span(u, 2.35, 2.58)));
  if (u < 3.06) {
    const up = span(u, 2.6, 3.06);
    const p = mix(low, high, over(up * 2.4));
    p.y = 2.4 * move.hop * up * (1 - up);
    return p;
  }
  const land = span(u, 3.06, 3.4);
  const p = mix(high, low, sin(PI * min(1, land * 1.15)) * 0.85);
  for (const k of ['lz', 'ly', 'lt', 'ry', 'rt']) p[k] *= 1 - land;
  return mix(p, wave, ease(land * 1.1 - 0.1));
}

/** Out of patience: fists up and stamping. What a hail turns into as the clock runs down. */
export function rage(t) {
  const k = sin(t * 17);
  return pose({
    cr: 0.1 + 0.04 * k, ln: 0.2 + 0.07 * k, sq: 0.05 * k, hp: -0.3, hr: 0.09 * k, open: 1.2, mad: 1,
    Rx: 0.55, Ry: 0.62 + 0.2 * k, Rz: 0.35, Lx: 0.55, Ly: 0.62 - 0.2 * k, Lz: 0.35,
    lx: 0.14, rx: 0.14, ly: max(0, k) * 0.13, ry: max(0, -k) * 0.13,
  });
}

/** One foot through a stride, `f` 0..1, planted for the first `planted` of it: [z, y, pitch]. */
function stride(f, planted, reach, lift) {
  if (f < planted) {
    const k = f / planted;
    return [lerp(reach, -reach, k), max(0, k - 0.65) * 0.4, k < 0.25 ? lerp(-0.45, 0, k * 4) : max(0, k - 0.55) * 1.9];
  }
  const k = (f - planted) / (1 - planted);
  return [lerp(-reach, reach, ease(k)), 0.14 * (1 - k) + lift * sin(PI * k ** 0.8), lerp(0.95, -0.45, k)];
}

/** A run, `f` cycles in. */
export function run(f, move) {
  const u = ((f % 1) + 1) % 1;
  const a = stride(u, 0.36, 0.5, 0.46 * move.lift);
  const b = stride((u + 0.5) % 1, 0.36, 0.5, 0.46 * move.lift);
  const w = u * 2 * PI;
  const swing = cos(w - 0.4);
  const bob = -cos((u - 0.2) * 4 * PI);
  return pose({
    y: max(0, bob) * 0.09 * move.bounce, cr: 0.1 - 0.075 * bob * move.bounce, sq: 0.04 * bob * move.bounce,
    ln: move.lean, ht: -0.28 * swing * move.sway, tw: 0.42 * swing, sd: 0.07 * sin(w) * move.sway,
    lx: -0.04, lz: a[0], ly: a[1], lt: a[2], rx: -0.04, rz: b[0], ry: b[1], rt: b[2],
    Lx: 0.22, Ly: -0.5 + 0.26 * max(0, -swing), Lz: -0.5 * swing + 0.12,
    Rx: 0.22, Ry: -0.5 + 0.26 * max(0, swing), Rz: 0.5 * swing + 0.12,
    hp: -move.lean * 0.8 - 0.05 * bob, hr: 0.05 * sin(w), open: 1.1,
  });
}

/** A walk, `f` cycles in. One cycle covers `WALK_REACH` leg lengths of ground (see `walkRate`). */
const WALK_PLANTED = 0.58;
const WALK_STEP = 0.4;
export function walk(f, t, move) {
  const u = ((f % 1) + 1) % 1;
  const a = stride(u, WALK_PLANTED, WALK_STEP, 0.16);
  const b = stride((u + 0.5) % 1, WALK_PLANTED, WALK_STEP, 0.16);
  const w = u * 2 * PI;
  const swing = cos(w - 0.3);
  const bob = -cos(w * 2 - 0.5);
  return pose({
    cr: 0.045 - 0.03 * bob, sq: 0.018 * bob * move.bounce, ln: 0.05 + move.lean * 0.15,
    ht: -0.16 * swing * min(1.5, move.sway), tw: 0.2 * swing, sd: 0.055 * sin(w) * move.sway,
    lz: a[0], ly: a[1], lt: a[2], rz: b[0], ry: b[1], rt: b[2],
    Ly: -0.9, Lz: 0.06 - 0.36 * swing, Ry: -0.9, Rz: 0.06 + 0.36 * swing,
    hp: -0.04, hr: 0.03 * sin(w), hy: 0.25 * sin(t * 0.5),
  });
}
/** Cycles a second that keep a walker's planted foot still on the ground at `speed`, for a leg of `leg`. */
export const walkRate = (speed, leg) => (speed * WALK_PLANTED) / (2 * WALK_STEP * leg);

/** Standing about: weight from one leg to the other, a look up the street now and then. */
export function idle(t) {
  const breath = sin(t * 2.1);
  const shift = sin(t * 0.55);
  return pose({
    hx: 0.06 * shift, ht: 0.06 * shift, sd: 0.05 * shift, cr: 0.02 + 0.006 * breath, sq: 0.01 * breath,
    Ly: -0.92, Lz: 0.06, Ry: -0.92, Rz: 0.08, lx: 0.05, rx: 0.05,
    hy: 0.55 * sin(t * 0.8) * (sin(t * 0.31) > 0 ? 1 : 0.3), hp: -0.03 + 0.03 * breath, hr: 0.04 * shift,
  });
}

/** Two hands and a bowed head, with a glance up. */
export function phone(t) {
  const up = sin(t * 0.7) > 0.86;
  return {
    ...idle(t), ln: 0.05, hp: up ? -0.05 : 0.3 + 0.03 * sin(t * 2.1), hy: up ? 0.4 : 0,
    Lx: -0.18, Ly: -0.22, Lz: 0.52, Rx: -0.14 + 0.02 * sin(t * 9), Ry: -0.16, Rz: 0.56,
  };
}

/** Talking with both hands, in bursts, then listening. */
export function chat(t) {
  const beat = sin(t * 5);
  const going = clamp(0.5 + 3 * (sin(t * 0.9) + 0.1), 0.15, 1);
  return {
    ...idle(t), hy: 0, hp: -0.06 + 0.07 * beat * going, hr: 0.07 * sin(t * 2.3),
    Rx: 0.35, Ry: -0.3 + (0.22 + 0.12 * beat) * going, Rz: 0.45 * going + 0.1,
    Lx: 0.3, Ly: -0.4 + 0.12 * sin(t * 4.1) * going, Lz: 0.4 * going,
  };
}

/** Arms folded, one foot tapping, looking for whoever is holding things up. */
export function tapping(t) {
  const tap = max(0, sin(t * 11)) * (sin(t * 0.6) > -0.3 ? 1 : 0);
  return pose({
    hx: 0.08, ht: -0.12, sd: -0.08, ln: -0.04, hy: 0.55 * sin(t * 1.1), hp: -0.05, hr: 0.09, open: 0.75, mad: 0.35,
    Rx: -0.42, Ry: -0.42, Rz: 0.42, Lx: -0.42, Ly: -0.36, Lz: 0.5, rx: 0.12, rz: 0.2, rt: -0.42 * tap,
  });
}

/**
 * On a bench, thighs level and feet on the ground in front. `drop` is how far the hips come down, as
 * a share of the leg, so one pose fits every length of leg on one height of bench.
 */
export function sit(t, drop, kind = 0) {
  const breath = sin(t * 1.9);
  const p = pose({
    cr: drop, ln: 0.02 + 0.015 * breath, sd: 0.03 * sin(t * 0.4), hp: 0.02 * breath,
    hy: 0.6 * sin(t * 0.43) * (sin(t * 0.21) > 0 ? 1 : 0.25), lz: 0.52, rz: 0.52, lx: 0.02, rx: 0.02,
    Lx: 0.08, Ly: -0.6, Lz: 0.52, Rx: 0.08, Ry: -0.6, Rz: 0.52,
  });
  if (kind === 1) return { ...p, ln: 0.16, hp: 0.28, hy: 0, Lx: -0.16, Ly: -0.3, Lz: 0.6, Rx: -0.14 + 0.02 * sin(t * 9), Ry: -0.26, Rz: 0.62 };
  // Sprawled: one arm along the back of the bench and a foot out.
  if (kind === 2) return { ...p, ln: -0.14, Rx: 0.86, Ry: -0.1, Rz: -0.24, rz: 0.72, rt: -0.35, hp: 0.06 };
  return p;
}
