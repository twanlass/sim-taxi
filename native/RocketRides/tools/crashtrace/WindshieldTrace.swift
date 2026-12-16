// deps: Game/Windshield.swift Game/Ejection.swift Game/Wreckage.swift
import Foundation

// tools/crashtrace/windshield.mjs, line for line.
func traceWindshield(_ t: TraceOut) {
    let DT = 1.0 / 60
    let taxi = Windshield(rng: Rng(TRACE_RUN + 919), roadY: ROAD_Y)
    let struck = Windshield(rng: Rng(TRACE_RUN + 921), roadY: ROAD_Y, withFlash: false)
    for frame in 0...420 {
        if frame == 4 { taxi.fire(x: 3, z: -7, yaw: 0.8) }
        if frame == 6 { struck.fire(x: 5, z: -6, yaw: 0.8, scale: 0.55, ahead: 1.2) }
        if frame == 200 { taxi.clear() }
        if frame == 230 { taxi.fire(x: -12, z: 9, yaw: -2.6, scale: 1.4, drop: 0.6) }
        if frame == 300 { struck.fire(x: 0, z: 0, yaw: Double.pi, ahead: 0) }
        for w in [taxi, struck] { w.update(frame % 25 < 5 ? DT * 0.18 : DT) }
        if frame >= 150 && frame < 170 { taxi.seek(Double(frame - 150) * 0.07); struck.seek(frame == 169 ? nil : 0.4) }
        if frame == 170 { taxi.seek(); struck.seek() }
        if frame % 3 == 0 || frame < 12 {
            let f = taxi.flash!
            t.emit(frame, state: .o([
                ("active", .a([.b(taxi.active()), .b(struck.active())])), ("air", .nums([taxi.airTime(), struck.airTime()])),
                ("flash", .o([("node", traceNode(p: f.position, q: f.quaternion, s: f.scale, visible: f.visible)), ("opacity", .n(f.opacity))])),
            ]), buf: .o([("taxi", tracePool(taxi.mesh.set())), ("struck", tracePool(struck.mesh.set()))]))
        }
    }
}
