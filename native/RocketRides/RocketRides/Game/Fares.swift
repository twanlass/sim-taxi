import Foundation
import simd

// game/fares.js: the fare loop. Riders appear on kerb corners with a clock budgeted from their own
// trip; the taxi collects them by driving up (Joystick mode is `steered`: any rider driven past is
// collected, any drop-off delivered), carries one at a time, and is paid at the drop-off through the
// combo meter's verdict. A rider let go on the kerb is a strike; the last strike ends the run.
// Story adds a shift clock and a day's target, Arcade the rider race and its waves.
//
// Ported line for line, with the same rng draws in the same order (tools/faretrace.mjs). What the
// web keeps on three objects (where a pin stands, whether it shows, the figure's pose, the crystal)
// is kept here as plain state on each slot (`FareSlot`) and written to the kit by FaresPose.swift.
// This file is the module level and the types; the system itself is FareSystem.swift.

let FARE_SECONDS = 60.0
let FARE_BASE = 5.0
let FARE_PER_BLOCK = 3.0
let BURGER_PRICE = 10.0
let REPAIR_PRICE = 25.0
let GAS_PRICE = 15.0
func gasPriceFor(_ missing: Double) -> Double { max(1, (GAS_PRICE * missing - 1e-9).rounded(.up)) }

/// A junction, as the board names it; `onto` is a heading the pickup has to be approached on (the
/// bank's steps), which `chainSeconds` routes onto the lane for.
struct Spot: Equatable {
    var i: Int, j: Int
    var onto: Int? = nil
    static func == (a: Spot, b: Spot) -> Bool { a.i == b.i && a.j == b.j }
}
/// The robbery's getaway is a heat chase; `setGetawayMode("classic")` (`-getaway classic`) keeps the four
/// checkpoints and the far-side drop-off, as the web's `?getaway=classic`.
private var getawayMode: String? = nil
func setGetawayMode(_ mode: String?) { getawayMode = mode }
func heatGetaway() -> Bool { getawayMode != "classic" }
/// How far from the taxi the drop-off turns up once the heat is gone, in blocks.
let HIDEOUT_MIN = 3
let HIDEOUT_MAX = 5

func blockDistance(_ a: Spot, _ b: Spot) -> Int { abs(a.i - b.i) + abs(a.j - b.j) }
func priceFor(_ pickup: Spot, _ dropoff: Spot) -> Double { FARE_BASE + FARE_PER_BLOCK * Double(blockDistance(pickup, dropoff)) }
let MAX_FARES = 4
/// Riders let go on the kerb before the run ends. With `rating` it reads as stars: 5.0 down to 2.0.
let MAX_STRIKES = 3
let RATING_START = 5.0
let RATING_FLOOR = RATING_START - Double(MAX_STRIKES)
func ratingFor(_ strikes: Int) -> Double { RATING_START - Double(strikes) }
let SHIFT_SECONDS = 300.0
let VIP_MIN_DELIVERED = 1
let VIP_COOLDOWN = 55.0
let VIP_CHANCE = 0.16
let VIP_PAYOUT = 3.0
let SANTA_MIN_DELIVERED = 2
let SANTA_CHANCE = 0.35
let SANTA_PAYOUT = 3.0
/// `?vip=classic` only: the purple VIP does not spawn on the default path (no rng draw either).
let VIP_SPAWNS = false
let LUGGAGE_SHARE = 0.4
let LUGGAGE_ON = true
/// The bag shrinks away over this as its owner gets into a car, and stays away.
let STOW_SECONDS = 0.3
let BANK_MIN_DELIVERED = 2
let BANK_COOLDOWN = 35.0
let BANK_CHANCE = 0.3
let BANK_ROBBER_ODDS = 0.5
let BANK_ROBBER_STEP = 0.15
let BANK_ROBBER_MAX = 0.95
let BANK_ROBBER_ALWAYS = true
let BANK_REACH_ALONG = 6.0
let BANK_REACH_ACROSS = 10.5
let VIP_PACE_FACTOR = 0.85
let VIP_MIN_PACE = 0.8
let VIP_CLOCK_FLOOR = 10.0
let ROBBER_PACE_FACTOR = 1.3
let ROBBER_MIN_PACE = 1.6
let ROBBER_CLOCK_FLOOR = 20.0
let ROBBER_DROPOFF_SPREAD = 1
let ROBBER_PAYOUT = 100.0
let ROBBER_BONUS = 50.0
let ROBBER_CHECKPOINTS = 4
let CHECKPOINT_MIN_LEG = 3
let CHECKPOINT_EXTRA_EACH = 3
let SPAWN_RADIUS = 3
/// Arcade's rider race: how many may wait at once, the gap between top-ups, the patience draw.
let RACE_WAITING = 3
let RACE_GAP = 4.0
let RACE_PATIENCE = (0.6, 1.5)
let RACE_SPARE_SLOTS = 5
let SECOND_FARE_DELAY = 5.0
let SECOND_FARE_RANGE = 45.0
let SECOND_FARE_MIN_CLOCK = 18.0
/// The hand-off beat: when the next rider appears relative to a drop-off.
let BEAT_WEIGHTS = (early: 0.35, on: 0.3, late: 0.35)
let BEAT_EARLY_ETA = (1.0, 2.5)
let BEAT_LATE_HOLD = (0.6, 1.6)
let BEAT_ETA_MIN_SPEED = 4.0
let FIRST_FARE_MAX_BLOCKS = 1
/// Where a rider knocked out of a robo-taxi lands: on the pavement, this far on the way the taxi was driving, as near
/// SPILL_ON as there is room, a unit off to the side costing SPILL_SIDE of one further on (fares.js).
let SPILL_ON = 17.0
let SPILL_NEAR = 12.0
let SPILL_FAR = 30.0
let SPILL_OFF = 12.0
let SPILL_SIDE = 1.5
let SPILL_KERB = 2.5
let SPILL_APART = 11.0
let SPILL_STEP = 1.0
let SPILL_CLEAR = 2.3
/// How near the junction ahead of an empty robo-taxi its own rider turns up, in blocks.
let HAIL_BLOCKS = 0
/// The first rider is drawn ahead of the taxi: straight on, then right, then left at its next
/// junction, then one legal move further on, before the old one-block draw (web FIRST_PICKUP_AHEAD,
/// `?firstpickup=classic` there). The old draw put about one first rider in six behind the cab.
let FIRST_PICKUP_AHEAD = true
let FIRST_FARE_MAX_TRIP_BLOCKS = 2
// Riders are dealt from a deck of strangers (People.swift), two of the fifty with a cactus or a
// traffic light for a head.
let RIDER_LOOKS = 50
/// Seconds each slot's hail is behind the one before it.
let WAVE_STAGGER = 1.37
/// The share of the clock left when a rider starts to lose their temper; at nothing they are stamping.
/// A quarter, which is where the marker's own ring has gone red.
let TEMPER_FROM = 0.25
let FIRST_FARE_MIN_CLOCK = 45.0
private var fareSecondsOverride: Double? = nil
func setFareSeconds(_ s: Double?) { fareSecondsOverride = s }
func getFareSeconds() -> Double { fareSecondsOverride ?? FARE_SECONDS }
func isFareClockPinned() -> Bool { fareSecondsOverride != nil }
let ARRIVE_RADIUS = 9.6
let BOARD_SECONDS = 0.9
let DOOR_STANDOFF = 0.7
let DOOR_REACH = 0.5
let EXIT_SECONDS = 1.4
let EXIT_HOLD_AT = 0.75
let EXIT_HOLD_MAX = 60.0
let BAIL_SECONDS = 2.2
let BAIL_RUN = 8.0
let CURSE_LIFT = 8.9

/// Numbers the board imports from mesh builders (city/ground.js, geometry/marker.js, taxi.js),
/// set from Data/fares.json by `FareCity.load`.
enum FareConsts {
    static var KERB_H = 0.35
    static var PASSENGER_HIT = (halfW: 5.5, bottom: -3.0, top: 6.392661592708572)
    /// camera.js VIEW_UP, as three computes it.
    static var VIEW_UP = SIMD3<Double>(-0.38558920260388424, 0.8382373969649657, -0.38558920260388424)
    /// geometry/taxi.js `taxiDoorPoint`: the rear door's middle in car-local x, the flank's local z.
    static var DOOR_LOCAL_X = -0.59
    static var DOOR_FLANK_Z = 1.003
    static var LUGGAGE_ODDS = ["suitcase", "suitcase", "duffel"]
    static var LUGGAGE_COLORS = ["#2E9AA6", "#E0614F", "#E8B03A", "#4A68C9", "#8E4FA8", "#6E8A3A"]
}

/// geometry/taxi.js: which flank faces a point, and the middle of that side's rear door pushed
/// `out` world units off the flank (negative reaches inside the car).
func taxiSideToward(_ car: Car, _ x: Double, _ z: Double) -> Double {
    let lz = (x - car.x) * sin(car.yaw) + (z - car.z) * cos(car.yaw)
    return lz < 0 ? -1 : 1
}
func taxiDoorPoint(_ car: Car, _ side: Double, _ out: Double = 0) -> XZ {
    let lx = FareConsts.DOOR_LOCAL_X
    let lz = side * (FareConsts.DOOR_FLANK_Z + out)
    let s = sin(car.yaw)
    let c = cos(car.yaw)
    return XZ(x: car.x + lx * c + lz * s, z: car.z - lx * s + lz * c)
}

/// The city's facts the board asks grid.js for and the port's Grid does not hold (the layout's
/// park blocks and parkway), plus the loader for Data/fares.json.
enum FareCity {
    static var parkBlocks = Set<Int>()
    static var parkwayMid: (i: Int, j: Int)? = nil
    static func isParkBlock(_ bi: Int, _ bj: Int) -> Bool { parkBlocks.contains(bi * 100 + bj) }
    /// ...and the mid-point of the V's stem, a node with a road through it and no street across.
    static func isParkwayMid(_ i: Int, _ j: Int) -> Bool {
        (parkwayMid != nil && parkwayMid!.i == i && parkwayMid!.j == j) || (Grid.movedNodes[Grid.key(i, j, 0)]?.mid ?? false)
    }
    static func isRiverBlock(_ bi: Int, _ bj: Int) -> Bool { riverRow() != nil && bj == riverRow()! }
    /// The live game's own answers for every junction (`cornerSeen[i][j]`, `onTapSite[i][j]`),
    /// kept so a loader can check the port against them.
    static var bakedSeen: [[Bool]] = []
    static var bakedTap: [[Bool]] = []
    /// The three tap sites' boxes, by the building they are (`depot`, `burger`, `gas`): the errands'
    /// taps hit them as the buildings (Game/Errands.swift).
    static var tapBoxes: [(kind: String?, min: SIMD3<Double>, max: SIMD3<Double>)] = []
    /// The same three buildings as the picker casts against them (main.js L4912): every mesh, its
    /// triangles in its own space in winding order (all FrontSide), the world matrix it stood at in
    /// the bake, and its name, which is its kit node's (so the app can place it where it is drawn).
    struct TapMesh { let kind: String; let name: String; let world: simd_double4x4; let tris: [SIMD3<Double>] }
    static var tapMeshes: [TapMesh] = []
    /// Rays down the view through each building and what three's Raycaster hit first among them
    /// (the kind, and the hit's depth along `look`), for checking the port's cast (tools/farestate.mjs).
    static var tapProbe: [(o: SIMD3<Double>, kind: String?, depth: Double?)] = []

    /// Reads tools/farestate.mjs's file: installs the sightline field, the tap sites, the layout
    /// facts and the constants. Needs the road network (`cityNet`, Grid) loaded first.
    static func load(_ url: URL) throws {
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        let d = { (v: Any?) -> Double in (v as? NSNumber)?.doubleValue ?? 0 }
        let v3 = { (v: Any?) -> SIMD3<Double> in let a = v as! [NSNumber]; return SIMD3(a[0].doubleValue, a[1].doubleValue, a[2].doubleValue) }
        let c = root["consts"] as! [String: Any]
        FareConsts.KERB_H = d(c["KERB_H"])
        let hit = c["PASSENGER_HIT"] as! [String: Any]
        FareConsts.PASSENGER_HIT = (d(hit["halfW"]), d(hit["bottom"]), d(hit["top"]))
        FareConsts.VIEW_UP = v3(c["VIEW_UP"])
        FareConsts.DOOR_LOCAL_X = d(c["DOOR_LOCAL_X"])
        FareConsts.DOOR_FLANK_Z = d(c["DOOR_FLANK_Z"])
        FareConsts.LUGGAGE_ODDS = root["LUGGAGE_ODDS"] as! [String]
        FareConsts.LUGGAGE_COLORS = root["LUGGAGE_COLORS"] as! [String]
        FareMarkerConsts.RIGHT = v3(c["RIGHT"])
        let b = c["BILLBOARD"] as! [NSNumber]
        FareMarkerConsts.BILLBOARD = SIMD4(b[0].doubleValue, b[1].doubleValue, b[2].doubleValue, b[3].doubleValue)
        Diamond.DIAMOND_HALF_H = d(c["DIAMOND_HALF_H"])
        Diamond.MARKER_CLEARANCE = d(c["MARKER_CLEARANCE"])
        Diamond.ROCK_ANGLE = d(c["ROCK_ANGLE"])
        Diamond.ROCK_RATE = d(c["ROCK_RATE"])
        Sightline.CEILING = d(c["SKYLINE_CEILING"])
        let pal = root["palette"] as! [String: Any]
        UrgencyPalette.urgency = pal["urgency"] as! [String]
        UrgencyPalette.vip = pal["vip"] as! String
        UrgencyPalette.parcel = pal["parcel"] as! String
        UrgencyPalette.roboGlow = pal["roboGlow"] as! String
        UrgencyPalette.routeLine = pal["routeLine"] as! String

        let f = root["field"] as! [String: Any]
        let raw = Data(base64Encoded: f["heights"] as! String)!
        let heights = raw.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
        Sightline.setHeightField(SightField(x0: d(f["x0"]), z0: d(f["z0"]), nx: f["nx"] as! Int, nz: f["nz"] as! Int, cell: d(f["cell"]), heights: heights))
        seenCache = [:]
        tapBoxes = (root["tapBoxes"] as! [[String: Any]]).map { (kind: $0["kind"] as? String, min: v3($0["min"]), max: v3($0["max"])) }
        setTapSites(tapBoxes.map { (min: $0.min, max: $0.max) })
        tapMeshes = (root["tapMeshes"] as? [[String: Any]] ?? []).map { m in
            let w = (m["world"] as! [NSNumber]).map(\.doubleValue)
            let world = simd_double4x4(columns: (SIMD4(w[0], w[1], w[2], w[3]), SIMD4(w[4], w[5], w[6], w[7]),
                                                 SIMD4(w[8], w[9], w[10], w[11]), SIMD4(w[12], w[13], w[14], w[15])))
            let raw = Data(base64Encoded: m["tris"] as! String)!
            let f = raw.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
            let tris = stride(from: 0, to: f.count, by: 3).map { SIMD3(Double(f[$0]), Double(f[$0 + 1]), Double(f[$0 + 2])) }
            return TapMesh(kind: m["kind"] as! String, name: m["name"] as! String, world: world, tris: tris)
        }
        tapProbe = (root["tapProbe"] as? [[String: Any]] ?? []).map { r in
            (o: v3(r["o"]), kind: r["kind"] as? String, depth: (r["depth"] as? NSNumber)?.doubleValue)
        }
        parkBlocks = Set((root["parkBlocks"] as! [[Int]]).map { $0[0] * 100 + $0[1] })
        if let mid = root["parkwayMid"] as? [String: Any] { parkwayMid = (mid["i"] as! Int, mid["j"] as! Int) } else { parkwayMid = nil }
        bakedSeen = root["cornerSeen"] as? [[Bool]] ?? []
        bakedTap = root["onTapSite"] as? [[Bool]] ?? []
    }
}

func cornerFor(_ i: Int, _ j: Int) -> XZ {
    let sx: Double = i == 0 ? 1 : -1
    let sz: Double = j == 0 ? 1 : -1
    return XZ(x: lineX(i) + sx * (halfRoadZ(i) + 0.5), z: lineZ(j) + sz * (halfRoadX(j) + 0.5))
}
func intersectionCentre(_ i: Int, _ j: Int) -> XZ { XZ(x: nodeX(i, j), z: nodeZ(i, j)) }
struct BlockRef: Equatable { var bi: Int, bj: Int }
func blockFor(_ i: Int, _ j: Int) -> BlockRef { BlockRef(bi: i == 0 ? 0 : i - 1, bj: j == 0 ? 0 : j - 1) }
func blockAt(_ x: Double, _ z: Double) -> BlockRef {
    var bi = 0, bj = 0
    for i in 1..<GRID_I where x > lineX(i) { bi = i }
    for j in 1..<GRID_J where z > lineZ(j) { bj = j }
    return BlockRef(bi: bi, bj: bj)
}
func onSameBlock(_ a: Spot, _ b: Spot) -> Bool { blockFor(a.i, a.j) == blockFor(b.i, b.j) }
func onParkBlock(_ spot: Spot) -> Bool { let b = blockFor(spot.i, spot.j); return FareCity.isParkBlock(b.bi, b.bj) }
func onWaterBlock(_ spot: Spot) -> Bool { let b = blockFor(spot.i, spot.j); return FareCity.isRiverBlock(b.bi, b.bj) }

// A corner is "seen" when half its kerb mark is: six samples across the disc, three to pass. The
// threshold is calibrated against towers, which hide a mark outright or not at all.
private let SEEN_REACH = RING_R / 2
private let SEEN_SAMPLES: [(Double, Double)] = [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1), (1, 1)]
private let SEEN_MIN = 3
// The field stands still, so each junction's answer is kept (the JS re-marches every call).
fileprivate var seenCache: [Int: Bool] = [:]
func cornerSeen(_ i: Int, _ j: Int) -> Bool {
    if let hit = seenCache[i * 100 + j] { return hit }
    let seen = pointSeen(cornerFor(i, j))
    seenCache[i * 100 + j] = seen
    return seen
}
func pointSeen(_ c: XZ) -> Bool {
    var seen = 0
    for (u, v) in SEEN_SAMPLES where Sightline.sightlineClear(c.x + u * SEEN_REACH, FareConsts.KERB_H + RING_Y, c.z + v * SEEN_REACH) { seen += 1 }
    return seen >= SEEN_MIN
}

// The buildings a tap answers on their real mass (the depot, the burger joint, the gas station):
// no rider or drop-off pin is staked where its tap rectangle would overlap one's silhouette on
// screen. Each site is the convex hull of its box's corners in the screen plane.
private var tapSites: [[(Double, Double)]] = []
private let TAP_SITE_MARGIN = 0.5
private func hull2(_ points: [(Double, Double)]) -> [(Double, Double)] {
    // `sort((a, b) => a[0] - b[0] || a[1] - b[1])`, stable.
    var pts = points.enumerated().sorted { p, q in
        if p.element.0 != q.element.0 { return p.element.0 < q.element.0 }
        if p.element.1 != q.element.1 { return p.element.1 < q.element.1 }
        return p.offset < q.offset
    }.map { $0.element }
    func cross(_ o: (Double, Double), _ a: (Double, Double), _ b: (Double, Double)) -> Double {
        (a.0 - o.0) * (b.1 - o.1) - (a.1 - o.1) * (b.0 - o.0)
    }
    var lower: [(Double, Double)] = []
    for p in pts {
        while lower.count >= 2 && cross(lower[lower.count - 2], lower[lower.count - 1], p) <= 0 { lower.removeLast() }
        lower.append(p)
    }
    var upper: [(Double, Double)] = []
    pts.reverse()
    for p in pts {
        while upper.count >= 2 && cross(upper[upper.count - 2], upper[upper.count - 1], p) <= 0 { upper.removeLast() }
        upper.append(p)
    }
    return Array(lower.dropLast()) + Array(upper.dropLast())
}
private func convexOverlap(_ a: [(Double, Double)], _ b: [(Double, Double)]) -> Bool {
    for poly in [a, b] {
        for k in 0..<poly.count {
            let p = poly[k]
            let q = poly[(k + 1) % poly.count]
            let nx = q.1 - p.1
            let ny = p.0 - q.0
            var aMin = Double.infinity, aMax = -Double.infinity, bMin = Double.infinity, bMax = -Double.infinity
            for v in a { let d = v.0 * nx + v.1 * ny; aMin = min(aMin, d); aMax = max(aMax, d) }
            for v in b { let d = v.0 * nx + v.1 * ny; bMin = min(bMin, d); bMax = max(bMax, d) }
            if aMax <= bMin || bMax <= aMin { return false }
        }
    }
    return true
}
// three's `Vector3.dot`, in its order (x, then y, then z).
private func dot3(_ p: SIMD3<Double>, _ q: SIMD3<Double>) -> Double { p.x * q.x + p.y * q.y + p.z * q.z }
func setTapSites(_ boxes: [(min: SIMD3<Double>, max: SIMD3<Double>)]) {
    tapSites = boxes.map { box in
        hull2((0..<8).map { k in
            let p = SIMD3(k & 1 != 0 ? box.max.x : box.min.x, k & 2 != 0 ? box.max.y : box.min.y, k & 4 != 0 ? box.max.z : box.min.z)
            return (dot3(p, FareMarkerConsts.RIGHT), dot3(p, FareConsts.VIEW_UP))
        })
    }
}
func onTapSite(_ i: Int, _ j: Int) -> Bool { pointOnTapSite(cornerFor(i, j)) }
func pointOnTapSite(_ c: XZ) -> Bool {
    if tapSites.isEmpty { return false }
    let p = SIMD3(c.x, FareConsts.KERB_H, c.z)
    let sx = dot3(p, FareMarkerConsts.RIGHT)
    let sy = dot3(p, FareConsts.VIEW_UP)
    let m = TAP_SITE_MARGIN
    let hit = FareConsts.PASSENGER_HIT
    let x0 = sx - hit.halfW - m
    let x1 = sx + hit.halfW + m
    let y0 = sy + hit.bottom - m
    let y1 = sy + hit.top + m
    let rect = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    return tapSites.contains { convexOverlap(rect, $0) }
}

// --- the types ------------------------------------------------------------------------------------

/// A pin as geometry/marker.js builds it: a group at the junction's centre, a post group at the
/// kerb corner under it, and on the post either the figure (passenger) or the disc (destination).
final class PinView {
    var groupVisible = false
    var groupPosition = SIMD3<Double>(0, 0, 0)
    var postPosition = SIMD3<Double>(0, 0, 0)
    var postScale = 1.0
    let standing: FarePerson?
    let ring: TargetRing?
    /// Danced last frame (Disco.swift), so the next wave starts from rest.
    var dancing = false
    init(standing: FarePerson? = nil, ring: TargetRing? = nil) { self.standing = standing; self.ring = ring }
}

/// One of the board's pooled sets of meshes: a rider's pin, a drop-off's pin, the crystal marker
/// and the curse bubble.
final class FareSlot {
    let index: Int
    /// `root.visible`: a getaway (or a held board) hides every waiting rider's slot.
    var rootVisible = true
    let passenger: PinView
    let destination: PinView
    let marker: FareMarker
    let curse = CurseBubble()
    /// A group's friends (`slot.party`), empty for everyone else.
    let party = FareParty()
    init(index: Int) {
        self.index = index
        passenger = PinView(standing: FarePerson())
        // RING_Y - 0.12 is the ring group's own y on the post (geometry/marker.js).
        let ring = TargetRing(fareColor(URGENCY_SEGMENTS))
        ring.position = SIMD3(0, RING_Y - 0.12, 0)
        destination = PinView(ring: ring)
        marker = FareMarker(phase: Double(index) * 0.31)
    }
}

struct FareBeat { var kind: String; var secs: Double }

/// The handle a robber's drop-off returns: they get to the kerb and stay there for the police.
final class FareFigure {
    let standing: FarePerson?
    /// Where the figure's own origin stands, in world x/z: the kerb corner.
    let x: Double, z: Double
    let entry: FareExit
    init(standing: FarePerson?, x: Double, z: Double, entry: FareExit) { self.standing = standing; self.x = x; self.z = z; self.entry = entry }
    /// Out of the cab and on the kerb: the pose is the caller's from here.
    func settled() -> Bool { entry.hold!.settled }
    /// Finished with. `fade` plays the ordinary exit's last beat; without it the figure goes this frame.
    func release(fade: Bool = false) {
        if fade {
            entry.hold!.fade = true
            entry.elapsed = EXIT_HOLD_AT * EXIT_SECONDS
        } else { entry.hold!.done = true }
    }
}

final class Fare {
    let slot: FareSlot
    var stage: String                   // 'waiting' | 'riding'
    var vip = false
    // The bank rider: where they stand (gone at pickup), and the coin.
    var bank = false
    var stand: XZ? = nil
    var robberRoll = false
    // The purple "!" is a promise that this rider is the robbery (or Santa).
    var quest = false
    var santa = false
    /// A bank rider who turned up in a break (Game/BreakEvents.swift): they go as the next shift starts.
    var offDuty = false
    /// What the taxi is being sent at right now: the pickup, then the checkpoints, then the drop-off.
    var target: Spot
    /// Where they were picked up; `target` moves on at `beginRide`.
    var pickup: Spot
    /// Where they are going, known from the moment they appear.
    var dropoff: Spot? = nil
    var blocks = 0
    var limit = 0.0
    var timeLeft = 0.0
    /// Estimated seconds of driving this fare was priced against.
    var work = 0.0
    /// Arrival only resolves once the player has actually sent the taxi at this fare (or `steered`).
    var directed = false
    // The select pop on the figure: a tap waiting to be stamped, and the sim time it was stamped at.
    var popPending = false
    var popAt: Double? = nil
    var ridingFor = 0.0
    var value = 0.0
    var vipMultiplier = 1.0
    var patience: Double? = nil
    var luggage: String? = nil
    // A special rider (Game/SpecialRiders.swift): the kind, a group's head count (leader included, 1
    // for everyone else), a thrill seeker's move, whether the drop-off is still theirs to name and
    // how long they give the player, and the tip already on `value`.
    var special: SpecialKind? = nil
    var party = 1
    var thrill: ThrillMove? = nil
    var veiled = false
    var thrillLeft = 0.0
    /// How many times the move has landed so far, of its `need`.
    var thrillDone = 0
    var tip = 0.0
    // The robber.
    var robber = false
    var clockless = false
    var checkpoints: [Spot]? = nil
    var checkpointsTotal = 0
    /// The heat chase (Robbery.swift): the police are still on the robber, so there is no drop-off yet
    /// (`FareSystem.reveal`) and `target` is a placeholder. `heat` is the robbery's to run down.
    var hot = false
    var heat = 0.0
    var bonusMax: Double? = nil
    var scripted = false
    /// The part they are riding on rather than in the car: the seat (Ejector.swift) or the magnet (Magnet.swift).
    var held: RiderHold? = nil
    // Boarding: the run from the kerb into the cab, 0..BOARD_SECONDS, nil once in.
    var boardingFrom: XZ? = nil
    var boarding: Double? = nil
    var boardingSide: Double? = nil
    var ringLevel: Int? = nil
    var beat: FareBeat? = nil
    var beatSpent = false
    /// Tipped out of a rammed robo-taxi (`robotSpill`): picking them up is a Snatched!.
    var spilled = false
    // Filled at the drop-off.
    var runs: [ComboRun]? = nil
    var basePay: Double? = nil
    var figure: FareFigure? = nil
    /// `fares.looksOf`: who they are, the rider and then any friends. Empty under `-people classic`.
    var looks: [PersonLook] {
        guard let leader = slot.passenger.standing?.lookNow else { return [] }
        return [leader] + (party > 1 ? slot.party.looks : [])
    }
    init(slot: FareSlot, stage: String, target: Spot, pickup: Spot) { self.slot = slot; self.stage = stage; self.target = target; self.pickup = pickup }
}

/// A part of the taxi that takes a rider off the kerb and carries them where they can be seen.
protocol RiderHold: AnyObject {
    func on() -> Bool
    /// `home` is the world point the figure's slot is parked at; `show` the slot's own switch.
    func grab(_ person: FarePerson, _ home: SIMD3<Double>, show: @escaping (Bool) -> Void)
    /// They are simply off it: a wreck, a cleared board, a rider who gave up.
    func letGo(_ person: FarePerson?)
}

/// A robo-taxi's ride (Game/RoboTaxis.swift).
final class FareRide {
    let fare: Fare
    let dropoff: Spot
    var aboard = false
    init(fare: Fare, dropoff: Spot) { self.fare = fare; self.dropoff = dropoff }
}
final class FareExit {
    let slot: FareSlot
    var bail = false
    var run = (dx: 0.0, dz: 0.0)
    var elapsed = 0.0
    var hold: (settled: Bool, done: Bool, fade: Bool, since: Double)? = nil
    var stolen: (rx: Double, rz: Double, ix: Double, iz: Double)? = nil
    var ride: FareRide? = nil
    /// Off the magnet or out of the ejector seat: this steps the whole way out.
    var drop: RiderDrop? = nil
    /// Popped out of a rammed robo-taxi: the fare, back on the board once the hop to the kerb lands.
    var spill: Fare? = nil
    var spillSeconds = 0.0
    init(slot: FareSlot) { self.slot = slot }
}

/// `{ type, fare }`; a `'wave'` event carries the new wave's number, and as its `fare` the rider lost with the shift (the web's `lost`).
struct FareEvent {
    let type: String
    let fare: Fare?
    var wave: Int? = nil
}

/// The bank rider's stop (`setBankStop`): the junction they are picked up at, the doorstep they
/// stand on, the unit direction they walk off in, and whether the robbery may take their seat.
struct BankStop {
    var junction: Spot
    var x: Double, z: Double
    var away: XZ
    var swapReady: (Fare) -> Bool
    var canOffer: (() -> Bool)? = nil
    /// Collected level with the steps, routed down the bank's own street (the default).
    var tight = true
}

func kerbFor(_ fare: Fare) -> XZ { fare.stand ?? cornerFor(fare.target.i, fare.target.j) }
func riderBlock(_ fare: Fare) -> BlockRef { fare.stand != nil ? blockAt(fare.stand!.x, fare.stand!.z) : blockFor(fare.pickup.i, fare.pickup.j) }

struct FareState {
    /// Active fares, newest last.
    var fares: [Fare] = []
    var elapsed = 0.0
    var money = 0.0
    /// Spent at the garage out of this run's till. Counted back in wherever the run is judged (the day's
    /// target, the score): a player who buys a motor has still earned the money.
    var invested = 0.0
    var delivered = 0
    /// Riders let go on the kerb this run.
    var strikes = 0
    /// Seconds left on the shift, or nil for the endless run (Arcade).
    var shiftLeft: Double? = nil
    /// The day's target, and whether the shift that just ended made it (nil until it ends).
    var target: Double? = nil
    var cleared: Bool? = nil
    /// The buzzer has gone and the last ride is being driven out.
    var closing = false
    var lastSpawnAt = -Double.infinity
    /// The last one who was not a robo-taxi's own (`FareSystem.Options.hailer`).
    var lastStreetAt = -Double.infinity
    /// No refill before this time: a `late` hand-off beat's hold after a drop-off.
    var refillHold = -Double.infinity
    var gameOver = false
    var failTitle = "Too Slow!"
    var failReason: String? = nil
    /// Where the closing shot looks when a clock ran out (a wreck or a bust is at the taxi).
    var failSpot: XZ? = nil
    /// A shift missed by a rider who was nearly there (Game/NearMiss.swift); nil for every other ending.
    var nearMiss: NearMissResult? = nil
    /// The quota a missed shift had and what it got of it; nil for every other ending.
    var shiftMissed: (need: Int, got: Int)? = nil
    /// The cops ended it, rather than a wreck.
    var busted = false
    /// Holds every fare's countdown where it stands; `elapsed` keeps running.
    var paused = false
    /// Bank riders who rode since the last robbery. Loads the coin.
    var bankRides = 0
}

/// A JS number in a template string: an integer prints bare.
func jsNumber(_ v: Double) -> String { v == v.rounded() && abs(v) < 1e15 ? String(Int(v)) : "\(v)" }
