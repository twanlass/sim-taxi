import Foundation

// game/highlights.js: the highlight reel, the run's best few moments cut together and played in the
// run-end card's little frame. The why of every number is in the web's file; the names are the same.
//
//   - `Spotter` watches the taxi through the run and scores what it does (`createSpotter`);
//   - `Shelf` keeps the best CLIPS of them, each lifted off the crash replay's tape (`Tape.lift`);
//   - `HighlightReel` is the edit: the order, the camera for each cut, the speed ramp (`createReel`).
//
// Game/ReelWire.swift is main.js's part of it. Traced against the web by tools/crashtrace
// (`highlights`).

// --- The spotter --------------------------------------------------------------------------------

private let FEET = MPH_PER_UNIT * 5280 / 3600
private let SLIDE_MIN = CM.degToRad(20)
private let DRIFT_TIME = 0.35
private let DRIFT_V = 9.0
private let SLIDE_GAP = 0.18
private let NEAR = 0.65
private let NEAR_CLOSING = 13.0
private let NEAR_V = 11.0
private let NEAR_CLEAR = 2.6
private let NEAR_REACH = 9.0
private let TOUCHED = 0.05
private let STICK_TURN = CM.degToRad(12)
private let DODGE_FROM = 0.9
private let DODGE_TO = 0.25
private let DODGE_TURN = CM.degToRad(50)
private let THREAD = 0.45
private let SCRAPE_SLANT = 0.6
private let SCRAPE_V = 14.0
private let SCRAPE_CLEAN = 0.6
private let DROP_SLIDE = 0.8
private let BUZZER = 5.0
private let DRIFT_AIR = 0.8
private let HUNT_NEAR = 7.0
private let HUNT_WORTH = 0.3
private let HUNT_FROM = 1.5
private let HUNT_SETTLE = 0.6
private let HUNT_BETTER = 1.15
/// The longest a clip may be, in sim seconds: inside the tape's ring with time left to lift it.
let CLIP_MAX = 2.6
private let WORTH = 0.35

private func swung(_ a: Double) -> Double { atan2(sin(a), cos(a)) }
private func whole(_ v: Double) -> Int { Int(jsRound(v)) }

/// A move worth showing. A class, as the web's object is: the shelf fills in `clip`, and a chase won
/// later rewrites the shave it held.
final class Moment {
    enum Kind: String {
        case air, drift, near, drop, smash, cops
        /// Sim seconds kept either side of the move (`LEAD`, `TAIL`).
        var lead: Double {
            switch self { case .air, .drift: return 0.35; case .near: return 0.75; case .drop: return 0.3; case .smash: return 0.8; case .cops: return 1.1 }
        }
        var tail: Double {
            switch self { case .air: return 0.45; case .drift: return 0.35; case .near: return 0.6; case .drop: return 1.1; case .smash: return 0.75; case .cops: return 0.9 }
        }
    }
    let kind: Kind
    var score: Double
    let from: Double
    var to: Double
    let peak: Double
    var label: String, value: String
    /// The peak of a move this one is the better half of, called before it was over.
    let covers: Double?
    /// A shave from a chase that is not won yet.
    var held: Bool
    var clip: TapeClip? = nil
    init(kind: Kind, score: Double, from: Double, to: Double, peak: Double, label: String, value: String,
         covers: Double? = nil, held: Bool = false) {
        self.kind = kind; self.score = score; self.from = from; self.to = to; self.peak = peak
        self.label = label; self.value = value; self.covers = covers; self.held = held
    }
}

final class Spotter {
    /// What losing the cops turned out to be worth.
    struct Claim { var score: Double, label: String, value: String }
    private final class Drift {
        let start: Double, paid: Int
        var last: Double, peak: Double
        var sum = 0.0, top = 0.0
        var score: Double? = nil
        var dropped = false
        init(_ t: Double, paid: Int) { start = t; last = t; peak = t; self.paid = paid }
    }
    private final class Air {
        let start: Double, bridge: Bool, slide: Drift?
        var top = 0.0, peak: Double
        var crushed = 0, crushedAt = 0.0
        init(_ t: Double, bridge: Bool, slide: Drift?) { start = t; peak = t; self.bridge = bridge; self.slide = slide }
    }
    private final class Pass {
        var x: Double, z: Double, gap: Double, at: Double
        var closing = 0.0, x0 = 0.0, z0 = 0.0, yaw = 0.0, cvx = 0.0, cvz = 0.0, side = 0.0
        var sliding = false
        init(x: Double, z: Double, gap: Double, at: Double) { self.x = x; self.z = z; self.gap = gap; self.at = at }
    }
    private struct Step { var t: Double, x: Double, z: Double, vx: Double, vz: Double, yaw: Double, stick: Double? }
    private struct Hunt { let start: Double; var best = 0.0; var shave: (q: Double, t: Double)? = nil }

    private let onMoment: (Moment) -> Void
    private let onClaim: (Claim) -> Void
    private var last: (t: Double, x: Double, z: Double)? = nil
    private var air: Air? = nil
    private var drift: Drift? = nil
    private var near: [ObjectIdentifier: Pass] = [:]
    private var bumpedAt = -Double.infinity
    private var trail: [Step] = []          // the taxi and the stick over the last DODGE_FROM and a bit
    private var lastPass: Pass? = nil       // the last near pass, for a car on the other side
    private var scrape: (t: Double, v: Double)? = nil
    private var slid: Drift? = nil          // the last slide that ended, for a drop-off just after it
    private var paidOut: (t: Double, pay: Double)? = nil
    private var hunt: Hunt? = nil           // the police chase going on, and its closest shave so far

    init(onMoment: @escaping (Moment) -> Void, onClaim: @escaping (Claim) -> Void = { _ in }) {
        self.onMoment = onMoment; self.onClaim = onClaim
    }

    private func emit(_ kind: Moment.Kind, _ start: Double, _ end: Double, _ peak: Double, _ score: Double,
                      _ label: String, _ value: String, covers: Double? = nil, held: Bool = false) {
        if score < WORTH { return }
        var from = start - kind.lead
        var to = end + kind.tail
        // Too long to keep whole: the stretch round its peak.
        if to - from > CLIP_MAX {
            from = min(max(from, peak - CLIP_MAX * 0.55), to - CLIP_MAX)
            to = from + CLIP_MAX
        }
        onMoment(Moment(kind: kind, score: score, from: from, to: to, peak: peak, label: label, value: value, covers: covers, held: held))
    }

    private func endAir(_ t: Double) {
        guard let air else { return }
        let d = air.slide
        // Always over the drift it came from, which may have been called already: `covers` takes it back.
        let score = d.map { max(air.top / 10 + 0.3, ($0.score ?? 0) + 0.02) } ?? air.top / 10
        let start = d?.start ?? air.start
        let feet = "\(whole(air.top * FEET)) ft"
        if air.crushed > 0 {
            emit(.air, start, t + 0.4, air.crushedAt, score + 0.35, "Crushin' It", air.crushed > 1 ? "\(air.crushed) cars" : "from \(feet)", covers: d?.peak)
        } else if let d {
            emit(.air, start, t, air.peak, score, "Drift to \(air.bridge ? "Mega" : "Big") Air", feet, covers: d.peak)
        } else {
            emit(.air, air.start, t, air.peak, score, air.bridge ? "Mega Air" : "Big Air", feet)
        }
        self.air = nil
    }

    private func endDrift(_ taxi: Car) {
        guard let d = drift else { return }
        drift = nil
        slid = d
        if d.dropped || d.last - d.start < DRIFT_TIME { return }
        // The slide held long enough to pay the exit kick is the one worth showing.
        let score = min(1.3, d.sum * (taxi.drifts > d.paid ? 1.6 : 0.95))
        d.score = score
        if let p = paidOut, d.start >= p.t, d.start - p.t < DROP_SLIDE {
            emit(.drop, p.t, d.last, d.peak, max(1.05, score + 0.02), "Drift drop-off", "$\(whole(p.pay))")
            paidOut = nil
            return
        }
        emit(.drift, d.start, d.last, d.peak, score, "Drift", "\(whole(d.top * 180 / .pi))°")
    }

    /// One step of a chase: `cops` are the cars in it.
    private func chased(_ t: Double, _ taxi: Car, _ cops: [Car], _ speed: Double, _ angle: Double) {
        var h = hunt ?? Hunt(start: t)
        var gap = Double.infinity
        for cop in cops where abs(cop.x - taxi.x) < 12 && abs(cop.z - taxi.z) < 12 {
            gap = min(gap, contact(taxi, cop)!.d - 2 * CIRCLE_R)
        }
        let q = max(0, 1 - max(0, gap) / HUNT_NEAR) * min(1.2, speed / 20) * (1 + 0.6 * min(1, angle / 0.6))
        if t - h.start > HUNT_FROM && q > HUNT_WORTH && q > h.best * HUNT_BETTER && q > (h.shave?.q ?? 0) { h.shave = (q, t) }
        hunt = h
        if let shave = h.shave, t - shave.t > HUNT_SETTLE { callShave() }
    }

    private func callShave() {
        guard let shave = hunt?.shave else { return }
        hunt!.best = shave.q
        hunt!.shave = nil
        emit(.cops, shave.t, shave.t, shave.t, 1, "", "", held: true)
    }

    /// How far the stick has swung over the stretch of `trail` from `from` to `to`, radians.
    private func stickSwing(_ from: Double, _ to: Double) -> Double {
        var first: Double? = nil
        var lo = 0.0, hi = 0.0
        for s in trail {
            guard s.t >= from, s.t <= to, let stick = s.stick else { continue }
            if first == nil { first = stick }
            let d = swung(stick - first!)
            lo = min(lo, d)
            hi = max(hi, d)
        }
        return hi - lo
    }

    /// `contact(a, b).d` for two poses rather than two cars (the web hands it plain objects, which it
    /// reads as cars, never as a truck).
    private func gapBetween(_ a: (x: Double, z: Double, yaw: Double), _ b: (x: Double, z: Double, yaw: Double)) -> Double {
        var best = Double.infinity
        for i in [1.0, -1] {
            let px = a.x + cos(a.yaw) * CIRCLE_OFFSET * i, pz = a.z - sin(a.yaw) * CIRCLE_OFFSET * i
            for j in [1.0, -1] {
                let qx = b.x + cos(b.yaw) * CIRCLE_OFFSET * j, qz = b.z - sin(b.yaw) * CIRCLE_OFFSET * j
                best = min(best, hypot(qx - px, qz - pz))
            }
        }
        return best
    }

    /// Whether the line the taxi was on before `pass` ran into the car it then missed.
    private func dodged(_ pass: Pass) -> Bool {
        guard var end = trail.first else { return false }
        for b in trail.dropFirst() where abs(b.t - pass.at) < abs(end.t - pass.at) { end = b }
        return trail.contains { s in
            let ahead = pass.at - s.t
            if ahead < DODGE_TO || ahead > DODGE_FROM || abs(swung(end.yaw - s.yaw)) > DODGE_TURN { return false }
            var e = -0.3
            while e <= 0.3 {
                let a = (x: s.x + s.vx * (ahead + e), z: s.z + s.vz * (ahead + e), yaw: s.yaw)
                let b = (x: pass.x0 + pass.cvx * e, z: pass.z0 + pass.cvz * e, yaw: pass.yaw)
                if gapBetween(a, b) < 2 * CIRCLE_R - TOUCHED { return true }
                e += 0.05
            }
            return false
        }
    }

    private func endPass(_ pass: Pass) {
        if !(pass.gap < NEAR && pass.gap > TOUCHED && pass.closing > NEAR_CLOSING && pass.at - bumpedAt > 0.5) { return }
        let other = lastPass
        lastPass = pass
        if stickSwing(pass.at - DODGE_FROM, pass.at + 0.15) < STICK_TURN { return }
        let threaded = other.map { $0.side != pass.side && abs($0.at - pass.at) < THREAD } ?? false
        if !threaded && !pass.sliding && !dodged(pass) { return }
        let score = (0.45 + 0.55 * (1 - pass.gap / NEAR)) * min(1.25, pass.closing / 28) * (threaded ? 1.25 : 1)
        let feet = pass.gap * FEET
        emit(.near, pass.at, pass.at, pass.at, score, threaded ? "Threaded" : "Close call",
             threaded ? "2 cars" : feet < 1 ? "\(max(1, whole(feet * 12))) in" : String(format: "%.1f ft", feet))
    }

    /// Called once a sim step with the clock the tape is stamped in. `live` is false whenever the
    /// driving is not the player's: a cut scene, the title, the end. `stick` is the way it is pushed
    /// on screen, `cops` the cars after the taxi, or nil with no chase on.
    func update(_ t: Double, _ taxi: Car, _ cars: [Car], live: Bool, stick: Double? = nil, cops: [Car]? = nil) {
        let dt = last.map { t - $0.t } ?? 0
        if !live {
            last = nil; air = nil; drift = nil; near.removeAll(); trail = []; scrape = nil; slid = nil; hunt = nil
            return
        }
        if last != nil && dt <= 1e-6 { return }
        let before = last
        last = (t, taxi.x, taxi.z)
        guard let was = before else { return }
        let vx = (taxi.x - was.x) / dt
        let vz = (taxi.z - was.z) / dt
        let speed = hypot(vx, vz)
        if speed > 80 { air = nil; drift = nil; near.removeAll(); trail = []; return }   // moved, not driven
        trail.append(Step(t: t, x: taxi.x, z: taxi.z, vx: vx, vz: vz, yaw: taxi.yaw, stick: stick))
        while trail[0].t < t - 2 { trail.removeFirst() }
        if let s = scrape, t - s.t > SCRAPE_CLEAN {
            scrape = nil
            emit(.near, s.t, s.t, s.t, 0.6 + min(0.5, s.v / 60), "Scrape", "\(whole(s.v * MPH_PER_UNIT)) mph")
        }

        let height = airborneHeight(taxi)
        if taxi.hopFrom != nil {
            if air == nil {
                let d = drift ?? slid
                let carried = taxi.hopBig && d != nil && t - d!.last < DRIFT_AIR && d!.last - d!.start > DRIFT_TIME * 0.6
                air = Air(t, bridge: taxi.hopKind == "bridge", slide: carried ? d : nil)
                // The slide is the flight's now, and not a drift of its own as well.
                if carried { drift = nil; slid = nil }
            }
            if height > air!.top { air!.top = height; air!.peak = t }
        } else if air != nil { endAir(t) }

        // +yaw is anticlockwise from above with +z towards the camera, hence the sign.
        let slide = speed > DRIFT_V && height < 0.05 ? abs(swung(atan2(-vz, vx) - taxi.yaw)) : 0
        let angle = min(slide, Double.pi - slide)
        if angle > SLIDE_MIN {
            if drift == nil { drift = Drift(t, paid: taxi.drifts) }
            drift!.last = t
            drift!.sum += angle * dt * min(1.2, speed / 18)
            if angle > drift!.top { drift!.top = angle; drift!.peak = t }
        } else if let d = drift, t - d.last > SLIDE_GAP { endDrift(taxi) }

        if let cops { chased(t, taxi, cops, speed, angle) } else { hunt = nil }

        for car in cars {
            if car === taxi || car.isTaxi || car.crashed { continue }
            let id = ObjectIdentifier(car)
            // Thrown clear by the boxing glove (Game/Tumble.swift): it was hit, whatever the gap says.
            if car.gloved { near[id] = nil; continue }
            let far = abs(car.x - taxi.x) > NEAR_REACH || abs(car.z - taxi.z) > NEAR_REACH
            if far && near[id] == nil { continue }
            let gap = far ? Double.infinity : contact(taxi, car)!.d - 2 * CIRCLE_R
            guard let pass = near[id] else { near[id] = Pass(x: car.x, z: car.z, gap: gap, at: t); continue }
            let cvx = (car.x - pass.x) / dt
            let cvz = (car.z - pass.z) / dt
            pass.x = car.x
            pass.z = car.z
            // Over the top of it is the flight's moment, not a close call.
            if height > 1 { near[id] = nil; continue }
            if gap < pass.gap {
                pass.gap = gap
                pass.at = t
                pass.closing = speed > NEAR_V ? hypot(vx - cvx, vz - cvz) : 0
                pass.x0 = car.x; pass.z0 = car.z; pass.yaw = car.yaw
                pass.cvx = cvx; pass.cvz = cvz
                pass.sliding = angle > SLIDE_MIN
                pass.side = CM.sign(vx * (car.z - taxi.z) - vz * (car.x - taxi.x))
            }
            if gap < NEAR_CLEAR && gap < .infinity { continue }
            if gap > pass.gap + 0.5 {
                near[id] = nil
                endPass(pass)
            }
        }
    }

    /// The taxi hit something: whatever it was in the middle of on the ground does not count. `slant`
    /// is the share of its speed `v` that went into the other car; a slanting hit it drove on from is
    /// a scrape, and that does.
    func bumped(_ t: Double, v: Double = 0, slant: Double = 1, stalled: Bool = true) {
        let clean = scrape == nil && t - bumpedAt > SCRAPE_CLEAN
        bumpedAt = t
        near.removeAll()
        drift = nil
        slid = nil
        scrape = last != nil && clean && !stalled && slant < SCRAPE_SLANT && v > SCRAPE_V ? (t, v) : nil
    }
    /// A flight came down on `count` cars.
    func crushed(_ t: Double, _ count: Int) {
        air?.crushedAt = t
        air?.crushed = count
    }
    /// A rider was dropped off for `pay`; `clock` is what the shift had left if they were needed for it.
    func dropped(_ t: Double, _ pay: Double, clock: Double? = nil) {
        if last == nil { return }
        let d = drift ?? slid
        let sliding = d != nil && t - d!.last < DROP_SLIDE && d!.last - d!.start > DRIFT_TIME * 0.6
        let beat = clock.map { $0 <= BUZZER } ?? false
        if beat {
            emit(.drop, sliding ? d!.start : t - 0.9, t, t, 1.3, "Buzzer beater", String(format: "%.1fs left", clock!))
        } else if sliding {
            // Always over the drift it is the end of, whether that has been called yet or not.
            emit(.drop, d!.start, t, t, max(1.05, (d!.score ?? 0) + 0.02), "Drift drop-off", "$\(whole(pay))")
        }
        if sliding { d!.dropped = true }
        paidOut = sliding || beat ? nil : (t, pay)
    }
    /// The police have lost the taxi, `score` being what kind of chase it was.
    func lost(_ t: Double, _ score: Double) {
        if hunt == nil { return }
        if hunt!.shave != nil { callShave() }
        let h = hunt!
        hunt = nil
        if h.best > 0 { onClaim(Claim(score: score + 0.15 * min(1, h.best), label: "Lost the cops", value: "\(whole(t - h.start))s chase")) }
    }
    /// Something driven through on purpose: a roadworks barricade, a robo-taxi with a rider in it.
    func smashed(_ t: Double, _ label: String, _ v: Double, _ score: Double) {
        if last != nil { emit(.smash, t, t, t, score, label, "\(whole(v * MPH_PER_UNIT)) mph") }
    }
    func reset() {
        last = nil; air = nil; drift = nil; near.removeAll(); bumpedAt = -.infinity
        trail = []; lastPass = nil; scrape = nil; slid = nil; paidOut = nil; hunt = nil
    }
}

// --- The shelf ----------------------------------------------------------------------------------

/// How many clips a run keeps.
let CLIPS = 4
private let REPEAT = [1, 0.62, 0.4, 0.25]
private let SAME = 1.2

/// The best `n` of `moments`, repeats of a kind discounted.
func pickBest(_ moments: [Moment], _ n: Int = CLIPS) -> [Moment] {
    var left = byScore(moments, best: true)
    var taken: [Moment] = []
    var count: [Moment.Kind: Int] = [:]
    while !left.isEmpty && taken.count < n {
        var best = 0
        var bestValue = -Double.infinity
        for (k, m) in left.enumerated() {
            let value = m.score * REPEAT[min(count[m.kind] ?? 0, REPEAT.count - 1)]
            if value > bestValue { bestValue = value; best = k }
        }
        let m = left.remove(at: best)
        count[m.kind, default: 0] += 1
        taken.append(m)
    }
    return taken
}
/// Sorted by score, ties in the order they came, as JS's sort keeps them.
private func byScore(_ moments: [Moment], best: Bool) -> [Moment] {
    moments.enumerated().sorted { a, b in
        a.element.score == b.element.score ? a.offset < b.offset : best == (a.element.score > b.element.score)
    }.map(\.element)
}

final class Shelf {
    private let tape: Tape
    private var kept: [Moment] = []
    private var waiting: [Moment] = []          // spotted, their tail still being recorded
    private var lifting: (moment: Moment, job: TapeLift)? = nil
    private var lived = Double.infinity         // the last clock the run was still going at
    private var shave: Moment? = nil            // a chase's closest shave, not yet won

    init(_ tape: Tape) { self.tape = tape }

    /// Clear the shelf of the same piece of driving. False if what is there already is the better of it.
    private func beats(_ moment: Moment) -> Bool {
        let rivals = (kept + waiting + (lifting.map { [$0.moment] } ?? []))
            .filter { $0 !== moment && !$0.held && (abs($0.peak - moment.peak) < SAME || $0.peak == moment.covers) }
        if rivals.contains(where: { $0.score >= moment.score }) { return false }
        let isRival = { (m: Moment) in rivals.contains { $0 === m } }
        kept.removeAll(where: isRival)
        waiting.removeAll(where: isRival)
        if let l = lifting, isRival(l.moment) { lifting = nil }
        // Only a move that would make the reel is worth the copy.
        return pickBest(kept + [moment]).contains { $0 === moment }
    }
    func add(_ moment: Moment) {
        if moment.held {
            waiting.removeAll { $0 === shave }
            shave = moment
        } else if !beats(moment) { return }
        waiting.append(moment)
    }
    /// The chase the shave is from was won: it is a move like any other now, worth `worth`.
    func claim(_ worth: Spotter.Claim) {
        guard let moment = shave else { return }
        shave = nil
        moment.score = worth.score; moment.label = worth.label; moment.value = worth.value
        moment.held = false
        if !beats(moment) {
            waiting.removeAll { $0 === moment }
            if lifting?.moment === moment { lifting = nil }
        } else if moment.clip != nil { kept = pickBest(kept + [moment]) }
    }
    func update(_ t: Double, all: Bool = false) {
        if !all { lived = t }
        if lifting == nil, let next = waiting.first, all || t >= next.to {
            waiting.removeFirst()
            lifting = (next, tape.lift(next.from, next.to))
        }
        guard let (moment, job) = lifting else { return }
        if !job.step(all ? .max : 4) { return }
        lifting = nil
        guard let clip = job.clip else { return }
        moment.clip = clip
        // Held until its chase is won (`claim`), and let go of if a better one has come along since.
        if moment.held { return }
        kept = pickBest(kept + [moment])
    }
    /// The run is over: finish whatever is part way. A move whose tail was still being recorded is cut
    /// where the run was, or a close call a moment before the wreck ends in the wreck's fireball.
    func flush(_ t: Double) {
        waiting.removeAll { $0.held }
        if lifting?.moment.held == true { lifting = nil }
        shave = nil
        for m in waiting { m.to = min(m.to, lived) }
        while lifting != nil || !waiting.isEmpty { update(t, all: true) }
    }
    func clips() -> [Moment] { kept }
    func bytes() -> Int { kept.reduce(0) { $0 + ($1.clip?.bytes ?? 0) } }
    func reset() { kept = []; waiting = []; lifting = nil; shave = nil; lived = .infinity }
}

// --- The edit -----------------------------------------------------------------------------------

/// How each kind is shot (`SHOOT`): the frustum half-height at the start and the end, the playback
/// rate at the peak and the ramp to it, the camera heights to try in degrees, how far it drifts round.
struct Shoot {
    var zoom: (Double, Double), slow: Double, ramp: Double, pitches: [Double], orbit: Double
    static func of(_ kind: Moment.Kind) -> Shoot {
        switch kind {
        case .air: return Shoot(zoom: (10.5, 8), slow: 0.3, ramp: 0.2, pitches: [17, 24, 33], orbit: 16)
        case .drift: return Shoot(zoom: (7.5, 5.6), slow: 0.42, ramp: 0.22, pitches: [24, 33], orbit: 20)
        case .near: return Shoot(zoom: (7, 5), slow: 0.22, ramp: 0.13, pitches: [22, 33], orbit: 9)
        case .drop: return Shoot(zoom: (7.5, 5.4), slow: 0.45, ramp: 0.3, pitches: [24, 33], orbit: 16)
        case .smash: return Shoot(zoom: (8.5, 6), slow: 0.25, ramp: 0.18, pitches: [20, 33], orbit: 12)
        case .cops: return Shoot(zoom: (10, 7.5), slow: 0.35, ramp: 0.25, pitches: [24, 33], orbit: 16)
        }
    }
}
private let YAW_STEP = 15
private let MIN_OFF_GRID = 20.0
private let CRUISE = 1.1
private let MIN_CUTS = 3
/// The wreck closes every lap: this long on the still of the ending, in wall seconds.
let END_HOLD = 1.5
private let MIN_ASPECT = 0.8

/// The unit direction to a camera swung `yaw` off the fixed diagonal, `pitch` radians up.
private func viewAt(_ yaw: Double, _ pitch: Double) -> CV3 {
    let v = CM.applyAxisAngle(VIEW_DIR, CV3(0, 1, 0), yaw)
    let flat = cos(pitch) / hypot(v.x, v.z)
    return CV3(v.x * flat, sin(pitch), v.z * flat)
}

/// Playback rate `u` sim seconds from the peak.
func reelRate(_ u: Double, _ shoot: Shoot) -> Double {
    let k = u / (shoot.ramp * 1.6)
    return CRUISE + (shoot.slow - CRUISE) * exp(-(k * k))
}

struct ReelView: Equatable { var yaw: Double, pitch: Double }
final class Cut {
    let moment: Moment
    let from: Double, to: Double, tight: Bool
    var view: ReelView? = nil
    var turn = 1.0
    init(_ moment: Moment, from: Double, to: Double, tight: Bool) { self.moment = moment; self.from = from; self.to = to; self.tight = tight }
}

/// The cuts, in order: worst first, so it builds, and the best one last.
func planCuts(_ moments: [Moment]) -> [Cut] {
    let ranked = byScore(moments, best: false)
    if ranked.isEmpty { return [] }
    var cuts = ranked.map { Cut($0, from: $0.from, to: $0.to, tight: false) }
    var k = ranked.count - 1
    while cuts.count < MIN_CUTS {
        let m = ranked[k]
        // The second angle opens just short of the peak.
        cuts.append(Cut(m, from: max(m.from, m.peak - 0.4), to: min(m.to, m.peak + 0.5), tight: true))
        k = k > 0 ? k - 1 : ranked.count - 1
    }
    return cuts
}

/// What the reel asks of the camera on top of the replay's cuts: a low angle, and how much the
/// controller scales on top of `zoom`.
protocol ReelCamera: ReplayCamera {
    func cutTo(_ x: Double, _ z: Double, _ zoom: Double, _ yaw: Double, _ aspectRatio: Double, pitch: Double?)
    func viewZoom() -> Double
}

final class HighlightReel {
    struct Hooks {
        /// The aspect it is being drawn at: the little frame's, or the screen's.
        var aspect: () -> Double = { 1.6 }
        /// What is taken out of the picture while it plays.
        var hide: () -> [TapeNode] = { [] }
        /// Draw whatever is a closed form of sim time at `t`, seen from `dir`; -infinity once the reel is over.
        var onFrame: (Double, CV3) -> Void = { _, _ in }
        /// Called as each cut opens with its moment, and with nil for the closing still.
        var onCut: (Moment?, Int) -> Void = { _, _ in }
        /// Wall seconds on that still before it goes round again.
        var endHold: () -> Double = { END_HOLD }
        /// Is something that is not a building in the way: the L's deck.
        var blocked: (Double, Double, Double, CV3) -> Bool = { _, _, _, _ in false }
        var heightAt: (Double, Double) -> Double = { _, _ in 0 }
    }
    private final class Run {
        let cuts: [Cut]
        let live: (x: Double, z: Double, zoom: Double)
        let hidden: [(o: TapeNode, was: Bool)]
        var index = 0, laps = 0
        var cut: Cut? = nil
        var t = 0.0, held = 0.0
        init(cuts: [Cut], live: (x: Double, z: Double, zoom: Double), hidden: [(o: TapeNode, was: Bool)]) {
            self.cuts = cuts; self.live = live; self.hidden = hidden
        }
    }
    private let tape: Tape, shelf: Shelf, controller: ReelCamera, wreckage: Wreckage
    private let taxiGroup: TapeNode, scrub: [ReplayScrub], hooks: Hooks
    private let sight: ReplayYaws
    private var run: Run? = nil

    init(tape: Tape, shelf: Shelf, controller: ReelCamera, wreckage: Wreckage, taxiGroup: TapeNode, scrub: [ReplayScrub], hooks: Hooks) {
        self.tape = tape; self.shelf = shelf; self.controller = controller; self.wreckage = wreckage
        self.taxiGroup = taxiGroup; self.scrub = scrub; self.hooks = hooks
        sight = ReplayYaws(heightAt: hooks.heightAt, random: { 0 })
    }

    /// Where a cut is shot from: the view that sees the most of the move, all the way through it.
    private func pickView(_ cut: Cut, avoid: Double?) -> ReelView {
        let m = cut.moment
        let shoot = Shoot.of(m.kind)
        var points: [(p: CV3, t: Double)] = []
        // The whole of the cut, and the stretch in slow motion again: that is where the time is spent.
        for t in [0, 0.25, 0.5, 0.75, 1].map({ cut.from + (cut.to - cut.from) * $0 })
            + [-0.15, 0, 0.15].map({ CM.clamp(m.peak + $0, cut.from, cut.to) }) {
            if let p = m.clip?.positionAt(taxiGroup, t) { points.append((p, t)) }
        }
        points = points.enumerated().sorted { $0.element.t == $1.element.t ? $0.offset < $1.offset : $0.element.t < $1.element.t }.map(\.element)
        guard let first = points.first, let end = points.last else { return ReelView(yaw: 0, pitch: asin(VIEW_DIR.y)) }
        var travel = CV3(end.p.x - first.p.x, 0, end.p.z - first.p.z)
        let len = hypot(travel.x, travel.z)
        if len > 0 { travel /= len }
        let mid = points[points.count >> 1].p
        var best = ReelView(yaw: 0, pitch: asin(VIEW_DIR.y))
        var bestScore = -Double.infinity
        for deg in stride(from: 0, to: 360, by: YAW_STEP) {
            let offDiagonal = abs(Double((deg + 45) % 90 - 45))
            if 45 - offDiagonal < MIN_OFF_GRID { continue }
            let yaw = CM.degToRad(Double(deg))
            let sky = skyInFrame(mid.x, mid.z, yaw)
            for pitchDeg in shoot.pitches {
                let pitch = CM.degToRad(pitchDeg)
                let dir = viewAt(yaw, pitch)
                var score = 0.0
                for (p, _) in points {
                    var seen = 0.0
                    for side in [-1.5, 0, 1.5] {
                        let px = p.x + travel.x * side
                        let pz = p.z + travel.z * side
                        if sight.clearToward(px, p.y + 0.8, pz, dir) && !hooks.blocked(px, p.y + 0.8, pz, dir) { seen += 1 }
                    }
                    score += seen / 3
                }
                score -= sky * 2.5
                // The front three-quarter, except in the air, which is a profile.
                let facing = (dir.x * travel.x + dir.z * travel.z) / cos(pitch)
                score += m.kind == .air ? 0.8 * (1 - abs(facing)) : 0.5 * facing
                // Low is the better picture wherever it can see.
                score += (33 - pitchDeg) * 0.03
                if let avoid { score -= 1.5 * max(0, 1 - abs(swung(yaw - avoid)) / CM.degToRad(70)) }
                if score > bestScore { bestScore = score; best = ReelView(yaw: yaw, pitch: pitch) }
            }
        }
        return best
    }

    private func begin(_ index: Int) {
        guard let run else { return }
        run.index = index
        run.cut = index < run.cuts.count ? run.cuts[index] : nil
        guard let cut = run.cut else {
            run.held = 0
            hooks.onCut(nil, index)
            return
        }
        run.t = cut.from
        if cut.view == nil { cut.view = pickView(cut, avoid: index > 0 ? run.cuts[index - 1].view?.yaw : nil) }
        cut.turn = index % 2 != 0 ? 1 : -1
        hooks.onCut(cut.moment, index)
        frame()
    }

    private func frame() {
        guard let run, let cut = run.cut, let view = cut.view, let clip = cut.moment.clip else { return }
        let t = run.t
        let shoot = Shoot.of(cut.moment.kind)
        clip.apply(t)
        // The end of the run undone: the paint unburnt, the struck car's shell and the thrown driver away.
        wreckage.seek(-1)
        for s in scrub { s.seek(-1) }
        for h in run.hidden { h.o.tapeVisible = false }

        let k = (t - cut.from) / max(1e-6, cut.to - cut.from)
        let ease = k * k * (3 - 2 * k)
        // Framed a little up the road, so the taxi drives into the shot rather than sitting on a pin.
        guard let now = clip.positionAt(taxiGroup, t), let ahead = clip.positionAt(taxiGroup, min(cut.to, t + 0.12)) else { return }
        let at = now + (ahead - now) * 0.5
        let yaw = view.yaw + cut.turn * CM.degToRad(shoot.orbit) * (ease - 0.5)
        // The camera only ever aims at the ground, so a car in the air is framed by aiming at the point
        // on the ground behind it along the view.
        let dir = viewAt(yaw, view.pitch)
        hooks.onFrame(t, dir)
        let y = at.y + 0.7
        let ratio = hooks.aspect()
        let zoom = (shoot.zoom.0 + (shoot.zoom.1 - shoot.zoom.0) * ease) * (cut.tight ? 0.72 : 1) * max(1, MIN_ASPECT / ratio)
        // What the controller scales on top of `zoom` is about play, not about this.
        let scaled = controller.viewZoom() / controller.replayZoom
        controller.cutTo(at.x - dir.x * (y / dir.y), at.z - dir.z * (y / dir.y), zoom / scaled, yaw, ratio, pitch: view.pitch)
    }

    /// Start from the top. False if the run left nothing to show.
    @discardableResult
    func start() -> Bool {
        if run != nil { return true }
        let cuts = planCuts(shelf.clips())
        if cuts.isEmpty { return false }
        let target = controller.replayTarget
        // Hidden now or not: a clip may have been taped while it showed.
        run = Run(cuts: cuts, live: (target.x, target.z, controller.replayZoom), hidden: hooks.hide().map { ($0, $0.tapeVisible) })
        tape.capture()
        controller.replaySetShake(0)
        begin(0)
        return true
    }
    /// Tick on wall time. Answers whether there is a new frame of it to draw.
    @discardableResult
    func update(_ wallDt: Double) -> Bool {
        guard let run else { return false }
        guard let cut = run.cut else {
            run.held += wallDt
            if run.held < hooks.endHold() { return false }
            run.laps += 1
            begin(0)
            return true
        }
        run.t += wallDt * reelRate(run.t - cut.moment.peak, Shoot.of(cut.moment.kind))
        if run.t >= cut.to {
            begin(run.index + 1)
            return run.cut != nil
        }
        frame()
        return true
    }
    /// Hand the world back as the end of the run left it.
    func stop() {
        guard let was = run else { return }
        run = nil
        tape.restore()
        wreckage.seek()
        for s in scrub { s.seek(nil) }
        for h in was.hidden { h.o.tapeVisible = h.was }
        hooks.onFrame(-.infinity, CV3(0, 1, 0))
        controller.cutTo(was.live.x, was.live.z, was.live.zoom, 0, hooks.aspect(), pitch: nil)
    }
    func active() -> Bool { run != nil }
    /// A cut is on, rather than the closing still.
    func showing() -> Bool { run?.cut != nil }
    /// Back to the first cut, for the full-screen showing.
    func rewind() { if run != nil { begin(0) } }
    /// Draw the cut again where it stands: the frame has changed shape under it.
    func redraw() { if run?.cut != nil { frame() } }
    func progress() -> (cut: Int, of: Int, t: Double, laps: Int, view: ReelView?)? {
        run.map { ($0.index, $0.cuts.count, $0.t, $0.laps, $0.cut?.view) }
    }
}
