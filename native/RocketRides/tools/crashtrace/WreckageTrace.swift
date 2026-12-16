// deps: Game/Wreckage.swift
import Foundation

// tools/crashtrace/wreckage.mjs, line for line. The materials' colours are Entry.colors (the web
// writes them into each material; a cleared or never-taken shell has its paint as built).
func traceWreckage(_ t: TraceOut) {
    let DT = 1.0 / 60
    let shells = t.input()["shells"].list
    var puffs: [J] = []
    let wreckage = Wreckage(smoke: { x, y, z in puffs.append(.nums([x, y, z])) })
    let groups: [CrNode] = shells.map { s in
        let g = CrNode()
        g.position = s["at"].vec3
        g.setEuler(0, s["yaw"].num, 0, "YXZ")
        g.scale = CV3(repeating: s["scale"].num)
        return g
    }
    let paints: [[CV3]] = shells.map { $0["colors"].list.map { $0.vec3 } }
    var entryOf: [Int: Wreckage.Entry] = [:]
    wreckage.take(nil)
    for frame in 0...560 {
        for (k, s) in shells.enumerated() where Int(s["late"].optNum ?? 0) == frame {
            let o = s["opts"]
            var opts = Wreckage.Options()
            opts.driftX = o["driftX"].num; opts.driftZ = o["driftZ"].num; opts.spin = o["spin"].num
            if let lean = o["lean"].optNum { opts.lean = lean }
            if let len = o["len"].optNum { opts.len = len }
            if let width = o["width"].optNum { opts.width = width }
            opts.hideBefore = o["hideBefore"].bool
            wreckage.take(groups[k], opts, materials: paints[k])
            entryOf[k] = wreckage.entries.last!
        }
        if frame >= 100 && frame < 140 { wreckage.seek(Double(frame - 120) * 0.05) }
        else if frame == 140 { wreckage.seek() }
        else { wreckage.update(frame % 30 < 6 ? DT * 0.18 : DT) }
        var handed: J = .null
        if frame == 550 {
            let back = wreckage.clear()
            handed = .a(back.map { o in .i(groups.firstIndex { $0 === o } ?? -1) })
            entryOf.removeAll()
        }
        if frame % 2 == 0 || frame == 550 {
            t.emit(frame, state: .o([
                ("pending", .i(wreckage.pending())), ("puffs", .a(puffs)), ("handed", handed),
                ("shells", .a(groups.indices.map { k in
                    let g = groups[k]
                    let colors = entryOf[k]?.colors ?? paints[k]
                    return .o([("node", traceNode(p: g.position, q: g.quaternion, s: g.scale, visible: g.visible)), ("colors", .a(colors.map { .v3($0) }))])
                })),
            ]))
            puffs = []
        }
    }
}
