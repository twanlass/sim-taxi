// deps: Game/Highlights.swift Game/Replay.swift Game/Wreckage.swift Game/Sightline.swift Game/Ejection.swift Game/Windshield.swift Game/Camera.swift
import Foundation

// tools/crashtrace/highlights.mjs, line for line.
private final class ReelTraceCamera: ReelCamera {
    var events: [J] = []
    var replayTarget: XZ { XZ(x: 3, z: -2) }
    var replayZoom: Double { 20 }
    func viewZoom() -> Double { 26 }
    func replaySetShake(_ amount: Double) { events.append(.a([.s("shake="), .n(amount)])) }
    func cutTo(_ x: Double, _ z: Double, _ zoom: Double, _ yaw: Double, _ ratio: Double) { cutTo(x, z, zoom, yaw, ratio, pitch: nil) }
    func cutTo(_ x: Double, _ z: Double, _ zoom: Double, _ yaw: Double, _ ratio: Double, pitch: Double?) {
        events.append(.a([.s("cutTo"), .n(x), .n(z), .n(zoom), .n(yaw), .n(ratio), .opt(pitch)]))
    }
    func kickShake(_ a: Double) {}
    func updateShake(_ dt: Double, _ ratio: Double) {}
}
private final class ReelTraceScrub: ReplayScrub {
    let log: (J) -> Void
    var thrown = CV3(0, 0, 0)
    init(_ log: @escaping (J) -> Void) { self.log = log }
    func seek(_ at: Double?) { thrown = CV3(2 + 9 * max(0, at ?? 0), 1, -4); log(.a([.s("scrub"), .opt(at)])) }
}
/// A node that joins the scene on its own (`data.root` on the web).
private final class RootNode: TapeNode {
    let node: CrNode
    init(_ node: CrNode) { self.node = node }
    var tapePosition: CV3 { get { node.position } set { node.position = newValue } }
    var tapeQuaternion: CQ { get { node.quaternion } set { node.quaternion = newValue } }
    var tapeScale: CV3 { get { node.scale } set { node.scale = newValue } }
    var tapeVisible: Bool { get { node.visible } set { node.visible = newValue } }
    var tapeIsRoot: Bool { true }
}

private let KINDS: [Moment.Kind] = [.air, .drift, .near, .drop, .smash, .cops]
private func moment(_ kind: Moment.Kind, _ score: Double, _ peak: Double, _ label: String? = nil, held: Bool = false, also: XZ? = nil) -> Moment {
    Moment(kind: kind, score: score, from: peak - 1, to: peak + 1, peak: peak, label: label ?? kind.rawValue, value: "", held: held, also: also)
}
private func flat(_ m: Moment) -> J {
    .a([.s(m.kind.rawValue), .n(m.score), .n(m.from), .n(m.to), .n(m.peak), .s(m.label), .s(m.value), .opt(m.covers), .b(m.held)])
}
/// Only the pose and the hop are read, so its lane is a stub.
private func car() -> Car {
    let lane = Lane(id: "L", edge: "e", from: "n0", to: "n1", klass: "street", forward: true, withWave: false,
                    degenerate: false, path: .line(p0: XZ(x: 0, z: 0), u: XZ(x: 1, z: 0), length: 1), length: 1)
    return Car(d: 0, i: 0, j: 0, s: 0, lane: lane, isTruck: false, colorIndex: 0, model: nil, phase: 0)
}

func traceHighlights(_ t: TraceOut) {
    let input = t.input()
    let root = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: "Data/fares.json"))) as! [String: Any]
    let f = root["field"] as! [String: Any]
    let raw = Data(base64Encoded: f["heights"] as! String)!
    let heights = raw.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
    let d = { (v: Any?) in (v as! NSNumber).doubleValue }
    Sightline.setHeightField(SightField(x0: d(f["x0"]), z0: d(f["z0"]), nx: f["nx"] as! Int, nz: f["nz"] as! Int, cell: d(f["cell"]), heights: heights))

    // 1. The spotter.
    var frame = 0
    for c in input["cases"].list {
        var out: [J] = []
        let spotter = Spotter(onMoment: { out.append(flat($0)) },
                              onClaim: { out.append(.a([.s("claim"), .n($0.score), .s($0.label), .s($0.value)])) })
        let steps = c["steps"].list
        let taxi = car()
        taxi.isTaxi = true
        let cars = steps[0]["cars"].list.map { _ in car() }
        for s in steps {
            let p = s["taxi"]
            let now = s["t"].num
            taxi.x = p["x"].num; taxi.z = p["z"].num; taxi.yaw = p["yaw"].num
            taxi.drifts = p["drifts"].int; taxi.travelled = p["travelled"].num
            taxi.hopFrom = p["hopFrom"].optNum; taxi.hopLen = p["hopLen"].num
            taxi.hopKind = p["hopKind"].exists ? p["hopKind"].string : nil
            taxi.hopBig = p["hopBig"].bool
            taxi.driftTier = p["driftTier"].int; taxi.kickCharge = p["kickCharge"].int
            for (k, q) in s["cars"].list.enumerated() {
                cars[k].x = q["x"].num; cars[k].z = q["z"].num; cars[k].yaw = q["yaw"].num
                cars[k].gloved = q["gloved"].bool; cars[k].isTruck = q["isTruck"].bool
            }
            for call in s["calls"].list {
                let a = call["args"]
                switch call["name"].string {
                case "bumped":
                    if !a.list.isEmpty { spotter.bumped(now, v: a[0]["v"].num, slant: a[0]["slant"].num, stalled: a[0]["stalled"].bool) } else { spotter.bumped(now) }
                case "dropped": spotter.dropped(now, a[0].num, clock: a[1].optNum)
                case "crushed": spotter.crushed(now, a[0].int)
                case "lost": spotter.lost(now, a[0].num)
                case "smashed": spotter.smashed(now, a[0].string, a[1].num, a[2].num)
                default: fatalError("highlights: no call \(call["name"].string)")
                }
            }
            spotter.update(now, taxi, [taxi] + cars, live: s["live"].bool, stick: s["stick"].optNum, cops: c["chase"].bool ? cars : nil)
        }
        t.emit(frame, state: .o([("name", .s(c["name"].string)), ("out", .a(out))]))
        frame += 1
    }

    // 2. The edit.
    let which = [2, 2, 2, 2, 2, 1, 0, 4]
    let crowd = [1, 0.95, 0.9, 0.85, 0.8, 0.5, 0.6, 0.6].enumerated().map { k, s in moment(KINDS[which[k]], s, Double(k * 5)) }
    func plan(_ list: [Moment]) -> J {
        .a(planCuts(list).map { .a([.s($0.moment.kind.rawValue), .n($0.moment.peak), .n($0.from), .n($0.to), .b($0.tight)]) })
    }
    var shoot = Shoot.of(.air)
    shoot.slow = 0.3; shoot.ramp = 0.2
    t.emit(100, state: .o([
        ("best", .nums(pickBest(crowd).map(\.peak))), ("cuts", plan(pickBest(crowd))), ("wreck", plan(Array(crowd[0..<7]) + [wreckMoment(50, airTime: 1.2, closing: 30)])),
        ("alone", plan([wreckMoment(50, airTime: 0.6, closing: 20)])), ("one", plan(Array(crowd[0..<1]))),
        ("two", plan(Array(crowd[4..<6]))), ("none", plan([])),
        ("rate", .nums([-1, -0.3, -0.1, 0, 0.05, 0.2, 0.9].map { reelRate($0, shoot) })),
    ]))

    // 3. The reel.
    let camera = ReelTraceCamera()
    let N = 5
    let pool = CrashPool("pool", N)
    pool.setColorAt(0, CV3(1, 1, 1))
    pool.addAttribute("aAlpha", 1)
    let taxi = CrNode(), wheel = CrNode(), guestNode = CrNode(), clouds = CrNode()
    let guest = RootNode(guestNode)
    var guestIn = false
    let tape = Tape(pools: { [pool] }, roots: { guestIn ? [taxi, wheel, guest] : [taxi, wheel] })
    let shelf = Shelf(tape)
    var ratio = 0.6
    var hooks = HighlightReel.Hooks()
    hooks.aspect = { ratio }
    hooks.hide = { [clouds] }
    hooks.onCut = { m, k in camera.events.append(.a([.s("cut"), .i(k), m.map { .s($0.label) } ?? .null])) }
    hooks.blocked = { _, y, _, dir in dir.x > 0.6 && y < 1 }
    hooks.heightAt = Sightline.heightAt
    let scrub = ReelTraceScrub { camera.events.append($0) }
    hooks.thrown = { scrub.thrown }
    let reel = HighlightReel(tape: tape, shelf: shelf, controller: camera, wreckage: Wreckage(), taxiGroup: taxi,
                    scrub: [scrub], hooks: hooks)
    func write(_ f: Int) {
        let F = Double(f)
        pool.count = 2 + (f / 40) % 4
        for k in 0..<N {
            let K = Double(k)
            let yaw = 0.05 * F + K
            let s = k == 1 && f % 90 < 30 ? 0 : 0.5 + 0.1 * K
            let v = [cos(yaw) * s, 0, -sin(yaw) * s, 0, 0, s, 0, 0, sin(yaw) * s, 0, cos(yaw) * s, 0, 0.2 * F - K, 0.3, K - 0.1 * F, s != 0 ? 1 : 0]
            for e in 0..<16 { pool.matrices[k * 16 + e] = Float(v[e]) }
            pool.colors![k * 3] = Float(0.5 + 0.01 * K)
            pool.colors![k * 3 + 1] = Float(Double(f % 50) / 50)
            pool.colors![k * 3 + 2] = Float(1 - 0.1 * K)
            pool.extras[0].array[k] = Float(Double((f + k * 9) % 60) / 60)
        }
        let tt = F / 60
        taxi.position = CV3(-20 + 5 * tt, max(0, 2 * jsSin(tt)), 6 - 2 * tt)
        taxi.setEuler(0.02 * jsSin(F * 0.2), 0.3 + 0.004 * F, 0, "YXZ")
        wheel.setEuler(-0.4 * F, 0, 0)
        guestNode.position = CV3(tt, 0, 0)
        guestNode.visible = f % 100 > 20
    }
    func node(_ n: CrNode) -> J { traceNode(p: n.position, q: n.quaternion, s: n.scale, visible: n.visible) }
    func sample(_ at: Int, _ extra: [(String, J)] = []) {
        let p = reel.progress()
        let events = camera.events
        camera.events = []
        t.emit(at, state: .o([
            ("events", .a(events)),
            ("progress", p.map { .a([.i($0.cut), .i($0.of), .n($0.t), .i($0.laps), .opt($0.view?.yaw), .opt($0.view?.pitch)]) } ?? .null),
            ("clips", .a(shelf.clips().map { .a([.s($0.label), .n($0.score), .n($0.from), .n($0.to)]) })), ("clouds", .b(clouds.visible)),
        ] + extra), buf: .o([
            ("pool", .o([("count", .i(pool.count)), ("m", .f32(pool.matrices)), ("c", .f32(pool.colors!)), ("al", .f32(pool.extras[0].array))])),
            ("nodes", .a([taxi, wheel, guestNode].map(node))),
        ]))
    }
    seedMathRandom(57)
    let at: [Int: Moment] = [
        100: moment(.near, 0.9, 1.4, "first"),
        200: moment(.air, 0.8, 3, "beaten"),
        215: moment(.drift, 1, 3.2, "beats it"),
        400: moment(.cops, 1, 6.3, "", held: true),
        640: moment(.drop, 1.05, 10.2, "drop"),
        720: moment(.smash, 0.7, 11.8, "cut short"),
        725: wreckMoment(725.0 / 60, airTime: 0.6, closing: 30),
        690: moment(.smash, 1.2, 10.9, "beside", also: XZ(x: 24, z: -20)),
    ]
    for f in 0...730 {
        if f == 300 { guestIn = true }
        write(f)
        tape.record(Double(f) / 60)
        if let m = at[f] { shelf.add(m) }
        if f == 560 { shelf.claim(Spotter.Claim(score: 1.1, label: "Lost the cops", value: "4s chase")) }
        shelf.update(Double(f) / 60)
        if f % 60 == 0 { sample(1000 + f) }
    }
    shelf.flush(13)
    var pending: [J] = [.b(shelf.pending())]
    for f in 731...800 {
        write(f)
        tape.record(Double(f) / 60)
        shelf.update(Double(f) / 60)
        if f % 10 == 0 { pending.append(.b(shelf.pending())) }
    }
    sample(1999, [("pending", .a(pending))])
    sample(2000, [("started", .b(reel.start()))])
    var step = 0
    while reel.progress()!.laps < 1 && step < 3000 {
        let wall = step % 7 == 0 ? 1.0 / 30 : step % 11 == 0 ? 0.004 : 1.0 / 60
        sample(3000 + step, [("more", .b(reel.update(wall)))])
        step += 1
    }
    ratio = 1.6
    reel.redraw()
    sample(8000)
    for _ in 0..<200 { reel.update(1.0 / 60) }
    sample(8001)
    reel.rewind()
    sample(8002)
    reel.stop()
    sample(8003)
}
