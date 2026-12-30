import * as THREE from 'three';
import { bakeColors, propMaterial } from '../util/geo.js';
import { PALETTE } from '../palette.js';
import { markOccluder } from './ssao.js';
import { LOGO_GLYPHS } from './logoglyphs.js';
import { extrudeTriangles, glyphTriangles } from './splashlogo.js';
import { VIEW_UP } from './camera.js';
import {
  TRACK, WORDS, carOnWord, frameOf, planTitleWords, toScreen, wordPoint, wordWidth,
} from './titlespots.js';
import { ANIMS, REST, mixPose } from './titleanim.js';
import { setClosedLanes } from '../sim/traffic.js';
import { cityNetwork } from '../city/roadnet.js';

/**
 * The title's menu, built into the city (Tyler, 2026-12-28: "like a netflix intro style where the text
 * is blended into the city"): PLAY, SETTINGS, CREDITS and, for a player with a leaderboard, SCORES as extruded letters standing in its streets,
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
  scores: { face: PALETTE.titleWord, side: PALETTE.titleWordSide },
};
/** How much light the letters give off: a little always, so a word in a tower's shade still reads, and more when picked out. */
const GLOW = 0.2;
const GLOW_HOT = 0.55;
/** The beat after the black lifts before the first letter comes. */
const LEAD = 0.25;
/** Which of the letters' entrances (game/titleanim.js). */
const ANIM = ANIMS[typeof location === 'undefined' ? 'hop' : new URLSearchParams(location.search).get('titleanim')] ?? ANIMS.hop;
/** How long a letter takes to leave what it was doing for its exit. */
const TURN = 0.06;
/** The frame's drift, in world units: enough to feel held by a hand, and a word stays under a thumb. */
const DRIFT = 0.7;
const DRIFT_PERIOD = 46;
/** The smallest a word's button gets, in CSS px. */
const MIN_TAP = 44;

/** One letter, the middle of its foot at the origin, facing +Z. */
export function letterGeometry(glyph, cap, depth, { face, side }) {
  const faceColor = new THREE.Color(face);
  const sideColor = new THREE.Color(side);
  const tris = glyphTriangles(glyph).map((t) => t.map((p) => new THREE.Vector2((p.x - glyph.w / 2) * cap, p.y * cap)));
  const { geometry } = extrudeTriangles(tris, depth);
  const normal = geometry.attributes.normal;
  const smooth = normal.clone();
  const colors = new Float32Array(normal.count * 3);
  for (let i = 0; i < normal.count; i++) (normal.getZ(i) > 0.5 ? faceColor : sideColor).toArray(colors, i * 3);
  // `bakeColors` works out flat normals of its own; the bowls want the rounded ones back.
  const baked = bakeColors(geometry, colors);
  baked.setAttribute('normal', smooth);
  return baked;
}

/**
 * One word, its foot at the origin, reading along +X: a group with a mesh a letter, so each can move by
 * itself (game/titleanim.js), sharing one material. Named for the app, whose kit carries them
 * (tools/kit.mjs, Game/TitleWords.swift).
 */
export function createWordMesh(key, { cap, depth } = WORDS[key]) {
  const material = propMaterial({ smooth: true });
  material.emissive = new THREE.Color(COLORS[key].face);
  material.emissiveIntensity = GLOW;
  const word = new THREE.Group();
  word.name = `title-word-${key}`;
  word.userData.material = material;
  const { text } = WORDS[key];
  let pen = -wordWidth(text) / 2;
  [...text].forEach((ch, n) => {
    const glyph = LOGO_GLYPHS[ch];
    const mesh = new THREE.Mesh(letterGeometry(glyph, cap, depth, COLORS[key]), material);
    mesh.name = `title-letter-${key}-${n}`;
    mesh.position.x = (pen + glyph.w / 2) * cap;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.dynamicShadow = true;
    markOccluder(mesh);
    word.add(mesh);
    pen += glyph.w + TRACK;
  });
  return word;
}

/**
 * @param scene
 * @param opts.traffic  the running traffic (sim/traffic.js), whose cars are moved off the words' street
 * @param opts.clear    (x, y, z) => can the camera see this point?
 * @param opts.clearTrack  ...with no train on the L (game/titlespots.js)
 * @param opts.near     the garage door, or null
 * @param opts.blocked  [{ x, z, r }] things standing in the road
 * @param opts.bikes    the lines with a bike lane (city/markings.js)
 * @param opts.aspect   () => the frame's width over its height
 * @returns null if this city has no room for them.
 */
export function createTitleWords(scene, { traffic, clear, clearTrack, near, blocked, bikes, aspect }) {
  const plans = new Map();
  const planFor = (a) => {
    const shape = a >= 1 ? 'wide' : 'tall';
    if (!plans.has(shape)) plans.set(shape, planTitleWords({ clear, clearTrack, near: near ?? undefined, aspect: a, blocked, bikes }));
    return plans.get(shape);
  };
  let plan = planFor(aspect());
  if (!plan) return null;

  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const group = new THREE.Group();
  group.name = 'title-words';
  scene.add(group);

  const words = Object.keys(WORDS).map((key, n) => {
    const spot = plan.words.find((s) => s.key === key) ?? WORDS[key];
    const mesh = createWordMesh(key, spot);
    group.add(mesh);
    return {
      key, n, mesh, material: mesh.userData.material, spot: null, cap: spot.cap, press: 0, hot: 0, button: null, drawn: '',
      // 'gone', 'in', or 'out', and how long for. A letter remembers its last pose, to leave from.
      state: 'gone', t: 0, letters: mesh.children.map((m) => ({ mesh: m, pose: null, from: null })),
    };
  });

  /** Scores is the one word that can be missing: a city with no room for it, which keeps its flat button, or a player with no leaderboard. */
  const up = (w) => !!w.spot && !w.button?.hidden;
  function dress(w) {
    if (!w.button) return;
    w.button.classList.toggle('title-word', !!w.spot);
    if (!w.spot) for (const p of ['transform', 'width', 'height', 'clipPath']) w.button.style[p] = '';
  }

  function stand() {
    for (const w of words) {
      const spot = plan.words.find((s) => s.key === w.key) ?? null;
      if (w.spot === spot) continue;
      w.spot = spot;
      w.state = 'gone';
      w.drawn = '';
      dress(w);
      if (!spot) continue;
      if (w.cap !== spot.cap) {
        w.cap = spot.cap;
        const next = createWordMesh(spot.key, spot);
        w.letters.forEach((l, i) => {
          l.mesh.geometry.dispose();
          l.mesh.geometry = next.children[i].geometry;
          l.mesh.position.x = next.children[i].position.x;
        });
        next.userData.material.dispose();
      }
      w.mesh.position.set(spot.x, 0, spot.z);
      w.mesh.rotation.y = spot.axis === 'z' ? Math.PI / 2 : 0;
    }
  }
  stand();

  let holding = false;
  let shown = false;
  let lead = 0;
  let streetClear = false;

  /** Shut the crossing street under Play and the lane under Credits, and deal whatever is on it somewhere else. True once the ground is empty. */
  function clearStreet() {
    const shut = new Set(plan.lanes);
    const net = cityNetwork();
    let left = 0;
    for (const car of traffic.cars) {
      if (car.isTaxi || car.crashed || car.staged) continue;
      const crossing = car.turn && (shut.has(car.turn.inLane) || shut.has(car.turn.outLane));
      const onIt = words.some((w) => up(w) && carOnWord(w.spot, car.x, car.z));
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
        dress(w);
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
      if (on && !shown) lead = LEAD;
      shown = on;
    },
    /** All the way up now: a still's shortcut. */
    settle() {
      streetClear = clearStreet() || streetClear;
      lead = 0;
      for (const w of words) { w.state = 'in'; w.t = 1e3; }
    },
    /** Where the camera stands at `t` seconds: `{ x, z, zoom }`, `zoom` the half-height actually drawn. */
    frame(t) {
      setPlan(planFor(aspect()));
      // Scores fits inside the frame of the others, so the camera stays put when it comes up.
      const f = frameOf(plan.words.filter((s) => s.key !== 'scores'), aspect());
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
      if (want && lead > 0) lead -= dt;
      let any = false;
      for (const w of words) {
        if (!w.spot) { w.mesh.visible = false; continue; }
        w.t += dt;
        if (want && up(w)) {
          if (w.state === 'gone' && lead <= 0) { w.state = 'in'; w.t = 0; }
        } else if (w.state === 'in') {
          w.state = 'out';
          w.t = 0;
          for (const l of w.letters) l.from = l.pose;
        }
        const { leave } = ANIM;
        if (w.state === 'out' && w.t > leave.length + leave.letter * w.letters.length) w.state = 'gone';
        const hot = w.hover || w.button?.matches(':focus-visible') || w.button?.classList.contains('pad-focus');
        const k = 1 - Math.exp(-dt * 18);
        w.press += ((w.pressed ? 1 : 0) - w.press) * k;
        w.hot += ((hot ? 1 : 0) - w.hot) * k;
        w.material.emissiveIntensity = GLOW + (GLOW_HOT - GLOW) * Math.max(w.hot, w.press);
        w.mesh.visible = w.state !== 'gone';
        any ||= w.mesh.visible;
        if (!w.mesh.visible) continue;
        w.mesh.position.y = -w.press * w.spot.cap * 0.16;
        w.letters.forEach((l, i) => {
          let pose;
          if (w.state === 'in') {
            const t = w.t - w.n * ANIM.word - i * ANIM.letter;
            pose = still || t > ANIM.length * 2 ? REST : t <= 0 ? null : ANIM.in(t);
          } else {
            const t = w.t - i * leave.letter;
            pose = still || t > leave.length || !l.from ? null : t <= 0 ? l.from : ANIM.out(t);
            if (pose && t > 0 && t < TURN) pose = mixPose(l.from, pose, t / TURN);
          }
          l.pose = pose;
          l.mesh.visible = !!pose;
          if (!l.mesh.visible) return;
          l.mesh.position.y = pose.y * w.spot.cap;
          l.mesh.scale.set(pose.w, pose.h, pose.w);
        });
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
        if (!w.button || !up(w)) continue;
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
