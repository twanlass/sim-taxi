// deps: Game/Replay.swift Game/Wreckage.swift Game/Sightline.swift Game/Ejection.swift Game/Windshield.swift Game/Camera.swift
import Foundation

// tools/crashtrace/replay.mjs, line for line.
private let CAP_A = 6
private let CAP_B = 5
private struct Slot { var yaw: Double, s: Double, x: Double, y: Double, z: Double }
private func slotA(_ k: Int, _ f: Int) -> Slot? {
    if k == 1 && (f / 25) % 2 == 1 { return nil }
    let jump = k == 2 ? Double(f / 20) * 4 : 0
    let F = Double(f), K = Double(k)
    return Slot(yaw: 0.05 * F + K, s: 0.5 + 0.1 * K, x: -10 + 0.2 * F + K * 2 + jump, y: 0.3 + 0.01 * K, z: 4 - 0.1 * F - K)
}
private func slotB(_ k: Int, _ f: Int) -> Slot? {
    if (f + k * 7) % 40 < 6 { return nil }
    let F = Double(f), K = Double(k)
    return Slot(yaw: -0.03 * F * (K + 1), s: 0.3 + 0.05 * K, x: 6 - 0.15 * F, y: 1 + jsSin(0.1 * F + K), z: -3 + 0.12 * F + K)
}
private func countA(_ f: Int) -> Int { 3 + (f / 33) % 4 }

private final class TraceCamera: ReplayCamera {
    var events: [J] = []
    var shake = 0.0
    var replayTarget: XZ { XZ(x: 3, z: -2) }
    var replayZoom: Double { 20 }
    func replaySetShake(_ amount: Double) { shake = amount; events.append(.a([.s("shake="), .n(amount)])) }
    func cutTo(_ x: Double, _ z: Double, _ zoom: Double, _ yaw: Double, _ ratio: Double) {
        events.append(.a([.s("cutTo"), .n(x), .n(z), .n(zoom), .n(yaw), .n(ratio)]))
    }
    func kickShake(_ a: Double) { events.append(.a([.s("kick"), .n(a)])) }
    func updateShake(_ dt: Double, _ ratio: Double) { events.append(.a([.s("updateShake"), .n(dt), .n(ratio)])) }
}
private final class TraceScrub: ReplayScrub {
    let log: (J) -> Void
    init(_ log: @escaping (J) -> Void) { self.log = log }
    func seek(_ at: Double?) { log(.a([.s("scrub"), .opt(at)])) }
}

func traceReplay(_ t: TraceOut) {
    let input = t.input()
    // The sightline field as tools/farestate.mjs baked it.
    let root = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: "Data/fares.json"))) as! [String: Any]
    let f = root["field"] as! [String: Any]
    let raw = Data(base64Encoded: f["heights"] as! String)!
    let heights = raw.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
    let d = { (v: Any?) in (v as! NSNumber).doubleValue }
    Sightline.setHeightField(SightField(x0: d(f["x0"]), z0: d(f["z0"]), nx: f["nx"] as! Int, nz: f["nz"] as! Int, cell: d(f["cell"]), heights: heights))

    let camera = TraceCamera()
    var replaying = false
    let poolA = CrashPool("a", CAP_A)
    poolA.setColorAt(0, CV3(1, 1, 1))
    poolA.addAttribute("aAlpha", 1)
    let poolB = CrashPool("b", CAP_B)
    poolB.addAttribute("aAlpha", 1)
    poolB.addAttribute("aFire", 3)
    var poolBIn = false
    let taxi = CrNode(), body = CrNode(), wheel = CrNode(), late = CrNode()
    wheel.position = CV3(1, 0.3, 0.8)
    late.position = CV3(0, 1.2, 0)
    var lateIn = false
    var taxiYaw = 0.0
    let clouds = CrNode()

    let tape = Tape(pools: { poolBIn ? [poolA, poolB] : [poolA] },
                    roots: { lateIn ? [taxi, body, wheel, late] : [taxi, body, wheel] })
    let wreckage = Wreckage()
    let scrub = TraceScrub { camera.events.append($0) }
    let replay = CrashReplay(
        tape: tape, controller: camera, aspect: { 0.6 }, wreckage: wreckage, taxiGroup: taxi,
        overlay: { o in
            switch o {
            case .show: camera.events.append(.a([.s("show"), .s("hidden")])); replaying = true
            case .hide: camera.events.append(.a([.s("hide"), .s("hidden")])); replaying = false
            case .cutFlash: camera.events.append(.a([.s("flash"), .n(REPLAY_FLASH_MS)]))
            }
        },
        onImpact: { k in camera.events.append(.a([.s("impact"), .i(k)])) }, hide: [clouds], scrub: [scrub], lastHold: 1.1,
        heightAt: Sightline.heightAt)

    func put(_ pool: CrashPool, _ k: Int, _ m: Slot?) {
        let o = k * 16
        guard let m else { for e in 0..<16 { pool.matrices[o + e] = 0 }; return }
        let c = cos(m.yaw) * m.s
        let s = sin(m.yaw) * m.s
        let v = [c, 0, -s, 0, 0, m.s, 0, 0, s, 0, c, 0, m.x, m.y, m.z, 1]
        for e in 0..<16 { pool.matrices[o + e] = Float(v[e]) }
    }
    func write(_ f: Int) {
        poolA.count = countA(f)
        for k in 0..<CAP_A {
            put(poolA, k, slotA(k, f))
            poolA.colors![k * 3] = Float(0.5 + 0.01 * Double(k))
            poolA.colors![k * 3 + 1] = Float(Double(f % 50) / 50)
            poolA.colors![k * 3 + 2] = Float(1 - 0.1 * Double(k))
            poolA.extras[0].array[k] = Float(Double((f + k * 9) % 60) / 60)
        }
        for k in 0..<CAP_B {
            put(poolB, k, slotB(k, f))
            poolB.extras[0].array[k] = Float(1 - Double((f + k * 13) % 45) / 45)
            poolB.extras[1].array[k * 3] = Float(k % 2)
            poolB.extras[1].array[k * 3 + 1] = Float(Double(f % 30) / 30)
            poolB.extras[1].array[k * 3 + 2] = Float(0.2 * Double(k))
        }
        let tt = Double(f) / 60
        taxi.position = CV3(-20 + 9 * tt, 0.04 * jsSin(Double(f) * 0.3), 6 - 2 * tt)
        taxiYaw = 0.3 + 0.004 * Double(f)
        taxi.setEuler(0.02 * jsSin(Double(f) * 0.2), taxiYaw, 0, "YXZ")
        wheel.setEuler(-0.4 * Double(f), 0, 0)
        body.visible = f % 17 != 0
    }
    func node(_ n: CrNode) -> J { traceNode(p: n.position, q: n.quaternion, s: n.scale, visible: n.visible) }
    func sample(_ frame: Int, _ extra: [(String, J)] = []) {
        let p = replay.progress()
        let st = tape.stats()
        let span = tape.span()
        let events = camera.events
        camera.events = []
        t.emit(frame, state: .o([
            ("events", .a(events)), ("armed", .b(replay.armed())), ("active", .b(replay.active())),
            ("progress", p.map { .nums([Double($0.shot), $0.u, $0.yaw, $0.from, $0.to]) } ?? .null), ("replaying", .b(replaying)),
            ("clouds", .b(clouds.visible)), ("stats", .o([("tracks", .i(st.tracks)), ("nodes", .i(st.nodes)), ("samples", .i(st.samples))])),
            ("span", span.map { .o([("start", .n($0.start)), ("end", .n($0.end))]) } ?? .null),
        ] + extra), buf: .o([
            ("a", .o([("count", .i(poolA.count)), ("m", .f32(poolA.matrices)), ("c", .f32(poolA.colors!)), ("al", .f32(poolA.extras[0].array))])),
            ("b", .o([("count", .i(poolB.count)), ("m", .f32(poolB.matrices)), ("al", .f32(poolB.extras[0].array)), ("fire", .f32(poolB.extras[1].array))])),
            ("nodes", .a([taxi, body, wheel, late].map(node))),
        ]))
    }

    let colors = input["colors"].list.map { $0.vec3 }
    seedMathRandom(57)
    var frame = 0
    let startEarly = replay.start()
    replay.arm(t0: 0.05, x: 0, z: 0, yaw: 0)
    while frame <= 150 {
        let tt = Double(frame) / 60
        if frame == 50 { poolBIn = true }
        if frame == 70 { taxi.add(late); lateIn = true }
        write(frame)
        if frame == 10 { sample(frame, [("refused", .a([.b(startEarly), .b(replay.start())]))]) }
        if frame == 150 {
            tape.record(tt, true)
            var o = Wreckage.Options()
            o.driftX = 6; o.driftZ = -2; o.spin = 2
            wreckage.take(taxi, o, materials: colors)
            replay.arm(t0: tt, x: taxi.position.x, z: taxi.position.z, yaw: taxiYaw)
        } else { tape.record(tt) }
        if frame % 5 == 0 { sample(frame) }
        frame += 1
    }
    while frame <= 170 {
        write(frame)
        wreckage.update(1.0 / 60)
        tape.record(Double(frame) / 60)
        frame += 1
    }
    sample(frame, [("started", .b(replay.start()))])
    var wall = 0
    while replay.active() && wall < 2000 {
        wall += 1
        let more = replay.update(wall % 7 == 0 ? 1.0 / 30 : wall % 11 == 0 ? 0.004 : 1.0 / 60)
        sample(1000 + wall, [("more", .b(more))])
    }
    tape.reset()
    for k in 0...60 { write(frame); tape.record(Double(frame) / 60, k == 60); frame += 1 }
    replay.arm(t0: Double(frame - 1) / 60, x: taxi.position.x, z: taxi.position.z, yaw: taxiYaw)
    for _ in 0..<10 { write(frame); tape.record(Double(frame) / 60); frame += 1 }
    sample(3000, [("started", .b(replay.start()))])
    var k = 1
    while replay.active() && k < 400 {
        replay.update(1.0 / 60)
        if let p = replay.progress(), p.shot == 1, p.u > -0.1 { replay.skip(); sample(3000 + k, [("skipped", .b(true))]); break }
        if k % 4 == 0 { sample(3000 + k) }
        k += 1
    }
    replay.reset()
    sample(4000, [("armedAfterReset", .b(replay.armed()))])
}
