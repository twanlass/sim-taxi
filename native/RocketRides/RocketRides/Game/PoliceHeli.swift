import Foundation
import simd

// game/policeheli.js: the police helicopter, a getaway's eye in the sky. It flies in once the taxi
// has made its first checkpoint, sits behind and above the cab with its searchlight on it for the
// rest of the run to the drop-off, then hangs over the robber on the corner through the arrest and
// follows the car that takes them away, before peeling off and leaving the island the way it came.
//
// **Cinematic, on purpose.** Nothing reads it: the cops do not route off it, the taxi cannot be
// lost to it or caught by it, and nothing collides with it.
//
// **The light is faked.** A real spot light would be one more light in every lit material's program
// key and would light straight through every tower. So the beam is two additive meshes in the
// headlight-cone recipe: a cone from the lamp to the ground ('heliBeam') and a pool on the ground
// where it lands ('heliPool'). A third, normally blended ('heliShade'), darkens a ring round the
// pool in daylight, which is what lets the pool read against a sunlit street at all.
//
// It flies at the rooftop chopper's `CRUISE_ALT`, the one altitude that clears every tower and
// stays under the aeroplane; the rooftop chopper holds off starting a visit while this one is up.
//
// Constants carry the web's names behind `PH_` (Swift globals clash across files).

// game/chopper.js: `CRUISE_ALT`, `ROTOR_FLIGHT`, `WEST_MARGIN`, `heading`. (The ambient set's
// Chopper.swift has them as CHOPPER_CRUISE_ALT / ROTOR_FLIGHT / WEST_MARGIN / chopperHeading; these
// are private copies so this file stands alone until the two meet.)
private let PH_CRUISE_ALT = 22.0
private let PH_ROTOR_FLIGHT = 28.0      // rad/s
private let PH_WEST_MARGIN = 6.0
/// World forward for a heading: yaw 0 points down +X.
private func phHeading(_ yaw: Double) -> XZ { XZ(x: cos(yaw), z: -sin(yaw)) }
// geometry/helicopter.js `SEARCHLIGHT`: where the lamp hangs under the nose, in the machine's frame.
private let PH_SEARCHLIGHT = SIMD3<Double>(1.75, -0.78, 0)
// geometry/helicopter.js: the rotor discs' own alpha and the lamp halos'.
private let PH_DISC_ALPHA = 0.05
private let PH_TAIL_DISC_ALPHA = 0.1
private let PH_HALO_ALPHA = 0.33

// --- Flight ---------------------------------------------------------------------------------
private let PH_ALT = PH_CRUISE_ALT
/// How far out it starts, from whatever it is coming for: off the island on any framing.
private let PH_ENTRY_DIST = 110.0
/// Where it can be seen: solid inside the first, gone beyond the second, from the map's middle.
private let PH_FADE = (72.0, 102.0)
/// Where it holds station relative to the thing it is watching: behind it along its heading, and
/// toward the camera. The camera sees height as up-screen (0.84 of a unit per unit), so a machine
/// straight over the taxi would sit 18 units up-screen of it; pulling it 9 toward the lens brings it
/// down about 5 of those, and the beam reads as coming *down* onto the cab.
private let PH_TRAIL = 6.0
private let PH_TOWARD_CAMERA = 9.0
/// `new THREE.Vector2(VIEW_DIR.x, VIEW_DIR.z).normalize()` (three multiplies by 1 / length).
private let PH_CAM_GROUND: XZ = {
    let inv = 1 / sqrt(VIEW_DIR.x * VIEW_DIR.x + VIEW_DIR.z * VIEW_DIR.z)
    return XZ(x: VIEW_DIR.x * inv, z: VIEW_DIR.z * inv)
}()
/// Over a robber: a slow circle about the station rather than parked dead still.
private let PH_ORBIT_R = 3.0
private let PH_ORBIT_RATE = 0.3            // rad/s
/// Speed. A boosting taxi tops out near 31 u/s, so the ceiling has to sit over that; the gain makes
/// the lag (it closes a gap at 0.9 of its length per second).
private let PH_MAX_SPEED = 36.0
private let PH_GAIN = 0.9
private let PH_ACCEL = 15.0
private let PH_LEAVE_SPEED = 26.0
/// Attitude off acceleration: a lean into the turn and the nose down into a climb of speed.
private let PH_ROLL_GAIN = 0.035
private let PH_PITCH_GAIN = 0.03
private let PH_PITCH_SPEED = 0.006         // and nose-down with speed, as the rooftop chopper cruises
private let PH_ATTITUDE_MAX = 0.45
private let PH_ATTITUDE_EASE = 3.0
private let PH_TURN_RATE = 1.6             // rad/s
/// A roof goose's squawk (`stun`): how far it drops, how fast it turns round on itself, how hard it
/// rocks, and the seconds over which the last of it goes.
private let PH_REEL_DROP = 3.5
private let PH_REEL_SPIN = 4.2             // rad/s
private let PH_REEL_ROLL = 0.5
private let PH_REEL_EASE = 0.8
/// The jitter every hovering helicopter has. Two sines a channel: (amplitude, rate, phase).
private let PH_WOBBLE_ROLL = [(0.05, 1.5, 0.0), (0.025, 2.7, 1.3)]
private let PH_WOBBLE_PITCH = [(0.03, 1.1, 0.5), (0.016, 2.4, 2.0)]
private let PH_WOBBLE_YAW = [(0.04, 0.8, 1.7), (0.02, 1.9, 0.2)]

// --- The searchlight ------------------------------------------------------------------------
/// The pool's radius on the ground. The taxi is four units long.
private let PH_SPOT_R = 3.2
/// How briskly the operator keeps the light on the target.
private let PH_AIM_RATE = 4.5
/// And the hand on it: a slow drift of the pool about its aim point, in units.
private let PH_AIM_WOBBLE = [(0.45, 0.9, 0.0), (0.25, 2.1, 1.2)]
/// It switches on once the machine is this near the thing it is looking for (horizontally).
private let PH_LIGHT_RANGE = 45.0
private let PH_LIGHT_EASE = 2.5            // per second
/// Above the pavement, so the pool sits over the kerb rather than under it.
private let PH_POOL_LIFT = 0.32
/// Day and night, the soft light (LOOKS.soft; `?helispot=classic` is not the default path). At night
/// the beam and pool carry the scene on their own; in full sun an additive light is a few percent
/// on a bright street, so the beam is driven harder and the ring round the pool is darkened. The
/// daylight values were cut a further 20% (beam 0.45, pool 0.62, shade 0.28 before).
private let PH_BEAM = (day: 0.36, night: 0.24)
private let PH_POOL = (day: 0.5, night: 0.55)
private let PH_SHADE = (day: 0.22, night: 0.08)
private let PH_POOL_SPREAD = 1.3
private let PH_SHADE_SCALE = 2.4

// --- Rotor / tail lamps ---------------------------------------------------------------------
private let PH_TAIL_RATIO = 4.6
/// Red, red, blue, blue: each lamp double-flashes, and the two take turns, once a cycle (seconds
/// into the cycle). A double flash because a single slow blink is an aircraft's anti-collision
/// light and this one has to say *police*; well short of the cruiser's 11-a-second strobe.
private let PH_TAIL_CYCLE = 1.2
private let PH_TAIL_FLASHES_RED = [(0.0, 0.09), (0.17, 0.26)]
private let PH_TAIL_FLASHES_BLUE = [(0.6, 0.69), (0.77, 0.86)]
private func phFlashing(_ list: [(Double, Double)], _ t: Double) -> Bool { list.contains { t >= $0.0 && t < $0.1 } }

private func phClamp(_ v: Double, _ lo: Double, _ hi: Double) -> Double { min(hi, max(lo, v)) }
private func phWrapAngle(_ a: Double) -> Double { atan2(sin(a), cos(a)) }
private func phRamp(_ v: Double, _ one: Double, _ zero: Double) -> Double { phClamp((v - zero) / (one - zero), 0, 1) }
private func phLerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }
private func phWaves(_ list: [(Double, Double, Double)], _ t: Double) -> Double {
    var sum = 0.0
    for (a, rate, phase) in list { sum = sum + a * sin(t * rate + phase) }
    return sum
}

/// three's `Quaternion.setFromEuler` for the two orders this file writes.
private func phQuat(_ x: Double, _ y: Double, _ z: Double, _ order: String) -> SIMD4<Double> {
    let c1 = cos(x / 2), c2 = cos(y / 2), c3 = cos(z / 2)
    let s1 = sin(x / 2), s2 = sin(y / 2), s3 = sin(z / 2)
    if order == "YXZ" {
        return SIMD4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 - s1 * s2 * c3, c1 * c2 * c3 + s1 * s2 * s3)
    }
    return SIMD4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
}

/// What the helicopter is given to watch: `{ x, z, yaw?, moving? }`.
struct PoliceHeliTarget {
    var x: Double, z: Double
    var yaw: Double? = nil
    var moving = false
}

/// One posed node: three's position, quaternion (x, y, z, w) and scale.
struct PoliceHeliNode {
    var position = SIMD3<Double>(0, 0, 0)
    var quaternion = SIMD4<Double>(0, 0, 0, 1)
    var scale = SIMD3<Double>(1, 1, 1)
}

final class PoliceHeli {
    struct State {
        var mode = "away"               // 'away' | 'track' | 'out'
        var sorties = 0
        var t = 0.0
        var x = 0.0, y = PH_ALT, z = 0.0
        var vx = 0.0, vz = 0.0
        var yaw = 0.0, roll = 0.0, pitch = 0.0
        var rotor = 0.0
        var fade = 0.0
        var light = 0.0                 // the searchlight, 0..1
        var aim = XZ(x: 0, z: 0)
        var stun = 0.0                  // s it is still reeling for (`stun`)
        var dip = 0.0                   // and how far that has it below its station
        var seen: XZ? = nil             // what it was last given to watch, for the tools
    }
    private(set) var state = State()
    private let rng: Rng
    private let groundY: (Double, Double) -> Double
    /// util/geo.js `lampOverSnow()`: 1, or down to SNOW_LAMP (0.3) as a Snow Day's snow comes in.
    /// The additive beam and pool take it; the shade keeps its strength.
    private let lampOverSnow: () -> Double
    /// city/westedge.js `WEST_CLEAR_X`: the x east of which nothing taller than the city's ceiling
    /// stands. `-infinity` on the default (small) city, which has no west edge, so both of the
    /// branches that read it are inert there.
    private let WEST_CLEAR_X: Double
    private var dark = 0.0

    // --- what the web writes to its meshes each frame ------------------------------------------
    /// 'policeHelicopter': the machine. Its Euler is `(roll, yaw, pitch)` in BODY_EULER_ORDER 'YXZ'.
    private(set) var groupVisible = false
    private(set) var group = PoliceHeliNode()
    /// 'policeHelicopter-main-hub' `rotation.y` and 'policeHelicopter-tail-hub' `rotation.z`.
    private(set) var mainHubRotationY = 0.0
    private(set) var tailHubRotationZ = 0.0
    /// `setFade`: one opacity for the whole machine (body, both blades, lens, lamp cores).
    private(set) var heliFade = 1.0
    /// `setRotorBlur(1)` and `setFade`: the two discs' material opacity.
    private(set) var mainDiscOpacity = PH_DISC_ALPHA
    private(set) var tailDiscOpacity = PH_TAIL_DISC_ALPHA
    /// The lamp halos' (tail glows') opacity: HALO_ALPHA x fade.
    private(set) var haloOpacity = PH_HALO_ALPHA
    /// `setTailLights`: the red and blue tail lamp holders' `visible` (lit and fade > 0.35).
    private(set) var tailLampVisible = [false, false]
    /// `setSearchlight`: the lens's uniform scale, max(1e-3, light).
    private(set) var lensScale = 1.0
    /// 'heliSearchlight': the group of beam, pool and shade.
    private(set) var lightVisible = false
    private(set) var beam = PoliceHeliNode()
    private(set) var pool = PoliceHeliNode()
    private(set) var shade = PoliceHeliNode()
    /// The three materials' `uStrength` uniform (`uColor` is PALETTE.headlightBeam #FFE2A6 on
    /// the beam and pool; the shade ignores it). All three are transparent, depthWrite off; beam and
    /// pool additive (renderOrder 2), shade normal blending (renderOrder 1); the beam is double-sided
    /// and never frustum-culled. Written every frame the light is visible:
    ///   beam  = lerp(0.36, 0.24, dark) * light * fade * lampOverSnow()
    ///   pool  = lerp(0.5, 0.55, dark) * light * fade * lampOverSnow()
    ///   shade = lerp(0.22, 0.08, dark) * light * fade
    /// Shaders (display space, ungraded: each writes its numbers to the canvas as they stand):
    ///   beam:  `along` is a vertex attribute, 0 at the lamp and 1 at the mouth (the cone's local x);
    ///          facing = abs(normalize(viewNormal).z);
    ///          a = smoothstep(0, 0.12, along) * (1 - 0.45 * along) * facing * facing;
    ///          rgb = uColor * a * uStrength (additive).
    ///   pool:  r = length(position.xy) of the unit disc (0 middle, 1 rim, the rim being
    ///          SPOT_R * 1.3 out); a = 1 - smoothstep(0.3, 1, r);
    ///          rgb = uColor * a * a * (3 - 2 * a) * uStrength (additive).
    ///   shade: r = length(position.xy) * 2.4; a = smoothstep(0.75, 1.4, r) * (1 - smoothstep(1.4, 2.4, r));
    ///          rgb = (0.02, 0.03, 0.06), alpha = a * uStrength (normal blending).
    private(set) var beamStrength = 0.0
    private(set) var poolStrength = 0.0
    private(set) var shadeStrength = 0.0

    /// - Parameters:
    ///   - rng: `makeRng(runSeed + 457)`: which side it comes in from.
    ///   - groundY: `(x, z) => y` of the road surface there (the bridges are not at 0).
    ///   - westClearX: Data/story.json `policeheli.WEST_CLEAR_X` (null there is `-infinity`).
    init(rng: Rng, groundY: @escaping (Double, Double) -> Double = { _, _ in 0 },
         lampOverSnow: @escaping () -> Double = { 1 }, westClearX: Double = -.infinity) {
        self.rng = rng
        self.groundY = groundY
        self.lampOverSnow = lampOverSnow
        WEST_CLEAR_X = westClearX
        // `heli.group.rotation.order = BODY_EULER_ORDER`; the tail lamps are marked emissive at the
        // cruisers' own 'siren' intensity (LOOK: bloom kind 'siren', 4.2, on the two lamp cores).
    }

    private func begin(_ target: PoliceHeliTarget) {
        // In from the far side of the city rather than from the camera's: a machine arriving from
        // up-screen is seen arriving, one from behind the lens appears out of the bottom of the
        // frame already overhead.
        var away = atan2(-PH_CAM_GROUND.z, -PH_CAM_GROUND.x) + rng.range(-0.9, 0.9)
        // Not in over the high rises past the west ring road, whose far column stands well above
        // `ALT`: swing a westerly entry round to the northerly one that just clears it.
        let minCos = (WEST_CLEAR_X + PH_WEST_MARGIN - target.x) / PH_ENTRY_DIST
        if cos(away) < minCos && minCos > -1 { away = -acos(min(1, minCos)) }
        state.x = target.x + cos(away) * PH_ENTRY_DIST
        state.z = target.z + sin(away) * PH_ENTRY_DIST
        state.y = PH_ALT
        let toward = atan2(-(target.z - state.z), target.x - state.x)
        state.yaw = toward
        let f = phHeading(toward)
        state.vx = f.x * PH_MAX_SPEED * 0.8
        state.vz = f.z * PH_MAX_SPEED * 0.8
        state.roll = 0
        state.pitch = 0
        state.light = 0
        state.aim = XZ(x: target.x, z: target.z)
        state.mode = "track"
        state.sorties += 1
        groupVisible = true
    }

    /// Where it wants to be, for a target.
    private func station(_ target: PoliceHeliTarget) -> XZ {
        var x = target.x + PH_CAM_GROUND.x * PH_TOWARD_CAMERA
        var z = target.z + PH_CAM_GROUND.z * PH_TOWARD_CAMERA
        if let yaw = target.yaw, target.moving {
            let f = phHeading(yaw)
            x -= f.x * PH_TRAIL
            z -= f.z * PH_TRAIL
        } else {
            x += cos(state.t * PH_ORBIT_RATE) * PH_ORBIT_R
            z += sin(state.t * PH_ORBIT_RATE) * PH_ORBIT_R
        }
        return XZ(x: x, z: z)
    }

    private func fly(_ dt: Double, _ wantVx: Double, _ wantVz: Double, _ wantYaw: Double) {
        let vx0 = state.vx
        let vz0 = state.vz
        state.vx += phClamp(wantVx - state.vx, -PH_ACCEL * dt, PH_ACCEL * dt)
        state.vz += phClamp(wantVz - state.vz, -PH_ACCEL * dt, PH_ACCEL * dt)
        state.x += state.vx * dt
        state.z += state.vz * dt

        let speed = jsHypot(state.vx, state.vz)
        let turn = phClamp(phWrapAngle(wantYaw - state.yaw), -PH_TURN_RATE * dt, PH_TURN_RATE * dt)
        state.yaw = phWrapAngle(state.yaw + turn)

        // Lean into the acceleration, in the machine's own frame. Right is local +Z, which
        // `BODY_EULER_ORDER`'s roll tips the mast toward.
        let ax = dt > 0 ? (state.vx - vx0) / dt : 0
        let az = dt > 0 ? (state.vz - vz0) / dt : 0
        let f = phHeading(state.yaw)
        let fwd = ax * f.x + az * f.z
        let right = ax * sin(state.yaw) + az * cos(state.yaw)
        let k = 1 - exp(-dt * PH_ATTITUDE_EASE)
        let wantRoll = phClamp(right * PH_ROLL_GAIN, -PH_ATTITUDE_MAX, PH_ATTITUDE_MAX)
        let wantPitch = phClamp(-fwd * PH_PITCH_GAIN - speed * PH_PITCH_SPEED, -PH_ATTITUDE_MAX, PH_ATTITUDE_MAX)
        state.roll += (wantRoll - state.roll) * k
        state.pitch += (wantPitch - state.pitch) * k
    }

    private func updateTrack(_ dt: Double, _ target: PoliceHeliTarget) {
        if state.stun > 0 {
            // Nobody flying it: it drifts to a stop turning round on itself, and the light goes out.
            fly(dt, state.vx * 0.2, state.vz * 0.2, state.yaw)
            state.yaw = phWrapAngle(state.yaw + PH_REEL_SPIN * min(1, state.stun / PH_REEL_EASE) * dt)
            state.light = max(0, state.light - 9 * dt)
            return
        }
        let at = station(target)
        let dx = at.x - state.x
        let dz = at.z - state.z
        let dist = jsHypot(dx, dz)
        let v = min(PH_MAX_SPEED, dist * PH_GAIN)
        let wantVx = dist > 1e-6 ? (dx / dist) * v : 0
        let wantVz = dist > 1e-6 ? (dz / dist) * v : 0
        // Nose down the way it is going while it is going somewhere; turned toward what it is
        // watching once it is holding station over it (the pedal turn that says *helicopter*).
        let speed = jsHypot(state.vx, state.vz)
        let travel = atan2(-state.vz, state.vx)
        let look = atan2(-(target.z - state.z), target.x - state.x)
        fly(dt, wantVx, wantVz, speed > 6 ? travel : look)

        // The light: on once it is near enough to have found what it is looking for.
        let near = jsHypot(target.x - state.x, target.z - state.z) < PH_LIGHT_RANGE
        state.light = phClamp(state.light + (near ? 1 : -1) * PH_LIGHT_EASE * dt, 0, 1)
        let kAim = 1 - exp(-dt * PH_AIM_RATE)
        state.aim.x += (target.x - state.aim.x) * kAim
        state.aim.z += (target.z - state.aim.z) * kAim
    }

    private func updateOut(_ dt: Double) {
        // Away from the middle of the island, accelerating, turning onto it as it goes.
        let h = jsHypot(state.x, state.z)
        let r = h == 0 ? 1 : h
        var ox = state.x / r
        var oz = state.z / r
        // North or south rather than west, past the high rises (see `begin`).
        if WEST_CLEAR_X > -.infinity && ox < 0 {
            ox = 0
            oz = oz < 0 ? -1 : 1
        }
        fly(dt, ox * PH_LEAVE_SPEED, oz * PH_LEAVE_SPEED, atan2(-state.vz, state.vx))
        state.light = phClamp(state.light - PH_LIGHT_EASE * dt, 0, 1)
        if state.fade <= 0 && r > PH_FADE.1 {
            state.mode = "away"
            groupVisible = false
            lightVisible = false
        }
    }

    /// geometry/helicopter.js `paintDiscs`.
    private func paintDiscs(_ red: Bool, _ blue: Bool) {
        mainDiscOpacity = PH_DISC_ALPHA * 1 * heliFade
        tailDiscOpacity = PH_TAIL_DISC_ALPHA * 1 * heliFade
        tailLampVisible = [red && heliFade > 0.35, blue && heliFade > 0.35]
    }

    private func poseHeli() {
        let reel = min(1, state.stun / PH_REEL_EASE)
        group.position = SIMD3(state.x, state.y - state.dip, state.z)
        group.quaternion = phQuat(state.roll + phWaves(PH_WOBBLE_ROLL, state.t) + PH_REEL_ROLL * reel * sin(state.t * 9),
                                  state.yaw + phWaves(PH_WOBBLE_YAW, state.t),
                                  state.pitch + phWaves(PH_WOBBLE_PITCH, state.t) + PH_REEL_ROLL * 0.6 * reel * sin(state.t * 7.3 + 1), "YXZ")
        mainHubRotationY = state.rotor
        tailHubRotationZ = state.rotor * PH_TAIL_RATIO
        // setRotorBlur(1): a blur is a function of rotor speed, and this one never idles.
        let cycle = state.t.truncatingRemainder(dividingBy: PH_TAIL_CYCLE)
        let red = phFlashing(PH_TAIL_FLASHES_RED, cycle), blue = phFlashing(PH_TAIL_FLASHES_BLUE, cycle)
        // setFade(state.fade)
        heliFade = state.fade
        haloOpacity = PH_HALO_ALPHA * heliFade
        paintDiscs(red, blue)
        // setSearchlight(state.light)
        lensScale = max(1e-3, state.light)
    }

    private func poseLight() {
        let level = state.light * state.fade
        lightVisible = level > 0.001
        if !lightVisible { return }
        // `heli.group.updateMatrixWorld(); heli.group.localToWorld(lamp)`: three composes the matrix
        // from the quaternion and applies it, in this order of operations.
        let lx = PH_SEARCHLIGHT.x, ly = PH_SEARCHLIGHT.y - 0.06, lz = PH_SEARCHLIGHT.z
        let q = group.quaternion
        let x2 = q.x + q.x, y2 = q.y + q.y, z2 = q.z + q.z
        let xx = q.x * x2, xy = q.x * y2, xz = q.x * z2
        let yy = q.y * y2, yz = q.y * z2, zz = q.z * z2
        let wx = q.w * x2, wy = q.w * y2, wz = q.w * z2
        let e0 = 1 - (yy + zz), e1 = xy + wz, e2 = xz - wy
        let e4 = xy - wz, e5 = 1 - (xx + zz), e6 = yz + wx
        let e8 = xz + wy, e9 = yz - wx, e10 = 1 - (xx + yy)
        let lamp = SIMD3(e0 * lx + e4 * ly + e8 * lz + group.position.x,
                         e1 * lx + e5 * ly + e9 * lz + group.position.y,
                         e2 * lx + e6 * ly + e10 * lz + group.position.z)

        let ax = state.aim.x + phWaves(PH_AIM_WOBBLE, state.t)
        let az = state.aim.z + phWaves(PH_AIM_WOBBLE, state.t + 7.3)
        let gy = groundY(ax, az) + PH_POOL_LIFT
        var dir = SIMD3(ax - lamp.x, gy - lamp.y, az - lamp.z)
        let len = sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z)
        let inv = 1 / len
        dir = SIMD3(dir.x * inv, dir.y * inv, dir.z * inv)
        beam.position = lamp
        // `quaternion.setFromUnitVectors((1, 0, 0), dir)`.
        var r = dir.x + 1
        var bq: SIMD4<Double>
        if r < 1e-8 {
            r = 0
            bq = SIMD4(-0, 1, 0, r)
        } else {
            bq = SIMD4(0 * dir.z - 0 * dir.y, 0 * dir.x - 1 * dir.z, 1 * dir.y - 0 * dir.x, r)
        }
        let l = sqrt(bq.x * bq.x + bq.y * bq.y + bq.z * bq.z + bq.w * bq.w)
        if l == 0 { bq = SIMD4(0, 0, 0, 1) } else { let il = 1 / l; bq = SIMD4(bq.x * il, bq.y * il, bq.z * il, bq.w * il) }
        beam.quaternion = bq
        beam.scale = SIMD3(len, PH_SPOT_R, PH_SPOT_R)

        // The pool, stretched along the beam's horizontal run by how far off vertical it comes in.
        let h = jsHypot(dir.x, dir.z)
        let stretch = 1 / max(0.35, -dir.y)
        let yaw = h > 1e-4 ? atan2(-dir.z, dir.x) : 0
        // 'YXZ' is Ry·Rx: laid flat first, then turned about the vertical, so the circle's local X
        // (the axis the stretch below scales) ends up along the beam's heading.
        let dq = phQuat(-Double.pi / 2, yaw, 0, "YXZ")
        pool.position = SIMD3(ax, gy, az)
        pool.quaternion = dq
        shade.position = SIMD3(ax, gy, az)
        shade.quaternion = dq
        pool.scale = SIMD3(PH_SPOT_R * PH_POOL_SPREAD * stretch, PH_SPOT_R * PH_POOL_SPREAD, 1)
        shade.scale = SIMD3(PH_SPOT_R * stretch * PH_SHADE_SCALE, PH_SPOT_R * PH_SHADE_SCALE, 1)

        // Additive, so a third of it over snow (`lampOverSnow`); the shade darkens and keeps its strength.
        beamStrength = phLerp(PH_BEAM.day, PH_BEAM.night, dark) * level * lampOverSnow()
        poolStrength = phLerp(PH_POOL.day, PH_POOL.night, dark) * level * lampOverSnow()
        shadeStrength = phLerp(PH_SHADE.day, PH_SHADE.night, dark) * level
    }

    /// - Parameters:
    ///   - target: what to watch this frame, or nil to go home.
    ///   - dark: 0 (noon) .. 1 (night), for the light's strength.
    func update(_ dt: Double, _ target: PoliceHeliTarget?, dark d: Double = 0) {
        dark = phClamp(d, 0, 1)
        state.seen = target.map { XZ(x: $0.x, z: $0.z) }
        if state.mode == "away" {
            guard let target else { return }
            begin(target)
        } else if state.mode == "out" && target != nil {
            state.mode = "track"
        }
        state.t += dt
        state.stun = max(0, state.stun - dt)
        state.dip += ((state.stun > 0.4 ? PH_REEL_DROP : 0) - state.dip) * (1 - exp(-dt * 3.5))
        state.rotor += PH_ROTOR_FLIGHT * dt

        if state.mode == "track" {
            if let target { updateTrack(dt, target) } else { state.mode = "out" }
        }
        if state.mode == "out" { updateOut(dt) }
        if state.mode == "away" { return }

        state.fade = phRamp(jsHypot(state.x, state.z), PH_FADE.0, PH_FADE.1)
        poseHeli()
        poseLight()
    }

    /// What the roof goose does to it (game/goose.js): `seconds` of reeling, only while it is watching.
    func stun(_ seconds: Double) { if state.mode == "track" { state.stun = max(state.stun, seconds) } }

    /// Up, or on its way in or out.
    func busy() -> Bool { state.mode != "away" }

    /// 0..1 how loud the rotor is from `(x, z)`: the listener is the taxi.
    func loudness(_ x: Double, _ z: Double) -> Double {
        if state.mode == "away" { return 0 }
        let d = jsHypot(state.x - x, state.z - z)
        return state.fade * (0.3 + 0.7 * phRamp(d, 20, 80))
    }

    /// The web's nodes are named in game/policeheli.js. The kit bakes each transparent material at
    /// its own alpha (the discs at DISC_ALPHA / TAIL_DISC_ALPHA, the glows at HALO_ALPHA), so every
    /// opacity written here is the multiplier on that: the machine's fade.
    func pose(kit: Kit) {
        func q(_ v: SIMD4<Double>) -> simd_quatf { simd_quatf(ix: Float(v.x), iy: Float(v.y), iz: Float(v.z), r: Float(v.w)) }
        func put(_ node: KitNode, _ n: PoliceHeliNode) {
            node.setPosition(n.position.x, n.position.y, n.position.z)
            node.quaternion = q(n.quaternion)
            node.scale = SIMD3(Float(n.scale.x), Float(n.scale.y), Float(n.scale.z))
        }
        if let g = kit.node("policeHelicopter") {
            g.visible = groupVisible
            g.setPosition(group.position.x, group.position.y, group.position.z)
            g.quaternion = q(group.quaternion)
            let fade = Float(heliFade)
            kit.node("policeHelicopter-body", under: g)?.opacity = fade
            if let hub = kit.node("policeHelicopter-main-hub", under: g) {
                hub.setEuler(0, mainHubRotationY, 0)
                kit.node("policeHelicopter-main-blade", under: hub)?.opacity = fade
                kit.node("policeHelicopter-main-disc", under: hub)?.opacity = fade     // blur is 1
            }
            if let hub = kit.node("policeHelicopter-tail-hub", under: g) {
                hub.setEuler(0, 0, tailHubRotationZ)
                kit.node("policeHelicopter-tail-blade", under: hub)?.opacity = fade
                kit.node("policeHelicopter-tail-disc", under: hub)?.opacity = fade
            }
            // The civil beacon is built on this machine too and never lit (`setBeacon` is not called).
            kit.node("policeHelicopter-beacon", under: g)?.visible = false
            if let lens = kit.node("policeHelicopter-lens", under: g) {
                lens.setScale(lensScale)
                lens.opacity = fade
            }
            for (k, side) in ["red", "blue"].enumerated() {
                guard let holder = kit.node("policeHelicopter-tail-lamp-\(side)", under: g) else { continue }
                holder.visible = tailLampVisible[k]
                kit.node("policeHelicopter-tail-lamp-\(side)-core", under: holder)?.opacity = fade
                kit.node("policeHelicopter-tail-lamp-\(side)-glow", under: holder)?.opacity = fade
            }
        }
        if let light = kit.node("heliSearchlight") {
            light.visible = lightVisible
            if !lightVisible { return }
            // The three shaders (the renderer's `Effect.heliBeam`, `.heliPool`, `.heliShade`, the
            // soft look), each with its `uColor` and `uStrength` (see `beamStrength`).
            func paint(_ n: KitNode, _ kind: ShaderFX.Kind, _ strength: Double) {
                n.shade = ShaderFX.EFFECT
                n.params[0] = SIMD4(kind.rawValue, 0, 0, 0)
                n.params[1] = SIMD4(LTrain.beamColor, Float(strength))
            }
            if let n = kit.node("heliBeam", under: light) { put(n, beam); paint(n, .heliBeam, beamStrength) }
            if let n = kit.node("heliPool", under: light) { put(n, pool); paint(n, .heliPool, poolStrength) }
            if let n = kit.node("heliShade", under: light) { put(n, shade); paint(n, .heliShade, shadeStrength) }
        }
    }
}

/// main.js `heliTarget(dt)` (L3139): what the helicopter is watching this frame, or nil to send it
/// home. Glue, ported here because it is self-contained; everything it reads comes in as a closure.
///
///   - no robbery layer, or the run is over: nil.
///   - a robbery running: nil until the alarm is raised, then nil until the riding robber has made
///     `HELI_FROM_CHECKPOINT` (1) checkpoints (or has none to make), then the taxi
///     `{ x, z, yaw, moving: v > 1 }`.
///   - the arrest (the robbery is no longer active): the robber's figure on the kerb `{ x, z }`; else
///     the cop car they are being put in, which starts a `HELI_TAIL_SECONDS` (6 s) tail; else, on the
///     scene's first frames while they are still climbing out, the junction (phase 'converge' only).
///   - the tail: that car `{ x, z, yaw, moving: v > 1 }` until its 6 s run out, it crashes, or it
///     leaves the police fleet.
final class PoliceHeliSpotter {
    static let HELI_FROM_CHECKPOINT = 1
    static let HELI_TAIL_SECONDS = 6.0
    struct Car { var x: Double, z: Double, yaw: Double, v: Double, crashed: Bool }
    struct Inputs {
        /// `!robbery || fares.state.gameOver`
        var off: () -> Bool
        /// `robbery.state.active`, `robbery.state.alarmed`
        var active: () -> Bool
        var alarmed: () -> Bool
        /// The fare with `robber && stage === 'riding'`: `(checkpointsTotal, checkpoints.length)`.
        var riding: () -> (checkpointsTotal: Int, checkpointsLeft: Int)?
        /// `traffic.taxi`
        var taxi: () -> Car
        /// `robbery.arrest.active()`, `.figure()`, `.boarder()` (an identity for the car),
        /// `.state.phase === 'converge' ? .junction()` as a world point (`nodeX(J.i, J.j), nodeZ(J.i, J.j)`).
        var arrestActive: () -> Bool
        var figure: () -> XZ?
        var boarder: () -> AnyObject?
        var convergeJunction: () -> XZ?
        /// A car by identity, read live, and `traffic.policeCars.includes(car)`.
        var car: (AnyObject) -> Car
        var inFleet: (AnyObject) -> Bool
        /// A heat chase with no cop in sight of the taxi: the junction it was last seen at.
        var lastSeen: () -> XZ? = { nil }
    }
    private let inputs: Inputs
    /// The car the robber was put in, once the arrest has handed it back to traffic: `{ car, left }`.
    private(set) var heliTail: (car: AnyObject, left: Double)? = nil
    init(_ inputs: Inputs) { self.inputs = inputs }

    func heliTarget(_ dt: Double) -> PoliceHeliTarget? {
        if inputs.off() { return nil }
        if inputs.active() {
            if !inputs.alarmed() { return nil }
            guard let f = inputs.riding(),
                  !(f.checkpointsTotal - f.checkpointsLeft < min(PoliceHeliSpotter.HELI_FROM_CHECKPOINT, f.checkpointsTotal)) else { return nil }
            // Breaking the line of sight loses the helicopter too: it holds over where the taxi was last seen.
            if let last = inputs.lastSeen() { return PoliceHeliTarget(x: last.x, z: last.z) }
            let t = inputs.taxi()
            return PoliceHeliTarget(x: t.x, z: t.z, yaw: t.yaw, moving: t.v > 1)
        }
        if inputs.arrestActive() {
            if let figure = inputs.figure() { return PoliceHeliTarget(x: figure.x, z: figure.z) }
            if let car = inputs.boarder() { heliTail = (car, PoliceHeliSpotter.HELI_TAIL_SECONDS) }
            else if heliTail == nil {
                // The robber is still climbing out on the scene's first frames: hold over the corner
                // rather than turning for home and straight back.
                return inputs.convergeJunction().map { PoliceHeliTarget(x: $0.x, z: $0.z) }
            }
        }
        guard let tail = heliTail else { return nil }
        heliTail!.left -= dt
        let car = inputs.car(tail.car)
        if heliTail!.left <= 0 || car.crashed || !inputs.inFleet(tail.car) {
            heliTail = nil
            return nil
        }
        return PoliceHeliTarget(x: car.x, z: car.z, yaw: car.yaw, moving: car.v > 1)
    }
}
