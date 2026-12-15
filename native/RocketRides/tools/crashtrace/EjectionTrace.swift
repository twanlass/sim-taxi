// deps: Game/Ejection.swift
import Foundation

// tools/crashtrace/ejection.mjs, line for line. The city is Data/sim.json's network (the bake's).
func traceEjection(_ t: TraceOut) {
    let DT = 1.0 / 60
    cityNet = try! RoadNet.load(URL(fileURLWithPath: ProcessInfo.processInfo.environment["SIM_JSON"] ?? "Data/sim.json"))
    var lands: [J] = []
    let ejection = Ejection(roadY: ROAD_Y, onLand: { x, z, hard in lands.append(.nums([x, z, hard])) })
    let list = t.input()["throws"].list
    var frame = 0
    func sample(_ extra: [(String, J)] = []) {
        let l = ejection.limbs
        let limbs: [J] = [l.legL, l.legR, l.armL, l.armR].map { .v3($0) } + [l.kneeL, l.kneeR, l.elbowL, l.elbowR].map { .nums([$0, 0, 0]) }
        let r = ejection.root, p = ejection.pivot
        t.emit(frame, state: .o(extra + [
            ("active", .b(ejection.active())),
            ("landing", ejection.landing().map { .o([("x", .n($0.x)), ("z", .n($0.z))]) } ?? .null),
            ("throwScale", .n(ejection.throwScale())), ("air", .n(ejection.airTime())),
            ("root", traceNode(p: r.position, q: r.quaternion, s: r.scale, visible: r.visible)),
            ("pivot", traceNode(p: p.position, q: p.quaternion, s: p.scale, visible: p.visible)),
            ("limbs", frame > 0 ? .a(limbs) : .null), ("lands", .a(lands)),
        ]))
        frame += 1
        lands = []
    }
    sample()
    for (k, th) in list.enumerated() {
        ejection.fire(x: th["x"].num, z: th["z"].num, yaw: th["yaw"].num, closing: th["closing"].num, side: th["side"].num)
        sample([("fired", .i(k))])
        let steps = k % 5 == 0 ? 200 : 40
        for s in 0..<steps {
            ejection.update(s % 20 < 4 ? DT * 0.18 : DT)
            if k % 5 == 0 || s % 8 == 0 { sample() }
        }
        if k % 4 == 1 {
            for at in [-0.3, 0, 0.05, 0.4, 1.1, 2.5, nil] as [Double?] { ejection.seek(at); sample([("seek", .opt(at))]) }
        }
        if k % 7 == 3 { ejection.clear(); sample([("cleared", .b(true))]); ejection.update(DT); ejection.seek(0.5); sample() }
    }
}
