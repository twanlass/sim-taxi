import Foundation
import simd

// Data/world.json (tools/worldstate.mjs): the web's own answers for the one city the app ships to
// what Game/Drawbridge.swift, Boats.swift and LTrain.swift derive for themselves, and the paint the
// web swaps on a material at run time. `verify` is the guard: the port assumes the small city's
// flags and re-derives the plans from the grid, so a city, a flag or a web commit it no longer
// matches is refused at load rather than drawn wrong.

struct WorldState: Decodable {
    struct Flags: Decodable { let bigCity: Bool, harbor: Bool, westEdge: Bool, ltrainNS: Bool, ltrainWest: Bool, edgeFog: Bool }
    struct Span: Decodable { let line: Int; let kind: String; let row: Int; let z0: Double, z1: Double, cx: Double, half: Double, outer: Double }
    struct Edges: Decodable { let z0: Double, z1: Double }
    struct Run: Decodable { let axis: String; let line: Int; let k: Int; let from: Double, to: Double }
    struct RiverState: Decodable {
        let drawLine: Int?; let span: Span?; let edges: Edges?; let spans: [[Double]]; let coast: [Double]
        let edgeFade: Double; let waterY: [Double]; let medianRuns: [Run]
    }
    struct Arms: Decodable { let cx: Double, half: Double, z0: Double, z1: Double }
    struct DrawbridgeState: Decodable {
        let laneIds: [String]; let arms: Arms; let leafLen: Double; let openSeconds: Double
        /// The gate lamps' two colours, linear RGB (palette `lightYellow`, `gateLampOff`).
        let lampOn: [Double], lampOff: [Double]
    }
    struct BoatsState: Decodable { let wake: [Float] }
    struct StreetPropsState: Decodable { let plan: [StreetPropPlan]; let halves: [String: StreetPropHalf] }
    struct LTrainState: Decodable {
        let route: String; let line: Int; let x: Double, z: Double, from: Double, to: Double
        let columns: [Double]; let laneOff: Double, runTime: Double, fadeLift: Double, railTop: Double
    }
    let seed: Int
    let flags: Flags
    let river: RiverState
    let drawbridge: DrawbridgeState
    let boats: BoatsState
    /// Where the street props stand (the browser's plan, read back off the kit) and their footprints.
    let streetProps: StreetPropsState
    /// Where the hydrants stand (city/hydrants.js, city/riverwalk.js), read off the running game.
    let hydrants: [HydrantPlan]
    /// Where the wooden fences stand (city/fences.js).
    let fences: [FencePlan]
    let ltrain: LTrainState

    var lampOn: SIMD3<Float> { SIMD3(Float(drawbridge.lampOn[0]), Float(drawbridge.lampOn[1]), Float(drawbridge.lampOn[2])) }
    var lampOff: SIMD3<Float> { SIMD3(Float(drawbridge.lampOff[0]), Float(drawbridge.lampOff[1]), Float(drawbridge.lampOff[2])) }

    static func load(_ url: URL) throws -> WorldState {
        try JSONDecoder().decode(WorldState.self, from: Data(contentsOf: url))
    }

    /// Every place the port's own derivation disagrees with the web's, to 1e-9. Empty is a pass.
    /// Call it after `RoadNet.load` (which installs the grid's state) and with the city's network.
    func verify(net: RoadNet) -> [String] {
        var bad: [String] = []
        func eq(_ name: String, _ a: Double, _ b: Double) { if !(abs(a - b) <= 1e-9) { bad.append("\(name): web \(a), native \(b)") } }
        func same<T: Equatable>(_ name: String, _ a: T, _ b: T) { if a != b { bad.append("\(name): web \(a), native \(b)") } }
        // The flags Game/WorldGrid.swift is written for.
        same("flags.bigCity", flags.bigCity, false); same("flags.harbor", flags.harbor, false)
        same("flags.westEdge", flags.westEdge, false); same("flags.ltrainWest", flags.ltrainWest, false)
        same("flags.ltrainNS", flags.ltrainNS, true); same("flags.edgeFog", flags.edgeFog, true)

        let coast = [coastWest(), coastEast(), coastNorth(), coastSouth()]
        for k in 0..<4 { eq("coast[\(k)]", river.coast[k], coast[k]) }
        eq("edgeFade", river.edgeFade, EDGE_FADE)
        for (k, x) in [-80.0, 0, 80].enumerated() { eq("waterY[\(k)]", river.waterY[k], River.waterHeightAt(x)) }
        same("drawLine", river.drawLine, River.drawbridgeLine())
        if let w = river.span, let line = river.drawLine, let s = River.bridgeSpan(line) {
            same("span.row", w.row, s.row); same("span.kind", w.kind, s.kind)
            eq("span.z0", w.z0, s.z0); eq("span.z1", w.z1, s.z1); eq("span.cx", w.cx, s.cx)
            eq("span.half", w.half, s.half); eq("span.outer", w.outer, s.outer)
        } else if river.span != nil { bad.append("span: native has none") }
        if let w = river.edges, let e = River.waterEdges() { eq("edges.z0", w.z0, e.z0); eq("edges.z1", w.z1, e.z1) }
        let spans = River.bridgeLines().compactMap { River.bridgeSpan($0) }
        same("spans.count", river.spans.count, spans.count)
        for (k, s) in spans.enumerated() where k < river.spans.count {
            eq("spans[\(k)].0", river.spans[k][0], s.cx - s.outer); eq("spans[\(k)].1", river.spans[k][1], s.cx + s.outer)
        }
        let runs = medianRuns()
        same("medianRuns.count", river.medianRuns.count, runs.count)
        for (k, r) in runs.enumerated() where k < river.medianRuns.count {
            let w = river.medianRuns[k]
            same("medianRuns[\(k)]", "\(w.axis)\(w.line).\(w.k)", "\(r.axis)\(r.line).\(r.k)")
            eq("medianRuns[\(k)].from", w.from, r.from); eq("medianRuns[\(k)].to", w.to, r.to)
        }

        if let b = Drawbridge(net: net) {
            same("drawbridge.laneIds", drawbridge.laneIds, b.laneIds)
            eq("drawbridge.leafLen", drawbridge.leafLen, b.leafLen)
            eq("arms.cx", drawbridge.arms.cx, b.arms.cx); eq("arms.half", drawbridge.arms.half, b.arms.half)
            eq("arms.z0", drawbridge.arms.z0, b.arms.z0); eq("arms.z1", drawbridge.arms.z1, b.arms.z1)
            b.dispose()
        } else { bad.append("drawbridge: native has none") }
        eq("openSeconds", drawbridge.openSeconds, OPEN_SECONDS)

        if let p = planLTrain() {
            same("ltrain.route", ltrain.route, p.route); same("ltrain.line", ltrain.line, p.line)
            eq("ltrain.x", ltrain.x, p.x); eq("ltrain.z", ltrain.z, p.z)
            eq("ltrain.from", ltrain.from, p.from); eq("ltrain.to", ltrain.to, p.to); eq("ltrain.laneOff", ltrain.laneOff, p.laneOff)
            same("ltrain.columns.count", ltrain.columns.count, p.columns.count)
            for (k, a) in p.columns.enumerated() where k < ltrain.columns.count { eq("ltrain.columns[\(k)]", ltrain.columns[k], a) }
            if let t = LTrain(rng: Rng(1)) { eq("ltrain.runTime", ltrain.runTime, t.runTime) }
        } else { bad.append("ltrain: native has no plan") }
        eq("ltrain.fadeLift", ltrain.fadeLift, LTrainK.FADE_LIFT)
        eq("ltrain.railTop", ltrain.railTop, LTrainK.RAIL_TOP)
        return bad
    }
}
