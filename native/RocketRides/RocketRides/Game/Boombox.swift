import Foundation
import simd

// game/boombox.js: the boom box on the lawn beside the court. It hops on the beat, lands with a
// squash, its two cones pump, and it puts out a music note on each beat from alternating speakers.
// Same names, numbers and order as the web. In the kit: `boombox` > `boombox-holder` >
// `boombox-body` > `boombox-shell`, `boombox-cone-l`, `boombox-cone-r`; the seven notes are
// `boombox-note-0..6`, and because a note changes geometry and colour as it is emitted, the four
// combinations stand as hidden prototypes under `boombox-note-protos` for `bind` to clone.

/// The beat: the track the box will play is expected at this tempo.
let BPM = 96.0

private let H = 0.66
private let SPK_X = 0.37
private let SPK_Y = 0.33
private let HANDLE_H = 0.2
private let HOP = 0.22
private let HOP_T = 0.4
private let BOUNCE = 0.08
private let DECAY = 7.0
private let NOTE_LIFE = 1.9
private let NOTE_POOL = 7
private let NOTE_SIZE = 1.15
private let RISE = 1.15
private let DRIFT = 0.45
private let SWAY = 0.28
private let PAIRS = 0.35

/// game/camera.js `BILLBOARD`: the orientation that lays a mesh's XY plane flat against the screen.
private let BOOMBOX_BILLBOARD: T3Quat = {
    func normalize(_ v: T3Vec) -> T3Vec { let l = t3Length(v); let k = 1 / (l != 0 ? l : 1); return T3Vec(v.x * k, v.y * k, v.z * k) }
    let viewDir = normalize(T3Vec(1, 0.92, 1))
    let right = normalize(T3Vec(1, 0, -1))
    let viewUp = normalize(t3Cross(viewDir, right))
    return T3Quat(rotation: T3Mat4(basisX: right, viewUp, viewDir))
}()

final class BoomboxNote {
    let mesh: T3Object
    var age = NOTE_LIFE
    var x = 0.0, z = 0.0, y = 0.0, phase = 0.0, tilt = 0.0
    /// Which of the two shapes (0 a quaver, 1 a beamed pair) and the two colours it wears.
    var geometry = 0, material = 0
    /// The kit's four copies of this slot: [geometry][material].
    fileprivate var clones: [[KitNode]] = []
    init(_ mesh: T3Object) { self.mesh = mesh }
}

/// `createBoombox(scene, rng, plan)`. main.js: `makeRng(runSeed + 317)`, `props.boombox`.
final class Boombox {
    let group = T3Object("boombox")
    let holder = T3Object("boombox-holder")
    let body = T3Object("boombox-body")
    private let cones = [T3Object("boombox-cone-l"), T3Object("boombox-cone-r")]
    private(set) var notes: [BoomboxNote] = []
    let plan: BoomboxPlan?
    /// Where its music plays from (main.js keeps this for the day a track is wired).
    private(set) var emitter: (x: Double, y: Double, z: Double)? = nil
    private(set) var entryObjects: [(object: T3Object, x: Double, z: Double, rand: Double)] = []
    private let rng: Rng
    private var speakers: [(x: Double, y: Double, z: Double)] = []
    private var out = (x: 0.0, z: 1.0)
    private(set) var side = 0
    private(set) var clock = 0.0
    private(set) var lastBeat = -1.0

    init(_ rng: Rng, _ plan: BoomboxPlan?) {
        self.rng = rng
        self.plan = plan
        guard let plan = plan else { return }

        // `holder` places and turns it, and is what the city's entrance wave scales; `body` is what
        // bounces inside it.
        holder.position = T3Vec(plan.x, plan.y, plan.z)
        holder.rotation.y = plan.yaw
        holder.add(body)
        group.add(holder)
        body.add(T3Object("boombox-shell"))
        let front = BOOMBOX_D / 2
        for (i, s) in [-1.0, 1.0].enumerated() {
            cones[i].position = T3Vec(s * SPK_X, SPK_Y, front + 0.05)
            body.add(cones[i])
        }

        let toWorld = { (lx: Double, ly: Double, lz: Double) -> (x: Double, y: Double, z: Double) in
            let sn = sin(plan.yaw)
            let cs = cos(plan.yaw)
            return (plan.x + lx * cs + lz * sn, plan.y + ly, plan.z - lx * sn + lz * cs)
        }
        emitter = toWorld(0, SPK_Y, front)
        speakers = [-1.0, 1.0].map { toWorld($0 * SPK_X, H + HANDLE_H + 0.45, front) }
        // The way the box faces, on the ground: the notes drift off that way.
        out = (sin(plan.yaw), cos(plan.yaw))

        for n in 0..<NOTE_POOL {
            let mesh = T3Object("boombox-note-\(n)")
            mesh.visible = false
            group.add(mesh)
            notes.append(BoomboxNote(mesh))
        }
        settle()
        let rand: Double = {
            let s = sin(plan.court.x * 12.9898 + plan.court.z * 78.233) * 43758.5453
            return s - s.rounded(.down)
        }()
        entryObjects = [(object: holder, x: plan.court.x, z: plan.court.z, rand: rand)]
    }

    private func emit() {
        guard let note = notes.first(where: { $0.age >= NOTE_LIFE }) else { return }
        let from = speakers[side]
        side = 1 - side
        note.age = 0
        note.x = from.x
        note.y = from.y
        note.z = from.z
        note.phase = rng.range(0, Double.pi * 2)
        note.tilt = rng.jitter(0.35)
        note.geometry = rng.chance(PAIRS) ? 1 : 0
        note.material = rng.int(0, 1)
        note.mesh.visible = true
    }

    private func stepNote(_ note: BoomboxNote, _ dt: Double) {
        if note.age >= NOTE_LIFE { return }
        note.age += dt
        if note.age >= NOTE_LIFE {
            note.mesh.visible = false
            return
        }
        let t = note.age
        let sway = sin(t * 3.2 + note.phase) * SWAY
        let x = note.x + out.x * DRIFT * t + out.z * sway
        let z = note.z + out.z * DRIFT * t - out.x * sway
        note.mesh.position = T3Vec(x, note.y + RISE * t, z)
        // Pops in, holds, shrinks away: no opacity, so nothing to sort and no blend state to fight.
        let k = t / NOTE_LIFE
        let grow = min(1, t / 0.18)
        let pop = grow < 1 ? grow * (1 + 0.35 * sin(grow * Double.pi)) : 1
        let shrink = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1
        // With the box, through the city's entrance: its holder's scale and visibility.
        note.mesh.setScalar(NOTE_SIZE * pop * shrink * holder.scale.y)
        note.mesh.visible = holder.visible
        let spin = T3Quat(axis: T3Vec(0, 0, 1), angle: note.tilt + sin(t * 4 + note.phase) * 0.25)
        note.mesh.quaternion = BOOMBOX_BILLBOARD * spin
    }

    /// main.js L9424: `boombox.update(dt)` (no track yet: the box keeps its own time).
    func update(_ dt: Double, _ musicTime: Double? = nil) {
        guard plan != nil else { return }
        clock += dt
        let beats = (musicTime ?? clock) * BPM / 60
        let beat = beats.rounded(.down)
        if beat != lastBeat {
            // A track that loops steps the beat backwards: that is not a beat to emit on.
            if beat > lastBeat { emit() }
            lastBeat = beat
        }
        let phase = beats - beat
        let air = phase < HOP_T
        body.position.y = air ? HOP * sin(Double.pi * phase / HOP_T) : 0
        let land = air ? 0 : exp(-(phase - HOP_T) * DECAY)
        body.scale = T3Vec(1 + BOUNCE * 0.5 * land, 1 - BOUNCE * land, 1 + BOUNCE * 0.5 * land)
        let env = exp(-phase * DECAY)
        for cone in cones { cone.scale = T3Vec(1 + 0.12 * env, 1 + 0.12 * env, 1 + 2.5 * env) }
        for note in notes { stepNote(note, dt) }
    }

    /// Two seconds of it, so a frozen frame opens with notes in the air.
    func settle() {
        for _ in 0..<40 { update(0.05) }
    }

    /// Binds the rig to the kit's `boombox` node, and gives each note slot its four clones.
    @discardableResult
    func bind(_ rig: T3Rig) -> [String] {
        guard plan != nil else { return [] }
        guard let root = rig.kit.node("boombox") else { return ["boombox"] }
        var missing: [String] = []
        rig.register(group, to: root)
        if let h = rig.kit.node("boombox-holder", under: root) { missing += rig.bind(holder, to: h) } else { missing.append("boombox-holder") }
        let protos = ["quaver", "pair"].map { g in ["a", "b"].map { m in rig.kit.node("boombox-note-\(g)-\(m)", under: root) } }
        for (n, note) in notes.enumerated() {
            let own = rig.kit.node("boombox-note-\(n)", under: root)
            if protos.allSatisfy({ $0.allSatisfy { $0 != nil } }) {
                own?.visible = false
                note.clones = protos.map { $0.map { rig.kit.clone($0!, under: root) } }
            } else if let own = own {
                // No prototypes in this kit: every note wears the one shape and colour it was baked with.
                note.clones = [[own, own], [own, own]]
                if n == 0 { missing.append("boombox-note-protos") }
            } else {
                missing.append("boombox-note-\(n)")
            }
        }
        return missing
    }

    /// The notes, onto their clones (after `T3Rig.write()` has posed the box).
    func write() {
        for note in notes where !note.clones.isEmpty {
            let o = note.mesh
            for g in 0..<2 {
                for m in 0..<2 {
                    let n = note.clones[g][m]
                    let mine = g == note.geometry && m == note.material
                    if mine || note.clones[0][0] === note.clones[1][1] {
                        n.position = SIMD3(Float(o.position.x), Float(o.position.y), Float(o.position.z))
                        n.quaternion = simd_quatf(ix: Float(o.quaternion.x), iy: Float(o.quaternion.y), iz: Float(o.quaternion.z), r: Float(o.quaternion.w))
                        n.scale = SIMD3(Float(o.scale.x), Float(o.scale.y), Float(o.scale.z))
                        n.visible = o.visible
                        o.node = n
                    } else {
                        n.visible = false
                    }
                }
            }
        }
    }
}
