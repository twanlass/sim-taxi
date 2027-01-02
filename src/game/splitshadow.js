import * as THREE from 'three';
import { ShadowBaseNode, ShadowNode } from 'three/webgpu';
import {
  Fn, add, float, lightShadowMatrix, min, mix, nodeObject, normalWorld, reference, renderGroup,
  shadowPositionWorld, texture, vec2, vec3,
} from 'three/tsl';
import { SHADOW_PROXY_LAYER, beginProxyPass, endProxyPass } from './shadowproxy.js';

/**
 * The sun's shadow as two maps: the standing city, drawn once, and everything that moves, drawn
 * every frame. WebGPU only; `?shadowsplit=classic` (and the WebGL renderer) keep the one 2048² map
 * that redrew the whole island every frame. See docs/rendering.md, "Two shadow maps".
 *
 * **Why it pays.** The sun does not move during a run (`daylight.setCycling(false)` in main.js), so
 * the buildings' shadows come out identical on every frame — and the single map redrew all of them
 * 60 times a second anyway, for the sake of the cars. Shadows were the most expensive thing on the
 * phone (shadows > AO ≈ MSAA > bloom, and the slowdown there is thermal), so a pass that does the
 * same work every frame for the same answer is the place to take it back.
 *
 * **Why it is sharper.** Drawn once, the static map can afford 4096² — 0.066 units a texel against
 * 0.132 — and both maps are read through a 4-tap filter on a hardware-bilinear comparison sampler
 * (`tapFilter`) instead of three's 16-tap PCFSoft. The edge is narrower, and the receivers do 8
 * comparisons a pixel where they did 16. Hard edges usually shimmer, but these cannot: the static
 * map's sun, camera and casters are all still, and the dynamic map is world-fixed, not
 * camera-fitted. How wide the edge is stays a look decision — `setSoftness`, the ⚙️ panel's
 * `Shadow softness`, in world units so the two maps' edges match.
 *
 * **The dynamic map is fitted to the camera** (`fitDynamic`; `?movershadow=classic` is island-wide).
 * This was once ruled out on the grounds that a portrait phone sees most of the island, which was
 * measured from the frustum's *height*; what the map has to cover is the light-space rectangle round
 * every receiver in view, and that is far smaller. Measured 2026-12-06 (seed 7, headless): a 390×844
 * portrait at play zoom needs a half-width of 56 units and the landscape Joystick view 48, against
 * the island's 149 — so a 1024² map fitted to the view lands at 0.109 and 0.094 units a texel, finer
 * than the island-wide 2048²'s 0.142, for a quarter of the fill, clear and store. The crawl that a
 * moving frustum causes is held off by snapping: the size steps on a ladder and the centre moves in
 * whole texels, so every caster rasterises onto the same grid from frame to frame. Zoomed far out
 * (the title backdrop, a whole-island still) the rectangle caps at the island and the movers' shadows
 * go coarser than before, 0.29 a texel — small things a long way off.
 *
 * **What is static.** Classified automatically, because a hand list across 30 builders would rot:
 * a plain `Mesh` that casts, whose world matrix is the identity. Every merged city builder bakes its
 * geometry in world space with an identity transform (the city entrance wave depends on exactly
 * that — CLAUDE.md), while everything that moves carries a transform of its own. Measured on a
 * phone-sized shot (seed-pinned, 2026-11-27): 70 meshes classify static, among them every building,
 * the river walls, the bridges and the landmarks. The one big structure the rule misses is the L
 * train's deck and columns (the truss casts nothing), which sit under a placed group; they opt in with
 * `userData.staticShadow` (game/ltrain.js). `userData.dynamicShadow` opts out. The rule is then
 * *checked* every frame rather than trusted: a static mesh whose matrix changes, or whose vertices
 * are rewritten (the garage door rolls up that way), is demoted to the dynamic map for good and the
 * static map redrawn; one that is hidden, shown, detached or stops
 * casting just redraws it (and is demoted after `MAX_TOGGLES`, so something that flickers cannot
 * keep redrawing the city). New meshes are classified every `SCAN_FRAMES` until the run starts
 * (`settle`), and drawn per frame after that. Anything that is not
 * classified static is drawn in the dynamic map, so the failure mode of a wrong guess is cost,
 * never a missing or frozen shadow.
 *
 * Static casters are put on `STATIC_SHADOW_LAYER`, which the static map's camera renders alone.
 * The dynamic map renders with the main camera's layers, and turns the static casters'
 * `castShadow` off for the length of its own pass (`renderShadow`), which three's shadow render
 * function checks per object.
 *
 * **One lookup for two maps** (`?shadowrecv=classic` is the old way). Both proxy lights stand where
 * the sun stands with the same orthographic frustum, so a receiver's coordinate in one map is its
 * coordinate in the other — only the texel size differs. The receivers therefore transform into
 * shadow space once, test the frustum once, and take one hardware-bilinear compare from each depth
 * texture: 2 texture reads a pixel. The old way ran two whole three `ShadowNode`s and `min`ed them —
 * two matrix transforms, two frustum tests, four compare taps each even at softness 0 (the taps all
 * land on the same spot, but the radius is a uniform, so the compiler cannot fold them) and each
 * node's extra read of the map's *colour* attachment, the coloured-shadow mask nothing here casts:
 * 10 reads a pixel. That code runs inside every lit surface, the uber shader included, where it costs
 * registers on top of the heaviest pattern as well as the reads themselves. A softness above 0 (⚙️,
 * dev only) still builds the four-tap filter, and switching between the two recompiles.
 * The two `PartShadowNode`s still own their render targets and draw their maps; they are just no
 * longer in the receivers' shader graph, so `SplitShadowNode.updateBefore` drives them.
 *
 * The colour attachment three gives every shadow map has to exist (three's render targets need one),
 * but nothing reads it now, so it is one byte a texel (`RedFormat`) instead of four: 4 MB a frame of
 * clear and store for the per-frame map instead of 16, and 16 MB of memory for the static one
 * instead of 64.
 */

export const STATIC_SHADOW_LAYER = 6;

const SCAN_FRAMES = 60;
// Frames after the first one drawn before the static set closes, unless `settle()` closes it first.
// The city is built before the first frame, so this only has to outlast the warm-up's slices.
const PROMOTE_FRAMES = 300;
const MAX_TOGGLES = 4;
// World units of filter spread. 0 is a single hardware-bilinear tap: a one-texel edge, the
// crispest the maps can draw (Tyler, 2026-12-04). It was 0.066, one static texel.
const DEFAULT_SOFTNESS = 0;
const IDENTITY_EPS = 1e-6;

/**
 * Measurement knobs for the phone loop, `?shadowexp=a,b` (not features — each one loses something):
 * `castoff` stops redrawing the per-frame map once it has drawn a few times (movers' shadows freeze),
 * `recvoff` keeps both passes but receivers ignore them (no shadows on screen, the passes still
 * paid), `onemap` reads only the standing city's map, `dynonly` only the movers'. Every-other-frame
 * drawing started here as `half` and is a feature now, `?shadowrate=` below; `half` is still
 * accepted and means `?shadowrate=half`.
 */
const EXP = new Set((typeof location === 'undefined' ? '' : new URLSearchParams(location.search).get('shadowexp') ?? '')
  .split(',').filter(Boolean));

/**
 * The movers' map every other frame on a touch screen (Tyler, 2026-12-06). On a skipped frame
 * three's `ShadowNode.updateBefore` reads `autoUpdate` (the getter below) as false and the map from
 * the frame before is sampled again, so the pass (every car, person, boat and the train, into a
 * 1024² target fitted to the view) is paid on half the frames. That works the same under WebGPU,
 * the phone's renderer: the getter is the only thing that node consults, and nothing here sets
 * `needsUpdate` on this map.
 *
 * What it costs: on a skipped frame each mover's shadow is where the mover was one frame ago. At the
 * phone's Regular cap of 30 fps that is 1/30 s of travel, at 1 unit ≈ 7.7 px at play zoom:
 *   cruise (`SPEED`, 8.5 u/s, the top of ambient traffic)  0.28 u ≈ 2.2 px
 *   boost top (22.1 u/s)                                 0.74 u ≈ 5.7 px
 *   overdrive top (34 u/s)                               1.13 u ≈ 8.7 px
 * and it is a judder rather than a steady lag: 0 behind, 1 frame behind, 0, at 15 Hz. At cruise it
 * is under a third of a unit on a 4-unit taxi and reads as nothing; at boost and overdrive it is a
 * fifth to a quarter of the drawn taxi, buzzing at 15 Hz under the one car the camera is on. So
 * `fast` (main.js: the taxi above 1.25 × cruise, 10.6 u/s, 2.7 px) draws every frame while it
 * holds: the saving goes away for the seconds the taxi is boosting and stays for the rest of a run.
 *
 * `?shadowrate=classic` draws every frame anywhere, `=half` turns it on with a mouse too
 * (headless and the probe: off, since there is no `matchMedia`). Same touch test as procmat lite
 * (city/procmat.js): `pointer: coarse`.
 */
const MOVER_ASK = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('shadowrate');
export const MOVER_HALF = MOVER_ASK === 'classic' ? false
  : MOVER_ASK === 'half' || EXP.has('half') ? true
    : Boolean(typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
const RECV_CLASSIC = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('shadowrecv') === 'classic';
// The movers' map fitted to what the camera sees (`fitDynamic`); `?movershadow=classic` is the
// island-wide one. Needs the one-lookup receivers, which can give each map its own coordinate.
const FIT = !RECV_CLASSIC && (typeof location === 'undefined'
  || new URLSearchParams(location.search).get('movershadow') !== 'classic');
// Receivers a mover's shadow can land on reach this high: rooftops, the L's deck. A caster's shadow
// lands at its own light-space xy (the light is orthographic), so covering every *receiver* in view
// covers every shadow in view, wherever its caster is.
const FIT_TOP = 30;
// World units of margin round the fitted rectangle: the edge filter's reach, and a frame of camera
// lead (the frustum is fitted to this frame's camera, the map is read by the same frame).
const FIT_MARGIN = 2;

/**
 * Four taps on a rotated grid, each a hardware 2×2 bilinear comparison (the depth texture is
 * sampled through a linear comparison sampler — `PartShadowNode.setupRenderTarget`). `shadow.radius`
 * is the spread in texels: 0 is a single bilinear tap, a one-texel edge; 1 spreads the taps
 * ±0.75 texel.
 */
const tapFilter = Fn(({ depthTexture, shadowCoord, shadow }) => {
  const mapSize = reference('mapSize', 'vec2', shadow).setGroup(renderGroup);
  const radius = reference('radius', 'float', shadow).setGroup(renderGroup);
  const step = vec2(1).div(mapSize).mul(radius);
  const tap = (x, y) => texture(depthTexture, shadowCoord.xy.add(step.mul(vec2(x, y)))).compare(shadowCoord.z);
  return add(tap(-0.25, -0.75), tap(0.75, -0.25), tap(0.25, 0.75), tap(-0.75, 0.25)).mul(0.25);
});

/** A three ShadowNode with a linear comparison sampler and hooks around its own pass. */
class PartShadowNode extends ShadowNode {
  constructor(light, shadow, hooks = {}) {
    super(light, shadow);
    this.hooks = hooks;
  }

  setupRenderTarget(shadow, builder) {
    const target = super.setupRenderTarget(shadow, builder);
    target.depthTexture.minFilter = THREE.LinearFilter;
    target.depthTexture.magFilter = THREE.LinearFilter;
    if (!RECV_CLASSIC) target.shadowMap.texture.format = THREE.RedFormat;
    return target;
  }

  /** The render target alone, for a receiver that samples the depth texture itself. */
  ensureTarget(builder) {
    if (this.shadowMap) return this.shadowMap;
    const { shadowMap } = this.setupRenderTarget(this.shadow, builder);
    this.shadow.camera.updateProjectionMatrix();
    this.shadowMap = shadowMap;
    this.shadow.map = shadowMap;
    return shadowMap;
  }

  renderShadow(frame) {
    this.hooks.before?.();
    try {
      super.renderShadow(frame);
    } finally {
      this.hooks.after?.();
    }
    this.hooks.drawn?.();
  }
}

/** A stand-in light for one of the two maps: placed where the sun is, aimed where it aims. */
function proxyLight(sun, size) {
  const light = new THREE.Object3D();
  light.target = new THREE.Object3D();
  light.castShadow = true;
  light.shadow = sun.shadow.clone();
  light.shadow.mapSize.set(size, size);
  return light;
}

function isIdentity(m) {
  const e = m.elements;
  for (let i = 0; i < 16; i++) {
    if (Math.abs(e[i] - (i % 5 === 0 ? 1 : 0)) > IDENTITY_EPS) return false;
  }
  return true;
}

/** Visible all the way up, and still in a scene. */
function shown(mesh) {
  for (let o = mesh; o; o = o.parent) {
    if (!o.visible) return false;
    if (!o.parent) return o.isScene === true;
  }
  return false;
}

/**
 * @param sun          the scene's DirectionalLight; its own `shadow` stops being drawn into
 * @param staticSize   texels a side for the standing city's map
 * @param dynamicSize  texels a side for the per-frame map
 * @param busy         returns true while something animates static geometry in its vertex shader
 *                     (the city entrance and the L's intro, both `?entry=classic` only) — the
 *                     static map is redrawn every frame until it says false
 * @param fast         returns true while the movers' map must be drawn every frame even under
 *                     `MOVER_HALF` (the taxi at boost speed — see `MOVER_HALF`)
 */
export function createSplitShadow(sun, {
  staticSize = 4096, dynamicSize = 2048, fitSize = dynamicSize / 2, busy = () => false, fast = () => false,
  viewCamera = null,
} = {}) {
  const staticLight = proxyLight(sun, staticSize);
  const dynamicLight = proxyLight(sun, FIT ? fitSize : dynamicSize);
  const staticShadow = staticLight.shadow;
  const dynamicShadow = dynamicLight.shadow;
  staticShadow.autoUpdate = false;
  staticShadow.needsUpdate = true;
  staticShadow.camera.layers.set(STATIC_SHADOW_LAYER);
  // Redrawn whenever the sun's own map would have been: the wet-road mirror (game/rain.js) turns
  // `sun.shadow.autoUpdate` off around its pass to reuse the frame's map, and that has to reach
  // this one or the mirror pays a second shadow pass.
  Object.defineProperty(dynamicShadow, 'autoUpdate', {
    get: () => {
      if (!sun.shadow.autoUpdate) return false;
      if (EXP.has('castoff') && stats.dynamicDraws >= 4) return false;
      if (MOVER_HALF && stats.dynamicDraws >= 4 && frameCount % 2 === 1 && !fast()) return false;
      return true;
    },
    set() {},
  });

  /** @type {{ mesh: THREE.Mesh, matrix: THREE.Matrix4, on: boolean, toggles: number }[]} */
  let statics = [];
  const demoted = new WeakSet();
  const known = new WeakSet();
  let framesToScan = 0;
  let framesToClose = PROMOTE_FRAMES;
  let promoting = true;
  let lastFrame = -1;
  let sceneRef = null;
  let dirtyReason = 'boot';
  const sunPos = new THREE.Vector3();
  const sunAim = new THREE.Vector3();
  const stats = { statics: 0, demoted: 0, staticDraws: 0, dynamicDraws: 0, lastReason: '', joined: [], open: true };
  let frameCount = 0;
  let softness = DEFAULT_SOFTNESS;

  function applySoftness() {
    const span = (shadow) => shadow.camera.right - shadow.camera.left;
    staticShadow.radius = softness / (span(staticShadow) / staticShadow.mapSize.x);
    dynamicShadow.radius = softness / (span(dynamicShadow) / dynamicShadow.mapSize.x);
  }
  applySoftness();

  // --- the movers' map, fitted to the view -------------------------------------------------------
  // The island-wide frustum spends most of a 2048² map on ground nobody can see: Joystick mode's
  // close camera shows a fraction of the island. Fitted, a 1024² map covers what is on screen at the
  // same texel or finer, for a quarter of the fill, clear and store. Two things keep its edges still:
  // the frustum's *size* is rounded up to a ladder of steps, so it only changes when the zoom moves
  // far enough to need the next one, and its centre is snapped to whole texels in light space, so a
  // panning camera moves the map in steps that land every caster on the same texel grid.
  const fitStep = 8;                  // world units: the size ladder's rung
  const islandHalf = staticShadow.camera.right;
  const corner = new THREE.Vector3();
  const rayA = new THREE.Vector3();
  const rayB = new THREE.Vector3();
  const lightView = new THREE.Matrix4();
  const fitted = { half: islandHalf, cx: 0, cy: 0 };
  const NDC = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  // Inside the garage, half the width of a map that stands still round where the sun aims.
  let room = null;
  // Refitting on a frame `MOVER_HALF` skips is harmless: the receivers read `shadow.matrix`, which
  // three only recomputes when the map is drawn, so a stale map is always read through its own frustum.
  function fitDynamic(camera) {
    if (!FIT || !camera?.isCamera) return;
    const cam = dynamicShadow.camera;
    cam.position.copy(dynamicLight.position);
    cam.lookAt(dynamicLight.target.position);
    cam.updateMatrixWorld();
    lightView.copy(cam.matrixWorldInverse);
    camera.updateMatrixWorld();
    let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
    for (const [nx, ny] of NDC) {
      rayA.set(nx, ny, -1).unproject(camera);
      rayB.set(nx, ny, 1).unproject(camera);
      for (const h of [0, FIT_TOP]) {
        const t = (h - rayA.y) / (rayB.y - rayA.y);
        corner.lerpVectors(rayA, rayB, Number.isFinite(t) ? t : 0).applyMatrix4(lightView);
        minX = Math.min(minX, corner.x); maxX = Math.max(maxX, corner.x);
        minY = Math.min(minY, corner.y); maxY = Math.max(maxY, corner.y);
      }
    }
    if (room) { minX = minY = -room; maxX = maxY = room; }
    const need = Math.max(maxX - minX, maxY - minY) / 2 + FIT_MARGIN;
    const half = room ?? Math.min(islandHalf, Math.ceil(need / fitStep) * fitStep);
    const texel = (2 * half) / dynamicShadow.mapSize.x;
    const cx = Math.round((minX + maxX) / 2 / texel) * texel;
    const cy = Math.round((minY + maxY) / 2 / texel) * texel;
    if (half !== fitted.half || cx !== fitted.cx || cy !== fitted.cy) {
      cam.left = cx - half; cam.right = cx + half;
      cam.bottom = cy - half; cam.top = cy + half;
      cam.updateProjectionMatrix();
      if (half !== fitted.half) { fitted.half = half; applySoftness(); }
      fitted.cx = cx; fitted.cy = cy;
    }
    stats.fit = { half, texel: +texel.toFixed(4), islandTexel: +((2 * islandHalf) / dynamicSize).toFixed(4) };
  }

  function dirty(reason) {
    if (!dirtyReason) dirtyReason = reason;
  }

  function scan(scene) {
    scene.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.isSkinnedMesh || known.has(o)) return;
      if (!o.castShadow || !shown(o)) return;   // classified once it first casts and is drawn
      known.add(o);
      // Closed after boot. Measured on a Mac's GPU (2026-11-27): left open, something joined the set
      // about every 15s on the title screen, and each join redraws the whole 4096² map. What turns
      // up later (roadworks, pooled props) is cheaper drawn per frame than redrawing the city for it.
      if (!promoting) return;
      if (demoted.has(o) || o.userData.dynamicShadow) return;
      if (!o.userData.staticShadow && !isIdentity(o.matrixWorld)) return;
      o.layers.enable(STATIC_SHADOW_LAYER);
      statics.push({
        mesh: o, matrix: o.matrixWorld.clone(), geometry: o.geometry,
        version: o.geometry.attributes.position?.version ?? 0, on: true, toggles: 0,
      });
      dirty('new static');
      stats.joined.push(o.name || o.parent?.name || o.geometry.type);
      if (stats.joined.length > 8) stats.joined.shift();
    });
    framesToScan = SCAN_FRAMES;
  }

  function demote(entry) {
    entry.mesh.layers.disable(STATIC_SHADOW_LAYER);
    demoted.add(entry.mesh);
    stats.demoted += 1;
  }

  /** Once a frame: follow the sun, keep the static set honest, and say whether to redraw it. */
  function check(scene) {
    frameCount += 1;
    scene.updateMatrixWorld();
    for (const light of [staticLight, dynamicLight]) {
      light.position.copy(sun.position);
      light.target.position.copy(sun.target.position);
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
    }
    if (!sunPos.equals(sun.position) || !sunAim.equals(sun.target.position)) {
      sunPos.copy(sun.position);
      sunAim.copy(sun.target.position);
      dirty('sun');
    }
    if (framesToScan-- <= 0) scan(scene);
    if (promoting && framesToClose-- <= 0) settle();

    let kept = 0;
    for (let i = 0; i < statics.length; i++) {
      const entry = statics[i];
      const { mesh } = entry;
      // Moved, or its vertices rewritten on the CPU (the garage door rolls up that way).
      if (!entry.matrix.equals(mesh.matrixWorld) || mesh.geometry !== entry.geometry
        || (mesh.geometry.attributes.position?.version ?? 0) !== entry.version) {
        demote(entry);
        dirty('static moved');
        continue;
      }
      const on = mesh.castShadow && shown(mesh);
      if (on !== entry.on) {
        entry.on = on;
        entry.toggles += 1;
        dirty('static shown/hidden');
        if (entry.toggles > MAX_TOGGLES) { demote(entry); continue; }
      }
      statics[kept++] = entry;
    }
    statics.length = kept;
    stats.statics = kept;

    if (busy()) dirty('intro');
    if (dirtyReason) {
      staticShadow.needsUpdate = true;
      stats.lastReason = dirtyReason;
      dirtyReason = '';
    }
  }

  /** Close the static set: from now on a new caster is drawn per frame, however still it stands. */
  function settle() {
    if (!promoting) return;
    scan(sceneRef ?? new THREE.Scene());
    promoting = false;
    stats.open = false;
  }

  // The dynamic pass draws every caster except the static ones.
  const hidden = [];
  const hideStatics = () => {
    for (const { mesh } of statics) {
      if (mesh.castShadow) { mesh.castShadow = false; hidden.push(mesh); }
    }
    // Jointed figures cast one proxy each here instead of a draw per piece (game/shadowproxy.js).
    // The layer is added after three has copied the main camera's layers onto this map's camera,
    // and three puts the camera's own mask back once the pass is done.
    dynamicShadow.camera.layers.enable(SHADOW_PROXY_LAYER);
    beginProxyPass();
  };
  const restoreStatics = () => {
    for (const mesh of hidden) mesh.castShadow = true;
    hidden.length = 0;
    endProxyPass();
  };

  class SplitShadowNode extends ShadowBaseNode {
    constructor() {
      super(sun);
      this.parts = null;
    }

    setup(builder) {
      if (!this.parts) {
        this.parts = [
          nodeObject(new PartShadowNode(staticLight, staticShadow, { drawn: () => { stats.staticDraws += 1; } })),
          nodeObject(new PartShadowNode(dynamicLight, dynamicShadow, {
            before: hideStatics, after: restoreStatics, drawn: () => { stats.dynamicDraws += 1; },
          })),
        ];
      }
      if (builder.renderer.shadowMap.enabled === false) return null;
      if (RECV_CLASSIC) {
        return Fn((b) => {
          this.setupShadowPosition(b);
          return min(this.parts[0], this.parts[1]);
        })();
      }
      const staticDepth = this.parts[0].ensureTarget(builder).depthTexture;
      const dynamicDepth = this.parts[1].ensureTarget(builder).depthTexture;
      const sharp = softness === 0;
      return Fn((b) => {
        this.setupShadowPosition(b);
        if (EXP.has('recvoff')) return float(1);
        // One coordinate for both maps: the proxies share the sun's position, aim and frustum.
        const normalBias = reference('normalBias', 'float', dynamicShadow).setGroup(renderGroup);
        const bias = reference('bias', 'float', dynamicShadow).setGroup(renderGroup);
        const intensity = reference('intensity', 'float', dynamicShadow).setGroup(renderGroup);
        const world = shadowPositionWorld.add(normalWorld.mul(normalBias));
        const coordOf = (light) => {
          const p = lightShadowMatrix(light).mul(world);
          const ndc = p.xyz.div(p.w);
          // WebGPU depth is [0, 1]; three's convention wants it remapped like its own node.
          return vec3(ndc.x, ndc.y.oneMinus(), ndc.z.mul(2).sub(1).add(bias)).toVar();
        };
        const insideOf = (c) => c.x.greaterThanEqual(0).and(c.x.lessThanEqual(1))
          .and(c.y.greaterThanEqual(0)).and(c.y.lessThanEqual(1))
          .and(c.z.lessThanEqual(1));
        // Fitted, the movers' map has a frustum of its own and needs its own coordinate; outside it
        // there is nothing in view for a mover to shadow, so it reads as lit.
        const coord = coordOf(staticLight);
        const dynCoord = FIT ? coordOf(dynamicLight) : coord;
        const sample = (depthTexture, shadow, c) => (sharp
          ? texture(depthTexture, c.xy).compare(c.z)
          : tapFilter({ depthTexture, shadowCoord: c, shadow }));
        const still = sample(staticDepth, staticShadow, coord);
        const moving = FIT
          ? insideOf(dynCoord).select(sample(dynamicDepth, dynamicShadow, dynCoord), float(1))
          : sample(dynamicDepth, dynamicShadow, dynCoord);
        const lit = EXP.has('onemap') ? still : EXP.has('dynonly') ? moving : min(still, moving);
        return mix(float(1), insideOf(coord).select(lit, float(1)), intensity);
      })();
    }

    updateBefore(frame) {
      // The wet-road mirror (game/rain.js) renders before the frame's own passes and turns
      // `sun.shadow.autoUpdate` off around itself, to read the maps as they stand rather than pay
      // to redraw them. It must not claim the frame: it used to, and since the mirror is the first
      // render of every wet frame, the main pass then found the frame already handled and the
      // movers' map was never drawn again for as long as the road stayed wet — every car's shadow
      // gone, or left behind where the car had been when the rain started (measured headless,
      // 2026-12-12: 2 draws in 20 s, 11 of 13 asks refused). The standing city's map was unhurt
      // only because it redraws on `needsUpdate`, which the mirror does not touch.
      if (!sun.shadow.autoUpdate) return;
      if (frame.frameId === lastFrame) return;
      lastFrame = frame.frameId;
      sceneRef = frame.scene;
      check(frame.scene);
      // The player's camera, not whichever one this frame rendered first (the wet-road mirror's).
      fitDynamic(viewCamera?.() ?? frame.camera);
      // Out of the receivers' graph, so their own updateBefore never fires: draw the maps from here.
      // Each with the frame as it arrived: a map's pass renders through the same NodeFrame and leaves
      // *its* shadow camera in `frame.camera`, and the per-frame map copies that camera's layers — so
      // after a static redraw it drew the static layer alone and the movers lost their shadows.
      if (!RECV_CLASSIC && this.parts?.[0].shadowMap) {
        const { camera, scene, renderer } = frame;
        for (const part of this.parts) {
          Object.assign(frame, { camera, scene, renderer });
          part.updateBefore(frame);
        }
        Object.assign(frame, { camera, scene, renderer });
      }
    }
  }

  staticShadow.filterNode = tapFilter;
  dynamicShadow.filterNode = tapFilter;
  sun.shadow.shadowNode = new SplitShadowNode();

  return {
    /** World units of edge spread, both maps. 0 is a one-texel edge. */
    setSoftness(value) {
      const wasSharp = softness === 0;
      softness = Math.max(0, value);
      applySoftness();
      // The sharp edge is a different shader (one tap a map), so crossing zero recompiles the receivers.
      if (!RECV_CLASSIC && wasSharp !== (softness === 0)) {
        sceneRef?.traverse((o) => {
          for (const m of [].concat(o.material ?? [])) m.needsUpdate = true;
        });
      }
    },
    softness: () => softness,
    /** The run has started: close the static set (it closes by itself `PROMOTE_FRAMES` in otherwise). */
    settle,
    /** The movers' map this many units each way round the sun's target, whatever the view, or null for the street's fit (game/garageroom.js). */
    setRoom(half) { room = half; },
    /** Redraw the standing city's map on the next frame. */
    invalidate(reason = 'asked') { dirty(reason); },
    /** Whether a mesh is drawn into the static map. */
    isStatic: (mesh) => mesh.layers.isEnabled(STATIC_SHADOW_LAYER),
    stats: () => ({
      ...stats, frames: frameCount, staticSize: staticShadow.mapSize.x, dynamicSize: dynamicShadow.mapSize.x, moverHalf: MOVER_HALF,
    }),
    /** For the probe: run one frame's bookkeeping, and the dynamic pass's hide and restore, without a GPU. */
    debug: {
      check: (scene) => { sceneRef = scene; check(scene); },
      fit: (camera) => fitDynamic(camera),
      hide: hideStatics,
      restore: restoreStatics,
      staticShadow,
      dynamicShadow,
    },
  };
}
