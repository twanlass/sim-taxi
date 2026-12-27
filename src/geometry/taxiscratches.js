import * as THREE from 'three';
import {
  abs, clamp, diffuseColor, dot, float, floor, fract, length, max, mix, positionGeometry, smoothstep, step, uniform,
  varying, vec2, vec3, vertexColor,
} from 'three/tsl';
import { color } from '../palette.js';
import { BODY_TOP, HOOD_HINGE_X, BOOT_HINGE_X } from './damage.js';

// The taxi's paint, chipped down to the metal (the default; `?taxidamage=classic` for the old
// multiply toward `taxiGrime`). Tyler, 2026-10-21: the tint "is not reading" — a dulled yellow is
// still a yellow car, and with nothing beside it to compare against the eye takes it for the light.
//
// It is a patch on the paint's own shader, not geometry laid over it. The first cut was geometry:
// several hundred little cell boxes merged onto the shell and each lid, hidden by collapsing their
// vertices. It worked, but it was a second skin, and every panel the damage moves needed a copy of
// it (a lid swung up carried its own set). Tyler's read (2026-10-21) was that this is a property of
// the paint, so the paint should say it — and in the shader a lid is chipped because its material
// is, the wreck is chipped because it is the same material, and the crash replay draws it because
// it draws that material.
//
// Each fragment finds the voxel it is in — a CELL grid in the car's own space — and scores that
// voxel: coarse value noise sampled at the voxel's centre, so a whole cell is in or out together
// (the voxel look), plus its distance to the nearest corner, so chips open from the corners and work
// inward. Under the wear threshold it shows bare steel. The wear is one value per corner, blended
// across the car, so the struck corner chips and the far end stays clean.
//
// There was a primer ring round each chip, a band just above the threshold: dark grey first, which
// read as a second copy of the livery's chequer, then red oxide, which Tyler cut (2026-10-21) as
// reading like noise. Bare steel alone is the risk that ring was there for — it is about as light as
// the yellow, so at play zoom it can pass for a glint — and the plain version is the call.
//
// Only the ends chip (Tyler, 2026-10-25: chips on the roof did not read as a car that had been in
// a scrape). A voxel chips only below the deck line (BODY_TOP — the top of the wings, under the
// lids) and only fore of the bonnet's hinge or aft of the boot's: bumpers, wings and the corners of
// the body between them. So the roof, the doors, the bonnet and the boot lid stay painted however
// worn the car is, and the panel seams are where the chips stop. `?taxichips=classic` lets every
// painted voxel chip, as it did before.
//
// Only paint chips. The test is the vertex colour — the taxi's yellow (high red, almost no blue) —
// so the glass, chrome, chequer cells, tyres and wheel wells that share the shell's material are
// left alone without a flag on any of them.

const CELL = 0.09;
// Off the cell grid by a fraction of a cell, so no panel the car is built from lies exactly on a cell
// boundary — the roof's top (2.07) is 23.0 cells up, and a face on a boundary flickers between two.
const GRID_SHIFT = 0.013;
// The noise's own scale: about one chip across.
const BLOB = 0.22;
// How much of the score is the noise and how much the distance to a corner (normalised so the car's
// middle is about 1). More distance and the chips march in from the corners in a front; more noise
// and they scatter.
const NOISE_SHARE = 0.6;
// A fully worn corner shows steel up to this score. 0.68 rather than 0.64 to give back the footprint
// the primer band used to add round each chip.
const WEAR_REACH = 0.68;

const f = (n) => n.toFixed(3);

const CLASSIC_CHIPS = typeof location !== 'undefined'
  && new URLSearchParams(location.search).get('taxichips') === 'classic';
// Where a voxel may chip, tested at its centre in the car's own space (see above). Half a cell under
// the deck so the top row of the wing — which shares its cells with the lids' undersides — is out.
const CHIP_BAND = CLASSIC_CHIPS ? '1.0' : /* glsl */ `step(cCell.y, ${f(BODY_TOP - CELL / 2)})
			* max(step(${f(HOOD_HINGE_X)}, cCell.x), step(cCell.x, ${f(BOOT_HINGE_X)}))`;

const CHIP_DECLS = /* glsl */ `
varying vec3 vChipObj;
uniform vec4 uChipWear;
uniform vec3 uChipMetal;
float chipHash(vec3 p) {
	p = fract(p * vec3(0.1031, 0.1030, 0.0973));
	p += dot(p, p.yxz + 33.33);
	return fract((p.x + p.y) * p.z);
}
float chipNoise(vec3 p) {
	vec3 i = floor(p);
	vec3 w = fract(p);
	w = w * w * (3.0 - 2.0 * w);
	return mix(
		mix(mix(chipHash(i), chipHash(i + vec3(1, 0, 0)), w.x),
			mix(chipHash(i + vec3(0, 1, 0)), chipHash(i + vec3(1, 1, 0)), w.x), w.y),
		mix(mix(chipHash(i + vec3(0, 0, 1)), chipHash(i + vec3(1, 0, 1)), w.x),
			mix(chipHash(i + vec3(0, 1, 1)), chipHash(i + vec3(1, 1, 1)), w.x), w.y), w.z);
}
`;

// After the colour (and, on a glossy material, after its finish is read), before any light. The
// corner term is the distance in plan from the voxel to the car's nearest corner (1.7, 0.85), over
// 1.9 so the middle of the car is about 1.
const CHIP_FRAGMENT = /* glsl */ `
	{
		vec3 cCell = (floor((vChipObj + ${f(GRID_SHIFT)}) / ${f(CELL)}) + 0.5) * ${f(CELL)};
		float cN = chipNoise(cCell / ${f(BLOB)});
		float cCorner = clamp(length(abs(cCell.xz) - vec2(1.7, 0.85)) / 1.9, 0.0, 1.0);
		float cScore = ${f(NOISE_SHARE)} * cN + ${f(1 - NOISE_SHARE)} * cCorner;
		// Wear by corner (x nose right, y nose left, z tail right, w tail left), blended across.
		float cFx = smoothstep(-0.7, 0.7, cCell.x);
		float cFz = smoothstep(-0.45, 0.45, cCell.z);
		float cW = mix(mix(uChipWear.w, uChipWear.z, cFz), mix(uChipWear.y, uChipWear.x, cFz), cFx)
			* ${f(WEAR_REACH)};
		// The taxi's yellow and nothing else: high red, next to no blue.
		float cPaint = step(0.45, vColor.r) * step(vColor.b, 0.25 * vColor.r);
		float cBand = ${CHIP_BAND};
		if (cPaint > 0.5 && cBand > 0.5 && cScore < cW) {
			// Times diffuse, so a wreck's scorch (a multiply on the material colour) darkens it too.
			diffuseColor.rgb = uChipMetal * diffuse;
			__CHIP_FINISH__
		}
	}
`;

// CHIP_DECLS' hash and noise, and CHIP_FRAGMENT, as nodes: the same arithmetic, so the same voxels
// chip on both renderers. WebGPURenderer never calls `onBeforeCompile`, and says nothing about it, so
// until this twin (2026-12-26) the taxi on the default renderer never chipped at all.
const chipHashNode = (at) => {
  const p = fract(at.mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  p.addAssign(dot(p, p.yxz.add(33.33)));
  return fract(p.x.add(p.y).mul(p.z));
};
const chipNoiseNode = (p) => {
  const i = floor(p).toVar();
  const t = fract(p).toVar();
  const w = t.mul(t).mul(float(3).sub(t.mul(2))).toVar();
  const at = (x, y, z) => chipHashNode(i.add(vec3(x, y, z)));
  return mix(
    mix(mix(at(0, 0, 0), at(1, 0, 0), w.x), mix(at(0, 1, 0), at(1, 1, 0), w.x), w.y),
    mix(mix(at(0, 0, 1), at(1, 0, 1), w.x), mix(at(0, 1, 1), at(1, 1, 1), w.x), w.y), w.z);
};

/**
 * Chip the fragment's diffuse colour (util/gpumaterial.js calls it, `chipDiffuse`) and answer 1 where
 * it did. The three uniforms are read off the material being drawn, not captured: the shell and both
 * lids share one build of the nodes and differ in their offset.
 */
function chipNodes({ geometry }) {
  if (!geometry.hasAttribute('color')) return float(0);
  const own = (start, read) => uniform(start).onObjectUpdate(({ material }) => read(material));
  const wear = own(new THREE.Vector4(), (m) => m.chips.wear.value);
  const offset = own(new THREE.Vector3(), (m) => m.chips.offset);
  const diffuse = own(new THREE.Color(), (m) => m.color);
  const metal = color('taxiBareMetal');

  const cell = floor(varying(positionGeometry).add(offset).add(GRID_SHIFT).div(CELL)).add(0.5).mul(CELL).toVar();
  const corner = clamp(length(abs(cell.xz).sub(vec2(1.7, 0.85))).div(1.9), 0, 1);
  const score = chipNoiseNode(cell.div(BLOB)).mul(NOISE_SHARE).add(corner.mul(1 - NOISE_SHARE)).toVar();
  const fx = smoothstep(-0.7, 0.7, cell.x);
  const fz = smoothstep(-0.45, 0.45, cell.z).toVar();
  const worn = mix(mix(wear.w, wear.z, fz), mix(wear.y, wear.x, fz), fx).mul(WEAR_REACH).toVar();
  const paint = vertexColor();
  const yellow = step(0.45, paint.r).mul(step(paint.b, paint.r.mul(0.25)));
  const band = CLASSIC_CHIPS ? float(1) : step(cell.y, BODY_TOP - CELL / 2)
    .mul(max(step(HOOD_HINGE_X, cell.x), step(cell.x, BOOT_HINGE_X)));
  // `score < worn`, strictly: at no wear at all a corner's score can be 0 too.
  const chipped = yellow.mul(band).mul(float(1).sub(step(worn, score))).toVar();
  diffuseColor.rgb.assign(mix(diffuseColor.rgb, vec3(metal.r, metal.g, metal.b).mul(diffuse), chipped));
  return chipped;
}

/**
 * Chip `material` — a `propMaterial()` on the taxi — off the shared `wear` uniform. `offset` takes
 * this mesh's own space to the car's: zero on the shell, the hinge's position on a lid, so a lid
 * wears the chips its panel had when it was shut.
 */
function chip(material, wear, offset) {
  if (material.isNodeMaterial) {
    material.chips = { key: `chips${CLASSIC_CHIPS ? '-classic' : ''}`, paint: chipNodes, wear, offset };
    return;
  }
  const base = material.onBeforeCompile;
  const baseKey = material.customProgramCacheKey;
  const uniforms = {
    uChipWear: wear,
    uChipOffset: { value: offset },
    uChipMetal: { value: color('taxiBareMetal') },
  };
  material.onBeforeCompile = (shader, renderer) => {
    base.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vChipObj;
uniform vec3 uChipOffset;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
	vChipObj = transformed + uChipOffset;`);
    // On a glossy material a chip is metal, not paint: no clear coat on it.
    const glossy = shader.fragmentShader.includes('float gIsPaint;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
${CHIP_DECLS}`)
      .replace('#include <alphamap_fragment>', `${CHIP_FRAGMENT.replace('__CHIP_FINISH__',
        glossy ? 'gIsPaint = 0.0;' : '')}
#include <alphamap_fragment>`);
    // Never a blind replace (CLAUDE.md): a hook that matched nothing is a clean car and no error.
    if (!shader.vertexShader.includes('vChipObj = transformed')) throw new Error('chips: vertex hook missed');
    if (!shader.fragmentShader.includes('cScore < cW')) throw new Error('chips: fragment hook missed');
  };
  // A promise about source: every chipped material compiles the same patch over its own base.
  material.customProgramCacheKey = () => `${baseKey.call(material)}-chips${CLASSIC_CHIPS ? '-classic' : ''}`;
}

/**
 * Chip the taxi's paint: the shell's material and each lid's, all off one wear uniform, so the wreck
 * and any replay of it draw the same chips. Driven by game/taxidamage.js through `buildDamage`.
 */
export function chipPaint({ shell, hood, boot, hoodX = HOOD_HINGE_X, bootX = BOOT_HINGE_X }) {
  // All four set: a bare `Vector4()` is (0, 0, 0, 1), which is the tail-left corner fully worn on
  // any taxi nothing has called `reset()` on yet — the app icon rendered it as a bare-steel roof.
  const wear = { value: new THREE.Vector4(0, 0, 0, 0) };
  chip(shell, wear, new THREE.Vector3());
  chip(hood, wear, new THREE.Vector3(hoodX, BODY_TOP, 0));
  chip(boot, wear, new THREE.Vector3(bootX, BODY_TOP, 0));
  return {
    /** Wear by corner, a Map of `${end},${side}` → 0..1. */
    setWear(levels) {
      wear.value.set(levels.get('1,1') ?? 0, levels.get('1,-1') ?? 0,
        levels.get('-1,1') ?? 0, levels.get('-1,-1') ?? 0);
    },
    /** For the headless check: the wear at one corner as it stands. */
    wearAt: (end, side) => wear.value.getComponent((end > 0 ? 0 : 2) + (side > 0 ? 0 : 1)),
    materials: [shell, hood, boot],
  };
}
