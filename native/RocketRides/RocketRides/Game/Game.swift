import Foundation
import simd

/// The game the app runs: main.js's `tick()` in the web's order (docs/native.md), over the baked
/// network (Data/sim.json) and the kit's nodes. Stepped at the web's fixed 1/60 whatever the display
/// does, so a run is the run the trace tools trace.
final class Game {
    let net: RoadNet
    let rig: Rig
    let traffic: Traffic
    let camera: CityCamera
    let kit: Kit?
    private var taxiMesh: TaxiMesh?
    private var pending = 0.0
    static let step = 1.0 / 60
    /// The frame, in points: the camera's fit and the stick's projection read it.
    var viewSize = SIMD2<Double>(874, 402) { didSet { camera.apply(aspect) } }
    var aspect: Double { viewSize.x / viewSize.y }
    /// main.js `quarterScale`: the 3/4 views' zoom, eased in while the taxi is driven freely.
    private var quarterScale = 1.0
    private var cameraTakenOver = false
    /// The city seed the app ships (the bake) and this run's seed.
    static let citySeed: UInt32 = 71624
    let runSeed: UInt32

    // Input, set by the controls.
    var stick: (dx: Double, dy: Double, len: Double)?
    var gasHeld = false
    var brakeHeld = false

    init(kit: Kit?, runSeed: UInt32 = Game.citySeed) throws {
        guard let url = Bundle.main.url(forResource: "sim", withExtension: "json") else {
            throw NSError(domain: "RocketRides", code: 3, userInfo: [NSLocalizedDescriptionKey: "sim.json is not in the bundle: run tools/simstate.mjs"])
        }
        self.kit = kit
        self.runSeed = runSeed
        net = try RoadNet.load(url)
        cityNet = net
        rig = try Rig.load(url)
        // The traffic draws from run + 44 (main.js L1512).
        traffic = Traffic(net: net, rng: Rng(Int(runSeed) + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
        camera = CityCamera(aspect: 874.0 / 402, zoom: PLAY_ZOOM, target: XZ(x: 0, z: 0))
        camera.fit = { [unowned self] in self.landscapeFit() * self.quarterScale }
        if let kit { taxiMesh = TaxiMesh(kit: kit) }
        // The seen-through-buildings outlines (game/carghosts.js) need a stencil the renderer does not
        // have yet: their meshes stay out.
        if let kit { for n in kit.all("ghostMask") + kit.all("ghostRim") { n.visible = false } }
        camera.cutTo(traffic.taxi.x, traffic.taxi.z, PLAY_ZOOM, 0, aspect)
    }

    /// main.js `landscapeFit`: a phone held sideways frames the same slice of city as one held upright.
    func landscapeFit() -> Double {
        viewSize.x > viewSize.y && viewSize.y < LANDSCAPE_MAX_H ? viewSize.y / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT) : 1
    }

    /// Real time in, whole sim steps out; a long hitch is not caught up on.
    func advance(_ seconds: Double) {
        pending = min(pending + max(0, seconds), 0.25)
        while pending >= Game.step - 1e-9 {
            tick(Game.step)
            pending -= Game.step
        }
        pose()
    }

    func tick(_ dt: Double) {
        traffic.update(dt)
        updateCamera(dt)
    }

    /// main.js L9775-9847, the rungs that exist so far: free driving's follow.
    private func updateCamera(_ dt: Double) {
        let taxi = traffic.taxi
        let free = !taxi.crashed
        quarterScale += ((free ? 1 / QUARTER_VIEW.zoom : 1) - quarterScale) * min(1, dt * 4)
        if free && !cameraTakenOver {
            let gain = min(taxi.v / 20, 1)
            camera.followXZ(taxi.x, taxi.z, dt, START_FOLLOW_SMOOTHING, aspect,
                            FollowAim(x: cos(taxi.yaw), z: -sin(taxi.yaw), gain: gain * QUARTER_VIEW.lead, speed: taxi.v))
        } else {
            camera.updateGlide(dt, aspect)
        }
        camera.updateShake(dt, aspect)
    }

    /// Writes the frame's state to the kit's nodes.
    func pose() {
        guard let kit else { return }
        taxiMesh?.pose(traffic.taxiPose)
        kit.update()
    }

    func vehicles() -> [String: InstanceSet] { traffic.vehicleInstances(rig: rig) }
}
