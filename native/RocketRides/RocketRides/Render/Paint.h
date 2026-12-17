#pragma once
#include <metal_stdlib>
using namespace metal;

// util/gpupaint.js, the car paint and the building glass under WebGPU (`propMaterial({ gloss })`'s
// node twin), line for line at the same three seams: `setupDiffuseColor` (paintDiffuse below), the
// lighting model's `direct` (paintDirect, once per light) and its `finish` (paintFinish, then
// windowRoom and the window streaks). The reasoning for every term lives beside the GLSL the web
// ported it from (GLOSS_* in util/geo.js); comments here say only where the app's seams differ.
//
// Only in the pipelines built with `useGloss` (function constant 4, the draws whose material is a
// PaintNodeMaterial), and the room only with `useRoom` (5, the building glass, the web's `|room`
// program), so no other draw pays for a line of it.

// The finishes and the rest of GLOSS_UNIFORMS (util/geo.js), as the station or kit header's
// `look.gloss` carries them (tools/rrsc.mjs `lookState`); Renderer.swift `GlossBytes` packs it.
struct Gloss {
    float4 finA[8], finB[8], finC[8], finD[8];   // uFinishA..D, one row per FINISH
    float4 global;    // uGlossGlobal: flake cells per unit, façade darkness, false colour, 0
    float4 flip;      // uFlip.xy (amount, power), z uStreak.x, w uGlossCityOn
    float4 top;       // uGlossTop (linear), w uGlossCeiling
    float4 horizon;   // uGlossHorizon (linear), w the rim line on (rimPaintOn)
    float4 cityBox;   // uGlossCityBox: x0, z0, 1/extent x, 1/extent z
    float4 rim;       // x rimSunLuma (gpumaterial.js: the sun's own luma, unshadowed)
};

// The building glass's constants (util/geo.js WINDOW_* and ROOM_K), literals in the web's source too.
static constant float WINDOW_PAN = 0.25;
static constant float WINDOW_STREAK_PITCH = 6.0;
static constant float WINDOW_STREAK_BLUR = 0.07;
static constant float WINDOW_STREAK_GAIN = 0.55;
static constant float WINDOW_SHEEN = 0.12;
static constant float ROOM_W = 3.2;
static constant float ROOM_H = 2.8;
static constant float ROOM_DEPTH = 2.2;
static constant float ROOM_EYE = 70.0;
static constant float ROOM_GLASS = 0.1;
static constant float ROOM_REFLECT = 0.55;
static constant float ROOM_SILHOUETTE = 0.05;
static constant float ROOM_LIGHT = 1.2;

static constant float3 PAINT_LUMA = float3(0.2126, 0.7152, 0.0722);

// `sstep`: smoothstep with the polynomial spelled out, so reversed edges are defined (the web's
// reason was WGSL; Metal's smoothstep is undefined there too).
static inline float sstep(float a, float b, float x) {
    float t = clamp((x - a) / (b - a), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
}
static inline float2 vstep(float2 a, float2 b, float2 x) {
    float2 t = clamp((x - a) / (b - a), 0.0, 1.0);
    return t * t * (t * -2.0 + 3.0);
}

// Dave Hoskins' hash33 (GLOSS_PAINT_DECLS).
static inline float3 hash3(float3 p) {
    float3 a = fract(p * float3(0.1031, 0.1030, 0.0973));
    a += dot(a, a.yxz + 33.33);
    return fract((a.xxy + a.yxx) * a.zyx);
}

/// What `setupDiffuseColor` leaves for the light loop and `finish` (the web's `_paintNodes`).
struct PaintTerms {
    float4 finA, finB, finC, finD;
    float isPaint, isWindow, isChrome;
    float3 specN, reflN, tint, flakeN;
    float flakeVis, flakeDisc;
};

/// PaintNodeMaterial.setupDiffuseColor, after the prop's own (the instance tint is already in
/// `albedo`, kept off metal in vs_main). `nV` is the fragment's view-space normal (normalView),
/// `bulge` the varying GLOSS_VERTEX carries, `obj` positionGeometry. Returns the new diffuse colour.
static inline float3 paintDiffuse(constant Gloss& G, float finish, float3 albedo, float3 nV, float3 bulge, float3 obj,
                                  thread PaintTerms& p) {
    int k = int(clamp(finish + 0.5, 0.0, 7.4));
    p.finA = G.finA[k]; p.finB = G.finB[k]; p.finC = G.finC[k]; p.finD = G.finD[k];
    p.isPaint = k == 1 ? 1.0 : 0.0;
    p.isWindow = k == 6 ? 1.0 : 0.0;
    p.isChrome = k == 7 ? 1.0 : 0.0;
    float3 diffuse = albedo * p.finC.y;
    // GLOSS_BEND, then GLOSS_NORMAL.
    float3 gb = bulge - nV * dot(bulge, nV);
    p.specN = normalize(nV + gb * p.finA.z);
    p.reflN = normalize(nV + gb * p.finC.x);
    float away = 1.0 - clamp(p.reflN.z, 0.0, 1.0);
    float3 flopped = diffuse * (1.0 - p.finD.z * away * away);
    diffuse = mix(flopped, flopped * flopped * 0.85, p.isPaint * G.flip.x * pow(away, G.flip.y));
    float peak = max(max(diffuse.r, diffuse.g), max(diffuse.b, 1e-3));
    p.tint = mix(float3(1.0), diffuse / peak, p.finD.y);

    float3 cell = obj * G.global.x + 0.37;
    float3 id = floor(cell);
    float3 rnd = hash3(id);
    float foot = max(length(dfdx(cell)), length(dfdy(cell)));
    float rad = rnd.z * 0.2 + 0.22;
    p.flakeVis = 1.0 - sstep(0.4, 0.85, foot);
    p.flakeDisc = 1.0 - sstep(rad - foot - 1e-4, rad + foot, length(fract(cell) - (rnd * 0.5 + 0.25)));
    float3 t = normalize(cross(nV, abs(nV.y) < 0.9 ? float3(0, 1, 0) : float3(1, 0, 0)));
    float2 lean = (hash3(id + 17.17).xy * 2.0 - 1.0) * p.finC.z;
    p.flakeN = normalize(p.reflN + t * lean.x + cross(nV, t) * lean.y);
    return diffuse;
}

// BRDF_BlinnPhong at a specular colour of 1 (Schlick 1, the implicit G a quarter), floored so a
// sharpness of 0 is not 0^0.
static inline float paintLobe(float3 n, float3 h, float sharp) {
    return (sharp * 0.5 + 1.0) * (0.25 / M_PI_F) * pow(clamp(dot(n, h), 1e-6, 1.0), sharp);
}

/// PaintLighting.direct for one light: the swapped Phong specular line. `L` toward the light and
/// `V` (positionViewDirection) in view space; `lightColor` with the shadow folded in.
static inline float3 paintDirect(thread const PaintTerms& p, float3 L, float3 V, float3 lightColor) {
    float3 h = normalize(L + V);
    float3 glint = clamp(dot(p.specN, L), 0.0, 1.0) * lightColor * p.finA.x * paintLobe(p.specN, h, p.finA.y);
    float3 sheenIrr = clamp(dot(p.reflN, L), 0.0, 1.0) * lightColor * p.tint;
    float flake = mix(paintLobe(p.reflN, h, p.finD.w) * 0.17, paintLobe(p.flakeN, h, p.finC.w) * p.flakeDisc, p.flakeVis);
    return glint + sheenIrr * (p.finA.w * paintLobe(p.reflN, h, p.finB.x) + p.finB.y * flake);
}

/// PaintLighting.finish, up to the room: the streaks, the march through the city's roofs and the
/// mirror. `outgoing` is the lit colour (diffuse, fill, specular), `world` positionWorld,
/// `camBack` the camera's +Z in the world (the view matrix's transpose applied to (0, 0, 1)).
static inline float3 paintFinish(constant Gloss& G, thread const PaintTerms& p, float3 outgoing, float3 world, float3 obj,
                                 float3 nV, float3 viewMatT0, float3 viewMatT1, float3 viewMatT2, float3 camBack,
                                 float3 centre, float3 invHalf, float amount, float mirrorK, float carSized,
                                 texture2d<float> city, sampler citySampler) {
    // transformDirection(v, viewMatrix): v times the matrix, i.e. the view's rotation undone.
    float3 reflW = normalize(viewMatT0 * p.reflN.x + viewMatT1 * p.reflN.y + viewMatT2 * p.reflN.z);
    float3 r0 = reflect(-camBack, reflW);
    float3 R = normalize(float3(r0.x, max(abs(r0.y), 0.12), r0.z));
    float3 env = mix(G.horizon.rgb, G.top.rgb, pow(R.y, 0.6));
    float graze = 1.0 - clamp(p.reflN.z, 0.0, 1.0);
    float mirror = (p.finB.z + p.finB.w * graze * graze * graze + p.finD.x * (pow(min(graze, 0.88), 5.0) * 0.96 + 0.04))
                 * mix(mirrorK, amount, p.isPaint);

    // STREAKS, on paint only and only on a body up to a truck's size.
    float on = G.flip.z * carSized * p.isPaint;
    float3 sP = (obj - centre) * invHalf;
    float3 sN = abs(normalize(cross(dfdx(obj), dfdy(obj))));
    bool top = sN.y > 0.7;
    float side = top ? 0.0 : 1.0;
    float2 sUV = top ? sP.xz : (sN.z > sN.x ? sP.xy : sP.zy);
    float s = sUV.x + sUV.y * 0.7 + side * 0.6 * nV.x;
    float sW = fwidth(s) + 1e-4;
    float band = sstep(sW + 0.16, -sW + 0.16, abs(s + 0.35)) + sstep(sW + 0.05, -sW + 0.05, abs(s - 0.2)) * 0.8;
    float sH = sUV.y + 0.45;
    float sHW = fwidth(sH) + 1e-4;
    float sky = side * sstep(-sHW, sHW, sH);
    float line = side * sstep(sHW + 0.06, 0.0, abs(sH - 0.03));
    float3 sCol = G.top.rgb + dot(G.top.rgb, PAINT_LUMA) * 0.8;
    outgoing *= 1.0 - on * 0.18 * side * (1.0 - sky);
    outgoing = mix(outgoing, sCol, clamp(on * (band * 0.45 + sky * 0.06 + line * 0.4), 0.0, 1.0));

    // The march up the reflected ray through the city's roof heights (GLOSS_HIT_SOFT).
    if (G.flip.w > 0.5 && mirror > 0.0) {
        float ceiling = G.top.w;
        float t = 0.6, occ = 0.0, hitY = 0.0;
        for (int i = 0; i < 14; i++) {
            float3 q = world + R * t;
            if (q.y > ceiling) break;
            float2 uv = float2((q.z - G.cityBox.y) * G.cityBox.w, (q.x - G.cityBox.x) * G.cityBox.z);
            float o = clamp((city.sample(citySampler, uv, level(0)).r * ceiling - q.y) / (t * 0.12 + 0.4), 0.0, 1.0);
            if (o > occ) { occ = o; hitY = q.y; }
            if (occ >= 1.0) break;
            t *= 1.3;
        }
        env = mix(env, G.horizon.rgb * G.global.y * (hitY / ceiling * 0.6 + 0.7), occ);
    }
    env = mix(env, float3(dot(env, PAINT_LUMA)), p.isChrome * 0.8);
    return mix(outgoing, env, clamp(mirror, 0.0, 1.0));
}

// WINDOW_ROOM (`windowRoomNode`): a box behind each pane, ROOM_W wide along the façade and a
// storey tall, looked into from a fake eye ROOM_EYE back along the view axis.
static inline float roomBox(float2 q, float2 lo, float2 hi, float px) {
    float2 e = vstep(lo - px, lo + px, q) * (float2(1.0) - vstep(hi - px, hi + px, q));
    return e.x * e.y;
}
static inline float roomDisc(float2 q, float2 c, float r, float px) {
    return 1.0 - sstep(r - px, r + px, length(q - c));
}

static inline float3 windowRoom(float3 lit, float sky, float3 world, float4 pane, float3 camBack, float3 camPos) {
    float3 fwd = -camBack;
    float3 n0 = normalize(cross(dfdx(world), dfdy(world)));
    float3 N = dot(n0, fwd) > 0.0 ? -n0 : n0;
    float3 T = normalize(float3(-N.z, 0.0, N.x) + 1e-5);
    float3 rel = world - camPos;
    float3 lat = rel - fwd * dot(rel, fwd);
    float3 V = normalize(fwd * ROOM_EYE + lat);
    float px = length(fwidth(pane.xy)) * 0.7 + 1e-4;
    float along = dot(world, T);
    float seed = floor(dot(world, N) * 2.0 + 0.5) * 7.3 + floor(world.y - pane.y + 0.5) * 3.1 + dot(N.xz, float2(1.3, 2.9));
    float3 d = float3(dot(V, T), V.y, dot(V, N));

    float ny = max(1.0, floor(pane.w / ROOM_H + 0.5));
    float2 cellSz = float2(ROOM_W, pane.w / ny);
    float2 cell = float2(floor(along / cellSz.x), min(floor(pane.y / cellSz.y), ny - 1.0));
    float2 q = float2(along, pane.y) - cell * cellSz;
    float3 h = hash3(float3(cell, seed));
    float2 roomSz = float2(cellSz.x, max(cellSz.y, ROOM_H));
    float2 lo = float2(0.0, (roomSz.y - cellSz.y) * -0.6);
    float2 hi = lo + roomSz;
    float depth = (h.x * 0.5 + 0.75) * ROOM_DEPTH;
    float2 dxy = mix(float2(-1.0), float2(1.0), step(0.0, d.xy)) * max(abs(d.xy), float2(1e-4));
    float dz = min(d.z, -1e-4);
    float2 tWall = (mix(lo, hi, step(0.0, dxy)) - q) / dxy;
    float tBack = depth / -dz;
    float t = min(min(tWall.x, tWall.y), tBack);
    float shade = (tBack <= t ? 1.0 : (tWall.x <= tWall.y ? 0.62 : (dxy.y < 0.0 ? 0.45 : 0.8)))
                * (1.0 - clamp(-(t * dz) / depth, 0.0, 1.0) * 0.45);
    float3 h2 = hash3(float3(cell, seed + 5.0));
    float2 b = q + dxy * t - lo;
    float bx = h2.x * (roomSz.x - 1.0);
    float back = h2.z < 0.5 ? roomBox(b, float2(bx, 0.0), float2(bx + 0.9, 2.05), px)
                            : roomBox(b, float2(bx, 1.15), float2(bx + 1.0, 1.8), px);
    shade *= 1.0 - back * 0.65 * step(tBack, t);
    float tc = depth * (h.y * 0.3 + 0.35) / -dz;
    float2 c = q + dxy * tc - lo;
    float a = (h.y * 0.45 + 0.1) * roomSz.x;
    float desk = max(roomBox(c, float2(a, 0.0), float2(a + 1.3, 0.8), px),
                     max(roomBox(c, float2(a + 0.72, 0.0), float2(a + 1.18, 1.25), px), roomDisc(c, float2(a + 0.95, 1.47), 0.19, px)));
    float shelf = roomBox(c, float2(a, 0.0), float2(a + 0.9, 1.95), px)
                * (1.0 - roomBox(float2(c.x, fract(c.y / 0.48)), float2(a + 0.08, 0.15), float2(a + 0.82, 0.85), px) * 0.35);
    float plant = max(roomDisc(c, float2(a + 0.3, 1.05), 0.4, px), roomBox(c, float2(a + 0.12, 0.0), float2(a + 0.48, 0.6), px));
    float m = (h.z < 0.35 ? desk : (h.z < 0.6 ? shelf : (h.z < 0.9 ? plant : 0.0)))
            * step(tc, t) * (1.0 - sstep(0.3, 0.6, px));
    float3 room = mix(shade, ROOM_SILHOUETTE, m) * ROOM_LIGHT * mix(float3(0.8, 0.82, 0.9), float3(1.15, 0.98, 0.78), step(0.6, h.x));
    return pane.z > 0.0 ? mix(room * sky, lit, ROOM_GLASS) : lit;
}

/// WINDOW_STREAKS, added on the building glass: `sunlit` and `fill` are the two halves of the
/// diffuse light (PropLightingModel's `sunlit` and its tinted fill), `diffuse` the diffuse colour.
static inline float3 windowStreaks(thread const PaintTerms& p, float3 world, float3 obj, float3 camPos,
                                   float3 sunlit, float3 fill, float3 diffuse, float mirrorK, bool room) {
    float3 wN = normalize(cross(dfdx(obj), dfdy(obj)));
    float2 wT = normalize(float2(-wN.z, wN.x) + 1e-5);
    float wD = (dot(world.xz - camPos.xz * WINDOW_PAN, wT) + world.y) / WINDOW_STREAK_PITCH;
    float wF = fract(wD);
    float wB = fwidth(wD) + 1e-4 + WINDOW_STREAK_BLUR;
    float wBand = sstep(wB + 0.12, -wB + 0.12, abs(wF - 0.4))
                + sstep(wB * 0.5 + 0.03, max(wB * -0.5 + 0.03, 0.0), abs(wF - 0.6)) * 0.8;
    float3 wIrr = (sunlit + fill) / max(diffuse, float3(1e-3));
    return p.isWindow * mirrorK * (room ? ROOM_REFLECT : 1.0)
         * (float3(0.55, 0.72, 0.95) * dot(wIrr, PAINT_LUMA) * WINDOW_SHEEN
            + float3(0.9, 0.95, 1.0) * wIrr * clamp(wBand, 0.0, 1.0) * WINDOW_STREAK_GAIN);
}
