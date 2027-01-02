/**
 * The car paint and the building glass under WebGPURenderer: `propMaterial({ gloss })`'s node twin.
 *
 * The reasoning for every term lives beside the GLSL it was ported from (GLOSS_* in util/geo.js);
 * this file is the same arithmetic at the node material's seams, and says only where the two
 * differ:
 *
 * - `setupDiffuseColor` is `<color_fragment>` plus `<normal_fragment_maps>`: the finish's numbers,
 *   the two bent normals, the flop, the flip colour and the flake under the fragment.
 * - the lighting model's `direct` is the swapped Phong specular line (GLOSS_SPECULAR_TO).
 * - its `finish` is `<envmap_fragment>`: the streaks, the march through the city's height field,
 *   the mirror mix and the window streaks.
 *
 * Only the default look (`real`) is here. Not ported: `?paint=<other look>` and the false-colour
 * finish view.
 *
 * **The rim line is not drawn here.** The GLSL steps each fragment across the AO prepass's depth
 * to find the body's silhouette, and there is no prepass: a fragment cannot read the depth buffer
 * it is being drawn into. So the paint only says where the line may go and how much sun is on it
 * (`rimShare`), and the frame's last pass, which has the finished depth, draws it
 * (game/gpuframe.js).
 *
 * Two things WGSL makes different. A derivative or an implicit-lod texture read may not sit in a
 * branch, so the `if (gIsPaint > 0.5)` blocks are multiplies by a mask and the march reads the
 * height field at level 0. And `smoothstep` with its edges reversed is undefined there (the GLSL
 * leans on it throughout), so `sstep` spells the polynomial out.
 */
import { DataTexture, InstancedInterleavedBuffer, DynamicDrawUsage, RedFormat, UnsignedByteType } from 'three';
import {
  abs, attribute, Break, buffer, cameraPosition, cameraViewMatrix, cameraWorldMatrix, clamp, cross, dFdx, dFdy,
  diffuseColor, dot, float, floor, fract, fwidth, If, instancedBufferAttribute,
  instancedDynamicBufferAttribute, instanceIndex, length, Loop, mat4, max, min, mix,
  modelViewMatrix, normalize, normalView, positionGeometry, positionViewDirection, positionWorld,
  pow, property, reflect, select, step, texture, transformDirection, uniform, uniformArray, varying,
  varyingProperty, vec2, vec3, vec4,
} from 'three/tsl';
import { PropPhongNodeMaterial, rimShare, rimSunLuma } from './gpumaterial.js';

// Bound by util/geo.js, which owns GLOSS_UNIFORMS and the window constants and imports this file.
let U = null;
let K = null;
export function bindPaint(uniforms, constants) {
  U = uniforms;
  K = constants;
}

const LUMA = vec3(0.2126, 0.7152, 0.0722);
// The direct light that reached this fragment, summed over the lights as they are added.
const rimLit = property('float', 'rimLit');
const BLANK = new DataTexture(new Uint8Array([0]), 1, 1, RedFormat, UnsignedByteType);
BLANK.needsUpdate = true;

let nodes = null;
function shared() {
  if (nodes) return nodes;
  const city = texture(BLANK);
  nodes = {
    city,
    // `setGlossCity` swaps the texture object, so the node is re-pointed as this is read.
    cityOn: uniform(0).onRenderUpdate(() => {
      city.value = U.tGlossCity.value ?? BLANK;
      return U.uGlossCityOn.value;
    }),
    cityBox: uniform(U.uGlossCityBox.value),
    ceiling: uniform(1).onRenderUpdate(() => U.uGlossCeiling.value),
    top: uniform(U.uGlossTop.value),
    horizon: uniform(U.uGlossHorizon.value),
    global: uniform(U.uGlossGlobal.value),
    flip: uniform(U.uFlip.value),
    streak: uniform(U.uStreak.value),
  };
  return nodes;
}

const sstep = (a, b, x) => {
  const t = clamp(x.sub(a).div(float(b).sub(a)), 0, 1).toVar();
  return t.mul(t).mul(float(3).sub(t.mul(2)));
};

// Dave Hoskins' hash33 (see GLOSS_PAINT_DECLS).
const hash3 = (p) => {
  const a = fract(p.mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  a.addAssign(dot(a, a.yxz.add(33.33)));
  return fract(a.xxy.add(a.yxx).mul(a.zyx));
};

// The instance's matrix, built the way three's own InstanceNode builds it. That node keeps its
// matrix to itself and has already applied it by the time anything here runs, and the bulge needs
// the matrix on a second vector.
function instanceMatrixNode({ instanceMatrix }) {
  if (instanceMatrix.count <= 1000) {
    // Named, or WGSL calls it `NodeBuffer_<node id>`, a number new to every build: each instanced
    // paint mesh then compiled a vertex shader of its own that differed from its neighbours' in that
    // number alone (13 of the boot's 96 vertex modules, headless, seed 7, 2026-11-26). The buffer is
    // still each mesh's own; only its name in the source is shared. Same trap as the finish tables.
    return buffer(instanceMatrix.array, 'mat4', Math.max(instanceMatrix.count, 1)).setName('paintInstanceMatrix')
      .element(instanceIndex);
  }
  const data = new InstancedInterleavedBuffer(instanceMatrix.array, 16, 1);
  const at = instanceMatrix.usage === DynamicDrawUsage ? instancedDynamicBufferAttribute : instancedBufferAttribute;
  return mat4(at(data, 'vec4', 16, 0), at(data, 'vec4', 16, 4), at(data, 'vec4', 16, 8), at(data, 'vec4', 16, 12));
}

const paintLighting = (Base, p) => class PaintLighting extends Base {
  constructor() {
    super(false); // Phong's own specular line is the one the paint replaces
  }

  direct(input, builder) {
    super.direct(input, builder);
    const { lightDirection, lightColor, reflectedLight } = input;
    const h = normalize(lightDirection.add(positionViewDirection)).toVar();
    // BRDF_BlinnPhong at a specular colour of 1: Schlick is 1, the implicit G is a quarter.
    // The floor under the base is for the finishes whose sharpness is 0 (a window's): 0 to the
    // power 0 is NaN in WGSL, and a NaN times that finish's zero strength is still NaN, which
    // drew every pane black.
    const lobe = (n, sharp) => sharp.mul(0.5).add(1).mul(0.25 / Math.PI)
      .mul(pow(clamp(dot(n, h), 1e-6, 1), sharp));
    const glint = clamp(dot(p.specN, lightDirection), 0, 1).mul(lightColor)
      .mul(p.finA.x).mul(lobe(p.specN, p.finA.y));
    const sheenIrr = clamp(dot(p.reflN, lightDirection), 0, 1).mul(lightColor).mul(p.tint);
    const flake = mix(lobe(p.reflN, p.finD.w).mul(0.17), lobe(p.flakeN, p.finC.w).mul(p.flakeDisc), p.flakeVis);
    reflectedLight.directSpecular.addAssign(glint.add(
      sheenIrr.mul(p.finA.w.mul(lobe(p.reflN, p.finB.x)).add(p.finB.y.mul(flake)))));
    // RIM_LIGHT's `directLight.color`: the light on this fragment, shadow folded in.
    if (K.rimOn()) rimLit.addAssign(dot(lightColor, LUMA));
  }

  finish(input, builder) {
    super.finish(input, builder);
    const { outgoingLight, reflectedLight } = input.context;
    const S = shared();
    // Paint on a body up to a truck's size (the ships wear this paint too), and its share of sun.
    if (K.rimOn()) {
      rimShare.assign(p.isPaint.mul(step(0.5, p.carSized))
        .mul(clamp(rimLit.div(rimSunLuma), 0, 1).mul(0.5).add(0.5)));
    }
    const { obj, world } = p;

    // View to world, the GLSL's `inverseTransformDirection(v, viewMatrix)`. TSL's
    // `transformDirection(v, m)` is `v * m`, the transpose's product, so it is the *view* matrix that
    // takes a view direction to world. This read `cameraWorldMatrix` at first, which reflected off
    // a normal in the wrong space: over the 4,149 pixels it moved on the parked frame, the mean
    // error against WebGL was 15.2/255 before and 4.2 after.
    const r0 = reflect(transformDirection(vec3(0, 0, 1), cameraViewMatrix).negate(),
      transformDirection(p.reflN, cameraViewMatrix));
    const R = normalize(vec3(r0.x, max(abs(r0.y), 0.12), r0.z)).toVar();
    const env = mix(S.horizon, S.top, pow(R.y, 0.6)).toVar();
    const graze = float(1).sub(clamp(p.reflN.z, 0, 1)).toVar();
    const mirror = p.finB.z.add(p.finB.w.mul(graze).mul(graze).mul(graze))
      .add(p.finD.x.mul(pow(min(graze, 0.88), 5).mul(0.96).add(0.04)))
      .mul(mix(p.mirror, p.amount, p.isPaint)).toVar();

    // STREAKS, on paint only and only on a body up to a truck's size.
    const on = S.streak.x.mul(p.carSized).mul(p.isPaint);
    const sP = obj.sub(p.centre).mul(p.invHalf);
    const sN = abs(normalize(cross(dFdx(obj), dFdy(obj)))).toVar();
    const top = sN.y.greaterThan(0.7);
    const side = select(top, 0.0, 1.0).toVar();
    const sUV = select(top, sP.xz, select(sN.z.greaterThan(sN.x), sP.xy, sP.zy)).toVar();
    const s = sUV.x.add(sUV.y.mul(0.7)).add(side.mul(0.6).mul(normalView.x)).toVar();
    const sW = fwidth(s).add(1e-4).toVar();
    const band = sstep(sW.add(0.16), sW.negate().add(0.16), abs(s.add(0.35)))
      .add(sstep(sW.add(0.05), sW.negate().add(0.05), abs(s.sub(0.2))).mul(0.8));
    const sH = sUV.y.add(0.45).toVar();
    const sHW = fwidth(sH).add(1e-4).toVar();
    const sky = side.mul(sstep(sHW.negate(), sHW, sH)).toVar();
    const line = side.mul(sstep(sHW.add(0.06), 0, abs(sH.sub(0.03))));
    const sCol = S.top.add(dot(S.top, LUMA).mul(0.8));
    outgoingLight.mulAssign(float(1).sub(on.mul(0.18).mul(side).mul(float(1).sub(sky))));
    outgoingLight.assign(mix(outgoingLight, sCol,
      clamp(on.mul(band.mul(0.45).add(sky.mul(0.06)).add(line.mul(0.4))), 0, 1)));

    // The march up the reflected ray through the city's roof heights (GLOSS_HIT_SOFT).
    If(S.cityOn.greaterThan(0.5).and(mirror.greaterThan(0)), () => {
      const t = float(0.6).toVar();
      const occ = float(0).toVar();
      const hitY = float(0).toVar();
      Loop(14, () => {
        const q = world.add(R.mul(t)).toVar();
        If(q.y.greaterThan(S.ceiling), () => { Break(); });
        const uv = vec2(q.z.sub(S.cityBox.y).mul(S.cityBox.w), q.x.sub(S.cityBox.x).mul(S.cityBox.z));
        const o = clamp(S.city.sample(uv).level(0).r.mul(S.ceiling).sub(q.y)
          .div(t.mul(0.12).add(0.4)), 0, 1).toVar();
        If(o.greaterThan(occ), () => { occ.assign(o); hitY.assign(q.y); });
        If(occ.greaterThanEqual(1), () => { Break(); });
        t.mulAssign(1.3);
      });
      env.assign(mix(env, S.horizon.mul(S.global.y).mul(hitY.div(S.ceiling).mul(0.6).add(0.7)), occ));
    });
    env.assign(mix(env, vec3(dot(env, LUMA)), p.isChrome.mul(0.8)));
    outgoingLight.assign(mix(outgoingLight, env, clamp(mirror, 0, 1)));

    // WINDOW_ROOM, on the building glass only (a program of its own, keyed `|room`).
    if (p.pane) {
      const sky = dot(this.fill.div(max(diffuseColor.rgb, vec3(1e-3))), LUMA);
      outgoingLight.assign(windowRoomNode(outgoingLight, sky, world, p.pane));
    }

    // WINDOW_STREAKS. `this.fill` is the fill light after the shadow tint (PropLightingModel).
    const wN = normalize(cross(dFdx(obj), dFdy(obj)));
    const wT = normalize(vec2(wN.z.negate(), wN.x).add(1e-5));
    const wD = dot(world.xz.sub(cameraPosition.xz.mul(K.WINDOW_PAN)), wT).add(world.y)
      .div(K.WINDOW_STREAK_PITCH).toVar();
    const wF = fract(wD);
    const wB = fwidth(wD).add(1e-4 + K.WINDOW_STREAK_BLUR).toVar();
    const wBand = sstep(wB.add(0.12), wB.negate().add(0.12), abs(wF.sub(0.4)))
      .add(sstep(wB.mul(0.5).add(0.03), max(wB.mul(-0.5).add(0.03), 0), abs(wF.sub(0.6))).mul(0.8));
    const wIrr = this.sunlit.add(this.fill).div(max(diffuseColor.rgb, vec3(1e-3))).toVar();
    outgoingLight.addAssign(p.isWindow.mul(p.mirror).mul(p.pane ? K.ROOM_REFLECT : 1).mul(
      vec3(0.55, 0.72, 0.95).mul(dot(wIrr, LUMA)).mul(K.WINDOW_SHEEN)
        .add(vec3(0.9, 0.95, 1.0).mul(wIrr).mul(clamp(wBand, 0, 1)).mul(K.WINDOW_STREAK_GAIN))));
  }
};

// WINDOW_ROOM and `windowRoom` (util/geo.js), which carry the reasoning. No derivative sits in a
// branch here: the whole thing is selects, and it only compiles into the glass's own program.
// `sstep` casts its upper edge to a float, so the box's two-axis edges spell it out.
const vstep = (a, b, x) => {
  const t = clamp(x.sub(a).div(b.sub(a)), 0, 1);
  return t.mul(t).mul(t.mul(-2).add(3));
};
const roomBox = (q, lo, hi, px) => {
  const e = vstep(lo.sub(px), lo.add(px), q).mul(vec2(1).sub(vstep(hi.sub(px), hi.add(px), q)));
  return e.x.mul(e.y);
};
const roomDisc = (q, c, r, px) => float(1).sub(sstep(float(r).sub(px), float(r).add(px), length(q.sub(c))));

function windowRoomNode(lit, sky, world, pane) {
  const fwd = transformDirection(vec3(0, 0, -1), cameraViewMatrix).toVar();
  const n0 = normalize(cross(dFdx(world), dFdy(world)));
  const N = select(dot(n0, fwd).greaterThan(0), n0.negate(), n0).toVar();
  const T = normalize(vec3(N.z.negate(), 0, N.x).add(1e-5)).toVar();
  const rel = world.sub(cameraPosition).toVar();
  const lat = rel.sub(fwd.mul(dot(rel, fwd)));
  const V = normalize(fwd.mul(K.ROOM_EYE).add(lat)).toVar();
  const px = length(fwidth(pane.xy)).mul(0.7).add(1e-4).toVar();
  const along = dot(world, T);
  const seed = floor(dot(world, N).mul(2).add(0.5)).mul(7.3).add(floor(world.y.sub(pane.y).add(0.5)).mul(3.1))
    .add(dot(N.xz, vec2(1.3, 2.9)));
  const d = vec3(dot(V, T), V.y, dot(V, N)).toVar();

  const ny = max(1, floor(pane.w.div(K.ROOM_H).add(0.5)));
  const cellSz = vec2(K.ROOM_W, pane.w.div(ny)).toVar();
  const cell = vec2(floor(along.div(cellSz.x)), min(floor(pane.y.div(cellSz.y)), ny.sub(1))).toVar();
  const q = vec2(along, pane.y).sub(cell.mul(cellSz)).toVar();
  const h = hash3(vec3(cell, seed)).toVar();
  const roomSz = vec2(cellSz.x, max(cellSz.y, K.ROOM_H)).toVar();
  const lo = vec2(0, roomSz.y.sub(cellSz.y).mul(-0.6)).toVar();
  const hi = lo.add(roomSz);
  const depth = h.x.mul(0.5).add(0.75).mul(K.ROOM_DEPTH).toVar();
  const dxy = mix(vec2(-1), vec2(1), step(0, d.xy)).mul(max(abs(d.xy), vec2(1e-4))).toVar();
  const dz = min(d.z, -1e-4).toVar();
  const tWall = mix(lo, hi, step(0, dxy)).sub(q).div(dxy).toVar();
  const tBack = depth.div(dz.negate()).toVar();
  const t = min(min(tWall.x, tWall.y), tBack).toVar();
  const shade = select(tBack.lessThanEqual(t), 1.0,
    select(tWall.x.lessThanEqual(tWall.y), 0.62, select(dxy.y.lessThan(0), 0.45, 0.8)))
    .mul(float(1).sub(clamp(t.mul(dz).negate().div(depth), 0, 1).mul(0.45))).toVar();
  const h2 = hash3(vec3(cell, seed.add(5))).toVar();
  const b = q.add(dxy.mul(t)).sub(lo).toVar();
  const bx = h2.x.mul(roomSz.x.sub(1)).toVar();
  const back = select(h2.z.lessThan(0.5), roomBox(b, vec2(bx, 0), vec2(bx.add(0.9), 2.05), px),
    roomBox(b, vec2(bx, 1.15), vec2(bx.add(1), 1.8), px));
  shade.mulAssign(float(1).sub(back.mul(0.65).mul(step(tBack, t))));
  const tc = depth.mul(h.y.mul(0.3).add(0.35)).div(dz.negate()).toVar();
  const c = q.add(dxy.mul(tc)).sub(lo).toVar();
  const a = h.y.mul(0.45).add(0.1).mul(roomSz.x).toVar();
  const desk = max(roomBox(c, vec2(a, 0), vec2(a.add(1.3), 0.8), px),
    max(roomBox(c, vec2(a.add(0.72), 0), vec2(a.add(1.18), 1.25), px), roomDisc(c, vec2(a.add(0.95), 1.47), 0.19, px)));
  const shelf = roomBox(c, vec2(a, 0), vec2(a.add(0.9), 1.95), px)
    .mul(float(1).sub(roomBox(vec2(c.x, fract(c.y.div(0.48))), vec2(a.add(0.08), 0.15), vec2(a.add(0.82), 0.85), px).mul(0.35)));
  const plant = max(roomDisc(c, vec2(a.add(0.3), 1.05), 0.4, px), roomBox(c, vec2(a.add(0.12), 0), vec2(a.add(0.48), 0.6), px));
  const m = select(h.z.lessThan(0.35), desk, select(h.z.lessThan(0.6), shelf, select(h.z.lessThan(0.9), plant, 0.0)))
    .mul(step(tc, t)).mul(float(1).sub(sstep(0.3, 0.6, px)));
  const room = mix(shade, K.ROOM_SILHOUETTE, m)
    .mul(K.ROOM_LIGHT).mul(mix(vec3(0.8, 0.82, 0.9), vec3(1.15, 0.98, 0.78), step(0.6, h.x)));
  return select(pane.z.greaterThan(0), mix(room.mul(sky), lit, K.ROOM_GLASS), lit);
}

/**
 * `gloss` is `glossShape()`'s answer (util/geo.js): where the bent normals' curve is centred and
 * this material's share of the reflection.
 *
 * Measured, not assumed: every material still compiles a pipeline of its own. three numbers a
 * build's uniforms as it goes, so two paint materials' WGSL differs by those names even when the
 * arithmetic is identical (five paint fragment shaders at the parked shot, 1,880 lines each).
 */
export class PaintNodeMaterial extends PropPhongNodeMaterial {
  static get type() { return 'PaintNodeMaterial'; }

  constructor(params, gloss) {
    super(params);
    this.gloss = gloss;
  }

  setupDiffuseColor(builder) {
    const { object, geometry } = builder;
    const S = shared();
    const g = this.gloss;
    // Read from the material being drawn, not captured: three hands one build of the nodes to
    // every material with the same cache key (see `customProgramCacheKey` in gpumaterial.js), and
    // a captured number would be the first material's for all of them.
    const own = (start, read) => uniform(start).onObjectUpdate(({ material }) => read(material.gloss));
    const centre = own(g.centre, (o) => o.centre);
    const invHalf = own(g.invHalf, (o) => o.invHalf);

    // The instance tint is kept off metal (GLOSS_COLOR_VERTEX), so three is shown an object with
    // no instance colour and the tint is multiplied in below, finish in hand.
    const tinted = Boolean(object.instanceColor);
    super.setupDiffuseColor(tinted
      ? { object: Object.create(object, { instanceColor: { value: null } }), geometry }
      : builder);

    // A geometry with no `aFinish` is tyre: WebGL reads a missing attribute as 0, WebGPU refuses it.
    const finish = geometry.hasAttribute('aFinish') ? varying(attribute('aFinish', 'float')) : float(0);
    const k = clamp(finish.add(0.5), 0, 7.4).toInt().toVar();
    // The finish tables are array nodes made here, per build, not shared the way the plain
    // uniforms above are. One array node shared by every paint material reached only some of the
    // meshes drawing with it: the punched windows read a `diffuse` of 0 out of a table whose every
    // row is above 0.1, and drew black.
    //
    // Each one is **named**. three otherwise names an array's buffer after the node's own id
    // (`NodeBuffer_424329`), which is a fresh number on every build — so two builds of the same
    // material came out as two different WGSL sources, and every one of them was a new shader
    // module and a new render pipeline that no cache could ever answer. A crushed car's shell is a
    // fresh clone of the fleet's paint going see-through, so each Crushin' It built two pipelines
    // mid-run, splash cars included, which on a phone was a freeze of about a second (2026-11-23).
    const row = (table, name) => uniformArray(table.value).setName(name).element(k).toVar();
    const finA = row(U.uFinishA, 'paintFinishA');
    const finB = row(U.uFinishB, 'paintFinishB');
    const finC = row(U.uFinishC, 'paintFinishC');
    const finD = row(U.uFinishD, 'paintFinishD');
    const is = (n) => select(k.equal(n), 1.0, 0.0).toVar();
    if (tinted) {
      diffuseColor.rgb.mulAssign(select(k.equal(3).or(k.equal(4)), vec3(1), varyingProperty('vec3', 'vInstanceColor')));
    }
    diffuseColor.rgb.mulAssign(finC.y);
    const isPaint = is(1);
    // Bare metal is not paint: no clear coat, no flip and no rim line on a chip, as the GLSL's
    // `gIsPaint = 0.0` has it.
    isPaint.mulAssign(float(1).sub(this.chipDiffuse(builder)));

    // GLOSS_VERTEX: the body's own space, and the bulge carried to view space.
    const obj = varying(positionGeometry);
    const local = positionGeometry.sub(centre).mul(invHalf);
    const placed = object.isInstancedMesh
      ? instanceMatrixNode(object).mul(vec4(local, 0)).xyz : local;
    const bulge = varying(modelViewMatrix.mul(vec4(placed, 0)).xyz);

    // GLOSS_BEND, then GLOSS_NORMAL.
    const n = normalView;
    const gb = bulge.sub(n.mul(dot(bulge, n))).toVar();
    const specN = normalize(n.add(gb.mul(finA.z))).toVar();
    const reflN = normalize(n.add(gb.mul(finC.x))).toVar();
    const away = float(1).sub(clamp(reflN.z, 0, 1)).toVar();
    // Through a variable of its own. Written as one assignment that reads `diffuseColor` on its
    // right-hand side, the flip came out as black on some meshes (the punched windows) and not
    // others; the snapshot pins what is read to what was there before the write.
    const flopped = diffuseColor.rgb.mul(float(1).sub(finD.z.mul(away).mul(away))).toVar();
    diffuseColor.rgb.assign(mix(flopped, flopped.mul(flopped).mul(0.85),
      isPaint.mul(S.flip.x).mul(pow(away, S.flip.y))));
    const peak = max(max(diffuseColor.r, diffuseColor.g), max(diffuseColor.b, 1e-3));
    const tint = mix(vec3(1), diffuseColor.rgb.div(peak), finD.y).toVar();

    const cell = obj.mul(S.global.x).add(0.37).toVar();
    const id = floor(cell).toVar();
    const rnd = hash3(id).toVar();
    const foot = max(length(dFdx(cell)), length(dFdy(cell))).toVar();
    const rad = rnd.z.mul(0.2).add(0.22);
    const flakeVis = float(1).sub(sstep(0.4, 0.85, foot)).toVar();
    const flakeDisc = float(1).sub(sstep(rad.sub(foot).sub(1e-4), rad.add(foot),
      length(fract(cell).sub(rnd.mul(0.5).add(0.25))))).toVar();
    const t = normalize(cross(n, select(abs(n.y).lessThan(0.9), vec3(0, 1, 0), vec3(1, 0, 0)))).toVar();
    const lean = hash3(id.add(17.17)).xy.mul(2).sub(1).mul(finC.z).toVar();
    const flakeN = normalize(reflN.add(t.mul(lean.x)).add(cross(n, t).mul(lean.y))).toVar();

    // Underscored so three's material cache key skips it (`RenderObject.getMaterialCacheKey` walks
    // every own property but `_`-prefixed ones). Named plainly it appeared on the material *during*
    // its first build, so every later draw of the same material — the shadow pass, the AO prepass,
    // the next mesh wearing it — keyed differently and built it again: 57 paint builds on a boot
    // where 29 do, and 218 shader modules where 208 do. Same pictures (four WebGPU shots
    // pixel-identical); `taxi:ready` 2.45 s -> 2.10 s on a cached boot (M5, Chrome, 2026-11-24).
    this._paintNodes = {
      finA, finB, finC, finD, isPaint, isWindow: is(6), isChrome: is(7),
      specN, reflN, tint, flakeVis, flakeDisc, flakeN, obj, world: positionWorld, centre, invHalf,
      amount: own(g.amount, (o) => o.amount), mirror: own(g.mirror, (o) => o.mirror),
      // The pane's place on itself (`stampPanes` in city/buildings.js), on the building glass only.
      pane: g.room && geometry.hasAttribute('aPane') ? varying(attribute('aPane', 'vec4')) : null,
      // gCarSized, which is a fact about the material and needs no fragment.
      carSized: own(1, (o) => {
        const t = Math.min(Math.max(1 / Math.min(o.invHalf.x, o.invHalf.z) - 3, 0), 1);
        return 1 - t * t * (3 - 2 * t);
      }),
    };
  }

  // The glass's room is source the cars do not have, so it is a key of its own.
  customProgramCacheKey() {
    return `${super.customProgramCacheKey()}${this.gloss?.room ? '|room' : ''}`;
  }

  setupLightingModel(builder) {
    const Base = super.setupLightingModel(builder).constructor;
    return new (paintLighting(Base, this._paintNodes))();
  }

  copy(source) {
    super.copy(source);
    this.gloss = source.gloss;
    return this;
  }
}
