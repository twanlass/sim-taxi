#include <metal_stdlib>
using namespace metal;
#include "WeatherWet.h"

// Two small targets the wet ground reads under `lite` instead of working them out in every pixel
// (WeatherWetLite.h): this frame's ripples over a tile, and the mirror already smeared.

struct WetTileOut { float4 position [[position]]; float2 uv; };
vertex WetTileOut weather_wettile_vertex(uint vid [[vertex_id]]) {
    float2 p = float2((vid << 1) & 2, vid & 2);
    WetTileOut o;
    o.position = float4(p * 2.0 - 1.0, 0.0, 1.0);
    o.uv = float2(p.x, 1.0 - p.y);
    return o;
}

/// `wetRipples` over 16 x 16 cells, its cells wrapped so the tile meets itself.
fragment float2 weather_ripple_fragment(WetTileOut in [[stage_in]], constant float& t [[buffer(0)]]) {
    const float cells = 16.0;   // WeatherWetLite.h RIPPLE_CELLS
    float2 p = in.uv * cells, cell = floor(p), slope = float2(0.0);
    for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
            float2 at = cell + float2(x, y), c = at - cells * floor(at / cells);
            float h = wetHash(c);
            float cyc = t * (h * 0.6 + 0.8) + h * 13.0;
            float n = floor(cyc), life = fract(cyc);
            float2 d = p - at - float2(wetHash(c + n * 0.37), wetHash(c.yx + n * 0.71));
            float r = length(d) + 1e-4, x0 = r - life * 1.2;
            float env = (1.0 - smoothstep(0.0, 0.3, abs(x0))) * (1.0 - life) * (1.0 - life);
            slope += d / r * sin(x0 * 22.0) * env;
        }
    }
    return slope;
}

/// The reflection's smear on a wet road (`wetFinish`, spread 0.03): nine reads up and down, averaged as light.
fragment float4 weather_mirrorblur_fragment(WetTileOut in [[stage_in]], texture2d<float> mirror [[texture(0)]],
                                            sampler linearClamp [[sampler(0)]]) {
    float3 sum = float3(0.0);
    for (int k = -4; k <= 4; k++)
        sum += wetSRGBToLinear(mirror.sample(linearClamp, in.uv + float2(0.0, 0.03 * (float(k) / 4.0)), level(0)).rgb) * (1.0 - abs(float(k)) / 5.0);
    float3 c = sum / 5.0;
    return float4(select(1.055 * pow(c, 1.0 / 2.4) - 0.055, c * 12.92, c <= 0.0031308), 1.0);
}
