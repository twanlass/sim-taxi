import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeColors, propMaterial } from '../util/geo.js';
import { PALETTE } from '../palette.js';
import { markOccluder } from './ssao.js';
import { LOGO_GLYPHS } from './logoglyphs.js';
import { extrudeTriangles, glyphTriangles } from './splashlogo.js';
import { VIEW_UP } from './camera.js';
import {
  TRACK, WORDS, carOnWord, frameOf, planTitleWords, toScreen, wordPoint, wordWidth,
} from './titlespots.js';
import { setClosedLanes } from '../sim/traffic.js';
import { cityNetwork } from '../city/roadnet.js';

/**
 * The title's menu, built into the city (Tyler, 2026-12-28: "like a netflix intro style where the text
 * is blended into the city"): PLAY, SETTINGS and CREDITS as extruded letters standing in its streets,
 * with the city's own sun, shadows, contact shade, fog and weather on them, buildings in front of them
 * and traffic going by either side. `?titlewords=classic` is the flat menu they replaced.
 *
 * **The words are the picture and the buttons are the buttons.** Each word has the menu's own
 * `<button>` laid over it with nothing drawn in it, cut to the word's slant (`clip-path`), so taps,
 * Tab, the game pad's ring and a screen reader all go through what was already there and none of it
 * had to be written again as a raycast.
 *
 * Where they stand is game/titlespots.js. They come up out of the road when the menu does and go back
 * into it when a page opens or the run starts, and they are only ever above ground while the street
 * under them is empty (`clearStreet`).
 */
export const TITLE_WORDS = typeof location === 'undefined'
  || new URLSearchParams(location.search).get('titlewords') !== 'classic';

const COLORS = {
  play: { face: PALETTE.titlePlay, side: PALETTE.titlePlaySide },
  settings: { face: PALETTE.titleWord, side: PALETTE.titleWordSide },
  credits: { face: PALETTE.titleWord, side: PALETTE.titleWordSide },
};
/** How much light the letters give off: a little always, so a word in a tower's shade still reads, and more when picked out. */
const GLOW = 0.2;
const GLOW_HOT = 0.55;
/** Seconds between one word coming up and the next, and the beat after the black lifts. */
const STAGGER = 0.13;
const LEAD = 0.25;
/** The rise is a spring, a shade under critical so it lands with one small bounce; the way down is quicker and has none. */
const RISE = { k: 150, c: 15 };
const SINK_SECONDS = 0.28;
/** The frame's drift, in world units: enough to feel held by a hand, and a word stays under a thumb. */
const DRIFT = 0.7;
const DRIFT_PERIOD = 46;
/** The smallest a word's button gets, in CSS px. */
const MIN_TAP = 44;

/** A word as one mesh, its foot at the origin, reading along +X and facing +Z. */
function wordGeometry(text, cap, depth, { face, side }) {
  const faceColor = new THREE.Color(face);
  const sideColor = new THREE.Color(side);
  const parts = [];
  let pen = -wordWidth(text) / 2;
  for (const ch of text) {
    const glyph = LOGO_GLYPHS[ch];
    const tris = glyphTriangles(glyph).map((t) => t.map((p) => new THREE.Vector2((pen + p.x) * cap, p.y * cap)));
    const { geometry } = extrudeTriangles(tris, depth);
    const normal = geometry.attributes.normal;
    const smooth = normal.clone();
    const colors = new Float32Array(normal.count * 3);
    for (let i = 0; i < normal.count; i++) (normal.getZ(i) > 0.5 ? faceColor : sideColor).toArray(colors, i * 3);
    // `bakeColors` works out flat normals of its own; the bowls want the rounded ones back.
    const baked = bakeColors(geometry, colors);
    baked.setAttribute('normal', smooth);
    parts.push(baked);
    pen += glyph.w + TRACK;
  }
  return mergeGeometries(parts);
}

/**
 * One word as a mesh, its foot at the origin. Named for the app, whose kit carries the three
 * (tools/kit.mjs, Game/TitleWords.swift).
 */
export function createWordMesh(key, { cap, depth } = WORDS[key]) {
  const material = propMaterial({ smooth: true });
  material.emissive = new THREE.Color(COLORS[key].face);
  material.emissiveIntensity = GLOW;
  const mesh = new THREE.Mesh(wordGeometry(WORDS[key].text, cap, depth, COLORS[key]), material);
  mesh.name = `title-word-${key}`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.dynamicShadow = true;
  markOccluder(mesh);
  return mesh;
}

/**
 * @param scene
 * @param opts.traffic  the running traffic (sim/traffic.js), whose cars are moved off the words' street
 * @param opts.clear    (x, y, z) => can the camera see this point?
 * @param opts.near     the garage door, or null
 * @param opts.blocked  [{ x, z, r }] things standing in the road
 * @param opts.bikes    the lines with a bike lane (city/markings.js)
 * @param opts.aspect   () => the frame's width over its height
 * @returns null if this city has no room for them.
 */
export function createTitleWords(scene, { traffic, clear, near, blocked, bikes, aspect }) {
  const plans = new Map();
  const planFor = (a) => {
    const shape = a >= 1 ? 'wide' : 'tall';
    if (!plans.has(shape)) plans.set(shape, planTitleWords({ clear, near: near ?? undefined, aspect: a, blocked, bikes }));
    return plans.get(shape);
  };
  let plan = planFor(aspect());
  if (!plan) return null;

  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const group = new THREE.Group();
  group.name = 'title-words';
  scene.add(group);

  const words = plan.words.map((spot, n) => {
    const mesh = createWordMesh(spot.key, spot);
    group.add(mesh);
    return { key: spot.key, n, mesh, material: mesh.material, spot: null, cap: spot.cap, up: 0, v: 0, wait: 0, press: 0, hot: 0, button: null, drawn: '' };
  });

  function stand() {
    for (const w of words) {
      const spot = plan.words[w.n];
      if (w.spot === spot) continue;
      if (w.cap !== spot.cap) {
        w.cap = spot.cap;
        w.mesh.geometry.dispose();
        w.mesh.geometry = wordGeometry(spot.text, spot.cap, spot.depth, COLORS[spot.key]);
      }
      w.spot = spot;
      w.mesh.position.set(spot.x, 0, spot.z);
      w.mesh.rotation.y = spot.axis === 'z' ? Math.PI / 2 : 0;
      w.up = 0;
      w.v = 0;
      w.drawn = '';
    }
  }
  stand();

  let holding = false;
  let shown = false;
  let streetClear = false;

  /** Shut the crossing street under Play and the lane under Credits, and deal whatever is on it somewhere else. True once the ground is empty. */
  function clearStreet() {
    const shut = new Set(plan.lanes);
    const net = cityNetwork();
    let left = 0;
    for (const car of traffic.cars) {
      if (car.isTaxi || car.crashed || car.staged) continue;
      const crossing = car.turn && (shut.has(car.turn.inLane) || shut.has(car.turn.outLane));
      const onIt = plan.words.some((s) => carOnWord(s, car.x, car.z));
      if (!shut.has(car.lane?.id) && !crossing && !onIt) continue;
      // A guest or a cop is its owner's to move, and drives off by itself.
      if (car.police || car.guest || !net.laneById.has(car.lane?.id) || !traffic.reviveCar(car)) left += 1;
    }
    return left === 0;
  }

  const setPlan = (next) => {
    if (!next || next === plan) return;
    plan = next;
    stand();
    if (holding) { setClosedLanes(plan.lanes, 'title'); streetClear = false; }
  };

  return {
    words,
    plan: () => plan,
    /** Which button answers for which word. */
    attach(buttons) {
      for (const w of words) {
        w.button = buttons[w.key];
        w.button.classList.add('title-word');
        const hold = () => { w.pressed = true; };
        const lift = () => { w.pressed = false; };
        w.button.addEventListener('pointerdown', hold);
        for (const type of ['pointerup', 'pointerleave', 'pointercancel']) w.button.addEventListener(type, lift);
        w.button.addEventListener('pointerenter', (e) => { w.hover = e.pointerType === 'mouse'; });
        w.button.addEventListener('pointerleave', () => { w.hover = false; });
      }
    },
    /** The title is up, or the run has it now. */
    hold(on) {
      if (on === holding) return;
      holding = on;
      streetClear = false;
      setClosedLanes(on ? plan.lanes : [], 'title');
    },
    /** Words up, or down for a page. */
    show(on) {
      if (on && !shown) words.forEach((w) => { w.wait = LEAD + w.n * STAGGER; });
      shown = on;
    },
    /** All the way up now: a still's shortcut. */
    settle() {
      streetClear = clearStreet() || streetClear;
      for (const w of words) { w.up = 1; w.v = 0; w.wait = 0; }
    },
    /** Where the camera stands at `t` seconds: `{ x, z, zoom }`, `zoom` the half-height actually drawn. */
    frame(t) {
      setPlan(planFor(aspect()));
      const f = frameOf(plan.words, aspect());
      if (still) return f;
      const a = (t / DRIFT_PERIOD) * Math.PI * 2;
      const s = Math.sin(a) * DRIFT;
      const u = Math.sin(a * 1.7) * DRIFT * 0.4;
      return { x: f.x + (s - u) * Math.SQRT1_2, z: f.z - (s + u) * Math.SQRT1_2, zoom: f.zoom };
    },
    /** The letters, one step. `lifted`: the black is off the page. */
    update(dt, lifted) {
      if (holding && !streetClear) streetClear = clearStreet();
      const want = holding && shown && lifted && streetClear;
      let any = false;
      for (const w of words) {
        if (want) {
          if (w.wait > 0) w.wait -= dt;
          else if (still) w.up = 1;
          else {
            // In small steps: a long frame would throw the spring.
            for (let left = Math.min(dt, 0.1); left > 1e-5; left -= 1 / 120) {
              const h = Math.min(left, 1 / 120);
              w.v += ((1 - w.up) * RISE.k - w.v * RISE.c) * h;
              w.up += w.v * h;
            }
          }
        } else {
          w.v = 0;
          w.up = still ? 0 : Math.max(0, w.up - dt / SINK_SECONDS);
        }
        const hot = w.hover || w.button?.matches(':focus-visible') || w.button?.classList.contains('pad-focus');
        const k = 1 - Math.exp(-dt * 18);
        w.press += ((w.pressed ? 1 : 0) - w.press) * k;
        w.hot += ((hot ? 1 : 0) - w.hot) * k;
        w.material.emissiveIntensity = GLOW + (GLOW_HOT - GLOW) * Math.max(w.hot, w.press);
        const { cap } = w.spot;
        // Up and down through the road, like something on a lift: the ground hides what is under it.
        w.mesh.position.y = -(1 - w.up) * (cap + 0.4) - w.press * cap * 0.16;
        w.mesh.visible = w.up > 0.002;
        any ||= w.mesh.visible;
      }
      group.visible = any;
    },
    /**
     * Lay the buttons over the words as this frame draws them.
     * @param target the ground at the middle of the frame; `zoom` its half-height; `width`, `height` in CSS px.
     */
    layout(target, zoom, width, height) {
      const px = height / (2 * zoom);
      const [tx, ty] = toScreen(target.x, 0, target.z);
      for (const w of words) {
        if (!w.button) continue;
        const s = w.spot;
        const at = (a, h) => {
          const [x, y] = toScreen(...wordPoint(s, a, h, 0));
          return [width / 2 + (x - tx) * px, height / 2 - (y - ty) * px];
        };
        const thick = s.depth * 0.5 * px;
        const padX = Math.max(8, thick);
        const padY = Math.max(6, (MIN_TAP - s.cap * VIEW_UP.y * px) / 2);
        const [lx, ly] = at(-s.length / 2, 0);
        const [rx, ry] = at(s.length / 2, 0);
        const tall = s.cap * VIEW_UP.y * px;
        const left = lx - padX;
        const top = Math.min(ly, ry) - tall - padY;
        const w2 = rx - lx + 2 * padX;
        const h2 = Math.abs(ry - ly) + tall + 2 * padY;
        w.button.style.transform = `translate(${left.toFixed(1)}px, ${top.toFixed(1)}px)`;
        const shape = [w2, h2, ly < ry ? 1 : 0].map((n) => n.toFixed(1)).join();
        if (shape === w.drawn) continue;
        w.drawn = shape;
        const band = tall + 2 * padY;
        const lift = h2 - band;
        const [lt, rt] = ly < ry ? [0, lift] : [lift, 0];
        w.button.style.width = `${w2.toFixed(1)}px`;
        w.button.style.height = `${h2.toFixed(1)}px`;
        w.button.style.clipPath = `polygon(0 ${lt.toFixed(1)}px, 100% ${rt.toFixed(1)}px, 100% ${(rt + band).toFixed(1)}px, 0 ${(lt + band).toFixed(1)}px)`;
      }
    },
  };
}
