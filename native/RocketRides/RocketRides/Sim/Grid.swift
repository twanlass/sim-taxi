import Foundation

// city/grid.js at its defaults: the small city (5 x 6 blocks, one row of them river), `touch`
// streets (9 wide), the wider pavement, the river's extra quarter block. The `?<feature>=classic`
// variants are not ported. Which lines are arterial, which segments are closed and which row is
// the river are the layout's, read from Data/sim.json (tools/simstate.mjs) by `Grid.load`.

struct XZ: Equatable { var x: Double; var z: Double }

let GRID_I = 5
let GRID_J = 6
let ROAD_W = 9.0
let BLOCK = 12.0
let SIDEWALK_EXTRA = 0.75
let PITCH = BLOCK + ROAD_W + 2 * SIDEWALK_EXTRA   // 22.5
let LANE = ROAD_W / 4
let HALF_ROAD = ROAD_W / 2
let SPAN_X = Double(GRID_I) * PITCH
let RIVER_EXTRA = BLOCK * 0.25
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
    /// Closed segment ends, `i,j,d` (isSegmentClosed's answer for every junction and direction).
    static var closed = Set<Int>()
    static func key(_ i: Int, _ j: Int, _ d: Int) -> Int { (i * 100 + j) * 4 + d }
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
    if ni < 0 || ni > GRID_I || nj < 0 || nj > GRID_J { return nil }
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
    let onX = j == 0 || j == GRID_J
    let onZ = i == 0 || i == GRID_I
    if onX && onZ { return nil }
    if onX { return "x" }
    if onZ { return "z" }
    return nil
}
func isRingCorner(_ i: Int, _ j: Int) -> Bool { (i == 0 || i == GRID_I) && (j == 0 || j == GRID_J) }
func isUnsignalised(_ i: Int, _ j: Int) -> Bool { ringAxisAt(i, j) != nil || isRingCorner(i, j) }
func riverRow() -> Int? { Grid.riverRowIndex }
func riverBanks() -> (z0: Double, z1: Double)? {
    guard let r = Grid.riverRowIndex else { return nil }
    return (lineZ(r) + halfRoadX(r), lineZ(r + 1) - halfRoadX(r + 1))
}
func legalExits(_ dIn: Int, _ i: Int, _ j: Int) -> [Int] {
    var out: [Int] = []
    for d in [dIn, rightOf(dIn), leftOf(dIn)] where nextIntersection(d, i, j) != nil && !isSegmentClosed(i, j, d) { out.append(d) }
    return out
}
