#pragma once
#include <metal_stdlib>
using namespace metal;

// Every uniform the weather's shaders read, in one block. Game/LookState.swift carries the same
// values under the same names (its doc table gives each one's web file:line); the integrator packs
// a LookState into this once a frame. Nothing here is read by Shaders.metal yet.
struct WeatherU {
    // The frame's camera, split as three's cameraViewMatrix / cameraProjectionMatrix: the rain's
    // ribbons are built in view space. `screenSize` is the drawing buffer's, in pixels.
    float4x4 view;
    float4x4 proj;
    float4 screenSize;     // xy pixels

    // CLOUD_UNIFORMS (util/geo.js), written by game/rain.js `update` and game/squall.js.
    float4 cloud;          // x uCloudCover, y uCloudFloor, z uCloudTime, w uCloudScale
    float4 cloudDrift;     // xy uCloudDrift
    float4 cell;           // uCell: xy centre, z radius, w on
    float4 cellShape;      // uCellShape: x drizzle reach, y drizzle weight, z shade in, w shade out
    float4 cellLight;      // uCellLight: x lights' floor, y their span, z streak gate, w strength
    float4 cellMisc;       // x uCellEdge, y uCellTime, z uCellFlash

    // The lit windows and street lamps (game/citylights.js).
    float4 lit;            // x uLitLevel, y uLitTime, z lampOverSnow(), w the pools' uStrength
    float4 poolColor;      // rgb PALETTE.lampPool (display: written as it stands)

    // The wet ground (game/rain.js groundUniforms).
    float4 rainGround;     // x uRainWet, y uRainTime, z uWetExtent, w uRainGlint
    float4 rainSheen;      // rgb uRainSheen
    float4 rainGlintColor; // rgb uRainGlintColor

    // Streaks.
    float4 streakCentre;   // xyz uCentre, w uTime
    float4 streakBox;      // xyz uBox, w uLen
    float4 streakFall;     // xyz uFall, w uWidth
    float4 streakColor;    // rgb uColor, w uOpacity

    // Splashes.
    float4 splashCentre;   // xyz uCentre, w uTime
    float4 splashA;        // xy uBox, z uY, w uRate
    float4 splashB;        // x uLife, y uSize, z uPixelRatio, w uDensity
    float4 splashColor;    // rgb uColor

    // Sun shafts through the day's clouds, and the squall's rays.
    float4 shaftCentre;    // xyz uCentre, w uLen
    float4 shaftBox;       // xy uBox, z uStrength
    float4 shaftSunDir;    // xyz uSunDir (shared with the rays)
    float4 shaftColor;     // rgb uColor (shared with the rays)
    float4 rayA;           // x uLen, y uStrength, zw uCellDir
    float4 rayB;           // xy uHalfSpan

    // The drops on the lens.
    float4 lens;           // x uTime, y uAmount, z uAspect

    // Snow: the cover (util/geo.js SNOW_UNIFORMS) and the flakes (game/snow.js).
    float4 snow;           // uSnow: x depth, y tracks on, z the track map's extent
    float4 snowFront;      // uSnowFront: xy where it began, z rate/spread, w the cover's cap
    float4 snowColor;      // rgb uSnowColor
    float4 flakeCentre;    // xyz uCentre, w uTime
    float4 flakeBox;       // xyz uBox, w uFall
    float4 flakeA;         // xy uWind, z uSize, w uDensity
    float4 flakeColor;     // rgb uColor, w uOpacity
    float4 flakeClear;     // uClear: xy the taxi in view space, z inner, w outer (z = 0: off)

    // The lightning bolt (game/lightning.js): PALETTE.lightningBolt, material.opacity.
    float4 boltColor;      // rgb, w opacity

    // The headlight cones (geometry/lights.js coneMaterial): PALETTE.headlightBeam, and the cones'
    // uStrength, lampStrength(0.45). Drawn by fs_main (flag 16777216), not by a layer here.
    float4 beamColor;      // rgb, w strength

    // The paint exhaust's trail (util/geo.js TRAIL_UNIFORMS).
    float4 trail;          // uTrail: x painted, y how much of the last shift's is left, z the map's extent
    float4 trailInk;       // rgb uTrailInk
    float4 trailOld;       // rgb uTrailOld
};

// What a hidden instance's vertex is set to (game/gpurain.js L25): outside the clip volume.
static constant float4 WEATHER_OFF = float4(2.0, 2.0, 2.0, 1.0);

// GLSL's mod: the sign of the divisor, where fmod keeps the dividend's.
static inline float wmod(float x, float y) { return x - y * floor(x / y); }
static inline float2 wmod(float2 x, float2 y) { return x - y * floor(x / y); }
