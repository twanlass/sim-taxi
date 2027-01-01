// deps: Game/TreeSway.swift
import Foundation

// tools/ambienttrace/treesway.mjs, line for line.
func traceTreeSway(_ t: TraceOut) {
    let sway = TreeSway()
    for frame in 0...1800 {
        let x = Double(frame % 37) * 1.25 - 20
        let z = Double(frame % 23) * 2.5 - 30
        if frame == 10 { sway.kick(x, z, 3, -4, 0.35 + 9.0 / 16) }
        if frame == 40 { sway.kick(x, z, 0, 0) }
        if frame == 70 { sway.kick(x, z, -18.7, 0.01, 0.35 + 18.7 / 16) }
        if frame > 200 && frame < 420 && frame % 20 == 0 {
            sway.kick(x, z, cos(Double(frame) * 0.3) * 7, -sin(Double(frame) * 0.3) * 7, 0.35 + Double(frame % 17) / 16)
        }
        if frame == 900 { sway.kick(x, z, 1, 1, 5) }
        if frame == 1000 { sway.shake(x, z, 9, -3, 1.25, 7.4) }
        if frame == 1100 { sway.shake(x, z, -4, 6, 0.6, 3.1) }
        if frame == 1200 { sway.shake(x, z, 1, 0, 0.35, 0.2) }
        sway.update(1.0 / 60)
        if frame % 5 == 0 {
            t.emit(frame, state: .o([
                ("STRENGTH_MAX", .n(STRENGTH_MAX)), ("TREE_SWAY", .b(TREE_SWAY)), ("live", .i(sway.live())), ("time", .n(sway.uTime)),
                ("sway", .a(sway.uSway.map { .nums([$0.x, $0.y, $0.z, $0.w]) })),
                ("dir", .a(sway.uSwayDir.map { .nums([$0.x, $0.y]) })),
            ]))
        }
    }
}
