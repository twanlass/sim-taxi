#include <metal_stdlib>
using namespace metal;
#include "Weather/WeatherWet.h"
#include "Weather/WeatherSnow.h"
#include "Weather/WeatherLit.h"
#include "Paint.h"

// The spike's one lit + shadowed shader, now optionally wearing the game's real surface layer
// (ProcMat.h, the uber shader's lite tier) and writing the fill share ambient occlusion reads.
//
// Function constants, one pipeline per combination (Renderer.swift caches them):
//   procMask  the uber ids this draw's geometry carries (bit per MAT id), 0 = no pattern code at all;
//             the game compiles one shader per id set the same way (`tagProcSets`, procmat.js)
//   useMRT    the frame goes to a target with a second attachment, the AO share (game/gpuframe.js)
constant uint procMask [[function_constant(0)]];
constant bool useMRT [[function_constant(1)]];
constant bool useGlow [[function_constant(2)]];   // a third attachment: the light sent to the bloom
// The weather (Render/Weather/, driven by Game/LookState.swift): the cloud and squall light on every
// lit surface, the wet ground, the snow's cover, the switched city lights. Off for a station (the
// parity stills), on for the game. Every part is behind a uniform test, so a fair day pays a few
// branches a fragment and nothing else.
constant bool useWeather [[function_constant(3)]];
// The car paint and the building glass (util/gpupaint.js, Paint.h): the draws whose material is a
// PaintNodeMaterial. `useRoom` adds the room behind the glass (the web's `|room` program).
constant bool useGloss [[function_constant(4)]];
constant bool useRoom [[function_constant(5)]];
constant bool hasProc = procMask != 0u;
// The lite build, for Apple GPU family 3 (the 2017 Apple TV 4K's A10X; Renderer.swift `lite`).
// That generation's compiler inlines and unrolls everything into one function and its memory grows
// far faster than the function does: the city's fs_main took 305 s and 10.4 GB offline for the
// A10X against 0.6 s and 144 MB for an A12, and on the TV the compiler is killed at ~750 MB
// (docs/native.md, "tvOS"). So under `isLite` the precise sine in the fog's hash goes (the
// largest single cost), and the per-draw branches below become per-pipeline: a draw compiles the
// paving, the L train's fade and the water only if it uses them. Off `isLite` (every other GPU)
// all three stay plain uniform tests, so those pipelines are the same as before.
constant bool liteC [[function_constant(6)]];
constant bool isLite = is_function_constant_defined(liteC) && liteC;
constant bool paveC [[function_constant(7)]];
constant bool lfadeC [[function_constant(8)]];
constant bool waterC [[function_constant(9)]];
// Whether this pipeline may discard. A shader that holds a discard at all cannot have its hidden
// fragments skipped by the tile GPU, so every wall behind a wall was shaded in full.
constant bool killC [[function_constant(10)]];
constant bool useKill = !isLite || (is_function_constant_defined(killC) && killC);
constant bool usePave = !isLite || (is_function_constant_defined(paveC) && paveC);
constant bool useLFade = !isLite || (is_function_constant_defined(lfadeC) && lfadeC);
constant bool useWater = !isLite || (is_function_constant_defined(waterC) && waterC);
// Whose each pixel is, for the ink (Ink.h). The 2017 Apple TV draws none and is out of frame time in heavy rain.
constant bool useInk = !isLite;

// isLite: the value noise as one read of a 256 x 256 map of its lattice (Renderer.swift `makeNoise`:
// r fhash, g ProcMat.h's h21), smoothed in the coordinate, where the arithmetic is four hashes a
// call. The fog bank, the road, the walls and the clouds make up to twenty calls a pixel between
// them: 25 of the 39 ms the city took on the 2017 Apple TV. The lattice repeats past +-128.
typedef texture2d<float> NoiseTex;
constexpr sampler noiseSampler(coord::normalized, filter::linear, address::repeat);
static float4 latticeNoise(NoiseTex nz, float2 p) {
    float2 i = floor(p), f = p - i;
    return nz.sample(noiseSampler, (i + f * f * (3.0 - 2.0 * f) + 0.5) / 256.0, level(0));
}
#include "ProcMat.h"

struct VIn {
    float3 pos [[attribute(0)]];
    float3 nrm [[attribute(1)]];
    float3 col [[attribute(2)]];
    float4 mat [[attribute(3), function_constant(hasProc)]];
};

struct Frame {
    float4x4 viewProj;
    float4x4 shadowVP;
    float4x4 view;
    float4 sunDir;       // xyz towards the sun
    float4 sunColor;     // colour x intensity, linear
    float4 hemiSky;      // the hemisphere light, colour x intensity
    float4 hemiGround;
    float4 shadowColor;  // rgb the tint's colour (pre-scaled), w how far
    float4 shadowParams; // x shadows on, y texel, z bias (map depth), w normal bias (world)
    float4 haze;         // rgb the haze colour (linear), w near
    float4 haze2;        // x far, y the tint's knee
    float4 skyTop;       // rgb, w the gradient's exponent
    float4 skyBottom;
    float4 grade;        // game/colorgrade.js gradeUniform: x saturation, y strength, w on
    float4 edgeFog;      // rgb the bank's colour, w its clock
    float4 edgeFogSun;   // xy the sun's heading, z its strength
    float4 edgeFlags;    // x the bank on, y lit and shaded sides, z the early-out
    float4 cameraBack;   // xyz the camera's +Z in the world (towards the eye)
    float4 fogA;         // w START; the line itself is a texture (`kerb`)
    float4 fogB;         // END, BILLOW, SLOPE, WARP
    float4 fogC;         // WARP_SPEED, LIGHT_STEP, LIGHT_GAIN, RIM_LIT
    float4 fogD;         // SHADE_IN, FLOOR_Y, BODY0, BODY1
    float4 fogDrift;     // DRIFT xy, DRIFT_FINE zw
    float4 fogShadeLit;
    float4 fogShadeDark;
    float4 fogCool;
    float4 fogWarm;
    float4 debug;        // x: 1 the shadow term, 2 the normal, 3 ndl
    float4 camPos;       // the camera's position in the world (the water's glint, three's positionViewDirection)
    float4 lights;       // x how many point lights are live (Renderer.swift `PointLight`)
    float4 lightPos[6];  // xyz the position, w the cutoff distance
    float4 lightCol[6];  // rgb colour x intensity (linear), w the decay exponent
    // The L train's dither (game/gpultrain.js `fadeNodesOn`, FADE_UNIFORMS), on the draws flagged
    // 1073741824: eight points the deck thins over and the coast it dissolves past.
    float4 lfade[8];     // x, z, strength (0 an empty slot)
    float4 lcoast;       // uLCoast: the west, east, north and south coasts' distances from the origin
    float4 lradius;      // uLRadius (FADE_IN, FADE_OUT, FADE_FLOOR), w uLCoastBand
    // The tree sway (game/treesway.js `nodes`), on the draws flagged 2147483648.
    float4 sway[4];      // x, z, the clock it was kicked at, strength
    float4 swayDir[4];   // xy the car's heading (unit)
    float4 swayT;        // the clock, KERB_H, MATCH2, LIFE
    float4 swayK;        // SWAY_DECAY, SWAY_K, SWAY_FREQ, SWAY_FREQ * CROSS_RATIO
    float4 swayC;        // x CROSS_AMP
};

struct DrawU {
    float4x4 world;
    float4 color;      // rgb base, a opacity
    float4 emissive;
    uint flags;        // weather (useWeather): 262144 a switched light (windows, lamp heads; buffer 11 per vertex),
                       // 524288 a lamp's pool (buffer 11 per instance), 1048576 wet ground, 2097152 wet foliage,
                       // 4194304 snowy, 8388608 a snowy bridge deck, 16777216 a headlight cone;
                       // 1 lit, 2 receive shadow, 4 instanced, 8 instance colour, 16 AO receiver, 32 cost only (alpha 0), 16384 instance alpha, 32768 vertex alpha,
                       // 64 prop lighting (the shadow tint), 128 the sky dome, 256 fogged, 512 the painterly ground,
                       // 1024 a colour map, 2048 an alpha map, 4096 the geometry has uvs, 8192 vertex colours off,
                       // 65536 the fare crystal's pie (uvs are fillXY, buffer 10 pieWall, tuneA.x uFill),
                       // 131072 the route band (colour is aDist * aPinch, aSide, aPinch; uniforms in tuneA, tuneB, lobes, pond),
                       // 33554432 a dissolve (alphaHash), 134217728 the target ring's beam (tuneA.x uHead, .y uTail),
                       // 268435456 the fender's glint (game/glint.js; tuneA rgb uColor, a uStrength),
                       // 536870912 an effect of the game's own (tuneA.x its kind, EFFECT_* below),
                       // 1073741824 the L train's dither (Frame lfade), 2147483648 the tree sway (Frame sway)
    float alphaTest;
    uint water;            // 0 none, 1 the river, 2 the duck pond, 3 the rink pond, 4 the lake (city/riverwater.js)
    float bloom;           // what this mesh sends the bloom (game/gpubloom.js levelOf); 0 for most
    float4 mapU, mapV;     // the map's uv transform (texture.matrix), rows
    float4 alphaU, alphaV; // the alpha map's
    float4 pond, lobes;    // still water: its outline (riverwater.js `uPond`, `uPondLobes`)
    float4 tuneA, tuneB;   // still water: bedEdge, bedMid, shelf, reflect; rim, rimReflect, glow, glowW
    // The paint (useGloss; util/geo.js `glossShape`): the bent normals' centre and this material's
    // reflection on paint (`amount`); 1/half-size and the reflection on every other finish
    // (`mirror`); x `gCarSized`, y 1 where the geometry carries aFinish (buffer 14), z aPane (15).
    float4 glossCentre, glossInvHalf, glossK;
};

struct VOut {
    float4 pos [[position]];
    float3 wpos;
    float3 nrm;
    float3 col;
    // The uber layer's inputs: geometry-space position and normal (positionGeometry,
    // normalGeometry) and aMat.
    float3 gpos [[function_constant(hasProc)]];
    float3 gnrm [[function_constant(hasProc)]];
    float4 mat [[flat, function_constant(hasProc)]];
    float2 uv;
    float ialpha;   // a pool's per-instance alpha (flag 16384), else 1
    float wall;     // the pie's pieWall (flag 65536), else -1
    float lit;      // a switched light's `litOn` (flags 262144, 524288), else 1
    // GLOSS_VERTEX's varyings: the body's own position (positionGeometry), the bulge carried to
    // view space, the finish (aFinish, interpolated as the web's varying is), the pane (aPane).
    float3 gObj [[function_constant(useGloss)]];
    float3 gBulge [[function_constant(useGloss)]];
    float gFinish [[function_constant(useGloss)]];
    float4 gPane [[function_constant(useRoom)]];
    float ink [[flat, function_constant(useInk)]];   // whose this is, for the ink's outlines (Ink.h)
};

// The effects flag 536870912 draws (Renderer.swift `Effect`), by tuneA.x.
constant uint EFFECT_CONE = 1u;       // the L train's beams (geometry/lights.js coneNodes): tuneB rgb uColor, w uStrength
constant uint EFFECT_HELI_BEAM = 2u;  // the police helicopter's searchlight (game/policeheli.js NODES.beam)
constant uint EFFECT_HELI_POOL = 3u;  // ...its pool on the street (NODES.pool.soft)
constant uint EFFECT_HELI_SHADE = 4u; // ...and the dark ring round it (NODES.shade.soft): tuneB.w uStrength
constant uint EFFECT_STEAM = 5u;      // the manhole steam (game/manholesteam.js steamNodes): tuneA.y the clock,
                                      // .z the wind; tuneB, lobes, pond each vent's (aSeed, aKick)
constant uint EFFECT_GLOW = 6u;       // the blast's ground glow (game/blast.js glowMat): the plain unlit
                                      // draw, its alpha times k*k, k = 1 - min(1, |uv - 0.5| * 2)
constant uint EFFECT_ROBO_BAND = 7u;  // the robo-taxi's belly band (geometry/robotaxi.js bandMaterial): the plain
                                      // unlit draw, a light chasing round it; tuneA.y the clock

// game/treesway.js `nodes()`: the crown thrown along the car's heading and swinging back, decaying,
// a smaller swing across it at another rate, and the dip a stem of fixed length makes as it leans.
// `anchor` is the vertex's aEntry.xy (its trunk); only a slot kicked at that trunk moves it. On an
// instanced draw (the holiday bulbs, game/holidaylights.js `aSway`) the anchor is the instance's and
// `P` is the world position: three applies the instance before the `positionNode`.
static float3 treeSwayed(constant Frame& f, float3 P, float2 anchor) {
    float h = max(P.y - f.swayT.y, 0.0);
    float2 off = float2(0.0);
    for (int i = 0; i < 4; i++) {
        float4 w = f.sway[i];
        float2 dir = f.swayDir[i].xy;
        float age = f.swayT.x - w.z;
        float2 dd = anchor - w.xy;
        float near = step(dot(dd, dd), f.swayT.z);
        float live = step(0.0, age) * step(age, f.swayT.w);
        float amp = exp(-age * f.swayK.x) * w.w * h * h * f.swayK.y * near * live;
        float s = sin(age * f.swayK.z) * amp;
        float c = sin(age * f.swayK.w) * amp * f.swayC.x;
        off += float2(dir.x * s - dir.y * c, dir.y * s + dir.x * c);
    }
    float drop = dot(off, off) * 0.5 / max(h, 0.5);
    return P + float3(off.x, -drop, off.y);
}

static float4x4 drawMatrix(constant DrawU& d, const device packed_float4* inst, uint iid) {
    if (!(d.flags & 4)) return d.world;
    uint b = iid * 4;
    // The first column's last row is the ink's mark for a police car (Render/Ink.swift `stamp`), not the transform's.
    float4 first = float4(inst[b]);
    if (useInk) first.w = 0.0;
    return d.world * float4x4(first, float4(inst[b + 1]), float4(inst[b + 2]), float4(inst[b + 3]));
}

vertex VOut vs_main(VIn in [[stage_in]],
                    constant Frame& f [[buffer(3)]],
                    constant DrawU& d [[buffer(4)]],
                    const device packed_float4* inst [[buffer(5)]],
                    const device packed_float3* icol [[buffer(6)]],
                    const device packed_float2* uvs [[buffer(8)]],
                    const device float* ialpha [[buffer(9)]],
                    const device float* valpha [[buffer(10)]],
                    const device packed_float4* litData [[buffer(11), function_constant(useWeather)]],
                    constant WeatherU& wu [[buffer(12), function_constant(useWeather)]],
                    const device packed_float2* anchors [[buffer(13)]],
                    const device float* finishes [[buffer(14), function_constant(useGloss)]],
                    const device packed_float4* panes [[buffer(15), function_constant(useRoom)]],
                    uint iid [[instance_id]], uint vid [[vertex_id]]) {
    float4x4 M = drawMatrix(d, inst, iid);
    float3 c = ((d.flags & 8192) ? float3(1.0) : in.col) * d.color.rgb;
    // A geometry with no aFinish is tyre (WebGL reads a missing attribute as 0).
    float finish = (useGloss && d.glossK.y > 0.5) ? finishes[vid] : 0.0;
    // The paint keeps the instance tint off metal (PaintNodeMaterial.setupDiffuseColor: k == 3), so
    // a chrome bumper on a red car stays steel.
    bool metal = useGloss && int(clamp(finish + 0.5, 0.0, 7.4)) == 3;
    if ((d.flags & 8) && !metal) c *= float3(icol[iid]);
    // The sway moves the vertex before anything else does (`positionNode` over positionLocal); the
    // meshes it is on stand at the identity. An instanced one bends after its instance (see treeSwayed).
    bool sway = (d.flags & 2147483648u) != 0, swayInst = sway && (d.flags & 4);
    float3 P = (sway && !swayInst) ? treeSwayed(f, in.pos, float2(anchors[vid])) : in.pos;
    float4 w = M * float4(P, 1.0);
    if (swayInst) w.xyz = treeSwayed(f, w.xyz, float2(anchors[iid]));
    VOut o;
    o.pos = f.viewProj * w;
    o.wpos = w.xyz;
    o.nrm = (M * float4(in.nrm, 0.0)).xyz;
    // The effects' facing terms want the true normal, and their meshes are scaled unevenly (the
    // heli's beam is (length, R, R): 21.7 by 3.2): the model matrix tilts a cone's side normals
    // toward its axis, so the beam came out twice as bright as three's (normalMatrix, the inverse
    // transpose). For M = T R S that is M applied to n / s^2.
    if (d.flags & 536870912u) {
        float3 s2 = float3(length_squared(M[0].xyz), length_squared(M[1].xyz), length_squared(M[2].xyz));
        o.nrm = (M * float4(in.nrm / max(s2, float3(1e-8)), 0.0)).xyz;
    }
    o.col = (d.flags & 131072) ? in.col : c;
    o.uv = (d.flags & 4096) ? float2(uvs[vid]) : float2(0.0);
    // A negative instance alpha is drawn at its size and casts no shadow (vs_shadow): the patrol
    // cruiser's skin under half its fade (sim/police.js drops `castShadow` there).
    o.ialpha = (d.flags & 16384) ? abs(ialpha[iid]) : 1.0;
    if (d.flags & 32768) o.ialpha *= valpha[vid];
    o.wall = (d.flags & 65536) ? valpha[vid] : -1.0;
    o.lit = 1.0;
    // A headlight cone's `along` (lights.js coneGeometry): the bake leaves the attribute out, and it
    // is the geometry's own x over CONE_LEN (4.6), before any instance transform.
    if (useWeather && (d.flags & 16777216u)) o.lit = in.pos.x / 4.6;
    if (useWeather && (d.flags & (262144u | 524288u))) {
        // aLitAt, aLitXZ (game/gpulit.js litOn, a varying on the web): per vertex for the windows
        // and lamp heads, per instance for the pools. The anchors are world positions already.
        float4 L = float4(litData[(d.flags & 524288u) ? iid : vid]);
        o.lit = litOn(L.x, L.yz, float4x4(1.0), wu);
    }
    if (d.flags & 536870912u) {
        uint kind = uint(d.tuneA.x);
        if (kind == EFFECT_STEAM) {
            // A vent is six vertices (steamGeometry), wound one way or the other by the wind; its
            // aPlume corner by the vertex's place in the six, its aSeed and aKick by the vent.
            uint n = vid / 6u, k = vid % 6u;
            const float2 east[6] = { float2(0, 0), float2(1, 0), float2(1, 1), float2(0, 0), float2(1, 1), float2(0, 1) };
            const float2 west[6] = { float2(0, 0), float2(1, 1), float2(1, 0), float2(0, 0), float2(0, 1), float2(1, 1) };
            o.uv = d.tuneA.z > 0.0 ? east[k] : west[k];
            float4 vent = n == 0u ? d.tuneB : n == 1u ? d.lobes : d.pond;
            o.col = vent.xyz;
        } else if (kind == EFFECT_ROBO_BAND) {
            o.uv = in.pos.xz;
        } else {
            // The cones and discs read their own local position: `along` is the cone's x (over its
            // length), the discs' radius length(position.xy).
            o.uv = in.pos.xy;
        }
    }
    if (hasProc) {
        o.gpos = in.pos;
        o.gnrm = in.nrm;
        o.mat = in.mat;
    }
    if (useGloss) {
        // GLOSS_VERTEX: the body's own space, and the bulge (the vertex off the curve's centre, per
        // half-size) carried by the instance and the model-view matrix as a direction.
        o.gObj = in.pos;
        float3 local = (in.pos - d.glossCentre.xyz) * d.glossInvHalf.xyz;
        o.gBulge = (f.view * (M * float4(local, 0.0))).xyz;
        o.gFinish = finish;
    }
    if (useRoom) o.gPane = d.glossK.z > 0.5 ? float4(panes[vid]) : float4(0.0);
    if (useInk) o.ink = (d.flags & 4) && d.glossK.w == 0.5 && float4(inst[iid * 4]).w > 0.5 ? 0.375 : d.glossK.w;
    return o;
}

vertex float4 vs_shadow(VIn in [[stage_in]],
                        constant Frame& f [[buffer(3)]],
                        constant DrawU& d [[buffer(4)]],
                        const device packed_float4* inst [[buffer(5)]],
                        const device float* ialpha [[buffer(9)]],
                        const device packed_float2* anchors [[buffer(13)]],
                        uint iid [[instance_id]], uint vid [[vertex_id]]) {
    // An instance whose alpha is negative casts nothing (see vs_main): every vertex of it lands on
    // one point outside the map, so its triangles have no area.
    if ((d.flags & 16384) && ialpha[iid] < 0.0) return float4(2.0, 2.0, 2.0, 1.0);
    // The sway is in the sun's map too (a `positionNode` is in every pass three draws the mesh in).
    bool sway = (d.flags & 2147483648u) != 0, swayInst = sway && (d.flags & 4);
    float3 P = (sway && !swayInst) ? treeSwayed(f, in.pos, float2(anchors[vid])) : in.pos;
    float4 w = drawMatrix(d, inst, iid) * float4(P, 1.0);
    if (swayInst) w.xyz = treeSwayed(f, w.xyz, float2(anchors[iid]));
    return f.shadowVP * w;
}

constexpr sampler shadowSampler(coord::normalized, filter::linear, address::clamp_to_edge,
                                compare_func::less_equal);
constexpr sampler lutSampler(coord::normalized, filter::linear, address::clamp_to_edge);
constexpr sampler weatherClamp(coord::normalized, filter::linear, address::clamp_to_edge);

struct FOut {
    float4 color [[color(0)]];
    float4 share [[color(1), function_constant(useMRT)]];
    float4 glow [[color(2), function_constant(useGlow)]];
};

// isLite: sRGB by square roots and by a cubic, close to the curve, for three pow calls each.
static float3 toDisplay(float3 c) {
    if (isLite) {
        c = max(c, 0.0);
        float3 a = sqrt(c), b = sqrt(a);
        return max(0.662002687 * a + 0.684122060 * b - 0.323583601 * sqrt(b) - 0.0225411470 * c, 0.0);
    }
    return select(1.055 * pow(max(c, 0.0), 1.0 / 2.4) - 0.055, c * 12.92, c <= 0.0031308);
}
static float3 toLinear(float3 c) {
    if (isLite) { c = max(c, 0.0); return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }
    return select(pow((max(c, 0.0) + 0.055) / 1.055, 2.4), c / 12.92, c <= 0.04045);
}
constant float3 LUMA = float3(0.2126, 0.7152, 0.0722);
#include "Weather/WeatherWetLite.h"

// The colour grade on a display colour (gradeDisplay, game/gpufog.js).
static float3 gradeDisplay(constant Frame& f, texture3d<float> lut, float3 display) {
    if (f.grade.w <= 0.5) return display;
    const float n = 33.0;
    float3 c = clamp(display, 0.0, 1.0);
    float3 looked = mix(c, lut.sample(lutSampler, c * ((n - 1.0) / n) + 0.5 / n).rgb, f.grade.y);
    return max(mix(float3(dot(looked, LUMA)), looked, f.grade.x), 0.0);
}

// Value noise off the sine hash, as the fog bank's GLSL and nodes have it.
// isLite: the fast sine, as the weather's cloudHash already uses; the precise one is software on the
// A10X and was most of its compile (64 s and 4.6 GB down to 5 s and 0.5 GB for the plainest pipeline).
static float fhash(float2 p) {
    float x = dot(p, float2(127.1, 311.7));
    return fract((isLite ? sin(x) : precise::sin(x)) * 43758.5453);
}
static float fnoise(NoiseTex nz, float2 p) {
    if (isLite) return latticeNoise(nz, p).r;
    float2 i = floor(p), fr = fract(p);
    float2 u = fr * fr * (3.0 - 2.0 * fr);
    return mix(mix(fhash(i), fhash(i + float2(1, 0)), u.x), mix(fhash(i + float2(0, 1)), fhash(i + float2(1, 1)), u.x), u.y);
}
/// How far past the fog's line a point is: the map of it (`FogLine`, Sim/HandMap.swift), 320 of world a side.
static float kerb(texture2d<float> line, float2 at) {
    constexpr sampler s(filter::linear, address::clamp_to_edge);
    return line.sample(s, at / 320.0 + 0.5, level(0.0)).r;
}

// The haze, the fog bank and the grade (createFogNode, game/gpufog.js), on a linear colour. Returns
// the finished display colour; `clear` is what is left of the surface, for the occlusion.
static float3 fogDisplay(constant Frame& f, texture3d<float> lut, NoiseTex nz, texture2d<float> fogLine, float3 lin, float3 wpos, float viewZ, thread float& clear) {
    float3 display = toDisplay(lin);
    float haze = smoothstep(f.haze.w, f.haze2.x, viewZ);
    display = mix(display, toDisplay(f.haze.rgb), haze);
    clear = 1.0 - haze;
    if (f.edgeFlags.x > 0.5) {
        float2 p = wpos.xz;
        float t = f.edgeFog.w;
        float3 v = f.cameraBack.xyz;
        float2 g = p - v.xz * (wpos.y / max(v.y, 0.05));
        float floorY = f.fogD.y;
        float d = kerb(fogLine, wpos.y < 0.0 ? g : p);
        bool on = f.edgeFog.x + f.edgeFog.y + f.edgeFog.z > 0.0;
        bool fogged = on && (d > f.fogA.w || wpos.y < floorY + 1.0);
        float bank = 0.0;
        if (fogged || f.edgeFlags.z < 0.5) {
            float2 s = g * 0.022 + float2(0.0, f.fogC.x * 0.022) * t;
            float2 wn = float2(fnoise(nz, s), fnoise(nz, s.yx + 4.7));
            float2 w = g + (wn - 0.5) * (2.0 * f.fogB.w);
            float2 cp = (w - f.fogDrift.xy * t) * 0.06;
            float nc = fnoise(nz, cp);
            float n = nc * 0.65 + fnoise(nz, (w - f.fogDrift.zw * t) * 0.17 + 7.3) * 0.35;
            float h = max(wpos.y, 0.0) * f.fogB.z;
            float e = d - n * f.fogB.y - h;
            float rising = smoothstep(f.fogA.w, f.fogB.x, e);
            float a = wpos.y < floorY + 1.0 ? 1.0 : rising;
            float eased = 1.0 - pow(1.0 - a, 3.0);
            float3 color = f.edgeFog.rgb * (n * 0.2 + 0.86);
            if (f.edgeFlags.y > 0.5) {
                float l = fnoise(nz, cp + f.edgeFogSun.xy * f.fogC.y);
                float lit = mix(f.fogC.w, clamp((nc - l) * f.fogC.z * 2.0 * f.edgeFogSun.z + 0.5, 0.0, 1.0),
                                smoothstep(f.fogB.x, f.fogB.x + f.fogD.x, kerb(fogLine, g) - n * f.fogB.y));
                color = f.edgeFog.rgb * (n * f.fogD.w + f.fogD.z) * mix(f.fogShadeDark.rgb, f.fogShadeLit.rgb, lit)
                      * mix(f.fogCool.rgb, f.fogWarm.rgb, smoothstep(0.25, 0.75, wn.x));
            }
            bank = f.edgeFlags.z > 0.5 ? eased : (on ? eased : 0.0);
            display = toDisplay(mix(toLinear(display), toLinear(color), bank));
        }
        clear *= 1.0 - bank;
    }
    return gradeDisplay(f, lut, display);
}

// The painterly ground's uniforms (util/geo.js PAINT_UNIFORMS), in Renderer.swift's `PaveKeys` order.
struct Pave {
    float4 roadTex, roadTexGrid, roadTexFine, roadTexPixel, roadTexTune, roadTexDetail, paintBox, paintAmt;
    float4 paintC0, paintC1, paintC2, paintC3, asphaltRef, asphaltTint, grid, riverZ, art;
    float4 tint, edge, band, style, mortar, at, brick, albedoView, on;
};

static float pnoise(NoiseTex nz, float2 p) {   // util/gpupaving.js `noise`: the same lattice, smoothstep written out
    if (isLite) return latticeNoise(nz, p).r;
    float2 i = floor(p), f0 = fract(p);
    float2 f = f0 * f0 * (f0 * -2.0 + 3.0);
    return mix(mix(fhash(i), fhash(i + float2(1, 0)), f.x), mix(fhash(i + float2(0, 1)), fhash(i + float2(1, 1)), f.x), f.y);
}

// WeatherCell.h `cloudSun`, its two noises off the map under isLite.
static float cloudSunAt(NoiseTex nz, float2 xz, float t, float cover, float scale, float2 drift) {
    if (!isLite) return cloudSun(xz, t, cover, scale, drift);
    float2 p = xz / scale + drift * t;
    float field = latticeNoise(nz, p).r * 0.68 + latticeNoise(nz, p * 2.3 + float2(t * 0.021, t * -0.017)).r * 0.32;
    float edge = mix(-0.65, 1.65, cover);
    return smoothstep(edge - 0.07, edge + 0.07, (field - 0.5) * 2.0 + 0.5);
}

static float roadStain(constant Pave& V, float2 p, float lane, float chew) {
    float2 g = p / 3.2;
    float h = fhash(floor(g) + V.roadTex.w * 3.1);
    float2 o = float2(fract(h * 91.7), fract(h * 513.3)) * 0.4 + 0.3;
    float r = fract(h * 7919.0) * 0.13 + 0.07;
    float d = length(fract(g) - o) / r + (chew - 0.5) * 0.9;
    return step(1.0 - V.roadTexDetail.x - lane * 0.25, h) * (1.0 - smoothstep(0.5, 1.0, d));
}

static float2 roadTone(constant Pave& V, NoiseTex nz, float2 p) {
    float2 q = p / V.roadTexTune.x;
    float a = pnoise(nz, q / 31.0 + V.roadTex.w * 1.7);
    float b = pnoise(nz, q / 13.0 + V.roadTex.w * 2.9 + 40.0);
    float c = pnoise(nz, q / 47.0 + V.roadTex.w * 0.7 + 90.0);
    float t = smoothstep(0.5 - V.roadTexTune.z, 0.5 + V.roadTexTune.z, a * 0.7 + b * 0.3) - 0.5;
    return float2(t, t * V.roadTexTune.y + (c - 0.5) * 0.6);
}

// The paved junction and the asphalt's pixel-art variation (util/gpupaving.js `paving`), on a
// display colour. `base` is the albedo before the uber layer, `diffuse` after it.
constexpr sampler paintSampler(coord::normalized, filter::nearest, address::clamp_to_edge);

static float3 paving(constant Pave& V, NoiseTex nz, float3 display, float3 world, float3 base, float3 diffuse, texture2d<float> roadPaint) {
    float3 out = display;
    float plaza = 0.0;
    float lum = dot(display, LUMA);
    float grassy = smoothstep(0.015, 0.06, display.g - max(display.r, display.b));
    if (V.tint.w > 0.0 && world.y < 0.1) {
        float2 jp = world.xz - float2(0.0, world.z > V.riverZ.x ? V.riverZ.y : 0.0);
        float2 jl = floor((jp + V.grid.xy) / V.grid.z + 0.5);
        float2 jd = abs(jp + V.grid.xy - jl * V.grid.z);
        float hx = mix(V.art.z, V.art.w, fmod(floor(V.art.y / exp2(jl.x)), 2.0));
        float hz = mix(V.art.z, V.art.w, fmod(floor(V.art.x / exp2(jl.y)), 2.0));
        float2 jin = float2(hx, hz) - jd;
        float jn = min(jin.x, jin.y);
        float box = smoothstep(-0.06, 0.06, jn) * step(length(jl - V.at.xy), 0.5);
        if (box > 0.0) {
            float2 bp0 = jp / V.brick.xy;
            float course = floor(bp0.y);
            float2 bp = float2(bp0.x + fmod(course, 2.0) * 0.5, bp0.y);
            float2 gap = V.brick.xy * 0.5 - abs(fract(bp) - 0.5) * V.brick.xy;
            float mortar = 1.0 - smoothstep(V.brick.z * 0.5, V.brick.z, min(gap.x, gap.y));
            float shade = fhash(float2(floor(bp.x), course) + jl * 31.0) * 0.3 + 0.84;
            float3 field = mix(V.tint.rgb * shade, V.mortar.rgb, mortar);
            float3 plain = mix(field, V.edge.rgb, 1.0 - smoothstep(V.edge.w - 0.05, V.edge.w + 0.05, jn));
            bool alongX = jin.x < jin.y;
            float t = alongX ? jp.y : jp.x;
            float sn = jn - V.band.w;
            float sa = abs(fract(t / V.brick.y) - 0.5) * V.brick.y;
            float sGap = min(V.brick.y * 0.5 - sa, min(sn, V.edge.w - sn));
            float sMortar = 1.0 - smoothstep(V.brick.z * 0.5, V.brick.z, sGap);
            float sShade = fhash(float2(floor(t / V.brick.y), alongX ? 1.0 : 2.0) + jl * 31.0) * 0.2 + 0.9;
            float3 soldier = mix(V.edge.rgb * sShade, V.mortar.rgb, sMortar * 0.35);
            float3 framed = mix(mix(soldier, V.band.rgb, 1.0 - smoothstep(-0.02, 0.02, sn)), field,
                                smoothstep(V.edge.w - 0.02, V.edge.w + 0.02, sn));
            float wet = 1.0 - smoothstep(0.42, 0.7, dot(display, LUMA));
            out *= mix(float3(1.0), V.style.x > 0.5 ? framed : plain, box * V.tint.w * wet);
            plaza = box * V.tint.w;
        }
    }
    float aNear = 1.0 - smoothstep(0.10, 0.18, distance(toDisplay(base), V.asphaltRef.rgb));
    float3 aTint = mix(float3(1.0), V.asphaltTint.rgb, aNear * (1.0 - plaza));
    out *= aTint;
    float hold = (1.0 - grassy) * (1.0 - smoothstep(0.42, 0.7, lum)) * (1.0 - plaza);
    float pHold = dot(V.paintAmt, float4(1.0)) > 0.0 ? (1.0 - grassy) * (1.0 - plaza) : 0.0;
    float pMask = 0.0;
    if ((V.roadTex.x + V.roadTex.y + V.roadTex.z > 0.0 || pHold > 0.0) && abs(world.y) < 0.1 && max(hold, pHold) > 0.0) {
        float pix = step(1e-4, V.roadTexPixel.x);
        float texel = max(V.roadTexPixel.x, 1e-4);
        float2 wq = mix(world.xz, (floor(world.xz / texel) + 0.5) * texel, pix);
        float2 tp = wq - float2(0.0, wq.y > V.riverZ.x ? V.riverZ.y : 0.0);
        float2 tl = floor((tp + V.grid.xy) / V.grid.z + 0.5);
        float2 td = abs(tp + V.grid.xy - tl * V.grid.z);
        float aX = fmod(floor(V.art.x / exp2(tl.y)), 2.0);
        float aZ = fmod(floor(V.art.y / exp2(tl.x)), 2.0);
        float hX = mix(V.art.z, V.art.w, aX);
        float hZ = mix(V.art.z, V.art.w, aZ);
        float realX = step(-0.5, tl.y) * step(tl.y, V.roadTexGrid.y + 0.5);
        float realZ = step(-0.5, tl.x) * step(tl.x, V.roadTexGrid.x + 0.5);
        float inX = smoothstep(-0.12, 0.12, hX - td.y) * realX;
        float inZ = smoothstep(-0.12, 0.12, hZ - td.x) * realZ;
        float tn = pnoise(nz, wq / 11.0 + V.roadTex.w);
        // isLite: the game's look sets the tone to 0 (uRoadTex.x) and leaves pixel art off, where the
        // tone's three noises and the grain's hash are multiplied away.
        float2 run = isLite && V.roadTex.x == 0.0 ? float2(0.0) : roadTone(V, nz, wq);
        float tv = (run.x + V.roadTexTune.w) * V.roadTex.x + (tn - 0.35) * V.roadTex.y;
        float3 ratio = (tv + 1.0) * (float3(1.0, 0.1, -1.0) * (run.y * V.roadTex.x * 0.6) + 1.0);
        if (V.roadTexFine.x + V.roadTexFine.y > 0.0) {
            float g1 = pnoise(nz, wq / 1.3 + 7.0);
            float sp = isLite && pix < 0.5 ? 0.5 : fhash(wq * 7.31 + 3.0);
            float g2 = mix(pnoise(nz, wq / 0.45 + 31.0), (step(1.0 - V.roadTexDetail.w, sp) - step(sp, V.roadTexDetail.w)) * 0.9 + 0.5, pix);
            float lx = (1.0 - smoothstep(0.2, 0.9, abs(td.y - (hX - V.roadTexGrid.z)))) * inX
                     * (1.0 - smoothstep(1.0, 8.0, mix(9.0, td.x - hZ, realZ)));
            float lz = (1.0 - smoothstep(0.2, 0.9, abs(td.x - (hZ - V.roadTexGrid.z)))) * inZ
                     * (1.0 - smoothstep(1.0, 8.0, mix(9.0, td.y - hX, realX)));
            float soft = roadStain(V, wq, max(lx, lz), g1);
            float stain = mix(soft, step(0.4, soft), pix) * max(inX, inZ) * V.roadTexFine.x;
            ratio *= ((g1 - 0.5) * 0.6 * (1.0 - pix) + (g2 - 0.5) * 0.4) * V.roadTexFine.y * 2.0 + 1.0;
            ratio *= 1.0 - stain * float3(0.9, 1.0, 1.15);
        }
        ratio = mix(float3(1.0), ratio, V.roadTexDetail.y);
        // The splat map (game/roadpaint.js: the road's wear), toward each channel's colour.
        if (dot(V.paintAmt, float4(1.0)) > 0.0) {
            float2 puv = (wq - V.paintBox.xy) * V.paintBox.zw;
            float inside = step(0.0, puv.x) * step(0.0, puv.y) * step(puv.x, 0.9999) * step(puv.y, 0.9999);
            float4 pm = roadPaint.sample(paintSampler, clamp(puv, 0.0, 1.0), level(0)) * V.paintAmt * inside;
            pMask = clamp(max(max(pm.r, pm.g), max(pm.b, pm.a)), 0.0, 1.0);
            float3 alb = toDisplay(diffuse) * aTint * ratio;
            float3 painted = mix(mix(mix(mix(alb, V.paintC0.rgb, pm.r), V.paintC1.rgb, pm.g), V.paintC2.rgb, pm.b), V.paintC3.rgb, pm.a);
            ratio *= painted / max(alb, float3(1e-3));
        }
        if (pix > 0.5) {
            float lv = (ratio.r + ratio.g + ratio.b) / 3.0;
            ratio *= floor(lv / V.roadTexPixel.y + 0.5) * V.roadTexPixel.y / max(lv, 1e-3);
        }
        out *= mix(float3(1.0), ratio, max(hold, pMask * pHold));
    }
    return out;
}

// --- The water (city/gpuwater.js), the smooth style ------------------------------------------------
// One set of river uniforms and constants for every body of water; still water adds its outline
// and its tuning per draw.
struct Water {
    float4 sky, wall, grime, trim, soffit, bed, quay;  // linear rgb
    float4 edges;    // xy the water's two edges (z), zw the kerb lines a bridge spans
    float4 sea;      // x the mouth, y 1 with a sea, z the south shore, w the clock
    float4 basin;    // the basin's quay lines (z) and where its piers end (x)
    float4 bridges[3];
    float4 k0;       // KERB_H, WATER_Y, GRIME_RISE, GRIME_DEPTH
    float4 k1;       // RAIL_H, RAIL_W, DECK_THICK, BED_EDGE
    float4 k2;       // BED_MID, RIM_W, RIM_REFLECT, RIM_GLOW
    float4 k3;       // RIM_GLOW_W, SMOOTH_AMP, SMOOTH_DETAIL, EDGE_SOFT
    float4 k4;       // SEA_BED, SEA_RUN_IN, F0, REFLECT_FLOOR
    float4 k5;       // ABSORB, SHINE
    float4 k6;       // GLINT, CAUSTIC, CAUSTIC_DEEP, CAUSTIC_REACH
    float4 reach[3]; // the banks' swells: x0, x1, how far north and how far south
    float4 isle, isleLobes;  // the sandbar's middle and half-axes, and its outline's two lobes
    float4 sand, shelf, foam, tintShallow, tintDeep, reflectTint;  // linear rgb
    float4 k7;       // REACH_SHOULDER, ISLE_SHELF, BED_LEDGE, BED_SLOPE
    float4 k8;       // CAUSTIC_SCALE, CAUSTIC_STRETCH, FLOW_SPEED, FLOW_SHADE
    float4 k9;       // FLOW_SHEEN, FOAM, FOAM_W, ISLE_ROLL
    float4 bend;     // the bend put in by hand: where it starts, its two radii (0 is none), what its straight covers in x
    float4 turn;     // the sine and cosine of that straight's heading, the angle, and how long it all is
    float4 wide;     // what it adds to the width at its start, middle and end, and how far before it that comes in
    float4 ease;     // the south bank's way in: where it starts, how far west it runs, the two terms of its cubic
};

static float2 whash2(float2 c) {
    return fract(sin(float2(dot(c, float2(127.1, 311.7)), dot(c, float2(269.5, 183.3)))) * 43758.5453);
}

static float2 wave(float2 p, float t, float kx, float kz, float w, float a, float sign) {
    return cos(dot(p, float2(kx, kz)) + t * (w * sign)) * a * float2(kx, kz);
}

static float3 waterSmooth(constant Water& W, float2 p, float amp) {
    float t = W.sea.w;
    float2 g = wave(p, t, 0.78, 0.22, 1.25, 0.50, -1) + wave(p, t, 0.52, -0.98, 1.65, 0.35, -1)
             + wave(p, t, -0.64, 0.92, 1.05, 0.30, 1) + wave(p, t, 1.55, 0.58, 2.2, 0.20, -1);
    float2 dd = wave(p, t, 2.1, 0.9, 2.6, 0.50, -1) + wave(p, t, -1.3, 2.3, 2.9, 0.40, -1)
              + wave(p, t, 2.7, -1.6, 3.4, 0.30, -1) + wave(p, t, 0.6, 3.1, 2.3, 0.25, 1);
    float2 slope = (g + dd * W.k3.z) * amp;
    return normalize(float3(-slope.x, 1.0, -slope.y));
}

static float3 causticTurn(float3 a) {
    return float3(dot(a, float3(-2, -1, 2)), dot(a, float3(3, -2, 1)), dot(a, float3(1, 2, 2)));
}
static float caustic(constant Water& W, float2 p) {
    float3 a = causticTurn(float3(p * W.k8.x, W.sea.w * 0.14)) * 0.4;
    float d = length(0.5 - fract(a));
    a = causticTurn(a) * 0.3;
    d = min(d, length(0.5 - fract(a)));
    a = causticTurn(a) * 0.2;
    d = min(d, length(0.5 - fract(a)));
    return pow(clamp(d * 1.72, 0.0, 1.0), 6.0) * 1.6;
}

static float waterNoise(float2 p) {
    float2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(whash2(i).x, whash2(i + float2(1, 0)).x, f.x),
               mix(whash2(i + float2(0, 1)).x, whash2(i + float2(1, 1)).x, f.x), f.y);
}

/// How far along a ray the bend's far bank is looked for.
constant float BEND_LOOK = 14.0;

/// What the river has past its own width `s` along the middle of the bend (`RiverBend.wideAt`, Sim/HandMap.swift).
static float waterWideAt(constant Water& W, float s) {
    float h = W.turn.w * 0.5;
    if (s <= 0.0) return W.wide.x * smoothstep(0.0, 1.0, 1.0 + s / W.wide.w);
    return s < h ? mix(W.wide.x, W.wide.y, smoothstep(0.0, 1.0, s / h)) : mix(W.wide.y, W.wide.z, smoothstep(0.0, 1.0, (s - h) / h));
}
/// How far past its straight line the south bank is at x on its way into the bend, and how steeply.
static float2 waterEaseAt(constant Water& W, float x) {
    float over = max(W.ease.y, 1e-3);
    float u = max(0.0, (W.ease.x - x) / over);
    return float2(u * u * (W.ease.z + W.ease.w * u), u * (2.0 * W.ease.z + 3.0 * W.ease.w * u) / over);
}
/// The gap to the south bank, given the one the bend's own arcs would have.
static float waterEaseGap(constant Water& W, float2 p, float arcs) {
    float to = W.ease.x - W.ease.y;
    if (W.ease.y <= 0.0 || p.x <= to) return arcs;
    float2 e = waterEaseAt(W, p.x);
    float gap = (W.edges.y + e.x - p.y) * mix(1.0, rsqrt(1.0 + e.y * e.y), smoothstep(0.0, 4.0, W.bend.x - p.x));
    return mix(arcs, gap, smoothstep(0.0, 0.4, p.x - to));
}
/// How far p is off the north bank and the south round the bend, square to each.
static float2 waterBendGaps(constant Water& W, float2 p) {
    float r1 = W.bend.y, r2 = W.bend.z, r = (r1 + r2) * 0.5;
    float2 v = p - float2(W.bend.x, W.edges.y + r1);
    float2 along = float2(-W.turn.y, W.turn.x), across = -W.turn.xy;
    if (dot(v, along) < 0.0) {
        float e = waterWideAt(W, r * atan2(-v.x, -v.y)) * 0.5;
        return float2(r2 - length(v) + e, waterEaseGap(W, p, length(v) - r1 + e));
    }
    float2 w = v - across * (r1 + r2) - along * (W.bend.w / W.turn.y);
    if (dot(w, along) < 0.0) {
        float e = waterWideAt(W, r * W.turn.z + dot(v, along)) * 0.5;
        return float2(r2 - dot(v, across) + e, waterEaseGap(W, p, dot(v, across) - r1 + e));
    }
    float o = w.x > 0.0 ? length(w) : w.y;
    float e = waterWideAt(W, W.turn.w - (w.x > 0.0 ? r * atan2(w.x, w.y) : 0.0)) * 0.5;
    return float2(o - r1, r2 - o) + e;
}
static bool waterBends(constant Water& W, float x) { return W.bend.y > 0.0 && x < W.bend.x; }

/// The channel's two edges at this x, swells and all. Round the bend a bank is no simple answer at one x:
/// `waterBendGaps` has it.
static float2 waterShore(constant Water& W, float x) {
    float2 e = W.edges.xy;
    for (int k = 0; k < 3; k++) {
        float4 r = W.reach[k];
        float w = (r.y - r.x) * W.k7.x;
        float b = smoothstep(0.0, 1.0, (x - r.x) / w) * smoothstep(0.0, 1.0, (r.y - x) / w);
        e += float2(-r.z, r.w) * b;
    }
    if (waterBends(W, x)) return float2(-1e4, 1e4);
    if (W.bend.y > 0.0) {
        float by = 0.5 * waterWideAt(W, W.bend.x - x);
        e += float2(-by, W.ease.y > 0.0 ? waterEaseAt(W, x).x : by);
    }
    return e;
}

/// How far along `d` the curving far bank is.
static float waterFarBank(constant Water& W, float3 p, float3 d) {
    float s = 0.0;
    // Round the bend the bank is steeper than the ray and walking onto it runs away, so it is closed in on.
    if (waterBends(W, p.x + d.x * BEND_LOOK)) {
        float hi = BEND_LOOK;
        for (int k = 0; k < 7; k++) {
            float m = (s + hi) * 0.5;
            float2 q = p.xz + d.xz * m;
            if ((waterBends(W, q.x) ? waterBendGaps(W, q).x : q.y - waterShore(W, q.x).x) > 0.0) s = m; else hi = m;
        }
        return hi < BEND_LOOK ? (s + hi) * 0.5 : 1e3;
    }
    for (int k = 0; k < 4; k++) s = (p.z - waterShore(W, p.x + d.x * min(s, 12.0)).x) / max(-d.z, 1e-3);
    return s;
}

/// How far out from the sandbar's waterline.
static float waterIsleDist(constant Water& W, float2 p) {
    if (W.isle.z <= 0.0) return 1e3;
    float2 off = p - W.isle.xy;
    float2 n = off / W.isle.zw;
    float ang = atan2(n.y, n.x);
    float k = 1.0 + W.isleLobes.x * sin(2.0 * ang + W.isleLobes.y) + W.isleLobes.z * sin(3.0 * ang + W.isleLobes.w);
    return max(length(off) * (1.0 - k / max(length(n), 1e-4)), 0.0);
}

/// The current's streaks, 0 on a slick to 1 on a riffle.
static float waterFlow(constant Water& W, float2 p, float2 bank, float isleOut) {
    float t = W.sea.w;
    float lane = (p.y - (bank.x + bank.y) * 0.5) * 15.0 / max(bank.y - bank.x, 1.0);
    if (W.isle.z > 0.0) lane -= 2.2 * clamp((p.y - W.isle.y) / max(W.isle.w, 1e-3), -1.0, 1.0) * exp(-0.45 * isleOut);
    float x = p.x - t * W.k8.z;
    float y = lane + 0.5 * sin(x * 0.23 + lane * 0.4);
    float n = waterNoise(float2(x * 0.13, y * 0.95)) * 0.6 + waterNoise(float2(x * 0.3 - t * 0.1, y * 2.3 + 17.0)) * 0.4;
    return smoothstep(0.28, 0.72, n);
}

/// The lapping line, and the one that rolls in to the sandbar.
static float waterFoam(constant Water& W, float2 p, float edge, float isleOut) {
    float t = W.sea.w, s = p.x + p.y;
    float swash = sin(s * 0.9 - t * 0.8) + 0.6 * sin(s * 2.3 + t * 1.1);
    float broken = 0.62 + 0.38 * sin(p.x * 3.7 - p.y * 2.9 + 1.4 * sin(s * 1.3 + t * 0.5));
    float w = W.k9.z * (1.0 + 0.45 * swash);
    float line = 1.0 - smoothstep(w, w + 0.12, min(edge, isleOut * 0.7));
    float ph = fract(t * 0.11 + 0.06 * sin(s * 0.7));
    float roll = 1.0 - smoothstep(0.05, 0.17, abs(isleOut - (1.0 - ph) * W.k9.w));
    return max(line * (0.55 + 0.45 * broken), roll * broken * smoothstep(0.0, 0.35, ph) * (1.0 - smoothstep(0.8, 1.0, ph)));
}

static float3 wlit(constant Frame& f, float3 albedo, float3 n) {
    float3 irr = mix(f.hemiGround.rgb, f.hemiSky.rgb, n.y * 0.5 + 0.5) + f.sunColor.rgb * saturate(dot(n, f.sunDir.xyz));
    return albedo * irr / M_PI_F;
}

static float wallAt(constant Water& W, float x) { return W.sea.y > 0.0 ? step(x, W.sea.x) : 1.0; }

static int basinHit(constant Water& W, float3 p, float3 d, thread float& best) {
    int face = 0;
    if (W.sea.y > 0.0) {
        if (p.x > W.sea.x && d.x < 0.0) {
            float sb = (p.x - W.sea.x) / -d.x;
            float zb = p.z + d.z * sb;
            if (sb < best && zb > W.basin.x && zb < W.basin.y && (zb < W.edges.x || zb > W.edges.y)) { best = sb; face = 1; }
        }
        if (p.z > W.basin.x && d.z < 0.0) {
            float sq = (p.z - W.basin.x) / -d.z;
            float xq = p.x + d.x * sq;
            if (sq < best && xq > W.sea.x && xq < W.basin.z) { best = sq; face = 2; }
        }
    }
    return face;
}

static float edgeDist(constant Water& W, float2 p) {
    float2 e = waterShore(W, p.x);
    float d = min(p.y - e.x, e.y - p.y);
    if (waterBends(W, p.x)) {
        float2 g = waterBendGaps(W, p);
        d = min(g.x, g.y);
    }
    bool atSea = W.sea.y > 0.0;
    if (atSea && p.x <= W.sea.x && d < 0.0) return 1e3;
    if (atSea && p.x > W.sea.x) {
        if (p.y < W.basin.x || p.y > W.basin.y) return 1e3;
        d = (p.y > W.edges.x && p.y < W.edges.y)
            ? min(length(p - float2(W.sea.x, W.edges.x)), length(p - float2(W.sea.x, W.edges.y)))
            : p.x - W.sea.x;
        if (p.x < W.basin.z) d = min(d, min(p.y - W.basin.x, W.basin.y - p.y));
        return max(d, 0.0);
    }
    return max(d, 0.0);
}

static float deckAt(constant Water& W, float z, float rise) {
    float u = clamp((z - W.edges.z) / (W.edges.w - W.edges.z), 0.0, 1.0);
    float s = sin(u * M_PI_F);
    return rise * s * s;
}

static float3 reflectChannel(constant Frame& f, constant Water& W, float3 p, float3 r) {
    float kerbH = W.k0.x, waterY = W.k0.y;
    float best = waterFarBank(W, p, r);
    float wallHere = best > 0.0 ? wallAt(W, p.x + r.x * best) : 0.0;
    if (wallHere <= 0.0) best = 1e6;
    int face = basinHit(W, p, r, best);
    if (face > 0) wallHere = 1.0;
    float y = p.y + r.y * best;
    float grimeT = 1.0 - clamp((y - waterY) / W.k0.z, 0.0, 1.0);
    float grimeW = grimeT * grimeT * W.k0.w;
    float3 wallG = mix(W.wall.rgb, W.grime.rgb, grimeW);
    float3 quayG = mix(W.quay.rgb, W.grime.rgb, grimeW);
    float3 wall = face == 0 ? wlit(f, wallG, float3(0, 0, 1)) : face == 1 ? wlit(f, quayG, float3(1, 0, 0)) : wlit(f, quayG, float3(0, 0, 1));
    float3 col = mix(wall, W.sky.rgb, smoothstep(kerbH - W.k3.w, kerbH + W.k3.w, y));
    float up = y - kerbH;
    float aa = max(fwidth(up), 1e-4);
    float railH = W.k1.x, railW = W.k1.y;
    float rail = (1.0 - smoothstep(-aa + railW, aa + railW, abs(up - (railH - railW / 2.0))))
               + (1.0 - smoothstep(-aa + railW * 0.7, aa + railW * 0.7, abs(up - railH * 0.5)));
    col = mix(col, wall, face == 0 ? clamp(rail, 0.0, 1.0) * 0.6 : 0.0);
    col = mix(W.sky.rgb, col, wallHere);
    for (int k = 0; k < 3; k++) {
        float4 b = W.bridges[k];
        if (b.w > 0.0) {
            float sIn = max(0.0, (p.x - b.y) / -r.x);
            float sOut = min((p.x - b.x) / -r.x, best);
            if (sOut > sIn) {
                float yIn = p.y + r.y * sIn;
                float top = deckAt(W, p.z + r.z * sIn, b.z);
                if (yIn >= top - W.k1.z && yIn <= top + kerbH) {
                    col = mix(col, wlit(f, W.trim.rgb, float3(1, 0, 0)), b.w);
                    best = sIn;
                } else if (yIn < top - W.k1.z) {
                    float yOut = p.y + r.y * sOut;
                    if (yOut >= deckAt(W, p.z + r.z * sOut, b.z) - W.k1.z) {
                        col = mix(col, wlit(f, W.soffit.rgb, float3(0, -1, 0)), b.w);
                        best = sIn;
                    }
                }
            }
        }
    }
    return p.z > W.sea.z ? W.sky.rgb : col;
}

static float stillEdge(constant DrawU& d, float3 world) {
    float2 off = world.xz - d.pond.xy;
    if (d.water == 3) {   // the rink: inside distance to a rounded rectangle
        float rc = d.lobes.x;
        float2 q = abs(off) - d.pond.zw + rc;
        return max(-(length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rc), 0.0);
    }
    if (d.water == 4) {   // the lake: a lobed ellipse
        float2 n = off / d.pond.zw;
        float ang = atan2(n.y, n.x);
        float k = 1.0 + sin(ang * 2.0 + d.lobes.y) * d.lobes.x + sin(ang * 3.0 + d.lobes.w) * d.lobes.z;
        float t = max(length(n), 1e-4);
        return max(length(off) * (k / t - 1.0), 0.0);
    }
    float ang = atan2(off.y, off.x);   // the duck pond: a lobed circle
    float fr = 1.0 - (sin(ang * 2.0 + d.lobes.y) + 1.0) * (0.5 * d.lobes.x) - (sin(ang * 3.0 + d.lobes.w) + 1.0) * (0.5 * d.lobes.z);
    return max(fr * d.pond.z - d.pond.w - length(off), 0.0);
}

/// WaterLighting.finish: the lit surface (`outgoing`, lit off the wave normal) into the water.
static float3 waterFinish(constant Frame& f, constant Water& W, constant DrawU& d, float3 outgoing, float3 diffuse,
                          float3 world, float3 waterN, float3 spec, float3 sun, float wet) {
    float3 V = f.cameraBack.xyz;
    float3 rd = refract(-V, waterN, 0.7518797);
    float3 irr = outgoing / max(diffuse, float3(0.02));
    float cosT = saturate(dot(waterN, V));
    float F0 = W.k4.z, floor_ = W.k4.w;
    float fresnel = F0 + pow(1.0 - cosT, 5.0) * (1.0 - F0);
    float3 absorb = W.k5.xyz;
    float glint = W.k6.x;
    if (d.water >= 2) {
        float edge = stillEdge(d, world);
        float shelf = smoothstep(0.0, d.tuneA.z, edge);
        float depth = mix(d.tuneA.x, d.tuneA.y, shelf);
        float s = depth / max(-rd.y, 1e-3);
        float3 seen = world + rd * s;
        float3 under = W.bed.rgb * (whash2(floor(seen.xz * 1.3)).x * 0.5 + 0.75)
            * (irr + sun * (mix(W.k6.y, W.k6.z, shelf) / M_PI_F) * caustic(W, seen.xz));
        float3 body = mix(outgoing, under, exp(-absorb * s));
        float fres = max((fresnel * (1.0 - floor_) + floor_) * d.tuneA.w, (1.0 - smoothstep(0.0, d.tuneB.x, edge)) * d.tuneB.y);
        return mix(body, W.sky.rgb, fres) + spec * glint + W.sky.rgb * d.tuneB.z * (1.0 - smoothstep(0.0, d.tuneB.w, edge));
    }
    float2 bank = waterShore(W, world.x);
    if (waterBends(W, world.x)) bank = world.z + float2(-1.0, 1.0) * waterBendGaps(W, world.xz);
    float edge = edgeDist(W, world.xz);
    float isleOut = waterIsleDist(W, world.xz);
    float shoal = smoothstep(0.0, W.k7.y, isleOut);
    float bedShelf = smoothstep(W.k7.z, W.k7.z + W.k7.w, edge);
    float seaward = max(W.sea.y > 0.0 ? smoothstep(W.sea.x - W.k4.y, W.sea.x, world.x) : 0.0, step(W.sea.z, world.z));
    float depth = mix(mix(W.k1.w, W.k2.x, bedShelf), W.k4.x, seaward) * wet * mix(0.05, 1.0, shoal);
    float deep = clamp(depth / W.k2.x, 0.0, 1.0);
    float sBed = depth / max(-rd.y, 1e-3);
    float sWall = (rd.z < 0.0 && world.z > bank.x && world.z < W.sea.z) ? waterFarBank(W, world, rd) : 1e6;
    if (wallAt(W, world.x + rd.x * sWall) < 0.5) sWall = 1e6;
    int sunk = basinHit(W, world, rd, sWall);
    float s = min(sBed, sWall);
    float3 seen = world + rd * s;
    float3 under = sWall < sBed
        ? mix(sunk == 0 ? W.wall.rgb : W.quay.rgb, W.grime.rgb, W.k0.w) * (step(0.5, fract(seen.y * 1.6)) * 0.18 + 0.82)
        : mix(W.sand.rgb, mix(W.shelf.rgb, W.bed.rgb, smoothstep(0.0, 0.6, deep)) * (whash2(floor(seen.xz * 1.3)).x * 0.28 + 0.86), shoal);
    // The web of light is the margins' alone: it is gone CAUSTIC_REACH of the way down.
    float web = mix(W.k6.y, W.k6.z, smoothstep(0.0, W.k6.w, deep)) / M_PI_F;
    under *= irr + sun * web * caustic(W, seen.xz * float2(W.k8.y, 1.0));
    float flow = (waterFlow(W, world.xz, bank, isleOut) - 0.5) * smoothstep(0.05, 0.4, deep);
    float3 body = mix(outgoing * mix(W.tintShallow.rgb, W.tintDeep.rgb, deep), under, exp(-absorb * s)) * (1.0 + flow * W.k8.w);
    float3 refl = reflectChannel(f, W, world, reflect(-V, waterN)) * mix(float3(1.0), W.reflectTint.rgb, smoothstep(0.1, 0.6, deep));
    float fres = max((fresnel * (1.0 - floor_) + floor_) * (1.0 + flow * W.k9.x), (1.0 - smoothstep(0.0, W.k2.y, edge)) * W.k2.z);
    float3 water = mix(body, refl, fres) + spec * glint + W.sky.rgb * W.k2.w * (1.0 - smoothstep(0.0, W.k3.x, edge));
    water = mix(water, W.foam.rgb * irr, waterFoam(W, world.xz, edge, isleOut) * W.k9.y);
    return mix(outgoing, water, wet);
}

/// The irradiance of the frame's point lights at `p` facing `n` (three's getDistanceAttenuation:
/// `1 / max(d^decay, 0.01)`, times `saturate(1 - (d / distance)^4)^2`).
static float3 pointDirect(constant Frame& f, float3 p, float3 n) {
    float3 sum = float3(0.0);
    int count = min(int(f.lights.x), 6);
    for (int i = 0; i < count; i++) {
        float3 L = f.lightPos[i].xyz - p;
        float d = length(L);
        float fall = 1.0 / max(pow(d, f.lightCol[i].w), 0.01);
        float r = saturate(1.0 - pow(d / f.lightPos[i].w, 4.0));
        fall *= r * r;
        sum += f.lightCol[i].rgb * (fall * max(dot(n, L / max(d, 1e-4)), 0.0));
    }
    return sum;
}

// game/glint.js `streak`: a falloff along q.x to `len`, squared, times a thin one across that
// narrows toward the tip. The width is floored as glintNodes floors it (a zero-width smoothstep).
static float glintStreak(float2 q, float len, float width) {
    float along = 1.0 - smoothstep(0.0, len, abs(q.x));
    float across = 1.0 - smoothstep(0.0, max(width * (1.0 - abs(q.x) / len), 1e-5), abs(q.y));
    return along * along * across;
}

// game/gpultrain.js `dither`: the 4x4 ordered threshold in (0, 1) at this pixel, as WebGPU counts
// rows (down the screen), which Metal does too.
static float lBayer(float2 at) {
    float2 p = floor(at);
    float x0 = fmod(p.x, 2.0), x1 = floor(fmod(p.x, 4.0) / 2.0);
    float y0 = fmod(p.y, 2.0), y1 = floor(fmod(p.y, 4.0) / 2.0);
    return (abs(x0 - y0) * 8.0 + y0 * 4.0 + abs(x1 - y1) * 2.0 + y1 + 0.5) / 16.0;
}

// game/gpultrain.js `fadeNodesOn`: how much of the L is kept here, 1 solid. Off the island past
// whichever coast is nearest, and down to FADE_FLOOR within FADE_IN..FADE_OUT of each subject.
static float lKeep(constant Frame& f, float3 at) {
    float4 c = f.lcoast;
    float past = max(max(-at.x - c.x, at.x - c.y), max(-at.z - c.z, at.z - c.w));
    float edge = clamp(past / f.lradius.w, 0.0, 1.0);
    float keep = 1.0 - edge * edge * (3.0 - 2.0 * edge);
    for (int k = 0; k < 8; k++) {
        float4 s = f.lfade[k];
        float fall = 1.0 - smoothstep(f.lradius.x, f.lradius.y, length(at.xz - s.xy));
        keep = min(keep, mix(1.0, f.lradius.z, fall * s.z));
    }
    return keep;
}

// game/manholesteam.js steamNodes: the plume in a vent's quad, as PUFFS soft puffs on a staggered
// loop plus the one sitting on the lid. x: the shade the colour and the glow take, y: what the
// alpha is multiplied by. `plume` is aPlume, `vent` (aSeed, aKick.x, aKick.y).
static float2 steamPuffs(NoiseTex nz, float2 plume, float3 vent, float time) {
    const float BASE_U = 0.35, PLUME_W = 7.0, PLUME_H = 8.5, LEAN = 2.4, WISP_RISE = 3.4;
    const float PUFFS = 12.0, PUFF_LIFE = 3.6, OPACITY = 0.7;
    float seed = vent.x;
    float2 kick = vent.yz;
    float t = time + seed * 37.0;
    float2 p = float2((plume.x - BASE_U) * PLUME_W, plume.y * PLUME_H);
    float breath = sin(t * 0.55) * 0.12 + sin(t * 1.7 + 1.3) * 0.08 + 0.8;
    float cover = 0.0, shade = 0.0;
    for (int k = 0; k < 12; k++) {
        float fk = float(k);
        float cyc = t * (1.0 / PUFF_LIFE) + fk / PUFFS + fhash(float2(fk, seed)) * 0.13;
        float fr = fract(cyc);
        float gen = floor(cyc);
        float gust = fhash(float2(gen * 13.0 + fk, seed + 1.0));
        float drift = fhash(float2(gen * 7.0 + fk, seed + 2.0)) - 0.5;
        float rise = 1.0 - pow(1.0 - fr, 1.4);
        float y = rise * WISP_RISE + 0.25;
        float h = y / PLUME_H;
        float x = pow(rise, 1.2) * LEAN + drift * 1.6 * rise + rise * 0.5 * sin(t * 0.9 + fk * 2.4)
            + kick.x * kick.y * 1.8 * sqrt(rise);
        float r = mix(0.55, 1.7, pow(fr, 0.7)) * (kick.x * 0.3 + 1.0);
        float2 d = (p - float2(x, y)) / float2(r * mix(1.0, 1.5, fr), r * mix(0.8, 0.45, fr));
        float rim = (pnoise(nz, p * 1.9 + float2(fk * 7.3, t * -0.8 + fk * 3.1)) - 0.5) * 0.7;
        float a = (1.0 - smoothstep(0.0, 1.0, length(d) + rim)) * smoothstep(0.0, 0.08, fr)
            * (1.0 - smoothstep(0.1, 0.85, fr)) * mix(0.35, 0.8, gust)
            * (1.0 - kick.x * 0.9 * (1.0 - smoothstep(0.15, 0.55, h)));
        float lit = clamp(d.y * 0.45 + 0.55, 0.0, 1.0);
        shade += lit * a * (1.0 - cover);
        cover += a * (1.0 - cover);
    }
    float2 dl = (p - float2(0.0, 0.45)) / float2(0.85, 0.55);
    float foot = (1.0 - smoothstep(0.2, 1.0, length(dl))) * 0.45 * (1.0 - kick.x * 0.9);
    shade += 0.8 * foot * (1.0 - cover);
    cover += foot * (1.0 - cover);
    return float2(mix(0.78, 1.0, shade / max(cover, 1e-3)), cover * breath * OPACITY);
}

fragment FOut fs_main(VOut in [[stage_in]],
                      bool front [[front_facing]],
                      constant Frame& f [[buffer(0)]],
                      constant DrawU& d [[buffer(1)]],
                      constant ProcU& P [[buffer(2)]],
                      depth2d<float> shadowMap [[texture(0)]],
                      texture3d<float> lut [[texture(1)]],
                      constant Pave& V [[buffer(3)]],
                      texture2d<float> map [[texture(2)]], texture2d<float> alphaMap [[texture(3)]],
                      sampler mapSampler [[sampler(0)]], sampler alphaSampler [[sampler(1)]],
                      constant Water& W [[buffer(4)]],
                      texture2d<float> roadPaint [[texture(4)]],
                      NoiseTex nz [[texture(9)]], texture2d<float> fogLine [[texture(11)]],
                      constant WeatherU& wu [[buffer(5), function_constant(useWeather)]],
                      texture2d<float> wetMap [[texture(5), function_constant(useWeather)]],
                      texture2d<float> mirror [[texture(6), function_constant(useWeather)]],
                      texture2d<float> tracks [[texture(7), function_constant(useWeather)]],
                      texture2d<float> trail [[texture(10), function_constant(useWeather)]],
                      constant Gloss& G [[buffer(6), function_constant(useGloss)]],
                      texture2d<float> glossCity [[texture(8), function_constant(useGloss)]],
                      texture2d<float> mirrorBlurred [[texture(13), function_constant(useBlurred)]],
                      texture2d<float> rippleTile [[texture(11), function_constant(useRippleTile)]]) {
    FOut o;
    if (useGlow) o.glow = float4(0.0);
    if (d.flags & 32) {   // a stencil mask or a shader effect: its fill and blend, none of its look
        o.color = float4(0.0);
        if (useMRT) o.share = float4(0.0);
        return o;
    }
    if (useWeather && (d.flags & 16777216u)) {
        // The beam (lights.js coneNodes): brightest where the view looks through most of it, soft at
        // the silhouette, faded along its length. Additive, display, ungraded.
        float along = in.lit;
        float facing = abs(normalize((f.view * float4(in.nrm, 0.0)).xyz).z);
        float a = pow(max(1.0 - along, 0.0), 1.6) * smoothstep(0.0, 0.1, along) * facing;
        o.color = float4(wu.beamColor.rgb * a * wu.beamColor.w, 1.0);
        if (useMRT) o.share = float4(0.0);
        return o;
    }
    if (d.flags & 268435456u) {
        // The fender's glint (game/glint.js FRAG, its TSL twin glintNodes): two long thin streaks on
        // the quad's axes, a shorter diagonal pair at 0.55, and a hot core. A shader material that
        // writes display values raw (`userData.display`): no grade, no haze, no bloom (its bloom
        // level is 0). Additive, so colour times strength is the light.
        float2 p = in.uv * 2.0 - 1.0;
        float2 q = float2(p.x - p.y, p.x + p.y) * 0.7071;
        float a = glintStreak(p, 1.0, 0.07) + glintStreak(p.yx, 1.0, 0.07)
            + 0.55 * (glintStreak(q, 0.45, 0.05) + glintStreak(q.yx, 0.45, 0.05));
        float r = length(p);
        // `uCore`: the core's radius, the halo's and its weight. A camera flash (Game/Paparazzi.swift)
        // brings a fatter one in tuneB; the glint leaves it at zero and takes GLINT_CORE.
        float3 core = d.tuneB.x > 0.0 ? d.tuneB.xyz : float3(0.16, 0.42, 0.25);
        a += 0.9 * (1.0 - smoothstep(0.0, core.x, r));
        a += core.z * (1.0 - smoothstep(0.0, core.y, r));
        o.color = float4(d.tuneA.rgb * min(a, 1.4) * d.tuneA.w, 1.0);
        if (useMRT) o.share = float4(0.0);
        return o;
    }
    uint effect = (d.flags & 536870912u) ? uint(d.tuneA.x) : 0u;
    if (effect != 0u && effect != EFFECT_STEAM && effect != EFFECT_GLOW && effect != EFFECT_ROBO_BAND) {
        // The beams, the pool and the shade: unlit twins that write their numbers to the canvas as
        // they stand (`display: true`): no grade, no haze, no bloom. tuneB rgb uColor, w uStrength.
        float3 uColor = d.tuneB.rgb;
        float uStrength = d.tuneB.w;
        float4 c = float4(0.0, 0.0, 0.0, 1.0);
        if (effect == EFFECT_CONE) {
            // Orthographic: the view direction is view-space +Z everywhere. `along` is the cone's
            // local x over CONE_LEN (4.6), before the beam's own scale.
            float along = in.uv.x / 4.6;
            float facing = abs(normalize((f.view * float4(in.nrm, 0.0)).xyz).z);
            float a = pow(max(1.0 - along, 0.0), 1.6) * smoothstep(0.0, 0.1, along) * facing;
            c.rgb = uColor * a * uStrength;
        } else if (effect == EFFECT_HELI_BEAM) {
            float along = in.uv.x;
            float facing = abs(normalize((f.view * float4(in.nrm, 0.0)).xyz).z);
            float a = smoothstep(0.0, 0.12, along) * (1.0 - along * 0.45) * facing * facing;
            c.rgb = uColor * a * uStrength;
        } else if (effect == EFFECT_HELI_POOL) {
            float a = 1.0 - smoothstep(0.3, 1.0, length(in.uv));
            c.rgb = uColor * (a * a * (3.0 - 2.0 * a)) * uStrength;
        } else if (effect == EFFECT_HELI_SHADE) {
            float r = length(in.uv) * 2.4;
            float a = smoothstep(0.75, 1.4, r) * (1.0 - smoothstep(1.4, 2.4, r));
            c = float4(0.02, 0.03, 0.06, a * uStrength);
        }
        o.color = c;
        if (useMRT) o.share = float4(0.0, 0.0, 0.0, c.a);
        return o;
    }
    if (useWeather && (d.flags & 524288u)) {
        // A street lamp's pool (gpulit.js poolTwin): additive, display, ungraded.
        o.color = float4(lampPool(in.uv, in.lit, wu), 1.0);
        if (useMRT) o.share = float4(0.0);
        return o;
    }
    float viewZ = -(f.view * float4(in.wpos, 1.0)).z;
    if (d.flags & 128) {  // the sky dome: a display-space gradient, graded (game/scene.js)
        float h = normalize(in.wpos + float3(0.0, 90.0, 0.0)).y;
        float3 c = mix(f.skyBottom.rgb, f.skyTop.rgb, pow(max(h, 0.0), f.skyTop.w));
        o.color = float4(gradeDisplay(f, lut, c), 1.0);
        if (useMRT) o.share = float4(0.0);
        return o;
    }
    float3 base = in.col;
    float alpha = d.color.a * in.ialpha;
    // The glow's radial falloff to nothing at the quad's inscribed circle, so the square never
    // shows. Without it the additive quad drew as a flat orange square under every wreck.
    if (effect == EFFECT_GLOW) {
        float k = 1.0 - min(1.0, length(in.uv - 0.5) * 2.0);
        alpha *= k * k;
    }
    // The belly band's chase: 0.3 + 1.4 (1 - fract(2 (0.45 t - aTrace)))^6, two heads half a lap apart.
    // The bake leaves `aTrace` (0..1 round the band by arc length) out, so it is read off the pod's
    // own x and z: the flanks run straight and the ends round off, within 0.013 of a lap of the
    // attribute. Twice it is all the chase asks for, which is also what makes the seam disappear.
    if (effect == EFFECT_ROBO_BAND) {
        float d1 = sign(in.uv.x) * (0.1067 * abs(in.uv.x) + 0.077 * max(0.8994 - abs(in.uv.y), 0.0));
        float trace2 = 0.5 + (in.uv.y < 0.0 ? -2.0 : 2.0) * d1;
        base *= 0.3 + 1.4 * pow(1.0 - fract(0.9 * d.tuneA.y - trace2), 6.0);
    }
    // The steam: the Lambert's colour, glow and alpha, shaded by the plume (vs_main put the vent's
    // seed and kick where the colour goes, so the base is the material's own).
    float emissiveK = 1.0;
    // The emissive's map (three's emissiveMap), where the bake says it is the colour map itself
    // (emissive.w = 1: the billboard's poster, art glowing at POSTER_GLOW). Flat, it washed the
    // whole poster pale under a white sheet.
    float3 emap = float3(1.0);
    if (effect == EFFECT_STEAM) {
        float2 st = steamPuffs(nz, in.uv, in.col, d.tuneA.y);
        base = d.color.rgb * st.x;
        emissiveK = st.x;
        alpha *= st.y;
    }
    if (d.flags & 1024) {
        float3 uv1 = float3(in.uv, 1.0);
        float4 t = map.sample(mapSampler, float2(dot(d.mapU.xyz, uv1), dot(d.mapV.xyz, uv1)));
        base *= t.rgb;
        alpha *= t.a;
        if (d.emissive.w > 0.5) emap = t.rgb;
    }
    if (d.flags & 2048) {
        float3 uv1 = float3(in.uv, 1.0);
        alpha *= alphaMap.sample(alphaSampler, float2(dot(d.alphaU.xyz, uv1), dot(d.alphaV.xyz, uv1))).g;
    }
    // The fare crystal's pie (geometry/gpumarker.js `fillNodes`, the pie branch; its uFillLow is 0, so
    // no meniscus and, since the eaten part is replaced whole, no glass or sheen either): what is
    // left is the lit crystal, what is eaten a flat black at PIE_EATEN_ALPHA with no glow, and a
    // wall draws only on the cut.
    if (d.flags & 131072) {
        // The route band (game/routeline.js routeNodeMaterial), with its uniforms as the game left
        // them: tuneA uLength, uHeadGap, uFadeHead, uFadeTail; tuneB uTime, uReveal, uGrab,
        // uGrabDist; lobes uColor, uOpacity; pond uStop, uChevron, uCandy, uPaint.
        float dist = in.col.x / in.col.z, side = in.col.y;     // see `pinch` in RouteLine.swift
        float candy = d.pond.z;
        float4 A = d.tuneA, B = d.tuneB;
        float head = smoothstep(A.y, A.y + A.z, dist);
        float tail = smoothstep(0.0, A.w, A.x - dist);
        float reveal = smoothstep(0.0, A.w, B.y - dist);
        float off = (dist - B.w) / 11.0;                                  // GRAB_GLOW
        float focus = exp(-off * off);
        float held = B.z * (focus * 0.5 + 0.3);                           // GRAB_FOCUS, GRAB_LIFT
        float onward = mix(1.0, 0.5, smoothstep(d.pond.x - 2.0, d.pond.x + 2.0, dist));   // ONWARD_DIM, ONWARD_EASE
        float envelope = d.lobes.w * (held + 1.0) * head * tail * reveal * onward * mix(1.0, 2.1, candy);   // CANDY_ALPHA
        float theta = fract((dist - A.x - B.x * 3.0) / 10.0) * 2.0 * M_PI_F;              // PULSE_SPEED, PULSE_PERIOD
        float boost = pow(max(0.0, cos(theta) * 0.5 + 0.5), 4.0) * envelope * 0.5 * (1.0 - candy);        // PULSE_SHARPNESS, PULSE_BOOST
        float cp = fract((dist - A.x + abs(side) * 1.3 - B.x * 4.0) / 4.5);               // CHEVRON_SWEEP, _SPEED, _PERIOD
        float chev = smoothstep(0.0, 0.06, cp) * (1.0 - smoothstep(0.28, 0.34, cp));      // CHEVRON_WIDTH
        float chevLift = d.pond.y * (1.0 - candy) * chev * envelope * 0.3;                                // CHEVRON_BOOST
        // The candy cane: a soft-edged square wave across the slanted stripes, PALETTE.candyWhite in
        // the first half and candyRed in the second.
        float sp = fract((dist - A.x + side * 1.2 - B.x * 2.0) / 3.2);                    // CANDY_SLANT, _SPEED, _PERIOD
        float white = smoothstep(0.0, 0.05, sp) * (1.0 - smoothstep(0.5, 0.55, sp));      // CANDY_EDGE
        float3 stripes = mix(float3(0.80695, 0.01938, 0.02732), float3(1.00000, 0.90466, 0.83880), white);
        float3 paint = mix(d.lobes.rgb, d.lobes.rgb * stripes, candy);
        base = mix(paint, float3(1.0), min(1.0, boost + chevLift * 0.25 + B.z * focus * 0.3));
        alpha = min(1.0, envelope + boost + chevLift);
        if (d.pond.w > 0.0) {
            // The painted line: crisp round ends, an edge that is not ruled and paint worn off in flecks, all of
            // it held to the road by measuring from the destination. The sweep is the brush.
            float lay = d.pond.w, travel = dist - A.x;
            float end = min(dist - A.y, min(A.x, B.y) - dist) / lay;
            float rough = 0.09 * sin(travel * 5.1) + 0.07 * sin(travel * 9.7 + side * 2.0);
            float inEnd = clamp(end, 0.0, 1.0);
            float edge = (0.88 + rough) * sqrt(inEnd * (2.0 - inEnd));
            float cover = step(0.0, end) * (1.0 - smoothstep(edge - 0.12, edge, abs(side)));
            float2 cell = floor(float2(travel * 4.0, side * lay * 4.0));
            float fleck = step(0.93, fract(sin(dot(cell, float2(12.9898, 78.233))) * 43758.5453));
            base = d.lobes.rgb;
            alpha = cover * (1.0 - 0.3 * fleck) * 0.92 * onward;                          // LINE_ALPHA
        }
        if (d.pond.w < 0.0) {
            // The torn paper (routeline.js PAPER, the uPaper branch): one scrap to a cell of road counted from the
            // destination, which grows, straightens and joins the strip as the taxi comes. pond.w is minus the
            // ribbon's half-width.
            float t = A.x - dist, y = side * -d.pond.w;
            float cell = floor(t / 2.2);                                                  // PAPER.pitch
            float mid = (cell + 0.5) * 2.2;
            float3 r = fract(sin(cell * float3(12.9898, 39.346, 73.156) + float3(1.3, 4.1, 7.7)) * 43758.5453);
            float ahead = clamp((A.x - mid - A.y) / max(min(A.x, 56.0) - A.y, 0.1), 0.0, 1.0);   // PAPER.reach
            float apart = clamp((ahead - 0.2) / 0.8, 0.0, 1.0);                           // PAPER.strip
            float torn = smoothstep(0.0, 0.07, apart);
            float halfLen = max(0.34, 0.96 * pow(1.0 - apart, 1.15)) + 0.35 * (1.0 - torn);      // PAPER.least, pitch / 2 - 0.14
            float halfWide = mix(0.45, 0.32, apart) * (1.0 + (r.x - 0.5) * 0.25 * torn);  // PAPER.wide, narrow
            float turn = (r.y - 0.5) * (0.12 + 1.1 * apart) * torn;                       // PAPER.tilt
            float px = t - mid - (r.z - 0.5) * max(0.0, 1.1 - halfLen - 0.1);
            float py = y - (r.x - 0.5) * 0.35 * min(1.0, apart * 2.0);
            float2 q = float2(px * cos(turn) + py * sin(turn), py * cos(turn) - px * sin(turn));
            float ragLong = 0.03 * sin(t * 5.3 + sign(q.y) * 1.9) + 0.025 * sin(t * 12.7 + sign(q.y) * 4.0);
            float ragEnd = 0.05 * sin(y * 9.0 + r.z * 6.0) + 0.03 * sin(y * 23.0 + r.y * 6.0);
            float sd = max(abs(q.x) - halfLen + ragEnd, abs(q.y) - halfWide + ragLong);
            sd = max(sd, max(A.y - dist, dist - B.y) + ragEnd);
            float aa = clamp(fwidth(y), 0.01, 0.12) * 0.5;
            float sheet = 1.0 - smoothstep(-aa, aa, sd);
            float face = 1.0 - smoothstep(-aa, aa, sd + 0.05);                            // PAPER.rim
            float shade = (1.0 - smoothstep(-0.02, 0.16, sd)) * 0.38 * (1.0 - sheet);     // PAPER.shadow
            // PALETTE.paperRouteRim, and PAPER.tone.
            base = mix(float3(0.93011, 0.89627, 0.80695), d.lobes.rgb, face) * 0.64 * sheet / max(sheet + shade, 1e-3);
            alpha = (sheet + shade) * onward;
        }
    }
    float pieBelow = 1.0;
    if (d.flags & 65536) {
        float ang = atan2(in.uv.x, in.uv.y);
        if (ang < 0.0) ang += 2.0 * M_PI_F;
        pieBelow = step(d.tuneA.x, ang);
        if (useKill && in.wall >= 0.0 && (pieBelow < 0.5 || in.wall >= d.tuneA.x)) discard_fragment();
        base *= pieBelow;
        alpha *= mix(0.3, 1.0, pieBelow);   // `alpha` is the mark's own fade (`setOpacity`)
    }
    if (d.flags & 134217728u) {
        // The ring's beam (geometry/targetring.js createSweepFor): aAngle is the torus's uv.x a turn,
        // and each fragment's alpha falls off behind the moving head over uTail, to the 1.6.
        float behind = d.tuneA.x - in.uv.x * 2.0 * M_PI_F;
        behind -= 2.0 * M_PI_F * floor(behind / (2.0 * M_PI_F));
        alpha *= pow(1.0 - smoothstep(0.0, d.tuneA.y, behind), 1.6);
    }
    if (useKill && (d.flags & 33554432u)) {
        // alphaHash (three's `getAlphaHashThreshold`), as a fade on an opaque mesh: a share of the
        // fragments under the opacity is discarded and the rest drawn whole. APPROX: the threshold
        // is interleaved gradient noise on the pixel rather than three's hash of the object-space
        // position, so the grain stays put on the screen instead of riding on the mesh.
        float h = fract(52.9829189 * fract(dot(in.pos.xy, float2(0.06711056, 0.00583715))));
        if (alpha <= h) discard_fragment();
        alpha = 1.0;
    }
    // isLite: the L's dither discard waits for the end of the shader. Measured for the A10X, an early
    // discard here cost its compiler 530 MB on its own (860 MB against 337 MB for the paint + fade
    // pipeline); a fragment discarded late writes exactly what one discarded early does.
    bool lateKill = false;
    if (useKill && useLFade && (d.flags & 1073741824u)) {
        float keep = lKeep(f, in.wpos);
        bool kill = keep < 0.999 && keep < lBayer(in.pos.xy);
        if (isLite) lateKill = kill;
        else if (kill) discard_fragment();
    }
    if (useKill && d.alphaTest > 0.0 && alpha < d.alphaTest) discard_fragment();
    if (useWeather && (d.flags & 262144u)) {
        // litSwitchNodes (gpulit.js): the colour times on, and an unlit pane leaves the wall alone.
        if (useKill && in.lit <= 0.0) discard_fragment();
        base *= in.lit;
    }
    float3 albedo = base;
    if (hasProc) albedo *= procFactor(P, nz, in.mat, in.gpos, in.gnrm, in.col, procMask);
    // The weather's diffuse hooks, in gpumaterial.js setupDiffuseColor's order: the wet ground's
    // factor, the wet leaves', then the snow's cover. Lit surfaces only, as on the web.
    WetTerms wt = { 0.0, 0.0, 0.0, 0.0, 0.0 };
    if (useWeather && (d.flags & 1)) {
        if (isLite) {   // the ground's is per pipeline here (`wetGround`)
            if (wetGround && wu.rainGround.x > 0.0) albedo *= wetAlbedoLite(nz, in.wpos, albedo, wu, wetMap, weatherClamp, wt);
        } else if ((d.flags & 1048576u) && wu.rainGround.x > 0.0)
            albedo *= wetAlbedo(in.wpos, albedo, 0.0, wu, wetMap, weatherClamp, wt);
        if ((d.flags & 2097152u) && (wu.rainGround.x > 0.0 || wu.cell.w > 0.5))
            albedo *= isLite ? wetFoliageLite(nz, in.wpos, albedo, wu, wetMap, weatherClamp) : wetFoliage(in.wpos, albedo, wu, wetMap, weatherClamp);
        if ((d.flags & 4194304u) && wu.snow.x > 0.0)
            albedo = snowCover(albedo, in.wpos, (d.flags & 8388608u) != 0u, wu, tracks, weatherClamp);
        // The paint exhaust's stripe, on everything the snow lies on and over the snow.
        if ((d.flags & 4194304u) && wu.trail.x > 0.0)
            albedo = trailPaint(albedo, in.wpos, (d.flags & 8388608u) != 0u, wu, trail, weatherClamp);
    }
    float3 lin;
    float share = 0.0;
    float rimShare = 0.0;
    if (!(d.flags & 1)) {
        lin = albedo + d.emissive.rgb * emap * pieBelow * emissiveK;
    } else {
        float3 n = normalize(in.nrm);
        if (!front) n = -n;
        float wet = 0.0;
        if (useWater && d.water != 0) {
            // The wave normal stands in for the mesh's, for the surface's own light too (normalNode).
            wet = d.water >= 2 ? 1.0 : pow(clamp(in.wpos.y / W.k0.y, 0.0, 1.0), 3.0);
            n = waterSmooth(W, in.wpos.xz, wet * W.k3.y);
        }
        // The paint's diffuse (PaintNodeMaterial.setupDiffuseColor): the finish's darkening, the
        // flop and the flip colour, and what the light loop and `finish` read.
        PaintTerms pt;
        float3 nV = float3(0.0, 0.0, 1.0);
        if (useGloss) {
            nV = normalize((f.view * float4(n, 0.0)).xyz);
            albedo = paintDiffuse(G, in.gFinish, albedo, nV, in.gBulge, in.gObj, pt);
        }
        float ndl = max(dot(n, f.sunDir.xyz), 0.0);
        float sh = 1.0;
        if ((d.flags & 2) && f.shadowParams.x > 0.5) {
            // One hardware-bilinear compare (game/splitshadow.js at softness 0), off the position
            // pushed out along the normal by the light's normal bias.
            float4 sp = f.shadowVP * float4(in.wpos + n * f.shadowParams.w, 1.0);
            float3 p = sp.xyz / sp.w;
            float2 uv = float2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
            float z = p.z + f.shadowParams.z;
            bool inside = all(uv >= 0.0) && all(uv <= 1.0) && z <= 1.0;
            if (inside) sh = shadowMap.sample_compare(shadowSampler, uv, z);
        }
        const float invPi = 1.0 / M_PI_F;
        // The day's drifting cloud and the squall's cell (gpuclouds.js cloudLight): the sun term by
        // `cloudSun`, both by the cell's shade, both lifted under it by a lightning flash. Written
        // out rather than calling cloudLight so a clear sky or an absent cell skips its noise.
        float cloudSunK = 1.0, cloudSkyK = 1.0;
        if (useWeather) {
            // isLite: no cloud shadows (0.8 ms of the A10X's busiest view); a storm cell still darkens.
            float share = !isLite && wu.cloud.x > 0.0 ? cloudSunAt(nz, in.wpos.xz, wu.cloud.z, wu.cloud.x, wu.cloud.w, wu.cloudDrift.xy) : 1.0;
            float shade = wu.cell.w > 0.5 ? (isLite ? cellShadeLite(nz, in.wpos.xz, wu) : cellShadeU(in.wpos.xz, wu)) : 0.0;
            float flash = wu.cellMisc.z;
            cloudSunK = mix(wu.cloud.y, 1.0, share) * (1.0 - shade * 0.88 + flash * shade * 1.3);
            cloudSkyK = 1.0 - shade * 0.3 + flash * shade * 1.6;
        }
        float3 direct = f.sunColor.rgb * (ndl * sh * cloudSunK) * albedo * invPi;
        // Point lights (three's PointLight on a Lambert/Phong surface: no shadow, `irradiance =
        // dotNL * colour * falloff`, BRDF_Lambert), in the direct term, so the cloud light and the
        // prop shadow tint read them as the web's do (they are part of `directDiffuse` there).
        if (f.lights.x > 0.5) direct += pointDirect(f, in.wpos, n) * cloudSunK * albedo * invPi;
        float3 sky = mix(f.hemiGround.rgb, f.hemiSky.rgb, n.y * 0.5 + 0.5) * cloudSkyK;
        float3 indirect = sky * albedo * invPi;
        float3 fill = indirect;
        if (d.flags & 64) {
            // The shadow tint (util/gpumaterial.js PropLightingModel.finish).
            float dl = dot(direct, LUMA), il = dot(indirect, LUMA);
            float fillShare = il / max(dl + il, 1e-4);
            if (d.flags & 16) share = fillShare;
            float shade = smoothstep(f.haze2.y, 1.0, fillShare);
            fill = mix(indirect, f.shadowColor.rgb * il, shade * f.shadowColor.w);
        }
        lin = direct + fill;
        if (useGloss) {
            // PaintLighting.direct over every light, in view space: the sun (its shadow folded into
            // its colour, as three's `lightColor` has it; the cloud light is the diffuse's alone),
            // then the point lights. positionViewDirection is normalize(-positionView), which under
            // this orthographic camera is not quite +Z: the web's own, kept.
            float3 posV = (f.view * float4(in.wpos, 1.0)).xyz;
            float3 viewDir = normalize(-posV);
            float3 sunL = (f.view * float4(f.sunDir.xyz, 0.0)).xyz;
            float3 sunC = f.sunColor.rgb * sh;
            float3 spec = paintDirect(pt, sunL, viewDir, sunC);
            float rimLit = dot(sunC, PAINT_LUMA);
            int count = min(int(f.lights.x), 6);
            for (int i = 0; i < count; i++) {
                float3 Lw = f.lightPos[i].xyz - in.wpos;
                float dl = length(Lw);
                float fall = 1.0 / max(pow(dl, f.lightCol[i].w), 0.01);
                float r = saturate(1.0 - pow(dl / f.lightPos[i].w, 4.0));
                float3 pc = f.lightCol[i].rgb * (fall * r * r);
                spec += paintDirect(pt, normalize((f.view * float4(Lw / max(dl, 1e-4), 0.0)).xyz), viewDir, pc);
                rimLit += dot(pc, PAINT_LUMA);
            }
            lin += spec;
            // PaintLighting.finish: the rim's share (paint on a body up to a truck's size, and its
            // share of sun), the streaks, the march and the mirror, the room, the window streaks.
            if (G.horizon.w > 0.5)
                rimShare = pt.isPaint * step(0.5, d.glossK.x) * (clamp(rimLit / G.rim.x, 0.0, 1.0) * 0.5 + 0.5);
            float3 vT0 = float3(f.view[0].x, f.view[1].x, f.view[2].x);
            float3 vT1 = float3(f.view[0].y, f.view[1].y, f.view[2].y);
            float3 vT2 = float3(f.view[0].z, f.view[1].z, f.view[2].z);
            constexpr sampler citySampler(coord::normalized, filter::linear, address::clamp_to_edge);
            lin = paintFinish(G, pt, lin, in.wpos, in.gObj, nV, vT0, vT1, vT2, f.cameraBack.xyz,
                              d.glossCentre.xyz, d.glossInvHalf.xyz, d.glossCentre.w, d.glossInvHalf.w, d.glossK.x,
                              glossCity, citySampler);
            if (useRoom) {
                float roomSky = dot(fill / max(albedo, float3(1e-3)), PAINT_LUMA);
                lin = windowRoom(lin, roomSky, in.wpos, in.gPane, f.cameraBack.xyz, f.camPos.xyz);
            }
            lin += windowStreaks(pt, in.wpos, in.gObj, f.camPos.xyz, direct, fill, albedo, d.glossInvHalf.w, useRoom);
        }
        if (usePave && (d.flags & 512) && V.on.x > 0.5) {
            // The paved junction, on the ground only (PropLightingModel.finish): encode, pave, decode.
            lin = mix(lin, albedo, V.albedoView.x);
            lin = toLinear(paving(V, nz, toDisplay(lin), in.wpos, base, albedo, roadPaint));
        }
        // WetLighting.finish (gpuwet.js): the mirror, the ripples' sheen and the glint, after the
        // shadow tint and the paving, before the haze. Only where the map says it has rained.
        if (useWeather && isLite) {
            if (wetGround && wt.here > 0.0)
                lin = wetFinishLite(nz, lin, in.wpos, in.pos.xy / wu.screenSize.xy, direct, wt, wu, mirror, mirrorBlurred, rippleTile, weatherClamp);
        } else if (useWeather && wt.here * wt.up > 0.0)   // every term of it is a multiple of `up`
            lin = wetFinish(lin, in.wpos, in.pos.xy / wu.screenSize.xy, direct, wt, wu, mirror, weatherClamp);
        if (useWater && d.water != 0) {
            float3 h = normalize(f.sunDir.xyz + normalize(f.camPos.xyz - in.wpos));
            float3 lightColor = f.sunColor.rgb * sh * cloudSunK;
            float3 spec = lightColor * pow(saturate(dot(n, h)), W.k5.w);
            float3 sun = lightColor * saturate(f.sunDir.y);
            lin = waterFinish(f, W, d, lin, albedo, in.wpos, n, spec, sun, wet);
        }
        lin += d.emissive.rgb * emap * pieBelow * emissiveK;
        if (f.debug.x == 1.0) { o.color = float4(sh, sh, sh, 1.0); if (useMRT) o.share = 0.0; return o; }
        if (f.debug.x == 2.0) { o.color = float4(n * 0.5 + 0.5, 1.0); if (useMRT) o.share = 0.0; return o; }
        if (f.debug.x == 3.0) { o.color = float4(ndl, ndl, ndl, 1.0); if (useMRT) o.share = 0.0; return o; }
    }
    float3 display;
    float clear = 1.0;
    if (d.flags & 256) display = fogDisplay(f, lut, nz, fogLine, lin, in.wpos, viewZ, clear);
    else display = gradeDisplay(f, lut, toDisplay(lin));
    o.color = float4(display, alpha);
    // Where the haze has taken more than half of a surface its share's alpha says so, for the ink: the island's
    // rim, and a boat past it, fade into the sky and their lines have to go with them.
    if (useMRT) {
        o.share = float4(share * clear, rimShare, 0.0, alpha);
        if (useInk) o.share.ba = float2(in.ink, clear < 0.5 ? alpha * clear : alpha);
    }
    // The bloom's share (game/gpubloom.js writeGlow): the light before the haze, graded, a quarter of
    // it to fit the 8-bit attachment (GLOW_RANGE), blended by the fragment's own alpha.
    if (useGlow) o.glow = float4(d.bloom > 0.0 ? gradeDisplay(f, lut, lin * d.bloom) / 4.0 : float3(0.0), alpha);
    if (isLite && useKill && lateKill) discard_fragment();
    return o;
}

// --- Ambient occlusion, the game's WebGPU arrangement (game/gpuframe.js) --------------------------
// The frame is drawn once into a target with its depth kept; a half-resolution pass runs the depth
// Laplacian (game/ssao.js: opposed pairs over a tight cross and a broad diagonal, no blur, the
// bilinear upsample is the softening); a full-screen pass multiplies the fill share down.

struct AOU {
    float2 tight;       // uv offsets of the two rings
    float2 broad;
    float tightWorld;
    float broadWorld;
    float depthScale;   // far - near: depth [0,1] times this is a world distance (orthographic)
    float strength;
    float falloff;
    float maxDepthDiff;
    float glowStrength; // the bloom's composite (game/gpubloom.js), 0 off
    float sharpen;      // the render scale's sharpen (game/gpusharpen.js), 0 off
    // The CRT screen (game/gpucrt.js), each dial already times its strength; 0 is off.
    float4 crtA;        // curvature, scanline, vignette, aberration
    float4 crtB;        // aperture, flicker, time, on
    float4 crtC;        // css height, css scale (the pixel ratio)
    // The rim line (game/gpuframe.js; RIM_LIGHT, RIM_SKY in util/geo.js), on the pixels the paint
    // marked (the share's g): the steps toward the sun and up-screen (uv), the sun's colour x
    // intensity, the tint (rgb, w strength: uRim), the shape (gap, sky, width, the paint's own hue:
    // uRimShape) and the sky (uGlossTop). rimSun.w 1 when the line is on.
    float4 rimSteps;    // xy toward the sun, zw up
    float4 rimSun;
    float4 rimTint;
    float4 rimShape;
    float4 rimSky;
};

struct QOut { float4 pos [[position]]; float2 uv; };

vertex QOut vs_quad(uint vid [[vertex_id]]) {
    float2 p = float2((vid << 1) & 2, vid & 2);
    QOut o;
    o.pos = float4(p * 2.0 - 1.0, 0.0, 1.0);
    o.uv = float2(p.x, 1.0 - p.y);
    return o;
}

constexpr sampler nearestClamp(coord::normalized, filter::nearest, address::clamp_to_edge);
constexpr sampler linearClamp(coord::normalized, filter::linear, address::clamp_to_edge);

static float viewDepthAt(depth2d<float> depth, constant AOU& a, float2 at) {
    return depth.sample(nearestClamp, at) * a.depthScale;
}

static float pairAO(depth2d<float> depth, constant AOU& a, float2 at, float z0, float2 offset, float radius) {
    float pa = z0 - viewDepthAt(depth, a, at + offset);
    float pb = z0 - viewDepthAt(depth, a, at - offset);
    float valid = step(abs(pa), radius * a.maxDepthDiff) * step(abs(pb), radius * a.maxDepthDiff);
    return valid * clamp((pa + pb) * 0.5 / (radius * a.falloff), 0.0, 1.0);
}

static float either(float x, float y) { return x + y - x * y; }

fragment float4 fs_ao(QOut in [[stage_in]], constant AOU& a [[buffer(0)]], depth2d<float> depth [[texture(0)]]) {
    float z0 = viewDepthAt(depth, a, in.uv);
    float2 dd = a.broad * 0.70710678;
    float occ = either(
        either(pairAO(depth, a, in.uv, z0, float2(a.tight.x, 0.0), a.tightWorld),
               pairAO(depth, a, in.uv, z0, float2(0.0, a.tight.y), a.tightWorld)),
        either(pairAO(depth, a, in.uv, z0, float2(dd.x, dd.y), a.broadWorld),
               pairAO(depth, a, in.uv, z0, float2(dd.x, -dd.y), a.broadWorld)));
    return float4(occ, 0.0, 0.0, 1.0);
}


// The render scale's sharpen (game/gpusharpen.js `rcas`): AMD's RCAS (FidelityFX FSR 1, the
// sharpen half). A plus of four neighbours and a negative lobe on them sized per channel so the
// result never leaves the range the five taps span, which is what keeps it from ringing on a hard
// low-poly edge. On display values, as FSR expects.
constant float RCAS_LOBE_LIMIT = 0.1875;   // 1/4 - 1/16
static float3 rcas(texture2d<float> frame, float2 at, float2 texel, float3 e, float strength) {
    float3 b = frame.sample(linearClamp, at + texel * float2(0, -1)).rgb;
    float3 d = frame.sample(linearClamp, at + texel * float2(-1, 0)).rgb;
    float3 f = frame.sample(linearClamp, at + texel * float2(1, 0)).rgb;
    float3 h = frame.sample(linearClamp, at + texel * float2(0, 1)).rgb;
    float3 lo = min(min(b, d), min(f, h));
    float3 hi = max(max(b, d), max(f, h));
    float3 hitMin = lo / max(hi * 4.0, 1e-4);
    float3 hitMax = (1.0 - hi) / min(lo * 4.0 - 4.0, -1e-4);
    float3 perChannel = max(-hitMin, hitMax);
    float lobe = clamp(max(max(perChannel.r, perChannel.g), perChannel.b), -RCAS_LOBE_LIMIT, 0.0) * strength;
    return clamp(((b + d + f + h) * lobe + e) / (lobe * 4.0 + 1.0), 0.0, 1.0);
}

// The sharpen's own pass (game/gpusharpen.js `end`), where no occlusion target carries it.
fragment float4 fs_sharpen(QOut in [[stage_in]], constant float& strength [[buffer(0)]], texture2d<float> frame [[texture(0)]]) {
    float2 texel = 1.0 / float2(frame.get_width(), frame.get_height());
    float3 e = frame.sample(linearClamp, in.uv).rgb;
    return float4(rcas(frame, in.uv, texel, e, strength), 1.0);
}

// The frame's last pass (game/gpuframe.js `finish`), inside the CRT screen when it is on
// (game/gpucrt.js `screen`): the glass bends the lookup, red and blue split at the edges, then the
// scanlines, the aperture grille, the vignette and the flicker.
static float rimEdge(constant AOU& a, depth2d<float> depth, float2 at, float z0, float2 stride) {
    float carried = z0 * 2.0 - viewDepthAt(depth, a, at - stride);
    return smoothstep(a.rimShape.x, a.rimShape.x + 0.3, viewDepthAt(depth, a, at + stride) - carried);
}

static float3 finishAt(constant AOU& a, texture2d<float> frame, texture2d<float> share, texture2d<float> occlusion,
                       texture2d<float> spill, depth2d<float> depth, float2 at, float2 atR, float2 atB, thread float& alpha) {
    float4 colour = frame.sample(linearClamp, at);
    float2 shares = share.sample(linearClamp, at).rg;
    float s = shares.r;
    float occ = occlusion.sample(linearClamp, at).r;
    float3 split = float3(frame.sample(linearClamp, atR).r, colour.g, frame.sample(linearClamp, atB).b);
    // The render scale's sharpen (game/gpuframe.js `finish`), as a difference on the frame's own
    // texel so the screen's aberrated red and blue take it too.
    if (a.sharpen > 0.0) {
        float2 texel = 1.0 / float2(frame.get_width(), frame.get_height());
        split = clamp(split + rcas(frame, at, texel, colour.rgb, a.sharpen) - colour.rgb, 0.0, 1.0);
    }
    // **The rim line**, on the pixels the paint marked: one step toward the sun and one up-screen
    // across the frame's own depth; where the step lands on something further back than this panel
    // carried along the step, the pixel is on the body's lit edge. The colour is the pixel's own,
    // taken to full strength, for the paint's hue.
    if (a.rimSun.w > 0.5 && shares.g > 0.02) {
        float z0 = viewDepthAt(depth, a, at);
        float3 lin = toLinear(split);
        float3 hue = lin / max(max(lin.r, lin.g), max(lin.b, 1e-3));
        float3 line = a.rimSun.rgb * a.rimTint.w * clamp(shares.g * 2.0 - 1.0, 0.0, 1.0) * rimEdge(a, depth, at, z0, a.rimSteps.xy)
                    + a.rimSky.rgb * a.rimShape.y * rimEdge(a, depth, at, z0, a.rimSteps.zw);
        split = toDisplay(lin + mix(a.rimTint.rgb, hue, a.rimShape.w) * line);
    }
    float keep = 1.0 - s * a.strength * occ;
    alpha = colour.a;
    // The game multiplies in display space; done the same way so a crease is the same shade.
    float3 out = split * pow(max(keep, 0.05), 1.0 / 2.2);
    // The spill through a shoulder, display-encoded, added in display space (gpubloom.js composite).
    if (a.glowStrength > 0.0) out += toDisplay(1.0 - exp(-spill.sample(linearClamp, at).rgb * (a.glowStrength * 4.0)));
    return out;
}

#include "Ink.h"

static float2 yflip(float2 p) { return float2(p.x, 1.0 - p.y); }

// `INKED` is the ink's own pipeline (`fs_composite_ink`), so the frame without it pays for none of it.
template <bool INKED>
static float4 compositeOf(QOut in, constant AOU& a, constant InkU* ink, texture2d<float> frame, texture2d<float> share,
                          texture2d<float> occlusion, texture2d<float> spill, depth2d<float> depth, texture2d<float> near) {
    float alpha;
    float on = a.crtB.w;
    if (on < 0.5) {
        float3 plain = finishAt(a, frame, share, occlusion, spill, depth, in.uv, in.uv, in.uv, alpha);
        if (INKED) plain = inked(*ink, a, frame, share, depth, near, in.uv, plain);
        return float4(plain, 1.0);
    }
    float2 flipped = float2(in.uv.x, 1.0 - in.uv.y);          // y up, as screenUV flipped
    float2 centred = flipped * 2.0 - 1.0;
    float2 bow = abs(centred.yx) * a.crtA.x;
    float2 glass = (centred + centred * bow * bow) * 0.5 + 0.5;
    float inside = step(0.0, glass.x) * step(glass.x, 1.0) * step(0.0, glass.y) * step(glass.y, 1.0);
    float2 centre = glass - 0.5;
    float2 dir = normalize(centre + 0.0001);
    float2 ab = dir * (a.crtA.w * (dot(centre, centre) * 6.0 + 1.0));
    float3 texel = finishAt(a, frame, share, occlusion, spill, depth, yflip(glass), yflip(glass - ab), yflip(glass + ab), alpha);
    if (INKED) texel = inked(*ink, a, frame, share, depth, near, yflip(glass), texel);
    float lines = a.crtA.y;
    float scan = sin(glass.y * a.crtC.x * M_PI_F) * 0.5 + 0.5;
    float stripe = fmod(floor(in.pos.x / a.crtC.y), 3.0);
    float3 mask = float3(step(stripe, 0.5), step(0.5, stripe) * step(stripe, 1.5), step(1.5, stripe)) * 0.3 + 0.85;
    float2 corner = glass * (1.0 - glass.yx);
    float vig = clamp(pow(max(corner.x * corner.y * 15.0, 0.0), 0.3), 0.0, 1.0);
    float wobble = a.crtB.y;
    float3 colour = texel * mix(1.0, scan, lines) * mix(float3(1.0), mask, a.crtB.x) * mix(1.0, vig, a.crtA.z)
                  * ((sin(a.crtB.z * 8.0) * 0.5 + 0.5) * wobble - wobble * 0.5 + 1.0) / (1.0 - lines * 0.5);
    return mix(float4(0, 0, 0, 1), float4(min(colour, float3(alpha)), alpha), inside);
}

fragment float4 fs_composite(QOut in [[stage_in]], constant AOU& a [[buffer(0)]],
                             texture2d<float> frame [[texture(0)]], texture2d<float> share [[texture(1)]],
                             texture2d<float> occlusion [[texture(2)]], texture2d<float> spill [[texture(3)]],
                             depth2d<float> depth [[texture(4)]]) {
    return compositeOf<false>(in, a, nullptr, frame, share, occlusion, spill, depth, share);
}

fragment float4 fs_composite_ink(QOut in [[stage_in]], constant AOU& a [[buffer(0)]], constant InkU& ink [[buffer(1)]],
                             texture2d<float> frame [[texture(0)]], texture2d<float> share [[texture(1)]],
                             texture2d<float> occlusion [[texture(2)]], texture2d<float> spill [[texture(3)]],
                             depth2d<float> depth [[texture(4)]], texture2d<float> near [[texture(5)]]) {
    return compositeOf<true>(in, a, &ink, frame, share, occlusion, spill, depth, near);
}

// --- The bloom's chain (game/gpubloom.js createGlowChain) ------------------------------------------
// Half resolution, then three levels each half the last, box-filtered down; tent-filtered back up
// into the level above at `reach` each. The composite reads the finest level.
struct GlowU { float2 texel; float weight; float pad; };

static float4 gtap(texture2d<float> t, float2 at, float2 texel, float x, float y) {
    return t.sample(linearClamp, at + texel * float2(x, y));
}
static float4 gbox(texture2d<float> t, float2 at, float2 texel) {
    return (gtap(t, at, texel, -1, -1) + gtap(t, at, texel, 1, -1) + gtap(t, at, texel, -1, 1) + gtap(t, at, texel, 1, 1)) * 0.25;
}
fragment float4 fs_glowFirst(QOut in [[stage_in]], constant GlowU& g [[buffer(0)]], texture2d<float> src [[texture(0)]]) {
    return float4(gbox(src, in.uv, g.texel).rgb, 1.0);
}
fragment float4 fs_glowDown(QOut in [[stage_in]], constant GlowU& g [[buffer(0)]], texture2d<float> src [[texture(0)]]) {
    return gbox(src, in.uv, g.texel);
}
fragment float4 fs_glowUp(QOut in [[stage_in]], constant GlowU& g [[buffer(0)]], texture2d<float> src [[texture(0)]]) {
    float2 at = in.uv, t = g.texel;
    float4 tent = gtap(src, at, t, -1, -1) + gtap(src, at, t, 0, -1) * 2.0 + gtap(src, at, t, 1, -1)
                + gtap(src, at, t, -1, 0) * 2.0 + gtap(src, at, t, 0, 0) * 4.0 + gtap(src, at, t, 1, 0) * 2.0
                + gtap(src, at, t, -1, 1) + gtap(src, at, t, 0, 1) * 2.0 + gtap(src, at, t, 1, 1);
    return tent * (g.weight / 16.0);
}
