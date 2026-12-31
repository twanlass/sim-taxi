// The one-use items as pictures: the oil can, the fake siren and the winged taxi on their buttons
// (src/game/itemslot.js) and their shop cards. Tyler approved them on the design canvas, 2026-12-28; the can follows
// a picture he pasted ("an oil can like this but in our style. No text. but a big oil droplet is great").
// Drawn to be read at 38 px: one bold shape each, flat colors, one highlight. "Too realistic for UI" was his word on
// a glossy one. They are icons and not the parts on the taxi, which are other meshes (the siren's is made to match: geometry/roofsiren.js).
// Loaded by the page tools/itempictures.mjs drives, never by the game.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const paint = (color, more = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.7, metalness: 0, envMapIntensity: 0.3, ...more });
const flat = (color) => new THREE.MeshBasicMaterial({ color });

/** A turned shape from corners `[x, y, radius]`, its points evened out so the light runs smoothly round each bend. */
function turned(corners, material) {
  const path = new THREE.Path();
  corners.forEach(([x, y, r = 0], i) => {
    if (!i) { path.moveTo(x, y); return; }
    if (!r || i === corners.length - 1) { path.lineTo(x, y); return; }
    const to = ([a, b]) => { const v = new THREE.Vector2(a - x, b - y); return v.setLength(Math.min(r, v.length() / 2)).add(new THREE.Vector2(x, y)); };
    const from = to(corners[i - 1]);
    const on = to(corners[i + 1]);
    path.lineTo(from.x, from.y);
    path.quadraticCurveTo(x, y, on.x, on.y);
  });
  path.curves.forEach((c) => { c.arcLengthDivisions = 40; });
  return new THREE.Mesh(new THREE.LatheGeometry(path.getSpacedPoints(120), 96), material);
}

function boxesInto(group) {
  return (w, h, d, r, material, x, y, z) => {
    const box = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 8, r), material);
    box.position.set(x, y, z);
    group.add(box);
    return box;
  };
}

function shapeOf(points) {
  const s = new THREE.Shape();
  points.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  return new THREE.ShapeGeometry(s);
}

/** The drop's outline, `grow` bigger all round. */
function drop(r, h, grow = 0) {
  const side = [];
  for (let i = 0; i <= 80; i++) {
    const t = (i / 80) * Math.PI;
    const end = i === 0 || i === 80;
    const x = end ? 0 : Math.sin(t) * Math.sin(t / 2 + Math.PI / 2) ** 1.15 * r * 1.32;
    const y = -Math.cos(t) * h;
    side.push([end ? 0 : x + grow, y + (i === 0 ? -grow : i === 80 ? grow * 1.9 : (y / h) * grow)]);
  }
  return shapeOf([...side, ...side.map(([x, y]) => [-x, y]).reverse()]);
}

function oil() {
  const group = new THREE.Group();
  const can = new THREE.Group();
  const box = boxesInto(can);
  const steel = paint('#a9b6c8');
  box(2.1, 2.5, 1.15, 0.16, paint('#d3180f', { clearcoat: 0.35, clearcoatRoughness: 0.35 }), 0, 0, 0);
  box(2.28, 0.34, 1.33, 0.15, steel, 0, -1.25, 0);
  box(2.28, 0.34, 1.33, 0.15, steel, 0, 1.25, 0);
  box(1.86, 0.1, 0.92, 0.05, paint('#77849a'), 0, 1.4, 0);
  const cap = turned([[0, 0], [0.4, 0, 0.04], [0.4, 0.42, 0.1], [0, 0.44]], steel);
  cap.position.set(0.56, 1.42, 0);
  can.add(cap);
  const r = 0.663;
  const h = 0.92;
  const sticker = (geometry, color, z, y = -0.06) => {
    const m = new THREE.Mesh(geometry, flat(color));
    m.position.set(0, y, z);
    can.add(m);
    return m;
  };
  sticker(drop(r, h, 0.107), '#FFF6DC', 0.582);
  sticker(drop(r, h), '#15161d', 0.59);
  // The one highlight, a crescent low on the left.
  const out = [];
  const back = [];
  for (let i = 0; i <= 30; i++) {
    const a = Math.PI * (1.02 + (i / 30) * 0.42);
    const w = 0.1 * Math.max(0, Math.sin((Math.PI * i) / 30)) ** 0.6;
    out.push([Math.cos(a) * (0.66 + w), Math.sin(a) * (0.66 + w)]);
    back.unshift([Math.cos(a) * (0.66 - w), Math.sin(a) * (0.66 - w)]);
  }
  sticker(shapeOf([...out, ...back]), '#ffffff', 0.6, -0.06 - h * 0.33).scale.setScalar(0.642);
  can.rotation.y = 0.44;
  group.add(can);
  return { group, from: [0, 0.42, 1] };
}

function siren() {
  const group = new THREE.Group();
  // The lens lit from inside: a hot spot painted round it, facing the camera.
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#5a0300';
  ctx.fillRect(0, 0, 1024, 256);
  for (const wrap of [0, 1024]) {
    ctx.save();
    ctx.translate(20.5 + wrap, 150);
    ctx.scale(1, 0.95);
    const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 190);
    for (const [at, color] of [[0, '#fff3c4'], [0.22, '#ffc46a'], [0.5, '#ff3a1c'], [1, 'rgba(200,10,0,0)']]) glow.addColorStop(at, color);
    ctx.fillStyle = glow;
    ctx.fillRect(-200, -200, 400, 400);
    ctx.restore();
  }
  const light = new THREE.CanvasTexture(canvas);
  light.colorSpace = THREE.SRGBColorSpace;
  light.wrapS = THREE.RepeatWrapping;
  group.add(
    turned([[0.78, 0.42], [0.74, 1.78, 0.36], [0, 1.84]], paint('#d8140c', {
      emissive: '#ffffff', emissiveMap: light, emissiveIntensity: 0.85, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.06, envMapIntensity: 0.8,
    })),
    turned([[0, 0.26], [0.96, 0.26, 0.08], [0.96, 0.46, 0.1], [0.72, 0.5]], paint('#f4f6fb', { roughness: 0.42, envMapIntensity: 0.45 })),
    turned([[0, -0.12], [1.1, -0.12, 0.08], [1.02, 0.27, 0.1], [0, 0.27]], paint('#23262f', { roughness: 0.5, envMapIntensity: 0.45 })),
  );
  return { group, from: [0, 0.34, 1] };
}

function life() {
  const group = new THREE.Group();
  const box = boxesInto(group);
  const yellow = paint('#eb9b06', { clearcoat: 0.35, clearcoatRoughness: 0.35 });
  const dark = paint('#1d212b');
  const white = paint('#f7f9ff');
  for (const x of [-0.78, 0.78]) box(0.42, 0.7, 0.6, 0.16, dark, x, 0.2, 0.5);
  box(2.2, 0.86, 2.2, 0.3, yellow, 0, 0.72, 0);
  box(1.66, 0.95, 1.3, 0.32, yellow, 0, 1.42, -0.25);
  box(1.34, 0.56, 0.2, 0.1, paint('#20344e', { roughness: 0.2, clearcoat: 0.8 }), 0, 1.46, 0.36);
  box(2.3, 0.26, 0.3, 0.12, white, 0, 0.42, 1.06);
  for (const x of [-0.74, 0.74]) {
    const lamp = turned([[0, 0], [0.25, 0, 0.05], [0.25, 0.12, 0.08], [0, 0.17]], paint('#fff', { emissive: '#fff2c0', emissiveIntensity: 0.35 }));
    lamp.rotation.x = Math.PI / 2;
    lamp.position.set(x, 0.8, 1.05);
    group.add(lamp);
  }
  box(0.8, 0.2, 0.1, 0.05, dark, 0, 0.78, 1.08);
  box(0.72, 0.3, 0.34, 0.1, white, 0, 2.02, -0.1);
  const halo = new THREE.Mesh(new THREE.TorusGeometry(0.72, 0.17, 28, 90), paint('#f2a50c', { emissive: '#ff9a00', emissiveIntensity: 0.25 }));
  halo.rotation.x = Math.PI / 2 - 0.12;
  halo.position.set(0, 2.56, -0.1);
  group.add(halo);
  for (const side of [-1, 1]) {
    for (const [long, turn, y] of [[1.02, 0.7, 1.3], [0.9, 0.26, 1.02], [0.7, -0.16, 0.78]]) {
      const feather = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), white);
      feather.scale.set(long * 0.55, 0.26, 0.18);
      feather.position.x = long * 0.5;
      const root = new THREE.Group();
      root.add(feather);
      root.position.set(side * 0.9, y, -0.1);
      root.rotation.z = side > 0 ? turn : Math.PI - turn;
      group.add(root);
    }
  }
  return { group, from: [0, 0.32, 1] };
}

export const ITEMS = { oil, siren, life };

/** `(id, size)` => a square canvas with the item on a clear ground, filling 1/1.1 of its longer side. */
export function createShooter() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setClearColor(0, 0);
  const room = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.03).texture;
  return (id, size) => {
    renderer.setSize(size, size, false);
    const scene = new THREE.Scene();
    scene.environment = room;
    const sun = new THREE.DirectionalLight('#fff0d6', 1.7);
    sun.position.set(-0.6, 1.4, 1.2);
    const rim = new THREE.DirectionalLight('#8fb7ff', 1.4);
    rim.position.set(1.5, 0.5, -0.6);
    const { group, from } = ITEMS[id]();
    scene.add(sun, rim, new THREE.HemisphereLight('#dfe9ff', '#8a7f73', 0.75), group);
    scene.updateMatrixWorld(true);
    const mid = new THREE.Box3().setFromObject(group).getCenter(new THREE.Vector3());
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
    camera.position.copy(mid).addScaledVector(new THREE.Vector3(...from).normalize(), 20);
    camera.lookAt(mid);
    camera.updateMatrixWorld(true);
    const seen = new THREE.Box2();
    const v = new THREE.Vector3();
    group.traverse((o) => {
      if (!o.isMesh) return;
      const p = o.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) seen.expandByPoint(v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld).applyMatrix4(camera.matrixWorldInverse));
    });
    const c = seen.getCenter(new THREE.Vector2());
    const s = seen.getSize(new THREE.Vector2());
    const half = Math.max(s.x, s.y) * 0.55;
    Object.assign(camera, { left: c.x - half, right: c.x + half, top: c.y + half, bottom: c.y - half });
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    return renderer.domElement;
  };
}
