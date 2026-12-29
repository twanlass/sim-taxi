import Foundation

// game/spookfx.js: the light and smoke of the getaway's pill (Game/Spook.swift). Three pools, one draw each:
//
//  - `spook-waves`, flat rings on the road: the pill's slow ripple, the wave that goes out over the city when
//    it is taken, the one that goes out as a cop pops, and the pop's own film, the same ring stood up to face
//    the camera;
//  - `spook-motes`, soft dots of light: the pill's halo and its three comets, the burst when it is taken, the
//    drops a popped cop leaves, and the few that come off the taxi for as long as it lasts;
//  - `spook-souls`, a little ghost in a police cap that floats up for each cop popped.
//
// Waves and motes are added on, so they fade by going dark: no per-instance alpha.

private let WAVES = 14
private let COMETS = 3
private let TAIL = 9
private let LOOSE = 170
private let SOULS = 6
private let DROPS = 14
/// World units the taken pill's wave reaches: past the edge of the frame at play zoom.
private let WAVE_FAR = 46.0
private let SOUL_LIFE = 1.5
/// palette.js `spookFace`.
private let HOT = V3(1, 1, 1)
private let HUES = [SPOOK_GLOW, SPOOK_GLOW, SPOOK_ORB, HOT]

final class SpookFx {
    struct Pill { var x: Double, y: Double, z: Double, grown: Double }
    struct Wave { var x: Double, z: Double, up: Double, from: Double, to: Double, life: Double, level: Double, t = 0.0 }
    struct Mote {
        var x: Double, y: Double, z: Double, vx: Double, vy: Double, vz: Double, size: Double, life: Double
        var drag = 2.4, fall = 0.0, hue: V3? = nil, t = 0.0
    }
    struct Soul { var x: Double, z: Double, side: Double, t = 0.0 }
    private(set) var waves: [Wave] = []
    private(set) var motes: [Mote] = []
    private(set) var souls: [Soul] = []
    private(set) var waveSet = InstanceSet(), moteSet = InstanceSet(), soulSet = InstanceSet()

    private let taxi: Car
    private let rng: Rng
    private var ripple = 0.0, shed = 0.0, clock = 0.0
    /// The ring lies flat with its face up; this turns that face to the camera.
    private let standing: Q4 = multiplyQuaternions(BILLBOARD, axisAngle(V3(1, 0, 0), Double.pi / 2))

    init(taxi: Car, rng: Rng) { self.taxi = taxi; self.rng = rng }

    private func wave(_ x: Double, _ z: Double, _ from: Double, _ to: Double, _ life: Double, _ level: Double, up: Double = 0) {
        if waves.count >= WAVES { waves.removeFirst() }
        waves.append(Wave(x: x, z: z, up: up, from: from, to: to, life: life, level: level))
    }
    private func mote(_ o: Mote) {
        if motes.count >= LOOSE { motes.removeFirst() }
        // The web draws a hue whether or not it was given one.
        let hue = HUES[rng.int(0, HUES.count - 1)]
        var m = o
        if m.hue == nil { m.hue = hue }
        motes.append(m)
    }
    private func spray(_ x: Double, _ y: Double, _ z: Double, _ count: Int, _ speed: Double, _ up: Double, _ size: Double, _ life: Double) {
        for k in 0..<count {
            let a = (Double(k) / Double(count)) * Double.pi * 2 + rng.jitter(0.3)
            let v = speed * rng.range(0.35, 1)
            let vy = up * rng.range(0.3, 1)
            let s = size * rng.range(0.5, 1)
            let l = life * rng.range(0.6, 1)
            mote(Mote(x: x, y: y, z: z, vx: cos(a) * v, vy: vy, vz: sin(a) * v, size: s, life: l, fall: 14))
        }
    }

    /// The pill has been driven through.
    func take(_ x: Double, _ z: Double) {
        wave(x, z, 1, WAVE_FAR, 1.1, 0.62)
        wave(x, z, 0.5, WAVE_FAR * 0.5, 0.95, 0.35)
        wave(x, z, 0.5, 9, 0.45, 0.7)
        mote(Mote(x: x, y: 1.5, z: z, vx: 0, vy: 0, vz: 0, size: 6.5, life: 0.2, hue: SPOOK_ORB))
        spray(x, 1.5, z, 46, 24, 15, 0.85, 0.95)
    }
    /// A cop has just turned: a pop of light round it.
    func turn(_ x: Double, _ z: Double) {
        wave(x, z, 0.8, 5, 0.5, 0.6)
        spray(x, 1.3, z, 10, 9, 9, 0.5, 0.6)
    }
    /// A flattened cop goes like a soap bubble: the film snaps outward, and an even ring of drops flies off it.
    func pop(_ x: Double, _ z: Double) {
        wave(x, z, 1, 10, 0.5, 0.75)
        wave(x, z, 2.2, 4.6, 0.24, 1, up: 1.2)
        mote(Mote(x: x, y: 1, z: z, vx: 0, vy: 0, vz: 0, size: 3.6, life: 0.12, hue: SPOOK_ORB))
        for k in 0..<DROPS {
            let a = (Double(k) / Double(DROPS)) * Double.pi * 2
            let odd = k % 2 == 1
            let v = 24 * (odd ? 1 : 0.72)
            let p = applyQuaternion(V3(cos(a), sin(a), 0), BILLBOARD)
            mote(Mote(x: x + p.x * 2, y: 1.2 + p.y * 2, z: z + p.z * 2, vx: p.x * v, vy: p.y * v, vz: p.z * v,
                      size: odd ? 0.75 : 0.5, life: 0.5, drag: 4, fall: 5, hue: odd ? SPOOK_ORB : HOT))
        }
        spray(x, 0.8, z, 16, 15, 11, 0.6, 0.7)
        if souls.count >= SOULS { souls.removeFirst() }
        souls.append(Soul(x: x, z: z, side: rng.chance(0.5) ? 1 : -1))
    }

    /// `power`: 0...1, how hard the taxi is shedding light.
    func update(_ dt: Double, _ pill: Pill?, _ power: Double) {
        clock += dt
        if let pill {
            ripple -= dt
            if ripple <= 0 { ripple = 0.75; wave(pill.x, pill.z, 0.8, 6.5, 1.5, 0.5) }
            shed -= dt
            if shed <= 0 {
                shed = 0.09
                let a = rng.range(0, Double.pi * 2)
                let vy = rng.range(2, 4)
                let size = rng.range(0.2, 0.4)
                mote(Mote(x: pill.x + cos(a) * 1.9, y: 0.2, z: pill.z + sin(a) * 1.9, vx: 0, vy: vy, vz: 0, size: size, life: 0.95, drag: 0.4))
            }
        } else if power > 0 {
            shed -= dt
            if shed <= 0 {
                shed = 0.035 / power
                let x = taxi.x - cos(taxi.yaw) * 1.6 + rng.jitter(1)
                let y = rng.range(0.4, 1.8)
                let z = taxi.z + sin(taxi.yaw) * 1.6 + rng.jitter(1)
                let vx = rng.jitter(1), vy = rng.range(0.5, 2.5), vz = rng.jitter(1)
                let size = rng.range(0.25, 0.5), life = rng.range(0.4, 0.8)
                mote(Mote(x: x, y: y, z: z, vx: vx, vy: vy, vz: vz, size: size, life: life))
            }
        }

        var n = 0
        let tint = SPOOK_GLOW + (SPOOK_ORB - SPOOK_GLOW) * 0.35
        var k = waves.count - 1
        while k >= 0 {
            defer { k -= 1 }
            waves[k].t += dt
            let w = waves[k]
            if w.t >= w.life { waves.remove(at: k); continue }
            let u = w.t / w.life
            let r = w.from + (w.to - w.from) * (1 - pow(1 - u, 2.2))
            waveSet.put(n, compose(V3(w.x, ROAD_Y + (w.up != 0 ? w.up : 0.06), w.z), w.up != 0 ? standing : identityQ, V3(r, 1, r)))
            waveSet.paint(n, tint * (w.level * pow(1 - u, 1.3)))
            n += 1
        }
        waveSet.count = n

        n = 0
        func dot(_ x: Double, _ y: Double, _ z: Double, _ size: Double, _ hue: V3, _ level: Double) {
            moteSet.put(n, compose(V3(x, y, z), BILLBOARD, V3(size, size, size)))
            moteSet.paint(n, hue * level)
            n += 1
        }
        if let pill {
            let beat = 0.5 + 0.5 * sin(clock * 5)
            dot(pill.x, pill.y, pill.z, (4 + 0.7 * beat) * pill.grown, SPOOK_GLOW, 0.34 + 0.14 * beat)
            // Three comets on tilted circles.
            for k in 0..<COMETS {
                let lean = (Double(k) * Double.pi * 2) / Double(COMETS)
                for j in 0..<TAIL {
                    let a = clock * 4.6 + lean - Double(j) * 0.13
                    let r = 2.5 * pill.grown
                    let up = sin(a) * 0.62
                    let left = 1 - Double(j) / Double(TAIL)
                    let ex = cos(a) * cos(lean) - sin(a) * 0.78 * sin(lean)
                    let ez = cos(a) * sin(lean) + sin(a) * 0.78 * cos(lean)
                    dot(pill.x + r * ex, pill.y + r * up, pill.z + r * ez, 0.5 * left, j > 0 ? SPOOK_ORB : HOT, pow(left, 1.5))
                }
            }
        }
        k = motes.count - 1
        while k >= 0 {
            defer { k -= 1 }
            var o = motes[k]
            o.t += dt
            if o.t >= o.life { motes.remove(at: k); continue }
            let u = o.t / o.life
            let keep = exp(-dt * o.drag)
            o.vx *= keep
            o.vz *= keep
            o.vy -= o.fall * dt
            o.x += o.vx * dt
            o.y += o.vy * dt
            o.z += o.vz * dt
            if o.y < 0.15 { o.y = 0.15; o.vy = abs(o.vy) * 0.4 }
            motes[k] = o
            dot(o.x, o.y, o.z, o.size * (1 - 0.6 * u), o.hue ?? HOT, 1 - u * u)
        }
        moteSet.count = n

        n = 0
        k = souls.count - 1
        while k >= 0 {
            defer { k -= 1 }
            souls[k].t += dt
            let g = souls[k]
            if g.t >= SOUL_LIFE { souls.remove(at: k); continue }
            let u = g.t / SOUL_LIFE
            // Out with the pop, up in a widening wobble, and thinned to nothing at the top.
            let late = max(0, (u - 0.7) / 0.3)
            let big = 1.25 * min(1, g.t / 0.16) * (1 + 0.35 * max(0, 1 - g.t / 0.3)) * (1 - late * late * (3 - 2 * late))
            let sway = sin(g.t * 7) * (0.3 + u * 0.7) * g.side
            // Stood off toward the camera, which moves nothing on screen: level with the taxi, its roof cut the face in two.
            var p = applyQuaternion(V3(sway, 0, 5), BILLBOARD)
            p.x += g.x
            p.z += g.z
            p.y += 3 + 8 * (1 - pow(1 - u, 1.6))
            let q = multiplyQuaternions(BILLBOARD, axisAngle(V3(0, 0, 1), -0.28 * cos(g.t * 7) * g.side))
            let s = max(0.001, big)
            soulSet.put(n, compose(p, q, V3(s, s, s)))
            n += 1
        }
        soulSet.count = n
    }

    func reset() {
        waves = []; motes = []; souls = []
        waveSet.count = 0; moteSet.count = 0; soulSet.count = 0
    }
    static let pools = ["spook-waves", "spook-motes", "spook-souls"]
    func instances() -> [String: InstanceSet] { ["spook-waves": waveSet, "spook-motes": moteSet, "spook-souls": soulSet] }
}
