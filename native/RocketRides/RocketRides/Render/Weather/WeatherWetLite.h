#pragma once
#include "WeatherWet.h"

// The wet ground for `isLite` (Shaders.metal, the 2017 Apple TV), where a wet street is what a frame
// costs. WeatherWet.h's sums, with parts that can be swapped one at a time (function constant 11,
// Renderer.swift `RainCut`), so the TV can time each alone. Every other device compiles WeatherWet.h.
// Included by Shaders.metal after `latticeNoise` and `toLinear`.

constant uint wetC [[function_constant(11)]];
constant uint wetBits = is_function_constant_defined(wetC) ? wetC : 0u;
constant bool wetGround = (wetBits & 1u) != 0u;    // this draw is wet ground at all (per pipeline)
constant bool wetFew = (wetBits & 2u) != 0u;       // the mirror in 4 reads, not 9
constant bool wetBlurred = (wetBits & 4u) != 0u;   // ...or in one of a copy already blurred
constant bool wetTile = (wetBits & 8u) != 0u;      // the ripples from this frame's tile
constant bool wetSkip = (wetBits & 16u) != 0u;     // leave where nothing would show
constant bool wetMap16 = (wetBits & 32u) != 0u;    // the noises off the lattice map
constant bool wetNoMirror = (wetBits & 128u) != 0u;
constant bool useBlurred = isLite && wetBlurred;
constant bool useRippleTile = isLite && wetTile;
constexpr sampler rippleSampler(coord::normalized, filter::linear, address::repeat);

/// Cells across the ripple tile (weather_ripple_fragment): 17.6 units, so it never lines up with a block.
constant float RIPPLE_CELLS = 16.0;

// `wetNoise`'s hash is ProcMat.h's h21, the lattice map's second channel.
static float wetNoiseLite(NoiseTex nz, float2 p) { return wetMap16 ? latticeNoise(nz, p).g : wetNoise(p); }

// `cellFront` with its noise off the map (r is the same hash), and not read at all where no value of
// it could matter. The noise is 0..1, so the front lies between 0.82 and 1.18 of the radius: a street
// well inside or outside the squall has its answer from the distance alone, exactly.
static float cellShadeLite(NoiseTex nz, float2 xz, constant WeatherU& u) {
    if (!wetMap16) return cellShadeU(xz, u);
    if (u.cell.w < 0.5) return 0.0;
    float d = length(xz - u.cell.xy), t = u.cellMisc.y;
    float a = u.cellMisc.x * u.cellShape.z, b = u.cellMisc.x * u.cellShape.w;
    if (d - u.cell.z * 0.82 <= a) return u.cellLight.w;
    if (d - u.cell.z * 1.18 >= b) return 0.0;
    float f = d - u.cell.z * (latticeNoise(nz, float2(xz.x / 16.0 + t * 0.04, xz.y / 16.0 - t * 0.03)).r * 0.36 + 0.82);
    return u.cellLight.w * (1.0 - smoothstep(a, b, f));
}
static float cellRainLite(NoiseTex nz, float2 xz, constant WeatherU& u) {
    if (!wetMap16) return cellRainU(xz, u);
    if (u.cell.w < 0.5) return 0.0;
    float d = length(xz - u.cell.xy), t = u.cellMisc.y, edge = u.cellMisc.x;
    if (d <= u.cell.z * 0.82) return u.cellLight.w * max(1.0, u.cellShape.y);
    if (d - u.cell.z * 1.18 >= edge * max(1.0, u.cellShape.x)) return 0.0;
    float f = d - u.cell.z * (latticeNoise(nz, float2(xz.x / 16.0 + t * 0.04, xz.y / 16.0 - t * 0.03)).r * 0.36 + 0.82);
    return u.cellLight.w * max(1.0 - smoothstep(0.0, edge, f), u.cellShape.y * (1.0 - smoothstep(0.0, edge * u.cellShape.x, f)));
}

static float wetAlbedoLite(NoiseTex nz, float3 wpos, float3 diffuse, constant WeatherU& u,
                           texture2d<float> wetMap, sampler linearClamp, thread WetTerms& t) {
    float2 xz = wpos.xz;
    float extent = u.rainGround.z;
    float3 across = cross(dfdx(wpos), dfdy(wpos));   // before any branch: a derivative needs its neighbours
    t.here = u.rainGround.x * wetMap.sample(linearClamp, (xz + extent * 0.5) / extent, level(0)).r;
    if (wetSkip && t.here <= 0.0) return 1.0;
    t.up = smoothstep(0.8, 0.95, abs(normalize(across).y));
    t.road = 1.0 - smoothstep(0.08, 0.2, wpos.y);
    t.grass = step(diffuse.r * 1.08, diffuse.g) * step(diffuse.b, diffuse.g);
    float flat = t.road * t.up * t.here;
    t.puddle = 0.0;
    if (!wetSkip || flat > 0.0) {
        float puddleN = wetNoiseLite(nz, xz * 0.16) * 0.7 + wetNoiseLite(nz, xz * 0.9 + 3.0) * 0.3;
        t.puddle = smoothstep(0.62, 0.68, puddleN) * flat;
    }
    float wetness = t.here * mix(0.55, 1.0, t.up) * mix(0.6, 1.0, t.road) * (1.0 - t.grass * 0.5);
    return mix(1.0, 0.58, wetness) * mix(1.0, 0.7, t.puddle);
}

static float3 wetFinishLite(NoiseTex nz, float3 light, float3 wpos, float2 screenUV, float3 sunlit, WetTerms t,
                            constant WeatherU& u, texture2d<float> mirror, texture2d<float> blurred,
                            texture2d<float> ripples, sampler linearClamp) {
    // A wall, or ground so little wet that all of this comes to less than one step of an 8-bit channel.
    if (wetSkip && t.here * t.up < 0.004) return light;
    float2 xz = wpos.xz;
    float time = u.rainGround.y;
    // Rings show on the road and in puddles; on a pavement or a roof they only nudged a wide blur.
    float2 rip = float2(0.0);
    if (!wetSkip || t.road > 0.0) {
        float now = u.cell.w > 0.5 ? cellRainLite(nz, xz, u) : 1.0;
        if (useRippleTile) rip = ripples.sample(rippleSampler, xz / (1.1 * RIPPLE_CELLS), level(0)).rg * now;
        else if (!wetSkip || now > 0.0) rip = wetRipples(xz / 1.1, time) * now;
    }
    float3 o = light;
    if (!wetNoMirror) {
        float2 wob = float2(wetNoiseLite(nz, xz * 1.7 + time * 0.4), wetNoiseLite(nz, xz * 1.7 - time * 0.4 + 5.0)) - 0.5;
        float2 offset = rip * mix(0.003, 0.009, t.puddle) + wob * 0.006 * (1.0 - t.puddle);
        float2 ruv = float2(1.0 - screenUV.x + offset.x, screenUV.y - offset.y);
        float spread = mix(0.03, 0.004, t.puddle);
        float3 refl = float3(0.0);
        if (useBlurred) {
            // The dry road's smear is one width everywhere, so weather_mirrorblur_fragment has done it;
            // a puddle's is under a texel of the mirror, so there the mirror itself does.
            refl = blurred.sample(linearClamp, ruv, level(0)).rgb;
            if (t.puddle > 0.0) refl = mix(refl, mirror.sample(linearClamp, ruv, level(0)).rgb, t.puddle);
            refl = toLinear(refl);
        } else if (wetFew) {
            // The nine's tent in four reads: steps 0, 1 and 2 to 4 of each side, at their centres of weight.
            const float at[4] = { -0.6667, -0.1538, 0.1538, 0.6667 }, w[4] = { 0.24, 0.26, 0.26, 0.24 };
            for (int k = 0; k < 4; k++) refl += toLinear(mirror.sample(linearClamp, ruv + float2(0.0, spread * at[k]), level(0)).rgb) * w[k];
        } else {
            for (int k = -4; k <= 4; k++)
                refl += wetSRGBToLinear(mirror.sample(linearClamp, ruv + float2(0.0, spread * (float(k) / 4.0)), level(0)).rgb) * (1.0 - abs(float(k)) / 5.0);
            refl /= 5.0;
        }
        float gloss = t.here * t.up * mix(mix(0.07, 0.3, t.road), 0.72, t.puddle) * (1.0 - t.grass * 0.8);
        o = mix(light, refl, gloss);
    }
    o += u.rainSheen.rgb * clamp(length(rip), 0.0, 1.0) * mix(0.02, 0.1, t.puddle) * t.up * t.road;
    o += u.rainGlintColor.rgb * u.rainGround.w * dot(sunlit, WET_LUMA) * t.here * t.up
        * mix(0.35, 1.0, t.road) * mix(0.6, 1.0, t.puddle) * (1.0 - t.grass * 0.7);
    return o;
}

static float3 wetFoliageLite(NoiseTex nz, float3 wpos, float3 diffuse, constant WeatherU& u,
                             texture2d<float> wetMap, sampler linearClamp) {
    float extent = u.rainGround.z;
    float here = u.rainGround.x * wetMap.sample(linearClamp, (wpos.xz + extent * 0.5) / extent, level(0)).r;
    float leafWet = clamp(max(here, cellRainLite(nz, wpos.xz, u)), 0.0, 1.0);
    float3 saturated = max(mix(float3(dot(diffuse, WET_LUMA)), diffuse, mix(1.0, FOLIAGE_SAT, leafWet)), float3(0.0));
    return saturated * mix(1.0, FOLIAGE_DARK, leafWet) / max(diffuse, float3(1e-4));
}
