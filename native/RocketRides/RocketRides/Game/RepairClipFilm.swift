import Foundation
import simd

// game/repairclip.js `createRepairClip`, with its meshes: the smoking stand-in, the depot's own door
// and welder, and the camera the card is drawn through. The clock, the script and the framing are
// `RepairClipRun` (Game/RepairClip.swift), which tools/cliptrace runs on its own.
//
// - The stand-in is the move clips' (`MoveClips.standin`, a kit clone of `taxi`), put back to its
//   baked pose, with a damage rig of its own: a `TaxiDamageRig` over a `CrNode` group and a
//   `TaxiDamage` driven off a car object of the clip's (hp STAND_IN_HP of 1, `makeRng(7)`), copied
//   onto the clone's parts as CrashWire copies the player's. Its smoke and sparks go into the city's
//   own dust and spark pools, which the clip ticks itself because the frame that normally does is
//   held still under the card, as the web's does.
// - The door and the welding are the city's (`Garage.setDoor`, `RepairFx`): the world is frozen
//   while the card is up and the depot is shut then, so both are put back shut and quiet on close.
// - The player's taxi and the traffic go out of shot for the whole clip (`hide: trafficMeshes()`).
// - The chipped paint and the hit flash (`setWear`, `setFlash`) are material-level on the web and
//   the stand-in has no uniform for them, so it smokes, leans, rattles and hangs its lamps and boot
//   without the scratches. APPROX.
final class RepairClipFilm: ClipFilm {
    let clip: RepairClipRun
    let card: (w: Double, h: Double)
    let hidesTraffic = true
    var held = false
    var onDispose: () -> Void = {}
    private var disposed = false

    private let standin: TaxiMesh
    private let kit: Kit
    private let setDoor: (Double) -> Void
    private let workshop: RepairFx?
    private let tick: (Double) -> Void
    // The damage rig and what it writes on the clone.
    private let group = CrNode("taxi")
    private let car: Car
    private let rig: TaxiDamageRig
    private let damage: TaxiDamage
    private var parts: [(CrNode, KitNode, Bool)] = []
    private var pods: [(TaxiDamageRig.Lamp, KitNode)] = []
    private var working = false
    private var healed = false

    /// `tick`: the city's dust and sparks pools, stepped (the frame that normally does is frozen).
    init(clip: RepairClipRun, card: (w: Double, h: Double), standin: TaxiMesh, kit: Kit, lane: Lane,
         setDoor: @escaping (Double) -> Void, workshop: RepairFx?, fx: CrashFx, tick: @escaping (Double) -> Void) {
        self.clip = clip; self.card = card; self.standin = standin; self.kit = kit
        self.setDoor = setDoor; self.workshop = workshop; self.tick = tick
        car = Car(d: 0, i: 0, j: 0, s: 0, lane: lane, isTruck: false, colorIndex: 0, model: nil, phase: 0)
        car.hp = STAND_IN_HP
        var podRest: [(name: String, position: CV3)] = []
        for name in ["taxi-brake-0", "taxi-brake-1", "taxi-turn-left-0", "taxi-turn-left-1", "taxi-turn-right-0", "taxi-turn-right-1"] {
            if let n = kit.node(name, under: standin.group) {
                podRest.append((name, CV3(Double(n.rest.position.x), Double(n.rest.position.y), Double(n.rest.position.z))))
            }
        }
        group.scale = CV3(repeating: TAXI_SCALE)
        rig = TaxiDamageRig(group: group, pods: podRest)
        rig.fit(bar: standin.parts.fit.bar, engine: standin.parts.fit.motor, rocket: standin.parts.fit.jet)
        let rng = Rng(7)
        damage = TaxiDamage(damage: rig, taxi: car, maxHp: 1, fx: fx, roadY: ROAD_Y, rng: { rng.next() })
        // The parts CrashWire binds on the player's taxi, here under the clone.
        func part(_ n: CrNode, _ whole: Bool) { if let k = kit.node(n.name, under: standin.group) { parts.append((n, k, whole)) } }
        for n in rig.nodes { part(n, true) }
        if let bar = rig.bumperHingeNode.children.first { part(bar, true) }
        for b in rig.bumpers { part(b.node, false) }
        for m in rig.mirrors { part(m.node, false) }
        for lamp in rig.lamps {
            for name in lamp.pods { if let k = kit.node(name, under: standin.group) { pods.append((lamp, k)) } }
        }
        standin.setDoor(0, 0)
        standin.setSteer(0)
        // Its outline is for finding the car behind a building, and half this clip is spent inside one.
        standin.setGhostOutlines(false)
        knock()
    }

    /// The stand-in knocked about: a nose into somebody's boot, and the back corner twice.
    private func knock() {
        damage.reset()
        let f = clip.script.frames[0]
        car.x = f.x; car.z = f.z; car.yaw = f.yaw
        let fx = cos(f.yaw), fz = -sin(f.yaw)
        let rx = sin(f.yaw), rz = cos(f.yaw)
        damage.hit(f.x + fx * 1.6 - rx * 0.6, f.z + fz * 1.6 - rz * 0.6, rearEnd: true)
        damage.hit(f.x - fx * 1.6 + rx * 0.7, f.z - fz * 1.6 + rz * 0.7)
        damage.hit(f.x - fx * 1.6 + rx * 0.7, f.z - fz * 1.6 + rz * 0.7)
    }

    var time: Double { clip.t }
    func restart() { clip.restart(); healed = false; knock() }
    func taxiAt() -> (x: Double, y: Double)? { nil }

    func update(_ dtIn: Double) {
        let dt = held ? 0 : dtIn
        if clip.advance(dt) { healed = false; knock() }
        let f = clip.frame
        if f.repaired && !healed { healed = true; damage.reset() }
        car.x = f.x; car.z = f.z; car.yaw = f.yaw; car.v = f.v
        // The traffic's write (`rotation.set(0, yaw, pitch, BODY_EULER_ORDER)`), then the rig's lean
        // and rattle on top of it.
        group.position = CV3(f.x, ROAD_Y + f.lift, f.z)
        group.quaternion = CM.quatFromEuler(0, f.yaw, f.pitch, "YXZ")
        setDoor(f.door)
        if let workshop, f.work != working { working = f.work; if working { workshop.start() } else { workshop.stop() } }
        if !healed { damage.update(dt) }
        workshop?.update(dt)
        tick(dt)
    }

    func dispose() {
        if disposed { return }
        disposed = true
        workshop?.stop()
        setDoor(0)
        standin.group.visible = false
        standin.setGhostOutlines(true)
        onDispose()
    }

    /// The stand-in's pose and its damage onto the clone (CrashWire.pose's copy), and its lamps.
    func pose(kit: Kit) {
        let f = clip.frame
        func q(_ c: CQ) -> simd_quatf { simd_quatf(ix: Float(c.x), iy: Float(c.y), iz: Float(c.z), r: Float(c.w)) }
        func v(_ c: CV3) -> SIMD3<Float> { SIMD3(Float(c.x), Float(c.y), Float(c.z)) }
        let g = standin.group
        g.visible = true
        g.position = v(group.position)
        g.quaternion = q(group.quaternion)
        g.scale = v(group.scale)
        for (n, k, whole) in parts {
            k.visible = n.visible
            if whole { k.position = v(n.position); k.quaternion = q(n.quaternion); k.scale = v(n.scale) }
        }
        for (lamp, k) in pods {
            k.position = v(lamp.podPosition)
            k.setEuler(0, 0, lamp.podRotZ)
        }
        standin.setLights(f.brake, 0, f.signal)
        standin.poseHat()                // the Santa hat on a Snow Day, as a fresh createTaxiMesh wears it
    }

    func instances() -> [String: InstanceSet] { [:] }
    func rubber() -> [String: DynamicGeometry] { [:] }
    func leadCar() -> (x: Double, z: Double, yaw: Double, brake: Double)? { nil }

    func camera(near: Double, far: Double) -> (view: simd_float4x4, halfHeight: Float, near: Float, far: Float) {
        let ppu = clip.ppu(cardW: card.w, cardH: card.h)
        return (clipViewMatrix(clip.eye), Float(card.h / 2 / ppu), Float(near), Float(far))
    }

    var alpha: Double { clip.alpha }
}
