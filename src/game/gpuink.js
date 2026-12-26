/**
 * Comic-book ink over the finished frame: outlines, flatter color and dots in the shadows. **A preview**
 * (`?ink=classic` builds none of it), switched live by game/inkswitch.js.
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
 * The dots are fixed to the ground rather than the glass. The view never turns, so sliding their grid by where
 * the world's origin lands on screen is exact, and the tone does not swim as the camera follows the taxi.
 */
import * as THREE from 'three';
import { Fn, If, abs, clamp, cos, dot, float, floor, fract, length, max, min, mix, pow, smoothstep, step, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { INK_PRINTS } from '../palette.js';

/**
 * What a look can turn, all of it live. `line` how black, `width` in CSS pixels, `cell` the pattern's pitch in
 * CSS pixels; `dots` how dark the pattern prints and `hatch` 0 for dots, 1 for pen strokes; `from` the lightness
 * the pattern starts under. `flat` averages the brushwork out, `steps` cuts the light, `gamma` over 1 lifts it,
 * `contrast` spreads it about the middle and `black` fills the darks in. `pop` is color over or under what was
 * there (-1 is none), `press` how far the frame gives way to the look's own four `inks` from dark to light, and
 * `cool` pushes what was blue, the river above all, down to the darker inks. `keep` how much of a strong color (the taxi, a rider's green) comes back through both.
 */
const BASE = {
  line: 1, width: 1.1, dots: 0, hatch: 0, cell: 4.2, from: 0.37, flat: 0, steps: 5, gamma: 1, contrast: 1, black: 0, pop: 0, press: 0, cool: 0, keep: 0,
  inks: INK_PRINTS.plain,
};
export const INK_LOOKS = {
  lines: { ...BASE, line: 0.95, width: 1, pop: 0.12 },
  tone: { ...BASE, dots: 0.6, flat: 0.45, gamma: 1.14, black: 0.25, pop: 0.3 },
  comic: { ...BASE, width: 1.5, dots: 1, flat: 1, gamma: 1.3, black: 1, pop: 0.6 },
  // Black and bone, light cut hard in two, and nothing in color but what you are after.
  noir: { ...BASE, width: 1.5, flat: 1, steps: 3, gamma: 1.05, contrast: 1.9, black: 1, press: 1, keep: 1, dots: 0.9, hatch: 1, cell: 3.6, from: 0.5, inks: INK_PRINTS.noir },
  // Paper white and screentone, with a color page's wash under it.
  manga: { ...BASE, width: 1.6, flat: 1, steps: 4, gamma: 1.75, contrast: 1.35, black: 0.8, press: 0.82, keep: 1, dots: 0.85, cell: 3.4, from: 0.46, inks: INK_PRINTS.manga },
  // The European album: a thin even line, no pattern, clean flat pastels.
  clear: { ...BASE, width: 0.9, flat: 1, steps: 9, gamma: 1.95, contrast: 1, pop: 0.75, press: 0.22, keep: 1, inks: INK_PRINTS.clear },
  // Two drums of ink on cream paper, dots showing.
  riso: { ...BASE, line: 0.9, width: 1.2, flat: 1, steps: 4, gamma: 1.6, contrast: 1.2, press: 0.92, cool: 0.45, keep: 0.75, dots: 0.8, cell: 5, from: 0.5, inks: INK_PRINTS.riso },
  // Indigo, clay and rice paper, cut in few flat blocks.
  wood: { ...BASE, width: 1.7, flat: 1, steps: 4, gamma: 1.65, contrast: 1.15, press: 0.8, cool: 0.5, keep: 0.9, dots: 0.3, hatch: 1, cell: 5, from: 0.45, inks: INK_PRINTS.wood },
};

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

export function createInk({ frame, viewDepthAt, depthAt }) {
  const texel = uniform(new THREE.Vector2(1, 1));
  const size = uniform(new THREE.Vector2(1, 1));
  const origin = uniform(new THREE.Vector2());
  const dpr = uniform(1);
  const world = uniform(1);   // world units a texel covers
  const reach = uniform(1);   // the line's width, in whole texels
  const u = Object.fromEntries(Object.entries(BASE).filter(([k]) => k !== 'inks').map(([k, v]) => [k, uniform(v)]));
  // Display values, straight off the palette: this runs on the finished frame.
  const inks = INK_PRINTS.plain.map(() => uniform(new THREE.Vector3()));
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
    If(u.flat.greaterThan(0), () => {
      for (let i = 0; i < FLATTEN_TAPS; i++) {
        const a = i * 2.39996;
        const r = Math.sqrt(i + 0.5) * 1.3;
        const offset = vec2(Math.cos(a) * r, Math.sin(a) * r).mul(dpr).mul(texel);
        const s = frame.sample(at.add(offset)).rgb.sub(src).toVar();
        const w = step(abs(viewDepthAt(at, offset).sub(z0)), 1.2).mul(step(length(s), 0.22)).toVar();
        sum.addAssign(s.mul(w));
        n.addAssign(w);
      }
    });
    const soft = max(sharp.add(sum.div(n).mul(min(u.flat.mul(1.4), 1))), 0).toVar();
    const raw = luma(soft).toVar();
    soft.assign(pow(soft, vec3(float(1).div(u.gamma))));
    soft.assign(max(soft.sub(0.5).mul(u.contrast).add(0.5), 0));

    // ...then the light cut into five steps, soft-edged so a gradient does not band.
    const l = luma(soft).toVar();
    const lift = pow(max(l, 1e-4), 0.82).mul(u.steps).toVar();
    const cut = floor(lift).add(smoothstep(0.35, 0.65, fract(lift))).div(u.steps);
    const col = soft.mul(mix(l, cut, u.flat).div(max(l, 0.004))).toVar();
    // How strongly colored the pixel is in the first place: the taxi, a rider's marker, a lit sign.
    const hi = max(max(src.r, src.g), src.b).toVar();
    const vivid = smoothstep(0.44, 0.68, hi.sub(min(min(src.r, src.g), src.b)).div(max(hi, 0.05))).mul(smoothstep(0.3, 0.55, hi)).mul(u.keep).toVar();
    col.assign(mix(vec3(luma(col)), col, u.pop.add(1)));
    // The look's own inks, dark to light.
    const blue = smoothstep(0.08, 0.22, src.b.sub(src.r)).mul(u.cool);
    const g = clamp(luma(col).mul(float(1).sub(blue)), 0, 1).mul(3).toVar();
    const print = mix(mix(inks[0], inks[1], clamp(g, 0, 1)), mix(inks[2], inks[3], clamp(g.sub(2), 0, 1)), step(2, g)).toVar();
    print.assign(mix(print, mix(inks[1], inks[2], clamp(g.sub(1), 0, 1)), step(1, g).mul(step(g, 2))));
    col.assign(mix(col, print, u.press.mul(float(1).sub(vivid))));

    // The dots: at 45 degrees, fatter the darker it is, and none where it is lit.
    const p = at.mul(size).sub(origin).div(u.cell.mul(dpr)).toVar();
    const turn = 6.28318 * Math.SQRT1_2;
    const cell = cos(p.x.add(p.y).mul(turn)).add(cos(p.x.sub(p.y).mul(turn))).mul(0.25).add(0.5);
    const shade = clamp(u.from.sub(raw).div(0.3), 0, 1).toVar();
    const edge = float(2.2).div(u.cell.mul(dpr));
    const dotted = smoothstep(edge.negate(), edge, shade.mul(0.72).sub(float(1).sub(cell)));
    // Pen strokes: one way in half shade, crossed in full.
    const stroke = (along, much) => smoothstep(edge.negate(), edge, much.sub(cos(along.mul(6.28318)).mul(0.5).add(0.5)));
    const hatched = max(stroke(p.x.mul(0.5).add(p.y.mul(0.87)), shade.mul(0.55)), stroke(p.x.mul(0.5).sub(p.y.mul(0.87)), shade.mul(1.1).sub(0.6)));
    const spot = mix(dotted, hatched, u.hatch).mul(smoothstep(0, 0.2, shade));
    const ground = float(1).sub(sky).toVar();
    const ink = inks[0];
    col.assign(mix(col, mix(col.mul(0.42), ink, 0.25), spot.mul(u.dots).mul(0.85).mul(ground)));
    // Solid black where a drawing would just fill it in.
    col.assign(mix(col, ink, u.black.mul(smoothstep(0.15, 0.08, l)).mul(ground)));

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
    const across = e.add(w).toVar();
    const down = s.add(nn).toVar();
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
    const painted = smoothstep(0.24, 0.42, max(length(paint(vec2(q.x, 0))), length(paint(vec2(0, q.y))))).mul(0.6);
    const line = max(max(stepped.mul(open), crease.mul(bar)), painted.mul(min(open, bar)));
    return clamp(mix(col, ink, clamp(line, 0, 1).mul(u.line)), 0, 1);
  })();

  const o = new THREE.Vector3();
  return {
    inked,
    /** The frame's numbers, before it is drawn. `width` and `height` are the drawing buffer's. */
    update(look, camera, width, height, pixelRatio) {
      for (const k in u) u[k].value = look[k];
      look.inks.forEach((hex, i) => inks[i].value.fromArray([1, 3, 5].map((c) => parseInt(hex.slice(c, c + 2), 16) / 255)));
      size.value.set(width, height);
      texel.value.set(1 / width, 1 / height);
      dpr.value = pixelRatio;
      reach.value = Math.max(1, Math.round(look.width * pixelRatio * 0.6));
      world.value = (camera.right - camera.left) / camera.zoom / width;
      o.set(0, 0, 0).project(camera);
      origin.value.set((o.x * 0.5 + 0.5) * width, (0.5 - o.y * 0.5) * height);
    },
  };
}
