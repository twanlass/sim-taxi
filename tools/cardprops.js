// The sealed pack a re-roll opens. The other cards that are not a part as the taxi wears it are tools/cardart/.
// Loaded by the page tools/shopcards.mjs drives, never by the game.
import * as THREE from 'three';
import { GARAGE_ROOM as C } from '../src/palette.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export { THREE };

/** The pack's size, which is a card's (CARD in src/game/garagecards.js), and how deep its crimped ends are. */
const PACK = { w: 2.4, h: 3.5, crimp: 0.2 };

/**
 * What is printed on it: a big question mark (Tyler, 2026-12-28: "It's more a mystery pack of new parts; not sure a
 * picture of a taxi is the right thing") under MYSTERY PACK (2026-12-30: "read “mystery pack”"; it read PARTS, then CARDS for a day). The bottom right is left clear, for the page to stick the price on.
 */
function packCover(g, W, H, u) {
  const { packPurple, packRay, packInk, paper, packYellow, packSide } = C;
  g.fillStyle = packPurple;
  g.fillRect(0, 0, W, H);
  // Rays from behind it.
  g.fillStyle = packRay;
  for (let i = 0; i < 18; i++) {
    g.beginPath();
    g.moveTo(W / 2, H * 0.5);
    for (const a of [i, i + 0.5]) g.lineTo(W / 2 + Math.cos((a / 9) * Math.PI) * H, H * 0.5 + Math.sin((a / 9) * Math.PI) * H);
    g.fill();
  }
  const c = W / 14;
  for (const y of [PACK.crimp * u, H - PACK.crimp * u - 2 * c]) {
    for (let i = 0; i < 28; i++) { g.fillStyle = (i + (i >= 14)) % 2 ? packInk : packYellow; g.fillRect((i % 14) * c, y + (i >= 14 ? c : 0), c + 1, c + 1); }
  }
  g.textAlign = 'center';
  g.lineJoin = 'round';
  g.strokeStyle = packInk;
  // `deep` is how far the letters stand out of the page, down and to the right.
  const word = (text, size, x, y, { fill = paper, line = 44, turn = -0.07, deep = 0 } = {}) => {
    g.save();
    g.translate(x, y);
    g.rotate(turn);
    g.font = `700 ${size}px "Space Grotesk"`;
    g.lineWidth = line;
    for (let i = deep; i >= 0; i -= 3) g.strokeText(text, i * 0.8, i);
    g.fillStyle = packSide;
    for (let i = deep; i > 0; i -= 2) g.fillText(text, i * 0.8, i);
    g.fillStyle = fill;
    g.fillText(text, 0, 0);
    g.restore();
  };
  word('?', 1180, W * 0.475, H * 0.8, { fill: packYellow, line: 60, turn: -0.1, deep: 56 });
  word('MYSTERY', 186, W / 2, H * 0.492, { line: 66 });
  word('PACK', 186, W / 2, H * 0.608, { line: 66 });
}

function packArt() {
  const canvas = document.createElement('canvas');
  const u = 400;
  const W = (canvas.width = PACK.w * u);
  const H = (canvas.height = PACK.h * u);
  const g = canvas.getContext('2d');
  packCover(g, W, H, u);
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
export function createPack(renderer) {
  const { w, h, crimp } = PACK;
  const geo = new THREE.PlaneGeometry(w, h, 240, 350);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const end = h / 2 - crimp - Math.abs(y);
    if (end <= 0) { p.setZ(i, 0.012 * Math.sin((y * Math.PI * 2) / 0.05)); continue; }
    const across = Math.sqrt(Math.max(0, 1 - Math.abs(x / (w / 2)) ** 2.7)); // round shoulders: the film turns away at the sides
    const up = 1 - Math.exp(-end * 4.5);
    // Gathers running in from the crimp, dying out over the cards, and a few long creases down the sides.
    const gather = Math.exp(-end * 3.2) * (Math.sin(x * 17 + Math.sign(y) * 2) * 0.6 + Math.sin(x * 31 + 1.3) * 0.4) * 0.05 * Math.min(1, end * 9);
    const side = Math.exp(-(w / 2 - Math.abs(x)) * 5) * (Math.sin(y * 9 + x * 5) + Math.sin(y * 17 - x * 8) * 0.5) * 0.035;
    // Two long folds where the plastic is slack across the front.
    const fold = (a, b, c, s) => Math.exp(-(((x * a + y * b - c) / 0.045) ** 2)) * s;
    const slack = fold(0.94, 0.34, 0.62, 0.028) + fold(0.88, -0.47, -0.95, 0.024) + fold(0.97, 0.24, -0.5, -0.016);
    p.setZ(i, 0.46 * across * up + (gather + (side + slack) * up) * Math.min(1, across * 1.6));
    // Puffed up, the film pulls its sides in between the two flat crimps, a little unevenly.
    const pull = 0.075 * (1 - Math.exp(-end * 2.6)) + 0.012 * Math.sin(y * 13 + Math.sign(x)) * up + 0.01 * Math.sin(y * 29 + x) * Math.exp(-end * 1.5);
    p.setX(i, x * (1 - pull * Math.abs(x / (w / 2))));
  }
  geo.computeVertexNormals();
  // Shade into the turn of the film: darker where it rolls away, so the pack reads as thick.
  const nrm = geo.attributes.normal;
  const shade = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const nx = nrm.getX(i), ny = nrm.getY(i);
    const k = 1 - 0.7 * Math.min(1, Math.max(0, Math.abs(nx) - 0.1) * 1.15) ** 1.4 + 0.16 * Math.max(0, ny) - 0.22 * Math.max(0, -ny);
    shade.fill(Math.max(0, k), i * 3, i * 3 + 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(shade, 3));
  const pack = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({
    map: packArt(), vertexColors: true, transparent: true, roughness: 0.9, clearcoat: 1, clearcoatRoughness: 0.06, color: '#d9d9d9',
    envMap: new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.01).texture, envMapIntensity: 0.85,
  }));
  return { pack, size: PACK };
}
