// The startup screen's shaders (Render/SplashRenderer.swift; game/splash.js on the web). Its own
// little forward renderer, because the splash is its own little WebGL renderer on the web: a black
// canvas, a hemisphere light and the sun, the asphalt patch, the letters, a blob shadow, the taxi and
// the effect pools, with none of the city's look (no fog, grade, haze, occlusion or shadow map).
//
// Everything leaves in display space: three's `colorspace_fragment` encodes sRGB at the end of every
// fragment when it draws to the canvas, and blends on what it wrote, so the blending here is on
// encoded values too (the target is bgra8Unorm, as the game's).
#include <metal_stdlib>
using namespace metal;

struct SplashFrameU {
    float4x4 viewProj;
    float4 sunDir;      // xyz towards the sun
    float4 sunColor;    // colour x intensity, linear
    float4 hemiSky;     // colour x intensity
    float4 hemiGround;
    float4 toCamera;    // xyz: towards the camera (orthographic: one direction for the frame)
};

// mode: 0 Lambert, 1 Phong with the gloss (the taxi), 2 unlit, 3 the logo, 4 the asphalt patch,
// 5 the blob shadow, 6 the mirror ball's stars.
// flags: 1 vertex colours (rgb), 2 vertex colours with alpha (rgba: the rubber), 4 per-vertex finish,
// 8 instanced, 16 instance colours, 32 instance alphas, 64 double-sided.
struct SplashDrawU {
    float4x4 model;
    float4x4 normalMatrix;   // inverse transpose of model's 3x3, in the upper left
    float4 color;            // rgb, a: opacity
    float4 emissive;
    uint mode;
    uint flags;
    float2 pad;
    float4 a1;               // patch: crackCell, crackW, crackTone, crackAmt. logo: face
    float4 a2;               // patch: speck, binder, patchAmt, patchTone. logo: shade
    float4 a3;               // patch: patchCell, fadePx, R, opacity. logo: light
    float4 a4;               // patch: line colour
};

struct SplashFinish { float4 a; float4 b; };   // a: diffuse, glint, glintSharp, sheen. b.x: sheenSharp

struct SplashOut {
    float4 pos [[position]];
    float3 wpos;
    float3 normal;
    float4 color;   // vertex x instance colour, alpha
    float finish;
};

vertex SplashOut splash_vs(uint vid [[vertex_id]], uint iid [[instance_id]],
                           const device packed_float3* positions [[buffer(0)]],
                           const device packed_float3* normals [[buffer(1)]],
                           const device float* colors [[buffer(2)]],
                           const device float* finishes [[buffer(3)]],
                           const device float4x4* instMatrices [[buffer(4)]],
                           const device packed_float3* instColors [[buffer(5)]],
                           const device float* instAlphas [[buffer(6)]],
                           constant SplashFrameU& f [[buffer(7)]],
                           constant SplashDrawU& d [[buffer(8)]]) {
    SplashOut o;
    float4 local = float4(float3(positions[vid]), 1.0);
    float3 n = float3(normals[vid]);
    float4 c = float4(1.0);
    if (d.flags & 1u) c.rgb = float3(colors[vid * 3], colors[vid * 3 + 1], colors[vid * 3 + 2]);
    if (d.flags & 2u) c = float4(colors[vid * 4], colors[vid * 4 + 1], colors[vid * 4 + 2], colors[vid * 4 + 3]);
    if (d.flags & 8u) {
        float4x4 m = instMatrices[iid];
        local = m * local;
        n = normalize((m * float4(n, 0.0)).xyz);
        if (d.flags & 16u) c.rgb *= float3(instColors[iid]);
        if (d.flags & 32u) c.a *= instAlphas[iid];
    }
    float4 world = d.model * local;
    o.wpos = world.xyz;
    o.normal = (d.normalMatrix * float4(n, 0.0)).xyz;
    o.pos = f.viewProj * world;
    o.color = c;
    o.finish = (d.flags & 4u) ? finishes[vid] : 0.0;
    return o;
}

static float3 splashEncode(float3 c) {
    // three's sRGBTransferOETF.
    float3 lo = c * 12.92;
    float3 hi = pow(max(c, 0.0), 0.41666) * 1.055 - 0.055;
    return select(hi, lo, c <= 0.0031308);
}

// game/glint.js `streak`, as Shaders.metal's `glintStreak`.
static float sp_streak(float2 q, float len, float width) {
    float along = 1.0 - smoothstep(0.0, len, abs(q.x));
    float across = 1.0 - smoothstep(0.0, max(width * (1.0 - abs(q.x) / len), 1e-5), abs(q.y));
    return along * along * across;
}

// --- The asphalt: game/splash.js ASPHALT_GLSL, line for line --------------------------------------
static float sp_h21(float2 p) {
    float2 q = fract(p * float2(123.34, 456.21));
    q += dot(q, q + 45.32);
    return fract(q.x * q.y);
}
static float sp_vnoise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(sp_h21(i), sp_h21(i + float2(1.0, 0.0)), u.x), mix(sp_h21(i + float2(0.0, 1.0)), sp_h21(i + float2(1.0, 1.0)), u.x), u.y);
}
static float sp_visible(float fadePx, float width, float px) { return smoothstep(fadePx * 0.5, fadePx, width / max(px, 1e-5)); }
static float sp_asphaltTone(constant SplashDrawU& d, float2 uv, float px) {
    float4 A1 = d.a1, A2 = d.a2;
    float2 A3 = d.a3.xy;
    float seed = 0.0;
    float2 sc = floor(uv / 0.3);
    float2 sf = fract(uv / 0.3) * 0.3;
    float sh = sp_h21(sc + seed);
    float sr = sh * 0.05 + 0.05;
    float2 so = float2(sp_h21(sc + seed + 2.7), sp_h21(sc + seed + 6.1)) * (0.3 - sr * 2.0) + sr;
    float sd = length(sf - so);
    float dot1 = (1.0 - smoothstep(sr - px, sr + px, sd)) * step(sh, 0.66);
    float sTone = mix(-0.6, 1.4, step(0.15, sp_h21(sc + seed + 9.9)));
    float stone = mix(0.22, dot1 * sTone, sp_visible(A3.y, 0.12, px)) * A2.x + 1.0 - A2.x * 0.22;
    float bleed = (sp_vnoise(uv * 0.45 + seed + 19.0) - 0.5) * 0.1 + 1.0;
    float base = stone * bleed * A2.y;
    float pc = A3.x;
    float2 cell = floor(uv / pc);
    float2 f = fract(uv / pc) * pc;
    float ph = sp_h21(cell + seed + 41.0);
    float2 size = (float2(sp_h21(cell + 3.1), sp_h21(cell + 8.7)) * 0.45 + 0.3) * pc;
    float2 off = float2(sp_h21(cell + 5.3), sp_h21(cell + 2.9)) * (pc - size);
    float2 dd2 = max(off - f, f - (off + size));
    float outD = max(dd2.x, dd2.y);
    float has = step(ph, A2.z);
    float inPatch = (1.0 - smoothstep(-px, px, outD)) * has;
    float sealW = 0.1;
    float seal = (1.0 - smoothstep(sealW - px, sealW + px, abs(outD))) * has * sp_visible(A3.y, sealW * 2.0, px);
    float fresh = step(0.5, sp_h21(cell + seed + 13.0));
    float pTone = mix((1.0 - A2.w) * 0.6 + 1.0, A2.w, fresh);
    float amt = A1.w;
    float old = smoothstep(1.0 - amt - 0.06, 1.0 - amt + 0.06, sp_vnoise(uv * 0.07 + seed + 3.3));
    float crack = 0.0;
    if (old > 0.0 && inPatch < 1.0) {
        float cs = A1.x;
        float2 wob = (float2(sp_vnoise(uv * 0.7 + seed), sp_vnoise(uv * 0.7 + seed + 7.7)) - 0.5) * 0.9;
        float2 q = (uv + wob) / cs;
        float2 qi = floor(q);
        float2 qf = fract(q);
        float f1 = 8.0, f2 = 8.0;
        float2 id1 = float2(0.0), id2 = float2(0.0);
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                float2 g = float2(float(x), float(y));
                float2 c = qi + g;
                float2 o = float2(sp_h21(c + seed), sp_h21(c + seed + 17.3)) * 0.8 + 0.1;
                float2 r = g + o - qf;
                float dd = dot(r, r);
                if (dd < f1) { f2 = f1; id2 = id1; f1 = dd; id1 = c; }
                else if (dd < f2) { f2 = dd; id2 = c; }
            }
        }
        float edge = (sqrt(f2) - sqrt(f1)) * 0.5 * cs;
        float half_ = A1.y * 0.5;
        float line = 1.0 - smoothstep(half_ - px, half_ + px, edge);
        float keep = step(sp_h21(id1 + id2 + seed * 0.37), 0.62);
        crack = line * keep * old * (1.0 - inPatch) * sp_visible(A3.y, A1.y, px);
    }
    float cracked = mix(1.0, A1.z, crack);
    float patched = mix(base * cracked, base * pTone, inPatch);
    return mix(patched, patched * 0.6, seal);
}

// three's BRDF_BlinnPhong with a white specular: F_Schlick(1) = 1, G = 0.25, D = (s + 2) / 2π · NdotH^s.
static float sp_blinnPhong(float3 l, float3 v, float3 n, float shininess) {
    float3 h = normalize(l + v);
    float dotNH = saturate(dot(n, h));
    return 0.25 * (0.5 / M_PI_F) * (shininess + 2.0) * pow(dotNH, shininess);
}

fragment float4 splash_fs(SplashOut in [[stage_in]], bool front [[front_facing]],
                          constant SplashFrameU& f [[buffer(0)]],
                          constant SplashDrawU& d [[buffer(1)]],
                          constant SplashFinish* finishes [[buffer(2)]]) {
    float alpha = d.color.a * in.color.a;
    float3 base = d.color.rgb * in.color.rgb;
    float3 n = normalize(in.normal);
    if ((d.flags & 64u) && !front) n = -n;   // three's DoubleSide: the back face lit as its own

    if (d.mode == 4u) {
        // The patch (splash.js `asphaltPatch`): the procedural asphalt, the dashed centre line a
        // lane to the car's left, faded to black from DISC_SOLID of the radius out, times its opacity.
        float2 xz = in.wpos.xz;
        float2 uv = xz + float2(37.0, 11.0);
        float2 aa = fwidth(uv);
        float3 c = base * sp_asphaltTone(d, uv, max(aa.x, aa.y));
        float a = xz.x;          // the heading is 0: forward is +x, right is +z
        float b = xz.y;
        float dash = step(0.5, fract(a / 4.0));
        float line = (1.0 - smoothstep(0.11, 0.15, abs(b + 2.1))) * dash;
        c = mix(c, d.a4.rgb, line * 0.9);
        float dd = length(xz) / d.a3.z;
        float fade = 1.0 - smoothstep(0.28, 1.0, dd);
        return float4(splashEncode(c * fade * fade * d.a3.w), 1.0);
    }
    if (d.mode == 3u) {
        // The letters (splash.js `logoMaterial`): a fixed light, white faces down to a slate shade.
        float k = clamp(0.15 + 1.15 * max(dot(n, d.a3.xyz), 0.0), 0.0, 1.0);
        return float4(splashEncode(mix(d.a2.rgb, d.a1.rgb, k)), 1.0);
    }
    if (d.mode == 5u) {
        // The blob shadow (splash.js `blobShadow`): its canvas's radial gradient, black.
        float r = length(in.color.rg - 0.5) * 2.0;   // the quad's uv rides in the colour
        float g = r < 0.55 ? mix(0.75, 0.45, r / 0.55) : mix(0.45, 0.0, saturate((r - 0.55) / 0.45));
        return float4(0.0, 0.0, 0.0, g * d.color.a);
    }
    if (d.mode == 6u) {
        // A star (game/glint.js FRAG at GLINT_CORE), which writes its colour as it stands: no encode.
        float2 p = in.color.rg * 2.0 - 1.0;          // the quad's uv, as the blob's
        float2 q = float2(p.x - p.y, p.x + p.y) * 0.7071;
        float a = sp_streak(p, 1.0, 0.07) + sp_streak(p.yx, 1.0, 0.07)
            + 0.55 * (sp_streak(q, 0.45, 0.05) + sp_streak(q.yx, 0.45, 0.05));
        float r = length(p);
        a += 0.9 * (1.0 - smoothstep(0.0, 0.16, r)) + 0.25 * (1.0 - smoothstep(0.0, 0.42, r));
        return float4(d.color.rgb * min(a, 1.4), 1.0);
    }
    if (d.mode == 2u) {
        return float4(splashEncode(base + d.emissive.rgb), alpha);
    }

    // Lambert and Phong: three's physical lights. Direct: dotNL · colour · intensity; the hemisphere:
    // mix(ground, sky, 0.5 + 0.5 n.y) · intensity; both through BRDF_Lambert (albedo / π).
    float3 albedo = base;
    float3 spec = float3(0.0);
    float3 l = normalize(f.sunDir.xyz);
    float dotNL = saturate(dot(n, l));
    float3 direct = dotNL * f.sunColor.rgb;
    if (d.mode == 1u) {
        // LOOK: the gloss (util/geo.js GLOSS_*) as its diffuse darkening and its two Blinn-Phong lobes,
        // the glint and the sheen, off the flat normal: no bulge, flake, coat, flop or reflection.
        int k = clamp(int(in.finish + 0.5), 0, 7);
        SplashFinish fin = finishes[k];
        albedo *= fin.a.x;
        float3 v = normalize(f.toCamera.xyz);
        spec = direct * (fin.a.y * sp_blinnPhong(l, v, n, fin.a.z) + fin.a.w * sp_blinnPhong(l, v, n, fin.b.x));
    }
    float3 hemi = mix(f.hemiGround.rgb, f.hemiSky.rgb, 0.5 * n.y + 0.5);
    float3 lit = albedo * (1.0 / M_PI_F) * (direct + hemi) + spec + d.emissive.rgb;
    return float4(splashEncode(lit), alpha);
}
