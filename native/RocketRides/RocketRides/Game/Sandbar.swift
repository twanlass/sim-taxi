import Foundation

// city/sandbar.js: where the river's banks curve and where the sandbar lies. The walls, the land, the
// railings and the beach are baked (Data/city.bin); what is here is what the moving world asks of them.
// `?sandbar=classic` (the straight channel) is not ported.

enum Sandbar {
    /// How much of a reach each of its two shoulders takes. The rest, in the middle, is at full swell.
    static let REACH_SHOULDER = 0.42
    private static let MID_SWELL = (north: 5.8, south: 5.5)
    private static let END_SWELL = 4.0
    private static let END_REACH = 26.0
    /// Straight water left either side of a bridge, past the ramp its walk comes up on (`WALK_RAMP`, river.js).
    private static let BRIDGE_CLEAR = 0.4
    private static let WALK_RAMP = 2.5
    private static let BOAT_SWING = 4.0
    private static let BOAT_LEAD = 2.0

    struct Reach { let x0: Double, x1: Double, north: Double, south: Double }

    private static func smooth01(_ t: Double) -> Double { let c = max(0, min(1, t)); return c * c * (3 - 2 * c) }

    /// The bend past the west ring road, put there by hand (Sim/HandMap.swift).
    private static var bend: RiverBend? { RiverBend.current }

    private static var plan: [Reach] = []
    private static var planned: (z0: Double, z1: Double, crossings: [String], bend: RiverBend?)?

    /// `planShore().reaches`: a swell at each end of the river, one bank each, and the big one with the
    /// sandbar in it between them, in the widest gap between two bridges.
    static func reaches() -> [Reach] {
        guard let banks = riverBanks() else { return [] }
        // The network is loaded once a launch, but the trace tools load it more than once. (Array `==` is one
        // pointer compare while nobody has written a new one, and this is asked a few thousand times a frame.)
        if let p = planned, p.z0 == banks.z0, p.z1 == banks.z1, p.crossings == River.crossings, p.bend === bend { return plan }
        planned = (banks.z0, banks.z1, River.crossings, bend)
        let lines = River.bridgeLines()
        plan = []
        let spans = lines.compactMap { River.bridgeSpan($0) }
        if spans.count < 2 { return [] }
        func reachTo(_ s: BridgeSpan) -> Double { s.outer + (s.kind == "fixed" ? WALK_RAMP : 0) + BRIDGE_CLEAR }
        var k = 0
        for n in 1..<spans.count where n + 1 < spans.count && lines[n + 1] - lines[n] > lines[k + 1] - lines[k] { k = n }
        let first = spans[0].cx - reachTo(spans[0])
        let last = spans[spans.count - 1].cx + reachTo(spans[spans.count - 1])
        plan = [
            // With a bend past it the swell there is the bend's own (`RiverBend.wideAt`).
            bend.map { Reach(x0: $0.x, x1: first, north: 0, south: 0) } ?? Reach(x0: first - END_REACH, x1: first, north: 0, south: END_SWELL),
            Reach(x0: spans[k].cx + reachTo(spans[k]), x1: spans[k + 1].cx - reachTo(spans[k + 1]), north: MID_SWELL.north, south: MID_SWELL.south),
            Reach(x0: last, x1: last + END_REACH, north: END_SWELL, south: 0),
        ]
        return plan
    }

    private static func swell(_ x0: Double, _ x1: Double, _ x: Double) -> Double {
        let w = (x1 - x0) * REACH_SHOULDER
        return smooth01((x - x0) / w) * smooth01((x1 - x) / w)
    }

    /// The water's two edges at a world x: `River.waterEdges`, plus whatever the banks give way by there.
    static func shoreAt(_ x: Double) -> (z0: Double, z1: Double) {
        guard let e = River.waterEdges() else { return (0, 0) }
        var n = 0.0, s = 0.0
        for r in reaches() where x > r.x0 && x < r.x1 {
            let b = swell(r.x0, r.x1, x)
            n += r.north * b
            s += r.south * b
        }
        if let bend {
            if x < bend.x { return (bend.bankZ(-1, x), bend.bankZ(1, x)) }
            if x < bend.x + bend.lead {
                let by = bend.wideAt(bend.x - x) / 2
                n += by
                s += bend.ease != nil ? bend.easeZ(x) - e.z1 : by
            }
        }
        return (e.z0 - n, e.z1 + s)
    }

    /// riverwalk.js `bankFloor`: the height of the bank at (x, z), or of the water past its edge; nil away from the river.
    static func bankFloor(_ x: Double, _ z: Double) -> Double? {
        guard let kerbs = riverRoadKerbs(), let banks = riverBanks(), z >= kerbs.z0, z <= kerbs.z1, x > coastWest(), x < coastEast() else { return nil }
        let shore = shoreAt(x)
        let south = z > 0.5 * (banks.z1 + shore.z0)
        if !south && !(z < 0.5 * (banks.z0 + shore.z1)) { return nil }
        // Not on a bridge's own road.
        if River.bridgeLines().contains(where: { abs(x - lineX($0)) <= halfRoadZ($0) }) || onCutCorner(x, z) { return nil }
        let land = south ? z >= shore.z1 : z <= shore.z0
        return land ? KERB_H + 0.01 : -2.0
    }

    /// How far off the middle of the river a boat steers at a world x, to pass the sandbar on the south.
    static func boatSwing(_ x: Double) -> Double {
        let r = reaches()
        return (r.count > 1 ? BOAT_SWING * swell(r[1].x0 - BOAT_LEAD, r[1].x1 + BOAT_LEAD, x) : 0) + (bend?.course(x).drop ?? 0)
    }
    /// How steeply that course runs across the map at x: 0 straight down the river, dz/dx round the bend.
    static func boatSlope(_ x: Double) -> Double { bend?.course(x).slope ?? 0 }
    /// How far west the bend's second turn ends, or 0 on a river without one.
    static func bendReach() -> Double { bend.map { -$0.x1 } ?? 0 }

    /// Whether (x, z) is on the tarmac a bank's rounded corner gave back to the road, outside every lane's own corridor.
    static func onCutCorner(_ x: Double, _ z: Double) -> Bool {
        guard let kerbs = riverRoadKerbs() else { return false }
        let d = min(z - kerbs.z0, kerbs.z1 - z)
        if d < 0 || d > BANK_CORNER { return false }
        return River.bridgeLines().contains { i in
            let u = abs(x - lineX(i)) - halfRoadZ(i)
            return u >= 0 && u <= BANK_CORNER && hypot(BANK_CORNER - u, BANK_CORNER - d) > BANK_CORNER
        }
    }
}
