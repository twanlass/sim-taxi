#include <metal_stdlib>
using namespace metal;
#include "WeatherCell.h"
#include "WeatherLit.h"
#include "WeatherWet.h"
#include "WeatherSnow.h"

// The weather's own draws: the rain's streaks and splashes, the sun's shafts and the squall's rays,
// the snowflakes, the lamp pools, the lightning bolt. Ports of game/gpurain.js, game/gpusnowfall.js
// and game/gpulit.js's poolTwin, line for line; each cites its source. Drawn by
// Render/WeatherRender.swift (`WeatherLayers`); the pool and lit entry points are unused there
// (the kit's own draws carry those, through fs_main), README.md says why.
//
// All of these are "display" materials on the web (unlitTwin's { display: true }): the colour is
// written to the frame as it stands, with no lighting, no haze and no grade.
//
// Geometry, for every instanced layer here: six vertices a quad carrying `corner`
//   streaks, shafts, rays: corner = (-1|1, 0|1)  (x across, y from head to tail)
//   splashes, flakes:      corner = (-1|1, -1|1)
// and a per-instance `seed` (float4) or `slot` (float3), built by Game/Rain.swift `Rain.seeds()`
// (the web draws them from Math.random, so any uniform fill in 0..1 is the same look).

struct WeatherQuadIn {
    float2 corner [[attribute(0)]];
};
struct WeatherSeed { float4 seed; };          // per instance: buffer(2)[instance_id]
struct WeatherSlot { packed_float3 slot; float pad; };

static inline float4 weatherView(float3 p, constant WeatherU &u) { return u.view * float4(p, 1.0); }

// gpurain.js L31-36  ribbon: a quad from one view-space point to another, facing the camera.
static inline float4 weatherRibbon(float4 from, float4 to, float width, float2 corner, constant WeatherU &u) {
    float3 axis = normalize(to.xyz - from.xyz);
    float3 side = normalize(cross(axis, float3(0, 0, 1)));
    float4 v = mix(from, to, corner.y);
    return u.proj * float4(v.xyz + side * corner.x * width, v.w);
}

// --- Streaks (gpurain.js L38-59). Normal blending, depth test on, depthWrite off, renderOrder 2.
// Instance count: LookState.streaks.instanceCount (the web's geometry.instanceCount).

struct StreakOut {
    float4 position [[position]];
    float alpha;
    float along;
};

vertex StreakOut weather_streak_vertex(WeatherQuadIn in [[stage_in]], uint iid [[instance_id]],
                                       constant WeatherU &u [[buffer(1)]],
                                       const device WeatherSeed *seeds [[buffer(2)]]) {
    float4 s = seeds[iid].seed;
    float3 uBox = u.streakBox.xyz, uFall = u.streakFall.xyz, uCentre = u.streakCentre.xyz;
    float speed = s.w * 0.4 + 0.8;
    float3 raw = s.xyz * uBox + uFall * speed * u.streakCentre.w;
    // L43: wrapped into the box that rides with the camera.
    float2 xz = uCentre.xz + wmod(raw.xz - uCentre.xz + uBox.xz * 0.5, uBox.xz) - uBox.xz * 0.5;
    float3 p = float3(xz.x, wmod(raw.y, uBox.y), xz.y);
    float3 tail = p - normalize(uFall) * u.streakBox.w * speed;
    float wet = cellRainU(xz, u);
    float share = fract(s.w * 91.7 + s.x * 37.3) * 0.85;
    float base = s.w * 0.55 + 0.45;
    // L50: under a cell a streak is drawn by the rain there; uCellLight.z gates each on its own share.
    float alpha = u.cell.w > 0.5 ? base * mix(wet, smoothstep(share, share + 0.15, wet), u.cellLight.z) : base;
    StreakOut o;
    o.position = alpha <= 0.0 ? WEATHER_OFF : weatherRibbon(weatherView(p, u), weatherView(tail, u), u.streakFall.w, in.corner, u);
    o.alpha = alpha;
    o.along = in.corner.y;
    return o;
}

fragment float4 weather_streak_fragment(StreakOut in [[stage_in]], constant WeatherU &u [[buffer(1)]]) {
    float a = u.streakColor.w * in.alpha * (1.0 - in.along) * smoothstep(0.0, 0.15, in.along + 0.05);
    return float4(u.streakColor.rgb, a);
}

// --- Splashes (gpurain.js L74-103). Normal blending, depthWrite off, renderOrder 2.

struct SplashOut {
    float4 position [[position]];
    float2 p;
    float age;
};

vertex SplashOut weather_splash_vertex(WeatherQuadIn in [[stage_in]], uint iid [[instance_id]],
                                       constant WeatherU &u [[buffer(1)]],
                                       const device WeatherSlot *slots [[buffer(2)]]) {
    float3 slot = float3(slots[iid].slot);
    float cycle = u.splashCentre.w * u.splashA.w + slot.z * 17.0;
    float n = floor(cycle);
    float2 r = float2(cloudHash(slot.xy + n * 0.713), cloudHash(slot.yx * 1.31 + n * 0.297));
    float2 xz = u.splashCentre.xz + (r - 0.5) * u.splashA.xy;
    // L82: thinned by the mood's density, and under a cell by the rain where it lands.
    bool dry = slot.x > u.splashB.w || (u.cell.w > 0.5 && slot.y > cellRainU(xz, u));
    float age = dry ? 1.0 : fract(cycle) / u.splashB.x;
    float size = u.splashB.y * u.splashB.z * (age * 0.75 + 0.45);
    float4 centre = u.proj * weatherView(float3(xz.x, u.splashA.z, xz.y), u);
    SplashOut o;
    // L88: the point sprite's coordinate, squashed to the ground's foreshortening.
    // UNCERTAIN: the web negates corner.y because its GLSL twin read gl_PointCoord (y down); kept.
    o.p = float2(in.corner.x, -in.corner.y * 1.9);
    o.age = age;
    o.position = age >= 1.0 ? WEATHER_OFF
        : float4(centre.xy + in.corner * size / u.screenSize.xy, centre.zw);
    return o;
}

fragment float4 weather_splash_fragment(SplashOut in [[stage_in]], constant WeatherU &u [[buffer(1)]]) {
    float d = length(in.p);
    float ring = smoothstep(0.55, 0.8, d) * (1.0 - smoothstep(0.82, 1.0, d));
    float crown = (1.0 - smoothstep(0.0, 0.35, length(in.p - float2(0.0, in.age * 0.9 - 0.6)))) * (1.0 - in.age);
    float a = max(ring * 0.55, crown) * (1.0 - in.age * in.age);
    return float4(u.splashColor.rgb, a * 0.7 * step(0.01, a) * step(in.age, 0.9999));
}

// --- Shafts and rays (gpurain.js L105-155). ADDITIVE, depthWrite off, renderOrder 2.

struct BeamOut {
    float4 position [[position]];
    float2 c;
    float alpha;
};

// L105-110  beam
static inline float weatherBeam(float alpha, float2 c, float footFade) {
    float across = 1.0 - abs(c.x);
    float along = smoothstep(0.0, footFade, c.y) * pow(max(1.0 - c.y, 0.0), 1.4);
    return alpha * across * across * along;
}

// L112-128  the sun's shafts through gaps in the day's clouds.
vertex BeamOut weather_shaft_vertex(WeatherQuadIn in [[stage_in]], uint iid [[instance_id]],
                                    constant WeatherU &u [[buffer(1)]],
                                    const device WeatherSeed *seeds [[buffer(2)]]) {
    float4 s = seeds[iid].seed;
    float2 uBox = u.shaftBox.xy, drift = u.cloudDrift.xy;
    float cover = u.cloud.x, time = u.cloud.z, scale = u.cloud.w;
    float2 wind = -drift * scale;
    float2 raw = s.xy * uBox + wind * time;
    float2 xz = u.shaftCentre.xz + wmod(raw - u.shaftCentre.xz + uBox * 0.5, uBox) - uBox * 0.5;
    float sun = cloudSun(xz, time, cover, scale, drift);
    float alpha = sun * smoothstep(0.08, 0.35, cover) * u.shaftBox.z * (s.w * 0.5 + 0.5);
    float3 foot = float3(xz.x, 0.0, xz.y);
    float width = mix(2.5, 7.0, s.z) * (in.corner.y * 0.8 + 1.0);
    BeamOut o;
    o.position = weatherRibbon(weatherView(foot, u), weatherView(foot + u.shaftSunDir.xyz * u.shaftCentre.w, u), width, in.corner, u);
    o.c = in.corner;
    o.alpha = alpha;
    return o;
}
fragment float4 weather_shaft_fragment(BeamOut in [[stage_in]], constant WeatherU &u [[buffer(1)]]) {
    return float4(u.shaftColor.rgb * weatherBeam(in.alpha, in.c, 0.06), 1.0);
}

// L130-155  the squall's rays: sun through the ragged trailing edge of the cell, over ground it
// has already wet. Hidden while LookState.sunRays.visible is false (do not draw at all).
vertex BeamOut weather_sunray_vertex(WeatherQuadIn in [[stage_in]], uint iid [[instance_id]],
                                     constant WeatherU &u [[buffer(1)]],
                                     const device WeatherSeed *seeds [[buffer(2)]],
                                     texture2d<float> wetMap [[texture(0)]],
                                     sampler linearClamp [[sampler(0)]]) {
    float4 s = seeds[iid].seed;
    float2 cellDir = u.rayA.zw;
    float cellTime = u.cellMisc.y, cellEdge = u.cellMisc.x;
    float a = atan2(-cellDir.y, -cellDir.x) + (s.x - 0.5) * 2.1 + sin(cellTime * 0.07 + s.w * 6.283) * 0.12;
    float d = u.cell.z + cellEdge * mix(0.3, 2.6, s.y);
    float2 xz = u.cell.xy + float2(cos(a), sin(a)) * d;
    float shade = cellShadeU(xz, u);
    float extent = u.rainGround.z;
    float wet = wetMap.sample(linearClamp, (xz + extent * 0.5) / extent, level(0)).r;
    float gap = smoothstep(0.08, 0.3, shade) * (1.0 - smoothstep(0.7, 0.95, shade));
    float passed = smoothstep(0.4, 0.75, wet);
    float breathe = smoothstep(0.1, 0.6, sin(cellTime * (s.w * 0.2 + 0.22) + s.w * 40.0) * 0.5 + 0.5);
    float2 out = abs(xz) - u.rayB.xy;
    float island = 1.0 - smoothstep(-8.0, 0.0, max(out.x, out.y));
    float alpha = u.rayA.y * gap * passed * breathe * island * (s.z * 0.4 + 0.6);
    float3 foot = float3(xz.x, 0.0, xz.y);
    float width = mix(3.0, 8.0, s.z) * (in.corner.y * 0.8 + 1.0);
    BeamOut o;
    o.position = (alpha < 0.003 || u.cell.w < 0.5) ? WEATHER_OFF
        : weatherRibbon(weatherView(foot, u), weatherView(foot + u.shaftSunDir.xyz * u.rayA.x, u), width, in.corner, u);
    o.c = in.corner;
    o.alpha = alpha;
    return o;
}
fragment float4 weather_sunray_fragment(BeamOut in [[stage_in]], constant WeatherU &u [[buffer(1)]]) {
    return float4(u.shaftColor.rgb * weatherBeam(in.alpha, in.c, 0.35), 1.0);
}

// --- Snowflakes (gpusnowfall.js L18-47). Normal blending, depthWrite off, renderOrder 2.

static constant float CLEAR_KEEP = 0.25;   // game/snow.js: what stays of a flake over the taxi

struct FlakeOut {
    float4 position [[position]];
    float2 c;
    float alpha;
};

vertex FlakeOut weather_flake_vertex(WeatherQuadIn in [[stage_in]], uint iid [[instance_id]],
                                     constant WeatherU &u [[buffer(1)]],
                                     const device WeatherSeed *seeds [[buffer(2)]]) {
    float4 s = seeds[iid].seed;
    float3 uBox = u.flakeBox.xyz, uCentre = u.flakeCentre.xyz;
    float uTime = u.flakeCentre.w;
    float speed = s.w * 0.6 + 0.7;
    float3 raw = s.xyz * uBox + float3(u.flakeA.x, -u.flakeBox.w, u.flakeA.y) * speed * uTime;
    float sx = sin(uTime * (s.w + 0.9) + s.x * 40.0) * 0.8;
    float sz = cos(uTime * (s.z + 0.7) + s.y * 40.0) * 0.8;
    float2 swayed = float2(raw.x + sx, raw.z + sz);
    float2 xz = uCentre.xz + wmod(swayed - uCentre.xz + uBox.xz * 0.5, uBox.xz) - uBox.xz * 0.5;
    float3 p = float3(xz.x, wmod(raw.y, uBox.y), xz.y);
    float4 v = u.view * float4(p, 1.0);
    // L31: a hole in the fall over the taxi, in view space, so the car reads through a blizzard.
    float clear = u.flakeClear.z > 0.0
        ? smoothstep(u.flakeClear.z, u.flakeClear.w, length(v.xy - u.flakeClear.xy)) * (1.0 - CLEAR_KEEP) + CLEAR_KEEP
        : 1.0;
    float size = u.flakeA.z * (fract(s.w * 13.7) * 0.9 + 0.55);
    float4 placed = u.proj * float4(v.xy + in.corner * size, v.z, v.w);
    // L35: an Arcade spell's snow falls only where the front has reached.
    float near = u.snowFront.z > 0.0
        ? smoothstep(-0.12, 0.04, u.snow.x - u.snowFront.z * length(p.xz - u.snowFront.xy))
        : 1.0;
    bool off = fract(s.w * 91.7 + s.x * 37.3) > u.flakeA.w * near;
    FlakeOut o;
    o.position = off ? WEATHER_OFF : placed;
    o.c = in.corner;
    o.alpha = (s.z * 0.4 + 0.6) * smoothstep(0.0, 2.5, p.y) * clear;
    return o;
}
fragment float4 weather_flake_fragment(FlakeOut in [[stage_in]], constant WeatherU &u [[buffer(1)]]) {
    float a = (1.0 - smoothstep(0.3, 1.0, length(in.c))) * in.alpha * u.flakeColor.w;
    return float4(u.flakeColor.rgb, a);
}

// --- Lamp pools (gpulit.js L58-64, citylights.js `lampPools`). ADDITIVE, depthWrite off,
// renderOrder 1. An instanced unit quad lying on the pavement; per instance its matrix and the two
// attributes the bake has to carry (README: aLitAt, aLitXZ).

struct PoolIn {
    float3 position [[attribute(0)]];
    float2 uv [[attribute(1)]];
};
struct PoolInstance { float4x4 world; float4 lit; };   // lit: x aLitAt, yz aLitXZ
struct PoolOut {
    float4 position [[position]];
    float2 uv;
    float on;
};
vertex PoolOut weather_pool_vertex(PoolIn in [[stage_in]], uint iid [[instance_id]],
                                   constant WeatherU &u [[buffer(1)]],
                                   const device PoolInstance *inst [[buffer(2)]]) {
    PoolOut o;
    o.position = u.proj * (u.view * (inst[iid].world * float4(in.position, 1.0)));
    o.uv = in.uv;
    // gpulit.js L30 puts the anchor through modelWorldMatrix: the InstancedMesh's own (identity),
    // not the instance's. The anchor is already a world position.
    o.on = litOn(inst[iid].lit.x, inst[iid].lit.yz, float4x4(1.0), u);
    return o;
}
fragment float4 weather_pool_fragment(PoolOut in [[stage_in]], constant WeatherU &u [[buffer(1)]]) {
    return float4(lampPool(in.uv, in.on, u), 1.0);
}

// --- Lit windows and lamp heads (gpulit.js L49-55). Opaque, depth as the city's. The vertex
// layout is the baked mesh's plus the two attributes.

struct LitIn {
    float3 position [[attribute(0)]];
    float litAt [[attribute(4)]];
    float2 litXZ [[attribute(5)]];
};
struct LitOut {
    float4 position [[position]];
    float on;
};
struct LitDraw { float4x4 world; float4 color; };
vertex LitOut weather_lit_vertex(LitIn in [[stage_in]], constant WeatherU &u [[buffer(1)]], constant LitDraw &d [[buffer(2)]]) {
    LitOut o;
    o.position = u.proj * (u.view * (d.world * float4(in.position, 1.0)));
    o.on = litOn(in.litAt, in.litXZ, d.world, u);
    return o;
}
fragment float4 weather_lit_fragment(LitOut in [[stage_in]], constant LitDraw &d [[buffer(2)]]) {
    bool keep;
    float4 c = litSwitch(d.color.rgb, in.on, keep);
    if (!keep) discard_fragment();
    return c;
}

// --- The lightning bolt (game/lightning.js L78-95). ADDITIVE, depthWrite off, double sided,
// renderOrder 5, no tone mapping. The vertices are Game/Lightning.swift `positions` (world space,
// 20 quads, re-uploaded when `boltVersion` moves); drawn only while `boltVisible`.

struct BoltIn { float3 position [[attribute(0)]]; };
struct BoltOut { float4 position [[position]]; };
vertex BoltOut weather_bolt_vertex(BoltIn in [[stage_in]], constant WeatherU &u [[buffer(1)]]) {
    BoltOut o;
    o.position = u.proj * (u.view * float4(in.position, 1.0));
    return o;
}
fragment float4 weather_bolt_fragment(constant WeatherU &u [[buffer(1)]]) {
    // three's additive blend is src.rgb x src.a + dst: the opacity scales the colour.
    return float4(u.boltColor.rgb * u.boltColor.w, 1.0);
}

// --- The lit surface, as one example of the hook order (gpumaterial.js setupDiffuseColor L126-139
// and PropLightingModel.finish L60-90). Not a pipeline to use: it is here so the three hooks are
// compiled together in the order Shaders.metal's fragment has to call them.

struct HookIn {
    float4 position [[position]];
    float3 world;
    float3 color;
    float lift;      // rainDeck
};
fragment float4 weather_hook_order_example(HookIn in [[stage_in]], constant WeatherU &u [[buffer(1)]],
                                           texture2d<float> wetMap [[texture(0)]],
                                           texture2d<float> mirror [[texture(1)]],
                                           texture2d<float> tracks [[texture(2)]],
                                           sampler linearClamp [[sampler(0)]]) {
    // 1. Diffuse: pattern (ProcMat) -> wet factor -> snow cover.
    float3 diffuse = in.color;
    WetTerms t;
    diffuse *= wetAlbedo(in.world, diffuse, in.lift, u, wetMap, linearClamp, t);
    diffuse = snowCover(diffuse, in.world, false, u, tracks, linearClamp);
    // 2. Lighting: the sun's term by cloudLight.sun, the hemisphere's by cloudLight.sky.
    CloudLight c = cloudLight(in.world, u);
    float3 sunlit = diffuse * c.sun;           // stands in for directDiffuse x shadow x sun
    float3 lit = sunlit + diffuse * 0.3 * c.sky;
    // 3. After the shadow tint and paving, before haze and grade: the wet ground's reflection.
    lit = wetFinish(lit, in.world, in.position.xy / u.screenSize.xy, sunlit, t, u, mirror, linearClamp);
    return float4(lit, 1.0);
}
