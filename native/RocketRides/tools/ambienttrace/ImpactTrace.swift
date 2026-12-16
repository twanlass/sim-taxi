// deps: Game/Impact.swift Game/Camera.swift
import Foundation

// tools/ambienttrace/impact.mjs, line for line.
func traceImpact(_ t: TraceOut) {
    let DT = 1.0 / 60
    seedMathRandom(7)
    let camera = t.input()["camera"].quat
    let impact = Impact()
    for frame in 0...300 {
        let x = Double(frame % 37) * 0.7 - 12
        let z = Double(frame % 23) * 0.9 - 10
        if frame == 3 { impact.fire(x, z) }
        if frame == 40 { impact.fire(x, z, 9) }
        if frame == 46 || frame == 50 || frame == 54 || frame == 58 || frame == 62 { impact.fire(x, z, Double(frame - 30)) }
        if frame == 120 { impact.fire(x, z, 60) }
        if frame == 200 || frame == 210 { impact.fire(x, z, 14.5) }
        impact.update(frame % 30 < 6 ? DT * 0.4 : DT, camera: camera)
        t.emit(frame, state: .o([
            ("BILLBOARD", .q4(BILLBOARD)),
            ("slots", .a(impact.slots.map { slot in
                .o([("group", traceNode(p: slot.position, q: slot.quaternion, s: SIMD3(repeating: slot.scale), visible: slot.visible)),
                    ("spin", .n(slot.spin)),
                    ("fade", .nums([slot.fade, slot.fade, slot.fade]))])
            })),
        ]))
    }
}
