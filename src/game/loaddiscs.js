/**
 * What is in the back: the package, or the food, each in a disc of its own beside the rider's (game/ridechip.js).
 *
 * Tyler, 2026-12-30, over the bare 42px load that stood there: "we should render boxes and food like our rider avatars;
 * create consistency", and for the lunch rush "render 5 orders here". So a load wears what a rider does: the disc in the
 * color its drop-off wears, the black line, light that never changes, a head over the disc's top edge, and the same way
 * out (`exitLift`, `exitDisc`). It is the real mesh (geometry/cargo.js) on the slow turn it always had. One disc is one
 * thing to drop off, and the last in the row is the one that goes, so the rest stand still.
 *
 * All of them are drawn into one strip on one WebGL context, 30 times a second, and copied out: a context each would
 * be five. `?cargochip=classic` is the bare load.
 */
import * as THREE from 'three';
import { forWebGL } from '../util/gpu.js';
import { unlitMaterial } from '../util/geo.js';
import { getMsaa, getPixelRatioCap } from '../util/shot.js';
import { createCargo, CARGO_CENTRE_Y, CARGO_SCALE } from '../geometry/cargo.js';
import { VIEW_DIR } from './camera.js';
import { PARCEL_COLOR } from './urgency.js';
import { over } from '../geometry/blockmoves.js';
import {
  DISC, RISE, SIDE, TALL, LINE_PX, ENTER, EXIT, exitDisc, exitLift, discCrop, addPortraitLights,
} from './ridechip.js';

/** One load's canvas, CSS px: the disc and the room either side of it, as a rider's. */
const WIDE = DISC + SIDE * 2;
/** CSS px to a unit of the load: a package's lid, a drink's straw and a donut's rim all go over the disc's top edge. */
const PX = 22.5 / CARGO_SCALE;
const SIZE = { parcel: 1.15, food: 1.42, donut: 1.45 };
/** How far the load's middle stands over the disc's, so its top breaks the line as a head does. */
const LIFT_PX = { parcel: 4, food: 7, donut: 7 };
const SPIN_MS = 20000;
/** Each a bit round from the last, so a row of them is not one picture five times. */
const STEP = 0.7;
const BOB_MS = 4600;
const BOB_PX = 0.8;
const FRAME_MS = 1000 / 31;
/** The room between two discs, and between the last and the brake. Narrower than the row and they overlap instead. */
const GAP = 8;
const BOX = DISC + 4;

export function createLoadDiscs(el, { flight: FLIGHT }) {
  el.classList.add('is-discs');
  const strip = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas: strip, antialias: getMsaa(), alpha: true });
  const ratio = Math.min(window.devicePixelRatio, getPixelRatioCap());
  renderer.setPixelRatio(ratio);
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;
  const scene = new THREE.Scene();
  addPortraitLights(scene);
  const cargo = forWebGL(() => createCargo({ pickable: null }));
  scene.add(cargo.group);
  const ink = forWebGL(() => unlitMaterial({ color: 0x000000, depthWrite: false, depthTest: false }));
  // The city's own three-quarter view, from the side the fixed light is on.
  const camera = new THREE.OrthographicCamera(-WIDE / 2 / PX, WIDE / 2 / PX, (TALL - DISC / 2) / PX, -DISC / 2 / PX, 0.1, 60);
  camera.position.set(-VIEW_DIR.x, VIEW_DIR.y, VIEW_DIR.z).multiplyScalar(20);
  camera.lookAt(0, 0, 0);
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');

  /** In the row, left to right. `left` is when it started out, or null. */
  let loads = [];
  /** Put away for the next one: the canvases are kept, so a load coming aboard makes nothing. */
  const spare = [];
  let room = 0;
  let drawn = 0;

  function make() {
    const disc = document.createElement('div');
    disc.className = 'load-disc';
    disc.style.backgroundColor = `#${PARCEL_COLOR.getHexString()}`;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(WIDE * ratio);
    canvas.height = Math.round(TALL * ratio);
    Object.assign(canvas.style, { width: `${WIDE}px`, height: `${TALL}px`, left: `${-SIDE}px` });
    disc.append(canvas);
    return { disc, canvas, paper: canvas.getContext('2d') };
  }
  function grow(n) {
    if (n <= room) return;
    room = n;
    renderer.setSize(WIDE * room, TALL, false);
  }

  function add(kind, yaw = 0) {
    const load = Object.assign(spare.pop() ?? make(), { kind, yaw, since: performance.now(), left: null, flight: null });
    load.disc.style.transform = '';
    load.canvas.style.clipPath = discCrop(DISC, 0);
    load.disc.classList.remove('is-flying');
    loads.push(load);
    el.append(load.disc);
    grow(loads.length);
    space();
    drawn = 0;
    return load;
  }
  function drop(load) {
    load.flight?.cancel();
    load.disc.remove();
    load.disc.style.marginLeft = load.disc.style.marginRight = '';
    loads = loads.filter((l) => l !== load);
    spare.push(load);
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
  function want(kind, count, yaw) {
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
    for (; have < count; have++) last = add(kind, yaw);
    el.classList.toggle('is-on', count > 0);
    el.setAttribute('aria-hidden', String(!count));
    if (count) el.setAttribute('aria-label', `${count > 1 ? `${count} ` : ''}${kind === 'parcel' ? 'package' : 'food order'}${count > 1 ? 's' : ''} aboard`);
    return last;
  }

  const rise = new THREE.Vector3();
  /** One load in the strip's place `k`, turned to `yaw`, its middle `px` over the disc's. */
  function paint(k, kind, yaw, px) {
    renderer.setViewport(k * WIDE, 0, WIDE, TALL);
    renderer.setScissor(k * WIDE, 0, WIDE, TALL);
    renderer.setScissorTest(true);
    cargo.setKind(kind);
    const size = SIZE[kind] ?? 1;
    cargo.group.scale.setScalar(size);
    cargo.group.rotation.y = yaw;
    // Up the screen, not up the world, or the load comes nearer as it hops.
    cargo.group.position.set(0, -CARGO_CENTRE_Y * size, 0).addScaledVector(rise.setFromMatrixColumn(camera.matrixWorld, 1), px / PX);
    scene.overrideMaterial = ink;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      camera.setViewOffset(WIDE, TALL, Math.cos(a) * LINE_PX, Math.sin(a) * LINE_PX, WIDE, TALL);
      renderer.render(scene, camera);
    }
    scene.overrideMaterial = null;
    camera.clearViewOffset();
    renderer.clearDepth();
    renderer.render(scene, camera);
  }
  function wipe() {
    renderer.setScissorTest(false);
    renderer.clear();
  }
  function draw(now) {
    wipe();
    const calm = still.matches;
    loads.forEach((l, k) => {
      const t = now - l.since;
      const up = calm || l.flight ? 1 : over(t / 1000 / ENTER);
      const out = l.left === null || calm ? 0 : exitLift((now - l.left) / 1000);
      const bob = calm ? 0 : Math.sin((t / BOB_MS) * Math.PI * 2) * BOB_PX;
      paint(k, l.kind, l.yaw + k * STEP + (calm ? 0 : (t / SPIN_MS) * Math.PI * 2), LIFT_PX[l.kind] + bob + (up - 1 + out) * (DISC + RISE));
    });
    loads.forEach((l, k) => {
      const { width: w, height: h } = l.canvas;
      l.paper.clearRect(0, 0, w, h);
      l.paper.drawImage(strip, Math.round(k * WIDE * ratio), 0, w, h, 0, 0, w, h);
    });
  }

  // Once with the page, so the first pickup compiles nothing.
  grow(1);
  for (const kind of ['parcel', 'food', 'donut']) { want(kind, 1); draw(performance.now()); drop(loads[0]); }
  el.classList.remove('is-on');
  el.setAttribute('aria-hidden', 'true');

  return {
    /** `count` loads aboard, with no flight: a delivery takes them down one at a time. */
    setCarrying(on, kind = 'parcel', count = 1) {
      const aboard = loads.find((l) => l.left === null)?.kind;
      want(on ? kind : aboard ?? kind, on ? count : 0);
    },
    /** One load, sliding in from where the city's copy faded: `x, y` in the viewport, `yaw` the way it was facing. */
    flyIn({ x, y, yaw = 0, kind = 'parcel' }) {
      const away = el.parentElement.getBoundingClientRect().top - el.parentElement.offsetTop > BOX;
      // The view is the city's turned round, so the turn goes the other way.
      const load = want(kind, 1, -yaw);
      const home = load?.disc.getBoundingClientRect();
      if (!home?.width || away || still.matches || !Number.isFinite(x) || !Number.isFinite(y)) return;
      load.disc.classList.add('is-flying');
      load.flight = FLIGHT(load.disc, x - home.left - home.width / 2, y - home.top - home.height / 2);
      load.flight.onfinish = () => { load.flight?.cancel(); load.flight = null; };
    },
    /** One at rest, turned to `yaw`: the strip it is in, `WIDE` by `TALL`, for the app's sheets (tools/uiassets.mjs). */
    still(kind, yaw) {
      wipe();
      paint(0, kind, yaw, LIFT_PX[kind]);
      return { strip, ratio, wide: WIDE, tall: TALL };
    },
    /** Wall time, as the rider's: it goes on through a pause. */
    render() {
      if (!loads.length) return;
      const now = performance.now();
      for (const l of [...loads]) {
        if (l.left === null) continue;
        const out = (now - l.left) / 1000;
        if (out >= EXIT || still.matches) { drop(l); space(); continue; }
        const s = exitDisc(out);
        l.disc.style.transform = `scale(${s})`;
        l.canvas.style.clipPath = discCrop(DISC, Math.max(0, exitLift(out)) * (DISC + RISE));
        // The room it had goes with it, for whatever comes up behind.
        l.disc.style.marginRight = `${-(BOX + gap) * Math.max(0, 1 - s)}px`;
      }
      // Every frame for a hop, which is a handful of them.
      const quick = loads.some((l) => l.left !== null || now - l.since < 700);
      if (!loads.length || (!quick && now - drawn < FRAME_MS)) return;
      drawn = now;
      draw(now);
    },
  };
}
