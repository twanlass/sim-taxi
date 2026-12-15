#include <metal_stdlib>
using namespace metal;
#include "WeatherU.h"

// game/gpulens.js: the drops on the lens. A full-screen pass over the finished frame, drawn while
// LookState.lens.uAmount is above the web's threshold (Game/Rain.swift `lensWanted`). Line
// numbers are gpulens.js's. The CRT hook (L124 `crt.screen`) is a URL-parameter look and is not
// ported.

// L21: smoothstep(a, b, x) with a > b, which neither GLSL nor MSL defines.
static inline float lensFalling(float a, float b, float x) { return 1.0 - smoothstep(b, a, x); }

// L23-27
static inline float3 lensHash(float p) {
    float3 p3 = fract(float3(p) * float3(0.1031, 0.11369, 0.13787));
    p3 += dot(p3, p3.yzx + 19.19);
    return fract(float3((p3.x + p3.y) * p3.z, (p3.x + p3.z) * p3.y, (p3.y + p3.z) * p3.x));
}

// L32-46  beads: static drops that swell and dry. Returns (offset in the drop, distance, cover).
static inline float4 lensBeads(float2 at, float scale, float density, float t, float aspect) {
    float4 out = float4(0.0);
    float2 p = at * float2(aspect, 1.0) * scale;
    float2 id = floor(p);
    float3 n = lensHash(id.x * 107.45 + id.y * 3543.654);
    if (n.z <= density) {
        float life = fract(t * (n.y * 0.05 + 0.04) + n.x);
        float a = smoothstep(0.0, 0.03, life) * lensFalling(1.0, 0.55, life);
        float r = mix(0.1, 0.24, n.z / density) * mix(0.75, 1.0, a);
        float2 d = (fract(p) - 0.5 - (n.xy - 0.5) * 0.5) * float2(1.0, 1.12);
        float dist = length(d) / r;
        out = float4(d / r, dist, lensFalling(1.0, 0.82, dist) * a);
    }
    return out;
}

// L48-87  sliders: drops that run down the glass, each with a tapering track of beads behind it.
static inline float4 lensSliders(float2 at, float t, float cols, float live, float rMin, float rMax,
                                 float speed, float seed, float aspect) {
    float4 out = float4(0.0);
    float2 p = float2(at.x * aspect * cols, at.y);
    float col = floor(p.x);
    float3 n = lensHash(col * 71.3 + seed);
    if (n.x <= live) {
        float fall = fract(t * speed * (n.y * 0.8 + 0.6) / 1.6 + n.z);
        float slip = fall + sin(fall * 6.2832 * (n.y * 5.0 + 3.0)) * 0.02;
        float headY = 1.1 - slip * 1.6;
        float x = col + 0.5 + (n.y - 0.5) * 0.3 + sin(p.y * 9.0 + n.z * 6.2832) * 0.08;
        float dx = (p.x - x) / cols;
        float dy = p.y - headY;
        float r = mix(rMin, rMax, fract(n.y * 7.31));

        float2 hd = float2(dx, dy * 0.8) / r;
        float hdist = length(hd);
        float4 head = float4(hd, hdist, lensFalling(1.0, 0.8, hdist));

        float trail = n.z * 0.2 + 0.22;
        float along = dy / trail;
        float4 track = float4(0.0);
        if (along > 0.0 && along < 1.0) {
            float w = max(r * 0.42 * (1.0 - along), 1e-4);
            float tdist = abs(dx) / w;
            track = float4(dx / w, 0.0, tdist, lensFalling(1.0, 0.5, tdist) * (1.0 - along) * 0.7);
            float k = floor(dy / (r * 2.4));
            float3 m = lensHash(k * 13.7 + col * 5.1 + seed);
            if (m.x < 0.45) {
                float br = r * mix(0.25, 0.45, m.y) * (1.0 - along * 0.5);
                float2 bd = float2(dx - (m.z - 0.5) * r * 0.3, dy - (k + 0.5) * r * 2.4) / br;
                float bdist = length(bd);
                float bc = lensFalling(1.0, 0.8, bdist) * (1.0 - along * along);
                if (bc > track.w) track = float4(bd, bdist, bc);
            }
        }
        out = head;
        if (track.w > head.w) out = track;
    }
    return out;
}

// L91-102  nearest: the drop that covers this pixel most, of the four layers.
static inline float4 lensNearest(float2 at, float t, float aspect) {
    float4 drop = lensBeads(at, 11.0, 0.08, t, aspect);
    float4 next = lensBeads(at + 0.37, 6.0, 0.02, t * 0.7 + 3.0, aspect);
    if (next.w > drop.w) drop = next;
    next = lensSliders(at, t, 14.0, 0.5, 0.015, 0.024, 0.5, 4.1, aspect);
    if (next.w > drop.w) drop = next;
    next = lensSliders(at, t, 26.0, 0.35, 0.008, 0.012, 0.3, 19.7, aspect);
    if (next.w > drop.w) drop = next;
    return drop;
}

struct LensOut {
    float4 position [[position]];
    float2 uv;      // three's screenUV: 0..1, y down
};

// L122: a full-screen triangle pair; here one oversized triangle from the vertex id.
vertex LensOut weather_lens_vertex(uint vid [[vertex_id]]) {
    float2 p = float2((vid << 1) & 2, vid & 2);
    LensOut o;
    o.position = float4(p * 2.0 - 1.0, 0.0, 1.0);
    o.uv = float2(p.x, 1.0 - p.y);
    return o;
}

// L105-120  finish. `frame` is the finished frame (display space), linear filter, clamp.
// Opaque: it replaces the frame (material.transparent = false, L128).
fragment float4 weather_lens_fragment(LensOut in [[stage_in]], constant WeatherU &u [[buffer(1)]],
                                      texture2d<float> frame [[texture(0)]],
                                      sampler linearClamp [[sampler(0)]]) {
    float2 here = in.uv;
    // L106: the drops are worked out y up (they run down the glass), the frame is sampled y down.
    float2 at = float2(here.x, 1.0 - here.y);
    float4 drop = lensNearest(at, u.lens.x, u.lens.z);
    float cover = drop.w * u.lens.y;
    float2 bend = drop.xy * sqrt(max(1.0 - drop.z * drop.z, 0.0));
    float2 src = at - bend * 0.022;
    float3 seen = frame.sample(linearClamp, float2(src.x, 1.0 - src.y), level(0)).rgb
        * mix(1.0, 0.72, smoothstep(0.55, 1.0, drop.z));
    float catchLight = lensFalling(0.35, 0.0, length(drop.xy - float2(-0.35, 0.4)));
    float3 plain = frame.sample(linearClamp, here, level(0)).rgb;
    return float4(mix(plain, seen + catchLight * 0.16, cover * step(0.01, cover)), 1.0);
}
