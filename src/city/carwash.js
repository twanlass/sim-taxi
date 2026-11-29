import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, stampEntry, unlitMaterial } from '../util/geo.js';
import { color, jitterColor } from '../palette.js';
import { bubbleWordGeometry } from './donutshop.js';
import { GLASS_MIRROR, glaze, lippedCap } from './buildings.js';
import { LOT_Y, PAINT_Y, box, roadsideCorner, span } from './roadside.js';

// The car wash: a wash tunnel with its brushes turning, a lot out front with vacuum bays and a
// pay kiosk, a pylon sign, and an inflatable tube man flailing on the corner (game/tubeman.js) —
// which is what it is here for. Tyler wanted the tube man on a business of his own rather than on
// the burger joint's corner (2026-10-17), and a car wash is where they live.
//
// One of the two businesses the roadside block can be (city/roadside.js picks the block, and says
// which business by `?roadside=`): this one is the default. Scenery only for now — no car goes
// through the tunnel and nothing routes into it.
//
// **Which way it faces is settled by the camera**, as the joint's is. Only +X and +Z faces are ever
// seen, so the tunnel stands against the block's −Z edge with its long side open to +Z, and the
// lot, the sign and the tube man are all in front of it. A car goes in at the +X end, the one the
// camera faces, and through to −X: the pay kiosk, the arrow and the curtain all stand at the +X
// mouth (flipped from −X on the workshop bench, 2026-11-28, so the way in reads from the lot).

/** The tunnel's floor, over the lot. */
const FLOOR_Y = LOT_Y + 0.02;

// --- The tunnel, in block-local terms -----------------------------------------
const TUN_SIDE = 1.0;            // off the block's −X and −Z edges
const TUN_END = 1.4;             // short of its +X edge: the exit apron
const TUN_D = 3.4;               // deep, along Z
/**
 * Eaves height, and it is a sightline rather than a proportion. The long +Z side is open so the
 * brushes show, and a sightline into it climbs 0.92 per unit of z on its way out under the roof:
 * the top brush, 2 up and 1.7 in from the open side, needs 2 + 1.56 = 3.56 of headroom to be seen.
 * At 3.0 the roof hid it entirely.
 */
const ROOF_H = 3.6;
const ROOF_T = 0.25;
const FASCIA_H = 0.9;
const WALL_T = 0.2;
const POST = 0.24;

// --- The lot --------------------------------------------------------------------
const LOT_INSET = 0.3;
const SIGN_IN = 1.0;
const SIGN_H = 5.6;              // to the panel's middle
const VAC_BACK = 1.3;            // the vacuum posts, back from the +Z kerb

// --- The brushes -------------------------------------------------------------------
const BRUSH_R = 0.55;
const BRUSH_H = 2.3;
/** Radians per second. A real wash brush turns at about two revolutions a second; this is half. */
export const BRUSH_SPIN = 6.5;
const FINS = 10;

/** Every number about a car wash, derived from its block — so the chooser can ask before building. */
export function carWashSite(block) {
  const { x0, x1, z0, z1 } = block.bounds;
  const tunnel = { x0: x0 + TUN_SIDE, x1: x1 - TUN_END, z0: z0 + TUN_SIDE, z1: z0 + TUN_SIDE + TUN_D };
  const zc = (tunnel.z0 + tunnel.z1) / 2;
  return {
    bi: block.bi,
    bj: block.bj,
    bounds: block.bounds,
    tunnel,
    zc,
    tubeMan: roadsideCorner(block),
    sign: { x: x0 + SIGN_IN, z: z1 - SIGN_IN },
    // The review framing: the block's middle.
    focus: { x: (x0 + x1) / 2, z: (z0 + z1) / 2 },
  };
}

/**
 * A roller brush about its own origin, axis up: a core and a ring of fins in two colours. The fins
 * are what make the spin visible — a round brush turning reads as a brush standing still.
 */
function brushGeometry(r, h) {
  const parts = [];
  const core = new THREE.CylinderGeometry(0.1, 0.1, h + 0.3, 8);
  parts.push(bakeColor(core, color('carWashBrushCore')));
  for (let n = 0; n < FINS; n++) {
    const a = (n / FINS) * Math.PI * 2;
    const fin = new THREE.BoxGeometry(r - 0.08, h, 0.09);
    fin.translate((r - 0.08) / 2 + 0.08, 0, 0);
    fin.rotateY(a);
    parts.push(bakeColor(fin, color(n % 2 ? 'carWashBrushA' : 'carWashBrushB')));
  }
  const geo = mergeGeometries(parts, false);
  parts.forEach((p) => p.dispose());
  return geo;
}

/** What the model workshop finds this landmark by (src/workshop/catalog.js, `LANDMARKS`). */
// `glow`: what blooms, at which kind (game/bloom.js) — read by main.js and the bench alike.
export const LANDMARK = {
  id: 'carwash', label: 'Car wash', create: createCarWash, glow: (c) => [[c.glow, 'window']],
};

export function createCarWash(block, rng) {
  const site = carWashSite(block);
  const { tunnel: t, zc } = site;
  const { x0, x1, z0, z1 } = block.bounds;
  const base = LOT_Y;
  const eaves = FLOOR_Y + ROOF_H;
  const blue = color('carWashBlue');
  const wall = jitterColor(color('carWashWall'), rng, { l: 0.02 });
  const trim = color('carWashTrim');
  const paint = color('laneMark');
  const len = t.x1 - t.x0;

  const parts = [
    // The lot: concrete over the whole block, a shade off the pavement round it.
    span(x0 + LOT_INSET, x1 - LOT_INSET, LOT_Y - 0.04, LOT_Y, z0 + LOT_INSET, z1 - LOT_INSET,
      jitterColor(color('carWashLot'), rng, { l: 0.02 })),
    // The tunnel's floor, and the two guide rails a wheel runs between. The floor's open edge stops
    // a hair short of `t.z1`, which is where the posts' street faces stand: flush, the bottom two
    // centimetres of every post shared a plane with the floor's edge (tools/zfight.mjs).
    // Both run the whole way to the lot's edge at either end (the workshop bench, 2026-11-28), not
    // 0.6 past the tunnel: the lane then meets the kerb. The way-in arrow is laid on top of it.
    // They stop 0.02 short of the lot's +X edge: flush, their end faces shared a plane with the
    // lot slab's (tools/zfight.mjs flagged three pairs at the floor's low edge).
    span(x0 + LOT_INSET, x1 - LOT_INSET - 0.02, FLOOR_Y - 0.03, FLOOR_Y, t.z0 + WALL_T, t.z1 - 0.02, color('carWashFloor')),
    span(x0 + LOT_INSET, x1 - LOT_INSET - 0.02, FLOOR_Y, FLOOR_Y + 0.08, zc + 0.85, zc + 0.95, color('carWashRail')),
    span(x0 + LOT_INSET, x1 - LOT_INSET - 0.02, FLOOR_Y, FLOOR_Y + 0.08, zc - 0.95, zc - 0.85, color('carWashRail')),
    // The back wall, full height: the one long face the camera never sees from the front.
    span(t.x0, t.x1, base, eaves, t.z0, t.z0 + WALL_T, wall),
    // The roof, and a fascia band round its two visible faces, oversailing by a little.
    span(t.x0 - 0.2, t.x1 + 0.2, eaves + ROOF_T, eaves + ROOF_T + FASCIA_H, t.z1 - 0.1, t.z1 + 0.2, blue),
    span(t.x1 - 0.1, t.x1 + 0.2, eaves + ROOF_T, eaves + ROOF_T + FASCIA_H, t.z0 - 0.2, t.z1 + 0.2, blue),
    span(t.x0 - 0.2, t.x0 + 0.1, eaves + ROOF_T, eaves + ROOF_T + FASCIA_H, t.z0 - 0.2, t.z1 + 0.2, blue),
    // No *box* along the back (the workshop bench, 2026-11-28): its inside face was the blue strip
    // the camera saw across the top of the roof. Orbiting round to the back then showed a gap under
    // the cap ring, so the back band is a single quad facing −Z: culled from the game's view (it
    // faces away), solid from behind. Stood 0.01 proud of the side bands' end faces at z0 − 0.2.
    (() => {
      const w = len + 0.4;
      const h = FASCIA_H;
      const quad = new THREE.PlaneGeometry(w, h);
      quad.rotateY(Math.PI);
      quad.translate((t.x0 + t.x1) / 2, eaves + ROOF_T + h / 2, t.z0 - 0.21);
      return bakeColor(quad, blue);
    })(),
  ];
  // A cap along the top of the band, as a ring rather than a slab (the workshop bench, 2026-11-28):
  // the old full-footprint lid hid the roof deck, so the roof read as flat. Now the deck shows
  // sunk inside the parapet like the other buildings' roofs.
  {
    const capY0 = eaves + ROOF_T + FASCIA_H;
    const capY1 = capY0 + 0.12;
    const cx0 = t.x0 - 0.25;
    const cx1 = t.x1 + 0.25;
    const cz0 = t.z0 - 0.25;
    const cz1 = t.z1 + 0.25;
    const w = 0.3;
    // The deck raised to 0.3 under the cap: the full 0.9 of fascia made the inset too deep. It fills
    // the band's inside faces edge to edge (butting them, not overlapping), standing on the roof.
    parts.push(span(t.x0 + 0.1, t.x1 - 0.1, eaves + ROOF_T - 0.02, capY0 - 0.3, t.z0 + 0.1, t.z1 - 0.1,
      color('carWashFloor')));
    // The back parapet: the deck stops 0.3 under the cap, and with no back band the game's own view
    // looked through that slot at sky. A wall in the deck's colour fills it (not the band's blue,
    // whose inside face was the strip the camera once saw across the roof), butting the cap's
    // underside and the side bands' inner faces, and stopping short of the deck's back face.
    parts.push(span(t.x0 + 0.1, t.x1 - 0.1, capY0 - 0.3, capY0, t.z0 - 0.2, t.z0 + 0.05,
      color('carWashFloor')));
    // Two AC units standing on the deck, toward the back so the front parapet does not hide them:
    // a wall-coloured cabinet with a dark fan grille proud of its top. Both stand on the deck's top.
    const deckTop = capY0 - 0.3;
    for (const [fx, fw] of [[t.x0 + len * 0.3, 1.5], [t.x0 + len * 0.62, 1.1]]) {
      const fz = zc - 0.5;
      parts.push(box(fw, 0.8, 1.0, fx, deckTop, fz, wall));
      parts.push(box(fw - 0.3, 0.06, 0.7, fx, deckTop + 0.8, fz, trim));
    }
    parts.push(
      span(cx0, cx1, capY0, capY1, cz0, cz0 + w, trim),
      span(cx0, cx1, capY0, capY1, cz1 - w, cz1, trim),
      span(cx0, cx0 + w, capY0, capY1, cz0 + w, cz1 - w, trim),
      span(cx1 - w, cx1, capY0, capY1, cz0 + w, cz1 - w, trim),
    );
  }
  // The roof is a lipped slab like every flat roof in town (`lippedCap`): a coping round the edge
  // with the deck sunk inside it. Same footprint and height as the plain slab it replaced, so the
  // fascia still stands on its top.
  lippedCap(parts, len + 0.3, ROOF_T, t.z1 - t.z0 + 0.3, (t.x0 + t.x1) / 2, eaves,
    (t.z0 + t.z1) / 2, trim);
  // Posts down the open +Z side: one at each end and the span between split about every 2.6.
  const bays = Math.max(2, Math.round(len / 2.6));
  for (let n = 0; n <= bays; n++) {
    const x = t.x0 + (len - POST) * (n / bays) + POST / 2;
    parts.push(box(POST, eaves - base, POST, x, base, t.z1 - POST / 2, trim));
  }
  // Glass between the posts (the workshop bench, 2026-11-28): one pane per bay, on the posts'
  // mid-depth so no face is coplanar with theirs, from the tunnel floor up to a hair under the roof.
  // Its own translucent mesh below, so the brushes show through; the pane carries the reflective
  // glaze the buildings' glass wears.
  const panes = [];
  for (let n = 0; n < bays; n++) {
    const xa = t.x0 + (len - POST) * (n / bays) + POST;
    const xb = t.x0 + (len - POST) * ((n + 1) / bays);
    panes.push(glaze(span(xa, xb, FLOOR_Y + 0.05, eaves - 0.05,
      t.z1 - POST / 2 - 0.02, t.z1 - POST / 2 + 0.02, color('burgerDoorGlass'))));
  }
  // The soap-bubble discs that ran round the fascia are gone (the workshop bench, 2026-11-28).

  // The pay kiosk at the way in, and the arrow painted on the lot pointing into the tunnel.
  // Moved off the tunnel mouth to stand in front of the tunnel's middle, just clear of the posts
  // (the workshop bench, 2026-11-28): 8.9 in from the block's −X edge, 0.6 out from the open side.
  const kx = x0 + 8.9;
  const kz = t.z1 + 0.6;
  parts.push(box(0.55, 1.35, 0.45, kx, base, kz, trim));
  parts.push(box(0.75, 0.12, 0.65, kx, base + 1.35, kz, blue));
  // The chevrons are the burger joint's drive-through ones (city/burgerjoint.js, `chevron`), turned
  // to point −X into the tunnel: each bar is a flat quad mitred on the centre line, so the two meet
  // along one shared edge and the apex is a clean point. Two overlapping rotated boxes left a gap or
  // a blunt blob there. Proportions are the burger's, scaled to fit between the guide rails
  // (their inner faces are 0.85 off the middle, and a wing's far corner reaches 0.83).
  const CHEV_HALF = 0.7;   // half the span across the lane
  const CHEV_DROP = 0.5;   // how far the apex leads the wings
  const CHEV_W = 0.32;     // each bar's width
  {
    const len = Math.hypot(CHEV_HALF, CHEV_DROP);
    const m = (CHEV_W * len) / (2 * CHEV_HALF);
    const nx = (-CHEV_DROP / len) * (CHEV_W / 2);
    const nz = (CHEV_HALF / len) * (CHEV_W / 2);
    for (const k of [0, 1, 2]) {
      const apexX = t.x1 - 0.5 - k * 1.0;
      for (const side of [-1, 1]) {
        // (across, back) offsets from the apex for the +side bar, as in the burger's; here "back" is
        // +X and "across" is Z. The shape's y becomes −z once stood up with rotateX(−π/2).
        const pts = [[0, -m], [CHEV_HALF - nx, CHEV_DROP - nz], [CHEV_HALF + nx, CHEV_DROP + nz], [0, m]];
        const shape = new THREE.Shape(pts.map(([across, back]) => new THREE.Vector2(back, -side * across)));
        const geo = new THREE.ExtrudeGeometry(shape, { depth: PAINT_Y - LOT_Y, bevelEnabled: false });
        geo.rotateX(-Math.PI / 2);
        // On the floor, which runs under the arrow: its top is FLOOR_Y, so the paint rides on that.
        geo.translate(apexX, FLOOR_Y, zc);
        parts.push(bakeColor(geo, paint));
      }
    }
  }

  // Vacuum bays along the +Z kerb: two posts with a hose arched over to a canister, and the bay
  // lines between them.
  const vz = z1 - VAC_BACK;
  // The canisters' round parts go in a mesh of their own under a smooth material (below): the shell's
  // flat shading facets a drum into slabs, and a smooth one would soften the boxes' edges.
  const roundParts = [];
  for (const vx of [x0 + 3.4, x0 + 6.0]) {
    // A canister, not a post (the workshop bench, 2026-11-28): a round red drum on a plinth, a dark
    // band and lid, a dome on top, an intake stub on the +X side and the hose looped out of it to
    // a nozzle hanging at its end. Every piece is wider than what it stands on, so no two faces
    // share a plane.
    const red = color('carWashVacuum'); // silver now; the name is from when the drum was red
    const dark = color('carWashTrim');
    const cyl = (r0, r1, h, y, c) => {
      const g = new THREE.CylinderGeometry(r0, r1, h, 28);
      g.translate(vx, y + h / 2, vz);
      return bakeColor(g, c);
    };
    parts.push(box(0.8, 0.15, 0.8, vx, base, vz, dark));
    roundParts.push(cyl(0.34, 0.36, 1.6, base + 0.15, red));
    roundParts.push(cyl(0.385, 0.385, 0.14, base + 0.85, dark));
    roundParts.push(cyl(0.4, 0.4, 0.12, base + 1.75, dark));
    const dome = new THREE.SphereGeometry(0.32, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.translate(vx, base + 1.87, vz);
    roundParts.push(bakeColor(dome, red));
    // The hose leaves the side of the dome, arcs out and hangs nearly straight down on the +X side
    // with a slight wave, to a nozzle clip on the lot (the workshop bench, 2026-11-28; it was a
    // flat coil off an intake stub). A tube along a spline, in the smooth mesh.
    const hosePath = new THREE.CatmullRomCurve3([
      [0.25, 2.0], [0.48, 2.08], [0.6, 1.85], [0.52, 1.35], [0.6, 0.85], [0.52, 0.4], [0.55, 0.12],
    ].map(([dx, dy]) => new THREE.Vector3(vx + dx, base + dy, vz)));
    const hose = new THREE.TubeGeometry(hosePath, 28, 0.05, 8, false);
    roundParts.push(bakeColor(hose, color('carWashRail')));
    parts.push(box(0.18, 0.1, 0.18, vx + 0.55, base, vz, dark));
  }
  // A trash can by the corner, a step in from the tube man (roadsideCorner is 1.1 in from both
  // edges): a tapered drum, a blue band and a silver lid with a knob, in the smooth mesh.
  {
    const tx = x1 - 2.4;
    const tz = z1 - 1.1;
    const drum = (r0, r1, h, y, c) => {
      const g = new THREE.CylinderGeometry(r0, r1, h, 28);
      g.translate(tx, y + h / 2, tz);
      return bakeColor(g, c);
    };
    roundParts.push(drum(0.34, 0.28, 0.95, base, color('carWashTrim')));
    roundParts.push(drum(0.345, 0.335, 0.14, base + 0.5, blue));
    roundParts.push(drum(0.38, 0.38, 0.08, base + 0.95, color('carWashVacuum')));
    roundParts.push(drum(0.07, 0.07, 0.1, base + 1.03, color('carWashVacuum')));
  }
  for (const lx of [x0 + 2.1, x0 + 4.7, x0 + 7.3]) {
    parts.push(span(lx - 0.07, lx + 0.07, LOT_Y, PAINT_Y, vz - 1.9, z1 - LOT_INSET - 0.3, color('carWashBayLine')));
  }

  // --- The pylon sign: a pole and a panel turned square to the camera ------------
  const sx = site.sign.x;
  const sz = site.sign.z;
  parts.push(box(0.3, SIGN_H - 0.9, 0.3, sx, base, sz, trim));
  // The sign proper (the workshop bench, 2026-11-28, from Tyler's picture): a blue banner reading
  // CAR WASH in cream bubble letters, a happy blue car sitting on it with a scrub brush on its roof,
  // Built in a local frame (x across the sign, z out of its face,
  // y up from the pole's top), turned 45° so it faces the camera, then baked in world coordinates so
  // the entrance wave's anchor still means something.
  const poleTop = base + SIGN_H - 0.9;
  const put = (g, c) => {
    g.rotateY(Math.PI / 4);
    g.translate(sx, poleTop, sz);
    return bakeColor(g, color(c));
  };
  const BAN_W = 3.5;
  const BAN_H = 1.7;
  const BAN_Y = 0.8;
  {
    // The banner: a rounded slab whose top and bottom edges sag in the middle, like the picture's.
    const shape = new THREE.Shape();
    const hw = BAN_W;
    const hh = BAN_H / 2;
    const rr = 0.55;
    shape.moveTo(-hw + rr, -hh + 0.12);
    shape.quadraticCurveTo(0, -hh - 0.22, hw - rr, -hh - 0.02);
    shape.quadraticCurveTo(hw, -hh, hw, -hh + rr);
    shape.lineTo(hw, hh - rr + 0.1);
    shape.quadraticCurveTo(hw, hh + 0.1, hw - rr, hh + 0.1);
    shape.quadraticCurveTo(0, hh - 0.25, -hw + rr, hh + 0.12);
    shape.quadraticCurveTo(-hw, hh + 0.12, -hw, hh - rr);
    shape.lineTo(-hw, -hh + rr + 0.1);
    shape.quadraticCurveTo(-hw, -hh + 0.12, -hw + rr, -hh + 0.12);
    const slab = new THREE.ExtrudeGeometry(shape, { depth: 0.36, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 2, curveSegments: 10 });
    slab.translate(0, BAN_Y, -0.18);
    roundParts.push(put(slab, 'carWashSignBlue'));
    const text = bubbleWordGeometry('CAR WASH', color('carWashSignText'));
    text.scale(0.95, 0.95, 0.95);
    text.translate(0, BAN_Y - 0.02, 0.26);
    text.rotateY(Math.PI / 4);
    text.translate(sx, poleTop, sz);
    roundParts.push(text);
  }
  {
    // The car: a fat blue body, eyes where the windscreen is, a smile, cream headlamps, two wheels.
    const cx = -0.5;
    const body = new THREE.SphereGeometry(1, 24, 16);
    body.scale(1.25, 0.9, 0.75);
    body.translate(cx, 2.5, 0);
    roundParts.push(put(body, 'carWashSignCar'));
    for (const s of [-1, 1]) {
      const white = new THREE.SphereGeometry(0.28, 14, 10);
      white.scale(1, 1.15, 0.6);
      white.translate(cx + s * 0.42, 2.78, 0.6);
      roundParts.push(put(white, 'carWashSignWhite'));
      const pupil = new THREE.SphereGeometry(0.13, 10, 8);
      pupil.translate(cx + s * 0.4, 2.76, 0.76);
      roundParts.push(put(pupil, 'carWashSignEye'));
      const lamp = new THREE.SphereGeometry(0.2, 12, 8);
      lamp.scale(1, 1, 0.6);
      lamp.translate(cx + s * 0.95, 2.1, 0.62);
      roundParts.push(put(lamp, 'carWashSignText'));
      const wheel = new THREE.CylinderGeometry(0.34, 0.34, 0.3, 14);
      wheel.rotateZ(Math.PI / 2);
      wheel.translate(cx + s * 1.18, 1.75, 0.15);
      roundParts.push(put(wheel, 'carWashSignEye'));
    }
    const smile = new THREE.TorusGeometry(0.3, 0.05, 6, 14, Math.PI);
    smile.rotateZ(Math.PI);
    smile.translate(cx, 2.4, 0.68);
    roundParts.push(put(smile, 'carWashSignEye'));
    // The scrub brush on the roof: an orange back, tipped, with yellow bristles under it.
    const wood = new THREE.BoxGeometry(1.7, 0.4, 0.75);
    const bristle = new THREE.BoxGeometry(1.55, 0.32, 0.65);
    bristle.translate(0, -0.34, 0);
    for (const [g, c] of [[wood, 'carWashSignWood'], [bristle, 'carWashSignBristle']]) {
      g.rotateZ(-0.3);
      g.translate(cx + 0.35, 3.55, 0);
      roundParts.push(put(g, c));
    }
  }

  // One entrance anchor for the whole lot, so it rises as one object.
  const anchorX = block.bounds.cx;
  const anchorZ = block.bounds.cz;
  const rand = hash01(anchorX, anchorZ);
  const stampAll = (geo) => stampEntry(geo, anchorX, anchorZ, rand);
  parts.forEach(stampAll);
  roundParts.forEach(stampAll);
  panes.forEach(stampAll);
  // `bakeColor` hands every face its own normal, so `smooth: true` alone still facets a drum: the
  // material lights from the geometry's normals and these were flat. Re-derive them across any edge
  // under 69° (a 6-sided hose is 60° per facet, the drum's 16 are 22.5°) and keep the 90° ones — the
  // lids' and caps' rims — hard.
  const roundGeo = toCreasedNormals(mergeGeometries(roundParts, false), 1.2);
  roundParts.forEach((p) => p.dispose());
  const round = new THREE.Mesh(roundGeo, propMaterial({ smooth: true }));
  round.castShadow = true;
  round.receiveShadow = true;
  round.name = 'car-wash-canisters';
  const paneGeo = mergeGeometries(panes, false);
  panes.forEach((p) => p.dispose());
  // Translucent, so `ao: false`: a see-through surface can receive occlusion it never casts
  // (CLAUDE.md), and it writes no depth so the brushes behind it draw first.
  const paneMat = propMaterial({ ao: false, gloss: { geometry: paneGeo, mirror: GLASS_MIRROR.curtain } });
  paneMat.transparent = true;
  paneMat.opacity = 0.35;
  paneMat.depthWrite = false;
  const glass = new THREE.Mesh(paneGeo, paneMat);
  glass.name = 'car-wash-glass';
  const shell = new THREE.Mesh(mergeGeometries(parts, false), propMaterial());
  parts.forEach((p) => p.dispose());
  shell.castShadow = true;
  shell.receiveShadow = true;
  shell.name = 'car-wash';

  // --- What is lit: a strip light down the tunnel, and the kiosk's screen -------
  const glowParts = [
    span(t.x0 + 0.3, t.x1 - 0.3, eaves - 0.08, eaves - 0.02, zc - 0.12, zc + 0.12, color('carWashGlow')),
    span(kx + 0.28, kx + 0.3, base + 0.75, base + 1.15, kz - 0.15, kz + 0.15, color('carWashGlow')),
  ];
  // A hot-pink neon strip round the fascia's three visible faces (the workshop bench, 2026-11-28),
  // 0.04 proud of the blue band so it never shares its plane. Part of the glow mesh, so it blooms.
  {
    const ny0 = eaves + ROOF_T + 0.35;
    const ny1 = ny0 + 0.18;
    const neon = color('carWashNeon');
    const nx0 = t.x0 - 0.24;
    const nx1 = t.x1 + 0.24;
    glowParts.push(
      span(nx0, nx1, ny0, ny1, t.z1 + 0.2, t.z1 + 0.24, neon),
      span(t.x1 + 0.2, t.x1 + 0.24, ny0, ny1, t.z0 - 0.2, t.z1 + 0.2, neon),
      span(nx0, nx0 + 0.04, ny0, ny1, t.z0 - 0.2, t.z1 + 0.2, neon),
    );
  }
  glowParts.forEach(stampAll);
  const glow = new THREE.Mesh(mergeGeometries(glowParts, false), unlitMaterial({ vertexColors: true }));
  glowParts.forEach((p) => p.dispose());
  glow.name = 'car-wash-glow';

  // --- The moving parts ------------------------------------------------------------
  // Each about its own origin, for the burger sign's reason: they turn, and the entrance wave's
  // world-space anchor means nothing in a turning object's frame. Grown on the CPU instead.
  const material = propMaterial();
  const brushGeo = brushGeometry(BRUSH_R, BRUSH_H);
  const spinners = [];
  const moving = new THREE.Group();
  moving.name = 'car-wash-moving';
  const brushY = FLOOR_Y + 0.15 + BRUSH_H / 2;
  // Two pairs of side brushes, turning opposite ways so they scrub toward the middle.
  for (const at of [0.3, 0.72]) {
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(brushGeo, material);
      // 0.9 off the middle: a 0.55 brush then stops 0.05 short of the back wall's face.
      m.position.set(t.x0 + len * at, brushY, zc + s * 0.9);
      m.rotation.y = rng.range(0, Math.PI);
      m.castShadow = true;
      moving.add(m);
      spinners.push({ mesh: m, axis: 'y', rate: s * BRUSH_SPIN });
    }
  }
  // The top brush, lying across the tunnel, between the two pairs.
  const topGeo = brushGeometry(0.5, 2.6).rotateX(Math.PI / 2);
  const top = new THREE.Mesh(topGeo, material);
  top.position.set(t.x0 + len * 0.51, FLOOR_Y + 2.0, zc);
  top.castShadow = true;
  moving.add(top);
  spinners.push({ mesh: top, axis: 'z', rate: -BRUSH_SPIN * 0.8 });

  // The cloth curtain at the way in: strips hung from the roof, swinging as one.
  const curtainParts = [];
  for (let n = 0; n < 9; n++) {
    const z = zc - 1.3 + n * 0.325;
    const strip = new THREE.BoxGeometry(0.04, 1.875, 0.26);
    strip.translate(0, -0.9375, z - zc);
    curtainParts.push(bakeColor(strip, color(n % 2 ? 'carWashBrushA' : 'carWashBubble')));
  }
  const curtain = new THREE.Mesh(mergeGeometries(curtainParts, false), material);
  curtainParts.forEach((p) => p.dispose());
  curtain.position.set(t.x0 + len * 0.9, eaves - 0.05, zc);
  moving.add(curtain);

  const group = new THREE.Group();
  group.name = 'car-wash-root';
  group.add(shell, round, glow, moving, glass);

  let clock = rand * 10;
  function update(dt) {
    clock += dt;
    for (const s of spinners) s.mesh.rotation[s.axis] += s.rate * dt;
    curtain.rotation.z = 0.22 * Math.sin(clock * 2.1);
  }
  update(0);

  const entry = { x: anchorX, z: anchorZ, rand };
  return {
    site,
    group,
    shell,
    glow,
    update,
    /** The stamped meshes, for the entrance wave, the AO prepass and the sightline field. */
    meshes: [shell, round, glow, glass],
    /** The brushes and the curtain turn, so the wave grows them on the CPU. */
    entryObjects: [...spinners.map((s) => s.mesh), curtain].map((object) => ({ object, ...entry })),
    entry,
    entrySite: { x: anchorX, z: anchorZ, r: Math.max(x1 - x0, z1 - z0) / 2, rand },
  };
}
