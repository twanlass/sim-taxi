#pragma once
#include "WeatherU.h"

// util/gpuclouds.js: the drifting cloud shadows and the squall's cell, as every lit surface, the
// rain and the city's lights read them. Line numbers are that file's.

// L11  hash
static inline float cloudHash(float2 p) { return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453); }
// L13-19  noise
static inline float cloudNoise(float2 p) {
    float2 i = floor(p);
    float2 f0 = fract(p);
    float2 f = f0 * f0 * (3.0 - 2.0 * f0);
    return mix(mix(cloudHash(i), cloudHash(i + float2(1, 0)), f.x),
               mix(cloudHash(i + float2(0, 1)), cloudHash(i + float2(1, 1)), f.x), f.y);
}

// L27-28  cellFront: signed distance to the cell's ragged front (negative inside).
static inline float cellFront(float2 xz, float4 cell, float t) {
    return length(xz - cell.xy)
        - cell.z * (cloudNoise(float2(xz.x / 16.0 + t * 0.04, xz.y / 16.0 - t * 0.03)) * 0.36 + 0.82);
}
// L30-35  cellRain: how hard it is raining at xz, 0..strength.
static inline float cellRain(float2 xz, float4 cell, float edge, float t, float4 shape, float strength) {
    float f = cellFront(xz, cell, t);
    float heavy = 1.0 - smoothstep(0.0, edge, f);
    float drizzle = shape.y * (1.0 - smoothstep(0.0, edge * shape.x, f));
    return cell.w < 0.5 ? 0.0 : strength * max(heavy, drizzle);
}
// L37-38  cellShade: the cloud's shadow, which runs ahead of the rain.
static inline float cellShade(float2 xz, float4 cell, float edge, float t, float4 shape, float strength) {
    return cell.w < 0.5 ? 0.0
        : strength * (1.0 - smoothstep(edge * shape.z, edge * shape.w, cellFront(xz, cell, t)));
}
// L40-45  cloudSun: the share of sun through the day's drifting clouds.
static inline float cloudSun(float2 xz, float t, float cover, float scale, float2 drift) {
    float2 p = xz / scale + drift * t;
    float field = cloudNoise(p) * 0.68 + cloudNoise(p * 2.3 + float2(t * 0.021, t * -0.017)) * 0.32;
    float edge = mix(-0.65, 1.65, cover);
    return smoothstep(edge - 0.07, edge + 0.07, (field - 0.5) * 2.0 + 0.5);
}

// The two wrappers the callers use: the cell's own uniforms in.
static inline float cellRainU(float2 xz, constant WeatherU &u) {
    return cellRain(xz, u.cell, u.cellMisc.x, u.cellMisc.y, u.cellShape, u.cellLight.w);
}
static inline float cellShadeU(float2 xz, constant WeatherU &u) {
    return cellShade(xz, u.cell, u.cellMisc.x, u.cellMisc.y, u.cellShape, u.cellLight.w);
}

// L61-78  cloudLight: what a lit surface multiplies its sun and its sky light by. `flash` is the
// lightning (uCellFlash): it lights only what the cell is shading.
//   sun: multiplies the direct (shadowed) sun term      (gpumaterial.js L71-75)
//   sky: multiplies the hemisphere/indirect term
struct CloudLight { float sun; float sky; };
static inline CloudLight cloudLight(float3 positionWorld, constant WeatherU &u) {
    float2 xz = positionWorld.xz;
    float sun = cloudSun(xz, u.cloud.z, u.cloud.x, u.cloud.w, u.cloudDrift.xy);
    float shade = cellShadeU(xz, u);
    float flash = u.cellMisc.z;
    CloudLight o;
    o.sun = mix(u.cloud.y, 1.0, sun) * (1.0 - shade * 0.88 + flash * shade * 1.3);
    o.sky = 1.0 - shade * 0.3 + flash * shade * 1.6;
    return o;
}
