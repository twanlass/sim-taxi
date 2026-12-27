/**
 * Comic-book ink over the finished frame: outlines, flatter color and dots in the shadows. On by default as
 * `yours` (Tyler, 2026-12-26); the Ink row in Settings picks another look or none, live, and `?ink=classic` builds none of it.
 *
 * It costs no second drawing of the city. The frame's target already carries a depth texture for the
 * occlusion (game/gpuframe.js), and under this orthographic camera that depth is linear in view space, so
 * both kinds of line come out of it:
 *
 *   - an **outline** is a step: a neighbor stands well in front of this pixel. It is drawn on the surface
 *     *behind* the step, so a thin strut keeps its own color and wears a line round it;
 *   - a **crease** is a bend: the depth's second difference, over the size of the step, is the change of slope.
 *
 * Neither sees a shadow's edge, which is the point: a line there reads as a seam in the road.
 *
 * **Weight is information.** Each pixel also knows whose it is (game/inkclass.js), so a look can put a
 * heavy outline on traffic and a thin one on the city, and ring what is yours in white and a police car in red. That outline is a ring of taps round the pixel looking for a car,
 * drawn on the road outside it, so the car keeps every pixel of its own paint.
 *
 * The dots are fixed to the ground rather than the glass. The view never turns, so sliding their grid by where
 * the world's origin lands on screen is exact, and the tone does not swim as the camera follows the taxi.
 */
import * as THREE from 'three';
import { Fn, If, abs, clamp, cos, dot, float, floor, fract, length, max, min, mix, pow, smoothstep, step, uniform, vec2, vec3, vec4, atan, sin } from 'three/tsl';
import { INK_BLACK, INK_SIGNALS } from '../palette.js';
import { INK } from './inkclass.js';

/**
 * What a look can turn, all of it live. `line` how black, `width` in CSS pixels, `cell` the dots' pitch in CSS
 * pixels, `dots` how dark they print and `from` the lightness they start under. `flat` averages the brushwork
 * out, `steps` cuts the light, `gamma` over 1 lifts it, `black` fills the darks in and `pop` is color over what was there.
 *
 * The rest is what the lines tell you. `traffic` is the width, in CSS pixels, of the outline round anything that
 * drives (0 for none) and `clean` keeps the dots and most of the inner lines off their paint. `signal` rings the
 * taxi and your riders in white and the police in red. `scenery` thins the city's own lines and `soft` prints
 * them in a darker shade of what they stand on, `wash` fades the city's color and leaves the cars', `road` is
 * how much of the dots the street keeps, and `rush` the speed lines of Loco.
 *
 * Keyed as `INKS` in game/settings.js, which holds the names the row shows. Render/Ink.swift has the same rows.
 */
const DOTS = {
  line: 1, width: 1.1, dots: 0.6, cell: 4.2, from: 0.37, flat: 0.45, steps: 5, gamma: 1.14, black: 0.25, pop: 0.3,
  traffic: 0, clean: 0, signal: 0, scenery: 1, soft: 0, wash: 0, road: 1, rush: 0,
};
const QUIET = { ...DOTS, traffic: 2, clean: 0.8, signal: 1, scenery: 0.75, soft: 0.8, wash: 0.5, road: 0.15 };
export const INK_LOOKS = {
  tone: DOTS,
  heavy: { ...DOTS, traffic: 2, clean: 0.8, scenery: 0.6 },
  yours: { ...DOTS, traffic: 2, clean: 0.8, signal: 1, scenery: 0.6 },
  quiet: QUIET,
  rush: { ...QUIET, rush: 1 },
};

/**
 * A look in the garage: the taxi keeps its heavy outline, but there is nothing to tell it from, so no white ring;
 * and the room keeps its color and its lamp, and more of the shade on the car.
 */
const INDOORS = { signal: 0, wash: 0, rush: 0 };
const indoors = Object.fromEntries(Object.entries(INK_LOOKS).map(([k, v]) => [k, { ...v, ...INDOORS, clean: v.clean * 0.6 }]));
/** The look `id` names, outdoors or in the garage; null for `off`. */
export const inkLookFor = (id, inGarage) => (inGarage ? indoors : INK_LOOKS)[id] ?? null;

// World units one surface has to stand in front of the next for a line to go between them. A kerb is under
// the bottom of it and keeps only its crease; a car's body over the road is past the top.
const STEP_MIN = 0.35;
const STEP_FULL = 0.8;
// Change of slope (depth per unit across the screen) that is an edge of a box and not a rounded fender.
const BEND_MIN = 0.7;
const BEND_FULL = 1.4;
// How far out, in line widths, a pixel looks to find out that it is inside a lattice (`thin`, `gap`).
const LATTICE = 3;
const FLATTEN_TAPS = 8;
// Directions the traffic outline looks in, and how far past it the white or red ring goes.
const RING_TAPS = 10;
const SIGNAL_RING = 1.9;

const channels = (hex) => [1, 3, 5].map((c) => parseInt(hex.slice(c, c + 2), 16) / 255);

export function createInk({ frame, share, viewDepthAt, depthAt }) {
  const texel = uniform(new THREE.Vector2(1, 1));
  const size = uniform(new THREE.Vector2(1, 1));
  const origin = uniform(new THREE.Vector2());
  const dpr = uniform(1);
  const world = uniform(1);   // world units a texel covers
  const reach = uniform(1);   // the line's width, in whole texels
  const u = Object.fromEntries(Object.entries(DOTS).map(([k, v]) => [k, uniform(v)]));
  // Display values, straight off the palette: this runs on the finished frame.
  const ink = vec3(...channels(INK_BLACK));
  const depthMax = uniform(1);   // just short of the far plane, where only sky is
  const heavy = uniform(1);   // the traffic outline's reach, in texels
  const you = uniform(new THREE.Vector2(0.5, 0.5));
  const speed = uniform(0);
  const beat = uniform(0);
  const [mine, law] = [INK_SIGNALS.mine, INK_SIGNALS.law].map((hex) => vec3(...channels(hex)));
  // Whose, to the 8-bit step and no wider: a car under half a puff of smoke blends down through the police's
  // number and a rider's on its way to the city's zero, and wore specks of red.
  const isExactly = (k, kind) => step(abs(k.sub(kind)), 1 / 128);
  const isMover = (k) => step((INK.ground + INK.person) / 2, k);
  const isCard = (k) => isExactly(k, INK.card);
  const luma = (c) => dot(c, vec3(0.299, 0.587, 0.114));
  const chroma = (c) => vec2(c.r.sub(c.g), c.b.sub(c.r.add(c.g).mul(0.5)));

  /** The finished pixel `sharp` at `at`, inked. `z0` is its own depth, read by the caller. */
  const inked = (at, sharp, z0) => Fn(() => {
    const sky = step(0.9999, depthAt(at));
    const src = frame.sample(at).rgb.toVar();

    // Flat color: average the brushwork out of a surface, never across an edge or a change of paint, and
    // hand it on as a difference so the occlusion, the rim and the glow already in `sharp` stay in it.
    const sum = vec3(0).toVar();
    const n = float(1).toVar();
    for (let i = 0; i < FLATTEN_TAPS; i++) {
      const a = i * 2.39996;
      const r = Math.sqrt(i + 0.5) * 1.3;
      const offset = vec2(Math.cos(a) * r, Math.sin(a) * r).mul(dpr).mul(texel);
      const s = frame.sample(at.add(offset)).rgb.sub(src).toVar();
      const w = step(abs(viewDepthAt(at, offset).sub(z0)), 1.2).mul(step(length(s), 0.22)).toVar();
      sum.addAssign(s.mul(w));
      n.addAssign(w);
    }
    const soft = max(sharp.add(sum.div(n).mul(min(u.flat.mul(1.4), 1))), 0).toVar();
    const raw = luma(soft).toVar();
    soft.assign(pow(soft, vec3(float(1).div(u.gamma))));

    // ...then the light cut into five steps, soft-edged so a gradient does not band.
    const own = share.sample(at).b.toVar();
    const leaf = isCard(own).toVar();
    const bare = float(1).sub(leaf).toVar();
    const l = luma(soft).toVar();
    const lift = pow(max(l, 1e-4), 0.82).mul(u.steps).toVar();
    const cut = floor(lift).add(smoothstep(0.35, 0.65, fract(lift))).div(u.steps);
    const col = soft.mul(mix(l, cut, u.flat.mul(bare)).div(max(l, 0.004))).toVar();
    // How strongly colored the pixel is in the first place: the taxi, a rider's marker, a lit sign.
    const hi = max(max(src.r, src.g), src.b).toVar();
    const vivid = smoothstep(0.44, 0.68, hi.sub(min(min(src.r, src.g), src.b)).div(max(hi, 0.05))).mul(smoothstep(0.3, 0.55, hi)).toVar();
    col.assign(mix(vec3(luma(col)), col, u.pop.add(1)));
    // The city steps back toward gray paper. Strong color stays: the route and the discs on the road are paint
    // on scenery, and so are the shop signs.
    const me = isMover(own).toVar();
    const back = u.wash.mul(float(1).sub(me)).mul(float(1).sub(vivid)).mul(float(1).sub(sky));
    col.assign(mix(col, vec3(luma(col)).mul(0.72).add(0.2), back));
    // The dots: at 45 degrees, fatter the darker it is, and none where it is lit.
    const p = at.mul(size).sub(origin).div(u.cell.mul(dpr)).toVar();
    const turn = 6.28318 * Math.SQRT1_2;
    const cell = cos(p.x.add(p.y).mul(turn)).add(cos(p.x.sub(p.y).mul(turn))).mul(0.25).add(0.5);
    const shade = clamp(u.from.sub(raw).div(0.3), 0, 1).toVar();
    const fresh = me.mul(u.clean).toVar();
    const onGround = step((INK.card + INK.ground) / 2, own).mul(float(1).sub(me));
    const edge = float(2.2).div(u.cell.mul(dpr));
    const dotted = smoothstep(edge.negate(), edge, shade.mul(0.72).sub(float(1).sub(cell)));
    const spot = dotted.mul(smoothstep(0, 0.2, shade));
    const ground = float(1).sub(sky).toVar();
    col.assign(mix(col, mix(col.mul(0.42), ink, 0.25), spot.mul(u.dots).mul(bare).mul(float(1).sub(fresh)).mul(mix(1, u.road, onGround)).mul(0.85).mul(ground)));
    // Solid black where a drawing would just fill it in.
    col.assign(mix(col, ink, u.black.mul(bare).mul(float(1).sub(fresh)).mul(smoothstep(0.15, 0.08, l)).mul(ground)));

    // The lines.
    // Whole texels, from this texel's own middle. The depth is read unfiltered and the CRT screen bends `at`,
    // so a tap at a fraction of a texel rounded one way on this side and the other way on that, and the flat
    // road read as creased in rings across the picture.
    const middle = floor(at.mul(size)).add(0.5).mul(texel).toVar();
    const ring = (r) => {
      const d = texel.mul(r);
      return [vec2(d.x, 0), vec2(d.x.negate(), 0), vec2(0, d.y), vec2(0, d.y.negate())].map((o) => viewDepthAt(middle, o).sub(z0).toVar());
    };
    const [e, w, s, nn] = ring(reach);
    // Beside a leaf or a blade of grass that axis says nothing: both of its taps go, since one alone reads any
    // sloping ground as a crease.
    const hem = texel.mul(reach).toVar();
    const [se, sw, ss, sn] = [vec2(hem.x, 0), vec2(hem.x.negate(), 0), vec2(0, hem.y), vec2(0, hem.y.negate())].map((o) => share.sample(middle.add(o)).toVar());
    const flatX = float(1).sub(max(isCard(se.b), isCard(sw.b))).toVar();
    const flatY = float(1).sub(max(isCard(ss.b), isCard(sn.b))).toVar();
    // No line where the pixel and all four neighbors are sky, or land faded into it. One that is neither is enough:
    // a roof keeps the line that is drawn on the sky.
    const land = (k, dz) => float(1).sub(isExactly(k, INK.haze)).mul(step(z0.add(dz), depthMax));
    const seen = max(land(own, 0), max(max(land(se.b, e), land(sw.b, w)), max(land(ss.b, s), land(sn.b, nn))));
    const across = e.add(w).mul(flatX).toVar();
    const down = s.add(nn).mul(flatY).toVar();
    const stepped = smoothstep(STEP_MIN, STEP_FULL, max(across.negate(), down.negate()));
    const run = reach.mul(world);
    const bend = max(abs(across), abs(down)).div(run);
    // A bend past this many units is a step seen from the near side, and its line is on the far one.
    const crease = smoothstep(BEND_MIN, BEND_FULL, bend).mul(step(max(across, down), STEP_MIN));
    // Steelwork: inked in full, the train tracks, the crane and the railings close up into solid black. A gap
    // with something nearer on both sides, and a bar with nothing either side, take a fraction of the line.
    const [e3, w3, s3, n3] = ring(reach.mul(LATTICE));
    const gap = max(min(e3.negate(), w3.negate()), min(s3.negate(), n3.negate()));
    const thin = max(min(e3, w3), min(s3, n3));
    const open = float(1).sub(smoothstep(0.2, 0.5, gap).mul(0.65));
    const bar = float(1).sub(smoothstep(0.2, 0.5, thin).mul(0.8));
    // Paint against paint on one plane: the checker on the taxi, a sign's face.
    const q = texel.mul(reach);
    const paint = (o) => chroma(frame.sample(at.add(o)).rgb).sub(chroma(frame.sample(at.sub(o)).rgb));
    const painted = smoothstep(0.24, 0.42, max(length(paint(vec2(q.x, 0))).mul(flatX), length(paint(vec2(0, q.y))).mul(flatY))).mul(0.6);
    const inside = float(1).sub(isExactly(own, INK.outline));
    const line = max(stepped.mul(open), max(crease.mul(bar), painted.mul(min(open, bar))).mul(inside));
    const pen = mix(ink, col.mul(0.4), u.soft.mul(float(1).sub(me)));
    col.assign(mix(col, pen, clamp(line, 0, 1).mul(bare).mul(seen).mul(u.line).mul(mix(u.scenery, float(1).sub(fresh.mul(0.55)), me))));
    col.mulAssign(fresh.mul(0.3).add(1));

    // What drives, outlined from outside. A tap counts when it lands on something that is not this pixel's
    // own and is not standing behind it, so a car half hidden by a building is outlined only where it shows.
    If(u.traffic.greaterThan(0), () => {
      const near = float(0).toVar();
      const ringed = float(0).toVar();
      const police = float(0).toVar();
      const look = (r, into) => {
        for (let i = 0; i < RING_TAPS; i++) {
          const a = (i / RING_TAPS) * Math.PI * 2;
          const spotAt = middle.add(floor(vec2(Math.cos(a), Math.sin(a)).mul(r).add(0.5)).mul(texel)).toVar();
          const k = share.sample(spotAt).b.toVar();
          If(isMover(k).greaterThan(0.5), () => {
            const dz = viewDepthAt(spotAt, vec2(0, 0)).sub(z0);
            // Nor on another part of the same car: its hood stands well in front of its own far wheel.
            into(k, step(dz, mix(0.3, -0.6, me)).mul(max(float(1).sub(me), step(0.04, abs(k.sub(own))))).toVar());
          });
        }
      };
      const yours = (k) => max(step((INK.traffic + INK.taxi) / 2, k), isExactly(k, INK.person));
      const cop = (k) => isExactly(k, INK.cop);
      look(heavy.mul(0.45), (k, hit) => near.assign(max(near, hit)));
      look(heavy, (k, hit) => near.assign(max(near, hit)));
      If(u.signal.greaterThan(0), () => look(heavy.mul(SIGNAL_RING), (k, hit) => {
        ringed.assign(max(ringed, hit.mul(yours(k))));
        police.assign(max(police, hit.mul(cop(k))));
      }));
      col.assign(mix(col, mine, ringed.mul(u.signal)));
      col.assign(mix(col, law, police.mul(u.signal)));
      col.assign(mix(col, ink, near));
    });

    // Loco: strokes from the edge of the picture toward the taxi, redrawn twelve times a second as a page would.
    const from = at.sub(you).mul(vec2(size.x.div(size.y), 1)).toVar();
    const spoke = atan(from.y, from.x).mul(110 / 6.28318).toVar();
    const hash = fract(sin(floor(spoke).mul(12.9898).add(beat.mul(78.233))).mul(43758.5453)).toVar();
    // How far out in the picture, 1 at the middle of each edge: the strokes stay off the road ahead of you.
    const wedge = length(at.sub(0.5).mul(2)).sub(mix(0.78, 1.2, hash)).mul(0.9);
    const streak = step(0.45, hash).mul(smoothstep(0, 0.06, wedge.sub(abs(fract(spoke).sub(0.5)))));
    col.assign(mix(col, ink, streak.mul(u.rush).mul(speed)));
    return clamp(col, 0, 1);
  })();

  const o = new THREE.Vector3();
  return {
    inked,
    /** The frame's numbers, before it is drawn. `width` and `height` are the drawing buffer's. */
    update(look, camera, width, height, pixelRatio, scene = null) {
      for (const k in u) u[k].value = look[k];
      size.value.set(width, height);
      texel.value.set(1 / width, 1 / height);
      dpr.value = pixelRatio;
      reach.value = Math.max(1, Math.round(look.width * pixelRatio * 0.6));
      heavy.value = Math.max(2, look.traffic * pixelRatio);
      speed.value = scene?.rush ?? 0;
      beat.value = Math.floor((scene?.time ?? 0) * 12) % 97;
      if (scene) {
        o.set(scene.x, 0, scene.z).project(camera);
        you.value.set(o.x * 0.5 + 0.5, 0.5 - o.y * 0.5);
      }
      depthMax.value = (camera.far - camera.near) * 0.9999;
      world.value = (camera.right - camera.left) / camera.zoom / width;
      o.set(0, 0, 0).project(camera);
      origin.value.set((o.x * 0.5 + 0.5) * width, (0.5 - o.y * 0.5) * height);
    },
  };
}
