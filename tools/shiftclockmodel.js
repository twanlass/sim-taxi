// The shift clock (src/game/shiftclock.js) as a model: a blue enamel alarm clock in a retro rounded case, in the
// garage parts' look. Loaded by the page tools/shiftclock.mjs drives, never by the game.
import * as THREE from 'three';
import { SHIFT_CLOCK as C } from '../src/palette.js';
import { CLOCK_SHEET as S, clockFrames, squircle } from '../src/game/shiftclock.js';

/** The ink line round it, in the clock's own units (the case is 1 in radius), so it holds over a busy street. */
const LINE = 0.085;

/** Every frame of the sheet, in order, on one canvas. */
export function bakeClock() {
  const T = THREE;
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(S.cell, S.cell, false);
  const scene = new T.Scene();
  const h = S.units / 2;
  const camera = new T.OrthographicCamera(-h, h, h, -h, 0.1, 60);

  // A photographer's room for the chrome to reflect: pale walls, a dark floor, two softboxes.
  const room = new T.Scene();
  room.background = new T.Color('#8f9bb5');
  const wall = (color, w, ht, x, y, z) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, ht), new T.MeshBasicMaterial({ color, side: T.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    room.add(m);
  };
  wall(new T.Color(5, 4.8, 4.4), 5, 3, -5, 7, 6);
  wall(new T.Color(2.2, 2.4, 3), 2, 7, 8, 1, 3);
  wall('#20232e', 30, 30, 0, -7, 0);
  wall('#4b5266', 6, 9, -9, -1, 2);
  scene.environment = new T.PMREMGenerator(renderer).fromScene(room, 0.02).texture;
  scene.environmentIntensity = 1.05;
  const sun = new T.DirectionalLight('#fff0d6', 2.4);
  sun.position.set(-3, 6, 7);
  scene.add(sun, new T.HemisphereLight('#dfe9ff', '#8a7f73', 0.7));

  const red = new T.MeshPhysicalMaterial({ color: C.enamel, roughness: 0.42, clearcoat: 1, clearcoatRoughness: 0.12 });
  // All one color, no silver (Tyler, 2026-12-28); blue in the rounded case since 2026-12-29.
  const steel = red;
  const dark = new T.MeshStandardMaterial({ color: C.hammer, roughness: 0.5 });
  const ink = new T.MeshBasicMaterial({ color: C.ink, side: T.BackSide });
  ink.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', `vec3 transformed = position + normalize(normal) * ${LINE};`);
  };
  const part = (geo, material, line = true) => {
    const m = new T.Mesh(geo, material);
    if (line) m.add(new T.Mesh(geo, ink));
    return m;
  };
  const lathe = (pts, n) => new T.LatheGeometry(pts.map(([x, y]) => new T.Vector2(x, y)), n);

  const body = new T.Group();
  scene.add(body);
  // The case is a loft between rounded rectangles: each ring is [how far in from the outline, z].
  const rings = [[0.6, -0.42], [0.26, -0.42]];
  for (let i = 0; i <= 12; i++) {
    const a = -Math.PI / 2 + (i / 12) * Math.PI;
    rings.push([0.2 - 0.2 * Math.cos(a), 0.4 * Math.sin(a)]);
  }
  rings.push([0.24, 0.42]);
  const outline = (inset, a, z) => { const [x, y] = squircle(a, inset); return new T.Vector3(x, y, z); };
  const loft = (rs, n = 96) => {
    const pos = [], idx = [];
    for (const [d, z] of rs) for (let i = 0; i < n; i++) pos.push(...outline(d, (i / n) * 2 * Math.PI, z));
    for (let k = 0; k + 1 < rs.length; k++) for (let i = 0; i < n; i++) {
      const [a, b, c, e] = [k * n + i, k * n + (i + 1) % n, (k + 1) * n + i, (k + 1) * n + (i + 1) % n];
      idx.push(a, b, c, b, e, c);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    return g;
  };
  const shell = new T.Group();
  body.add(shell);
  shell.add(part(loft(rings), red));
  class Rim extends T.Curve { getPoint(t, out = new T.Vector3()) { return out.copy(outline(0.2, t * 2 * Math.PI, 0)); } }
  const bezel = part(new T.TubeGeometry(new Rim(), 160, 0.085, 16, true), steel, false);
  bezel.position.z = 0.42;
  const face = new T.Mesh(new T.ShapeGeometry(new T.Shape(Array.from({ length: 96 }, (_, i) => new T.Vector2(...squircle((i / 96) * 2 * Math.PI, 0.2))))), new T.MeshBasicMaterial({ color: C.face }));
  face.position.z = S.faceZ;
  shell.add(bezel, face);
  for (const d of [-1, 1]) {
    const leg = part(new T.CapsuleGeometry(0.135, 0.08, 8, 20), steel);
    leg.position.set(d * 0.72, -0.95, 0);
    leg.rotation.z = d * 0.3;
    shell.add(leg);
  }

  const dome = [[0, 0.02], [0.44, 0.02], [0.53, -0.03]];
  for (let i = 1; i <= 14; i++) {
    const a = (i / 14) * (Math.PI / 2);
    dome.push([0.5 * Math.cos(a), 0.44 * Math.sin(a)]);
  }
  const bells = [-1, 1].map((d) => {
    const bell = new T.Group();
    const knob = part(new T.SphereGeometry(0.1, 20, 14), red);
    knob.position.y = 0.5;
    bell.add(part(lathe(dome, 48), steel), knob);
    body.add(bell);
    return { d, bell };
  });
  const hammer = new T.Group();
  hammer.position.y = 0.8;
  const rod = part(new T.CylinderGeometry(0.045, 0.045, 0.62, 14), dark);
  rod.position.y = 0.3;
  const head = part(new T.SphereGeometry(0.14, 24, 16), dark);
  head.position.y = 0.66;
  hammer.add(rod, head);
  class Coil extends T.Curve {
    getPoint(t, out = new T.Vector3()) {
      const a = t * Math.PI * 10;
      return out.set(0.26 * Math.sin(a), t * 1.5, 0.26 * Math.cos(a));
    }
  }
  const coil = new T.Group();
  const cap = part(new T.SphereGeometry(0.17, 24, 16), red);
  cap.position.y = 1.55;
  coil.add(part(new T.TubeGeometry(new Coil(), 160, 0.055, 10), steel), cap);
  body.add(hammer, coil);

  const frames = clockFrames();
  const sheet = document.createElement('canvas');
  sheet.width = S.cols * S.cell;
  sheet.height = Math.ceil(frames.length / S.cols) * S.cell;
  const g = sheet.getContext('2d');
  frames.forEach((f, i) => {
    const whole = f.part === 'whole';
    shell.visible = whole || f.part === 'case';
    hammer.visible = whole;
    hammer.rotation.z = -0.42 * (f.buzz ?? 0);
    coil.visible = f.part === 'coil';
    for (const { d, bell } of bells) {
      bell.visible = whole || f.part === (d < 0 ? 'bellL' : 'bellR');
      bell.position.set(d * S.bell.x, S.bell.y, 0);
      bell.rotation.z = -d * 0.34 + d * 0.1 * (f.buzz ?? 0);
    }
    body.rotation.set(S.pitch, f.yaw, 0);
    // A loose bell is centred on itself and the spring on its foot, so the game can turn and stretch them there.
    const at = f.part === 'coil' ? [0, S.coilY + S.coilUp] : f.part === 'bellL' || f.part === 'bellR'
      ? [(f.part === 'bellL' ? -1 : 1) * S.bell.x * Math.cos(f.yaw), S.bell.y] : [0, S.lift];
    coil.position.y = S.coilY;
    camera.position.set(at[0], at[1], 20);
    camera.updateMatrixWorld(true);
    renderer.render(scene, camera);
    g.drawImage(renderer.domElement, (i % S.cols) * S.cell, Math.floor(i / S.cols) * S.cell);
  });
  return sheet.toDataURL('image/webp', 0.9);
}
