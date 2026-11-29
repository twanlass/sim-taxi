import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColor, hash01, propMaterial, stampEntry, unlitMaterial } from '../util/geo.js';
import { color, jitterColor } from '../palette.js';
import { glaze, glassMeshes } from './buildings.js';
import { openSignParts } from './vetclinic.js';
import { bubbleWordGeometry } from './donutshop.js';
import { LOT_Y, PAINT_Y, box, roadsideCorner, span } from './roadside.js';

// The gas station: a convenience store on the block's −X half, a canopy over two pump islands on
// its +X half, a pylon sign, and the inflatable tube man on the corner (game/tubeman.js). Tyler
// asked for it beside the car wash to compare the two (2026-10-17): "a simple convenience store on
// half and two pumps on the other half". `?roadside=gas` picks it (city/roadside.js). Scenery only:
// no car pulls in to fill up.
//
// **Which way it faces is settled by the camera.** Only +X and +Z faces are ever seen, so the store
// stands against the −X−Z corner with its windows on +Z, and the canopy sits toward +X, level
// with the store front to back, so the tube man's +Z corner stays open in front of everything.

const STORE_IN = 0.8;            // off the block's −X and −Z edges
const STORE_D = 5.4;             // deep, along Z
const STORE_GAP = 0.4;           // short of the block's middle on X
const STORE_H = 3.0;
const PARAPET = 0.9;             // the fascia band over the roofline

// --- The canopy --------------------------------------------------------------------
const CAN_IN_X = 0.5;            // off the +X kerb
const CAN_GAP = 0.3;             // past the block's middle
/**
 * The canopy runs the store's own Z span, front to back (asked for 2026-11-28: "align w/ the
 * mart"), so its depth is STORE_D. Its underside height is a sightline rather than a proportion: a
 * line from the camera to a pump leaves the canopy across its +Z edge, climbing 0.92 for every unit
 * of z on the way out. Islands centred under a 5.4-deep canopy put the pump's face 2.25 in from that
 * edge, so its top (1.65 up) needs 3.72 of ceiling; 3.9 leaves 0.18 to spare (the old 4.5-deep
 * canopy got by on 3.7). Lower and the pumps vanish under their own roof. Sitting this far back
 * also keeps the tube man's fold (3.3 back from his blower, which is 1.1 in from the kerb) clear.
 */
const CAN_H = 3.9;
const CAN_T = 0.7;               // the deck plus its fascia
const CAN_DIP = 0.15;            // how far the roof panel sinks below its lip
const CAN_LIP = 0.35;            // the lip's width round the edge
const ISLAND_SPREAD = 1.5;       // each island off the canopy's middle, along X
const ISLAND = { w: 0.7, l: 3.4, h: 0.15 };
const PUMP = { w: 0.55, l: 0.9, h: 1.5 };

const SIGN_IN = 1.0;
const SIGN_H = 5.4;              // to the panel's middle

/** Every number about a gas station, derived from its block. */
export function gasStationSite(block) {
  const { x0, x1, z0, z1, cx } = block.bounds;
  const store = { x0: x0 + STORE_IN, x1: cx - STORE_GAP, z0: z0 + STORE_IN, z1: z0 + STORE_IN + STORE_D };
  const canopy = { x0: cx + CAN_GAP, x1: x1 - CAN_IN_X, z0: store.z0, z1: store.z1 };
  const canopyX = (canopy.x0 + canopy.x1) / 2;
  const canopyZ = (canopy.z0 + canopy.z1) / 2;
  return {
    bi: block.bi,
    bj: block.bj,
    bounds: block.bounds,
    store,
    canopy,
    islands: [-1, 1].map((s) => ({ x: canopyX + s * ISLAND_SPREAD, z: canopyZ })),
    tubeMan: roadsideCorner(block),
    sign: { x: x0 + SIGN_IN, z: z1 - SIGN_IN },
    focus: { x: (x0 + x1) / 2, z: (z0 + z1) / 2 },
  };
}

/** What the model workshop finds this landmark by (src/workshop/catalog.js, `LANDMARKS`). */
// `glow`: what blooms, at which kind (game/bloom.js) — read by main.js and the bench alike.
export const LANDMARK = {
  id: 'gas', label: 'Gas station', create: createGasStation, glow: (g) => [[g.glow, 'window'], [g.neon, 'window']],
};

export function createGasStation(block, rng) {
  const site = gasStationSite(block);
  const { store: s, canopy: c } = site;
  const { x0, x1, z0, z1 } = block.bounds;
  const base = LOT_Y;
  const green = color('gasGreen');
  const stripe = color('gasStripe');
  const white = color('gasWhite');
  const trim = color('gasTrim');
  const dark = color('gasPumpScreen');
  const parkingLine = color('gasParkingLine');

  const parts = [
    // The forecourt: asphalt over the whole block, a shade off the road so it reads as a lot.
    span(x0 + 0.3, x1 - 0.3, LOT_Y - 0.04, LOT_Y, z0 + 0.3, z1 - 0.3,
      jitterColor(color('gasLot'), rng, { l: 0.02 })),
  ];

  // --- The store ---------------------------------------------------------------------
  const top = base + STORE_H;
  parts.push(
    span(s.x0, s.x1, base, top, s.z0, s.z1, jitterColor(color('gasStoreWall'), rng, { l: 0.03 })),
    // The roof, and the green band round the two faces the camera sees, a yellow stripe along it.
    span(s.x0, s.x1, top, top + 0.1, s.z0, s.z1, trim),
    span(s.x0 - 0.1, s.x1 + 0.12, top - 0.35, top + PARAPET, s.z1 - 0.3, s.z1 + 0.12, green),
    span(s.x1 - 0.3, s.x1 + 0.12, top - 0.35, top + PARAPET, s.z0 - 0.1, s.z1 + 0.12, green),
    span(s.x0 - 0.1, s.x1 + 0.14, top - 0.35, top - 0.15, s.z1 + 0.12, s.z1 + 0.14, stripe),
    span(s.x1 + 0.12, s.x1 + 0.14, top - 0.35, top - 0.15, s.z0 - 0.1, s.z1 + 0.14, stripe),
    // A unit on the roof, so the roof is not a blank.
    box(1.1, 0.6, 0.8, (s.x0 + s.x1) / 2 - 0.6, top + 0.1, s.z0 + 1.4, color('gasRoofUnit')),
  );
  // The store's name on the band, as skeleton text: a long and a short white bar, left-aligned, in
  // place of lettering that was too small to read at play zoom anyway. Stands 0.06 proud of the band.
  const barX = s.x0 + 0.6;
  parts.push(
    span(barX, barX + 3.0, top + 0.45, top + 0.68, s.z1 + 0.12, s.z1 + 0.18, white),
    span(barX, barX + 1.8, top + 0.12, top + 0.3, s.z1 + 0.12, s.z1 + 0.18, white),
  );
  // The store window, as the burger joint's: glazed pane (sky streaks), a trim sill, and a surround
  // in the wall's own colour standing 0.1 proud. Its pane and the OPEN sign's span match `winX0..winX1`.
  const winX0 = s.x0 + 0.4;
  const winX1 = s.x1 - 1.0 - 1.1;
  const winY0 = base + 0.6;
  const winY1 = base + 2.2;
  const surround = color('gasStoreWall');
  parts.push(
    glaze(span(winX0, winX1, winY0, winY1, s.z1, s.z1 + 0.06, color('window'))),
    span(winX0 - 0.1, winX1 + 0.1, winY0 - 0.1, winY0, s.z1, s.z1 + 0.14, trim),
    span(winX0 - 0.1, winX0, winY0, winY1 + 0.1, s.z1, s.z1 + 0.1, surround),
    span(winX1, winX1 + 0.1, winY0, winY1 + 0.1, s.z1, s.z1 + 0.1, surround),
    span(winX0, winX1, winY1, winY1 + 0.1, s.z1, s.z1 + 0.1, surround),
  );
  // The +X side window dressed the same way as the front one: glazed pane, trim sill, wall-coloured
  // surround 0.1 proud (it was a flat lit glow strip).
  const sideZ0 = s.z1 - 2.6;
  const sideZ1 = s.z1 - 0.4;
  parts.push(
    glaze(span(s.x1, s.x1 + 0.06, winY0, winY1, sideZ0, sideZ1, color('window'))),
    span(s.x1, s.x1 + 0.14, winY0 - 0.1, winY0, sideZ0 - 0.1, sideZ1 + 0.1, trim),
    span(s.x1, s.x1 + 0.1, winY0, winY1 + 0.1, sideZ0 - 0.1, sideZ0, surround),
    span(s.x1, s.x1 + 0.1, winY0, winY1 + 0.1, sideZ1, sideZ1 + 0.1, surround),
    span(s.x1, s.x1 + 0.1, winY1, winY1 + 0.1, sideZ0, sideZ1, surround),
  );
  // The door on the +Z front, by the +X end, with a mat in front of it.
  const doorX = s.x1 - 1.0;
  // The burger joint's door at store scale: a glass leaf in an aluminium frame, each layer 0.02
  // proud of the one under it, with a push bar on two standoffs across it at hand height. Sized to
  // stay under the green band (2.65 up).
  const dl = doorX - 0.7;
  const dr = doorX + 0.7;
  parts.push(
    span(dl, dr, base, base + 2.4, s.z1 + 0.02, s.z1 + 0.1, color('burgerDoorFrame')),
    glaze(span(dl + 0.13, dr - 0.13, base + 0.13, base + 2.27, s.z1 + 0.1, s.z1 + 0.12,
      color('burgerDoorGlass'))),
    span(dl + 0.25, dr - 0.25, base + 1.15, base + 1.23, s.z1 + 0.19, s.z1 + 0.25, color('burgerPushBar')),
    span(dl + 0.28, dl + 0.34, base + 1.15, base + 1.23, s.z1 + 0.12, s.z1 + 0.19, color('burgerPushBar')),
    span(dr - 0.34, dr - 0.28, base + 1.15, base + 1.23, s.z1 + 0.12, s.z1 + 0.19, color('burgerPushBar')),
  );
  // Parking out front: three yellow lines (two bays), spread evenly across the store's frontage.
  for (let n = 0; n < 3; n++) {
    const lx = s.x0 + 0.6 + n * ((s.x1 - s.x0 - 1.2) / 2);
    parts.push(span(lx - 0.07, lx + 0.07, LOT_Y, PAINT_Y, s.z1 + 1.1, s.z1 + 3.3, parkingLine));
  }

  // --- The canopy and the pumps ---------------------------------------------------------
  // The deck and its band as one block, with a white soffit under it.
  parts.push(
    // The deck's top is sunken: a lip round the edge stands CAN_DIP over a recessed panel.
    span(c.x0, c.x1, base + CAN_H, base + CAN_H + CAN_T - CAN_DIP, c.z0, c.z1, green),
    span(c.x0, c.x1, base + CAN_H + CAN_T - CAN_DIP, base + CAN_H + CAN_T, c.z0, c.z0 + CAN_LIP, green),
    span(c.x0, c.x1, base + CAN_H + CAN_T - CAN_DIP, base + CAN_H + CAN_T, c.z1 - CAN_LIP, c.z1, green),
    span(c.x0, c.x0 + CAN_LIP, base + CAN_H + CAN_T - CAN_DIP, base + CAN_H + CAN_T, c.z0 + CAN_LIP, c.z1 - CAN_LIP, green),
    span(c.x1 - CAN_LIP, c.x1, base + CAN_H + CAN_T - CAN_DIP, base + CAN_H + CAN_T, c.z0 + CAN_LIP, c.z1 - CAN_LIP, green),
    span(c.x0 - 0.02, c.x1 + 0.02, base + CAN_H + 0.12, base + CAN_H + 0.3, c.z1, c.z1 + 0.02, stripe),
    span(c.x1, c.x1 + 0.02, base + CAN_H + 0.12, base + CAN_H + 0.3, c.z0 - 0.02, c.z1 + 0.02, stripe),
    span(c.x0 + 0.05, c.x1 - 0.05, base + CAN_H - 0.02, base + CAN_H, c.z0 + 0.05, c.z1 - 0.05, white),
  );
  const screenParts = [];
  for (const isl of site.islands) {
    const { x, z } = isl;
    const ib = base + ISLAND.h;
    parts.push(box(ISLAND.w, ISLAND.h, ISLAND.l, x, base, z, color('gasIsland')));
    // The pump: a white cabinet with a green cap, and a lit screen on each side.
    parts.push(box(PUMP.w, PUMP.h, PUMP.l, x, ib, z, white));
    parts.push(box(PUMP.w + 0.06, 0.28, PUMP.l + 0.06, x, ib + PUMP.h, z, green));
    for (const side of [-1, 1]) {
      const fx = x + side * (PUMP.w / 2);
      // The pump's screen is lit: it goes in the glow mesh (unlit, blooms) rather than the shell.
      screenParts.push(span(Math.min(fx, fx + side * 0.03), Math.max(fx, fx + side * 0.03),
        ib + 1.0, ib + 1.35, z - 0.25, z + 0.25, color('gasPumpGlow')));
    }
    // The canopy's columns at the island ends, and a bollard guarding each.
    for (const end of [-1, 1]) {
      const pz = z + end * (ISLAND.l / 2 - 0.3);
      parts.push(box(0.26, CAN_H - ISLAND.h, 0.26, x, ib, pz, white));
      const bollard = new THREE.CylinderGeometry(0.11, 0.11, 0.8, 8);
      bollard.translate(x, ib + 0.4, z + end * (ISLAND.l / 2 + 0.25));
      parts.push(bakeColor(bollard, color('gasBollard')));
    }
  }

  // --- The pylon sign: GAS on green, and a white price board under it ---------------
  const sx = site.sign.x;
  const sz = site.sign.z;
  parts.push(box(0.3, SIGN_H - 1.2, 0.3, sx, base, sz, trim));
  const panel = [];
  const PW = 2.4;
  panel.push(bakeColor(new THREE.BoxGeometry(PW + 0.2, 1.4, 0.2).translate(0, 0.3, -0.02), trim));
  panel.push(bakeColor(new THREE.BoxGeometry(PW, 1.2, 0.2).translate(0, 0.3, 0), green));
  panel.push(bakeColor(new THREE.BoxGeometry(PW, 0.1, 0.22).translate(0, -0.18, 0), stripe));
  // Bubble letters like the donut shop's, scaled to fit the green above the stripe.
  const gas = bubbleWordGeometry('GAS', white);
  gas.scale(0.8, 0.8, 0.8);
  gas.translate(0, 0.38, 0.1);
  panel.push(gas);
  // A dark price board, so the neon on it reads.
  panel.push(bakeColor(new THREE.BoxGeometry(PW, 0.9, 0.2).translate(0, -0.75, 0), dark));
  // Two price rows in red neon, drawn like the vet clinic's OPEN sign: a rounded-rectangle tube
  // frame round the digits, a capsule bar for the grade, and a capsule per digit inside the frame.
  const neonRed = color('gasNeon');
  const NEON_R = 0.025;
  const neonParts = [];
  const rrect = (w, h) => {
    const r = h * 0.3;
    const sh = new THREE.Shape();
    sh.moveTo(-w / 2 + r, -h / 2);
    sh.lineTo(w / 2 - r, -h / 2);
    sh.absarc(w / 2 - r, -h / 2 + r, r, -Math.PI / 2, 0);
    sh.lineTo(w / 2, h / 2 - r);
    sh.absarc(w / 2 - r, h / 2 - r, r, 0, Math.PI / 2);
    sh.lineTo(-w / 2 + r, h / 2);
    sh.absarc(-w / 2 + r, h / 2 - r, r, Math.PI / 2, Math.PI);
    sh.lineTo(-w / 2, -h / 2 + r);
    sh.absarc(-w / 2 + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5);
    const pts = sh.getSpacedPoints(40).map((p) => new THREE.Vector3(p.x, p.y, 0));
    return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true), 48, NEON_R, 5, true);
  };
  for (const row of [-0.55, -0.95]) {
    neonParts.push(bakeColor(rrect(1.1, 0.32).translate(0.45, row, 0.14), neonRed));
    const grade = new THREE.CapsuleGeometry(NEON_R * 1.5, 0.3, 3, 6);
    grade.rotateZ(Math.PI / 2);
    neonParts.push(bakeColor(grade.translate(-0.75, row, 0.14), neonRed));
    for (let d = 0; d < 3; d++) {
      const digit = new THREE.CapsuleGeometry(NEON_R * 1.5, 0.1, 3, 6);
      neonParts.push(bakeColor(digit.translate(0.15 + d * 0.3, row, 0.14), neonRed));
    }
  }
  neonParts.forEach((g) => g.deleteAttribute('uv'));
  const toSign = new THREE.Matrix4().compose(
    new THREE.Vector3(sx, base + SIGN_H, sz),
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 4),
    new THREE.Vector3(1, 1, 1),
  );
  // The bubble letters carry no uvs, so the boxes drop theirs to merge with them.
  for (const g of panel) {
    g.deleteAttribute('uv');
    parts.push(g.applyMatrix4(toSign));
  }
  for (const g of neonParts) g.applyMatrix4(toSign);

  // One entrance anchor for the whole lot, so it rises as one object.
  const anchorX = block.bounds.cx;
  const anchorZ = block.bounds.cz;
  const rand = hash01(anchorX, anchorZ);
  const stampAll = (geo) => stampEntry(geo, anchorX, anchorZ, rand);
  parts.forEach(stampAll);
  // The door's pane is glazed like the burger joint's: onto the glass mesh with the sky streaks.
  const { solid, glass: glassPanes } = glassMeshes(parts, 'gas');
  const shell = new THREE.Mesh(mergeGeometries(solid, false), propMaterial());
  solid.forEach((p) => p.dispose());
  shell.castShadow = true;
  shell.receiveShadow = true;
  shell.name = 'gas-station';

  // --- What is lit: the store's windows. Not the canopy's underside: the camera never sees it, and
  // panels lit there showed on the deck's top as pale squares in the first render.
  const glowParts = [
    // Both store windows are glass now; only the pump screens glow.
    ...screenParts,
  ];
  glowParts.forEach(stampAll);
  const glow = new THREE.Mesh(mergeGeometries(glowParts, false), unlitMaterial({ vertexColors: true }));
  glowParts.forEach((p) => p.dispose());
  glow.name = 'gas-station-glow';

  // The OPEN sign hung in the window, in front of the pane (z1 + 0.06) and behind the surround's face.
  for (const g of openSignParts('bar', 1.1)) {
    g.deleteAttribute('uv');
    g.translate((winX0 + winX1) / 2, (winY0 + winY1) / 2 + 0.1, s.z1 + 0.12);
    neonParts.push(g);
  }
  // The price neon: unlit, its own mesh so it can bloom apart from the windows.
  neonParts.forEach(stampAll);
  const neon = new THREE.Mesh(mergeGeometries(neonParts, false), unlitMaterial({ vertexColors: true }));
  neonParts.forEach((p) => p.dispose());
  neon.name = 'gas-station-neon';

  const group = new THREE.Group();
  group.name = 'gas-station-root';
  group.add(shell, glow, neon, ...glassPanes);

  const entry = { x: anchorX, z: anchorZ, rand };
  return {
    site,
    group,
    shell,
    glow,
    neon,
    update: () => {},
    meshes: [shell, glow, neon, ...glassPanes],
    entryObjects: [],
    entry,
    entrySite: { x: anchorX, z: anchorZ, r: Math.max(x1 - x0, z1 - z0) / 2, rand },
  };
}
