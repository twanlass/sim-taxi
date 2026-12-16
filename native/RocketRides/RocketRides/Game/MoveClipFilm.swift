import Foundation
import simd

// game/moveclip.js `createMoveClip`, with its meshes: the stand-in taxi, its flame, the bursts out of
// its pipe and the rubber it lays, posed onto the kit, and the camera the card is drawn through.
// The clock is `MoveClipRun` (Game/MoveClip.swift), which tools/cliptrace runs on its own.
//
// - The stand-in is a clone of the kit's `taxi` group (`Kit.clone`, sharing its meshes), made once
//   and put back to its baked pose each time a clip starts: the player's own taxi stays where the run
//   left it, wrecked or not, as on the web, where the stand-in is a fresh `createTaxiMesh()`.
// - Its flame is the game's own `loco-flame` node, posed by a LocoFlame of the clip's: the world is
//   frozen under the card and the player's flame is out by then (a run that ends is a taxi that
//   stopped), and the next ordinary frame poses it back. The web makes a second flame.
// - The bursts and the rubber are pools of the clip's own (`createFlames(scene, makeRng(1))`,
//   `createSkidMarks(scene)`), drawn through the game's `flames` and `skid-marks` meshes with the
//   game's own appended (`Game.vehicles`, `Game.geometries`), so the city's rubber stays on the road
//   behind the clip as it does on the web.
/// What the card's layer films (App.swift) and the game poses: a move's clip or the depot's.
protocol ClipFilm: MoveClip {
    /// The card's size in points: what the frame is fitted to.
    var card: (w: Double, h: Double) { get }
    /// The traffic and the player's taxi go out of shot while it films.
    var hidesTraffic: Bool { get }
    var held: Bool { get set }
    /// The seam's fade, for the card layer's opacity.
    var alpha: Double { get }
    func pose(kit: Kit)
    /// Its pools, merged after the game's own (`Game.vehicles`).
    func instances() -> [String: InstanceSet]
    /// Its rubber, appended to the city's (`Game.geometries`).
    func rubber() -> [String: DynamicGeometry]
    /// The car being passed (the overtake's), drawn on the traffic's pools.
    func leadCar() -> (x: Double, z: Double, yaw: Double, brake: Double)?
    func camera(near: Double, far: Double) -> (view: simd_float4x4, halfHeight: Float, near: Float, far: Float)
}

final class MoveClipFilm: ClipFilm {
    let clip: MoveClipRun
    /// The card's size in points (UI/NewMoveView.swift `CLIP`): what the frame is fitted to.
    let card: (w: Double, h: Double)
    /// No street was clear of traffic, so it films with the cars out of shot (main.js `filmMove`).
    let hidesTraffic: Bool
    private let standin: TaxiMesh
    private let flame: LocoFlame
    private let flames: Flames?
    let skids: SkidMarks
    /// Called once, by `dispose`.
    var onDispose: () -> Void = {}
    private var disposed = false

    init(clip: MoveClipRun, card: (w: Double, h: Double), hidesTraffic: Bool, standin: TaxiMesh, palette: AmbientData) {
        self.clip = clip; self.card = card; self.hidesTraffic = hidesTraffic; self.standin = standin
        flame = LocoFlame(palette: palette)
        flames = clip.player.reel.bursts.isEmpty ? nil : Flames(rng: Rng(1))
        skids = SkidMarks(tint: palette.color("skidRubber"))
        standin.setDoor(0, 0)
        standin.setGhostOutlines(true)
    }

    var time: Double { clip.t }
    func restart() { clip.restart() }

    /// The clock stopped where it is (`-newmove name,t`, as the web's `newMove.seek(t)` for a still).
    var held = false

    /// moveclip.js `update(dt)`: the clock, the pose, the flame, the rubber and the bursts.
    func update(_ dtIn: Double) {
        let dt = held ? 0 : dtIn
        let wrapped = clip.advance(dt)
        let p = clip.pose()
        var car = LocoFlameCar()
        car.x = clip.car.x; car.z = clip.car.z; car.yaw = clip.car.yaw
        flame.update(dt, car, p.flame > 0, p.flame == 2)
        let s = clip.layRubber()
        for m in s.skids { skids.add(m.x, m.z, m.yaw, m.strength) }
        for b in s.bursts { flames?.burst(b.x, b.y, b.z, b.yaw) }
        skids.update(wrapped ? 0 : dt)
        flames?.update(dt)
    }

    func taxiAt() -> (x: Double, y: Double)? { clip.roof(cardW: card.w, cardH: card.h) }

    func dispose() {
        if disposed { return }
        disposed = true
        standin.group.visible = false
        onDispose()
    }

    /// The reel's transform on the stand-in (what traffic.js's render pass writes on the taxi group),
    /// and the flame. Called from `Game.pose`, before the kit's matrices are worked out.
    func pose(kit: Kit) {
        let p = clip.pose()
        let g = standin.group
        g.visible = true
        g.position = SIMD3(Float(clip.car.x), Float(p.y), Float(clip.car.z))
        g.quaternion = kitQuaternion(euler: SIMD3(p.roll, clip.car.yaw, p.pitch), order: "YXZ")   // BODY_EULER_ORDER
        standin.setSteer(p.wheel)
        standin.setLights(p.brake, 0, 0)
        standin.poseHat()                // the Santa hat on a Snow Day, as a fresh createTaxiMesh wears it
        flame.pose(kit: kit)
    }

    func instances() -> [String: InstanceSet] { flames?.instances() ?? [:] }
    func rubber() -> [String: DynamicGeometry] { skids.geometries() }
    func leadCar() -> (x: Double, z: Double, yaw: Double, brake: Double)? { clip.lead() }

    /// The camera the card is drawn through: the clip camera, its frustum the card's own size at the
    /// framing's pixels per unit (moveclip.js `frame`, without the off-card part of the screen).
    func camera(near: Double, far: Double) -> (view: simd_float4x4, halfHeight: Float, near: Float, far: Float) {
        let ppu = clip.ppu(cardW: card.w, cardH: card.h)
        return (clip.viewMatrix, Float(card.h / 2 / ppu), Float(near), Float(far))
    }

    /// The seam's fade, for the card layer's opacity (the web's `globalAlpha` over a white backing).
    var alpha: Double { clip.alpha }
}

/// Every node under a kit clone back to its baked pose and paint: the stand-in comes from the live
/// taxi, which by the end of a run may be dented, scorched or with its door open.
func kitRestore(_ kit: Kit, _ root: KitNode) {
    for n in [root] + kit.descendants(of: root) {
        n.position = n.rest.position; n.quaternion = n.rest.quaternion; n.scale = n.rest.scale; n.visible = n.rest.visible
        n.tint = SIMD3(1, 1, 1); n.opacity = 1; n.glow = 1; n.lift = .zero; n.bloom = 1; n.toward = .zero
    }
}
