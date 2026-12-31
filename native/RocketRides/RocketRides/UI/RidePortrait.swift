// src/game/ridechip.js: who is aboard, live, right of the stick. The rider's own figure (Game/BlockPerson.swift, in the
// look they stood on the kerb in) cropped to the head and shoulders over a disc in the color their drop-off wears, all of
// a group in one wider frame. They look about, lean into corners, throw their arms up in the air and on Loco, and
// flinch at a hit. Its lights are its own and never change, so the face reads at midnight.
//
// It has a small CAMetalLayer of its own, with its own pipelines (Render/RidePortrait.metal), at 30 Hz and only while
// somebody is aboard: the city's renderer has no second camera to put it in, and a baked sheet (UI/CargoSpin.swift)
// cannot answer the driving. `-riderchip classic`, and `-people classic`, keep the flat glyph.
import Metal
import QuartzCore
import simd
import SwiftUI
import UIKit

enum RidePortrait {
    static let on = UserDefaults.standard.string(forKey: "riderchip") != "classic" && !PEOPLE_CLASSIC

    /// The frame inside the disc's black line by how many are in it, and the crop's room over and beside it: the web's.
    static let DISC: CGFloat = 52, WIDTHS: [CGFloat] = [52, 76, 94], RISE: CGFloat = 12, SPARE: CGFloat = 38, SIDE: CGFloat = 9
    static let TALL = DISC + RISE + SPARE
    static let BORDER: CGFloat = 2, LINE = 1.6, ENTER = 0.45
    /// Getting out: up by HOP of the frame, gone below it, and the disc closing on its own middle from before they are out.
    static let EXIT = 0.66, EXIT_UP = 0.17, EXIT_DOWN = 0.33, EXIT_CLOSE = 0.3, HOP = 0.26, OUT = 1.5
    /// How far a rider getting out is over their seat, in frames, `t` seconds in.
    static func exitLift(_ t: Double) -> Double {
        if t < EXIT_UP { return HOP * sin(max(0, t / EXIT_UP) * .pi / 2) }
        let k = min(1, (t - EXIT_UP) / EXIT_DOWN)
        return HOP - (HOP + OUT) * k * k
    }
    /// The disc's size as it closes: a small swell, then nothing.
    static func exitDisc(_ t: Double) -> Double {
        let k = blockClamp((t - EXIT_CLOSE) / (EXIT - EXIT_CLOSE))
        return 1 - k * k * (2.7 * k - 1.7)
    }
    static func width(_ count: Int) -> CGFloat { WIDTHS[min(3, max(1, count)) - 1] }
    /// Where each of a group stands, back to front: across, up, in the crop's own half-heights.
    static let SPOTS: [[(x: Double, y: Double)]] = [
        [(0, 0)],
        [(0.42, 0.02), (-0.46, -0.08)],
        [(0.7, 0.04), (-0.7, 0.04), (0, -0.12)],
    ]

    /// What the taxi is doing to them, each 0 to 1 but `turn`, which is -1 to 1.
    struct Feel { var turn = 0.0, loco = 0.0, air = 0.0, hit = 0.0 }

    private static let GLANCES = [0, 0.6, 0.6, 0, -0.55, 0, 0, -0.6, 0.35]

    /// A rider in the back seat (`ridePose`). `t` is their own clock.
    static func pose(_ t: Double, _ f: Feel) -> BlockPose {
        let step = Int((t / 1.3).rounded(.down))
        let look = blockLerp(GLANCES[(step + 8) % 9], GLANCES[step % 9], blockEase(t.truncatingRemainder(dividingBy: 1.3) * 5))
        let road = sin(t * 11) * (0.012 + 0.03 * f.loco)
        let thrill = max(f.air, f.loco)
        let seated = BlockPose.with { p in
            p.y = road; p.sq = road * 0.7; p.sd = 0.05 * sin(t * 1.1) - 0.2 * f.turn; p.ln = 0.03 - 0.12 * f.loco
            p.hy = look * (1 - thrill); p.hr = 0.07 * sin(t * 0.9) - 0.2 * f.turn; p.hp = -0.04 + 0.05 * sin(t * 2.3)
            p.open = 1 + 0.2 * thrill
        }
        let shake = sin(t * 19) * 0.07
        var whee = seated
        whee.y += 0.12 * f.air; whee.sq = 0.08 * f.air + road; whee.hp = -0.2
        whee.Rx = 0.04 + shake; whee.Ry = 0.92; whee.Rz = 0.1
        whee.Lx = 0.04 - shake; whee.Ly = 0.92; whee.Lz = 0.1
        var p = BlockPose.mix(seated, whee, blockEase(thrill))
        p.ln += 0.4 * f.hit
        p.hp += 0.35 * f.hit * sin(t * 30)
        p.hr += 0.16 * f.hit * sin(t * 37)
        // Hips go the other way, so the lean tips the head without carrying it out of the frame.
        p.hx += 0.75 * p.sd
        p.mad = f.hit > 0.15 ? 1 : 0
        return p
    }
}

/// Who is aboard and how the ride feels, moved on by the game's frame (UI/GameBridge.swift) and read by the view's.
final class RidePortraitLive {
    private(set) var looks: [PersonLook] = []
    private(set) var feel = RidePortrait.Feel()
    /// When they got in.
    private(set) var since = 0.0
    /// When they got out, until somebody else gets in, and whether the outro is over.
    private(set) var leftAt: Double?
    var gone: Bool { leftAt.map { CACurrentMediaTime() - $0 >= RidePortrait.EXIT || UIAccessibility.isReduceMotionEnabled } ?? looks.isEmpty }
    private var last = 0.0
    private var yaw: Double?, hp: Double?

    /// `looks` is empty with the seat empty.
    func feed(_ next: [PersonLook], yaw at: Double, speed: Double, loco: Bool, air: Double, hp left: Double) {
        let now = CACurrentMediaTime()
        // The last of them stay in the frame for the outro.
        if next.isEmpty {
            if yaw != nil { leftAt = now }
            yaw = nil
            return
        }
        if yaw == nil { since = now; leftAt = nil; feel = .init(); hp = nil; last = now - 1.0 / 60 }
        looks = next
        let dt = min(0.1, now - last)
        last = now
        guard dt > 0 else { return }
        var spun = yaw.map { at - $0 } ?? 0
        spun -= (spun / (2 * .pi)).rounded() * 2 * .pi
        yaw = at
        // A corner at 12 units a second and a quarter turn in 0.6 s throws them all the way over.
        feel.turn += (blockClamp(spun / dt * speed / 30, -1, 1) - feel.turn) * min(1, dt * 7)
        feel.loco += ((loco ? 1 : 0) - feel.loco) * min(1, dt * 6)
        feel.air += ((air > 0.15 ? 1 : 0) - feel.air) * min(1, dt * 12)
        feel.hit = hp.map { left < $0 } ?? false ? 1 : max(0, feel.hit - dt * 1.4)
        hp = left
    }
}

/// The device, the pipelines and three figures, made once.
final class RidePortraitRenderer {
    static let shared = RidePortraitRenderer()
    static let SAMPLES = 4

    let device: MTLDevice
    private let queue: MTLCommandQueue
    private let paint: MTLRenderPipelineState, line: MTLRenderPipelineState
    private let depthOn: MTLDepthStencilState, depthOff: MTLDepthStencilState
    private var color: MTLTexture?, depth: MTLTexture?
    private let people = (0..<3).map { _ in Person(look: castLook("suit")) }

    /// The shader's `PortraitView`.
    private struct View {
        var view: simd_float4x4
        var scale: SIMD2<Float>, centre: SIMD2<Float>, line: SIMD2<Float>
        var drop: Float, across: Float
    }
    /// How a crew sits in the frame, worked out as they get in (`dress`).
    private struct Seat { var person: Person, x: Double, home: Double, drop: Double, seed: Double }
    private var seats: [Seat] = []
    private var dressed: [PersonLook] = []
    private var half = 1.0

    private init?() {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue(), let library = device.makeDefaultLibrary() else { return nil }
        self.device = device
        self.queue = queue
        func pipeline(_ v: String, _ f: String) -> MTLRenderPipelineState? {
            let d = MTLRenderPipelineDescriptor()
            d.vertexFunction = library.makeFunction(name: v)
            d.fragmentFunction = library.makeFunction(name: f)
            d.colorAttachments[0].pixelFormat = .bgra8Unorm_srgb
            d.depthAttachmentPixelFormat = .depth32Float
            d.rasterSampleCount = RidePortraitRenderer.SAMPLES
            return try? device.makeRenderPipelineState(descriptor: d)
        }
        func depth(_ on: Bool) -> MTLDepthStencilState? {
            let d = MTLDepthStencilDescriptor()
            d.depthCompareFunction = on ? .less : .always
            d.isDepthWriteEnabled = on
            return device.makeDepthStencilState(descriptor: d)
        }
        guard let paint = pipeline("vs_portrait", "fs_portrait"), let line = pipeline("vs_portrait_line", "fs_portrait_line"),
              let on = depth(true), let off = depth(false) else { return nil }
        self.paint = paint
        self.line = line
        depthOn = on
        depthOff = off
    }

    /// How far a look's head, hair and hat reach over the neck and to the side of it.
    private func headSize(_ look: PersonLook) -> (up: Double, out: Double) {
        var up = look.dims.headHeight, out = 0.0
        let g = look.geometry
        for s in g.spans where s.bone == BlockBone.head.rawValue {
            for p in g.positions[s.from..<s.to] { up = max(up, Double(p.y)); out = max(out, abs(Double(p.x))) }
        }
        return (up, out)
    }

    /// Dress the seats, and fit the crop to the tallest hat aboard: from just under the shoulders to a hair over it.
    private func dress(_ looks: [PersonLook]) {
        dressed = looks
        let count = min(3, looks.count), heads = looks.prefix(count).map(headSize)
        let high = heads.map(\.up).max()! + 0.16
        // On their own, a wide head (the TV, the toaster) has to clear the disc's sides as well.
        half = max(0.74, ((count > 1 ? 0.5 : 0.42) + high) / 2, count > 1 ? 0 : heads[0].out * 1.45)
        seats = RidePortrait.SPOTS[count - 1].enumerated().map { k, spot in
            // The leader is the one in front.
            let look = looks[count - 1 - k], D = look.dims
            people[k].setLook(look)
            return Seat(person: people[k], x: spot.x * half, home: half - high + spot.y * half - (D.hipY + D.torso), drop: 2 * half, seed: Double(k) * 2.9)
        }
    }

    /// A touch above and to one side of the face, near enough head on to meet the eyes.
    private static let camera: simd_float4x4 = {
        let z = simd_normalize(SIMD3<Float>(4, 3.2, 20)), x = simd_normalize(simd_cross(SIMD3<Float>(0, 1, 0), z)), y = simd_cross(z, x)
        return simd_float4x4(rows: [SIMD4(x, 0), SIMD4(y, 0), SIMD4(z, 0), SIMD4(0, 0, 0, 1)])
    }()

    private func target(_ format: MTLPixelFormat, _ w: Int, _ h: Int) -> MTLTexture? {
        let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: format, width: w, height: h, mipmapped: false)
        d.textureType = .type2DMultisample
        d.sampleCount = RidePortraitRenderer.SAMPLES
        d.usage = .renderTarget
        #if targetEnvironment(simulator)
        d.storageMode = .private
        #else
        d.storageMode = .memoryless
        #endif
        return device.makeTexture(descriptor: d)
    }

    func frame(_ layer: CAMetalLayer, _ live: RidePortraitLive) {
        let looks = live.looks
        guard !looks.isEmpty, layer.drawableSize.width > 0 else { return }
        if looks.count != dressed.count || zip(looks, dressed).contains(where: { $0 !== $1 }) { dress(looks) }
        guard let drawable = layer.nextDrawable(), let commands = queue.makeCommandBuffer() else { return }
        let w = drawable.texture.width, h = drawable.texture.height
        if color?.width != w || color?.height != h { color = target(.bgra8Unorm_srgb, w, h); depth = target(.depth32Float, w, h) }
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = color
        pass.colorAttachments[0].resolveTexture = drawable.texture
        pass.colorAttachments[0].loadAction = .clear
        pass.colorAttachments[0].storeAction = .multisampleResolve
        pass.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0)
        pass.depthAttachment.texture = depth
        pass.depthAttachment.loadAction = .clear
        pass.depthAttachment.storeAction = .dontCare
        pass.depthAttachment.clearDepth = 1
        guard let encoder = commands.makeRenderCommandEncoder(descriptor: pass) else { return }

        let now = CACurrentMediaTime(), feel = live.feel
        // Points across the canvas, and figure units to a clip unit each way.
        let tall = Double(RidePortrait.TALL), full = tall * Double(w) / Double(h), crop = Double(RidePortrait.DISC + RidePortrait.RISE)
        let wide = half * full / crop, top = half * (1 + 2 * Double(RidePortrait.SPARE) / crop)
        // Pulled back while their arms are up, or the crop loses the hands: further for a group, whose outer arms are wider.
        let zoom = 1 - (seats.count > 1 ? 0.36 : 0.27) * blockEase(max(feel.loco, feel.air))
        var view = View(view: RidePortraitRenderer.camera, scale: SIMD2(Float(zoom / wide), Float(2 * zoom / (top + half))),
                        centre: SIMD2(0, Float((top - half) / 2)),
                        line: SIMD2(Float(2 * RidePortrait.LINE / full), Float(2 * RidePortrait.LINE / tall)), drop: 0, across: 0)
        for (k, seat) in seats.enumerated() {
            guard let body = seat.person.body else { continue }
            body.solve(RidePortrait.pose(now + seat.seed, feel))
            body.finish()
            var g = DynamicGeometry()
            body.skin(matrix_identity_float4x4, into: &g)
            let count = g.positions.count / 3
            guard let vertices = device.makeBuffer(length: count * 36), let indices = device.makeBuffer(bytes: g.indices, length: g.indices.count * 4) else { continue }
            let out = vertices.contents().bindMemory(to: Float.self, capacity: count * 9)
            for i in 0..<count {
                for a in 0..<3 {
                    out[i * 9 + a] = g.positions[i * 3 + a]
                    out[i * 9 + 3 + a] = g.normals[i * 3 + a]
                    out[i * 9 + 6 + a] = g.colors[i * 3 + a]
                }
            }
            let up = blockOver(((now - live.since) - Double(k) * 0.09) / RidePortrait.ENTER)
            view.across = Float(seat.x)
            // Reduced motion has no outro: they stay put while the view fades.
            var lift = 0.0
            if let out = live.leftAt, !UIAccessibility.isReduceMotionEnabled { lift = RidePortrait.exitLift(now - out - Double(k) * 0.04) }
            view.drop = Float(seat.home - seat.drop * (1 - up - lift))
            // Each has a third of the depth to themselves, the ones behind the far third.
            let near = Double(seats.count - 1 - k) / 3
            encoder.setViewport(MTLViewport(originX: 0, originY: 0, width: Double(w), height: Double(h), znear: near, zfar: near + 1.0 / 3))
            encoder.setVertexBuffer(vertices, offset: 0, index: 0)
            encoder.setVertexBytes(&view, length: MemoryLayout<View>.stride, index: 1)
            encoder.setRenderPipelineState(line)
            encoder.setDepthStencilState(depthOff)
            encoder.drawIndexedPrimitives(type: .triangle, indexCount: g.indices.count, indexType: .uint32, indexBuffer: indices, indexBufferOffset: 0, instanceCount: 8)
            encoder.setRenderPipelineState(paint)
            encoder.setDepthStencilState(depthOn)
            encoder.drawIndexedPrimitives(type: .triangle, indexCount: g.indices.count, indexType: .uint32, indexBuffer: indices, indexBufferOffset: 0)
        }
        encoder.endEncoding()
        commands.present(drawable)
        commands.commit()
    }
}

private final class RidePortraitUIView: UIView {
    override class var layerClass: AnyClass { CAMetalLayer.self }
    private var metalLayer: CAMetalLayer { layer as! CAMetalLayer }
    private var link: CADisplayLink?
    var live: RidePortraitLive?

    override init(frame: CGRect) {
        super.init(frame: frame)
        metalLayer.device = RidePortraitRenderer.shared?.device
        metalLayer.pixelFormat = .bgra8Unorm_srgb
        metalLayer.isOpaque = false
        metalLayer.contentsScale = UIScreen.main.scale
        isUserInteractionEnabled = false
    }
    required init?(coder: NSCoder) { fatalError() }

    /// The link holds its target, so it runs only while the view is in a window.
    override func didMoveToWindow() {
        super.didMoveToWindow()
        link?.invalidate()
        link = nil
        guard window != nil else { return }
        let next = CADisplayLink(target: self, selector: #selector(step))
        next.preferredFrameRateRange = CAFrameRateRange(minimum: 24, maximum: 30, preferred: 30)
        next.add(to: .main, forMode: .common)
        link = next
        quick = false
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        let s = metalLayer.contentsScale
        metalLayer.drawableSize = CGSize(width: (bounds.width * s).rounded(), height: (bounds.height * s).rounded())
    }
    /// 30 Hz for the ride, 60 for getting in and out, whose hops are a handful of frames.
    private var quick = false
    @objc private func step() {
        guard let live else { return }
        let hop = live.leftAt != nil || CACurrentMediaTime() - live.since < RidePortrait.ENTER + 0.2
        if hop != quick {
            quick = hop
            link?.preferredFrameRateRange = hop ? CAFrameRateRange(minimum: 30, maximum: 60, preferred: 60) : CAFrameRateRange(minimum: 24, maximum: 30, preferred: 30)
        }
        RidePortraitRenderer.shared?.frame(metalLayer, live)
    }
}

private struct RidePortraitCanvas: UIViewRepresentable {
    var live: RidePortraitLive
    func makeUIView(context: Context) -> RidePortraitUIView {
        let v = RidePortraitUIView(frame: .zero)
        v.live = live
        return v
    }
    func updateUIView(_ v: RidePortraitUIView, context: Context) { v.live = live }
}

/// The disc, and the riders over it: cropped by its lower half, clear of it above.
struct RidePortraitView: View {
    var live: RidePortraitLive
    var count: Int
    var color: Color
    /// When they got out: the disc closes on its own middle, riders and all.
    var leftAt: Double?

    var body: some View {
        TimelineView(.animation(minimumInterval: nil, paused: leftAt == nil)) { tick in
            let t = out(tick.date)
            portrait(t.map { max(0, RidePortrait.exitLift($0)) * Double(RidePortrait.DISC + RidePortrait.RISE) } ?? 0)
                .scaleEffect(max(0.001, t.map(RidePortrait.exitDisc) ?? 1))
        }
    }
    private func out(_: Date) -> Double? { leftAt.map { CACurrentMediaTime() - $0 } }

    private func portrait(_ lift: Double) -> some View {
        let w = RidePortrait.width(count), b = RidePortrait.BORDER
        return ZStack(alignment: .bottom) {
            Capsule().fill(.black).frame(width: w + b * 2, height: RidePortrait.DISC + b * 2)
                // The disc's alone: a shadow under the riders would be worked out again for every frame they draw.
                .shadow(color: Color(rgb: 20, 40, 55, 0.65), radius: 3, x: 0, y: 2)
            Capsule().fill(color).frame(width: w, height: RidePortrait.DISC).padding(.bottom, b)
            RidePortraitCanvas(live: live)
                .frame(width: w + RidePortrait.SIDE * 2, height: RidePortrait.TALL)
                .clipShape(Crop(lift: CGFloat(lift)))
                .padding(.bottom, b)
        }
        .frame(width: w + b * 2, height: RidePortrait.DISC + b * 2, alignment: .bottom)
    }

    /// Open above the disc's middle, its own edge below. `lift` higher while they hop, or their elbows clear the edge with them.
    private struct Crop: Shape {
        var lift: CGFloat
        func path(in r: CGRect) -> Path {
            let R = RidePortrait.DISC / 2, x0 = r.minX + RidePortrait.SIDE, x1 = r.maxX - RidePortrait.SIDE, y = r.maxY - R
            var p = Path()
            p.move(to: CGPoint(x: r.minX, y: r.minY))
            p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
            p.addLine(to: CGPoint(x: r.maxX, y: y - lift))
            p.addLine(to: CGPoint(x: x1, y: y - lift))
            p.addLine(to: CGPoint(x: x1, y: y))
            p.addArc(center: CGPoint(x: x1 - R, y: y), radius: R, startAngle: .degrees(0), endAngle: .degrees(90), clockwise: false)
            p.addLine(to: CGPoint(x: x0 + R, y: r.maxY))
            p.addArc(center: CGPoint(x: x0 + R, y: y), radius: R, startAngle: .degrees(90), endAngle: .degrees(180), clockwise: false)
            p.addLine(to: CGPoint(x: x0, y: y - lift))
            p.addLine(to: CGPoint(x: r.minX, y: y - lift))
            p.closeSubpath()
            return p
        }
    }
}
