// deps: Game/Vanish.swift
import Foundation

// tools/crashtrace/vanish.mjs, line for line. A hidden material keeps opacity 1 and is never
// faded on the web; a CrNode carries the faded one as `opacity` (LOOK in Vanish.swift).
func traceVanish(_ t: TraceOut) {
    let DT = 1.0 / 60
    let shells = t.input()["shells"].list
    let vanish = Vanish()
    let groups: [CrNode] = shells.map { s in
        let g = CrNode()
        g.position = s["at"].vec3
        g.setEuler(0.1, s["yaw"].num, -0.05)
        g.scale = s["scale"].vec3
        return g
    }
    var taken = Set<Int>()
    vanish.take(nil)
    for frame in 0...90 {
        for (k, s) in shells.enumerated() where Int(s["late"].optNum ?? 0) == frame {
            let o = s["opts"]
            vanish.take(groups[k], duration: o["duration"].optNum ?? 0.34, driftX: o["driftX"].num, driftZ: o["driftZ"].num, spin: o["spin"].num)
            taken.insert(k)
        }
        vanish.update(frame % 10 < 3 ? DT * 0.18 : DT)
        t.emit(frame, state: .o([
            ("pending", .i(vanish.pending())),
            ("shells", .a(groups.enumerated().map { k, g in
                .o([("node", traceNode(p: g.position, q: g.quaternion, s: g.scale, visible: g.visible)), ("opacity", .n(g.opacity)),
                    ("hidden", .n(1)), ("transparent", .b(taken.contains(k)))])
            })),
        ]))
    }
}
