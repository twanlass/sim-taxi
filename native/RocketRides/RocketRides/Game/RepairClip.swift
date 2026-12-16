import Foundation
import simd

// game/repairclip.js: the depot, acted out, for the repair card (NewMove.REPAIR). A smoking
// stand-in comes up the lane and turns in, the door comes down to its gap and the shop welds, and the
// door goes up on a clean car that drives back out. It is not a reel: the visit from the lane on is
// the opening's script (Game/Opening.swift: `entryPath`, `exitPath`, VISIT, REPAIR_GAP), so
// `scriptVisit` runs that script again into a list of frames, as the web does. Two things are
// deliberately not the game's (the web's choices): the shop works CLIP_REPAIR rather than REPAIR, and
// the car never waits at the kerb for a gap, because a loop is watched more than once.
//
// The pieces:
//   scriptVisit      repairclip.js `scriptVisit`, line for line (pure)
//   framePoses       moveclip.js `framePoses`: the box the car sweeps plus the door's top
//   RepairClipRun    `createRepairClip`'s clock, frame lookup, framing and seam, without meshes,
//                    so tools/cliptrace runs it as it is (`tools/cliptrace.mjs`, the `repair` rows)
//   RepairClipFilm   the same with the stand-in, its damage rig, the door and the welder
//                    (Game/RepairClipFilm.swift)
//
// On the default path the repair card never goes up (main.js: the depot's line, game/depotcall.js,
// took its trigger; `?repairtip=classic` brings it back). It opens from `-newmove repair[,t]`, as
// the web's `__taxi.newMove.open('repair')`.

/** Seconds of shop work in the clip: REPAIR is 2.4, which is long to sit through on a loop. */
let CLIP_REPAIR = 1.2
/** How far down the lane short of the turn-in the clip starts: enough to see the smoke first. */
private let LEAD = 3.0
/** And how long it runs on up the lane after the car is back on it. */
private let TAIL = 0.35
/** How hurt the stand-in is: under SMOKE_FRACTION, which is when the card went up for real. */
let STAND_IN_HP = 0.3
private let STEP = 1.0 / 60
// The turn signal, as traffic.js blinks it (TURN_SIGNAL_HZ / TURN_SIGNAL_DUTY there).
private let SIGNAL_HZ = 1.1
private let SIGNAL_DUTY = 0.6

private func smoothstep(_ k: Double) -> Double { k <= 0 ? 0 : k >= 1 ? 1 : k * k * (3 - 2 * k) }

/// One frame of the visit: where the car is, its lamps, the door (0 shut, 1 up), the shop.
struct VisitFrame {
    var x, z, yaw, lift, pitch, v: Double
    var phase: String
    var brake: Double, signal: Double
    var door: Double
    var work: Bool, repaired: Bool
}

struct VisitScript {
    let frames: [VisitFrame]
    let step: Double
    let loop: Double
}

/// repairclip.js `scriptVisit`: the whole visit as a list of frames, STEP apart.
func scriptVisit(_ site: GarageSite, pavementY: Double = OpeningData.shared.PAVEMENT_Y) -> VisitScript? {
    let V = VISIT
    guard let inPath = entryPath(site) else { return nil }
    let outPath = exitPath(site)
    let mouth = inPath.mouth
    // As opening.js holds it: DOOR_CLEAR (0.3) short of the curtain, if the door is not up yet.
    let doorHoldS = inPath.filletLength + (site.kerbX - (site.curtainX + TAXI_TAILPIPE_BACK + 0.3))
    var frames: [VisitFrame] = []
    var car = (x: mouth.x, z: mouth.z - LEAD, yaw: -Double.pi / 2, v: V.ENTER_V, pitch: 0.0, pitchV: 0.0)
    var phase = "lane"
    var clock = 0.0
    var sIn = 0.0
    var s = 0.0
    var opened = 0.0
    var door = 0.0
    var closing = 0.0
    var signalT = 0.0
    var mounted = false, climbed = false, dropped = false, landed = false
    var repaired = false
    var work = false
    var lift = 0.0
    var brake = 0.0

    // Toward a speed at the opening's own rates.
    func toward(_ target: Double, _ dt: Double) {
        let before = car.v
        car.v = target < car.v ? max(target, car.v - V.BRAKE * dt) : min(target, car.v + V.ACCEL * dt)
        brake = car.v < before - 1e-6 ? 1 : 0
    }
    func along(_ p: XZ, _ t: XZ) {
        car.x = p.x
        car.z = p.z
        car.yaw = jsAtan2(-t.z, t.x)
    }

    var guardN = 0
    while guardN < 60 * 30 && phase != "end" {
        guardN += 1
        let dt = STEP
        clock += dt
        let v0 = car.v
        var signal = false
        if phase == "lane" {
            signal = true
            car.z += car.v * dt
            if car.z >= mouth.z { phase = "enter"; sIn = car.z - mouth.z; clock = 0; along(inPath.at(sIn), inPath.tangentAt(sIn)) }
        } else if phase == "enter" || (phase == "shut" && car.v > 0) {
            if phase == "enter" {
                opened = min(1, opened + dt / V.DOOR_TIME)
                door = 1 - (1 - opened) * (1 - opened)
            }
            let stopAt = opened < 1 ? doorHoldS : inPath.total
            let room = max(0, stopAt - sIn)
            let cruise = sIn < inPath.filletLength ? V.ENTER_V : V.IN_CREEP
            toward(min(cruise, (2 * V.BRAKE * room).squareRoot()), dt)
            sIn = min(sIn + car.v * dt, stopAt)
            along(inPath.at(sIn), inPath.tangentAt(sIn))
            signal = sIn < inPath.filletLength
            let drop = smoothstep((car.x - (site.kerbX + V.DROP_FROM)) / (V.DROP_TO - V.DROP_FROM))
            lift = pavementY * (1 - drop)
            if !mounted && drop < 1 { mounted = true; car.pitchV += V.MOUNT_PITCH }
            if !climbed && drop <= 0 { climbed = true; car.pitchV -= V.MOUNT_SETTLE }
            if sIn >= inPath.total - 1e-6 && car.v < 0.05 { car.v = 0 }
            // The clip's one cut: the door starts down as soon as the whole car is behind the curtain.
            if phase == "enter" && opened >= 1 && car.x + TAXI_TAILPIPE_BACK < site.curtainX - 0.1 {
                phase = "shut"
                clock = 0
            }
        }
        if phase == "shut" {
            let k = min(1, clock / (V.DOOR_SHUT * (1 - REPAIR_GAP)))
            door = 1 - k * (1 - REPAIR_GAP)
            if k >= 1 {
                // Turned round behind the gap, under the first flash, as the game does it.
                phase = "repair"
                clock = 0
                repaired = true
                work = true
                along(outPath.at(0), outPath.tangentAt(0))
                car.v = 0
                car.pitch = 0
                car.pitchV = 0
                lift = pavementY
            }
        } else if phase == "repair" {
            brake = 0
            if clock >= CLIP_REPAIR { phase = "door"; clock = 0; work = false }
        } else if phase == "door" {
            let k = min(1, clock / (V.DOOR_TIME * (1 - REPAIR_GAP)))
            door = REPAIR_GAP + (1 - REPAIR_GAP) * (1 - (1 - k) * (1 - k))
            if k >= 1 { phase = "reveal"; clock = 0 }
        } else if phase == "reveal" {
            brake = 1
            if clock >= V.REVEAL { phase = "roll"; clock = 0 }
        } else if phase == "roll" {
            signal = true
            let target = s < outPath.run.length ? V.CREEP : s < outPath.total - 0.4 ? V.TURN_V : V.MERGE_V
            toward(target, dt)
            s = min(s + car.v * dt, outPath.total)
            along(outPath.at(s), outPath.tangentAt(s))
            let drop = smoothstep((car.x - (site.kerbX + V.DROP_FROM)) / (V.DROP_TO - V.DROP_FROM))
            lift = pavementY * (1 - drop)
            if !dropped && drop > 0 { dropped = true; car.pitchV -= V.DROP_PITCH }
            if !landed && drop >= 1 { landed = true; car.pitchV += V.RISE_PITCH }
            if s > outPath.run.length { closing = min(1, closing + dt / V.DOOR_CLOSE_TIME) }
            door = 1 - closing
            if s >= outPath.total { phase = "out"; clock = 0 }
        } else if phase == "out" {
            toward(V.MERGE_V, dt)
            car.z += car.v * dt
            car.yaw = -Double.pi / 2
            lift = 0
            closing = min(1, closing + dt / V.DOOR_CLOSE_TIME)
            door = 1 - closing
            if clock >= TAIL { phase = "end" }
        }
        // traffic.js's pitch spring, which a staged car keeps: the acceleration dip plus the kerb's shoves.
        let accel = (car.v - v0) / dt
        let target = max(-0.13, min(0.13, accel * 0.014))
        car.pitchV += ((target - car.pitch) * 60 - car.pitchV * 6) * dt
        car.pitch += car.pitchV * dt
        signalT = signal ? signalT + dt : 0
        frames.append(VisitFrame(x: car.x, z: car.z, yaw: car.yaw, lift: lift, pitch: car.pitch, v: car.v, phase: phase,
                                 brake: phase == "shut" || phase == "repair" ? 0 : brake,
                                 signal: signal && jsMod(signalT * SIGNAL_HZ, 1) < SIGNAL_DUTY ? 1 : 0,
                                 door: door, work: work, repaired: repaired))
    }
    return VisitScript(frames: frames, step: STEP, loop: Double(frames.count) * STEP)
}

/// moveclip.js `framePoses`: the box a list of car poses sweeps, plus `extra` world points, in the
/// clip camera's view space from `eye`.
func framePoses(eye: SIMD3<Double>, _ poses: [(x: Double, z: Double, yaw: Double)], extra: [SIMD3<Double>] = [])
    -> (cx: Double, cy: Double, w: Double, h: Double) {
    var x0 = Double.infinity, x1 = -Double.infinity, y0 = Double.infinity, y1 = -Double.infinity
    func take(_ p: SIMD3<Double>) {
        let d = p - eye
        let vx = simd_dot(d, CLIP_X), vy = simd_dot(d, CLIP_Y)
        x0 = min(x0, vx); x1 = max(x1, vx); y0 = min(y0, vy); y1 = max(y1, vy)
    }
    for (cx, cz, yaw) in poses {
        let fx = jsCos(yaw), fz = -jsSin(yaw)
        for a in [-TAXI_TAILPIPE_BACK, TAXI_TAILPIPE_BACK] {
            for b in [-BODY_HALF_W, BODY_HALF_W] {
                for y in [0, BODY_TOP] { take(SIMD3(cx + fx * a - fz * b, y, cz + fz * a + fx * b)) }
            }
        }
    }
    for p in extra { take(p) }
    return ((x0 + x1) / 2, (y0 + y1) / 2, x1 - x0, y1 - y0)
}

/// `createRepairClip` without its meshes: the script, the framing, the clock and the seam.
final class RepairClipRun {
    let script: VisitScript
    let run: (cx: Double, cy: Double, w: Double, h: Double)
    /// The camera: aimed at the depot's focus from the city camera's standoff, slid onto the run.
    let eye: SIMD3<Double>
    private(set) var t = 0.0

    init?(site: GarageSite, pavementY: Double = OpeningData.shared.PAVEMENT_Y) {
        guard let script = scriptVisit(site, pavementY: pavementY), !script.frames.isEmpty else { return nil }
        self.script = script
        // `stage.aim(site.focus.x, site.focus.z)`, then framed on every third frame and the door's top.
        let aim = SIMD3(site.focus.x, 0, site.focus.z) + VIEW_DIR * CAMERA_DISTANCE
        let poses = script.frames.enumerated().filter { $0.offset % 3 == 0 }.map { (x: $0.element.x, z: $0.element.z, yaw: $0.element.yaw) }
        run = framePoses(eye: aim, poses, extra: [SIMD3(site.frontX, site.doorH + 1, site.doorZ)])
        eye = aim + CLIP_X * run.cx + CLIP_Y * run.cy
    }

    func restart() { t = 0 }

    /// The clock on a step; true when it wrapped (the stand-in is knocked about again).
    func advance(_ dt: Double) -> Bool {
        t += dt
        if t >= script.loop { t = jsMod(t, script.loop); return true }
        return false
    }

    /// The frame on show at the clock.
    var frame: VisitFrame { script.frames[min(script.frames.count - 1, Int((t / script.step).rounded(.down)))] }

    /// `stage.seam(t, loop)`.
    var alpha: Double { min(1, t / CLIP_SEAM, (script.loop - t) / CLIP_SEAM) }

    func ppu(cardW: Double, cardH: Double) -> Double {
        min(cardW / (run.w * CLIP_FRAME_MARGIN), cardH / (run.h * CLIP_FRAME_MARGIN))
    }
}
