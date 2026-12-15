// deps: Game/TaxiDamage.swift Game/TaxiDamageRig.swift Game/CarDamage.swift
import Foundation

// tools/crashtrace/taxidamage.mjs, line for line. The taxi's group is a CrNode posed from
// `traffic.taxiPose` after each traffic update, as the app poses the kit's `taxi`.
func traceTaxiDamage(_ t: TraceOut) {
    let DT = 1.0 / 60
    let simPath = ProcessInfo.processInfo.environment["SIM_JSON"] ?? "Data/sim.json"
    let net = try! RoadNet.load(URL(fileURLWithPath: simPath))
    cityNet = net
    let traffic = Traffic(net: net, rng: Rng(TRACE_SEED + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE,
                          rig: try! Rig.load(URL(fileURLWithPath: simPath)))
    let taxi = traffic.taxi
    taxi.hp = TAXI_HP
    let group = CrNode("taxi")
    group.scale = CV3(repeating: TAXI_SCALE)
    func poseGroup() {
        group.position = traffic.taxiPose.position
        group.quaternion = traffic.taxiPose.quaternion
    }
    let podList = t.input()["pods"].list.map { (name: $0["name"].string, position: $0["position"].vec3) }
    let rig = TaxiDamageRig(group: group, pods: podList)
    let HITS: [Int: (Double, Double, Double, Bool)] = [
        30: (1.9, 0.6, 8, false), 90: (-1.9, -0.7, 9, true), 150: (0.2, 1.1, 6, false), 200: (1.8, -0.5, 4, false),
        260: (-0.3, -1.1, 12, false), 330: (1.9, 0.6, 7, false), 400: (-1.9, 0.8, 9, false), 470: (1.7, -0.6, 10, true),
        540: (-1.8, -0.6, 8, false), 600: (0.5, 1.2, 9, false),
    ]
    var calls: [J] = []
    var fx = CrashFx()
    fx.sparksBurst = { x, y, z, yaw, count, speed, _, _ in calls.append(.a([.s("spark"), .n(x), .n(y), .n(z), .n(yaw), .i(count), .n(speed)])) }
    fx.dustAdd = { x, z, yaw, scale, spread, tint, y, drift in
        calls.append(.a([.s("dust"), .n(x), .n(z), .n(yaw), .n(scale), .n(spread), .n(tint.x), .n(tint.y), .n(tint.z), .n(y), .opt(drift)]))
    }
    for _ in 0..<60 { traffic.update(DT) }
    poseGroup()
    seedMathRandom(31)
    let damage = TaxiDamage(damage: rig, taxi: taxi, maxHp: TAXI_HP, fx: fx, roadY: ROAD_Y)
    func node(_ n: CrNode) -> J { traceNode(p: n.position, q: n.quaternion, s: n.scale, visible: n.visible) }
    for frame in 0...900 {
        let h = HITS[frame]
        if let h {
            taxi.hp = max(1, taxi.hp! - h.2)
            let c = cos(taxi.yaw), s = sin(taxi.yaw)
            damage.hit(taxi.x + h.0 * c + h.1 * s, taxi.z - h.0 * s + h.1 * c, rearEnd: h.3)
        }
        if frame == 680 { damage.scuff(taxi.x + 1, taxi.z - 1) }
        if frame == 720 { damage.reset(); taxi.hp = TAXI_HP }
        if frame == 760 { taxi.hp = 30; damage.hit(taxi.x + 2, taxi.z) }
        if frame == 840 { taxi.crashed = true }
        traffic.update(DT)
        // The traffic writes the taxi's group only while it is driving: a wrecked taxi's group keeps
        // the last pose it had, lean and rattle included (traffic.js skips crashed cars).
        if !taxi.crashed { poseGroup() }
        damage.update(frame % 50 < 5 ? DT * 0.3 : DT)
        if frame % 3 == 0 || h != nil {
            let lamps = rig.lamps
            func lampNode(_ key: String, _ housing: Bool) -> J {
                let l = lamps.first { $0.key == key }!
                return node(housing ? l.housing : l.wire)
            }
            let keys = ["1,1", "1,-1", "-1,1", "-1,-1"]
            let pods: [J] = podList.map { p in
                let l = lamps.first { $0.pods.contains(p.name) }!
                return .nums([l.podPosition.x, l.podPosition.y, l.podPosition.z, l.podRotZ])
            }
            t.emit(frame, state: .o([
                ("tier", .i(damage.tier())), ("boot", .n(damage.bootAngle())), ("hood", .opt(damage.hoodAngle())),
                ("lamps", .a([(1, 1), (1, -1), (-1, 1), (-1, -1)].map { .opt(damage.lampAngle($0.0, $0.1)) })),
                ("v", .n(taxi.v)), ("hp", .opt(taxi.hp)), ("flash", .n(rig.flash)),
                ("wear", .o(rig.wear.keys.sorted().map { ($0, .n(rig.wear[$0]!)) })), ("calls", .a(calls)),
                ("group", node(group)),
                ("parts", .o([
                    ("bootHinge", node(rig.bootHinge)), ("hole", node(rig.hole)), ("hoodHinge", node(rig.hoodHinge)), ("bay", node(rig.bay)),
                    ("bonnetChequer", .b(rig.bonnetChequer.visible)), ("bootChequer", .b(rig.bootChequer.visible)),
                    ("housings", .a(keys.map { lampNode($0, true) })), ("wires", .a(keys.map { lampNode($0, false) })),
                    ("screen", node(rig.brokenScreen)), ("bumperHinge", node(rig.bumperHingeNode)),
                ])),
                ("pods", .a(pods)),
                ("mirrors", .a([.b(rig.mirrors[0].node.visible), .b(rig.mirrors[1].node.visible)])),
            ]))
            calls = []
        }
    }
}
