#include <metal_stdlib>
using namespace metal;

// One lean shader for the whole city on purpose: the spike measures what the *geometry* costs on
// this GPU (draws, triangles, a shadow map, fill at a given scale), not three's node shaders.

struct VIn {
    float3 pos [[attribute(0)]];
    float3 nrm [[attribute(1)]];
    float3 col [[attribute(2)]];
};

struct Frame {
    float4x4 viewProj;
    float4x4 shadowVP;
    float4 sunDir;     // xyz towards the sun
    float4 sunColor;
    float4 ambient;
    float4 params;     // x shadows on, y shadow texel, z depth bias
};

struct DrawU {
    float4x4 world;
    float4 color;      // rgb base, a opacity
    float4 emissive;
    uint flags;        // 1 lit, 2 receive shadow, 4 instanced, 8 instance colour
    uint pad0, pad1, pad2;
};

struct VOut {
    float4 pos [[position]];
    float3 wpos;
    float3 nrm;
    float3 col;
};

static float4x4 drawMatrix(constant DrawU& d, const device packed_float4* inst, uint iid) {
    if (!(d.flags & 4)) return d.world;
    uint b = iid * 4;
    return d.world * float4x4(float4(inst[b]), float4(inst[b + 1]), float4(inst[b + 2]), float4(inst[b + 3]));
}

vertex VOut vs_main(VIn in [[stage_in]],
                    constant Frame& f [[buffer(3)]],
                    constant DrawU& d [[buffer(4)]],
                    const device packed_float4* inst [[buffer(5)]],
                    const device packed_float3* icol [[buffer(6)]],
                    uint iid [[instance_id]]) {
    float4x4 M = drawMatrix(d, inst, iid);
    float3 c = in.col * d.color.rgb;
    if (d.flags & 8) c *= float3(icol[iid]);
    float4 w = M * float4(in.pos, 1.0);
    VOut o;
    o.pos = f.viewProj * w;
    o.wpos = w.xyz;
    o.nrm = (M * float4(in.nrm, 0.0)).xyz;
    o.col = c;
    return o;
}

vertex float4 vs_shadow(VIn in [[stage_in]],
                        constant Frame& f [[buffer(3)]],
                        constant DrawU& d [[buffer(4)]],
                        const device packed_float4* inst [[buffer(5)]],
                        uint iid [[instance_id]]) {
    return f.shadowVP * (drawMatrix(d, inst, iid) * float4(in.pos, 1.0));
}

constexpr sampler shadowSampler(coord::normalized, filter::linear, address::clamp_to_edge,
                                compare_func::less_equal);

fragment float4 fs_main(VOut in [[stage_in]],
                        bool front [[front_facing]],
                        constant Frame& f [[buffer(0)]],
                        constant DrawU& d [[buffer(1)]],
                        depth2d<float> shadowMap [[texture(0)]]) {
    if (!(d.flags & 1)) return float4(in.col + d.emissive.rgb, d.color.a);
    float3 n = normalize(in.nrm);
    if (!front) n = -n;
    float ndl = max(dot(n, f.sunDir.xyz), 0.0);
    float sh = 1.0;
    if ((d.flags & 2) && f.params.x > 0.5) {
        // 3x3 PCF; each tap is a hardware 2x2 compare, so 36 texels.
        float4 sp = f.shadowVP * float4(in.wpos, 1.0);
        float3 p = sp.xyz / sp.w;
        float2 uv = float2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
        float z = p.z - f.params.z;
        float s = 0.0;
        for (int j = -1; j <= 1; j++)
            for (int i = -1; i <= 1; i++)
                s += shadowMap.sample_compare(shadowSampler, uv + float2(i, j) * f.params.y, z);
        sh = s / 9.0;
    }
    float3 lit = in.col * (f.ambient.rgb + f.sunColor.rgb * (ndl * sh)) + d.emissive.rgb;
    return float4(lit, d.color.a);
}
