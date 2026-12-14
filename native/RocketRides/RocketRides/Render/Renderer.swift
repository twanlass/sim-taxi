import Metal
#if canImport(MetalFX)
import MetalFX
#endif
import QuartzCore
import UIKit
import simd

/// Launch arguments (read through UserDefaults, so `-scale 1.7` works):
///   -scale <float>   render scale in pixels per point (default: the screen's native scale, 3)
///   -metalfx 0|1     render at -scale and MetalFX-spatial-upscale to the native scale
///   -shadows 0|1     the sun's 2048² shadow map and the 3x3 PCF on receivers
///   -proc 0|1        the game's uber surface layer (lite tier) on the draws that wear it (scene v2)
///   -ao 0|1          the game's WebGPU ambient occlusion: frame target, half-res estimator, composite
///   -fps 30|60|120   CADisplayLink preferredFrameRateRange
///   -duration <s>    run this long, print a SUMMARY line, write Documents/summary-<tag>.json, quit
///   -tag <name>      names the log and summary files
///   -station <dir>   the station to draw: <dir>/station.bin (camera, sun, the frozen movers), from
///                    tools/stations.mjs. A bare name is looked up in Documents/stations/.
///   -still <path>    draw one frame offscreen and write it as a PNG, then quit
///   -stillw/-stillh  that frame's size (default: the station's own, viewport x pixel ratio)
struct Settings {
    let scale: CGFloat
    let metalFX: Bool
    let shadows: Bool
    let proc: Bool
    let ao: Bool
    let fps: Int
    let duration: Double
    let tag: String
    let still: String?
    let stillSize: (Int, Int)?
    let station: String?

    static func fromArguments(nativeScale: CGFloat) -> Settings {
        let d = UserDefaults.standard
        func flag(_ k: String, _ def: Bool) -> Bool { d.object(forKey: k) != nil ? d.integer(forKey: k) != 0 : def }
        let scale = d.object(forKey: "scale") != nil ? CGFloat(d.double(forKey: "scale")) : nativeScale
        let metalFX = flag("metalfx", false)
        let shadows = flag("shadows", true)
        // The game's look by default: the uber layer and occlusion on.
        let proc = flag("proc", true)
        let ao = flag("ao", true) && !metalFX
        let fps = d.object(forKey: "fps") != nil ? d.integer(forKey: "fps") : 60
        let duration = d.double(forKey: "duration")
        let tag = d.string(forKey: "tag") ?? String(format: "s%.2g%@-sh%d%@%@-%d", Double(scale), metalFX ? "fx" : "", shadows ? 1 : 0,
                                                    proc ? "-proc" : "", ao ? "-ao" : "", fps)
        let size = d.object(forKey: "stillw") != nil ? (d.integer(forKey: "stillw"), d.integer(forKey: "stillh")) : nil
        return Settings(scale: scale, metalFX: metalFX, shadows: shadows, proc: proc, ao: ao, fps: fps, duration: duration,
                        tag: tag, still: d.string(forKey: "still"), stillSize: size, station: d.string(forKey: "station"))
    }
}

struct FrameU {
    var viewProj: simd_float4x4
    var shadowVP: simd_float4x4
    var sunDir: SIMD4<Float>
    var sunColor: SIMD4<Float>
    var ambient: SIMD4<Float>
    var params: SIMD4<Float>
}

struct DrawU {
    var world: simd_float4x4
    var color: SIMD4<Float>
    var emissive: SIMD4<Float>
    var flags: UInt32
    var pad0: UInt32 = 0, pad1: UInt32 = 0, pad2: UInt32 = 0
}

struct AOU {
    var tight: SIMD2<Float>
    var broad: SIMD2<Float>
    var tightWorld: Float
    var broadWorld: Float
    var depthScale: Float
    var strength: Float
    var falloff: Float
    var maxDepthDiff: Float
    var pad0: Float = 0, pad1: Float = 0
}

/// Mirrors ProcU.h: 24 levers, 16 tints, 8 blooms, the bloom mean, the bloom count.
struct ProcUBytes {
    static let keys = ["brick", "brick2", "concrete", "concrete2", "cast", "cast2", "detail", "mapping", "stone", "stone2", "panel", "roof",
                       "paving", "lawn", "lawn2", "asphalt", "asphalt2", "asphalt3", "tile", "seam", "leaf", "leaf2", "flower", "flower2"]
    static func make(_ p: SceneFile.Proc?) -> [Float] {
        var out = [Float]()
        for k in keys { out += (p?.uniforms[k] ?? [0, 0, 0, 0]) }
        for i in 0..<16 { out += (p.map { i < $0.tint.count ? $0.tint[i] : [1, 1, 1, 0] } ?? [1, 1, 1, 0]) }
        for i in 0..<8 { out += (p.map { i < $0.blooms.count ? $0.blooms[i] : [1, 1, 1, 1] } ?? [1, 1, 1, 1]) }
        out += (p?.bloomMean ?? [1, 1, 1]) + [0]
        var tail = [Int32(min(8, p?.blooms.count ?? 1)), 0, 0, 0]
        out += withUnsafeBytes(of: &tail) { Array($0.bindMemory(to: Float.self)) }
        return out
    }
}

final class Renderer {
    static let colorFormat = MTLPixelFormat.bgra8Unorm_srgb
    static let shareFormat = MTLPixelFormat.r8Unorm
    let device: MTLDevice
    let queue: MTLCommandQueue
    let city: SceneFile
    let station: SceneFile
    /// The station's camera, sun and viewport: the city bake has none.
    private var view: SceneFile.Header { station.header }
    let settings: Settings
    private let lib: MTLLibrary

    private var pipes: [String: MTLRenderPipelineState] = [:]
    private var shadowPipe: MTLRenderPipelineState!
    private var aoPipe: MTLRenderPipelineState!
    private var compositePipe: MTLRenderPipelineState!
    private var depthWrite: MTLDepthStencilState!
    private var depthRead: MTLDepthStencilState!
    private var shadowMap: MTLTexture!
    private struct Item { let d: SceneFile.Draw; let g: SceneFile.Geometry; let u: DrawU; let mask: UInt32; let blob: MTLBuffer }
    private var draws: [Item] = []
    private let mapSize = 2048
    private var procBytes: [Float]

    // Per-size targets.
    private var depthTex: MTLTexture?
    private var frameTex: MTLTexture?     // AO: the frame, then composited to the screen
    private var shareTex: MTLTexture?     // AO: the fill share
    private var aoTex: MTLTexture?        // AO: half-res occlusion
    private var lowColor: MTLTexture?      // MetalFX input
    private var upscaled: MTLTexture?      // MetalFX output, blitted to the drawable
    #if canImport(MetalFX)
    private var scaler: MTLFXSpatialScaler?
    #else
    private var scaler: AnyObject?
    #endif
    private var targetSize = (w: 0, h: 0)

    private let inFlight = DispatchSemaphore(value: 3)

    init(device: MTLDevice, settings: Settings) throws {
        self.device = device
        self.settings = settings
        queue = device.makeCommandQueue()!
        guard let cityURL = Bundle.main.url(forResource: "city", withExtension: "bin") else {
            throw NSError(domain: "RocketRides", code: 1, userInfo: [NSLocalizedDescriptionKey: "city.bin is not in the bundle: run tools/bake.mjs"])
        }
        city = try SceneFile(url: cityURL, device: device)
        guard let stationURL = Renderer.stationURL(settings.station) else {
            throw NSError(domain: "RocketRides", code: 2, userInfo: [NSLocalizedDescriptionKey: "no -station given, or it has no station.bin"])
        }
        station = try SceneFile(url: stationURL, device: device)
        lib = device.makeDefaultLibrary()!
        procBytes = ProcUBytes.make(city.header.proc ?? station.header.proc)
        try buildFixedPipelines()
        // -hide lo-hi: draw those export indices at alpha 0 (a bisecting aid).
        let hideArg = (UserDefaults.standard.string(forKey: "hide") ?? "").split(separator: "-").compactMap { Int($0) }
        let hide = hideArg.count == 2 && hideArg[0] <= hideArg[1] ? hideArg[0]...hideArg[1] : -1 ... -1
        let parts = [city, station]
        let all = parts.flatMap { part in part.header.draws.map { (part, $0) } }
        for (di, (part, d)) in all.enumerated() {
            let g = part.header.geometries[d.geometry]
            var flags: UInt32 = 0
            if d.lit { flags |= 1 }
            if d.receive { flags |= 2 }
            if d.instances > 0 { flags |= 4 }
            if d.instances > 0 && d.instanceColor != nil { flags |= 8 }
            if d.ao == true { flags |= 16 }
            if d.hidden == true || hide.contains(di) { flags |= 32 }
            var mask: UInt32 = 0
            if settings.proc, d.proc == true, g.mat != nil { for id in d.procIds ?? [] where id > 0 && id < 32 { mask |= 1 << UInt32(id) } }
            let u = DrawU(world: mat4(d.world), color: SIMD4(d.color[0], d.color[1], d.color[2], d.opacity),
                          emissive: SIMD4(d.emissive[0], d.emissive[1], d.emissive[2], 0), flags: flags)
            draws.append(Item(d: d, g: g, u: u, mask: mask, blob: part.blob))
        }
        // Opaque first, then transparent in export order (three sorts those back to front; the
        // spike's cost is the same either way).
        draws.sort { !$0.d.transparent && $1.d.transparent }
        // Every pipeline up front, as the game's warm-up does: none compiles mid-run.
        for it in draws { _ = try pipe(mask: it.mask, blend: it.d.transparent) }
        let sd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .depth32Float, width: mapSize, height: mapSize, mipmapped: false)
        sd.usage = [.renderTarget, .shaderRead]
        sd.storageMode = .private
        shadowMap = device.makeTexture(descriptor: sd)
        let masks = Set(draws.map(\.mask)).filter { $0 != 0 }
        print("[native] city \(city.header.draws.count) draws + station \(station.header.name ?? "?") \(station.header.draws.count), " +
              "\((city.triangles + station.triangles) / 1000)k triangles, \((city.blob.length + station.blob.length) / 1_000_000) MB; " +
              "casters \(draws.filter { $0.d.cast }.count); " +
              "uber \(settings.proc ? "on" : "off") (\(draws.filter { $0.mask != 0 }.count) patterned draws, \(masks.count) shaders, " +
              "\(city.header.proc?.lite == true ? "lite" : "full")); AO \(settings.ao ? "on" : "off"); \(pipes.count) pipelines")
    }

    private func vertexDescriptor(proc: Bool) -> MTLVertexDescriptor {
        let vd = MTLVertexDescriptor()
        for i in 0..<3 {
            vd.attributes[i].format = .float3
            vd.attributes[i].bufferIndex = i
            vd.attributes[i].offset = 0
            vd.layouts[i].stride = 12
        }
        if proc {
            vd.attributes[3].format = .float4
            vd.attributes[3].bufferIndex = 7
            vd.attributes[3].offset = 0
            vd.layouts[7].stride = 16
        }
        return vd
    }

    private func constants(mask: UInt32, mrt: Bool) -> MTLFunctionConstantValues {
        let c = MTLFunctionConstantValues()
        var m = mask, r = mrt
        c.setConstantValue(&m, type: .uint, index: 0)
        c.setConstantValue(&r, type: .bool, index: 1)
        return c
    }

    private func pipe(mask: UInt32, blend: Bool) throws -> MTLRenderPipelineState {
        let key = "\(mask)-\(blend)"
        if let p = pipes[key] { return p }
        let mrt = settings.ao
        let c = constants(mask: mask, mrt: mrt)
        let p = MTLRenderPipelineDescriptor()
        p.vertexDescriptor = vertexDescriptor(proc: mask != 0)
        p.vertexFunction = try lib.makeFunction(name: "vs_main", constantValues: c)
        p.fragmentFunction = try lib.makeFunction(name: "fs_main", constantValues: c)
        p.colorAttachments[0].pixelFormat = Renderer.colorFormat
        if mrt { p.colorAttachments[1].pixelFormat = Renderer.shareFormat }
        p.depthAttachmentPixelFormat = .depth32Float
        if blend {
            for i in 0..<(mrt ? 2 : 1) {
                let a = p.colorAttachments[i]!
                a.isBlendingEnabled = true
                a.sourceRGBBlendFactor = .sourceAlpha
                a.destinationRGBBlendFactor = .oneMinusSourceAlpha
                a.sourceAlphaBlendFactor = .one
                a.destinationAlphaBlendFactor = .oneMinusSourceAlpha
            }
        }
        let state = try device.makeRenderPipelineState(descriptor: p)
        pipes[key] = state
        return state
    }

    private func buildFixedPipelines() throws {
        let c = constants(mask: 0, mrt: false)
        let s = MTLRenderPipelineDescriptor()
        s.vertexDescriptor = vertexDescriptor(proc: false)
        s.vertexFunction = try lib.makeFunction(name: "vs_shadow", constantValues: c)
        s.fragmentFunction = nil
        s.depthAttachmentPixelFormat = .depth32Float
        shadowPipe = try device.makeRenderPipelineState(descriptor: s)

        let q = MTLRenderPipelineDescriptor()
        q.vertexFunction = lib.makeFunction(name: "vs_quad")
        q.fragmentFunction = lib.makeFunction(name: "fs_ao")
        q.colorAttachments[0].pixelFormat = .r8Unorm
        aoPipe = try device.makeRenderPipelineState(descriptor: q)
        q.fragmentFunction = lib.makeFunction(name: "fs_composite")
        q.colorAttachments[0].pixelFormat = Renderer.colorFormat
        compositePipe = try device.makeRenderPipelineState(descriptor: q)

        let dw = MTLDepthStencilDescriptor()
        dw.depthCompareFunction = .less
        dw.isDepthWriteEnabled = true
        depthWrite = device.makeDepthStencilState(descriptor: dw)
        dw.isDepthWriteEnabled = false
        depthRead = device.makeDepthStencilState(descriptor: dw)
    }

    private func projection(aspect: Float) -> simd_float4x4 {
        let h = view
        var proj = metalProjection(h.camera!.projection)
        // The station was taken at its viewport; keep its height and refit x to this aspect.
        let vp = h.viewport ?? [852, 393]
        let bakeAspect = Float(vp[0] / vp[1])
        proj.columns.0.x *= bakeAspect / aspect
        return proj
    }

    private func frameUniforms(aspect: Float) -> FrameU {
        let h = view
        let sun = h.sun!
        let sunVP = metalProjection(sun.shadowProjection) * mat4(sun.shadowView)
        let sd = simd_normalize(SIMD3(sun.direction[0], sun.direction[1], sun.direction[2]))
        return FrameU(viewProj: projection(aspect: aspect) * mat4(h.camera!.view), shadowVP: sunVP,
                      sunDir: SIMD4(sd, 0), sunColor: SIMD4(sun.color[0], sun.color[1], sun.color[2], 0) * 0.45,
                      ambient: SIMD4(0.55, 0.58, 0.65, 0),
                      params: SIMD4(settings.shadows ? 1 : 0, 1 / Float(mapSize), 0.0004, 0))
    }

    /// The estimator's rings as uv offsets: a world radius over the frustum's span, clamped in texels
    /// of the half-res buffer (game/gpuframe.js `ring`).
    private func aoUniforms(w: Int, h: Int) -> AOU {
        let a = city.header.ao ?? station.header.ao
        let proj = projection(aspect: Float(w) / Float(h))
        let spanX = 2 / proj.columns.0.x, spanY = 2 / proj.columns.1.y
        let halfW = Float((w + 1) / 2), halfH = Float((h + 1) / 2)
        let lo = a?.minTexels ?? 1, hi = a?.maxTexels ?? 6
        func ring(_ r: Float) -> SIMD2<Float> {
            SIMD2(min(max(r / spanX, lo / halfW), hi / halfW), min(max(r / spanY, lo / halfH), hi / halfH))
        }
        let tight = a?.ringTight ?? 0.4, broad = a?.ringBroad ?? 1
        let cam = view.camera!
        let depthScale = (cam.far ?? 1400) - (cam.near ?? 1)
        return AOU(tight: ring(tight), broad: ring(broad), tightWorld: tight, broadWorld: broad, depthScale: depthScale,
                   strength: a?.strength ?? 0.45, falloff: a?.falloff ?? 1.15, maxDepthDiff: a?.maxDepthDiff ?? 2)
    }

    private func ensureTargets(w: Int, h: Int, outW: Int, outH: Int) {
        guard targetSize != (w, h) || (settings.metalFX && (upscaled?.width != outW || upscaled?.height != outH)) else { return }
        targetSize = (w, h)
        let dd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .depth32Float, width: w, height: h, mipmapped: false)
        if settings.ao {
            // The estimator reads the frame's own depth, so it has to be kept.
            dd.usage = [.renderTarget, .shaderRead]
            dd.storageMode = .private
        } else {
            dd.usage = .renderTarget
            #if targetEnvironment(simulator)
            dd.storageMode = .private
            #else
            dd.storageMode = .memoryless
            #endif
        }
        depthTex = device.makeTexture(descriptor: dd)
        if settings.ao {
            func tex(_ f: MTLPixelFormat, _ tw: Int, _ th: Int) -> MTLTexture {
                let t = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: f, width: tw, height: th, mipmapped: false)
                t.usage = [.renderTarget, .shaderRead]
                t.storageMode = .private
                return device.makeTexture(descriptor: t)!
            }
            frameTex = tex(Renderer.colorFormat, w, h)
            shareTex = tex(Renderer.shareFormat, w, h)
            aoTex = tex(.r8Unorm, (w + 1) / 2, (h + 1) / 2)
        }
        guard settings.metalFX else { return }
        #if canImport(MetalFX)
        let sd = MTLFXSpatialScalerDescriptor()
        sd.inputWidth = w; sd.inputHeight = h
        sd.outputWidth = outW; sd.outputHeight = outH
        sd.colorTextureFormat = Renderer.colorFormat
        sd.outputTextureFormat = Renderer.colorFormat
        sd.colorProcessingMode = .perceptual
        scaler = sd.makeSpatialScaler(device: device)
        guard let scaler else { print("[spike] MetalFX spatial scaler unavailable"); return }
        let cd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.colorFormat, width: w, height: h, mipmapped: false)
        cd.usage = MTLTextureUsage([.renderTarget, .shaderRead]).union(scaler.colorTextureUsage)
        cd.storageMode = .private
        lowColor = device.makeTexture(descriptor: cd)
        let od = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.colorFormat, width: outW, height: outH, mipmapped: false)
        od.usage = scaler.outputTextureUsage
        od.storageMode = .private
        upscaled = device.makeTexture(descriptor: od)
        print("[spike] MetalFX \(w)x\(h) -> \(outW)x\(outH)")
        #endif
    }

    /// Encodes the shadow pass and the main pass into `cb`, drawing into `target` — directly, or
    /// through the AO frame target and its composite, or through MetalFX and a blit.
    func encode(_ cb: MTLCommandBuffer, target: MTLTexture, renderW: Int, renderH: Int) {
        ensureTargets(w: renderW, h: renderH, outW: target.width, outH: target.height)
        var f = frameUniforms(aspect: Float(renderW) / Float(renderH))

        if settings.shadows {
            let rp = MTLRenderPassDescriptor()
            rp.depthAttachment.texture = shadowMap
            rp.depthAttachment.loadAction = .clear
            rp.depthAttachment.storeAction = .store
            rp.depthAttachment.clearDepth = 1
            let e = cb.makeRenderCommandEncoder(descriptor: rp)!
            e.label = "shadow"
            e.setRenderPipelineState(shadowPipe)
            e.setDepthStencilState(depthWrite)
            e.setCullMode(.none)
            e.setDepthBias(1, slopeScale: 2, clamp: 0.01)
            e.setVertexBytes(&f, length: MemoryLayout<FrameU>.stride, index: 3)
            for it in draws where it.d.cast && !it.d.transparent { drawOne(e, it) }
            e.endEncoding()
        }

        let colorTarget = settings.ao ? frameTex! : (settings.metalFX && scaler != nil) ? lowColor! : target
        let rp = MTLRenderPassDescriptor()
        rp.colorAttachments[0].texture = colorTarget
        rp.colorAttachments[0].loadAction = .clear
        rp.colorAttachments[0].storeAction = .store
        rp.colorAttachments[0].clearColor = MTLClearColor(red: 0.55, green: 0.75, blue: 0.9, alpha: 1)
        if settings.ao {
            rp.colorAttachments[1].texture = shareTex
            rp.colorAttachments[1].loadAction = .clear
            rp.colorAttachments[1].storeAction = .store
            rp.colorAttachments[1].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
        }
        rp.depthAttachment.texture = depthTex
        rp.depthAttachment.loadAction = .clear
        rp.depthAttachment.storeAction = settings.ao ? .store : .dontCare
        rp.depthAttachment.clearDepth = 1
        let e = cb.makeRenderCommandEncoder(descriptor: rp)!
        e.label = "main"
        e.setFrontFacing(.counterClockwise)
        e.setVertexBytes(&f, length: MemoryLayout<FrameU>.stride, index: 3)
        e.setFragmentBytes(&f, length: MemoryLayout<FrameU>.stride, index: 0)
        procBytes.withUnsafeBytes { e.setFragmentBytes($0.baseAddress!, length: $0.count, index: 2) }
        e.setFragmentTexture(shadowMap, index: 0)
        var current: MTLRenderPipelineState?
        var currentBlend: Bool?
        for it in draws {
            let pipe = try! self.pipe(mask: it.mask, blend: it.d.transparent)
            if pipe !== current { e.setRenderPipelineState(pipe); current = pipe }
            if currentBlend != it.d.transparent {
                e.setDepthStencilState(it.d.transparent ? depthRead : depthWrite)
                currentBlend = it.d.transparent
            }
            e.setCullMode(it.d.doubleSided ? .none : .back)
            var uu = it.u
            e.setFragmentBytes(&uu, length: MemoryLayout<DrawU>.stride, index: 1)
            drawOne(e, it)
        }
        e.endEncoding()

        if settings.ao, let frameTex, let shareTex, let aoTex, let depthTex {
            var a = aoUniforms(w: renderW, h: renderH)
            let ap = MTLRenderPassDescriptor()
            ap.colorAttachments[0].texture = aoTex
            ap.colorAttachments[0].loadAction = .dontCare
            ap.colorAttachments[0].storeAction = .store
            let ae = cb.makeRenderCommandEncoder(descriptor: ap)!
            ae.label = "ao (half)"
            ae.setRenderPipelineState(aoPipe)
            ae.setFragmentBytes(&a, length: MemoryLayout<AOU>.stride, index: 0)
            ae.setFragmentTexture(depthTex, index: 0)
            ae.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            ae.endEncoding()

            let cp = MTLRenderPassDescriptor()
            cp.colorAttachments[0].texture = target
            cp.colorAttachments[0].loadAction = .dontCare
            cp.colorAttachments[0].storeAction = .store
            let ce = cb.makeRenderCommandEncoder(descriptor: cp)!
            ce.label = "composite"
            ce.setRenderPipelineState(compositePipe)
            ce.setFragmentBytes(&a, length: MemoryLayout<AOU>.stride, index: 0)
            ce.setFragmentTexture(frameTex, index: 0)
            ce.setFragmentTexture(shareTex, index: 1)
            ce.setFragmentTexture(aoTex, index: 2)
            ce.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            ce.endEncoding()
        }

        #if canImport(MetalFX)
        if settings.metalFX, let scaler, let lowColor, let upscaled {
            scaler.colorTexture = lowColor
            scaler.outputTexture = upscaled
            scaler.inputContentWidth = renderW
            scaler.inputContentHeight = renderH
            scaler.encode(commandBuffer: cb)
            let b = cb.makeBlitCommandEncoder()!
            b.copy(from: upscaled, to: target)
            b.endEncoding()
        }
        #endif
    }

    private func drawOne(_ e: MTLRenderCommandEncoder, _ it: Item) {
        let blob = it.blob
        var uu = it.u
        e.setVertexBuffer(blob, offset: it.g.position, index: 0)
        e.setVertexBuffer(blob, offset: it.g.normal, index: 1)
        e.setVertexBuffer(blob, offset: it.g.color, index: 2)
        e.setVertexBytes(&uu, length: MemoryLayout<DrawU>.stride, index: 4)
        e.setVertexBuffer(blob, offset: it.d.instanceMatrix ?? 0, index: 5)
        e.setVertexBuffer(blob, offset: it.d.instanceColor ?? 0, index: 6)
        if it.mask != 0, let m = it.g.mat { e.setVertexBuffer(blob, offset: m, index: 7) }
        e.drawIndexedPrimitives(type: .triangle, indexCount: it.g.indices, indexType: .uint32,
                                indexBuffer: blob, indexBufferOffset: it.g.index, instanceCount: max(1, it.d.instances))
    }

    /// The station's own frame size: its viewport in points times the pixel ratio it was taken at.
    var stationPixels: (Int, Int) {
        let vp = view.viewport ?? [852, 393]
        let r = view.pixelRatio ?? 1
        return (Int((vp[0] * r).rounded()), Int((vp[1] * r).rounded()))
    }

    /// `-station`: a path to a station's folder (the simulator reads the Mac's disk), or a bare name
    /// under Documents/stations/ (a phone, after `devicectl device copy to`).
    static func stationURL(_ arg: String?) -> URL? {
        guard let arg else { return nil }
        let fm = FileManager.default
        var dir = URL(fileURLWithPath: arg)
        if !arg.hasPrefix("/") {
            dir = fm.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("stations").appendingPathComponent(arg)
        }
        let file = dir.hasDirectoryPath || !arg.hasSuffix(".bin") ? dir.appendingPathComponent("station.bin") : dir
        return fm.fileExists(atPath: file.path) ? file : nil
    }

    // MARK: - Still (simulator check)

    func writeStill(to path: String) {
        let (width, height) = settings.stillSize ?? stationPixels
        let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Renderer.colorFormat, width: width, height: height, mipmapped: false)
        td.usage = [.renderTarget, .shaderRead]
        td.storageMode = .private
        let tex = device.makeTexture(descriptor: td)!
        let buf = device.makeBuffer(length: width * height * 4, options: .storageModeShared)!
        let cb = queue.makeCommandBuffer()!
        encode(cb, target: tex, renderW: width, renderH: height)
        let b = cb.makeBlitCommandEncoder()!
        b.copy(from: tex, sourceSlice: 0, sourceLevel: 0, sourceOrigin: MTLOrigin(), sourceSize: MTLSize(width: width, height: height, depth: 1),
               to: buf, destinationOffset: 0, destinationBytesPerRow: width * 4, destinationBytesPerImage: width * height * 4)
        b.endEncoding()
        cb.commit()
        cb.waitUntilCompleted()
        let cs = CGColorSpace(name: CGColorSpace.sRGB)!
        let info = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        let ctx = CGContext(data: buf.contents(), width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: cs, bitmapInfo: info.rawValue)!
        let img = UIImage(cgImage: ctx.makeImage()!)
        try? img.pngData()!.write(to: URL(fileURLWithPath: path))
        print("[spike] still \(path) \(width)x\(height)" + (cb.error.map { " error \($0)" } ?? ""))
    }

    // MARK: - Live loop

    private let stats = Stats()

    func frame(layer: CAMetalLayer) {
        guard inFlight.wait(timeout: .now() + 0.1) == .success else { return }
        guard let drawable = layer.nextDrawable() else { inFlight.signal(); return }
        let cb = queue.makeCommandBuffer()!
        let w = drawable.texture.width, h = drawable.texture.height
        let rw = settings.metalFX ? Int((CGFloat(w) * settings.scale / layer.contentsScale).rounded()) : w
        let rh = settings.metalFX ? Int((CGFloat(h) * settings.scale / layer.contentsScale).rounded()) : h
        encode(cb, target: drawable.texture, renderW: rw, renderH: rh)
        let stats = self.stats
        cb.present(drawable)
        cb.addCompletedHandler { [inFlight] cb in
            // fps counts completed frames: this SDK has no drawable presented handler any more, and
            // with the display link pacing submissions a completed frame is a presented one.
            stats.presented(at: cb.gpuEndTime)
            stats.gpu(ms: (cb.gpuEndTime - cb.gpuStartTime) * 1000)
            inFlight.signal()
        }
        cb.commit()
    }

    func tick() -> Stats.Second { stats.drainSecond() }
    func summary() -> Stats.Summary { stats.summary(skipFirst: 3) }
}

/// GPU milliseconds per command buffer and presented-frame times, rolled up once a second.
final class Stats {
    struct Second { let fps: Double; let median: Double; let p95: Double; let frames: Int }
    struct Summary: Encodable { let fps: Double; let medianGpuMs: Double; let p95GpuMs: Double; let frames: Int; let seconds: Int }
    private let lock = NSLock()
    private var gpuSecond: [Double] = []
    private var presents = 0
    private var lastPresent: CFTimeInterval = 0
    private var history: [(fps: Double, gpu: [Double])] = []

    func gpu(ms: Double) { lock.lock(); if ms > 0 { gpuSecond.append(ms) }; lock.unlock() }
    func presented(at t: CFTimeInterval) { lock.lock(); presents += 1; lastPresent = t; lock.unlock() }

    func drainSecond() -> Second {
        lock.lock(); let g = gpuSecond; let n = presents; gpuSecond = []; presents = 0; history.append((Double(n), g)); lock.unlock()
        return Second(fps: Double(n), median: pct(g, 0.5), p95: pct(g, 0.95), frames: g.count)
    }

    func summary(skipFirst: Int) -> Summary {
        lock.lock(); let h = Array(history.dropFirst(skipFirst)); lock.unlock()
        let g = h.flatMap(\.gpu)
        let fps = h.isEmpty ? 0 : h.map(\.fps).reduce(0, +) / Double(h.count)
        return Summary(fps: fps, medianGpuMs: pct(g, 0.5), p95GpuMs: pct(g, 0.95), frames: g.count, seconds: h.count)
    }

    private func pct(_ a: [Double], _ p: Double) -> Double {
        guard !a.isEmpty else { return 0 }
        let s = a.sorted()
        return s[min(s.count - 1, Int((Double(s.count - 1) * p).rounded()))]
    }
}
