import Foundation
import simd

// game/roadwork.js traced: the Swift side of tools/streettrace/roadwork.mjs. The taxi, the cars and
// the busy corners are replayed step by step from the scenario's `path`, as the web script drove
// them; `reset` on the steps the script reset the zone. The crew is the game's own figure
// (Game/RoadworkCrew.swift, with no kit), wrapped to record the last pose the zone asked for.

private final class PoseRecorder: RoadworkPerson {
    let figure = RoadworkFigure(0, kit: nil, holder: nil)
    var last: [Any?] = ["none"]
    func idle(_ t: Double, _ phase: Double) { last = ["idle", t, phase]; figure.idle(t, phase) }
    func flee(_ t: Double, _ dx: Double, _ dz: Double) { last = ["flee", t, dx, dz]; figure.flee(t, dx, dz) }
    func draw(_ opacity: Double) { figure.draw(opacity) }
}

func traceMain(_ ctx: TraceContext) {
    typealias J = StreetJSON
    let trace = ctx.trace
    let net = ctx.net
    let edges = try! RoadworkEdge.load(URL(fileURLWithPath: ctx.simPath))
    let keepClear = J.a(ctx.scenario["keepClear"]).map { v -> XZ in
        let o = v as! [String: Any]; return XZ(x: J.d(o["x"]), z: J.d(o["z"]))
    }
    let pv0 = J.a(ctx.scenario["pv0"]).map { J.d($0) }
    let taxi = traceCar(net)
    // The trace's camera: one fixed offset from the taxi, so ndc(p) = PV0 * (p - taxi).
    let project: (SIMD3<Double>) -> SIMD3<Double> = { p in
        let px = p.x - taxi.x, py = p.y, pz = p.z - taxi.z
        let w = pv0[3] * px + pv0[7] * py + pv0[11] * pz + pv0[15]
        return SIMD3((pv0[0] * px + pv0[4] * py + pv0[8] * pz + pv0[12]) / w,
                     (pv0[1] * px + pv0[5] * py + pv0[9] * pz + pv0[13]) / w,
                     (pv0[2] * px + pv0[6] * py + pv0[10] * pz + pv0[14]) / w)
    }
    var recorders: [PoseRecorder] = []
    let roadwork = Roadwork(rng: Rng(ctx.run + 177), kit: ctx.kit, net: net, edges: edges, keepClear: keepClear,
                            project: project, makePerson: { n, _ in
                                let r = PoseRecorder()
                                if n == 0 { recorders = [] }
                                recorders.append(r)
                                return r
                            })
    var events: [[Any?]] = []
    roadwork.onPlaced { e in events.append(["placed", e.edge.id, e.ends.map { [$0.i, $0.j] as [Any?] } as [Any?]]) }
    roadwork.onSmash { e in events.append(["smash", e.x, e.z, e.v, e.exit]) }
    roadwork.onBump { amp in events.append(["bump", amp]) }
    roadwork.onCleared { edge in events.append(["cleared", edge?.id]) }

    // A car of the script with no lane (`{ lane: null, turn: { outLane } }`): a lane no edge holds.
    let nowhere = Lane(id: "", edge: "", from: "", to: "", klass: "side", forward: true, withWave: false, degenerate: true,
                       path: .line(p0: XZ(x: 0, z: 0), u: XZ(x: 1, z: 0), length: 0), length: 0)
    func scriptCar(_ laneId: Any?, _ outLane: Any?) -> Car {
        let car = traceCar(net)
        if let id = laneId as? String { car.lane = net.laneById[id]! } else { car.lane = nowhere }
        if let out = outLane as? String {
            car.turn = Turn(id: "", node: "", inLane: "", outLane: out, hand: "straight", delta: 0, control: XZ(x: 0, z: 0),
                            curved: false, legal: true, length: 0, path: .line(p0: XZ(x: 0, z: 0), u: XZ(x: 1, z: 0), length: 0))
        }
        return car
    }

    func node(_ step: Int, _ path: String, _ shown: Bool, _ visible: Bool, _ p: SIMD3<Double>, _ q: SIMD4<Double>) {
        trace.line(step, "N", path, shown && visible, visible, [p.x, p.y, p.z], [q.x, q.y, q.z, q.w], [1.0, 1.0, 1.0])
    }
    let path = J.a(ctx.scenario["path"])
    for step in 0..<ctx.steps {
        let entry = path[step] as! [String: Any]
        if (entry["reset"] as? Bool) == true {
            roadwork.reset()
            events.append(["reset"])
        }
        let t = J.a(entry["t"])
        taxi.x = J.d(t[0]); taxi.z = J.d(t[1]); taxi.v = J.d(t[2]); taxi.s = J.d(t[3])
        if let id = t[4] as? String { taxi.lane = net.laneById[id]! }
        taxi.crashed = (t[5] as? Bool) ?? false
        taxi.hopFrom = t[6] is NSNull ? nil : J.d(t[6])
        let cars = J.a(entry["cars"]).map { v -> Car in let c = J.a(v); return scriptCar(c[0], c[1]) }
        let busy = J.a(entry["busy"]).map { v -> (i: Int, j: Int) in let b = J.a(v); return (i: J.i(b[0]), j: J.i(b[1])) }

        roadwork.update(ctx.dt, taxi, cars, busy)
        for e in events { trace.line(step, "E", e[0], Array(e.dropFirst())) }
        if events.contains(where: { ($0[0] as? String) == "placed" }) {
            func sums(_ g: RoadworkGeometry) -> [Any?] {
                [g.positions, g.normals, g.colors].map { a -> [Any?] in
                    var plain = 0.0, weighted = 0.0
                    for (n, v) in a.enumerated() { plain += Double(v); weighted += Double(v) * Double(n % 13 + 1) }
                    return [a.count, plain, weighted]
                }
            }
            trace.line(step, "Q", "roadwork-static", false, sums(roadwork.staticGeometry))
            for (n, b) in roadwork.barriers.enumerated() {
                for (k, p) in b.pieces.enumerated() { trace.line(step, "Q", "\(n).\(k)", false, sums(p.geometry)) }
            }
        }
        events.removeAll()
        if step % ctx.every != 0 { continue }

        let s = roadwork.state
        trace.line(step, "S", "state", s.phase, s.cooldown, s.fade, s.alpha, s.smashed, s.leaveAt, s.t, s.airborne, s.lastLaneId, s.lastS,
                   s.edge?.id, s.occluded, s.closedLaneIds.isEmpty ? nil : s.closedLaneIds.joined(separator: "+"), roadwork.active())
        trace.line(step, "T", "taxi", taxi.jolt, taxi.joltRoll, taxi.joltPitch)
        let gv = roadwork.groupVisible
        node(step, "roadwork", true, gv, SIMD3(0, roadwork.groupY, 0), SIMD4(0, 0, 0, 1))
        if !roadwork.standing { continue }
        for (n, b) in roadwork.barriers.enumerated() {
            trace.line(step, "B", n, b.hit, b.hitAt, b.dir, b.exit, b.laneId, b.exitLaneId, b.exitS, b.x, b.z, b.forward.x, b.forward.z,
                       b.across.x, b.across.z, b.pieces.map { [$0.x, $0.z, $0.yaw, $0.throwX, $0.twist] as [Any?] } as [Any?])
            let holder = "roadwork/roadwork-barrier-\(n)"
            node(step, holder, gv, true, b.holderPosition, b.holderQuaternion)
            for (k, p) in b.pieces.enumerated() {
                node(step, "\(holder)/roadwork-trestle-\(k)", gv, true, p.position, streetQuat(p.rotation.x, p.rotation.y, p.rotation.z))
            }
        }
        func item(_ tag: String, _ items: [RoadworkCone]) {
            for (n, c) in items.enumerated() {
                let extra: [Any?] = c.knocked
                    ? [c.spin, c.axisX, c.axisZ, c.restYaw, c.restTilt, c.pivot, c.flight, c.landed, c.slideDur, c.hops.count] : []
                trace.line(step, tag, n, c.x, c.y, c.z, c.yaw, c.knocked, c.age, c.dur, c.vx, c.vy, c.vz, extra)
            }
        }
        item("C", roadwork.cones)
        item("H", roadwork.horses)
        for (n, c) in roadwork.chips.enumerated() where c.live {
            trace.line(step, "K", n, c.age, c.dur, c.x, c.y, c.z, c.vx, c.vy, c.vz, c.spin, c.long, c.restYaw)
        }
        for (n, r) in roadwork.rubble.enumerated() { trace.line(step, "R", n, r.x, r.z, r.hit) }
        for (n, w) in roadwork.workers.enumerated() {
            trace.line(step, "W", n, w.fleeing, w.held, w.fade, w.dx, w.dz, w.phase, n < recorders.count ? recorders[n].last : ["none"])
            node(step, "roadwork/roadwork-worker-\(n)", gv, true, SIMD3(w.x, 0, w.z), SIMD4(0, 0, 0, 1))
            guard n < recorders.count else { continue }
            let p = recorders[n].figure.person
            for o in [p.group, p.rig, p.chest, p.torso, p.legL, p.legR, p.armL, p.armR, p.shinL, p.shinR, p.foreL, p.foreR] {
                trace.line(step, "P", "\(n).\(o.name)", o.visible, [o.position.x, o.position.y, o.position.z],
                           [o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w], [o.scale.x, o.scale.y, o.scale.z])
            }
        }
        trace.line(step, "M", "opacity", roadwork.state.alpha, roadwork.opaque, roadwork.workers.map { $0.opacity } as [Double])
        var pools = roadwork.instances()
        if roadwork.horses.isEmpty { pools["roadwork-horses"] = nil }
        trace.pools(step, pools)
    }
}
