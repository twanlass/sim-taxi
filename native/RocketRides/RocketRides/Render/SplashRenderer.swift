import Foundation
import Metal
import QuartzCore
import simd
#if canImport(UIKit)
import UIKit
#else
import AppKit
#endif

// The startup screen's renderer (game/splash.js `createSplash`'s WebGL renderer and tiny scene): a
// renderer of its own, as the web's is, so that the word can be on screen before the game's
// renderer has read a byte of the city or compiled a pipeline (docs/native.md, "The startup
// screen"). Two stages:
//
//  - `init` builds what the standing word needs and nothing else: four small pipelines off
//    Render/Splash.metal, the letters' slabs (Data/splash.json, `SplashData`), the asphalt patch and
//    the blob shadow. This is on the launch's critical path and is kept to that.
//  - `attachScene` adds the rest (Data/splashscene.json: the taxi and the effect pools' meshes, as
//    a node tree in the kit's form), read behind the word with the game.
//
// What it draws is `SplashDrawState`, filled by the splash's driver (App.swift `SplashDirector`).

/// One frame of the splash as the renderer needs it.
struct SplashDrawState {
    var aspect = 852.0 / 393.0
    var shakeRight = 0.0, shakeUp = 0.0
    var patch = 0.0
    struct Piece { var pos: V3; var quat: Q4; var scale: Double; var visible: Bool }
    var pieces: [Piece] = []
    /// The car (nil: not shown, before the fall).
    var pose: SplashPose? = nil
    var shadowOpacity = 0.0
    var pools: SplashPools? = nil
    /// The roof sign's pose (Game/RoofSign.swift), stepped by the player on the sim's clock.
    var sign: RoofSign.Pose? = nil
}

/// Data/splashscene.json (tools/splashbake.mjs).
struct SplashSceneFile: Decodable {
    struct Draw: Decodable {
        let node: Int; let geometry: Int; let material: String
        let color: [Float]; let emissive: [Float]; let opacity: Float
        let transparent: Bool; let depthWrite: Bool; let depthTest: Bool
        let blending: Int; let side: Int; let vertexColors: Bool; let flat: Bool
        let instanced: Bool; let capacity: Int
    }
    struct Geo: Decodable { let vertices: Int; let positions: String; let normals: String; let colors: String?; let finish: String? }
    struct Scene: Decodable { let nodes: [KitNodeData]; let draws: [Draw]; let geometries: [Geo] }
    let scene: Scene
    static func load(_ url: URL) throws -> SplashSceneFile { try JSONDecoder().decode(SplashSceneFile.self, from: Data(contentsOf: url)) }
}

private struct SplashFrameU {
    var viewProj = matrix_identity_float4x4
    var sunDir = SIMD4<Float>()
    var sunColor = SIMD4<Float>()
    var hemiSky = SIMD4<Float>()
    var hemiGround = SIMD4<Float>()
    var toCamera = SIMD4<Float>()
}
private struct SplashDrawU {
    var model = matrix_identity_float4x4
    var normalMatrix = matrix_identity_float4x4
    var color = SIMD4<Float>(1, 1, 1, 1)
    var emissive = SIMD4<Float>()
    var mode: UInt32 = 0
    var flags: UInt32 = 0
    var pad = SIMD2<Float>()
    var a1 = SIMD4<Float>(), a2 = SIMD4<Float>(), a3 = SIMD4<Float>(), a4 = SIMD4<Float>()
}

final class SplashRenderer {
    static let colorFormat = MTLPixelFormat.bgra8Unorm
    static let depthFormat = MTLPixelFormat.depth32Float
    /// three's `antialias: true`.
    static let samples = 4

    let device: MTLDevice
    let queue: MTLCommandQueue
    let data: SplashData
    private var opaquePipe: MTLRenderPipelineState!
    private var blendPipe: MTLRenderPipelineState!
    private var addPipe: MTLRenderPipelineState!
    private var depthWrite: MTLDepthStencilState!
    private var depthRead: MTLDepthStencilState!
    private let dummy: MTLBuffer
    private var finishBuffer: MTLBuffer

    private struct Mesh { let pos: MTLBuffer; let nrm: MTLBuffer; let col: MTLBuffer?; let fin: MTLBuffer?; let count: Int }
    private var pieces: [Mesh] = []
    private var patchMesh: Mesh!
    private var blobMesh: Mesh!

    // The scene behind the word.
    private(set) var kit: Kit?
    private var sceneDraws: [SplashSceneFile.Draw] = []
    private var sceneMeshes: [Mesh] = []
    private var skidIndex: MTLBuffer?
    private var skidNormals: MTLBuffer?

    private var msaa: (color: MTLTexture, depth: MTLTexture)?
    private let inFlight = DispatchSemaphore(value: 3)

    init(device: MTLDevice, data: SplashData) throws {
        self.device = device
        self.data = data
        queue = device.makeCommandQueue()!
        dummy = device.makeBuffer(length: 256, options: .storageModeShared)!
        // The finish table: diffuse, glint, glintSharp, sheen | sheenSharp.
        var fin: [SIMD4<Float>] = []
        for k in 0..<8 {
            let f = k < data.finishes.count ? data.finishes[k] : data.finishes[0]
            fin.append(SIMD4(Float(f.diffuse), Float(f.glint), Float(f.glintSharp), Float(f.sheen)))
            fin.append(SIMD4(Float(f.sheenSharp), 0, 0, 0))
        }
        finishBuffer = device.makeBuffer(bytes: fin, length: fin.count * 16, options: .storageModeShared)!
        let lib = device.makeDefaultLibrary()!
        func pipe(_ blend: Int) throws -> MTLRenderPipelineState {
            let p = MTLRenderPipelineDescriptor()
            p.vertexFunction = lib.makeFunction(name: "splash_vs")
            p.fragmentFunction = lib.makeFunction(name: "splash_fs")
            p.rasterSampleCount = SplashRenderer.samples
            p.colorAttachments[0].pixelFormat = SplashRenderer.colorFormat
            p.depthAttachmentPixelFormat = SplashRenderer.depthFormat
            if blend > 0 {
                // three's NormalBlending and AdditiveBlending, non-premultiplied.
                let a = p.colorAttachments[0]!
                a.isBlendingEnabled = true
                a.sourceRGBBlendFactor = .sourceAlpha
                a.destinationRGBBlendFactor = blend == 2 ? .one : .oneMinusSourceAlpha
                a.sourceAlphaBlendFactor = blend == 2 ? .sourceAlpha : .one
                a.destinationAlphaBlendFactor = blend == 2 ? .one : .oneMinusSourceAlpha
            }
            return try device.makeRenderPipelineState(descriptor: p)
        }
        opaquePipe = try pipe(0)
        blendPipe = try pipe(1)
        addPipe = try pipe(2)
        let dw = MTLDepthStencilDescriptor()
        dw.depthCompareFunction = .lessEqual
        dw.isDepthWriteEnabled = true
        depthWrite = device.makeDepthStencilState(descriptor: dw)
        let dr = MTLDepthStencilDescriptor()
        dr.depthCompareFunction = .lessEqual
        dr.isDepthWriteEnabled = false
        depthRead = device.makeDepthStencilState(descriptor: dr)

        for p in data.logo.pieces {
            let pos = splashFloats(p.positions), nrm = splashFloats(p.normals)
            pieces.append(mesh(pos, nrm))
        }
        // The patch: CircleGeometry(DISC_R, 48) laid flat.
        var pp: [Float] = [], pn: [Float] = []
        let seg = 48
        for k in 0..<seg {
            let a0 = Double(k) / Double(seg) * 2 * .pi, a1 = Double(k + 1) / Double(seg) * 2 * .pi
            let r = SPLASH_DISC_R
            pp += [0, 0, 0, Float(r * cos(a0)), 0, Float(-r * sin(a0)), Float(r * cos(a1)), 0, Float(-r * sin(a1))]
            pn += [0, 1, 0, 0, 1, 0, 0, 1, 0]
        }
        patchMesh = mesh(pp, pn)
        // The blob shadow: PlaneGeometry(1, 1) laid flat, its uv riding in the colour.
        let quad: [(Float, Float)] = [(-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)]
        var bp: [Float] = [], bn: [Float] = [], bc: [Float] = []
        for (x, z) in quad { bp += [x, 0, z]; bn += [0, 1, 0]; bc += [x + 0.5, z + 0.5, 0] }
        blobMesh = mesh(bp, bn, bc)
    }

    private func mesh(_ pos: [Float], _ nrm: [Float], _ col: [Float]? = nil, _ fin: [Float]? = nil) -> Mesh {
        func buf(_ a: [Float]) -> MTLBuffer { device.makeBuffer(bytes: a, length: max(4, a.count * 4), options: .storageModeShared)! }
        return Mesh(pos: buf(pos), nrm: buf(nrm), col: col.map(buf), fin: fin.map(buf), count: pos.count / 3)
    }

    /// The taxi and the pools, from the bake. Safe off the main thread (it only builds buffers).
    func attachScene(_ file: SplashSceneFile, skids: SkidMarks) {
        let s = file.scene
        sceneMeshes = s.geometries.map { g in
            mesh(splashFloats(g.positions), splashFloats(g.normals), g.colors.map(splashFloats), g.finish.map(splashFloats))
        }
        sceneDraws = s.draws
        skidIndex = device.makeBuffer(bytes: skids.indices, length: skids.indices.count * 4, options: .storageModeShared)
        let up = [Float](repeating: 0, count: skids.positions.count).enumerated().map { $0.offset % 3 == 1 ? Float(1) : 0 }
        skidNormals = device.makeBuffer(bytes: up, length: up.count * 4, options: .storageModeShared)
        kit = Kit(s.nodes)
    }

    // MARK: - Camera

    /// splash.js `frameCamera`: orthographic, `splashZoom` tall, `DISTANCE` back along the view's
    /// direction from the aim, shaken in the screen plane.
    private func frameU(_ st: SplashDrawState) -> SplashFrameU {
        let v = SPLASH_VIEW
        let zoom = splashZoom(st.aspect)
        var at = splashAim(st.aspect)
        at += v.right * st.shakeRight + v.up * st.shakeUp
        let eye = v.dir * data.consts.DISTANCE + at
        let r = matrixLookAt(eye, at, V3(0, 1, 0))
        let x = V3(r[0], r[1], r[2]), y = V3(r[4], r[5], r[6]), z = V3(r[8], r[9], r[10])
        let view = simd_float4x4(rows: [
            SIMD4(Float(x.x), Float(x.y), Float(x.z), Float(-simd_dot(x, eye))),
            SIMD4(Float(y.x), Float(y.y), Float(y.z), Float(-simd_dot(y, eye))),
            SIMD4(Float(z.x), Float(z.y), Float(z.z), Float(-simd_dot(z, eye))),
            SIMD4(0, 0, 0, 1)])
        let near: Float = 1, far = Float(data.consts.DISTANCE * 2), d = far - near
        let hw = Float(zoom * st.aspect), hh = Float(zoom)
        let proj = simd_float4x4(columns: (SIMD4(1 / hw, 0, 0, 0), SIMD4(0, 1 / hh, 0, 0), SIMD4(0, 0, -1 / d, 0), SIMD4(0, 0, -near / d, 1)))
        var f = SplashFrameU()
        f.viewProj = proj * view
        let sun = data.consts.SUN
        f.sunDir = SIMD4(Float(cos(sun.azimuth) * cos(sun.elevation)), Float(sin(sun.elevation)), Float(sin(sun.azimuth) * cos(sun.elevation)), 0)
        func lin(_ n: String, _ k: Double) -> SIMD4<Float> { let c = data.linear(n) * k; return SIMD4(Float(c.x), Float(c.y), Float(c.z), 0) }
        f.sunColor = lin("sun", sun.intensity)
        f.hemiSky = lin("hemiSky", sun.fill)
        f.hemiGround = lin("hemiGround", sun.fill)
        f.toCamera = SIMD4(Float(v.dir.x), Float(v.dir.y), Float(v.dir.z), 0)
        return f
    }

    private static func normalMatrix(_ m: simd_float4x4) -> simd_float4x4 {
        let m3 = simd_float3x3(SIMD3(m.columns.0.x, m.columns.0.y, m.columns.0.z), SIMD3(m.columns.1.x, m.columns.1.y, m.columns.1.z),
                               SIMD3(m.columns.2.x, m.columns.2.y, m.columns.2.z))
        let n = m3.inverse.transpose
        return simd_float4x4(SIMD4(n.columns.0, 0), SIMD4(n.columns.1, 0), SIMD4(n.columns.2, 0), SIMD4(0, 0, 0, 1))
    }
    private static func compose(_ p: V3, _ q: Q4, _ s: V3) -> simd_float4x4 {
        var m = simd_float4x4(simd_quatf(ix: Float(q.x), iy: Float(q.y), iz: Float(q.z), r: Float(q.w)))
        m.columns.0 *= Float(s.x); m.columns.1 *= Float(s.y); m.columns.2 *= Float(s.z)
        m.columns.3 = SIMD4(Float(p.x), Float(p.y), Float(p.z), 1)
        return m
    }

    // MARK: - Drawing

    private struct Item {
        var mesh: Mesh
        var u: SplashDrawU
        var blend: Int          // 0 opaque, 1 normal, 2 additive
        var write: Bool
        var cull: MTLCullMode
        var order: Float
        var inst: InstanceSet? = nil
        var index: (MTLBuffer, Int)? = nil
        var colors: [Float]? = nil, positions: [Float]? = nil
    }

    private func items(_ st: SplashDrawState) -> [Item] {
        var out: [Item] = []
        // The patch, opaque, under everything (renderOrder 0).
        if st.patch > 0 {
            var u = SplashDrawU()
            u.mode = 4
            let asphalt = data.linear("asphalt"), line = data.linear("laneMark")
            u.color = SIMD4(Float(asphalt.x), Float(asphalt.y), Float(asphalt.z), 1)
            let p = data.proc
            func k(_ n: String) -> Float { Float(p[n] ?? 0) }
            u.a1 = SIMD4(k("crackCell"), k("crackW"), k("crackTone"), k("crackAmt"))
            u.a2 = SIMD4(k("speck"), k("binder"), k("patchAmt"), k("patchTone"))
            u.a3 = SIMD4(k("patchCell"), max(0.25, k("fadePx")), Float(SPLASH_DISC_R), Float(st.patch))
            u.a4 = SIMD4(Float(line.x), Float(line.y), Float(line.z), 0)
            out.append(Item(mesh: patchMesh, u: u, blend: 0, write: true, cull: .none, order: 0))
        }
        // The letters.
        let face = data.linear("splashLogo"), shade = data.linear("splashLogoShade")
        let light = simd_normalize(SIMD3<Float>(0.35, 0.55, 0.75))
        for (i, p) in st.pieces.enumerated() where p.visible && i < pieces.count {
            var u = SplashDrawU()
            u.mode = 3
            u.model = SplashRenderer.compose(p.pos, p.quat, V3(repeating: p.scale))
            u.normalMatrix = SplashRenderer.normalMatrix(u.model)
            u.a1 = SIMD4(Float(face.x), Float(face.y), Float(face.z), 0)
            u.a2 = SIMD4(Float(shade.x), Float(shade.y), Float(shade.z), 0)
            u.a3 = SIMD4(light, 0)
            out.append(Item(mesh: pieces[i], u: u, blend: 0, write: true, cull: .back, order: 0))
        }
        // The blob shadow under the car (renderOrder 1, transparent).
        if let p = st.pose, st.shadowOpacity > 0 {
            let high = min(1, p.y / 12)
            let s = 5.2 * (1 + high * 0.8)
            var u = SplashDrawU()
            u.mode = 5
            u.flags = 1
            u.model = SplashRenderer.compose(V3(p.x, 0.02, p.z), quatEuler(0, p.yaw, 0), V3(s, 1, s * 0.62))
            u.color = SIMD4(1, 1, 1, Float(st.shadowOpacity))
            out.append(Item(mesh: blobMesh, u: u, blend: 1, write: false, cull: .none, order: 1))
        }
        guard let kit, let pools = st.pools else { return out }
        // The taxi (splash.js `pose`): its group's scale *is* the squash (the web's pose overwrites
        // TAXI_SCALE there, so the splash's car is drawn at the sim's size).
        if let taxi = kit.node("taxi") {
            if let p = st.pose {
                taxi.visible = true
                taxi.setPosition(p.x, p.y, p.z)
                taxi.setEuler(p.roll, p.yaw, p.pitch, order: "YXZ")
                taxi.scale = SIMD3(Float(1 + p.squash * 0.5), Float(1 - p.squash), Float(1 + p.squash * 0.5))
            } else { taxi.visible = false }
        }
        // The roof sign's pop (splash.js `poseSign`; Game/TaxiMesh.swift `poseSign`'s writes, less
        // the pulse: the splash draws the lens at the bake's glow).
        if let p = st.sign, let s = kit.node("roofSign"), let pop = kit.children(of: s).first {
            pop.visible = p.shown
            for part in kit.children(of: pop) where part.draw != nil {
                part.visible = p.shown
                part.opacity = Float(p.opacity)
            }
            pop.scale = SIMD3(Float(p.sxz), Float(p.sy), Float(p.sxz))
            pop.position.y = Float(p.y)
            pop.setEuler(0, 0, p.rotZ)
        }
        pools.plume.pose(kit: kit)
        kit.update()
        let sets: [String: InstanceSet] = [
            "dust": pools.dust.set, "sparks": pools.sparks.set, "flames": pools.flames.set,
            "blast-rings": pools.blast.ringMesh.set(), "blast-glows": pools.blast.glowMesh.set(),
            "blast-shards": pools.blast.shardMesh.set(), "blast-tyres": pools.blast.tyreMesh.set(),
            "blast-puffs": pools.blast.puffMesh.set(),
        ]
        for d in sceneDraws {
            let node = kit.nodes[d.node]
            guard node.shown else { continue }
            var u = SplashDrawU()
            u.mode = d.material == "MeshPhongMaterial" ? 1 : d.material == "MeshBasicMaterial" ? 2 : 0
            u.model = node.world
            u.normalMatrix = SplashRenderer.normalMatrix(node.world)
            let c = SIMD3(d.color[0], d.color[1], d.color[2]) * node.tint
            u.color = SIMD4(c, d.opacity * node.opacity)
            u.emissive = SIMD4(d.emissive[0], d.emissive[1], d.emissive[2], 0)
            let m = sceneMeshes[d.geometry]
            if d.vertexColors && m.col != nil { u.flags |= 1 }
            if m.fin != nil { u.flags |= 4 }
            if d.side == 2 { u.flags |= 64 }
            let blend = !d.transparent ? 0 : d.blending == 2 ? 2 : 1
            let cull: MTLCullMode = d.side == 2 ? .none : d.side == 1 ? .front : .back
            var item = Item(mesh: m, u: u, blend: blend, write: d.depthWrite, cull: cull, order: node.renderOrder)
            if node.name == "skid-marks" {
                item.u.flags = 2 | (item.u.flags & 64)
                item.positions = pools.skids.positions
                item.colors = pools.skids.colors
                item.index = (skidIndex!, pools.skids.indices.count)
            } else if d.instanced {
                guard let set = sets[node.name], set.count > 0 else { continue }
                item.u.flags |= 8
                if set.colors.count >= set.count * 3 { item.u.flags |= 16 }
                if set.alphas.count >= set.count { item.u.flags |= 32 }
                item.inst = set
            }
            out.append(item)
        }
        return out
    }

    /// three's order: opaque first, then transparent; each by renderOrder, ties in scene order.
    private func sorted(_ list: [Item]) -> [Item] {
        list.enumerated().sorted { a, b in
            let x = a.element, y = b.element
            if (x.blend == 0) != (y.blend == 0) { return x.blend == 0 }
            if x.order != y.order { return x.order < y.order }
            return a.offset < b.offset
        }.map(\.element)
    }

    private func targets(_ w: Int, _ h: Int) -> (MTLTexture, MTLTexture) {
        if let m = msaa, m.color.width == w, m.color.height == h { return m }
        let cd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: SplashRenderer.colorFormat, width: w, height: h, mipmapped: false)
        cd.textureType = .type2DMultisample
        cd.sampleCount = SplashRenderer.samples
        cd.usage = .renderTarget
        cd.storageMode = .private
        #if os(iOS)
        cd.storageMode = .memoryless
        #endif
        let dd = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: SplashRenderer.depthFormat, width: w, height: h, mipmapped: false)
        dd.textureType = .type2DMultisample
        dd.sampleCount = SplashRenderer.samples
        dd.usage = .renderTarget
        dd.storageMode = cd.storageMode
        let m = (device.makeTexture(descriptor: cd)!, device.makeTexture(descriptor: dd)!)
        msaa = m
        return m
    }

    func encode(_ cb: MTLCommandBuffer, target: MTLTexture, _ st: SplashDrawState) {
        let (color, depth) = targets(target.width, target.height)
        let rp = MTLRenderPassDescriptor()
        rp.colorAttachments[0].texture = color
        rp.colorAttachments[0].resolveTexture = target
        rp.colorAttachments[0].loadAction = .clear
        rp.colorAttachments[0].storeAction = .multisampleResolve
        let void = data.linear("splashVoid")
        let enc = V3(linearToSRGB(void.x), linearToSRGB(void.y), linearToSRGB(void.z))
        rp.colorAttachments[0].clearColor = MTLClearColor(red: enc.x, green: enc.y, blue: enc.z, alpha: 1)
        rp.depthAttachment.texture = depth
        rp.depthAttachment.loadAction = .clear
        rp.depthAttachment.storeAction = .dontCare
        rp.depthAttachment.clearDepth = 1
        let e = cb.makeRenderCommandEncoder(descriptor: rp)!
        e.setFrontFacing(.counterClockwise)
        var f = frameU(st)
        e.setVertexBytes(&f, length: MemoryLayout<SplashFrameU>.stride, index: 7)
        e.setFragmentBytes(&f, length: MemoryLayout<SplashFrameU>.stride, index: 0)
        e.setFragmentBuffer(finishBuffer, offset: 0, index: 2)
        for i in 0..<7 { e.setVertexBuffer(dummy, offset: 0, index: i) }
        for it in sorted(items(st)) {
            e.setRenderPipelineState(it.blend == 0 ? opaquePipe : it.blend == 2 ? addPipe : blendPipe)
            e.setDepthStencilState(it.write ? depthWrite : depthRead)
            e.setCullMode(it.cull)
            var u = it.u
            e.setVertexBytes(&u, length: MemoryLayout<SplashDrawU>.stride, index: 8)
            e.setFragmentBytes(&u, length: MemoryLayout<SplashDrawU>.stride, index: 1)
            if let positions = it.positions, let colors = it.colors, let (index, count) = it.index {
                e.setVertexBuffer(device.makeBuffer(bytes: positions, length: positions.count * 4, options: .storageModeShared), offset: 0, index: 0)
                e.setVertexBuffer(skidNormals, offset: 0, index: 1)
                e.setVertexBuffer(device.makeBuffer(bytes: colors, length: colors.count * 4, options: .storageModeShared), offset: 0, index: 2)
                e.drawIndexedPrimitives(type: .triangle, indexCount: count, indexType: .uint32, indexBuffer: index, indexBufferOffset: 0)
                continue
            }
            e.setVertexBuffer(it.mesh.pos, offset: 0, index: 0)
            e.setVertexBuffer(it.mesh.nrm, offset: 0, index: 1)
            e.setVertexBuffer(it.mesh.col ?? dummy, offset: 0, index: 2)
            e.setVertexBuffer(it.mesh.fin ?? dummy, offset: 0, index: 3)
            var instances = 1
            if let set = it.inst {
                instances = set.count
                e.setVertexBuffer(device.makeBuffer(bytes: set.matrices, length: max(64, set.count * 64), options: .storageModeShared), offset: 0, index: 4)
                if !set.colors.isEmpty { e.setVertexBuffer(device.makeBuffer(bytes: set.colors, length: set.colors.count * 4, options: .storageModeShared), offset: 0, index: 5) }
                if !set.alphas.isEmpty { e.setVertexBuffer(device.makeBuffer(bytes: set.alphas, length: set.alphas.count * 4, options: .storageModeShared), offset: 0, index: 6) }
            }
            e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: it.mesh.count, instanceCount: instances)
            if it.inst != nil { for i in 4...6 { e.setVertexBuffer(dummy, offset: 0, index: i) } }
        }
        e.endEncoding()
    }

    /// One frame to the layer. False when no drawable came back (the layer is not up yet).
    @discardableResult
    func frame(layer: CAMetalLayer, _ st: SplashDrawState, presented: (() -> Void)? = nil) -> Bool {
        guard inFlight.wait(timeout: .now() + 0.1) == .success else { return false }
        guard let drawable = layer.nextDrawable() else { inFlight.signal(); return false }
        let cb = queue.makeCommandBuffer()!
        encode(cb, target: drawable.texture, st)
        cb.present(drawable)
        let sem = inFlight
        cb.addCompletedHandler { _ in
            sem.signal()
            // The GPU is done with it and it is queued for the next vsync: near enough "on screen".
            if let presented { DispatchQueue.main.async(execute: presented) }
        }
        cb.commit()
        return true
    }

    /// The frame as a PNG (`-still` with `-splash <t>`).
    func writeStill(to path: String, width: Int, height: Int, _ st: SplashDrawState) {
        let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: SplashRenderer.colorFormat, width: width, height: height, mipmapped: false)
        td.usage = [.renderTarget, .shaderRead]
        td.storageMode = .private
        let tex = device.makeTexture(descriptor: td)!
        let buf = device.makeBuffer(length: width * height * 4, options: .storageModeShared)!
        let cb = queue.makeCommandBuffer()!
        encode(cb, target: tex, st)
        let b = cb.makeBlitCommandEncoder()!
        b.copy(from: tex, sourceSlice: 0, sourceLevel: 0, sourceOrigin: MTLOrigin(), sourceSize: MTLSize(width: width, height: height, depth: 1),
               to: buf, destinationOffset: 0, destinationBytesPerRow: width * 4, destinationBytesPerImage: width * height * 4)
        b.endEncoding()
        cb.commit()
        cb.waitUntilCompleted()
        let cs = CGColorSpace(name: CGColorSpace.sRGB)!
        let info = CGBitmapInfo(rawValue: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        let ctx = CGContext(data: buf.contents(), width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: cs, bitmapInfo: info.rawValue)!
        #if canImport(UIKit)
        let png = UIImage(cgImage: ctx.makeImage()!).pngData()
        #else
        let png = NSBitmapImageRep(cgImage: ctx.makeImage()!).representation(using: .png, properties: [:])
        #endif
        try? png!.write(to: URL(fileURLWithPath: path))
        print("[splash] still \(path) \(width)x\(height)" + (cb.error.map { " error \($0)" } ?? ""))
    }
}
