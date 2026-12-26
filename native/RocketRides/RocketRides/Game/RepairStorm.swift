import Foundation
import simd

// game/repairstorm.js: the repair on the garage's lift. The taxi whirls up into a cloud of dust, tools fly out
// of it, and it comes round out of the cloud mended. The meshes are the kit's `garage-storm`
// (geometry/repairstorm.js); GarageRoom.swift plays it.
//
// `at(t)` says what it looks like `t` seconds in, so it can be cut short anywhere: `cut()` blows away whatever
// cloud there is. Only the thrown tools and the swirl of the dust keep anything of their own.

final class RepairStorm {
    static let poolName = "garage-storm-lumps"
    static let LUMPS = 74
    /// Seconds winding up, going round flat out, and easing down onto the resting angle; the mending is hidden at `MEND`.
    static let UP = 0.4, HOLD = 1.35, DOWN = 1.25, MEND = 1.0, LAPS = 8.0
    static let TIME = UP + HOLD + DOWN
    private static let HIDES = 0.55, CLEARS = 0.4, EVERY = 0.095, GRAVITY = 12.5
    private static let SIDES = [-1, 0.55, -0.35, 1, 0.1, -0.75, 0.8]
    /// geometry/repairstorm.js `TOOLS`: each one's name and how big it is drawn.
    private static let TOOLS = [("wrench", 1.4), ("hammer", 1.35), ("driver", 1.35), ("nut", 1.35), ("cone", 1.35),
                                ("spanner", 1.1), ("spring", 1.35), ("wheel", 1.1)]
    /// palette.js `GARAGE_ROOM.stormTop`, `stormFoot`.
    private static let TOP = CM.color(0xE2CDAE), FOOT = CM.color(0x9A8D92)

    /// `whirlAt`: the lift's turn `t` seconds in, as a share of the whole way round it goes, and its speed as a share of flat out.
    static func whirl(_ t: Double) -> (turn: Double, speed: Double) {
        let left = max(0, 1 - max(0, t - UP - HOLD) / DOWN)
        let gone = t < UP ? (t * t) / (2 * UP) : UP / 2 + min(HOLD, t - UP) + (DOWN / 3) * (1 - left * left * left)
        return (gone / (UP / 2 + HOLD + DOWN / 3), t < UP ? t / UP : left * left)
    }
    /// `stormAt`: how thick the cloud is, how far it has blown out, and how much of the taxi is a smear.
    static func at(_ t: Double) -> (cloud: Double, out: Double, blur: Double) {
        let d = max(0, t - UP - HOLD), out = CM.clamp((d - 0.02) / 0.8, 0, 1)
        let u = CM.clamp((t - 0.16) / 0.4, 0, 1) - 1
        return (out == 1 ? 0 : 1 + 2.7 * u * u * u + 1.7 * u * u, out, CM.clamp((whirl(t).speed - 0.32) / 0.3, 0, 1))
    }

    /// Where each lump of the cloud goes round.
    private struct Bit { var a, y, r, size, phase, speed, late, tilt: Double }
    private var bits: [Bit] = (0..<LUMPS).map { i in
        func q(_ n: Double) -> Double {
            let x = sin(Double(i) * 12.9 + n * 78.2) * 43758.5
            return x - x.rounded(.down)
        }
        let y = -0.35 + (2.75 * Double(i)) / Double(LUMPS)
        let r = (1.05 + 1.15 * q(1).squareRoot()) * (1 - (0.34 * max(0, y - 1)) / 1.4)
        return Bit(a: Double(i) * 2.39996, y: y, r: r, size: 0.42 + 0.34 * q(2), phase: q(3) * 7,
                   speed: 6 + 5 * q(4), late: q(5), tilt: (q(6) - 0.5) * 1.2)
    }
    private struct Tool { let node: KitNode, size: Double; var t = 9.0, life = 1.0, p = V3(0, 0, 0), v = V3(0, 0, 0), w = V3(0, 0, 0), turn = V3(0, 0, 0) }
    private var tools: [Tool]
    private let group: KitNode, core: [KitNode], halo: [KitNode], lumps: KitNode, depth: KitNode, lines: [KitNode]
    private var spins: [Double]
    private var round = (core: 0.0, halo: 0.0)

    private(set) var now = (cloud: 0.0, out: 0.0, blur: 0.0)
    private(set) var set = InstanceSet()
    private var speed = 0.0, cutting = 0.0, clock = 0.0, next = 0.0, thrown = 0
    /// Toward the camera, and the way a thing turns to face it.
    private let view: V3, face: Q4
    private let rand: () -> Double

    /// Nil from a kit baked before it.
    init?(kit: Kit, view: V3, rand: @escaping () -> Double) {
        func part(_ name: String) -> KitNode? { kit.node("garage-storm-\(name)") }
        guard let group = kit.node("garage-storm"), let paint = part("paint"), let trim = part("trim"), let halo = part("halo"),
              let haloTrim = part("halo-trim"), let lumps = part("lumps"), let depth = part("depth") else { return nil }
        self.group = group; self.lumps = lumps; self.depth = depth
        core = [paint, trim]
        self.halo = [halo, haloTrim]
        lines = (0..<4).compactMap { part("line-\($0)") }
        spins = lines.map { _ in 0 }
        tools = RepairStorm.TOOLS.compactMap { name, size in part(name).map { Tool(node: $0, size: size) } }
        self.view = view; self.rand = rand
        let x = v3Normalize(v3Cross(V3(0, 1, 0), view))
        face = quatFromRotationMatrix(makeBasis(x, v3Cross(view, x), view))
        // Seen through, so the bake has it out of the shadows; the web's casts all the same.
        for n in core { n.castShadow = true }
        set.count = RepairStorm.LUMPS
        clear()
        group.visible = false
    }

    var hidesTaxi: Bool { now.blur > RepairStorm.HIDES }
    func open(_ isOpen: Bool) {
        clear()
        group.visible = isOpen
    }
    /// It is `t` seconds in, with the taxi turning at `rate` radians a second.
    func show(_ t: Double, _ rate: Double) {
        now = RepairStorm.at(t)
        speed = rate
        cutting = 0
    }
    /// Blow away what there is of it. `puff` starts from a whole cloud: all there is with motion turned down.
    func cut(puff: Bool = false) {
        if puff { now.cloud = 1; now.out = 0 }
        now.blur = 0
        speed = 4
        cutting = now.cloud > 0 ? RepairStorm.CLEARS : 0
    }
    /// Nothing left in the air.
    func clear() {
        now = (0, 0, 0)
        cutting = 0
        for i in tools.indices { tools[i].t = tools[i].life; tools[i].node.visible = false }
        for n in core + halo + lines + [lumps, depth] { n.visible = false }
    }

    /// After the room has moved: `h` is the lift's height and `coat` the taxi's color.
    func update(_ dt: Double, h: Double, coat: V3) {
        if cutting > 0 {
            now.out += (dt / cutting) * (1 - now.out)
            cutting -= dt
            if cutting <= 0 { now.cloud = 0; now.out = 0 }
        }
        clock += dt
        // Dust and lines go the taxi's way round at their own pace, until it slows below that; then they slow with it.
        let pace = min(1, speed / 8), seen = min(1, now.blur * 1.6)
        round.core += dt * pace * 5.2
        round.halo += dt * pace * 8.4
        for (nodes, turn) in [(core, round.core), (halo, round.halo)] {
            for n in nodes {
                n.visible = seen > 0.001
                n.opacity = Float(seen)
                n.setEuler(0.05 * sin(clock * 21), turn, 0.05 * cos(clock * 17))
                n.position.y = Float(h + 0.06 * sin(clock * 33))
            }
            nodes[0].materialColor = SIMD3(Float(coat.x), Float(coat.y), Float(coat.z))
        }

        lumps.visible = now.cloud > 0.001
        depth.visible = lumps.visible
        if lumps.visible {
            let wide = max(0.001, now.cloud * (1 - now.out))
            depth.position = SIMD3(0, Float(h + 1.05), 0)
            depth.scale = SIMD3(Float(1.95 * wide), Float(1.5 * wide), Float(1.95 * wide))
            swirl(dt, h)
        }
        for (i, n) in lines.enumerated() {
            spins[i] += min(13 + Double(i) * 2.5, speed) * dt
            n.setEuler(0, spins[i], 0)
            n.position.y = Float(h)
            let level = 0.55 * min(1, now.cloud) * (1 - now.out)
            n.opacity = Float(level)
            n.visible = level > 0.01
        }
        if now.cloud > 0.6 && now.out < 0.15 && cutting <= 0 {
            next -= dt
            if next <= 0 { next = RepairStorm.EVERY; fling(h) }
        }
        fly(dt)
    }

    private func swirl(_ dt: Double, _ h: Double) {
        let o = now.out
        var drawn: [(z: Double, m: M4, tint: V3)] = []
        drawn.reserveCapacity(bits.count)
        for i in bits.indices {
            bits[i].a -= min(bits[i].speed, speed) * dt
            let b = bits[i]
            let r = b.r * (0.35 + 0.65 * min(1, now.cloud)) * (1 + 0.5 * o) + 0.16 * sin(clock * 11 + b.phase)
            let beat = 0.86 + 0.24 * sin(clock * 14 + b.phase * 3)
            let size = b.size * now.cloud * beat * max(0, 1 - max(0, o * 1.5 - 0.5 * b.late))
            let y = b.y + 0.13 * sin(clock * 9 + b.phase) + o * 0.5
            let p = V3(cos(b.a) * r, h + y, sin(b.a) * r)
            let tilt = multiplyQuaternions(face, axisAngle(V3(0, 0, 1), b.tilt + 0.25 * sin(clock * 5 + b.phase)))
            let up = CM.clamp((y + 0.3) / 1.9, 0, 1)
            let tint = RepairStorm.FOOT + (RepairStorm.TOP - RepairStorm.FOOT) * up
            drawn.append((v3Dot(p, view), compose(p, tilt, V3(repeating: max(0.0001, size * 1.3))), tint))
        }
        // Far to near, since they are seen through.
        drawn.sort { $0.z < $1.z }
        for (i, d) in drawn.enumerated() { set.put(i, d.m); set.paint(i, d.tint) }
    }
    private func v3Dot(_ a: V3, _ b: V3) -> Double { a.x * b.x + a.y * b.y + a.z * b.z }

    private func fling(_ h: Double) {
        guard !tools.isEmpty else { return }
        let i = thrown % tools.count
        if tools[i].t < tools[i].life { return }
        let a = 0.54 + RepairStorm.SIDES[thrown % RepairStorm.SIDES.count] * 1.35
        thrown += 1
        let x = sin(a), z = cos(a)
        tools[i].p = V3(x * 1.5, h + 1.3 + rand() * 0.7, z * 1.5)
        tools[i].turn = V3(0, 0, 0)
        // Outward, and off along the way the taxi is turning.
        let vx = x * (2.3 + rand()) + z * 1.1, vy = 4.4 + rand() * 1.6
        tools[i].v = V3(vx, vy, z * 1.6 - x * 1.1)
        let wx = (rand() - 0.5) * 18, wy = (rand() - 0.5) * 18
        tools[i].w = V3(wx, wy, 7 + (rand() - 0.5) * 10)
        tools[i].t = 0
        tools[i].life = 0.78 + rand() * 0.16
    }
    private func fly(_ dt: Double) {
        for i in tools.indices {
            if tools[i].t < tools[i].life {
                tools[i].t += dt
                tools[i].v.y -= RepairStorm.GRAVITY * dt
                tools[i].p += tools[i].v * dt
                tools[i].turn += tools[i].w * dt
                let o = tools[i], u = o.t / o.life
                o.node.setPosition(o.p.x, o.p.y, o.p.z)
                o.node.setEuler(o.turn.x, o.turn.y, o.turn.z)
                o.node.setScale(o.size * max(0.001, min(1, min(u * 6, (1 - u) * 5))))
            }
            tools[i].node.visible = tools[i].t < tools[i].life
        }
    }
}
