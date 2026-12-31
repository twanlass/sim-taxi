import * as THREE from 'three';
import { BIG_CITY, HALF_SPAN_X, HALF_SPAN_Z, HALF_ROAD } from '../city/grid.js';
import { unlitMaterial } from '../util/geo.js';
import { FOG_MAP_SPAN, drawFogMap, fogCurve, fogMap, outsideOf } from './fogline.js';

// --- The fog of war round the island -------------------------------------------------------------
//
// A bank of soft white fog wrapped round the city, the way an RTS hides the map you have not
// explored: the ring road runs along its inner edge, and past it there is no coast, no sky and no
// end to the ground — only fog, with the roofs of the outermost buildings standing up out of it. It
// hides where the island stops and leaves the question of what is out there open, which is the
// point (Tyler, 2026-10-17: "gives the illusion you could unlock more city later").
//
// **It is a fog term, not a mesh laid over the city.** A sheet of translucent fog geometry would be
// the obvious build and costs the one thing a phone has least of: full-screen overdraw, once per
// layer, every frame. This instead adds a second term to three's own fog chunk, so every material
// that already wears the scene's haze also mixes toward the fog by where it stands on the *map*:
// ShaderChunk is patched once at import, before anything compiles, so there is no per-material
// patch to forget and no `customProgramCacheKey` to keep honest — every program simply has it.
// Materials with `fog: false` (the sky dome, the HUD-like markers) are untouched, because the whole
// term lives inside three's own `USE_FOG` guard.
//
// The shape is a signed distance to a line round the city (game/fogline.js), roughened
// by drifting, self-warping value noise so the edge billows and moves rather than reading as a
// vignette (see `FOG_DRIFT`). The
// distance is measured **minus the fragment's height**, so the bank has a sloped top: a roof eight
// units up needs to stand eight units further out before the fog takes it, and the outermost
// buildings come up out of it rather than being washed flat with their own pavement.
//
// The ground beyond the island is a floor (`createEdgeFogFloor`) that the fog takes completely. It
// sits below the river's bed so it can never cover the channel, and it is what stands in for the
// sky everywhere past the coast — without it the fog would be a white rim with sky behind it, which
// is the old feathered edge in a different colour.
//
// Off on `?city=big` — the bigger map is the "unlocked" city, so it keeps its harbor, shores and
// horizon in view — and off with `?edgefog=classic` (`EDGEFOG=classic` headless), which brings back
// the island fading into the sky.

const CLASSIC = typeof location !== 'undefined'
  ? new URLSearchParams(location.search).get('edgefog') === 'classic'
  : globalThis.process?.env?.EDGEFOG === 'classic';

export const EDGE_FOG = !BIG_CITY && !CLASSIC;

const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
/**
 * `?fogshade=classic` (`FOGSHADE=classic` headless): the bank as it was before it had weather in it
 * — one colour, its billows only a shade brighter at the crests. See `FOG_SHADE` below.
 */
export const FOG_SHADE = (params ? params.get('fogshade') : globalThis.process?.env?.FOGSHADE) !== 'classic';
/**
 * **The early-out on WebGPU** (`?fogcost=classic`, `FOGCOST=classic` headless, puts it back the way
 * the port had it). The GLSL below has always skipped the bank's noise for a fragment inside
 * `FOG_START`, which is exact (see the comment on it) and is most of the screen at play zoom. The
 * WebGPU port (game/gpufog.js) wrote the same term as a straight run of nodes ending in a `select`,
 * so every fogged fragment on screen — the whole city, not the rim — evaluated the five
 * self-warping noise reads, both curves and the linear-light mix, and then multiplied the answer by
 * zero. On an iPhone 16 Pro, fill-bound, `?edgefog=classic` took a GPU-bound frame from ~36 ms to
 * 27 ms (2026-12-05), a quarter of the frame for a fog the player only sees round the edge. With
 * the branch the node fog does what the chunk does: a real `If`, which a GPU skips for a whole
 * region of fragments that fail it together, and the pixels are the same (the term it skips is the
 * one that came out multiplied by zero). WebGL is unaffected either way.
 *
 * Measured 2026-12-06 with tools/gputime.mjs on an Apple M5 (shot 0, play zoom, 390 × 844 at 2x,
 * medians of three rounds): the bank cost 0.53 ms a frame unconditional and 0.14 ms behind the
 * branch (1.875 against 2.266 and 1.732 with no bank) — three quarters of it gone. Stills of shots 0,
 * 11 and 17, new against classic: at most 1/255 on any channel, on 0.3–0.5% of pixels, all of them
 * inside the city where the classic path round-tripped the colour through linear for a mix of 0.
 */
export const FOG_COST = (params ? params.get('fogcost') : globalThis.process?.env?.FOGCOST) !== 'classic';

/** The rectangle the fog is measured from: the outer kerb of the ring road, on each axis. */
export const FOG_HALF_X = HALF_SPAN_X + HALF_ROAD;
export const FOG_HALF_Z = HALF_SPAN_Z + HALF_ROAD;
/** Its corner radius — round enough that the corners read as a bank and not as a frame. */
export const FOG_RADIUS = 14;
/**
 * Where the ramp starts and ends, in units past that kerb (negative is inside it), before the
 * billows push it outward.
 *
 * It starts a unit **inside** the kerb so the ring road's outer lane carries a breath of it — a fog
 * that begins exactly where the road ends draws the road's edge as its own edge, which is the line
 * this is meant to hide.
 */
export const FOG_START = -1;
export const FOG_END = 7;
/*
 * **The mix is in linear light, not display values** (the FOG_MIX_LINEAR the shaders mention). Fog
 * is light scattered in front of the ground, so it adds the way light adds; mixed on display values
 * the ramp from asphalt (75/255) to the bank (~235) spent most of its width in a dark olive grey —
 * half way across it read 155, against 190 in linear — and that grey is what made the coast look
 * like the road had a blurred drop shadow under it. Measured on the south coast at zoom 52: the same
 * ramp, the same billows, and the dark lip gone. Only the bank's own term; the distance haze above it
 * keeps mixing as it always has, because every haze colour in the game was picked against that.
 */
/**
 * How far the noise pushes the edge **outward**, in world units. Outward only, and that is a
 * gameplay rule rather than a look: the first cut billowed ±7 either way, and on the near (south
 * and east) side a hollow in the noise rolled the bank right across the ring road the taxi drives.
 * Pushing one way keeps `FOG_START` a hard limit on how far in the fog can ever reach.
 */
export const FOG_BILLOW = 8;
/** How much a unit of height pushes the bank back: 1 = a 45° slope off the ground. */
export const FOG_SLOPE = 1.1;
/**
 * The motion, in world units per second. Three layers and none of them is the edge sliding sideways.
 *
 * The first cut drifted one noise field along one heading at 0.6 u/s, and a translated texture reads
 * as exactly that: a pattern on a conveyor, the same billow shapes going past. Tyler asked for it to
 * "feel organic and have some motion". So the big billows and the fine ones drift on headings ~100°
 * apart and at different speeds — their sum keeps re-forming instead of repeating — and both are read
 * through a slow **warp field** that itself drifts (`FOG_WARP`), which is what makes a billow swell,
 * curl and pinch off rather than travel. The warp is the part that reads as alive; the drift is what
 * keeps it from settling.
 */
export const FOG_DRIFT = [1.1, 0.45];
export const FOG_DRIFT_FINE = [-0.9, 1.4];
/** How far the warp field can bend the billows (world units), and how fast the warp itself moves. */
export const FOG_WARP = 16;
export const FOG_WARP_SPEED = 0.6;
/**
 * **The bank's weather** (Tyler, 2026-11-24: the fog "reads as just pure white"). The first bank
 * shaded its billows by height alone, crests 0.2 brighter than hollows, which on a colour already
 * 45% of the way to white is a range of about 12/255 — at phone zoom, a flat sheet. Three things
 * now, all off the noise the bank already computes plus **one** extra read:
 *
 * - **Sunlit and shadowed sides.** The coarse billow field is read a second time a step towards the
 *   sun (`FOG_LIGHT_STEP`, in that field's own units), and where it climbs that way the fragment is
 *   on a billow's shadowed flank: the cheap one-sample version of how a cloud renderer lights a
 *   density field. The step follows the real sun (`setEdgeFogSun`), so the lit sides agree with the
 *   city's shadows and swing round with the day; at night the strength goes to zero and the bank
 *   goes back to plain billows rather than being lit by a sun that has set.
 * - **Warm lit, cool shade.** Multiplied into the fog's own colour rather than mixed toward fixed
 *   colours, so a dusk or night fog keeps its own hue and only gains the relief. The shade is a
 *   blue-lavender, the light a cream; the mean stays within a few levels of the old flat colour,
 *   which matters to the marketing site (its page colour is this fog's).
 * - **Regions.** The warp field — two reads at ~45-unit scale that were only ever used to bend the
 *   billows — tints whole stretches of the bank a touch warmer or cooler, so it is not the same
 *   white all the way round the island. Free: those values were already computed.
 *
 * Costs one value-noise read on fogged fragments only (inside `FOG_START` the term early-outs, as
 * before).
 */
export const FOG_LIGHT_STEP = 0.35;
export const FOG_LIGHT_GAIN = 1.7;
/**
 * **The bank's near edge is not shaded** (Tyler, 2026-11-25: "this awkward seam between the end of
 * the pavement road and the clouds"). The edge is an iso-line of the same noise the shading reads,
 * pushed out where the billow value is high — so stepping from the edge towards a sun in the north
 * always climbs it, and the whole south rim of the bank, the side the camera looks at, came out on
 * a shadowed flank. A lavender band hugging the coast, under the dark-to-white ramp: it read as the
 * road casting a soft shadow onto the cloud. The shading now fades in over `FOG_SHADE_IN` units past
 * `FOG_END` and the rim sits at `FOG_RIM_LIT` (0.5 is neutral; a touch over, so the edge reads as a
 * sunlit cloud top rather than as a grey one).
 */
export const FOG_RIM_LIT = 0.6;
export const FOG_SHADE_IN = 12;
/** The two ends of the light ramp, multiplied into the fog colour. */
export const FOG_SHADE_LIT = [1.04, 1.02, 0.97];
export const FOG_SHADE_DARK = [0.85, 0.88, 0.95];
/** The regional tint's two ends, picked between by the warp field. */
export const FOG_REGION_COOL = [0.97, 0.98, 1.03];
export const FOG_REGION_WARM = [1.03, 1.0, 0.96];
/** The crest-to-hollow brightness range: base + span × billow. Classic was 0.86 + 0.2. */
export const FOG_BODY = [0.84, 0.24];

/**
 * **The billows are read where the fragment's sightline meets the ground, not under the fragment.**
 * The noise is a pattern on the map, and in solid fog the pattern is all there is to see — so two
 * surfaces at different heights side by side on screen each showed the pattern at *their own* x and
 * z, and the seam between the two patterns drew the outline of whatever was buried. The river mouth
 * is where it showed (Tyler, 2026-11-27, "can we better fade out the river mesh?"): the floor sits
 * 6 under the ground and the water 2, and under this camera a unit of drop moves a point 1.09 units
 * along both x and z, so the floor beside the channel read the billows 4.3 units diagonally away from
 * the water beside it. The channel's end, walls and railings stayed as a pale rectangle in the
 * clouds, fully fogged and still visible. Sliding every fragment along the view ray to y = 0 first
 * makes the pattern a property of the screen pixel, so a buried thing is fog-coloured *and*
 * fog-patterned. Ground at y = 0 reads exactly what it always did; the floor reads a constant shift
 * of its old pattern, which is the same pattern. The distance to the kerb (`efd`) and the height
 * slope (`FOG_SLOPE`) still use the true position, so the bank's shape is unchanged.
 */
/*
 * **FOG_BURIED: below the ground, and for the shading everywhere, the distance is measured there
 * too.** Moving the billows to the sightline left the bank's *shape* — how far a fragment is past
 * the kerb — on the fragment's own x and z, and for anything below the ground that is a different
 * place from the ground beside it on screen: the channel's water sits 2 down and the floor 6, so
 * each read the kerb 2.2 and 6.5 units diagonally further from the camera than the bank it shows
 * through. Two things followed, and both drew seams (Tyler, 2026-11-29, "not quite fading out the
 * meshes from the river, and some seams … from the edge of the road in the clouds"). The water and
 * walls at the west mouth fogged harder than the banks beside them, and — the bright part — the
 * bank's lit and shaded sides fade in by distance (`FOG_SHADE_IN`), so the channel and the floor
 * showing past the asphalt's skirt were already wearing full weather where the ground next to them
 * still wore the plain rim: a white band down the river into the clouds, and a hard edge along the
 * end of the road. So a fragment below y = 0 measures its distance at the sightline's ground point,
 * and the shading's fade-in does for every fragment, roofs included; the amount above the ground
 * keeps the true position and the height slope, so the outermost roofs still stand out of the bank.
 */
/** The floor's depth: under the river's bed (the channel is 2 down), so it never covers it. */
export const FLOOR_Y = -6;

/**
 * The uniform every fogged program reads: rgb is the fog's lit colour, w is time in seconds.
 *
 * A **plain object**, not a `THREE.Vector4`, and that is load-bearing. Three hands each material a
 * clone of its shader's uniforms, and `cloneUniforms` deep-copies anything that is a vector, colour
 * or matrix but passes any other object across by reference — so this one object is shared by
 * every material in the scene, and moving it once a frame moves them all. A Vector4 here would be
 * copied into a few hundred materials at their first render and never move again.
 *
 * A material that never got it (a ShaderMaterial built before this module loaded, or one that
 * merged its own fog uniforms) reads vec4(0), and the shader takes a black colour as "not wired"
 * and skips the term rather than painting a black fog.
 */
export const edgeFogUniform = { x: 0.93, y: 0.96, z: 0.98, w: 0 };

/**
 * The sun, for the bank's lit sides: xy is the horizontal direction *towards* the sun (unit, world
 * x and z), z its strength 0..1. A plain object for the same reason as `edgeFogUniform`.
 */
export const edgeFogSun = { x: -0.6, y: -0.8, z: 1, w: 0 };

/**
 * Where the line a hand draws (`FOG_LINES`, city/blockswaps.js) stands in the bank: this far past where the bank is
 * measured from, which is where it looks to begin. The first wisps are 7 inside it and it is solid 1 to 9 outside,
 * by the billows.
 */
export const FOG_LINE_AT = 6;

/** The line round the ring road, for a city with none drawn: a rounded rectangle on its outer kerbs. */
export function ringFogDist(x, z) {
  const qx = Math.abs(x) - (FOG_HALF_X - FOG_RADIUS);
  const qz = Math.abs(z) - (FOG_HALF_Z - FOG_RADIUS);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - FOG_RADIUS;
}

let fogDist = ringFogDist;
let drawn = false;
/** Whether the fog keeps to a line drawn by hand, and not to the ring road. */
export const fogLineDrawn = () => drawn;
/** How far (x, z) is into the bank, in the units of `FOG_START`: what the shaders read out of `fogMap` (game/fogline.js). */
export const edgeFogDist = (x, z) => fogDist(x, z);

/** Keep the fog to the loop of `points` ([x, z] each), or with none to the ring road. */
export function setEdgeFogLine(points) {
  const from = points && outsideOf(fogCurve(points));
  drawn = EDGE_FOG && Boolean(from);
  fogDist = from ? (x, z) => from(x, z) + FOG_LINE_AT : ringFogDist;
  if (EDGE_FOG) drawFogMap(fogDist);
}
setEdgeFogLine(null);

/**
 * How much of a lawn's grass is worth growing at (x, z): all of it at 5 units into the bank and none by 9,
 * where the fog has nearly always closed. The cards out there were drawn white on white, and showed as a
 * thicket of outlines whenever anything tinted the floor behind them (Tyler, 2026-12-30: "there's a ton of
 * grass card drawn in the fog that we can probably remove"). 1,038 of the 3,584 on seed 296's river lawns.
 */
const GRASS_IN = 5;
const GRASS_OUT = 9;
export const grassInFog = (area) => (EDGE_FOG && area ? {
  ...area,
  density: (x, z) => (area.density?.(x, z) ?? 1)
    * Math.min(1, Math.max(0, (GRASS_OUT - edgeFogDist(x, z)) / (GRASS_OUT - GRASS_IN))),
} : area);

const f = (n) => n.toFixed(3);

const PARS_VERTEX = /* glsl */ `
#ifdef USE_FOG
	varying vec3 vEdgeFogWorld;
#endif
`;

// mvPosition is in view space with instancing and skinning already applied, and the view matrix is
// rigid, so its transpose undoes the rotation — cheaper than an inverse, and correct for every
// kind of mesh that reaches fog_vertex.
const VERTEX = /* glsl */ `
#ifdef USE_FOG
	vEdgeFogWorld = transpose( mat3( viewMatrix ) ) * ( mvPosition.xyz - viewMatrix[ 3 ].xyz );
#endif
`;

const PARS_FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	uniform vec4 edgeFog;
	uniform vec4 edgeFogSun;
	uniform highp sampler2D edgeFogMap;
	varying vec3 vEdgeFogWorld;
	// sRGB to linear and back, for the mix (FOG_MIX_LINEAR). Our own, because a ShaderMaterial that
	// pulls in the fog chunks need not have pulled in colorspace_pars_fragment as well.
	vec3 edgeFogToLinear( vec3 c ) {
		return mix( pow( c * 0.9478672986 + 0.0521327014, vec3( 2.4 ) ), c * 0.0773993808, vec3( lessThanEqual( c, vec3( 0.04045 ) ) ) );
	}
	vec3 edgeFogToDisplay( vec3 c ) {
		return mix( pow( c, vec3( 0.41666 ) ) * 1.055 - 0.055, c * 12.92, vec3( lessThanEqual( c, vec3( 0.0031308 ) ) ) );
	}
	// How far past the line a point is (game/fogline.js).
	float edgeFogDist( vec2 p ) {
		return textureLod( edgeFogMap, p / ${f(2 * FOG_MAP_SPAN)} + 0.5, 0.0 ).r;
	}
	float edgeFogHash( vec2 p ) {
		return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
	}
	float edgeFogNoise( vec2 p ) {
		vec2 i = floor( p );
		vec2 u = fract( p );
		u = u * u * ( 3.0 - 2.0 * u );
		return mix(
			mix( edgeFogHash( i ), edgeFogHash( i + vec2( 1.0, 0.0 ) ), u.x ),
			mix( edgeFogHash( i + vec2( 0.0, 1.0 ) ), edgeFogHash( i + vec2( 1.0, 1.0 ) ), u.x ),
			u.y );
	}
#endif
`;

const vec3 = (a) => `vec3( ${a.map(f).join(', ')} )`;

// The colour the bank is mixed toward, from the billow value efn (and, shaded, the coarse octave
// efnc, its read towards the sun, and the warp field efwn) — see FOG_SHADE.
const SHADE_GLSL = FOG_SHADE ? /* glsl */ `
		float efl = edgeFogNoise( efcp + edgeFogSun.xy * ${f(FOG_LIGHT_STEP)} );
		float eflit = mix( ${f(FOG_RIM_LIT)}, clamp( 0.5 + ( efnc - efl ) * ${f(FOG_LIGHT_GAIN * 2)} * edgeFogSun.z, 0.0, 1.0 ),
			smoothstep( ${f(FOG_END)}, ${f(FOG_END + FOG_SHADE_IN)}, efes ) );
		vec3 efc = edgeFog.xyz * ( ${f(FOG_BODY[0])} + ${f(FOG_BODY[1])} * efn )
			* mix( ${vec3(FOG_SHADE_DARK)}, ${vec3(FOG_SHADE_LIT)}, eflit )
			* mix( ${vec3(FOG_REGION_COOL)}, ${vec3(FOG_REGION_WARM)}, smoothstep( 0.25, 0.75, efwn.x ) );` : /* glsl */ `
		vec3 efc = edgeFog.xyz * ( 0.86 + 0.2 * efn );`;

const FRAGMENT = /* glsl */ `
#ifdef USE_FOG
	if ( edgeFog.x + edgeFog.y + edgeFog.z > 0.0 ) {
		vec2 efp = vEdgeFogWorld.xz;
		// The view axis in world space (camera +Z), so this follows a yawed camera too.
		vec3 efv = vec3( viewMatrix[ 0 ][ 2 ], viewMatrix[ 1 ][ 2 ], viewMatrix[ 2 ][ 2 ] );
		vec2 efg = efp - efv.xz * ( vEdgeFogWorld.y / max( efv.y, 0.05 ) );
		// Below the ground the distance is measured where the sightline meets it too (FOG_BURIED).
		vec2 efm = vEdgeFogWorld.y < 0.0 ? efg : efp;
		float efd = edgeFogDist( efm );
		// The billows and the height only ever push the bank outward, so a fragment inside
		// FOG_START is fog-free whatever the noise says — and that is most of the screen. Exact,
		// not an approximation: it skips the five noise reads only where they could not matter.
		if ( efd > ${f(FOG_START)} || vEdgeFogWorld.y < ${f(FLOOR_Y + 1)} ) {
		float eft = edgeFog.w;
		vec2 efs = efg * 0.022 + vec2( 0.0, ${f(FOG_WARP_SPEED * 0.022)} ) * eft;
		vec2 efwn = vec2( edgeFogNoise( efs ), edgeFogNoise( efs.yx + 4.7 ) );
		vec2 efw = efg + ( efwn - 0.5 ) * ${f(2 * FOG_WARP)};
		vec2 efcp = ( efw - vec2( ${f(FOG_DRIFT[0])}, ${f(FOG_DRIFT[1])} ) * eft ) * 0.06;
		float efnc = edgeFogNoise( efcp );
		float efn = efnc * 0.65
			+ edgeFogNoise( ( efw - vec2( ${f(FOG_DRIFT_FINE[0])}, ${f(FOG_DRIFT_FINE[1])} ) * eft ) * 0.17 + 7.3 ) * 0.35;
		float efh = max( vEdgeFogWorld.y, 0.0 ) * ${f(FOG_SLOPE)};
		float efe = efd - efn * ${f(FOG_BILLOW)} - efh;
		float efa = smoothstep( ${f(FOG_START)}, ${f(FOG_END)}, efe );
		// The shading's fade-in is a look, not a shape, so it is measured on the screen (FOG_BURIED).
		float efes = edgeFogDist( efg ) - efn * ${f(FOG_BILLOW)};
		// The floor is the fog itself, wherever it shows: through the island's feathered skirt as
		// much as past it. Partly fogged it would show its own plain colour as a pale band.
		if ( vEdgeFogWorld.y < ${f(FLOOR_Y + 1)} ) efa = 1.0;
		efa = 1.0 - ( 1.0 - efa ) * ( 1.0 - efa ) * ( 1.0 - efa );
${SHADE_GLSL}
		gl_FragColor.rgb = edgeFogToDisplay( mix( edgeFogToLinear( max( gl_FragColor.rgb, 0.0 ) ), edgeFogToLinear( efc ), efa ) );
		}
	}
#endif
`;

if (EDGE_FOG) {
  const chunk = THREE.ShaderChunk;
  chunk.fog_pars_vertex += PARS_VERTEX;
  chunk.fog_vertex += VERTEX;
  chunk.fog_pars_fragment += PARS_FRAGMENT;
  chunk.fog_fragment += FRAGMENT;
  // Built-in materials take their uniforms from ShaderLib (merged at three's own load, so adding to
  // UniformsLib.fog alone would miss every one of them); ShaderMaterials written in this project
  // merge UniformsLib.fog when they are built, and this module loads before any of them are.
  THREE.UniformsLib.fog.edgeFog = { value: edgeFogUniform };
  THREE.UniformsLib.fog.edgeFogSun = { value: edgeFogSun };
  THREE.UniformsLib.fog.edgeFogMap = { value: fogMap };
  for (const shader of Object.values(THREE.ShaderLib)) {
    if (shader.uniforms?.fogColor) {
      shader.uniforms.edgeFog = { value: edgeFogUniform };
      shader.uniforms.edgeFogSun = { value: edgeFogSun };
      shader.uniforms.edgeFogMap = { value: fogMap };
    }
  }
}

/** How much the fog lifts the sky's horizon colour toward white. 0 is the sky itself. */
export const FOG_LIFT = 0.45;

const WHITE = new THREE.Color(1, 1, 1);
const tmp = new THREE.Color();

/** Follow the sky: the fog is the dome's horizon colour lifted toward white. daylight.js calls it. */
export function setEdgeFogSky(bottom) {
  tmp.copy(bottom).lerp(WHITE, FOG_LIFT);
  edgeFogUniform.x = tmp.r;
  edgeFogUniform.y = tmp.g;
  edgeFogUniform.z = tmp.b;
}

/**
 * Follow the sun: where it is (a world position, as the light's) and how strong (0..1, the light's
 * power against full day). daylight.js calls it beside `setEdgeFogSky`.
 */
export function setEdgeFogSun(x, z, strength) {
  const len = Math.hypot(x, z) || 1;
  edgeFogSun.x = x / len;
  edgeFogSun.y = z / len;
  edgeFogSun.z = Math.min(Math.max(strength, 0), 1);
}

/** Advance the drift. Sim time, so a paused game holds its fog still and shot mode is repeatable. */
export function tickEdgeFog(seconds) {
  edgeFogUniform.w = seconds;
}

/**
 * The ground past the coast, for the fog to take. A plain unlit plane: whatever colour it is, the
 * fog term replaces it outright, so all it has to do is be there and be fogged.
 */
export function createEdgeFogFloor() {
  const size = 2400;
  const geometry = new THREE.PlaneGeometry(size, size);
  geometry.rotateX(-Math.PI / 2);
  // The one unlit material that *does* take fog — it exists to be fogged, and nothing else.
  const material = unlitMaterial({ color: 0xffffff, fog: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = FLOOR_Y;
  mesh.name = 'edge-fog-floor';
  mesh.renderOrder = -1;
  return mesh;
}

