import Foundation
import simd

// game/race.js: the street race. A violet street racer with a wing on it and light under it is out
// in the city, a standing offer. Tap it and the screen cuts to black and opens on the two of them
// side by side; the camera goes to look at the finish a few blocks away and comes back, and it is
// three, two, one. Round the corner and back first and it pays; second and it costs.
//
// Taken on, never imposed: losing costs cash, so the race is a tap like every other choice, and
// ignoring the racer is free. It turns up after a 2nd to 4th drop-off (DROPS_BETWEEN), cruises as
// ordinary traffic until a race is run, then drives off and comes back as many drop-offs later. A
// race declined or called off keeps it in town, resting REST_TIME before it offers again.
//
// The start is a cut (`stage`, behind the owner's wipe): driving to the start read as waiting (a
// median 5 s of nothing, up to 13). The rival is a car in traffic (`enterGuest`): routed by the
// taxi's router, with a share of a chasing cop's kit (`car.chase`), the cop's overtake
// (`racePass`) and the licence to cross a red on a provably empty junction. There is no rubber band.
//
// The file is the module's logic and state (traced against the web by tools/storytrace, set
// `race`), then `pose(kit:)`, which writes what the web writes to its meshes each frame. The
// meshes themselves (`createRivalMesh`, `underglowGeometry`, the flag, the ring) are the kit's.

/// The module's constants, under one name so they cannot clash with another file's.
enum RaceK {
    // When the racer turns up: after a random 2nd to 4th drop-off of the run, and again the same
    // number of drop-offs after each race. Counted in deliveries so it cannot be farmed.
    static let DROPS_BETWEEN = (2, 4)
    // From the drop-off that brings it to it turning up, once nothing upstages it (`blocked`).
    static let ARRIVE_WAIT = 4.0
    static let SOON_WAIT = 4.0            // ?race=soon
    static let RETRY_WAIT = 4.0           // nothing qualified this time
    static let BREAK_WAIT = 1.0           // ...and both, for a break's own offer (`atOnce`)
    // How near the taxi has to be for the racer to offer, in blocks: three on a 5x6 island is most
    // of a quarter of it.
    static let NEAR_BLOCKS = 3
    // After a race (won, lost or called off) before it offers again.
    static let REST_TIME = 20.0
    // The tap target: a quad in the screen plane over the car (the hit-box trap in CLAUDE.md).
    static let HIT_W = 8.0
    static let HIT_H = 6.0
    // From the cut to the look at the finish: long enough to read "Round the flag and back." (1.6 was not).
    static let FACEOFF = 2.6
    // Nothing else within this of either car's start, so the cut does not land one inside another car.
    static let START_CLEAR = 9.0
    // How long the start waits for the camera's look at the finish before counting anyway.
    static let REVEAL_MAX = 6.0
    static let COUNTDOWN = 3              // three, two, one
    // Seconds per number: "slow the countdown a touch" from the 1 s it was.
    static let COUNT_STEP = 1.25
    // The rocket start: the number a fresh press of Loco has to come down on, and still be down at the green.
    static let ROCKET_COUNT = 2
    // ...and a press on the "3" (or already down when the count starts), still held at the green, fishtails.
    static let EARLY_COUNT = 3
    // `?racetap=classic` only: the racer's "Ready?" nags once and counts in on its own.
    static let READY_NAG = 6.0
    static let READY_MAX = 15.0
    static let RACE_MAX = 75.0            // nobody home by now: called off, nothing changes hands
    // The finish, choreographed: winner returns and stays, cut to the loser a block away, it drives
    // in and skids to a stop beside the winner, the word, the money. No hold before the cut.
    static let WINNER_HOLD = 0.0
    static let WINNER_HOLD_CLASSIC = 1.0
    // How long the cut may wait on the owner's wipe before landing the arrival itself.
    static let ARRIVAL_CUT_MAX = 1.5
    // The loser's running start, off the far end of the block behind.
    static let ARRIVAL_ROLL = 10.0
    // How far up its lane the winner has to stand for the loser to be let in behind it: past the
    // 6.8 units the junction's box check keeps clear of a landing (`exitLaneFull`).
    static let ARRIVAL_CLEAR = 7.5
    // Where on that block it is put: a quarter of the way along, with room to brake for the corner.
    static let ARRIVAL_FROM = 0.25
    // A loser not stopped by now is called in anyway.
    static let DRIVE_IN_MAX = 8.0
    // How far back from the corner the cross street has to be empty when the finish is staged. Over
    // 129 headless taxi wins, 4 never got the racer to the taxi before DRIVE_IN_MAX and 7 more
    // took 3 to 7 s without it.
    static let ARRIVAL_BOX_CLEAR = 12.0
    // The racer's pace on the drive-in. At RIVAL_CHASE it came through the corner at 21.7 and
    // needed 6.7 units to stop on a lane that gives it 6; at 0.4 it comes in at 13.8 and stops level.
    static let ARRIVAL_CHASE = 0.4
    // "You won" / "You lost" on screen before the money moves: held, not flashed (it was 1.1).
    static let RESULT_HOLD = 2.2

    // The hydraulics: the phases where the racer stands for the camera, and the finale when it has won.
    static let POSE_PHASES: Set<String> = ["offer", "faceoff", "reveal", "ready", "countdown"]
    // Only standing still: a body bouncing on its rams at speed reads as a broken car.
    static let POSE_STILL = 0.5
    // The pump fires on a kick in the bass over this, no sooner than PUMP_GAP after the last (~150 bpm).
    static let BEAT_PUMP = 0.7
    static let PUMP_GAP = 0.4
    // With the music off, a pump every PUMP_GAP + PUMP_QUIET seconds instead.
    static let PUMP_QUIET = 1.0
    // The dance: up, side to side, up, nose.
    static let PUMP_STEPS = ["pump", "left", "right", "pump", "nose"]
    // Won: this many front hops, this far apart. Lost: slammed down on its rams, nose down, sulking.
    static let WIN_HOPS = 3
    static let HOP_GAP = 0.75
    static let SULK_PITCH = -0.08
    // The rear axle, car-local x (geometry/wheels.js puts the axles at +-0.3 of the length).
    static let REAR_AXLE = -CAR_LEN * 0.3
    // Where on its lane a car may be put for the start: short of its own hold line, and far enough
    // in that the other car, level with it on the other lane, is short of its hold line too.
    static let PULL_BACK = STOP_SETBACK + CAR_LEN / 2
    static let PULL_FRONT = STOP_SETBACK + 0.5

    // Stakes. A median fare is $20, so a win is two and a loss a fare and a quarter: lopsided on
    // purpose, since declining is free and an even bet is one a sensible player never takes.
    static let WIN_PAY = 40.0
    static let LOSE_COST = 25.0
    /// The tank the taxi is guaranteed at the green (game/boost.js BOOST_START_FRACTION): an
    /// unboosted taxi lost every race measured.
    static let TANK_FLOOR = 1.0 / 3
    /// The rival's share of a chasing cop's kit while racing. Measured with tools/race.mjs over 24
    /// races, Loco held from the green until dry: 1/4 tank 54%, the 1/3 floor 58%, a full tank
    /// 100%, never touching the pill none. 1.1 gave 42/46/100.
    static let RIVAL_CHASE = 1.0

    // Where the racer turns up, off the taxi: on screen on a phone (about 56 units across at play zoom).
    static let SPOT_NEAR = 12.0
    static let SPOT_FAR = 28.0
    static let SPOT_IDEAL = 20.0
    // How far the finish is from the start, in blocks, leaning to the far end of the range.
    static let FINISH_MIN = 4
    static let FINISH_MAX = 8

    static let FADE_TIME = 0.8            // the fire engine's dissolve
    static let EXIT_REACH = 8.0
    static let LEAVE_MAX = 30.0

    // The flag over the finish: clear of a truck's roof, and half as big again as the rival's first.
    static let FINISH_FLAG_Y = 4.5
    static let FINISH_FLAG_SCALE = 1.5
    static let ACTIVE: Set<String> = ["cut", "faceoff", "reveal", "ready", "countdown", "racing", "finale"]
    // The stretch nobody can back out of: the cut to the start until the green.
    static let LOCKED: Set<String> = ["cut", "faceoff", "reveal", "ready", "countdown"]

    // The underglow pulses to the music: it rests at GLOW_REST and flares to full on each kick of
    // the bass against its own running average over BEAT_AVG. Measured on the four in-game songs:
    // at KICK_RISE 0.15 it flares 2.2-2.9 times a second; 0.08 flared 3-4.6 times and read as flicker.
    static let GLOW_REST = 0.2
    static let GLOW_SWELL = 0.4           // 0.6 at first: "shrink the glow just a touch"
    static let GLOW_HOT = 1.5
    // With no music there is no beat to rest between: it holds at GLOW_IDLE of a flare. Silent is a
    // bass level under SILENT on the analyser's 0..1 dB scale (music sits around 0.5).
    static let GLOW_IDLE = 0.6
    static let SILENT = 0.05
    static let BEAT_AVG = 0.35
    static let KICK_RISE = 0.15
    static let KICK_FALL = 0.15

    // The racer's line: the router's own costs, with every lane of the taxi's best route SHARE_COST
    // times dearer. Dear rather than shut, so the two still share a bridge rather than take a lap.
    static let SHARE_COST = 2.5
}

private func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }

/// `createPulse()`: the underglow's beat follower.
struct RacePulse { var avg = 0.0, pulse = 0.0 }

/// What `onEvent(type, detail)` is handed. Which fields are set, by type:
/// `arrived` car · `available` car, near · `unavailable` car · `asked` car, win, lose · `declined` car ·
/// `accepted` car · `staged` car, x, z (the midpoint of the two cars, for the camera) ·
/// `lined-up` car, finish, x, z (the finish junction) · `ready`/`ready-nag`/`readied` car ·
/// `count` n · `go`/`rocket-start`/`fishtail` car · `rounded` car, home · `home` car, winner ·
/// `arrival-cut` car, winner · `arrival` car, loser, winnerCar · `skid` car (the loser) ·
/// `decided` car, winner, loser · `won`/`lost`/`void` car, finish.
struct RaceDetail {
    var car: Car? = nil
    var win: Double? = nil, lose: Double? = nil
    var near: Bool? = nil
    var x: Double? = nil, z: Double? = nil
    var finish: GridTarget? = nil
    var home: GridTarget? = nil
    var n: Int? = nil
    /// "taxi" or "rival" (`home`, `arrival-cut`, `decided`).
    var winner: String? = nil
    /// `arrival`'s `winner`, which on the web is the car and not the word.
    var winnerCar: Car? = nil
    var loser: Car? = nil
}

/// Where the drive-in goes: `stopS` on `lane`, level with the winner, and the junction the loser is
/// routed at (beyond the stop, so the route runs past it).
struct RaceArrival { var lane: Lane; var stopS: Double; var goal: GridTarget; var braking: Bool }

struct RaceState {
    // 'waiting': nothing on; 'offer': a racer is in town, tappable; 'cut': tapped, the screen going
    // to black (`stage` lands the start under it); 'faceoff': side by side, close up; 'reveal': the
    // camera off looking at the finish; 'countdown'; 'racing'; 'finale'; 'leaving': it is over and
    // the rival is driving off.
    var phase = "waiting"
    var phaseT = 0.0
    var t = 0.0
    var cooldown: Double
    /// The run's delivery count it turns up at (see DROPS_BETWEEN).
    var dueAt: Int
    var car: Car? = nil
    /// The two lanes the start was put on, shut to newcomers until the flag drops.
    var startLanes: [String]? = nil
    var finish: GridTarget? = nil
    var exit: GridTarget? = nil
    var fade = 0.0
    var fading = 0.0
    /// The last whole second the countdown announced, so each is said once.
    var count = 0
    /// The rocket start: was the pill down last frame, and did a press come down on ROCKET_COUNT?
    var locoWas = false
    var rocketArmed = false
    var rocketStarts = 0
    /// The early start: is the pill down from a press on EARLY_COUNT, or from before the count?
    var early = false
    var fishtails = 0
    var offers = 0
    /// Has the player tapped the racer once, and been asked (`ask`)?
    var asked = false
    /// Is the racer offering right now (see NEAR_BLOCKS): its tag up and the tap answered?
    var available = false
    /// Seconds before it offers again, after a race.
    var rest = 0.0
    var races = 0, wins = 0, losses = 0, voids = 0
    var lastResult: String? = nil
    var taxiTime: Double? = nil, rivalTime: Double? = nil
    // There and back: `finish` is the corner to round, `home` the junction at the start line.
    var home: GridTarget? = nil
    var taxiBack = false, rivalBack = false
    /// 'taxi' or 'rival' once the first one is home ('finale'), until the loser is.
    var winner: String? = nil
    /// The finale's steps: 'hold', 'cut' (the owner's wipe), 'drive-in', 'result'.
    var step: String? = nil
    var stepT = 0.0
    var arrival: RaceArrival? = nil
    /// The taxi on the race's brake (the winner pulling up, the loser skidding in): the owner ORs
    /// this into the pedal, since `parked` stops a car dead.
    var brakeTaxi = false

    // Set as the race goes rather than in the web's state literal, so `reset` leaves them be.
    /// The lanes of the taxi's best route out and back, in the order they were added.
    var shared: [String]? = nil
    var finishShown: Bool? = nil
    var nagged: Bool? = nil
    var homeDir: Int? = nil
}

/// The rival's mesh, as the web leaves it each frame (`createRivalMesh`'s group and its parts).
struct RaceRivalMesh {
    /// `rival.group` ('race-rival'): the traffic model's pose for the car (`skin`).
    var position = SIMD3<Double>(0, 0, 0)
    var quaternion = SIMD4<Double>(0, 0, 0, 1)
    /// `rival.shell.visible` ('race-rival-shell').
    var shellVisible = false
    /// `rival.lift` ('race-rival-lift'): the hop, the whole car about the rear axle.
    var liftHop = 0.0
    var liftPosition = SIMD3<Double>(0, 0, 0)
    /// `rival.rig` ('race-rival-rig'): the body on its rams. `rotation.set(roll, 0, pitch)`, order XYZ.
    var rigLift = 0.0, rigRoll = 0.0, rigPitch = 0.0
    /// The front wheels' `rotation.y` ('race-rival-wheel-2', '-3').
    var wheelAngle = 0.0
    /// `rival.glow` ('race-rival-glow'): `material.opacity`, `scale` (x and z; y stays 1) and `material.color`.
    var glowOpacity = 0.0
    var glowScale = 1.0
    var glowColor: SIMD3<Double>
    /// `material.opacity` of the body, stripe and wheels (`faders`), which are `alphaHash` materials.
    var fadersOpacity = 1.0
}

/// What `guestWreck` hands the wreck path: the shell as it stood, off the road for good.
/// Drawn by the live group (Game/GuestWreck.swift).
final class RaceWreck: GuestWreck {
    let mesh: RaceRivalMesh
    init(position: SIMD3<Double>, quaternion: SIMD4<Double>, mesh: RaceRivalMesh) {
        self.mesh = mesh
        super.init(position: position, quaternion: quaternion)
    }
}

private func sameTarget(_ a: GridTarget?, _ b: GridTarget?) -> Bool {
    guard let a, let b else { return false }
    return a.i == b.i && a.j == b.j
}

/// three's `Color.set('#rrggbb')`: sRGB bytes to the linear working space.
private func raceLinear(_ hex: String) -> SIMD3<Double> {
    let v = UInt32(hex.dropFirst(), radix: 16) ?? 0
    func lin(_ c: Double) -> Double { c < 0.04045 ? c * 0.0773993808 : pow(c * 0.9478672986 + 0.0521327014, 2.4) }
    return SIMD3(lin(Double((v >> 16) & 255) / 255), lin(Double((v >> 8) & 255) / 255), lin(Double(v & 255) / 255))
}

/// three's `Quaternion.setFromEuler` for the default order ('XYZ'), in doubles.
func raceQuatXYZ(_ ex: Double, _ ey: Double, _ ez: Double) -> SIMD4<Double> {
    let c1 = cos(ex / 2), c2 = cos(ey / 2), c3 = cos(ez / 2)
    let s1 = sin(ex / 2), s2 = sin(ey / 2), s3 = sin(ez / 2)
    return SIMD4(s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3)
}

final class Race: TapedGuest {
    /// One frame of the underglow's beat follower: `level` in, `p.pulse` (0..1) out.
    @discardableResult static func pulseStep(_ p: inout RacePulse, _ level: Double, _ dt: Double) -> Double {
        p.avg += (level - p.avg) * (1 - exp(-dt / RaceK.BEAT_AVG))
        let kick = clamp01((level - p.avg) / RaceK.KICK_RISE)
        p.pulse = max(kick, p.pulse * exp(-dt / RaceK.KICK_FALL))
        return p.pulse
    }

    private(set) var state: RaceState
    private let freshState: RaceState
    private let rng: Rng
    private let traffic: Traffic
    private let taxi: Car
    private let routeTo: (GridTarget) -> Bool
    private let blocked: () -> Bool
    private let interrupted: () -> Bool
    private let canStart: () -> Bool
    private let seen: (Car, Bool) -> Bool
    private let delivered: () -> Int
    private let tell: (String, RaceDetail) -> Void
    private let soon: Bool
    private let bass: () -> Double
    private let readyGate: Bool, lateReveal: Bool, snapCut: Bool
    private let loco: () -> Bool
    /// The player drives with the stick: the race plans the taxi no route, only holds it at the line
    /// (`holdsTaxi`) and names where to drive (`goal`).
    private let steered: Bool
    /// The rocket start for a steered taxi, whose speed is FreeDrive's; nil is the lane model's own.
    private let kick: (() -> Void)?
    /// Says outright whether a racer is due, in place of the delivery count (Arcade offers one off
    /// duty); nil leaves it to the count.
    private let dueNow: () -> Bool?
    /// Is this offer a break's own: the racer arrives after BREAK_WAIT and offers from wherever it is.
    private let atOnce: () -> Bool
    private let rocketStart: Bool, fishtail: Bool, midFlag: Bool
    private var rivalChase = RaceK.RIVAL_CHASE

    // The meshes, as state.
    private(set) var rival: RaceRivalMesh
    /// What the traffic model keys the skin's group on (`wearSkin`'s root, the web's `rival.group`).
    let rivalRoot: AnyObject = NSObject()
    /// The tap target ('race-offer'): a group at the rival's feet holding an invisible quad in the
    /// screen plane, HIT_W x HIT_H, centred `VIEW_UP * (HIT_H / 2 - 1.5)` above it. `userData.pickable = 'racer'`.
    private(set) var offerVisible = false
    private(set) var offerPosition = SIMD3<Double>(0, 0, 0)
    /// The finish ('race-finish-ring'): a checkpoint's white disc with the dot.
    let finishRing: TargetRing
    /// The flag over it ('race-flag', scale FINISH_FLAG_SCALE) and its cloth's hinge ('race-flag-hinge', `rotation.y`).
    private(set) var flagVisible = false
    private(set) var flagPosition = SIMD3<Double>(0, 0, 0)
    private(set) var clothYaw = 0.0
    /// The last wreck handed over (`guestWreck`), for whoever draws it.
    private(set) var lastWreck: RaceWreck? = nil

    private var glowBeat = RacePulse()
    private let glowColor: SIMD3<Double>
    private let hyd: Hydraulics?
    private var pumps = (next: 0.0, beatWas: 0.0, step: 0, hops: 0, hopAt: 0.0)

    /// main.js L3565: `createRace({ rng: makeRng(runSeed + 743), scene, traffic, routeTo: scriptedRouteTo, ... })`.
    /// `racerGlow` and `waypoint` are the palette's (Data/story.json `race`).
    init(rng: Rng, traffic: Traffic, routeTo: @escaping (GridTarget) -> Bool,
         blocked: @escaping () -> Bool = { false }, interrupted: @escaping () -> Bool = { false },
         canStart: @escaping () -> Bool = { true }, seen: @escaping (Car, Bool) -> Bool = { _, _ in false },
         delivered: @escaping () -> Int = { 0 }, onEvent: @escaping (String, RaceDetail) -> Void = { _, _ in },
         soon: Bool = false, bass: @escaping () -> Double = { 0 }, hydraulics: Bool = true, readyGate: Bool = true,
         lateReveal: Bool = true, snapCut: Bool = true, firstDue: Int? = nil, dueNow: @escaping () -> Bool? = { nil }, atOnce: @escaping () -> Bool = { false }, loco: @escaping () -> Bool = { false },
         rocketStart: Bool = true, fishtail: Bool = true, midFlag: Bool = false, steered: Bool = false, kick: (() -> Void)? = nil,
         racerGlow: String = "#2FE6FF", waypoint: String = "#FFFFFF") {
        self.rng = rng; self.traffic = traffic; taxi = traffic.taxi; self.routeTo = routeTo
        self.blocked = blocked; self.interrupted = interrupted; self.canStart = canStart; self.seen = seen
        self.delivered = delivered; tell = onEvent; self.soon = soon; self.bass = bass
        self.readyGate = readyGate; self.lateReveal = lateReveal; self.snapCut = snapCut; self.loco = loco; self.dueNow = dueNow; self.atOnce = atOnce
        self.steered = steered; self.kick = kick
        self.rocketStart = rocketStart; self.fishtail = fishtail; self.midFlag = midFlag
        glowColor = raceLinear(racerGlow)
        rival = RaceRivalMesh(glowColor: glowColor)
        finishRing = TargetRing(waypoint)
        finishRing.setWaypoint(true)
        finishRing.visible = false
        hyd = hydraulics ? Hydraulics() : nil
        // The roll is drawn either way, so Demo mode does not reshuffle the rest of the race's stream.
        var due = 0
        if !soon {
            let roll = rng.int(RaceK.DROPS_BETWEEN.0, RaceK.DROPS_BETWEEN.1)
            due = firstDue ?? roll
        }
        state = RaceState(cooldown: soon ? RaceK.SOON_WAIT : RaceK.ARRIVE_WAIT, dueAt: due)
        freshState = state
    }

    // --- Events and the pumps ------------------------------------------------------------------------

    private func onEvent(_ type: String, _ detail: RaceDetail) {
        pumpOn(type, detail)
        tell(type, detail)
    }

    // Kicks on the beats of the scene: a hop when it asks, a big pump on the answer and each count,
    // the tail down off the line; won, it hops; lost, it sulks.
    private func pumpOn(_ type: String, _ detail: RaceDetail) {
        guard let hyd else { return }
        if type == "asked" || type == "ready" || type == "ready-nag" { hyd.kick("hop") }
        else if type == "accepted" || type == "count" { hyd.kick("bigPump") }
        else if type == "go" { hyd.setRest(0); hyd.kick("tail") }
        else if type == "decided" {
            if detail.winner == "taxi" { hyd.setRest(Hydraulics.LIFT_MIN, RaceK.SULK_PITCH) }
            else { pumps.hops = RaceK.WIN_HOPS; pumps.hopAt = state.t }
        }
    }

    private func pumpFrame(_ dt: Double) {
        let car = state.car
        guard let hyd else { return }
        guard let car, !car.crashed, rival.shellVisible else {
            hyd.reset()
            pumps.hops = 0
            return
        }
        if state.phase != "finale" { hyd.setRest(0) }
        let racerWon = state.phase == "finale" && state.winner != "taxi"
        let posing = RaceK.POSE_PHASES.contains(state.phase) || racerWon
        if posing && abs(car.v) < RaceK.POSE_STILL && pumps.hops == 0 {
            let silent = glowBeat.avg < RaceK.SILENT
            let onBeat = !silent && glowBeat.pulse > RaceK.BEAT_PUMP && pumps.beatWas <= RaceK.BEAT_PUMP
            if state.t >= pumps.next && (onBeat || (silent && state.t >= pumps.next + RaceK.PUMP_QUIET)) {
                hyd.kick(RaceK.PUMP_STEPS[pumps.step % RaceK.PUMP_STEPS.count])
                pumps.step += 1
                pumps.next = state.t + RaceK.PUMP_GAP
            }
        }
        pumps.beatWas = glowBeat.pulse
        if pumps.hops > 0 && hyd.state.hop == 0 && state.t >= pumps.hopAt {
            hyd.kick("hop")
            pumps.hops -= 1
            pumps.hopAt = state.t + RaceK.HOP_GAP
        }
        hyd.update(dt)
        let h = hyd.state
        // The hop turns the whole car about the rear axle; the rams move the body on the wheels.
        rival.liftHop = h.hop
        rival.liftPosition = SIMD3(RaceK.REAR_AXLE * (1 - cos(h.hop)), -RaceK.REAR_AXLE * sin(h.hop), 0)
        rival.rigLift = h.lift
        rival.rigRoll = h.roll
        rival.rigPitch = h.pitch
    }

    private func setPhase(_ phase: String) {
        state.phase = phase
        state.phaseT = 0
    }

    // --- Where things may go ---------------------------------------------------------------------------

    private func overWater(_ z: Double) -> Bool {
        guard let banks = riverBanks() else { return false }
        return z > banks.z0 - 2 && z < banks.z1 + 2
    }
    private func ring(_ n: Node) -> Bool { n.gi == 0 || n.gi == GRID_I || n.gj == 0 || n.gj == GRID_J }

    private struct StartSpot { var lane: Lane; var s: Double; var x: Double; var z: Double; var d: Double }
    /// Mid-block spots the racer may turn up on: off the ring, off the water, in sight of the camera,
    /// SPOT_NEAR to SPOT_FAR from the taxi.
    private func spots() -> [StartSpot] {
        let net = cityNet!
        var out: [StartSpot] = []
        for lane in net.lanes {
            if lane.degenerate || lane.bare || isLaneClosed(lane.id) { continue }
            guard let a = net.nodeById[lane.from], let b = net.nodeById[lane.to] else { continue }
            if ring(a) && ring(b) { continue }
            let s = lane.length / 2
            if s < STOP_SETBACK + CAR_LEN / 2 { continue }
            let p = lane.path.at(s)
            if overWater(p.z) { continue }
            let d = hypot(p.x - taxi.x, p.z - taxi.z)
            if d < RaceK.SPOT_NEAR || d > RaceK.SPOT_FAR { continue }
            if !Sightline.sightlineClear(p.x, 2.2, p.z) { continue }
            out.append(StartSpot(lane: lane, s: s, x: p.x, z: p.z, d: d))
        }
        return out
    }

    private func apart(_ shared: [String]) -> RouteCost {
        let set = Set(shared)
        return .custom { lane in laneCost(lane) * (set.contains(lane.id) ? RaceK.SHARE_COST : 1) }
    }

    /// The corner to round: far (within a block of the farthest on offer), in sight, off the water,
    /// and among those the three the two cars' routes take most nearly as long to.
    private func chooseFinish(_ taxiFrom: RouteFrom, _ rivalFrom: RouteFrom) -> GridTarget? {
        let net = cityNet!
        var options: [(i: Int, j: Int, d: Int, gap: Double)] = []
        for i2 in 1..<GRID_I {
            for j2 in 1..<GRID_J {
                if net.nodeById["\(i2),\(j2)"] == nil { continue }
                let d = min(blockDistance(Spot(i: taxiFrom.i, j: taxiFrom.j), Spot(i: i2, j: j2)),
                            blockDistance(Spot(i: rivalFrom.i, j: rivalFrom.j), Spot(i: i2, j: j2)))
                if d < RaceK.FINISH_MIN || d > RaceK.FINISH_MAX { continue }
                let x = nodeX(i2, j2)
                let z = nodeZ(i2, j2)
                if overWater(z) { continue }
                if !Sightline.sightlineClear(x, 0.5, z) { continue }
                let taxiRoute = findRoute(taxiFrom, (i2, j2))
                let rivalRoute = findRoute(rivalFrom, (i2, j2), apart(routeLanes(taxiFrom, taxiRoute)))
                guard let taxiRoute, let rivalRoute, !taxiRoute.isEmpty, !rivalRoute.isEmpty else { continue }
                let gap = abs(estimateSeconds(taxiRoute, taxiFrom.d, taxiFrom.j) - estimateSeconds(rivalRoute, rivalFrom.d, rivalFrom.j))
                options.append((i2, j2, d, gap))
            }
        }
        if options.isEmpty { return nil }
        let far = options.map { $0.d }.max()!
        let pool = options.filter { $0.d >= far - 1 }.enumerated()
            .sorted { ($0.element.gap, $0.offset) < ($1.element.gap, $1.offset) }.prefix(3).map { $0.element }
        let pick = rng.pick(Array(pool))
        return GridTarget(i: pick.i, j: pick.j)
    }

    /// The lanes a route drives, in order (each once).
    private func routeLanes(_ from: RouteFrom, _ route: [Int]?) -> [String] {
        let net = cityNet!
        var ids: [String] = []
        var i = from.i, j = from.j
        for d in route ?? [] {
            guard let lane = net.laneOutByGrid(d, i, j) else { break }
            if !ids.contains(lane.id) { ids.append(lane.id) }
            let to = net.nodeById[lane.to]!
            i = to.gi
            j = to.gj
        }
        return ids
    }

    private func oppositeOf(_ lane: Lane) -> Lane? {
        let net = cityNet!
        guard let back = net.lanes.first(where: { $0.from == lane.to && $0.to == lane.from }) else { return nil }
        return back.degenerate ? nil : back
    }

    /// A stretch of street two cars can be put on, one each way: open, off the ring, long enough
    /// for both to be short of their hold lines, with its other lane open too.
    private func pullable(_ lane: Lane?) -> Bool {
        guard let lane, !lane.degenerate, !lane.bare, !isLaneClosed(lane.id) else { return false }
        let net = cityNet!
        guard let a = net.nodeById[lane.from], let b = net.nodeById[lane.to] else { return false }
        if ring(a) && ring(b) { return false }
        if lane.length - RaceK.PULL_FRONT < RaceK.PULL_BACK { return false }
        guard let back = oppositeOf(lane) else { return false }
        return !isLaneClosed(back.id)
    }

    // --- The offer ---------------------------------------------------------------------------------------

    /// Bring a racer now, if anywhere qualifies.
    @discardableResult func summon() -> Bool {
        let all = spots()
        if all.isEmpty { return false }
        let pool = all.enumerated()
            .sorted { (abs($0.element.d - RaceK.SPOT_IDEAL), $0.offset) < (abs($1.element.d - RaceK.SPOT_IDEAL), $1.offset) }
            .prefix(5).map { $0.element }
        let at = rng.pick(Array(pool))
        guard let car = traffic.enterGuest(near: XZ(x: at.x, z: at.z), isTruck: false) else { return false }
        traffic.wearSkin(car, { [unowned self] pos, quat, car in self.skin(pos, quat, car) }, rivalRoot)
        car.guestWreck = { [unowned self] in self.wreck() }
        car.guestMend = { [unowned self] in lastWreck = nil; rival.shellVisible = true }
        lastWreck = nil         // one group: a new racer takes it back from a wreck still lying (a crush)
        car.route = []
        car.chase = 0
        car.racer = false
        state.car = car
        state.finish = nil
        state.shared = nil
        state.startLanes = nil
        rival.position = SIMD3(car.x, 0, car.z)
        rival.shellVisible = true
        offerVisible = true
        state.fade = 0
        state.fading = 1
        state.offers += 1
        state.asked = false
        state.available = false
        state.rest = 0
        setPhase("offer")
        onEvent("arrived", RaceDetail(car: car))
        return true
    }

    private func offerOff(_ car: Car?) {
        if !state.available { return }
        state.available = false
        state.asked = false
        onEvent("unavailable", RaceDetail(car: car))
    }

    /// The first tap on the racer: it asks, with the stakes.
    @discardableResult func ask() -> Bool {
        if state.phase != "offer" || state.car == nil || state.asked || !state.available { return false }
        state.asked = true
        onEvent("asked", RaceDetail(car: state.car, win: RaceK.WIN_PAY, lose: RaceK.LOSE_COST))
        return true
    }

    /// The "Nope", once it has asked.
    @discardableResult func decline() -> Bool {
        if state.phase != "offer" || !state.asked { return false }
        state.asked = false
        state.available = false
        state.rest = RaceK.REST_TIME
        onEvent("declined", RaceDetail(car: state.car))
        return true
    }

    /// Off to `target`: by route, or, steered, by letting go of the taxi. The player drives there.
    private func sendTaxi(_ target: GridTarget) {
        if steered { taxi.parked = false } else { _ = routeTo(target) }
    }
    private func holdTaxi() {
        taxi.route = []
        taxi.pendingTarget = nil
        taxi.parked = true
    }

    /// The "Yep": the screen goes to black, and `stage` lands the start under it.
    @discardableResult func accept() -> Bool {
        if state.phase != "offer" || state.car == nil || interrupted() { return false }
        taxi.route = []
        taxi.pendingTarget = nil
        setPhase("cut")
        onEvent("accepted", RaceDetail(car: state.car))
        return true
    }

    // --- The start -----------------------------------------------------------------------------------------

    private struct Start { var lane: Lane; var s: Double; var back: Lane; var sb: Double; var d: Double; var home: GridTarget }
    /// The nearest stretch of side street with room for both, clear of other cars, with a junction
    /// at one end fit to be the line. Arterials only when no side street will do.
    private func chooseStart(_ sideOnly: Bool = true) -> Start? {
        let net = cityNet!
        var best: Start? = nil
        for lane in net.lanes {
            if !pullable(lane) { continue }
            if sideOnly && lane.klass == "arterial" { continue }
            let s = max(RaceK.PULL_BACK, min(lane.length - RaceK.PULL_FRONT, lane.length / 2))
            let p = lane.path.at(s)
            let back = oppositeOf(lane)!
            // Nor a street with a ramp truck parked in it: one of the two would start inside it.
            if isRigLane(lane.id) || isRigLane(back.id) { continue }
            let sb = max(RaceK.PULL_FRONT, min(back.length - RaceK.PULL_BACK, back.length - s))
            let q = back.path.at(sb)
            if overWater(p.z) || overWater(q.z) { continue }
            if !Sightline.sightlineClear(p.x, 2.2, p.z) || !Sightline.sightlineClear(q.x, 2.2, q.z) { continue }
            let d = hypot(p.x - taxi.x, p.z - taxi.z)
            if let best, d >= best.d { continue }
            let crowded = traffic.cars.contains { c in
                c !== taxi && c !== state.car && !c.crashed
                    && (hypot(c.x - p.x, c.z - p.z) < RaceK.START_CLEAR || hypot(c.x - q.x, c.z - q.z) < RaceK.START_CLEAR
                        || (c.lane === back && c.s < sb))
            }
            if crowded { continue }
            guard let home = chooseHome(lane) else { continue }
            best = Start(lane: lane, s: s, back: back, sb: sb, d: d, home: home)
        }
        return best ?? (sideOnly ? chooseStart(false) : nil)
    }

    /// Put a car on a lane, `s` along it, and hand it back to the traffic model there.
    private func place(_ car: Car, _ lane: Lane, _ s: Double) -> Bool {
        let net = cityNet!
        let p = lane.path.at(s)
        let t = lane.path.tangentAt(s)
        stageCar(car, p.x, p.z, atan2(-t.z, t.x))
        let to = net.nodeById[lane.to]!
        return releaseCar(car, net.dirOfLane(lane), to.gi, to.gj, lane.length - s)
    }

    /// Land the start under the black: both cars side by side (the rival out in the oncoming lane,
    /// `dragStart`), the two lanes shut to newcomers, the finish and the line chosen.
    @discardableResult func stage() -> Bool {
        if state.phase != "cut" { return false }
        let car = state.car
        let start = car != nil && !car!.crashed ? chooseStart() : nil
        guard let start, let car, place(taxi, start.lane, start.s), place(car, start.lane, start.s) else {
            finish("void")
            return false
        }
        taxi.parked = true
        taxi.route = []
        taxi.pendingTarget = nil
        car.v = 0
        car.route = []
        car.chase = 0
        car.racer = false
        car.roadblock = .infinity
        car.dragStart = true
        car.pass = 1
        car.passing = true
        car.passTarget = taxi
        car.passFrom = car.travelled
        state.startLanes = [start.lane.id, start.back.id]
        setClosedLanes(state.startLanes!, "race")
        taxi.holdsLine = true
        car.holdsLine = true
        guard let goal = chooseFinish(planOrigin(taxi), planOrigin(car)) else {
            finish("void")
            return false
        }
        state.finish = goal
        state.home = start.home
        state.taxiBack = false
        state.rivalBack = false
        state.winner = nil
        let out = findRoute(planOrigin(taxi), (goal.i, goal.j)) ?? []
        let turned = RouteFrom(i: goal.i, j: goal.j, d: out.last ?? planOrigin(taxi).d)
        var shared = routeLanes(planOrigin(taxi), out)
        for id in routeLanes(turned, findRoute(turned, (start.home.i, start.home.j))) where !shared.contains(id) { shared.append(id) }
        state.shared = shared
        setPhase("faceoff")
        let q = start.back.path.at(start.sb)
        onEvent("staged", RaceDetail(car: car, x: (taxi.x + q.x) / 2, z: (taxi.z + q.z) / 2))
        return true
    }

    /// The junction at one end of the start's lane that can be the line: off the ring and the water, in sight.
    private func chooseHome(_ lane: Lane) -> GridTarget? {
        let net = cityNet!
        for id in [lane.to, lane.from] {
            guard let n = net.nodeById[id] else { continue }
            if ring(n) || overWater(lineZ(n.gj)) || !Sightline.sightlineClear(n.x, 0.5, n.z) { continue }
            return GridTarget(i: n.gi, j: n.gj)
        }
        return nil
    }

    private func taxiGoal() -> GridTarget? { state.taxiBack ? state.home : state.finish }

    // --- The finish --------------------------------------------------------------------------------------

    /// Is the cross street at `node` empty for ARRIVAL_BOX_CLEAR back from the corner?
    private func boxClear(_ node: Node, _ behind: Lane, _ winnerCar: Car, _ loserCar: Car) -> Bool {
        !traffic.cars.contains { c in
            if c === winnerCar || c === loserCar || c.crashed { return false }
            if c.state == "turn" { return c.turn?.node == node.id }
            return c.lane !== behind && c.lane.to == node.id && c.lane.length - c.s < RaceK.ARRIVAL_BOX_CLEAR
        }
    }

    private struct ArrivalSpot { var lane: Lane; var s: Double; var back: Lane; var sb: Double; var behind: Lane; var from: Double; var d: Double; var goal: GridTarget }
    /// Where the finale is played: the winner at the top of a side street, the loser a block behind
    /// it on the street running straight in. On the winner's own heading first, then any.
    private func chooseArrival(_ winnerCar: Car, _ loserCar: Car, _ dir: Int? = nil) -> ArrivalSpot? {
        let net = cityNet!
        var best: ArrivalSpot? = nil
        for lane in net.lanes {
            if !pullable(lane) || lane.klass == "arterial" { continue }
            if let dir, net.dirOfLane(lane) != dir { continue }
            let back = oppositeOf(lane)!
            let x = net.nodeById[lane.from]
            let behind = x?.inbound.lazy.compactMap { net.laneById[$0] }
                .first { !$0.degenerate && net.dirOfLane($0) == net.dirOfLane(lane) }
            guard let x, let behind, !isLaneClosed(behind.id), !ring(net.nodeById[behind.from]!) else { continue }
            let s = max(RaceK.PULL_BACK, lane.length - RaceK.PULL_FRONT)
            if s < RaceK.ARRIVAL_CLEAR { continue }
            let p = lane.path.at(s)
            let sb = max(RaceK.PULL_FRONT, min(back.length - RaceK.PULL_BACK, back.length - s))
            let q = back.path.at(sb)
            let from = behind.length * RaceK.ARRIVAL_FROM
            let r = behind.path.at(from)
            if overWater(p.z) || overWater(q.z) || overWater(r.z) { continue }
            let d = hypot(p.x - winnerCar.x, p.z - winnerCar.z)
            if let best, d >= best.d { continue }
            if !Sightline.sightlineClear(p.x, 2.2, p.z) || !Sightline.sightlineClear(q.x, 2.2, q.z) { continue }
            let crowded = traffic.cars.contains { c in
                c !== winnerCar && c !== loserCar && !c.crashed
                    && (c.lane === lane || c.lane === back || c.lane === behind
                        || hypot(c.x - p.x, c.z - p.z) < RaceK.START_CLEAR || hypot(c.x - r.x, c.z - r.z) < RaceK.START_CLEAR)
            }
            if crowded || !boxClear(x, behind, winnerCar, loserCar) { continue }
            let to = net.nodeById[lane.to]!
            best = ArrivalSpot(lane: lane, s: s, back: back, sb: sb, behind: behind, from: from, d: d, goal: GridTarget(i: to.gi, j: to.gj))
        }
        return best ?? (dir != nil ? chooseArrival(winnerCar, loserCar) : nil)
    }

    /// Land the finish's cut to the loser under the black: the winner stood at the line, the loser
    /// rolling in a block out. With nowhere to play it, straight to the word.
    @discardableResult func stageArrival() -> Bool {
        if state.phase != "finale" || state.step != "cut" { return false }
        let car = state.car
        let taxiWon = state.winner == "taxi"
        var spot: ArrivalSpot? = nil
        if let car, !car.crashed {
            spot = chooseArrival(taxiWon ? taxi : car, taxiWon ? car : taxi, state.homeDir)
        }
        // Nowhere to stage it: a steered taxi drives on, and a brake held on a free car backs it up.
        guard let spot, let car else {
            if steered { state.brakeTaxi = false }
            result()
            return false
        }
        let winnerCar = taxiWon ? taxi : car
        let loserCar = taxiWon ? car : taxi
        if !place(winnerCar, spot.lane, spot.s) || !place(loserCar, spot.behind, spot.from) {
            if steered { state.brakeTaxi = false }
            result()
            return false
        }
        hideFinish()
        taxi.route = []
        taxi.pendingTarget = nil
        car.route = []
        car.dragStart = false
        // Out in the oncoming lane again, beside where the taxi is or will be (`parkedOut`).
        car.racePass = true
        car.passing = true
        car.pass = 1
        car.passTarget = taxi
        car.passFrom = car.travelled
        car.parkedOut = true
        if taxiWon {
            taxi.parked = true
            car.roadblock = 0
            car.braking = false
        } else {
            car.roadblock = .infinity
            taxi.parked = false
        }
        state.brakeTaxi = false
        winnerCar.v = 0
        loserCar.v = RaceK.ARRIVAL_ROLL
        setClosedLanes([spot.lane.id, spot.back.id, spot.behind.id], "race")
        state.arrival = RaceArrival(lane: spot.lane, stopS: spot.s, goal: spot.goal, braking: false)
        if taxiWon {
            car.chase = RaceK.ARRIVAL_CHASE
            planRacer(car, spot.goal)
        } else { _ = routeTo(spot.goal) }
        state.step = "drive-in"
        state.stepT = 0
        onEvent("arrival", RaceDetail(car: car, winnerCar: winnerCar, loser: loserCar))
        return true
    }

    private func result() {
        state.step = "result"
        state.stepT = 0
        onEvent("decided", RaceDetail(car: state.car, winner: state.winner, loser: state.winner == "taxi" ? state.car : taxi))
    }

    private func updateFinale(_ dt: Double, _ car: Car) {
        state.stepT += dt
        let taxiWon = state.winner == "taxi"
        if state.step == "hold" {
            if taxiWon { state.brakeTaxi = true } else { car.roadblock = .infinity }
            if state.stepT >= (snapCut ? RaceK.WINNER_HOLD : RaceK.WINNER_HOLD_CLASSIC) {
                state.step = "cut"
                state.stepT = 0
                onEvent("arrival-cut", RaceDetail(car: car, winner: state.winner))
            }
        } else if state.step == "cut" {
            if state.stepT >= RaceK.ARRIVAL_CUT_MAX { stageArrival() }
        } else if state.step == "drive-in" {
            let loserCar = taxiWon ? car : taxi
            let a = state.arrival!
            // The player steering off the route in (the web compares the target's identity).
            let steered = !taxiWon && !sameTarget(taxi.pendingTarget, a.goal)
            if steered || state.stepT > RaceK.DRIVE_IN_MAX {
                result()
                return
            }
            if !a.braking && loserCar.lane === a.lane && loserCar.state == "drive" && loserCar.s + stopDistance(loserCar.v) >= a.stopS {
                state.arrival!.braking = true
                if taxiWon { car.roadblock = .infinity } else { state.brakeTaxi = true }
                onEvent("skid", RaceDetail(car: loserCar))
            }
            if state.arrival!.braking && loserCar.v < 0.05 {
                if !taxiWon {
                    state.brakeTaxi = false
                    taxi.route = []
                    taxi.pendingTarget = nil
                    taxi.parked = true
                }
                result()
            }
        } else if state.step == "result" && state.stepT >= RaceK.RESULT_HOLD {
            finish(taxiWon ? "won" : "lost")
        }
    }

    // --- Routing the rival -------------------------------------------------------------------------------

    /// Route the racer at `goal`. Off the drag start there is no right off the line: it is out in
    /// the oncoming lane, and a right from there cuts across the taxi's nose.
    private func planRacer(_ car: Car, _ goal: GridTarget, _ base: RouteCost = .lane) {
        let from = planOrigin(car)
        let right = car.dragStart ? cityNet.laneOutByGrid(rightOf(from.d), from.i, from.j) : nil
        var route: [Int]? = nil
        if let right { route = findRoute(from, (goal.i, goal.j), .custom { lane in lane === right ? .infinity : base.of(lane) }) }
        if route == nil { route = findRoute(from, (goal.i, goal.j), base) }
        if let route, !route.isEmpty {
            car.route = route
            car.routeConsumed = false
        }
    }

    private func steerToFinish(_ car: Car) {
        if !car.route.isEmpty { return }
        guard let goal = state.rivalBack ? state.home : state.finish else { return }
        planRacer(car, goal, state.shared != nil ? apart(state.shared!) : .lane)
    }

    // --- The count -----------------------------------------------------------------------------------------

    private func lineUp() {
        let goal = state.finish!
        state.finishShown = !lateReveal
        if !lateReveal { showFinish() }
        setPhase("reveal")
        onEvent("lined-up", RaceDetail(car: state.car, x: nodeX(goal.i, goal.j), z: nodeZ(goal.i, goal.j), finish: goal))
    }

    /// Side by side and the finish shown (the owner, once the camera is back): the count. With
    /// `readyGate` (`?racetap=classic`) the racer asks "Ready?" first.
    func countIn() {
        if state.phase != "reveal" { return }
        revealFinish()
        if !readyGate {
            startCount()
            return
        }
        setPhase("ready")
        state.nagged = false
        onEvent("ready", RaceDetail(car: state.car))
    }

    /// The owner, as the camera lands on the finish: put it down.
    func revealFinish() {
        if state.phase != "reveal" || state.finishShown == true { return }
        state.finishShown = true
        showFinish()
    }

    /// The tap on the racer's "Ready?": start the count.
    @discardableResult func ready() -> Bool {
        if state.phase != "ready" { return false }
        onEvent("readied", RaceDetail(car: state.car))
        startCount()
        return true
    }

    private func startCount() {
        state.count = RaceK.COUNTDOWN + 1
        state.locoWas = loco()
        state.rocketArmed = false
        state.early = state.locoWas
        setPhase("countdown")
    }

    private func go() {
        let car = state.car!
        setPhase("racing")
        state.races += 1
        state.taxiTime = nil
        state.rivalTime = nil
        setClosedLanes([], "race")
        taxi.holdsLine = false
        car.roadblock = 0
        car.holdsLine = false
        car.braking = false
        car.chase = rivalChase
        car.racer = true
        car.route = []
        offerVisible = false
        steerToFinish(car)
        sendTaxi(state.finish!)
        onEvent("go", RaceDetail(car: car))
        if rocketStart && state.rocketArmed && loco() && !taxi.crashed {
            // Down on the "2" and still down: the drift's tier-1 kick off the line.
            if let kick { kick() } else { launchKick(taxi) }
            state.rocketStarts += 1
            onEvent("rocket-start", RaceDetail(car: car))
        } else if fishtail && state.early && loco() && !taxi.crashed {
            // Down from the "3": the tail steps out and back before it goes.
            launchFishtail(taxi)
            state.fishtails += 1
            onEvent("fishtail", RaceDetail(car: car))
        }
        state.rocketArmed = false
        state.early = false
    }

    // --- Endings -------------------------------------------------------------------------------------------

    private func finish(_ result: String) {
        let car = state.car
        state.lastResult = result
        if result == "won" { state.wins += 1 }
        else if result == "lost" { state.losses += 1 }
        else { state.voids += 1 }
        hideFinish()
        onEvent(result, RaceDetail(car: car, finish: state.finish))
        if state.finish != nil && (sameTarget(taxi.pendingTarget, state.finish) || sameTarget(taxi.pendingTarget, state.home)
            || sameTarget(taxi.pendingTarget, state.arrival?.goal)) {
            taxi.route = []
            taxi.pendingTarget = nil
        }
        taxi.parked = false
        state.brakeTaxi = false
        state.step = nil
        state.arrival = nil
        if let car { car.parkedOut = false }
        // A race run is the racer's cue to go; one called off keeps it in town.
        if let car, !car.crashed, result != "won", result != "lost" { rest() }
        else { leave() }
    }

    private func rest() {
        let car = state.car!
        setClosedLanes([], "race")
        taxi.holdsLine = false
        hideFinish()
        car.roadblock = 0
        car.holdsLine = false
        car.braking = false
        car.chase = 0
        car.racer = false
        car.route = []
        state.finish = nil
        state.shared = nil
        state.startLanes = nil
        state.asked = false
        state.available = false
        state.rest = RaceK.REST_TIME
        offerVisible = true
        setPhase("offer")
    }

    private func leave() {
        setClosedLanes([], "race")
        taxi.holdsLine = false
        offerVisible = false
        hideFinish()
        let car = state.car
        setPhase("leaving")
        guard let car else { return }
        car.roadblock = 0
        car.holdsLine = false
        car.braking = false
        car.chase = 0
        car.racer = false
        car.route = []
        // Off the far side of the island from the taxi.
        let exit = GridTarget(i: Double(taxi.i) > Double(GRID_I) / 2 ? 0 : GRID_I, j: Double(taxi.j) > Double(GRID_J) / 2 ? 0 : GRID_J)
        state.exit = exit
        planRacer(car, exit)
    }

    private func retire() {
        if let car = state.car { traffic.retireGuest(car) }
        state.car = nil
        state.startLanes = nil
        state.finish = nil
        state.shared = nil
        rival.shellVisible = false
        offerVisible = false
        hideFinish()
        setClosedLanes([], "race")
        setPhase("waiting")
        state.cooldown = soon ? RaceK.SOON_WAIT * 3 : RaceK.ARRIVE_WAIT
        state.dueAt = soon ? 0 : delivered() + rng.int(RaceK.DROPS_BETWEEN.0, RaceK.DROPS_BETWEEN.1)
    }

    /// The ring at the corner to round; the flag only over the line home (`midFlag` flags both).
    private func showFinish(_ at: GridTarget? = nil, isHome: Bool = false) {
        let at = at ?? state.finish!
        finishRing.position = SIMD3(nodeX(at.i, at.j), ROAD_Y + RING_Y, nodeZ(at.i, at.j))
        finishRing.appear()
        flagPosition = SIMD3(nodeX(at.i, at.j), RaceK.FINISH_FLAG_Y, nodeZ(at.i, at.j))
        flagVisible = midFlag || isHome
    }
    private func hideFinish() {
        if finishRing.visible { finishRing.vanish() }
        flagVisible = false
    }

    private func near(_ car: Car, _ target: GridTarget, _ reach: Double) -> Bool {
        hypot(car.x - nodeX(target.i, target.j), car.z - nodeZ(target.i, target.j)) < reach
    }

    /// The traffic model's draw for the guest: the body's pose, and the front wheels' steer.
    private func skin(_ pos: SIMD3<Double>, _ quat: SIMD4<Double>, _ car: Car) {
        rival.position = pos
        rival.quaternion = quat
        rival.wheelAngle = car.wheelAngle
    }

    /// The racer written off: its shell handed to the wreck path as it stands, and the live one hidden.
    /// The web clones `rival.shell` (ghost outlines stripped, materials cloned with `alphaHash = false`
    /// and `opacity = 1`) at the group's world transform. The app has no clone: the clone is drawn by
    /// the live group itself, which nothing else needs until the run resets (`pose(kit:)`, while
    /// `lastWreck.draw` is set). `warmWreckOf`'s hidden prototype ('raceRivalWreckWarm') is three's
    /// shader warm-up and has nothing to do on Metal, whose pipelines are built at launch.
    private func wreck() -> AnyObject? {
        let shell = RaceWreck(position: rival.position, quaternion: rival.quaternion, mesh: rival)
        rival.shellVisible = false
        lastWreck = shell
        return shell
    }

    // --- The frame -------------------------------------------------------------------------------------------

    func update(_ dt: Double) {
        state.t += dt
        state.phaseT += dt
        let car = state.car
        // One the monster wheels flattened is up again in a few seconds, and still in the race.
        if let car, car.crashed, !car.flat {
            state.car = nil
            offerVisible = false
        }

        switch state.phase {
        case "waiting":
            if !blocked() && (dueNow() ?? (delivered() >= state.dueAt)) {
                if atOnce() { state.cooldown = min(state.cooldown, RaceK.BREAK_WAIT) }
                state.cooldown -= dt
                if state.cooldown <= 0 && !summon() { state.cooldown = RaceK.RETRY_WAIT }
            }
        case "offer":
            guard let car, !car.crashed || car.flat else {
                offerOff(car)
                leave()
                break
            }
            state.rest = max(0, state.rest - dt)
            // Within a few blocks, or in the frame: one block of slack once it is up, so it does not flick.
            let near2 = atOnce() || blockDistance(Spot(i: taxi.i, j: taxi.j), Spot(i: car.i, j: car.j)) <= RaceK.NEAR_BLOCKS + (state.available ? 1 : 0)
            let inView = !near2 && seen(car, state.available)
            let available = state.rest == 0 && (near2 || inView) && canStart() && !interrupted()
            if available && !state.available {
                state.available = true
                onEvent("available", RaceDetail(car: car, near: near2))
            } else if !available {
                offerOff(car)
            }
        case "cut":
            // The owner's wipe lands the start; if it never does, call it off.
            if car == nil || state.phaseT > 3 { finish("void") }
        case "faceoff", "reveal":
            guard car != nil else { finish("void"); break }
            if !taxi.route.isEmpty { holdTaxi() }
            if interrupted() { finish("void"); break }
            if state.phase == "faceoff" {
                if state.phaseT > RaceK.FACEOFF { lineUp() }
            } else if state.phaseT > RaceK.REVEAL_MAX {
                countIn()
            }
        case "ready":
            guard let car else { finish("void"); break }
            if !taxi.route.isEmpty { holdTaxi() }
            if interrupted() { finish("void"); break }
            if state.nagged != true && state.phaseT > RaceK.READY_NAG {
                state.nagged = true
                onEvent("ready-nag", RaceDetail(car: car))
            }
            if state.phaseT > RaceK.READY_MAX { startCount() }
        case "countdown":
            guard car != nil else { finish("void"); break }
            if !taxi.route.isEmpty { holdTaxi() }
            let left = Int((Double(RaceK.COUNTDOWN) - state.phaseT / RaceK.COUNT_STEP).rounded(.up))
            if left < state.count && left > 0 {
                state.count = left
                onEvent("count", RaceDetail(n: left))
            }
            // Only a fresh press counts, and only on the number it came down on.
            let held = loco()
            if held && !state.locoWas {
                state.rocketArmed = state.count == RaceK.ROCKET_COUNT
                state.early = state.count == RaceK.EARLY_COUNT
            }
            if !held {
                state.rocketArmed = false
                state.early = false
            }
            state.locoWas = held
            if state.phaseT >= Double(RaceK.COUNTDOWN) * RaceK.COUNT_STEP { go() }
        case "finale":
            guard let car else { finish("void"); break }
            updateFinale(dt, car)
        case "racing":
            guard let car else { finish("void"); break }
            if !state.taxiBack && near(taxi, state.finish!, ARRIVE_RADIUS) {
                state.taxiBack = true
                showFinish(state.home, isHome: true)
                sendTaxi(state.home!)
                onEvent("rounded", RaceDetail(car: car, home: state.home))
            }
            if !state.rivalBack && near(car, state.finish!, ARRIVE_RADIUS) {
                state.rivalBack = true
                car.route = []
            }
            // A route that ran out short of the goal (a missed turn) is laid again.
            let goal = taxiGoal()!
            if sameTarget(taxi.pendingTarget, goal) && taxi.route.isEmpty && !near(taxi, goal, ARRIVE_RADIUS) {
                _ = routeTo(goal)
            }
            steerToFinish(car)
            let taxiHome = state.taxiBack && near(taxi, state.home!, ARRIVE_RADIUS)
            let rivalHome = state.rivalBack && near(car, state.home!, ARRIVE_RADIUS)
            if taxiHome || rivalHome {
                state.winner = taxiHome ? "taxi" : "rival"
                let w = taxiHome ? taxi : car
                state.homeDir = w.state == "turn" ? w.dOut : w.d
                if taxiHome { state.taxiTime = state.phaseT } else { state.rivalTime = state.phaseT }
                setPhase("finale")
                state.step = "hold"
                state.stepT = 0
                onEvent("home", RaceDetail(car: car, winner: state.winner))
            } else if state.phaseT > RaceK.RACE_MAX {
                finish("void")
            }
        case "leaving":
            guard let car else { retire(); break }
            let ex = state.exit
            let home = ex != nil && near(car, ex!, RaceK.EXIT_REACH)
            let away = hypot(car.x - taxi.x, car.z - taxi.z) > SPAWN_CLEARANCE
            if state.fading >= 0 && (home || state.phaseT > RaceK.LEAVE_MAX || (away && state.phaseT > 4)) {
                state.fading = -1
            }
            if car.route.isEmpty && state.fading >= 0, let ex {
                if let route = findRoute(planOrigin(car), (ex.i, ex.j)), !route.isEmpty {
                    car.route = route
                    car.routeConsumed = false
                }
            }
            if state.fading < 0 && state.fade <= 0 { retire() }
        default:
            break
        }

        if state.fading != 0 {
            state.fade = clamp01(state.fade + state.fading * dt / RaceK.FADE_TIME)
            if state.fade == 1 && state.fading > 0 { state.fading = 0 }
        }
        rival.fadersOpacity = state.fade
        if rival.shellVisible { Race.pulseStep(&glowBeat, bass(), dt) }
        pumpFrame(dt)
        do {
            // A flare does three things at once: opacity from GLOW_REST to full, the pad grows by
            // GLOW_SWELL, and the colour runs hot by GLOW_HOT (additive, so over 1 it whitens).
            let beat = glowBeat.avg < RaceK.SILENT ? RaceK.GLOW_IDLE : glowBeat.pulse
            rival.glowOpacity = state.fade * (RaceK.GLOW_REST + (1 - RaceK.GLOW_REST) * beat)
            rival.glowScale = 1 + RaceK.GLOW_SWELL * beat
            rival.glowColor = glowColor * (1 + RaceK.GLOW_HOT * beat)
        }
        if offerVisible, let car = state.car { offerPosition = SIMD3(car.x, 0, car.z) }
        if flagVisible {
            clothYaw = sin(state.t * 5.5 + 1) * 0.25
            flagPosition.y = RaceK.FINISH_FLAG_Y + sin(state.t * 2.4) * 0.25
        }
        if finishRing.visible { finishRing.update(state.t) }
    }

    // --- What the owner asks ---------------------------------------------------------------------------------

    /// Is the pill down through the count? The owner does the burnout off this (`raceBurnout`).
    func burningOut() -> Bool { state.phase == "countdown" && loco() && !taxi.crashed }
    /// Steered: is the taxi the race's rather than the player's? Side by side until the green, and from
    /// the cut to the finish's drive-in, which is staged. Not on the way there or back.
    func holdsTaxi() -> Bool {
        (RaceK.LOCKED.contains(state.phase) && state.phase != "cut") || (state.phase == "finale" && state.arrival != nil)
    }
    /// Steered: the junction to drive to, the turnaround and then the line, or nil.
    func goal() -> GridTarget? { steered && state.phase == "racing" ? taxiGoal() : nil }
    /// Is the race holding the taxi's brake (the winner pulling up, the loser skidding in)?
    func brakesTaxi() -> Bool { state.brakeTaxi }
    /// The racer's tap target, while it is offering: is 'race-offer' pickable (kind 'racer')?
    func pickables() -> Bool { offerVisible && state.phase == "offer" && state.available }
    /// Is the racer offering, its tag up and waiting on a tap?
    func offering() -> Bool { state.phase == "offer" && state.available }
    /// Is the board held? From the tap to the line, as for a getaway.
    func holdsBoard() -> Bool { RaceK.ACTIVE.contains(state.phase) }
    /// From the second tap to the green: taps on the map are ignored (no backing out).
    func locked() -> Bool { RaceK.LOCKED.contains(state.phase) }
    /// Is the taxi taken for a race? The depot and the drive-through refuse it.
    func busy() -> Bool { RaceK.ACTIVE.contains(state.phase) }
    /// Is anything of a race on, from the tap to the line?
    func active() -> Bool { RaceK.ACTIVE.contains(state.phase) }
    /// Is the start waiting on the camera's look at the finish?
    func revealing() -> Bool { state.phase == "reveal" }
    /// Where the bubble pins: the rival's roof, or nil with no rival on the road.
    func rivalAt() -> XZ? { state.car.map { XZ(x: $0.x, z: $0.z) } }
    /// The offer lapses (the break it was made in is over): the racer drives off, a race on carries on.
    func withdraw() {
        if state.phase != "offer" { return }
        offerOff(state.car)
        leave()
    }
    /// Called off a run ending, so a race cannot outlive it.
    func abandon() {
        if state.phase == "waiting" || state.phase == "leaving" { return }
        taxi.parked = false
        leave()
    }
    /// Play again: the racer off the road on the spot, whatever the race was doing, and the run's
    /// tallies and first-race countdown as the system was built.
    func reset() {
        lastWreck = nil         // the crash's reset took its shell off the scene
        if state.phase != "waiting" && state.phase != "leaving" { leave() }
        taxi.parked = false
        retire()
        // `Object.assign(state, freshState)`: the literal's keys only.
        let keep = (state.shared, state.finishShown, state.nagged, state.homeDir)
        state = freshState
        (state.shared, state.finishShown, state.nagged, state.homeDir) = keep
    }
    /// For tools/race.mjs's sweep.
    func setRivalChase(_ v: Double) { rivalChase = v }
    func settle() { finishRing.settle() }

    // --- The meshes ------------------------------------------------------------------------------------------

    /// The web has no InstancedMesh here.
    func instances() -> [String: InstanceSet] { [:] }

    /// The replay's tape over `rival.group` (Game/GuestWreck.swift): the group, the shell and the
    /// two front wheels, which are what move while it drives.
    var tapeRoot: AnyObject { rivalRoot }
    private(set) lazy var tapeParts: [GuestTapePart] = [
        .pose({ [unowned self] in rival.position }, { [unowned self] in rival.position = $0 },
              { [unowned self] in rival.quaternion }, { [unowned self] in rival.quaternion = $0 }),
        .shown({ [unowned self] in rival.shellVisible }, { [unowned self] in rival.shellVisible = $0 }),
        .turn(1, { [unowned self] in rival.wheelAngle }, { [unowned self] in rival.wheelAngle = $0 }),
    ]

    /// The wreck's clone, drawn by the live group (Game/GuestWreck.swift): at the shell's pose, the
    /// shell shown, the dissolve off (`alphaHash = false`, `opacity = 1`), the ghost outlines
    /// stripped, the wreckage's scorch on every draw, and the glow at full (its cloned material's
    /// `opacity = 1`; nothing writes it again). Before the impact on the replay's tape the draw is
    /// hidden and the group is the live racer the tape recorded.
    private var painter: GuestWreckPainter?
    private func poseWreck(_ kit: Kit) {
        if painter == nil { painter = kit.node("race-rival").flatMap { g in
            GuestWreckPainter(kit: kit, group: g, shell: kit.node("race-rival-shell", under: g), hidden: [])
        } }
        if painter?.pose(lastWreck) == true, let g = kit.node("race-rival") { kit.node("race-rival-glow", under: g)?.materialOpacity = 1 }
    }

    /// Write the kit's nodes as the web leaves its meshes after `update`.
    func pose(kit: Kit) {
        func q(_ v: SIMD4<Double>) -> simd_quatf { simd_quatf(ix: Float(v.x), iy: Float(v.y), iz: Float(v.z), r: Float(v.w)) }
        if let group = kit.node("race-rival") {
            group.setPosition(rival.position.x, rival.position.y, rival.position.z)
            group.quaternion = q(rival.quaternion)
            group.scale = SIMD3(repeating: Float(CAR_SCALE))
            if let shell = kit.node("race-rival-shell", under: group) { shell.visible = rival.shellVisible }
            if let lift = kit.node("race-rival-lift", under: group) {
                lift.setEuler(0, 0, rival.liftHop)
                lift.setPosition(rival.liftPosition.x, rival.liftPosition.y, rival.liftPosition.z)
            }
            if let rig = kit.node("race-rival-rig", under: group) {
                rig.setPosition(0, rival.rigLift, 0)
                rig.setEuler(rival.rigRoll, 0, rival.rigPitch)
            }
            // wheelAnchors' order: the two rear wheels, then the two front ones, which steer.
            for name in ["race-rival-wheel-2", "race-rival-wheel-3"] {
                kit.node(name, under: group)?.setEuler(0, rival.wheelAngle, 0)
            }
            // The dissolve. The body, the stripe and the wheels are `alphaHash` materials whose
            // `opacity` is `state.fade` (0..1 over FADE_TIME): a dithered dissolve, not a blend.
            for name in ["race-rival-body", "race-rival-stripe", "race-rival-wheel-0", "race-rival-wheel-1", "race-rival-wheel-2", "race-rival-wheel-3"] {
                guard let n = kit.node(name, under: group) else { continue }
                n.dissolve = true
                n.opacity = Float(rival.fadersOpacity)
            }
            if let glow = kit.node("race-rival-glow", under: group) {
                // The underglow's material (unlit, additive, vertex alpha, depthWrite off) is built
                // with `opacity: 0`, and each frame the web sets `material.opacity = glowOpacity`
                // (absolute: fade * (GLOW_REST + (1 - GLOW_REST) * beat)) and `material.color =
                // racerGlow * (1 + GLOW_HOT * beat)` (linear, over 1 on a kick). The kit caught the
                // material at 0, so the opacity goes in whole (`materialOpacity`); the vertex alpha
                // (the colour's fourth component: solid under the car, 0 at the rim) is the bake's.
                // The colour goes in whole too (`materialColor`): the kit caught it on a kick.
                glow.scale = SIMD3(Float(rival.glowScale), 1, Float(rival.glowScale))
                glow.materialOpacity = Float(rival.glowOpacity)
                glow.materialColor = SIMD3(Float(rival.glowColor.x), Float(rival.glowColor.y), Float(rival.glowColor.z))
            }
        }
        poseWreck(kit)
        if let offer = kit.node("race-offer") {
            offer.visible = offerVisible
            offer.setPosition(offerPosition.x, offerPosition.y, offerPosition.z)
        }
        if let ring = kit.node("race-finish-ring") {
            // The disc and its four layers ('ringRim', 'ringFill', 'ringSweep', 'ringDot') as the fare
            // board poses its own (FaresPose.swift `RingNodes`): baked white, the checkpoint look.
            // 'ringSweep' turns by the uniform `uHead` (`finishRing.sweepHead`), as there.
            RingNodes(kit, ring).pose(finishRing, baked: finishRing.color)
        }
        if let flag = kit.node("race-flag") {
            flag.visible = flagVisible
            flag.setPosition(flagPosition.x, flagPosition.y, flagPosition.z)
            kit.node("race-flag-hinge", under: flag)?.setEuler(0, clothYaw, 0)
        }
    }
}
