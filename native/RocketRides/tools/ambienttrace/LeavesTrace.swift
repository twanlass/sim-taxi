// deps: Game/Leaves.swift
import Foundation

// tools/ambienttrace/leaves.mjs, line for line.
func traceLeaves(_ t: TraceOut) {
    var cell = LeafCell(on: false, x: 0, z: 0, r: 14, dirX: 0.8, dirZ: -0.6)
    var ramp: Double? = nil
    let squall = LeafSquall(cell: { cell }, drizzleReach: { ramp }, rainAt: { x, z in
        let dx = x - cell.x
        let dz = z - cell.z
        return max(0, 1 - (dx * dx + dz * dz).squareRoot() / (cell.r * 1.2))
    })
    let leaves = Leaves(rng: Rng(TRACE_RUN + 337), section: t.ambient.section("leaves"), squall: squall, burstRng: Rng(TRACE_RUN + 383))
    let red = V3(0.43, 0.11, 0.03)
    let green = V3(0.078, 0.275, 0.068)
    let grey = V3(0.2, 0.2, 0.2)
    for frame in 0...14400 {
        let seg = frame / 1800
        let u = Double(frame % 1800) / 1800
        cell.on = seg != 2 && seg != 5 && seg != 7
        ramp = seg >= 4 ? 1.6 : nil
        if seg == 0 { cell.x = -10 + 70 * u; cell.z = -13 }
        if seg == 1 { cell.x = 34; cell.z = -13 + 48 * u }
        if seg == 3 { cell.x = -23 + 4 * u; cell.z = -35; cell.r = 9 }
        if seg == 4 { cell.x = 60 - 70 * u; cell.z = -16; cell.r = 14 }
        if seg == 6 { cell.x = 34 - 20 * u; cell.z = 35 + 10 * u; cell.dirX = -0.6; cell.dirZ = 0.8 }
        if frame == 100 { leaves.burst(40, 5.3, -12, 2.1, red, 25, vx: 14, vz: -9, groundY: 0.44) }
        if frame == 400 { leaves.burst(-48, 0.78, -1.5, 0.72, green, 6, vx: -3, vz: 0.5, groundY: 0.44) }
        if frame == 401 { leaves.burst(-48, 0.78, -1.5, 0.72, grey, 1, vx: -3, vz: 0.5, groundY: 0.44) }
        if frame == 3700 { leaves.burst(0, 4, 0, 1.5, grey, 12) }
        if frame == 3800 { leaves.burst(0, 4, 0, 1.5, red, 0, vx: 1) }
        if frame > 9000 && frame < 9600 && frame % 40 == 0 { leaves.burst(Double(30 + (frame % 7)), 4.5, 34, 1.8, green, 20, vx: 18.7, vz: 0, groundY: 0.44) }
        leaves.update(1.0 / 60)
        if frame % 120 == 0 {
            let at = leaves.positions()
            let s = leaves.stats()
            t.emit(frame, state: .o([
                ("falling", .i(s.falling)), ("lying", .i(s.lying)), ("shed", .i(s.shed)),
                ("slots", .a(at.map { .i($0.slot) })), ("down", .a(at.map { .i($0.lying ? 1 : 0) })),
                ("at", .a(at.map { .nums([$0.x, $0.y, $0.z]) })),
            ]), buf: .o([("leaves", tracePool(leaves.set))]))
        }
    }
}
