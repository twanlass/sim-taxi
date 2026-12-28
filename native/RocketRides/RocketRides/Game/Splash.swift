import Foundation
import simd

// game/splash.js: the startup screen. ROCKET RIDES stands in the black while the game loads, then
// the taxi comes down out of the sky through it, smashing the word to pieces (Game/SplashLogo.swift),
// onto a patch of asphalt that fades up under it: the Big Air landing's dust ring, shockwave and
// sparks, two bounces, a beat, a burnout, Loco Mode and off the right of the frame. Then the title.
//
// This file is the timeline (`splashPose` and the moments it is cut at) and the drop as a
// simulation (`SplashSim`, splash.js `createSplashSim`): pure Foundation, traced against the web by
// tools/splashtrace.mjs and native/RocketRides/tools/splashtrace. What draws it is
// Render/SplashRenderer.swift; what drives it through the load is App.swift (docs/native.md, "The
// startup screen").
//
// Default path only: the logo on (`?splashlogo=classic` is not ported), the word standing through the
// load (`?splashwait=classic` is not), the burnout (`?splashburnout=classic` is not), the side camera
// (`?splashcam=classic`, the quarter view, is not), the angled landing
// (`?splashangle=classic` is not), the city's asphalt (`?splashroad=classic` is not).

// --- Timeline, in seconds from the moment the drop is allowed to start ---------------------------
/// The letters popping up out of the black one after another (only seen when the word does not
/// stand through the load, which on the default path it does: the clock starts past the pop).
let SPLASH_LOGO_POP_FROM = 0.12
let SPLASH_LOGO_POP_STAGGER = 0.045
let SPLASH_LOGO_POP = 0.3
/// When the car starts to fall: once the whole word has stood there long enough to be read.
let SPLASH_STAGE_IN = 1.35
/// Where the run's clock starts: the word already up through the load, so the car falls after 0.3 s.
let SPLASH_WAIT_START = SPLASH_STAGE_IN - 0.3
/// Falling, from above the top of the frame to the road. Fast: it is a slam, not a descent.
let SPLASH_FALL = 0.42
/// The asphalt fades up *during* the fall, so the word stands on pure black and the road arrives
/// with the car.
private let PATCH_FROM = SPLASH_STAGE_IN
private let PATCH_IN = SPLASH_FALL
/// The hit-stop on the frame the car meets the word: the whole scene runs at `HIT_STOP_RATE` for
/// `HIT_STOP` seconds of real time. At full speed the smash was over before it could be seen.
private let HIT_STOP = 0.11
private let HIT_STOP_RATE = 0.12
/// When the tyres first touch.
let SPLASH_LAND = SPLASH_STAGE_IN + SPLASH_FALL
/// The bounces after the slam: apex heights under their own gravity (the fall's ~340 u/s² made a
/// 1.2-unit bounce a twitch; 60 lets the car hang).
let SPLASH_BOUNCES = [1.15, 0.32]
private let BOUNCE_G = 60.0
private func bounceTime(_ h: Double) -> Double { 2 * ((2 * h) / BOUNCE_G).squareRoot() }
/// Every touchdown: the slam, then the end of each bounce.
let SPLASH_TOUCHDOWNS: [Double] = SPLASH_BOUNCES.reduce([SPLASH_LAND]) { at, h in at + [at.last! + bounceTime(h)] }
/// The burnout before the launch: still for `SETTLE` after the last bounce, then squatting on the
/// back axle and shivering for `BURNOUT`, smoke off the back tyres and rubber under them, creeping
/// `BURN_CREEP` against the brake, then Loco Mode. The race start's burnout, same rates.
let SPLASH_SETTLE = 0.28
let SPLASH_BURNOUT = 0.7
private let BURN_SQUAT = 0.035
private let BURN_SHIVER = 0.018
private let BURN_CREEP = 0.35
/// When the back tyres start to spin.
let SPLASH_BURN_FROM = SPLASH_TOUCHDOWNS.last! + SPLASH_SETTLE
/// The roof sign pops up out of the roof (splash.js `SIGN_POP_AT`), landing on the frame the burnout
/// starts; the car falls with a bare roof until then.
let SPLASH_SIGN_POP_AT = SPLASH_BURN_FROM - RoofSign.POP_IN
/// Loco Mode lights, and the car goes.
let SPLASH_IGNITE = SPLASH_BURN_FROM + SPLASH_BURNOUT
/// Launch acceleration, u/s², and the wheelie it lifts into.
let SPLASH_LAUNCH_ACCEL = 70.0
let SPLASH_WHEELIE = 0.3            // rad, ~17°
private let WHEELIE_RATE = 9.0      // per second, the nose coming up
/// How long the empty patch holds after the car has gone, before the fade to the menu.
let SPLASH_HOLD = 1.0
let SPLASH_FADE = 0.4
/// A tap anywhere skips to the fade, and a skipped fade is quicker.
let SPLASH_SKIP_FADE = 0.22

// --- Staging -------------------------------------------------------------------------------------
/// The patch: solid out to `DISC_SOLID` of its radius, faded to black by the edge.
let SPLASH_DISC_R = 6.0
/// What the frame has to fit: some sky above the patch for the car to fall through.
private let FIT_HALF_H = 6.5
/// The low side-on camera, the way a car advert shoots a launch: 15° up keeps the disc a readable
/// ellipse and the car side-on. The car faces +x and leaves off the right edge.
private let SIDE_ELEVATION = 15 * (Double.pi / 180)
struct SplashCamView {
    let dir: V3, heading: Double, fitHalfW: Double
    /// Screen right and screen *down* (cross(right, dir)), as world directions, and screen height
    /// per unit of world height.
    let right: V3, up: V3, rise: Double
    init(dir: V3, heading: Double, fitHalfW: Double) {
        self.dir = dir; self.heading = heading; self.fitHalfW = fitHalfW
        let r = v3Cross(V3(0, 1, 0), dir)
        right = splashNormalize(r)
        up = splashNormalize(v3Cross(right, dir))
        rise = (1 - dir.y * dir.y).squareRoot()
    }
}
/// Vector3.normalize: a multiply by the reciprocal of the length, as three does it.
func splashNormalize(_ v: V3) -> V3 {
    let l = threeLength(v)
    let k = 1 / (l == 0 ? 1 : l)
    return V3(v.x * k, v.y * k, v.z * k)
}
/// The side camera (`SPLASH_VIEWS.side`). Tighter across than the patch: side-on, the car is the
/// whole subject, and the patch's own edge is a fade to black anyway.
let SPLASH_VIEW = SplashCamView(dir: V3(0, sin(SIDE_ELEVATION), cos(SIDE_ELEVATION)), heading: 0, fitHalfW: 5)
/// The quarter-turn and a bit it unwinds on the way down, so it tumbles in rather than lowering.
private let FALL_SPIN = 1.1
/// It lands turned a little toward the camera and steers left out of it (splash.js `LAND_ANGLE`): the
/// burnout swings the tail round about the front axle for `SWING` of the angle, the launch drives off
/// the rest with the nose along its own path, and the front wheels point the way out from the settle.
let SPLASH_LAND_ANGLE = 20 * (Double.pi / 180)
private let SWING = 0.65
private let SWING_FROM = 0.2
private let STRAIGHTEN = 2.0
private let LOCK_GAIN = 1.4
/// geometry/taxi.js `TAXI_FRONT_AXLE_FWD` (the front wheel anchor), here because the pose is a pure function.
private let FRONT_AXLE = 1.02 * TAXI_SCALE
private func smooth(_ u: Double) -> Double { let k = max(0, min(1, u)); return k * k * (3 - 2 * k) }
/// The drawn body's half-length is `TAXI_TAILPIPE_BACK`. Not the sim's 1.7 / 2.
private let HALF_W = (1.7 / 2) * TAXI_SCALE

/// The frustum half-height for an aspect: whichever of the two fits binds.
func splashZoom(_ aspect: Double) -> Double { max(FIT_HALF_H, SPLASH_VIEW.fitHalfW / aspect) }

/// The road three quarters of the way down the frame and the word dead centre: the camera aims half
/// a frustum above the road (`view.up` points down the screen, so the sign is spent here).
private let ROAD_DOWN = 0.5
func splashAim(_ aspect: Double) -> V3 {
    let k = -splashZoom(aspect) * ROAD_DOWN
    return V3(SPLASH_VIEW.up.x * k, SPLASH_VIEW.up.y * k, SPLASH_VIEW.up.z * k)
}
/// The logo's baseline above the road, for its middle to sit on `splashAim`.
func splashLogoBase(_ aspect: Double, logoHeight: Double) -> Double {
    (splashZoom(aspect) * ROAD_DOWN) / SPLASH_VIEW.rise - logoHeight / 2
}
/// How far down the frame the word's lowest pixel lands, as a fraction of its height (the load bar
/// hangs `LoadBar.LOGO_GAP` points under it).
func splashLogoBottom(_ aspect: Double, logoHeight: Double, depth: Double) -> Double {
    let half = (logoHeight * SPLASH_VIEW.rise) / 2 + depth * SPLASH_VIEW.dir.y
    return 0.5 + half / (2 * splashZoom(aspect))
}

/// Half the car's drawn extent across its line of travel on screen, roof and wheelie included.
private let EXIT_SIDE = 3.0
/// From the car's origin back to the tip of its plume, with room for the flicker's stretch.
let SPLASH_FLAME_TAIL = TAXI_TAILPIPE_BACK + FLAME_LEN * 1.2

/// When the car, the tip of its Loco plume included, has fully left the frame: walked off its own
/// pose (a closed form that left the wheelie's lift out had the plume still in a desktop frame).
private var exitCache: [String: Double] = [:]
private let exitLock = NSLock()
func splashExitTime(_ aspect: Double) -> Double {
    let key = "\(SPLASH_VIEW.heading):\(String(format: "%.4f", aspect))"
    exitLock.lock(); defer { exitLock.unlock() }
    if let t = exitCache[key] { return t }
    let zoom = splashZoom(aspect)
    let aim = splashAim(aspect)
    let v = SPLASH_VIEW
    func inFrame(_ x: Double, _ y: Double, _ z: Double) -> Bool {
        let at = V3(x - aim.x, y - aim.y, z - aim.z)
        let r = at.x * v.right.x + at.y * v.right.y + at.z * v.right.z
        let u = at.x * v.up.x + at.y * v.up.y + at.z * v.up.z
        return abs(r) - EXIT_SIDE < zoom * aspect && abs(u) - EXIT_SIDE < zoom
    }
    var t = SPLASH_IGNITE
    while t < SPLASH_IGNITE + 3 {
        let p = splashPose(t, aspect)
        let tx = p.x - cos(p.yaw) * SPLASH_FLAME_TAIL
        let tz = p.z + sin(p.yaw) * SPLASH_FLAME_TAIL
        if !inFrame(p.x, p.y, p.z) && !inFrame(tx, p.y, tz) { break }
        t += 1.0 / 120
    }
    exitCache[key] = t
    return t
}
/// The fade to the menu: a `HOLD` on the empty patch after the car is gone.
func splashFadeAt(_ aspect: Double) -> Double { splashExitTime(aspect) + SPLASH_HOLD }
/// Start to finish, at an aspect.
func splashLength(_ aspect: Double) -> Double { splashFadeAt(aspect) + SPLASH_FADE }
/// Where to drop from: clear of the top of the frame, whatever its shape.
func splashDropHeight(_ aspect: Double) -> Double { splashZoom(aspect) * (1 + ROAD_DOWN) / SPLASH_VIEW.rise + 4 }

/// The car's pose at `t` seconds into the timeline. `along` is how far it has driven, forward along
/// the heading; `y` the body's origin above the road (a tilted body raised by the sagitta of its
/// tilt, except in the wheelie, which pivots about the tail).
struct SplashPose {
    var x = 0.0, y = 0.0, z = 0.0, yaw = 0.0, pitch = 0.0, roll = 0.0, squash = 0.0, along = 0.0, wheelie = 0.0
    /// The front wheels' lock, to the car's left.
    var steer = 0.0
}
func splashPose(_ t: Double, _ aspect: Double) -> SplashPose {
    var y = 0.0
    var pitch = 0.0
    var roll = 0.0
    let heading = SPLASH_VIEW.heading
    // How far the nose is still turned from the heading, toward the camera.
    var turn = SPLASH_LAND_ANGLE
    var spin = 0.0
    var squash = 0.0
    var along = 0.0
    var wheelie = 0.0

    if t < SPLASH_LAND {
        let u = max(0, (t - SPLASH_STAGE_IN) / SPLASH_FALL)
        y = splashDropHeight(aspect) * (1 - u * u)
        // Nose down and rolled as it comes in, unwinding the spin into the angle it lands at.
        spin = FALL_SPIN * pow(1 - u, 2)
        pitch = -0.22
        roll = 0.14
    } else {
        // In the air between touchdowns: a parabola under the bounce gravity.
        var last = SPLASH_LAND
        for n in 0..<SPLASH_BOUNCES.count {
            let t0 = SPLASH_TOUCHDOWNS[n]
            let t1 = SPLASH_TOUCHDOWNS[n + 1]
            if t >= t0 && t < t1 {
                let s = t - t0
                let v0 = (2 * BOUNCE_G * SPLASH_BOUNCES[n]).squareRoot()
                y = v0 * s - 0.5 * BOUNCE_G * s * s
            }
            if t >= t0 { last = t0 }
        }
        if t >= SPLASH_TOUCHDOWNS.last! { last = SPLASH_TOUCHDOWNS.last! }
        // Each touchdown rings the body: a damped wobble in pitch and roll and a squash on the
        // springs, biggest on the slam. The first lands nose-first, so it rocks back.
        let hit = SPLASH_TOUCHDOWNS.firstIndex(of: last) ?? -1
        let k = hit >= 0 && hit < 3 ? [1, 0.45, 0.2][hit] : 0.2
        let s = t - last
        let ring = exp(-s * 7) * cos(s * 22)
        pitch = -0.2 * k * ring
        roll = 0.12 * k * exp(-s * 6) * sin(s * 17 + 0.6)
        squash = 0.2 * k * exp(-s * 11) * max(0, cos(s * 26))
    }

    if SPLASH_BURNOUT > 0 && t >= SPLASH_BURN_FROM {
        // Wound up over a fifth of a second; the squat holds into the launch so the wheelie starts
        // from it, the shiver stops when the tyres bite.
        let s = t - SPLASH_BURN_FROM
        let k = min(1, s / 0.2)
        pitch += k * BURN_SQUAT
        if t < SPLASH_IGNITE {
            pitch += k * BURN_SHIVER * sin(s * 47)
            roll += k * BURN_SHIVER * sin(s * 59 + 1.3)
        }
        along = BURN_CREEP * pow(min(1, s / SPLASH_BURNOUT), 2)
        turn = SPLASH_LAND_ANGLE * (1 - SWING * smooth((s / SPLASH_BURNOUT - SWING_FROM) / (1 - SWING_FROM)))
    }
    // The tail swings about the front axle, which stays where it landed: `ahead` along the heading and
    // `aside` to its right (toward the camera).
    var ahead = along + FRONT_AXLE * (cos(SPLASH_LAND_ANGLE) - cos(turn))
    var aside = FRONT_AXLE * (sin(SPLASH_LAND_ANGLE) - sin(turn))

    if t >= SPLASH_IGNITE {
        let s = t - SPLASH_IGNITE
        let d = 0.5 * SPLASH_LAUNCH_ACCEL * s * s
        along += d
        // Easing onto the heading, the nose on the curve's own tangent so the car never slides sideways.
        let slope = tan(turn)
        let left = exp(-d / STRAIGHTEN)
        ahead += d
        aside += slope * STRAIGHTEN * (1 - left)
        turn = atan(slope * left)
        // Up on the back wheels and holding there, with a little overshoot as the thrust bites.
        wheelie = SPLASH_WHEELIE * (1 - exp(-s * WHEELIE_RATE)) * (1 + 0.15 * exp(-s * 4) * sin(s * 14))
        pitch += wheelie
    }

    // Off the road by the sagitta of the tilt, so a rocked body sits on its tyres; the wheelie turns
    // about the tail instead (about the rear axle, the overhang put the bumper 0.24 into the road).
    let tilt = pitch - wheelie
    y += abs(sin(roll)) * HALF_W + abs(sin(tilt)) * TAXI_TAILPIPE_BACK + sin(wheelie) * TAXI_TAILPIPE_BACK

    return SplashPose(x: cos(heading) * ahead + sin(heading) * aside, y: y, z: -sin(heading) * ahead + cos(heading) * aside,
                      yaw: heading - turn + spin, pitch: pitch, roll: roll, squash: squash, along: along, wheelie: wheelie,
                      steer: LOCK_GAIN * turn * smooth((t - SPLASH_TOUCHDOWNS[1]) / 0.3))
}

/// game/splashparts.js `splashPartPose`: how the shop part the taxi comes down in hangs on it `t` seconds
/// into the timeline. `up` is the wind of the fall, `ring` the landings' wobble (+ down), `drag` the launch
/// throwing it back, `hop` how far a thing only resting on the car has come off it, `look` a glance at the
/// camera while the car sits, `punch` the glove going out as Loco lights.
struct SplashPartPose { var up = 0.0, ring = 0.0, drag = 0.0, hop = 0.0, look = 0.0, punch = 0.0 }
private let PART_RING = [1, 0.5, 0.22]
func splashPartPose(_ t: Double) -> SplashPartPose {
    func smooth(_ u: Double) -> Double { let k = max(0, min(1, u)); return k * k * (3 - 2 * k) }
    let falling = t < SPLASH_LAND
    let up = falling ? smooth((t - SPLASH_STAGE_IN) / 0.16) : exp(-(t - SPLASH_LAND) * 16)
    var ring = 0.0
    var hop = falling ? up : 0
    for (n, t0) in SPLASH_TOUCHDOWNS.enumerated() where t >= t0 {
        let s = t - t0
        ring += PART_RING[n] * exp(-s * 5) * sin(s * 21)
        // Still coming down when the car has stopped, then a bounce of its own.
        if n == 0 { hop = max(hop, s < 0.09 ? 1 - (s / 0.09) * (s / 0.09) : 0.55 * exp(-(s - 0.09) * 7) * abs(sin((s - 0.09) * 13))) }
    }
    let s = t - SPLASH_IGNITE
    let drag = s < 0 ? 0 : 1 - exp(-s * 10)
    let look = smooth((t - SPLASH_TOUCHDOWNS[1]) / 0.22) * (1 - smooth((t - SPLASH_BURN_FROM) / 0.2))
    var punch = 0.0
    if s >= 0 { punch = s < 0.07 ? sin((s / 0.07) * Double.pi / 2) : s < 0.2 ? 1 : max(0, cos(min(1, (s - 0.2) / 0.16) * Double.pi / 2)) }
    return SplashPartPose(up: up, ring: ring, drag: drag, hop: hop, look: look, punch: punch)
}

/// The sounds the timeline asks for (game/splashsound.js; Audio/SplashSound.swift plays them).
protocol SplashSoundSink: AnyObject {
    func play(_ name: String, _ gain: Double)
    func fadeLoco(_ seconds: Double)
    /// A skip: everything out with the picture.
    func fadeAll(_ seconds: Double)
}
extension SplashSoundSink {
    func fadeAll(_ seconds: Double) {}
}

/// The effect pools the drop spends: the game's own (the same ones the Big Air landing and the Loco
/// press spend), at the splash's seeds (splash.js: `makeRng(11..14)`).
struct SplashPools {
    let dust: Dust, sparks: Sparks, flames: Flames, plume: LocoFlame, blast: Blast, skids: SkidMarks
    init(ambient: AmbientData) {
        dust = Dust(rng: Rng(11), wreckSmoke: ambient.color("wreckSmoke"))
        sparks = Sparks(rng: Rng(12), palette: ambient)
        flames = Flames(rng: Rng(13))
        plume = LocoFlame(palette: ambient)
        blast = Blast(Rng(14))
        skids = SkidMarks(tint: ambient.color("skidRubber"))
    }
}

/// splash.js `createSplashSim`: the drop as a simulation. The timeline's clock with its hit-stop,
/// the car's pose, the debris, and every burst, mark and sound the timeline fires, in the order the
/// web's frame fires them. Nothing here draws.
final class SplashSim {
    /// What the plume reads (splash.js's `car`).
    private(set) var car = LocoFlameCar()
    var clock = -1.0          // < 0: not started
    private(set) var touched = 0
    private(set) var ignited = false
    private(set) var lastSkid = -1.0
    private(set) var burning = false
    private(set) var burnPuff = 0.0
    private(set) var burnRubber = 0.0
    private(set) var shake = 0.0
    private(set) var hitStop = 0.0     // real seconds of slow motion left
    private(set) var pose: SplashPose? = nil
    private(set) var patch = 0.0       // the asphalt's opacity
    private(set) var shakeRight = 0.0, shakeUp = 0.0
    let debris: Debris?
    let pools: SplashPools
    weak var sound: SplashSoundSink?
    /// How far the monster wheels stand the car up (`TaxiFit.ride`), for the flame.
    let ride: Double
    let rng: Rng
    let landRing: V3
    let axles: (frontFwd: Double, frontTrack: Double, rearBack: Double, rearTrack: Double)
    /// The frame's aspect: a rotation mid-drop moves the frame under it.
    var aspect: () -> Double

    init(data: SplashData, debris: Debris?, pools: SplashPools, sound: SplashSoundSink?, sidePipes: SidePipes? = nil,
         ride: Double = 0, aspect: @escaping () -> Double) {
        self.debris = debris
        self.pools = pools
        self.sound = sound
        self.ride = ride
        self.aspect = aspect
        rng = Rng(0x5ef1a5)
        landRing = data.linear("landRing")
        let c = data.consts
        axles = (c.TAXI_FRONT_AXLE_FWD, c.TAXI_FRONT_TRACK, c.TAXI_REAR_AXLE_BACK, c.TAXI_REAR_TRACK)
        car.yaw = SPLASH_VIEW.heading
        car.sidePipes = sidePipes
    }

    struct Wheel { let x: Double, z: Double, rear: Bool }
    func wheelPoints(_ p: SplashPose) -> [Wheel] {
        let fx = cos(p.yaw), fz = -sin(p.yaw), rx = sin(p.yaw), rz = cos(p.yaw)
        var out: [Wheel] = []
        for (along, track, rear) in [(axles.frontFwd, axles.frontTrack, false), (-axles.rearBack, axles.rearTrack, true)] {
            for side in [-1.0, 1.0] {
                out.append(Wheel(x: p.x + fx * along + rx * side * track, z: p.z + fz * along + rz * side * track, rear: rear))
            }
        }
        return out
    }

    /// What each touchdown throws: the slam is the Big Air landing (the dust ring at a fraction of
    /// its size, this camera being four times closer than play's), the bounces less of it.
    private func touchdown(_ n: Int, _ p: SplashPose) {
        if n == 0 {
            pools.dust.burst(p.x, p.z, p.yaw, 18, 0.42, ring: 1.7, linger: 0.8)
            pools.blast.shock(p.x, p.z, tint: landRing, yaw: p.yaw)
            for w in wheelPoints(p) { pools.sparks.burst(w.x, 0, w.z, p.yaw + rng.jitter(Double.pi), 12, 14) }
            shake = 0.55
            sound?.play("land", 1)
        } else {
            pools.dust.burst(p.x, p.z, p.yaw, n == 1 ? 8 : 4, n == 1 ? 0.3 : 0.2, linger: 0.6)
            if n == 1 { for w in wheelPoints(p) { pools.sparks.burst(w.x, 0, w.z, p.yaw, 3, 6) } }
            shake = max(shake, n == 1 ? 0.18 : 0.06)
            sound?.play("bump", n == 1 ? 0.6 : 0.3)
        }
    }

    /// The burnout's smoke, rubber and squeal, thickening as the tyres spin up.
    private func burn(_ dtl: Double, _ p: SplashPose, _ t: Double) {
        if !burning {
            burning = true
            sound?.play("skid", 0.9)
        }
        let k = min(1, (t - SPLASH_BURN_FROM) / 0.25)
        shake = max(shake, 0.05 * k)
        burnPuff -= dtl
        if burnPuff <= 0 {
            burnPuff += 0.05
            for w in wheelPoints(p) where w.rear {
                pools.dust.burst(w.x, w.z, p.yaw + Double.pi, 1, 0.25 + 0.2 * k, linger: 1.1)
            }
        }
        burnRubber -= dtl
        if burnRubber <= 0 {
            burnRubber += 0.1
            for w in wheelPoints(p) where w.rear { pools.skids.add(w.x, w.z, p.yaw, 1) }
            lastSkid = p.along
        }
    }

    /// The debris: the car's own strike, the landing's blast, the wreckage it drives out through.
    private func stepDebris(_ t: Double, _ dtl: Double, _ p: SplashPose) {
        guard let debris else { return }
        let events = debris.update(dtl, Debris.Car(x: p.x, y: p.y, z: p.z, landed: t >= SPLASH_LAND,
                                                   speed: t >= SPLASH_IGNITE ? SPLASH_LAUNCH_ACCEL * (t - SPLASH_IGNITE) : 0))
        if let c = events.contact {
            hitStop = HIT_STOP
            shake = max(shake, 0.35)
            pools.sparks.burst(c.x, c.y, c.z, p.yaw + Double.pi / 2, 10, 8, floor: 0)
            pools.sparks.burst(c.x, c.y, c.z, p.yaw - Double.pi / 2, 10, 8, floor: 0)
            sound?.play("crash", 1)
        }
        for thud in events.thuds {
            if rng.chance(0.6) {
                let yaw = rng.range(0, Double.pi * 2)
                pools.dust.burst(thud.x, thud.z, yaw, 2, 0.2 + 0.15 * thud.strength, linger: 0.5)
            }
        }
    }

    /// One frame of `dt` real seconds. Returns the timeline time it reached.
    @discardableResult
    func step(_ dt: Double) -> Double {
        // Everything below runs on timeline time: the hit-stop slows the car, the debris and the
        // effects together.
        let rate = hitStop > 0 ? HIT_STOP_RATE : 1
        hitStop -= dt
        let dtl = dt * rate
        clock += dtl
        let t = clock

        patch = threeClamp((t - PATCH_FROM) / PATCH_IN, 0, 1)
        let a = aspect()
        let p = splashPose(t, a)
        pose = p
        car.x = p.x
        car.z = p.z
        car.yaw = p.yaw
        car.shownPitch = p.pitch
        car.shownLift = p.y + ride
        if debris != nil && t >= SPLASH_STAGE_IN { stepDebris(t, dtl, p) }

        while touched < SPLASH_TOUCHDOWNS.count && t >= SPLASH_TOUCHDOWNS[touched] {
            touchdown(touched, splashPose(SPLASH_TOUCHDOWNS[touched], a))
            touched += 1
        }
        if SPLASH_BURNOUT > 0 && t >= SPLASH_BURN_FROM && t < SPLASH_IGNITE { burn(dtl, p, t) }
        if !ignited && t >= SPLASH_IGNITE {
            ignited = true
            // As `Flames.bark`: the tailpipe's, or both of the hot rod's side pipes'.
            let pipe = car.sidePipes ?? SidePipes(back: TAXI_TAILPIPE_BACK, height: TAXI_TAILPIPE_HEIGHT, side: 0, splay: 0)
            for s in pipe.side > 0 ? [-pipe.side, pipe.side] : [0] {
                pools.flames.burst(p.x - cos(p.yaw) * pipe.back + sin(p.yaw) * s, pipe.height,
                                   p.z + sin(p.yaw) * pipe.back + cos(p.yaw) * s, p.yaw + (s < 0 ? -pipe.splay : s > 0 ? pipe.splay : 0))
            }
            shake = max(shake, 0.2)
            // The Loco press, as the game plays it, and the back tyres spinning up under it.
            sound?.play("locoLaunch", 1)
            sound?.play("locoActivate", 1)
            sound?.play("skid", 0.7)
        }
        if ignited && t >= splashExitTime(a) { sound?.fadeLoco(0.5) }
        // The burnout's rubber and dust off the back tyres for the first few metres, while they are
        // still on the patch (the marks are not faded with the patch, so not past it).
        if ignited && p.along < SPLASH_DISC_R {
            for w in wheelPoints(p) {
                if !w.rear { continue }
                if p.along - lastSkid > 0.35 || lastSkid < 0 { pools.skids.add(w.x, w.z, p.yaw, 1) }
                if rng.chance(0.5) { pools.dust.burst(w.x, w.z, p.yaw, 1, 0.28, linger: 0.6) }
            }
            if p.along - lastSkid > 0.35 || lastSkid < 0 { lastSkid = p.along }
        }
        pools.plume.update(dtl, car, ignited && t < splashExitTime(a))

        pools.dust.update(dtl)
        pools.sparks.update(dtl)
        pools.flames.update(dtl)
        pools.blast.update(dtl)
        pools.skids.update(dtl)

        shake *= exp(-dtl * 9)
        // Shaken in the screen plane: right first, then up, off the timeline's own rng.
        shakeRight = rng.jitter(shake)
        shakeUp = rng.jitter(shake)
        return t
    }

    /// The letter pop (splash.js `poseLogo` before `STAGE_IN`): letter `index`'s scale about its
    /// centre at `t`, 0 before it starts.
    static func popScale(_ t: Double, letter index: Int) -> Double {
        let k = threeClamp((t - SPLASH_LOGO_POP_FROM - Double(index) * SPLASH_LOGO_POP_STAGGER) / SPLASH_LOGO_POP, 0, 1)
        // An ease-out with an overshoot, so each letter lands with a little bounce of its own.
        return k == 0 ? 0 : 1 + 2.70158 * pow(k - 1, 3) + 1.70158 * pow(k - 1, 2)
    }
}
