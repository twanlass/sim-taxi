import Foundation
import simd

// game/bankjob.js: the robbery's opening cut. The world stops one beat before the robber's line and
// the stop is spent on the thing worth seeing: the alarm lamp over the bank's door starts flashing
// and the camera pulls in, the robber bursts out of the portico with the sack shedding notes,
// shoves the bystander who was waiting on the pavement over, and runs for the cab's open door.
//
// **The world is stopped, not slowed.** Everything in the cut runs on wall time (`update`), and the
// owner draws and returns. It cannot be skipped by default (`skippable`).
//
// **The bystander is the bank rider.** Nobody stands outside the bank and the alarm is not there
// either until the cut (`scenery` false, the default path): the figure knocked over stands exactly
// where the bank rider stood. `?bankfare=classic` (`scenery` true) is not the default path; its
// branches are kept because they are one flag wide.
//
// Constants carry the web's names behind `BJ_` (Swift globals clash across files).

/// The camera's half-height during the cut, tightest and loosest. 34 holds a cab across the junction
/// on an upright phone (14 screen units sideways from the steps) and is still inside PLAY_ZOOM (52).
private let BJ_CUT_ZOOM_MIN = 15.0
private let BJ_CUT_ZOOM_MAX = 34.0
private let BJ_CLASSIC_ZOOM_MAX = 26.0
/// Room left round everything in the cut, in world units of screen.
private let BJ_CUT_MARGIN = 1.5
/// The shares of the screen's height the HUD keeps (measured off an iPhone in portrait: the cash's
/// baseline at 15%, the top of the A button's ring at 82%).
private let BJ_HUD_TOP = 0.15
private let BJ_HUD_BOTTOM = 0.2
/// How tall a figure is drawn, for the framing.
private let BJ_FIGURE_H = 1.8
/// Where the robber's bubble hangs over the cab once they are in: robberline.js's `TIP_Y`.
private let BJ_CAB_TIP = 2.8
/// How fast the camera settles on the cut, per second of wall time.
private let BJ_CUT_SMOOTHING = 5.0
/// The alarm and the push-in get this long before the robber comes out of the door.
private let BJ_LEAD_IN = 0.45
/// A sprint, in world units per second (a rider's boarding run is ~5).
private let BJ_RUN_SPEED = 7.0
/// ...and the longest the run may take: a run of up to 16.8 units at 2.2 holds to 7.6 u/s.
private let BJ_RUN_MAX = 2.2
/// The hop in through the door.
private let BJ_HOP = 0.32
/// A beat of the robber being in before the line opens, so the hop lands.
private let BJ_HOLD = 0.25
/// How far either side of the contact point, in seconds, the shoving arm is out.
private let BJ_SHOVE_REACH = 0.18
/// How far along the facade from the robber's way out the bystander stands, and in front of it.
private let BJ_BYSTANDER_ALONG = 1.7
private let BJ_BYSTANDER_OUT = -0.65
/// The robber passes this far short of the bystander's centre: an arm's length.
private let BJ_SHOVE_GAP = 0.95
/// The fall: knocked clean off their feet. `FALL_AIR` of it is airborne, `FALL_HEIGHT` up at the top
/// and spun `FALL_SPIN`, then a bounce and a skid. (The first cut was a 0.42 s topple with a 0.06
/// bounce, which at play zoom read as somebody lying down.)
private let BJ_FALL = 0.8
private let BJ_FALL_AIR = 0.6
private let BJ_FALL_HEIGHT = 1.2
private let BJ_FALL_SPIN = 1.2
private let BJ_FALL_SLIDE = 2.1
private let BJ_FALL_FLAT = Double.pi / 2 - 0.08
/// How near the taxi's centre a landing may be: half the drawn body (2.0) and a figure's length.
private let BJ_TAXI_CLEAR = 3.4
/// The hit in slow motion: from the shove until just before the bystander comes down the cut runs at
/// `IMPACT_SLOW`, easing back over `IMPACT_EASE`, ending `IMPACT_LAND` before the landing.
/// 0.3 x (0.6 - 0.08) of flight is ~1.6 s of wall time on the shove.
private let BJ_IMPACT_SLOW = 0.3
private let BJ_IMPACT_EASE = 0.1
private let BJ_IMPACT_LAND = 0.08
/// How limp they are once down.
private let BJ_LIE_LIMP = 0.9
/// Lying there this long once the world is back, then up, a jog back to their spot, and (the bank
/// rider) a walk back inside the bank at `WALK_IN` units a second.
private let BJ_DOWN_FOR = 4.5
private let BJ_GET_UP = 0.8
private let BJ_WALK_BACK = 1.3
private let BJ_WALK_IN = 2.2
/// Where the robber stops short of the door and how far in the hop reaches: fares.js's numbers.
private let BJ_DOOR_STANDOFF = 0.7
private let BJ_DOOR_REACH = 0.5
/// The door swinging open as they come: ~66 degrees, eased out, over the last stretch of the run.
private let BJ_DOOR_ANGLE = 1.15
private let BJ_DOOR_OPEN_FOR = 0.35
/// The slam once the world is back: closed, then a bounce off the frame. taxidoor.js's numbers.
private let BJ_SLAM = 0.16
private let BJ_REBOUND = 0.12
private let BJ_REBOUND_TIME = 0.12
/// The alarm's flash: twice a level crossing's rate.
private let BJ_ALARM_PERIOD = 0.5
/// Seconds the camera spends easing its zoom back once the line is cleared.
private let BJ_RETURN_SECONDS = 1.2
/// Where a figure's feet go on the pavement: a rider's height, `place` in game/fares.js.
private let BJ_PAVEMENT = KERB_H + 0.12
/// How far in from the kerb a figure running round the bank's block keeps (mid-pavement), and how
/// far in the walls start (the lot setback 0.85 less a body's half-width). Both grow with the wider
/// pavement (`SIDEWALK_EXTRA`).
private let BJ_ROUND_KERB = 0.3 + SIDEWALK_EXTRA / 2
private let BJ_WALL_IN = 0.55 + SIDEWALK_EXTRA
/// A running body's half-width, added all round a car's footprint, and the further room a corner of
/// that footprint is turned at.
private let BJ_BODY = 0.35
private let BJ_CORNER_ROOM = 0.25
/// Cars further than this past either end of the run cannot be in its way.
private let BJ_CAR_REACH = 8.0

private func bjLerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }
private func bjDist(_ a: XZ, _ b: XZ) -> Double { jsHypot(b.x - a.x, b.z - a.z) }

/// A point with a height (`{x, y, z}` in the web's frontage and the cut's frame).
struct BankJobPoint { var x: Double; var y: Double; var z: Double; var xz: XZ { XZ(x: x, z: z) } }

/// `city.bank` (city/bank.js `buildBank`) as far as the cut reads it, with `bankFrontage(site)`
/// evaluated. Both are baked by tools/storystate.mjs into Data/story.json (`bank`, `bankFrontage`,
/// and `bankjob` for the constants the cut takes from city/bank.js and geometry/taxi.js).
struct BankJobSite {
    struct Block { var x0: Double, z0: Double, x1: Double, z1: Double }
    var front: XZ
    var width: Double
    var block: Block?
    // bankFrontage(site)
    var out: XZ
    var along: XZ
    var gapU: Double
    var doorway: BankJobPoint
    var steps: BankJobPoint
    var stepRun: Double
    var alarm: BankJobPoint
    // city/bank.js ALARM_W / ALARM_H / ALARM_DEPTH (the lamp's box, built by the kit), the lamp's two
    // colours as three holds them (linear sRGB of PALETTE.lightRed / sirenRedOff), and geometry/taxi.js.
    var ALARM_W = 0.8, ALARM_H = 0.42, ALARM_DEPTH = 0.36
    var lampOn = SIMD3<Double>(0.76052450467022, 0.07036009568874305, 0.04518620437910499)
    var lampOff = SIMD3<Double>(0.2704977910022518, 0.023153366173251363, 0.015996293361446288)
    var TAXI_TAILPIPE_HEIGHT = 0.74
    /// `taxiDoorPoint`'s car-local x of the rear door's middle.
    var doorLocalX = -0.6962

    /// `f.at(u, v, y)`: `along` across the facade and `out` toward the street, from `front`.
    func at(_ u: Double, _ v: Double) -> XZ {
        XZ(x: front.x + along.x * u - out.x * v, z: front.z + along.z * u - out.z * v)
    }

    /// Data/story.json. Nil when the city has no bank (the whole robbery layer is off then).
    static func load(_ url: URL) -> BankJobSite? {
        guard let data = try? Data(contentsOf: url),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let bank = root["bank"] as? [String: Any], let f = root["bankFrontage"] as? [String: Any] else { return nil }
        func d(_ o: Any?, _ k: String) -> Double { ((o as? [String: Any])?[k] as? NSNumber)?.doubleValue ?? 0 }
        func xz(_ o: Any?) -> XZ { XZ(x: d(o, "x"), z: d(o, "z")) }
        func pt(_ o: Any?) -> BankJobPoint { BankJobPoint(x: d(o, "x"), y: d(o, "y"), z: d(o, "z")) }
        var block: Block? = nil
        if let b = bank["block"] as? [String: Any] { block = Block(x0: d(b, "x0"), z0: d(b, "z0"), x1: d(b, "x1"), z1: d(b, "z1")) }
        var site = BankJobSite(front: xz(bank["front"]), width: d(bank, "width"), block: block,
                               out: xz(f["out"]), along: xz(f["along"]), gapU: d(f, "gapU"),
                               doorway: pt(f["doorway"]), steps: pt(f["steps"]), stepRun: d(f, "stepRun"), alarm: pt(f["alarm"]))
        if let k = root["bankjob"] as? [String: Any] {
            site.ALARM_W = d(k, "ALARM_W"); site.ALARM_H = d(k, "ALARM_H"); site.ALARM_DEPTH = d(k, "ALARM_DEPTH")
            site.TAXI_TAILPIPE_HEIGHT = d(k, "TAXI_TAILPIPE_HEIGHT")
            site.doorLocalX = d(k, "doorLocalX")
            if let on = k["lampOn"] as? [NSNumber], on.count == 3 { site.lampOn = SIMD3(on[0].doubleValue, on[1].doubleValue, on[2].doubleValue) }
            if let off = k["lampOff"] as? [NSNumber], off.count == 3 { site.lampOff = SIMD3(off[0].doubleValue, off[1].doubleValue, off[2].doubleValue) }
        }
        return site
    }
}

/// A car as the cut reads one: the sim's position and `yaw` (forward is `(cos, -sin)`). The world is
/// stopped for the cut, so a snapshot is the car. `len`/`wid` override the footprint (the taxi
/// passes its drawn size).
struct BankJobCar {
    var x: Double, z: Double, yaw: Double
    var isTruck = false
    var isTaxi = false
    var len: Double? = nil
    var wid: Double? = nil
}

/// geometry/person.js's figure as the cut poses one: `group.position`, `group.rotation` (Euler XYZ),
/// and the poses it plays. `Person` (the people rig) gives all of them; the fare board's
/// `FarePerson` has no `run`/`hopIn`/`idle`/`tumble`, so the robber is a `Person` too.
protocol BankJobFigure: AnyObject {
    var position: SIMD3<Double> { get set }
    var rotation: SIMD3<Double> { get set }
    func rest()
    func setRobber(_ on: Bool)
    func idle(_ t: Double, _ phase: Double)
    func tumble(_ t: Double, _ limp: Double)
    func run(_ cadence: Double, _ shove: Double) -> Double
    func hopIn(_ k: Double, _ fromX: Double, _ fromZ: Double, _ inX: Double, _ inZ: Double)
}

extension Person: BankJobFigure {
    var position: SIMD3<Double> { get { group.position } set { group.position = newValue } }
    var rotation: SIMD3<Double> { get { group.rotation } set { group.rotation = newValue } }
}

/// The robber's fare, as far as the cut touches it: `fare.slot.passenger.group` (its position is
/// the figure's origin, its `visible` hides the robber in the portico), `passenger.standing`, and
/// `fare.boardingSide`.
struct BankJobFare {
    var origin: () -> SIMD3<Double>
    var setVisible: (Bool) -> Void
    var standing: BankJobFigure
    var setBoardingSide: (Double) -> Void
}

/// Something to run round: a rectangle centred on `x, z`, `hl` along the unit `ax, az` and `hw`
/// across it, that no leg may pass through, and the points just outside its corners to turn at.
struct BankJobObstacle {
    var x: Double, z: Double, ax: Double, az: Double, hl: Double, hw: Double
    var corners: [XZ]
    private func local(_ p: XZ) -> XZ {
        let dx = p.x - x
        let dz = p.z - z
        return XZ(x: dx * ax + dz * az, z: -dx * az + dz * ax)
    }
    /// Does the segment `a`→`b` pass through the inside of the rectangle? Liang–Barsky.
    func blocks(_ a0: XZ, _ b0: XZ) -> Bool {
        let a = local(a0), b = local(b0)
        let dx = b.x - a.x
        let dz = b.z - a.z
        var t0 = 0.0
        var t1 = 1.0
        for (p, q) in [(-dx, a.x - -hl), (dx, hl - a.x), (-dz, a.z - -hw), (dz, hw - a.z)] {
            if p == 0 {
                if q <= 0 { return false }
                continue
            }
            let t = q / p
            if p < 0 { t0 = max(t0, t) } else { t1 = min(t1, t) }
            if t0 >= t1 { return false }
        }
        return t1 - t0 > 1e-6
    }
    func holds(_ p: XZ) -> Bool {
        let q = local(p)
        return abs(q.x) < hl && abs(q.z) < hw
    }
}

/// What `planRun` returns.
struct BankJobPlan {
    var home: XZ
    var toBy: XZ
    var side: Double
    var run: XZ
    var inside: XZ
    var contact: XZ
    var legs: [(a: XZ, b: XZ)]
}

final class BankJob {
    // --- the pure half, exported for the probe on the web ------------------------------------

    /// The bank's block, as an obstacle: its walls, turned at its pavement corners.
    static func blockObstacle(_ block: BankJobSite.Block) -> BankJobObstacle {
        let x = (block.x0 + block.x1) / 2
        let z = (block.z0 + block.z1) / 2
        let hx = (block.x1 - block.x0) / 2
        let hz = (block.z1 - block.z0) / 2
        let corners = [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)]
            .map { XZ(x: x + $0.0 * (hx - BJ_ROUND_KERB), z: z + $0.1 * (hz - BJ_ROUND_KERB)) }
        return BankJobObstacle(x: x, z: z, ax: 1, az: 0, hl: hx - BJ_WALL_IN, hw: hz - BJ_WALL_IN, corners: corners)
    }

    /// A car, as an obstacle: its footprint grown by a body's width all round. The taxi is drawn
    /// `TAXI_SCALE` up from the sim's size, so it passes its own drawn length and width.
    static func carObstacle(_ car: BankJobCar) -> BankJobObstacle {
        let len = car.len ?? (car.isTruck ? TRUCK_LEN : CAR_LEN)
        let wid = car.wid ?? (car.isTruck ? TRUCK_W : CAR_W)
        let ax = cos(car.yaw)
        let az = -sin(car.yaw)
        let hl = len / 2 + BJ_BODY
        let hw = wid / 2 + BJ_BODY
        let cl = hl + BJ_CORNER_ROOM
        let cw = hw + BJ_CORNER_ROOM
        let corners = [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)].map { (sl, sw) in
            XZ(x: car.x + ax * sl * cl - az * sw * cw, z: car.z + az * sl * cl + ax * sw * cw)
        }
        return BankJobObstacle(x: car.x, z: car.z, ax: ax, az: az, hl: hl, hw: hw, corners: corners)
    }

    /// The way from `from` to `to` on foot round every obstacle: the corners to turn at, in order,
    /// shortest way first. A visibility graph over the corners of all of them, a few dozen nodes at
    /// most, once a robbery (the world is frozen for the cut, so every car is as fixed as the
    /// building). An obstacle that already holds either end is left out rather than making the run
    /// impossible, and if nothing gets through at all the run goes straight.
    static func wayRound(_ from: XZ, _ to: XZ, _ obstacles: [BankJobObstacle]) -> [XZ] {
        let live = obstacles.filter { !$0.holds(from) && !$0.holds(to) }
        func clear(_ a: XZ, _ b: XZ) -> Bool { live.allSatisfy { !$0.blocks(a, b) } }
        if clear(from, to) { return [] }
        var nodes = [from, to]
        for o in live {
            for c in o.corners where live.allSatisfy({ !$0.holds(c) }) { nodes.append(c) }
        }
        // Dijkstra over the visibility graph, edges tested as they are relaxed.
        let n = nodes.count
        var best = [Double](repeating: .infinity, count: n)
        var prev = [Int](repeating: -1, count: n)
        var done = [Bool](repeating: false, count: n)
        best[0] = 0
        while true {
            var u = -1
            for k in 0..<n where !done[k] && best[k] < .infinity && (u < 0 || best[k] < best[u]) { u = k }
            if u < 0 || u == 1 { break }
            done[u] = true
            for v in 1..<n {
                if done[v] { continue }
                let d = best[u] + bjDist(nodes[u], nodes[v])
                if d < best[v] && clear(nodes[u], nodes[v]) { best[v] = d; prev[v] = u }
            }
        }
        if prev[1] < 0 { return [] }
        var via: [XZ] = []
        var k = prev[1]
        while k > 0 { via.insert(nodes[k], at: 0); k = prev[k] }
        return via
    }

    /// The way round the bank's block alone.
    static func aroundBlock(_ block: BankJobSite.Block, _ from: XZ, _ to: XZ) -> [XZ] {
        wayRound(from, to, [blockObstacle(block)])
    }

    /// The camera for the cut: the target and half-height that hold every point on screen, clear of
    /// the HUD, at this aspect ratio. Done where the problem is, on the screen: project everything
    /// onto the camera's own axes, fit the box, centre it in the strip between the HUD rows.
    static func frameCut(_ points: [BankJobPoint], _ aspect: Double) -> (x: Double, z: Double, zoom: Double) {
        var x0 = Double.infinity
        var x1 = -Double.infinity
        var y0 = Double.infinity
        var y1 = -Double.infinity
        for p in points {
            let sx = p.x * CAM_RIGHT.x + p.z * CAM_RIGHT.z
            let sy = p.x * VIEW_UP.x + p.y * VIEW_UP.y + p.z * VIEW_UP.z
            x0 = min(x0, sx)
            x1 = max(x1, sx)
            y0 = min(y0, sy)
            y1 = max(y1, sy)
        }
        let usable = 1 - BJ_HUD_TOP - BJ_HUD_BOTTOM
        let halfW = (x1 - x0) / 2 + BJ_CUT_MARGIN
        let halfH = (y1 - y0) / 2 + BJ_CUT_MARGIN
        let zoom = max(BJ_CUT_ZOOM_MIN, min(BJ_CUT_ZOOM_MAX, max(halfH / usable, halfW / aspect)))
        // The strip between the HUD rows sits `zoom * (HUD_BOTTOM - HUD_TOP)` above the screen's
        // middle, so the camera aims that far below the box's centre.
        let cx = (x0 + x1) / 2
        let cy = (y0 + y1) / 2 - zoom * (BJ_HUD_BOTTOM - BJ_HUD_TOP)
        // Back onto the ground: the target is on y = 0, where screen-up is `UP` foreshortened by
        // UP · VIEW_UP (RIGHT has no screen-up in it).
        let b = cy / (CAM_UP.x * VIEW_UP.x + CAM_UP.y * VIEW_UP.y + CAM_UP.z * VIEW_UP.z)
        return (CAM_RIGHT.x * cx + CAM_UP.x * b, CAM_RIGHT.z * cx + CAM_UP.z * b, zoom)
    }

    /// geometry/taxi.js `taxiSideToward` / `taxiDoorPoint`, on the cut's own car snapshot (the fare
    /// loop's take a `Car`).
    private static func taxiSideToward(_ car: BankJobCar, _ x: Double, _ z: Double) -> Double {
        let lz = (x - car.x) * sin(car.yaw) + (z - car.z) * cos(car.yaw)
        return lz < 0 ? -1 : 1
    }
    private static func taxiDoorPoint(_ site: BankJobSite, _ car: BankJobCar, _ side: Double, _ out: Double) -> XZ {
        let lx = site.doorLocalX
        let lz = side * ((CAR_W / 2) * TAXI_SCALE + out)
        let s = sin(car.yaw)
        let c = cos(car.yaw)
        return XZ(x: car.x + lx * c + lz * s, z: car.z - lx * s + lz * c)
    }

    /// Where the bystander stands: `planRun(...).home`, which does not depend on the taxi.
    static func homeOf(_ site: BankJobSite) -> XZ { site.at(site.gapU + BJ_BYSTANDER_ALONG, BJ_BYSTANDER_OUT) }

    /// The robber's run, planned off where the taxi is: out of the door, down the steps, past the
    /// bystander at arm's length, then to the cab's door, round the block and round any car stopped
    /// in between (the taxi's own body included). `cars` is every other car (the web filters
    /// `c !== taxi && !c.isTaxi`; here the taxi is told apart by `isTaxi`).
    static func planRun(_ site: BankJobSite, _ taxi: BankJobCar, _ cars: [BankJobCar] = []) -> BankJobPlan {
        let home = homeOf(site)
        let steps = site.steps.xz
        let side = taxiSideToward(taxi, steps.x, steps.z)
        let run = taxiDoorPoint(site, taxi, side, BJ_DOOR_STANDOFF)
        let inside = taxiDoorPoint(site, taxi, side, -BJ_DOOR_REACH)
        // The shove: the robber passes the bystander at arm's length on the side they came from.
        let toBy = XZ(x: home.x - steps.x, z: home.z - steps.z)
        let h = jsHypot(toBy.x, toBy.z)
        let l = h == 0 ? 1 : h
        let contact = XZ(x: home.x - (toBy.x / l) * BJ_SHOVE_GAP, z: home.z - (toBy.z / l) * BJ_SHOVE_GAP)
        let reach = bjDist(contact, run) / 2 + BJ_CAR_REACH
        let mid = XZ(x: (contact.x + run.x) / 2, z: (contact.z + run.z) / 2)
        var obstacles: [BankJobObstacle] = []
        if let block = site.block { obstacles.append(blockObstacle(block)) }
        var drawn = taxi
        drawn.len = CAR_LEN * TAXI_SCALE
        drawn.wid = CAR_W * TAXI_SCALE
        obstacles.append(carObstacle(drawn))
        for c in cars where !c.isTaxi && bjDist(XZ(x: c.x, z: c.z), mid) < reach { obstacles.append(carObstacle(c)) }
        let way = [contact] + wayRound(contact, run, obstacles) + [run]
        var legs: [(a: XZ, b: XZ)] = [(site.doorway.xz, steps), (steps, contact)]
        for k in 1..<way.count { legs.append((way[k - 1], way[k])) }
        return BankJobPlan(home: home, toBy: XZ(x: toBy.x / l, z: toBy.z / l), side: side, run: run, inside: inside, contact: contact, legs: legs)
    }

    /// Which way the shove sends the bystander: away from the robber and a little out toward the road.
    private static func shovePush(_ site: BankJobSite, _ toBy: XZ) -> XZ {
        XZ(x: toBy.x + site.out.x * 0.5, z: toBy.z + site.out.z * 0.5)
    }

    /// Where the shove lands the bystander, and every point the cut's camera has to hold: the doorway
    /// at a figure's height, the steps, the bystander at the top of their flight and where they come
    /// down, every corner of the run, and the cab's nose, tail and the point the robber's bubble
    /// hangs from once they are in.
    static func cutShot(_ site: BankJobSite, _ taxi: BankJobCar, _ plan: BankJobPlan) -> (slide: Double, landing: XZ, frame: [BankJobPoint]) {
        let home = plan.home
        let push = shovePush(site, plan.toBy)
        // ...but never into the cab: the landing is pulled short of the taxi's body.
        let pl = jsHypot(push.x, push.z)
        var slide = BJ_FALL_SLIDE
        while slide > 0.4 && jsHypot(home.x + (push.x / pl) * slide - taxi.x, home.z + (push.z / pl) * slide - taxi.z) < BJ_TAXI_CLEAR { slide -= 0.1 }
        let landing = XZ(x: home.x + (push.x / pl) * slide, z: home.z + (push.z / pl) * slide)
        let fwd = XZ(x: cos(taxi.yaw), z: -sin(taxi.yaw))
        var frame = [
            BankJobPoint(x: site.doorway.x, y: site.doorway.y + BJ_FIGURE_H, z: site.doorway.z),
            BankJobPoint(x: site.steps.x, y: 0, z: site.steps.z),
            BankJobPoint(x: home.x, y: BJ_PAVEMENT + BJ_FIGURE_H + BJ_FALL_HEIGHT, z: home.z),
            BankJobPoint(x: landing.x, y: 0, z: landing.z),
        ]
        for leg in plan.legs {
            frame.append(BankJobPoint(x: leg.b.x, y: 0, z: leg.b.z))
            frame.append(BankJobPoint(x: leg.b.x, y: BJ_FIGURE_H, z: leg.b.z))
        }
        frame.append(BankJobPoint(x: taxi.x + fwd.x * TAXI_TAILPIPE_BACK, y: 0, z: taxi.z + fwd.z * TAXI_TAILPIPE_BACK))
        frame.append(BankJobPoint(x: taxi.x - fwd.x * TAXI_TAILPIPE_BACK, y: 0, z: taxi.z - fwd.z * TAXI_TAILPIPE_BACK))
        frame.append(BankJobPoint(x: taxi.x, y: BJ_CAB_TIP, z: taxi.z))
        return (slide, landing, frame)
    }

    // --- the module ----------------------------------------------------------------------------

    let site: BankJobSite
    private let cashTrail: CashTrail
    private let controller: CityCamera
    private let setDoor: (Double, Double) -> Void
    /// `(name, x?, z?)`: a one-shot, placed where given. The cut plays 'angry' at the bystander's
    /// spot on the shove and 'doorOpen' (unplaced) as the door starts to swing.
    private let play: (String, XZ?) -> Void
    private let scenery: Bool
    private let skippable: Bool
    private let classicFraming: Bool
    private let cars: () -> [BankJobCar]

    // The alarm light: one red lamp over the doorway ('bank-alarm'), the siren bar's own red. A mesh,
    // not a light, so hiding it moves no light count. Not there at all until the bank is being
    // robbed, unless it is scenery.
    private(set) var alarmVisible: Bool
    /// `alarm.material.color` (linear rgb): `lampOn` while lit, `lampOff` between flashes.
    private(set) var alarmColor: SIMD3<Double>
    /// `setEmissiveScale(alarm, ...)`: the lamp's bloom, 1 lit and 0 dark (the contract's `glow`).
    private(set) var alarmGlow = 0.0
    private var alarmClock = 0.0

    // The bystander: three groups so no Euler order has to be got right. `spot` stands on the
    // pavement and turns to face the way the fall goes, `tilt` tips about the feet in that frame,
    // and the figure inside poses as it likes.
    /// `planRun(...).home`: the bank rider's doorstep (`setBankStop` in game/fares.js reads it).
    let home: XZ
    /// Which way is along the frontage, away from the door (`setBankStop`'s `away`).
    var along: XZ { site.along }
    private let facing: Double
    let bystander: BankJobFigure
    private(set) var spotVisible: Bool
    private(set) var spotPosition: SIMD3<Double>
    private(set) var spotRotationY = 0.0
    private(set) var tiltRotationX = 0.0
    private(set) var tiltPosition = SIMD3<Double>(0, 0, 0)

    private struct By {
        /// 'stand', 'fall' (wall time, inside the cut), 'down', 'up', 'back', 'leave' or 'gone' (game time).
        var phase = "stand"
        var t = 0.0
        var yaw: Double
        var slide = BJ_FALL_SLIDE
        var clock = 0.0
    }
    private var by: By

    private final class Cut {
        var fare: BankJobFare
        var taxi: BankJobCar
        var side: Double
        var run: XZ
        var inside: XZ
        var legs: [(a: XZ, b: XZ)]
        var length: Double
        var speed: Double
        var contactAt: Double
        var runFor: Double
        var t = 0.0
        var kicked = false
        var shoved = false
        var doorOpened = false
        var done = false
        // A stand-in car for the cash trail: the sack is what is shedding notes, so the "tailpipe"
        // is the robber.
        var sack: CashTrailSack
        var landing = XZ(x: 0, z: 0)
        var frame: [BankJobPoint] = []
        var focus: (x: Double, z: Double, zoom: Double)? = nil
        var onIn: ((XZ) -> Void)? = nil
        init(fare: BankJobFare, taxi: BankJobCar, side: Double, run: XZ, inside: XZ, legs: [(a: XZ, b: XZ)],
             length: Double, speed: Double, contactAt: Double, runFor: Double, sack: CashTrailSack) {
            self.fare = fare; self.taxi = taxi; self.side = side; self.run = run; self.inside = inside; self.legs = legs
            self.length = length; self.speed = speed; self.contactAt = contactAt; self.runFor = runFor; self.sack = sack
        }
    }
    private var cut: Cut? = nil
    // The door the robber left open, swung shut once the world is back: seconds into the slam, or
    // -1 while nothing is closing.
    private var door = (side: 1.0, angle: 0.0, closing: -1.0)
    // What the camera was doing before the cut, and how long is left of the trip back.
    private var saved: (x: Double, z: Double, zoom: Double)? = nil
    private var returning = 0.0
    /// `document.body.classList` 'bankjob': on for the length of the cut.
    /// LOOK (HUD): while set, the full-screen `#bankjob-catch` takes pointer events (z-index 21, over
    /// the pedals) and swallows every tap so none routes the taxi; `#coach` and `#spotlight` are hidden.
    private(set) var bodyBankjob = false

    /// - Parameters:
    ///   - site: the bank (`BankJobSite.load`)
    ///   - bystander: a figure of its own (`createPerson({ pickable: null })`), under 'bank-bystander-tilt'
    ///   - cashTrail: game/cashtrail.js, the notes the sack sheds
    ///   - controller: the city camera
    ///   - setDoor: `(side, angle)`, the taxi's rear door (`traffic.setTaxiDoor`)
    ///   - scenery / skippable / classicFraming: `?bankfare=classic`, `?robberyskip=classic`,
    ///     `?robberycam=classic`; all false on the default path
    ///   - cars: the traffic, stopped with the world for the cut, so the robber runs round them
    init(site: BankJobSite, bystander: BankJobFigure, cashTrail: CashTrail, controller: CityCamera,
         setDoor: @escaping (Double, Double) -> Void, play: @escaping (String, XZ?) -> Void = { _, _ in },
         scenery: Bool = false, skippable: Bool = false, classicFraming: Bool = false,
         cars: @escaping () -> [BankJobCar] = { [] }) {
        self.site = site
        self.bystander = bystander
        self.cashTrail = cashTrail
        self.controller = controller
        self.setDoor = setDoor
        self.play = play
        self.scenery = scenery
        self.skippable = skippable
        self.classicFraming = classicFraming
        self.cars = cars
        alarmVisible = scenery
        alarmColor = site.lampOff
        home = BankJob.homeOf(site)
        facing = atan2(site.out.x, site.out.z)
        spotVisible = scenery
        spotPosition = SIMD3(home.x, BJ_PAVEMENT, home.z)
        by = By(yaw: facing)
    }

    private func flash(_ dt: Double, _ on: Bool) {
        if !on {
            if alarmClock == 0 { return }
            alarmClock = 0
            alarmVisible = scenery
            alarmColor = site.lampOff
            alarmGlow = 0
            return
        }
        alarmClock += dt
        alarmVisible = true
        let lit = (alarmClock / BJ_ALARM_PERIOD).rounded(.down).truncatingRemainder(dividingBy: 2) == 0
        alarmColor = lit ? site.lampOn : site.lampOff
        alarmGlow = lit ? 1 : 0
    }

    private func standPose(_ dt: Double) {
        by.clock += dt
        spotRotationY = facing
        tiltRotationX = 0
        tiltPosition = SIMD3(0, 0, 0)
        bystander.idle(by.clock, 0.7)
    }
    // Still facing the street, as they were when it hit them, plus whatever the flight spun them by:
    // the fall goes the way the shove did, so they go down sideways rather than turning first.
    private func turned(_ spin: Double) -> Double { facing - by.yaw + BJ_FALL_SPIN * spin }
    /// The fall, `k` 0..1 across `FALL` seconds.
    private func fallPose(_ k: Double) {
        spotRotationY = by.yaw
        let air = BJ_FALL_AIR / BJ_FALL
        if k < air {
            // In the air: a parabola up and down, tipping over fast, everything flailing.
            let u = k / air
            tiltRotationX = BJ_FALL_FLAT * (1 - (1 - u) * (1 - u))
            tiltPosition = SIMD3(0, BJ_FALL_HEIGHT * 4 * u * (1 - u), by.slide * 0.75 * u)
            bystander.tumble(k * BJ_FALL, 0)
            bystander.rotation.y = turned(u)
            return
        }
        // Down: one bounce that rocks them up off the pavement, then the skid running out.
        let w = (k - air) / (1 - air)
        let bounce = sin(Double.pi * min(1, w * 1.6)) * (1 - w)
        tiltRotationX = BJ_FALL_FLAT - 0.3 * bounce
        tiltPosition = SIMD3(0, 0.35 * bounce, by.slide * (0.75 + 0.25 * (1 - (1 - w) * (1 - w))))
        bystander.tumble(k * BJ_FALL, BJ_LIE_LIMP * w)
        bystander.rotation.y = turned(1)
    }
    /// On the ground, `t` seconds in: a slow rock of the chest and the limbs stirring at a tenth of
    /// the flail (dazed rather than dead, because this is a comedy about a getaway).
    private func liePose(_ t: Double) {
        spotRotationY = by.yaw
        tiltRotationX = BJ_FALL_FLAT + 0.035 * sin(t * 1.9)
        tiltPosition = SIMD3(0, 0, by.slide)
        bystander.tumble(t * 0.3, BJ_LIE_LIMP)
        // A roll of the head and shoulders now and then, as if trying to work out what hit them.
        let s = sin(t * 0.8)
        bystander.rotation.y = turned(1) + 0.12 * (s * s * s)
    }
    private func updateBystander(_ dt: Double) {
        if by.phase == "stand" { standPose(dt) }
        else if by.phase == "fall" {
            // Only if the world came back mid-fall, which a skip can do.
            by.t += dt
            fallPose(min(1, by.t / BJ_FALL))
            if by.t >= BJ_FALL { by.phase = "down"; by.t = 0 }
        } else if by.phase == "down" {
            by.t += dt
            liePose(by.t)
            if by.t >= BJ_DOWN_FOR { by.phase = "up"; by.t = 0 }
        } else if by.phase == "up" {
            by.t += dt
            let k = min(1, by.t / BJ_GET_UP)
            // Back up the way they went down.
            tiltRotationX = BJ_FALL_FLAT * (1 - k) * (1 - k)
            tiltPosition = SIMD3(0, 0, by.slide)
            bystander.tumble(0, BJ_LIE_LIMP * (1 - k))
            bystander.rotation.y = turned(1 - k)
            if k >= 1 { by.phase = "back"; by.t = 0 }
        } else if by.phase == "back" {
            // ...and a jog back to the spot they were standing on, facing it.
            by.t += dt
            let k = min(1, by.t / BJ_WALK_BACK)
            tiltRotationX = 0
            let bob = bystander.run(by.t * 12, 0)
            tiltPosition = SIMD3(0, bob, by.slide * (1 - k))
            bystander.rotation.y = Double.pi
            if k >= 1 {
                by.phase = scenery ? "stand" : "leave"
                by.t = 0
                bystander.rest()
            }
        } else if by.phase == "leave" {
            // The bank rider's taxi has gone: up the steps and in through the door, then gone.
            by.t += dt
            let s = by.t * BJ_WALK_IN
            let way = [home, site.steps.xz, site.doorway.xz]
            var rest = s
            var k = 0
            while k < way.count - 2 && rest > bjDist(way[k], way[k + 1]) { rest -= bjDist(way[k], way[k + 1]); k += 1 }
            let a = way[k]
            let b = way[k + 1]
            let d = bjDist(a, b)
            let len = d == 0 ? 1 : d
            let u = min(1, rest / len)
            let p = XZ(x: bjLerp(a.x, b.x, u), z: bjLerp(a.z, b.z, u))
            spotPosition = SIMD3(p.x, groundY(p), p.z)
            spotRotationY = atan2(b.x - a.x, b.z - a.z)
            tiltRotationX = 0
            tiltPosition = SIMD3(0, bystander.run(by.t * 8, 0) * 0.5, 0)
            bystander.rotation.y = 0
            if k == way.count - 2 && u >= 1 {
                by.phase = "gone"
                spotVisible = false
                spotPosition = SIMD3(home.x, BJ_PAVEMENT, home.z)
                bystander.rest()
            }
        }
    }

    /// The plinth's top, down the steps as a ramp, to the pavement. `v` is how far behind the front
    /// plane this point is, but only across the frontage: a point round the side of the block is
    /// behind the front plane too, and on the pavement.
    private func groundY(_ p: XZ) -> Double {
        let u = (p.x - site.front.x) * site.along.x + (p.z - site.front.z) * site.along.z
        if abs(u) > site.width / 2 { return BJ_PAVEMENT }
        let v = -((p.x - site.front.x) * site.out.x + (p.z - site.front.z) * site.out.z)
        let k = max(0, min(1, v / site.stepRun))
        return bjLerp(BJ_PAVEMENT, site.doorway.y, k)
    }

    private var at = (x: 0.0, z: 0.0, dx: 0.0, dz: 1.0)
    /// The point `s` world units along the robber's path, written into `at`.
    private func along(_ s: Double) {
        guard let cut else { return }
        var rest = s
        for (n, leg) in cut.legs.enumerated() {
            let len = bjDist(leg.a, leg.b)
            if rest <= len || n == cut.legs.count - 1 {
                let k = len > 0 ? min(1, rest / len) : 1
                at.x = bjLerp(leg.a.x, leg.b.x, k)
                at.z = bjLerp(leg.a.z, leg.b.z, k)
                at.dx = leg.b.x - leg.a.x
                at.dz = leg.b.z - leg.a.z
                return
            }
            rest -= len
        }
    }

    /// The robber is out: plan the run from where the taxi is now (the world is about to stop, so
    /// it stays there), save the framing, and start. `onIn(point)` fires once they are in the car
    /// (whether the cut ran out or was skipped) with the point they went in at.
    func begin(_ fare: BankJobFare, _ taxi: BankJobCar, _ onIn: @escaping (XZ) -> Void) {
        let plan = BankJob.planRun(site, taxi, cars())
        let push = BankJob.shovePush(site, plan.toBy)
        var length = 0.0
        for leg in plan.legs { length = length + bjDist(leg.a, leg.b) }
        let speed = max(BJ_RUN_SPEED, length / BJ_RUN_MAX)
        let c = Cut(fare: fare, taxi: taxi, side: plan.side, run: plan.run, inside: plan.inside, legs: plan.legs,
                    length: length, speed: speed,
                    contactAt: (bjDist(site.doorway.xz, site.steps.xz) + bjDist(site.steps.xz, plan.contact)) / speed,
                    runFor: length / speed,
                    sack: CashTrailSack(x: site.doorway.x, z: site.doorway.z, yaw: 0, v: speed, crashed: false))
        cut = c
        by.yaw = atan2(push.x, push.z)
        // Where they land (pulled short of the cab), and everything the camera has to hold.
        let shot = BankJob.cutShot(site, taxi, plan)
        by.slide = shot.slide
        c.landing = shot.landing
        c.frame = shot.frame
        door = (plan.side, 0, -1)
        let span = max(bjDist(site.steps.xz, plan.run), bjDist(home, plan.run))
        // `?robberycam=classic`: the steps, the bystander and the door averaged, zoom off the distance.
        c.focus = classicFraming ? ((site.steps.x + home.x + plan.run.x * 2) / 4, (site.steps.z + home.z + plan.run.z * 2) / 4,
                                    max(BJ_CUT_ZOOM_MIN, min(BJ_CLASSIC_ZOOM_MAX, 10 + span * 0.9))) : nil
        saved = (controller.state.target.x, controller.state.target.z, controller.state.zoom)
        returning = 0
        // The bank rider's own spot, so they are standing there when the robber comes out.
        spotVisible = true
        spotPosition = SIMD3(home.x, BJ_PAVEMENT, home.z)
        by.phase = "stand"
        by.clock = 0
        standPose(0)
        fare.standing.rest()
        fare.standing.setRobber(true)
        // Hidden in the portico until the lead-in is over.
        fare.setVisible(false)
        bodyBankjob = true
        c.onIn = onIn
    }

    /// Put the robber at path time `time` (or into the hop, once the run is done).
    private func poseRobber(_ time: Double) {
        guard let cut else { return }
        let fare = cut.fare
        let origin = fare.origin()
        let standing = fare.standing
        let base = BJ_PAVEMENT
        if time < 0 { fare.setVisible(false); return }
        fare.setVisible(true)
        if time < cut.runFor {
            along(time * cut.speed)
            let shove = max(0, 1 - abs(time - cut.contactAt) / BJ_SHOVE_REACH)
            let bob = standing.run(time * 24, shove)
            standing.rotation.y = atan2(at.dx, at.dz)
            standing.position = SIMD3(at.x - origin.x, groundY(XZ(x: at.x, z: at.z)) - base + bob, at.z - origin.z)
            cut.sack.x = at.x
            cut.sack.z = at.z
            cut.sack.yaw = atan2(-at.dz, at.dx)
            return
        }
        let k = (time - cut.runFor) / BJ_HOP
        standing.hopIn(k, cut.run.x - origin.x, cut.run.z - origin.z, cut.inside.x - origin.x, cut.inside.z - origin.z)
        if k >= 1 { fare.setVisible(false) }
        fare.setBoardingSide(cut.side)
    }

    /// The cut's time scale, `since` seconds of cut time after the shove: 1, then `IMPACT_SLOW`.
    private func impactScale(_ since: Double) -> Double {
        let end = BJ_FALL_AIR - BJ_IMPACT_LAND
        if since < 0 || since >= end { return 1 }
        let back = max(0, (since - (end - BJ_IMPACT_EASE)) / BJ_IMPACT_EASE)
        return BJ_IMPACT_SLOW + (1 - BJ_IMPACT_SLOW) * back * back * (3 - 2 * back)
    }

    /// One frame of the cut, on wall time. Returns true on the frame the robber is in and the cut is
    /// over (the owner opens the robber's line on it).
    @discardableResult
    func update(_ wallDt: Double, _ aspectRatio: Double) -> Bool {
        guard let cut, !cut.done else { return false }
        // Fitted to the screen every frame, so a rotation mid-cut refits rather than cropping.
        let focus = cut.focus ?? BankJob.frameCut(cut.frame, aspectRatio)
        // ...and with Loco Mode's push-in let go: the punch is eased by the frame loop the cut stops,
        // so a player still holding the pill as they pulled up froze it at LOCO_PUNCH for the cut and
        // the line after it, every framing 24% tighter than it was sized.
        if cut.focus == nil { controller.punchZoom(false, wallDt, aspectRatio) }
        controller.focusOn(focus.x, focus.z, focus.zoom, wallDt, aspectRatio, BJ_CUT_SMOOTHING)
        let dt = wallDt * impactScale(cut.t - BJ_LEAD_IN - cut.contactAt)
        cut.t += dt
        let time = cut.t - BJ_LEAD_IN
        flash(dt, true)
        poseRobber(min(time, cut.runFor + BJ_HOP))

        // The notes: a fistful out of the door, then a stream for as long as they are running.
        let running = time >= 0 && time < cut.runFor
        let sackXZ = XZ(x: cut.sack.x, z: cut.sack.z)
        if running && !cut.kicked {
            cut.kicked = true
            cashTrail.kick(cut.sack, site.TAXI_TAILPIPE_HEIGHT + groundY(sackXZ))
        }
        // The trail's height is a tailpipe's over the surface below, which is what it lands the
        // notes back on, so the surface is what goes in, not the sack's height.
        cashTrail.feed(dt, running, cut.sack, site.TAXI_TAILPIPE_HEIGHT + groundY(sackXZ))
        cashTrail.update(dt)

        if !cut.shoved && time >= cut.contactAt {
            cut.shoved = true
            by.phase = "fall"
            by.t = 0
            play("angry", home)
        }
        if by.phase == "fall" {
            by.t += dt
            fallPose(min(1, by.t / BJ_FALL))
            if by.t >= BJ_FALL {
                by.phase = "down"
                by.t = 0
            }
        } else if by.phase == "down" {
            by.t += dt
            liePose(by.t)
        }

        // The door, flung open over the last stretch of the run.
        let open = (time - (cut.runFor - BJ_DOOR_OPEN_FOR)) / BJ_DOOR_OPEN_FOR
        if open > 0 {
            if !cut.doorOpened { cut.doorOpened = true; play("doorOpen", nil) }
            let u = min(1, open)
            door.angle = BJ_DOOR_ANGLE * (1 - (1 - u) * (1 - u))
            setDoor(door.side, door.angle)
        }

        if time >= cut.runFor + BJ_HOP + BJ_HOLD { finish() }
        return cut.done
    }

    /// The robber is in: hand the fare back to the fare loop and stand the cut down.
    private func finish() {
        guard let cut, !cut.done else { return }
        cut.done = true
        // A skip lands everything the cut would have: the bystander on the ground, the door open.
        if !cut.shoved {
            cut.shoved = true
            by.phase = "down"
            by.t = 0
            liePose(0)
        }
        door.angle = BJ_DOOR_ANGLE
        setDoor(door.side, door.angle)
        cut.fare.standing.rest()
        cut.fare.setBoardingSide(cut.side)
        cut.onIn?(cut.inside)
        bodyBankjob = false
    }

    /// **Not skippable**, by default: a tap landing just as the cut opened skipped the whole robbery
    /// before anyone saw it. `?robberyskip=classic` wires this to the catcher's tap (and Space/Enter).
    func skip() { if let cut, !cut.done { finish() } }

    /// The cut is playing: the world is stopped under it.
    func running() -> Bool { cut != nil && !cut!.done }

    /// Game time, every frame the world runs: the bystander, the alarm (on for as long as a robbery
    /// is), the door slam, and the camera's zoom on its way back.
    func tick(_ dt: Double, alarm: Bool = false, aspectRatio: Double = 1, narrow: Bool = true) {
        updateBystander(dt)
        flash(dt, alarm)
        if door.closing >= 0 {
            door.closing += dt
            if door.closing < BJ_SLAM {
                let k = door.closing / BJ_SLAM
                door.angle = BJ_DOOR_ANGLE * (1 - k * k)
            } else if door.closing < BJ_SLAM + BJ_REBOUND_TIME {
                door.angle = BJ_REBOUND * sin(Double.pi * (door.closing - BJ_SLAM) / BJ_REBOUND_TIME)
            } else { door.angle = 0; door.closing = -1 }
            setDoor(door.side, door.angle)
        }
        if returning > 0, let saved {
            // On a phone the follow picks the target up again by itself; on a desktop nothing
            // follows, so the framing the player had is glided back to once, here.
            if returning == BJ_RETURN_SECONDS && !narrow { controller.glideTo(saved.x, saved.z) }
            returning = max(0, returning - dt)
            controller.easeZoom(saved.zoom, dt, aspectRatio, 4)
            if returning == 0 { controller.easeZoom(saved.zoom, 1e3, aspectRatio) }
        }
    }

    /// The line is cleared and the getaway is on: slam the door and give the camera back.
    func release() {
        if door.angle > 0 { door.closing = 0 }
        if saved != nil { returning = BJ_RETURN_SECONDS }
    }

    /// What the L's deck should thin over while the cut and the robber's line are up
    /// (`setFadePoints` in game/ltrain.js): the steps, the bystander and where they land, the robber
    /// where they are now, and the cab (as it stood when the cut began; the world is stopped).
    func fadePoints() -> [XZ] {
        guard let cut else { return [] }
        return [site.steps.xz, home, cut.landing, XZ(x: cut.sack.x, z: cut.sack.z), XZ(x: cut.taxi.x, z: cut.taxi.z)]
    }

    /// For the tools.
    func state() -> (cut: (t: Double, done: Bool, runFor: Double)?, bystander: String) {
        (cut.map { ($0.t, $0.done, $0.runFor) }, by.phase)
    }
    /// The door the cut holds, for the tools: the side it opened and the angle it last set.
    var doorState: (side: Double, angle: Double, closing: Double) { door }

    /// Writes the lamp and the bystander's two carrier groups. The figures themselves (the
    /// bystander under 'bank-bystander-tilt' as 'bank-bystander-figure', the robber under the fare's
    /// pin) are `Person`s and are posed by whatever poses the fare board's.
    func pose(kit: Kit) {
        if let alarm = kit.node("bank-alarm") {
            alarm.visible = alarmVisible
            // The kit bakes the lamp in `lampOff` (its colour at load): the tint is the ratio.
            alarm.tint = SIMD3(Float(alarmColor.x / site.lampOff.x), Float(alarmColor.y / site.lampOff.y), Float(alarmColor.z / site.lampOff.z))
            // `setEmissiveScale(alarm, lit ? 1 : 0)` scales the lamp in the bloom pass only
            // (`userData.bloomScale`, kind 'pod', intensity 3.4): the base draw is the unlit colour.
            // The kit caught it dark (`bloomBase` is the marked level).
            alarm.bloomScale = Float(alarmGlow)
        }
        if let spot = kit.node("bank-bystander") {
            spot.visible = spotVisible
            spot.setPosition(spotPosition.x, spotPosition.y, spotPosition.z)
            spot.setEuler(0, spotRotationY, 0)
            if let tilt = kit.node("bank-bystander-tilt", under: spot) {
                tilt.setPosition(tiltPosition.x, tiltPosition.y, tiltPosition.z)
                tilt.setEuler(tiltRotationX, 0, 0)
            }
        }
    }
}
