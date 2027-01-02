import Foundation
import simd

// The ink looks: game/gpuink.js and game/inkclass.js (PR #1015), as the Settings page's Ink row.
// The drawing is Render/Ink.h, in the frame's last pass; this side holds the looks' numbers, says whose
// each mesh is, and keeps the speed lines' clock. On as Yours until the row says otherwise (Tyler,
// 2026-12-26). It needs the occlusion target, so not with Antialiasing on, and the TV does without it.

/// Mirrors `InkU` in Ink.h.
struct InkU {
    var frame = SIMD4<Float>(), pen = SIMD4<Float>(), tone = SIMD4<Float>(), light = SIMD4<Float>()
    var who = SIMD4<Float>(), city = SIMD4<Float>(), rush = SIMD4<Float>()
}

/// One row of gpuink.js `INK_LOOKS`. The defaults are its `tone`, the look the others are built on.
struct InkLook {
    var line: Float = 1, width: Float = 1.1, dots: Float = 0.6, cell: Float = 4.2, from: Float = 0.37
    var flat: Float = 0.45, steps: Float = 5, gamma: Float = 1.14, black: Float = 0.25, pop: Float = 0.3
    /// The heavy outline's width in points round everything that drives; 0 for none.
    var traffic: Float = 0
    var clean: Float = 0, signal: Float = 0, scenery: Float = 1, soft: Float = 0, wash: Float = 0, road: Float = 1, rush: Float = 0

    /// gpuink.js `INDOORS`: in the garage the taxi has nothing to be told from, so no white ring; and the room
    /// keeps its color and its lamp, and more of the shade on the car.
    var indoors: InkLook {
        var k = self
        k.signal = 0; k.wash = 0; k.rush = 0
        k.clean *= 0.6
        return k
    }
}

/// inkclass.js `INK`: whose a pixel is, as the share target's blue carries it.
enum InkClass {
    static let outline: Float = 1.0 / 32, card: Float = 1.0 / 16, ground: Float = 1.0 / 8, person: Float = 2.0 / 8, cop: Float = 3.0 / 8, traffic: Float = 1.0 / 2, taxi: Float = 1

    private static let pools: Set<String> = [
        "cars", "carConvertible", "carWestfalia", "carConvertibleInterior", "carWheels", "carBumpers",
        "trucks", "truckWheels", "truckBoxes", "truckBumpers",
        "spook-gulp", "spook-souls",
    ]
    private static let vehicles: Set<String> = ["flatbed", "robotaxi", "garbage-truck", "snowplow", "fire-engine", "race-rival"]
    /// Masks, sprays and the marks over and under a rider (faremarker.js hangs those off the scene, not off
    /// the figure). A lamp is not here: with no owner it wore a ring of its own on the back of the car.
    private static let unlined = ["ghost", "-glow", "blast", "cone", "chips", "ringrim", "ringfill", "ringsweep", "ringdot", "crystal", "mystery", "bubble"]

    /// The garage's repair (geometry/repairstorm.js): the smear of the taxi, and the ball that draws nothing and
    /// writes the depth the dust stands at, which the ink outlined as a glass one. No line on either, nor on the
    /// room behind them. They are blended, and a blend leaves the class alone, so theirs is written over it (`Want.stamp`).
    private static let whirl: Set<String> = ["garage-storm-depth", "garage-storm-paint", "garage-storm-trim"]
    /// The taxi's roof sign fades, so it is blended for good (roofsign.js), and solid the rest of the time: with its class
    /// left out, the outline of the roof behind ran straight across it. Its two meshes have no names, and are the only
    /// blended ones under the taxi that write depth.
    static func stamps(_ name: String, top: String?, transparent: Bool, depthWrite: Bool?) -> Bool {
        whirl.contains(name) || (top == "taxi" && transparent && depthWrite == true)
    }

    static func of(name: String, top: String?, transparent: Bool, depthWrite: Bool?, cutout: Bool) -> Float {
        if whirl.contains(name) { return card }
        if name == "garage-room-neon" { return card }   // a line down each side of so thin a tube left nothing of it lit
        if transparent && depthWrite != true { return 0 }
        if pools.contains(name) { return traffic }
        if name == "carSirenHousing" || name == "carPoliceCab" || name == "carPolice" || name == "carPoliceWheels" { return cop }
        if name == "donut-sign" || name == "donut-order" { return outline }
        guard let top else { return cutout ? card : 0 }
        if top == "ground" { return ground }
        let plain = name.lowercased()
        if unlined.contains(where: { plain.contains($0) }) { return 0 }
        // A shop part grafted into the kit has the graft for its top (docs/native.md).
        if top == "taxi" || top == "taxi-santa-hat" || name.hasPrefix("taxi-part-") { return taxi }
        if top.hasPrefix("fareSlot") { return person }
        if top == "police-cruiser" { return cop }
        // The robo-taxis' bodies stand in the kit as `robofleet-<look>`, under their graft or on their own.
        if top.contains("robofleet") { return traffic }
        // The ambulance and its crew share a graft, and only the van wears the line (its ghosts are left out above).
        if name.hasPrefix("ambulance-") { return traffic }
        return vehicles.contains(top) ? traffic : cutout ? card : 0
    }

    /// The pools whose cars can turn police, with how many instances each car has in them.
    static func perCar(_ pool: String, wheels: Int) -> Int? {
        switch pool {
        case "cars", "carConvertible", "carWestfalia", "carConvertibleInterior": return 1
        case "carBumpers": return 2
        case "carWheels": return wheels
        default: return nil
        }
    }

    /// Mark a pool's police: 1 in the last row of the first column of the matrix, which is zero in any
    /// transform and which the shader reads and drops (`drawMatrix`). Police are the cars whose cab,
    /// a pool of its own at the same slots, is drawn at a size.
    static func stamp(_ set: inout InstanceSet, per: Int, cab: InstanceSet) {
        let n = min(set.count, set.matrices.count / 16)
        for i in 0..<n {
            let c = (i / per) * 16
            guard c + 16 <= cab.matrices.count else { break }
            if cab.matrices[c] != 0 || cab.matrices[c + 2] != 0 { set.matrices[i * 16 + 3] = 1 }
        }
    }
}

enum ComicInk {
    /// The Settings row, in the order each look adds to the last.
    static let LOOKS: [(key: String, label: String, look: InkLook?)] = {
        let traffic = InkLook(traffic: 2, clean: 0.8, scenery: 0.6)
        let yours = InkLook(traffic: 2, clean: 0.8, signal: 1, scenery: 0.6)
        let quiet = InkLook(traffic: 2, clean: 0.8, signal: 1, scenery: 0.75, soft: 0.8, wash: 0.5, road: 0.15)
        var rush = quiet
        rush.rush = 1
        return [("off", "Off", nil), ("tone", "Dots", InkLook()), ("heavy", "Traffic", traffic), ("yours", "Yours", yours),
                ("quiet", "Quiet city", quiet), ("rush", "Loco lines", rush)]
    }()

    /// What a player who never touched the row gets (settings.js `DEFAULT_SETTINGS.ink`).
    static let DEFAULT = "yours"

    /// The look being drawn, read by the renderer every frame. `-ink <key>` for a still.
    static var look: InkLook? = LOOKS.first { $0.key == picked() }?.look

    static func picked() -> String {
        if let asked = UserDefaults.standard.string(forKey: "ink"), LOOKS.contains(where: { $0.key == asked }) { return asked }
        let saved = GameSettings.shared.inkLook()
        return LOOKS.contains { $0.key == saved } ? saved! : DEFAULT
    }

    static func pick(_ key: String) {
        GameSettings.shared.setInkLook(key)
        look = LOOKS.first { $0.key == key }?.look
    }

    // The speed lines (main.js `inkScene`): the taxi, and how far into Loco it is.
    private static var x: Float = 0, z: Float = 0, rush: Float = 0, clock = 0.0

    /// Once a frame, on the game's own clock, so a paused street holds its strokes still.
    static func step(x: Double, z: Double, loco: Bool, clock now: Double) {
        let dt = min(max(now - clock, 0), 0.1)
        clock = now
        ComicInk.x = Float(x); ComicInk.z = Float(z)
        rush += ((loco ? 1 : 0) - rush) * Float(1 - exp(-dt * 6))
    }

    /// The frame's numbers. `points` is the frame's height in points, `spanX` its width in world units.
    static func uniforms(_ k: InkLook, w: Int, h: Int, points: Float, spanX: Float, viewProj: simd_float4x4) -> InkU {
        let ratio = points > 0 ? Float(h) / points : 1
        func onFrame(_ x: Float, _ z: Float) -> SIMD2<Float> {
            let p = viewProj * SIMD4(x, 0, z, 1)
            return SIMD2(p.x / p.w * 0.5 + 0.5, 0.5 - p.y / p.w * 0.5)
        }
        let origin = onFrame(0, 0) * SIMD2(Float(w), Float(h)), taxi = onFrame(x, z)
        var u = InkU()
        u.frame = SIMD4(Float(w), Float(h), origin.x, origin.y)
        u.pen = SIMD4(ratio, spanX / Float(w), max(1, (k.width * ratio * 0.6).rounded()), max(2, k.traffic * ratio))
        u.tone = SIMD4(k.line, k.dots, k.cell, k.from)
        u.light = SIMD4(k.flat, k.steps, k.gamma, k.black)
        u.who = SIMD4(k.pop, k.traffic > 0 ? 1 : 0, k.clean, k.signal)
        u.city = SIMD4(k.scenery, k.soft, k.wash, k.road)
        u.rush = SIMD4(taxi.x, taxi.y, k.rush * (rush < 0.01 ? 0 : rush), Float(Int(clock * 12) % 97))
        return u
    }
}
