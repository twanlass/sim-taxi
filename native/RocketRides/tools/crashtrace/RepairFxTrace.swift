// deps: Game/RepairFx.swift Game/TaxiDamage.swift Game/TaxiDamageRig.swift Game/CarDamage.swift
import Foundation

// tools/crashtrace/repairfx.mjs, line for line.
func traceRepairFx(_ t: TraceOut) {
    let DT = 1.0 / 60
    let input = t.input()
    let s = input["site"]
    var calls: [J] = []
    var fxHooks = CrashFx()
    fxHooks.sparksBurst = { x, y, z, yaw, count, speed, reach, lift in
        calls.append(.a([.s("spark"), .n(x), .n(y), .n(z), .n(yaw), .i(count), .n(speed), .opt(reach), .opt(lift)]))
    }
    fxHooks.dustAdd = { x, z, yaw, scale, spread, tint, y, drift in
        calls.append(.a([.s("dust"), .n(x), .n(z), .n(yaw), .n(scale), .n(spread), .n(tint.x), .n(tint.y), .n(tint.z), .n(y), .opt(drift)]))
    }
    let fx = RepairFx(site: RepairFx.Site(curtainX: s["curtainX"].num, doorZ: s["doorZ"].num, doorW: s["doorW"].num),
                      apronY: input["apronY"].num, fx: fxHooks, rng: Rng(TRACE_RUN + 135))
    for frame in 0...900 {
        if frame == 5 || frame == 520 || frame == 700 { fx.start() }
        if frame == 400 || frame == 640 || frame == 860 { fx.stop() }
        fx.update(frame % 47 == 3 ? 1.0 / 15 : frame % 20 < 4 ? DT * 0.4 : DT)
        t.emit(frame, state: .o([
            ("working", .b(fx.working())), ("calls", .a(calls)),
            ("pool", .o([("v", .b(fx.pool.visible)), ("o", .n(fx.pool.opacity))])),
            ("gap", .o([("v", .b(fx.gap.visible)), ("o", .n(fx.gap.opacity))])),
        ]))
        calls = []
    }
}
