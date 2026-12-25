import Foundation

// game/cashstack.js: the loose pile of banknotes beside the cash total. Notes flutter onto it as fares
// come in, a payout's number comes apart into bills that fly up to it, spent ones fly off, and a tall
// pile sways with the taxi's cornering. This is the pile's whole motion and projection, ending in flat
// `Strip`s (a bent note is a few of them); UI/CashStackView.swift paints those. The seen-side-on view
// (`?cashstack=side`) is not ported.
//
// Two clocks, as on the web: `step` runs whatever is in the air on the wall's, so money spent while the
// world is held still leaves there and then; `update` runs the sway on the sim's.

/// The two springs. +1 is right.
struct CashSway {
    static let FULL_LAT = 45.0
    static let TILT_W = 10.0, TILT_Z = 0.32
    static let BEND_W = 6.5, BEND_Z = 0.16
    static let KICK_DECEL = 60.0
    private var lastYaw: Double? = nil
    private var lastV = 0.0, tiltV = 0.0, bendV = 0.0, kickSide = 1.0
    /// Crashes felt so far; the pile hops its top notes when this moves.
    private(set) var hits = 0
    private(set) var v = 0.0, tilt = 0.0, bend = 0.0, t = 0.0

    /// Shoves the pile, one way and then the other.
    mutating func kick(_ size: Double) {
        kickSide = -kickSide
        bendV += kickSide * size
    }
    mutating func reset() {
        tilt = 0; bend = 0; tiltV = 0; bendV = 0
        lastYaw = nil
    }
    /// `strength` is how much of the full swing this pile takes, 0...1.
    mutating func step(_ dt: Double, yaw: Double, speed: Double, _ strength: Double) {
        guard dt > 0 else { return }
        t += dt
        let v = abs(speed)
        var lat = 0.0
        if let lastYaw {
            var turn = yaw - lastYaw
            while turn > .pi { turn -= 2 * .pi }
            while turn <= -.pi { turn += 2 * .pi }
            lat = v * turn / dt
            let decel = (lastV - v) / dt
            if decel > CashSway.KICK_DECEL {
                kick(min(3, decel / CashSway.KICK_DECEL) * 2.5 * strength)
                hits += 1
            }
        }
        lastYaw = yaw
        lastV = v
        self.v = v
        // Yaw rising is a left turn, which throws the pile right.
        let target = strength * max(-1, min(1, lat / CashSway.FULL_LAT))
        let steps = (dt * 120).rounded(.up)
        let h = dt / steps
        for _ in 0..<Int(steps) {
            tiltV += (CashSway.TILT_W * CashSway.TILT_W * (target - tilt) - 2 * CashSway.TILT_Z * CashSway.TILT_W * tiltV) * h
            tilt += tiltV * h
            bendV += (CashSway.BEND_W * CashSway.BEND_W * (target - bend) - 2 * CashSway.BEND_Z * CashSway.BEND_W * bendV) * h
            bend += bendV * h
        }
    }
}

final class CashStack {
    /// One flat strip of a note: the unit square's place on the canvas (origin, its two edges), which
    /// slice of which side is printed on it, and how much shade lies over it.
    struct Strip: Equatable {
        var x: Double, y: Double
        var ex: Double, ey: Double, fx: Double, fy: Double
        var back: Bool
        var slice: Int, slices: Int
        var shade: Double
        var alpha = 1.0
    }

    static let MAX_NOTES = 36
    static let CANVAS_W = 120.0, CANVAS_H = 112.0, BASE_X = 50.0, MID_Y = 60.0
    static let BILL_L = 50.0, BILL_D = 23.0
    // The view: how far the eye is above the pile, the gap between notes, and how far each may be turned,
    // slid out of square and curled at its ends.
    private static let PITCH = 0.74, GAP = 1.65, TURN = 0.2, SLIDE = 2.6, CURL = 0.6
    static let COS_P = cos(PITCH), SIN_P = sin(PITCH)
    private static let MAX_TILT = 0.12, MAX_BEND = 9.0
    private static let CENTRE_RATE = 9.0
    private static let FALL_T = 0.72, FALL_GAP = 0.075, POUR_T = 1.1
    private static let FLY_T = 0.95, FLY_GAP = 0.055, FLY_SPAN = 0.6, FLY_SIZE = 0.4
    private static let LEAVE_T = 0.5, LEAVE_GAP = 0.03
    private static let HOP_NOTES = 6, HOP_PX = 13.0, HOP_T = 0.42

    /// How many notes `money` buys: ~√money, at least one for any money at all.
    static func notesFor(_ money: Double) -> Int {
        money > 0 ? min(MAX_NOTES, max(1, Int(round0(0.92 * money.squareRoot())))) : 0
    }
    /// Bills in a payout's flight.
    static func billsFor(_ amount: Double) -> Int { min(16, max(4, Int(round0(3 + amount / 6)))) }
    private static func round0(_ x: Double) -> Double { (x + 0.5).rounded(.down) }
    /// A fixed -1...1 per note and slot, so the pile's mess does not shimmer.
    private static func scatter(_ i: Int, _ k: Int) -> Double {
        let s = sin(Double(i) * 12.9898 + Double(k) * 78.233) * 43758.5453
        return (s - s.rounded(.down)) * 2 - 1
    }
    /// 0 for a pile too short to sway, 1 for one that swings all the way.
    static func bigness(_ n: Int) -> Double {
        let t = min(1, max(0, (Double(n) - 10) / 16))
        return t * t * (3 - 2 * t)
    }

    // `fall`, `leave` and `hop` count down in seconds; more than the move's own length is waiting.
    private struct Note {
        var shown = false, due = false
        var fall = 0.0, leave = 0.0, hop = 0.0
        let turn: Double, x: Double, z: Double, curl: Double, side: Double, phase: Double
        init(_ i: Int) {
            turn = scatter(i, 1) * TURN
            x = scatter(i, 2) * SLIDE
            z = scatter(i, 3) * 1.6
            curl = CURL * (0.35 + 0.65 * abs(scatter(i, 4)))
            side = scatter(i, 5) < 0 ? -1 : 1
            phase = scatter(i, 6) * .pi
        }
    }
    private struct Flight {
        var t: Double
        let x: Double, y: Double
        let note: Int
        let s: (Double, Double, Double, Double)
        var land: (() -> Void)?
        var done = false
    }
    private struct Pose {
        var x: Double, y: Double, z: Double, turn: Double, roll: Double, tip: Double, curl: Double, strips: Int, size: Double
    }

    private(set) var count = 0
    private(set) var sway = CashSway()
    /// Something is in the air or the pile is still finding its middle: `step` and paint each frame.
    private(set) var airborne = false
    /// Anything at all to repaint.
    var moving: Bool { airborne || !reducedMotion && (CashStack.bigness(count) > 0 || sway.v > 1 && count > 0) }
    var reducedMotion = false
    private var notes = (0..<MAX_NOTES).map { Note($0) }
    private var flights: [Flight] = []
    private var hits = 0
    // The pile's base below MID_Y: half its height, eased.
    private var drop = 0.0
    private var drawnAt = 0.0

    var flying: Bool { !flights.isEmpty }

    /// The counter's number now, and the one it is rolling to; notes join or leave the top to match.
    func setMoney(_ money: Double, target: Double) {
        let want = CashStack.notesFor(money), was = count
        if want == was { return }
        // The pile already counts the bills on their way up, so a roll still climbing to them must not
        // take them off again.
        if want < was && money < target { return }
        count = want
        if want > was {
            // The roll asks for a few at a time, so queue behind whatever is still to let go.
            var wait = 0.0
            for n in notes where n.shown { wait = max(wait, n.fall - CashStack.FALL_T + CashStack.FALL_GAP) }
            for i in was..<want {
                notes[i].shown = true
                notes[i].leave = 0
                notes[i].fall = reducedMotion ? 0 : CashStack.FALL_T + min(CashStack.POUR_T, wait + Double(i - was) * CashStack.FALL_GAP)
            }
        } else {
            for i in want..<was {
                // One that had not reached the pile yet simply never comes.
                notes[i].leave = reducedMotion || notes[i].due || notes[i].fall > 0 ? 0 : CashStack.LEAVE_T + Double(was - 1 - i) * CashStack.LEAVE_GAP
                notes[i].fall = 0
                notes[i].shown = false
                notes[i].due = false
            }
        }
        airborne = true
    }

    /// Back to an empty counter at once: a new run.
    func reset() {
        count = 0
        drop = 0
        sway.reset()
        for i in notes.indices {
            notes[i].shown = false; notes[i].due = false
            notes[i].fall = 0; notes[i].leave = 0; notes[i].hop = 0
        }
        flights.removeAll()
        airborne = false
    }

    /// The sway, on the sim's clock, so slow motion slows the wobble too.
    func update(_ dt: Double, yaw: Double, speed: Double) {
        sway.step(dt, yaw: yaw, speed: speed, reducedMotion ? 0 : CashStack.bigness(count))
        guard sway.hits != hits else { return }
        hits = sway.hits
        if reducedMotion { return }
        for k in 0..<min(CashStack.HOP_NOTES, count) where notes[count - 1 - k].fall == 0 && !notes[count - 1 - k].due {
            notes[count - 1 - k].hop = CashStack.HOP_T * (1 - 0.09 * Double(k))
        }
        airborne = true
    }

    /// A payout's number, `width` wide from `left` with its middle at `y`, coming apart into bills that
    /// fly to the pile. `total` is what the counter will read once it is in; `onLand` is called as the
    /// first is down with the ms until the last. Returns the ms over which the bills leave, left to
    /// right, or 0 when there is no flight and the caller should do something else.
    func burst(left: Double, y: Double, width: Double, amount: Double, total: Double, onLand: @escaping (Double) -> Void) -> Double {
        if reducedMotion { return 0 }
        let was = count
        let grow = max(0, CashStack.notesFor(total) - was)
        let n = max(grow, CashStack.billsFor(amount))
        let gap = min(CashStack.FLY_GAP, CashStack.FLY_SPAN / Double(n))
        for i in was..<(was + grow) {
            notes[i].shown = true; notes[i].due = true
            notes[i].leave = 0; notes[i].fall = 0; notes[i].hop = 0
        }
        count = was + grow
        for k in 0..<n {
            let owed = (k + 1) * grow / n > k * grow / n
            let s = { CashStack.scatter(k + was, $0 + 10) }
            flights.append(Flight(t: -Double(k) * gap, x: left + width * ((Double(k) + 0.5) / Double(n)), y: y,
                                  note: owed ? was + (k + 1) * grow / n - 1 : -1, s: (s(1), s(2), s(3), s(4)),
                                  land: k == 0 ? { onLand(Double(n - 1) * gap * 1000) } : nil))
        }
        airborne = true
        return Double(n) * gap * 1000
    }

    /// One frame of whatever is in the air, `dt` in wall seconds. `base` is the pile's base point on
    /// screen with the pile empty (its canvas's BASE_X, MID_Y), and `scale` the canvas's own. Returns the
    /// flying bills' strips, about the pile's base (`base` lowered by `drop`).
    func step(_ dt: Double, base: (x: Double, y: Double), scale: Double = 1) -> (strips: [Strip], drop: Double) {
        guard airborne else { return ([], drop) }
        let dt = min(0.1, max(0, dt))
        let from = drop
        let sky = stepFlights(dt, base, scale)
        var busy = !flights.isEmpty || drop != dropGoal()
        for i in notes.indices {
            let landing = notes[i].fall > 0 && notes[i].fall <= dt
            notes[i].fall = max(0, notes[i].fall - dt)
            notes[i].leave = max(0, notes[i].leave - dt)
            notes[i].hop = max(0, notes[i].hop - dt)
            // Each landing nudges a tall pile.
            if landing { sway.kick(0.35 * CashStack.bigness(count)) }
            busy = busy || notes[i].fall > 0 || notes[i].leave > 0 || notes[i].hop > 0
        }
        airborne = busy
        return (sky, from)
    }

    // The sway as the pile wears it this frame.
    private func posture() -> (lean: Double, push: Double, wind: Double) {
        let big = reducedMotion ? 0 : CashStack.bigness(count)
        // A tall pile breathes a little even standing still.
        let idle = big * 0.06 * sin(sway.t * 2.1)
        return ((sway.tilt + idle) * CashStack.MAX_TILT, (sway.bend + idle) * CashStack.MAX_BEND, reducedMotion ? 0 : min(1, sway.v / 20))
    }

    // Where note `i` lies on the pile, before anything it is doing in the air.
    private func rest(_ i: Int, _ how: (lean: Double, push: Double, wind: Double)) -> Pose {
        let n = notes[i]
        let up = min(1, Double(i) / Double(max(1, count - 1)))
        var pose = Pose(x: n.x + how.push * up * up, y: Double(i) * CashStack.GAP, z: n.z, turn: n.turn + how.push * up * 0.012 * n.side,
                        // Rolled with the curve it is part of, so a bent pile is not a staircase.
                        roll: -how.push * up * 0.02, tip: 0, curl: n.curl, strips: n.curl > 1 ? 4 : 1, size: 1)
        let depth = count - 1 - i
        if how.wind > 0.05 && depth < 3 {
            // The top few lift at the ends in the wind of driving.
            pose.curl += how.wind * Double(3 - depth) * (0.9 + 0.7 * sin(sway.t * Double(13 + depth * 3) + n.phase))
            pose.strips = 5
        }
        return pose
    }

    // Half the height of what is actually on the pile; bills still in the air do not count yet.
    private func dropGoal() -> Double {
        var top = count - 1
        while top > 0 && (notes[top].due || notes[top].fall > 0) { top -= 1 }
        return Double(max(0, top)) * CashStack.GAP * CashStack.COS_P / 2
    }

    /// The pile as it stands at `now` (wall seconds): its base, the lean of everything on it about that
    /// base, whether anything has landed (it casts a shadow), and the notes, bottom first.
    func pile(at now: Double) -> (drop: Double, lean: Double, landed: Bool, strips: [Strip]) {
        let goal = dropGoal()
        let near = reducedMotion ? 1 : 1 - exp(-CashStack.CENTRE_RATE * min(0.1, now - drawnAt))
        drop = abs(goal - drop) < 0.05 ? goal : drop + (goal - drop) * near
        drawnAt = now
        let how = posture()
        var out: [Strip] = []
        let landed = notes.contains { $0.shown && !$0.due && $0.fall == 0 }
        let lift = CashStack.MID_Y + drop
        for i in 0..<CashStack.MAX_NOTES {
            let n = notes[i]
            // Off the pile; or still on its way up from the payout; or waiting its turn to fall.
            if !n.shown && n.leave == 0 || n.due || n.fall > CashStack.FALL_T { continue }
            var pose = rest(i, how)
            let depth = count - 1 - i
            if n.fall > 0 {
                // Down like paper: rocking side to side, tipping with each swing, straightening out to land.
                let f = n.fall / CashStack.FALL_T
                let swing = sin((1 - f) * 9.5 + n.phase) * min(1, f * 1.8)
                pose.y += (lift + 24 - Double(i) * CashStack.GAP * CashStack.COS_P) / CashStack.COS_P * pow(f, 1.35)
                pose.x += n.side * swing * 13
                pose.roll += n.side * cos((1 - f) * 9.5 + n.phase) * 0.75 * min(1, f * 2.2)
                pose.tip = 0.7 * swing * f
                pose.turn += n.side * f * 1.3
                pose.curl += 5 * f + 2 * sin((1 - f) * 14) * f
                pose.strips = 6
            } else if n.leave > 0 {
                let f = 1 - min(1, n.leave / CashStack.LEAVE_T)
                pose.y += (lift + 20) / CashStack.COS_P * f * f
                pose.x += 16 * f + 8 * sin(f * 8 + n.phase) * f
                pose.roll += n.side * f * 2.4
                pose.turn += f * 1.6
                pose.curl += 6 * f
                pose.strips = 6
            } else if n.hop > 0 {
                let f = min(1, n.hop / CashStack.HOP_T)
                let h = 4 * f * (1 - f)
                pose.y += CashStack.HOP_PX * h * (1 - Double(depth) * 0.12)
                pose.roll += n.side * 0.5 * h
                pose.curl += 3 * h
                pose.strips = 5
            }
            // Everything under the top note sits in its shade a little, which keeps the layers apart.
            let top = n.fall > 0 || n.leave > 0 || depth == 0
            bill(&out, pose, top ? 0 : 0.1 + 0.05 * Double(i % 2))
        }
        return (drop, how.lean, landed, out)
    }

    // One note: `turn` spins it flat on the pile, `roll` tips its long side, `tip` its short one, and
    // `curl` lifts its two ends.
    private func bill(_ out: inout [Strip], _ p: Pose, _ shade: Double, lean: Double = 0, alpha: Double = 1) {
        let L = CashStack.BILL_L * p.size, D = CashStack.BILL_D * p.size
        let (ct, st, cr, sr, cp, sp) = (cos(p.turn), sin(p.turn), cos(p.roll), sin(p.roll), cos(p.tip), sin(p.tip))
        let (cl, sl) = (cos(lean), sin(lean))
        // The note's three axes in the pile's frame: along it, out of it, and across it.
        func project(_ u: Double, _ h: Double, _ w: Double) -> (Double, Double) {
            let x1 = u * cr - h * sr
            let y1 = u * sr + h * cr
            let y2 = y1 * cp - w * sp
            let z2 = y1 * sp + w * cp
            let X = p.x + x1 * ct + z2 * st
            let Y = -(p.y + y2) * CashStack.COS_P + (p.z - x1 * st + z2 * ct) * CashStack.SIN_P
            return lean == 0 ? (X, Y) : (X * cl - Y * sl, X * sl + Y * cl)
        }
        func lift(_ t: Double) -> Double { p.curl * (2 * t - 1) * (2 * t - 1) }
        for k in 0..<p.strips {
            let t0 = Double(k) / Double(p.strips), t1 = Double(k + 1) / Double(p.strips)
            let (ax, ay) = project((t0 - 0.5) * L, lift(t0), -D / 2)
            let (bx, by) = project((t1 - 0.5) * L, lift(t1), -D / 2)
            let (cx, cy) = project((t0 - 0.5) * L, lift(t0), D / 2)
            let (ex, ey, fx, fy) = (bx - ax, by - ay, cx - ax, cy - ay)
            let area = ex * fy - ey * fx
            if abs(area) < 0.05 { continue }
            // Light from above: a strip standing up is darker than one lying flat.
            let flat = min(1, abs(area) * Double(p.strips) / (L * D * max(CashStack.SIN_P, 0.35)))
            out.append(Strip(x: ax, y: ay, ex: ex, ey: ey, fx: fx, fy: fy, back: area <= 0, slice: k, slices: p.strips,
                             shade: shade + 0.3 * (1 - flat), alpha: alpha))
        }
    }

    private func stepFlights(_ dt: Double, _ base: (x: Double, y: Double), _ k: Double) -> [Strip] {
        if flights.isEmpty { return [] }
        var out: [Strip] = []
        let bx = base.x, by = base.y + drop * k
        let how = posture()
        for i in flights.indices {
            flights[i].t += dt
            let f = flights[i]
            if f.t < 0 { continue }
            let t = min(1, f.t / CashStack.FLY_T)
            // The note it is owed may have been spent while it was in the air: then it is one of the rest.
            let owed = f.note >= 0 && f.note < count && notes[f.note].due
            var top = count - 1
            while top > 0 && notes[top].due { top -= 1 }
            var pose = rest(owed ? f.note : max(0, top), how)
            if t >= 1 {
                flights[i].done = true
                if owed { notes[f.note].due = false }
                sway.kick(0.35 * CashStack.bigness(count))
                f.land?()
                continue
            }
            let (s1, s2, s3, s4) = f.s
            // From the number, tossed up and out; then over the pile, and down onto it.
            let x0 = (f.x - bx) / k, y0 = (by - f.y) / k / CashStack.COS_P
            let x1 = x0 + 22 * s1, y1 = y0 + 50 + 18 * s2
            let x2 = pose.x + 26 + 22 * s3, y2 = pose.y + 58 + 14 * s4
            let e = 0.35 * t + 0.65 * t * t * (3 - 2 * t)
            let q = 1 - e
            func mix(_ a: Double, _ b: Double, _ c: Double, _ d: Double) -> Double {
                let ab = q * q * q * a + 3 * q * q * e * b
                return ab + 3 * q * e * e * c + e * e * e * d
            }
            // Paper: rocking all the way up, and quiet by the time it is down.
            let loose = pow(sin(.pi * min(1, t * 0.86 + 0.14)), 0.8)
            let beat = t * (10 + 2.5 * s4) + s3 * 3
            pose.x = mix(x0, x1, x2, pose.x) + 9 * sin(beat) * loose
            pose.y = mix(y0, y1, y2, pose.y)
            pose.z *= e
            pose.roll += (s1 < 0 ? -1 : 1) * 0.75 * cos(beat) * loose
            pose.tip = 0.65 * sin(beat + 0.8) * loose
            pose.turn += (1.1 * s2 + 0.5 * sin(beat * 0.6)) * loose
            pose.curl += (3 + 3 * sin(beat * 1.4)) * loose
            pose.strips = 6
            pose.size = CashStack.FLY_SIZE + (1 - CashStack.FLY_SIZE) * pow(e, 1.4)
            bill(&out, pose, 0, lean: how.lean * e, alpha: min(1, 0.3 + t * 12))
        }
        flights.removeAll { $0.done }
        return out
    }
}
