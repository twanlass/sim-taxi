/**
 * What makes a part bolted to the taxi look alive (Tyler, 2026-12-24: the glove and magnet need "more
 * motion / spring as the taxi drives around"): how hard the car is being pushed about, and a loose
 * spring for each way a part can move on it. Render only, so nothing here can touch the drive.
 */

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/** A damped spring: `to` its target, `k` 1/s², `c` 1/s. Stepped in slices, so a slow frame stays stable. */
export function createSpring({ k, c, min = -Infinity, max = Infinity }) {
  const s = {
    x: 0, v: 0, k,
    step(to, dt) {
      const n = Math.max(1, Math.ceil(dt / (1 / 120)));
      const h = dt / n;
      for (let i = 0; i < n; i++) {
        s.v += ((to - s.x) * s.k - s.v * c) * h;
        s.x += s.v * h;
        // Off its stop with a little of what it hit it at, or it sticks there looking glued.
        if (s.x < min) { s.x = min; s.v = Math.abs(s.v) * 0.3; }
        if (s.x > max) { s.x = max; s.v = -Math.abs(s.v) * 0.3; }
      }
      return s.x;
    },
    reset() { s.x = s.v = 0; },
  };
  return s;
}

/**
 * The taxi's push on what it carries, off its own numbers: `along` u/s² (+ speeding up), `side` u/s²
 * (+ turning left), and `jolt`, u/s of sudden vertical speed this frame (kerbs, landings).
 */
export function createCarForces(taxi, group = null) {
  let v = taxi.v;
  let yaw = taxi.yaw;
  let y = group?.position.y ?? 0;
  let vy = 0;
  const f = { along: 0, side: 0, jolt: 0 };
  return {
    f,
    update(dt) {
      if (!(dt > 0)) return f;
      const ease = 1 - Math.exp(-dt * 18);
      f.along += (clamp((taxi.v - v) / dt, -45, 45) - f.along) * ease;
      f.side += (clamp(taxi.v * wrap(taxi.yaw - yaw) / dt, -45, 45) - f.side) * ease;
      const up = ((group?.position.y ?? 0) - y) / dt;
      f.jolt = clamp(up - vy, -6, 6);
      v = taxi.v;
      yaw = taxi.yaw;
      y = group?.position.y ?? 0;
      vy = up;
      return f;
    },
    reset() { v = taxi.v; yaw = taxi.yaw; y = group?.position.y ?? 0; vy = f.along = f.side = f.jolt = 0; },
  };
}
