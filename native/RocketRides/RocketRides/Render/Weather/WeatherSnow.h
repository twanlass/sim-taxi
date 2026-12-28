#pragma once
#include "WeatherU.h"

// util/gpusnow.js: the snow's cover on every lit surface that is `snowy()` (gpumaterial.js L141:
// not gloss, not userData.snow === false). Runs on the diffuse colour after the `surfaces`
// factors (gpumaterial.js L135-139). Line numbers are gpusnow.js's.

// L12-23: the same hash and noise as the wet ground's (gpuwet.js L30-41).
static inline float snowHash(float2 p0) {
    float2 p = fract(p0 * float2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
static inline float snowNoise(float2 p) {
    float2 i = floor(p);
    float2 f0 = fract(p);
    float2 f = f0 * f0 * (3.0 - 2.0 * f0);
    return mix(mix(snowHash(i), snowHash(i + float2(1, 0)), f.x),
               mix(snowHash(i + float2(0, 1)), snowHash(i + float2(1, 1)), f.x), f.y);
}

// L32-53  cover. `deck` is the material's userData.snowDeck (a bridge deck: the tracks and the
// road's grey are not gated on height). `tracks` is the 512x512 R8 map Game/Snow.swift keeps
// (`data`, re-uploaded when `uploadVersion` moves), linear filter, clamp to edge.
static inline float3 snowCover(float3 base, float3 w, bool deck, constant WeatherU &u,
                               texture2d<float> tracks, sampler linearClamp) {
    float up = abs(normalize(cross(dfdx(w), dfdy(w))).y);
    float3 out = base;
    if (u.snow.x > 0.0) {
        float face = smoothstep(0.5, 0.85, up);
        // L40: the cover spreads from the front; uSnowFront.z = 0 on a Snow Day (the whole city at once).
        float depth = min(u.snowFront.w, u.snow.x - u.snowFront.z * length(w.xz - u.snowFront.xy));
        float n = snowNoise(w.xz * 0.21) * 0.65 + snowNoise(w.xz * 1.3 + 7.0) * 0.35;
        float amt = face * smoothstep(0.0, 0.12, depth * 1.15 - n * 0.9);
        float low = deck ? 1.0 : 1.0 - smoothstep(0.3, 0.6, w.y);
        float track = u.snow.y * low * tracks.sample(linearClamp, w.xz / u.snow.z + 0.5).r;
        float road = deck ? 1.0 : 1.0 - smoothstep(0.08, 0.2, w.y);
        float3 white = u.snowColor.rgb * (n * 0.07 + 0.93) * (1.0 - road * (n * 0.12 + 0.08));
        float baseLum = dot(base, float3(0.299, 0.587, 0.114));
        float3 wet = base * min(0.085 / max(baseLum, 0.001), 1.0);
        float3 slush = mix(wet * 0.6, u.snowColor.rgb * 0.45, 0.3);
        out = mix(base, mix(white, slush, smoothstep(0.05, 0.65, track)), amt);
    }
    return out;
}

// util/gputrail.js: the paint exhaust's trail, `TRAIL_GLSL` (util/geo.js) line for line. `trail` is the RG8 map
// Game/PaintTrail.swift keeps: how far inside the paint a texel is, r this shift's and g the last one's.
static inline float3 trailCoat(float3 base, float3 ink, float v, float toward, float cut, float px, float shine) {
    float a = smoothstep(cut - px, cut + px, v);
    float slope = v - toward;
    float3 wet = ink * (1.0 - 0.42 * smoothstep(0.02, 0.2, -slope));
    float line = smoothstep(cut + 0.07, cut + 0.12, v) * (1.0 - smoothstep(cut + 0.17, cut + 0.24, v));
    wet = mix(wet, float3(1.0), 0.55 * line * smoothstep(0.1, 0.2, slope) + 0.3 * shine);
    return mix(base, wet, a * 0.97);
}
static inline float3 trailPaint(float3 base, float3 w, bool deck, constant WeatherU &u,
                                texture2d<float> trail, sampler linearClamp) {
    // The derivatives before anything a pixel decides.
    float3 across = dfdx(w), down = dfdy(w);
    float up = abs(normalize(cross(across, down)).y);
    float unit = length(abs(across.xz) + abs(down.xz));
    if (up < 0.6 || w.y > (deck ? 100.0 : 0.75) || w.y < -0.3) return base;
    float2 at = w.xz / u.trail.z + 0.5;
    float2 now = trail.sample(linearClamp, at, level(0.0)).rg;
    if (now.r + now.g <= 0.0) return base;
    float2 lit = trail.sample(linearClamp, at + float2(-0.05, -0.27) / u.trail.z, level(0.0)).rg;
    float px = clamp(unit * 0.8, 0.01, 0.2);
    float n = snowNoise(w.xz * 0.9);
    float shine = smoothstep(0.74, 0.78, n);
    float3 c = base;
    if (u.trail.y > 0.0) {
        float cut = 0.5 + (1.0 - u.trail.y) * (0.3 + 0.7 * n) * 1.4;
        c = trailCoat(c, u.trailOld.rgb * 0.8, now.g, lit.g, cut, px, 0.0);
    }
    return trailCoat(c, u.trailInk.rgb, now.r, lit.r, 0.5, px, shine * smoothstep(0.85, 0.95, now.r));
}
