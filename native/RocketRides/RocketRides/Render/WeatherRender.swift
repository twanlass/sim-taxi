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
    var trail = SIMD4<Float>(), trailInk = SIMD4<Float>()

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
        trail = SIMD4(paint.on ? 1 : 0, 0, Float(TRAIL_EXTENT), 0)
        trailInk = v3(paint.ink)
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
    /// `lite`, by the parts of the rain in use (Renderer.swift `RainCut`): the mirror smeared once, and
    /// this frame's ripples over a tile (WeatherWetTiles.metal).
    private(set) var mirrorBlurred: MTLTexture?
    private(set) var ripples: MTLTexture?
    private var ripplePipe, mirrorBlurPipe: MTLRenderPipelineState?
    /// `-streaks 0`, `-splashes 0`: the rain without them, to time what each costs.
    private let streaksOn = Renderer.on("streaks"), splashesOn = Renderer.on("splashes")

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
        func r8(_ n: Int) -> MTLTexture {
            let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .r8Unorm, width: n, height: n, mipmapped: false)
            d.usage = .shaderRead
            let t = device.makeTexture(descriptor: d)!
            let zero = [UInt8](repeating: 0, count: n * n)
            t.replace(region: MTLRegionMake2D(0, 0, n, n), mipmapLevel: 0, withBytes: zero, bytesPerRow: n)
            return t
        }
        wetMaps = (0..<3).map { _ in r8(WET_RES) }
        trackMaps = (0..<3).map { _ in r8(TRACK_RES) }
        trailMaps = (0..<3).map { _ in r8(TRAIL_RES) }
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
        if inputs.trail.count == TRAIL_RES * TRAIL_RES && trailVersions[slot] != inputs.trailVersion {
            trailVersions[slot] = inputs.trailVersion
            trail.replace(region: MTLRegionMake2D(0, 0, TRAIL_RES, TRAIL_RES), mipmapLevel: 0, withBytes: inputs.trail, bytesPerRow: TRAIL_RES)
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

    /// The pipelines of the two small targets, built with the rest so none compiles mid-run.
    func buildWetTiles(_ lib: MTLLibrary, ripples: Bool, blurred: Bool, color: MTLPixelFormat) throws {
        func make(_ name: String, _ format: MTLPixelFormat) throws -> MTLRenderPipelineState {
            let p = MTLRenderPipelineDescriptor()
            p.vertexFunction = lib.makeFunction(name: "weather_wettile_vertex")
            p.fragmentFunction = lib.makeFunction(name: name)
            p.colorAttachments[0].pixelFormat = format
            return try device.makeRenderPipelineState(descriptor: p)
        }
        if ripples { ripplePipe = try make("weather_ripple_fragment", .rg16Float) }
        if blurred { mirrorBlurPipe = try make("weather_mirrorblur_fragment", color) }
    }

    /// Draws them, for the parts that were built. 256 texels: 16 to a cell, about what a cell covers on
    /// the TV, for a fifteenth of the pixels the ground had worked the same rings out in.
    func drawWetTiles(_ cb: MTLCommandBuffer, time: Float) {
        func pass(_ pipe: MTLRenderPipelineState, into t: MTLTexture, _ label: String, _ bind: (MTLRenderCommandEncoder) -> Void) {
            let rp = MTLRenderPassDescriptor()
            rp.colorAttachments[0].texture = t
            rp.colorAttachments[0].loadAction = .dontCare
            rp.colorAttachments[0].storeAction = .store
            guard let e = cb.makeRenderCommandEncoder(descriptor: rp) else { return }
            e.label = label
            e.setRenderPipelineState(pipe)
            bind(e)
            e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            e.endEncoding()
        }
        if let ripplePipe {
            ripples = target(.rg16Float, 256, 256, ripples)
            var t = time
            pass(ripplePipe, into: ripples!, "ripples") { $0.setFragmentBytes(&t, length: 4, index: 0) }
        }
        if let mirrorBlurPipe, let mirror {
            mirrorBlurred = target(mirror.pixelFormat, mirror.width, mirror.height, mirrorBlurred)
            pass(mirrorBlurPipe, into: mirrorBlurred!, "mirror blur") { $0.setFragmentTexture(mirror, index: 0); $0.setFragmentSamplerState(sampler, index: 0) }
        }
    }

    /// The finished frame, for the lens to read (main.js L809-817 ends the frame in a target of the
    /// lens's own while the glass is wet).
    func ensureLensSource(w: Int, h: Int, color: MTLPixelFormat) -> MTLTexture {
        lensSource = target(color, w, h, lensSource)
        return lensSource!
    }

    private static let ribbon: [Float] = [-1, 0, 1, 0, 1, 1, -1, 0, 1, 1, -1, 1]
    private static let square: [Float] = [-1, -1, 1, -1, 1, 1, -1, -1, 1, 1, -1, 1]

    // `lite`: a ring of the streaks and splashes worth drawing this frame (`falling`).
    private var fewStreaks: [MTLBuffer] = [], fewSplashes: [MTLBuffer] = []
    /// `-tricount 1`: what the last `draw` sent, for the still's tally.
    var sentNote: [(name: String, tris: Int, whole: Int)] = []

    /// The streaks and splashes this frame can show, copied in their own order, so the picture does not
    /// change: the shader gives every other one a triangle outside the view, or one with no alpha,
    /// after running six vertices of cloud noise for it. The sums are WeatherLayers.metal's, with room
    /// for the GPU's rounding; what the shader hashes (where a splash lands) cannot be told here.
    private func falling(_ wu: WeatherUBytes, _ vp: simd_float4x4, streaks: Int, splashes: Int, slot: Int) -> (streaks: Int, splashes: Int) {
        if fewStreaks.isEmpty {
            let device = streakSeeds.device
            fewStreaks = (0..<3).map { _ in device.makeBuffer(length: streakCap * 16, options: .storageModeShared)! }
            fewSplashes = (0..<3).map { _ in device.makeBuffer(length: RAIN_SPLASHES * 16, options: .storageModeShared)! }
        }
        var n = 0
        if streaks > 0 {
            let from = streakSeeds.contents().assumingMemoryBound(to: SIMD4<Float>.self)
            let to = fewStreaks[slot].contents().assumingMemoryBound(to: SIMD4<Float>.self)
            let box = SIMD3(wu.streakBox.x, wu.streakBox.y, wu.streakBox.z), perBox = 1 / box
            let fall = SIMD3(wu.streakFall.x, wu.streakFall.y, wu.streakFall.z)
            let centre = SIMD3(wu.streakCentre.x, 0, wu.streakCentre.z), time = wu.streakCentre.w
            let half = SIMD3(box.x * 0.5, 0, box.z * 0.5), streak = simd_normalize(fall) * wu.streakBox.w
            let near = SIMD3<Float>(repeating: 0.25), far = box - near
            // Orthographic: the view's four sides as lines over the world, grown by 1.5 units.
            let rx = SIMD3(vp.columns.0.x, vp.columns.1.x, vp.columns.2.x), ry = SIMD3(vp.columns.0.y, vp.columns.1.y, vp.columns.2.y)
            let ex = 1 + 1.5 * simd_length(rx), ey = 1 + 1.5 * simd_length(ry)
            // No rain past the cell's front at its raggedest (`cellFront`, `cellRain`), with a unit over.
            let on = wu.cell.w > 0.5
            let reach = wu.cell.z * 1.18 + wu.cellMisc.x * max(1, wu.cellShape.x) + 1
            for i in 0..<streaks {
                let s = from[i]
                let speed = s.w * 0.4 + 0.8
                let raw = SIMD3(s.x, s.y, s.z) * box + fall * (speed * time) - centre + half
                let q = raw - box * (raw * perBox).rounded(.down)
                // By the box's edge the shader may have wrapped it to the other side: keep it.
                if !(any(q .< near) || any(q .> far)) {
                    let p = q + centre - half
                    let dx = p.x - wu.cell.x, dz = p.z - wu.cell.y
                    if on && dx * dx + dz * dz > reach * reach { continue }
                    let t = p - streak * speed
                    let ax = simd_dot(rx, p) + vp.columns.3.x, bx = simd_dot(rx, t) + vp.columns.3.x
                    let ay = simd_dot(ry, p) + vp.columns.3.y, by = simd_dot(ry, t) + vp.columns.3.y
                    if min(ax, bx) > ex || max(ax, bx) < -ex || min(ay, by) > ey || max(ay, by) < -ey { continue }
                }
                to[n] = s
                n += 1
            }
        }
        var m = 0
        if splashes > 0 {
            let from = splashSlots.contents().assumingMemoryBound(to: SIMD4<Float>.self)
            let to = fewSplashes[slot].contents().assumingMemoryBound(to: SIMD4<Float>.self)
            let life = wu.splashB.x, beat = wu.splashCentre.w * wu.splashA.w
            for i in 0..<splashes {
                let s = from[i]
                let c = beat + s.z * 17, age = c - c.rounded(.down)
                // Most of a splash's cycle is the wait for its next.
                if s.x > wu.splashB.w || (age > life + 0.02 && age < 0.98) { continue }
                to[m] = s
                m += 1
            }
        }
        return (n, m)
    }

    /// The weather's own draws, in the main pass after the city's transparent ones (their
    /// renderOrder is 2, the bolt's 5: nothing else in the frame sits that late). Depth tested,
    /// never written; display colour straight to the frame, after the grade.
    func draw(_ e: MTLRenderCommandEncoder, wu: inout WeatherUBytes, look: LookState, bolt: [Float], wet: MTLTexture,
              depth: MTLDepthStencilState, few: Int? = nil) {
        let rain = look.rainEnabled
        let streaks = rain && streaksOn && look.streaks.uOpacity > 0 ? min(look.streaks.instanceCount, streakCap) : 0
        let splashes = rain && splashesOn && look.splashes.uDensity > 0 && look.clouds.uCell.w > 0.5
        // The shafts' alpha carries smoothstep(0.08, 0.35, cover): under 0.08 they draw nothing.
        let shafts = rain && look.clouds.uCloudCover > 0.08 && look.shafts.uStrength > 0
            // From 0.97 no sun comes through (`cloudSun`): forty wide quads of nothing, blended.
            && !(few != nil && look.clouds.uCloudCover > 0.97)
        let rays = rain && look.sunRays.visible && look.sunRays.uStrength > 0 && look.clouds.uCell.w > 0.5
        let flakes = look.snow.uDensity > 0 && look.snow.uOpacity > 0
        let showBolt = look.boltVisible && bolt.count >= 9
        guard streaks > 0 || splashes || shafts || rays || flakes || showBolt else { return }
        // `few` (`lite`): the frame's slot, for only the rain that can show.
        let vp = wu.proj * wu.view
        let kept: (streaks: Int, splashes: Int) = few.map { falling(wu, vp, streaks: streaks, splashes: splashes ? RAIN_SPLASHES : 0, slot: $0) }
            ?? (streaks, splashes ? RAIN_SPLASHES : 0)
        sentNote = [("streaks", kept.streaks * 2, streaks * 2), ("splashes", kept.splashes * 2, splashes ? RAIN_SPLASHES * 2 : 0),
                    ("shafts", shafts ? RAIN_SHAFTS * 2 : 0, RAIN_SHAFTS * 2), ("sun rays", rays ? RAIN_SUN_RAYS * 2 : 0, RAIN_SUN_RAYS * 2),
                    ("bolt", showBolt ? bolt.count / 9 : 0, bolt.count / 9)]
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
        if kept.streaks > 0 { quads(streakPipe, Self.ribbon, few.map { fewStreaks[$0] } ?? streakSeeds, kept.streaks) }
        if kept.splashes > 0 { quads(splashPipe, Self.square, few.map { fewSplashes[$0] } ?? splashSlots, kept.splashes) }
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
