import Foundation

// What the moving world (Game/Drawbridge.swift, Boats.swift, LTrain.swift) asks of city/grid.js,
// city/ground.js and city/river.js beyond what Sim/Grid.swift and Sim/RoadNet.swift already answer,
// at the defaults: the small city, so no harbor (HARBOR_REACH 0), no west edge (WEST_REACH 0), no
// north park, and the edge fog bank on (EDGE_FOG), which is why the river never shoals at its mouth.
// It lives beside its callers rather than in Sim/ only because Sim/ belonged to another slice when
// this was written; every name is the web's and can move there.

// --- city/grid.js ---------------------------------------------------------------------------------

/// The island's margin past each ring road, before the fade.
let SLAB_MARGIN = ROAD_W * 3
/// The old coast, measured from the origin, on either side.
let COAST_X = (SPAN_X + SLAB_MARGIN) / 2
/// Where the island ends to the west and to the east (WEST_REACH and HARBOR_REACH are 0 here).
func coastWest() -> Double { -COAST_X }
func coastEast() -> Double { COAST_X }
/// The same pair along z: the north edge and the south one, as z (north is negative).
func coastNorth() -> Double { -(SPAN_Z + SLAB_MARGIN) / 2 - Grid.northReach }
func coastSouth() -> Double { (SPAN_Z + SLAB_MARGIN) / 2 }

// Sized off what has to stay clear: 2.4 of island leaves 1.28 of asphalt shoulder either side.
let MEDIAN_W = 2.4
// How far short of the junction box the island stops.
let MEDIAN_END_GAP = 1.8
// Below this a run is a stub rather than a planter.
private let MEDIAN_MIN_LEN = 4.0

func isRiverGap(_ k: Int) -> Bool { Grid.riverRowIndex != nil && k == Grid.riverRowIndex! }

struct MedianRun { let axis: String; let line: Int; let k: Int; let from: Double; let to: Double }

/// Every stretch of planted median in the city: one per gap between junctions on every arterial,
/// skipping the closed gaps and the bridges. (The web's also carries the rectangle; nothing moving
/// reads it.) The arterial lines are walked in ascending order: the web walks a Set in insertion
/// order, which `setArterials` fills ascending.
func medianRuns() -> [MedianRun] {
    var runs: [MedianRun] = []
    func add(_ axis: String, _ line: Int, _ k: Int) {
        // `k` names the gap: between crossing lines k and k + 1.
        let i = axis == "x" ? k : line
        let j = axis == "x" ? line : k
        if isSegmentClosed(i, j, axis == "x" ? DIR.PX : DIR.PZ) { return }
        // A z-running arterial crossing the river is on a bridge for the whole gap.
        if axis == "z" && isRiverGap(k) { return }
        let nearHalf = axis == "x" ? halfRoadZ(k) : halfRoadX(k)
        let farHalf = axis == "x" ? halfRoadZ(k + 1) : halfRoadX(k + 1)
        // An arm of the V lands on its street at a slant, and its mouth is that much longer.
        let dir = axis == "x" ? DIR.PX : DIR.PZ
        let (i1, j1) = axis == "x" ? (k + 1, line) : (line, k + 1)
        let from = (axis == "x" ? lineX(k) : lineZ(k)) + nearHalf + MEDIAN_END_GAP + bendMouth(i, j, dir)
        let to = (axis == "x" ? lineX(k + 1) : lineZ(k + 1)) - farHalf - MEDIAN_END_GAP - bendMouth(i1, j1, opposite(dir))
        if to - from < MEDIAN_MIN_LEN { return }
        runs.append(MedianRun(axis: axis, line: line, k: k, from: from, to: to))
    }
    for line in Grid.arterialX.sorted() { for k in 0..<GRID_I { add("x", line, k) } }
    for line in Grid.arterialZ.sorted() { for k in 0..<GRID_J { add("z", line, k) } }
    return runs
}

// --- city/ground.js -------------------------------------------------------------------------------

/// How far past the coast the ground fades to sky.
let EDGE_FADE = 16.0

// --- city/river.js --------------------------------------------------------------------------------

let WATER_Y = -2.0
let RAIL_W = 0.14
let BARGE_AIR = 1.63
let TUG_AIR = 3.4

struct BridgeSpan {
    let line: Int
    let kind: String
    /// The two junctions the crossing runs between: `row` and `row + 1`.
    let row: Int
    let z0: Double, z1: Double
    let cx: Double
    let half: Double
    let outer: Double
}

extension River {
    /// The line the lifting span is on, or nil.
    static func drawbridgeLine() -> Int? { crossings.firstIndex(of: "draw") }
    /// The water's two edges in z: the channel between the embankment walks.
    static func waterEdges() -> (z0: Double, z1: Double)? {
        guard let banks = riverBanks() else { return nil }
        return (banks.z0 + EMBANK_WALK, banks.z1 - EMBANK_WALK)
    }
    static func bridgeSpan(_ i: Int) -> BridgeSpan? {
        guard let banks = riverBanks(), let row = riverRow() else { return nil }
        return BridgeSpan(line: i, kind: riverCrossing(i) ?? "water", row: row, z0: banks.z0, z1: banks.z1, cx: lineX(i),
                          half: halfRoadZ(i), outer: halfRoadZ(i) + DECK_OVERHANG)
    }
    /// The coast on x's side of the map, as a distance from the origin.
    static func coastFor(_ x: Double) -> Double { x < 0 ? -coastWest() : coastEast() }
    /// The water's surface at x. With the edge fog bank on (the default) the river runs out to sea at
    /// one level: `shoalMix` answers 0 before it looks at x, so the mouth's shoal is not ported.
    static func waterHeightAt(_ x: Double) -> Double { WATER_Y }
}
