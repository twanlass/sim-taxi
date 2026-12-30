// The riders aboard as a small live portrait beside the stick (UI/RidePortrait.swift): one lit pass, and the figure's
// black line, which is the same mesh eight times over, each pushed a little way round a circle. The web's is
// src/game/ridechip.js.
#include <metal_stdlib>
using namespace metal;

struct PortraitIn { packed_float3 position; packed_float3 normal; packed_float3 color; };
/// `view` is the camera's, `scale` and `centre` its frame, `line` the outline's radius in clip units.
struct PortraitView { float4x4 view; float2 scale; float2 centre; float2 line; float drop; float across; };
struct PortraitOut { float4 pos [[position]]; float3 normal; float3 color; };

static float4 framed(float3 p, constant PortraitView &u) {
    float4 v = u.view * float4(p + float3(u.across, u.drop, 0), 1);
    return float4((v.xy - u.centre) * u.scale, 0.5 - v.z / 16.0, 1);
}

vertex PortraitOut vs_portrait(uint id [[vertex_id]], const device PortraitIn *v [[buffer(0)]], constant PortraitView &u [[buffer(1)]]) {
    return { framed(float3(v[id].position), u), float3(v[id].normal), float3(v[id].color) };
}

vertex float4 vs_portrait_line(uint id [[vertex_id]], uint k [[instance_id]], const device PortraitIn *v [[buffer(0)]],
                               constant PortraitView &u [[buffer(1)]]) {
    float4 p = framed(float3(v[id].position), u);
    float a = float(k) * M_PI_F / 4.0;
    p.xy += float2(cos(a), sin(a)) * u.line;
    return p;
}

fragment float4 fs_portrait_line() { return float4(0, 0, 0, 1); }

/// three's Lambert under a warm key at 2.6 and a white-over-mauve sky at 1.7. The target takes the sRGB encode.
fragment float4 fs_portrait(PortraitOut in [[stage_in]]) {
    float3 n = normalize(in.normal);
    float3 key = float3(1.0, 0.9047, 0.7605) * 2.6 * saturate(dot(n, normalize(float3(-3, 4, 5))));
    float3 sky = mix(float3(0.2664, 0.2384, 0.3916), float3(1), 0.5 * n.y + 0.5) * 1.7;
    return float4(saturate(in.color * (key + sky) / M_PI_F), 1);
}
