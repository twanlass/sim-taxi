// deps: Game/Skidmarks.swift
import Foundation

// tools/ambienttrace/skidmarks.mjs, line for line.
func traceSkidmarks(_ t: TraceOut) {
    let skids = SkidMarks(tint: t.ambient.color("skidRubber"))
    let wet = SkidMarks(tint: t.ambient.color("wetTrack"), max: 512, life: 2.8, alpha: 0.5, width: 0.55, name: "wet-tracks")
    let axles = TaxiAxles(t.ambient.section("taxifx"))
    let trail = TyreTrail(axles)
    let dark = t.ambient.color("wetTrack")
    let sheen = t.ambient.color("wetSheen")
    seedMathRandom(7)
    func arrays(_ m: SkidMarks) -> J { .o([("positions", .f32(m.positions)), ("colors", .f32(m.colors))]) }
    let DT = 1.0 / 60
    for frame in 0...900 {
        let s = Double(frame) * 0.31
        let x = -30 + s
        let z = 4 + Double(frame % 40) * 0.05
        let yaw = 0.1 + Double(frame) * 0.004
        if frame % 240 < 120 && frame % 2 == 0 { for side in [-1.0, 1.0] { skids.add(x, z + side * 1.04, yaw) } }
        if frame % 97 == 5 { skids.add(x - 9, z + 7, yaw, 0.65) }
        if frame == 300 { skids.add(x, z - 6, yaw, 1, colour: sheen) }
        if frame > 200 && frame < 700 {
            let hue = colorLerp(dark, sheen, Double(frame % 50) / 50)
            for side in [-1.0, 1.0] { wet.add(x * 0.5, -z + side * 0.83, yaw, min(1, Double(frame % 80) / 50), colour: hue) }
            if frame % 3 == 0 { wet.add(x * 0.5 + 0.2, -z - 3, yaw, 0.4) }
        }
        if frame >= 720 && frame < 800 {
            let k = Double(frame - 720)
            trail.update(x: 10 + k * 0.12, z: -20 + k * 0.05, yaw: k * 0.08) { mx, mz, myaw, strength in skids.add(mx, mz, myaw, strength) }
        }
        if frame == 800 { trail.reset() }
        let dt = frame % 150 > 130 ? DT * 0.4 : DT
        skids.update(dt)
        wet.update(dt)
        if frame % 15 == 0 {
            let tyres: [J] = [.nums([-axles.rearAxleBack, -axles.rearTrack, 1]), .nums([-axles.rearAxleBack, axles.rearTrack, 1]),
                              .nums([axles.frontAxleFwd, -axles.frontTrack, 0.65]), .nums([axles.frontAxleFwd, axles.frontTrack, 0.65])]
            t.emit(frame, state: .o([("live", .i(skids.live())), ("wetLive", .i(wet.live())), ("trail", .b(trail.active)),
                                     ("TYRE_MARK_STEP", .n(TYRE_MARK_STEP)), ("SPIN_TYRES", .a(tyres))]),
                   buf: .o([("skids", arrays(skids)), ("wet", arrays(wet))]))
        }
    }
    t.emit(901, state: .o([("index", .a(skids.indices.map { .i(Int($0)) })), ("wetIndexCount", .i(wet.indices.count))]))
}
