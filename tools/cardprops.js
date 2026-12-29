// The garage's cards that are not a part as the taxi wears it: a wrench over a hammer for the repair, the extra
// life's ghost on its way up, and the sealed pack a re-roll opens.
// Loaded by the page tools/shopcards.mjs drives, never by the game.
import * as THREE from 'three';
import { bench } from '../src/geometry/garageroom.js';
import { createTaxiMesh } from '../src/geometry/taxi.js';
import { VIEW_DIR } from '../src/game/camera.js';
import { buildSiren, KEY_DIR } from '../src/game/chasesiren.js';
import { createExtraLife } from '../src/game/extralife.js';
import { GARAGE_ROOM as C } from '../src/palette.js';
import { propMaterial } from '../src/util/geo.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export { THREE };

const mesh = (b) => {
  const all = [...b.lists.matte, ...b.lists.metal].map((g) => {
    const flat = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(flat.attributes)) if (!['position', 'normal', 'color'].includes(k)) flat.deleteAttribute(k);
    return flat;
  });
  return new THREE.Mesh(mergeGeometries(all), propMaterial({ smooth: true }));
};

const GHOST_AT = 1.35;             // seconds after the wreck
const GHOST_YAW = -0.35;

// The fake siren: the HUD's old 🚨 as it stood there, rays and all, with the light inside it just off the camera.
const SIREN_FROM = new THREE.Vector3(0, Math.sin(0.384), Math.cos(0.384));
function siren() {
  const { group, domeMat, rays, rayMat } = buildSiren();
  const view = new THREE.Matrix4().lookAt(SIREN_FROM, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).invert();
  domeMat.uniforms.uLight.value.copy(KEY_DIR).transformDirection(view);
  domeMat.uniforms.uYaw.value = -0.4;
  domeMat.uniforms.uFlash.value = 0.55;
  rayMat.opacity = 1;
  rays.quaternion.setFromRotationMatrix(view.clone().invert());
  return group;
}

export function createCardProps() {
  const kit = bench();
  const w = kit.at(0, 0, 0.14, [0, 0, -0.75]);
  w.panel(0.26, 1.5, 0.12, 0.05, C.steel, 0, 0, 0);
  w.ring(0.27, 0.12, C.steel, 0, -0.95, 0);
  w.ring(0.3, 0.13, C.steel, 0, 1, 0, { arc: 4.4, turn: [0, 0, 2.5] });
  const h = kit.at(0, 0, -0.14, [0, 0, 0.75]);
  h.cyl(0.11, 2.1, C.handle, 0, -0.15, 0);
  h.panel(1, 0.36, 0.36, 0.07, C.red, 0, 0.98, 0);

  // The extra life's card shows what it does: its halo alone is a yellow ring that could be anything. Posed as the
  // street's fixed camera has it, which is the one its edges are worked out for.
  const car = createTaxiMesh();
  car.setParts({ life: 1 });
  car.updatePaint(0.9);
  const ghost = createExtraLife({ scene: new THREE.Group(), group: car.group, halo: car.partMesh('life'), setWhite() {} });
  car.group.rotation.y = GHOST_YAW;
  ghost.start();
  ghost.update(GHOST_AT);
  return [['repair', mesh(kit), [0.15, 0.25, 1]], ['siren', siren(), SIREN_FROM.toArray()], ['life', ghost.root, VIEW_DIR.toArray()]];
}

/** The pack's size, which is a card's (CARD in src/game/garagecards.js), and how deep its crimped ends are. */
const PACK = { w: 2.4, h: 3.5, crimp: 0.2 };

/** What is printed on it. The bottom quarter is left plain: the page sets the price there. */
function taxiCover(g, W, H, u, taxi) {
  g.fillStyle = C.red;
  g.fillRect(0, 0, W, H);
  // Rays from behind the taxi.
  g.fillStyle = C.redDark;
  for (let i = 0; i < 18; i++) {
    g.beginPath();
    g.moveTo(W / 2, H * 0.52);
    for (const a of [i, i + 0.5]) g.lineTo(W / 2 + Math.cos((a / 9) * Math.PI) * H, H * 0.52 + Math.sin((a / 9) * Math.PI) * H);
    g.fill();
  }
  const c = W / 14;
  for (const y of [PACK.crimp * u, H - PACK.crimp * u - 2 * c]) {
    for (let i = 0; i < 28; i++) { g.fillStyle = (i + (i >= 14)) % 2 ? C.ink : C.hazard; g.fillRect((i % 14) * c, y + (i >= 14 ? c : 0), c + 1, c + 1); }
  }
  // As big as it goes, without the clear ground round it.
  const probe = document.createElement('canvas');
  probe.width = taxi.width; probe.height = taxi.height;
  const q = probe.getContext('2d');
  q.drawImage(taxi, 0, 0);
  const { data } = q.getImageData(0, 0, taxi.width, taxi.height);
  const box = [taxi.width, taxi.height, 0, 0];
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 40) continue;
    const x = ((i - 3) / 4) % taxi.width;
    const y = Math.floor((i - 3) / 4 / taxi.width);
    box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y);
  }
  const [bx, by, bw, bh] = [box[0], box[1], box[2] - box[0], box[3] - box[1]];
  const wide = W * 0.94;
  g.drawImage(taxi, bx, by, bw, bh, (W - wide) / 2, H * 0.4, wide, (wide * bh) / bw);
  g.textAlign = 'center';
  g.lineJoin = 'round';
  let outline;
  const line = (text, size, y, x = 0) => {
    g.save();
    g.translate(W / 2 + x, y);
    g.rotate(-0.07);
    g.font = `700 ${size}px "Space Grotesk"`;
    g.lineWidth = 46;
    g.strokeStyle = C.ink;
    g.fillStyle = C.paper;
    if (outline) g.strokeText(text, 0, 0);
    else g.fillText(text, 0, 0);
    g.restore();
  };
  for (outline of [true, false]) {
    line('NEW', 172, H * 0.232, -W * 0.01);
    line('PARTS', 236, H * 0.375);
  }
}

/** A cover drawn by `cover(g, W, H, u, ...)`, with the ends every pack has. */
function packArt(cover, ...more) {
  const canvas = document.createElement('canvas');
  const u = 400;
  const W = (canvas.width = PACK.w * u);
  const H = (canvas.height = PACK.h * u);
  const g = canvas.getContext('2d');
  cover(g, W, H, u, ...more);
  // The crimped ends are bare foil, cut with pinking shears.
  g.fillStyle = C.hazard;
  g.fillRect(0, 0, W, PACK.crimp * u);
  g.fillRect(0, H - PACK.crimp * u, W, PACK.crimp * u);
  g.globalCompositeOperation = 'destination-out';
  const teeth = 24;
  for (let i = 0; i < teeth; i++) {
    for (const [edge, tip] of [[0, 22], [H, H - 22]]) {
      g.beginPath();
      g.moveTo((i * W) / teeth, tip); g.lineTo(((i + 0.5) * W) / teeth, edge); g.lineTo(((i + 1) * W) / teeth, tip);
      g.lineTo(((i + 1) * W) / teeth, edge); g.lineTo((i * W) / teeth, edge);
      g.fill();
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

/** A pillow of printed plastic with four cards in it, and the lights that make it look like plastic. */
export function createPack(renderer, taxi, cover = taxiCover) {
  const { w, h, crimp } = PACK;
  const geo = new THREE.PlaneGeometry(w, h, 240, 350);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const end = h / 2 - crimp - Math.abs(y);
    if (end <= 0) { p.setZ(i, 0.012 * Math.sin((y * Math.PI * 2) / 0.05)); continue; }
    const across = 1 - Math.abs(x / (w / 2)) ** 5;
    const up = 1 - Math.exp(-end * 4.5);
    // Gathers running in from the crimp, dying out over the cards, and a few long creases down the sides.
    const gather = Math.exp(-end * 3.2) * (Math.sin(x * 17 + Math.sign(y) * 2) * 0.6 + Math.sin(x * 31 + 1.3) * 0.4) * 0.05 * Math.min(1, end * 9);
    const side = Math.exp(-(w / 2 - Math.abs(x)) * 5) * (Math.sin(y * 9 + x * 5) + Math.sin(y * 17 - x * 8) * 0.5) * 0.035;
    // Two long folds where the plastic is slack across the front.
    const fold = (a, b, c, s) => Math.exp(-(((x * a + y * b - c) / 0.045) ** 2)) * s;
    const slack = fold(0.94, 0.34, 0.62, 0.028) + fold(0.88, -0.47, -0.95, 0.024) + fold(0.97, 0.24, -0.5, -0.016);
    p.setZ(i, 0.3 * across * up + gather + (side + slack) * up);
  }
  geo.computeVertexNormals();
  const pack = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({
    map: packArt(cover, taxi), transparent: true, roughness: 0.9, clearcoat: 1, clearcoatRoughness: 0.06, color: '#d9d9d9',
    envMap: new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.01).texture, envMapIntensity: 0.85,
  }));
  return { pack, size: PACK };
}
