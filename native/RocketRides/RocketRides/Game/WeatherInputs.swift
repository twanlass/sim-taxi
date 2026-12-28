import simd

// The weather a frame is drawn with, as the game hands it to the renderer (Game.weatherInputs(),
// Render/WeatherRender.swift). Here rather than beside the renderer so `Game/` builds without Metal
// (the Mac trace tools).

/// What the game hands the renderer for the weather each frame (`Game.weatherInputs()`).
struct WeatherInputs {
    var look: LookState
    /// `Squall.texData`: WET_RES² bytes, the R8 map the wet ground reads. Empty with no squall.
    var wetMap: [UInt8] = []
    /// `Snow.data`: TRACK_RES² bytes, uploaded when `tracksVersion` moves. Empty with no snow.
    var tracks: [UInt8] = []
    var tracksVersion = -1
    /// The paint exhaust's map, two bytes a texel, as `tracks` is handed over. Empty with nothing painted.
    var trail: [UInt8] = []
    var trailVersion = -1
    var paint = PaintTrail.Uniforms()
    /// `Lightning.positions`: the bolt, world space, while `look.boltVisible`.
    var bolt: [Float] = []
    /// `Rain.skyClear`: the mirror's clear colour, display-encoded.
    var mirrorSky = SIMD3<Float>(0.6, 0.7, 0.8)
    /// The kit's city this run stands in (`Holiday.cityVariant`: `snowday`, `holiday`, `snowonly`),
    /// in place of the bake's draws it lists (`cityVariants[name].hides`); nil for the bake's own.
    var cityVariant: String? = nil
}
