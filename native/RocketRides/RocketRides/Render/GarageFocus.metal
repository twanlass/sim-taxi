// The garage's depth of field (game/gpuframe.js `buildFocus`): the frame blurred at half resolution, each
// pixel taking only from neighbours that are out of focus themselves so that the taxi leaves no yellow on the
// wall behind it, and laid back over the sharp one by depth. Run before the composite, as the web's is.
#include <metal_stdlib>
using namespace metal;

struct FocusU {
    float2 size;                    // the widest blur, in uv
    float near, range;              // the camera's
    float at, sharp, soft, pad;     // GarageShot.focus
};
struct FocusOut { float4 pos [[position]]; float2 uv; };

vertex FocusOut vs_focus(uint vid [[vertex_id]]) {
    float2 p = float2((vid << 1) & 2, vid & 2);
    FocusOut o;
    o.pos = float4(p * 2.0 - 1.0, 0.0, 1.0);
    o.uv = float2(p.x, 1.0 - p.y);
    return o;
}

constexpr sampler focusNearest(coord::normalized, filter::nearest, address::clamp_to_edge);
constexpr sampler focusLinear(coord::normalized, filter::linear, address::clamp_to_edge);

static float outOfFocus(depth2d<float> depth, constant FocusU& u, float2 at) {
    float away = u.near + depth.sample(focusNearest, at) * u.range;
    return smoothstep(u.sharp, u.soft, abs(away - u.at));
}

fragment float4 fs_focusSoft(FocusOut in [[stage_in]], constant FocusU& u [[buffer(0)]],
                             texture2d<float> frame [[texture(0)]], depth2d<float> depth [[texture(1)]]) {
    const int TAPS = 32;
    float own = outOfFocus(depth, u, in.uv);
    float spread = max(own, 0.35);
    float4 sum = float4(frame.sample(focusLinear, in.uv).rgb, 1.0) * (own + 0.002);
    for (int i = 1; i < TAPS; i++) {
        float a = float(i) * 2.39996, r = sqrt(float(i) / float(TAPS));
        float2 at = in.uv + float2(cos(a), sin(a)) * r * spread * u.size;
        sum += float4(frame.sample(focusLinear, at).rgb, 1.0) * (outOfFocus(depth, u, at) + 0.002);
    }
    return float4(sum.rgb / sum.a, 1.0);
}

fragment float4 fs_focusLay(FocusOut in [[stage_in]], constant FocusU& u [[buffer(0)]], texture2d<float> frame [[texture(0)]],
                            depth2d<float> depth [[texture(1)]], texture2d<float> soft [[texture(2)]]) {
    float4 sharp = frame.sample(focusNearest, in.uv);
    float much = smoothstep(0.0, 0.3, outOfFocus(depth, u, in.uv));
    return float4(mix(sharp.rgb, soft.sample(focusLinear, in.uv).rgb, much), sharp.a);
}
