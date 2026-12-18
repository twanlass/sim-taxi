import Foundation
import simd

// game/flyover.js: a light aeroplane that crosses the city every minute or so. Pure scenery: it
// flies a straight line through the middle of the map at a skewed heading, bobbing and rolling a
// little, fades in and out at the ends of its run, and waits a random while before the next one.
// The mesh is geometry/plane.js's (`plane` in the kit); this is its state and its pose.
//
// `setFade(fade)` sets `material.opacity = fade` on the body, the blade and the trails, and
// `DISC_ALPHA (0.11) * fade` on the prop disc (`discOpacity`). `setTrailRoll(roll)` rewrites the two
// wing-tip streamers' position buffer once per launch: `trailPositions` is that buffer
// (geometry/plane.js `writeTrails`), 24 quads as 144 unindexed vertices; its colour buffer is fixed.

private enum K {
    static let SPEED = 38.0                 // u/s along the flight line
    static let CRUISE_ALT = 30.0            // WEST_EDGE ? 48 : 30; the small city has no west edge
    static let ALT_JITTER = (-4.0, 6.0)
    static let RUN_MARGIN = 190.0           // the run is 2 * RUN_MARGIN long, centred on the map
    static let FADE_BAND = 45.0
    static let FIRST_WAIT = (18.0, 34.0)
    static let WAIT = (45.0, 90.0)
    static let SKEW = (0.26, 0.61)          // off the grid's axes, either way
    static let OFFSET_SPREAD = 30.0
    static let BOB_AMP = 0.34
    static let BOB_RATE = 1.15
    static let ROLL_AMP = 0.16
    static let ROLL_RATE = 0.62
    static let PITCH_GAIN = 0.22
    // geometry/plane.js
    static let PLANE_SPAN = 9.0
    static let WING_Y = 0.68
    static let TRAIL_LEN = 6.5
    static let TRAIL_SEGMENTS = 12
    static let TRAIL_HEAD_W = 0.26
    static let TRAIL_TAIL_W = 0.09
    static let TRAIL_ALPHA = 0.5
    static let TRAIL_RISE = 0.1
    static let TRAIL_DECAY = 1.8
    static let TRAIL_X = -0.15
    static let DISC_ALPHA = 0.11
}
let PROP_SPIN = 30.0
func flyoverHeading(_ yaw: Double) -> XZ { XZ(x: cos(yaw), z: -sin(yaw)) }   // flyover.js `heading`
private let flyoverVIEW_DIR = v3Normalize(V3(1, 0.92, 1))
/// The roll about the plane's long axis that turns its streamers' flat face to the camera.
func trailRoll(_ yaw: Double) -> Double {
    let y = flyoverVIEW_DIR.y
    let z = flyoverVIEW_DIR.x * sin(yaw) + flyoverVIEW_DIR.z * cos(yaw)
    return atan2(-y, z)
}

/// geometry/plane.js `writeTrails`: the streamers' vertex positions for a roll, as the Float32Array holds them.
func planeTrailPositions(_ roll: Double) -> [Float] {
    var position: [Float] = []
    position.reserveCapacity(K.TRAIL_SEGMENTS * 2 * 6 * 3)
    let uy = cos(roll), uz = sin(roll)
    func trailAt(_ t: Double) -> (x: Double, w: Double) {
        (K.TRAIL_X - t * K.TRAIL_LEN, K.TRAIL_HEAD_W + (K.TRAIL_TAIL_W - K.TRAIL_HEAD_W) * t)
    }
    for side in [-1.0, 1.0] {
        let z0 = side * (K.PLANE_SPAN / 2 - 0.05)
        for k in 0..<K.TRAIL_SEGMENTS {
            let a = trailAt(Double(k) / Double(K.TRAIL_SEGMENTS))
            let b = trailAt(Double(k + 1) / Double(K.TRAIL_SEGMENTS))
            func corner(_ seg: (x: Double, w: Double), _ s: Double) {
                position.append(Float(seg.x))
                position.append(Float(K.WING_Y + s * seg.w * uy))
                position.append(Float(z0 + s * seg.w * uz))
            }
            corner(a, -1); corner(b, -1); corner(b, 1)
            corner(a, -1); corner(b, 1); corner(a, 1)
        }
    }
    return position
}

/// The streamers' alpha, one a vertex in `planeTrailPositions`' order (geometry/plane.js
/// `writeTrailColors`): rising off the tip over TRAIL_RISE and decaying out. Without it the
/// dynamic upload drew both ribbons at full strength, as two solid white cards.
let planeTrailAlphas: [Float] = {
    func a(_ t: Double) -> Float { Float(K.TRAIL_ALPHA * min(1, t / K.TRAIL_RISE) * pow(1 - t, K.TRAIL_DECAY)) }
    var out: [Float] = []
    for _ in 0..<2 {
        for k in 0..<K.TRAIL_SEGMENTS {
            let x = a(Double(k) / Double(K.TRAIL_SEGMENTS)), y = a(Double(k + 1) / Double(K.TRAIL_SEGMENTS))
            out += [x, y, y, x, y, x]
        }
    }
    return out
}()

final class Flyover {
    struct State {
        var active = false
        var cooldown: Double
        var flights = 0
        var t = 0.0            // seconds since this flight began
        var s = 0.0            // distance along the flight line, -RUN_MARGIN to +RUN_MARGIN
        var yaw = 0.0
        var alt = K.CRUISE_ALT
        var offset = 0.0
        var bobPhase = 0.0
        var rollPhase = 0.0
        var fade = 0.0
    }
    let rng: Rng
    private(set) var state: State
    // The mesh, as the web leaves it: `plane.group` and `plane.blade`.
    private(set) var visible = false
    private(set) var position = V3(0, 0, 0)
    private(set) var quaternion = identityQ          // rotation.set(roll, yaw, pitch, 'YXZ')
    private(set) var bladeRotationX = 0.0
    /// The streamers' position buffer, rewritten on each launch.
    private(set) var trailPositions = planeTrailPositions(0)
    /// Bumped when `trailPositions` changes, so the renderer uploads it once per flight.
    private(set) var trailVersion = 0
    /// The streamers as the renderer uploads them, by node name: positions and the baked alpha (unindexed, white;
    /// the fade is the node's opacity). Normals are left empty, the material is unlit.
    func geometries() -> [String: DynamicGeometry] { ["plane-trails": DynamicGeometry(positions: trailPositions, alphas: planeTrailAlphas)] }
    /// What `plane.setFade` last left on the materials (they start opaque). `state.fade` is zeroed
    /// when a flight ends; the materials are not touched then, the group is just hidden.
    private(set) var placedFade = 1.0
    var discOpacity: Double { K.DISC_ALPHA * placedFade }

    init(rng: Rng) {
        self.rng = rng
        state = State(cooldown: rng.range(K.FIRST_WAIT.0, K.FIRST_WAIT.1))
    }

    private func edgeFade(_ s: Double) -> Double { max(0, min(1, (K.RUN_MARGIN - abs(s)) / K.FADE_BAND)) }

    private func place() {
        let f = flyoverHeading(state.yaw)
        // The flight line's own right-hand side, for the offset.
        let px = sin(state.yaw)
        let pz = cos(state.yaw)
        let bob = K.BOB_AMP * sin(state.t * K.BOB_RATE + state.bobPhase)
        // The bob's own slope, so the nose follows the climb instead of the hull just translating.
        let climb = K.BOB_AMP * K.BOB_RATE * cos(state.t * K.BOB_RATE + state.bobPhase)
        let roll = K.ROLL_AMP * sin(state.t * K.ROLL_RATE + state.rollPhase)
        position = V3(f.x * state.s + px * state.offset, state.alt + bob, f.z * state.s + pz * state.offset)
        quaternion = quatEuler(roll, state.yaw, climb * K.PITCH_GAIN, "YXZ")
        bladeRotationX = state.t * PROP_SPIN
        state.fade = edgeFade(state.s)
        placedFade = state.fade
    }

    func launch() {
        let quarter = Double(rng.int(0, 3)) * (Double.pi / 2)
        let sign = rng.chance(0.5) ? 1.0 : -1.0
        state.yaw = quarter + sign * rng.range(K.SKEW.0, K.SKEW.1)
        state.offset = rng.jitter(K.OFFSET_SPREAD)
        state.alt = K.CRUISE_ALT + rng.range(K.ALT_JITTER.0, K.ALT_JITTER.1)
        state.bobPhase = rng.range(0, Double.pi * 2)
        state.rollPhase = rng.range(0, Double.pi * 2)
        state.s = -K.RUN_MARGIN
        state.t = 0
        state.active = true
        state.flights += 1
        visible = true
        trailPositions = planeTrailPositions(trailRoll(state.yaw))
        trailVersion += 1
        place()
    }

    func update(_ dt: Double) {
        if !state.active {
            state.cooldown -= dt
            if state.cooldown <= 0 { launch() }
            return
        }
        state.t += dt
        state.s += K.SPEED * dt
        if state.s >= K.RUN_MARGIN {
            state.active = false
            state.fade = 0
            visible = false
            state.cooldown = rng.range(K.WAIT.0, K.WAIT.1)
            return
        }
        place()
    }

    /// The web's group is `plane`; its children are named in game/flyover.js.
    func pose(kit: Kit) {
        guard let group = kit.node("plane") else { return }
        group.visible = visible
        group.setPosition(position.x, position.y, position.z)
        group.quaternion = simd_quatf(ix: Float(quaternion.x), iy: Float(quaternion.y), iz: Float(quaternion.z), r: Float(quaternion.w))
        if let blade = kit.node("plane-blade", under: group) {
            blade.setEuler(bladeRotationX, 0, 0)
            blade.opacity = Float(placedFade)
        }
        kit.node("plane-body", under: group)?.opacity = Float(placedFade)
        kit.node("plane-trails", under: group)?.opacity = Float(placedFade)
        // The kit bakes the disc at DISC_ALPHA, so its multiplier is the fade as well.
        kit.node("plane-disc", under: group)?.opacity = Float(placedFade)
    }
}
