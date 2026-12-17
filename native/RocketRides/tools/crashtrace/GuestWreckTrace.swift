// deps: Game/Replay.swift Game/Wreckage.swift Game/Sightline.swift Game/Ejection.swift Game/Windshield.swift Game/Camera.swift Game/GuestWreck.swift Game/GuestTape.swift
import Foundation
import simd

// tools/crashtrace/guestwreck.mjs, line for line. The guest is an owner's state behind the
// `GuestTapePart`s Game/Garbage.swift, Fire.swift, SnowDay.swift and Race.swift hand the tape
// (the group's pose, the shell, the wheels' steer, the beacon), wrapped as CrashWire wraps them
// (`GuestTapeNode`); its wreck is CrashWire's: a `GuestWreck` at the group's pose, a `CrNode`
// stand-in to the wreckage, and the clone's draw off the stand-in (`guestWreckDraw`) after every
// step, which is what the owner's group is posed from. The clone's paints are what the renderer
// makes of the draw: `lerp(base * tint, toward.rgb, toward.a)`.

private let WHEEL_AT = SIMD3<Double>(1.6, 0.45, 0.9)
private let BEACON_AT = SIMD3<Double>(-0.4, 2.3, 0)

private final class GuestCamera: ReplayCamera {
    var replayTarget: XZ { XZ(x: 3, z: -2) }
    var replayZoom: Double { 20 }
    func replaySetShake(_ amount: Double) {}
    func cutTo(_ x: Double, _ z: Double, _ zoom: Double, _ yaw: Double, _ ratio: Double) {}
    func kickShake(_ a: Double) {}
    func updateShake(_ dt: Double, _ ratio: Double) {}
}

/// The owner's state, as Game/Garbage.swift keeps it.
private final class GuestOwner {
    var position = SIMD3<Double>(0, 0, 0)
    var quaternion = SIMD4<Double>(0, 0, 0, 1)
    var shellVisible = false
    var wheelAngle = 0.0
    var beaconVisible = true
    lazy var parts: [GuestTapePart] = [
        .pose({ [unowned self] in position }, { [unowned self] in position = $0 },
              { [unowned self] in quaternion }, { [unowned self] in quaternion = $0 }),
        .shown({ [unowned self] in shellVisible }, { [unowned self] in shellVisible = $0 }),
        .turn(1, { [unowned self] in wheelAngle }, { [unowned self] in wheelAngle = $0 }, at: WHEEL_AT),
        GuestTapePart(position: { BEACON_AT }, visible: { [unowned self] in beaconVisible }, setVisible: { [unowned self] in beaconVisible = $0 }),
    ]
}

func traceGuestWreck(_ t: TraceOut) {
    let input = t.input()
    let root = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: "Data/fares.json"))) as! [String: Any]
    let f = root["field"] as! [String: Any]
    let raw = Data(base64Encoded: f["heights"] as! String)!
    let heights = raw.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
    let d = { (v: Any?) in (v as! NSNumber).doubleValue }
    Sightline.setHeightField(SightField(x0: d(f["x0"]), z0: d(f["z0"]), nx: f["nx"] as! Int, nz: f["nz"] as! Int, cell: d(f["cell"]), heights: heights))
    let paints = input["paints"].list.map { $0.vec3 }

    let taxi = CrNode()
    let owner = GuestOwner()
    let guestNodes: [TapeNode] = owner.parts.map(GuestTapeNode.init)
    var dressed = false
    let tape = Tape(pools: { [] }, roots: { dressed ? [taxi] + guestNodes : [taxi] })
    let wreckage = Wreckage()
    let replay = CrashReplay(tape: tape, controller: GuestCamera(), aspect: { 0.6 }, wreckage: wreckage, taxiGroup: taxi,
                             overlay: { _ in }, onImpact: { _ in }, hide: [], scrub: [], lastHold: 1.1, heightAt: Sightline.heightAt)
    var wreck: GuestWreck? = nil
    var stand: CrNode? = nil

    func write(_ f: Int) {
        let tt = Double(f) / 60
        taxi.position = CV3(-20 + 9 * tt, 0.04, 6 - 2 * tt)
        taxi.setEuler(0, 0.3 + 0.004 * Double(f), 0, "YXZ")
        if f < 40 || f > 150 { return }
        let F = Double(f)
        owner.position = SIMD3(14 - 7 * tt, 0.04 + 0.02 * jsSin(F * 0.21), -6 + 3 * tt)
        owner.quaternion = guestAxisQuat(1, 2.6 - 0.006 * F)
        owner.wheelAngle = 0.3 * jsSin(F * 0.05)
        owner.beaconVisible = (f / 9) % 2 == 0
    }
    /// CrashWire.drawGuestWrecks.
    func drawWreck() {
        guard let wreck, let stand else { return }
        wreck.draw = guestWreckDraw(stand, mix: wreckage.entries.first { $0.object === stand }?.mix ?? 0)
    }
    func sample(_ frame: Int) {
        let live: [J] = guestNodes.map { traceNode(p: $0.tapePosition, q: $0.tapeQuaternion, s: $0.tapeScale, visible: $0.tapeVisible) }
        var clone: J = .null
        var drawn: J = .null
        if let stand, let w = wreck?.draw {
            clone = traceNode(p: stand.position, q: stand.quaternion, s: stand.scale, visible: stand.visible)
            let tint = SIMD3<Double>(Double(w.tint.x), Double(w.tint.y), Double(w.tint.z))
            let to = SIMD3<Double>(Double(w.toward.x), Double(w.toward.y), Double(w.toward.z))
            let a = Double(w.toward.w)
            drawn = .a(paints.map { p in .v3(p * tint * (1 - a) + to * a) })
        }
        t.emit(frame, state: .o([("clone", clone)]),
               buf: .o([("live", .a(live)), ("paints", drawn), ("taxi", traceNode(p: taxi.position, q: taxi.quaternion, s: taxi.scale, visible: taxi.visible))]))
    }

    for frame in 0...170 {
        let tt = Double(frame) / 60
        if frame == 40 { dressed = true; owner.shellVisible = true }
        write(frame)
        if frame == 150 {
            var mine = Wreckage.Options()
            mine.driftX = 6; mine.driftZ = -2; mine.spin = 2
            wreckage.take(taxi, mine)
            // The owner's `wreck()`: the shell where the group stands, and the live one hidden.
            let w = GuestWreck(position: owner.position, quaternion: owner.quaternion)
            owner.shellVisible = false
            // CrashWire.shellOf and `impact`: the stand-in, to the wreckage.
            let node = CrNode("wreck-shell")
            node.position = w.position
            node.quaternion = w.quaternion
            var theirs = Wreckage.Options()
            theirs.hideBefore = true
            theirs.driftX = -5; theirs.driftZ = 2.5; theirs.spin = 1.2; theirs.lean = 1
            theirs.len = TRUCK_LEN; theirs.width = TRUCK_W
            wreckage.take(node, theirs)
            wreck = w; stand = node
            drawWreck()
            replay.arm(t0: tt, x: taxi.position.x, z: taxi.position.z, yaw: 0.3 + 0.004 * Double(frame))
            tape.record(tt, true)
        } else {
            if frame > 150 { wreckage.update(1.0 / 60); drawWreck() }
            tape.record(tt)
        }
        if frame % 5 == 0 { sample(frame) }
    }
    t.emit(171, state: .o([("started", .b(replay.start()))]))
    var wall = 0
    while replay.active() && wall < 2000 {
        wall += 1
        _ = replay.update(wall % 7 == 0 ? 1.0 / 30 : wall % 11 == 0 ? 0.004 : 1.0 / 60)
        drawWreck()
        sample(1000 + wall)
    }
    sample(5000)
}
