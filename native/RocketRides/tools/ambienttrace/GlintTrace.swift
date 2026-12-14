// deps: Game/Glint.swift Game/Impact.swift Game/Camera.swift
import Foundation

// tools/ambienttrace/glint.mjs: the same fires over the taxi matrices the web wrote.
func traceGlint(_ t: TraceOut) {
    let glint = Glint()
    for (frame, f) in t.input()["frames"].list.enumerated() {
        if frame == 4 || frame == 30 || frame == 170 { glint.fire() }
        glint.update(f["dt"].num, taxiWorld: f["world"].nums)
        t.emit(frame, state: .o([
            ("active", .b(glint.active())),
            ("stars", .a(glint.stars.map { star in
                .o([("p", .v3(star.position)), ("q", .q4(star.quaternion)), ("s", .v3(SIMD3(repeating: star.scale))),
                    ("v", .b(star.visible)), ("level", .n(star.level))])
            })),
        ]))
    }
}
