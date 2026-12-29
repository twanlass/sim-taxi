import Foundation
import simd

// The title's menu, built into the city: PLAY, SETTINGS and CREDITS as letters standing in its streets
// (game/titlewords.js). The meshes are the kit's (`title-words`, tools/rrsc.mjs `standTitleWords`) and where they
// stand is worked out on the web side for the app's one city (Data/opening.json `title`, tools/openingstate.mjs),
// so this has only the running half: the street under them kept empty, the rise and the sink, the held camera, and
// the shapes UI/TitleView.swift lays its buttons over them with. `-titlewords classic` is the flat menu.

struct TitleSpot {
    var key: String
    var axis: String
    var x: Double, z: Double
    var cap: Double, depth: Double, length: Double

    /// titlespots.js `wordPoint`: `a` along it, `h` up, `d` out of its front.
    func point(_ a: Double, _ h: Double, _ d: Double) -> SIMD3<Double> {
        axis == "z" ? SIMD3(x + d, h, z - a) : SIMD3(x + a, h, z + d)
    }
    /// `carOnWord`.
    func holds(_ px: Double, _ pz: Double) -> Bool {
        let l = length / 2 + CAR_W / 2 - 0.05, d = depth / 2 + CAR_W / 2 - 0.05
        return axis == "z" ? abs(px - x) < d && abs(pz - z) < l : abs(px - x) < l && abs(pz - z) < d
    }
}
struct TitlePlan {
    var words: [TitleSpot]
    var lanes: [String]
}

/// A word's button in points: its box, and how far down its band starts at the left end and at the right.
struct TitleWordBox: Equatable {
    var key: String
    var x: Double, y: Double, w: Double, h: Double
    var left: Double, right: Double, band: Double
}

final class TitleWords {
    static let on = UserDefaults.standard.string(forKey: "titlewords") != "classic"

    // titlespots.js: the tightest the frame gets, the air round the words, and what the small print takes.
    private static let MIN_ZOOM = 15.7, MARGIN = 0.07, FOOT = 0.09
    /// `WORDS`' caps, which the kit's meshes are built at.
    private static let BUILT = ["play": 7.5, "settings": 2.1, "credits": 2.1]
    private static let GLOW = 0.2, GLOW_HOT = 0.55
    private static let STAGGER = 0.13, LEAD = 0.25
    private static let RISE = (k: 150.0, c: 15.0)
    private static let SINK_SECONDS = 0.28
    private static let DRIFT = 0.7, DRIFT_PERIOD = 46.0
    private static let MIN_TAP = 44.0

    private final class Word {
        let node: KitNode
        var up = 0.0, v = 0.0, wait = 0.0, press = 0.0, hot = 0.0
        init(_ node: KitNode) { self.node = node }
    }

    private let group: KitNode
    private let words: [Word]
    private let traffic: Traffic
    private let plans: [String: TitlePlan]
    private let still: Bool
    private(set) var plan: TitlePlan
    private var shape = "wide"
    private var holding = false
    private var shown = false
    private var streetClear = false
    /// The word under a thumb, and the one a controller is on. UI/TitleView.swift writes both.
    var pressed: String?
    var picked: String?

    /// nil without the kit's letters or a plan for them, and the title keeps its flat menu.
    init?(kit: Kit, traffic: Traffic, plans: [String: TitlePlan], reducedMotion: Bool) {
        guard TitleWords.on, let group = kit.node("title-words"), let wide = plans["wide"], plans["tall"] != nil else { return nil }
        let words = wide.words.compactMap { kit.node("title-word-\($0.key)").map(Word.init) }
        guard words.count == wide.words.count else { return nil }
        self.group = group
        self.words = words
        self.traffic = traffic
        self.plans = plans
        still = reducedMotion
        plan = wide
        stand()
    }

    private func stand() {
        for (w, spot) in zip(words, plan.words) {
            w.node.stand()
            w.node.setPosition(spot.x, 0, spot.z)
            w.node.setScale(spot.cap / TitleWords.BUILT[spot.key]!)
            w.node.quaternion = simd_quatf(angle: spot.axis == "z" ? .pi / 2 : 0, axis: SIMD3(0, 1, 0))
            w.up = 0
            w.v = 0
        }
    }

    /// The title is up, or the run has it now.
    func hold(_ on: Bool) {
        if on == holding { return }
        holding = on
        streetClear = false
        setClosedLanes(on ? plan.lanes : [], "title")
    }
    /// Words up, or down for a page.
    func show(_ on: Bool) {
        if on && !shown { for (n, w) in words.enumerated() { w.wait = TitleWords.LEAD + Double(n) * TitleWords.STAGGER } }
        shown = on
        if !on { pressed = nil }
    }

    /// Deal whatever is on the shut lanes somewhere else. True once the ground is empty.
    private func clearStreet() -> Bool {
        let shut = Set(plan.lanes)
        var left = 0
        for car in traffic.cars {
            if car.isTaxi || car.crashed || car.staged { continue }
            let crossing = car.turn.map { shut.contains($0.inLane) || shut.contains($0.outLane) } ?? false
            let onIt = plan.words.contains { $0.holds(car.x, car.z) }
            if !shut.contains(car.lane.id) && !crossing && !onIt { continue }
            // A guest or a cop is its owner's to move, and drives off by itself.
            if car.police || car.guest || !traffic.reviveCar(car) { left += 1 }
        }
        return left == 0
    }

    /// Where the camera stands at `t` seconds, `zoom` the half-height actually drawn.
    func frame(_ t: Double, _ aspect: Double) -> (x: Double, z: Double, zoom: Double) {
        let want = aspect >= 1 ? "wide" : "tall"
        if want != shape {
            shape = want
            plan = plans[want]!
            stand()
            if holding { setClosedLanes(plan.lanes, "title"); streetClear = false }
        }
        let f = TitleWords.frameOf(plan.words, aspect)
        if still { return f }
        let a = t / TitleWords.DRIFT_PERIOD * Double.pi * 2
        let s = sin(a) * TitleWords.DRIFT
        let u = sin(a * 1.7) * TitleWords.DRIFT * 0.4
        return (f.x + (s - u) * 0.5.squareRoot(), f.z - (s + u) * 0.5.squareRoot(), f.zoom)
    }

    /// titlespots.js `toScreen`: a point of the world in screen units about the origin, right and up.
    private static func toScreen(_ p: SIMD3<Double>) -> (Double, Double) { (simd_dot(CAM_RIGHT, p), simd_dot(VIEW_UP, p)) }

    /// `frameOf`: the ground at the middle of the frame that holds every word, and its half-height.
    static func frameOf(_ words: [TitleSpot], _ aspect: Double) -> (x: Double, z: Double, zoom: Double) {
        var x0 = Double.infinity, x1 = -Double.infinity, y0 = Double.infinity, y1 = -Double.infinity
        for s in words {
            let l = s.length / 2, d = s.depth / 2
            for (a, h, e) in [(-l, 0, d), (l, 0, d), (l, 0, -d), (l, s.cap, -d), (l, s.cap, d), (-l, s.cap, -d), (-l, s.cap, d), (-l, 0, -d)] {
                let p = toScreen(s.point(a, h, e))
                x0 = min(x0, p.0); x1 = max(x1, p.0); y0 = min(y0, p.1); y1 = max(y1, p.1)
            }
        }
        let tall = (y1 - y0) / 2 / (1 - 2 * MARGIN - FOOT)
        let wide = (x1 - x0) / 2 / aspect / (1 - 2 * MARGIN)
        let zoom = max(MIN_ZOOM, tall, wide)
        // Aimed a little below the words' middle, so the small print has the foot to itself.
        let sx = (x0 + x1) / 2, sy = (y0 + y1) / 2 - zoom * FOOT
        let up = simd_dot(VIEW_UP, CAM_UP)
        return (CAM_RIGHT.x * sx + CAM_UP.x * (sy / up), CAM_RIGHT.z * sx + CAM_UP.z * (sy / up), zoom)
    }

    /// The letters, one step.
    func update(_ dt: Double) {
        if holding && !streetClear { streetClear = clearStreet() }
        let want = holding && shown && streetClear
        var any = false
        for (w, spot) in zip(words, plan.words) {
            if want {
                if w.wait > 0 { w.wait -= dt }
                else if still { w.up = 1 }
                else {
                    // In small steps: a long frame would throw the spring.
                    var left = min(dt, 0.1)
                    while left > 1e-5 {
                        let h = min(left, 1.0 / 120)
                        w.v += ((1 - w.up) * TitleWords.RISE.k - w.v * TitleWords.RISE.c) * h
                        w.up += w.v * h
                        left -= 1.0 / 120
                    }
                }
            } else {
                w.v = 0
                w.up = still ? 0 : max(0, w.up - dt / TitleWords.SINK_SECONDS)
            }
            let k = 1 - exp(-dt * 18)
            w.press += ((pressed == spot.key ? 1 : 0) - w.press) * k
            w.hot += ((picked == spot.key ? 1 : 0) - w.hot) * k
            // The kit's letters are baked at `GLOW`.
            w.node.glow = Float((TitleWords.GLOW + (TitleWords.GLOW_HOT - TitleWords.GLOW) * max(w.hot, w.press)) / TitleWords.GLOW)
            // Up and down through the road, like something on a lift: the ground hides what is under it.
            w.node.position.y = Float(-(1 - w.up) * (spot.cap + 0.4) - w.press * spot.cap * 0.16)
            w.node.visible = w.up > 0.002
            any = any || w.node.visible
        }
        group.visible = any
    }

    /// titlewords.js `layout`: the buttons over the words as this frame draws them, to the point.
    func boxes(target: SIMD3<Double>, zoom: Double, width: Double, height: Double) -> [TitleWordBox] {
        let px = height / (2 * zoom)
        let t = TitleWords.toScreen(SIMD3(target.x, 0, target.z))
        return plan.words.map { s in
            func at(_ a: Double) -> (x: Double, y: Double) {
                let p = TitleWords.toScreen(s.point(a, 0, 0))
                return (width / 2 + (p.0 - t.0) * px, height / 2 - (p.1 - t.1) * px)
            }
            let tall = s.cap * VIEW_UP.y * px
            let padX = max(8, s.depth * 0.5 * px)
            let padY = max(6, (TitleWords.MIN_TAP - tall) / 2)
            let l = at(-s.length / 2), r = at(s.length / 2)
            let band = tall + 2 * padY, lift = abs(r.y - l.y)
            return TitleWordBox(key: s.key, x: (l.x - padX).rounded(), y: (min(l.y, r.y) - tall - padY).rounded(),
                                w: (r.x - l.x + 2 * padX).rounded(), h: (lift + band).rounded(),
                                left: (l.y < r.y ? 0 : lift).rounded(), right: (l.y < r.y ? lift : 0).rounded(), band: band.rounded())
        }
    }
}
