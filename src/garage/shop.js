// Inside the garage: the taxi on its lift, and the greasy invoice that sells it repairs and parts.
//
// **This is a page of its own** (`/garage/`), and the game shows it in a frame (game/garageshop.js).
// It draws on WebGL with its own lighting, its own patched shader chunks and its own values in the
// shared paint uniforms (util/geo.js); in the same page as the city every one of those would leak into
// it. As a frame it can also hand all of its memory back, which a phone has it do after each visit.
//
// Opened by itself it is the workbench: made-up money, a wrecked taxi, and the Lighting panel, whose
// values are kept in this browser and used in the game too. `?host` is the game's frame: no debug
// buttons, and nothing happens until the game calls `window.garage.open`.
import * as THREE from 'three';
import { FLAME_FRAMES, FLAME_FRAME_TIME, FLAME_LAYER_SCALES, FLAME_LEN, tongueOutline } from '../game/locoflame.js';
import { AY, STOCK, createMidTaxi, createRimPass, RIM_LAYER } from './taximid.js';
import { createStreetTwin } from './streettwin.js';
import { setPaintLook, setRim, setRimTuning, setGlossSky } from '../util/geo.js';
import { createGlint } from '../game/glint.js';
import { BILLBOARD, VIEW_DIR } from '../game/camera.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { PALETTE } from '../palette.js';
import { GRADE_UNIFORMS } from '../game/colorgrade.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import '../fonts.css';
import { createSheet, PW, PH } from './sheet.js';
import './page.css';
import './invoice.css';
import { PARTS, REPAIR_ID, canReroll, drawOffer, partOf, partPrice, repairPrice, replaces, rerollPrice } from '../game/upgrades.js';
const HOSTED = new URLSearchParams(location.search).has('host');
// Hosted, this page is built while the taxi is still rolling in through the door, on the game's own thread. Letting go of
// it between the big pieces is what keeps that shot moving.
const breathe = () => (HOSTED ? new Promise((r) => setTimeout(r)) : null);
document.body.classList.toggle('hosted', HOSTED);
await document.fonts.load('700 100px "Space Grotesk"').catch(() => {});
document.fonts.load('31px "Covered By Your Grace"').catch(() => {});
const $ = (i) => document.getElementById(i);
const clamp = THREE.MathUtils.clamp,
  lerp = THREE.MathUtils.lerp;
const outBack = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
setPaintLook('real');
setRim();
setRimTuning('width', 9.6);
setRimTuning('gap', 0.7);
setGlossSky(new THREE.Color('#a3b8dc'), new THREE.Color('#5c4734'));
setRimTuning('sky', 1.4);
const renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: true, stencil: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, +new URLSearchParams(location.search).get('ratio') || 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.localClippingEnabled = true;
// Asking a driver for a program's log makes it finish that program there and then, which undoes `compiled` below.
renderer.debug.checkShaderErrors = !HOSTED;
// Shadows you can grade. The lamp's cast shadow normally just removes its light; here the shaded part keeps some light of
// a chosen color instead. The three numbers ride in on the shadow's own `intensity` (darkness: 1 = no lamp light left,
// over 1 also dims the room's fill) and `radius` (hue and tint packed together), since the soft filter in use ignores both.
{
  const C = THREE.ShaderChunk,
    a = C.lights_fragment_begin,
    call =
      /directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getShadow\( spotShadowMap\[ i \].*?: 1\.0;/;
  C.lights_fragment_begin =
    'vec3 shadeK = vec3( 1.0 );\n' +
    a.replace(
      call,
      `if ( directLight.visible && receiveShadow ) {
			float shS = 1.0 - getShadow( spotShadowMap[ i ], spotLightShadow.shadowMapSize, 1.0, spotLightShadow.shadowBias, 1.0, vSpotLightCoord[ i ] ), shD = spotLightShadow.shadowIntensity;
			float shH = floor( spotLightShadow.shadowRadius ) / 1000.0, shT = fract( spotLightShadow.shadowRadius ) * 1.01;
			vec3 shC = 0.12 + 0.88 * clamp( abs( mod( shH * 6.0 + vec3( 0.0, 4.0, 2.0 ), 6.0 ) - 3.0 ) - 1.0, 0.0, 1.0 ); shC *= dot( directLight.color, vec3( 0.2126, 0.7152, 0.0722 ) ) / dot( shC, vec3( 0.3, 0.5, 0.2 ) ); shC = min( shC, vec3( 1.4 * dot( directLight.color, vec3( 0.2126, 0.7152, 0.0722 ) ) ) );
			directLight.color = mix( directLight.color, max( 0.0, 1.0 - shD ) * mix( directLight.color, shC, shT ) + 0.12 * shT * shC * clamp( 1.6 - shD, 0.0, 1.0 ), shS );
			vec3 shN = shC / max( 0.0001, dot( shC, vec3( 0.2126, 0.7152, 0.0722 ) ) );
			shadeK = mix( vec3( 1.0 ), mix( vec3( 1.0 ), min( shN, vec3( 1.2 ) ), 0.85 * shT ) * ( 1.0 - max( 0.0, shD - 1.0 ) ), shS * smoothstep( 0.0, 0.3, dot( geometryNormal, directLight.direction ) ) );
		}`,
    );
  if (!C.lights_fragment_begin.includes('shS')) throw new Error('shadow grade: hook missed');
  C.lights_fragment_end +=
    '\nreflectedLight.indirectDiffuse *= shadeK; reflectedLight.directDiffuse *= shadeK; reflectedLight.indirectSpecular *= shadeK;';
}
const scene = new THREE.Scene();
scene.background = new THREE.Color('#0d1015');
const cam = new THREE.PerspectiveCamera(26, 1, 4, 60);

{
  const pm = new THREE.PMREMGenerator(renderer);
  scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
  scene.environmentIntensity = 0.1;
}
// --- lights
const hemi = new THREE.HemisphereLight('#9fb2d6', '#3a2c20', 0.2);
scene.add(hemi);
const key = new THREE.SpotLight('#ffe2b8', 420, 30, 0.42, 0.7, 1.7);
key.position.set(0.7, 9.6, 1.6);
key.target.position.set(0, 1, 0);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
key.shadow.bias = -0.0006;
key.shadow.normalBias = 0.03;
scene.add(key, key.target);
const blue = new THREE.PointLight('#2f9bff', 26, 12, 1.6);
blue.position.set(-1, 5.4, -4.4);
scene.add(blue);
const rim = new THREE.SpotLight('#8fc6ff', 170, 24, 0.5, 0.8, 1.5);
rim.position.set(-3.2, 6.2, -5.2);
rim.target.position.set(0.4, 1.4, 0.4);
scene.add(rim, rim.target);
const fill = new THREE.PointLight('#5f86c8', 9, 14, 1.6);
fill.position.set(4.5, 2.6, 6);
scene.add(fill);
const side = new THREE.PointLight('#7f9fd8', 14, 9, 1.5);
side.position.set(-4.6, 3.2, 0.4);
scene.add(side);
const nook = new THREE.PointLight('#ffcf96', 9, 6, 1.5);
nook.position.set(3.6, 3.4, -2.6);
scene.add(nook);
const arc = new THREE.PointLight('#bfe0ff', 0, 12, 1.6);
arc.position.set(2.5, 2, 2);
scene.add(arc);

// --- the room
const M = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, ...o });
const add = (g, m, x, y, z, parent = scene) => {
  const k = new THREE.Mesh(g, m);
  k.position.set(x, y, z);
  k.castShadow = k.receiveShadow = true;
  parent.add(k);
  return k;
};
const box = (w, h, d, c, x, y, z, o, p) => add(new THREE.BoxGeometry(w, h, d), M(c, o), x, y, z, p);
const cyl = (r, h, c, x, y, z, o, p, r2 = r) => add(new THREE.CylinderGeometry(r, r2, h, 40), M(c, o), x, y, z, p);
const paint = (w, h, draw) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
};
const W = 22,
  D = -6,
  LX = -8,
  DX = -0.5;
const FS = 30.8,
  FW = 2048,
  fp = (v) => (v / FS + 0.5) * FW,
  fs = FW / FS;
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const blob = (g, x, z, r, n = 26, w = 0.3) => {
  const a0 = rnd() * 7,
    k = Array.from({ length: 4 }, () => rnd() * 7);
  g.beginPath();
  for (let i = 0; i <= n * 3; i++) {
    const a = (i / n / 3) * Math.PI * 2,
      q =
        r *
        (1 +
          w *
            (0.5 * Math.sin(2 * a + k[0]) +
              0.3 * Math.sin(3 * a + k[1]) +
              0.25 * Math.sin(5 * a + k[2]) +
              0.12 * Math.sin(9 * a + k[3]))) *
        fs;
    g.lineTo(fp(x) + Math.cos(a + a0) * q, fp(z) + Math.sin(a + a0) * q * 0.8);
  }
  g.fill();
};
const OIL = [
  [-2.6, 3.4, 0.62],
  [-1.75, 4.05, 0.2],
  [3.9, 2.5, 0.42],
  [4.5, 3.05, 0.13],
  [-4.3, 0.3, 0.8],
  [5.4, -2.4, 0.7],
  [-3.5, -2.6, 0.5],
  [0.7, 4.6, 0.3],
  [1.1, 0.4, 0.75],
  [-0.9, -0.7, 0.4],
  [7.2, 1.2, 0.5],
  [2.6, -3.2, 0.34],
];
const drips = [];
for (const [x, z, r] of OIL)
  for (let i = 0; i < 9; i++) {
    const a = rnd() * 7,
      d = r * (1.15 + rnd() * 1.1);
    drips.push([x + Math.cos(a) * d, z + Math.sin(a) * d * 0.8, 0.02 + rnd() * 0.05]);
  }
const floorTex = paint(FW, FW, (g, w) => {
  g.fillStyle = '#6d7074';
  g.fillRect(0, 0, w, w);
  for (let i = 0; i < 2600; i++) {
    g.fillStyle = `rgba(${i % 2 ? '24,26,30' : '205,200,190'},${rnd() * 0.05})`;
    const r = 4 + rnd() * rnd() * 130;
    g.beginPath();
    g.ellipse(rnd() * w, rnd() * w, r, r * 0.6, rnd() * 3, 0, 7);
    g.fill();
  }
  for (let i = 0; i < 26000; i++) {
    g.fillStyle = `rgba(${i % 3 ? '20,22,25' : '225,222,214'},${0.05 + rnd() * 0.16})`;
    const r = 0.6 + rnd() * 1.4;
    g.fillRect(rnd() * w, rnd() * w, r, r);
  }
  for (let i = 1; i < 6; i++) {
    const q = (i * w) / 6 + 50;
    g.strokeStyle = '#3c3f43';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(q, 0);
    g.lineTo(q, w);
    g.moveTo(0, q);
    g.lineTo(w, q);
    g.stroke();
    g.strokeStyle = '#8b8e92';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(q + 4, 0);
    g.lineTo(q + 4, w);
    g.moveTo(0, q + 4);
    g.lineTo(w, q + 4);
    g.stroke();
  }
  for (let c = 0; c < 7; c++) {
    let x = rnd() * w,
      y = rnd() * w,
      a = rnd() * 7;
    g.strokeStyle = '#33363acc';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x, y);
    for (let i = 0; i < 26; i++) {
      a += (rnd() - 0.5) * 1.1;
      x += Math.cos(a) * 11;
      y += Math.sin(a) * 11;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // tyre marks in from the door
  for (const o of [-0.9, 0.9])
    for (let i = 0; i < 90; i++) {
      const t = i / 89,
        x = DX + o * 0.9 - t * t * DX * 0.9,
        z = -5.6 + t * 6.2 + o * t * 0.8;
      g.fillStyle = `rgba(18,18,20,${0.2 * (1 - t * 0.6)})`;
      g.fillRect(fp(x) - 13, fp(z) - 4, 26, 6);
    }
  for (const [x, z, r] of OIL) {
    g.fillStyle = '#1d1a1822';
    blob(g, x, z, r * 1.5);
    g.fillStyle = '#1a171540';
    blob(g, x, z, r * 1.2);
  }
  g.fillStyle = '#121113e0';
  for (const [x, z, r] of OIL) blob(g, x, z, r);
  for (const [x, z, r] of drips) blob(g, x, z, r, 10, 0.15);
});
seed = 7;
for (const [, , r] of OIL) void r;
const wetTex = paint(1024, 1024, (g, w) => {
  g.fillStyle = '#d8d8d8';
  g.fillRect(0, 0, w, w);
  g.scale(w / FW, w / FW);
  g.filter = 'blur(3px)';
  g.fillStyle = '#2a2a2a';
  for (const [x, z, r] of OIL) {
    g.beginPath();
    g.ellipse(fp(x), fp(z), r * 0.92 * fs, r * 0.72 * fs, 0, 0, 7);
    g.fill();
  }
  for (const [x, z, r] of drips) {
    g.beginPath();
    g.arc(fp(x), fp(z), r * fs, 0, 7);
    g.fill();
  }
});
wetTex.colorSpace = THREE.NoColorSpace;
const floor = add(
  new THREE.PlaneGeometry(FS, FS),
  new THREE.MeshStandardMaterial({ map: floorTex, roughnessMap: wetTex, roughness: 1 }),
  0,
  0,
  0,
);
floor.rotation.x = -Math.PI / 2;
floor.castShadow = false;
// hazard ring round the lift
const ring = add(
  new THREE.RingGeometry(3.05, 3.4, 96),
  new THREE.MeshStandardMaterial({
    roughness: 0.7,
    map: paint(1024, 1024, (g, w) => {
      g.fillStyle = '#f5c130';
      g.fillRect(0, 0, w, w);
      g.fillStyle = '#22252a';
      g.translate(w / 2, w / 2);
      for (let i = 0; i < 36; i++) {
        g.rotate(Math.PI / 18);
        g.beginPath();
        g.moveTo(420, -25);
        g.lineTo(530, 12);
        g.lineTo(530, 62);
        g.lineTo(420, 25);
        g.fill();
      }
    }),
  }),
  0,
  0.012,
  0,
);
ring.rotation.x = -Math.PI / 2;
ring.castShadow = false;
// back wall: yellow below, check band, dark above
box(W, 2.6, 0.4, PALETTE.garageWall, 0, 1.3, D);
box(W, 5.6, 0.4, '#454b56', 0, 5.8, D);
box(W, 0.3, 0.5, '#2f333a', 0, 0.15, D);
{
  const checks = new THREE.PlaneGeometry(W, 0.8),
    g = checks,
    t = paint(2048, 75, (c, w, h) => {
      const s = h / 2;
      for (let i = 0; i * s < w; i++)
        for (let j = 0; j < 2; j++) {
          c.fillStyle = (i + j) % 2 ? PALETTE.garageWhite : PALETTE.garageCheck;
          c.fillRect(i * s, j * s, s, s);
        }
    });
  add(g, new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 }), 0, 3, D + 0.21);
  const l = add(checks, new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 }), LX + 0.22, 3, 4);
  l.rotation.y = Math.PI / 2;
}
// left wall
box(0.4, 8.6, 20, '#3d434d', LX, 4.3, 3);
box(0.42, 2.6, 20, PALETTE.garageWall, LX, 1.3, 3);
box(0.54, 0.3, 20, '#2f333a', LX, 0.15, 3);
// neon
const neon = new THREE.MeshBasicMaterial({ color: new THREE.Color('#58c4ff').multiplyScalar(1.6), toneMapped: false });
const glow = paint(64, 256, (g, w, h) => {
  const k = g.createLinearGradient(0, 0, 0, h);
  k.addColorStop(0, '#0000');
  k.addColorStop(0.5, '#2f9bffaa');
  k.addColorStop(1, '#0000');
  g.fillStyle = k;
  g.fillRect(0, 0, w, h);
});
for (const y of [6.0]) {
  const t = add(new THREE.CapsuleGeometry(0.07, W - 2, 6, 12), neon, 0, y, D + 0.4);
  t.rotation.z = Math.PI / 2;
  t.castShadow = false;
  const q = add(
    new THREE.PlaneGeometry(W, 2.6),
    new THREE.MeshBasicMaterial({ map: glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    0,
    y,
    D + 0.24,
  );
  q.castShadow = q.receiveShadow = false;
}
const glowMat = (color, o, soft) =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { c: { value: new THREE.Color(color) }, o: { value: o }, t: { value: 0 } },
    vertexShader:
      'varying vec2 u; varying vec3 n, v, w; void main(){ u = uv; vec4 p = modelViewMatrix * vec4(position, 1.); n = normalize(normalMatrix * normal); v = normalize(-p.xyz); w = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * p; }',
    fragmentShader: `uniform vec3 c; uniform float o, t; varying vec2 u; varying vec3 n, v, w; float s3(vec3 p){ return sin(p.x*1.7+t*.21)*sin(p.y*1.3-t*.16+p.x)*sin(p.z*1.9+t*.13); } void main(){ float e = pow(abs(dot(normalize(n), normalize(v))), ${soft}); float a = o * e * (.75 + .5 * s3(w)); a *= smoothstep(0., .12, u.y) * mix(.35, 1., u.y); gl_FragColor = vec4(c, a); }`,
  });
// the work light's beam, and what floats in it
const beam = add(
  new THREE.CylinderGeometry(0.35, 3.2, 9.6, 64, 1, true),
  glowMat('#ffe0b0', 0.07, '1.6'),
  1.7,
  5.1,
  2.2,
);
beam.rotation.set(0.2, 0, -0.3);
beam.castShadow = beam.receiveShadow = false;
beam.renderOrder = 5;
const DN = 260,
  dp = new Float32Array(DN * 3),
  da = new Float32Array(DN * 3),
  dust = Array.from({ length: DN }, () => {
    const a = rnd() * 7,
      r = Math.sqrt(rnd()) * 3.6;
    return { x: 0.3 + Math.cos(a) * r, y: rnd() * 6.4, z: 0.6 + Math.sin(a) * r, k: rnd() * 7, s: 0.4 + rnd() };
  });
const dg = new THREE.BufferGeometry();
dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
dg.setAttribute('color', new THREE.BufferAttribute(da, 3));
function drift(now) {
  for (let i = 0; i < DN; i++) {
    const d = dust[i],
      j = i * 3,
      y = (d.y + now * 0.05 * d.s) % 6.4;
    dp[j] = d.x + Math.sin(now * 0.18 * d.s + d.k) * 0.5;
    dp[j + 1] = y;
    dp[j + 2] = d.z + Math.cos(now * 0.15 * d.s + d.k * 2) * 0.5;
    const r = Math.hypot(dp[j] - 0.3, dp[j + 2] - 0.6),
      lit =
        clamp(1.25 - r / (3.9 - y * 0.4), 0.06, 1) *
        (0.5 + 0.5 * Math.sin(now * 0.9 * d.s + d.k * 3)) *
        Math.min(1, y, 6.4 - y);
    da[j] = lit;
    da[j + 1] = lit * 0.86;
    da[j + 2] = lit * 0.62;
  }
  dg.attributes.position.needsUpdate = dg.attributes.color.needsUpdate = true;
  beam.material.uniforms.t.value = now;
}
// the door from the street side: flat strips on a dark curtain, a bottom rail, the drum over it
{
  const X = DX,
    H = 4.1,
    wd = 5.4 /* the street door is 1.6 times as wide as it is tall; this is as near as the tires and corkboard allow */,
    n = 8,
    rail = 0.22,
    GAP = 0.62 /* how far the door is up; the drum hides the top of it */,
    sh = (H - rail) / n,
    m = M(PALETTE.garageDoor, { roughness: 0.5, metalness: 0.35 });
  box(wd, H, 0.06, '#24272c', X, H / 2 + GAP, D + 0.24);
  add(new THREE.BoxGeometry(wd - 0.06, rail, 0.16), m, X, GAP + rail / 2, D + 0.34);
  for (let i = 0; i < n; i++)
    add(new THREE.BoxGeometry(wd - 0.1, sh - 0.055, 0.1), m, X, GAP + rail + (i + 0.5) * sh, D + 0.31);
  for (const s of [-1, 1]) {
    box(0.3, H + 0.2, 0.5, PALETTE.garageDoorRail, X + s * (wd / 2 + 0.12), H / 2 + 0.1, D + 0.3);
    for (let i = 0; i < 8; i++) {
      const h = box(
        0.31,
        0.16,
        0.02,
        i % 2 ? '#1d1f23' : '#f5c130',
        X + s * (wd / 2 + 0.12),
        0.24 + i * 0.16,
        D + 0.56,
      );
      void h;
    }
  }
  box(wd + 0.8, 0.62, 0.75, '#3a3e45', X, H + 0.42, D + 0.42);
  box(0.34, 0.1, 0.1, '#1d1f23', X, GAP + 0.18, D + 0.46);
  // Low sun through the gap: the street blown out behind it, a wide spill on the floor, a bloom on the door's foot, and a real light for the taxi, tires and toolbox.
  const lit = (geo, map, k, x, y, z) => {
    const q = add(
      geo,
      new THREE.MeshBasicMaterial({
        map,
        color: new THREE.Color('#fff').multiplyScalar(k),
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
      x,
      y,
      z,
    );
    q.castShadow = q.receiveShadow = false;
    return q;
  };
  const street = add(
    new THREE.PlaneGeometry(wd, GAP + 0.02),
    new THREE.MeshBasicMaterial({
      map: paint(8, 64, (c, w, h) => {
        const k = c.createLinearGradient(0, 0, 0, h);
        k.addColorStop(0, '#fff0d6');
        k.addColorStop(0.55, '#fff6e6');
        k.addColorStop(1, '#ffe8c4');
        c.fillStyle = k;
        c.fillRect(0, 0, w, h);
      }),
      color: new THREE.Color('#fff').multiplyScalar(1.25),
      toneMapped: false,
    }),
    X,
    (GAP + 0.02) / 2,
    D + 0.4,
  );
  street.castShadow = false;
  // The floor's share is worked out as an area light: every point adds up the whole width of the gap, so it spreads wide and dies away evenly. Baked as a light map, so stains, joints and the hazard ring all sit in it.
  const HI = 3.2,
    N = 512,
    spill = paint(N, N, (c) => {
      const im = c.createImageData(N, N);
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const wx = ((x + 0.5) / N - 0.5) * FS - X,
            dz = ((y + 0.5) / N - 0.5) * FS - (D + 0.4),
            o = (y * N + x) * 4;
          let e = 0;
          if (dz > 0 && dz < 11)
            for (let i = 0; i < 28; i++) {
              const dx = wx - ((i + 0.5) / 28 - 0.5) * wd,
                a = dx * dx + dz * dz;
              e += (((dz * (1 / a - 1 / (a + HI * HI))) / 2) * wd) / 28;
            }
          e = 1 - Math.exp(-1.05 * e);
          e *= 1 - Math.min(1, dz / 9.5) ** 2;
          im.data[o] = 255 * e;
          im.data[o + 1] = 206 * e;
          im.data[o + 2] = 142 * e;
          im.data[o + 3] = 255;
        }
      c.putImageData(im, 0, 0);
    });
  spill.colorSpace = THREE.NoColorSpace;
  const ringSpill = spill.clone();
  ringSpill.repeat.set(6.8 / FS, 6.8 / FS);
  ringSpill.offset.set(0.5 - 3.4 / FS, 0.5 - 3.4 / FS);
  ringSpill.needsUpdate = true;
  for (const [o, t] of [
    [floor, spill],
    [ring, ringSpill],
  ]) {
    o.material.lightMap = t;
    o.material.lightMapIntensity = 32;
  }
  lit(
    new THREE.PlaneGeometry(wd, 0.9),
    paint(8, 64, (c, w, h) => {
      const k = c.createLinearGradient(0, h, 0, 0);
      k.addColorStop(0, '#ffc58a');
      k.addColorStop(0.35, '#573d22');
      k.addColorStop(1, '#000');
      c.fillStyle = k;
      c.fillRect(0, 0, w, h);
    }),
    0.5,
    X,
    GAP + 0.45,
    D + 0.43,
  );
  const sun = new THREE.SpotLight('#ffcf8e', 6, 13, 1.35, 1, 0.6);
  sun.position.set(X, 0.02, D + 0.3);
  sun.target.position.set(X, 0.5, 0);
  /* on the ground, so it only finds things that stand up */ scene.add(sun, sun.target);
}
// pegboard + tools
const REACH = 3.3; // the height both wall boards hang at: low enough to take something off them

const steel = { metalness: 0.75, roughness: 0.35 };
// Sheet metal that shows the room: candy enamel over steel, or bare steel. It reads the same room snapshot the taxi's glass does, once
// that is taken (snapRoom), and the reflection is aimed by where on the panel you look, or a flat drawer front would mirror one spot.
const metals = [],
  sheet = (color, o = {}) => {
    const m = new THREE.MeshPhysicalMaterial({
      color,
      metalness: 0.82,
      roughness: 0.27,
      clearcoat: 1,
      clearcoatRoughness: 0.07,
      ...o,
    });
    metals.push(m);
    m.onBeforeCompile = (s) => {
      const swap = (k, a, b) => {
        if (!s[k].includes(a)) throw new Error('sheet metal: hook missed ' + a);
        s[k] = s[k].replace(a, b);
      };
      swap('vertexShader', '#include <common>', '#include <common>\nvarying vec3 vRoomP;');
      swap(
        'vertexShader',
        '#include <project_vertex>',
        '#include <project_vertex>\nvRoomP = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
      s.uniforms.uRoomC = livery.uRoomC;
      const a = 'reflectVec = inverseTransformDirection( reflectVec, viewMatrix );',
        chunk = THREE.ShaderChunk.envmap_physical_pars_fragment;
      if (!chunk.includes(a)) throw new Error('sheet metal: reflection hook missed');
      swap(
        'fragmentShader',
        '#include <envmap_physical_pars_fragment>',
        'varying vec3 vRoomP; uniform vec3 uRoomC;\n' +
          chunk.replace(
            a,
            a +
              ' { vec3 far = ( mix( vec3( -8.0, 0.0, -6.0 ), vec3( 8.2, 7.5, 9.0 ), step( 0.0, reflectVec ) ) - vRoomP ) / ( reflectVec + step( abs( reflectVec ), vec3( 1e-4 ) ) * 1e-4 ); reflectVec = normalize( vRoomP + reflectVec * max( 0.0, min( far.x, min( far.y, far.z ) ) ) - uRoomC ); }',
          ),
      );
    };
    m.customProgramCacheKey = () => 'sheet-metal';
    return m;
  };
// A pressed panel: rolled edges that catch the light, and a face bowed a touch, in its shading only, so the room runs down it.
const panel = (w, h, d, m, x, y, z, p, r = 0.03, by = 0, bx = 0) => {
  const g = new RoundedBoxGeometry(w, h, d, 3, r),
    P = g.attributes.position,
    N = g.attributes.normal,
    n = new THREE.Vector3();
  if (by || bx)
    for (let i = 0; i < N.count; i++) {
      n.fromBufferAttribute(N, i);
      if (n.z > 0.99) {
        n.x += ((bx * P.getX(i)) / w) * 2;
        n.y += ((by * P.getY(i)) / h) * 2;
      } else if (Math.abs(n.x) > 0.99) {
        n.z += ((bx * P.getZ(i)) / d) * 2;
        n.y += ((by * P.getY(i)) / h) * 2;
      } else continue;
      n.normalize();
      N.setXYZ(i, n.x, n.y, n.z);
    }
  return add(g, m, x, y, z, p);
};
// one double-ended wrench
const wrench = (h, p) => {
  const t = new THREE.Group();
  p.add(t);
  box(0.1, h, 0.06, '#c5cbd3', 0, 0, 0, steel, t);
  for (const s of [-1, 1]) {
    const r = add(
      new THREE.TorusGeometry(0.12, 0.05, 8, 18, s > 0 ? 4.6 : 6.3),
      M('#c5cbd3', steel),
      0,
      (s * h) / 2,
      0,
      t,
    );
    r.rotation.z = 2.4;
  }
  return t;
};
// The wrench board, on the left wall over the chest. One peg is empty: that wrench is on the floor. The dark shape behind each of the others stands in for its shadow.
{
  const g = new THREE.Group();
  g.position.set(LX + 0.27, REACH + 0.03, -0.55);
  g.rotation.y = Math.PI / 2;
  scene.add(g);
  box(2.1, 1.5, 0.1, '#8a6b48', 0, 0, 0, {}, g);
  for (let i = 0; i < 5; i++) {
    const h = 0.95 - i * 0.08,
      x = -0.79 + i * 0.395;
    const peg = cyl(0.022, 0.14, '#c5cbd3', x, h / 2 - 0.05, 0.1, steel, g);
    peg.rotation.x = Math.PI / 2;
    if (i === 3) continue;
    wrench(h, g).position.set(x, -0.05, 0.12);
    const ghost = wrench(h, g);
    ghost.position.set(x, -0.05, 0.052);
    ghost.scale.set(1.16, 1.05, 0.06);
    ghost.traverse((k) => {
      if (k.isMesh) {
        k.material = M('#3a2a1b', { roughness: 0.95 });
        k.castShadow = false;
      }
    });
  }
}
// tool chest, against the left wall, with a few drawers left hanging open
{
  const g = new THREE.Group();
  g.position.set(LX + 0.78, 0, -1.7);
  g.rotation.y = Math.PI / 2;
  scene.add(g);
  const o = { roughness: 0.4 },
    red = sheet('#d8201f'),
    front = sheet('#ee2f2a'),
    bright = sheet('#e4e8ee', { metalness: 1, roughness: 0.12, clearcoat: 0 }),
    lip = sheet('#4a4f58', { roughness: 0.32 });
  panel(2.6, 1.7, 0.9, red, 0, 1.1, -0.1, g, 0.05, 0.5, 0.3);
  panel(2.7, 0.12, 1.2, lip, 0, 2, 0, g, 0.04);
  for (const x of [-1.27, 1.27]) panel(0.07, 1.7, 0.2, red, x, 1.1, 0.44, g, 0.025);
  box(2.5, 1.66, 0.02, '#17181b', 0, 1.1, 0.37, {}, g);
  [0.0, 0.5, 0.14, 0.34].forEach((out, i) => {
    const d = new THREE.Group();
    d.position.set(0, 0.5 + i * 0.38, 0.56 + out);
    g.add(d);
    panel(2.44, 0.32, 0.08, front, 0, 0, 0, d, 0.03, 0.34, 0.16);
    panel(1.6, 0.06, 0.09, bright, 0, 0.08, 0.06, d, 0.025);
    if (!out) return;
    box(2.36, 0.03, out + 0.1, '#8e2320', 0, -0.13, -(out + 0.1) / 2, o, d);
    for (const x of [-1.18, 1.18]) box(0.03, 0.24, out + 0.1, '#a82a26', x, -0.03, -(out + 0.1) / 2, o, d);
    for (let k = 0; k < 6; k++) {
      const t = box(
        0.07,
        0.05,
        Math.max(0.1, out - 0.06),
        k % 3 ? '#c5cbd3' : '#f5c130',
        -0.95 + k * 0.37,
        0.02 + (k % 2) * 0.05,
        -out / 2 - 0.02,
        steel,
        d,
      );
      t.rotation.y = ((k % 3) - 1) * 0.22;
    }
  });
  for (const x of [-1, 1])
    for (const z of [0.3, -0.42]) cyl(0.18, 0.14, '#1d1f23', x, 0.18, z, {}, g).rotation.x = Math.PI / 2;
  cyl(0.2, 0.5, '#2d7fd6', -0.8, 2.3, 0, {}, g);
  cyl(0.16, 0.36, '#f0f2f4', -0.3, 2.24, 0.1, {}, g);
  box(0.7, 0.3, 0.4, '#f5c130', 0.6, 2.2, 0, {}, g);
}
// what the open drawers have lost: tools left on the floor in front of the chest
{
  const lay = (x, z, a) => {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    g.rotation.y = a;
    scene.add(g);
    return g;
  };
  let g = lay(-5.35, -0.75, 0.5);
  wrench(0.72, g).position.y = 0;
  g.children[0].rotation.x = -Math.PI / 2;
  g.children[0].position.y = 0.055;
  g = lay(-4.75, -1.75, -0.5);
  {
    const s = cyl(0.026, 0.62, '#c5cbd3', 0.3, 0.08, 0, steel, g),
      h = cyl(0.085, 0.4, '#e33b2e', -0.2, 0.085, 0, { roughness: 0.35 }, g);
    s.rotation.z = h.rotation.z = Math.PI / 2;
    cyl(0.055, 0.06, '#1d1f23', 0.02, 0.08, 0, {}, g).rotation.z = Math.PI / 2;
  }
  g = lay(-5.5, -2.45, 1.15);
  {
    const h = cyl(0.05, 0.95, '#c98b46', 0, 0.09, 0, { roughness: 0.7 }, g);
    h.rotation.z = Math.PI / 2;
    box(0.15, 0.15, 0.3, '#8b9097', 0.48, 0.1, 0.02, steel, g);
    const f = cyl(0.095, 0.1, '#8b9097', 0.48, 0.1, 0.2, steel, g);
    f.rotation.x = Math.PI / 2;
    const b = add(new THREE.SphereGeometry(0.085, 16, 10), M('#8b9097', steel), 0.48, 0.1, -0.17, g);
    void b;
  }
  for (const [x, z] of [
    [-4.95, -0.95],
    [-4.72, -1.12],
    [-5.02, -2.35],
  ])
    add(new THREE.CylinderGeometry(0.07, 0.07, 0.06, 6), M('#c5cbd3', steel), x, 0.03, z);
}
// the trash can, in the corner: ribbed zinc, too full for its lid, which leans on the wall beside it
{
  const g = new THREE.Group(),
    PI = Math.PI,
    zinc = M('#aab3ba', { metalness: 0.45, roughness: 0.45, side: 2 });
  g.position.set(-7.05, 0, D + 1.05);
  g.rotation.y = 0.4;
  g.scale.setScalar(1.08);
  scene.add(g);
  const N = 144,
    can = new THREE.CylinderGeometry(0.56, 0.46, 1.3, N, 8, true),
    p = can.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i),
      k = Math.abs(y) < 0.5 ? 1 + 0.028 * Math.cos(((i % (N + 1)) / N) * PI * 2 * 18) : 1;
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
  }
  can.computeVertexNormals();
  add(can, zinc, 0, 0.67, 0, g);
  for (const [r, y, t] of [
    [0.565, 1.32, 0.032],
    [0.53, 0.98, 0.02],
    [0.47, 0.05, 0.028],
  ])
    add(new THREE.TorusGeometry(r, t, 10, 60), zinc, 0, y, 0, g).rotation.x = PI / 2;
  add(new THREE.CircleGeometry(0.54, 40), M('#15171a'), 0, 1.1, 0, g).rotation.x = -PI / 2;
  for (const s of [-1, 1]) {
    const h = add(new THREE.TorusGeometry(0.12, 0.022, 8, 20, PI), zinc, s * 0.56, 0.98, 0, g);
    h.rotation.set(0, PI / 2, s * -0.5);
  }
  const wad = (x, y, z, r, c) => {
    const b = new THREE.IcosahedronGeometry(r, 3),
      q = b.attributes.position;
    for (let i = 0; i < q.count; i++) {
      const v = new THREE.Vector3().fromBufferAttribute(q, i),
        k = 1 + 0.16 * Math.sin(v.x * 31 + v.y * 17) * Math.sin(v.z * 27 + 2 + v.y * 9);
      q.setXYZ(i, v.x * k, v.y * k, v.z * k);
    }
    add(b, M(c, { flatShading: true }), x, y, z, g);
  };
  wad(-0.2, 1.2, 0.16, 0.22, '#b98a55');
  wad(0.2, 1.2, 0.16, 0.19, '#d9dfe6');
  wad(0.02, 1.24, -0.16, 0.24, '#a87b48');
  {
    const k = cyl(0.09, 0.32, '#d8352a', -0.02, 1.38, 0.1, { roughness: 0.35 }, g);
    k.rotation.set(0.5, 0, 0.9);
  }
  const pipe = cyl(0.06, 1.1, '#9aa1a8', 0.26, 1.55, -0.2, { ...steel, side: 2 }, g);
  pipe.rotation.set(-0.15, 0, -0.42);
  const lid = new THREE.Group();
  lid.position.set(0.98, 0.56, -0.3);
  lid.rotation.set(0, 0.1, 1.27);
  g.add(lid);
  add(new THREE.SphereGeometry(0.98, 44, 8, 0, PI * 2, 0, 0.63), zinc, 0, -0.79, 0, lid);
  add(new THREE.TorusGeometry(0.58, 0.03, 10, 50), zinc, 0, 0, 0, lid).rotation.x = PI / 2;
  add(new THREE.TorusGeometry(0.1, 0.022, 8, 18, PI), zinc, 0, 0.18, 0, lid);
}
// the engine hoist, parked at the left with its mast out of frame: the boom, the ram under it and the hook are what shows
{
  const g = new THREE.Group(),
    PI = Math.PI,
    c = '#2468b8',
    o = { roughness: 0.4 };
  g.position.set(-6.4, 0, 5.75);
  g.rotation.y = PI / 2 + 0.1;
  scene.add(g);
  const bar = (a, b, w, col, oo = o) => {
    const A = new THREE.Vector3(...a),
      B = new THREE.Vector3(...b),
      m = box(w, w, A.distanceTo(B), col, 0, 0, 0, oo, g);
    m.position.lerpVectors(A, B, 0.5);
    m.lookAt(g.localToWorld(B.clone()));
    return m;
  };
  g.updateMatrixWorld(true);
  for (const s of [-1, 1]) {
    bar([-0.3, 0.3, s * 0.3], [2.5, 0.3, s * 0.72], 0.15, c);
    for (const [x, z] of [
      [-0.3, 0.3],
      [2.4, 0.7],
    ])
      cyl(0.13, 0.09, '#1d1f23', x, 0.13, s * z, {}, g).rotation.x = PI / 2;
  }
  bar([-0.3, 0.3, -0.42], [-0.3, 0.3, 0.42], 0.15, c);
  bar([0, 0.3, 0], [0, 2.5, 0], 0.19, c);
  bar([-0.25, 2.44, 0], [1.75, 3.2, 0], 0.2, c);
  bar([1.6, 3.14, 0], [3.1, 3.71, 0], 0.14, '#f5c130');
  bar([0.08, 1.1, 0], [0.62, 2.02, 0], 0.15, '#1d1f23');
  bar([0.6, 1.98, 0], [1.02, 2.88, 0], 0.075, '#d8dde3', steel);
  for (let i = 0; i < 9; i++) {
    const k = add(new THREE.TorusGeometry(0.055, 0.016, 6, 14), M('#c5cbd3', steel), 3.04, 3.55 - i * 0.085, 0, g);
    k.scale.y = 1.25;
    k.rotation.y = ((i % 2) * PI) / 2;
  }
  add(new THREE.SphereGeometry(0.09, 16, 12), M('#e33b2e', o), 3.04, 2.75, 0, g);
  add(new THREE.TorusGeometry(0.13, 0.035, 8, 24, 4.5), M('#c5cbd3', steel), 3.04, 2.52, 0, g).rotation.z = PI * 0.62;
}
// License plates, screwed up in the open wall over the pin board: pressed tin, each hung a little crooked.
{
  const F = '"Space Grotesk",sans-serif',
    plate = (text, w, [bg, ink, trim], top, p, x, y, tilt) => {
      const h = w * 0.47,
        r = 0.06 * w,
        s = new THREE.Shape(),
        X = w / 2,
        Y = h / 2;
      s.moveTo(-X + r, -Y);
      s.lineTo(X - r, -Y);
      s.quadraticCurveTo(X, -Y, X, -Y + r);
      s.lineTo(X, Y - r);
      s.quadraticCurveTo(X, Y, X - r, Y);
      s.lineTo(-X + r, Y);
      s.quadraticCurveTo(-X, Y, -X, Y - r);
      s.lineTo(-X, -Y + r);
      s.quadraticCurveTo(-X, -Y, -X + r, -Y);
      const g = new THREE.ExtrudeGeometry(s, {
          depth: 0.02,
          bevelSize: 0.012,
          bevelThickness: 0.012,
          bevelSegments: 2,
          curveSegments: 6,
        }),
        P = g.attributes.position,
        U = g.attributes.uv,
        N = g.attributes.normal,
        n = new THREE.Vector3();
      for (let i = 0; i < P.count; i++) {
        U.setXY(i, clamp(P.getX(i) / w + 0.5, 0.01, 0.99), clamp(P.getY(i) / h + 0.5, 0.01, 0.99));
        n.fromBufferAttribute(N, i);
        if (n.z > 0.99) {
          n.x += (0.12 * P.getX(i)) / X;
          n.y += (0.22 * P.getY(i)) / Y;
          n.normalize();
          N.setXYZ(i, n.x, n.y, n.z);
        }
      }
      const map = paint(768, 360, (c, W, H) => {
        c.fillStyle = bg;
        c.fillRect(0, 0, W, H);
        c.strokeStyle = trim;
        c.lineWidth = 12;
        c.beginPath();
        c.roundRect(20, 20, W - 40, H - 40, 34);
        c.stroke();
        c.textAlign = 'center';
        const put = (t, px, y) => {
          c.font = `700 ${px}px ${F}`;
          for (const [o, col] of [
            [5, '#0006'],
            [-4, '#fff7'],
            [0, ink],
          ]) {
            c.fillStyle = col;
            c.fillText(t, W / 2 + o * 0.6, y + o, W - 110);
          }
        };
        put(top, 46, 84);
        put(text, 210, 280);
      });
      const m = add(
        g,
        sheet('#b4b4b4' /* the door's spill is on this wall */, {
          map,
          metalness: 0.25,
          roughness: 0.55,
          clearcoat: 0.3,
          clearcoatRoughness: 0.4,
        }),
        x,
        y,
        0.02,
        p,
      );
      m.rotation.z = tilt;
      for (const q of [-1, 1])
        add(new THREE.SphereGeometry(0.022 * w + 0.008, 10, 8), M('#c5cbd3', steel), q * w * 0.3, h * 0.4, 0.035, m);
    };
  const back = new THREE.Group();
  back.position.z = D + 0.21;
  scene.add(back);
  plate('TDUB', 1.1, ['#f7c52b', '#17181b', '#17181b'], 'CLOUD CITY', back, -5.72, 4.74, -0.04);
  plate('HONK', 1.02, ['#e8792b', '#17181b', '#17181b'], 'CLOUD CITY', back, -6.95, 4.5, 0.06);
  plate('LOCO', 1.02, ['#c8322b', '#fbf3dc', '#fbf3dc'], 'FULL SEND', back, -4.4, 4.86, 0.05);
  plate('2 FAST', 0.94, ['#1f7f78', '#f6f1df', '#f6f1df'], 'ISLAND LIFE', back, -4.5, 4.28, -0.06);
}
// corkboard: each paper is its own sheet, a little crooked, with a pin through it
{
  const g = new THREE.Group(),
    F = '"Space Grotesk",sans-serif';
  g.position.set(-6, REACH - 0.1, D + 0.24);
  g.scale.setScalar(0.94);
  scene.add(g);
  box(2.06, 1.5, 0.08, '#6b4a2c', 0, 0, 0, {}, g);
  add(
    new THREE.PlaneGeometry(1.9, 1.34),
    new THREE.MeshStandardMaterial({
      roughness: 1,
      map: paint(760, 536, (c, w, h) => {
        c.fillStyle = '#c08a52';
        c.fillRect(0, 0, w, h);
        for (let i = 0; i < 5200; i++) {
          c.fillStyle = i % 2 ? '#8f5f3266' : '#dcae7866';
          c.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 5, 2 + rnd() * 3);
        }
      }),
    }),
    0,
    0,
    0.045,
    g,
  );
  const T = (c, t, x, y, px, col = '#1b1c20', max) => {
    c.font = `700 ${px}px ${F}`;
    c.fillStyle = col;
    c.textAlign = 'center';
    c.fillText(t, x, y, max);
  };
  const sheet = (w, h, x, y, a, pin, bg, f) => {
    const p = add(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshStandardMaterial({
        roughness: 0.95,
        map: paint(Math.round(w * 400), Math.round(h * 400), (c, W, H) => {
          c.fillStyle = bg;
          c.fillRect(0, 0, W, H);
          f(c, W, H);
        }),
      }),
      x,
      y,
      0.06,
      g,
    );
    p.rotation.set(-0.05, 0, a);
    const k = add(new THREE.SphereGeometry(0.035, 10, 8), M(pin, { roughness: 0.3 }), x, y + h / 2 - 0.06, 0.1, g);
    void k;
  };
  sheet(0.62, 0.76, -0.56, 0.16, 0.05, '#e33b2e', '#f7f3e8', (c, W, H) => {
    T(c, 'DAYS SINCE', W / 2, 72, 36);
    T(c, 'LAST CRASH', W / 2, 110, 36);
    T(c, '0', W / 2, 278, 200, '#d8352a');
  });
  sheet(0.5, 0.5, 0.06, 0.33, -0.07, '#2f7fd6', '#ffe063', (c, W) => {
    T(c, 'CALL', W / 2, 80, 60);
    T(c, 'MOM', W / 2, 146, 60);
  });
  sheet(0.54, 0.7, 0.63, 0.2, 0.04, '#2fa86a', '#f2efe6', (c, W, H) => {
    T(c, 'LOST', W / 2, 88, 58, '#d8352a');
    c.fillStyle = '#8b9097';
    c.beginPath();
    c.roundRect(36, 104, W - 72, 58, 26);
    c.fill();
    c.fillRect(14, 124, W - 28, 16);
    T(c, 'MUFFLER', W / 2, 212, 42);
    T(c, 'was loud', W / 2, 252, 30);
  });
  sheet(0.56, 0.4, 0.1, -0.38, 0.06, '#e33b2e', '#ffffff', (c, W, H) => {
    c.fillStyle = '#9fd0ff';
    c.fillRect(14, 12, W - 28, H - 50);
    c.fillStyle = '#5b5f66';
    c.fillRect(14, H - 62, W - 28, 24);
    c.fillStyle = '#f5c130';
    c.fillRect(48, 62, 128, 36);
    c.fillRect(76, 38, 70, 30);
    c.fillStyle = '#17181b';
    for (const x of [76, 148]) {
      c.beginPath();
      c.arc(x, 100, 13, 0, 7);
      c.fill();
    }
  });
  sheet(0.4, 0.34, -0.52, -0.44, -0.09, '#f5c130', '#cfe6d2', (c, W) => {
    T(c, 'BUY MORE', W / 2, 54, 32, '#1b1c20', W - 12);
    T(c, 'YELLOW', W / 2, 98, 36, '#1b1c20', W - 12);
  });
  sheet(0.36, 0.44, 0.7, -0.42, 0.1, '#2f7fd6', '#f7f3e8', (c, W, H) => {
    c.fillStyle = '#9aa0a8';
    for (let i = 0; i < 6; i++) c.fillRect(18, 26 + i * 18, (W - 36) * [1, 0.8, 0.95, 0.6, 0.9, 0.7][i], 6);
    T(c, 'PAID', W / 2, 160, 44, '#d8352a');
  });
}
// --- the neon on the left wall: a flame bent out of two loops of glass tube, both in one color
const FLAMES = { hot: PALETTE.locoFlameOuter, blue: '#38C6FF' };
const sign = (() => {
  const g = new THREE.Group(),
    PI = Math.PI,
    SX = 0.98 /* we see this wall at a slant, which narrows it again */,
    SY = 0.79,
    off = M('#5d6a75', { roughness: 0.25 }),
    tubes = [];
  // Bezier runs, bottom to tip and back: the outer flame has a tall lick bent over to the left and a short one beside it, the inner is one curl.
  const PATHS = [
    [
      [0, -1],
      [0.5, -1, 0.84, -0.66, 0.82, -0.2],
      [0.81, 0.1, 0.7, 0.34, 0.52, 0.58],
      [0.52, 0.36, 0.44, 0.2, 0.3, 0.12],
      [0.4, 0.56, 0.18, 0.96, -0.22, 1.2],
      [-0.08, 0.8, -0.2, 0.56, -0.44, 0.26],
      [-0.62, 0.04, -0.82, -0.16, -0.8, -0.42],
      [-0.78, -0.78, -0.42, -1, 0, -1],
    ],
    [
      [0.02, -0.74],
      [0.26, -0.74, 0.44, -0.58, 0.43, -0.36],
      [0.42, -0.1, 0.16, 0.02, 0.1, 0.34],
      [-0.04, 0.2, -0.1, 0.04, -0.2, -0.1],
      [-0.32, -0.24, -0.4, -0.34, -0.38, -0.46],
      [-0.35, -0.64, -0.18, -0.74, 0.02, -0.74],
    ],
  ];
  const loops = PATHS.map(([[x, y], ...q]) => {
    const p = new THREE.Path();
    p.moveTo(x * SX, y * SY);
    for (const b of q) p.bezierCurveTo(...b.map((v, i) => v * (i % 2 ? SY : SX)));
    return p.getPoints(9).slice(0, -1);
  });
  const mat = {
    core: new THREE.MeshBasicMaterial({ toneMapped: false }),
    skin: new THREE.MeshBasicMaterial({ toneMapped: false, transparent: true, opacity: 0.6, depthWrite: false }),
    fill: new THREE.MeshBasicMaterial({ toneMapped: false, side: 2 }),
  };
  loops.forEach((pts, k) => {
    const c = new THREE.CatmullRomCurve3(
      pts.map((p) => new THREE.Vector3(p.x, p.y, 0.16)),
      true,
      'centripetal',
    );
    for (const [r, m] of [
      [0.026, mat.core],
      [0.047, mat.skin],
    ])
      tubes.push(new THREE.Mesh(new THREE.TubeGeometry(c, 260, r, 8, true), m));
    if (!k) {
      const f = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(pts)), mat.fill);
      f.position.z = 0.07;
      tubes.push(f);
    }
    const q = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.16, 6).rotateX(PI / 2), off);
    q.position.set(pts[0].x, pts[0].y, 0.08);
    g.add(q);
  });
  g.add(...tubes);
  const strokes = loops.map((q) => [...q, q[0]].map((p) => [p.x, p.y]));
  // The light it throws on the wall right behind it: the same strokes, drawn wide and soft.
  const PX = 150,
    WW = 6,
    HH = 4,
    halo = new THREE.Mesh(
      new THREE.PlaneGeometry(WW, HH),
      new THREE.MeshBasicMaterial({
        toneMapped: false,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        map: paint(WW * PX, HH * PX, (c, w, h) => {
          c.fillStyle = '#000';
          c.fillRect(0, 0, w, h);
          c.globalCompositeOperation = 'lighter';
          c.lineCap = c.lineJoin = 'round';
          c.strokeStyle = '#fff';
          for (const [lw, blur, al] of [
            [26, 60, 0.5],
            [12, 26, 0.22],
          ]) {
            c.globalAlpha = al;
            c.lineWidth = lw;
            c.filter = `blur(${blur}px)`;
            c.beginPath();
            for (const st of strokes)
              st.forEach(([x, y], i) => (i ? c.lineTo : c.moveTo).call(c, w / 2 + x * PX, h / 2 - y * PX));
            c.stroke();
          }
        }),
      }),
    );
  halo.position.z = 0.012;
  g.add(halo);
  g.position.set(LX + 0.06, 4.36, -3.25);
  g.rotation.y = PI / 2;
  scene.add(g);
  const wash = new THREE.PointLight('#fff', 0, 9, 1.7),
    reach = new THREE.SpotLight('#fff', 0, 20, 0.8, 0.9, 1.4);
  wash.position.set(LX + 1.3, 4.3, -3.4);
  reach.position.set(LX + 0.7, 4.6, -3.2);
  reach.target.position.set(0, 1.4, 0);
  scene.add(wash, reach, reach.target);
  // From where the sign hangs it only grazes the taxi's side. This stands in for it nearer by, so the panels facing us take the color too, strongest at the back and gone by the front wheel.
  const flank = new THREE.PointLight('#fff', 0, 6.5, 2);
  flank.position.set(-3.3, 3.7, 2.3);
  scene.add(flank);
  const c = new THREE.Color(),
    q = {};
  return {
    letters: tubes,
    power: 1,
    set() {
      const b = L.sign * this.power,
        l = L.signLight * L.sign * this.power;
      c.set(L.signHot > 0.5 ? FLAMES.hot : FLAMES.blue).getHSL(q);
      c.setHSL((q.h + L.signHue + 1) % 1, q.s, q.l);
      mat.skin.color.copy(c).multiplyScalar(0.1 + 0.95 * b);
      mat.fill.color.copy(c).multiplyScalar(0.04 + 0.16 * b);
      mat.core.color
        .copy(c)
        .lerp(new THREE.Color('#fff'), 0.55)
        .multiplyScalar(0.12 + 1.1 * b);
      halo.material.color.copy(c).multiplyScalar(b * 0.8);
      wash.color.copy(c);
      reach.color.copy(c);
      flank.color.copy(c);
      flank.intensity = 55 * l;
      wash.intensity = 34 * l;
      reach.intensity = 120 * l;
    },
  };
})();

// --- the lift: a chrome ram out of the floor with a plate that spins
const lift = new THREE.Group();
scene.add(lift);
const ram = cyl(0.34, 1, '#dfe5ec', 0, 0, 0, { metalness: 0.85, roughness: 0.2 });
cyl(0.62, 0.1, '#33373d', 0, 0.06, 0, steel);
const arms = [-1, 1].map((e) => {
  const g = new THREE.Group();
  g.userData.e = e;
  lift.add(g);
  box(3.9, 0.16, 0.62, '#2f6fd0', 0, -0.09, 0, { roughness: 0.4 }, g);
  for (const x of [-1.98, 1.98]) box(0.08, 0.24, 0.62, '#f5c130', x, -0.05, 0, {}, g);
  return g;
});
for (const x of [-0.75, 0.75]) box(0.36, 0.16, 2.3, '#2559a8', x, -0.2, 0, { roughness: 0.4 }, lift);
// What the ram pushes on: a plate across the two beams, with a bolted collar under it that the ram's head sits in.
box(1.2, 0.13, 0.96, '#2559a8', 0, -0.2, 0, { roughness: 0.4 }, lift);
for (const z of [-0.4, 0.4]) box(1.2, 0.1, 0.1, '#2f6fd0', 0, -0.1, z, { roughness: 0.4 }, lift);
cyl(0.43, 0.09, '#33373d', 0, -0.3, 0, steel, lift);
for (let i = 0; i < 6; i++) {
  const a = (i * Math.PI) / 3 + 0.3;
  add(
    new THREE.CylinderGeometry(0.045, 0.045, 0.05, 6),
    M('#c5cbd3', steel),
    Math.cos(a) * 0.3,
    -0.115,
    Math.sin(a) * 0.3,
    lift,
  );
}

// --- the taxi and what can be bolted to it
await breathe();
const taxi = createMidTaxi();
await breathe();
// The close-up taxi or, for now, the street's own in its place: see streettwin.js.
const CLOSE_UP = new URLSearchParams(location.search).get('garagetaxi') === 'classic',
  rig = new THREE.Group();
rig.visible = CLOSE_UP;
rig.add(taxi.group);
lift.add(rig);
const livery = taxi.livery;
for (let i = 0; i < 4; i++) {
  const t = taxi.makeWheel({ bare: true, w: 0.5 });
  scene.add(t);
  t.position.set(2.98 + [0, 0.06, -0.04, 0.05][i], 0.25 + i * 0.5, -4.95 + [0, 0.05, -0.03, 0.06][i]);
  t.rotation.x = Math.PI / 2;
}
const CH = { metalness: 0.55, roughness: 0.22 },
  car = taxi.group;
const tube = (pts, r, c, p, o = CH) =>
  add(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(
        pts.map((a) => new THREE.Vector3(...a)),
        false,
        'catmullrom',
        0.15,
      ),
      40,
      r,
      12,
    ),
    M(c, o),
    0,
    0,
    0,
    p,
  );
const kit = {};
// The parts this taxi has no model of: moved about like the rest, and drawn by the street's (streettwin.js).
for (const id of ['monster', 'glove', 'magnet', 'oil', 'eject', 'spoiler', 'jet', 'goose', 'disco', 'skis', 'siren', 'paint', 'sombrero', 'beanie', 'cowboy', 'dog', 'mohawk', 'fez', 'burger', 'life']) kit[id] = new THREE.Group();
// Where each pipe ends and which way it points: the outer one stands a little ahead of the inner.
const MOUTHS = [-1, 1].flatMap((s) =>
  [
    [-0.31, 0.735],
    [-0.23, 0.9],
  ].map(([x, z]) => ({
    s,
    m: new THREE.Vector3(x, 0.575, s * z),
    d: new THREE.Vector3(-1, 0.02, s * 0.36).normalize(),
  })),
);
const { put, rb, chrome, steel: stl, black, D: tone, FINISH } = taxi,
  pipe = taxi.tube,
  red = tone('#d5281f'),
  iron = tone('#3b3e45', FINISH.TYRE),
  CY = (r, h, n = 14) => new THREE.CylinderGeometry(r, r, h, n).rotateZ(Math.PI / 2),
  hoop = (r, t, n = 18) => new THREE.TorusGeometry(r, t, 6, n).rotateY(Math.PI / 2);
{
  const g = (kit.bar = new THREE.Group());
  const X = 1.875,
    HI = 1.505,
    LO = 1.02; // Frame bar: a heavy folded bumper with a hoop round each headlight and the grille, so the whole face stays in view.
  pipe(
    [
      [1.8, 0.9, -0.9],
      [1.82, 1.0, -0.905],
      [1.825, 1.3, -0.905],
      [1.83, HI - 0.1, -0.895],
      [1.845, HI - 0.02, -0.85],
      [X - 0.015, HI, -0.76],
      [X, HI, -0.42],
      [X, HI, 0],
      [X, HI, 0.42],
      [X - 0.015, HI, 0.76],
      [1.845, HI - 0.02, 0.85],
      [1.83, HI - 0.1, 0.895],
      [1.825, 1.3, 0.905],
      [1.82, 1.0, 0.905],
      [1.8, 0.9, 0.9],
    ],
    0.043,
    iron,
    g,
  );
  pipe(
    [
      [1.825, LO, -0.9],
      [X, LO, -0.42],
      [X, LO, 0],
      [X, LO, 0.42],
      [1.825, LO, 0.9],
    ],
    0.028,
    iron,
    g,
  );
  for (const z of [-0.405, 0.405]) {
    put(rb(0.115, 0.68, 0.042, 0.018, 2), iron, g, X + 0.012, 1.24, z);
    for (const y of [LO, HI]) put(new THREE.SphereGeometry(0.014, 10, 8), stl, g, X + 0.072, y, z);
  }
  put(rb(0.26, 0.3, 0.92, 0.03, 2), iron, g, 1.93, 0.81, 0);
  put(rb(0.2, 0.035, 0.8, 0.012), black, g, 1.965, 0.97, 0);
  for (const s of [-1, 1]) {
    const w = new THREE.Group();
    w.position.set(1.855, 0.815, s * 0.69);
    w.rotation.y = -s * 0.4;
    g.add(w);
    put(rb(0.24, 0.27, 0.52, 0.03, 2), iron, w);
    for (const z of [-0.12, 0.12]) {
      put(hoop(0.066, 0.013, 22), chrome, w, 0.122, 0.01, z);
      put(CY(0.06, 0.02, 20), taxi.lens(0.06), w, 0.12, 0.01, z);
    }
  }
  taxi.plate(g, 1, 2.075, 0.8);
}
{
  const g = (kit.engine = new THREE.Group());
  g.position.set(1.14, 1.415, 0);
  const b = (g.userData.block = new THREE.Group());
  g.add(b);
  put(rb(0.54, 0.28, 0.44, 0.04), stl, b, 0, -0.12, 0);
  for (const s of [-1, 1]) {
    const v = put(rb(0.41, 0.14, 0.21, 0.045, 2), red, b, 0.12, 0.04, s * 0.325);
    v.rotation.x = s * 0.6;
  }
  put(rb(0.36, 0.19, 0.31, 0.045, 2), chrome, b, 0.06, 0.135, 0);
  for (let i = 0; i < 4; i++) put(rb(0.036, 0.21, 0.335, 0.012), stl, b, -0.075 + i * 0.09, 0.135, 0); // both start ahead of the cowl, whose middle bows out to x 1.04
  put(rb(0.37, 0.04, 0.27, 0.012), black, b, 0, 0.245, 0); // The intake: one rounded shell, hollow at the front, rolled over its lip and funnelled back to three throats.
  const sc = new THREE.Group(),
    PI = Math.PI,
    V = (x, y, z) => new THREE.Vector3(x, y, z);
  sc.position.set(0.025, 0.42, 0);
  sc.scale.setScalar(0.84);
  sc.rotation.z = 0.035;
  b.add(sc);
  const loz = (x, w, h) =>
    [...taxi.arc(w - h, 0, h, -PI / 2, PI / 2, 12), ...taxi.arc(h - w, 0, h, PI / 2, PI * 1.5, 12)].map((p) =>
      V(x - (x > 0 ? (0.1 * p.y * x) / 0.35 : 0), p.y, p.x),
    );
  put(
    taxi.skin(
      [
        [-0.33, 0.2, 0.05],
        [-0.325, 0.235, 0.078],
        [-0.31, 0.262, 0.098],
        [-0.28, 0.28, 0.11],
        [-0.1, 0.303, 0.12],
        [0.2, 0.322, 0.129],
        [0.335, 0.33, 0.133],
        [0.35, 0.328, 0.131],
        [0.358, 0.32, 0.123],
        [0.355, 0.311, 0.114],
        [0.34, 0.306, 0.109],
        [0.12, 0.29, 0.1],
      ].map((q) => loz(...q)),
    ),
    chrome,
    sc,
  );
  for (const z of [-0.187, 0, 0.187]) {
    put(new THREE.CircleGeometry(0.08, 26).rotateY(PI / 2), black, sc, 0.124, 0, z).castShadow = false;
    put(hoop(0.081, 0.011, 26), chrome, sc, 0.128, 0, z);
  }
  // The butterflies share one rod across the mouth, and open with the throttle.
  const flap = (g.userData.flap = new THREE.Group());
  flap.position.set(0.16, 0, 0);
  sc.add(flap);
  for (const z of [-0.187, 0, 0.187]) put(CY(0.076, 0.012, 26), red, flap, 0, 0, z);
  put(new THREE.CylinderGeometry(0.0085, 0.0085, 0.59, 8).rotateX(PI / 2), stl, sc, 0.19, 0, 0);
  for (const x of [-0.05, -0.1]) put(rb(0.012, 0.01, 0.3, 0.003), black, sc, x, 0.1215, 0);
  // What it stands on.
  put(rb(0.36, 0.08, 0.3, 0.018, 2), stl, b, 0.01, 0.295, 0);
  // The blower drive: a steel wheel over a crank wheel down in the bay, with one ribbed belt round both. The ribs are a texture, so the belt can run.
  const R0 = 0.108,
    R1 = 0.084,
    Y0 = 0.16,
    Y1 = -0.15,
    BX = 0.3,
    p = (g.userData.pulley = new THREE.Group());
  p.position.set(BX, Y0, 0);
  b.add(p);
  put(CY(R0, 0.05, 36), stl, p);
  put(CY(0.034, 0.068, 20), chrome, p);
  for (let i = 0; i < 5; i++)
    put(CY(0.02, 0.054, 16), black, p, 0, Math.cos(i * 1.2566) * 0.068, Math.sin(i * 1.2566) * 0.068);
  put(CY(R1, 0.05, 30), stl, b, BX, Y1, 0);
  put(CY(0.03, 0.064, 16), chrome, b, BX, Y1, 0);
  {
    const T = 0.024,
      HW = 0.031,
      A = PI / 2 + Math.asin((R0 - R1) / (Y0 - Y1)),
      loop = [];
    for (let i = 0; i <= 30; i++) {
      const a = -A + (i / 30) * 2 * A;
      loop.push([Y0, R0, a]);
    }
    for (let i = 0; i <= 22; i++) {
      const a = A + (i / 22) * 2 * (PI - A);
      loop.push([Y1, R1, a]);
    }
    loop.push(loop[0]);
    const at = ([y, r, a], o) => [y + Math.cos(a) * (r + o), Math.sin(a) * (r + o)],
      P = [],
      N = [],
      U = [],
      run_ = [0];
    for (let i = 1; i < loop.length; i++) {
      const [a, c] = [at(loop[i - 1], T), at(loop[i], T)];
      run_.push(run_[i - 1] + Math.hypot(a[0] - c[0], a[1] - c[1]));
    }
    const len = run_.at(-1),
      ribs = Math.round(len / 0.034);
    for (let i = 1; i < loop.length; i++) {
      const e = [i - 1, i].map((k) => ({
        o: at(loop[k], T),
        n: at(loop[k], 0.0005),
        a: loop[k][2],
        u: (run_[k] / len) * ribs,
      }));
      const quad = (c, n) => {
          for (const k of [0, 1, 2, 0, 2, 3]) {
            P.push(...c[k][0]);
            N.push(...n(c[k][1]));
            U.push(c[k][1].u, c[k][2]);
          }
        },
        [a, c] = e,
        up = (q) => [0, Math.cos(q.a), Math.sin(q.a)];
      quad(
        [
          [[-HW, ...a.o], a, 0],
          [[-HW, ...c.o], c, 0],
          [[HW, ...c.o], c, 1],
          [[HW, ...a.o], a, 1],
        ],
        up,
      );
      quad(
        [
          [[HW, ...a.n], a, 0],
          [[HW, ...a.o], a, 1],
          [[HW, ...c.o], c, 1],
          [[HW, ...c.n], c, 0],
        ],
        () => [1, 0, 0],
      );
      quad(
        [
          [[-HW, ...a.n], a, 0],
          [[-HW, ...c.n], c, 0],
          [[-HW, ...c.o], c, 1],
          [[-HW, ...a.o], a, 1],
        ],
        () => [-1, 0, 0],
      );
    }
    const G = new THREE.BufferGeometry();
    G.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    G.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    G.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
    const t = paint(32, 4, (c, w, h) => {
      c.fillStyle = '#0d0e10';
      c.fillRect(0, 0, w, h);
      c.fillStyle = '#34363c';
      c.fillRect(3, 0, 13, h);
      c.fillStyle = '#4b4e56';
      c.fillRect(4, 0, 4, h);
    });
    t.wrapS = THREE.RepeatWrapping;
    add(G, new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, side: THREE.DoubleSide }), BX, 0, 0, b);
    g.userData.belt = (turn) => {
      t.offset.x = (t.offset.x - ((turn * R0) / len) * ribs) % 1;
    };
  }
  // Side pipes: a pair each side from under the belly, out below the sill just ahead of the rear tire, turned back along the car.
  g.userData.pipes = [];
  for (const s of [-1, 1]) {
    const h = new THREE.Group();
    h.position.set(-1.14, -1.415, 0);
    g.add(h);
    for (const { m, d } of MOUTHS.filter((q) => q.s === s)) {
      const back = m.clone().addScaledVector(d, -0.2),
        j = Math.abs(m.z) > 0.8 ? 1 : 0;
      pipe(
        [
          [0.6, 0.62, s * (0.3 + 0.13 * j)],
          [0.4, 0.6, s * (0.36 + 0.15 * j)],
          [0.2, 0.575, s * (0.5 + 0.16 * j)],
          back.clone().addScaledVector(d, -0.06).toArray(),
          back.clone().addScaledVector(d, 0.05).toArray(),
        ],
        0.052,
        chrome,
        h,
      );
      const t = new THREE.Group();
      t.position.copy(m);
      t.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
      h.add(t);
      taxi.lathe(
        [
          [0.05, -0.22],
          [0.066, -0.19],
          [0.08, -0.15],
          [0.083, 0],
          [0.079, 0.01],
          [0.07, 0.01],
          [0.066, 0],
          [0.064, -0.09],
        ],
        chrome,
        t,
        28,
      );
      put(new THREE.CircleGeometry(0.066, 24).translate(0, 0, -0.085), black, t).castShadow = false;
    }
    g.userData.pipes.push(h);
  }
}
// The upgrade wheels: bigger, wider, chrome. The body comes up with them.
{
  const g = (kit.tyres = new THREE.Group());
  g.userData.w = taxi.anchors.map((a, i) => {
    const w = new THREE.Group(),
      m = taxi.makeWheel({ big: true });
    m.rotation.z = [0.3, -0.45, -0.95, 0.75][i];
    /* no two tires stop with their lettering in the same place */ if (a.z < 0) m.rotation.y = Math.PI;
    w.add(m);
    w.userData.home = new THREE.Vector3(a.x, AY, a.z);
    w.position.copy(w.userData.home);
    g.add(w);
    return w;
  });
}
for (const g of Object.values(kit)) {
  taxi.weldUp(g);
  g.visible = false;
  (g === kit.tyres ? car : taxi.chassis).add(g);
}
const twin = CLOSE_UP
  ? null
  : createStreetTwin({ mid: taxi, kit });
if (twin) {
  lift.add(twin.group);
  scene.add(twin.stars);
}

// The street's own star glint (game/glint.js), turned from the street camera to this one.
const glint = createGlint({ scene, taxiGroup: car }),
  unB = BILLBOARD.clone().invert(),
  toCam = new THREE.Vector3(),
  rimPass = createRimPass(renderer, scene);
function shine(dt) {
  glint.update(dt);
  if (!glint.active()) return;
  for (const m of glint.meshes) {
    m.quaternion.premultiply(unB).premultiply(cam.quaternion);
    m.position.addScaledVector(VIEW_DIR, -1.5);
    m.position.y += 0.36;
    m.position.addScaledVector(toCam.copy(cam.position).sub(m.position).normalize(), 1.2);
  }
}
// Every shader the scene needs, linked side by side on the driver's own threads. Left to the first draw they link one at a
// time with the page stopped: 53 of them, two thirds of the whole load in the headless browser.
const compiled = (camera) => renderer.compileAsync(scene, camera);
// What the glass sees. The shot never shows the front, right side or ceiling, so they exist only
// for the snapshot: plain walls with the check band, two lit windows and rows of tube lights.
async function snapRoom() {
  const g = new THREE.Group(),
    B = (w, h, c, k, x, y, z, ry = 0, rx = 0) => {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(w, h),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: 2 }),
      );
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, 0);
      g.add(m);
      return m;
    };
  const checks = paint(1024, 64, (c) => {
    for (let i = 0; i < 32; i++)
      for (let j = 0; j < 2; j++) {
        c.fillStyle = (i + j) % 2 ? PALETTE.garageWhite : PALETTE.garageCheck;
        c.fillRect(i * 32, j * 32, 32, 32);
      }
  });
  for (const [w, x, z, ry] of [
    [17, 0, 9, Math.PI],
    [16, 8.2, 1.5, -Math.PI / 2],
  ]) {
    const n = new THREE.Vector3(Math.sin(ry), 0, Math.cos(ry)),
      at = (d) => [x + n.x * d, z + n.z * d];
    B(w, 5, '#3d4f6e', 0.75, x, 5, z, ry);
    B(w, 2.6, PALETTE.garageWall, 0.32, x, 1.3, z, ry);
    const b = B(w, 0.8, '#ffffff', 0.5, at(0.05)[0], 3, at(0.05)[1], ry);
    b.material.map = checks;
    for (const o of [-5, 0, 5]) {
      const [px, pz] = at(0.08),
        sx = ry === Math.PI ? o : 0,
        sz = ry === Math.PI ? 0 : o;
      B(3.6, 2.2, '#9fd0ff', 1.1, px + sx, 4.95, pz + sz, ry);
      const [qx, qz] = at(0.12);
      for (const m of [-0.6, 0.6])
        B(0.14, 2.2, '#1c2027', 1, qx + (ry === Math.PI ? sx + m : 0), 4.95, qz + (ry === Math.PI ? 0 : sz + m), ry);
    }
  }
  B(17, 16, '#33435c', 0.75, 0, 7.5, 1.5, 0, Math.PI / 2);
  for (let z = -4.6; z < 9; z += 2.3) {
    B(17, 0.28, '#141a24', 1, 0, 7.44, z + 1.15, 0, Math.PI / 2);
    for (const x of [-4, 3.4]) B(5.6, 0.42, '#fff1d0', 2.6, x, 7.4, z, 0, Math.PI / 2);
  }
  scene.add(g);
  const rt = new THREE.WebGLCubeRenderTarget(512, {
      type: THREE.HalfFloatType,
      generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter,
    }),
    cc = new THREE.CubeCamera(0.3, 40, rt);
  cc.position.copy(livery.uRoomC.value);
  scene.add(cc);
  const hide = scene.children.filter(
    (o) => o.visible && (o === lift || o === ram || o === beam || o.isPoints || o.isSprite),
  );
  for (const o of hide) o.visible = false;
  renderer.setRenderTarget(rt);
  // Only what the snapshot sees: the list is read before the first wait, so the rest can go straight back.
  const all = scene.children;
  scene.children = all.filter((o) => o.visible);
  const linked = compiled(cc.children[0]);
  scene.children = all;
  renderer.setRenderTarget(null);
  await linked;
  cc.update(renderer, scene);
  for (const o of hide) o.visible = true;
  scene.remove(g, cc);
  g.traverse((o) => {
    o.geometry?.dispose();
    o.material?.dispose();
  });
  checks.dispose();
  livery.tRoom.value = rt.texture;
  for (const m of metals) {
    m.envMap = rt.texture;
    m.envMapIntensity = 1.6;
    m.needsUpdate = true;
  }
  ram.material.envMap = rt.texture;
  ram.material.envMapIntensity = 1;
  ram.material.metalness = 1;
  ram.material.roughness = 0.12;
  ram.material.needsUpdate = true;
}
// The street's own Loco flame (game/locoflame.js): the same drawn tongues, colours and flipbook, one per
// side pipe. Its sheet rolls about the pipe's axis to face the camera, which up close would catch it edge-on.
const TIPS = MOUTHS.map(({ m, d }) => ({ at: m, to: d })),
  fire = { heat: 0, clock: 0 };
{
  const mats = [PALETTE.locoFlameOuter, PALETTE.locoFlameMid, PALETTE.locoFlameCore].map(
    (color) => new THREE.MeshBasicMaterial({ color, transparent: true, side: 2, depthWrite: false, toneMapped: false }),
  );
  const geos = Array.from(
    { length: FLAME_FRAMES },
    (_, k) =>
      new THREE.ShapeGeometry(
        new THREE.Shape(
          tongueOutline((k / FLAME_FRAMES) * Math.PI * 2).map(([u, y]) => new THREE.Vector2(u * FLAME_LEN, y)),
        ),
      ),
  );
  for (const t of TIPS) {
    t.g = new THREE.Group();
    t.g.visible = false;
    scene.add(t.g);
    t.f = geos.map((geo) => {
      const f = new THREE.Group();
      FLAME_LAYER_SCALES.forEach(([l, w], k) => {
        const q = new THREE.Mesh(geo, mats[k]);
        q.scale.set(l, w, 1);
        q.renderOrder = 7 + k;
        q.frustumCulled = false;
        f.add(q);
      });
      t.g.add(f);
      return f;
    });
  }
}
const fx = new THREE.Vector3(),
  fy = new THREE.Vector3(),
  fz = new THREE.Vector3(),
  fm = new THREE.Matrix4();
function flames(dt) {
  const want = kit.engine.visible && S.rev > 0.12 ? 1 : 0;
  fire.heat = clamp(fire.heat + (want ? dt / 0.05 : -dt / 0.16), 0, 1);
  fire.clock += dt;
  const fr = Math.floor(fire.clock / FLAME_FRAME_TIME),
    k = fire.heat * (0.24 + 0.2 * S.rev);
  const mouths = twin?.mouths;
  TIPS.forEach((t, i) => {
    if (mouths) Object.assign(t, mouths[i]);
    t.g.visible = fire.heat > 0;
    if (!t.g.visible) return;
    t.f.forEach((f, j) => {
      f.visible = j === (fr + i * 2) % FLAME_FRAMES;
    });
    taxi.chassis.updateWorldMatrix(true, false);
    t.g.position.copy(taxi.chassis.localToWorld(fx.copy(t.at)));
    fx.copy(t.to).transformDirection(taxi.chassis.matrixWorld);
    fz.copy(cam.position).sub(t.g.position);
    fz.addScaledVector(fx, -fz.dot(fx)).normalize();
    fy.crossVectors(fz, fx);
    t.g.quaternion.setFromRotationMatrix(fm.makeBasis(fx, fy, fz));
    t.g.position.addScaledVector(fx, -0.025).addScaledVector(fy.copy(cam.position).sub(t.g.position).normalize(), 0.22);
    /* clear of the tire it passes, but along the line of sight, so its root stays on the pipe's mouth */ t.g.scale.set(
      k * (0.92 + 0.16 * Math.sin(fire.clock * 31 + i)),
      k * 0.85,
      1,
    );
  });
}
// --- the lighting panel
// Defaults are Tyler's own settings, copied out of the panel 2026-12-22.
const LIGHTS = [
  ['shDark', 'Shadow dark', 0, 1.6, 1.6],
  ['shHue', 'Shadow color', 0, 1, 0.65],
  ['shTint', 'Shadow tint', 0, 1, 0.9],
  ['dof', 'Background blur', 0, 1, 0.365],
  ['spot', 'Spotlight', 0, 900, 139.5],
  ['wide', 'Width', 0.15, 0.9, 0.427],
  ['soft', 'Soft edge', 0, 1, 0.045],
  ['x', 'Left / right', -10, 10, 4.4],
  ['z', 'Back / front', -4, 9, 6.725],
  ['warm', 'Warmth', 0, 1, 0.935],
  ['cone', 'Visible cone', 0, 0.6, 0.564],
  ['room', 'Room fill', 0, 4, 0.08],
  ['neon', 'Blue glow', 0, 4, 0],
  ['back', 'Back light', 0, 4, 0],
  ['chrome', 'Chrome', 0, 3, 0.645],
  ['rimW', 'Rim width', 0, 20, 9.9],
  ['rimB', 'Rim bright', 0, 3, 0.555],
  ['sign', 'Neon sign', 0, 2.5, 2.063],
  ['signLight', 'Neon spill', 0, 3, 0.51],
  ['signRim', 'Neon rim', 0, 2, 1.06],
  ['signSide', 'Neon on taxi', 0, 2.5, 1.5],
  ['signHue', 'Neon color', -0.25, 0.4, 0.013],
  ['signHot', 'Blue / orange', 0, 1, 0.17],
  ['exp', 'Exposure', 0.3, 2.2, 0.984],
];
const shadeHue = new THREE.Color(),
  white = new THREE.Color(1, 1, 1),
  L = Object.fromEntries(LIGHTS.map(([k, , , , v]) => [k, v])),
  BASE = { hemi: 0.2, fill: 9, side: 14, blue: 26, back: 170 },
  cool = new THREE.Color('#d3e2ff'),
  hot = new THREE.Color('#ffbf73'),
  neonBase = neon.color.clone();
function relight() {
  key.intensity = L.spot;
  key.angle = L.wide;
  key.penumbra = L.soft;
  key.position.set(L.x, 9.6, L.z);
  key.color.lerpColors(cool, hot, L.warm);
  beam.material.uniforms.o.value = L.cone;
  beam.material.uniforms.c.value.copy(key.color);
  beam.visible = L.cone > 0.001;
  const r = Math.tan(L.wide) * 10;
  beam.scale.set(r / 3.2, 1, r / 3.2);
  beam.position.set(L.x / 2, 4.8, L.z / 2);
  beam.rotation.set(L.z / 9, 0, -L.x / 9);
  hemi.intensity = BASE.hemi * L.room;
  fill.intensity = BASE.fill * L.room;
  side.intensity = BASE.side * L.room;
  nook.intensity = 9 * L.room;
  blue.intensity = BASE.blue * L.neon;
  neon.color.copy(neonBase).multiplyScalar(Math.min(1.4, 0.15 + 0.85 * L.neon));
  rim.intensity = BASE.back * L.back;
  livery.uChrome.value = L.chrome;
  livery.uNeonRim.value = L.signRim;
  livery.uNeonSide.value = L.signSide;
  setRimTuning('width', L.rimW);
  setRimTuning('strength', L.rimB);
  setRimTuning('sky', 1.4 * L.rimB);
  renderer.toneMappingExposure = L.exp;
  sign.set();
  key.shadow.intensity = L.shDark;
  key.shadow.radius = Math.round(L.shHue * 999) + L.shTint * 0.99;
  livery.uShade.value
    .setRGB(0.6, 0.47, 0.36)
    .lerp(shadeHue.setHSL(L.shHue, 0.6, 0.5), L.shTint)
    .lerp(white, clamp(1 - L.shDark, 0, 1));
}
{
  const KEY = 'garage-lights-3';
  try {
    Object.assign(L, JSON.parse(localStorage.getItem(KEY) || '{}'));
  } catch {
    /* no storage: the sliders just start fresh */
  }
  // The LUT is off in here (Tyler, 2026-12-24). It used to be on and saved with the sliders as `lut`, so that
  // one is dropped, and only a choice made since counts.
  delete L.lut;
  const rows = $('rows'),
    show = (k) => {
      const i = $('l-' + k);
      i.value = L[k];
      i.nextElementSibling.textContent = +(+L[k]).toFixed(2);
    };
  rows.innerHTML = LIGHTS.map(
    ([k, n, a, b]) =>
      `<label for="l-${k}">${n}</label><input id="l-${k}" type="range" min="${a}" max="${b}" step="${(b - a) / 200}"><output></output>`,
  ).join('');
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(L));
    } catch {
      /* as above */
    }
  };
  for (const [k] of LIGHTS) {
    show(k);
    $('l-' + k).addEventListener('input', (e) => {
      L[k] = +e.target.value;
      if (k === 'shHue' && L.shTint < 0.01) {
        L.shTint = 0.5;
        show('shTint');
      }
      show(k);
      relight();
      save();
    });
  }
  $('l-shHue').className = 'hue';
  // Hides the menu, the cash and the dark fade behind them, to see (and light) what they cover. H does the same.
  const bare = () => {
    const o = document.body.classList.toggle('bare');
    $('mt').textContent = o ? 'Show menu' : 'Hide menu';
    $('mt').setAttribute('aria-pressed', o);
  };
  $('mt').onclick = bare;
  addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'h' && !e.metaKey && !e.ctrlKey && e.target.tagName !== 'TEXTAREA') bare();
  });
  const lut = () => {
    $('lu').textContent = L.grade ? 'LUT on' : 'LUT off';
    $('lu').setAttribute('aria-pressed', !!L.grade);
  };
  L.grade ??= 0;
  lut();
  $('lu').onclick = () => {
    L.grade = L.grade ? 0 : 1;
    lut();
    save();
  };
  $('lt').onclick = () => {
    const o = $('lights').classList.toggle('open');
    $('lt').setAttribute('aria-expanded', o);
  };
  $('lr').onclick = () => {
    for (const [k, , , , v] of LIGHTS) {
      L[k] = v;
      show(k);
    }
    L.grade = 0;
    lut();
    relight();
    save();
  };
  $('lc').onclick = async () => {
    const t = LIGHTS.map(([k, n]) => `${n}: ${+(+L[k]).toFixed(3)}`).join('\n') + `\nGame LUT: ${L.grade ? 'on' : 'off'}`,
      x = $('lx');
    x.hidden = false;
    x.value = t;
    x.select();
    let ok = false;
    try {
      await navigator.clipboard.writeText(t);
      ok = true;
    } catch {
      ok = document.execCommand('copy');
    }
    $('lc').textContent = ok ? 'Copied' : 'Select and copy';
    setTimeout(() => {
      $('lc').textContent = 'Copy values';
    }, 1500);
  };
  relight();
}
// --- particles: one additive pool for sparks and flame, sprites for smoke and mist
const N = 420,
  pp = new Float32Array(N * 3),
  pc = new Float32Array(N * 3),
  P = Array.from({ length: N }, () => ({ t: 0, l: 0, v: new THREE.Vector3() }));
let pi = 0;
const pg = new THREE.BufferGeometry();
pg.setAttribute('position', new THREE.BufferAttribute(pp, 3));
pg.setAttribute('color', new THREE.BufferAttribute(pc, 3));
const dot = paint(64, 64, (g) => {
  const k = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  k.addColorStop(0, '#fff');
  k.addColorStop(0.35, '#fffb');
  k.addColorStop(1, '#fff0');
  g.fillStyle = k;
  g.fillRect(0, 0, 64, 64);
});
const motes = new THREE.Points(
  dg,
  new THREE.PointsMaterial({
    size: 0.062,
    map: dot,
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }),
);
motes.frustumCulled = false;
motes.renderOrder = 6;
scene.add(motes);
const pts = new THREE.Points(
  pg,
  new THREE.PointsMaterial({
    size: 0.17,
    map: dot,
    vertexColors: true,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  }),
);
pts.frustumCulled = false;
scene.add(pts);
const R = (a = 1) => (Math.random() * 2 - 1) * a;
function spark(at, n = 26, v = 4, g = 11) {
  for (let i = 0; i < n; i++) {
    const p = P[pi],
      k = pi * 3;
    pi = (pi + 1) % N;
    p.t = p.l = 0.35 + Math.random() * 0.5;
    p.g = g;
    p.c = g ? [1, 0.72, 0.25] : [1, 0.4, 0.08];
    p.v.set(R(v), Math.random() * v * (g ? 1 : 0.3), R(v));
    pp[k] = at.x;
    pp[k + 1] = at.y;
    pp[k + 2] = at.z;
  }
}
const puffs = Array.from({ length: 46 }, () => {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, transparent: true, depthWrite: false, opacity: 0 }));
  s.visible = false;
  scene.add(s);
  return { s, t: 0, l: 1, v: new THREE.Vector3() };
});
let qi = 0;
function puff(at, c, { size = 0.5, life = 1.4, v = [0, 1, 0], o = 0.4 } = {}) {
  const p = puffs[qi];
  qi = (qi + 1) % puffs.length;
  p.s.visible = true;
  p.s.position.copy(at);
  p.s.material.color.set(c);
  p.t = p.l = life;
  p.size = size;
  p.o = o;
  p.v.set(...v);
}
const W3 = (x, y, z) => car.localToWorld(new THREE.Vector3(x, y, z));

// --- the repair: a cartoon scuffle. The taxi whirls inside a dust cloud and tools fly out of it.
const storm = (() => {
  const g = new THREE.Group();
  g.visible = false;
  scene.add(g);
  const PI = Math.PI,
    S1 = 1.18;
  // The whirl: the car's own bands of colour, swept round. Three shells, thinner the further out, because less of the car reaches there.
  const uni = { t: { value: 0 }, body: { value: new THREE.Color(PALETTE.taxiBody) } },
    shells = [];
  const whirl = new THREE.Group();
  g.add(whirl);
  const shell = (pts, a) => {
    const m = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: 2,
      uniforms: { ...uni, a: { value: 0 } },
      vertexShader:
        'varying vec3 p, n; void main(){ p = position; n = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: `uniform float t, a; uniform vec3 body; varying vec3 p, n; float h(vec2 q){ return fract(sin(dot(q, vec2(41.3, 289.1))) * 43758.5); } float vn(vec2 q){ vec2 i = floor(q), f = fract(q); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
        void main(){ float w = atan(p.z, p.x) / 6.2832 + .5, y = p.y, s = vn(vec2(w * 7. + t * 5., y * 26.)), q = vn(vec2(w * 4. + t * 3.1, y * 60. + 9.)); y += (s - .5) * .09;
          vec3 c = mix(vec3(.02), vec3(.35), step(.72, q)); if (y < 0.) c = mix(vec3(.03, .12, .42), vec3(.9, .5, .03), step(.7, s)); if (y > .7) c = mix(body, body * .55, s); if (y > .74 && y < .86) c = mix(vec3(.75), vec3(.3), s); if (y > 1.52 && y < 1.93) c = mix(vec3(.02, .03, .05), body, step(.66, s)); if (y > 2.1) c = mix(vec3(.95, .85, .62), vec3(.05), step(.8, q));
          vec3 N = normalize(n) * (gl_FrontFacing ? 1. : -1.); float l = .3 + .9 * max(0., dot(N, normalize(vec3(.6, .6, .7)))); gl_FragColor = vec4(c * l + vec3(.0, .03, .1) * max(0., -N.x), a * (.55 + .45 * s)); 
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const k = new THREE.Mesh(
      new THREE.LatheGeometry(
        pts.map(([r, y]) => new THREE.Vector2(r, y)),
        40,
      ),
      m,
    );
    k.renderOrder = 2 + shells.length;
    k.userData.a = a;
    whirl.add(k);
    shells.push(k);
  };
  shell(
    [
      [0.3, 0.05],
      [0.95, 0.08],
      [0.98, 0.7],
      [0.98, 1.4],
      [0.9, 1.52],
      [0.85, 1.95],
      [0.78, 2.07],
      [0.4, 2.09],
      [0.42, 2.12],
      [0.38, 2.4],
      [0, 2.41],
    ],
    0.97,
  );
  shell(
    [
      [1.38, -0.12],
      [1.45, 0.1],
      [1.45, 1.35],
      [1.3, 1.5],
      [1, 1.55],
    ],
    0.5,
  );
  shell(
    [
      [2, -0.16],
      [2, 0.02],
      [1.7, 0.1],
      [1.86, 0.72],
      [1.86, 0.9],
      [1.7, 1],
      [1.68, 1.38],
      [1.5, 1.5],
    ],
    0.3,
  );
  whirl.scale.setScalar(S1);
  // The cloud: fat lumps, solid and lit like everything else in the room.
  const N = 74,
    geo = new THREE.IcosahedronGeometry(1, 5),
    gp = geo.attributes.position,
    v = new THREE.Vector3();
  {
    const lumps = Array.from({ length: 7 }, (_, i) =>
      new THREE.Vector3(Math.sin(i * 2.4) * Math.cos(i * 1.1), Math.sin(i * 1.7 + 0.6), Math.cos(i * 2.4)).normalize(),
    );
    for (let i = 0; i < gp.count; i++) {
      v.fromBufferAttribute(gp, i);
      let r = 0.82;
      for (const l of lumps) r = Math.max(r, 0.62 + 0.5 * Math.max(0, v.dot(l)) ** 2.2);
      v.multiplyScalar(r);
      gp.setXYZ(i, v.x, v.y, v.z);
    }
  }
  const welded = mergeVertices(new THREE.BufferGeometry().setAttribute('position', gp), 1e-3);
  welded.computeVertexNormals();
  // Each puff fades out over its own disc. The fade runs on the sine of the view angle, which is the screen radius; on the cosine it would all happen in the last few pixels.
  const cloudM = new THREE.MeshStandardMaterial({
    color: '#b7b5b4',
    roughness: 1,
    transparent: true,
    depthWrite: false,
  });
  cloudM.customProgramCacheKey = () => 'softpuff';
  cloudM.onBeforeCompile = (k) => {
    const a = '#include <opaque_fragment>';
    if (!k.fragmentShader.includes(a)) throw new Error('puff');
    k.fragmentShader = k.fragmentShader.replace(
      a,
      'float pd = clamp(dot(normalize(vNormal), normalize(vViewPosition)), 0.0, 1.0); diffuseColor.a *= 1.0 - smoothstep(0.42, 0.97, sqrt(1.0 - pd * pd));\n' +
        a,
    );
  };
  // Drawn far to near, in two batches: the ones behind the whirling car go down before it, the rest over it.
  const clouds = [1, 8].map((o) => {
      const m = new THREE.InstancedMesh(welded, cloudM, N);
      m.castShadow = true;
      /* takes none: a hard shadow edge across a soft puff gives it a skin */ m.frustumCulled = false;
      m.renderOrder = o;
      g.add(m);
      return m;
    }),
    sorted = Array.from({ length: N }, () => ({ m: new THREE.Matrix4(), z: 0 })),
    mid = new THREE.Vector3();
  const bits = Array.from({ length: N }, (_, i) => {
    const u = i / N,
      q = (n) => {
        const x = Math.sin(i * 12.9 + n * 78.2) * 43758.5;
        return x - Math.floor(x);
      };
    return {
      a: i * 2.39996,
      r: 1.05 + 1.15 * Math.sqrt(q(1)),
      y: -0.35 + 2.75 * u,
      s: 0.42 + 0.34 * q(2),
      p: q(3) * 7,
      w: 6 + 5 * q(4),
      up: q(5),
    };
  });
  for (const b of bits) b.r *= 1 - (0.34 * Math.max(0, b.y - 1)) / 1.4;
  // Speed lines round the outside.
  const lines = [
    [2.75, 0.5, 2.2],
    [2.6, 1.5, 1.5],
    [2.35, 2.3, 1.9],
    [2.9, 1, 1.2],
  ].map(([r, y, len], i) => {
    const k = new THREE.Mesh(
      new THREE.TorusGeometry(r, 0.028, 5, 30, len),
      new THREE.MeshBasicMaterial({ color: '#fff3dc', transparent: true, opacity: 0, depthWrite: false }),
    );
    k.rotation.set(PI / 2 + 0.1 * Math.sin(i * 4), 0, 0);
    k.position.y = y;
    const h = new THREE.Group();
    h.add(k);
    h.userData = { w: 13 + i * 2.5, m: k.material };
    g.add(h);
    return h;
  });
  // What gets thrown out.
  const tool = (f) => {
      const t = new THREE.Group();
      f(t);
      t.visible = false;
      scene.add(t);
      return t;
    },
    st = { metalness: 0.75, roughness: 0.35 },
    wrench = (c, k) =>
      tool((t) => {
        box(0.12, 0.8, 0.07, c, 0, 0, 0, st, t);
        for (const e of [-1, 1])
          add(new THREE.TorusGeometry(0.14, 0.055, 8, 18, e > 0 ? 4.6 : 6.3), M(c, st), 0, e * 0.44, 0, t).rotation.z =
            2.4;
        t.userData.k = k;
      });
  const tools = [
    wrench('#c5cbd3', 1.05),
    tool((t) => {
      cyl(0.05, 0.8, '#b5763c', 0, -0.1, 0, {}, t);
      box(0.42, 0.2, 0.2, '#4a4f58', 0, 0.34, 0, st, t);
    }),
    tool((t) => {
      cyl(0.09, 0.36, '#e23b2e', 0, -0.26, 0, { roughness: 0.35 }, t);
      cyl(0.032, 0.5, '#c5cbd3', 0, 0.15, 0, st, t);
    }),
    tool((t) => {
      const n = add(new THREE.TorusGeometry(0.17, 0.09, 6, 6), M('#c9a23a', st), 0, 0, 0, t);
      void n;
    }),
    tool((t) => {
      cyl(0.02, 0.5, '#ff7a1a', 0, 0.08, 0, {}, t, 0.2);
      cyl(0.125, 0.1, '#f4f1e8', 0, 0.06, 0, {}, t, 0.16);
      box(0.46, 0.05, 0.46, '#ff7a1a', 0, -0.19, 0, {}, t);
    }),
    wrench('#e3b23a', 0.8),
    tool((t) => {
      add(
        new THREE.TubeGeometry(
          new THREE.CatmullRomCurve3(
            Array.from(
              { length: 60 },
              (_, i) => new THREE.Vector3(Math.cos(i * 0.6) * 0.13, (i / 59 - 0.5) * 0.6, Math.sin(i * 0.6) * 0.13),
            ),
          ),
          120,
          0.026,
          6,
        ),
        M('#aab2bd', st),
        0,
        0,
        0,
        t,
      );
    }),
    tool((t) => {
      t.add(taxi.makeWheel({ bare: true, w: 0.4 }));
      t.userData.k = 0.62;
    }),
  ];
  for (const t of tools)
    Object.assign(t.userData, { k: t.userData.k ?? 1, t: 9, l: 1, v: new THREE.Vector3(), w: new THREE.Vector3() });
  const m4 = new THREE.Matrix4(),
    q4 = new THREE.Quaternion(),
    e3 = new THREE.Euler(),
    s3 = new THREE.Vector3();
  let clock = 0,
    next = 0,
    turn = 0;
  // `speed` is how fast the taxi is turning. Dust and streaks blow round the same way at their own pace, until the taxi slows below it; then they slow with it.
  let spun = 0;
  return {
    speed: 4,
    clouds,
    cloud: 0,
    out: 0,
    blur: 0,
    g,
    fling() {
      const t = tools[turn % tools.length],
        u = t.userData;
      if (u.t < u.l) return;
      const side = [-1, 0.55, -0.35, 1, 0.1, -0.75, 0.8][turn % 7],
        a = 0.54 + side * 1.35;
      turn++;
      const x = Math.sin(a),
        z = Math.cos(a);
      t.position.set(x * 1.5, S.h + 1.3 + Math.random() * 0.7, z * 1.5);
      const f = 1.1;
      /* thrown off along the spin */ u.v.set(
        x * (2.3 + Math.random()) + z * f,
        4.4 + Math.random() * 1.6,
        z * 1.6 - x * f,
      );
      u.w.set(R(9), R(9), 7 + R(5));
      u.t = 0;
      u.l = 0.78 + Math.random() * 0.16;
      t.visible = true;
      spark(t.position, 7, 4);
    },
    update(dt) {
      for (const t of tools) {
        const u = t.userData;
        if (u.t >= u.l) {
          t.visible = false;
          continue;
        }
        u.t += dt;
        u.v.y -= 12.5 * dt;
        t.position.addScaledVector(u.v, dt);
        t.rotation.x += u.w.x * dt;
        t.rotation.y += u.w.y * dt;
        t.rotation.z += u.w.z * dt;
        const p = u.t / u.l;
        t.scale.setScalar(u.k * Math.max(0.001, Math.min(1, p * 6, (1 - p) * 5)));
      }
      g.visible = this.cloud > 0.001 || this.blur > 0.001;
      const hide = this.blur > 0.55;
      lift.visible = !hide;
      if (!g.visible) return;
      clock += dt;
      g.position.y = S.h;
      spun += dt * Math.min(1, this.speed / 8);
      uni.t.value = spun;
      uni.body.value.set(S.paint === 2 ? '#8a3df0' : PALETTE.taxiBody);
      for (const k of shells) {
        k.material.uniforms.a.value = k.userData.a * Math.min(1, this.blur * 1.6);
        k.visible = this.blur > 0.001;
      }
      whirl.rotation.set(0.05 * Math.sin(clock * 21), 0, 0.05 * Math.cos(clock * 17));
      whirl.position.y = 0.06 * Math.sin(clock * 33);
      for (let i = 0; i < N; i++) {
        const b = bits[i];
        b.a -= Math.min(b.w, this.speed) * dt;
        const o = this.out,
          r = b.r * (0.35 + 0.65 * Math.min(1, this.cloud)) * (1 + 0.5 * o) + 0.16 * Math.sin(clock * 11 + b.p),
          k =
            b.s *
            this.cloud *
            (0.86 + 0.24 * Math.sin(clock * 14 + b.p * 3)) *
            Math.max(0, 1 - Math.max(0, o * 1.5 - 0.5 * b.up));
        m4.compose(
          v.set(Math.cos(b.a) * r, b.y + 0.13 * Math.sin(clock * 9 + b.p) + o * 0.5, Math.sin(b.a) * r),
          q4.setFromEuler(e3.set(clock * 2 + b.p, b.a, 0)),
          s3.setScalar(Math.max(0.0001, k * 1.22)),
        );
        sorted[i].m.copy(m4);
        sorted[i].z = v.set(m4.elements[12], m4.elements[13] + S.h, m4.elements[14]).distanceToSquared(cam.position);
      }
      sorted.sort((a, b) => b.z - a.z);
      const half = mid.set(0, S.h + 1.2, 0).distanceToSquared(cam.position),
        n = [0, 0];
      for (const q of sorted) {
        const w = q.z > half ? 0 : 1;
        clouds[w].setMatrixAt(n[w]++, q.m);
      }
      clouds.forEach((m, i) => {
        m.count = n[i];
        m.castShadow = this.out < 0.05;
        m.instanceMatrix.needsUpdate = true;
      });
      for (const h of lines) {
        h.rotation.y += Math.min(h.userData.w, this.speed) * dt;
        h.userData.m.opacity = 0.55 * Math.min(1, this.cloud) * (1 - this.out);
        h.visible = h.userData.m.opacity > 0.01;
      }
      if (this.cloud > 0.6 && this.out < 0.15) {
        next -= dt;
        if (next <= 0) {
          next = 0.095;
          this.fling();
          if (turn % 3 === 0) {
            const a = 0.54 + R(1.4);
            weld(new THREE.Vector3(Math.sin(a) * 2, S.h + 0.4 + Math.random() * 2, Math.cos(a) * 2), 14);
          }
        }
      }
    },
  };
})();

// --- state
const REST = -0.42;
const S = {
  visit: 0,
  health: 0.2,
  no: 417,
  day: 'Friday',
  damaged: true,
  cash: 3240,
  touched: {},
  sold: {},
  paid: false,
  air: 0,
  airV: 0,
  sus: 0,
  susV: 0,
  pitch: 0,
  pitchV: 0,
  rake: 0,
  own: {},
  on: {},
  h: 0.3,
  hv: 0,
  target: 0.3,
  spin: REST,
  spinV: 0,
  busy: false,
  shake: 0,
  rev: 0,
};
const tw = []; // Every tween belongs to the menu animation that is playing (`job`), so a tap can cut that one short: see cut(). `free` ones outlive it.
let job = null;
const tween = (d, f, delay = 0, free = false) =>
  new Promise((r) => tw.push({ t: -delay, d, f, r, job: free ? null : job }));
const wait = (s) => tween(s, () => {});
const bump = (v = -2.2) => {
  S.hv += v;
  S.susV += v * 0.5;
};
// What is hanging off the taxi at `health` (0..1), in roughly the order the street sheds it.
const worn = (h) => ({
  hood: h < 0.4 ? 0.24 : null,
  boot: h < 0.6 ? 0.6 : null,
  bumper: h < 0.6 ? 1 : 0,
  lamp: h < 0.75 ? 1 : 0,
  dent: clamp((1 - h) * 1.6, 0, 1),
  mud: clamp((1 - h) * 1.5, 0, 1),
});
let WORN = worn(S.health);
const dmg = { ...WORN };
function wear() {
  taxi.setHood(S.own.engine || kit.engine.userData.in ? 'off' : dmg.hood);
  taxi.setBoot(dmg.boot);
  taxi.setBumper(dmg.bumper);
  taxi.setLamp(dmg.lamp || 0);
  taxi.setDent(dmg.dent);
  taxi.setMud(dmg.mud);
}
function weld(at, n = 30) {
  spark(at, n);
  arc.position.copy(at).add(new THREE.Vector3(0.4, 0.5, 0.8));
  arc.intensity = 70;
}
async function repair() {
  const mend = () => {
    Object.assign(dmg, { hood: null, boot: null, bumper: 0, lamp: 0, dent: 0 });
    S.damaged = false;
    wear();
  };
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) {
    storm.out = 0;
    await tween(0.2, (t) => {
      storm.cloud = t;
    });
    mend();
    dmg.mud = 0;
    wear();
    await wait(0.4);
    await tween(0.5, (t) => {
      storm.out = t;
    });
    storm.cloud = 0;
    glint.fire();
    await wait(0.8);
    return;
  }
  // One turn of the clock drives it all: wind up, whirl, and a long ease out that stops dead on the resting angle.
  const UP = 0.4,
    HOLD = 1.35,
    DOWN = 1.25,
    T = UP + HOLD + DOWN,
    from = S.spin,
    len = UP / 2 + HOLD + DOWN / 3;
  let turns = REST - from;
  turns += (8 - Math.floor(turns / (Math.PI * 2))) * Math.PI * 2;
  /* forward: the way the lift idles and the dust blows */ const V = turns / len;
  let fixed = false,
    wiped = false;
  S.aim = null;
  S.spinV = 0;
  drag = null;
  bump(2.6);
  storm.out = 0;
  await wait(0.12);
  await tween(T, (u) => {
    const t = u * T,
      d = Math.max(0, t - UP - HOLD),
      x = d / DOWN,
      w = t < UP ? t / UP : (1 - x) ** 2;
    S.spinV = 0;
    storm.speed = V * w;
    S.spin =
      from + V * (t < UP ? (t * t) / (2 * UP) : UP / 2 + Math.min(HOLD, t - UP) + (DOWN / 3) * (1 - (1 - x) ** 3));
    if (u === 1) S.spin = REST;
    storm.blur = clamp((w - 0.32) / 0.3, 0, 1);
    storm.cloud = outBack(clamp((t - 0.16) / 0.4, 0, 1));
    storm.out = clamp((d - 0.02) / 0.8, 0, 1);
    if (storm.out === 1) storm.cloud = 0;
    if (t < UP + HOLD) {
      S.susV += R(1.1);
      S.pitchV += R(0.5);
    }
    if (!fixed && t > 1) {
      fixed = true;
      mend();
    }
    // The wiper takes the last of the mud off as the nose comes round.
    const m = clamp((d - 0.55) / 0.6, 0, 1);
    if (m > 0) {
      taxi.setWiper(Math.PI * (0.5 - 0.5 * Math.cos(m * Math.PI * 2)));
      dmg.mud = 1 - Math.min(1, m * 2.1);
      wear();
    }
  });
  taxi.setWiper(0);
  dmg.mud = 0;
  storm.cloud = storm.blur = 0;
  wear();
  bump(-2.4);
  glint.fire();
  await wait(0.9);
}
// --- the chameleon paint job: the taxi whirls on the lift while a spray gun travels down either side of it
const guns = [-1, 1].map((s) => {
  const g = new THREE.Group(),
    PI = Math.PI,
    m = new THREE.Group();
  g.visible = false;
  scene.add(g);
  g.add(m); // built nozzle along +x
  const tin = { metalness: 0.8, roughness: 0.25 },
    turn = (r, h, c, x, y, o, r2) => {
      const k = cyl(r, h, c, x, y, 0, o, m, r2);
      k.rotation.z = -PI / 2;
      return k;
    };
  turn(0.1, 0.46, '#c5cbd3', -0.05, 0, tin);
  turn(0.07, 0.12, '#e2a32b', 0.24, 0, tin, 0.1);
  turn(0.035, 0.08, '#1d1f23', 0.33, 0, {});
  turn(0.12, 0.05, '#c5cbd3', 0.17, 0, tin);
  const grip = box(0.15, 0.5, 0.12, '#c5cbd3', -0.23, -0.27, 0, tin, m);
  grip.rotation.z = -0.25;
  const trig = box(0.035, 0.3, 0.07, '#e33b2e', -0.04, -0.2, 0, {}, m);
  trig.rotation.z = 0.2;
  cyl(0.05, 0.1, '#c5cbd3', 0.02, 0.14, 0, tin, m);
  const cup = cyl(0.2, 0.34, '#7d5cff', 0.02, 0.35, 0, { roughness: 0.3 }, m, 0.1);
  cyl(0.21, 0.05, '#1d1f23', 0.02, 0.54, 0, {}, m);
  const hose = new THREE.CatmullRomCurve3(
    [
      [-0.3, -0.5],
      [-0.4, -0.75],
      [-0.72, -0.7],
      [-0.9, -0.2],
      [-0.95, 1],
      [-0.9, 6],
    ].map(([x, y]) => new THREE.Vector3(x, y, 0)),
  );
  add(new THREE.TubeGeometry(hose, 60, 0.035, 8), M('#e33b2e', { roughness: 0.5 }), 0, 0, 0, m);
  m.scale.setScalar(1.25);
  const fan = new THREE.Mesh(
    new THREE.CylinderGeometry(0.52, 0.03, 1.15, 40, 1, true).rotateZ(-PI / 2).translate(0.98, 0, 0),
    new THREE.MeshBasicMaterial({
      transparent: true,
      depthWrite: false,
      side: 2,
      opacity: 0.5,
      map: paint(4, 64, (c, w, h) => {
        const k = c.createLinearGradient(0, 0, 0, h);
        k.addColorStop(0, '#fff0');
        k.addColorStop(1, '#ffff');
        c.fillStyle = k;
        c.fillRect(0, 0, w, h);
      }),
    }),
  );
  fan.visible = false;
  g.add(fan);
  g.userData = { s, fan, cup: cup.material, tip: new THREE.Vector3(0.48, 0, 0) };
  return g;
});
async function booth() {
  const PI = Math.PI,
    IN = 0.4,
    UP = 0.35,
    HOLD = 1.55,
    DOWN = 1,
    T = IN + UP + HOLD + DOWN,
    from = S.spin,
    len = UP / 2 + HOLD + DOWN / 3,
    out = new THREE.Vector3()
      .crossVectors(dir, new THREE.Vector3(0, 1, 0))
      .setY(0)
      .normalize(),
    HUES = ['#12c79a', '#2b7bff', '#8a3dff', '#ff2f9e', '#ff9a2b'],
    col = new THREE.Color(),
    at = new THREE.Vector3(),
    v = new THREE.Vector3();
  let turns = angle.cham - from;
  turns += (7 - Math.floor(turns / (PI * 2))) * PI * 2;
  const V = turns / len;
  let tick = 0;
  S.aim = null;
  S.spinV = 0;
  drag = null;
  livery.uStyle.value = 2;
  livery.uWipe.value = -3;
  livery.uWipeY.value = 2.6;
  bump(1.6);
  await tween(T, (u) => {
    const t = u * T,
      w = Math.max(0, t - IN),
      d = Math.max(0, w - UP - HOLD) / DOWN;
    S.spinV = 0;
    S.spin =
      from + V * (w < UP ? (w * w) / (2 * UP) : UP / 2 + Math.min(HOLD, w - UP) + (DOWN / 3) * (1 - (1 - d) ** 3));
    if (u === 1) S.spin = angle.cham;
    // Down past the roof, all the way to the sills, then back up out of the way.
    const k = clamp((w - UP * 0.6) / (HOLD + 0.15), 0, 1),
      on = k > 0 && k < 1,
      y = lerp(2.35, 0.45, k),
      rise = 4.2 * (1 - Math.min(1, t / IN)) ** 2 + 5.5 * clamp((w - UP - HOLD) / 0.6, 0, 1) ** 2;
    livery.uWipeY.value = k ? y - 0.06 : 2.6;
    const h = (k * 9) % 5,
      i = Math.floor(h);
    col.set(HUES[i]).lerp(new THREE.Color(HUES[(i + 1) % 5]), h - i);
    tick++;
    for (const g of guns) {
      const { s, fan, cup, tip } = g.userData;
      g.visible = u < 1 && rise < 5.4;
      at.set(0, S.h + S.air + y * 1.18 + rise, 0).addScaledVector(out, s * 3.55);
      g.position.copy(at);
      v.copy(out).multiplyScalar(-s);
      g.rotation.set(0, Math.atan2(-v.z, v.x), 0);
      fan.visible = on;
      fan.material.color.copy(col);
      fan.material.opacity = 0.5 + 0.2 * Math.sin(now * 90);
      cup.color.copy(col);
      if (on && tick % 2) {
        at.addScaledVector(v, 1.3);
        at.y += R(0.22);
        puff(at, col, { size: 0.42, life: 0.34, v: [v.x * 2.2 + R(0.5), R(0.9), v.z * 2.2 + R(0.5)], o: 0.5 });
      }
    }
    if (on) S.susV += R(0.5);
  });
  livery.uWipeY.value = -9;
  for (const g of guns) g.visible = g.userData.fan.visible = false;
  bump(-2.4);
  glint.fire();
  await wait(0.5);
}
const play = {
  // It drops onto the old bumper, drives it down off its mounts and kicks it out onto the floor.
  async bar() {
    const g = kit.bar,
      old = taxi.front,
      inn = taxi.frontPlate.parent,
      HIT = 0.24;
    inn.visible = !calm;
    g.position.y = 2;
    await tween(0.28, (t) => {
      g.position.y = HIT + (2 - HIT) * (1 - t * t);
    });
    bump(-2.5);
    weld(W3(1.95, 1, 0), 24);
    const arm = new THREE.Vector3(1.85, 0, 0.84),
      at = old.position.clone().add(arm.clone().applyEuler(old.rotation)),
      v = new THREE.Vector3(),
      rx = old.rotation.x,
      y0 = at.y,
      pose = () => old.position.copy(at).sub(v.copy(arm).applyEuler(old.rotation));
    await tween(0.08, (t) => {
      g.position.y = HIT * (1 - t);
      at.y = y0 - (HIT + 0.06) * t;
      at.x = 1.85 + 0.1 * t;
      old.rotation.z = -0.25 * t;
      pose();
    });
    if (inn.visible) {
      let vx = 2.7,
        vy = -1.2,
        w = -5.5,
        last = 0,
        hits = 0;
      tween(1.15, (t) => {
        const dt = (t - last) * 1.15,
          floor = 0.1 - S.h;
        last = t;
        vy -= 17 * dt;
        at.x += vx * dt;
        at.y += vy * dt;
        old.rotation.z += w * dt;
        old.rotation.x = rx * (1 - t);
        if (at.y < floor) {
          at.y = floor;
          if (vy < -1.5) {
            hits++;
            weld(W3(at.x, floor + 0.05, 0), 14);
            puff(W3(at.x, floor + 0.1, R(0.6)), '#b9b2a6', { size: 0.5, v: [R(1), 0.4, R(1)] });
          }
          vy *= -0.34;
          vx *= 0.5;
          w *= 0.35;
          if (hits > 1) w = 0;
        }
        old.scale.setScalar(t > 0.86 ? Math.max(0.001, (1 - t) / 0.14) : 1);
        pose();
      }).then(() => {
        if (kit.bar.visible) inn.visible = false;
        taxi.resetFront();
        wear();
      });
    }
    g.position.y = 0;
    bump(-3);
    weld(W3(2, 0.8, 0), 50);
    for (let i = 0; i < 8; i++) puff(W3(2, 0.2, R(1)), '#b9b2a6', { size: 0.7, v: [R(1.5), 0.5, R(1.5)] });
  },
  async engine() {
    const g = kit.engine,
      b = g.userData.block,
      pipes = g.userData.pipes;
    b.scale.setScalar(0.001);
    pipes.forEach((p) => p.scale.set(1, 1, 0.001));
    dmg.hood = null;
    wear();
    b.scale.setScalar(0.001);
    const at = () => W3(0.9 + Math.random() * 0.6, 1.58, R(0.5));
    tween(0.95, (t) => {
      taxi.dissolve(Math.max(0.001, t));
      if (t > 0.1 && t < 0.85) spark(at(), 2, 1.4, -2);
    }).then(() => {
      taxi.dissolve(0);
      if (kit.engine.visible) {
        kit.engine.userData.in = true;
        wear();
      }
    });
    await wait(0.55);
    await tween(0.5, (t) => {
      const k = outBack(t);
      b.scale.setScalar(Math.max(0.001, k));
      g.userData.blockY = -0.5 * (1 - k);
    });
    bump(-3);
    spark(W3(1.2, 1.8, 0), 40);
    await tween(0.3, (t) => pipes.forEach((p) => p.scale.set(1, 1, Math.max(0.001, outBack(t)))));
    for (const t of [0.12, 0.1, 0.3, 0.3, 0.34, 0.5]) {
      S.rev = t < 0.2 ? 0.45 : 1;
      bump(-0.5);
      await wait(t);
    }
  },
  // Any part the close-up taxi has no model of: it drops on from above, whole.
  async drop(id) {
    const g = kit[id];
    await tween(0.42, (t) => {
      g.position.y = 2.4 * (1 - t) ** 2 * (1 - t * 0.3);
      g.scale.setScalar(Math.max(0.001, Math.min(1, t * 2.5)));
    });
    done.drop(id);
    bump(-3);
    spark(at[id](), 40, 4);
  },
  async tyres() {
    const ws = kit.tyres.userData.w;
    const rk = S.rake;
    await tween(0.75, (t) => {
      S.rake = lerp(rk, 1, clamp(t * 2 - 1, 0, 1));
      ws.forEach((w, i) => {
        const u = clamp(t * 1.6 - i * 0.2, 0, 1),
          h = w.userData.home,
          s = Math.sign(h.z),
          k = 1 - outBack(u);
        w.position.set(h.x, h.y, h.z + s * 3 * k);
        w.rotation.z = k * 7;
      });
    });
    bump(-3);
    ws.forEach((w) => spark(w.getWorldPosition(new THREE.Vector3()), 14));
  },
  async paint() {
    if (!calm) return booth(); // reduced motion: the color wipes along the car, with no spin
    livery.uStyle.value = 2;
    await tween(1.1, (t) => {
      livery.uWipe.value = 1.9 - 3.8 * t;
      for (const s of [-1, 1])
        puff(W3(livery.uWipe.value, 0.7 + Math.random(), s * 1.1), '#7d5cff', {
          size: 0.55,
          life: 0.5,
          v: [0.6, 0.3, s],
          o: 0.5,
        });
    });
  },
};
// How each one looks once it is on. Cutting an animation short jumps here first, so nothing is ever left half fitted.
const done = {
  drop(id) {
    kit[id].position.y = 0;
    kit[id].scale.setScalar(1);
  },
  bar() {
    kit.bar.position.y = 0;
  },
  engine() {
    const u = kit.engine.userData;
    u.block.scale.setScalar(1);
    u.blockY = 0;
    u.pipes.forEach((p) => p.scale.set(1, 1, 1));
    u.in = true;
    dmg.hood = null;
    S.rev = 0;
    taxi.dissolve(0);
  },
  tyres() {
    for (const w of kit.tyres.userData.w) {
      w.position.copy(w.userData.home);
      w.rotation.z = 0;
    }
    S.rake = 1;
  },
  cham() {
    for (const g of guns) g.visible = g.userData.fan.visible = false;
  },
  repair() {
    Object.assign(dmg, { hood: null, boot: null, bumper: 0, lamp: 0, dent: 0, mud: 0 });
    S.damaged = false;
    taxi.setWiper(0);
    storm.blur = 0;
    storm.speed = 4;
    if (storm.cloud) {
      const a = storm.out;
      tween(
        0.4,
        (t) => {
          storm.out = lerp(a, 1, t);
        },
        0,
        true,
      ).then(() => {
        storm.cloud = 0;
      });
    }
  },
};
const angle = { bar: -0.55, engine: -0.45, tyres: 0.12, monster: -0.5, cham: -0.42, glove: -0.8, magnet: 2.5, oil: 2.4, eject: 2.5, spoiler: 2.5, jet: 2.5, goose: -0.4, disco: 2.5, skis: 2.5, siren: -0.6, paint: 2.4, sombrero: -0.4, beanie: -0.4, cowboy: -0.6, dog: -0.6, mohawk: 0.35, fez: 2.2, burger: -0.4, life: -0.4 },
  PAINT = { cham: 2 };
function show(id, on) {
  if (PAINT[id]) {
    livery.uStyle.value = on ? PAINT[id] : S.paint || 0;
    livery.uWipe.value = -3;
    livery.uWipeY.value = -9;
    return;
  }
  kit[id].visible = on;
  if (id === 'engine') {
    if (!on) {
      kit.engine.userData.in = false;
      taxi.dissolve(0);
      dmg.hood = S.damaged ? WORN.hood : null;
    }
    taxi.bay.visible = !on;
    taxi.tailpipe.visible = !on;
  }
  if (id === 'bar') {
    taxi.frontPlate.parent.visible = !on;
    taxi.resetFront();
  } // the bar brings its own bumper and plate
  if (id === 'tyres') {
    for (const w of taxi.wheels) w.visible = !on;
    if (!on) S.rake = 0;
  }
  wear();
}
// The invoice: a repair, whatever is on offer this break, and the dice under it. The stock and the prices are game/upgrades.js's.
const usd = (n) => '$' + n.toLocaleString('en-US'),
  owned = (id) => !!S.own[id],
  list = (id) => (id === REPAIR_ID ? repairPrice(S.health) || null : partPrice(id)),
  price = (id) => (owned(id) || list(id) === null ? null : S.flat ?? list(id)),
  ids = () => [REPAIR_ID, ...S.offer.ids],
  ticked = () => ids().filter((id) => S.on[id]),
  total = () => ticked().reduce((a, id) => a + price(id), 0);
// One button a line, whatever the line is selling at the moment.
const ROWS = 5;
$('list').innerHTML = '<button class="row" aria-pressed="false"></button>'.repeat(ROWS);
// Where a tap leaves its thumbprint on each line, and how it is turned.
const PRINTS = [
  [150, -20],
  [128, 24],
  [146, 8],
  [132, -34],
  [150, 30],
];
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches,
  sheet2d = createSheet($('sheet'), calm);
function draw() {
  const t = S.paid || total(),
    short = !S.paid && t > S.cash,
    go = S.paid ? 'Paid' : 'Pay',
    idle0 = !S.paid && (!t || short);
  const rows = ids().map((id, k) => {
    const on = !!S.on[id],
      p = price(id),
      sold = !!S.sold[id],
      text = sold ? 'Paid' : p == null ? 'OK' : usd(p),
      { name, does: usual } = id === REPAIR_ID ? { name: 'Repairs', does: ['Good as new'] } : partOf(id),
      old = p == null ? null : replaces(S.own, id),
      does = old ? [...usual, `Replaces ${partOf(old).short}`] : usual,
      b = $('list').children[k],
      [x, r] = PRINTS[k];
    b.dataset.i = id;
    b.setAttribute('aria-pressed', on);
    b.disabled = !!S.paid || p == null;
    b.setAttribute('aria-label', `${name}, ${text}. ${does.join(' ')}`);
    return { id, name, does, warn: !!old, price: text, x, r, on: on || sold, sold, touched: !!S.touched[id] };
  });
  for (let k = rows.length; k < ROWS; k++) {
    const b = $('list').children[k];
    b.disabled = true;
    b.dataset.i = '';
    b.setAttribute('aria-label', 'Nothing left to sell');
  }
  const roll = S.offer.reroll;
  $('dice').disabled = !!S.paid || roll === null;
  $('dice').setAttribute('aria-label', roll === null ? 'No other parts left' : `Roll for other parts, ${usd(roll)}`);
  $('tot').textContent = usd(t);
  $('go').textContent = short ? `Pay, ${usd(t - S.cash)} short` : go;
  $('go').disabled = !!S.paid || !t;
  if (!S.paid) $('m').textContent = S.cash.toLocaleString('en-US');
  sheet2d.set({
    rows,
    roll: roll === null ? '' : usd(roll),
    total: usd(t),
    short: short ? `${usd(t - S.cash)} short` : '',
    off: idle0,
    paid: !!S.paid,
    go,
    no: String(S.no + S.visit).padStart(4, '0'),
    day: S.day,
  });
}
async function run(id, f) {
  job = { id };
  S.busy = true;
  await f();
  S.busy = false;
} // a job that gets cut never comes back from its await
// Stops whatever is playing and puts its part in its finished place. The caller then takes the part off again if it was unticked.
function cut() {
  if (!job) return;
  const { id } = job;
  for (let i = tw.length - 1; i >= 0; i--) if (tw[i].job) tw.splice(i, 1);
  job = null;
  S.busy = false;
  if (id !== 'repair') {
    const old = replaces(S.own, id);
    if (old) show(old, false);
    show(id, true);
  }
  (done[id] ?? done.drop)(id);
  wear();
}
const reveal = () =>
  run('cham', async () => {
    S.aim = angle.cham;
    await wait(0.2);
    show('cham', true);
    await play.paint();
  });
/** Take back whatever is ticked: the part comes off, or the damage is back. */
function untick() {
  for (const id of ticked()) {
    delete S.on[id];
    if (id !== REPAIR_ID) {
      show(id, false);
      const old = replaces(S.own, id);
      if (old) show(old, true); // back in the spot it was moved out of
      bump(-1.8);
      continue;
    }
    S.damaged = true;
    Object.assign(dmg, WORN);
    taxi.resetFront();
    wear();
    bump(-2);
    for (let k = 0; k < 6; k++)
      puff(W3(R(1.6), 1 + Math.random(), R(1)), '#8d9199', { size: 0.7, v: [R(1), 0.8, R(1)] });
  }
}
async function toggle(id) {
  if (S.paid || (S.busy && !job) || price(id) == null) return;
  cut();
  // One thing at a time: whatever else was being tried on comes off for it.
  const on = !S.on[id];
  untick();
  if (on) S.on[id] = true;
  S.touched[id] = true;
  draw();
  idle = 0;
  if (!on) return;
  if (id === REPAIR_ID) return run(id, repair);
  if (id === 'cham') return reveal();
  S.aim = angle[id];
  await run(id, async () => {
    await wait(0.2);
    const old = replaces(S.own, id);
    if (old) show(old, false);
    show(id, true);
    await (play[id] ?? play.drop)(id);
  });
}
// Where each part that drops on lands, for its sparks.
const at = {
  glove: () => W3(2, 1.5, 0),
  magnet: () => W3(-1.6, 1.8, 0),
  jet: () => W3(-1.6, 1.9, 0),
  oil: () => W3(-2, 0.9, 0),
  eject: () => W3(-1.7, 1.9, 0),
  spoiler: () => W3(-1.5, 2.3, 0),
  goose: () => W3(-0.3, 2.3, 0),
  disco: () => W3(-0.7, 2.4, 0),
  skis: () => W3(-0.3, 2.3, -0.5),
  siren: () => W3(-0.4, 2.3, 0),
  monster: () => W3(1, 0.4, 1),
  paint: () => W3(-2.6, 0.95, 0),
  sombrero: () => W3(-0.3, 2.3, 0),
  beanie: () => W3(-0.3, 2.3, 0),
  cowboy: () => W3(-0.3, 2.3, 0),
  dog: () => W3(-0.3, 2.3, 0),
  mohawk: () => W3(-0.3, 2.3, 0),
  fez: () => W3(-0.3, 2.3, 0),
  burger: () => W3(-0.3, 2.3, 0),
  life: () => W3(0, 2.8, 0),
};
/** Takes `n` off the counter in the corner, with the hit on it. */
function spend(n) {
  const a = S.cash;
  S.cash -= n;
  $('cash').className = 'hit';
  tween(
    0.5,
    (u) => {
      $('m').textContent = Math.round(lerp(a, a - n, u)).toLocaleString('en-US');
    },
    0,
    true,
  ).then(() => {
    $('cash').className = '';
  });
}
/** Pay for another four parts, with nothing ticked. The native app answers `onReroll` with a promise. */
let rolling = false;
async function reroll() {
  const cost = S.offer.reroll;
  if (rolling || S.paid || (S.busy && !job) || cost === null) return;
  if (cost > S.cash) return sheet2d.shake('dice');
  rolling = true;
  cut();
  untick();
  S.touched = {};
  S.offer = (await host.onReroll(cost)) ?? S.offer;
  rolling = false;
  idle = 0;
  bump(-1.2);
  sheet2d.roll();
  draw();
  spend(cost);
}
// Out of the garage. Whatever was only being tried on comes off once the screen is black.
async function leave() {
  if (S.out) return;
  S.out = true;
  cut();
  job = null;
  S.busy = true;
  document.body.classList.add('away');
  S.target = 0.3;
  await wait(0.5);
  $('black').className = '';
  await wait(0.45);
  for (const id of ticked()) if (id !== REPAIR_ID) show(id, false);
  S.busy = false;
  running = !HOSTED;
  host.onLeave();
}
// Buys the one thing that is ticked. It stays on the car, and the invoice is ready for the next.
async function pay() {
  if (S.paid || (S.busy && !job)) return;
  const t = total();
  if (t > S.cash) return sheet2d.shake();
  cut();
  job = null;
  if (!t) return;
  const [id] = ticked();
  host.onPay([id]);
  if (id === REPAIR_ID) S.health = 1;
  else {
    const old = replaces(S.own, id);
    if (old) S.own[old] = S.sold[old] = 0;
    S.own[id] = 1;
  }
  if (id === 'cham') S.paint = PAINT.cham;
  S.sold[id] = true;
  delete S.on[id];
  S.paid = t;
  S.busy = true;
  draw();
  spend(t);
  await wait(0.2);
  bump(-3);
  spark(W3(0, 2.2, 0), 50, 5);
  await wait(1);
  if (S.out) return;
  S.paid = false;
  S.busy = false;
  draw();
}
$('list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-i]');
  if (b) toggle(b.dataset.i);
});
async function enter() {
  job = null;
  S.busy = S.out = false;
  document.body.classList.add('away');
  S.h = S.target = 0.3;
  S.hv = 0;
  S.on = {};
  S.touched = {};
  S.sold = {};
  S.paid = false;
  S.sus = S.susV = S.pitch = S.pitchV = 0;
  S.aim = null;
  S.spin = REST;
  S.spinV = 0;
  WORN = worn(S.health);
  S.damaged = S.health < 0.75; // enough to smoke
  Object.assign(dmg, WORN);
  for (const { id } of PARTS) show(id, owned(id));
  if (owned('engine')) done.engine();
  if (owned('tyres')) done.tyres();
  S.rev = 0;
  draw();
  // Down on the floor with the taxi already aboard and its sign put away. A dip, then the ram fires: the sign
  // leaves the roof on the frame the ram moves, the taxi leaves the plate as the plate slows, and both come down on the same beat.
  S.air = S.airV = 0;
  taxi.sign.hide();
  sign.power = 0;
  sign.set();
  await wait(0.3);
  $('black').className = 'up';
  const strike = async (p, t) => {
    sign.power = p;
    sign.set();
    await wait(t);
  };
  if (matchMedia('(prefers-reduced-motion:reduce)').matches) await strike(1, 0.75);
  else {
    await wait(0.25);
    await strike(0.7, 0.07);
    await strike(0.1, 0.16);
    await strike(1, 0.27);
  }
  S.target = 0.2;
  S.susV -= 0.9;
  await wait(0.16);
  S.target = 1.5;
  taxi.sign.pop();
  for (let i = 0; i < 12; i++)
    puff(new THREE.Vector3(R(0.5), 0.12, R(0.5)), '#cfd8e6', { size: 0.5, life: 0.8, v: [R(3), 0.5, R(3)], o: 0.3 });
  await wait(0.17);
  S.airV = 3;
  S.pitchV += 0.5;
  await wait(0.36);
  bump(-0.8);
  await wait(0.6);
  document.body.classList.remove('away');
}
$('go').onclick = pay;
$('dice').onclick = reroll;
$('exit').onclick = leave;
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') leave();
});
// Who is on the other side of the door. Alone, the page plays both parts: back in at once, wrecked
// again, with another day's fares.
const DICE = { int: (a, b) => a + Math.floor(Math.random() * (b - a + 1)) };
const stock = (ids, rolls) => ({ ids, rolls, reroll: canReroll(S.own, ids) ? rerollPrice(rolls) : null });
let host = {
  onPay() {},
  onReroll: () => stock(drawOffer(DICE, S.own, S.offer.ids), S.offer.rolls + 1),
  onLeave() {
    S.visit++;
    S.cash += 600;
    S.offer = stock(drawOffer(DICE, S.own), 0);
    enter();
  },
};
S.offer = stock(drawOffer(DICE, {}), 0);
/**
 * The game's way in. `visit` is `{ cash, parts, offer, health, day, no, safe, flat }`: `parts` the ones fitted,
 * `offer` what is for sale (`offer()` in game/upgrades.js) and `safe` the screen's insets in px, which a
 * frame cannot read for itself. `onPay(ids)` fires as the stamp comes down, `onReroll(price)` as the dice
 * are rolled and answers with the next offer, `onLeave()` once the screen is black.
 */
window.garage = {
  /** True once the room is built and has been drawn: `open` then shows it at once. */
  ready: false,
  /** The graphics context went away (a phone does that to a page it has put aside). The room is not rebuilt: make another. */
  lost: false,
  open({ cash, parts, offer, health, day, no, safe = {}, flat = null }, hooks) {
    host = hooks;
    rolling = false;
    Object.assign(S, { flat, cash, own: { ...parts }, offer, health, day, no, visit: 0, paint: parts.cham ? PAINT.cham : 0 });
    for (const [k, v] of Object.entries(safe)) document.documentElement.style.setProperty(`--${k}`, `${v}px`);
    // The room outlives a visit, so whatever the last one was in the middle of is dropped. A dropped tween never resolves,
    // which is what stops an intro that was walked out on from picking up again in this one.
    tw.length = 0;
    job = null;
    storm.cloud = storm.blur = 0;
    taxi.setWiper(0);
    size();
    last = performance.now();
    running = true;
    enter();
  },
  /** Hand the graphics memory back now rather than when the frame happens to be collected. */
  dispose() {
    running = false;
    renderer.dispose();
    renderer.forceContextLoss();
  },
};
// A pad, for whoever drove in on one: up and down walk the rows, the bottom button ticks (or pays),
// the right one leaves. Standard mapping, the same as game/gamepad.js.
const padWas = {};
function readPad() {
  const pad = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected && p.mapping === 'standard');
  if (!pad || document.body.classList.contains('away')) return;
  const hit = (name, down) => {
    const fresh = down && !padWas[name];
    padWas[name] = down;
    return fresh;
  };
  const y = pad.axes[1] ?? 0,
    stops = [...document.querySelectorAll('.row:enabled, #dice:enabled, #go:enabled, #exit')],
    at = stops.indexOf(document.activeElement);
  const step = hit('down', pad.buttons[13]?.pressed || y > 0.6) - hit('up', pad.buttons[12]?.pressed || y < -0.6);
  if (step) {
    document.body.classList.add('pad');
    stops[at < 0 ? 0 : (at + step + stops.length) % stops.length].focus();
  }
  if (hit('a', pad.buttons[0]?.pressed) && at >= 0) stops[at].click();
  if (hit('b', pad.buttons[1]?.pressed)) leave();
}
let idle = 0;
addEventListener('pointerdown', () => {
  idle = 0;
});
let drag = null;
const c = $('c');
c.onpointerdown = (e) => {
  drag = e.clientX;
  c.setPointerCapture(e.pointerId);
  S.aim = null;
};
c.onpointermove = (e) => {
  if (drag === null) return;
  const d = (e.clientX - drag) * 0.009;
  drag = e.clientX;
  S.spin += d;
  S.spinV = d * 30;
};
c.onpointerup = c.onpointercancel = () => {
  drag = null;
};

// The taxi is framed in the room the work order leaves.
function size() {
  const w = innerWidth,
    h = innerHeight,
    land = w > h,
    inset = parseFloat(document.documentElement.style.getPropertyValue('--left')) || 0,
    k = land ? Math.min((h - 8) / PH, (w * 0.43) / (PW + 14), 1.7) : Math.min((w - 16) / PW, (h * 0.5) / PH);
  document.body.style.setProperty('--k', k);
  sheet2d.size(k);
  renderer.setSize(w, h, false);
  cam.aspect = w / h;
  cam.fov = land ? 26 : 44;
  if (land) cam.setViewOffset(w, h, -(PW * k + 14 + inset) * 0.47, 0, w, h);
  else cam.setViewOffset(w, h, 0, h * 0.2, w, h);
  cam.updateProjectionMatrix();
}
addEventListener('resize', () => {
  size();
  draw();
});
size();
// One fixed shot. Only the lift turns.
let tall = 0;
const lookTall = new THREE.Vector3();
const look = new THREE.Vector3(0, 2.45, 0),
  dir = new THREE.Vector3(0.6, 0.3, 1).normalize(),
  dist = 14.2;
let now = 0,
  smoke = 0,
  beat = 0;
const THUMP = [1, 0.65, 0.9, 0.4, 1, 0.75, 0.5];
// Depth of field, laid over the finished frame rather than in front of it: the frame keeps its own
// antialiasing and tone mapping, and only what sits behind (or well before) the car is covered by a
// blurred copy. Flames, sparks and the glint are drawn last, so they stay sharp over a soft wall.
const SOLID = 3,
  FX = 4,
  dof = (() => {
    scene.traverse((o) => {
      if (o.isLight) o.layers.enableAll();
      else if (o.isMesh && !o.material.transparent) o.layers.enable(SOLID);
    });
    for (const m of storm.clouds) m.layers.enable(SOLID);
    for (const o of [pts, ...glint.meshes, ...sign.letters]) o.layers.set(FX);
    for (const t of TIPS) t.g.traverse((o) => o.layers.set(FX));
    const rt = (type) =>
        new THREE.WebGLRenderTarget(2, 2, { type, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }),
      depth = rt(THREE.HalfFloatType),
      soft = rt(THREE.UnsignedByteType);
    soft.depthBuffer = false;
    let shot = null;
    const sz = new THREE.Vector2(),
      clear = new THREE.Color();
    const zMat = new THREE.ShaderMaterial({
      vertexShader:
        'varying float z; void main(){ vec4 q = vec4(position, 1.);\n#ifdef USE_INSTANCING\nq = instanceMatrix * vec4(position * .8, 1.);\n#endif\nvec4 p = modelViewMatrix * q; z = -p.z; gl_Position = projectionMatrix * p; }',
      fragmentShader: 'varying float z; void main(){ gl_FragColor = vec4(z, 0., 0., 1.); }',
    });
    const U = {
        tC: { value: null },
        tZ: { value: depth.texture },
        tB: { value: soft.texture },
        uF: { value: 14 },
        uR: { value: new THREE.Vector2() },
        uK: { value: 0 },
      },
      head =
        'uniform sampler2D tC, tZ, tB; uniform float uF, uK; uniform vec2 uR; varying vec2 u; float coc(vec2 q){ float d = texture2D(tZ, q).r - uF; return max(smoothstep(2.2, 7., d), .6 * smoothstep(3., 6., -d)); }',
      vs = 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }';
    const mat = (fs, o) =>
      new THREE.ShaderMaterial({
        uniforms: U,
        vertexShader: vs,
        fragmentShader: head + fs,
        depthTest: false,
        depthWrite: false,
        ...o,
      });
    // A pixel only takes from neighbours that are themselves out of focus, so the car leaves no halo on the wall.
    const blur = mat(
      'void main(){ float r = max(coc(u), .35); vec4 s = vec4(texture2D(tC, u).rgb, 1.) * (coc(u) + .002); for (int i = 1; i < 44; i++) { float f = float(i), a = f * 2.39996; vec2 q = u + vec2(cos(a), sin(a)) * sqrt(f / 44.) * r * uR; float w = coc(q) + .002; s += vec4(texture2D(tC, q).rgb, 1.) * w; } gl_FragColor = vec4(s.rgb / s.a, 1.); }',
    );
    const lay = mat('void main(){ gl_FragColor = vec4(texture2D(tB, u).rgb, smoothstep(0., .3, coc(u)) * uK); }', {
      transparent: true,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blur),
      qs = new THREE.Scene(),
      qc = new THREE.Camera();
    quad.frustumCulled = false;
    qs.add(quad);
    return (amount) => {
      const bg = scene.background,
        mask = cam.layers.mask,
        su = renderer.shadowMap.autoUpdate;
      renderer.autoClear = false;
      renderer.shadowMap.autoUpdate = false;
      scene.background = null;
      if (amount > 0.001) {
        renderer.getDrawingBufferSize(sz);
        const w = sz.x,
          h = sz.y;
        if (!shot || shot.image.width !== w || shot.image.height !== h) {
          shot?.dispose();
          shot = new THREE.FramebufferTexture(w, h);
          shot.minFilter = shot.magFilter = THREE.LinearFilter;
          depth.setSize(w, h);
          soft.setSize(w >> 1, h >> 1);
          U.tC.value = shot;
        }
        renderer.copyFramebufferToTexture(shot);
        U.uF.value = cam.position.distanceTo(car.getWorldPosition(toCam));
        U.uR.value.set((amount * 0.024 * h) / w, amount * 0.024);
        U.uK.value = Math.min(1, amount * 8);
        const a = renderer.getClearAlpha();
        renderer.getClearColor(clear);
        renderer.setClearColor(new THREE.Color(60, 0, 0), 1);
        renderer.setRenderTarget(depth);
        renderer.clear();
        cam.layers.set(SOLID);
        scene.overrideMaterial = zMat;
        renderer.render(scene, cam);
        scene.overrideMaterial = null;
        renderer.setClearColor(clear, a);
        quad.material = blur;
        renderer.setRenderTarget(soft);
        renderer.render(qs, qc);
        renderer.setRenderTarget(null);
        quad.material = lay;
        renderer.render(qs, qc);
      }
      cam.layers.set(FX);
      renderer.render(scene, cam);
      cam.layers.mask = mask;
      scene.background = bg;
      renderer.autoClear = true;
      renderer.shadowMap.autoUpdate = su;
    };
  })();
// The game's own color LUT, straight from its colorgrade.js, over the finished frame. The game looks colors up inside each
// material; here one pass at the end does it, so the mockup's hand-written shaders are graded along with everything else.
const grade = (() => {
  const u = { tC: { value: null }, ...GRADE_UNIFORMS },
    sz = new THREE.Vector2();
  let shot = null;
  const m = new THREE.ShaderMaterial({
    uniforms: u,
    depthTest: false,
    depthWrite: false,
    vertexShader: 'varying vec2 u; void main(){ u = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader:
      'uniform sampler2D tC; varying vec2 u;\n#include <colorgrade_pars_fragment>\nvoid main(){ gl_FragColor = vec4(texture2D(tC, u).rgb, 1.);\n#include <colorgrade_fragment>\n}',
  });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m),
    s = new THREE.Scene(),
    c = new THREE.Camera();
  q.frustumCulled = false;
  s.add(q);
  return () => {
    renderer.getDrawingBufferSize(sz);
    if (!shot || shot.image.width !== sz.x || shot.image.height !== sz.y) {
      shot?.dispose();
      shot = new THREE.FramebufferTexture(sz.x, sz.y);
      u.tC.value = shot;
    }
    renderer.copyFramebufferToTexture(shot);
    const au = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    renderer.autoClear = false;
    renderer.render(s, c);
    renderer.autoClear = true;
    renderer.shadowMap.autoUpdate = au;
  };
})();
function draw3() {
  rimPass(cam, cam.position.distanceTo(car.getWorldPosition(toCam)));
  renderer.render(scene, cam);
  dof(L.dof);
  if (L.grade) grade();
}
// Bent, the hood and trunk no longer latch, so each hangs on its hinge as a loose spring. The body's own up and down throws
// them: they lag a push, clap toward shut on a landing and settle, the trunk slower than the hood. At rest they just stir.
const lids = [
  ['hood', 'setHood', 290, 4.2, 0.22, -0.17, 0.2, 1.9],
  ['boot', 'setBoot', 150, 3, 0.25, -0.3, 0.24, 1.3],
].map(([id, set, k, c, g, lo, hi, w]) => ({ id, set, k, c, g, lo, hi, w, a: 0, v: 0 }));
let bodyV = 0;
function flap(dt) {
  const v = S.airV + S.hv + S.susV,
    push = clamp(v - bodyV, -3, 3);
  bodyV = v;
  for (const l of lids) {
    const at = dmg[l.id];
    if (typeof at !== 'number') {
      l.a = l.v = 0;
      continue;
    }
    const rest = calm ? 0 : 0.026 * Math.sin(now * l.w) + 0.013 * Math.sin(now * l.w * 2.3 + 1);
    l.v += (-(l.a - rest) * l.k - l.v * l.c) * dt - push * l.g;
    l.a += l.v * dt;
    if (l.a < l.lo) {
      l.a = l.lo;
      l.v = Math.abs(l.v) * 0.35;
    } else if (l.a > l.hi) {
      l.a = l.hi;
      l.v *= -0.2;
    }
    if (l.id === 'hood' && (S.own.engine || kit.engine.userData.in)) continue;
    taxi[l.set](at + l.a);
  }
}
function step(dt) {
  now += dt;
  for (let i = tw.length - 1; i >= 0; i--) {
    const t = tw[i];
    t.t += dt;
    if (t.t < 0) continue;
    const u = clamp(t.t / t.d, 0, 1);
    t.f(u);
    if (u === 1) {
      tw.splice(i, 1);
      t.r();
    }
  }
  const hv0 = S.hv;
  S.hv += ((S.target - S.h) * 80 - S.hv * 5.2) * dt;
  S.h += S.hv * dt;
  // The body rides its springs: the lift's push, a landing and a bump all go through here.
  if (S.air > 0 || S.airV) {
    S.airV -= 15 * dt;
    S.air += S.airV * dt;
    if (S.air <= 0) {
      S.air = 0;
      const v = S.airV;
      S.susV += v * 0.8;
      S.pitchV += v * 0.16;
      S.hv += v * 0.35;
      if (v < -2.5)
        for (let i = 0; i < 10; i++)
          puff(W3(R(1.6), 0.1, (i % 2 ? 1 : -1) * 1.1), '#b9a88c', {
            size: 0.5,
            life: 0.9,
            v: [R(1.2), 0.4, R(1.2)],
            o: 0.3,
          });
      S.airV = v < -1.6 ? -v * 0.34 : 0;
    }
  }
  S.susV += (-S.sus * 150 - S.susV * 5.5 - ((S.hv - hv0) / Math.max(dt, 0.001)) * 0.22) * dt;
  S.sus = clamp(S.sus + S.susV * dt, -0.1, 0.24);
  S.pitchV += (-S.pitch * 120 - S.pitchV * 5) * dt;
  S.pitch = clamp(S.pitch + S.pitchV * dt, -0.09, 0.09);
  if (S.aim != null) {
    let a = (S.aim - S.spin) % (Math.PI * 2);
    if (a > Math.PI) a -= Math.PI * 2;
    if (a < -Math.PI) a += Math.PI * 2;
    S.spin += a * Math.min(1, dt * 5);
  } else if (drag === null) {
    S.spin += S.spinV * dt;
    S.spinV *= Math.exp(-dt * 2.4);
  }
  flap(dt);
  // Left alone, the lift keeps turning, about a minute a lap. Any tap, drag or animation stops it, and it eases back in.
  if (S.busy || drag !== null || document.body.classList.contains('away') || calm) idle = 0;
  else idle += dt;
  if (idle > 2.6) {
    S.aim = null;
    S.spin += dt * 0.1 * Math.min(1, (idle - 2.6) / 1.5);
  }
  S.rev = Math.max(0, S.rev - dt * 1.7);
  for (const g of arms) g.position.z = g.userData.e * 0.86;
  lift.position.y = S.h;
  lift.rotation.y = S.spin;
  ram.scale.y = Math.max(0.02, S.h - 0.2);
  ram.position.y = ram.scale.y / 2;
  const ch = taxi.chassis;
  car.position.y = S.air;
  ch.position.y = S.sus - 0.06 * (1 - S.rake) + S.rev * 0.02 * Math.sin(now * 90);
  ch.rotation.set(S.rev * 0.035 * Math.sin(now * 70), 0, S.pitch);
  if (kit.engine.visible) {
    const turn = dt * (6 + S.rev * 40);
    kit.engine.userData.pulley.rotation.x += turn;
    kit.engine.userData.belt(turn);
    kit.engine.userData.flap.rotation.z = -0.42 - 0.85 * Math.min(1, S.rev * 1.4);
    // It idles on a lumpy cam: about four separate thumps a second, each one kicking the block over and letting it
    // swing back, some harder than others. (A fast steady shake was tried and read as a buzz.) The body rocks with it.
    beat += dt * (3.8 + S.rev * 7);
    const u = beat % 1,
      hit = calm ? 0 : THUMP[Math.floor(beat) % THUMP.length] * Math.exp(-3.2 * u) * Math.sin(u * Math.PI * 2) * 1.8,
      b = kit.engine.userData.block,
      k = hit * (1 + 0.3 * S.rev);
    b.rotation.x = 0.042 * k;
    b.rotation.z = 0.009 * k;
    b.position.y = (kit.engine.userData.blockY || 0) + 0.014 * Math.max(0, k);
    ch.rotation.x -= 0.007 * k;
    ch.position.y += 0.006 * k;
  }
  flames(dt);
  taxi.sign.update(dt);
  twin?.follow(S.spin);
  storm.update(dt);
  drift(now);
  arc.intensity *= Math.exp(-dt * 13);
  smoke += dt;
  if (S.damaged && smoke > 0.13) {
    smoke = 0;
    puff(W3(1.3 + R(0.2), 1.6, R(0.3)), '#8d9199', { size: 0.5, life: 1.9, v: [R(0.2), 1.1, R(0.2)], o: 0.34 });
  }
  for (let i = 0; i < N; i++) {
    const p = P[i],
      k = i * 3;
    if (p.t <= 0) {
      pc[k] = pc[k + 1] = pc[k + 2] = 0;
      continue;
    }
    p.t -= dt;
    p.v.y -= p.g * dt;
    pp[k] += p.v.x * dt;
    pp[k + 1] += p.v.y * dt;
    pp[k + 2] += p.v.z * dt;
    if (pp[k + 1] < 0.05) {
      pp[k + 1] = 0.05;
      p.v.y *= -0.4;
    }
    const a = Math.max(0, p.t / p.l) * 1.6;
    pc[k] = p.c[0] * a;
    pc[k + 1] = p.c[1] * a;
    pc[k + 2] = p.c[2] * a;
  }
  pg.attributes.position.needsUpdate = pg.attributes.color.needsUpdate = true;
  for (const p of puffs) {
    if (p.t <= 0) {
      p.s.visible = false;
      continue;
    }
    p.t -= dt;
    const u = 1 - p.t / p.l;
    p.s.position.addScaledVector(p.v, dt);
    p.s.scale.setScalar(p.size * (1 + u * 2));
    p.s.material.opacity = p.o * Math.min(1, u * 6) * (1 - u);
  }
  scene.updateMatrixWorld();
  // Up and back a little for the ejector seat, whose headrest is out of the picture otherwise.
  tall += ((kit.eject.visible ? (kit.sombrero.visible || kit.beanie.visible || kit.cowboy.visible || kit.dog.visible || kit.mohawk.visible || kit.fez.visible || kit.burger.visible ? 1.5 : 1) : 0) - tall) * (1 - Math.exp(-dt * 4));
  lookTall.copy(look).addScaledVector(cam.up, tall * 0.45);
  cam.position.copy(lookTall).addScaledVector(dir, dist * (1 + 0.1 * tall));
  cam.lookAt(lookTall);
  cam.updateMatrixWorld();
  twin?.turnDisco(dt, cam.quaternion);
  shine(dt);
  if (!window.garage.skip) draw3();
}
// The headless tools' way in: `manual` stops the clock and `step(dt)` turns it.
Object.assign(window.garage, {
  storm,
  lids,
  kit,
  draw3,
  L,
  relight,
  glint,
  THREE,
  setRimTuning,
  cam,
  scene,
  renderer,
  taxi,
  twin,
  S,
  step,
  toggle,
  reroll,
  reveal,
  size,
  manual: false,
});
let last = 0,
  running = !HOSTED;
function loop(t) {
  const dt = Math.min(0.04, (t - last) / 1000);
  last = t;
  if (running) readPad();
  if (running && !window.garage.manual) step(dt);
  requestAnimationFrame(loop);
}
c.addEventListener('webglcontextlost', () => {
  window.garage.lost = true;
});
await breathe();
await snapRoom();
await compiled(cam);
await breathe();
// One frame behind the black, for what only a draw can do: the textures' upload, the shadow map and the passes' own shaders.
step(0);
window.garage.ready = true;
requestAnimationFrame((t) => {
  last = t;
  loop(t);
  if (!HOSTED) enter();
});
