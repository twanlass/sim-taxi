import Foundation
import simd

// The title's menu, built into the city: PLAY, SETTINGS, CREDITS and SCORES as letters standing in its streets
// (game/titlewords.js). The meshes are the kit's (`title-words`, tools/rrsc.mjs `standTitleWords`) and where they
// stand is worked out on the web side for the app's one city (Data/opening.json `title`, tools/openingstate.mjs),
// so this has only the running half: the street under them kept empty, the letters' coming and going (`LetterAnim`, game/titleanim.js), the held camera, and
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

/// game/titleanim.js: a letter's pose. `y` off the road, and `w`, `h` its size, in its own.
struct LetterPose: Equatable {
    var y = 0.0, w = 1.0, h = 1.0
    func mix(_ b: LetterPose, _ k: Double) -> LetterPose { LetterPose(y: y + (b.y - y) * k, w: w + (b.w - w) * k, h: h + (b.h - h) * k) }
}

/// `ANIMS.hop`: thrown out of the road and landing squashed; out, a crouch, a hop and a fall back through.
enum LetterAnim {
    static let LETTER = 0.055, WORD = 0.12, LENGTH = 0.95
    static let LEAVE_LETTER = 0.022, LEAVE_LENGTH = 0.38
    private static let AIR = 0.42

    static func come(_ t: Double) -> LetterPose {
        if t < AIR {
            let u = t / AIR
            let fast = abs(1.15 + 3.6 * (1 - 2 * u)) / 4.75
            return LetterPose(y: -1.15 * (1 - u) + 3.6 * u * (1 - u), w: 1 - 0.2 * fast, h: 1 + 0.3 * fast)
        }
        let s = t - AIR
        let squash = 0.34 * exp(-9 * s) * cos(3 * Double.pi * 2 * s)
        return LetterPose(y: 0, w: 1 + squash * 0.7, h: 1 - squash)
    }
    static func leave(_ t: Double) -> LetterPose {
        // The entrance backwards: a crouch, a hop, and the fall carries on through the road.
        let CROUCH = 0.07
        let crouch = sin(min(1, max(0, t / CROUCH)) * Double.pi / 2) * 0.25
        let u = min(1, max(0, (t - CROUCH) / (0.38 - CROUCH)))
        let fast = abs(5.6 - 14 * u) / 8.4 * min(1, max(0, u / 0.12))
        let sat = crouch * (1 - min(1, max(0, u / 0.12)))
        return LetterPose(y: 5.6 * u - 7 * u * u, w: 1 + sat * 0.6 - 0.2 * fast, h: 1 - sat + 0.3 * fast)
    }
}

final class TitleWords {
    static let on = UserDefaults.standard.string(forKey: "titlewords") != "classic"

    // titlespots.js: the tightest the frame gets, the air round the words, and what the small print takes.
    private static let MIN_ZOOM = 15.7, MARGIN = 0.07, FOOT = 0.09
    /// `WORDS`' caps, which the kit's meshes are built at.
    private static let BUILT = ["play": 7.5, "settings": 2.1, "credits": 2.1, "scores": 1.9]
    private static let GLOW = 0.2, GLOW_HOT = 0.55
    private static let LEAD = 0.25
    /// How long a letter takes to leave what it was doing for its exit.
    private static let TURN = 0.06
    private static let DRIFT = 0.7, DRIFT_PERIOD = 46.0
    private static let MIN_TAP = 44.0

    private final class Word {
        enum State { case gone, coming, leaving }
        let node: KitNode
        let letters: [KitNode]
        /// Each letter's pose as it stands, and the one it left from: nil is out of sight.
        var pose: [LetterPose?], from: [LetterPose?]
        var state = State.gone, t = 0.0, press = 0.0, hot = 0.0
        init(_ node: KitNode, _ letters: [KitNode]) {
            self.node = node
            self.letters = letters
            pose = letters.map { _ in nil }
            from = pose
        }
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
    private var lead = 0.0
    private var streetClear = false
    /// The word under a thumb, and the one a controller is on. UI/TitleView.swift writes both.
    var pressed: String?
    var picked: String?
    /// Whether the player has a leaderboard, which is what SCORES opens.
    var scores = false

    /// nil without the kit's letters or a plan for them, and the title keeps its flat menu.
    init?(kit: Kit, traffic: Traffic, plans: [String: TitlePlan], reducedMotion: Bool) {
        guard TitleWords.on, let group = kit.node("title-words"), let wide = plans["wide"], plans["tall"] != nil else { return nil }
        let words = wide.words.compactMap { spot in kit.node("title-word-\(spot.key)").map { Word($0, kit.children(of: $0)) } }
        guard words.count == wide.words.count, words.allSatisfy({ !$0.letters.isEmpty }) else { return nil }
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
            w.state = .gone
        }
    }
    private func on(_ spot: TitleSpot) -> Bool { spot.key != "scores" || scores }

    /// The title is up, or the run has it now.
    func hold(_ on: Bool) {
        if on == holding { return }
        holding = on
        streetClear = false
        setClosedLanes(on ? plan.lanes : [], "title")
    }
    /// Words up, or down for a page.
    func show(_ on: Bool) {
        if on && !shown { lead = TitleWords.LEAD }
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
            let onIt = plan.words.contains { on($0) && $0.holds(car.x, car.z) }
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
        // Scores fits inside the frame of the others, so the camera stays put when it comes up.
        let f = TitleWords.frameOf(plan.words.filter { $0.key != "scores" }, aspect)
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
        if want && lead > 0 { lead -= dt }
        var any = false
        for (n, (w, spot)) in zip(words, plan.words).enumerated() {
            w.t += dt
            if want && on(spot) {
                if w.state == .gone && lead <= 0 { w.state = .coming; w.t = 0 }
            } else if w.state == .coming {
                w.state = .leaving
                w.t = 0
                w.from = w.pose
            }
            if w.state == .leaving && w.t > LetterAnim.LEAVE_LENGTH + LetterAnim.LEAVE_LETTER * Double(w.letters.count) { w.state = .gone }
            let k = 1 - exp(-dt * 18)
            w.press += ((pressed == spot.key ? 1 : 0) - w.press) * k
            w.hot += ((picked == spot.key ? 1 : 0) - w.hot) * k
            w.node.visible = w.state != .gone
            any = any || w.node.visible
            if !w.node.visible { continue }
            // The kit's letters are baked at `GLOW`.
            let glow = Float((TitleWords.GLOW + (TitleWords.GLOW_HOT - TitleWords.GLOW) * max(w.hot, w.press)) / TitleWords.GLOW)
            w.node.position.y = Float(-w.press * spot.cap * 0.16)
            let built = TitleWords.BUILT[spot.key]!
            for (i, letter) in w.letters.enumerated() {
                let pose = letterPose(w, n, i)
                w.pose[i] = pose
                letter.glow = glow
                guard let p = pose else { letter.visible = false; continue }
                letter.visible = true
                letter.position.y = Float(p.y * built)
                letter.scale = SIMD3(Float(p.w), Float(p.h), Float(p.w))
            }
        }
        group.visible = any
    }

    private func letterPose(_ w: Word, _ n: Int, _ i: Int) -> LetterPose? {
        if w.state == .coming {
            let t = w.t - Double(n) * LetterAnim.WORD - Double(i) * LetterAnim.LETTER
            return still || t > LetterAnim.LENGTH * 2 ? LetterPose() : t <= 0 ? nil : LetterAnim.come(t)
        }
        let t = w.t - Double(i) * LetterAnim.LEAVE_LETTER
        guard !still, t <= LetterAnim.LEAVE_LENGTH, let from = w.from[i] else { return nil }
        if t <= 0 { return from }
        let pose = LetterAnim.leave(t)
        return t < TitleWords.TURN ? from.mix(pose, t / TitleWords.TURN) : pose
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
