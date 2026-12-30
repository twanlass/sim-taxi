import Foundation
import simd

// Data/opening.json (tools/openingstate.mjs): what the opening vignette, the lots and the markers
// read off the standing city. The web derives these from mesh builders (city/garage.js `garageSite`,
// city/burgerjoint.js `burgerSite`, city/gasstation.js `gasStationSite`); the port reads the numbers.

/// city/curves.js `lineCurve`, from its two ends, with the JS's own arithmetic.
func lineCurve(_ p0: XZ, _ p1: XZ) -> Curve {
    let dx = p1.x - p0.x
    let dz = p1.z - p0.z
    let length = hypot(dx, dz)
    let ux = length > 1e-9 ? dx / length : 1
    let uz = length > 1e-9 ? dz / length : 0
    return .line(p0: p0, u: XZ(x: ux, z: uz), length: length)
}
/// city/curves.js `arcCurve`.
func arcCurve(_ centre: XZ, _ radius: Double, _ startAngle: Double, _ sweep: Double) -> Curve {
    .arc(centre: centre, radius: radius, startAngle: startAngle, sweep: sweep)
}

/// city/burgerjoint.js `chainCurves`: curves end to end, addressed by one arc length.
struct ChainPath {
    let curves: [Curve]
    let froms: [Double]
    let total: Double
    init(_ curves: [Curve]) {
        self.curves = curves
        var froms: [Double] = []
        var total = 0.0
        for curve in curves {
            froms.append(total)
            total += curve.length
        }
        self.froms = froms
        self.total = total
    }
    private func local(_ s: Double) -> (Curve, Double) {
        var n = curves.count - 1
        while n > 0 {
            if s >= froms[n] { break }
            n -= 1
        }
        return (curves[n], min(max(s - froms[n], 0), curves[n].length))
    }
    func at(_ s: Double) -> XZ { let (c, u) = local(s); return c.at(u) }
    func tangentAt(_ s: Double) -> XZ { let (c, u) = local(s); return c.tangentAt(u) }
}

/// Where a lot or the garage hands a car back to the traffic model (`releaseCar`'s arguments).
struct SiteMerge {
    var d = 0, i = 0, j = 0
    var back = 0.0
    var point = XZ(x: 0, z: 0)          // a lot's only: where its last arc lands
}

/// city/garage.js `garageSite`.
struct GarageSite {
    var bi = 0, bj = 0
    var frontX = 0.0, curtainX = 0.0, doorZ = 0.0, doorW = 0.0, doorH = 0.0
    var kerbX = 0.0, laneX = 0.0, bayX = 0.0, exitZ = 0.0, turnR = 0.0
    var merge = SiteMerge()
    /// The far lane's way in (a left turn across the road); nil where that road is closed.
    var far: (d: Int, i: Int, j: Int, x: Double, leftR: Double, back: Double)? = nil
    var focus = SIMD3<Double>(0, 0, 0)
}

/// city/burgerjoint.js `burgerSite` and city/gasstation.js `gasStationSite`: the fields game/ reads.
struct LotSite {
    var bi = 0, bj = 0
    var path = ChainPath([])
    var enterS = 0.0, exitS = 0.0, holdS = 0.0
    /// `site.stops ?? [site.orderS, site.pickupS]` (game/drivethru.js).
    var stops: [Double] = []
    var entry = XZ(x: 0, z: 0)
    var approach = (d: 0, i: 0, j: 0)
    var merge = SiteMerge()
    /// `site.reverse`: the gas station's lane driven the other way, by a free taxi in off the front.
    var reverse: LotWay? = nil
    // The burger joint's, for game/ordertalk.js.
    var wallX1 = 0.0, orderZ = 0.0, pickupZ = 0.0
}

/// One way through a lot (game/drivethru.js `main` and `back`).
struct LotWay {
    var path = ChainPath([])
    var enterS = 0.0, exitS = 0.0, holdS = 0.0
    var stops: [Double] = []
    var merge = SiteMerge()
}

struct OpeningData {
    var garage: GarageSite? = nil
    /// The door curtain's rest positions (x, y, z per vertex) and the lintel `setDoor` clamps at.
    var doorRest: [Float] = []
    var doorHead = 0.0
    var signYaw = 0.0
    var garageRand = 0.0
    var neonLap: [Double] = []
    var neonColor = SIMD3<Double>(0, 0, 0)
    var burger: LotSite? = nil
    var gas: LotSite? = nil
    var foodPickups: [String: Spot] = [:]
    var parkBlocks: [[Int]] = []

    // consts
    var PAVEMENT_Y = 0.36                   // city/garage.js: KERB_H + 0.01
    var APRON_Y = 0.38                      // city/burgerjoint.js
    var CUT_SWAY_RATE = 1.05
    var CARGO_CENTRE_Y = 0.8410000000000001
    var CARGO_DECK_SCALE = 0.2707535121328225
    var CARGO_SCALE = 1.45
    var RIGHT = SIMD3<Double>(0.7071067811865475, 0, -0.7071067811865475)
    var UP = SIMD3<Double>(-0.7071067811865475, 0, -0.7071067811865475)
    var VIEW_DIR = SIMD3<Double>(0.5927233476380871, 0.5453054798270401, 0.5927233476380871)
    var parcelColor = "#22c3d6"
    var routeLineColor = "#FFE873"
    var taxiBody = "#F5C130", taxiTrim = "#2B2B30"

    /// Where the title's words stand, `wide` and `tall` (Game/TitleWords.swift).
    var title: [String: TitlePlan] = [:]
    /// Where the letter hunt's letters may stand (Game/LetterHunt.swift).
    var letterStreets: [LetterSpot] = [], letterBridges: [LetterSpot] = []
    /// Its word's outlines, for the row on screen (UI/LetterWordView.swift).
    var letterGlyphs: [String: LetterGlyph] = [:]

    /// The data every module in this slice reads; set once by `load`.
    static var shared = OpeningData()

    @discardableResult static func load(_ url: URL) throws -> OpeningData {
        let root = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as! [String: Any]
        let d = { (v: Any?) -> Double in (v as? NSNumber)?.doubleValue ?? 0 }
        let n = { (v: Any?) -> Int in (v as? NSNumber)?.intValue ?? 0 }
        let xz = { (v: Any?) -> XZ in let o = v as! [String: Any]; return XZ(x: d(o["x"]), z: d(o["z"])) }
        let v3 = { (v: Any?) -> SIMD3<Double> in let a = v as! [NSNumber]; return SIMD3(a[0].doubleValue, a[1].doubleValue, a[2].doubleValue) }
        let hex = { (v: Any?) -> String in
            if let s = v as? String { return s }
            return "#" + String(format: "%06x", n(v))
        }
        let curve = { (v: Any) -> Curve in
            let o = v as! [String: Any]
            if o["kind"] as! String == "line" { return .line(p0: xz(o["p0"]), u: xz(o["u"]), length: d(o["length"])) }
            return .arc(centre: xz(o["centre"]), radius: d(o["radius"]), startAngle: d(o["startAngle"]), sweep: d(o["sweep"]))
        }
        let merge = { (v: Any?) -> SiteMerge in
            let o = v as! [String: Any]
            var m = SiteMerge(d: n(o["d"]), i: n(o["i"]), j: n(o["j"]), back: d(o["back"]))
            if o["point"] != nil { m.point = xz(o["point"]) }
            return m
        }
        let lot = { (v: Any?) -> LotSite? in
            guard let o = v as? [String: Any], let p = o["path"] as? [String: Any] else { return nil }
            var s = LotSite()
            s.bi = n(o["bi"]); s.bj = n(o["bj"])
            s.path = ChainPath((p["curves"] as! [Any]).map(curve))
            s.enterS = d(o["enterS"]); s.exitS = d(o["exitS"]); s.holdS = d(o["holdS"])
            s.stops = (o["stops"] as? [NSNumber])?.map { $0.doubleValue } ?? [d(o["orderS"]), d(o["pickupS"])]
            s.entry = xz(o["entry"])
            let a = o["approach"] as! [String: Any]
            s.approach = (n(a["d"]), n(a["i"]), n(a["j"]))
            s.merge = merge(o["merge"])
            if let r = o["reverse"] as? [String: Any], let rp = r["path"] as? [String: Any] {
                s.reverse = LotWay(path: ChainPath((rp["curves"] as! [Any]).map(curve)),
                                   enterS: d(r["enterS"]), exitS: d(r["exitS"]), holdS: d(r["holdS"]),
                                   stops: (r["stops"] as! [NSNumber]).map { $0.doubleValue }, merge: merge(r["merge"]))
            }
            if let wall = o["wall"] as? [String: Any] { s.wallX1 = d(wall["x1"]) }
            s.orderZ = d(o["orderZ"]); s.pickupZ = d(o["pickupZ"])
            return s
        }
        var out = OpeningData()
        if let g = root["garage"] as? [String: Any] {
            let o = g["site"] as! [String: Any]
            var s = GarageSite()
            s.bi = n(o["bi"]); s.bj = n(o["bj"])
            s.frontX = d(o["frontX"]); s.curtainX = d(o["curtainX"]); s.doorZ = d(o["doorZ"])
            s.doorW = d(o["doorW"]); s.doorH = d(o["doorH"]); s.kerbX = d(o["kerbX"]); s.laneX = d(o["laneX"])
            s.bayX = d(o["bayX"]); s.exitZ = d(o["exitZ"]); s.turnR = d(o["turnR"])
            s.merge = merge(o["merge"])
            if let f = o["far"] as? [String: Any] { s.far = (n(f["d"]), n(f["i"]), n(f["j"]), d(f["x"]), d(f["leftR"]), d(f["back"])) }
            let f = o["focus"] as! [String: Any]
            s.focus = SIMD3(d(f["x"]), d(f["y"]), d(f["z"]))
            out.garage = s
            let door = g["door"] as! [String: Any]
            out.doorRest = (door["rest"] as! [NSNumber]).map { $0.floatValue }
            out.doorHead = d(door["head"])
            out.signYaw = d(g["signYaw"])
            out.garageRand = d(g["rand"])
            if let neon = g["neon"] as? [String: Any] {
                out.neonLap = (neon["lap"] as! [NSNumber]).map { $0.doubleValue }
                out.neonColor = v3(neon["color"])
            }
        }
        out.burger = lot(root["burger"])
        out.gas = lot(root["gas"])
        if let food = root["foodPickups"] as? [String: Any] {
            for (k, v) in food { if let o = v as? [String: Any] { out.foodPickups[k] = Spot(i: n(o["i"]), j: n(o["j"])) } }
        }
        for (shape, v) in root["title"] as? [String: [String: Any]] ?? [:] {
            out.title[shape] = TitlePlan(words: (v["words"] as! [[String: Any]]).map {
                TitleSpot(key: $0["key"] as! String, axis: $0["axis"] as! String, x: d($0["x"]), z: d($0["z"]),
                          cap: d($0["cap"]), depth: d($0["depth"]), length: d($0["length"]))
            }, lanes: v["lanes"] as! [String])
        }
        if let letters = root["letters"] as? [String: Any] {
            out.letterStreets = (letters["streets"] as? [[String: Any]] ?? []).map { LetterSpot(x: d($0["x"]), z: d($0["z"]), lanes: $0["lanes"] as! [String]) }
            out.letterBridges = (letters["bridges"] as? [[String: Any]] ?? []).map { LetterSpot(x: d($0["x"]), z: d($0["z"]), y: d($0["y"]), half: d($0["half"])) }
            for (ch, g) in letters["glyphs"] as? [String: [String: Any]] ?? [:] {
                out.letterGlyphs[ch] = LetterGlyph(w: d(g["w"]), contours: (g["contours"] as! [[[NSNumber]]]).map { $0.map { SIMD2($0[0].doubleValue, $0[1].doubleValue) } })
            }
        }
        out.parkBlocks = (root["parkBlocks"] as? [[NSNumber]])?.map { $0.map { $0.intValue } } ?? []
        let c = root["consts"] as! [String: Any]
        out.PAVEMENT_Y = d(c["PAVEMENT_Y"]); out.APRON_Y = d(c["APRON_Y"]); out.CUT_SWAY_RATE = d(c["CUT_SWAY_RATE"])
        out.CARGO_CENTRE_Y = d(c["CARGO_CENTRE_Y"]); out.CARGO_DECK_SCALE = d(c["CARGO_DECK_SCALE"]); out.CARGO_SCALE = d(c["CARGO_SCALE"])
        out.RIGHT = v3(c["RIGHT"]); out.UP = v3(c["UP"]); out.VIEW_DIR = v3(c["VIEW_DIR"])
        let pal = root["palette"] as! [String: Any]
        out.parcelColor = hex(pal["parcel"]); out.routeLineColor = hex(pal["routeLine"])
        out.taxiBody = hex(pal["taxiBody"]); out.taxiTrim = hex(pal["taxiTrim"])
        shared = out
        return out
    }
}

// --- The taxi's destination ------------------------------------------------------------------------
//
// main.js keeps the taxi's destination on `car.pendingTarget` and every errand tells its own trip
// from anyone else's by that object's *identity* (`taxi.pendingTarget !== target`), and reads the
// stopping point inside a lot off it (`endAt`). `Car.pendingTarget` in Sim/ is a value (`GridTarget`),
// so the object lives here, beside the car, and the car's field is kept in step with it.

/// A routed destination, as main.js's `routeTo` is handed one: a junction, the lane it has to be
/// reached on (`onto`, a heading) and where a scripted run's band should stop (`endAt`).
final class RouteTarget {
    let i: Int, j: Int
    var endAt: XZ?
    var onto: Int?
    init(i: Int, j: Int, endAt: XZ? = nil, onto: Int? = nil) { self.i = i; self.j = j; self.endAt = endAt; self.onto = onto }
}
private var pendingRoutes: [ObjectIdentifier: RouteTarget] = [:]
extension Car {
    /// `car.pendingTarget`, with its identity. Setting it keeps Sim/'s field in step; a nil written
    /// straight to `pendingTarget` elsewhere reads back as nil here too.
    var pendingRoute: RouteTarget? {
        get {
            guard let t = pendingRoutes[ObjectIdentifier(self)], let g = pendingTarget, g.i == t.i, g.j == t.j else { return nil }
            return t
        }
        set {
            pendingRoutes[ObjectIdentifier(self)] = newValue
            pendingTarget = newValue.map { GridTarget(i: $0.i, j: $0.j) }
        }
    }
}
