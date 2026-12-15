// deps: Game/ManholeSteam.swift Game/Camera.swift
import Foundation

// tools/ambienttrace/manholesteam.mjs, line for line.
func traceManholeSteam(_ t: TraceOut) {
    let speeds = [0.2, 0.02, 0.35, 0.05]
    let headings = [[1.0, 0.0], [0.0, 1.0], [-1.0, 0.0], [0.6, -0.8], [-0.6, 0.8]]
    let steam = ManholeSteam(site: t.ambient.section("manholesteam"), rng: Rng(TRACE_SEED + 194), steam: t.ambient.color("steam"))!
    func sample(_ frame: Int) {
        t.emit(frame, state: .o([
            ("PLUME_H", .n(PLUME_H)), ("PLUME_W", .n(PLUME_W)), ("wind", .n(steam.wind)),
            ("vents", .a(steam.vents.map { .nums([$0.x, $0.z]) })),
            ("time", .n(steam.time)),
            ("emissive", .v3(steam.emissive)),
            ("kick", .a(steam.kick.map { .nums([$0.amount, $0.dir]) })),
        ]), buf: .o([("aKick", .f32(steam.kickAttr))]))
    }
    sample(-1)
    for frame in 0...10800 {
        let pass = frame / 300
        let f = Double(frame % 300)
        let vent = steam.vents[pass % steam.vents.count]
        let speed = speeds[pass % speeds.count]
        let h = headings[pass % headings.count]
        let taxi: XZ? = pass % 7 == 6 || f >= 240 ? nil
            : XZ(x: vent.x + (f - 100) * speed * h[0], z: vent.z + (f - 100) * speed * h[1])
        let dt = frame == 500 ? 0 : frame % 101 == 0 ? 0.05 : 1.0 / 60
        let dark = abs((Double(frame % 1800) / 900) - 1)
        steam.update(dt, taxi, dark)
        if frame % 15 == 0 { sample(frame) }
    }
}
