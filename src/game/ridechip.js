/**
 * Who is aboard: a small live portrait right of the stick, beside the package or the food (game/cargochip.js), so
 * that everything the taxi is carrying is in one place.
 *
 * Tyler, 2026-12-29: "a little close-up headshot of the [rider] we currently have ... they can be kind of like moving
 * and animating like a little avatar". It is the rider's own figure (geometry/person.js, dressed in the look they
 * stood on the kerb in), cropped to the head and shoulders, over a disc in the color their drop-off wears. A group is
 * all of them in one wider frame. They look about, lean into corners, throw their arms up in the air and on Loco,
 * and flinch at a hit. At the drop-off they pop up and drop out of the frame, and the disc closes after them.
 *
 * The lights are its own and never change: this is a face to be read at 56px, and the city's at midnight left it black.
 *
 * `?riderchip=classic` (and the old figure, `?people=classic`) keeps the glyph they wore on the kerb, drawn flat from
 * geometry/riderglyph.js.
 */
import * as THREE from 'three';
import { glyphOutlines } from '../geometry/riderglyph.js';
import { createPerson } from '../geometry/person.js';
import { peopleGeometry, lookDims, BONES, CAST } from '../geometry/people.js';
import * as moves from '../geometry/blockmoves.js';
import { forWebGL } from '../util/gpu.js';
import { unlitMaterial } from '../util/geo.js';
import { getMsaa, getPixelRatioCap } from '../util/shot.js';

const LINE = 0.26;           // the black outline's width, in the glyph's own units
/** The glyph for a fare: their special mark, or a head per rider. */
export const chipGlyph = (fare) => (fare.special === 'thrill' || fare.special === 'celeb'
  ? fare.special : `group${Math.min(3, Math.max(1, fare.party || 1))}`);

/** A glyph as the inside of an SVG, and the box it fills. */
export function glyphSvg(kind) {
  const parts = glyphOutlines(kind);
  const all = parts.flat();
  const [x0, x1] = [Math.min(...all.map((p) => p.x)), Math.max(...all.map((p) => p.x))];
  const [y0, y1] = [Math.min(...all.map((p) => p.y)), Math.max(...all.map((p) => p.y))];
  const side = Math.max(x1 - x0, y1 - y0) + LINE;
  const paths = parts.map((points) => `<path d="M${points.map((p) => `${p.x.toFixed(3)} ${(-p.y).toFixed(3)}`).join('L')}Z"/>`);
  return {
    box: [(x0 + x1) / 2 - side / 2, -(y0 + y1) / 2 - side / 2, side, side].map((v) => v.toFixed(3)).join(' '),
    // Each part's line under its own fill, back to front, so a bust in front keeps its outline against those behind.
    body: `<g stroke="#000" stroke-width="${LINE}" stroke-linejoin="round" paint-order="stroke">${paths.join('')}</g>`,
  };
}

function createGlyphChip(el) {
  let shown = null;
  let hue = '';
  return {
    /** `fare` is who is aboard, or null; `color` a THREE.Color. */
    update(fare, color) {
      const kind = fare ? chipGlyph(fare) : null;
      if (kind !== shown) {
        shown = kind;
        el.classList.toggle('is-on', Boolean(kind));
        el.setAttribute('aria-hidden', String(!kind));
        if (kind) {
          const { box, body } = glyphSvg(kind);
          el.innerHTML = `<svg viewBox="${box}">${body}</svg>`;
          el.setAttribute('aria-label', fare.party > 1 ? `${fare.party} riders aboard` : 'Rider aboard');
        }
      }
      if (!kind) return;
      const next = `#${color.getHexString()}`;
      if (next !== hue) { hue = next; el.style.fill = next; }
    },
  };
}

// ---------------------------------------------------------------- the portrait

/** The frame inside the disc's black line, by how many are in it: CSS px. The crop runs `RISE` over the disc, so a
 *  head and a hat break its top edge, and `SPARE` over that is room for raised arms, toast and a hop. */
export const DISC = 52;
const WIDTHS = [52, 76, 94];
export const RISE = 12;
const SPARE = 38;
/** Room either side over the disc's middle, for a big head leaning out of a corner. Under it, the disc's own edge crops. */
export const SIDE = 9;
export const TALL = DISC + RISE + SPARE;
/** The black line round a figure, CSS px. */
export const LINE_PX = 1.6;
/** Where each of a group stands, back to front so the one in front is drawn last: across, up, in the crop's own half-heights. */
const SPOTS = [
  [[0, 0]],
  [[0.42, 0.02], [-0.46, -0.08]],
  [[0.7, 0.04], [-0.7, 0.04], [0, -0.12]],
];
/** Seconds to pop up into the frame. */
export const ENTER = 0.45;
/** Getting out (Tyler, 2026-12-30: "avatar pops up then down and out and circle frame radius shrinks to 0 center center"):
 *  up by HOP of the frame, gone below it, and the disc closing on its own middle from before they are out. Seconds. */
export const EXIT = 0.66;
const EXIT_UP = 0.17;
const EXIT_DOWN = 0.33;
const EXIT_CLOSE = 0.3;
const HOP = 0.26;
/** Far enough down for the TV's antennas. */
const OUT = 1.5;

const { clamp, lerp, ease, over } = moves;
const { sin } = Math;

const HEAD = BONES.indexOf('head');
const tops = new WeakMap();
/** How far a look's head, hair and hat reach over the neck and to the side of it, in figure units. */
function headSize(look) {
  let top = tops.get(look);
  if (top === undefined) {
    const { position, skinIndex } = peopleGeometry(look).attributes;
    top = { up: lookDims(look).headHeight, out: 0 };
    for (let i = 0; i < position.count; i++) {
      if (skinIndex.getX(i) !== HEAD) continue;
      top.up = Math.max(top.up, position.getY(i));
      top.out = Math.max(top.out, Math.abs(position.getX(i)));
    }
    tops.set(look, top);
  }
  return top;
}

/**
 * A rider in the back seat, as a pose (geometry/blockmoves.js). `t` is their own clock; `feel` is what the taxi is
 * doing to them, each 0 to 1 but `turn`, which is -1 to 1: `turn` thrown to the side, `loco`, `air`, `hit`.
 */
export function ridePose(t, { turn = 0, loco = 0, air = 0, hit = 0 } = {}) {
  // A look out of one window, then the other, then straight ahead, held rather than swept.
  const glance = [0, 0.6, 0.6, 0, -0.55, 0, 0, -0.6, 0.35][Math.floor(t / 1.3) % 9];
  const before = [0, 0.6, 0.6, 0, -0.55, 0, 0, -0.6, 0.35][(Math.floor(t / 1.3) + 8) % 9];
  const look = lerp(before, glance, ease((t % 1.3) * 5));
  const road = sin(t * 11) * (0.012 + 0.03 * loco);
  const seated = moves.pose({
    y: road, sq: road * 0.7, sd: 0.05 * sin(t * 1.1) - 0.2 * turn, ln: 0.03 - 0.12 * loco,
    hy: look * (1 - Math.max(loco, air)), hr: 0.07 * sin(t * 0.9) - 0.2 * turn, hp: -0.04 + 0.05 * sin(t * 2.3),
    open: 1 + 0.2 * Math.max(loco, air),
  });
  const thrill = Math.max(air, loco);
  const shake = sin(t * 19) * 0.07;
  const whee = moves.pose({
    ...seated, y: seated.y + 0.12 * air, sq: 0.08 * air + road, hp: -0.2,
    Rx: 0.04 + shake, Ry: 0.92, Rz: 0.1, Lx: 0.04 - shake, Ly: 0.92, Lz: 0.1,
  });
  const p = moves.mix(seated, whee, ease(thrill));
  p.ln += 0.4 * hit;
  p.hp += 0.35 * hit * sin(t * 30);
  p.hr += 0.16 * hit * sin(t * 37);
  // Hips go the other way, so the lean tips the head without carrying it out of the frame.
  p.hx += 0.75 * p.sd;
  p.mad = hit > 0.15 ? 1 : 0;
  return p;
}

/** How far a rider getting out is over their seat, in frames, `t` seconds in. */
export function exitLift(t) {
  if (t < EXIT_UP) return HOP * sin(Math.max(0, t / EXIT_UP) * Math.PI / 2);
  const k = Math.min(1, (t - EXIT_UP) / EXIT_DOWN);
  return HOP - (HOP + OUT) * k * k;
}
/** The disc's size as it closes: a small swell, then nothing. */
export function exitDisc(t) {
  const k = clamp((t - EXIT_CLOSE) / (EXIT - EXIT_CLOSE), 0, 1);
  return 1 - k * k * (2.7 * k - 1.7);
}

/** The crop, as a clip-path: open above the disc's middle, its own edge below. `lift` px higher while they hop, or their
 *  elbows clear the edge with them. `w` is the disc's width. */
export function discCrop(w, lift) {
  const r = DISC / 2;
  const at = TALL - r;
  return `path('M0 0H${w + SIDE * 2}V${at - lift}H${SIDE + w}V${at}A${r} ${r} 0 0 1 ${SIDE + w - r} ${TALL}H${SIDE + r}A${r} ${r} 0 0 1 ${SIDE} ${at}V${at - lift}H0Z')`;
}
/** The light everybody beside the stick is drawn in, whatever the hour (game/loaddiscs.js has it too). */
export function addPortraitLights(scene) {
  const key = new THREE.DirectionalLight(0xfff4e2, 2.6);
  key.position.set(-3, 4, 5);
  scene.add(key, new THREE.HemisphereLight(0xffffff, 0x8d86a8, 1.7));
}

function createPortrait(el) {
  const disc = document.createElement('div');
  disc.className = 'ride-disc';
  const canvas = document.createElement('canvas');
  disc.appendChild(canvas);
  el.classList.add('is-portrait');
  el.appendChild(disc);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: getMsaa(), alpha: true });
  const ratio = Math.min(window.devicePixelRatio, getPixelRatioCap());
  renderer.setPixelRatio(ratio);
  renderer.setClearColor(0x000000, 0);
  renderer.autoClear = false;
  const scene = new THREE.Scene();
  addPortraitLights(scene);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 60);
  const ink = forWebGL(() => unlitMaterial({ color: 0x000000, depthWrite: false, depthTest: false }));

  // Three figures, whoever is in the car: they are built with the page, so nobody getting in builds one mid-run.
  const seats = [0, 1, 2].map((i) => {
    const figure = forWebGL(() => createPerson({ pickable: null, look: CAST.suit }));
    const holder = new THREE.Group();
    holder.add(figure.group);
    scene.add(holder);
    const [mesh] = figure.meshes;
    return { figure, holder, mesh, paint: mesh.material, seed: i * 2.9 };
  });

  let shown = [];
  let size = [0, 0];
  let hue = '';
  let since = 0;
  let last = 0;
  let aboard = false;
  /** When they got out, while the outro runs. */
  let left = null;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  let yaw = null;
  const feel = { turn: 0, loco: 0, air: 0, hit: 0 };
  let hp = null;

  function frame(count) {
    const w = WIDTHS[count - 1];
    if (size[0] === w + SIDE * 2) return;
    const full = w + SIDE * 2;
    size = [full, TALL];
    renderer.setSize(full, TALL, false);
    canvas.style.width = `${full}px`;
    canvas.style.left = `${-SIDE}px`;
    crop(0);
    canvas.style.height = `${TALL}px`;
    disc.style.width = `${w}px`;
  }

  const crop = (lift) => { canvas.style.clipPath = discCrop(size[0] - SIDE * 2, lift); };

  /** Dress the seats, and fit the crop to the tallest hat aboard. */
  function dress(looks) {
    shown = looks;
    const count = Math.min(3, looks.length);
    frame(count);
    // From just under the shoulders to a hair over the hat.
    const low = count > 1 ? 0.5 : 0.42;
    const heads = looks.slice(0, count).map(headSize);
    const high = Math.max(...heads.map((h) => h.up)) + 0.16;
    // On their own, a wide head (the TV, the toaster) has to clear the disc's sides as well.
    const half = Math.max(0.74, (low + high) / 2, count > 1 ? 0 : heads[0].out * 1.45);
    const scale = seats[0].figure.group.children[0].scale.y;
    const wide = half * (size[0] / (DISC + RISE));
    Object.assign(camera, { left: -wide * scale, right: wide * scale, top: half * (1 + 2 * SPARE / (DISC + RISE)) * scale, bottom: -half * scale });
    // A touch above and to one side of the face, near enough head on to meet the eyes.
    camera.position.set(4, 3.2, 20);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    SPOTS[count - 1].forEach(([x, y], k) => {
      const seat = seats[k];
      // The leader is the one in front.
      const look = looks[count - 1 - k];
      seat.figure.setLook(look);
      const D = lookDims(look);
      const neck = D.hipY + D.torso;
      // The ones in front are nearer along the view, which moves nobody in the frame.
      seat.holder.position.set(x * half * scale, (half - high + y * half - neck) * scale, 0).addScaledVector(camera.position, k * 0.08);
      seat.drop = 2 * half * scale;
      seat.home = seat.holder.position.y;
    });
    seats.forEach((seat, k) => { seat.holder.visible = k < count; });
  }

  function draw() {
    renderer.clear();
    const [w, h] = size;
    for (const seat of seats) {
      if (!seat.holder.visible) continue;
      for (const other of seats) other.figure.group.visible = other === seat;
      seat.mesh.material = ink;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        camera.setViewOffset(w, h, Math.cos(a) * LINE_PX, Math.sin(a) * LINE_PX, w, h);
        renderer.render(scene, camera);
      }
      camera.clearViewOffset();
      seat.mesh.material = seat.paint;
      renderer.clearDepth();
      renderer.render(scene, camera);
    }
  }

  /** The outro is over, or cut short. */
  function gone() {
    left = null;
    shown = [];
    el.classList.remove('is-on');
    el.style.marginRight = '';
    disc.style.transform = '';
    crop(0);
  }

  // Once with the page, so the first pickup compiles nothing.
  dress([CAST.suit]);
  draw();
  shown = [];

  return {
    update(fare, color, looks, taxi) {
      const on = Boolean(fare);
      if (on !== aboard) {
        aboard = on;
        el.setAttribute('aria-hidden', String(!on));
        if (on) {
          // Somebody in while the last one is still getting out: straight to their own entrance.
          if (left !== null) gone();
          void el.offsetWidth;
          el.classList.add('is-on');
          since = performance.now();
          yaw = null;
          hp = null;
          Object.assign(feel, { turn: 0, loco: 0, air: 0, hit: 0 });
        } else left = performance.now();
      }
      const out = left === null ? 0 : (performance.now() - left) / 1000;
      if (left !== null && (out >= EXIT || still.matches)) gone();
      if (!on && left === null) return;
      if (left !== null) {
        const s = exitDisc(out);
        disc.style.transform = `scale(${s})`;
        crop(Math.max(0, exitLift(out)) * (DISC + RISE));
        // A load beside them closes up as the disc does, instead of jumping over when it has gone.
        if (getComputedStyle(el.parentElement).flexDirection === 'row') el.style.marginRight = `${-(el.offsetWidth + 8) * Math.max(0, 1 - s)}px`;
      } else if (looks.length !== shown.length || looks.some((l, i) => l !== shown[i])) {
        dress(looks);
        el.setAttribute('aria-label', fare.party > 1 ? `${fare.party} riders aboard` : 'Rider aboard');
      }
      const next = on ? `#${color.getHexString()}` : hue;
      if (next !== hue) { hue = next; disc.style.backgroundColor = next; }

      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (dt > 0) {
        let spun = yaw === null ? 0 : taxi.yaw - yaw;
        spun -= Math.round(spun / (Math.PI * 2)) * Math.PI * 2;
        yaw = taxi.yaw;
        // A corner at 12 units a second and a quarter turn in 0.6 s throws them all the way over.
        const side = clamp((spun / dt) * taxi.speed / 30, -1, 1);
        feel.turn += (side - feel.turn) * Math.min(1, dt * 7);
        feel.loco += ((taxi.loco ? 1 : 0) - feel.loco) * Math.min(1, dt * 6);
        feel.air += ((taxi.air > 0.15 ? 1 : 0) - feel.air) * Math.min(1, dt * 12);
        feel.hit = hp !== null && taxi.hp < hp ? 1 : Math.max(0, feel.hit - dt * 1.4);
        hp = taxi.hp;
      }
      const t = now / 1000;
      // Pulled back while their arms are up, or the crop loses the hands: further for a group, whose outer arms are wider.
      camera.zoom = 1 - (shown.length > 1 ? 0.36 : 0.27) * ease(Math.max(feel.loco, feel.air));
      camera.updateProjectionMatrix();
      for (const seat of seats) {
        if (!seat.holder.visible) continue;
        const k = seats.indexOf(seat);
        const up = over(((now - since) / 1000 - k * 0.09) / ENTER);
        seat.holder.position.y = seat.home - seat.drop * (1 - up - (left === null ? 0 : exitLift(out - k * 0.04)));
        seat.figure.strike(ridePose(t + seat.seed, feel));
      }
      draw();
    },
  };
}

/** `update(fare, color, looks, taxi)`, every frame: who is aboard or null, their THREE.Color, who they are, and
 *  `{ yaw, speed, loco, air, hp }`. */
export function createRideChip(el) {
  const params = new URLSearchParams(window.location.search);
  if (params.get('riderchip') === 'classic' || params.get('people') === 'classic') return createGlyphChip(el);
  return createPortrait(el);
}
