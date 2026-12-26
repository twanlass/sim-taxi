import Foundation

// Where the park's people play: the plans `createProps` makes (city/blacktop.js `planCourt` and
// `planBoombox`, city/skatepark.js `planSkatepark`, city/pond.js), baked by tools/peoplestate.mjs
// into Data/people.json because they need the built city. With them, the few functions of those
// files the people ask at run time, same names and numbers.

private let KERB_H_ = 0.35                 // city/ground.js
private let GRASS_Y_ = KERB_H_ + 0.01

// --- city/blacktop.js ---------------------------------------------------------------------------
let COURT_TOP_Y = GRASS_Y_ + 0.05
let RIM_Y = COURT_TOP_Y + 4.6
let RIM_R = 0.42
let BOOMBOX_W = 1.3
let BOOMBOX_D = 0.42

struct PeopleXZ: Decodable { var x: Double; var z: Double }

struct Court: Decodable {
    struct Hoop: Decodable { let s: Double; let x: Double; let z: Double; let y: Double }
    let axis: String
    let len: Double, wid: Double, x: Double, z: Double
    /// The two rims, in world space. `s` is which end.
    let hoops: [Hoop]
    /// Half the playing surface, inside the lines.
    let halfU: Double, halfV: Double, rimU: Double

    /// Court (u along, v across) to the world.
    func toWorld(_ u: Double, _ v: Double) -> (x: Double, z: Double) {
        axis == "x" ? (x + u, z + v) : (x + v, z + u)
    }
}

func courtRect(_ court: Court, _ margin: Double = 0) -> (x0: Double, x1: Double, z0: Double, z1: Double) {
    let hx = (court.axis == "x" ? court.len : court.wid) / 2 + margin
    let hz = (court.axis == "x" ? court.wid : court.len) / 2 + margin
    return (court.x - hx, court.x + hx, court.z - hz, court.z + hz)
}

func onCourt(_ court: Court, _ x: Double, _ z: Double, _ margin: Double = 0) -> Bool {
    let r = courtRect(court, margin)
    return x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1
}

/// `planBoombox`'s answer: where the box stands and which way it faces.
struct BoomboxPlan: Decodable {
    let x: Double, y: Double, z: Double, yaw: Double
    let court: PeopleXZ
}

// --- city/skatepark.js --------------------------------------------------------------------------
let SKATE_TOP_Y = GRASS_Y_ + 0.05
let TRANS_R = 2.3
private let TRANS_TOP = 1.25
let LIP_H = TRANS_R * (1 - cos(TRANS_TOP))
let TRANS_RUN = TRANS_R * sin(TRANS_TOP)
let RAIL_H = 0.6
let RAIL_R = 0.06
let RAIL_HALF = 1.2
let BOX_H = 0.42
let BOX_TOP_HALF = 0.7
let BOX_KICK = 0.95

/// A lane down the flat. A class: the riders compare lanes by identity, as the web does.
final class SkateLane: Decodable {
    let v: Double
    let feature: String
    init(v: Double, feature: String) { self.v = v; self.feature = feature }
}

struct Skatepark: Decodable {
    let axis: String
    let len: Double, wid: Double, x: Double, z: Double
    let U: PeopleXZ, V: PeopleXZ
    let lipU: Double
    /// Where each transition leaves the floor.
    let transU: Double
    /// The two lanes down the flat: the rail's and the funbox's.
    let lanes: [SkateLane]

    func toWorld(_ u: Double, _ v: Double) -> (x: Double, z: Double) {
        (x + U.x * u + V.x * v, z + U.z * u + V.z * v)
    }
}

func skateRect(_ park: Skatepark, _ margin: Double = 0) -> (x0: Double, x1: Double, z0: Double, z1: Double) {
    let hx = (park.axis == "x" ? park.len : park.wid) / 2 + margin
    let hz = (park.axis == "x" ? park.wid : park.len) / 2 + margin
    return (park.x - hx, park.x + hx, park.z - hz, park.z + hz)
}

func onSkatepark(_ park: Skatepark, _ x: Double, _ z: Double, _ margin: Double = 0) -> Bool {
    let r = skateRect(park, margin)
    return x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1
}

/// The riding surface along a lane: its height above the slab and its slope, at `u`.
func surfaceAt(_ park: Skatepark, _ feature: String, _ u: Double) -> (h: Double, slope: Double) {
    let a = abs(u)
    let s: Double = u > 0 ? 1 : u < 0 ? -1 : 1
    if a >= park.lipU { return (LIP_H, 0) }
    if a > park.transU {
        let d = min(a - park.transU, TRANS_RUN)
        let root = max(1e-6, TRANS_R * TRANS_R - d * d).squareRoot()
        return (TRANS_R - root, s * (d / root))
    }
    if feature == "box" {
        if a <= BOX_TOP_HALF { return (BOX_H, 0) }
        if a < BOX_TOP_HALF + BOX_KICK {
            return (BOX_H * (1 - (a - BOX_TOP_HALF) / BOX_KICK), -s * (BOX_H / BOX_KICK))
        }
    }
    return (0, 0)
}

// The strip of floor down each long side that stays flat, and the funbox's width (city/skatepark.js).
let RAMP_SIDE = 0.18
private let BOX_W = 1.9

/// city/skatepark.js `skateHeight`: the height a free-driven taxi's wheel stands at over (x, z) on the
/// park, in world Y, or nil off the slab — the floor, the quarter pipes up their transitions to the
/// deck, and the funbox on its own lane (FreeDrive.swift `groundAt`).
func skateHeight(_ park: Skatepark, _ x: Double, _ z: Double) -> Double? {
    let dx = x - park.x
    let dz = z - park.z
    let u = dx * park.U.x + dz * park.U.z
    let v = dx * park.V.x + dz * park.V.z
    if abs(u) > park.len / 2 || abs(v) > park.wid / 2 { return nil }
    var h = 0.0
    if abs(u) > park.transU {
        if abs(v) <= park.wid / 2 - RAMP_SIDE { h = surfaceAt(park, "rail", u).h }
    } else if let box = park.lanes.first(where: { $0.feature == "box" }), abs(v - box.v) <= BOX_W / 2 {
        h = surfaceAt(park, "box", u).h
    }
    return SKATE_TOP_Y + h
}

// --- city/pond.js -------------------------------------------------------------------------------
struct PondPlan: Decodable {
    let shape: String?
    let x: Double, z: Double
    let hx: Double?, hz: Double?, rc: Double?, bank: Double?, r: Double?, water: Double?
}

/// Data/people.json.
struct PeopleState: Decodable {
    let seed: Int
    let constants: [String: Double]
    let court: Court?
    let boombox: BoomboxPlan?
    let skatepark: Skatepark?
    let pond: PondPlan?
    /// What the neighbors are placed by (tools/neighborsstate.mjs, Neighbors.swift).
    let neighbors: NeighborCity?

    static func load(_ url: URL) throws -> PeopleState {
        let state = try JSONDecoder().decode(PeopleState.self, from: Data(contentsOf: url))
        // The constants this file repeats must still be the web's.
        let mine: [String: Double] = [
            "COURT_TOP_Y": COURT_TOP_Y, "RIM_R": RIM_R, "RIM_Y": RIM_Y, "BOOMBOX_D": BOOMBOX_D, "BOOMBOX_W": BOOMBOX_W,
            "SKATE_TOP_Y": SKATE_TOP_Y, "LIP_H": LIP_H, "TRANS_RUN": TRANS_RUN, "TRANS_R": TRANS_R,
            "RAIL_H": RAIL_H, "RAIL_R": RAIL_R, "RAIL_HALF": RAIL_HALF, "BOX_H": BOX_H,
            "BOX_TOP_HALF": BOX_TOP_HALF, "BOX_KICK": BOX_KICK,
        ]
        for (k, v) in mine {
            if let web = state.constants[k], abs(web - v) > 1e-12 {
                throw NSError(domain: "PeopleState", code: 1, userInfo: [NSLocalizedDescriptionKey: "\(k) is \(v) here and \(web) on the web"])
            }
        }
        return state
    }
}

/// people.json's `neighbors`: the blocks (all but the river's), the lawns, and what is standing about.
struct NeighborCity: Decodable {
    struct Rect: Decodable { let x0: Double, x1: Double, z0: Double, z1: Double }
    struct Block: Decodable {
        let x0: Double, x1: Double, z0: Double, z1: Double
        /// A shop block whose real kerb is its bounds.
        let built: Bool
        var rect: Rect { Rect(x0: x0, x1: x1, z0: z0, z1: z1) }
    }
    struct Plot: Decodable {
        let x0: Double, x1: Double, z0: Double, z1: Double
        let central: Bool
        var rect: Rect { Rect(x0: x0, x1: x1, z0: z0, z1: z1) }
    }
    struct Bench: Decodable { let x: Double, z: Double, yaw: Double }
    struct Door: Decodable { let x: Double, z: Double, nx: Double, nz: Double, half: Double }
    struct Point: Decodable { let x: Double, z: Double, r: Double }
    let blocks: [Block], plots: [Plot], benches: [Bench], doors: [Door], areas: [Rect], points: [Point]

    /// main.js `onBlock`: up on a block rather than out in the road.
    func onBlock(_ x: Double, _ z: Double) -> Bool { blocks.contains { x > $0.x0 && x < $0.x1 && z > $0.z0 && z < $0.z1 } }
}
