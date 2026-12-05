import * as THREE from 'three';
import { MeshBasicNodeMaterial, NodeMaterial, QuadMesh } from 'three/webgpu';
import { Fn, float, select, texture, uniform, uv, vec3, vec4 } from 'three/tsl';

/**
 * The overdraw view: how many fragments the GPU shades for each pixel of the main pass, as a heat
 * map. The ⚙️ panel's **Draw calls** section, `?overdraw`, and `__taxi.overdraw` for the tools.
 *
 * **Why it exists.** On the phone the game is fill-bound (docs/testing.md, "Profiling on the
 * phone"): frame rate follows the number of pixels shaded, not the number of triangles. The cost
 * of a frame is roughly pixels × fragments per pixel × the shader's price per fragment, and this
 * measures the middle term, which no other tool here can see.
 *
 * **What it counts, and why there are three modes.** How many fragments a GPU actually shades
 * depends on the GPU:
 *
 *   - `tiled` (the default): Apple's GPUs, and so every iPhone and Mac. They sort a tile's opaque
 *     triangles before shading any of them (hidden-surface removal), so an opaque surface costs one
 *     fragment where it is the nearest thing and nothing where it is covered, *whatever the draw
 *     order*. A surface that is blended (`transparent`) or alpha-cut (`alphaTest`, a `discard`) cannot
 *     be sorted out that way: its shader runs over its **whole quad** wherever it is in front of the
 *     nearest opaque surface, the cut-away corners included. So: an opaque depth prepass, then one
 *     fragment for the nearest opaque surface and one more for every cut or blended layer in front
 *     of it. Cut layers behind other cut layers all count, which is a slight overestimate (the
 *     hardware can reject some of them once an earlier card has written depth).
 *   - `order`: an immediate-mode GPU (most Android, desktop NVIDIA/AMD) with early depth test, in the
 *     order three actually draws. An opaque surface drawn before the one that covers it is shaded
 *     and then painted over, so opaque overdraw shows up here and not in `tiled`.
 *   - `all`: no depth test at all. Every fragment every triangle rasterises — the worst case, and
 *     the shape of the scene's layering.
 *
 * **How.** A render of the scene into a half-float target of its own, with every draw swapped at
 * the backend (the same hook as the draw-call tint) for a material that adds 1 to red (an opaque
 * surface) or green (a cut or blended one) with additive blending, then one full-screen quad that
 * turns the count into colour. The swapped material keeps the original's `positionNode`, so the tree
 * sway and the city's entrance wave still move what they move; its `side` and `depthTest` are the
 * original's. Masks (`colorWrite: false`, the ghost outlines' stencil) are left out. The real
 * frame is not drawn at all while the view is on: it is a diagnostic picture, not an overlay.
 *
 * **What it does not count.** The full-screen passes after the main one — occlusion, the bloom
 * chain, the grade, the CRT — each cost about one fragment a pixel on top, on every pixel. Neither
 * does it see the HUD, which is the iOS compositor's (`backboardd`), nor the shadow map, nor the
 * wet road's mirror. And it counts fragments, not their price: a fragment of the asphalt's
 * procedural shader costs far more than one of a flat-coloured particle.
 *
 * WebGPU only (the game's default renderer). Under `?renderer=classic` it says so and does nothing.
 */

export const OVERDRAW_MODES = ['tiled', 'order', 'all'];

// Display colours, by fragments per pixel: 0 (sky), 1, 2, ... 7, 8 and more. Display values, written
// straight to the canvas. Blue for the one fragment every covered pixel has to cost, then green,
// yellow and red for the extra.
const RAMP = ['#101014', '#1c3f8f', '#1f8f6a', '#7bc043', '#f2d23c', '#f28c28', '#e8322b', '#c51b8a', '#ffffff'];
export const OVERDRAW_RAMP = RAMP;

/** Cut or blended: what a tiled GPU cannot take out of the shading by sorting. */
const breaksSorting = (m) => m.transparent === true || m.alphaTest > 0 || m.alphaToCoverage === true;

function ownMaterial(object, group) {
  const m = object.material;
  if (!Array.isArray(m)) return m;
  return m[group?.materialIndex ?? 0] ?? m[0];
}

/** The object's name path, for the breakdown: the first named ancestors, outermost first. */
function namePath(object, scene) {
  const path = [];
  for (let o = object; o && o !== scene && path.length < 3; o = o.parent) if (o.name) path.unshift(o.name);
  if (path.length) return path.join('/');
  // Unnamed all the way up: say what it is made of, which is usually enough to grep for.
  const m = ownMaterial(object, null);
  const g = object.geometry;
  return `(unnamed ${object.type}: ${m?.type ?? '?'}${m?.name ? ` "${m.name}"` : ''}, ${g?.type ?? '?'}`
    + `${g?.parameters?.width ? ` ${g.parameters.width.toFixed(1)}×${(g.parameters.height ?? 0).toFixed(1)}` : ''}`
    + `${m?.opacity < 1 ? `, opacity ${m.opacity.toFixed(2)}` : ''})`;
}

export function createOverdrawView({ renderer, scene }) {
  const gpu = Boolean(renderer.backend);
  let mode = 'off';
  // What the display shows: every fragment, or only the cut and blended ones.
  let show = 'total';

  const target = new THREE.RenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: true,
    generateMipmaps: false,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
  });
  target.texture.name = 'overdraw';
  // The breakdown and the readout work at half resolution: fragments per pixel is a ratio, so it
  // barely moves with resolution, and a full-size readback of a half-float 2x frame is 25-30 MB.
  const small = target.clone();
  small.texture.name = 'overdraw-small';

  // --- the swapped materials -------------------------------------------------------------------
  // One per (source material, pass, mode), made on first use. Keyed on the source so its
  // `positionNode` comes along.
  const swaps = new WeakMap();
  function swapFor(source, pass) {
    let byKey = swaps.get(source);
    if (!byKey) swaps.set(source, byKey = new Map());
    const cut = breaksSorting(source);
    const key = `${pass}|${mode}`;
    let m = byKey.get(key);
    if (m) return m;
    m = new MeshBasicNodeMaterial();
    m.name = `overdraw ${key}`;
    if (source.positionNode) m.positionNode = source.positionNode;
    m.side = source.side;
    m.fog = false;
    m.toneMapped = false;
    m.userData.display = true;
    if (pass === 'prepass') {
      // Depth only, for the opaque surfaces: what the tiled GPU's sort leaves standing.
      m.colorWrite = false;
      m.depthWrite = true;
      m.depthTest = source.depthTest;
    } else {
      m.fragmentNode = vec4(cut ? 0 : 1, cut ? 1 : 0, 0, 1);
      m.transparent = true;
      m.blending = THREE.AdditiveBlending;
      m.depthTest = mode !== 'all' && source.depthTest;
      // Only `order` lets an opaque surface hide what is drawn after it; `tiled` already has the
      // nearest opaque depth from the prepass, and a cut card's whole quad must not occlude.
      m.depthWrite = mode === 'order' && !cut && source.depthWrite;
    }
    byKey.set(key, m);
    return m;
  }

  // --- the hook ---------------------------------------------------------------------------------
  // `pass` is null outside this module's own renders, which leaves every other draw alone.
  let pass = null;
  // During a breakdown render, the one object whose cut/blended fragments are being counted.
  let only = null;
  // The cut and blended objects the last full render drew, for the breakdown.
  let layered = new Set();
  let installed = false;
  function install() {
    if (installed || !gpu) return;
    installed = true;
    const prior = renderer.getRenderObjectFunction?.() ?? null;
    const base = prior ?? renderer.renderObject.bind(renderer);
    renderer.setRenderObjectFunction((object, sc, camera, geometry, material, group, ...rest) => {
      const current = renderer.getRenderTarget();
      if (!pass || (current !== target && current !== small) || sc !== scene) {
        return base(object, sc, camera, geometry, material, group, ...rest);
      }
      if (!object.isMesh || object.isQuadMesh) return undefined;
      // Classified by the object's own material: a tint layered over this hook would hand in its own.
      const own = ownMaterial(object, group) ?? material;
      if (!own || own.colorWrite === false) return undefined;
      const cut = breaksSorting(own);
      if (pass === 'prepass') {
        if (cut) return undefined;
      } else {
        if (cut) layered.add(object);
        if (only && (object !== only)) {
          // A breakdown counts one cut object over the opaque prepass; nothing else adds.
          return undefined;
        }
      }
      const swap = swapFor(own, pass);
      const parked = object.instanceColor;
      if (parked) object.instanceColor = null;
      try {
        return base(object, sc, camera, geometry, swap, group, ...rest);
      } finally {
        if (parked) object.instanceColor = parked;
      }
    });
  }

  // --- the display ------------------------------------------------------------------------------
  const countTex = texture(target.texture);
  // (1, 1): every fragment; (0, 1): the cut and blended ones only.
  const weights = uniform(new THREE.Vector2(1, 1));
  const display = new NodeMaterial();
  display.depthTest = false;
  display.depthWrite = false;
  display.fog = false;
  display.userData.display = true;
  const rampColours = RAMP.map((hex) => {
    // Display values: the hex as written, not converted to linear.
    const c = new THREE.Color(hex).getRGB({ r: 0, g: 0, b: 0 }, THREE.SRGBColorSpace);
    return vec3(c.r, c.g, c.b);
  });
  display.fragmentNode = Fn(() => {
    const t = countTex.sample(uv());
    const n = t.r.mul(weights.x).add(t.g.mul(weights.y)).toVar();
    let c = rampColours[RAMP.length - 1];
    for (let k = RAMP.length - 2; k >= 0; k--) c = select(n.lessThan(float(k + 0.5)), rampColours[k], c);
    return vec4(c, 1);
  })();
  const quad = new QuadMesh(display);

  // --- one render -------------------------------------------------------------------------------
  const size = new THREE.Vector2();
  const clear = new THREE.Color();
  function draw(cam, into) {
    const prevTarget = renderer.getRenderTarget();
    const prevAuto = renderer.autoClear;
    const prevAlpha = renderer.getClearAlpha();
    renderer.getClearColor(clear);
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(into);
    try {
      renderer.autoClear = true;
      if (mode === 'tiled') {
        pass = 'prepass';
        renderer.render(scene, cam);
        renderer.autoClear = false;
      }
      pass = 'count';
      renderer.render(scene, cam);
    } finally {
      pass = null;
      renderer.autoClear = prevAuto;
      renderer.setClearColor(clear, prevAlpha);
      renderer.setRenderTarget(prevTarget);
    }
  }

  // --- the legend -------------------------------------------------------------------------------
  // On the page, not in the ⚙️ panel, so `?overdraw` on its own still says what the colours mean.
  // Its numbers come from `stats` once a second, which is one more half-size render and a readback.
  let legend = null;
  let legendStats = null;
  let lastCam = null;
  let statTimer = 0;
  const MODE_NOTE = {
    tiled: 'tiled GPU (iPhone, Mac): opaque sorted, cut + blended layers all shade',
    order: 'immediate GPU in draw order (Android, desktop PC)',
    all: 'every rasterised fragment, no depth test',
  };
  function showLegend(on) {
    if (typeof document === 'undefined') return;
    if (on && !legend) {
      legend = document.createElement('div');
      legend.className = 'overdraw-legend';
      const title = document.createElement('b');
      const swatches = document.createElement('div');
      swatches.className = 'overdraw-swatches';
      RAMP.forEach((hex, n) => {
        const cell = document.createElement('span');
        cell.style.background = hex;
        cell.style.color = n >= 3 && n <= 5 ? '#111' : '#fff';
        cell.textContent = n === RAMP.length - 1 ? `${n}+` : String(n);
        swatches.append(cell);
      });
      legendStats = document.createElement('div');
      legendStats.className = 'overdraw-stats';
      legend.append(title, swatches, legendStats);
      document.body.append(legend);
    }
    if (!legend) return;
    legend.hidden = !on;
    legend.firstChild.textContent = `Overdraw · ${show === 'layers' ? 'cut + blended only · ' : ''}${MODE_NOTE[mode] ?? ''}`;
    clearTimeout(statTimer);
    if (on) statTimer = setTimeout(pollStats, 300);
  }
  async function pollStats() {
    if (mode === 'off' || !lastCam || !legend) return;
    try {
      const s = await stats(lastCam);
      if (s && legendStats) {
        legendStats.textContent = `${s.perPixel.toFixed(2)} fragments / screen pixel `
          + `(${s.opaque.toFixed(2)} opaque + ${s.layers.toFixed(2)} cut/blended) · `
          + `${s.perCovered.toFixed(2)} / covered pixel · ${(s.heavy * 100).toFixed(1)}% of pixels at 3+`;
      }
    } catch (err) {
      if (legendStats) legendStats.textContent = `stats failed: ${err.message}`;
    }
    if (mode !== 'off') statTimer = setTimeout(pollStats, 1000);
  }

  /** The frame, as the view: count into the target, then the heat map onto `destination`. */
  function render(cam, destination = null) {
    if (mode === 'off' || !gpu) return;
    lastCam = cam;
    install();
    renderer.getDrawingBufferSize(size);
    if (target.width !== size.x || target.height !== size.y) target.setSize(size.x, size.y);
    layered = new Set();
    draw(cam, target);
    renderer.setRenderTarget(destination);
    quad.render(renderer);
    renderer.setRenderTarget(null);
  }

  // --- reading it back ------------------------------------------------------------------------------
  const half = THREE.DataUtils.fromHalfFloat;
  /** Sum the small target's red and green over its pixels. Rows come back padded to 256 bytes. */
  async function readSmall() {
    const { width, height } = small;
    const data = await renderer.readRenderTargetPixelsAsync(small, 0, 0, width, height);
    const stride = Math.ceil((width * 8) / 256) * 256 / 2;
    let opaque = 0;
    let layers = 0;
    let covered = 0;
    let heavy = 0;
    const hist = new Array(RAMP.length).fill(0);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * stride + x * 4;
        const r = Math.round(half(data[i]));
        const g = Math.round(half(data[i + 1]));
        opaque += r;
        layers += g;
        const n = r + g;
        if (n > 0) covered++;
        if (n >= 3) heavy++;
        hist[Math.min(RAMP.length - 1, n)]++;
      }
    }
    const pixels = width * height;
    return { pixels, covered, opaque, layers, heavy, hist };
  }

  function sizeSmall() {
    renderer.getDrawingBufferSize(size);
    const w = Math.max(1, Math.round(size.x / 2));
    const h = Math.max(1, Math.round(size.y / 2));
    if (small.width !== w || small.height !== h) small.setSize(w, h);
  }

  /**
   * Fragments per pixel for the frame as `cam` sees it now, in the current mode (`tiled` if the view
   * is off). `perPixel` is over the whole screen, sky included; `perCovered` over the pixels
   * something drew on. `opaque`/`layers` split it into opaque surfaces and cut or blended ones.
   */
  async function stats(cam) {
    if (!gpu) return null;
    install();
    const was = mode;
    if (mode === 'off') mode = 'tiled';
    try {
      sizeSmall();
      layered = new Set();
      draw(cam, small);
    } finally {
      mode = was;
    }
    const s = await readSmall();
    return {
      mode: was === 'off' ? 'tiled' : was,
      perPixel: (s.opaque + s.layers) / s.pixels,
      perCovered: s.covered ? (s.opaque + s.layers) / s.covered : 0,
      opaque: s.opaque / s.pixels,
      layers: s.layers / s.pixels,
      coverage: s.covered / s.pixels,
      heavy: s.heavy / s.pixels,
      histogram: s.hist.map((n) => n / s.pixels),
    };
  }

  /**
   * Which cut and blended objects the extra fragments belong to: each one counted alone over the
   * opaque prepass, grouped by name path, dearest first. `share` is that group's fragments over the
   * screen's pixels, so the rows add up to `stats().layers`. One render and one readback per object,
   * at half resolution — a second or two on a desktop.
   */
  async function breakdown(cam) {
    if (!gpu) return [];
    install();
    const was = mode;
    // Over the opaque depth, as the tiled GPU sees it: what each layer costs where it shows.
    mode = 'tiled';
    const rows = new Map();
    try {
      sizeSmall();
      layered = new Set();
      draw(cam, small);
      const objects = [...layered];
      for (const object of objects) {
        only = object;
        try { draw(cam, small); } finally { only = null; }
        const s = await readSmall();
        if (!s.layers) continue;
        const label = namePath(object, scene);
        const own = ownMaterial(object, null);
        let row = rows.get(label);
        if (!row) rows.set(label, row = { label, objects: 0, fragments: 0, kind: own?.transparent ? 'blended' : 'cut' });
        row.objects++;
        row.fragments += s.layers / s.pixels;
      }
    } finally {
      mode = was;
      only = null;
    }
    return [...rows.values()].sort((a, b) => b.fragments - a.fragments);
  }

  return {
    supported: gpu,
    on: () => mode !== 'off' && gpu,
    mode: () => mode,
    setMode(next) {
      mode = gpu && OVERDRAW_MODES.includes(next) ? next : 'off';
      if (mode !== 'off') install();
      showLegend(mode !== 'off');
    },
    show: () => show,
    /** 'total' (every fragment) or 'layers' (only the cut and blended ones). */
    setShow(next) {
      show = next === 'layers' ? 'layers' : 'total';
      weights.value.set(show === 'layers' ? 0 : 1, 1);
      if (mode !== 'off') showLegend(true);
    },
    render,
    stats,
    breakdown,
    dispose() {
      clearTimeout(statTimer);
      legend?.remove();
      target.dispose();
      small.dispose();
      display.dispose();
    },
  };
}
