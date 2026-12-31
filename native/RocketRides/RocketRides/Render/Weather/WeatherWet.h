#pragma once
#include "WeatherCell.h"

// game/gpuwet.js: the wet ground. Two hooks on every material `rain.wetGround` wraps (roads,
// pavements, plazas, bridge decks, roofs: see README), and one on foliage. Line numbers are that
// file's.

static constant float3 WET_LUMA = float3(0.2126, 0.7152, 0.0722);
static constant float FOLIAGE_DARK = 0.62;   // L27
static constant float FOLIAGE_SAT = 1.2;     // L28

// L30-34
static inline float wetHash(float2 p0) {
    float2 p = fract(p0 * float2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
}
// L35-41
static inline float wetNoise(float2 p) {
    float2 i = floor(p);
    float2 f0 = fract(p);
    float2 f = f0 * f0 * (3.0 - 2.0 * f0);
    return mix(mix(wetHash(i), wetHash(i + float2(1, 0)), f.x),
               mix(wetHash(i + float2(0, 1)), wetHash(i + float2(1, 1)), f.x), f.y);
}
// L42-62  ripples: the slope of the rings from the drops landing in the 3x3 cells round p.
static inline float2 wetRipples(float2 p, float t) {
    float2 cell = floor(p);
    float2 slope = float2(0.0);
    for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
            float2 c = cell + float2(x, y);
            float h = wetHash(c);
            float cyc = t * (h * 0.6 + 0.8) + h * 13.0;
            float n = floor(cyc);
            float life = fract(cyc);
            float2 centre = c + float2(wetHash(c + n * 0.37), wetHash(c.yx + n * 0.71));
            float2 d = p - centre;
            float r = length(d) + 1e-4;
            float x0 = r - life * 1.2;
            if (abs(x0) >= 0.3) continue;   // off the ring, where `env` is 0
            float env = (1.0 - smoothstep(0.0, 0.3, abs(x0))) * (1.0 - life) * (1.0 - life);
            slope += d / r * sin(x0 * 22.0) * env;
        }
    }
    return slope;
}

// The terms the albedo hook works out and the reflection reuses (L106).
struct WetTerms { float here, up, road, grass, puddle; };

// L107-120  the albedo hook: a FACTOR on the diffuse colour, applied with the other `surfaces`
// (after the procedural pattern, before the snow's cover; gpumaterial.js L134).
//   positionWorld  the fragment's world position
//   diffuse        the diffuse colour so far (the grass test reads it)
//   lift           the rainDeck attribute (0 off a bridge): how high the deck is here
//   wetMap         the squall's 96x96 R8 map, linear filter, clamp to edge
static inline float wetAlbedo(float3 positionWorld, float3 diffuse, float lift, constant WeatherU &u,
                              texture2d<float> wetMap, sampler linearClamp, thread WetTerms &t) {
    float2 xz = positionWorld.xz;
    float3 across = dfdx(positionWorld), along = dfdy(positionWorld);   // before the early return
    float level = u.rainGround.x, extent = u.rainGround.z;
    t.here = level * wetMap.sample(linearClamp, (xz + extent * 0.5) / extent).r;
    if (t.here <= 0.0) return 1.0;   // it has not rained here: the factor is 1, and `wetFinish` is not run
    // L111: the geometric normal, from screen derivatives (the web's meshes are flat shaded).
    t.up = smoothstep(0.8, 0.95, abs(normalize(cross(across, along)).y));
    t.road = 1.0 - smoothstep(0.08, 0.2, positionWorld.y - lift);
    t.grass = step(diffuse.r * 1.08, diffuse.g) * step(diffuse.b, diffuse.g);
    float puddleN = wetNoise(xz * 0.16) * 0.7 + wetNoise(xz * 0.9 + 3.0) * 0.3;
    t.puddle = smoothstep(0.62, 0.68, puddleN) * t.road * t.up * t.here * (1.0 - smoothstep(0.1, 0.4, lift));
    float wetness = t.here * mix(0.55, 1.0, t.up) * mix(0.6, 1.0, t.road) * (1.0 - t.grass * 0.5);
    return mix(1.0, 0.58, wetness) * mix(1.0, 0.7, t.puddle);
}

// three's sRGBTransferEOTF: the mirror target holds display-space colour.
static inline float3 wetSRGBToLinear(float3 c) {
    return mix(c / 12.92, pow((c + 0.055) / 1.055, float3(2.4)), step(float3(0.04045), c));
}

// L125-150  WetLighting.finish: after the lighting (clouds, shadow tint, paving: gpumaterial.js
// `finish`), before haze/grade. Returns the new outgoing light.
//   screenUV  the fragment's 0..1 position in the frame, y down (three's screenUV)
//   sunlit    the direct sun term as PropLightingModel leaves it (directDiffuse x cloudLight.sun)
//   mirror    the half-resolution reflection target's colour (see README: the mirror pass)
static inline float3 wetFinish(float3 outgoingLight, float3 positionWorld, float2 screenUV, float3 sunlit,
                               WetTerms t, constant WeatherU &u, texture2d<float> mirror, sampler linearClamp) {
    float2 xz = positionWorld.xz;
    float time = u.rainGround.y;
    // L130: under a cell the rings follow its rain; with no cell on, everywhere.
    float now = u.cell.w > 0.5 ? cellRainU(xz, u) : 1.0;
    // No rings where it is not raining now, and no wobble in a full puddle: both are multiplied by 0 there.
    float2 rip = now > 0.0 ? wetRipples(xz / 1.1, time) * now : float2(0.0);
    float2 wob = t.puddle < 1.0 ? float2(wetNoise(xz * 1.7 + time * 0.4), wetNoise(xz * 1.7 - time * 0.4 + 5.0)) - 0.5 : float2(0.0);
    float2 offset = rip * mix(0.003, 0.009, t.puddle) + wob * 0.006 * (1.0 - t.puddle);
    // L135: the mirror was drawn flipped in x (rain.js FLIP_X), hence 1 - x.
    float2 ruv = float2(1.0 - screenUV.x + offset.x, screenUV.y - offset.y);
    float spread = mix(0.03, 0.004, t.puddle);
    float3 refl = float3(0.0);
    float wsum = 0.0;
    for (int k = -4; k <= 4; k++) {
        float w = 1.0 - abs(float(k)) / 5.0;
        refl += wetSRGBToLinear(mirror.sample(linearClamp, ruv + float2(0.0, spread * (float(k) / 4.0))).rgb) * w;
        wsum += w;
    }
    float gloss = t.here * t.up * mix(mix(0.07, 0.3, t.road), 0.72, t.puddle) * (1.0 - t.grass * 0.8);
    float3 o = mix(outgoingLight, refl / wsum, gloss);
    o += u.rainSheen.rgb * clamp(length(rip), 0.0, 1.0) * mix(0.02, 0.1, t.puddle) * t.up * t.road;
    o += u.rainGlintColor.rgb * u.rainGround.w * dot(sunlit, WET_LUMA) * t.here * t.up
        * mix(0.35, 1.0, t.road) * mix(0.6, 1.0, t.puddle) * (1.0 - t.grass * 0.7);
    return o;
}

// L85-97  foliage: a FACTOR on the diffuse colour of the tree crowns and leaf cards
// (`rain.wetFoliage`): darker and more saturated where it has rained or is raining.
static inline float3 wetFoliage(float3 positionWorld, float3 diffuse, constant WeatherU &u,
                                texture2d<float> wetMap, sampler linearClamp) {
    float2 xz = positionWorld.xz;
    float extent = u.rainGround.z;
    float here = u.rainGround.x * wetMap.sample(linearClamp, (xz + extent * 0.5) / extent).r;
    float now = u.cell.w > 0.5 ? cellRainU(xz, u) : 0.0;
    float leafWet = clamp(max(here, now), 0.0, 1.0);
    float3 luma = float3(dot(diffuse, WET_LUMA));
    float3 saturated = max(mix(luma, diffuse, mix(1.0, FOLIAGE_SAT, leafWet)), float3(0.0));
    return saturated * mix(1.0, FOLIAGE_DARK, leafWet) / max(diffuse, float3(1e-4));
}
