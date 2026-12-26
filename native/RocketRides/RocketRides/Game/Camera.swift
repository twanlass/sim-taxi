import Foundation
import simd

// game/camera.js: the fixed 3/4 view. The camera never rotates in play: it stands DISTANCE back
// along VIEW_DIR from a target on the ground, and pans, follows and zooms by moving that target
// and the orthographic frustum's half-height. Same names and constants as the web.

let VIEW_DIR = simd_normalize(SIMD3<Double>(1, 0.92, 1))
let CAMERA_DISTANCE = 400.0
let PLAY_ZOOM = 52.0
let PHONE_PX_PER_UNIT = 844 / (2 * PLAY_ZOOM)
let CAM_RIGHT = simd_normalize(SIMD3<Double>(1, 0, -1))
let CAM_UP = simd_normalize(SIMD3<Double>(-1, 0, -1))
let VIEW_UP = simd_normalize(simd_cross(VIEW_DIR, CAM_RIGHT))
let SCREEN_PER_WORLD_Y = VIEW_UP.y
let LOCO_PUNCH = 0.76
let LOCO_PUNCH_HOLD = 0.25
private let GLIDE_SPEED = 150.0
private let GLIDE_MIN_TIME = 0.32
private let GLIDE_MAX_TIME = 0.75
private let GLIDE_EPSILON = 0.05
private let PEEK_HOLD = 0.9
private let PUNCH_IN_RATE = 9.0
private let PUNCH_OUT_RATE = 3.0
private let PUNCH_EPSILON = 5e-4
private let LEAD_FRACTION = 0.425
private let LEAD_RATE = 2.4
private let SIN_ELEV = VIEW_DIR.y
let DEPTH_PER_SCREEN_UNIT = -simd_dot(CAM_UP, VIEW_DIR) / SIN_ELEV
let QUARTER_VIEW = (zoom: 1.6, follow: 1.0, lead: 1.5)
let START_FOLLOW_SMOOTHING = 1.5
let BOOST_FOLLOW_SMOOTHING = 3.2
let LANDSCAPE_MAX_H = 600.0

private func smootherstep(_ k: Double) -> Double { k * k * k * (k * (k * 6 - 15) + 10) }
private func clampD(_ v: Double, _ lo: Double, _ hi: Double) -> Double { max(lo, min(hi, v)) }

struct FollowAim { var x: Double; var z: Double; var gain: Double; var speed: Double }

func frameLead(_ dirX: Double, _ dirZ: Double, _ gain: Double, _ halfW: Double, _ halfH: Double) -> XZ {
    let len = hypot(dirX, dirZ)
    if len < 1e-6 || gain <= 0 { return XZ(x: 0, z: 0) }
    let ux = dirX / len, uz = dirZ / len
    let sx = ux * CAM_RIGHT.x + uz * CAM_RIGHT.z
    let sy = (ux * CAM_UP.x + uz * CAM_UP.z) * SIN_ELEV
    let dist = LEAD_FRACTION * gain / hypot(sx / halfW, sy / halfH)
    return XZ(x: ux * dist, z: uz * dist)
}

func aimAtHeight(_ x: Double, _ y: Double, _ z: Double) -> XZ {
    let shift = DEPTH_PER_SCREEN_UNIT * y
    return XZ(x: x + CAM_UP.x * shift, z: z + CAM_UP.z * shift)
}

final class CityCamera {
    struct State {
        var zoom: Double
        var target: SIMD3<Double>
        var shake = 0.0
        var punch = 1.0
        var yaw = 0.0
        /// How high the camera stands, in radians off the ground, or nil for the fixed view's own (~33°).
        /// Set only by the highlight reel (Game/Highlights.swift), through `cutTo`, for a low angle.
        var pitch: Double? = nil
    }
    private final class Glide {
        var fromX = 0.0, fromZ = 0.0, toX = 0.0, toZ = 0.0, t = 0.0, dur = 0.0
        var track: (() -> XZ)?
        var hold = 0.0
        var next: (() -> Void)?
        var onArrive: (() -> Void)?
        var onLand: (() -> Void)?
    }
    var state: State
    var fit: () -> Double
    private var followMargin = 0.0
    private var glide: Glide?
    private var lead = XZ(x: 0, z: 0)
    private(set) var position = SIMD3<Double>()
    /// `position` with the shake left out: camera.js `steady`, for the taxi marker.
    private(set) var steadyPosition = SIMD3<Double>()
    private(set) var halfHeight = 1.0
    private(set) var aspect = 1.0
    /// The shake's own generator: the web draws from Math.random, which no trace reads.
    private var shakeRng = SystemRandomNumberGenerator()
    let near = 1.0, far = 1400.0

    init(aspect: Double, zoom: Double = 46, target: XZ = XZ(x: 0, z: 0), fit: @escaping () -> Double = { 1 }) {
        state = State(zoom: zoom, target: SIMD3(target.x, 0, target.z))
        self.fit = fit
        apply(aspect)
    }

    func viewZoom() -> Double { state.zoom * state.punch * fit() }

    private func stepLead(_ aim: FollowAim?, _ dt: Double, _ smoothing: Double, _ aspectRatio: Double) {
        let halfH = viewZoom()
        var want = aim.map { frameLead($0.x, $0.z, $0.gain, halfH * aspectRatio, halfH) } ?? XZ(x: 0, z: 0)
        let len = aim.map { hypot($0.x, $0.z) } ?? 0
        if let aim, len > 1e-6 && aim.speed > 0 && smoothing > 0 {
            let trail = aim.speed / smoothing
            want.x += aim.x / len * trail
            want.z += aim.z / len * trail
        }
        let k = 1 - exp(-dt * LEAD_RATE)
        lead.x += (want.x - lead.x) * k
        lead.z += (want.z - lead.z) * k
    }

    @discardableResult
    private func armGlide(_ toX: Double, _ toZ: Double, track: (() -> XZ)? = nil, hold: Double = 0, next: (() -> Void)? = nil,
                          onArrive: (() -> Void)? = nil, onLand: (() -> Void)? = nil) -> Double {
        let g = Glide()
        g.fromX = state.target.x; g.fromZ = state.target.z
        g.toX = clampD(toX, -HALF_SPAN_X, HALF_SPAN_X)
        g.toZ = clampD(toZ, -HALF_SPAN_Z, HALF_SPAN_Z)
        let dist = hypot(g.toX - g.fromX, g.toZ - g.fromZ)
        g.dur = dist < GLIDE_EPSILON ? 0 : clampD(dist / GLIDE_SPEED, GLIDE_MIN_TIME, GLIDE_MAX_TIME)
        g.track = track; g.hold = hold; g.next = next; g.onArrive = onArrive; g.onLand = onLand
        glide = g
        return dist
    }

    private func armChase(_ getTarget: @escaping () -> XZ, _ onArrive: (() -> Void)?) {
        let to = getTarget()
        armGlide(to.x, to.z, track: getTarget, onArrive: onArrive)
    }

    func apply(_ aspectRatio: Double) {
        aspect = aspectRatio
        halfHeight = viewZoom()
        var dir = VIEW_DIR
        if state.yaw != 0 {
            let c = cos(state.yaw), s = sin(state.yaw)
            dir = SIMD3(VIEW_DIR.x * c + VIEW_DIR.z * s, VIEW_DIR.y, -VIEW_DIR.x * s + VIEW_DIR.z * c)
        }
        if let pitch = state.pitch {
            let flat = cos(pitch) / hypot(dir.x, dir.z)
            dir = SIMD3(dir.x * flat, sin(pitch), dir.z * flat)
        }
        position = state.target + dir * CAMERA_DISTANCE
        steadyPosition = position
        if state.shake > 1e-3 {
            position.x += (Double.random(in: 0..<1, using: &shakeRng) * 2 - 1) * state.shake
            position.y += (Double.random(in: 0..<1, using: &shakeRng) * 2 - 1) * state.shake
            position.z += (Double.random(in: 0..<1, using: &shakeRng) * 2 - 1) * state.shake
        }
    }

    func resize(_ aspectRatio: Double) { apply(aspectRatio) }
    func update(_ aspectRatio: Double) { apply(aspectRatio) }

    /// three's `camera.lookAt(target)` and its inverse: the view matrix.
    var viewMatrix: simd_float4x4 {
        let z = simd_normalize(position - state.target)
        let x = simd_normalize(simd_cross(SIMD3<Double>(0, 1, 0), z))
        let y = simd_cross(z, x)
        let p = position
        return simd_float4x4(columns: (
            SIMD4(Float(x.x), Float(y.x), Float(z.x), 0),
            SIMD4(Float(x.y), Float(y.y), Float(z.y), 0),
            SIMD4(Float(x.z), Float(y.z), Float(z.z), 0),
            SIMD4(Float(-simd_dot(x, p)), Float(-simd_dot(y, p)), Float(-simd_dot(z, p)), 1)))
    }

    /// A world point in the frame: x and y in -1...1 (y up), as three's `Vector3.project`.
    func project(_ p: SIMD3<Double>) -> SIMD2<Double> { project(p, from: position) }

    /// The camera's right, up and back (toward the eye) axes in the world: what an offset measured on
    /// screen is made of under this orthographic camera (the edge pie, farepointers.js).
    func basis() -> (right: SIMD3<Double>, up: SIMD3<Double>, back: SIMD3<Double>) {
        let z = simd_normalize(position - state.target)
        let x = simd_normalize(simd_cross(SIMD3<Double>(0, 1, 0), z))
        return (x, simd_cross(z, x), z)
    }

    /// main.js `projectSteady`: through the camera as it would stand without the shake.
    func projectSteady(_ p: SIMD3<Double>) -> SIMD2<Double> { project(p, from: steadyPosition) }

    private func project(_ p: SIMD3<Double>, from position: SIMD3<Double>) -> SIMD2<Double> {
        let z = simd_normalize(position - state.target)
        let x = simd_normalize(simd_cross(SIMD3<Double>(0, 1, 0), z))
        let y = simd_cross(z, x)
        let d = p - position
        return SIMD2(simd_dot(d, x) / (halfHeight * aspect), simd_dot(d, y) / halfHeight)
    }

    /// A point on the ray through a point of the frame given in -1...1, and the way the camera looks
    /// (into the scene): what a tap's raycast needs under an orthographic camera.
    func ray(_ ndc: SIMD2<Double>) -> (point: SIMD3<Double>, look: SIMD3<Double>) {
        let z = simd_normalize(position - state.target)
        let x = simd_normalize(simd_cross(SIMD3<Double>(0, 1, 0), z))
        let y = simd_cross(z, x)
        return (position + x * (ndc.x * halfHeight * aspect) + y * (ndc.y * halfHeight), -z)
    }

    /// The ground point (y = 0) under a point of the frame given in -1...1.
    func ground(_ ndc: SIMD2<Double>) -> XZ {
        let z = simd_normalize(position - state.target)
        let x = simd_normalize(simd_cross(SIMD3<Double>(0, 1, 0), z))
        let y = simd_cross(z, x)
        let o = position + x * (ndc.x * halfHeight * aspect) + y * (ndc.y * halfHeight)
        let t = o.y / z.y
        let g = o - z * t
        return XZ(x: g.x, z: g.z)
    }

    func cutTo(_ x: Double, _ z: Double, _ zoom: Double, _ yaw: Double, _ aspectRatio: Double) {
        cutTo(x, z, zoom, yaw, aspectRatio, pitch: nil)
    }
    func cutTo(_ x: Double, _ z: Double, _ zoom: Double, _ yaw: Double, _ aspectRatio: Double, pitch: Double?) {
        glide = nil
        state.pitch = pitch
        state.target = SIMD3(x, 0, z)
        state.zoom = zoom
        state.yaw = yaw
        apply(aspectRatio)
    }

    @discardableResult
    func punchZoom(_ on: Bool, _ dt: Double, _ aspectRatio: Double) -> Bool {
        let want = on ? LOCO_PUNCH : 1
        if abs(want - state.punch) < PUNCH_EPSILON { state.punch = want; return false }
        let rate = on ? PUNCH_IN_RATE : PUNCH_OUT_RATE
        state.punch += (want - state.punch) * (1 - exp(-dt * rate))
        apply(aspectRatio)
        return true
    }

    func kickShake(_ amplitude: Double) { state.shake = max(state.shake, amplitude) }

    func updateShake(_ dt: Double, _ aspectRatio: Double) {
        if state.shake <= 1e-3 { return }
        state.shake *= exp(-dt * 5)
        if state.shake < 0.01 { state.shake = 0 }
        apply(aspectRatio)
    }

    func followXZ(_ x: Double, _ z: Double, _ dt: Double, _ smoothing: Double = 3.2, _ aspectRatio: Double, _ aim: FollowAim? = nil) {
        glide = nil
        stepLead(aim, dt, smoothing, aspectRatio)
        let t = 1 - exp(-dt * smoothing)
        state.target.x += (x + lead.x - state.target.x) * t
        state.target.z += (z + lead.z - state.target.z) * t
        state.target.x = clampD(state.target.x, -HALF_SPAN_X - followMargin, HALF_SPAN_X + followMargin)
        state.target.z = clampD(state.target.z, -HALF_SPAN_Z - followMargin, HALF_SPAN_Z + followMargin)
        apply(aspectRatio)
    }

    func setFollowMargin(_ m: Double) { followMargin = max(0, m) }

    func focusOn(_ x: Double, _ z: Double, _ targetZoom: Double, _ dt: Double, _ aspectRatio: Double, _ smoothing: Double = 2.4) {
        glide = nil
        let t = 1 - exp(-dt * smoothing)
        state.target.x += (x - state.target.x) * t
        state.target.z += (z - state.target.z) * t
        state.zoom += (targetZoom - state.zoom) * t
        apply(aspectRatio)
    }

    func easeZoom(_ targetZoom: Double, _ dt: Double, _ aspectRatio: Double, _ smoothing: Double = 3) {
        state.zoom += (targetZoom - state.zoom) * (1 - exp(-dt * smoothing))
        apply(aspectRatio)
    }

    func glideTo(_ x: Double, _ z: Double) { if armGlide(x, z) < GLIDE_EPSILON { glide = nil } }

    func peekAt(_ x: Double, _ z: Double, _ getReturn: @escaping () -> XZ, _ onArrive: (() -> Void)?, onLook: (() -> Void)? = nil, hold: Double = PEEK_HOLD) {
        armGlide(x, z, hold: hold, next: { [unowned self] in self.armChase(getReturn, onArrive) }, onLand: onLook)
    }

    func chaseTo(_ getTarget: @escaping () -> XZ, _ onArrive: (() -> Void)?) { armChase(getTarget, onArrive) }
    func cancelGlide() { glide = nil }
    var isGliding: Bool { glide != nil }
    func leadOffset() -> XZ { lead }

    @discardableResult
    func updateGlide(_ dt: Double, _ aspectRatio: Double) -> Bool {
        guard let g = glide else { return false }
        if g.t < g.dur {
            g.t = min(g.t + dt, g.dur)
            if let track = g.track {
                let to = track()
                g.toX = clampD(to.x, -HALF_SPAN_X, HALF_SPAN_X)
                g.toZ = clampD(to.z, -HALF_SPAN_Z, HALF_SPAN_Z)
            }
            let e = smootherstep(g.t / g.dur)
            state.target.x = g.fromX + (g.toX - g.fromX) * e
            state.target.z = g.fromZ + (g.toZ - g.fromZ) * e
            apply(aspectRatio)
            if g.t < g.dur || g.hold > 0 { return true }
        }
        if let landed = g.onLand { g.onLand = nil; landed() }
        if g.hold > 0 {
            g.hold -= dt
            if let track = g.track {
                let to = track()
                state.target.x = clampD(to.x, -HALF_SPAN_X, HALF_SPAN_X)
                state.target.z = clampD(to.z, -HALF_SPAN_Z, HALF_SPAN_Z)
                apply(aspectRatio)
            }
            return true
        }
        let next = g.next, onArrive = g.onArrive
        glide = nil
        if let next { next() } else { onArrive?() }
        return true
    }
}
