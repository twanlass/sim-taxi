import Foundation
import simd

// game/slobber.js: the dog's slobber, off the end of its tongue (Dog.swift). Stopped, three strings of it stretch, let go
// and splat on the road; moving, drops are flung off it in gobs, no two alike. One instanced bead (`slobber`) in every size and
// stretch. Render only.

private let SLOBBER_DROPS = 64
private let SLOBBER_STRINGS = 3
private let SLOBBER_GRAVITY = 24.0
private let SLOBBER_DRAG = 1.1       // 1/s
private let SPLAT = 0.8              // s the quickest splat takes to dry up, the slowest twice that
private let BEAD = 0.13
private let GLINT_FROM = 0.075       // the smallest bead that carries one
private let GLINT = V3(0.2, 0.62, 0.5)

final class Slobber {
    static let poolName = "slobber"
    struct From {
        /// The end of the tongue, the car's right and its velocity in the world, and the road's height under it.
        var at: V3, right: V3, carry: V3, floor: Double
        var push: Dog.Push
    }
    /// `a`: how much of it is seen, 0..1.
    struct Shown { var p = V3(0, 0, 0), q = identityQ, s = V3(0, 0, 0), a = 0.0 }
    private struct Drop {
        var t = Double.infinity, p = V3(0, 0, 0), v = V3(0, 0, 0), size = 0.0, floor = 0.0, down = false
        var clear = 0.0, oval = 0.0, spin = 0.0
    }
    private struct Hanging { var t = 0.0, side = 0.0, every = 1.0, len = 0.0, fat = 1.0 }

    private var drops = [Drop](repeating: Drop(), count: SLOBBER_DROPS)
    private var strings = [Hanging](repeating: Hanging(), count: SLOBBER_STRINGS)
    private(set) var shown: [Shown] = []
    private(set) var set = InstanceSet()
    private var next = 0, owed = 0.0, gob = 1, seed = 7

    init() {
        // Every drop and both halves of every string, and a glint for each.
        set.count = (SLOBBER_DROPS + SLOBBER_STRINGS * 2) * 2
        set.alphas = [Float](repeating: 0, count: set.count)
        dry()
        fill()
    }
    private func roll() -> Double {
        seed = (seed * 16807) % 2147483647
        return Double(seed) / 2147483647
    }
    /// String `n` starts over after `wait` s, somewhere else along the end of the tongue.
    private func hang(_ n: Int, _ wait: Double) {
        strings[n].t = -wait
        strings[n].side = -0.24 + 0.24 * Double(n) + 0.14 * (roll() - 0.5)
        strings[n].every = 0.6 + 1.3 * roll()
        strings[n].len = 0.25 + 0.85 * roll()
        strings[n].fat = 0.5 + 0.9 * roll()
    }
    private func dry() { for n in strings.indices { hang(n, 0.45 * Double(n)) } }
    private func spit(_ p: V3, _ v: V3, _ size: Double, _ floor: Double) {
        var d = Drop(t: 0, p: p, v: v, size: size, floor: floor, down: false)
        d.clear = 0.2 + 0.32 * roll()
        d.oval = roll()
        d.spin = Double.pi * 2 * roll()
        drops[next] = d
        next = (next + 1) % SLOBBER_DROPS
    }

    private func drool(_ dt: Double, _ from: From) {
        for n in strings.indices {
            strings[n].t += dt
            let s = strings[n]
            if s.t <= 0 { continue }
            let u = min(1, s.t / s.every)
            let bead = BEAD * s.fat * (0.5 + 0.6 * u)
            var at = from.at + from.right * s.side
            let top = at.y
            at.y = max(from.floor + bead, top - s.len * u * u)
            if u >= 1 {
                spit(at, V3(0, -1, 0), bead, from.floor)
                hang(n, 0.1 + 1.3 * roll())
                continue
            }
            let wide = bead * (1 - 0.25 * u)
            shown.append(Shown(p: at, s: V3(wide, bead * (1 + 0.5 * u), wide), a: 0.42))
            // The thread stops at the bead: through it, it showed.
            let low = min(top, at.y + bead * 0.8)
            at.y = (top + low) / 2
            let thread = (0.05 - 0.028 * u) * (0.6 + 0.4 * s.fat)
            shown.append(Shown(p: at, s: V3(thread, (top - low) / 2 + 0.03, thread), a: 0.5))
        }
    }

    /// `gob` drops at once. One draw a line, in the web's order.
    private func fling(_ from: From, crack: Double, spill: Double) {
        let far = 0.4 + 1.1 * roll()
        let keep = 0.45 + 0.25 * roll() + 0.5 * spill
        let lift = 1.4 + 4 * roll() + 2 * crack
        let way = from.push.whip < 0 ? -1.0 : 1.0
        for _ in 0..<gob {
            let kind = roll()
            let sized = roll()
            let size = BEAD * (kind < 0.6 ? 0.32 + 0.35 * sized : kind < 0.85 ? 0.75 + 0.5 * sized : 1.4 + 0.7 * sized)
            let hard = roll()
            let force = kind < 0.6 ? 0.75 + 0.6 * hard : 0.6 + 0.3 * hard
            let stray = (roll() - 0.5) * 1.6
            let out = way * far * force * (2 + 8.5 * crack) + stray
            let on = keep + 0.12 * (roll() - 0.5)
            var v = from.carry * on + from.right * out
            v.y = lift * force + roll()
            spit(from.at, v, size, from.floor)
        }
        let a = roll(), b = roll()
        gob = 1 + Int(5 * a * b)
    }

    func update(_ dt: Double, from: From? = nil) {
        shown.removeAll(keepingCapacity: true)
        if let from {
            let push = from.push
            if push.calm < 0.5 {
                // Pulled off with a string hanging: it is left behind rather than gone.
                for s in strings where s.t > 0 {
                    spit(from.at + from.right * s.side, V3(from.carry.x * 0.6, 0, from.carry.z * 0.6), BEAD * s.fat, from.floor)
                }
                dry()
            } else { drool(dt, from) }
            let crack = min(1, max(0, abs(push.whip) - 2.5) / 7)
            let spill = push.calm < 0.5 ? min(1, max(0, push.brake - 12) / 16) : 0
            let rate = 4 * push.back + 75 * crack * push.back + 42 * spill
            owed = min(5, owed + dt * rate)
            while owed >= Double(gob) {
                owed -= Double(gob)
                fling(from, crack: crack, spill: spill)
            }
        } else {
            owed = 0
            dry()
        }

        for n in drops.indices where drops[n].t != .infinity {
            var d = drops[n]
            d.t += dt
            if d.down {
                let life = SPLAT * (1 + d.oval)
                if d.t >= life { drops[n].t = .infinity; continue }
                // Out flat at once, longer than it is wide, and it goes clear as it dries.
                let wide = d.size * (1.1 + (0.4 + 0.8 * d.oval) * min(1, d.t / 0.08))
                let left = min(1, (life - d.t) / (life * 0.7))
                let turn = Q4(0, sin(d.spin / 2), 0, cos(d.spin / 2))
                shown.append(Shown(p: d.p, q: turn, s: V3(wide * (1 + 0.6 * d.oval), 0.03, wide * (1 - 0.35 * d.oval)), a: d.clear * 0.7 * left))
                drops[n] = d
                continue
            }
            let keep = exp(-dt * SLOBBER_DRAG)
            d.v.x *= keep
            d.v.z *= keep
            d.v.y -= SLOBBER_GRAVITY * dt
            d.p += d.v * dt
            if d.p.y <= d.floor + 0.03 {
                d.p.y = d.floor + 0.03
                d.t = 0
                d.down = true
                shown.append(Shown(p: d.p, s: V3(d.size * 1.2, 0.03, d.size * 1.2), a: d.clear))
            } else {
                let speed = simd_length(d.v)
                let pull = min(2.6, speed * 0.2)
                let thin = d.size / (1 + pull).squareRoot()
                // Loose water: it wobbles across the way it flies, each to its own beat.
                let wob = 0.28 * sin(d.spin + d.t * (17 + 14 * d.oval))
                let long = d.size * (1 + pull * (0.5 + 0.7 * d.oval))
                shown.append(Shown(p: d.p, q: quatFromUnitVectors(V3(0, 1, 0), d.v / max(1e-6, speed)),
                                   s: V3(thin * (1 + wob), long, thin * (1 - wob)), a: d.clear))
            }
            drops[n] = d
        }
        shine()
        fill()
    }

    /// The glints, over the bodies; a splat has the bead that broke off it instead.
    private func shine() {
        for k in 0..<shown.count {
            let b = shown[k]
            let across = min(b.s.x, b.s.z)
            if max(b.s.x, max(b.s.y, b.s.z)) < GLINT_FROM || across < 0.04 { continue }
            if b.s.y < across * 0.45 {
                let off = threeApplyQuat(V3(b.s.x * 1.5, 0, b.s.z * 0.5), b.q)
                shown.append(Shown(p: b.p + off, q: b.q, s: V3(across * 0.3, 0.03, across * 0.24), a: b.a))
                continue
            }
            let small = across * 0.22
            shown.append(Shown(p: b.p + GLINT * across, q: b.q, s: V3(small, max(small, b.s.y * 0.28), small), a: min(0.9, b.a * 2.2)))
        }
    }

    private func fill() {
        for n in 0..<set.count {
            let s = n < shown.count ? shown[n] : Shown()
            set.put(n, compose(s.p, s.q, s.s))
            set.alphas[n] = Float(s.a)
        }
    }
    func reset() {
        for n in drops.indices { drops[n].t = .infinity }
        dry()
        owed = 0
        update(0)
    }
    func instances() -> [String: InstanceSet] { [Slobber.poolName: set] }
}
