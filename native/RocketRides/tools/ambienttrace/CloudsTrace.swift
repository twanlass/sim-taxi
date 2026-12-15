// deps: Game/Clouds.swift
import Foundation

// tools/ambienttrace/clouds.mjs, line for line.
func traceClouds(_ t: TraceOut) {
    let clouds = Clouds(t.ambient.section("clouds"))
    func sample(_ frame: Int) {
        let s = clouds.state
        let screen = screenOf(3, 7, -11)
        t.emit(frame, state: .o([
            ("state", .o([("drift", .n(s.drift)), ("count", .i(s.count)), ("overlap", .n(s.overlap)), ("band", .n(s.band)),
                          ("speed", .n(s.speed)), ("over", .i(s.over))])),
            ("tint", .v3(clouds.tint)),
            ("sx", .nums(clouds.clouds.map { $0.sx })),
            ("opacity", .nums(clouds.clouds.map { $0.visible ? $0.opacity : 0 })),
            ("colour", .v3(clouds.tint)),
            ("top", .nums([-180, -60, 0, 45, 170].map { clouds.silhouetteTop($0) })),
            ("bottom", .nums([-180, -60, 0, 45, 170].map { clouds.silhouetteBottom($0) })),
            ("screen", .o([("sx", .n(screen.sx)), ("sy", .n(screen.sy))])),
            ("standoff", .nums([standoffFor(-40, 80), standoffFor(90, 76), standoffFor(-300, 100)])),
            ("nodes", .a(clouds.clouds.map { traceNode(p: $0.position, q: quatEuler(0, $0.yaw, 0), visible: $0.visible) })),
        ]))
    }
    var frame = 0
    func step(_ frames: Int, _ every: Int) {
        for _ in 0..<frames {
            clouds.update(1.0 / 60)
            if frame % every == 0 { sample(frame) }
            frame += 1
        }
    }
    sample(-1)
    step(36000, 600)
    clouds.setCount(28); clouds.setSpeed(40)
    step(3600, 60)
    clouds.setBand(4.5, 31); clouds.setOver(6)
    step(1200, 60)
    clouds.setLight(V3(0.11, 0.2, 0.45), V3(0.6, 0.42, 0.3))
    clouds.setCount(11.5); clouds.setSpeed(1)
    step(1200, 60)
}
