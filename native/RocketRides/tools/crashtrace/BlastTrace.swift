// deps: Game/Blast.swift
import Foundation

// tools/crashtrace/blast.mjs, line for line.
func traceBlast(_ t: TraceOut) {
    let DT = 1.0 / 60
    let input = t.input()
    let blast = Blast(Rng(TRACE_RUN + 88))
    let shells: [CrNode] = input["shells"].list.map { let n = CrNode(); n.position = $0.vec3; return n }
    let parent = CrNode()
    parent.position = CV3(1, 0, -1)
    parent.setEuler(0, 0.4, 0)
    parent.add(shells[4])
    func hex(_ s: AnyObject?) -> CV3? {
        guard let s = s as? String else { return nil }
        return CM.color(Int(s.dropFirst(), radix: 16)!)
    }
    let script = input["script"]
    for frame in 0...520 {
        for (k, g) in shells.enumerated() { g.position.x += 0.03 * Double(k + 1); g.position.z -= 0.02 * Double(k) }
        let steps = script["\(frame)"].list
        for step in steps {
            let what = step[0].string
            let a = { (i: Int) in step[i + 1] }
            switch what {
            case "fire": blast.fire(a(0).num, a(1).num, hex(a(2).value as AnyObject?), a(3).num, a(4).num)
            case "shock": blast.shock(a(0).num, a(1).num, y: a(2).num, tint: hex(a(3).value as AnyObject?), yaw: a(4).num, speed: a(5).num)
            case "burn": blast.burn(shells[a(0).int], scale: a(1).num)
            case "style": blast.setStyle(a(0).string)
            default: break
            }
        }
        blast.update(frame % 30 < 5 ? DT * 0.18 : frame % 97 == 0 ? 1.0 / 15 : DT)
        let tyre = blast.tyreAt(frame % 8, Double(frame % 50) * 0.05)
        if frame % 3 == 0 || !steps.isEmpty {
            t.emit(frame, state: .o([
                ("active", .i(blast.active())), ("collar", .b(blast.wantsCollar())), ("style", .s(blast.styleName)),
                ("tyreAt", .nums([tyre.position.x, tyre.position.y, tyre.position.z, tyre.travel])),
            ]), buf: .o([
                ("rings", tracePool(blast.ringMesh.set())), ("glows", tracePool(blast.glowMesh.set())), ("shards", tracePool(blast.shardMesh.set())),
                ("tyres", tracePool(blast.tyreMesh.set())), ("puffs", tracePool(blast.puffMesh.set())),
                ("fire", .f32(blast.puffMesh.extras[1].array)),
            ]))
        }
    }
}
