#pragma once
#include "WeatherCell.h"

// game/gpulit.js: when a lit window, a lamp head or a lamp's pool is on. Line numbers are that
// file's; the constants are game/citylights.js's (LIT_RAMP, FLICKER_SHARE, FLICKER_SPAN).
static constant float LIT_RAMP = 0.08;
static constant float FLICKER_SHARE = 0.25;
static constant float FLICKER_SPAN = 0.14;

// L27-45  litOn. VERTEX stage (the web makes it a varying): `at` is the aLitAt attribute, `anchor`
// aLitXZ, `world` the draw's model matrix (identity for the merged city meshes; the pools are
// instanced and their anchor is per instance, already in the world).
// Game/CityLights.swift `litOn` is the CPU twin of this, traced.
static inline float litOn(float at, float2 anchor, float4x4 world, constant WeatherU &u) {
    float2 xz = (world * float4(anchor.x, 0.0, anchor.y, 1.0)).xz;
    float shade = cellShadeU(xz, u);
    // L38: the general level, or the cell's own dark over this light's anchor, whichever is deeper.
    float here = max(u.lit.x, clamp((shade - u.cellLight.x) / u.cellLight.y, 0.0, 1.0));
    float seed = cloudHash(xz * 0.731 + at * 13.7);
    float on = smoothstep(at, at + LIT_RAMP, here);
    float w = clamp((here - at) / FLICKER_SPAN, 0.0, 1.0);
    float n = cloudHash(float2(floor(u.lit.y * 13.0 + seed * 40.0), seed * 97.0));
    float flicker = max(step(0.7 * (1.0 - w), n), step(FLICKER_SHARE, seed));
    return on * flicker;
}

// L49-55  litSwitchNodes: the windows and lamp heads. Colour times `on`; a fragment that is off is
// discarded (maskNode), so an unlit pane leaves the wall behind it alone. These are "display"
// colours on an unlit material: no lighting, no haze.
static inline float4 litSwitch(float3 materialColor, float on, thread bool &keep) {
    keep = on > 0.0;
    return float4(materialColor * on, 1.0);
}

// L58-64  poolTwin: the lamp's pool on the pavement. Additive, depthWrite off, renderOrder 1.
// `uv` is the quad's 0..1. u.lit.w is the material's uStrength; multiply by u.lit.z (lampOverSnow)
// where the web does (citylights.js sets uStrength = LAMP_POOL_STRENGTH * lampOverSnow()).
static inline float3 lampPool(float2 uv, float on, constant WeatherU &u) {
    float d = length(uv - 0.5) * 2.0;
    float a = pow(max(1.0 - d, 0.0), 2.2) * on;
    return u.poolColor.rgb * a * u.lit.w;
}
