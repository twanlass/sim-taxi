import Foundation
import simd

// game/slobber.js: the dog's slobber, off the end of its tongue (Dog.swift). Stopped, two strings of it stretch, let go
// and splat on the road; moving, drops are flung off it. One instanced bead (`slobber`) in every size and
// stretch. Render only.

private let SLOBBER_DROPS = 40
private let SLOBBER_STRINGS = 2
private let SLOBBER_GRAVITY = 24.0
private let SLOBBER_DRAG = 1.1       // 1/s
private let SPLAT = 0.9              // s a splat takes to dry up
private let STRING_EVERY = 1.1       // s a string takes to grow, its longest
private let STRING_LEN = 0.75
private let BEAD = 0.13

final class Slobber {
    static let poolName = "slobber"
    struct From {
        /// The end of the tongue, the car's right and its velocity in the world, and the road's height under it.
        var at: V3, right: V3, carry: V3, floor: Double
        var push: Dog.Push
    }
    struct Shown { var p = V3(0, 0, 0), q = identityQ, s = V3(0, 0, 0) }
    private struct Drop { var t = Double.infinity, p = V3(0, 0, 0), v = V3(0, 0, 0), size = 0.0, floor = 0.0, down = false }

    private var drops = [Drop](repeating: Drop(), count: SLOBBER_DROPS)
    private var strings: [(t: Double, side: Double)] = [(0, -1), (-0.5, 1)]
    private(set) var shown: [Shown] = []
    private(set) var set = InstanceSet()
    private var next = 0, owed = 0.0, seed = 7

    init() {
        set.count = SLOBBER_DROPS + SLOBBER_STRINGS * 2
        fill()
    }
    private func roll() -> Double {
        seed = (seed * 16807) % 2147483647
        return Double(seed) / 2147483647
    }
    private func spit(_ p: V3, _ v: V3, _ size: Double, _ floor: Double) {
        drops[next] = Drop(t: 0, p: p, v: v, size: size, floor: floor, down: false)
        next = (next + 1) % SLOBBER_DROPS
    }
    private func dry() { strings = [(0, -1), (-0.5, 1)] }

    func update(_ dt: Double, from: From? = nil) {
        shown.removeAll(keepingCapacity: true)
        if let from {
            let push = from.push
            if push.calm < 0.5 { dry() } else {
                for n in strings.indices {
                    strings[n].t += dt
                    if strings[n].t <= 0 { continue }
                    let u = min(1, strings[n].t / STRING_EVERY)
                    let len = STRING_LEN * u * u
                    let bead = BEAD * (0.6 + 0.7 * u)
                    // Off the sides of the end of it, where a tongue drips.
                    var at = from.at + from.right * (strings[n].side * 0.17)
                    let top = at.y
                    at.y = max(from.floor + bead, top - len)
                    if u >= 1 {
                        spit(at, V3(0, -1, 0), bead, from.floor)
                        strings[n].t = -0.25 - 0.9 * roll()
                        continue
                    }
                    let wide = bead * (1 - 0.25 * u), thread = 0.055 - 0.025 * u
                    shown.append(Shown(p: at, s: V3(wide, bead * (1 + 0.5 * u), wide)))
                    at.y = (top + at.y) / 2
                    shown.append(Shown(p: at, s: V3(thread, len / 2 + 0.04, thread)))
                }
            }
            let whip = push.whip
            let crack = min(1, max(0, abs(whip) - 2.5) / 7)
            let spill = push.calm < 0.5 ? min(1, max(0, push.brake - 12) / 16) : 0
            let rate = 3 * push.back + 60 * crack * push.back + 34 * spill
            owed = min(3, owed + dt * rate)
            while owed >= 1 {
                owed -= 1
                // One draw a line, in the web's order.
                let far = 0.6 + 0.8 * roll()
                let stray = (roll() - 0.5) * 2
                let out = (whip < 0 ? -1.0 : 1.0) * far * (2 + 8.5 * crack) + stray
                let keep = 0.5 + 0.2 * roll() + 0.5 * spill
                let up = 2.2 + 3 * roll() + 2 * crack
                let (a, b) = (roll(), roll())
                let size = BEAD * (0.7 + 0.9 * a * b + 0.3 * crack)
                var v = from.carry * keep + from.right * out
                v.y = up
                spit(from.at, v, size, from.floor)
            }
        } else {
            owed = 0
            dry()
        }

        for n in drops.indices where drops[n].t != .infinity {
            var d = drops[n]
            d.t += dt
            if d.down {
                if d.t >= SPLAT { drops[n].t = .infinity; continue }
                // Out flat at once, and dried up from there.
                let wide = d.size * (1.2 + 1.3 * min(1, d.t / 0.08)) * min(1, (SPLAT - d.t) / (SPLAT * 0.6))
                shown.append(Shown(p: d.p, s: V3(wide, 0.03, wide)))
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
                shown.append(Shown(p: d.p, s: V3(d.size * 1.2, 0.03, d.size * 1.2)))
            } else {
                let speed = simd_length(d.v)
                let pull = min(2.6, speed * 0.2)
                let thin = 1 / (1 + pull).squareRoot()
                shown.append(Shown(p: d.p, q: quatFromUnitVectors(V3(0, 1, 0), d.v / max(1e-6, speed)),
                                   s: V3(d.size * thin, d.size * (1 + pull), d.size * thin)))
            }
            drops[n] = d
        }
        fill()
    }

    private func fill() {
        for n in 0..<set.count {
            let s = n < shown.count ? shown[n] : Shown()
            set.put(n, compose(s.p, s.q, s.s))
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
