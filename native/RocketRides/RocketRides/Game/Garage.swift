import Foundation
import simd

// city/garage.js, the parts that move: the door curtain (`setDoor`), the amber exit lamp, the
// cutout sign's sway and its neon's chase (`update`). The building itself is baked; the door's rest
// positions, the neon's lap table and the sign's seed come from Data/opening.json.

private let DOOR_H = 3.4
// The exit lamp: on for LAMP_ON of every LAMP_PERIOD while the door is off the ground at all.
private let LAMP_PERIOD = 0.9
private let LAMP_ON = 0.45
private let LAMP_DIM = 0.22
private let CHASE_RATE = 0.35           // laps a second
private let CHASE_WIDTH = 0.06          // the hot spot's half-width, as a fraction of a lap
private let CHASE_BASE = 0.8            // the rest of the tube, against the hot spot's 1 + its white
private let CHASE_WHITE = 0.35          // how far the hot spot runs toward white
private let FLICKER_GAP = (4.0, 11.0)   // seconds between stutters
private let FLICKER_LEN = 0.4           // ...and how long each one lasts
private let FLICKER_DIM = 0.35          // the low the tube drops to while it stutters
private let CUT_FACING = Double.pi / 4
private let CUT_SWAY = 0.38

/// util/geo.js `hash01`.
func hash01(_ x: Double, _ z: Double) -> Double {
    let s = sin(x * 12.9898 + z * 78.233) * 43758.5453
    return s - s.rounded(.down)
}
private func lerp(_ x: Double, _ y: Double, _ t: Double) -> Double { (1 - t) * x + t * y }

final class Garage {
    let site: GarageSite
    private let restY: [Float]
    private let head: Float
    private let lap: [Double]
    private let neonColor: SIMD3<Double>
    private let rand: Double
    private let CUT_SWAY_RATE: Double

    /// How far the curtain is up, written by `setDoor` and read by the lamp.
    private(set) var doorOpen = 0.0
    private var lampClock = 0.0
    /// The exit lamp's lens: its colour is `lampTint` (1 lit, LAMP_DIM dark) and it is in the bloom
    /// only while lit (`lampGlow`, the web's `userData.bloomScale`).
    private(set) var lampLit = false
    var lampTint: Double { lampLit ? 1 : LAMP_DIM }
    var lampGlow: Double { lampLit ? 1 : 0 }

    private var chase: Double
    private var flickers = 0.0
    private var flickerAt: Double
    private var clock = 0.0
    private var phase: Double
    /// `garage-sign-pivot`'s rotation.y.
    private(set) var signYaw: Double
    /// The neon tube's vertex colours (rgb per vertex), rewritten each `update`.
    private(set) var neonColors: [Float]
    /// The door curtain's positions (x, y, z per vertex), rewritten by `setDoor`.
    private(set) var doorPositions: [Float]
    /// Bumped whenever `doorPositions` changes, so the renderer uploads only then.
    private(set) var doorVersion = 0

    init(data: OpeningData = .shared) {
        site = data.garage!
        restY = data.doorRest
        head = Float(data.doorHead)
        lap = data.neonLap
        neonColor = data.neonColor
        rand = data.garageRand
        CUT_SWAY_RATE = data.CUT_SWAY_RATE
        doorPositions = data.doorRest
        chase = rand
        flickerAt = lerp(FLICKER_GAP.0, FLICKER_GAP.1, hash01(rand, 0.5))
        phase = rand * Double.pi * 2
        signYaw = data.signYaw
        neonColors = [Float](repeating: 0, count: data.neonLap.count * 3)
        runLamp(0)
        if !lap.isEmpty {
            runNeon(0)
            swing()
        }
    }

    private func runLamp(_ dt: Double) {
        lampClock = doorOpen > 0.001 ? lampClock + dt : 0
        lampLit = doorOpen > 0.001 && lampClock.truncatingRemainder(dividingBy: LAMP_PERIOD) < LAMP_ON
    }
    /// The chase and the stutter: seeded off the block, the stutter's timing off a hash of how many
    /// there have been, so a run replays the same.
    private func runNeon(_ dt: Double) {
        clock += dt
        chase = (chase + CHASE_RATE * dt).truncatingRemainder(dividingBy: 1)
        var level = 1.0
        if clock > flickerAt {
            let into = clock - flickerAt
            if into > FLICKER_LEN {
                flickers += 1
                flickerAt = clock + lerp(FLICKER_GAP.0, FLICKER_GAP.1, hash01(flickers, rand))
            } else {
                // A few uneven blinks rather than a fade: on or dimmed, switching every 50ms or so.
                level = hash01((into / 0.05).rounded(.down), flickers + rand) < 0.5 ? FLICKER_DIM : 1
            }
        }
        for i in 0..<lap.count {
            var d = abs(lap[i] - chase)
            d = min(d, 1 - d) / CHASE_WIDTH
            let hot = exp(-d * d)
            let k = (CHASE_BASE + (1 - CHASE_BASE) * hot) * level
            let w = CHASE_WHITE * hot * level
            neonColors[i * 3] = Float(neonColor.x * k + w)
            neonColors[i * 3 + 1] = Float(neonColor.y * k + w)
            neonColors[i * 3 + 2] = Float(neonColor.z * k + w)
        }
    }
    private func swing() { signYaw = CUT_FACING + CUT_SWAY * sin(phase) }

    /// Wind the curtain up. `open` is 0 (shut) to 1 (gone). Every vertex rises by the same travel
    /// and stops dead at the lintel, so a slat reaching the top collapses to zero height there.
    func setDoor(_ open: Double) {
        doorOpen = max(0, min(1, open))
        let travel = doorOpen * DOOR_H
        var i = 1
        while i < doorPositions.count {
            // The web adds in double and stores to a Float32Array.
            doorPositions[i] = Float(min(Double(restY[i]) + travel, Double(head)))
            i += 3
        }
        doorVersion += 1
    }

    /// main.js L9444, every tick. The default sign is the cutout (it sways; the classic sign's spin
    /// is dead on the default path).
    func update(_ dt: Double) {
        runLamp(dt)
        if !lap.isEmpty {
            phase += CUT_SWAY_RATE * dt
            swing()
            runNeon(dt)
        }
    }

    /// Writes what the kit's nodes can take: the sign's turn and the lamp's paint.
    /// LOOK: `garage-door`'s positions are `doorPositions` (upload when `doorVersion` moves) and
    /// `garage-neon`'s vertex colours are `neonColors` (every frame): geometry rewritten per frame.
    func pose(kit: Kit) {
        if let pivot = kit.node("garage-sign-pivot") { pivot.setEuler(0, signYaw, 0) }
        if let lamp = kit.node("garage-exit-lamp") {
            lamp.tint = SIMD3<Float>(repeating: Float(lampTint))
            lamp.glow = Float(lampGlow)
        }
    }
}
