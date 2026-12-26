import Foundation
import simd

// game/squawk.js: the roof goose's squawk, drawn (Goose.swift): the boom box's own music notes flung out
// of its bill at whatever it is shouting at, and rings of noise going out ahead of them. Opaque, and gone
// by shrinking. The kit holds the sixteen notes and five rings (`squawk-note-0..15`, `squawk-ring-0..4`).

private let NOTE_EVERY = 0.055     // s
private let NOTE_LIFE = 0.85
private let NOTE_POOL = 16
private let NOTE_SIZE = 1.5        // the boom box's are 1.15: these have to be read going past at Loco
private let NOTE_SPEED = 13.0      // u/s, on top of the taxi's own
private let NOTE_FAN = 0.5         // rad either side
private let RING_EVERY = 0.16
private let RING_LIFE = 0.42
private let RING_POOL = 5
private let RING_SPEED = 17.0
private let Z = V3(0, 0, 1)

final class Squawk {
    struct Slot {
        var t = Double.infinity, p = V3(0, 0, 0), v = V3(0, 0, 0), tilt = 0.0
        var visible = false, quaternion = identityQ, scale = V3(1, 1, 1)
    }
    private(set) var notes = [Slot](repeating: Slot(), count: NOTE_POOL)
    private(set) var rings = [Slot](repeating: Slot(), count: RING_POOL)
    private var nextNote = 0.0, nextRing = 0.0, k = 0.0

    /// `from`: the bill, where it points and the taxi's velocity, while it is squawking.
    func update(_ dt: Double, from: (at: V3, way: V3, carry: V3)? = nil) {
        if let from {
            nextNote -= dt
            nextRing -= dt
            if nextNote <= 0, let n = notes.firstIndex(where: { $0.t == .infinity }) {
                nextNote = NOTE_EVERY
                k += 1
                // Fanned by turns rather than at random, so they never come out in a clump.
                let fan = (jsFmod(k * 0.618, 1) * 2 - 1) * NOTE_FAN
                let side = v3Normalize(V3(-from.way.z, 0, from.way.x))
                var v = from.way * cos(fan) + side * sin(fan)
                v.y += 0.12 + 0.2 * jsFmod(k * 0.37, 1)
                notes[n].t = 0
                notes[n].p = from.at
                notes[n].v = v * NOTE_SPEED + from.carry
                notes[n].tilt = fan
            }
            if nextRing <= 0, let n = rings.firstIndex(where: { $0.t == .infinity }) {
                nextRing = RING_EVERY
                rings[n].t = 0
                rings[n].p = from.at
                rings[n].v = from.way * RING_SPEED + from.carry
                rings[n].quaternion = quatFromUnitVectors(Z, from.way)
            }
        } else { nextNote = 0; nextRing = 0 }

        for n in notes.indices where notes[n].t != .infinity {
            var s = notes[n]
            s.t += dt
            if s.t >= NOTE_LIFE { s.t = .infinity; s.visible = false; notes[n] = s; continue }
            s.v *= exp(-dt * 1.7)
            s.p += s.v * dt
            let u = s.t / NOTE_LIFE
            let pop = min(1, s.t / 0.1) * (1 + 0.3 * sin(min(1, s.t / 0.18) * Double.pi))
            s.visible = true
            s.scale = V3(repeating: NOTE_SIZE * pop * (u > 0.65 ? 1 - (u - 0.65) / 0.35 : 1))
            s.quaternion = multiplyQuaternions(BILLBOARD, axisAngle(Z, s.tilt * 0.6 + sin(s.t * 16) * 0.3))
            notes[n] = s
        }
        for n in rings.indices where rings[n].t != .infinity {
            var s = rings[n]
            s.t += dt
            if s.t >= RING_LIFE { s.t = .infinity; s.visible = false; rings[n] = s; continue }
            s.p += s.v * dt
            let u = s.t / RING_LIFE
            s.visible = true
            // Wider as it goes, and thinner to nothing: the tube is scaled with the ring, so it fades by itself.
            let wide = 0.35 + 1.9 * u
            s.scale = V3(wide, wide, 1 - u)
            rings[n] = s
        }
    }
    func reset() {
        for n in notes.indices { notes[n].t = .infinity; notes[n].visible = false }
        for n in rings.indices { rings[n].t = .infinity; rings[n].visible = false }
    }
}
