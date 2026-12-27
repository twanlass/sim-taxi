import * as THREE from 'three';
import { bakeColor, bakeColors, softenNormals } from '../../util/geo.js';
import { jitterColor } from '../../palette.js';
import {
  G, P, arcWall, assemble, awning, ball, beam, box, bulb, c, cone, cyl, festoon, glowMesh, halfOf,
  loopPoints, palm, prism, ring, roundSlab, solidMesh, span, timber, word, wordDown, wordWidth,
} from './boardwalk-parts.js';
import { star, surfboard, umbrella } from './boardwalk-fillers.js';

// The boardwalk's set pieces that are places rather than rides: the pier arcade, the beach, the
// surf shop, the ice cream stand, the plank pier with its launch ramp, and the mini golf.

const TAU = Math.PI * 2;
const tint = (name, rng, l = 0.025) => jitterColor(c(name), rng, { h: 0.008, s: 0.03, l });
const SURF = ['surfA', 'surfB', 'surfC', 'surfD', 'surfE'];
const PAIRS = [['stripeRed', 'stripeWhite'], ['stripeBlue', 'stripeWhite'], ['stripeTeal', 'stripeWhite'], ['stripeYellow', 'stripeRed'], ['stripePink', 'stripeWhite']];

/** A sandy lot from edge to edge of the platform, with lighter and darker drifts on it. */
function sandLot(parts, rng, half, drifts = 9) {
  parts.push(span(-half, half, G - 0.04, G, -half, half, tint('sand', rng, 0.02)));
  for (let i = 0; i < drifts; i++) {
    const r = rng.range(0.9, 2.0);
    parts.push(ball(r, rng.range(-half + r, half - r), G - 0.02, rng.range(-half + r, half - r),
      c(rng.pick(['sandLight', 'sandDark'])), { sy: 0.07, sx: rng.range(0.8, 1.4) }));
  }
}

/** A flag on a pole: the pole's foot at (x, y, z), the cloth flying toward +x. */
function flag(x, y, z, h, col, w = 0.8) {
  return [cyl(0.03, 0.04, h, x, y, z, c('iron'), 4), span(x, x + w, y + h - 0.5, y + h - 0.04, z - 0.02, z + 0.02, col)];
}

// --- The pier arcade ---------------------------------------------------------------------------------
// A barrel-vaulted hall behind a stepped false front, twin towers on its corners, and the biggest
// sign on the shore: ARCADE in bulbs under a sunburst, with a chase round the board.

const HALL = { x: 5.4, z0: -5.4, z1: 2.4, h: 3.8, rise: 2.1 };
const TOWER = { w: 1.9, h: 7.0 };

export function createPierArcade(block, rng) {
  const B = halfOf(block);
  const parts = [];
  const glow = [];
  const half = B.hx - 0.9;
  const wall = tint(rng.pick(['arcCream', 'arcMustard', 'arcCoral']), rng);
  const trim = c('rideRed');
  const dark = c('signBoard');
  parts.push(roundSlab(-half, half, G - 0.03, G + 0.012, -half, half, 0.8, tint('plankA', rng)));
  const top = G + HALL.h;
  const fz = HALL.z1;
  parts.push(span(-HALL.x, HALL.x, G, top, HALL.z0, fz, wall));
  parts.push(span(-HALL.x - 0.08, HALL.x + 0.08, top - 0.22, top + 0.06, HALL.z0 - 0.08, fz + 0.08, trim));
  // The vault: half a cylinder on its side, squashed to a low arc, with ribs across it.
  const span0 = (fz - HALL.z0) / 2 - 0.25;
  const vault = (len, r, x, col) => {
    const geo = new THREE.CylinderGeometry(r, r, len, 14, 1, false, 0, Math.PI);
    geo.rotateZ(Math.PI / 2);
    geo.scale(1, HALL.rise / span0, 1);
    geo.translate(x, top + 0.06, (HALL.z0 + fz) / 2);
    return softenNormals(bakeColor(geo, col), 40);
  };
  parts.push(vault(HALL.x * 2 - 0.3, span0, 0, tint('tinTeal', rng)));
  for (let u = -4.5; u <= 4.6; u += 1.8) parts.push(vault(0.22, span0 + 0.07, u, c('decoTrim')));
  // The fan light in the vault's end, on the side the camera has.
  const fan = new THREE.CylinderGeometry(span0 * 0.7, span0 * 0.7, 0.06, 12, 1, false, 0, Math.PI);
  fan.rotateZ(Math.PI / 2);
  fan.scale(1, HALL.rise / span0, 1);
  fan.translate(HALL.x - 0.13, top + 0.07, (HALL.z0 + fz) / 2);
  glow.push(bakeColor(fan, c('glassLit')));

  // The false front: stepped shoulders up to the sign board.
  const px = 0.25;
  const sw = wordWidth('ARCADE', px) + 0.8;
  const sy0 = top + 0.25;
  const sy1 = sy0 + px * 5 + 0.9;
  parts.push(span(-HALL.x, HALL.x, top, top + 0.9, fz - 0.35, fz + 0.02, wall));
  parts.push(span(-sw / 2 - 0.5, sw / 2 + 0.5, top, sy1 + 0.3, fz - 0.4, fz + 0.06, wall));
  parts.push(span(-sw / 2 - 0.6, sw / 2 + 0.6, sy1 + 0.3, sy1 + 0.48, fz - 0.45, fz + 0.12, trim));
  parts.push(span(-sw / 2, sw / 2, sy0, sy1, fz + 0.06, fz + 0.16, dark));
  glow.push(...word('ARCADE', 0, (sy0 + sy1) / 2, fz + 0.16, c('neonYellow'), px, 'z', 0.1));
  const chase = loopPoints([[-sw / 2 - 0.1, sy1 + 0.08], [sw / 2 + 0.1, sy1 + 0.08], [sw / 2 + 0.1, sy0 - 0.08], [-sw / 2 - 0.1, sy0 - 0.08]], 0.42)
    .map(([u, y]) => bulb(u, y + 0.08, fz + 0.22, c('bulbWarm'), 0.16));
  // The sunburst over it: a half disc and rays.
  const sun = new THREE.CylinderGeometry(1.0, 1.0, 0.3, 12, 1, false, 0, Math.PI);
  sun.rotateZ(Math.PI / 2);
  sun.rotateY(Math.PI / 2);
  sun.translate(0, sy1 + 0.48, fz - 0.15);
  parts.push(softenNormals(bakeColor(sun, c('gold')), 40));
  for (let i = 0; i < 9; i++) {
    const a = Math.PI * (0.08 + (i / 8) * 0.84);
    const from = [Math.cos(a) * 1.15, sy1 + 0.48 + Math.sin(a) * 1.15, fz - 0.1];
    const to = [Math.cos(a) * (i % 2 ? 2.0 : 2.5), sy1 + 0.48 + Math.sin(a) * (i % 2 ? 2.0 : 2.5), fz - 0.1];
    glow.push(timber(from, to, 0.13, c(i % 2 ? 'neonPink' : 'neonYellow')));
  }

  // The doors: three lit bays under awnings, and the long side's windows.
  const [sa, sb] = rng.pick(PAIRS).map(c);
  for (const u of [-3.1, 0, 3.1]) {
    glow.push(span(u - 1.05, u + 1.05, G, G + 2.15, fz, fz + 0.04, c('glassLit')));
    parts.push(span(u - 0.06, u + 0.06, G, G + 2.15, fz + 0.04, fz + 0.09, dark));
    parts.push(span(u - 1.15, u + 1.15, G + 2.15, G + 2.3, fz, fz + 0.1, dark));
    parts.push(...awning(u - 1.3, u + 1.3, G + 3.0, fz, 1.0, 0.5, sa, sb, 'z', 0.52));
  }
  for (const v of [-3.6, -1.2]) {
    glow.push(span(HALL.x, HALL.x + 0.04, G + 0.7, G + 2.2, v - 0.85, v + 0.85, c('glassLit')));
    parts.push(span(HALL.x, HALL.x + 0.08, G + 0.7, G + 2.2, v - 0.05, v + 0.05, dark));
  }
  parts.push(...awning(HALL.z0 + 0.4, fz - 1.3, G + 3.0, HALL.x, 0.9, 0.45, sa, sb, 'x', 0.52));
  const side = rng.pick(['PRIZES', 'GAMES', 'SKEE BALL', 'PINBALL']);
  const spx = Math.min(0.2, 5.4 / wordWidth(side, 1));
  parts.push(span(HALL.x + 0.08, HALL.x + 0.16, top - 0.2, top + 1.05, -1.6 - wordWidth(side, spx) / 2 - 0.3, -1.6 + wordWidth(side, spx) / 2 + 0.3, dark));
  glow.push(...word(side, HALL.x + 0.16, top + 0.42, -1.6, c('neonAqua'), spx, 'x', 0.08));

  // The towers, forward of the front on its corners, under pyramid caps.
  const tops = [];
  for (const s of [-1, 1]) {
    const tx = s * (HALL.x - TOWER.w / 2 + 0.25);
    // Flush with the front, not forward of it: a tower standing proud on the +X corner hides the
    // end of the sign from the camera (0.95 proud cost the E of ARCADE).
    const tz = fz - TOWER.w / 2 + 0.2;
    const ty = G + TOWER.h;
    parts.push(box(TOWER.w, TOWER.h, TOWER.w, tx, G, tz, wall));
    for (const y of [top, ty - 1.5, ty - 0.15]) parts.push(box(TOWER.w + 0.16, 0.2, TOWER.w + 0.16, tx, y, tz, trim));
    const cap = cone(TOWER.w * 0.86, 1.7, 0, 0, 0, tint('tinTeal', rng), 4);
    cap.rotateY(Math.PI / 4);
    cap.translate(tx, ty, tz);
    parts.push(cap);
    glow.push(span(tx - 0.3, tx + 0.3, ty - 1.2, ty - 0.45, tz + TOWER.w / 2, tz + TOWER.w / 2 + 0.04, c('glassLit')));
    glow.push(span(tx + TOWER.w / 2, tx + TOWER.w / 2 + 0.04, ty - 1.2, ty - 0.45, tz - 0.3, tz + 0.3, c('glassLit')));
    for (const y of [G + 1.2, G + 2.6]) parts.push(span(tx - 0.28, tx + 0.28, y, y + 0.9, tz + TOWER.w / 2, tz + TOWER.w / 2 + 0.04, c('glass')));
    tops.push([tx, ty + 1.7, tz]);
  }
  parts.push(...flag(tops[0][0], tops[0][1] - 0.2, tops[0][2], 1.8, sa));
  // Coin rides and gumball machines out on the apron.
  for (let i = 0; i < 3; i++) {
    const u = -1.9 + i * 0.75;
    parts.push(cyl(0.12, 0.2, 0.85, u, G, half - 0.8, c('rideRed'), 6));
    parts.push(ball(0.27, u, G + 1.08, half - 0.8, c(['surfB', 'surfC', 'surfD'][i]), { detail: 1 }));
  }
  parts.push(box(1.1, 0.3, 0.7, 1.4, G, half - 0.9, c('steel')));
  parts.push(ball(1, 1.4, G + 0.72, half - 0.9, c('rideBlue'), { sx: 0.62, sy: 0.33, sz: 0.3 }));
  parts.push(cone(0.2, 0.5, 2.05, G + 0.5, half - 0.9, c('rideRed'), 6));

  // What turns: a star on the +X tower's cap.
  const spinner = new THREE.Group();
  spinner.position.set(...tops[1]);
  const starSolid = [cyl(0.05, 0.05, 1.0, 0, -0.1, 0, c('iron'), 4), star(1.0, 0.18, c('gold'))];
  starSolid[1].translate(0, 1.75, 0);
  const starLit = [star(0.62, 0.3, c('neonYellow'))];
  starLit[0].translate(0, 1.75, 0);
  const lit = glowMesh(starLit, 'boardwalk-arcade-star-lit');
  spinner.add(solidMesh(starSolid, 'boardwalk-arcade-star'), lit);
  const update = (dt) => { spinner.rotation.y += dt * 1.1; };

  return assemble(block, 'boardwalk-arcade', {
    parts, glow, chase, movers: [spinner], lit: [lit], update,
    anchors: { doors: { u: 0, v: fz, w: 8.4 } },
  });
}

// --- The beach ---------------------------------------------------------------------------------------
// A block of sand with everything on it loose: umbrellas, loungers, a volleyball net, a row of
// boards stuck in the sand, a sandcastle. All of it is listed in `anchors.smash` so the game can
// make it scatter; the lifeguard tower and the cabanas along the back are the solid part.

export function createBeach(block, rng) {
  const B = halfOf(block);
  const parts = [];
  const glow = [];
  const half = B.hx - 0.3;
  const smash = [];
  sandLot(parts, rng, half, 14);

  // Changing cabanas along the back: striped boxes under pyramid roofs.
  const cabanas = 5;
  for (let i = 0; i < cabanas; i++) {
    const u = -half + 1.2 + i * 1.75;
    const v = -half + 1.1;
    const [a, b] = PAIRS[(i + rng.int(0, 4)) % PAIRS.length].map(c);
    parts.push(box(1.5, 2.0, 1.4, u, G, v, b));
    for (const k of [-0.5, 0, 0.5]) parts.push(span(u + k - 0.13, u + k + 0.13, G, G + 2.0, v + 0.7, v + 0.73, a));
    parts.push(span(u - 0.3, u + 0.3, G, G + 1.5, v + 0.73, v + 0.76, c('door')));
    const roof = cone(1.2, 0.8, 0, 0, 0, a, 4);
    roof.rotateY(Math.PI / 4);
    roof.translate(u, G + 2.0, v);
    parts.push(roof);
  }

  // The lifeguard tower: a hut on splayed legs with a ramp down toward the camera, flying a flag.
  const [tu, tv] = [half - 2.3, -half + 2.6];
  const deck = G + 2.3;
  const red = c('guardRed');
  const white = c('guardWhite');
  for (const [su, sv] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    parts.push(timber([tu + su * 1.35, G, tv + sv * 1.35], [tu + su * 1.0, deck, tv + sv * 1.0], 0.16, c('pile')));
  }
  parts.push(timber([tu - 1.2, G + 0.4, tv + 1.2], [tu + 1.05, deck - 0.3, tv + 1.05], 0.1, c('pile')));
  parts.push(timber([tu + 1.2, G + 0.4, tv - 1.2], [tu + 1.05, deck - 0.3, tv + 1.05], 0.1, c('pile')));
  parts.push(span(tu - 1.35, tu + 1.35, deck, deck + 0.16, tv - 1.35, tv + 1.35, c('plankC')));
  parts.push(span(tu - 0.95, tu + 0.75, deck + 0.16, deck + 1.7, tv - 0.95, tv + 0.55, white));
  parts.push(span(tu - 0.95, tu + 0.75, deck + 0.75, deck + 1.05, tv + 0.55, tv + 0.58, red));
  parts.push(span(tu + 0.75, tu + 0.78, deck + 0.75, deck + 1.05, tv - 0.95, tv + 0.55, red));
  parts.push(span(tu - 0.5, tu + 0.3, deck + 0.85, deck + 1.45, tv + 0.58, tv + 0.61, c('glass')));
  const roof = box(2.3, 0.14, 2.3, 0, 0, 0, red);
  roof.rotateX(0.18);
  roof.translate(tu - 0.1, deck + 1.85, tv - 0.15);
  parts.push(roof);
  for (const [a, b] of [[[tu - 1.3, tv + 1.3], [tu + 1.3, tv + 1.3]], [[tu + 1.3, tv + 1.3], [tu + 1.3, tv - 1.3]]]) {
    parts.push(beam([a[0], deck + 0.85, a[1]], [b[0], deck + 0.85, b[1]], 0.04, white, 4));
    for (const t of [0, 0.5, 1]) parts.push(cyl(0.04, 0.04, 0.7, a[0] + (b[0] - a[0]) * t, deck + 0.16, a[1] + (b[1] - a[1]) * t, white, 4));
  }
  // The ramp, as a tilted plank.
  const ramp = box(1.0, 0.1, 3.3, 0, 0, 0, c('plankC'));
  ramp.rotateX(Math.atan2(2.3, 2.4));
  ramp.translate(tu - 0.7, G + 1.2, tv + 2.5);
  parts.push(ramp);
  parts.push(...flag(tu + 0.6, deck + 1.9, tv - 0.8, 1.9, red, 0.9));
  parts.push(ball(1, tu + 1.05, deck + 0.42, tv + 0.9, c('surfA'), { sx: 0.16, sy: 0.3, sz: 0.16 }));

  // The volleyball court: rope lines on the sand, two posts and a net across.
  const court = { u0: -1.6, u1: 4.6, v0: 0.2, v1: 3.6 };
  const cu = (court.u0 + court.u1) / 2;
  for (const [a, b, d, e] of [[court.u0, court.u1, court.v0, court.v0 + 0.07], [court.u0, court.u1, court.v1 - 0.07, court.v1],
    [court.u0, court.u0 + 0.07, court.v0, court.v1], [court.u1 - 0.07, court.u1, court.v0, court.v1]]) {
    parts.push(span(a, b, G, P, d, e, c('rope')));
  }
  for (const v of [court.v0 - 0.3, court.v1 + 0.3]) parts.push(cyl(0.06, 0.07, 2.5, cu, G, v, c('woodWhite'), 5));
  parts.push(span(cu - 0.02, cu + 0.02, G + 1.35, G + 2.3, court.v0 - 0.3, court.v1 + 0.3, c('net')));
  parts.push(span(cu - 0.035, cu + 0.035, G + 2.3, G + 2.4, court.v0 - 0.3, court.v1 + 0.3, c('woodWhite')));
  parts.push(ball(0.22, cu + 1.4, G + 0.2, court.v1 - 0.9, c('surfE'), { detail: 1 }));
  smash.push({ u: cu, v: (court.v0 + court.v1) / 2, r: 2.0, kind: 'net' });

  // Umbrellas, each over a towel and a lounger.
  const spots = [[-4.9, 1.2], [-3.4, 3.9], [-4.6, -2.0], [-1.6, -2.3], [1.4, -2.6], [-0.9, 5.2], [2.6, 5.3]];
  spots.forEach(([u0, v0], i) => {
    const u = u0 + rng.jitter(0.35);
    const v = v0 + rng.jitter(0.35);
    const [a, b] = PAIRS[(i + rng.int(0, 4)) % PAIRS.length].map(c);
    parts.push(...umbrella(u, G - 0.05, v, a, b, { r: rng.range(1.05, 1.3), h: rng.range(1.9, 2.2), tilt: rng.jitter(0.14) }));
    const towel = c(rng.pick(['stripeBlue', 'stripeYellow', 'stripePink', 'stripeTeal', 'stripeRed']));
    parts.push(span(u + 0.25, u + 1.0, G, P, v + 0.2, v + 1.6, towel));
    parts.push(span(u + 0.25, u + 1.0, P, P + 0.008, v + 0.75, v + 1.05, c('stripeWhite')));
    if (i % 2 === 0) {
      parts.push(span(u - 0.95, u - 0.35, G + 0.22, G + 0.3, v + 0.1, v + 1.5, c('woodWhite')));
      const backrest = box(0.6, 0.08, 0.7, 0, 0, 0, c('woodWhite'));
      backrest.rotateX(0.7);
      backrest.translate(u - 0.65, G + 0.48, v + 0.05);
      parts.push(backrest);
      for (const k of [0.3, 1.3]) parts.push(span(u - 0.9, u - 0.4, G, G + 0.22, v + k - 0.04, v + k + 0.04, c('pile')));
    }
    smash.push({ u, v, r: 1.2, kind: 'umbrella' });
  });

  // Boards stuck in the sand along the front, a sandcastle, a boat hauled up, the odd beach ball.
  for (let i = 0; i < 6; i++) {
    const u = 2.2 + i * 0.68;
    const v = half - 0.9 - (i % 2) * 0.35;
    parts.push(...surfboard(u, G - 0.3, v, c(SURF[i % SURF.length]), { len: rng.range(2.3, 2.9), lean: rng.jitter(0.12), stripe: c(SURF[(i + 2) % SURF.length]) }));
    smash.push({ u, v, r: 0.4, kind: 'board' });
  }
  const [su, sv] = [-4.6, 4.9];
  const sandCol = c('sandLight');
  parts.push(box(1.5, 0.35, 1.5, su, G, sv, sandCol));
  parts.push(box(0.9, 0.4, 0.9, su, G + 0.35, sv, sandCol));
  for (const [du, dv] of [[-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6]]) {
    parts.push(cyl(0.2, 0.24, 0.65, su + du, G, sv + dv, sandCol, 6));
    parts.push(cone(0.24, 0.3, su + du, G + 0.65, sv + dv, sandCol, 6));
  }
  parts.push(cone(0.28, 0.4, su, G + 0.75, sv, sandCol, 6));
  parts.push(...flag(su, G + 1.1, sv, 0.6, c('stripeRed'), 0.35));
  smash.push({ u: su, v: sv, r: 0.9, kind: 'castle' });
  const boat = ball(1, 0, 0, 0, red, { detail: 2, sx: 1.6, sy: 0.5, sz: 0.62 });
  boat.rotateY(0.5);
  boat.translate(1.3, G + 0.2, -4.4);
  parts.push(boat);
  const thwart = box(2.5, 0.07, 0.85, 0, 0, 0, white);
  thwart.rotateY(0.5);
  thwart.translate(1.3, G + 0.52, -4.4);
  parts.push(thwart);
  for (const [u, v, col] of [[0.4, -0.6, 'surfC'], [-2.6, 0.9, 'surfD'], [4.9, -0.4, 'surfB']]) {
    parts.push(ball(0.3, u, G + 0.28, v, c(col), { detail: 1 }));
    smash.push({ u, v, r: 0.3, kind: 'ball' });
  }
  parts.push(box(0.7, 0.45, 0.45, -2.6, G, -3.2, c('stripeBlue')));
  parts.push(box(0.74, 0.1, 0.49, -2.6, G + 0.45, -3.2, white));
  parts.push(...palm(B, -half + 0.9, -1.2, rng, rng.range(5.4, 6.2)));
  parts.push(...palm(B, -half + 0.8, 2.6, rng, rng.range(4.4, 5.2)));

  return assemble(block, 'boardwalk-beach', {
    parts, glow,
    anchors: { smash, tower: { u: tu, v: tv, r: 1.9 }, court: { u: cu, v: (court.v0 + court.v1) / 2, w: court.u1 - court.u0, d: court.v1 - court.v0 } },
  });
}

// --- The surf shop ---------------------------------------------------------------------------------
// A clapboard shop with a great white coming up through its roof and a surfboard the height of a
// house for a sign. The shark and the board are both turned to face the camera's corner.

const SHARK_SCALE = 1.5;

/** The shark, nose along +y and back along +z, about 5 long before `scale`. */
function sharkParts(scale) {
  const profile = [[0.02, -2.6], [0.45, -2.0], [0.9, -0.9], [1.02, 0.1], [0.92, 1.0], [0.6, 1.8], [0.2, 2.3], [0.02, 2.42]];
  const body = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 12).toNonIndexed();
  body.scale(0.92, 1, 1);
  // Grey above, pale below, by which way each corner faces off the spine.
  const pos = body.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const grey = new THREE.Color(c('sharkGrey'));
  const belly = new THREE.Color(c('sharkBelly'));
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getX(i), pos.getZ(i)) || 1;
    const col = pos.getZ(i) / r < -0.35 ? belly : grey;
    colors.set([col.r, col.g, col.b], i * 3);
  }
  const out = [softenNormals(bakeColors(body, colors), 60)];
  // The mouth: a red hollow set into the underside of the snout, ringed with teeth.
  out.push(ball(1, 0, 1.35, -0.42, c('sharkMouth'), { sx: 0.58, sy: 0.7, sz: 0.4 }));
  for (let i = 0; i < 9; i++) {
    const a = (i / 8) * Math.PI;
    const tooth = cone(0.09, 0.26, 0, 0, 0, c('tooth'), 4);
    tooth.rotateX(Math.PI / 2 + 0.3);
    tooth.translate(Math.cos(a) * 0.5, 1.45 + Math.sin(a) * 0.62, -0.62);
    out.push(tooth);
    if (i > 0 && i < 8) {
      const low = cone(0.08, 0.2, 0, 0, 0, c('tooth'), 4);
      low.rotateX(Math.PI / 2 + 0.3);
      low.translate(Math.cos(a) * 0.46, 1.3 - Math.sin(a) * 0.52, -0.66);
      out.push(low);
    }
  }
  for (const s of [-1, 1]) out.push(ball(0.1, s * 0.52, 1.75, 0.02, c('eye'), { detail: 0 }));
  // Fins: the profile's x runs along the body and its y stands off it.
  const fin = (points, t, col) => {
    const geo = prism(points, t, col);
    geo.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
    return geo;
  };
  const dorsal = fin([[-0.9, 0], [0.5, 0], [-0.8, 1.25]], 0.12, c('sharkGrey'));
  dorsal.translate(0, 0.1, 0.9);
  out.push(dorsal);
  for (const s of [-1, 1]) {
    const pec = fin([[-0.5, 0], [0.4, 0], [-0.7, 1.2]], 0.1, c('sharkGrey'));
    pec.rotateY(s * 1.9);
    pec.translate(s * 0.75, 0.5, -0.3);
    out.push(pec);
  }
  out.forEach((geo) => geo.scale(scale, scale, scale));
  return out;
}

export function createSurfShop(block, rng) {
  const B = halfOf(block);
  const parts = [];
  const glow = [];
  const half = B.hx - 0.9;
  sandLot(parts, rng, half, 8);
  const S = { x0: -half + 0.2, x1: 1.9, z0: -half + 0.2, z1: 0.4, h: 3.3 };
  const wallName = rng.pick(['shackTeal', 'shackBlue', 'shackMustard']);
  const wall = tint(wallName, rng, 0.03);
  const trim = c('woodWhite');
  const top = G + S.h;
  const mid = (S.x0 + S.x1) / 2;
  parts.push(span(S.x0, S.x1, G, top, S.z0, S.z1, wall));
  parts.push(span(S.x0 - 0.04, S.x1 + 0.04, G, G + 0.55, S.z0 - 0.04, S.z1 + 0.04, c('plankB')));
  parts.push(span(S.x1 - 0.12, S.x1 + 0.05, G + 0.55, top, S.z1 - 0.12, S.z1 + 0.05, trim));
  parts.push(span(S.x0 + 0.2, S.x1 - 0.2, top - 0.2, top + 0.03, S.z0 + 0.2, S.z1 - 0.2, c('tinGrey')));
  // The false front and its sign.
  const text = 'SURF SHOP';
  const px = Math.min(0.17, (S.x1 - S.x0 - 0.7) / wordWidth(text, 1));
  const fy = top + 1.25;
  parts.push(span(S.x0, S.x1, top, fy, S.z1 - 0.25, S.z1, wall));
  parts.push(span(S.x0 - 0.1, S.x1 + 0.1, fy, fy + 0.14, S.z1 - 0.32, S.z1 + 0.07, trim));
  parts.push(span(mid - wordWidth(text, px) / 2 - 0.3, mid + wordWidth(text, px) / 2 + 0.3, top - 0.05, fy - 0.15, S.z1, S.z1 + 0.08, c('signBoard')));
  glow.push(...word(text, mid, (top - 0.05 + fy - 0.15) / 2, S.z1 + 0.08, c('neonAqua'), px, 'z', 0.08));
  // The porch: a plank deck under a striped awning on posts, the shopfront behind it.
  const pz = S.z1 + 1.7;
  parts.push(span(S.x0, S.x1, G, G + 0.22, S.z1, pz, tint('plankA', rng)));
  const [sa, sb] = rng.pick(PAIRS).map(c);
  parts.push(...awning(S.x0, S.x1, G + 2.75, S.z1, 1.75, 0.5, sa, sb, 'z', 0.6));
  for (let u = S.x0 + 0.15; u <= S.x1; u += (S.x1 - S.x0 - 0.3) / 3) parts.push(span(u - 0.07, u + 0.07, G + 0.22, G + 2.25, pz - 0.2, pz - 0.06, trim));
  glow.push(span(S.x0 + 0.4, mid - 0.8, G + 0.85, G + 2.0, S.z1, S.z1 + 0.04, c('glassLit')));
  glow.push(span(mid + 0.8, S.x1 - 0.4, G + 0.85, G + 2.0, S.z1, S.z1 + 0.04, c('glassLit')));
  parts.push(span(mid - 0.5, mid + 0.5, G + 0.22, G + 2.0, S.z1, S.z1 + 0.05, c('door')));
  // The side wall: a window and a rack of boards for hire.
  glow.push(span(S.x1, S.x1 + 0.04, G + 1.0, G + 2.1, S.z0 + 0.8, S.z0 + 2.6, c('glassLit')));
  parts.push(span(S.x1, S.x1 + 0.3, G + 1.75, G + 1.85, -2.9, -0.1, c('pile')));
  for (let i = 0; i < 5; i++) {
    parts.push(...surfboard(S.x1 + 0.55, G, -2.7 + i * 0.6, c(SURF[(i + rng.int(0, 4)) % SURF.length]),
      { face: 'x', len: rng.range(2.2, 2.7), lean: 0.2, stripe: c('surfE') }));
  }

  // The shark, up through the roof toward the camera's corner, with the planks it broke.
  // Across the camera's line of sight (screen right is +x -z), not at it: head on, a shark is a
  // spiky ball; in profile it is a snout, a mouth and a fin, which is the whole silhouette.
  const dir = new THREE.Vector3(1, 1.15, -0.55).normalize();
  const back = new THREE.Vector3(0, 1, 0).addScaledVector(dir, -dir.y).normalize();
  const basis = new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(dir, back), dir, back);
  const hole = [S.x0 + 3.0, top, S.z0 + 3.4];
  for (const geo of sharkParts(SHARK_SCALE)) {
    geo.applyMatrix4(basis);
    geo.translate(hole[0] + dir.x * 1.3, hole[1] + dir.y * 1.3, hole[2] + dir.z * 1.3);
    parts.push(geo);
  }
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.3;
    const plank = box(0.3, 0.07, 1.1, 0, 0, 0, c(i % 2 ? 'plankC' : 'tinGrey'));
    plank.translate(0, 0, 0.55);
    plank.rotateX(-rng.range(0.5, 1.1));
    plank.rotateY(a);
    plank.translate(hole[0] + Math.sin(a) * 1.5, top + 0.03, hole[2] + Math.cos(a) * 1.5);
    parts.push(plank);
  }

  // The sign: a surfboard stood on end on the open corner, SURF down it.
  // Out to the +X side and close to the shop's front line, so it stands beside the fascia sign in
  // the camera's view and not across it.
  const [bu, bv] = [half - 1.5, 1.3];
  const BOARD_H = 7.4;
  const sign = [
    ball(1, 0, BOARD_H / 2 + 0.5, 0, tint('surfA', rng), { detail: 2, sx: 1.05, sy: BOARD_H / 2, sz: 0.2 }),
    ball(1, 0, BOARD_H / 2 + 0.5, 0.12, c('surfE'), { detail: 2, sx: 0.78, sy: BOARD_H / 2 - 0.4, sz: 0.12 }),
    box(1.2, 0.5, 0.9, 0, 0, 0, c('concrete')),
  ];
  const signLit = wordDown('SURF', 0, BOARD_H / 2 + 0.6, 0.24, c('neonPink'), 0.17, 'z', 0.08);
  for (const geo of [...sign, ...signLit]) { geo.rotateY(Math.PI / 4); geo.translate(bu, G, bv); }
  parts.push(...sign);
  glow.push(...signLit);
  parts.push(...palm(B, half - 0.8, -half + 1.0, rng, rng.range(5.0, 6.0)));
  parts.push(...palm(B, -half + 1.0, half - 1.0, rng, rng.range(4.2, 5.0)));
  parts.push(...umbrella(0.4, G - 0.05, half - 1.4, sa, sb, { r: 1.2, h: 2.1, tilt: 0.1 }));
  parts.push(span(1.0, 1.7, G + 0.3, G + 0.38, half - 2.1, half - 0.7, trim));

  return assemble(block, 'boardwalk-surfshop', {
    parts, glow,
    anchors: { sign: { u: bu, v: bv, r: 1.1, h: BOARD_H }, porch: { u: mid, v: pz, w: S.x1 - S.x0 } },
  });
}

// --- The ice cream stand -----------------------------------------------------------------------------
// A round striped kiosk with a three-scoop cone on its roof, leaning and slowly turning.

const KIOSK = { u: -1.3, v: -1.3, r: 2.3, h: 3.0 };
const CONE_H = 2.7;
const CONE_SPIN = 0.35;

export function createIceCream(block, rng) {
  const B = halfOf(block);
  const parts = [];
  const glow = [];
  const half = B.hx - 0.9;
  parts.push(roundSlab(-half, half, G - 0.03, G, -half, half, 1.0, tint('concrete', rng, 0.02)));
  // A checkerboard patio in front of the counter.
  for (let i = 0; i < 6; i++) {
    for (let j = 0; j < 6; j++) {
      if ((i + j) % 2) continue;
      parts.push(span(-1.2 + i * 1.05, -1.2 + (i + 1) * 1.05, G, P, -1.2 + j * 1.05, -1.2 + (j + 1) * 1.05, c('kioskPink')));
    }
  }
  const { u, v, r, h } = KIOSK;
  const kiosk = [];
  const kioskLit = [];
  const N = 14;
  for (let i = 0; i < N; i++) {
    kiosk.push(arcWall(r, r, 0, h, (i / N) * TAU, TAU / N, c(i % 2 ? 'kioskPink' : 'kioskCream')));
    // The awning: a striped skirt flaring out over the counter.
    kiosk.push(arcWall(r + 0.05, r + 0.8, h - 0.6, h - 0.15, (i / N) * TAU, TAU / N, c(i % 2 ? 'stripeWhite' : 'stripePink')));
  }
  kiosk.push(cyl(r + 0.12, r + 0.12, 0.2, 0, h - 0.2, 0, c('kioskCream'), 20));
  kiosk.push(cyl(r + 0.3, r + 0.3, 0.1, 0, 0.95, 0, c('woodWhite'), 20));
  // The serving hatch wraps the quarter facing the camera (angle 0 is +z, a quarter turn on is +x).
  // Cut on the wall's own facets: one wide arc is two long chords, which pass inside the wall.
  for (let i = -1; i < 5; i++) kioskLit.push(arcWall(r + 0.03, r + 0.03, 1.05, 2.1, (i / N) * TAU, TAU / N, c('glassLit')));
  for (const geo of kiosk) { geo.translate(u, G, v); parts.push(geo); }
  for (const geo of kioskLit) { geo.translate(u, G, v); glow.push(geo); }
  for (let i = 0; i < 4; i++) {
    const a = -0.1 + i * 0.6;
    parts.push(cyl(0.2, 0.16, 0.6, u + Math.sin(a) * (r + 0.9), G, v + Math.cos(a) * (r + 0.9), c('rideRed'), 6));
  }

  // The sign: ICE CREAM on a board up on posts, off to the +X side where the cone does not hide it.
  const px = 0.21;
  const bw = wordWidth('CREAM', px) + 0.7;
  const [bx, bz] = [half - bw / 2 - 0.2, -half + 0.6];
  const by0 = G + 3.1;
  const by1 = by0 + px * 12 + 0.7;
  parts.push(span(bx - bw / 2, bx + bw / 2, by0, by1, bz - 0.12, bz + 0.08, c('signBoard')));
  parts.push(span(bx - bw / 2 - 0.12, bx + bw / 2 + 0.12, by1, by1 + 0.14, bz - 0.17, bz + 0.13, c('kioskPink')));
  for (const s of [-1, 1]) parts.push(span(bx + s * (bw / 2 - 0.4) - 0.08, bx + s * (bw / 2 - 0.4) + 0.08, G, by0, bz - 0.1, bz + 0.06, c('iron')));
  glow.push(...word('ICE', bx, by1 - 0.35 - px * 2.5, bz + 0.08, c('neonAqua'), px, 'z', 0.08));
  glow.push(...word('CREAM', bx, by0 + 0.35 + px * 2.5, bz + 0.08, c('neonPink'), px, 'z', 0.08));
  const chase = loopPoints([[bx - bw / 2, by1 - 0.1], [bx + bw / 2, by1 - 0.1], [bx + bw / 2, by0 + 0.1], [bx - bw / 2, by0 + 0.1]], 0.44)
    .map(([x, y]) => bulb(x, y + 0.07, bz + 0.14, c('bulbWarm'), 0.14));

  // Tables under umbrellas, and a row of popsicles for bollards along the front.
  for (const [tu, tv] of [[3.6, 0.2], [0.6, 3.7], [4.0, 3.9]]) {
    parts.push(cyl(0.7, 0.7, 0.08, tu, G + 0.72, tv, c('kioskCream'), 10));
    parts.push(cyl(0.07, 0.3, 0.72, tu, G, tv, c('steel'), 6));
    parts.push(...umbrella(tu, G + 0.6, tv, c('stripePink'), c('stripeWhite'), { r: 1.25, h: 1.7 }));
    for (let k = 0; k < 3; k++) {
      const a = k * 2.1 + tu;
      parts.push(cyl(0.2, 0.2, 0.45, tu + Math.cos(a) * 1.05, G, tv + Math.sin(a) * 1.05, c(['scoopMint', 'scoopPink', 'stripeYellow'][k]), 6));
    }
  }
  ['scoopPink', 'surfC', 'scoopMint', 'surfA', 'surfB'].forEach((name, i) => {
    const x = -half + 1.0 + i * 1.1;
    const z = half - 0.6;
    parts.push(span(x - 0.05, x + 0.05, G, G + 0.5, z - 0.03, z + 0.03, c('plankC')));
    parts.push(roundSlab(x - 0.28, x + 0.28, G + 0.4, G + 1.35, z - 0.12, z + 0.12, 0.11, c(name)));
  });
  parts.push(...palm(B, -half + 0.8, 2.0, rng, rng.range(4.6, 5.6)));

  // --- What turns: the cone ---------------------------------------------------------------------
  const solid = [];
  solid.push(cyl(1.42, 0.14, CONE_H, 0, 0, 0, c('waffle'), 14));
  for (let k = 1; k <= 4; k++) {
    const y = (k / 5) * CONE_H;
    const rr = 0.14 + (1.28 * k) / 5;
    solid.push(cyl(rr + 0.07, rr + 0.02, 0.13, 0, y, 0, c('waffleDark'), 14));
  }
  solid.push(cyl(1.5, 1.42, 0.22, 0, CONE_H - 0.1, 0, c('waffleDark'), 14));
  const scoops = [['scoopPink', 1.38, 0.55, 0, 0], ['scoopMint', 1.2, 1.95, 0.16, 0.08], ['scoopVanilla', 1.02, 3.2, -0.05, -0.1]];
  for (const [name, sr, y, dx, dz] of scoops) {
    solid.push(ball(sr, dx, CONE_H + y, dz, c(name), { detail: 2, sy: 0.9 }));
    // A melted skirt where each scoop sits on the one under it.
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + y;
      solid.push(ball(sr * 0.3, dx + Math.cos(a) * sr * 0.82, CONE_H + y - sr * 0.52, dz + Math.sin(a) * sr * 0.82, c(name), { detail: 1, sy: 1.2 }));
    }
  }
  const topY = CONE_H + 3.2 + 1.02 * 0.9;
  solid.push(ball(0.34, -0.05, topY + 0.2, -0.1, c('cherry'), { detail: 1 }));
  solid.push(beam([-0.05, topY + 0.45, -0.1], [0.2, topY + 0.95, 0], 0.035, c('scoopChoc'), 4));
  solid.push(beam([0.5, CONE_H + 2.4, 0.3], [1.3, CONE_H + 4.1, 0.75], 0.13, c('scoopChoc'), 6));
  const sprinkles = ['neonPink', 'neonAqua', 'neonYellow', 'rideRed'];
  for (let i = 0; i < 14; i++) {
    const a = rng.range(0, TAU);
    const e = rng.range(0.2, 1.0);
    const sp = box(0.22, 0.09, 0.09, 0, 0, 0, c(sprinkles[i % 4]));
    sp.rotateY(rng.range(0, TAU));
    sp.translate(-0.05 + Math.cos(a) * Math.sin(e) * 1.03, CONE_H + 3.2 + Math.cos(e) * 0.93, -0.1 + Math.sin(a) * Math.sin(e) * 1.03);
    solid.push(sp);
  }
  // A neon hoop round the cone's lip and one under each scoop: the cone is the sign, so it is lit.
  const hoops = [[1.56, CONE_H + 0.05, 'neonPink'], [1.0, CONE_H * 0.55, 'neonYellow'], [0.5, CONE_H * 0.2, 'neonAqua']].map(([R, y, name]) => {
    const hoop = ring(R, 0.06, c(name), 20, 4);
    hoop.rotateX(Math.PI / 2);
    hoop.translate(0, y, 0);
    return hoop;
  });
  const coneLit = glowMesh(hoops, 'boardwalk-cone-neon');
  const cone3 = new THREE.Group();
  cone3.name = 'boardwalk-cone-spin';
  cone3.position.set(u, G + h, v);
  const lean = new THREE.Group();
  lean.rotation.z = 0.09;
  lean.add(solidMesh(solid, 'boardwalk-cone-scoops'), coneLit);
  cone3.add(lean);
  const update = (dt) => { cone3.rotation.y += dt * CONE_SPIN; };

  return assemble(block, 'boardwalk-cone', {
    parts, glow, chase, movers: [cone3], lit: [coneLit], update,
    anchors: { counter: { u: u + 2.4, v: v + 2.4, r: 1.2 }, kiosk: { u, v, r: r + 1.0 } },
  });
}

// --- The plank pier and its ramp -------------------------------------------------------------------
// A lane of planks straight through the block, in under a PIER gate off the -Z street and out over
// a kicker ramp on the +Z side. Game booths line the far side of the lane; the near side is kept
// low so the camera sees the taxi the whole way down it.

const LANE_W = 4.6;
const RAMP = { v0: 1.7, v1: 6.25, h: 1.55 };
const GATE = { v: -5.5, w: 5.6, clear: 3.7, top: 5.9 };

export function createPier(block, rng) {
  const B = halfOf(block);
  const parts = [];
  const glow = [];
  const half = B.hx - 0.3;
  const hw = LANE_W / 2;
  const woods = ['plankA', 'plankB', 'plankC'].map((n) => tint(n, rng, 0.02));
  parts.push(span(-half, half, G - 0.04, G, -half, half, tint('sand', rng, 0.02)));
  // The lane: boards laid across it, kerb to ramp.
  const laneY = G + 0.1;
  const boards = Math.round((RAMP.v0 + half) / 0.55);
  for (let i = 0; i < boards; i++) {
    const v0 = -half + (i * (RAMP.v0 + half)) / boards;
    parts.push(span(-hw, hw, G, laneY, v0, v0 + (RAMP.v0 + half) / boards, woods[(i * 7 + (i >> 1)) % 3]));
  }
  // The ramp: a wedge (profile along the lane, pushed across it), yellow bars up its face, and a
  // hazard-striped end where it stops in mid air.
  const rl = RAMP.v1 - RAMP.v0;
  const wedge = prism([[0, 0], [rl, 0], [rl, RAMP.h]], LANE_W, woods[2]);
  wedge.rotateY(-Math.PI / 2);
  wedge.translate(0, laneY - 0.1, RAMP.v0);
  parts.push(wedge);
  const slope = Math.atan2(RAMP.h, rl);
  // Boards up the face in yellow and bare wood by turns: under this camera the slope is seen at a
  // glancing angle, and three thin bars on it were lost; half the face in paint is not.
  const bars = 8;
  for (let k = 0; k < bars; k += 2) {
    const t = (k + 0.5) / bars;
    const bar = box(LANE_W - 0.36, 0.08, (rl / bars) / Math.cos(slope), 0, 0, 0, c('stripeYellow'));
    bar.rotateX(-slope);
    bar.translate(0, laneY - 0.1 + t * RAMP.h, RAMP.v0 + t * rl);
    parts.push(bar);
  }
  for (const s of [-1, 1]) {
    parts.push(timber([s * (hw - 0.08), laneY - 0.03, RAMP.v0], [s * (hw - 0.08), laneY - 0.03 + RAMP.h, RAMP.v1], 0.18, c('stripeRed')));
    // Bulbs up both edges, so the ramp is still a ramp after dark.
    for (let k = 0; k <= 7; k++) {
      glow.push(bulb(s * (hw - 0.08), laneY + 0.24 + (k / 7) * RAMP.h, RAMP.v0 + (k / 7) * rl, c(k % 2 ? 'neonYellow' : 'bulbWarm'), 0.16));
    }
  }
  for (let i = 0; i < 8; i++) {
    const u0 = -hw + (i * LANE_W) / 8;
    parts.push(span(u0, u0 + LANE_W / 8, G + 0.25, laneY - 0.1 + RAMP.h - 0.12, RAMP.v1, RAMP.v1 + 0.03, c(i % 2 ? 'eye' : 'stripeYellow')));
  }
  for (const s of [-1, 1]) {
    for (const v of [RAMP.v0 + 1.6, RAMP.v0 + 3.1, RAMP.v1 - 0.15]) {
      parts.push(cyl(0.12, 0.14, ((v - RAMP.v0) / rl) * RAMP.h, s * (hw - 0.3), G, v, c('pile'), 6));
    }
  }

  // The gate: two pylons and the board between them, PIER in bulbs under a sunburst.
  const gw = GATE.w / 2;
  const [sa, sb] = rng.pick(PAIRS).map(c);
  for (const s of [-1, 1]) {
    parts.push(box(0.9, GATE.top, 0.9, s * (gw + 0.2), G, GATE.v, c('woodWhite')));
    parts.push(box(1.06, 0.22, 1.06, s * (gw + 0.2), G + GATE.top, GATE.v, c('rideRed')));
    parts.push(box(1.06, 0.22, 1.06, s * (gw + 0.2), G + GATE.clear, GATE.v, c('rideRed')));
    parts.push(ball(0.34, s * (gw + 0.2), G + GATE.top + 0.5, GATE.v, c('gold')));
    parts.push(...flag(s * (gw + 0.2), G + GATE.top + 0.7, GATE.v, 1.4, s > 0 ? sa : c('stripeYellow'), 0.75));
  }
  const by0 = G + GATE.clear;
  const by1 = G + GATE.top - 0.3;
  parts.push(span(-gw, gw, by0, by1, GATE.v - 0.2, GATE.v + 0.2, c('signBoard')));
  parts.push(span(-gw, gw, by1, by1 + 0.18, GATE.v - 0.28, GATE.v + 0.28, c('rideRed')));
  const px = Math.min(0.3, (by1 - by0 - 0.5) / 5);
  glow.push(...word('PIER', 0, (by0 + by1) / 2, GATE.v + 0.2, c('neonYellow'), px, 'z', 0.1));
  const chase = loopPoints([[-gw + 0.2, by1 - 0.15], [gw - 0.2, by1 - 0.15], [gw - 0.2, by0 + 0.15], [-gw + 0.2, by0 + 0.15]], 0.42)
    .map(([u, y]) => bulb(u, y + 0.08, GATE.v + 0.27, c('bulbWarm'), 0.15));
  for (let i = 0; i < 7; i++) {
    const a = Math.PI * (0.12 + (i / 6) * 0.76);
    glow.push(timber([Math.cos(a) * 0.5, by1 + 0.2 + Math.sin(a) * 0.5, GATE.v], [Math.cos(a) * (i % 2 ? 1.5 : 1.9), by1 + 0.2 + Math.sin(a) * (i % 2 ? 1.5 : 1.9), GATE.v],
      0.12, c(i % 2 ? 'neonPink' : 'neonYellow')));
  }

  // Game booths down the far (-X) side, open to the lane under awnings.
  const games = ['WIN', 'TOSS', 'DARTS', 'HOOPS', 'DUCKS'].sort(() => rng.next() - 0.5);
  const bx0 = -half + 0.5;
  const bx1 = -hw - 0.75;
  for (let i = 0; i < 3; i++) {
    const v0 = -4.2 + i * 2.9;
    const v1 = v0 + 2.6;
    const bh = 2.4 + (i % 2) * 0.25;
    const col = tint(['arcCoral', 'arcTeal', 'arcMustard'][(i + rng.int(0, 2)) % 3], rng);
    const [a, b] = PAIRS[(i + rng.int(0, 4)) % PAIRS.length].map(c);
    parts.push(span(bx0, bx1, G, G + bh, v0, v1, col));
    parts.push(span(bx0 - 0.08, bx1 + 0.08, G + bh, G + bh + 0.14, v0 - 0.08, v1 + 0.08, c('tinGrey')));
    glow.push(span(bx1, bx1 + 0.04, G + 0.95, G + 1.95, v0 + 0.25, v1 - 0.25, c('glassLit')));
    parts.push(span(bx1, bx1 + 0.3, G + 0.82, G + 0.95, v0 + 0.15, v1 - 0.15, c('woodWhite')));
    for (let k = 0; k < 4; k++) parts.push(ball(0.2, bx1 + 0.15, G + 1.15, v0 + 0.5 + k * 0.55, c(['surfC', 'surfD', 'surfB', 'surfA'][(k + i) % 4]), { detail: 0 }));
    parts.push(...awning(v0, v1, G + bh - 0.1, bx1, 0.9, 0.4, a, b, 'x', 0.52));
    const text = games[i];
    const gpx = Math.min(0.17, 2.2 / wordWidth(text, 1));
    parts.push(span(bx1 - 0.5, bx1 - 0.38, G + bh + 0.14, G + bh + 1.15, v0 + 0.1, v1 - 0.1, c('signBoard')));
    glow.push(...word(text, bx1 - 0.38, G + bh + 0.65, (v0 + v1) / 2, c(['neonPink', 'neonAqua', 'neonOrange'][i]), gpx, 'x', 0.07));
    if (i === 2) {
      // The last booth's end wall is the one that faces the street: tell them what the ramp is for.
      parts.push(span(bx0 + 0.1, bx1 - 0.1, G + 0.9, G + 2.1, v1, v1 + 0.06, c('signBoard')));
      glow.push(...word('JUMP', (bx0 + bx1) / 2, G + 1.5, v1 + 0.06, c('neonYellow'), Math.min(0.2, (bx1 - bx0 - 0.5) / wordWidth('JUMP', 1)), 'z', 0.07));
    }
  }
  // Rope rails either side of the lane, poles with pennants on the near side, bulbs strung across.
  for (const s of [-1, 1]) {
    const posts = [];
    for (let v = -4.4; v <= RAMP.v0 + 0.01; v += (RAMP.v0 + 4.4) / 5) posts.push(v);
    posts.forEach((v) => parts.push(cyl(0.07, 0.09, 0.85, s * (hw + 0.2), G, v, c('pile'), 5)));
    for (let i = 0; i < posts.length - 1; i++) {
      const m = (posts[i] + posts[i + 1]) / 2;
      parts.push(beam([s * (hw + 0.2), G + 0.78, posts[i]], [s * (hw + 0.2), G + 0.58, m], 0.035, c('rope'), 3));
      parts.push(beam([s * (hw + 0.2), G + 0.58, m], [s * (hw + 0.2), G + 0.78, posts[i + 1]], 0.035, c('rope'), 3));
    }
  }
  const bulbCols = ['bulbWarm', 'neonPink', 'neonAqua', 'neonYellow'].map(c);
  [-3.4, -0.6, 2.2].forEach((v, i) => {
    const near = [hw + 1.0, G + 4.3, v];
    parts.push(cyl(0.06, 0.09, 4.4, near[0], G, v, c('iron'), 5));
    parts.push(span(near[0], near[0] + 0.7, G + 3.9, G + 4.3, v - 0.02, v + 0.02, c(['stripeRed', 'stripeYellow', 'stripeTeal'][i])));
    glow.push(ball(0.2, near[0], G + 4.5, v, c('bulbWarm'), { detail: 0 }));
    const f = festoon(near, [bx1 - 0.45, G + 3.6, v + 0.5], 0.55, bulbCols, { pitch: 0.55 });
    parts.push(...f.wire);
    glow.push(...f.bulbs);
  });
  // The near side: benches, a barrel, a coin telescope looking out past the ramp.
  for (const v of [-2.0, 0.8]) {
    parts.push(span(hw + 1.7, hw + 2.15, G + 0.38, G + 0.46, v - 0.9, v + 0.9, woods[0]));
    parts.push(span(hw + 2.15, hw + 2.22, G + 0.46, G + 0.95, v - 0.9, v + 0.9, woods[0]));
    for (const k of [-0.7, 0.7]) parts.push(span(hw + 1.75, hw + 2.2, G, G + 0.38, v + k - 0.05, v + k + 0.05, c('iron')));
  }
  parts.push(cyl(0.3, 0.26, 0.8, hw + 2.2, G, -4.4, c('rideTeal'), 8));
  parts.push(cyl(0.07, 0.1, 1.1, hw + 1.6, G, 3.9, c('steel'), 5));
  parts.push(ball(1, hw + 1.6, G + 1.25, 3.9, c('steel'), { sx: 0.16, sy: 0.16, sz: 0.36 }));
  parts.push(...palm(B, half - 0.8, -5.0, rng, rng.range(4.6, 5.4)));

  return assemble(block, 'boardwalk-pier', {
    parts, glow, chase,
    anchors: {
      lane: { u: 0, v: (RAMP.v0 - B.hz) / 2, v0: -B.hz, v1: RAMP.v0, w: LANE_W, y: laneY },
      ramp: { u: 0, v: (RAMP.v0 + RAMP.v1) / 2, v0: RAMP.v0, v1: RAMP.v1, w: LANE_W, y0: laneY, y1: laneY + RAMP.h, heading: '+z' },
      gate: { u: 0, v: GATE.v, w: GATE.w - 0.7, clear: GATE.clear },
    },
  });
}

// --- Mini golf -------------------------------------------------------------------------------------

const MILL = { u: -3.7, v: -3.5, h: 3.9, hub: 3.3, blade: 2.55 };
const MILL_SPIN = 0.9;

export function createMiniGolf(block, rng) {
  const B = halfOf(block);
  const parts = [];
  const glow = [];
  const half = B.hx - 0.9;
  parts.push(roundSlab(-half, half, G - 0.03, G, -half, half, 0.8, tint('concrete', rng, 0.02)));
  // The greens: felt inside a cream kerb. [u0, u1, v0, v1, cup u, cup v]
  const greens = [
    [-5.6, -1.9, 2.7, 5.6, -2.6, 4.9], [-1.3, 5.6, 3.7, 5.6, 4.9, 4.65], [3.0, 5.6, -2.4, 3.1, 4.3, -1.7],
    [-5.6, -1.7, -5.6, 2.1, -4.9, 1.4], [-1.1, 2.3, -5.6, 3.1, 0.6, 2.4],
  ];
  const cups = [];
  greens.forEach(([u0, u1, v0, v1, cu, cv], i) => {
    parts.push(roundSlab(u0, u1, G, G + 0.16, v0, v1, 0.35, c('golfKerb')));
    parts.push(roundSlab(u0 + 0.15, u1 - 0.15, G + 0.16, G + 0.2, v0 + 0.15, v1 - 0.15, 0.25, c(i % 2 ? 'feltDark' : 'felt')));
    parts.push(cyl(0.16, 0.16, 0.012, cu, G + 0.2, cv, c('cup'), 8));
    parts.push(cyl(0.025, 0.025, 1.2, cu, G + 0.2, cv, c('woodWhite'), 4));
    parts.push(span(cu, cu + 0.45, G + 1.1, G + 1.4, cv - 0.015, cv + 0.015, c(['stripeRed', 'stripeYellow', 'stripeBlue', 'stripePink', 'stripeTeal'][i])));
    cups.push({ u: cu, v: cv, r: 0.3 });
  });
  const fy = G + 0.2;
  // The windmill, straddling the long green: a tapered tower turned to face the camera's corner.
  const { u, v, h } = MILL;
  const tower = cyl(0.95, 1.6, h, 0, 0, 0, tint('millWall', rng), 4);
  tower.rotateY(Math.PI / 4);
  tower.translate(u, fy, v);
  parts.push(tower);
  const cap = cone(1.25, 1.2, 0, 0, 0, tint('millRoof', rng), 4);
  cap.rotateY(Math.PI / 4);
  cap.translate(u, fy + h, v);
  parts.push(cap);
  parts.push(span(u - 0.4, u + 0.4, fy, fy + 0.75, v + 1.08, v + 1.16, c('cup')));
  parts.push(span(u - 0.25, u + 0.25, fy + 1.5, fy + 2.1, v + 0.92, v + 0.96, c('glass')));
  parts.push(span(u + 0.92, u + 0.96, fy + 1.5, fy + 2.1, v - 0.25, v + 0.25, c('glass')));
  // Its sails turn in the plane across the camera's line of sight, on the corner facing it.
  const sails = new THREE.Group();
  sails.name = 'boardwalk-golf-sails';
  const k = Math.SQRT1_2;
  sails.position.set(u + 1.15 * k + 0.25, fy + MILL.hub, v + 1.15 * k + 0.25);
  sails.rotation.y = Math.PI / 4;
  const sailParts = [cyl(0.18, 0.18, 0.5, 0, 0, 0, c('iron'), 6)];
  sailParts[0].rotateX(Math.PI / 2);
  for (let i = 0; i < 4; i++) {
    const arm = [box(0.14, MILL.blade, 0.1, 0, 0.1, 0.1, c('pile')), box(0.8, MILL.blade - 0.6, 0.05, 0.45, 0.6, 0.1, c('guardWhite'))];
    for (let n = 0; n < 4; n++) arm.push(box(0.8, 0.07, 0.07, 0.45, 0.75 + n * 0.5, 0.1, c('guardRed')));
    for (const geo of arm) { geo.rotateZ((i / 4) * TAU); sailParts.push(geo); }
  }
  const spinner = new THREE.Group();
  spinner.add(solidMesh(sailParts, 'boardwalk-golf-sail-mesh'));
  sails.add(spinner);
  const update = (dt) => { spinner.rotation.z -= dt * MILL_SPIN; };

  // The lighthouse at the head of the middle green, its lamp lit.
  const [lu, lv] = [0.6, -4.5];
  const bands = [['guardWhite', 0.78, 0.68], ['guardRed', 0.68, 0.58], ['guardWhite', 0.58, 0.5], ['guardRed', 0.5, 0.42]];
  bands.forEach(([name, r1, r0], i) => parts.push(cyl(r0, r1, 0.8, lu, fy + i * 0.8, lv, c(name), 10)));
  parts.push(cyl(0.68, 0.68, 0.1, lu, fy + 3.2, lv, c('iron'), 10));
  glow.push(cyl(0.36, 0.36, 0.55, lu, fy + 3.3, lv, c('neonWhite'), 8));
  parts.push(cone(0.55, 0.55, lu, fy + 3.85, lv, c('guardRed'), 10));
  // A loop on the front-left green, a castle gate on the right one, bumps on the long one.
  const loop = ring(0.95, 0.11, c('rideYellow'), 20, 5);
  loop.rotateY(Math.PI / 2);
  loop.translate(-4.3, fy + 0.95, 4.1);
  parts.push(loop);
  const [gu, gv] = [4.3, 1.4];
  for (const s of [-1, 1]) {
    parts.push(cyl(0.3, 0.34, 1.3, gu + s * 0.75, fy, gv, c('steel'), 8));
    parts.push(cone(0.4, 0.55, gu + s * 0.75, fy + 1.3, gv, c('rideBlue'), 8));
  }
  parts.push(span(gu - 0.75, gu + 0.75, fy + 0.8, fy + 1.25, gv - 0.2, gv + 0.2, c('steel')));
  for (const [x, z] of [[0.6, 4.6], [2.4, 4.7]]) parts.push(ball(0.55, x, fy - 0.1, z, c('felt'), { sy: 0.45, detail: 1 }));
  for (const [x, z, col] of [[-3.3, 3.6, 'surfA'], [3.6, 4.4, 'surfC'], [0.2, 0.4, 'surfB'], [4.2, -0.3, 'surfD']]) parts.push(ball(0.13, x, fy + 0.12, z, c(col), { detail: 0 }));

  // The hut, with a golf ball the size of a car on a tee on its roof, and GOLF across its front.
  const [hu, hv] = [4.35, -4.3];
  const wall = tint('rideTeal', rng);
  parts.push(box(2.5, 2.2, 2.3, hu, G, hv, wall));
  parts.push(box(2.7, 0.16, 2.5, hu, G + 2.2, hv, c('tinGrey')));
  glow.push(span(hu - 0.9, hu + 0.9, G + 1.0, G + 1.7, hv + 1.15, hv + 1.19, c('glassLit')));
  parts.push(span(hu - 1.0, hu + 1.0, G + 0.88, G + 1.0, hv + 1.15, hv + 1.4, c('woodWhite')));
  const px = 0.2;
  const sw = wordWidth('GOLF', px) + 0.5;
  parts.push(span(hu - sw / 2, hu + sw / 2, G + 2.36, G + 3.75, hv + 0.95, hv + 1.1, c('signBoard')));
  glow.push(...word('GOLF', hu, G + 3.05, hv + 1.1, c('neonGreen'), px, 'z', 0.08));
  parts.push(cyl(0.55, 0.14, 1.5, hu, G + 2.36, hv - 0.2, c('tee'), 8));
  parts.push(ball(1.25, hu, G + 2.36 + 1.5 + 1.1, hv - 0.2, c('golfBall'), { detail: 2 }));
  // Hedges along the back, a palm, a rack of putters.
  parts.push(roundSlab(-1.4, 2.6, G, G + 0.7, -half + 0.05, -half + 0.5, 0.2, c('hedge')));
  parts.push(...palm(B, -half + 0.6, 2.4, rng, rng.range(4.8, 5.6)));

  return assemble(block, 'boardwalk-golf', {
    parts, glow, movers: [sails], update,
    anchors: { cups, mill: { u, v, r: 1.6 }, hut: { u: hu, v: hv } },
  });
}
