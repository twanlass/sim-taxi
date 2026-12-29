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
private let WORTH = 0.45
private let TEN = 10.0
private let MEGA = 0.7
private let BOOST = 1.0
private let BOOST_TIER = 0.12
private let BOOST_CHARGE = 0.12
private let SLIDE_TOP = 0.8
private let KICK_LATE = 0.5

private func swung(_ a: Double) -> Double { atan2(sin(a), cos(a)) }
private func whole(_ v: Double) -> Int { Int(jsRound(v)) }

/// A move worth showing. A class, as the web's object is: the shelf fills in `clip`, and a chase won
/// later rewrites the shave it held.
final class Moment {
    enum Kind: String {
        case air, drift, boost, near, drop, smash, cops, wreck
        /// Sim seconds kept either side of the move (`LEAD`, `TAIL`).
        var lead: Double {
            switch self { case .air, .drift: return 0.35; case .boost, .drop: return 0.3; case .near: return 0.75; case .smash: return 0.8; case .cops: return 1.1; case .wreck: return 0.7 }
        }
        var tail: Double {
            switch self { case .air, .wreck: return 0.45; case .boost: return 0.8; case .drift: return 0.35; case .near: return 0.6; case .drop: return 1.1; case .smash: return 0.75; case .cops: return 0.9 }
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
    /// The wreck that threw the driver, at `t0`: always in the reel, and always what it ends on.
    let final: Bool, t0: Double
    /// A spot to keep in the picture beside the taxi.
    let also: XZ?
    var clip: TapeClip? = nil
    init(kind: Kind, score: Double, from: Double, to: Double, peak: Double, label: String, value: String,
         covers: Double? = nil, held: Bool = false, final: Bool = false, t0: Double = 0, also: XZ? = nil) {
        self.final = final; self.t0 = t0; self.also = also
        self.kind = kind; self.score = score; self.from = from; self.to = to; self.peak = peak
        self.label = label; self.value = value; self.covers = covers; self.held = held
    }
}

final class Spotter {
    /// What losing the cops turned out to be worth.
    struct Claim { var score: Double, label: String, value: String }
    private final class Drift {
        let start: Double
        var last: Double, peak: Double
        var sum = 0.0, top = 0.0
        var score: Double? = nil
        var dropped = false
        var kick: (t: Double, tier: Int, charge: Int)? = nil
        var called: Double? = nil           // the peak of the moment it has been called as
        init(_ t: Double) { start = t; last = t; peak = t }
    }
    private final class Air {
        let start: Double, bridge: Bool, big: Bool, slide: Drift?
        var top = 0.0, peak: Double
        var crushed = 0, crushedAt = 0.0
        init(_ t: Double, bridge: Bool, big: Bool, slide: Drift?) { start = t; peak = t; self.bridge = bridge; self.big = big; self.slide = slide }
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
    private var paid = 0                    // `taxi.drifts` as last seen
    private var hunt: Hunt? = nil           // the police chase going on, and its closest shave so far

    init(onMoment: @escaping (Moment) -> Void, onClaim: @escaping (Claim) -> Void = { _ in }) {
        self.onMoment = onMoment; self.onClaim = onClaim
    }

    private func emit(_ kind: Moment.Kind, _ start: Double, _ end: Double, _ peak: Double, _ score: Double,
                      _ label: String, _ value: String, covers: Double? = nil, held: Bool = false, also: XZ? = nil) {
        if score < WORTH { return }
        var from = start - kind.lead
        var to = end + kind.tail
        // Too long to keep whole: the stretch round its peak.
        if to - from > CLIP_MAX {
            from = min(max(from, peak - CLIP_MAX * 0.55), to - CLIP_MAX)
            to = from + CLIP_MAX
        }
        onMoment(Moment(kind: kind, score: score, from: from, to: to, peak: peak, label: label, value: value, covers: covers, held: held, also: also))
    }

    private func endAir(_ t: Double) {
        guard let air else { return }
        let d = air.slide
        // Always over the drift it came from, which may have been called already: `covers` takes it back.
        let height = air.top / TEN + (air.bridge && air.big ? MEGA : 0)
        let score = d.map { max(height + 0.3, ($0.score ?? 0) + 0.02) } ?? height
        let covers = d.map { $0.called ?? $0.peak }
        let start = d?.start ?? air.start
        let feet = "\(whole(air.top * FEET)) ft"
        if air.crushed > 0 {
            emit(.air, start, t + 0.4, air.crushedAt, score + 0.4 + 0.1 * Double(min(3, air.crushed)), "Crushin' It", air.crushed > 1 ? "\(air.crushed) cars" : "from \(feet)", covers: covers)
        } else if d != nil {
            emit(.air, start, t, air.peak, score, "Drift to \(air.bridge ? "Mega" : "Big") Air", feet, covers: covers)
        } else {
            emit(.air, air.start, t, air.peak, score, air.bridge ? "Mega Air" : "Big Air", feet)
        }
        self.air = nil
    }

    private func endDrift() {
        guard let d = drift else { return }
        drift = nil
        slid = d
        if d.dropped || (d.kick == nil && d.last - d.start < DRIFT_TIME) { return }
        let score = d.kick == nil ? min(SLIDE_TOP, d.sum * 0.95) : kickScore(d)
        d.score = score
        if let p = paidOut, d.start >= p.t, d.start - p.t < DROP_SLIDE {
            emit(.drop, p.t, d.last, d.peak, max(0.95, score + 0.02), "Drift drop-off", "$\(whole(p.pay))")
            paidOut = nil
            return
        }
        call(d)
    }
    private func kickScore(_ d: Drift) -> Double {
        BOOST + BOOST_TIER * Double(d.kick!.tier - 1) + BOOST_CHARGE * Double(d.kick!.charge) + min(0.15, d.sum * 0.1)
    }
    /// A slide, on its own or with the kick it paid: the kick is what the clip slows down for.
    private func call(_ d: Drift) {
        let deg = "\(whole(d.top * 180 / .pi))°"
        let before = d.called
        d.called = d.kick?.t ?? d.peak
        if let kick = d.kick { emit(.boost, d.start, kick.t, kick.t, d.score!, "Drift boost", deg, covers: before) }
        else { emit(.drift, d.start, d.last, d.peak, d.score!, "Drift", deg) }
    }
    /// The exit kick went off (`taxi.drifts` counts them): it belongs to the slide it came out of.
    private func kicked(_ t: Double, _ taxi: Car) {
        guard let d = drift ?? slid, d.kick == nil, t - d.last <= KICK_LATE else { return }
        d.kick = (t, max(1, taxi.driftTier), taxi.kickCharge)
        // Called already, as a plain slide: called again for what it turned out to be.
        if d === drift || d.dropped || air != nil { return }
        d.score = kickScore(d)
        call(d)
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
        let score = 0.85 * (0.45 + 0.55 * (1 - pass.gap / NEAR)) * min(1.25, pass.closing / 28) * (threaded ? 1.25 : 1)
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
        guard let was = before else { paid = taxi.drifts; return }
        let vx = (taxi.x - was.x) / dt
        let vz = (taxi.z - was.z) / dt
        let speed = hypot(vx, vz)
        if speed > 80 { air = nil; drift = nil; near.removeAll(); trail = []; return }   // moved, not driven
        trail.append(Step(t: t, x: taxi.x, z: taxi.z, vx: vx, vz: vz, yaw: taxi.yaw, stick: stick))
        while trail[0].t < t - 2 { trail.removeFirst() }
        if let s = scrape, t - s.t > SCRAPE_CLEAN {
            scrape = nil
            emit(.near, s.t, s.t, s.t, 0.45 + min(0.4, s.v / 75), "Scrape", "\(whole(s.v * MPH_PER_UNIT)) mph")
        }

        let height = airborneHeight(taxi)
        if taxi.hopFrom != nil {
            if air == nil {
                let d = drift ?? slid
                let carried = taxi.hopBig && d != nil && t - d!.last < DRIFT_AIR && d!.last - d!.start > DRIFT_TIME * 0.6
                air = Air(t, bridge: taxi.hopKind == "bridge", big: taxi.hopBig, slide: carried ? d : nil)
                // The slide is the flight's now, and not a drift of its own as well.
                if carried { drift = nil; slid = nil }
            }
            if height > air!.top { air!.top = height; air!.peak = t }
        } else if air != nil { endAir(t) }

        // +yaw is anticlockwise from above with +z towards the camera, hence the sign.
        let slide = speed > DRIFT_V && height < 0.05 ? abs(swung(atan2(-vz, vx) - taxi.yaw)) : 0
        let angle = min(slide, Double.pi - slide)
        if angle > SLIDE_MIN {
            if drift == nil { drift = Drift(t) }
            drift!.last = t
            drift!.sum += angle * dt * min(1.2, speed / 18)
            if angle > drift!.top { drift!.top = angle; drift!.peak = t }
        } else if let d = drift, t - d.last > SLIDE_GAP { endDrift() }
        if taxi.drifts > paid { kicked(t, taxi) }
        paid = taxi.drifts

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
            emit(.drop, sliding ? d!.start : t - 0.9, t, t, sliding ? 1.3 : 0.85, "Buzzer beater", String(format: "%.1fs left", clock!))
        } else if sliding {
            // Always over the drift it is the end of, whether that has been called yet or not.
            emit(.drop, d!.start, t, t, max(0.95, (d!.score ?? 0) + 0.02), "Drift drop-off", "$\(whole(pay))")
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
    /// Something driven through on purpose: a roadworks barricade, a robo-taxi with a rider in it. `also`
    /// is a spot to keep in the picture beside the taxi: the cop spinning out behind it.
    func smashed(_ t: Double, _ label: String, _ v: Double, _ score: Double, also: XZ? = nil) {
        if last != nil { emit(.smash, t, t, t, score, label, "\(whole(v * MPH_PER_UNIT)) mph", also: also) }
    }
    func reset() {
        last = nil; air = nil; drift = nil; near.removeAll(); bumpedAt = -.infinity
        trail = []; lastPass = nil; scrape = nil; slid = nil; paidOut = nil; hunt = nil; paid = 0
    }
}

/// The wreck that threw the driver, as a moment. Any other wreck is not here, the crash replay having just
/// shown it three times. `airTime` is the throw's.
func wreckMoment(_ t0: Double, airTime: Double, closing: Double) -> Moment {
    let lead = Moment.Kind.wreck.lead
    return Moment(kind: .wreck, score: 2, from: t0 - lead, to: min(t0 + airTime + Moment.Kind.wreck.tail, t0 - lead + CLIP_MAX), peak: t0 + 0.14,
                  label: "Ejected", value: "\(whole(closing * MPH_PER_UNIT)) mph", final: true, t0: t0)
}

// --- The shelf ----------------------------------------------------------------------------------

/// How many clips a run keeps, the wreck's aside.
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
    private var ending: Moment? = nil           // the wreck's own clip: its tail is taped after the run is over
    private var endingJob: TapeLift? = nil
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
        if moment.final { ending = moment; endingJob = nil; return }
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
    private func updateEnding(_ t: Double, _ count: Int) {
        guard let m = ending, m.clip == nil, t >= m.to, lifting == nil, waiting.isEmpty else { return }
        let job = endingJob ?? tape.lift(m.from, m.to)
        endingJob = job
        if !job.step(count) { return }
        m.clip = job.clip
        if m.clip == nil { ending = nil }
    }
    /// Whether the wreck's clip is still to come.
    func pending() -> Bool { ending != nil && ending!.clip == nil }
    /// Stop waiting for it: whatever of it is on the tape by `t` is the clip.
    func finish(_ t: Double) {
        guard let m = ending, m.clip == nil else { return }
        if endingJob == nil { m.to = min(m.to, t) }
        updateEnding(.infinity, .max)
    }
    func update(_ t: Double, all: Bool = false) {
        if !all { lived = t; updateEnding(t, 8) }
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
    func clips() -> [Moment] { kept + (pending() ? [] : ending.map { [$0] } ?? []) }
    func bytes() -> Int { clips().reduce(0) { $0 + ($1.clip?.bytes ?? 0) } }
    func reset() { kept = []; waiting = []; lifting = nil; shave = nil; ending = nil; endingJob = nil; lived = .infinity }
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
        case .boost: return Shoot(zoom: (7.5, 6), slow: 0.35, ramp: 0.2, pitches: [18, 26, 33], orbit: 22)
        case .near: return Shoot(zoom: (7, 5), slow: 0.22, ramp: 0.13, pitches: [22, 33], orbit: 9)
        case .drop: return Shoot(zoom: (7.5, 5.4), slow: 0.45, ramp: 0.3, pitches: [24, 33], orbit: 16)
        case .smash: return Shoot(zoom: (8.5, 6), slow: 0.25, ramp: 0.18, pitches: [20, 33], orbit: 12)
        case .cops: return Shoot(zoom: (10, 7.5), slow: 0.35, ramp: 0.25, pitches: [24, 33], orbit: 16)
        // Follows the driver out through the windscreen and down the road (`thrown`).
        case .wreck: return Shoot(zoom: (8, 5), slow: 0.28, ramp: 0.24, pitches: [18, 26, 33], orbit: 14)
        }
    }
}
private let YAW_STEP = 15
private let MIN_OFF_GRID = 20.0
private let CRUISE = 1.1
private let MIN_CUTS = 3
// A lap is 5 to 10 seconds however long the run was, slow motion and all, in wall seconds.
private let CUT_MAX = 1.5
private let LAST_MAX = 2.2
private let WRECK_MAX = 2.8
let REEL_MAX = 7.5
private let BAR = 0.6
/// Then the still of the ending, for this long.
let END_HOLD = 1.0
/// Further than this from the taxi, what a move is also of is not in its picture.
private let ALSO_REACH = 20.0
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
    let from: Double, to: Double, tight: Bool, seconds: Double
    var view: ReelView? = nil
    var turn = 1.0
    init(_ moment: Moment, from: Double, to: Double, tight: Bool, seconds: Double) {
        self.moment = moment; self.from = from; self.to = to; self.tight = tight; self.seconds = seconds
    }
}

/// Wall seconds the stretch from `from` to `to` takes to play.
func cutSeconds(_ m: Moment, _ from: Double, _ to: Double) -> Double {
    let shoot = Shoot.of(m.kind)
    let step = 0.01
    var wall = 0.0
    var t = from
    while t < to { wall += min(step, to - t) / reelRate(t + step / 2 - m.peak, shoot); t += step }
    return wall
}
/// A cut of `m` no longer than `seconds` on the wall, drawn in round its peak from both ends.
private func trim(_ m: Moment, _ from: Double, _ to: Double, _ seconds: Double, tight: Bool = false) -> Cut {
    let at = { (f: Double) in (m.peak - (m.peak - from) * f, m.peak + (to - m.peak) * f) }
    var lo = 0.0, hi = 1.0
    if cutSeconds(m, from, to) > seconds {
        for _ in 0..<12 {
            let f = (lo + hi) / 2
            let (a, b) = at(f)
            if cutSeconds(m, a, b) > seconds { hi = f } else { lo = f }
        }
    } else { lo = 1 }
    let (a, b) = at(lo)
    return Cut(m, from: a, to: b, tight: tight, seconds: cutSeconds(m, a, b))
}

/// The cuts, in order: worst first, so it builds, and the best one last, or the wreck if it threw the driver.
func planCuts(_ moments: [Moment]) -> [Cut] {
    let wreck = moments.first { $0.final }
    let picked = pickBest(moments.filter { !$0.final })
    guard let closing = wreck ?? picked.first else { return [] }
    let last = trim(closing, closing.from, closing.to, wreck != nil ? WRECK_MAX : LAST_MAX)
    var left = REEL_MAX - last.seconds
    let best = picked.first?.score ?? 0
    // A second of a kind has to clear it at what a second is worth, so five big jumps make two cuts and not five.
    var seen: [Moment.Kind: Int] = [:]
    var others: [Cut] = []
    for m in picked {
        let n = seen[m.kind] ?? 0
        seen[m.kind] = n + 1
        if m.score * (n < REPEAT.count ? REPEAT[n] : 0) < best * BAR || m === closing { continue }
        let cut = trim(m, m.from, m.to, CUT_MAX)
        if cut.seconds <= left { left -= cut.seconds; others.append(cut) }
    }
    var cuts = others.enumerated().sorted { $0.element.moment.score == $1.element.moment.score ? $0.offset < $1.offset : $0.element.moment.score < $1.element.moment.score }.map(\.element) + [last]
    // Too few to be a montage: the best ones again, closer in and from another side, opening just short of the peak.
    let again = cuts.reversed().map(\.moment)
    var k = 0
    while cuts.count < MIN_CUTS {
        let m = again[k % again.count]
        cuts.append(trim(m, max(m.from, m.peak - 0.4), min(m.to, m.peak + 0.5), CUT_MAX, tight: true))
        k += 1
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
        /// Where the thrown driver was last posed (Game/Ejection.swift), or nil.
        var thrown: () -> CV3? = { nil }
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

    /// What a cut is of at `t`, and how far that reaches past the taxi: the driver too, once they are out of it.
    private func subject(_ m: Moment, _ t: Double) -> (at: CV3, spread: Double)? {
        guard let taxi = m.clip?.positionAt(taxiGroup, t) else { return nil }
        var other: CV3? = nil
        var share = 0.5
        if m.kind == .wreck && t > m.t0 {
            for s in scrub { s.seek(t - m.t0) }
            other = hooks.thrown()
            // Goes with the driver, and leaves the fire to run out of the back of the shot.
            let x = CM.clamp((t - m.t0) / 0.35, 0, 1)
            share = 0.75 * x * x * (3 - 2 * x)
        } else if let also = m.also, hypot(also.x - taxi.x, also.z - taxi.z) <= ALSO_REACH {
            other = CV3(also.x, taxi.y, also.z)
        }
        guard let other else { return (taxi, 0) }
        let gap = hypot(other.x - taxi.x, other.z - taxi.z)
        return (taxi + (other - taxi) * share, gap * max(share, 1 - share) * (m.also != nil ? 1 : 0.15))
    }

    /// Where a cut is shot from: the view that sees the most of the move, all the way through it.
    private func pickView(_ cut: Cut, avoid: Double?) -> ReelView {
        let m = cut.moment
        let shoot = Shoot.of(m.kind)
        var points: [(p: CV3, t: Double)] = []
        // The whole of the cut, and the stretch in slow motion again: that is where the time is spent.
        for t in [0, 0.25, 0.5, 0.75, 1].map({ cut.from + (cut.to - cut.from) * $0 })
            + [-0.15, 0, 0.15].map({ CM.clamp(m.peak + $0, cut.from, cut.to) }) {
            if let p = subject(m, t)?.at { points.append((p, t)) }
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
        // Its own clip is that end, scrubbed as the replay scrubs it.
        let m = cut.moment
        let since = m.kind == .wreck ? t - m.t0 : -1
        wreckage.seek(since)
        for h in run.hidden { h.o.tapeVisible = false }

        let k = (t - cut.from) / max(1e-6, cut.to - cut.from)
        let ease = k * k * (3 - 2 * k)
        // Framed a little up the road, so the taxi drives into the shot rather than sitting on a pin.
        guard let ahead = subject(m, min(cut.to, t + 0.12))?.at, let now = subject(m, t) else { return }
        let at = now.at + (ahead - now.at) * 0.5
        // Last, `subject` having moved them to look.
        for s in scrub { s.seek(since) }
        let yaw = view.yaw + cut.turn * CM.degToRad(shoot.orbit) * (ease - 0.5)
        // The camera only ever aims at the ground, so a car in the air is framed by aiming at the point
        // on the ground behind it along the view.
        let dir = viewAt(yaw, view.pitch)
        hooks.onFrame(t, dir)
        let y = at.y + 0.7
        let ratio = hooks.aspect()
        let zoom = max((shoot.zoom.0 + (shoot.zoom.1 - shoot.zoom.0) * ease) * (cut.tight ? 0.72 : 1), now.spread + 3) * max(1, MIN_ASPECT / ratio)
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
    /// Wall seconds of cuts in a lap.
    func seconds() -> Double { run?.cuts.reduce(0) { $0 + $1.seconds } ?? 0 }
    func progress() -> (cut: Int, of: Int, t: Double, laps: Int, view: ReelView?)? {
        run.map { ($0.index, $0.cuts.count, $0.t, $0.laps, $0.cut?.view) }
    }
}
