import Foundation
import simd

// The Swift side of tools/streettrace.mjs: the trace's line format (tools/streettrace/common.mjs)
// and what every module's trace is handed. One file a module beside this one,
// `Trace<Module>.swift`, defining `func traceMain(_ ctx: TraceContext)`; `build.sh <module>`
// compiles that one with the Swift files listed in `<module>.files`.

final class TraceOut {
    private var lines: [String] = []
    private func fmt(_ v: Any?) -> String {
        switch v {
        case nil: return "-"
        case let b as Bool: return b ? "1" : "0"
        case let i as Int: return String(i)
        case let d as Double: return d == 0 ? "0" : d == d.rounded() && abs(d) < 1e15 ? String(Int64(d)) : "\(d)"
        case let f as Float: return fmt(Double(f))
        case let s as String: return s.isEmpty ? "-" : s.replacingOccurrences(of: " ", with: "_")
        case let a as [Double]: return a.map { fmt($0) }.joined(separator: " ")
        case let a as [Float]: return a.map { fmt(Double($0)) }.joined(separator: " ")
        case let a as [Any?]: return a.map { fmt($0) }.joined(separator: " ")
        case let o as Any?: if let o { return "\(o)" } else { return "-" }
        }
    }
    /// One line: `step tag key values...`. A nil prints `-`, a Bool `1`/`0`, arrays are flattened.
    func line(_ step: Int, _ tag: String, _ key: Any?, _ vals: Any?...) {
        var s = "\(step) \(tag) \(fmt(key))"
        for v in vals {
            let t = fmt(v)
            if !t.isEmpty { s += " " + t }
        }
        lines.append(s)
    }
    /// Every node under `roots`, in the kit's own order (three's traversal order).
    func nodes(_ step: Int, _ kit: Kit, _ roots: [KitNode]) {
        func name(_ n: KitNode) -> String { n.name.isEmpty ? n.type : n.name }
        func walk(_ n: KitNode, _ path: String, _ shown: Bool) {
            let on = shown && n.visible
            let q = n.quaternion.vector
            line(step, "N", path, on, n.visible, [n.position.x, n.position.y, n.position.z], [q.x, q.y, q.z, q.w],
                 [n.scale.x, n.scale.y, n.scale.z])
            for (k, c) in kit.children(of: n).enumerated() { walk(c, "\(path)/\(k):\(name(c))", on) }
        }
        for (r, root) in roots.enumerated() { walk(root, "\(r):\(name(root))", true) }
    }
    /// Instanced pools, sorted by name.
    func pools(_ step: Int, _ sets: [String: InstanceSet]) {
        for name in sets.keys.sorted() {
            let set = sets[name]!
            line(step, "I", name, set.count)
            if set.count == 0 { continue }
            line(step, "IM", name, Array(set.matrices.prefix(set.count * 16)))
            if !set.colors.isEmpty { line(step, "IC", name, Array(set.colors.prefix(set.count * 3))) }
            if !set.alphas.isEmpty { line(step, "IA", name, Array(set.alphas.prefix(set.count))) }
        }
    }
    func write(_ path: String) throws {
        try (lines.joined(separator: "\n") + "\n").write(toFile: path, atomically: true, encoding: .utf8)
    }
}

struct TraceContext {
    /// The scenario tools/streettrace/<module>.mjs wrote: `seed`, `run`, `steps`, `every`, `dt`, the
    /// taxi's `path`, and whatever else the module's trace put there.
    let scenario: [String: Any]
    /// Data/street.json.
    let street: [String: Any]
    let net: RoadNet
    /// The scenario's `nodes`: the web scene graph under the module's roots, as the kit holds it.
    let kit: Kit
    let trace: TraceOut
    let simPath: String
    var seed: Int { StreetJSON.i(scenario["seed"]) }
    var run: Int { StreetJSON.i(scenario["run"]) }
    var steps: Int { StreetJSON.i(scenario["steps"]) }
    var every: Int { StreetJSON.i(scenario["every"]) }
    var dt: Double { StreetJSON.d(scenario["dt"]) }
    /// The kit's top-level nodes, in order: the roots the web side dumped.
    var roots: [KitNode] { kit.roots.map { kit.nodes[$0] } }
}

/// A car to script: on the network's first lane, every field at its default.
func traceCar(_ net: RoadNet) -> Car {
    let lane = net.lanes[0]
    return Car(d: 0, i: 0, j: 0, s: 0, lane: lane, isTruck: false, colorIndex: 0, model: nil, phase: 0)
}
