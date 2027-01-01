/**
 * What is in the back: the package, or the food, each in a hexagon of its own beside the rider's disc (game/ridechip.js).
 *
 * Tyler, 2026-12-30, over the bare 42px load that stood there: "we should render boxes and food like our rider avatars;
 * create consistency", and for the lunch rush "render 5 orders here". So a load wears what a rider does: the frame in the
 * color its drop-off wears, the black line, light that never changes, a top over the frame's edge, and the same way in and
 * out (`exitLift`, `exitDisc`). One frame is one thing to drop off, and the last in the row is the one that goes.
 *
 * The frame was the riders' circle first, and a round bun on a round disc had no outline of its own (Tyler, 2026-12-30:
 * "maybe we need diff frame shapes to make the burger and donuts standout nicely in silhouette"). He picked the hexagon
 * from six drawn side by side: round is a person, six-sided is a delivery.
 *
 * It is the burger or the donut alone, without the drink its order has on the corner, and everything aboard makes one slow
 * turn in step. Each turned its own way at first, and five burgers doing that was noise (Tyler, same day: "have them all
 * animate slowly in the same direction"; he picked that over standing still). In step they are all one picture, so one
 * drawing 30 times a second does for the row, and a hop only moves it. `?cargochip=classic` is the bare load.
 */
import * as THREE from 'three';
import { forWebGL } from '../util/gpu.js';
import { unlitMaterial } from '../util/geo.js';
import { getPixelRatioCap } from '../util/shot.js';
import { createParcel } from '../geometry/parcel.js';
import { burgerGeometry } from '../city/burgerjoint.js';
import { donutGeometry } from '../city/donutshop.js';
import { VIEW_DIR } from './camera.js';
import { PARCEL_COLOR } from './urgency.js';
import { over } from '../geometry/blockmoves.js';
import {
  DISC, RISE, SIDE, TALL, LINE_PX, ENTER, EXIT, exitDisc, exitLift, addPortraitLights,
} from './ridechip.js';

/** One load's picture, CSS px: the disc and the room either side of it, as a rider's. */
const WIDE = DISC + SIDE * 2;
/** ...and the room under the disc, down in the hexagon's point: a burger tipped at us reaches 28 px under the middle. */
const LOW = 4;
/** How each is posed as the turn opens: turned by `yaw` and tipped back by `lean`, `px` wide with the line, its middle
 *  `lift` over the frame's. The burger stood level and 11 px up at first, and turned it only ever showed one side; centered
 *  and tipped like the donut (`lift` evens out the whole turn) it goes from its layers to its top and back (Tyler, 2026-12-31: "center the burger in the hex
 *  and give it more 3d rotation like our donut"). Wider than 55 and it covers the frame while it faces us. */
const POSE = {
  parcel: { yaw: 0.3, lean: 0, px: 48, lift: 4 },
  food: { yaw: 0.4, lean: 0.5, px: 55, lift: -1 },
  donut: { yaw: -Math.PI / 4 + 0.3, lean: 0.35, px: 50, lift: 5 },
};
/** The room between two discs, and between the last and the brake. Narrower than the row and they overlap instead. */
const GAP = 8;
const SPIN_MS = 20000;
const FRAME_MS = 1000 / 31;
const BOX = DISC + 4;
/** The hexagon, standing on a point: from its middle to a corner, along the middle of its 2px line. Its flat sides come out
 *  as far apart as the disc is wide, so the row is spaced as it was, and the points stand 4 px over and under it. */
const HEX = 31;
const hexPoints = (r, cx, cy) => Array.from({ length: 6 }, (_, i) => {
  const a = Math.PI / 2 + (i * Math.PI) / 3;
  return `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`;
});
const FRAME = `<svg viewBox="0 0 ${BOX} ${BOX}" aria-hidden="true"><polygon points="${hexPoints(HEX, BOX / 2, BOX / 2).join(' ')}" stroke="#000" stroke-width="2" stroke-linejoin="round"/></svg>`;
/** What shows of a load `down` px under its place: open above the hexagon's middle, inside its line below. At home it is not
 *  cut at all, and the last `OPEN` px of the way there let it out over the line. */
const OPEN = 8;
function hexCrop(down) {
  const r = HEX - 2 / Math.sqrt(3) + 12 * Math.min(1, Math.max(0, 1 - down / OPEN));
  const half = (r * Math.sqrt(3)) / 2;
  const cx = WIDE / 2;
  const at = TALL - DISC / 2;
  return `path('M0 0H${WIDE}V${at}H${cx + half}V${at + r / 2}L${cx} ${at + r}L${cx - half} ${at + r / 2}V${at}H0Z')`;
}

/** `draw(kind, turn)`: that load `turn` radians round, on the one canvas it gives back, `WIDE` by `TALL + LOW` at `ratio` (baked
 *  for the app by tools/uiassets.mjs). */
export function createLoadDrawer(ratio) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(ratio);
  renderer.setSize(WIDE, TALL + LOW, false);
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;
  const ink = forWebGL(() => unlitMaterial({ color: 0x000000, depthWrite: false, depthTest: false }));
  // Three's own, less the fog chunk the city's color grade rides on (game/colorgrade.js): graded, the bun came out nearly
  // white, and unlike the app's bake of the same picture.
  const paint = new THREE.MeshLambertMaterial({ vertexColors: true, fog: false });
  paint.onBeforeCompile = (shader) => { shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', ''); };
  const meshes = forWebGL(() => ({
    parcel: createParcel({ pickable: null }).group,
    food: new THREE.Mesh(burgerGeometry(36), paint),
    donut: new THREE.Mesh(donutGeometry(), paint),
  }));
  // The city's own three-quarter view, from the side the fixed light is on.
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 80);
  camera.position.set(-VIEW_DIR.x, VIEW_DIR.y, VIEW_DIR.z).multiplyScalar(30);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const rigs = {};
  for (const [kind, { yaw, lean, px, lift }] of Object.entries(POSE)) {
    const scene = new THREE.Scene();
    addPortraitLights(scene);
    const mesh = meshes[kind];
    mesh.rotation.set(-lean, yaw, 0, 'YXZ');
    mesh.traverse((m) => { if (m.isMesh) m.material = paint; });
    scene.add(mesh);
    scene.updateMatrixWorld(true);
    // Framed by what it covers on the screen, whatever size and center its mesh was built at.
    const seen = new THREE.Box3();
    const v = new THREE.Vector3();
    mesh.traverse((m) => {
      const at = m.geometry?.attributes.position;
      for (let i = 0; i < (at?.count ?? 0); i++) seen.expandByPoint(v.fromBufferAttribute(at, i).applyMatrix4(m.matrixWorld).applyMatrix4(camera.matrixWorldInverse));
    });
    const unit = (seen.max.x - seen.min.x) / (px - LINE_PX * 2);
    const cx = (seen.min.x + seen.max.x) / 2;
    const cy = (seen.min.y + seen.max.y) / 2 - lift * unit;
    rigs[kind] = { scene, mesh, yaw, frame: { left: cx - (WIDE / 2) * unit, right: cx + (WIDE / 2) * unit, top: cy + (TALL - DISC / 2) * unit, bottom: cy - (DISC / 2 + LOW) * unit } };
  }
  return (kind, turn) => {
    const { scene, mesh, yaw, frame } = rigs[kind];
    Object.assign(camera, frame);
    mesh.rotation.y = yaw + turn;
    renderer.clear();
    scene.overrideMaterial = ink;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      camera.setViewOffset(WIDE, TALL + LOW, Math.cos(a) * LINE_PX, Math.sin(a) * LINE_PX, WIDE, TALL + LOW);
      renderer.render(scene, camera);
    }
    scene.overrideMaterial = null;
    camera.clearViewOffset();
    renderer.clearDepth();
    renderer.render(scene, camera);
    return renderer.domElement;
  };
}

export function createLoadDiscs(el, { flight: FLIGHT }) {
  el.classList.add('is-discs');
  const draw = createLoadDrawer(Math.min(window.devicePixelRatio, Math.max(2, getPixelRatioCap())));
  // Once with the page, so the first pickup compiles nothing.
  const { width, height } = draw('food', 0);
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  /** In the row, left to right. `left` is when it started out, or null. */
  let loads = [];
  /** When the row's turn opened, and when it was last drawn. */
  let opened = 0;
  let drawn = 0;

  function add(kind) {
    const disc = document.createElement('div');
    disc.className = 'load-disc';
    disc.innerHTML = FRAME;
    disc.firstChild.style.fill = `#${PARCEL_COLOR.getHexString()}`;
    const crop = document.createElement('div');
    Object.assign(crop.style, { width: `${WIDE}px`, height: `${TALL}px`, left: `${-SIDE}px` });
    const picture = document.createElement('canvas');
    picture.width = width;
    picture.height = height;
    picture.style.height = `${TALL + LOW}px`;
    crop.append(picture);
    disc.append(crop);
    if (!loads.length) opened = performance.now();
    const load = { disc, crop, picture, kind, since: performance.now(), left: null, flight: null, home: false };
    loads.push(load);
    el.append(disc);
    space();
    pose(load, load.since);
    turnAll(load.since);
    return load;
  }
  function drop(load) {
    load.flight?.cancel();
    load.disc.remove();
    loads = loads.filter((l) => l !== load);
  }
  /** A row too long for the phone closes up, and overlaps if it must, each over the one before. */
  let gap = GAP;
  function space() {
    const n = loads.length;
    const brake = document.getElementById('brake');
    const free = (brake?.offsetWidth ? brake.offsetLeft : window.innerWidth) - 12 - el.offsetLeft - el.parentElement.offsetLeft;
    gap = n > 1 ? Math.min(GAP, (free - n * BOX) / (n - 1)) : GAP;
    loads.forEach((l, k) => { l.disc.style.marginLeft = k ? `${gap}px` : ''; });
  }

  /** `count` of `kind` aboard: more come up at the end of the row, and the last ones get out. */
  function want(kind, count) {
    const now = performance.now();
    let have = 0;
    for (const l of loads) if (l.left === null && l.kind === kind) have += 1;
    for (let i = loads.length - 1; i >= 0; i--) {
      const l = loads[i];
      if (l.left !== null) continue;
      if (l.kind !== kind || have > count) {
        if (l.kind === kind) have -= 1;
        l.left = now;
      }
    }
    let last = null;
    for (; have < count; have++) last = add(kind);
    el.classList.toggle('is-on', count > 0);
    el.setAttribute('aria-hidden', String(!count));
    if (count) el.setAttribute('aria-label', `${count > 1 ? `${count} ` : ''}${kind === 'parcel' ? 'package' : 'food order'}${count > 1 ? 's' : ''} aboard`);
    return last;
  }

  /** Everything aboard, as far round as the rest. */
  function turnAll(now) {
    drawn = now;
    const turn = still.matches ? 0 : ((now - opened) / SPIN_MS) * Math.PI * 2;
    for (const kind of new Set(loads.map((l) => l.kind))) {
      const picture = draw(kind, turn);
      for (const l of loads) {
        if (l.kind !== kind) continue;
        const paper = l.picture.getContext('2d');
        paper.clearRect(0, 0, width, height);
        paper.drawImage(picture, 0, 0);
      }
    }
  }
  /** Where the hop has got to: in as a rider gets in, home, and out as one gets out. */
  function pose(l, now) {
    const t = (now - l.since) / 1000;
    const calm = still.matches || l.flight;
    if (l.left === null) {
      l.home = calm || t >= ENTER;
      const down = l.home ? 0 : (1 - over(t / ENTER)) * (DISC + RISE);
      l.picture.style.transform = l.home ? '' : `translateY(${down}px)`;
      l.crop.style.clipPath = hexCrop(down);
      return;
    }
    const out = (now - l.left) / 1000;
    const lift = exitLift(out) * (DISC + RISE);
    const size = exitDisc(out);
    l.picture.style.transform = `translateY(${-lift}px)`;
    l.crop.style.clipPath = hexCrop(-lift);
    l.disc.style.transform = `scale(${size})`;
    // The room it had goes with it, for whatever comes up behind.
    l.disc.style.marginRight = `${-(BOX + gap) * Math.max(0, 1 - size)}px`;
  }

  return {
    /** `count` loads aboard, with no flight: a delivery takes them down one at a time. */
    setCarrying(on, kind = 'parcel', count = 1) {
      const aboard = loads.find((l) => l.left === null)?.kind;
      want(on ? kind : aboard ?? kind, on ? count : 0);
    },
    /** One load, sliding in from where the city's copy faded: `x, y` in the viewport. */
    flyIn({ x, y, kind = 'parcel' }) {
      const away = el.parentElement.getBoundingClientRect().top - el.parentElement.offsetTop > BOX;
      const load = want(kind, 1);
      const home = load?.disc.getBoundingClientRect();
      if (!home?.width || away || still.matches || !Number.isFinite(x) || !Number.isFinite(y)) return;
      load.disc.classList.add('is-flying');
      load.flight = FLIGHT(load.disc, x - home.left - home.width / 2, y - home.top - home.height / 2);
      load.flight.onfinish = () => { load.flight?.cancel(); };
      pose(load, load.since);
    },
    /** Wall time, as the rider's: it goes on through a pause. */
    render() {
      const now = performance.now();
      for (const l of [...loads]) {
        if (l.left === null) {
          if (!l.home) pose(l, now);
        } else if (still.matches || (now - l.left) / 1000 >= EXIT) {
          drop(l);
          space();
        } else pose(l, now);
      }
      if (loads.length && !still.matches && now - drawn >= FRAME_MS) turnAll(now);
    },
  };
}
