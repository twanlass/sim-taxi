// The front page's photo (UI/FrontPageView.swift): the highlights in black ink on newsprint, with one second
// colour, whatever is taxi yellow (hue 40 to 58 degrees). The web's sums, `createPrinter` in
// src/game/newsprint.js; the still under them goes through the same ones in `printed` (UI/NewsprintViews.swift).
#include <metal_stdlib>
using namespace metal;

struct PrintOut { float4 pos [[position]]; float2 uv; };

vertex PrintOut vs_print(uint id [[vertex_id]]) {
    float2 p = float2((id << 1) & 2, id & 2);
    return { float4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0, 1), p };
}

fragment float4 fs_print(PrintOut in [[stage_in]], texture2d<float> frame [[texture(0)]]) {
    constexpr sampler s(filter::linear, address::clamp_to_edge);
    float3 c = frame.sample(s, in.uv).rgb;
    float g = saturate((dot(c, float3(0.3, 0.59, 0.11)) - 0.5) * 1.35 + 0.62);
    float lo = min3(c.r, c.g, c.b), span = max(c.r - lo, 0.001);
    float hue = 60.0 * (c.g - c.b) / span;
    float yellow = step(c.g, c.r) * step(c.b, c.g)
        * smoothstep(37.0, 42.0, hue) * (1.0 - smoothstep(57.0, 60.0, hue))
        * smoothstep(0.48, 0.60, span / max(c.r, 0.001)) * smoothstep(0.66, 0.76, c.r);
    float3 print = mix(float3(0.10, 0.095, 0.085), float3(0.945, 0.92, 0.85), g);
    return float4(mix(print, float3(0.98, 0.78, 0.17) * clamp(g * 1.15, 0.5, 1.0), yellow), 1.0);
}
