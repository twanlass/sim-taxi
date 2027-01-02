import Foundation

// city/grid.js at its defaults: the small city (5 x 6 blocks, one row of them river), `touch`
// streets (9 wide), the wider pavement, the river's extra quarter block and the sandbar's strips of land. The `?<feature>=classic`
// variants are not ported. Which lines are arterial, which segments are closed and which row is
// the river are the layout's, read from Data/sim.json (tools/simstate.mjs) by `Grid.load`.

struct XZ: Equatable { var x: Double; var z: Double }

let GRID_I = 5
let GRID_J = 6
let ROAD_W = 9.0
let BLOCK = 12.0
let SIDEWALK_EXTRA = 1.15
/// The walk round a park, kerb rim to grass.
let PARK_WALK = 1.0 + max(0, SIDEWALK_EXTRA - 0.75) * 1.5
let PITCH = BLOCK + ROAD_W + 2 * SIDEWALK_EXTRA   // 23.3
let LANE = ROAD_W / 4
let HALF_ROAD = ROAD_W / 2
let SPAN_X = Double(GRID_I) * PITCH
/// The strip of land between each bank road's kerb and the bridges' abutments (city/sandbar.js): the water
/// swells out into it between the bridges, and under every deck the channel is the old 15 units.
let BANK_LAND = 7.0
/// How round a bank's corner is where the bank road meets the road to a bridge.
let BANK_CORNER = 3.0
let RIVER_EXTRA = BLOCK * 0.25 + 2 * BANK_LAND
let SPAN_Z = Double(GRID_J) * PITCH + RIVER_EXTRA
let HALF_SPAN_X = SPAN_X / 2
let HALF_SPAN_Z = SPAN_Z / 2
let MAX_SPAN = max(SPAN_X, SPAN_Z)
let ARTERIAL_EXTRA = 8.0 / 3
let ARTERIAL_ROAD_W = ROAD_W + ARTERIAL_EXTRA
let HALF_ARTERIAL = ARTERIAL_ROAD_W / 2
let LANE_TO_KERB = HALF_ROAD - LANE

enum Grid {
    static var arterialX = Set<Int>()
    static var arterialZ = Set<Int>()
    static var riverRowIndex: Int? = nil
    /// The first line of roads along X: 0, or -1 with the row of lots past the north ring road (`northRow()`).
    static var northRowIndex = 0
    /// How much further the island runs north for that row (`northReach`).
    static var northReach = 0.0
    /// Closed segment ends, `i,j,d` (isSegmentClosed's answer for every junction and direction).
    static var closed = Set<Int>()
    static func key(_ i: Int, _ j: Int, _ d: Int) -> Int { (i * 100 + j) * 4 + d }

    // The Y and the V (`setBends`), as Data/sim.json `bends` gives them, all keyed on `key(i, j, d)`
    // with d 0 where a junction is meant.
    static var movedNodes: [Int: (x: Double, z: Double, mid: Bool)] = [:]
    static var bentSegments = Set<Int>()
    /// Junctions whose corner pin would stand in a bend.
    static var squareless = Set<Int>()
    /// The V's own: no turn from one arm into the other.
    static var forks = Set<Int>()
    /// The two arms of a hand-bent street's tight pair, by corner.
    static var tight: [Int: (Int, Int)] = [:]
    /// How much further an arm's junction reaches (`bendMouths`).
    static var mouths: [Int: Double] = [:]
}

func lineX(_ i: Int) -> Double { Double(i) * PITCH - HALF_SPAN_X }
private func riverShift(_ j: Int) -> Double {
    guard let r = Grid.riverRowIndex else { return RIVER_EXTRA / 2 }
    return j > r ? RIVER_EXTRA : 0
}
func lineZ(_ j: Int) -> Double { Double(j) * PITCH - HALF_SPAN_Z + riverShift(j) }
func riverMidZ() -> Double? {
    guard let r = Grid.riverRowIndex else { return nil }
    return (Double(r) + 0.5) * PITCH - HALF_SPAN_Z + RIVER_EXTRA / 2
}
func gridZ(_ z: Double) -> Double {
    guard let mid = riverMidZ() else { return z - RIVER_EXTRA / 2 }
    return z > mid ? z - RIVER_EXTRA : z
}
func lineIndexZ(_ z: Double) -> Int { Int(jsRound((gridZ(z) + HALF_SPAN_Z) / PITCH)) }
/// `Math.round`: halves go up, toward +infinity (not away from zero, as Swift's `.rounded()` does).
func jsRound(_ x: Double) -> Double { (x + 0.5).rounded(.down) }

// The Y and V intersections (city/yjunction.js): two junctions stand off their lattice points, each
// with its two side arms bent to meet it. The indices and direction codes still describe them, so
// only code that asks *where* a junction is, or assumes a street runs straight, has to know.
/// Is (i, j) a Y or a V, or the mid-point of a V's long stem?
func isYJunction(_ i: Int, _ j: Int) -> Bool { Grid.movedNodes[Grid.key(i, j, 0)] != nil }
/// Where junction (i, j) stands: `lineX(i)`/`lineZ(j)` everywhere but at the Y and the V.
func nodeX(_ i: Int, _ j: Int) -> Double { Grid.movedNodes[Grid.key(i, j, 0)]?.x ?? lineX(i) }
func nodeZ(_ i: Int, _ j: Int) -> Double { Grid.movedNodes[Grid.key(i, j, 0)]?.z ?? lineZ(j) }
func isBentSegment(_ i: Int, _ j: Int, _ d: Int) -> Bool { Grid.bentSegments.contains(Grid.key(i, j, d)) }
/// Does a bent street end at (i, j)? There the network knows where the lanes start, and the grid doesn't.
func isBendEnd(_ i: Int, _ j: Int) -> Bool { isYJunction(i, j) || (0..<4).contains { isBentSegment(i, j, $0) } }
/// A corner pin (`cornerFor`) at (i, j) would stand on a kerb that has moved.
func isCornerBent(_ i: Int, _ j: Int) -> Bool { Grid.squareless.contains(Grid.key(i, j, 0)) }
func bendMouth(_ i: Int, _ j: Int, _ d: Int) -> Double { Grid.mouths[Grid.key(i, j, d)] ?? 0 }

func isArterialX(_ j: Int) -> Bool { Grid.arterialX.contains(j) }
func isArterialZ(_ i: Int) -> Bool { Grid.arterialZ.contains(i) }
func halfRoadX(_ j: Int) -> Double { Grid.arterialX.contains(j) ? HALF_ARTERIAL : HALF_ROAD }
func halfRoadZ(_ i: Int) -> Double { Grid.arterialZ.contains(i) ? HALF_ARTERIAL : HALF_ROAD }
func laneOffX(_ j: Int) -> Double { halfRoadX(j) - LANE_TO_KERB }
func laneOffZ(_ i: Int) -> Double { halfRoadZ(i) - LANE_TO_KERB }

enum DIR { static let PX = 0, PZ = 1, NX = 2, NZ = 3 }
func isXAxis(_ d: Int) -> Bool { d == 0 || d == 2 }
func dirSign(_ d: Int) -> Double { d == 0 || d == 1 ? 1 : -1 }
func rightOf(_ d: Int) -> Int { (d + 1) % 4 }
func leftOf(_ d: Int) -> Int { (d + 3) % 4 }
func opposite(_ d: Int) -> Int { (d + 2) % 4 }
func dirYaw(_ d: Int) -> Double { [0, -Double.pi / 2, Double.pi, Double.pi / 2][d] }

func laneOffsetFor(_ d: Int, _ i: Int, _ j: Int) -> Double { isXAxis(d) ? laneOffX(j) : laneOffZ(i) }

func nextIntersection(_ d: Int, _ i: Int, _ j: Int) -> (i: Int, j: Int)? {
    let ni = i + (d == DIR.PX ? 1 : d == DIR.NX ? -1 : 0)
    let nj = j + (d == DIR.PZ ? 1 : d == DIR.NZ ? -1 : 0)
    if ni < 0 || ni > GRID_I || nj < northRow() || nj > GRID_J { return nil }
    return (ni, nj)
}
func isSegmentClosed(_ i: Int, _ j: Int, _ d: Int) -> Bool {
    if nextIntersection(d, i, j) == nil { return true }
    return Grid.closed.contains(Grid.key(i, j, d))
}
func junctionReach(_ d: Int, _ i: Int, _ j: Int) -> Double {
    let alongX = isXAxis(d)
    let crossOpen = alongX
        ? !(isSegmentClosed(i, j, DIR.PZ) && isSegmentClosed(i, j, DIR.NZ))
        : !(isSegmentClosed(i, j, DIR.PX) && isSegmentClosed(i, j, DIR.NX))
    if crossOpen { return alongX ? halfRoadZ(i) : halfRoadX(j) }
    return alongX ? halfRoadX(j) : halfRoadZ(i)
}
func laneOffsetCoord(_ d: Int, _ i: Int, _ j: Int) -> Double {
    if isXAxis(d) { return lineZ(j) + dirSign(d) * laneOffX(j) }
    return lineX(i) - dirSign(d) * laneOffZ(i)
}
func entryPoint(_ d: Int, _ i: Int, _ j: Int) -> XZ {
    let reach = junctionReach(d, i, j)
    if isXAxis(d) { return XZ(x: lineX(i) - dirSign(d) * reach, z: laneOffsetCoord(d, i, j)) }
    return XZ(x: laneOffsetCoord(d, i, j), z: lineZ(j) - dirSign(d) * reach)
}
func exitPoint(_ d: Int, _ i: Int, _ j: Int) -> XZ {
    let reach = junctionReach(d, i, j)
    if isXAxis(d) { return XZ(x: lineX(i) + dirSign(d) * reach, z: laneOffsetCoord(d, i, j)) }
    return XZ(x: laneOffsetCoord(d, i, j), z: lineZ(j) + dirSign(d) * reach)
}
func ringAxisAt(_ i: Int, _ j: Int) -> String? {
    let onX = j <= 0 || j == GRID_J   // the north row's street is ring as well
    let onZ = i == 0 || i == GRID_I
    if onX && onZ { return nil }
    if onX { return "x" }
    if onZ { return "z" }
    return nil
}
func isRingCorner(_ i: Int, _ j: Int) -> Bool { (i == 0 || i == GRID_I) && (j <= 0 || j == GRID_J) }
func isUnsignalised(_ i: Int, _ j: Int) -> Bool { ringAxisAt(i, j) != nil || isRingCorner(i, j) }
func riverRow() -> Int? { Grid.riverRowIndex }
/// Line -1 is the street behind the north row's lots. Its junctions are in the network and cars drive them; `GRID_J`
/// and every loop from 0 still mean the city proper.
func northRow() -> Int { Grid.northRowIndex }
/// The bank roads' kerb lines, facing each other across the river.
func riverRoadKerbs() -> (z0: Double, z1: Double)? {
    guard let r = Grid.riverRowIndex else { return nil }
    return (lineZ(r) + halfRoadX(r), lineZ(r + 1) - halfRoadX(r + 1))
}
/// The two abutment lines: what a bridge spans, `BANK_LAND` out from each kerb.
func riverBanks() -> (z0: Double, z1: Double)? {
    guard let k = riverRoadKerbs() else { return nil }
    return (k.z0 + BANK_LAND, k.z1 - BANK_LAND)
}
/// No U-turn, no leaving the map, no closed roads, and at the V no doubling back round the point from
/// one arm into the other. On the grid the two arms are one straight street, so that is the turn that isn't one.
/// A hand-bent street's tight pair is a corner on the grid, so it names the two arms (`Grid.tight`).
func legalExits(_ dIn: Int, _ i: Int, _ j: Int) -> [Int] {
    var out: [Int] = []
    for d in [dIn, rightOf(dIn), leftOf(dIn)] where nextIntersection(d, i, j) != nil && !isSegmentClosed(i, j, d) {
        if let t = Grid.tight[Grid.key(i, j, 0)] {
            let back = opposite(dIn)
            if (d == t.0 || d == t.1) && (back == t.0 || back == t.1) { continue }
        } else if d == dIn && Grid.forks.contains(Grid.key(i, j, 0)) && isBentSegment(i, j, d) { continue }
        out.append(d)
    }
    return out
}
