// deps: Game/TaxiFx.swift Game/Skidmarks.swift Game/Dust.swift Game/Carry.swift Game/Spray.swift Game/Sparks.swift
import Foundation

// tools/ambienttrace/taxifx.mjs: the scripted taxi (`taxifx.in.json`, one row a frame) replayed on
// a real `Car` through Game/TaxiFx.swift, in main.js's tick order.
func traceTaxiFx(_ t: TraceOut) {
    let net = try! RoadNet.load(URL(fileURLWithPath: "Data/sim.json"))
    cityNet = net
    let ambient = t.ambient
    let (skids, wetTracks) = TaxiFx.makeSkids(ambient)
    let dust = Dust(rng: Rng(TRACE_SEED + 77), wreckSmoke: ambient.color("wreckSmoke"))
    let spray = Spray(rng: Rng(TRACE_SEED + 78))
    let sparks = Sparks(rng: Rng(TRACE_RUN + 134), palette: ambient)
    let fx = TaxiFx(skids: skids, wetTracks: wetTracks, dust: dust, spray: spray, sparks: sparks, ambient: ambient)
    var events: [J] = []
    var wet = 0.0, free = true
    fx.freeDriveActive = { free }
    fx.groundWetAt = { _, _ in wet }
    fx.onEvent = { e in
        switch e {
        case .sfx(let name, let gain, let rate): events.append(.a([.s("sfx"), .s(name), .opt(gain), .opt(rate)]))
        case .haptic(let name): events.append(.a([.s("haptic"), .s(name)]))
        case .shake(let amount): events.append(.a([.s("shake"), .n(amount)]))
        case .shock(let x, let z, let y, let yaw, let speed): events.append(.a([.s("shock"), .n(x), .n(z), .n(y), .n(yaw), .n(speed)]))
        }
    }
    let lane = net.lanes[0]
    let car = Car(d: 0, i: 0, j: 0, s: 0, lane: lane, isTruck: false, colorIndex: 0, model: nil, phase: 0)
    car.isTaxi = true

    let rows = t.input()["rows"].list
    seedMathRandom(11)
    func sum(_ a: ArraySlice<Float>) -> J {
        var s = 0.0, m = 0.0
        for v in a { s += Double(v); m += abs(Double(v)) }
        return .nums([s, m])
    }
    func sum(_ a: [Float]) -> J { sum(a[...]) }
    func marks(_ m: SkidMarks) -> J { .o([("positions", .f32(m.positions)), ("colors", .f32(m.colors))]) }
    for (f, r) in rows.enumerated() {
        let dt = r["dt"].num
        car.x = r["x"].num; car.z = r["z"].num; car.yaw = r["yaw"].num; car.v = r["v"].num; car.travelled = r["travelled"].num
        car.boost = r["boost"].bool; car.braking = r["braking"].bool; car.state = r["state"].string
        car.d = r["d"].int; car.dOut = r["dOut"].int
        car.turnT = r["turnT"].num; car.turnLen = r["turnLen"].num; car.leadIn = r["leadIn"].num; car.passSlope = r["passSlope"].num
        car.staged = r["staged"].bool; car.freeDrift = r["freeDrift"].bool; car.freeSlip = r["freeSlip"].num
        car.freeUturn = r["freeUturn"].bool; car.freeWallHit = r["freeWallHit"].num; car.kerbLift = r["kerbLift"].num
        let c = r["contact"]
        car.freeContact = c.exists ? FreeContact(x: c["x"].num, z: c["z"].num, nx: c["nx"].num, nz: c["nz"].num, kind: c["kind"].string, along: c["along"].num) : nil
        if r["uturn"].exists {
            let here = XZ(x: car.x, z: car.z)
            car.uturn = Uturn(kind: r["uturn"].string == "spin" ? "spin" : nil, p: here, h: here,
                              sp: r["sp"].bool ? Handbrake(path: [], len: 0, time: 0, m0: 0, m1: 0) : nil)
        } else {
            car.uturn = nil
        }
        car.drift = r["kicked"].bool ? Drift(phase: r["phase"].string, lane: lane.id, v: 0, t: 0, carry: 0, kicked: true) : nil
        wet = r["wet"].num
        free = r["free"].bool
        skids.update(dt); wetTracks.update(dt); dust.update(dt); spray.update(dt); sparks.update(dt)
        let land = r["land"]
        if land.exists { fx.landed(x: car.x, z: car.z, yaw: car.yaw, v: land["v"].num, deck: land["deck"].num, big: land["big"].bool) }
        if r["launch"].bool { fx.launch(car) }
        if r["fishtail"].bool { fx.fishtail(car) }
        fx.layRubber(car, dt)
        fx.wetTyres(car)
        fx.pondSplash(car)
        fx.kickDust(car)
        if f % 5 == 0 {
            let state: J = .o([
                ("lastSkidAt", .n(fx.lastSkidAt)), ("launchSkidT", .n(fx.launchSkidT)), ("wasSliding", .b(fx.wasSliding)),
                ("freeDriftWas", .b(fx.freeDriftWas)), ("freeUturnWas", .b(fx.freeUturnWas)), ("freeDriftBuzz", .n(fx.freeDriftBuzz)),
                ("freeSparkOwed", .n(fx.freeSparkOwed)), ("lastDustAt", .n(fx.lastDustAt)), ("roadWet", .n(fx.roadWet)), ("tyreWet", .n(fx.tyreWet)),
                ("lastSprayAt", .n(fx.lastSprayAt)), ("lastTrackAt", .n(fx.lastTrackAt)), ("lastTyreAt", .n(fx.lastTyreAt)),
                ("inPond", .b(fx.inPond)), ("lastPondAt", .n(fx.lastPondAt)), ("spinTrail", .b(fx.spinTrail.active)),
                ("events", .a(events)),
                ("live", .a([.i(skids.live()), .i(wetTracks.live()), .i(spray.live()), .i(sparks.live())])),
            ])
            let buf: J
            if f % 150 == 0 {
                buf = .o([("skids", marks(skids)), ("wetTracks", marks(wetTracks)), ("dust", tracePool(dust.set)),
                          ("spray", tracePool(spray.set)), ("sparks", tracePool(sparks.set))])
            } else {
                buf = .o([("skids", .a([sum(skids.positions), sum(skids.colors)])), ("wetTracks", .a([sum(wetTracks.positions), sum(wetTracks.colors)])),
                          ("dust", .a([sum(dust.set.matrices), sum(dust.set.alphas)])),
                          ("spray", .a([sum(spray.set.matrices), sum(spray.set.alphas)])),
                          ("sparks", .a([sum(sparks.set.matrices), sum(sparks.set.alphas)]))])
            }
            t.emit(f, state: state, buf: buf)
            events = []
        }
    }
}
