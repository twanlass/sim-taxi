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
///   -fps 30|60|120   CADisplayLink preferredFrameRateRange
///   -duration <s>    run this long, print a SUMMARY line, write Documents/summary-<tag>.json, quit
///   -tag <name>      names the log and summary files
///   -still <path>    draw one frame offscreen at 2622x1206 and write it as a PNG, then quit
struct Settings {
    let scale: CGFloat
    let metalFX: Bool
    let shadows: Bool
    let fps: Int
    let duration: Double
    let tag: String
    let still: String?

    static func fromArguments(nativeScale: CGFloat) -> Settings {
        let d = UserDefaults.standard
        let scale = d.object(forKey: "scale") != nil ? CGFloat(d.double(forKey: "scale")) : nativeScale
        let metalFX = d.object(forKey: "metalfx") != nil ? d.integer(forKey: "metalfx") != 0 : false
        let shadows = d.object(forKey: "shadows") != nil ? d.integer(forKey: "shadows") != 0 : true
        let fps = d.object(forKey: "fps") != nil ? d.integer(forKey: "fps") : 60
        let duration = d.double(forKey: "duration")
        let tag = d.string(forKey: "tag") ?? String(format: "s%.2g%@-sh%d-%d", Double(scale), metalFX ? "fx" : "", shadows ? 1 : 0, fps)
        return Settings(scale: scale, metalFX: metalFX, shadows: shadows, fps: fps, duration: duration, tag: tag,
                        still: d.string(forKey: "still"))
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

final class Renderer {
    static let colorFormat = MTLPixelFormat.bgra8Unorm_srgb
    let device: MTLDevice
    let queue: MTLCommandQueue
    let scene: SceneFile
    let settings: Settings

    private var opaquePipe: MTLRenderPipelineState!
    private var blendPipe: MTLRenderPipelineState!
    private var shadowPipe: MTLRenderPipelineState!
    private var depthWrite: MTLDepthStencilState!
    private var depthRead: MTLDepthStencilState!
    private var shadowMap: MTLTexture!
    private var draws: [(SceneFile.Draw, SceneFile.Geometry, DrawU)] = []
    private let mapSize = 2048

    // Per-size targets.
    private var depthTex: MTLTexture?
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
        let url = Bundle.main.url(forResource: "scene", withExtension: "bin")!
        scene = try SceneFile(url: url, device: device)
        try buildPipelines()
        for d in scene.header.draws {
            var flags: UInt32 = 0
            if d.lit { flags |= 1 }
            if d.receive { flags |= 2 }
            if d.instances > 0 { flags |= 4 }
            if d.instances > 0 && d.instanceColor != nil { flags |= 8 }
            let u = DrawU(world: mat4(d.world), color: SIMD4(d.color[0], d.color[1], d.color[2], d.opacity),
                          emissive: SIMD4(d.emissive[0], d.emissive[1], d.emissive[2], 0), flags: flags)
            draws.append((d, scene.header.geometries[d.geometry], u))
        }
        // Opaque first, then transparent in export order (three sorts those back to front; the
        // spike's cost is the same either way).
        draws.sort { !$0.0.transparent && $1.0.transparent }
        let sd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .depth32Float, width: mapSize, height: mapSize, mipmapped: false)
        sd.usage = [.renderTarget, .shaderRead]
        sd.storageMode = .private
        shadowMap = device.makeTexture(descriptor: sd)
        print("[spike] \(scene.header.draws.count) draws, \(scene.header.geometries.count) geometries, \(scene.triangles / 1000)k triangles, " +
              "\(scene.blob.length / 1_000_000) MB; casters \(scene.header.draws.filter(\.cast).count)")
    }

    private func buildPipelines() throws {
        let lib = device.makeDefaultLibrary()!
        let vd = MTLVertexDescriptor()
        for i in 0..<3 {
            vd.attributes[i].format = .float3
            vd.attributes[i].bufferIndex = i
            vd.attributes[i].offset = 0
            vd.layouts[i].stride = 12
        }
        let p = MTLRenderPipelineDescriptor()
        p.vertexDescriptor = vd
        p.vertexFunction = lib.makeFunction(name: "vs_main")
        p.fragmentFunction = lib.makeFunction(name: "fs_main")
        p.colorAttachments[0].pixelFormat = Renderer.colorFormat
        p.depthAttachmentPixelFormat = .depth32Float
        opaquePipe = try device.makeRenderPipelineState(descriptor: p)
        p.colorAttachments[0].isBlendingEnabled = true
        p.colorAttachments[0].sourceRGBBlendFactor = .sourceAlpha
        p.colorAttachments[0].destinationRGBBlendFactor = .oneMinusSourceAlpha
        p.colorAttachments[0].sourceAlphaBlendFactor = .one
        p.colorAttachments[0].destinationAlphaBlendFactor = .oneMinusSourceAlpha
        blendPipe = try device.makeRenderPipelineState(descriptor: p)

        let s = MTLRenderPipelineDescriptor()
        s.vertexDescriptor = vd
        s.vertexFunction = lib.makeFunction(name: "vs_shadow")
        s.fragmentFunction = nil
        s.depthAttachmentPixelFormat = .depth32Float
        shadowPipe = try device.makeRenderPipelineState(descriptor: s)

        let dw = MTLDepthStencilDescriptor()
        dw.depthCompareFunction = .less
        dw.isDepthWriteEnabled = true
        depthWrite = device.makeDepthStencilState(descriptor: dw)
        dw.isDepthWriteEnabled = false
        depthRead = device.makeDepthStencilState(descriptor: dw)
    }

    private func frameUniforms(aspect: Float) -> FrameU {
        let h = scene.header
        var proj = mat4(h.camera.projection)
        // The export was taken at the bake's viewport; keep its height and refit x to this aspect.
        let bakeAspect = Float(h.viewport[0] / h.viewport[1])
        proj.columns.0.x *= bakeAspect / aspect
        let sunVP = glToMetal * mat4(h.sun.shadowProjection) * mat4(h.sun.shadowView)
        let sd = simd_normalize(SIMD3(h.sun.direction[0], h.sun.direction[1], h.sun.direction[2]))
        return FrameU(viewProj: glToMetal * proj * mat4(h.camera.view), shadowVP: sunVP,
                      sunDir: SIMD4(sd, 0), sunColor: SIMD4(h.sun.color[0], h.sun.color[1], h.sun.color[2], 0) * 0.45,
                      ambient: SIMD4(0.55, 0.58, 0.65, 0),
                      params: SIMD4(settings.shadows ? 1 : 0, 1 / Float(mapSize), 0.0004, 0))
    }

    private func ensureTargets(w: Int, h: Int, outW: Int, outH: Int) {
        guard targetSize != (w, h) || (settings.metalFX && (upscaled?.width != outW || upscaled?.height != outH)) else { return }
        targetSize = (w, h)
        let dd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .depth32Float, width: w, height: h, mipmapped: false)
        dd.usage = .renderTarget
        #if targetEnvironment(simulator)
        dd.storageMode = .private
        #else
        dd.storageMode = .memoryless
        #endif
        depthTex = device.makeTexture(descriptor: dd)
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

    /// Encodes the shadow pass and the main pass into `cb`, drawing into `target`
    /// (or into the MetalFX input, then upscaling and blitting into `target`).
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
            for (d, g, u) in draws where d.cast && !d.transparent {
                drawOne(e, d, g, u)
            }
            e.endEncoding()
        }

        let colorTarget = (settings.metalFX && scaler != nil) ? lowColor! : target
        let rp = MTLRenderPassDescriptor()
        rp.colorAttachments[0].texture = colorTarget
        rp.colorAttachments[0].loadAction = .clear
        rp.colorAttachments[0].storeAction = .store
        rp.colorAttachments[0].clearColor = MTLClearColor(red: 0.55, green: 0.75, blue: 0.9, alpha: 1)
        rp.depthAttachment.texture = depthTex
        rp.depthAttachment.loadAction = .clear
        rp.depthAttachment.storeAction = .dontCare
        rp.depthAttachment.clearDepth = 1
        let e = cb.makeRenderCommandEncoder(descriptor: rp)!
        e.label = "main"
        e.setFrontFacing(.counterClockwise)
        e.setVertexBytes(&f, length: MemoryLayout<FrameU>.stride, index: 3)
        e.setFragmentBytes(&f, length: MemoryLayout<FrameU>.stride, index: 0)
        e.setFragmentTexture(shadowMap, index: 0)
        var current: MTLRenderPipelineState?
        for (d, g, u) in draws {
            let pipe = d.transparent ? blendPipe! : opaquePipe!
            if pipe !== current {
                e.setRenderPipelineState(pipe)
                e.setDepthStencilState(d.transparent ? depthRead : depthWrite)
                current = pipe
            }
            e.setCullMode(d.doubleSided ? .none : .back)
            var uu = u
            e.setFragmentBytes(&uu, length: MemoryLayout<DrawU>.stride, index: 1)
            drawOne(e, d, g, u)
        }
        e.endEncoding()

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

    private func drawOne(_ e: MTLRenderCommandEncoder, _ d: SceneFile.Draw, _ g: SceneFile.Geometry, _ u: DrawU) {
        let blob = scene.blob
        var uu = u
        e.setVertexBuffer(blob, offset: g.position, index: 0)
        e.setVertexBuffer(blob, offset: g.normal, index: 1)
        e.setVertexBuffer(blob, offset: g.color, index: 2)
        e.setVertexBytes(&uu, length: MemoryLayout<DrawU>.stride, index: 4)
        e.setVertexBuffer(blob, offset: d.instanceMatrix ?? 0, index: 5)
        e.setVertexBuffer(blob, offset: d.instanceColor ?? 0, index: 6)
        e.drawIndexedPrimitives(type: .triangle, indexCount: g.indices, indexType: .uint32,
                                indexBuffer: blob, indexBufferOffset: g.index, instanceCount: max(1, d.instances))
    }

    // MARK: - Still (simulator check)

    func writeStill(to path: String, width: Int = 2622, height: Int = 1206) {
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
        print("[spike] still \(path) \(cb.gpuEndTime - cb.gpuStartTime > 0 ? String(format: "%.2f ms", (cb.gpuEndTime - cb.gpuStartTime) * 1000) : "")")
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
