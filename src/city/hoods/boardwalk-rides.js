import * as THREE from 'three';
import { bakeColor } from '../../util/geo.js';
import { jitterColor } from '../../palette.js';
import {
  G, arcWall, assemble, awning, ball, beam, box, bulb, c, cone, cyl, festoon, glowMesh, halfOf, instanced,
  loopPoints, palm, ring, roundSlab, sector, solidMesh, span, timber, word, wordWidth,
} from './boardwalk-parts.js';
import { star } from './boardwalk-fillers.js';

// The boardwalk's three rides, each a whole block and each moving: the ferris wheel, the wooden
// coaster and the carousel. What turns is a mesh (or an instanced mesh) with a transform of its own
// under the piece's pivot; everything else is merged into the one static shell.

const TAU = Math.PI * 2;
const tint = (name, rng, l = 0.025) => jitterColor(c(name), rng, { h: 0.008, s: 0.03, l });

// --- The ferris wheel -------------------------------------------------------------------------------
// Height is the point of it: the rim tops out about 15 up, the tallest thing on the shore. The
// wheel stands in the vertical plane ACROSS the camera's line of sight (a quarter turn about y off
// the block's axes), so the fixed view sees it as a full circle rather than an edge.

const WHEEL_R = 6.2;
const WHEEL_DECK = 0.45;         // the plank deck it stands on
const GONDOLAS = 12;
const GONDOLA_DROP = 1.55;       // rim rod to the tub's floor
const WHEEL_HUB = G + WHEEL_DECK + 0.4 + GONDOLA_DROP + WHEEL_R;
const WHEEL_SPIN = 0.17;         // rad/s: a turn in 37 seconds
const WHEEL_AT = [-0.7, -0.7];   // the hub, back from the block's centre
const RIM_Z = 0.62;              // the two rims stand this far either side of the wheel's plane

export function createFerrisWheel(block, rng) {
  const B = halfOf(block);
  const parts = [];
  const glow = [];
  const [hu, hv] = WHEEL_AT;
  const k = Math.SQRT1_2;
  // Wheel-local (x along the wheel's plane, z along the axle, toward the camera) to block-local.
  const at = (lx, ly, lz) => [hu + lx * k + lz * k, WHEEL_HUB + ly, hv - lx * k + lz * k];
  const white = c('rideWhite');
  const lo = -B.hx + 0.9;
  const hi = B.hx - 0.9;
  const deck = G + WHEEL_DECK;

  // The deck, planked, with a step down to the pavement on the two near sides.
  parts.push(roundSlab(lo, hi, G, deck, lo, hi, 1.4, tint('plankA', rng)));
  parts.push(roundSlab(lo - 0.3, hi + 0.3, G, G + 0.22, lo - 0.3, hi + 0.3, 1.6, tint('plankB', rng)));
  for (let i = 0; i < 9; i++) {
    const v = lo + 1.0 + i * ((hi - lo - 2) / 8);
    parts.push(span(lo + 0.5, hi - 0.5, deck, deck + 0.012, v - 0.04, v + 0.04, c('plankB')));
  }
  // Two A-frames carrying the axle.
  const footY = deck - WHEEL_HUB;
  for (const sz of [-1.3, 1.3]) {
    for (const sx of [-3.5, 3.5]) {
      parts.push(beam(at(0, 0, sz), at(sx, footY, sz * 1.25), 0.17, white, 6));
      parts.push(cyl(0.34, 0.4, 0.22, ...((p) => [p[0], deck, p[2]])(at(sx, footY, sz * 1.25)), c('steel'), 6));
    }
    parts.push(beam(at(-1.75, footY / 2, sz * 1.12), at(1.75, footY / 2, sz * 1.12), 0.1, white, 5));
  }
  parts.push(beam(at(-3.5, footY + 0.5, -1.6), at(-3.5, footY + 0.5, 1.6), 0.09, white, 5));
  parts.push(beam(at(3.5, footY + 0.5, -1.6), at(3.5, footY + 0.5, 1.6), 0.09, white, 5));
  parts.push(beam(at(0, 0, -1.5), at(0, 0, 1.5), 0.3, c('steel'), 8));
  // The loading platform under the bottom gondola, and its steps.
  const pad = box(3.2, 0.4, 2.4, 0, 0, 0, c('plankC'));
  pad.rotateY(Math.PI / 4);
  pad.translate(...((p) => [p[0], deck, p[2]])(at(0, 0, 0)));
  parts.push(pad);
  // A queue: three rails across the front of the deck, and a ticket booth on the near corner.
  for (let q = 0; q < 3; q++) {
    const v = hi - 0.7 - q * 0.75;
    const a = lo + 1.6 + (q % 2) * 0.7;
    const b = 1.4 + (q % 2) * 0.7;
    parts.push(beam([a, deck + 0.85, v], [b, deck + 0.85, v], 0.04, c('steel'), 4));
    for (let u = a; u <= b + 0.01; u += (b - a) / 4) parts.push(cyl(0.035, 0.035, 0.85, u, deck, v, c('steel'), 4));
  }
  const bx = hi - 1.5;
  const bz = hi - 1.4;
  const [sa, sb] = [c('stripeRed'), c('stripeWhite')];
  parts.push(box(1.5, 2.0, 1.5, bx, deck, bz, tint('rideTeal', rng)));
  for (let i = 0; i < 8; i++) parts.push(((g) => { g.rotateY(Math.PI / 4); g.translate(bx, deck, bz); return g; })(sector(1.35, 0.8, 2.0, (i / 8) * TAU, TAU / 8, i % 2 ? sb : sa, 0.05)));
  glow.push(span(bx - 0.5, bx + 0.5, deck + 0.95, deck + 1.6, bz + 0.75, bz + 0.79, c('glassLit')));
  glow.push(span(bx + 0.75, bx + 0.79, deck + 0.95, deck + 1.6, bz - 0.5, bz + 0.5, c('glassLit')));
  parts.push(span(bx - 0.6, bx + 0.6, deck + 0.85, deck + 0.95, bz + 0.75, bz + 0.95, white));
  // Lamp standards on the back corners, strung to the booth.
  const lamps = [[lo + 0.6, hi - 0.6], [hi - 0.6, lo + 0.6]];
  for (const [u, v] of lamps) {
    parts.push(cyl(0.06, 0.09, 4.2, u, deck, v, c('iron'), 5));
    glow.push(ball(0.22, u, deck + 4.35, v, c('bulbWarm'), { detail: 0 }));
    const f = festoon([u, deck + 4.1, v], [bx, deck + 2.9, bz], 0.7, ['bulbWarm', 'neonPink', 'neonAqua', 'neonYellow'].map(c));
    parts.push(...f.wire);
    glow.push(...f.bulbs);
  }

  // --- What turns: the wheel, its lights, and the gondolas ---------------------------------------
  const wheelParts = [];
  const wheelGlow = [];
  const spokeCols = ['neonPink', 'neonAqua', 'neonYellow'].map(c);
  for (const sz of [-RIM_Z, RIM_Z]) {
    for (const [R, r, col] of [[WHEEL_R, 0.085, 'rideRed'], [WHEEL_R * 0.56, 0.06, 'rideYellow'], [WHEEL_R * 0.2, 0.05, 'rideYellow']]) {
      const g = ring(R, r, c(col), 40, 5);
      g.translate(0, 0, sz);
      wheelParts.push(g);
    }
    for (let i = 0; i < GONDOLAS; i++) {
      const a = (i / GONDOLAS) * TAU;
      wheelParts.push(beam([0, 0, sz], [Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R, sz], 0.045, white, 4));
      // A lattice chord from each spoke's middle ring to the next spoke's rim.
      const b = ((i + 0.5) / GONDOLAS) * TAU;
      wheelParts.push(beam([Math.cos(a) * WHEEL_R * 0.56, Math.sin(a) * WHEEL_R * 0.56, sz],
        [Math.cos(b) * WHEEL_R, Math.sin(b) * WHEEL_R, sz], 0.03, white, 3));
    }
  }
  for (let i = 0; i < GONDOLAS; i++) {
    const a = (i / GONDOLAS) * TAU;
    const [x, y] = [Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R];
    wheelParts.push(beam([x, y, -RIM_Z - 0.1], [x, y, RIM_Z + 0.1], 0.05, c('steel'), 4));
    // Bulbs down the camera side of every spoke, and round the rim between them.
    for (let n = 2; n <= 8; n++) {
      wheelGlow.push(bulb(Math.cos(a) * WHEEL_R * (n / 9), Math.sin(a) * WHEEL_R * (n / 9) + 0.08, RIM_Z + 0.1, spokeCols[i % 3], 0.17));
    }
    for (let n = 0; n < 3; n++) {
      const b = a + ((n + 0.5) / 3) * (TAU / GONDOLAS);
      wheelGlow.push(bulb(Math.cos(b) * WHEEL_R, Math.sin(b) * WHEEL_R + 0.08, RIM_Z + 0.12, c('bulbWarm'), 0.16));
    }
  }
  const hubStar = star(1.05, 0.12, c('neonYellow'));
  hubStar.translate(0, 0, RIM_Z + 0.4);
  wheelGlow.push(hubStar);
  const cap = cyl(1.25, 1.25, 0.14, 0, 0, 0, c('rideRed'), 16);
  cap.rotateX(Math.PI / 2);
  cap.translate(0, 0, RIM_Z + 0.2);
  wheelParts.push(cap);

  const rig = new THREE.Group();
  rig.name = 'boardwalk-wheel-rig';
  rig.position.set(hu, WHEEL_HUB, hv);
  rig.rotation.y = Math.PI / 4;
  const wheel = new THREE.Group();
  const wheelMesh = solidMesh(wheelParts, 'boardwalk-wheel-rim');
  const wheelLights = glowMesh(wheelGlow, 'boardwalk-wheel-lights');
  wheel.add(wheelMesh, wheelLights);

  // A gondola hangs from its rim rod (its own origin): a tub under a little roof. Painted white and
  // tinted per instance, so twelve of them are four colours and one draw.
  const tubParts = [
    cyl(0.62, 0.5, 0.6, 0, -GONDOLA_DROP, 0, c('tintWhite'), 8),
    cyl(0.12, 0.72, 0.32, 0, -0.62, 0, c('tintWhite'), 8),
    box(0.9, 0.1, 0.34, 0, -GONDOLA_DROP + 0.56, 0, c('tintGrey')),
  ];
  for (const sz of [-0.5, 0.5]) {
    tubParts.push(beam([0, 0, sz], [0, -0.58, sz], 0.035, c('tintGrey'), 3));
    tubParts.push(beam([0, -0.6, sz], [0, -GONDOLA_DROP + 0.55, sz], 0.03, c('tintGrey'), 3));
  }
  const gondolas = instanced(tubParts, GONDOLAS, 'boardwalk-wheel-gondolas');
  const gondolaCols = ['rideRed', 'rideYellow', 'rideTeal', 'ridePink', 'rideBlue', 'rideWhite'].map((n) => new THREE.Color(c(n)));
  for (let i = 0; i < GONDOLAS; i++) gondolas.setColorAt(i, gondolaCols[i % gondolaCols.length]);
  rig.add(wheel, gondolas);

  let angle = rng.range(0, TAU);
  const m = new THREE.Matrix4();
  const update = (dt, clock) => {
    angle += dt * WHEEL_SPIN;
    wheel.rotation.z = angle;
    for (let i = 0; i < GONDOLAS; i++) {
      const a = angle + (i / GONDOLAS) * TAU;
      m.makeRotationZ(0.09 * Math.sin(clock * 1.3 + i * 1.9));
      m.setPosition(Math.cos(a) * WHEEL_R, Math.sin(a) * WHEEL_R, 0);
      gondolas.setMatrixAt(i, m);
    }
    gondolas.instanceMatrix.needsUpdate = true;
  };

  return assemble(block, 'boardwalk-wheel', {
    parts, glow, movers: [rig], lit: [wheelLights], update,
    anchors: { hub: { u: hu, v: hv, y: WHEEL_HUB, r: WHEEL_R }, booth: { u: bx, v: bz } },
  });
}

// --- The wooden coaster ----------------------------------------------------------------------------
// A closed lap round the edge of the block on a white timber trestle: the lift up the -X side to a
// peak on the back corner (the tall part stands up-screen, where it hides nothing), the drop and a
// camel hump along the back, and home down the +X side to a station on the front.

/** The lap's centreline, block-local [u, height over the lot, v]. */
const COASTER_LAP = [
  [4.6, 1.3, 5.3], [0, 1.3, 5.4], [-4.2, 1.5, 5.3], [-5.7, 2.4, 3.6], [-5.8, 5.2, -0.6], [-5.6, 8.5, -4.1],
  [-4.2, 9.2, -5.6], [-1.8, 6.6, -5.7], [0.6, 2.6, -5.6], [2.9, 5.6, -5.5], [5.0, 3.3, -5.0], [5.7, 2.4, -2.6],
  [5.5, 4.2, 0.4], [5.7, 1.9, 3.4],
];
const COASTER_PEAK = 9.2;
const TRACK_SAMPLES = 150;
const RAIL_GAUGE = 0.4;          // half the distance between the rails
const BENT_EVERY = 4;            // a trestle bent every this many samples (about 1.5 units)
const BENT_HALF = 0.62;
const GIRT_STEP = 1.7;           // the trestle's horizontal members, this far apart up the bent
const CARS = 4;
const CAR_PITCH = 1.42;          // nose to nose along the track
const COASTER_G = 5.2;           // what the train falls at (u/s^2): slower than the world, so it reads
const COASTER_CRAWL = 2.4;       // the chain lift's speed, and the floor on every other

export function createCoaster(block, rng) {
  const B = halfOf(block);
  const parts = [];
  const glow = [];
  const lo = -B.hx + 0.9;
  const hi = B.hx - 0.9;
  parts.push(span(lo + 0.6, hi - 0.6, G - 0.03, G, lo + 0.6, hi - 0.6, tint('sand', rng, 0.02)));

  const curve = new THREE.CatmullRomCurve3(COASTER_LAP.map(([u, y, v]) => new THREE.Vector3(u, G + y, v)), true, 'catmullrom', 0.5);
  curve.arcLengthDivisions = 400;
  const length = curve.getLength();
  const up = new THREE.Vector3(0, 1, 0);
  const frameAt = (t) => {
    const p = curve.getPointAt(t);
    const T = curve.getTangentAt(t);
    const S = new THREE.Vector3().crossVectors(T, up).normalize();     // to the train's right
    const N = new THREE.Vector3().crossVectors(S, T).normalize();      // up off the track
    return { p, T, S, N };
  };
  const frames = Array.from({ length: TRACK_SAMPLES }, (_, i) => frameAt(i / TRACK_SAMPLES));
  const wood = c('trackWood');
  const railCol = c('trackRail');
  const xyz = (v) => [v.x, v.y, v.z];
  const bents = [];
  frames.forEach((f, i) => {
    const g = frames[(i + 1) % TRACK_SAMPLES];
    for (const s of [-1, 1]) {
      parts.push(beam(xyz(f.p.clone().addScaledVector(f.S, s * RAIL_GAUGE)), xyz(g.p.clone().addScaledVector(g.S, s * RAIL_GAUGE)), 0.06, railCol, 4));
    }
    if (i % 2 === 0) parts.push(timber(xyz(f.p.clone().addScaledVector(f.S, -0.6).addScaledVector(f.N, -0.09)), xyz(f.p.clone().addScaledVector(f.S, 0.6).addScaledVector(f.N, -0.09)), 0.1, wood));
    if (i % BENT_EVERY === 0) bents.push(f);
  });
  // The trestle: a bent is two posts with a ledger across at every girt level; the girts tie each
  // bent to the next along both sides, and a diagonal braces every second bay.
  const levels = (top) => {
    const out = [];
    for (let y = G + GIRT_STEP; y < top - 0.5; y += GIRT_STEP) out.push(y);
    return out;
  };
  const feet = bents.map((f) => {
    const side = new THREE.Vector3(f.S.x, 0, f.S.z).normalize();
    const top = f.p.y - 0.16;
    return { top, a: [f.p.x - side.x * BENT_HALF, f.p.z - side.z * BENT_HALF], b: [f.p.x + side.x * BENT_HALF, f.p.z + side.z * BENT_HALF] };
  });
  feet.forEach((f, i) => {
    const next = feet[(i + 1) % feet.length];
    for (const foot of [f.a, f.b]) parts.push(span(foot[0] - 0.075, foot[0] + 0.075, G, f.top, foot[1] - 0.075, foot[1] + 0.075, wood));
    parts.push(timber([f.a[0], f.top - 0.05, f.a[1]], [f.b[0], f.top - 0.05, f.b[1]], 0.12, wood));
    const ys = levels(f.top);
    ys.forEach((y, n) => {
      parts.push(timber([f.a[0], y, f.a[1]], [f.b[0], y, f.b[1]], 0.09, wood));
      if (y < next.top - 0.5) {
        parts.push(timber([f.a[0], y, f.a[1]], [next.a[0], y, next.a[1]], 0.08, wood));
        parts.push(timber([f.b[0], y, f.b[1]], [next.b[0], y, next.b[1]], 0.08, wood));
        if ((i + n) % 2 === 0) {
          const y0 = y - GIRT_STEP;
          parts.push(timber([f.a[0], y0, f.a[1]], [next.a[0], y, next.a[1]], 0.07, wood));
          parts.push(timber([f.b[0], y, f.b[1]], [next.b[0], y0, next.b[1]], 0.07, wood));
        }
      }
    });
  });

  // The station on the front straight: a platform behind the track under a striped roof.
  const sy = G + 1.3;
  parts.push(span(-3.4, 3.4, G, sy - 0.15, 3.3, 4.75, tint('plankA', rng)));
  for (let s = 0; s < 4; s++) parts.push(span(3.4 + s * 0.3, 3.7 + s * 0.3, G, sy - 0.15 - (s + 1) * 0.23, 3.4, 4.6, c('plankC')));
  const roofY = sy + 2.3;
  for (const u of [-3.2, 0, 3.2]) {
    for (const v of [3.45, 6.2]) parts.push(span(u - 0.08, u + 0.08, v > 5 ? G : sy - 0.15, roofY, v - 0.08, v + 0.08, wood));
  }
  parts.push(...awning(-3.6, 3.6, roofY + 0.75, 4.7, 1.7, 0.75, c('stripeRed'), c('stripeWhite'), 'z', 0.6));
  for (let i = 0, n = 12; i < n; i++) {
    const w = 7.2 / n;
    const geo = new THREE.BoxGeometry(w, 0.07, Math.hypot(1.7, 0.75));
    geo.rotateX(-Math.atan2(0.75, 1.7));
    geo.translate(-3.6 + (i + 0.5) * w, roofY + 0.375, 3.85);
    parts.push(bakeColor(geo, i % 2 ? c('stripeWhite') : c('stripeRed')));
  }
  // The name over the station, on a board with bulbs round it.
  const px = 0.24;
  const name = rng.pick(['COMET', 'CYCLONE', 'BIG DIPPER', 'THUNDER', 'WILDCAT']);
  const bw = wordWidth(name, px) + 0.7;
  const by = roofY + 1.55;
  parts.push(span(-bw / 2, bw / 2, by - 0.85, by + 0.85, 4.6, 4.8, c('signBoard')));
  parts.push(span(-bw / 2 - 0.12, bw / 2 + 0.12, by + 0.85, by + 0.97, 4.55, 4.85, c('rideRed')));
  parts.push(span(-bw / 2 - 0.12, bw / 2 + 0.12, by - 0.97, by - 0.85, 4.55, 4.85, c('rideRed')));
  glow.push(...word(name, 0, by, 4.8, c('neonYellow'), px, 'z', 0.09));
  const chase = loopPoints([[-bw / 2, by + 0.72], [bw / 2, by + 0.72], [bw / 2, by - 0.72], [-bw / 2, by - 0.72]], 0.45)
    .map(([u, y]) => bulb(u, y + 0.07, 4.88, c('bulbWarm'), 0.14));
  // The infield: a kiosk, a couple of palms, a string of bulbs.
  parts.push(box(1.6, 1.9, 1.4, 1.6, G, 0.8, tint('rideTeal', rng)));
  parts.push(span(0.7, 2.5, G + 1.9, G + 2.05, 0.0, 1.6, c('tinRed')));
  glow.push(span(1.0, 2.2, G + 0.9, G + 1.5, 1.5, 1.54, c('glassLit')));
  parts.push(...palm(B, -2.3, -1.6, rng, rng.range(4.6, 5.4)));
  parts.push(...palm(B, 2.6, -2.6, rng, rng.range(4.2, 5.0)));
  const f = festoon([-3.2, roofY, 3.45], [1.6, G + 2.1, 0.8], 0.5, ['bulbWarm', 'neonPink', 'neonAqua'].map(c));
  parts.push(...f.wire);
  glow.push(...f.bulbs);

  // --- The train ---------------------------------------------------------------------------------
  // A car: a tub with a raised nose and two riders' heads. Local +z is forward, +y off the track.
  const red = tint('rideRed', rng);
  const carParts = [
    box(0.95, 0.42, 1.25, 0, 0.12, 0, red),
    box(0.95, 0.3, 0.3, 0, 0.5, 0.55, red),
    box(0.85, 0.5, 0.12, 0, 0.5, -0.5, c('rideYellow')),
    box(0.99, 0.1, 1.29, 0, 0.3, 0, c('rideYellow')),
    ball(0.17, -0.22, 0.82, -0.2, c('horseTan'), { detail: 0 }),
    ball(0.17, 0.22, 0.8, -0.2, c('rideBlue'), { detail: 0 }),
  ];
  const train = instanced(carParts, CARS, 'boardwalk-coaster-train');
  let lead = rng.range(0, 1);
  const basis = new THREE.Matrix4();
  const X = new THREE.Vector3();
  const update = (dt) => {
    const y = curve.getPointAt(lead).y - G;
    const speed = Math.max(COASTER_CRAWL, Math.sqrt(2 * COASTER_G * Math.max(COASTER_PEAK - y, 0) + 2));
    lead = (lead + (speed * dt) / length) % 1;
    for (let i = 0; i < CARS; i++) {
      const f = frameAt((lead - (i * CAR_PITCH) / length + 1) % 1);
      X.crossVectors(f.N, f.T);
      basis.makeBasis(X, f.N, f.T);
      basis.setPosition(f.p.x + f.N.x * 0.06, f.p.y + f.N.y * 0.06, f.p.z + f.N.z * 0.06);
      train.setMatrixAt(i, basis);
    }
    train.instanceMatrix.needsUpdate = true;
  };

  return assemble(block, 'boardwalk-coaster', {
    parts, glow, chase, movers: [train], update,
    anchors: { station: { u: 0, v: 5.4, y: sy }, peak: { u: -4.2, v: -5.6, y: G + COASTER_PEAK } },
  });
}

// --- The carousel ----------------------------------------------------------------------------------

const CAROUSEL_R = 4.4;          // the turning floor
const CAROUSEL_BASE = 0.45;      // the fixed platform it sits on
const CANOPY_Y = 4.1;            // floor to the canopy's eave
const CANOPY_R = 4.75;
const CANOPY_H = 1.7;
const CANOPY_GORES = 12;
const HORSE_RINGS = [{ r: 3.7, n: 10 }, { r: 2.4, n: 6 }];
const HORSES = HORSE_RINGS.reduce((n, ringOf) => n + ringOf.n, 0);
const CAROUSEL_SPIN = 0.5;       // rad/s
const HORSE_Y = 1.45;
const HORSE_SCALE = 1.45;
const HORSE_BOB = 0.32;

export function createCarousel(block, rng) {
  const B = halfOf(block);
  const parts = [];
  const glow = [];
  const lo = -B.hx + 0.9;
  const hi = B.hx - 0.9;
  const white = c('rideWhite');
  parts.push(roundSlab(lo, hi, G - 0.03, G + 0.012, lo, hi, 1.2, tint('concrete', rng, 0.02)));
  // The fixed platform, a step round it, and a rail with a gap toward the camera.
  parts.push(cyl(CANOPY_R + 0.5, CANOPY_R + 0.5, 0.22, 0, G, 0, tint('plankB', rng), 24));
  parts.push(cyl(CAROUSEL_R + 0.25, CAROUSEL_R + 0.25, CAROUSEL_BASE, 0, G, 0, tint('rideRed', rng), 24));
  const RAIL_R = 5.95;
  const posts = [];
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * TAU;
    if (Math.abs(a - Math.PI / 4) < 0.35) continue;                // the gate, facing +X+Z
    posts.push([Math.sin(a) * RAIL_R, Math.cos(a) * RAIL_R, i]);
  }
  posts.forEach(([u, v, i], n) => {
    parts.push(cyl(0.05, 0.05, 0.95, u, G, v, white, 5));
    const next = posts[n + 1];
    if (next && next[2] === i + 1) {
      parts.push(beam([u, G + 0.92, v], [next[0], G + 0.92, next[1]], 0.04, white, 4));
      parts.push(beam([u, G + 0.5, v], [next[0], G + 0.5, next[1]], 0.03, white, 4));
    }
  });
  // A ticket booth and lamps on the corners, palms on the two back ones.
  const [sa, sb] = [c('stripeRed'), c('stripeWhite')];
  const bx = hi - 1.0;
  const bz = lo + 1.3;
  parts.push(box(1.4, 2.0, 1.4, bx, G, bz, tint('rideTeal', rng)));
  for (let i = 0; i < 8; i++) parts.push(((g) => { g.rotateY(Math.PI / 4); g.translate(bx, G, bz); return g; })(sector(1.3, 0.75, 2.0, (i / 8) * TAU, TAU / 8, i % 2 ? sb : sa, 0.05)));
  glow.push(span(bx - 0.45, bx + 0.45, G + 0.95, G + 1.6, bz + 0.7, bz + 0.74, c('glassLit')));
  for (const [u, v] of [[hi - 0.5, hi - 0.5], [lo + 0.5, hi - 0.5], [hi - 0.5, -0.6]]) {
    parts.push(cyl(0.06, 0.09, 3.0, u, G, v, c('iron'), 5));
    glow.push(ball(0.24, u, G + 3.15, v, c('bulbWarm'), { detail: 0 }));
  }
  parts.push(...palm(B, lo + 0.7, lo + 0.7, rng, rng.range(5.6, 6.4)));
  parts.push(...palm(B, hi - 0.9, lo + 3.4, rng, rng.range(4.6, 5.4)));

  // --- What turns ----------------------------------------------------------------------------------
  const spinParts = [];
  const spinGlow = [];
  const gore = TAU / CANOPY_GORES;
  spinParts.push(cyl(CAROUSEL_R, CAROUSEL_R, 0.14, 0, 0, 0, tint('plankC', rng), 24));
  spinParts.push(cyl(0.5, 0.5, CANOPY_Y + CANOPY_H * 0.9, 0, 0.14, 0, c('gold'), 8));
  for (let i = 0; i < CANOPY_GORES; i++) {
    const a = i * gore;
    const [ca, cb] = i % 2 ? [sb, sa] : [sa, sb];
    // The tent, the rounding board leaning out over its eave, and the valance under it (both faces:
    // the far side's inside is what shows under the near side's edge).
    spinParts.push(sector(CANOPY_R, CANOPY_H, CANOPY_Y + 0.55, a, gore, ca, 0.35));
    spinParts.push(arcWall(CANOPY_R + 0.3, CANOPY_R - 0.02, CANOPY_Y, CANOPY_Y + 0.62, a, gore, i % 2 ? c('gold') : c('rideTeal')));
    spinParts.push(arcWall(CANOPY_R - 0.02, CANOPY_R - 0.02, CANOPY_Y - 0.3, CANOPY_Y, a, gore, cb));
    spinParts.push(arcWall(CANOPY_R - 0.04, CANOPY_R - 0.04, CANOPY_Y - 0.3, CANOPY_Y + 0.6, a, gore, cb, true));
    // The drum in the middle: painted panels with a lit mirror on every other one.
    spinParts.push(arcWall(1.15, 1.15, 0.14, CANOPY_Y, a, gore, i % 2 ? c('rideTeal') : white));
    if (i % 2) spinGlow.push(arcWall(1.17, 1.17, 1.0, 2.6, a + gore * 0.25, gore * 0.5, c('glassLit')));
    const m = a + gore / 2;
    spinGlow.push(bulb(Math.sin(m) * (CANOPY_R + 0.2), CANOPY_Y + 0.42, Math.cos(m) * (CANOPY_R + 0.2), c('bulbWarm'), 0.2));
    spinGlow.push(bulb(Math.sin(a) * (CANOPY_R + 0.02), CANOPY_Y - 0.12, Math.cos(a) * (CANOPY_R + 0.02), c(i % 2 ? 'neonPink' : 'neonAqua'), 0.16));
  }
  spinParts.push(cone(0.75, 0.6, 0, CANOPY_Y + 0.55 + CANOPY_H - 0.12, 0, c('gold'), 10));
  spinParts.push(ball(0.3, 0, CANOPY_Y + 0.55 + CANOPY_H + 0.62, 0, c('gold')));
  spinParts.push(cyl(0.03, 0.03, 1.1, 0, CANOPY_Y + CANOPY_H + 1.3, 0, c('iron'), 4));
  spinParts.push(span(0, 0.75, CANOPY_Y + CANOPY_H + 1.95, CANOPY_Y + CANOPY_H + 2.38, -0.02, 0.02, sa));
  // A brass pole for every horse, floor to canopy.
  const seats = HORSE_RINGS.flatMap(({ r, n }, ringIndex) => Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU + ringIndex * 0.3;
    return { u: Math.cos(a) * r, v: Math.sin(a) * r, yaw: Math.PI / 2 - a, phase: i * 2.4 + ringIndex };
  }));
  seats.forEach(({ u, v }) => spinParts.push(cyl(0.035, 0.035, CANOPY_Y + 0.4, u, 0.14, v, c('brass'), 4)));

  // A horse, nose along +x, its pole through the saddle. White, tinted per instance.
  const saddle = c('rideRed');
  const horseParts = [
    ball(1, 0, 0, 0, c('tintWhite'), { sx: 0.56, sy: 0.27, sz: 0.2 }),
    beam([0.36, 0.08, 0], [0.62, 0.52, 0], 0.11, c('tintWhite'), 5),
    ball(1, 0.76, 0.56, 0, c('tintWhite'), { sx: 0.24, sy: 0.13, sz: 0.11 }),
    beam([-0.5, 0.05, 0], [-0.78, -0.25, 0], 0.05, c('tintGrey'), 4),
    box(0.34, 0.1, 0.46, 0, 0.2, 0, saddle),
    box(0.62, 0.06, 0.44, 0, 0.08, 0, c('gold')),
  ];
  for (const [x0, x1] of [[0.36, 0.5], [0.28, 0.2], [-0.36, -0.52], [-0.28, -0.2]]) {
    horseParts.push(beam([x0, -0.1, x0 > 0 ? 0.1 : -0.1], [x1, -0.62, x0 > 0 ? 0.1 : -0.1], 0.05, c('tintWhite'), 4));
  }
  horseParts.forEach((g) => g.scale(HORSE_SCALE, HORSE_SCALE, HORSE_SCALE));
  const horses = instanced(horseParts, HORSES, 'boardwalk-carousel-horses');
  const coats = ['horseWhite', 'horseTan', 'horseWhite', 'horseGrey', 'horseWhite', 'horseBlack', 'horseTan'].map((n) => new THREE.Color(c(n)));
  seats.forEach((_, i) => horses.setColorAt(i, coats[i % coats.length]));

  const spin = new THREE.Group();
  spin.name = 'boardwalk-carousel-spin';
  spin.position.set(0, G + CAROUSEL_BASE, 0);
  const lights = glowMesh(spinGlow, 'boardwalk-carousel-lights');
  spin.add(solidMesh(spinParts, 'boardwalk-carousel-deck'), lights, horses);

  const m = new THREE.Matrix4();
  const update = (dt, clock) => {
    spin.rotation.y += dt * CAROUSEL_SPIN;
    seats.forEach((s, i) => {
      m.makeRotationY(s.yaw);
      m.setPosition(s.u, HORSE_Y + HORSE_BOB * Math.sin(clock * 2.2 + s.phase), s.v);
      horses.setMatrixAt(i, m);
    });
    horses.instanceMatrix.needsUpdate = true;
  };

  return assemble(block, 'boardwalk-carousel', {
    parts, glow, movers: [spin], lit: [lights], update,
    anchors: { centre: { u: 0, v: 0, r: CANOPY_R }, gate: { u: 4.2, v: 4.2, w: 2.2 } },
  });
}
