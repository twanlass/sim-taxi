import Metal
import simd

// The weather's half of the renderer (docs/native.md, slice 8): the uniform block the shaders in
// Render/Weather/ read, packed from a frame's `LookState`; the maps the game keeps on the CPU (the
// squall's wet map, the snow's track map) on the GPU; and the weather's own draws — the rain's
// streaks and splashes, the sun's shafts and the squall's rays, the snowflakes, the lightning bolt
// and the drops on the lens. The lit surface's hooks (the cloud light, the wet ground, the snow's
// cover, the switched lights) live in Shaders.metal's `fs_main` behind `useWeather`.
//
// Nothing here runs on a fair day: every layer is gated on the CPU on what it would draw (a rain
// level, a density, a cover), the mirror on `LookState.mirrorOn` and the lens on `lensOn`.

/// Mirrors `WeatherU` in Render/Weather/WeatherU.h, field for field.
struct WeatherUBytes {
    var view = matrix_identity_float4x4
    var proj = matrix_identity_float4x4
    var screenSize = SIMD4<Float>()
    var cloud = SIMD4<Float>(), cloudDrift = SIMD4<Float>(), cell = SIMD4<Float>()
    var cellShape = SIMD4<Float>(), cellLight = SIMD4<Float>(), cellMisc = SIMD4<Float>()
    var lit = SIMD4<Float>(), poolColor = SIMD4<Float>()
    var rainGround = SIMD4<Float>(), rainSheen = SIMD4<Float>(), rainGlintColor = SIMD4<Float>()
    var streakCentre = SIMD4<Float>(), streakBox = SIMD4<Float>(), streakFall = SIMD4<Float>(), streakColor = SIMD4<Float>()
    var splashCentre = SIMD4<Float>(), splashA = SIMD4<Float>(), splashB = SIMD4<Float>(), splashColor = SIMD4<Float>()
    var shaftCentre = SIMD4<Float>(), shaftBox = SIMD4<Float>(), shaftSunDir = SIMD4<Float>(), shaftColor = SIMD4<Float>()
    var rayA = SIMD4<Float>(), rayB = SIMD4<Float>()
    var lens = SIMD4<Float>()
    var snow = SIMD4<Float>(), snowFront = SIMD4<Float>(), snowColor = SIMD4<Float>()
    var flakeCentre = SIMD4<Float>(), flakeBox = SIMD4<Float>(), flakeA = SIMD4<Float>(), flakeColor = SIMD4<Float>()
    var flakeClear = SIMD4<Float>()
    var boltColor = SIMD4<Float>()
    var beamColor = SIMD4<Float>()
    var trail = SIMD4<Float>(), trailInk = SIMD4<Float>(), trailOld = SIMD4<Float>()

    /// Every colour is the web's uniform as it stands (three's linear values): the weather's own
    /// draws are `display: true` twins that write their numbers unconverted (util/gpunodes.js).
    init(_ l: LookState, paint: PaintTrail.Uniforms = PaintTrail.Uniforms()) {
        func c(_ w: WColor, _ a: Double = 0) -> SIMD4<Float> { SIMD4(Float(w.r), Float(w.g), Float(w.b), Float(a)) }
        func v3(_ v: SIMD3<Double>, _ w: Double = 0) -> SIMD4<Float> { SIMD4(Float(v.x), Float(v.y), Float(v.z), Float(w)) }
        func v4(_ v: SIMD4<Double>) -> SIMD4<Float> { SIMD4<Float>(v) }
        let k = l.clouds
        cloud = SIMD4(Float(k.uCloudCover), Float(k.uCloudFloor), Float(k.uCloudTime), Float(k.uCloudScale))
        cloudDrift = SIMD4(Float(k.uCloudDrift.x), Float(k.uCloudDrift.y), 0, 0)
        cell = v4(k.uCell)
        cellShape = v4(k.uCellShape)
        cellLight = v4(k.uCellLight)
        cellMisc = SIMD4(Float(k.uCellEdge), Float(k.uCellTime), Float(k.uCellFlash), 0)
        // citylights.js: the pools' uStrength is LAMP_POOL_STRENGTH x lampOverSnow().
        lit = SIMD4(Float(l.litLevel), Float(l.litTime), Float(l.lampOverSnow), Float(LAMP_POOL_STRENGTH * l.lampOverSnow))
        poolColor = c(WColor(hex: WPalette.lampPool))
        let g = l.wet
        rainGround = SIMD4(Float(g.uRainWet), Float(g.uRainTime), Float(g.uWetExtent), Float(g.uRainGlint))
        rainSheen = c(g.uRainSheen)
        rainGlintColor = c(g.uRainGlintColor)
        let s = l.streaks
        streakCentre = v3(s.uCentre, s.uTime)
        streakBox = v3(s.uBox, s.uLen)
        streakFall = v3(s.uFall, s.uWidth)
        streakColor = c(s.uColor, s.uOpacity)
        let p = l.splashes
        splashCentre = v3(p.uCentre, p.uTime)
        splashA = SIMD4(Float(p.uBox), Float(p.uBox), Float(p.uY), Float(p.uRate))
        splashB = SIMD4(Float(p.uLife), Float(p.uSize), Float(p.uPixelRatio), Float(p.uDensity))
        splashColor = c(p.uColor)
        let h = l.shafts
        shaftCentre = v3(h.uCentre, h.uLen)
        shaftBox = SIMD4(Float(h.uBox), Float(h.uBox), Float(h.uStrength), 0)
        shaftSunDir = v3(h.uSunDir)
        shaftColor = c(h.uColor)
        let r = l.sunRays
        rayA = SIMD4(Float(r.uLen), Float(r.uStrength), Float(r.uCellDir.x), Float(r.uCellDir.y))
        rayB = SIMD4(Float(r.uHalfSpan.x), Float(r.uHalfSpan.y), 0, 0)
        lens = SIMD4(Float(l.lens.uTime), Float(l.lens.uAmount), Float(l.lens.uAspect), 0)
        let n = l.snow
        snow = v4(n.uSnow)
        snowFront = v4(n.uSnowFront)
        snowColor = c(n.uSnowColor)
        flakeCentre = v3(n.uCentre, n.uTime)
        flakeBox = v3(n.uBox, n.uFall)
        flakeA = SIMD4(Float(n.uWind.x), Float(n.uWind.y), Float(n.uSize), Float(n.uDensity))
        flakeColor = c(n.uColor, n.uOpacity)
        flakeClear = v4(n.uClear)
        boltColor = c(WColor(hex: WPalette.lightningBolt), l.boltOpacity)
        // lights.js coneMaterial: uStrength is lampStrength(0.45), 0.45 x lampOverSnow().
        beamColor = c(WColor(hex: 0xFFE2A6), 0.45 * l.lampOverSnow)   // PALETTE.headlightBeam
        trail = SIMD4(paint.on ? 1 : 0, Float(paint.old), Float(TRAIL_EXTENT), 0)
        trailInk = v3(paint.ink)
        trailOld = v3(paint.oldInk)
    }
}

/// The maps the game keeps on the CPU, in this frame's slot: the wet ground, the snow's tracks, the exhaust's paint.
typealias WeatherMaps = (wet: MTLTexture, tracks: MTLTexture, trail: MTLTexture)

/// The weather's GPU state: its pipelines, its instance seeds, its maps and its two targets.
final class WeatherLayers {
    private let device: MTLDevice
    private let streakPipe, splashPipe, shaftPipe, rayPipe, flakePipe, boltPipe, lensPipe: MTLRenderPipelineState
    private let streakSeeds, splashSlots, shaftSeeds, raySeeds, flakeSeeds: MTLBuffer
    private let streakCap: Int
    let sampler: MTLSamplerState
    /// One of each map per frame in flight: the CPU rewrites them while the GPU may be reading the last.
    private var wetMaps: [MTLTexture] = []
    private var trackMaps: [MTLTexture] = []
    private var trailMaps: [MTLTexture] = []
    private var trailVersions = [Int](repeating: -2, count: 3)
    private var trackVersions = [Int](repeating: -2, count: 3)
    /// A 1x1 stand-in for an absent map or mirror, so every binding always exists.
    let blank: MTLTexture
    /// A per-vertex `aLitAt`/`aLitXZ` stand-in for draws that are not switched lights.
    let blankLit: MTLBuffer
    private(set) var mirror: MTLTexture?
    private(set) var mirrorDepth: MTLTexture?
    private(set) var lensSource: MTLTexture?

    init(device: MTLDevice, lib: MTLLibrary, colorFormat: MTLPixelFormat, depthFormat: MTLPixelFormat,
         extra: [MTLPixelFormat], samples: Int = 1,
         build: (MTLRenderPipelineDescriptor) throws -> MTLRenderPipelineState) throws {
        self.device = device
        func make(_ name: String, blend: Int, corner3: Bool = false) throws -> MTLRenderPipelineState {
            let p = MTLRenderPipelineDescriptor()
            let vd = MTLVertexDescriptor()
            vd.attributes[0].format = corner3 ? .float3 : .float2
            vd.attributes[0].bufferIndex = 0
            vd.attributes[0].offset = 0
            vd.layouts[0].stride = corner3 ? 12 : 8
            p.vertexDescriptor = vd
            p.vertexFunction = lib.makeFunction(name: "weather_\(name)_vertex")
            p.fragmentFunction = lib.makeFunction(name: "weather_\(name)_fragment")
            p.colorAttachments[0].pixelFormat = colorFormat
            // The frame's other attachments (the AO share, the bloom's light) are left alone, as the
            // web's display twins add nothing to either.
            for (i, f) in extra.enumerated() {
                p.colorAttachments[i + 1].pixelFormat = f
                p.colorAttachments[i + 1].writeMask = []
            }
            p.depthAttachmentPixelFormat = depthFormat
            p.stencilAttachmentPixelFormat = depthFormat
            p.rasterSampleCount = samples   // drawn in the main pass, at its MSAA count
            let a = p.colorAttachments[0]!
            a.isBlendingEnabled = true
            a.sourceRGBBlendFactor = .sourceAlpha
            a.destinationRGBBlendFactor = blend == 2 ? .one : .oneMinusSourceAlpha
            a.sourceAlphaBlendFactor = .one
            a.destinationAlphaBlendFactor = .oneMinusSourceAlpha
            return try build(p)
        }
        streakPipe = try make("streak", blend: 1)
        splashPipe = try make("splash", blend: 1)
        shaftPipe = try make("shaft", blend: 2)
        rayPipe = try make("sunray", blend: 2)
        flakePipe = try make("flake", blend: 1)
        boltPipe = try make("bolt", blend: 2, corner3: true)
        let l = MTLRenderPipelineDescriptor()
        l.vertexFunction = lib.makeFunction(name: "weather_lens_vertex")
        l.fragmentFunction = lib.makeFunction(name: "weather_lens_fragment")
        l.colorAttachments[0].pixelFormat = colorFormat
        lensPipe = try build(l)

        // The web draws these from Math.random (rain.js, snow.js): any uniform fill is the same look.
        let seeds = Rain.seeds()
        func buffer(_ a: [Float]) -> MTLBuffer { device.makeBuffer(bytes: a, length: max(4, a.count * 4), options: .storageModeShared)! }
        streakSeeds = buffer(seeds.streaks)
        streakCap = seeds.streaks.count / 4
        // WeatherSlot: packed_float3 + pad.
        var slots = [Float](repeating: 0, count: RAIN_SPLASHES * 4)
        for i in 0..<RAIN_SPLASHES { for k in 0..<3 { slots[i * 4 + k] = seeds.splashes[i * 3 + k] } }
        splashSlots = buffer(slots)
        shaftSeeds = buffer(seeds.shafts)
        raySeeds = buffer(seeds.rays)
        flakeSeeds = buffer((0..<(SNOW_FLAKES * 4)).map { _ in Float(mathRandom()) })

        let sd = MTLSamplerDescriptor()
        sd.minFilter = .linear; sd.magFilter = .linear
        sd.sAddressMode = .clampToEdge; sd.tAddressMode = .clampToEdge
        sampler = device.makeSamplerState(descriptor: sd)!
        func r8(_ n: Int, _ bytes: Int = 1) -> MTLTexture {
            let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: bytes == 2 ? .rg8Unorm : .r8Unorm, width: n, height: n, mipmapped: false)
            d.usage = .shaderRead
            let t = device.makeTexture(descriptor: d)!
            let zero = [UInt8](repeating: 0, count: n * n * bytes)
            t.replace(region: MTLRegionMake2D(0, 0, n, n), mipmapLevel: 0, withBytes: zero, bytesPerRow: n * bytes)
            return t
        }
        wetMaps = (0..<3).map { _ in r8(WET_RES) }
        trackMaps = (0..<3).map { _ in r8(TRACK_RES) }
        trailMaps = (0..<3).map { _ in r8(TRAIL_RES, 2) }
        blank = r8(1)
        blankLit = device.makeBuffer(length: 16, options: .storageModeShared)!
    }

    /// This frame's maps, in the frame's slot of each ring.
    func upload(_ inputs: WeatherInputs, slot: Int) -> WeatherMaps {
        let wet = wetMaps[slot]
        if inputs.wetMap.count == WET_RES * WET_RES {
            wet.replace(region: MTLRegionMake2D(0, 0, WET_RES, WET_RES), mipmapLevel: 0, withBytes: inputs.wetMap, bytesPerRow: WET_RES)
        }
        let tracks = trackMaps[slot]
        if inputs.tracks.count == TRACK_RES * TRACK_RES && trackVersions[slot] != inputs.tracksVersion {
            trackVersions[slot] = inputs.tracksVersion
            tracks.replace(region: MTLRegionMake2D(0, 0, TRACK_RES, TRACK_RES), mipmapLevel: 0, withBytes: inputs.tracks, bytesPerRow: TRACK_RES)
        }
        let trail = trailMaps[slot]
        if inputs.trail.count == TRAIL_RES * TRAIL_RES * 2 && trailVersions[slot] != inputs.trailVersion {
            trailVersions[slot] = inputs.trailVersion
            trail.replace(region: MTLRegionMake2D(0, 0, TRAIL_RES, TRAIL_RES), mipmapLevel: 0, withBytes: inputs.trail, bytesPerRow: TRAIL_RES * 2)
        }
        return (wet, tracks, trail)
    }

    private func target(_ f: MTLPixelFormat, _ w: Int, _ h: Int, _ old: MTLTexture?) -> MTLTexture {
        if let old, old.width == w, old.height == h { return old }
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: f, width: w, height: h, mipmapped: false)
        d.usage = [.renderTarget, .shaderRead]
        d.storageMode = .private
        return device.makeTexture(descriptor: d)!
    }

    /// The mirror's targets: `RAIN_REFLECT_SCALE` of the frame each way (rain.js L315).
    func ensureMirror(w: Int, h: Int, color: MTLPixelFormat, depth: MTLPixelFormat) -> (MTLTexture, MTLTexture) {
        let mw = max(1, Int(Double(w) * RAIN_REFLECT_SCALE)), mh = max(1, Int(Double(h) * RAIN_REFLECT_SCALE))
        mirror = target(color, mw, mh, mirror)
        mirrorDepth = target(depth, mw, mh, mirrorDepth)
        return (mirror!, mirrorDepth!)
    }

    /// The finished frame, for the lens to read (main.js L809-817 ends the frame in a target of the
    /// lens's own while the glass is wet).
    func ensureLensSource(w: Int, h: Int, color: MTLPixelFormat) -> MTLTexture {
        lensSource = target(color, w, h, lensSource)
        return lensSource!
    }

    private static let ribbon: [Float] = [-1, 0, 1, 0, 1, 1, -1, 0, 1, 1, -1, 1]
    private static let square: [Float] = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]

    /// The weather's own draws, in the main pass after the city's transparent ones (their
    /// renderOrder is 2, the bolt's 5: nothing else in the frame sits that late). Depth tested,
    /// never written; display colour straight to the frame, after the grade.
    func draw(_ e: MTLRenderCommandEncoder, wu: inout WeatherUBytes, look: LookState, bolt: [Float], wet: MTLTexture,
              depth: MTLDepthStencilState) {
        let rain = look.rainEnabled
        let streaks = rain && look.streaks.uOpacity > 0 ? min(look.streaks.instanceCount, streakCap) : 0
        let splashes = rain && look.splashes.uDensity > 0 && look.clouds.uCell.w > 0.5
        // The shafts' alpha carries smoothstep(0.08, 0.35, cover): under 0.08 they draw nothing.
        let shafts = rain && look.clouds.uCloudCover > 0.08 && look.shafts.uStrength > 0
        let rays = rain && look.sunRays.visible && look.sunRays.uStrength > 0 && look.clouds.uCell.w > 0.5
        let flakes = look.snow.uDensity > 0 && look.snow.uOpacity > 0
        let showBolt = look.boltVisible && bolt.count >= 9
        guard streaks > 0 || splashes || shafts || rays || flakes || showBolt else { return }
        e.setDepthStencilState(depth)
        e.setCullMode(.none)
        e.setVertexBytes(&wu, length: MemoryLayout<WeatherUBytes>.stride, index: 1)
        e.setFragmentBytes(&wu, length: MemoryLayout<WeatherUBytes>.stride, index: 1)
        func quads(_ pipe: MTLRenderPipelineState, _ corners: [Float], _ seeds: MTLBuffer, _ n: Int) {
            e.setRenderPipelineState(pipe)
            corners.withUnsafeBytes { e.setVertexBytes($0.baseAddress!, length: $0.count, index: 0) }
            e.setVertexBuffer(seeds, offset: 0, index: 2)
            e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: n)
        }
        if shafts { quads(shaftPipe, Self.ribbon, shaftSeeds, RAIN_SHAFTS) }
        if rays {
            // The rays stand only over ground the cell has already wet: they read the wet map.
            e.setVertexTexture(wet, index: 0)
            e.setVertexSamplerState(sampler, index: 0)
            quads(rayPipe, Self.ribbon, raySeeds, RAIN_SUN_RAYS)
        }
        if streaks > 0 { quads(streakPipe, Self.ribbon, streakSeeds, streaks) }
        if splashes { quads(splashPipe, Self.square, splashSlots, RAIN_SPLASHES) }
        if flakes { quads(flakePipe, Self.square, flakeSeeds, SNOW_FLAKES) }
        if showBolt {
            e.setRenderPipelineState(boltPipe)
            let n = bolt.count / 3
            bolt.withUnsafeBytes { e.setVertexBytes($0.baseAddress!, length: n * 12, index: 0) }
            e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: n)
        }
    }

    /// The drops on the lens (game/gpulens.js), from `source` into `target`.
    func drawLens(_ cb: MTLCommandBuffer, source: MTLTexture, target: MTLTexture, wu: inout WeatherUBytes) {
        let rp = MTLRenderPassDescriptor()
        rp.colorAttachments[0].texture = target
        rp.colorAttachments[0].loadAction = .dontCare
        rp.colorAttachments[0].storeAction = .store
        guard let e = cb.makeRenderCommandEncoder(descriptor: rp) else { return }
        e.label = "lens"
        e.setRenderPipelineState(lensPipe)
        e.setFragmentBytes(&wu, length: MemoryLayout<WeatherUBytes>.stride, index: 1)
        e.setFragmentTexture(source, index: 0)
        e.setFragmentSamplerState(sampler, index: 0)
        e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        e.endEncoding()
    }
}
