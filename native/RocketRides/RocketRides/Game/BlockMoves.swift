import Foundation

// geometry/blockmoves.js: what a block person does, as numbers. Pure functions of time or phase, no
// scene and no skeleton, so they can be mixed into one another; BlockPerson.swift turns one into
// joint angles.
//
// Hands are in arm lengths from the shoulder (`x` outward, `y` up, `z` forward), feet in leg lengths
// from where they stand, angles in radians. `R` is the figure's +X hand, the one that hails; bags
// hang from `L`.
//
//   y, cr, sq       body lift, crouch (share of the leg), squash and stretch of the trunk
//   hx, hz, ht      hips: sideways, forward, turned
//   ln, sd, tw      chest: folded forward, tipped sideways, turned
//   hp, hy, hr      head: nodded, turned, tilted
//   Lx..Rz          hands
//   lx..rt          feet, and `t` a foot's own pitch (+ is toes down)
//   open, mad       eyes: 1 is open, 0..1 how cross the lids are

func blockClamp(_ x: Double, _ a: Double = 0, _ b: Double = 1) -> Double { min(b, max(a, x)) }
func blockLerp(_ a: Double, _ b: Double, _ k: Double) -> Double { a + (b - a) * k }
func blockEase(_ k: Double) -> Double { let c = blockClamp(k); return c * c * (3 - 2 * c) }
/// 0 to 1 past 1 and back: a pose that arrives with weight.
func blockOver(_ k: Double) -> Double { let c = blockClamp(k) - 1; return 1 + 2.9 * c * c * c + 1.9 * c * c }
private func span(_ t: Double, _ a: Double, _ b: Double) -> Double { blockClamp((t - a) / (b - a)) }
private let PI = Double.pi

struct BlockPose {
    var y = 0.0, cr = 0.03, sq = 0.0, hx = 0.0, hz = 0.0, ht = 0.0, ln = 0.0, sd = 0.0, tw = 0.0, hp = 0.0, hy = 0.0, hr = 0.0
    var Lx = 0.2, Ly = -0.93, Lz = 0.1, Rx = 0.2, Ry = -0.93, Rz = 0.1
    var lx = 0.0, ly = 0.0, lz = 0.0, lt = 0.0, rx = 0.0, ry = 0.0, rz = 0.0, rt = 0.0
    var open = 1.0, mad = 0.0

    /// `pose({ ... })`: the rest, with these over it.
    static func with(_ set: (inout BlockPose) -> Void) -> BlockPose { var p = BlockPose(); set(&p); return p }

    static func mix(_ a: BlockPose, _ b: BlockPose, _ k: Double) -> BlockPose {
        var p = BlockPose()
        p.y = blockLerp(a.y, b.y, k); p.cr = blockLerp(a.cr, b.cr, k); p.sq = blockLerp(a.sq, b.sq, k)
        p.hx = blockLerp(a.hx, b.hx, k); p.hz = blockLerp(a.hz, b.hz, k); p.ht = blockLerp(a.ht, b.ht, k)
        p.ln = blockLerp(a.ln, b.ln, k); p.sd = blockLerp(a.sd, b.sd, k); p.tw = blockLerp(a.tw, b.tw, k)
        p.hp = blockLerp(a.hp, b.hp, k); p.hy = blockLerp(a.hy, b.hy, k); p.hr = blockLerp(a.hr, b.hr, k)
        p.Lx = blockLerp(a.Lx, b.Lx, k); p.Ly = blockLerp(a.Ly, b.Ly, k); p.Lz = blockLerp(a.Lz, b.Lz, k)
        p.Rx = blockLerp(a.Rx, b.Rx, k); p.Ry = blockLerp(a.Ry, b.Ry, k); p.Rz = blockLerp(a.Rz, b.Rz, k)
        p.lx = blockLerp(a.lx, b.lx, k); p.ly = blockLerp(a.ly, b.ly, k); p.lz = blockLerp(a.lz, b.lz, k)
        p.lt = blockLerp(a.lt, b.lt, k); p.rx = blockLerp(a.rx, b.rx, k); p.ry = blockLerp(a.ry, b.ry, k)
        p.rz = blockLerp(a.rz, b.rz, k); p.rt = blockLerp(a.rt, b.rt, k); p.open = blockLerp(a.open, b.open, k)
        p.mad = blockLerp(a.mad, b.mad, k)
        return p
    }
}

enum BlockMoves {
    /// Flagging a cab: the arm waves from the elbow, the body leans out after it, and every few seconds a hop.
    static func hail(_ t: Double, _ move: PersonMove) -> BlockPose {
        let w = t * 8.4
        let u = t.truncatingRemainder(dividingBy: 3.6)
        let wave = BlockPose.with { p in
            p.hx = -0.07; p.ht = 0.12; p.sd = 0.13; p.ln = 0.12 + 0.03 * sin(w); p.tw = -0.25 + 0.08 * sin(w)
            p.Rx = 0.52 + 0.34 * sin(w); p.Ry = 0.82; p.Rz = 0.12; p.Lx = 0.42; p.Ly = -0.46; p.Lz = 0.02
            p.lx = 0.12; p.ly = 0.04; p.lz = 0.06; p.lt = 0.35 + 0.2 * sin(t * 4.2)
            p.hp = -0.12; p.hy = 0.35 * sin(t * 1.7); p.hr = -0.1 + 0.05 * sin(w); p.sq = 0.02 * sin(w)
        }
        if u < 2.35 { return wave }
        let low = BlockPose.with { p in
            p.cr = 0.3; p.ln = 0.42; p.Rx = 0.35; p.Ry = -0.6; p.Rz = -0.6; p.Lx = 0.35; p.Ly = -0.6; p.Lz = -0.6; p.hp = -0.35; p.sq = -0.1
        }
        let high = BlockPose.with { p in
            p.cr = 0; p.ln = -0.12; p.Rx = 0.5; p.Ry = 0.86; p.Rz = 0.05; p.Lx = 0.5; p.Ly = 0.86; p.Lz = 0.05
            p.lx = 0.15; p.ly = 0.2; p.lz = -0.35; p.lt = 0.9; p.rx = 0.1; p.ry = 0.06; p.rz = 0.1; p.rt = 0.8; p.hp = -0.25; p.sq = 0.1
        }
        if u < 2.6 { return .mix(wave, low, blockEase(span(u, 2.35, 2.58))) }
        if u < 3.06 {
            let up = span(u, 2.6, 3.06)
            var p = BlockPose.mix(low, high, blockOver(up * 2.4))
            p.y = 2.4 * move.hop * up * (1 - up)
            return p
        }
        let land = span(u, 3.06, 3.4)
        var p = BlockPose.mix(high, low, sin(PI * min(1, land * 1.15)) * 0.85)
        let k = 1 - land
        p.lz *= k; p.ly *= k; p.lt *= k; p.ry *= k; p.rt *= k
        return .mix(p, wave, blockEase(land * 1.1 - 0.1))
    }

    /// Out of patience: fists up and stamping. What a hail turns into as the clock runs down.
    static func rage(_ t: Double) -> BlockPose {
        let k = sin(t * 17)
        return .with { p in
            p.cr = 0.1 + 0.04 * k; p.ln = 0.2 + 0.07 * k; p.sq = 0.05 * k; p.hp = -0.3; p.hr = 0.09 * k; p.open = 1.2; p.mad = 1
            p.Rx = 0.55; p.Ry = 0.62 + 0.2 * k; p.Rz = 0.35; p.Lx = 0.55; p.Ly = 0.62 - 0.2 * k; p.Lz = 0.35
            p.lx = 0.14; p.rx = 0.14; p.ly = max(0, k) * 0.13; p.ry = max(0, -k) * 0.13
        }
    }

    /// One foot through a stride, `f` 0..1, planted for the first `planted` of it.
    private static func stride(_ f: Double, _ planted: Double, _ reach: Double, _ lift: Double) -> (z: Double, y: Double, pitch: Double) {
        if f < planted {
            let k = f / planted
            return (blockLerp(reach, -reach, k), max(0, k - 0.65) * 0.4, k < 0.25 ? blockLerp(-0.45, 0, k * 4) : max(0, k - 0.55) * 1.9)
        }
        let k = (f - planted) / (1 - planted)
        return (blockLerp(-reach, reach, blockEase(k)), 0.14 * (1 - k) + lift * sin(PI * pow(k, 0.8)), blockLerp(0.95, -0.45, k))
    }
    private static func cycle(_ f: Double) -> Double {
        (f.truncatingRemainder(dividingBy: 1) + 1).truncatingRemainder(dividingBy: 1)
    }

    /// A run, `f` cycles in.
    static func run(_ f: Double, _ move: PersonMove) -> BlockPose {
        let u = cycle(f)
        let a = stride(u, 0.36, 0.5, 0.46 * move.lift)
        let b = stride((u + 0.5).truncatingRemainder(dividingBy: 1), 0.36, 0.5, 0.46 * move.lift)
        let w = u * 2 * PI
        let swing = cos(w - 0.4)
        let bob = -cos((u - 0.2) * 4 * PI)
        return .with { p in
            p.y = max(0, bob) * 0.09 * move.bounce; p.cr = 0.1 - 0.075 * bob * move.bounce; p.sq = 0.04 * bob * move.bounce
            p.ln = move.lean; p.ht = -0.28 * swing * move.sway; p.tw = 0.42 * swing; p.sd = 0.07 * sin(w) * move.sway
            p.lx = -0.04; p.lz = a.z; p.ly = a.y; p.lt = a.pitch; p.rx = -0.04; p.rz = b.z; p.ry = b.y; p.rt = b.pitch
            p.Lx = 0.22; p.Ly = -0.5 + 0.26 * max(0, -swing); p.Lz = -0.5 * swing + 0.12
            p.Rx = 0.22; p.Ry = -0.5 + 0.26 * max(0, swing); p.Rz = 0.5 * swing + 0.12
            p.hp = -move.lean * 0.8 - 0.05 * bob; p.hr = 0.05 * sin(w); p.open = 1.1
        }
    }

    private static let WALK_PLANTED = 0.58, WALK_STEP = 0.4
    /// A walk, `f` cycles in (see `walkRate`).
    static func walk(_ f: Double, _ t: Double, _ move: PersonMove) -> BlockPose {
        let u = cycle(f)
        let a = stride(u, WALK_PLANTED, WALK_STEP, 0.16)
        let b = stride((u + 0.5).truncatingRemainder(dividingBy: 1), WALK_PLANTED, WALK_STEP, 0.16)
        let w = u * 2 * PI
        let swing = cos(w - 0.3)
        let bob = -cos(w * 2 - 0.5)
        return .with { p in
            p.cr = 0.045 - 0.03 * bob; p.sq = 0.018 * bob * move.bounce; p.ln = 0.05 + move.lean * 0.15
            p.ht = -0.16 * swing * min(1.5, move.sway); p.tw = 0.2 * swing; p.sd = 0.055 * sin(w) * move.sway
            p.lz = a.z; p.ly = a.y; p.lt = a.pitch; p.rz = b.z; p.ry = b.y; p.rt = b.pitch
            p.Ly = -0.9; p.Lz = 0.06 - 0.36 * swing; p.Ry = -0.9; p.Rz = 0.06 + 0.36 * swing
            p.hp = -0.04; p.hr = 0.03 * sin(w); p.hy = 0.25 * sin(t * 0.5)
        }
    }
    /// Cycles a second that keep a walker's planted foot still on the ground at `speed`, for a leg of `leg`.
    static func walkRate(_ speed: Double, _ leg: Double) -> Double { (speed * WALK_PLANTED) / (2 * WALK_STEP * leg) }

    /// Standing about: weight from one leg to the other, a look up the street now and then.
    static func idle(_ t: Double) -> BlockPose {
        let breath = sin(t * 2.1)
        let shift = sin(t * 0.55)
        return .with { p in
            p.hx = 0.06 * shift; p.ht = 0.06 * shift; p.sd = 0.05 * shift; p.cr = 0.02 + 0.006 * breath; p.sq = 0.01 * breath
            p.Ly = -0.92; p.Lz = 0.06; p.Ry = -0.92; p.Rz = 0.08; p.lx = 0.05; p.rx = 0.05
            p.hy = 0.55 * sin(t * 0.8) * (sin(t * 0.31) > 0 ? 1 : 0.3); p.hp = -0.03 + 0.03 * breath; p.hr = 0.04 * shift
        }
    }

    /// Two hands and a bowed head, with a glance up.
    static func phone(_ t: Double) -> BlockPose {
        let up = sin(t * 0.7) > 0.86
        var p = idle(t)
        p.ln = 0.05; p.hp = up ? -0.05 : 0.3 + 0.03 * sin(t * 2.1); p.hy = up ? 0.4 : 0
        p.Lx = -0.18; p.Ly = -0.22; p.Lz = 0.52; p.Rx = -0.14 + 0.02 * sin(t * 9); p.Ry = -0.16; p.Rz = 0.56
        return p
    }

    /// Talking with both hands, in bursts, then listening.
    static func chat(_ t: Double) -> BlockPose {
        let beat = sin(t * 5)
        let going = blockClamp(0.5 + 3 * (sin(t * 0.9) + 0.1), 0.15, 1)
        var p = idle(t)
        p.hy = 0; p.hp = -0.06 + 0.07 * beat * going; p.hr = 0.07 * sin(t * 2.3)
        p.Rx = 0.35; p.Ry = -0.3 + (0.22 + 0.12 * beat) * going; p.Rz = 0.45 * going + 0.1
        p.Lx = 0.3; p.Ly = -0.4 + 0.12 * sin(t * 4.1) * going; p.Lz = 0.4 * going
        return p
    }

    /// Arms folded, one foot tapping, looking for whoever is holding things up.
    static func tapping(_ t: Double) -> BlockPose {
        let tap = max(0, sin(t * 11)) * (sin(t * 0.6) > -0.3 ? 1 : 0)
        return .with { p in
            p.hx = 0.08; p.ht = -0.12; p.sd = -0.08; p.ln = -0.04; p.hy = 0.55 * sin(t * 1.1); p.hp = -0.05; p.hr = 0.09; p.open = 0.75; p.mad = 0.35
            p.Rx = -0.42; p.Ry = -0.42; p.Rz = 0.42; p.Lx = -0.42; p.Ly = -0.36; p.Lz = 0.5; p.rx = 0.12; p.rz = 0.2; p.rt = -0.42 * tap
        }
    }

    /// On a bench, thighs level and feet on the ground in front. `drop` is how far the hips come down,
    /// as a share of the leg.
    static func sit(_ t: Double, _ drop: Double, _ kind: Int = 0) -> BlockPose {
        let breath = sin(t * 1.9)
        var p = BlockPose.with { p in
            p.cr = drop; p.ln = 0.02 + 0.015 * breath; p.sd = 0.03 * sin(t * 0.4); p.hp = 0.02 * breath
            p.hy = 0.6 * sin(t * 0.43) * (sin(t * 0.21) > 0 ? 1 : 0.25); p.lz = 0.52; p.rz = 0.52; p.lx = 0.02; p.rx = 0.02
            p.Lx = 0.08; p.Ly = -0.6; p.Lz = 0.52; p.Rx = 0.08; p.Ry = -0.6; p.Rz = 0.52
        }
        if kind == 1 {
            p.ln = 0.16; p.hp = 0.28; p.hy = 0; p.Lx = -0.16; p.Ly = -0.3; p.Lz = 0.6
            p.Rx = -0.14 + 0.02 * sin(t * 9); p.Ry = -0.26; p.Rz = 0.62
        } else if kind == 2 {
            // Sprawled: one arm along the back of the bench and a foot out.
            p.ln = -0.14; p.Rx = 0.86; p.Ry = -0.1; p.Rz = -0.24; p.rz = 0.72; p.rt = -0.35; p.hp = 0.06
        }
        return p
    }
}
