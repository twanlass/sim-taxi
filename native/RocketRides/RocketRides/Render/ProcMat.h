// Included by Shaders.metal, so `procMask` (a function constant there) folds into every branch.
#pragma once
#include "ProcU.h"

// The uber shader (city/procmat.js), lite tier, ported line for line: every pattern is a
// multiplier on the vertex colour, picked per face by `aMat` (top id, side id, seed, scale) and
// projected on the face's dominant axis. Names, constants and comments follow the JS so the two
// diff side by side. Fract-only hashes as there: world coordinates run to +-100.

static float h21(float2 p) {
    float2 q = fract(p * float2(123.34, 456.21));
    q += dot(q, q + 45.32);
    return fract(q.x * q.y);
}

static float h31(float3 p) {
    float3 q = fract(p * float3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    return fract((q.x + q.y) * q.z);
}

static float vnoise3(float3 p) {
    float3 i = floor(p);
    float3 f = fract(p);
    float3 u = f * f * (f * -2.0 + 3.0);
    #define AT(x, y, z) h31(i + float3(x, y, z))
    return mix(
        mix(mix(AT(0, 0, 0), AT(1, 0, 0), u.x), mix(AT(0, 1, 0), AT(1, 1, 0), u.x), u.y),
        mix(mix(AT(0, 0, 1), AT(1, 0, 1), u.x), mix(AT(0, 1, 1), AT(1, 1, 1), u.x), u.y),
        u.z);
    #undef AT
}

static float vnoise(NoiseTex nz, float2 p) {
    if (isLite) return latticeNoise(nz, p).g;
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (f * -2.0 + 3.0);
    return mix(mix(h21(i), h21(i + float2(1, 0)), u.x),
               mix(h21(i + float2(0, 1)), h21(i + float2(1, 1)), u.x), u.y);
}

// A feature `width` units wide, seen at `px` units per pixel: 1 while it is wider than `fadePx`.
static float visible(constant ProcU& U, float width, float px) {
    return smoothstep(U.mapping.y * 0.5, U.mapping.y, width / max(px, 1e-5));
}
// 1 at the joint's centre line, 0 past half its width.
static float joint(float d, float half_, float aa) { return 1.0 - smoothstep(half_ - aa, half_ + aa, d); }

static float brick(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float bh = U.brick.x, bl = U.brick.y, mortar = U.brick.z;
    float row = floor(uv.y / bh);
    float x = uv.x / bl + fract(row * 0.5);
    float2 id = float2(floor(x), row) + seed;
    float fx = fract(x) * bl;
    float fy = fract(uv.y / bh) * bh;
    float ex = min(fx, bl - fx), ey = min(fy, bh - fy);
    float half_ = mortar * 0.5;
    float inMortar = max(joint(ex, half_, aa.x), joint(ey, half_, aa.y));
    float share = 1.0 - (1.0 - mortar / bl) * (1.0 - mortar / bh);
    float m = mix(share, inMortar, visible(U, mortar, max(aa.x, aa.y)));
    float jitter = (h21(id) - 0.5) * 2.0 * U.brick2.x + 1.0;
    float accent = mix(1.0, U.brick2.z, step(h21(id + 7.3), U.brick2.y));
    float avgTone = mix(1.0, U.brick2.z, U.brick2.y);
    float tone = mix(avgTone, jitter * accent, visible(U, bh, aa.y));
    return mix(tone, U.brick.w, m);
}

static float concrete(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float board = U.concrete.x, panel = U.concrete.w;
    float row = floor(uv.y / board), col = floor(uv.x / panel);
    float fy = fract(uv.y / board) * board, fx = fract(uv.x / panel) * panel;
    float ey = min(fy, board - fy), ex = min(fx, panel - fx);
    float seamW = U.concrete2.z;
    float seamV = visible(U, seamW, max(aa.x, aa.y));
    float lines = max(joint(ey, seamW * 0.5, aa.y), joint(ex, seamW * 0.5, aa.x));
    float lineShare = seamW / board + seamW / panel;
    float seam = mix(1.0, U.concrete.y, mix(lineShare, lines, seamV));
    float tone = (h21(float2(row, col) + seed) - 0.5) * 2.0 * U.concrete.z * visible(U, board, aa.y) + 1.0;
    float tieR = 0.09;
    float tx = min(abs(fx - panel * 0.25), abs(fx - panel * 0.75));
    float ty = abs(fy - board * 0.5);
    float hole = 1.0 - smoothstep(tieR - aa.x, tieR + aa.x, max(tx, ty));
    float holeShare = tieR * tieR * 8.0 / (panel * board);
    float ties = mix(1.0, 1.0 - U.concrete2.x * 0.5, mix(holeShare, hole, visible(U, tieR * 2.0, aa.x)));
    float mottle = (vnoise(nz, uv * 0.6 + seed) - 0.5) * 2.0 * U.concrete2.y + 1.0;
    return seam * tone * ties * mottle;
}

static float cast_(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float size = U.cast.x, jw = U.cast.y;
    float2 cell = floor(uv / size);
    float2 f = fract(uv / size) * size;
    float ex = min(f.x, size - f.x), ey = min(f.y, size - f.y);
    float lines = max(joint(ex, jw * 0.5, aa.x), joint(ey, jw * 0.5, aa.y));
    float share = jw / size * 2.0;
    float joints = mix(1.0, U.cast.z, mix(share, lines, visible(U, jw, max(aa.x, aa.y))));
    float tone = (h21(cell + seed) - 0.5) * 2.0 * U.cast.w + 1.0;
    float cloud = vnoise(nz, uv * 0.45 + seed);   // lite: one octave
    float mottle = (cloud - 0.5) * 2.0 * U.cast2.x + 1.0;
    float half_ = size * 0.5;
    float ly = fract(uv.y / half_) * half_;
    float lift = 1.0 - U.cast2.y * joint(min(ly, half_ - ly), 0.04, aa.y) * visible(U, 0.08, aa.y);
    float2 pitCell = floor(uv * 2.5);
    float2 pitAt = float2(h21(pitCell + (seed + 9.0)), h21(pitCell + (seed + 13.0))) * 0.6 + 0.2;
    float pd = length(fract(uv * 2.5) - pitAt) / 2.5;
    float has = step(0.8, h21(pitCell + (seed + 21.0)));
    float pit = 1.0 - U.cast2.z * has * visible(U, 0.06, aa.x) * (1.0 - smoothstep(0.03, 0.03 + aa.x, pd));
    return joints * tone * mottle * lift * pit;
}

struct Bond { float2 id; float ex; float ey; };
static Bond bond(float2 uv, float h, float l, float offset) {
    float row = floor(uv.y / h);
    float x = uv.x / l + fract(row * offset);
    float fx = fract(x) * l;
    float fy = fract(uv.y / h) * h;
    return { float2(floor(x), row), min(fx, l - fx), min(fy, h - fy) };
}

static float ashlar(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float h = U.stone.x, l = U.stone.y, j = U.stone.z;
    Bond b = bond(uv, h, l, 0.5);
    float2 id = b.id + seed;
    float inJ = max(joint(b.ex, j * 0.5, aa.x), joint(b.ey, j * 0.5, aa.y));
    float share = j / l + j / h;
    float m = mix(share, inJ, visible(U, j, max(aa.x, aa.y)));
    float tone = (h21(id) - 0.5) * 2.0 * U.stone2.x * visible(U, h, aa.y) + 1.0;
    float tool = (vnoise(nz, uv * 2.3 + seed) - 0.5) * 0.06 + 1.0;
    return mix(tone * tool, U.stone.w, m);
}

static float stucco(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float cloud = vnoise(nz, uv * 0.55 + seed);   // lite: one octave
    float mottle = (cloud - 0.5) * 2.0 * U.stone2.y + 1.0;
    float sx = uv.x * U.stone2.w;
    float run = vnoise(nz, float2(sx, uv.y * 0.18) + (seed + 3.0));
    float thin = smoothstep(0.55, 0.85, vnoise(nz, float2(sx * 2.0, seed)));
    float fromLedge = 1.0 - fract(uv.y / 2.6);
    float streak = 1.0 - U.stone2.z * smoothstep(0.45, 0.8, run) * thin * (fromLedge * 0.7 + 0.3)
        * visible(U, 1.0 / (U.stone2.w * 2.0), aa.x);
    return mottle * streak;
}

static float cladding(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float w = U.panel.x, h = U.panel.y;
    Bond b = bond(uv, h, w, 0.0);
    float2 id = b.id + seed;
    float seamW = 0.07;
    float lines = max(joint(b.ex, seamW * 0.5, aa.x), joint(b.ey, seamW * 0.5, aa.y));
    float share = seamW / w + seamW / h;
    float seam = mix(1.0, U.panel.z, mix(share, lines, visible(U, seamW, max(aa.x, aa.y))));
    float tone = (h21(id) - 0.5) * 2.0 * U.panel.w + 1.0;
    float sheen = (fract(uv.y / h) - 0.5) * 0.08 + 1.0;
    return seam * tone * sheen;
}

static float roof(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float w = U.roof.x;
    float sx = uv.x / w;
    float fx = fract(sx) * w;
    float ex = min(fx, w - fx);
    float lane = floor(sx);
    float len = h21(float2(lane, seed)) * 3.0 + 4.0;
    float sy = uv.y / len + h21(float2(lane + 5.0, seed));
    float fy = fract(sy) * len;
    float ey = min(fy, len - fy);
    float seamW = 0.08;
    float lines = max(joint(ex, seamW * 0.5, aa.x), joint(ey, seamW * 0.5, aa.y));
    float share = seamW / w;
    float seam = mix(1.0, U.roof.y, mix(share, lines, visible(U, seamW, max(aa.x, aa.y))));
    float tone = (h21(float2(lane, floor(sy)) + seed) - 0.5) * 2.0 * U.roof.z + 1.0;
    float grit = (vnoise(nz, uv * 6.0 + seed) - 0.5) * U.roof.w * visible(U, 0.17, max(aa.x, aa.y)) + 1.0;
    return seam * tone * grit;
}

// Joints across the walk only: the seed says which way it runs (city/walkslabs.js; 100 + phase across
// x, 200 + phase across z, 0 the square grid), snapped to the 1/64 it was stamped on.
static float paving(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float rawSeed) {
    float seed = floor(rawSeed * 64.0 + 0.5) / 64.0;
    float size = U.paving.x, jointW = U.paving.y;
    float oneWay = step(99.5, seed), acrossZ = step(199.5, seed);
    float run = mix(uv.x, uv.y, acrossZ) - (seed - (acrossZ + 1.0) * 100.0);
    float2 at = mix(uv, float2(run, size * 0.5), oneWay);
    float2 cell = floor(at / size);
    float2 f = fract(at / size) * size;
    float2 e = min(f, float2(size) - f);
    float half_ = jointW * 0.5;
    float aaRun = mix(aa.x, mix(aa.x, aa.y, acrossZ), oneWay);
    float inJoint = max(joint(e.x, half_, aaRun), joint(e.y, half_, aa.y) * (1.0 - oneWay));
    float clear = 1.0 - jointW / size;
    float share = 1.0 - mix(clear * clear, clear, oneWay);
    float m = mix(share, inJoint, visible(U, jointW, max(aa.x, aa.y)));
    float tone = (h21(cell + seed) - 0.5) * 2.0 * U.paving.w * visible(U, size, max(aa.x, aa.y)) + 1.0;
    return mix(tone, U.paving.z, m);
}

static float lawn(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float w = U.lawn.x;
    float t = fract(uv.x / (w * 2.0));
    float a = aa.x / (w * 2.0);
    float sq = (smoothstep(0.5 - a, 0.5 + a, t) - smoothstep(1.0 - a, 1.0 + a, t)
        + (1.0 - smoothstep(-a, a, t))) * 2.0 - 1.0;
    float stripes = sq * U.lawn.y * visible(U, w, aa.x) + 1.0;
    float patch_ = (vnoise(nz, uv * U.lawn.w + seed) - 0.5) * 2.0 * U.lawn.z + 1.0;
    float c = vnoise(nz, uv * 1.3 + (seed + 11.0));
    float clump = 1.0 - U.lawn2.x * smoothstep(0.62, 0.8, c) * visible(U, 0.6, max(aa.x, aa.y));
    return stripes * patch_ * clump;
}

static float asphalt(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float px = max(aa.x, aa.y);
    // isLite: a part whose `visible` is 0 here multiplies out to nothing, so skip working it out.
    float stoneV = visible(U, 0.12, px), crackV = visible(U, U.asphalt.y, px);
    float stones = 0.0;
    if (!isLite || stoneV > 0.0) {
    float2 sc = floor(uv / 0.3);
    float2 sf = fract(uv / 0.3) * 0.3;
    float sh = h21(sc + seed);
    float sr = sh * 0.05 + 0.05;
    float2 so = float2(h21(sc + (seed + 2.7)), h21(sc + (seed + 6.1))) * (0.3 - sr * 2.0) + sr;
    float sd = length(sf - so);
    float dot1 = (1.0 - smoothstep(sr - px, sr + px, sd)) * step(sh, 0.66);
    float sTone = mix(-0.6, 1.4, step(0.15, h21(sc + (seed + 9.9))));
    stones = dot1 * sTone;
    }
    float stone = mix(0.22, stones, stoneV) * U.asphalt2.x + 1.0 - U.asphalt2.x * 0.22;
    float bleed = (vnoise(nz, uv * 0.45 + (seed + 19.0)) - 0.5) * 0.1 + 1.0;
    float base = stone * bleed * U.asphalt2.y;

    float pc = U.asphalt3.x;
    float2 cell = floor(uv / pc);
    float2 f = fract(uv / pc) * pc;
    float ph = h21(cell + (seed + 41.0));
    float2 size = (float2(h21(cell + 3.1), h21(cell + 8.7)) * 0.45 + 0.3) * pc;
    float2 off = float2(h21(cell + 5.3), h21(cell + 2.9)) * (pc - size);
    float2 d = max(off - f, f - (off + size));
    float out_ = max(d.x, d.y);
    float has = step(ph, U.asphalt2.z);
    float inPatch = (1.0 - smoothstep(-px, px, out_)) * has;
    float sealW = 0.1;
    float seal = (1.0 - smoothstep(sealW - px, sealW + px, abs(out_))) * has * visible(U, sealW * 2.0, px);
    float fresh = step(0.5, h21(cell + (seed + 13.0)));
    float pTone = mix((1.0 - U.asphalt2.w) * 0.6 + 1.0, U.asphalt2.w, fresh);

    float amt = U.asphalt.w;
    float old = smoothstep(1.0 - amt - 0.06, 1.0 - amt + 0.06, vnoise(nz, uv * 0.07 + (seed + 3.3)));
    float crack = 0.0;
    if (old > 0.0 && inPatch < 1.0 && (!isLite || crackV > 0.0)) {
        float cs = U.asphalt.x;
        float2 wob = (float2(vnoise(nz, uv * 0.7 + seed), vnoise(nz, uv * 0.7 + (seed + 7.7))) - 0.5) * 0.9;
        float2 q = (uv + wob) / cs;
        float2 qi = floor(q), qf = fract(q);
        float f1 = 8.0, f2 = 8.0;
        float2 id1 = 0.0, id2 = 0.0;
        for (int y = -1; y <= 1; y++) {
            for (int x = -1; x <= 1; x++) {
                float2 g = float2(x, y);
                float2 c = qi + g;
                float2 o = float2(h21(c + seed), h21(c + (seed + 17.3))) * 0.8 + 0.1;
                float2 r = g + o - qf;
                float dd = dot(r, r);
                float nearer = step(dd, f1);
                float second = (1.0 - nearer) * step(dd, f2);
                f2 = mix(mix(f2, dd, second), f1, nearer);
                id2 = mix(mix(id2, c, second), id1, nearer);
                f1 = mix(f1, dd, nearer);
                id1 = mix(id1, c, nearer);
            }
        }
        float edge = (sqrt(f2) - sqrt(f1)) * 0.5 * cs;
        float half_ = U.asphalt.y * 0.5;
        float line = 1.0 - smoothstep(half_ - px, half_ + px, edge);
        float keep = step(h21(id1 + id2 + seed * 0.37), 0.62);
        crack = line * keep * old * (1.0 - inPatch) * crackV;
    }
    float cracked = mix(1.0, U.asphalt.z, crack);
    float patched = mix(base * cracked, base * pTone, inPatch);
    return mix(patched, patched * 0.6, seal);
}

static float tile(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float h = U.tile.x, w = U.tile.y;
    float row = floor(uv.y / h);
    float fy = fract(uv.y / h);
    float x = uv.x / w + fract(row * 0.5);
    float2 id = float2(floor(x), row) + seed;
    float rowV = visible(U, h, aa.y);
    float lap = smoothstep(0.55, 0.97, fy) * U.tile.z;
    float lapAvg = U.tile.z * 0.2;
    float course = 1.06 - mix(lapAvg, lap, rowV);
    float barrel = cos((fract(x) - 0.5) * 6.2832) * 0.08 * visible(U, w * 0.5, aa.x) + 1.0;
    float tone = (h21(id) - 0.5) * 2.0 * U.tile.w * visible(U, w, max(aa.x, aa.y)) + 1.0;
    return course * barrel * tone;
}

static float seam(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float g = U.seam.x;
    float sx = uv.x / g;
    float fx = fract(sx) * g;
    float lit = 1.0 - smoothstep(0.09 - aa.x, 0.09 + aa.x, fx);
    float shadow = max(1.0 - smoothstep(0.18 - aa.x, 0.18 + aa.x, fx) - lit, 0.0);
    float v = visible(U, 0.18, aa.x);
    float avg = 0.09 * ((U.seam.y - 1.0) + (U.seam.z - 1.0)) / g + 1.0;
    float ribs = mix(avg, mix(mix(1.0, U.seam.y, lit), U.seam.z, shadow), v);
    float pan = (h21(float2(floor(sx), 0.0) + seed) - 0.5) * 0.06 + 1.0;
    float sheen = (fract(sx) - 0.5) * 0.07 + 1.0;
    return ribs * pan * sheen;
}

static float shingle(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float h = U.asphalt3.y, w = U.asphalt3.z;
    Bond b = bond(uv, h, w, 0.5);
    float fy = fract(uv.y / h);
    float slot = joint(b.ex, 0.03, aa.x) * smoothstep(0.35, 0.5, fy);
    float foot = smoothstep(0.78, 0.98, fy);
    float vis = visible(U, 0.06, max(aa.x, aa.y));
    float lines = max(slot, foot) * vis;
    float lineAvg = (0.06 / w * 0.5 + 0.1) * (1.0 - vis);
    float tone = (h21(b.id + seed) - 0.5) * 2.0 * U.asphalt3.w * visible(U, h, aa.y) + 1.0;
    return tone * (1.0 - (lines + lineAvg) * 0.32);
}

static float foliage(constant ProcU& U, NoiseTex nz, float3 P, float3 n, float px, float seed) {
    float size = U.leaf.x;
    float3 q = P / size + seed;
    float c = vnoise3(q);
    float dome = smoothstep(0.38, 0.62, c);
    float clump = mix(1.0 - U.leaf.y, U.leaf.z + 1.0, dome);
    float clumpAvg = (1.0 - U.leaf.y + (U.leaf.z + 1.0)) * 0.5;
    float clumps = mix(clumpAvg, clump, visible(U, size * 0.5, px));
    float leaves = 1.0;   // lite: no fine leaf octave
    float under = mix(1.0 - U.leaf2.x, 1.0, smoothstep(-0.7, 0.35, n.y));
    return clumps * leaves * under;
}

static float3 flowers(constant ProcU& U, NoiseTex nz, float3 P, float3 n, float px, float3 baseAlbedo) {
    float cell = U.flower.x, fill = U.flower.y;
    float2 q = P.xz / cell;
    float2 i = floor(q), f = fract(q);
    float best = 9.0, pick = 0.0;
    for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
            float2 o = float2(dx, dy);
            float2 id = i + o;
            float2 at = o + float2(h21(id + float2(11.7, 3.1)), h21(id + float2(5.3, 17.9))) - f;
            float size = mix(0.75, 1.15, h21(id + 29.3));
            float d = length(at) / (fill * size);
            float live = step(h21(id + 0.37), U.flower.z);
            float dd = mix(9.0, d, live);
            pick = mix(pick, h21(id + 41.1), step(dd, best));
            best = min(best, dd);
        }
    }
    int k = min(int(floor(pick * float(U.bloomCount))), U.bloomCount - 1);
    float3 colour = U.blooms[k].xyz;
    float aa = px / (cell * fill);
    float inside = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, best);
    float bm = min(best, 1.0);
    float tone = mix(U.flower2.x * 0.5 + 1.0, 1.0 - U.flower2.x, bm * bm);
    float skirt = smoothstep(U.flower.w, U.flower.w + 0.25, n.y);
    float3 base = max(baseAlbedo, float3(1e-3));
    float3 green = float3(foliage(U, nz, P, n, px, 0.0));
    float3 crisp = mix(green, colour * tone / base, inside * skirt);
    float3 avg = mix(green, U.bloomMean.xyz / base, U.flower2.y * skirt);
    return mix(avg, crisp, visible(U, cell * fill * 1.5, px));
}

static float detail(constant ProcU& U, NoiseTex nz, float2 uv, float2 aa, float seed) {
    float2 s = uv * U.detail.y + (seed + 31.0);
    return 1.0 - U.detail.x * smoothstep(0.5, 0.78, vnoise(nz, s));   // lite: one octave, no grain
}

#define HAS(m) ((procMask >> (m)) & 1u)

static float pattern(constant ProcU& U, NoiseTex nz, float id, float2 uv, float2 aa, float seed, uint procMask) {
    // The id chain holds only this mesh's ids: procMask is a function constant, so the rest is
    // compiled out, as `patternFor(ids)` does.
    if (HAS(1) && id == 1.0) return brick(U, nz, uv, aa, seed);
    if (HAS(2) && id == 2.0) return concrete(U, nz, uv, aa, seed);
    if (HAS(13) && id == 13.0) return cast_(U, nz, uv, aa, seed);
    if (HAS(5) && id == 5.0) return ashlar(U, nz, uv, aa, seed);
    if (HAS(6) && id == 6.0) return stucco(U, nz, uv, aa, seed);
    if (HAS(7) && id == 7.0) return cladding(U, nz, uv, aa, seed);
    if (HAS(8) && id == 8.0) return roof(U, nz, uv, aa, seed);
    if (HAS(3) && id == 3.0) return paving(U, nz, uv, aa, seed);
    if (HAS(4) && id == 4.0) return lawn(U, nz, uv, aa, seed);
    if (HAS(9) && id == 9.0) return asphalt(U, nz, uv, aa, seed);
    if (HAS(10) && id == 10.0) return tile(U, nz, uv, aa, seed);
    if (HAS(11) && id == 11.0) return seam(U, nz, uv, aa, seed);
    if (HAS(12) && id == 12.0) return shingle(U, nz, uv, aa, seed);
    return 1.0;
}

static inline float3 procFactor(constant ProcU& U, NoiseTex nz, float4 mat, float3 p, float3 n, float3 baseAlbedo, uint procMask) {
    float isTop = step(0.5, n.y);
    float id = floor(mix(mat.y, mat.x, isTop) + 0.5);
    float seed = mat.z;
    float scale = max(mat.w, 1e-3);
    float3 P = p / scale;
    float3 ax = abs(n);
    // Derivatives outside every branch, as the WGSL needs.
    float3 dP = fwidth(P);
    float pxP = max(dP.x, max(dP.y, dP.z));
    float isX = step(max(ax.y, ax.z), ax.x);
    float isY = (1.0 - isX) * step(ax.z, ax.y);
    float isZ = 1.0 - isX - isY;
    float2 picked = P.zy * isX + P.xz * isY + P.xy * isZ;
    float2 nh = n.xz / max(length(n.xz), 1e-4);
    float2 onPlane = float2(dot(P.xz, float2(-nh.y, nh.x)), dot(P.xz, nh) / max(n.y, 0.2));
    float2 uv = mix(picked, onPlane, step(10.0 - 0.5, id) * step(id, 12.0 + 0.5));
    float2 aa = fwidth(uv);
    float3 factor = 1.0;
    if (HAS(14) && id == 14.0) factor = float3(foliage(U, nz, P, n, pxP, seed));
    else if (HAS(15) && id == 15.0) factor = flowers(U, nz, P, n, pxP, baseAlbedo);
    else if ((procMask & 0x3FFEu) != 0 && id > 0.5) factor = float3(pattern(U, nz, id, uv, aa, seed, procMask) * detail(U, nz, uv, aa, seed));
    float4 tint = U.tint[clamp(int(id), 0, 15)];
    float3 recolour = mix(float3(1.0), tint.xyz / max(baseAlbedo, float3(1e-3)), tint.w);
    return mix(float3(1.0), recolour * factor, step(0.5, id));
}
