// The ink looks (game/gpuink.js): comic outlines and halftone dots over the finished frame, in its last
// pass. The five looks the app offers, so the web's hatching, print colours and hard light cuts are not
// here. Included by Shaders.metal, which has `viewDepthAt`, `AOU` and the samplers.
//
// Whose each pixel is arrives in the share target's blue (Render/Ink.swift `InkClass`, inkclass.js):
// 0 the city, 1/32 a thing drawn in outline only, 1/16 leaves and grass, 1/8 the ground, 2/8 a rider, 3/8 police, 1/2 traffic, 1 the taxi.

struct InkU {
    float4 frame;   // xy the frame's size in pixels, zw where the world's origin lands on it
    float4 pen;     // x pixels a point, y world units a pixel, z the thin line's reach, w the heavy one's (pixels)
    float4 tone;    // x line, y dots, z the dots' pitch in points, w the lightness they start under
    float4 light;   // x flat, y steps, z gamma, w black
    float4 who;     // x pop, y heavy outlines on, z clean, w signal
    float4 city;    // x scenery, y soft, z wash, w road
    float4 rush;    // xy the taxi in uv, z how hard the speed lines are on, w the drawing they are on
};

constant float3 INK_BLACK = float3(14.0, 13.0, 22.0) / 255.0;   // palette.js INK_PRINTS.plain
constant float3 INK_MINE = float3(1.0);                         // INK_SIGNALS
constant float3 INK_LAW = float3(255.0, 59.0, 48.0) / 255.0;
constant float INK_STEP_MIN = 0.35, INK_STEP_FULL = 0.8;
constant float INK_BEND_MIN = 0.7, INK_BEND_FULL = 1.4;
constant float INK_LATTICE = 3.0;
constant int INK_FLATTEN_TAPS = 8, INK_RING_TAPS = 10;
constant float INK_SIGNAL_RING = 1.9;
/// Where the taps fall, worked out once: (cos, sin)(i * 2.39996) * sqrt(i + 0.5) * 1.3, and ten round a circle.
constant float2 INK_FLATTEN_AT[INK_FLATTEN_TAPS] = { float2(0.919238816, 0.000000000), float2(-1.174011904, 1.075498047), float2(0.179688644, -2.047611289), float2(1.479789044, 1.930084036), float2(-2.715566779, -0.480309347), float2(2.572389611, -1.636402057), float2(-0.860360796, 3.200746679), float2(-1.640991063, -3.159453803) };
constant float2 INK_RING_AT[INK_RING_TAPS] = { float2(1.000000000, 0.000000000), float2(0.809016994, 0.587785252), float2(0.309016994, 0.951056516), float2(-0.309016994, 0.951056516), float2(-0.809016994, 0.587785252), float2(-1.000000000, 0.000000000), float2(-0.809016994, -0.587785252), float2(-0.309016994, -0.951056516), float2(0.309016994, -0.951056516), float2(0.809016994, -0.587785252) };
constant uint INK_TILE = 32;            // Renderer.INK_TILE
constant int INK_TILE_REACH = 15;       // two of these across fit in a tile, so the corners of the reach see every tile it touches

static float inkLuma(float3 c) { return dot(c, float3(0.299, 0.587, 0.114)); }
static float2 inkChroma(float3 c) { return float2(c.r - c.g, c.b - (c.r + c.g) * 0.5); }
static float inkMover(float k) { return step(3.0 / 16.0, k); }
/// Alpha cards: hundreds of cut-out edges to a tree, and a line round each was all noise.
static float inkCard(float k) { return step(3.0 / 64.0, k) * step(k, 3.0 / 32.0); }
/// A silhouette and nothing inside it: the roof donut's sprinkles.
static float inkOutline(float k) { return step(1.0 / 64.0, k) * step(k, 3.0 / 64.0); }
static float inkCop(float k) { return step(5.0 / 16.0, k) * step(k, 7.0 / 16.0); }
static float inkYours(float k) { return max(step(0.875, k), step(k, 5.0 / 16.0)); }

/// Which 32-pixel tiles of the frame hold anything that drives, one pixel a tile. Most of a city frame is
/// nowhere near a car, and the rings below are half of the ink's texture reads.
fragment float4 fs_ink_near(QOut in [[stage_in]], texture2d<float> share [[texture(0)]]) {
    float2 size = float2(share.get_width(), share.get_height());
    uint2 from = uint2(in.pos.xy) * INK_TILE;
    float most = 0.0;
    for (uint y = 0; y < INK_TILE && most < 3.0 / 16.0; y += 2) {
        for (uint x = 0; x < INK_TILE; x += 2) {
            // On the corner four texels share, so the gather is exactly those four.
            float4 k = share.gather(nearestClamp, (float2(from + uint2(x, y)) + 1.0) / size, int2(0), component::z);
            most = max(most, max(max(k.x, k.y), max(k.z, k.w)));
        }
    }
    return float4(inkMover(most), 0.0, 0.0, 1.0);
}

/// Can a ring round pixel `p` land on something that drives? Never a wrong no: a reach too long for the tiles
/// (the shared video's, drawn at more pixels a point) says yes everywhere.
static bool inkNear(texture2d<float> near, float2 size, float2 p, float reach) {
    if (reach + 0.5 > float(INK_TILE_REACH)) return true;
    int2 last = int2(size) - 1, at = int2(p);
    uint2 lo = uint2(clamp(at - INK_TILE_REACH, int2(0), last)) / INK_TILE;
    uint2 hi = uint2(clamp(at + INK_TILE_REACH, int2(0), last)) / INK_TILE;
    return near.read(lo).r + near.read(hi).r + near.read(uint2(lo.x, hi.y)).r + near.read(uint2(hi.x, lo.y)).r > 0.5;
}

/// One ring of taps looking for something that drives: x anything, y yours, z police. A tap counts
/// when it lands on a mover that is not this pixel's own and is not standing behind it.
static float3 inkRing(texture2d<float> share, depth2d<float> depth, constant AOU& a, float2 middle, float2 texel,
                      float reach, float own, float me, float z0) {
    float3 hit = float3(0.0);
    for (int i = 0; i < INK_RING_TAPS; i++) {
        float2 at = middle + floor(INK_RING_AT[i] * reach + 0.5) * texel;
        float k = share.sample(nearestClamp, at).b;
        if (inkMover(k) < 0.5) continue;
        float dz = viewDepthAt(depth, a, at) - z0;
        float on = step(dz, mix(0.3, -0.6, me)) * max(1.0 - me, step(0.04, abs(k - own)));
        hit = max(hit, on * float3(1.0, inkYours(k), inkCop(k)));
    }
    return hit;
}

/// The finished pixel `sharp` at `at`, inked.
static float3 inked(constant InkU& u, constant AOU& a, texture2d<float> frame, texture2d<float> share,
                    depth2d<float> depth, texture2d<float> near, float2 at, float3 sharp) {
    float2 size = u.frame.xy, texel = 1.0 / size;
    float z0 = viewDepthAt(depth, a, at);
    float ground = 1.0 - step(0.9999, depth.sample(nearestClamp, at));
    float3 src = frame.sample(linearClamp, at).rgb;
    float own = share.sample(nearestClamp, at).b;
    float me = inkMover(own), fresh = me * u.who.z, bare = 1.0 - inkCard(own);

    // Flat colour: the brushwork averaged out of a surface, never across an edge or a change of paint.
    float3 sum = float3(0.0);
    float n = 1.0;
    for (int i = 0; i < INK_FLATTEN_TAPS; i++) {
        float2 q = at + INK_FLATTEN_AT[i] * u.pen.x * texel;
        if (abs(viewDepthAt(depth, a, q) - z0) > 1.2) continue;   // over an edge: its colour is not read
        float3 s = frame.sample(linearClamp, q).rgb - src;
        float w = step(length(s), 0.22);
        sum += s * w;
        n += w;
    }
    float3 soft = max(sharp + sum / n * min(u.light.x * 1.4, 1.0), 0.0);
    float raw = inkLuma(soft);
    soft = pow(soft, float3(1.0 / u.light.z));

    // ...then the light cut into steps, soft-edged so a gradient does not band.
    float l = inkLuma(soft);
    float lift = pow(max(l, 1e-4), 0.82) * u.light.y;
    float cut = (floor(lift) + smoothstep(0.35, 0.65, fract(lift))) / u.light.y;
    float3 col = soft * (mix(l, cut, u.light.x * bare) / max(l, 0.004));
    float hi = max(max(src.r, src.g), src.b);
    float vivid = smoothstep(0.44, 0.68, (hi - min(min(src.r, src.g), src.b)) / max(hi, 0.05)) * smoothstep(0.3, 0.55, hi);
    col = mix(float3(inkLuma(col)), col, 1.0 + u.who.x);
    // The city steps back toward gray paper; the route, the discs and the signs are strong colour, and stay.
    col = mix(col, float3(inkLuma(col) * 0.72 + 0.2), u.city.z * (1.0 - me) * (1.0 - vivid) * ground);

    // The dots, at 45 degrees and fixed to the ground: fatter the darker it is, none where it is lit.
    float2 p = (at * size - u.frame.zw) / (u.tone.z * u.pen.x);
    float turn = 2.0 * M_PI_F * M_SQRT1_2_F;
    float cell = (cos((p.x + p.y) * turn) + cos((p.x - p.y) * turn)) * 0.25 + 0.5;
    float shade = clamp((u.tone.w - raw) / 0.3, 0.0, 1.0);
    float edge = 2.2 / (u.tone.z * u.pen.x);
    float spot = smoothstep(-edge, edge, shade * 0.72 - (1.0 - cell)) * smoothstep(0.0, 0.2, shade);
    float street = step(3.0 / 32.0, own) * (1.0 - me);
    col = mix(col, mix(col * 0.42, INK_BLACK, 0.25), spot * u.tone.y * bare * (1.0 - fresh) * mix(1.0, u.city.w, street) * 0.85 * ground);
    col = mix(col, INK_BLACK, u.light.w * bare * (1.0 - fresh) * (1.0 - smoothstep(0.08, 0.15, l)) * ground);

    // The thin lines. Whole texels, from this texel's own middle: the CRT screen bends `at`, and a tap at
    // a fraction of one rounded differently on either side, which drew the flat road as creased.
    float2 middle = (floor(at * size) + 0.5) * texel;
    float2 d = texel * u.pen.z, d3 = d * INK_LATTICE;
    float4 r = float4(viewDepthAt(depth, a, middle + float2(d.x, 0)), viewDepthAt(depth, a, middle - float2(d.x, 0)),
                      viewDepthAt(depth, a, middle + float2(0, d.y)), viewDepthAt(depth, a, middle - float2(0, d.y))) - z0;
    // The five pixels' owners. Beside a leaf or a blade of grass an axis says nothing: both of its taps go,
    // since one alone reads any sloping ground as a crease.
    float2 east = share.sample(nearestClamp, middle + float2(d.x, 0)).ba, west = share.sample(nearestClamp, middle - float2(d.x, 0)).ba;
    float2 south = share.sample(nearestClamp, middle + float2(0, d.y)).ba, north = share.sample(nearestClamp, middle - float2(0, d.y)).ba;
    float flatX = 1.0 - max(inkCard(east.x), inkCard(west.x)), flatY = 1.0 - max(inkCard(south.x), inkCard(north.x));
    float across = (r.x + r.y) * flatX, down = (r.z + r.w) * flatY;
    float stepped = smoothstep(INK_STEP_MIN, INK_STEP_FULL, max(-across, -down));
    float bend = max(abs(across), abs(down)) / (u.pen.z * u.pen.y);
    float crease = smoothstep(INK_BEND_MIN, INK_BEND_FULL, bend) * step(max(across, down), INK_STEP_MIN);
    // Paint against paint on one plane: the checker on the taxi, a sign's face.
    float2 px = inkChroma(frame.sample(linearClamp, at + float2(d.x, 0)).rgb) - inkChroma(frame.sample(linearClamp, at - float2(d.x, 0)).rgb);
    float2 py = inkChroma(frame.sample(linearClamp, at + float2(0, d.y)).rgb) - inkChroma(frame.sample(linearClamp, at - float2(0, d.y)).rgb);
    float painted = smoothstep(0.24, 0.42, max(length(px) * flatX, length(py) * flatY)) * 0.6;
    // Steelwork takes a fraction of the line, or the tracks, the crane and the railings close up solid. Where there
    // is no line there is nothing to take it from, and its four taps are left out.
    float4 r3 = float4(0.0);
    if (max(stepped, max(crease, painted)) > 0.0) r3 = float4(viewDepthAt(depth, a, middle + float2(d3.x, 0)), viewDepthAt(depth, a, middle - float2(d3.x, 0)),
                       viewDepthAt(depth, a, middle + float2(0, d3.y)), viewDepthAt(depth, a, middle - float2(0, d3.y))) - z0;
    float gap = max(min(-r3.x, -r3.y), min(-r3.z, -r3.w));
    float thin = max(min(r3.x, r3.y), min(r3.z, r3.w));
    float open = 1.0 - smoothstep(0.2, 0.5, gap) * 0.65;
    float bar = 1.0 - smoothstep(0.2, 0.5, thin) * 0.8;
    float line = max(stepped * open, max(crease * bar, painted * min(open, bar)) * (1.0 - inkOutline(own)));
    float3 pen = mix(INK_BLACK, col * 0.4, u.city.y * (1.0 - me));
    // Land faded into the sky still has its depth, so its lines were left hanging in the air. The clearest of
    // the pixel and its neighbours counts: a roof against the sky keeps the line that is drawn on the sky.
    float seen = max(share.sample(nearestClamp, middle).a, max(max(east.y, west.y), max(south.y, north.y)));
    col = mix(col, pen, clamp(line, 0.0, 1.0) * bare * smoothstep(0.2, 0.5, seen) * u.tone.x * mix(u.city.x, 1.0 - fresh * 0.55, me));
    col *= 1.0 + fresh * 0.3;

    // What drives, outlined from outside, so a car keeps all of its paint.
    float reach = u.pen.w * (u.who.w > 0.0 ? INK_SIGNAL_RING : 1.0);
    if (u.who.y > 0.5 && inkNear(near, size, floor(at * size), reach)) {
        float black = max(inkRing(share, depth, a, middle, texel, u.pen.w * 0.45, own, me, z0).x,
                          inkRing(share, depth, a, middle, texel, u.pen.w, own, me, z0).x);
        if (u.who.w > 0.0) {
            float3 ring = inkRing(share, depth, a, middle, texel, u.pen.w * INK_SIGNAL_RING, own, me, z0);
            col = mix(col, INK_MINE, ring.y * u.who.w);
            col = mix(col, INK_LAW, ring.z * u.who.w);
        }
        col = mix(col, INK_BLACK, black);
    }

    // Loco: strokes from the picture's edges toward the taxi, redrawn twelve times a second.
    if (u.rush.z > 0.0) {
        float2 from = (at - u.rush.xy) * float2(size.x / size.y, 1.0);
        float spoke = atan2(from.y, from.x) * (110.0 / (2.0 * M_PI_F));
        float hash = fract(sin(floor(spoke) * 12.9898 + u.rush.w * 78.233) * 43758.5453);
        float wedge = (length((at - 0.5) * 2.0) - mix(0.78, 1.2, hash)) * 0.9;
        float streak = step(0.45, hash) * smoothstep(0.0, 0.06, wedge - abs(fract(spoke) - 0.5));
        col = mix(col, INK_BLACK, streak * u.rush.z);
    }
    return clamp(col, 0.0, 1.0);
}
