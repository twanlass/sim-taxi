#pragma once
#include <metal_stdlib>
using namespace metal;

// The uber shader's levers (city/procmat.js `U`), in procState()'s key order, then the per-id
// tints and the bloom palette. Filled once from scene.bin's header (Renderer.swift).
struct ProcU {
    float4 brick, brick2, concrete, concrete2, cast, cast2, detail, mapping, stone, stone2, panel, roof,
           paving, lawn, lawn2, asphalt, asphalt2, asphalt3, tile, seam, leaf, leaf2, flower, flower2;
    float4 tint[16];
    float4 blooms[8];
    float4 bloomMean;
    int bloomCount;
    int pad0, pad1, pad2;
};
