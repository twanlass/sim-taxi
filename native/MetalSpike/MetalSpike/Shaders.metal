#include <metal_stdlib>
using namespace metal;
#include "ProcMat.h"

// The spike's one lit + shadowed shader, now optionally wearing the game's real surface layer
// (ProcMat.h, the uber shader's lite tier) and writing the fill share ambient occlusion reads.
//
// Function constants, one pipeline per combination (Renderer.swift caches them):
//   procMask  the uber ids this draw's geometry carries (bit per MAT id), 0 = no pattern code at all;
//             the game compiles one shader per id set the same way (`tagProcSets`, procmat.js)
//   useMRT    the frame goes to a target with a second attachment, the AO share (game/gpuframe.js)
constant uint procMask [[function_constant(0)]];
constant bool useMRT [[function_constant(1)]];
constant bool hasProc = procMask != 0u;

struct VIn {
    float3 pos [[attribute(0)]];
    float3 nrm [[attribute(1)]];
    float3 col [[attribute(2)]];
    float4 mat [[attribute(3), function_constant(hasProc)]];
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
    uint flags;        // 1 lit, 2 receive shadow, 4 instanced, 8 instance colour, 16 AO receiver, 32 cost only (alpha 0)
    uint pad0, pad1, pad2;
};

struct VOut {
    float4 pos [[position]];
    float3 wpos;
    float3 nrm;
    float3 col;
    // The uber layer's inputs: geometry-space position and normal (positionGeometry,
    // normalGeometry) and aMat.
    float3 gpos [[function_constant(hasProc)]];
    float3 gnrm [[function_constant(hasProc)]];
    float4 mat [[flat, function_constant(hasProc)]];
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
    if (hasProc) {
        o.gpos = in.pos;
        o.gnrm = in.nrm;
        o.mat = in.mat;
    }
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

struct FOut {
    float4 color [[color(0)]];
    float4 share [[color(1), function_constant(useMRT)]];
};

fragment FOut fs_main(VOut in [[stage_in]],
                      bool front [[front_facing]],
                      constant Frame& f [[buffer(0)]],
                      constant DrawU& d [[buffer(1)]],
                      constant ProcU& P [[buffer(2)]],
                      depth2d<float> shadowMap [[texture(0)]]) {
    FOut o;
    if (d.flags & 32) {   // a stencil mask or a shader effect: its fill and blend, none of its look
        o.color = float4(0.0);
        if (useMRT) o.share = float4(0.0);
        return o;
    }
    float3 albedo = in.col;
    if (hasProc) albedo *= procFactor(P, in.mat, in.gpos, in.gnrm, in.col, procMask);
    if (!(d.flags & 1)) {
        o.color = float4(albedo + d.emissive.rgb, d.color.a);
        if (useMRT) o.share = float4(0.0, 0.0, 0.0, d.color.a);
        return o;
    }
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
    float3 sunlit = f.sunColor.rgb * (ndl * sh);
    o.color = float4(albedo * (f.ambient.rgb + sunlit) + d.emissive.rgb, d.color.a);
    if (useMRT) {
        // aoShare (util/gpumaterial.js): the share of the diffuse light that is fill, not sun.
        const float3 LUMA = float3(0.2126, 0.7152, 0.0722);
        float direct = dot(sunlit, LUMA), indirect = dot(f.ambient.rgb, LUMA);
        float share = (d.flags & 16) ? indirect / max(direct + indirect, 1e-4) : 0.0;
        o.share = float4(share, 0.0, 0.0, d.color.a);
    }
    return o;
}

// --- Ambient occlusion, the game's WebGPU arrangement (game/gpuframe.js) --------------------------
// The frame is drawn once into a target with its depth kept; a half-resolution pass runs the depth
// Laplacian (game/ssao.js: opposed pairs over a tight cross and a broad diagonal, no blur, the
// bilinear upsample is the softening); a full-screen pass multiplies the fill share down.

struct AOU {
    float2 tight;       // uv offsets of the two rings
    float2 broad;
    float tightWorld;
    float broadWorld;
    float depthScale;   // far - near: depth [0,1] times this is a world distance (orthographic)
    float strength;
    float falloff;
    float maxDepthDiff;
    float pad0, pad1;
};

struct QOut { float4 pos [[position]]; float2 uv; };

vertex QOut vs_quad(uint vid [[vertex_id]]) {
    float2 p = float2((vid << 1) & 2, vid & 2);
    QOut o;
    o.pos = float4(p * 2.0 - 1.0, 0.0, 1.0);
    o.uv = float2(p.x, 1.0 - p.y);
    return o;
}

constexpr sampler nearestClamp(coord::normalized, filter::nearest, address::clamp_to_edge);
constexpr sampler linearClamp(coord::normalized, filter::linear, address::clamp_to_edge);

static float viewDepthAt(depth2d<float> depth, constant AOU& a, float2 at) {
    return depth.sample(nearestClamp, at) * a.depthScale;
}

static float pairAO(depth2d<float> depth, constant AOU& a, float2 at, float z0, float2 offset, float radius) {
    float pa = z0 - viewDepthAt(depth, a, at + offset);
    float pb = z0 - viewDepthAt(depth, a, at - offset);
    float valid = step(abs(pa), radius * a.maxDepthDiff) * step(abs(pb), radius * a.maxDepthDiff);
    return valid * clamp((pa + pb) * 0.5 / (radius * a.falloff), 0.0, 1.0);
}

static float either(float x, float y) { return x + y - x * y; }

fragment float4 fs_ao(QOut in [[stage_in]], constant AOU& a [[buffer(0)]], depth2d<float> depth [[texture(0)]]) {
    float z0 = viewDepthAt(depth, a, in.uv);
    float2 dd = a.broad * 0.70710678;
    float occ = either(
        either(pairAO(depth, a, in.uv, z0, float2(a.tight.x, 0.0), a.tightWorld),
               pairAO(depth, a, in.uv, z0, float2(0.0, a.tight.y), a.tightWorld)),
        either(pairAO(depth, a, in.uv, z0, float2(dd.x, dd.y), a.broadWorld),
               pairAO(depth, a, in.uv, z0, float2(dd.x, -dd.y), a.broadWorld)));
    return float4(occ, 0.0, 0.0, 1.0);
}

static float3 toDisplay(float3 c) { return select(1.055 * pow(c, 1.0 / 2.4) - 0.055, c * 12.92, c <= 0.0031308); }
static float3 toLinear(float3 c) { return select(pow((c + 0.055) / 1.055, 2.4), c / 12.92, c <= 0.04045); }

fragment float4 fs_composite(QOut in [[stage_in]], constant AOU& a [[buffer(0)]],
                             texture2d<float> frame [[texture(0)]], texture2d<float> share [[texture(1)]],
                             texture2d<float> occlusion [[texture(2)]]) {
    float4 colour = frame.sample(nearestClamp, in.uv);         // linear (an sRGB texture)
    float s = share.sample(nearestClamp, in.uv).r;
    float occ = occlusion.sample(linearClamp, in.uv).r;
    float keep = 1.0 - s * a.strength * occ;
    // The game multiplies in display space; done the same way so a crease is the same shade.
    float3 shaded = toDisplay(colour.rgb) * pow(max(keep, 0.05), 1.0 / 2.2);
    return float4(toLinear(shaded), colour.a);
}
