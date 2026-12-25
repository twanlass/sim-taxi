// The worn paint on the garage's taxi: scrapes along the panels and chips knocked off their edges.
//
// The street says the same thing with whole 9 cm cells of bare steel (geometry/taxiscratches.js), sized
// for a car 31 pixels long. On the lift the car is ten times that. Every cell round a corner was bare, no
// yellow was left between them, and pale steel under the warm spotlight read as a cream panel (Tyler,
// 2026-12-24: "the scratched paint isn't reading"). So up close most of a panel stays yellow, the steel is
// darker than the paint, and every mark has a thin dark edge to stand on.
//
// All in the car's own space, a panel at a time: (along, up) on the flanks, (across, up) on the nose and tail.
import * as THREE from 'three';
import { color } from '../palette.js';

const f = (n) => n.toFixed(3);

// Bundles of parallel scratches: [along, up, half length, half height, tilt, the wear it shows from].
// The flank's miss the wheel arches (0.645 round x = +-0.985, y = 0.6), and the ends' miss the lamps.
const FLANK = [
  [0.02, 1.13, 0.56, 0.1, -0.07, 0.15],
  [1.2, 1.37, 0.4, 0.075, 0.06, 0.05],
  [-1.25, 1.36, 0.36, 0.085, -0.09, 0.1],
  [0.12, 0.84, 0.3, 0.06, 0.1, 0.45],
];
const ENDS = [
  [0.6, 0.84, 0.24, 0.05, 0.16, 0.1],
  [-0.55, 0.88, 0.26, 0.045, -0.12, 0.3],
];

const bundle = ([x, y, l, h, tilt, from], i) => `s = max(s, scrape(q - vec2(${f(x)}, ${f(y)}), vec2(${f(l)}, ${f(h)}), ${f(tilt)}, ${f(i * 7.3 + 1)} + side, ${f(from)}));`;

const DECLS = /* glsl */ `
uniform float uWorn;
uniform vec3 uScrapeSteel, uScrapeEdge;
float sHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
float sWave(float x) { float i = floor(x), t = fract(x); return mix(sHash(vec2(i, 3.7)), sHash(vec2(i + 1.0, 3.7)), t); }
// How far inside a mark this is, in car units: over 0 is bare steel.
float scrape(vec2 p, vec2 size, float tilt, float seed, float from) {
	float on = clamp((uWorn - from) / 0.35, 0.0, 1.0);
	if (on <= 0.0) return -1.0;
	p.y -= p.x * tilt + 0.012 * (sWave(p.x * 5.0 + seed) - 0.5);
	float pitch = 0.042, row = floor(p.y / pitch), best = -1.0;
	for (int k = -1; k <= 1; k++) {
		float r = row + float(k), c = (r + 0.5) * pitch, a = sHash(vec2(r, seed)), b = sHash(vec2(seed, r + 9.0));
		float edge = 1.0 - abs(c) / size.y;
		if (edge <= 0.0) continue;
		// Each one starts and stops where it likes, thick where it bit and drawn out to nothing at the end.
		float mid = (a - 0.5) * size.x * 0.7, reach = size.x * (0.35 + 0.65 * b) * on, u = (p.x - mid) / reach;
		if (abs(u) >= 1.0) continue;
		float bite = (u < -0.7 ? (u + 1.0) / 0.3 : (1.0 - u) / 1.7) * (0.65 + 0.7 * sWave(p.x * 23.0 + r * 5.0));
		best = max(best, (0.006 + 0.011 * a) * bite * (0.6 + 0.4 * edge) * 1.5 - abs(p.y - c - (b - 0.5) * 0.012));
	}
	return best;
}
// Chips with straight sides: cells of a jittered grid, each one either gone or not.
float chips(vec2 p, float seed, float share) {
	vec2 g = floor(p), o = fract(p), near = vec2(0.0), id = vec2(0.0); float d1 = 9.0;
	for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
		vec2 c = vec2(i, j), r = c + 0.15 + 0.7 * vec2(sHash(g + c + seed), sHash(g + c + seed + 17.0)) - o;
		if (dot(r, r) < d1) { d1 = dot(r, r); near = r; id = g + c; }
	}
	if (sHash(id + seed + 5.0) > share) return -1.0;
	float gap = 9.0;
	for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
		vec2 c = floor(p) + vec2(i, j);
		if (c == id) continue;
		vec2 r = c - g + 0.15 + 0.7 * vec2(sHash(c + seed), sHash(c + seed + 17.0)) - o;
		gap = min(gap, dot(0.5 * (near + r), normalize(r - near)));
	}
	return gap;
}
`;

const FRAGMENT = /* glsl */ `
	if (uWorn > 0.0 && gIsPaint > 0.5) {
		vec3 face = abs(normalize(cross(dFdx(vChipObj), dFdy(vChipObj))));
		float s = -1.0, side;
		vec2 q;
		if (face.y < 0.75) {
			if (face.z > face.x) {
				side = vChipObj.z > 0.0 ? 0.0 : 31.0;
				q = vChipObj.xy;
				${FLANK.map(bundle).join('\n\t\t\t\t')}
			} else {
				side = vChipObj.x > 0.0 ? 53.0 : 71.0;
				q = vChipObj.zy;
				${ENDS.map(bundle).join('\n\t\t\t\t')}
			}
			// Chips keep to where a panel gets knocked: the body's corners, the sill and the lips of the arches.
			vec2 a = vec2(abs(vChipObj.x) - 0.985, vChipObj.y - 0.6);
			float corner = max(0.0, length(max(vec2(0.0), vec2(1.74, 0.89) - abs(vChipObj.xz))));
			float knock = min(min(corner, 0.6 * max(0.0, vChipObj.y - 0.7)), face.z > face.x ? 1.6 * abs(length(a) - 0.645) : 9.0);
			if (vChipObj.y < 1.5) s = max(s, 0.055 * chips(q / 0.055, side, 0.5 * uWorn * smoothstep(0.11, 0.0, knock)) - 0.007);
		}
		float w = max(fwidth(s), 1e-4);
		diffuseColor.rgb = mix(diffuseColor.rgb, uScrapeEdge * diffuse, s > -0.5 ? smoothstep(-0.009 - w, -0.009 + w, s) : 0.0);
		float steel = s > -0.5 ? smoothstep(-w, w, s) : 0.0;
		diffuseColor.rgb = mix(diffuseColor.rgb, uScrapeSteel * diffuse, steel);
		if (steel > 0.5) gIsPaint = 0.0;
	}
`;

/** Scrape `material`, the taxi shell's. Returns the setter: 0 is fresh paint, 1 is as worn as it gets. */
export function scrapePaint(material) {
  const worn = { value: 0 };
  const was = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}|scrapes`;
  material.onBeforeCompile = (shader, renderer) => {
    was.call(material, shader, renderer);
    Object.assign(shader.uniforms, {
      uWorn: worn, uScrapeSteel: { value: color('scrapeSteel') }, uScrapeEdge: { value: color('scrapeEdge') },
    });
    // `vChipObj`, where this is on the car, comes with the street's own chips.
    for (const hook of ['varying vec3 vChipObj;', '#include <alphamap_fragment>', 'float gIsPaint;']) {
      if (!shader.fragmentShader.includes(hook)) throw new Error(`scrapes: ${hook}`);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('varying vec3 vChipObj;', `varying vec3 vChipObj;\n${DECLS}`)
      .replace('#include <alphamap_fragment>', `${FRAGMENT}\n#include <alphamap_fragment>`);
  };
  return (v) => { worn.value = THREE.MathUtils.clamp(v, 0, 1); };
}
