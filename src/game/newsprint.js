/**
 * What the front page (game/frontpage.js) and the shift strips (game/shiftstrips.js) are both made of:
 * the stage they are laid out on, torn paper, the rider, the pile of bills, and a photo printed in ink.
 *
 * Laid out in the px of the boards Tyler approved on the design canvas (2026-12-28), 844 x 390 on its side
 * and 390 x 760 upright, and scaled to the screen as one thing, so every measure here is the board's.
 * The look is src/newspaper.css.
 */
import { PALETTE } from '../palette.js';
import { drawBill } from './billart.js';

const SVG = 'http://www.w3.org/2000/svg';
export const STAGE_WIDE = Object.freeze({ w: 844, h: 390 });
export const STAGE_TALL = Object.freeze({ w: 390, h: 760 });
/** Biggest it is drawn: past this a desktop window is a poster. */
const MAX_SCALE = 2;

export function el(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
export function svgEl(tag, attrs, ...children) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
}

/** Which stage a screen gets, and how big: `{ w, h, tall, scale }`. */
export function stageFor(width, height) {
  const tall = height > width;
  const { w, h } = tall ? STAGE_TALL : STAGE_WIDE;
  return { w, h, tall, scale: Math.min(MAX_SCALE, width / w, height / h) };
}

/** The newspaper's colours on `node`, for the stylesheet: `--press-paper`, `--press-ink` and the rest. */
export function pressColours(node) {
  for (const name of ['Paper', 'Fold', 'Ink', 'Torn', 'Yellow', 'Green', 'Red', 'Rider']) {
    node.style.setProperty(`--press-${name.toLowerCase()}`, PALETTE[`press${name}`]);
  }
}

/** A `.press-stage` in `parent`, fitted to it as it stands. A phone turned mid-screen keeps its layout and refits. */
export function createStage(parent) {
  const node = el('div', 'press-stage');
  pressColours(node);
  const box = () => ({ width: parent.clientWidth || window.innerWidth, height: parent.clientHeight || window.innerHeight });
  const first = box();
  const { w, h, tall } = stageFor(first.width, first.height);
  node.classList.toggle('is-tall', tall);
  node.style.width = `${w}px`;
  node.style.height = `${h}px`;
  const fit = () => {
    const { width, height } = box();
    const scale = Math.min(MAX_SCALE, width / w, height / h);
    node.style.transform = `translate(-50%, -50%) scale(${scale})`;
    // Far enough right to be off any screen, in the stage's own px.
    node.style.setProperty('--fly', `${Math.round(width / scale / 2 + w / 2 + 60)}px`);
  };
  fit();
  window.addEventListener('resize', fit);
  parent.append(node);
  return { node, tall, w, h, close() { window.removeEventListener('resize', fit); node.remove(); } };
}

/** mulberry32: small, and the same few lines in the native app (UI/NewsprintViews.swift), so both tear alike. */
export function tearRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The outline of a torn strip `w` x `h`, grown by `d`: a wander along the long sides, rougher at the ends. */
export function tornPath(w, h, seed, d = 0) {
  const rng = tearRng(seed);
  const out = [];
  const edge = (x0, y0, x1, y1, step, rough) => {
    const n = Math.trunc(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) / step);
    let drift = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      drift = 0.75 * drift + (rng() * 2 - 1) * rough;
      const slip = rng() * 2 - 1;
      const x = x0 + (x1 - x0) * t + (y0 !== y1 ? drift : slip);
      const y = y0 + (y1 - y0) * t + (y0 !== y1 ? slip : drift);
      out.push(`${x.toFixed(1)} ${y.toFixed(1)}`);
    }
  };
  edge(-d, -d, w + d, -d, 9, 1.3);
  edge(w + d, -d, w + d, h + d, 5, 3);
  edge(w + d, h + d, -d, h + d, 9, 1.3);
  edge(-d, h + d, -d, -d, 5, 3);
  return `M${out.join('L')}Z`;
}

let sheets = 0;
/**
 * A torn sheet, its white fibres showing round the edge; `dots` prints a halftone into its right end, below
 * the masthead (`dotsFrom` px down).
 */
export function tornSheet(w, h, colour, seed, dots = false, dotsFrom = 33) {
  const face = tornPath(w, h, seed);
  const svg = svgEl('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true' },
    svgEl('path', { d: tornPath(w, h, seed + 50, 3), fill: PALETTE.pressTorn }),
    svgEl('path', { d: face, fill: colour }));
  if (!dots) return svg;
  const id = `press-${sheets++}`;
  svg.prepend(svgEl('defs', {},
    svgEl('pattern', { id: `${id}-dot`, width: 7, height: 7, patternUnits: 'userSpaceOnUse', patternTransform: 'rotate(35)' },
      svgEl('circle', { cx: 3.5, cy: 3.5, r: 2.1, fill: PALETTE.pressInk })),
    svgEl('linearGradient', { id: `${id}-fade` },
      svgEl('stop', { offset: 0.62, 'stop-color': '#000' }), svgEl('stop', { offset: 1, 'stop-color': '#888' })),
    svgEl('mask', { id: `${id}-mask` }, svgEl('rect', { y: dotsFrom, width: w, height: h - dotsFrom, fill: `url(#${id}-fade)` }))));
  svg.append(svgEl('g', { mask: `url(#${id}-mask)` }, svgEl('path', { d: face, fill: `url(#${id}-dot)` })));
  return svg;
}

/**
 * How a speech bubble's tail hangs off the sheet, in px from the middle of its base with the tip pointing
 * down: the board's own (Tyler, 2026-12-28), a splinter that leans a little to the left.
 */
export const TAIL = Object.freeze({ dx: -5, dy: 26 });
/**
 * A torn sheet with a tail, for speech (game/speech.js): `{ svg, aim(x, y, angle) }`, where `aim` roots the
 * tail at a point of the sheet's edge and turns it to `angle` (radians, 0 = right). `tail` scales it. One
 * shape under the fibres and one over the face, so sheet and tail read as one torn piece.
 */
export function tornBubble(w, h, colour, seed, { dots = false, tail = 1 } = {}) {
  const svg = tornSheet(w, h, colour, seed, dots, 0);
  const [fibres, face] = svg.querySelectorAll(':scope > path');
  const under = svgEl('path', { d: 'M-11 -2L-5 26L13 -2Z', fill: PALETTE.pressTorn });
  const over = svgEl('path', { d: 'M-7 -3L-4.2 18L9 -3Z', fill: colour });
  fibres.before(under);
  face.after(over);
  let was = '';
  return {
    svg,
    aim(x, y, angle) {
      const at = `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${((angle * 180) / Math.PI - 90).toFixed(0)}) scale(${tail})`;
      if (at === was) return;
      was = at;
      under.setAttribute('transform', at);
      over.setAttribute('transform', at);
    },
  };
}

/**
 * The event marker's torn edge (the "!" scrap), clockwise from the top left of its 26 x 31 sheet: the
 * board's "light tear" (Tyler's pick, 2026-12-29). Each side is `[corner, ...the points along it]`, and the
 * tail takes the place of the `cut` points of whichever side it hangs off. Native: `EventMark` in
 * UI/PaperSpeech.swift carries the same numbers.
 */
const MARK = Object.freeze({
  w: 26,
  h: 31,
  sides: [
    { pts: [[0.3, 0.6], [8.6, -0.5], [17.2, 0.5]], cut: [1, 2] },
    { pts: [[25.8, -0.3], [25.2, 7.4], [26.3, 15.2], [25.4, 23.2]], cut: [2, 2] },
    { pts: [[26, 30.6], [17.6, 31], [8.6, 30.4]], cut: [1, 2] },
    { pts: [[0.1, 31.1], [0.8, 23], [-0.4, 15.4], [0.6, 7.8]], cut: [2, 2] },
  ],
  // The tail, from its root with the tip pointing down: half the base either way (the second end a hair
  // into the sheet), and the tip, leaning a little left as `TAIL` does.
  base: [4.6, 4.4, 0.6],
  tip: [-2, 10],
  // How far the white fibres stand out from the face, turn and turn about round the outline.
  grow: [2.8, 2.5, 3, 2.6, 3.1],
});

/** The marker's outline with its tail rooted at (x, y) on the sheet's edge and turned to `angle`. */
export function markOutline(x, y, angle) {
  const side = y >= MARK.h ? 2 : y <= 0 ? 0 : x >= MARK.w ? 1 : 3;
  // The way round the outline along that side, and the way into the sheet.
  const [tx, ty] = [[1, 0], [0, 1], [-1, 0], [0, -1]][side];
  const [a, b, sink] = MARK.base;
  const c = Math.cos(angle - Math.PI / 2);
  const s = Math.sin(angle - Math.PI / 2);
  const tail = [
    [x - tx * a, y - ty * a],
    [x + MARK.tip[0] * c - MARK.tip[1] * s, y + MARK.tip[0] * s + MARK.tip[1] * c],
    [x + tx * b - ty * sink, y + ty * b + tx * sink],
  ];
  const out = [];
  MARK.sides.forEach(({ pts, cut }, i) => {
    if (i !== side) out.push(...pts);
    else out.push(...pts.slice(0, cut[0]), ...tail, ...pts.slice(cut[1] + 1));
  });
  return out;
}

/**
 * An outline pushed out by `ds` (one distance a point, in turn): each corner along the mean of its two
 * edges' normals, a sharp one held to 1.25 of its distance so the tail's tip does not shoot off.
 */
export function growOutline(p, ds) {
  const n = p.length;
  const nrm = (ux, uy) => { const l = Math.hypot(ux, uy); return [uy / l, -ux / l]; };
  return p.map(([x, y], i) => {
    const [ax, ay] = p[(i + n - 1) % n];
    const [bx, by] = p[(i + 1) % n];
    const n1 = nrm(x - ax, y - ay);
    const n2 = nrm(bx - x, by - y);
    const d = ds[i % ds.length];
    const m = Math.min(d / (1 + n1[0] * n2[0] + n1[1] * n2[1]), d * 1.25);
    return [x + (n1[0] + n2[0]) * m, y + (n1[1] + n2[1]) * m];
  });
}

/**
 * The event marker's scrap: `{ svg, aim(x, y, angle) }` as `tornBubble` gives. One outline, tail and all,
 * and the fibres are that outline grown, so the white rim follows the face all the way round. (It was a
 * `tornBubble`, whose fibres and face are torn from different seeds: fine round a card, but on a scrap
 * this small the two edges read as unrelated. Tyler: "It reads too random right now".)
 */
export function tornMark(colour) {
  const fibres = svgEl('path', { fill: PALETTE.pressTorn });
  const face = svgEl('path', { fill: colour });
  const svg = svgEl('svg', { width: MARK.w, height: MARK.h, viewBox: `0 0 ${MARK.w} ${MARK.h}`, 'aria-hidden': 'true' }, fibres, face);
  const d = (p) => `M${p.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
  let was = '';
  return {
    svg,
    aim(x, y, angle) {
      const key = `${x.toFixed(1)} ${y.toFixed(1)} ${((angle * 180) / Math.PI).toFixed(0)}`;
      if (key === was) return;
      was = key;
      const p = markOutline(x, y, angle);
      face.setAttribute('d', d(p));
      fibres.setAttribute('d', d(growOutline(p, MARK.grow)));
    },
  };
}

/** The rider's icon, as over their heads in the street: a green head and shoulders, `size` px. */
export function riderIcon(size) {
  const shoulders = [];
  for (let i = 0; i <= 16; i++) {
    const a = (Math.PI * i) / 16;
    shoulders.push(`${(0.75 * Math.cos(a)).toFixed(3)} ${(1.125 - 0.55 * Math.sin(a)).toFixed(3)}`);
  }
  return svgEl('svg', { class: 'press-rider', width: size, height: size, viewBox: '-0.943 -0.630 1.885 1.885', 'aria-hidden': 'true' },
    svgEl('g', {}, svgEl('circle', { r: 0.5 }), svgEl('path', { d: `M${shoulders.join('L')}Z` })));
}

/** How a note lies in a pile, from the bottom: a nudge across in px (of a 66 px note) and a turn in degrees. */
export const PILE = Object.freeze([[-0.3, 0.6], [2.1, -3.1], [1.8, -4.1], [0.2, 3.9], [-0.6, -0.5], [2, -4.4], [-1.5, -4.7], [0.5, -3], [0, -1.5]]);
/** Where each falls from, across. */
const FROM = [12, 16, 11, -14, -15, -8, 10, -14, 9];
let note = null;
/** The pile of bills, notes `w` px wide, seen from as low as the counter's. `falling` is each one's landing in ms, or null. */
export function billPile(w, falling = null) {
  note ??= drawBill(false);
  const k = w / 66;
  const node = el('div', 'press-pile');
  node.style.width = `${w}px`;
  node.style.height = `${(21.1 + 2.7 * (PILE.length - 1)) * k}px`;
  PILE.forEach(([x, r], i) => {
    const bill = el('canvas', falling ? 'strip-bill' : '');
    bill.width = note.width;
    bill.height = note.height;
    bill.getContext('2d').drawImage(note, 0, 0);
    bill.style.cssText = `width:${w}px;height:${21.1 * k}px;filter:${i === PILE.length - 1 ? 'none' : `brightness(${i % 2 ? 0.86 : 0.93})`};`
      + `--x:${x * k}px;--y:${-2.7 * k * i}px;--r:${r}deg;transform:translate(${x * k}px, ${-2.7 * k * i}px) rotate(${r}deg)`;
    if (falling) {
      bill.style.setProperty('--at', `${falling(i)}ms`);
      bill.style.setProperty('--from', `${FROM[i] * k}px`);
    }
    node.append(bill);
  });
  return node;
}

/** Shrinks a headline's type from what the stylesheet gave it until it fits `width` (on up to `lines` lines). */
export function fitHeadline(node, width, lines = 1) {
  let size = parseFloat(getComputedStyle(node).fontSize);
  const line = (parseFloat(getComputedStyle(node).lineHeight) || size) / size;
  const fits = () => node.scrollWidth <= width + 1 && (lines === 1 || node.offsetHeight <= lines * line * size + 2);
  while (size > 16 && !fits()) {
    size -= 1;
    node.style.fontSize = `${size}px`;
  }
}

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
/** A number as a newspaper sets it: in words up to twelve. */
export const inWords = (n) => WORDS[n] ?? `${n}`;
export const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

// --- The photo ------------------------------------------------------------------------------------

const VERT = 'attribute vec2 p; varying vec2 v; void main(){ v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }';
// Black ink on newsprint, and one second colour: whatever is taxi yellow (hue 40 to 58 degrees) keeps it.
const FRAG = /* glsl */ `precision mediump float;
varying vec2 v; uniform sampler2D t;
void main(){
  vec3 c = texture2D(t, v).rgb;
  float g = clamp((dot(c, vec3(0.3, 0.59, 0.11)) - 0.5) * 1.35 + 0.62, 0.0, 1.0);
  float lo = min(c.r, min(c.g, c.b));
  float span = max(c.r - lo, 0.001);
  float hue = 60.0 * (c.g - c.b) / span;
  float yellow = step(c.g, c.r) * step(c.b, c.g)
    * smoothstep(37.0, 42.0, hue) * (1.0 - smoothstep(57.0, 60.0, hue))
    * smoothstep(0.48, 0.60, span / max(c.r, 0.001)) * smoothstep(0.66, 0.76, c.r);
  vec3 print = mix(vec3(0.10, 0.095, 0.085), vec3(0.945, 0.92, 0.85), g);
  gl_FragColor = vec4(mix(print, vec3(0.98, 0.78, 0.17) * clamp(g * 1.15, 0.5, 1.0), yellow), 1.0);
}`;

/**
 * Prints a picture the way the paper would: `draw(ctx, source, sx, sy, sw, sh, w, h)` is `drawImage`, in
 * black ink with only yellow kept. On the GPU, because the reel is thirty pictures a second and reading
 * pixels back is not. One small WebGL context for the page, made for the first photo; without one the
 * photo is plain grey.
 */
export function createPrinter() {
  const canvas = document.createElement('canvas');
  const crop = document.createElement('canvas');
  const cropCtx = crop.getContext('2d');
  let gl = null;
  let tried = false;
  function start() {
    tried = true;
    gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true });
    if (!gl) return;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { console.error('[taxi] print', gl.getProgramInfoLog(program)); gl = null; return; }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  }
  return {
    draw(ctx, source, sx, sy, sw, sh, w, h) {
      if (!tried) start();
      if (crop.width !== w || crop.height !== h) { crop.width = w; crop.height = h; }
      // Through a 2D canvas first: it is the one thing that will take a frame from either renderer.
      if (!gl || gl.isContextLost()) {
        ctx.save();
        ctx.filter = 'grayscale(1) contrast(1.2)';
        ctx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
        ctx.restore();
        return;
      }
      cropCtx.drawImage(source, sx, sy, sw, sh, 0, 0, w, h);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      gl.viewport(0, 0, w, h);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, crop);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      ctx.drawImage(canvas, 0, 0);
    },
  };
}

/** Has the two press faces fetched before a headline is measured in them. Called once the game is up. */
export function loadPressFonts() {
  for (const face of ['70px "Anton"', '25px "Abril Fatface"']) document.fonts?.load?.(face)?.catch?.(() => {});
}
