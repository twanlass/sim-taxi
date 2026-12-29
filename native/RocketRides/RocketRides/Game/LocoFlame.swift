import Foundation
import simd

// game/locoflame.js: the Loco plume. A drawn flame off the tailpipe for as long as the boost burns:
// three nested round tongues of flat colour (outer, mid, core) flipped through four hand-shaped
// silhouettes at 16 fps, which is what makes it flicker rather than wobble. A drift kick splits it
// into two barrels side by side and shifts its colour up the chain's tiers. The hot rod burns both
// barrels out of its side pipes (`sidePipes`).
//
// Nothing here is instanced: the kit holds the group (`loco-flame`, or whatever `name` the web
// passes: the racer's is built with `{ back: CAR_LEN / 2 + 0.05 }`), its two barrels
// (`loco-flame-barrel-0/1`), each barrel's four frames (`loco-flame-frame-0...3`) and each frame's
// three layer meshes (`loco-flame-layer-0...2`, the static tongue geometry scaled per layer). This
// is the state and the pose; the tongue geometry itself (`tongueGeometry`) is baked.
//
// LOOK: three shared unlit materials (one per layer), transparent, front faces only, depthWrite off,
// renderOrder 6/7/8, the group marked emissive 'flame' for the bloom. Each frame the web sets, per
// layer k: `material.opacity = heat` and `material.color = lerp(baseColors[k], tierColor, split)`
// where `tierColor = lerp(drift[k][lo], drift[k][min(lo + 1, 2)], tier - lo)`. Both are in
// `layerColors` / `opacity` below; `pose` writes them as `opacity` and as a `tint` relative to the
// baked base colour.

private let LEN = 3.0
private let FRAMES = 4
private let FRAME_TIME = 1.0 / 16
private let ATTACK = 0.05
private let RELEASE = 0.16
private let BARREL_OFFSET = 0.65
// `setFlameStyle('classic')` (`?flames=classic`) is dead on the default path: the offset is
// BARREL_OFFSET and the splay 0.
private let barrelOffset = BARREL_OFFSET
private let barrelSplay = 0.0
private let SURGE_LEN = 0.8
private let SURGE_EASE = 0.08
private let GAS_LEN = 0.5
private let GAS_TIER = 1
private let GAS_EASE = 0.25

// How much nearer the camera the side pipes' pair is drawn: it moves nothing on screen (the view is
// orthographic) and brings the near flame out in front of the back tire it passes.
private let PIPE_TOWARD = 0.6
private let flameVIEW_DIR = v3Normalize(V3(1, 0.92, 1))                  // camera.js VIEW_DIR

let FLAME_FRAMES = FRAMES
let FLAME_LEN = LEN
let FLAME_FRAME_TIME = FRAME_TIME
/// LAYERS[k].scale: each layer mesh's own (len, wide) scale; baked into the kit's rest pose.
let FLAME_LAYER_SCALES: [(Double, Double)] = [(1, 1), (0.72, 0.64), (0.5, 0.44)]
/// geometry/taxi.js
let TAXI_TAILPIPE_HEIGHT = 0.42 + CHASSIS_LIFT

private func clamp01(_ t: Double) -> Double { t < 0 ? 0 : t > 1 ? 1 : t }

/// What the plume reads off its car (`car.x`, `car.shownBarrel ?? 0`, ...).
struct LocoFlameCar {
    var x = 0.0, z = 0.0, yaw = 0.0
    var crashed = false
    var shownBarrel = 0.0, shownFlip = 0.0, shownLift = 0.0, shownPitch = 0.0
    /// The hot rod's side pipes, or nil for the tailpipe.
    var sidePipes: SidePipes? = nil
    var gasBoost = false
    init() {}
    init(_ car: Car) {
        x = car.x; z = car.z; yaw = car.yaw; crashed = car.crashed
        shownBarrel = car.shownBarrel; shownFlip = car.shownFlip; shownLift = car.shownLift; shownPitch = car.shownPitch
        sidePipes = car.sidePipes
        gasBoost = car.gasBoost
    }
}

final class LocoFlame {
    struct State {
        var heat = 0.0      // 0 out, 1 burning: the attack/release envelope
        var frame = 0       // which silhouette is up
        var split = 0.0     // 0 one plume, 1 the drift kick's two: eased toward `surge`
        var size = 1.0      // the kick's chain tier as a scale on the pair
        var tier = 0.0      // which chain colour the pair burns, 0..2
        var gas = 0.0       // 1 on the gas station's boost: longer, and blue
    }
    let name: String
    /// The plume's own group, where it is a copy of the kit's (Game/ThievesMode.swift); found by `name` otherwise.
    var node: KitNode?
    private let tailBack: Double, tailHeight: Double
    private(set) var state = State()
    private var clock = 0.0
    private let baseColors: [V3]
    private let driftColors: [[V3]]

    // The scene graph as the web leaves it each frame.
    private(set) var groupVisible = false
    private(set) var groupPosition = V3(0, 0, 0)
    private(set) var groupQuaternion = identityQ
    private(set) var groupScale = V3(1, 1, 1)
    /// barrels[n].position.z, rotation.y and scale.z (the same on both)
    private(set) var barrelWide = 1.0
    private(set) var barrelZ = [0.0, 0.0]
    private(set) var barrelYaw = [0.0, 0.0]
    private(set) var barrelVisible = [true, false]
    private(set) var frameVisible = [Bool](repeating: false, count: FRAMES)
    private(set) var twinFrameVisible = [Bool](repeating: false, count: FRAMES)
    /// materials[k].opacity and .color (linear). LOOK: see the header.
    private(set) var opacity = 1.0
    private(set) var layerColors: [V3]

    /// What of that the replay's tape writes back (Game/GuestTape.swift `PlumeTapeNode`).
    struct Drawn {
        var visible: Bool, position: V3, quaternion: Q4, scale: V3
        var barrelWide: Double, barrelZ: [Double], barrelYaw: [Double], barrelVisible: [Bool]
        var frameVisible: [Bool], twinFrameVisible: [Bool]
        var opacity: Double, layerColors: [V3]
    }
    var drawn: Drawn {
        get {
            Drawn(visible: groupVisible, position: groupPosition, quaternion: groupQuaternion, scale: groupScale,
                  barrelWide: barrelWide, barrelZ: barrelZ, barrelYaw: barrelYaw, barrelVisible: barrelVisible,
                  frameVisible: frameVisible, twinFrameVisible: twinFrameVisible, opacity: opacity, layerColors: layerColors)
        }
        set {
            groupVisible = newValue.visible; groupPosition = newValue.position
            groupQuaternion = newValue.quaternion; groupScale = newValue.scale
            barrelWide = newValue.barrelWide; barrelZ = newValue.barrelZ; barrelYaw = newValue.barrelYaw; barrelVisible = newValue.barrelVisible
            frameVisible = newValue.frameVisible; twinFrameVisible = newValue.twinFrameVisible
            opacity = newValue.opacity; layerColors = newValue.layerColors
        }
    }

    /// The palette: `locoFlameOuter/Mid/Core` and their Drift / Chain2 / Chain3 ramps.
    init(palette: AmbientData, back: Double = TAXI_TAILPIPE_BACK, height: Double = TAXI_TAILPIPE_HEIGHT, name: String = "loco-flame") {
        tailBack = back; tailHeight = height; self.name = name
        let layers = ["Outer", "Mid", "Core"]
        baseColors = layers.map { palette.color("locoFlame\($0)") }
        driftColors = layers.map { l in ["Drift", "Chain2", "Chain3"].map { palette.color("locoFlame\($0)\(l)") } }
        layerColors = baseColors
    }

    func update(_ dt: Double, _ car: Car, _ on: Bool, _ surge: Bool = false, _ size: Double = 1, _ tier: Double = 0) {
        update(dt, LocoFlameCar(car), on, surge, size, tier)
    }

    /// `surge` is the drift kick's carry (two barrels, `size` and `tier` off DRIFT_CHAIN).
    func update(_ dt: Double, _ car: LocoFlameCar, _ on: Bool, _ surge: Bool = false, _ size: Double = 1, _ tier: Double = 0) {
        let want = (on || surge) && !car.crashed ? 1.0 : 0.0
        let splitTo = surge && !car.crashed ? 1.0 : 0.0
        state.split += jsSign(splitTo - state.split) * min(abs(splitTo - state.split), dt / SURGE_EASE)
        let sizeTo = 1 + (size - 1) * state.split
        state.size += jsSign(sizeTo - state.size) * min(abs(sizeTo - state.size), dt / SURGE_EASE)
        if surge { state.tier += jsSign(tier - state.tier) * min(abs(tier - state.tier), dt / SURGE_EASE) }
        let gasTo = car.gasBoost ? 1.0 : 0.0
        state.gas += jsSign(gasTo - state.gas) * min(abs(gasTo - state.gas), dt / GAS_EASE)

        let step = dt / (want > state.heat ? ATTACK : RELEASE)
        state.heat = want > state.heat ? min(want, state.heat + step) : max(want, state.heat - step)

        // The rocket engine burns its own fire: the heat still comes up, for the pedal, and the colors, for
        // that fire (`PartsMesh`), and nothing is drawn.
        if state.heat <= 0 || car.sidePipes?.own == true {
            if state.heat > 0 { ink() }
            if groupVisible {
                groupVisible = false
                frameVisible[state.frame] = false
                twinFrameVisible[(state.frame + 2) % FRAMES] = false
            }
            return
        }

        clock += dt
        let heat = clamp01(state.heat)
        groupVisible = true
        let pipes = car.sidePipes
        let back = pipes?.back ?? tailBack, height = pipes?.height ?? tailHeight
        let roll = car.shownBarrel
        let below = height - TAXI_ROLL_PIVOT
        let side = below * sin(roll)
        let flip = car.shownFlip
        let reach = back * cos(flip) + below * sin(flip) - back
        let rise = -back * sin(flip) + below * (cos(flip) - 1)
        groupPosition = V3(
            car.x - cos(car.yaw) * (back + reach) + sin(car.yaw) * side,
            height + car.shownLift + below * (cos(roll) - 1) + rise - sin(car.shownPitch) * back,
            car.z + sin(car.yaw) * (back + reach) + cos(car.yaw) * side)
        // A pair out on the flanks goes round with the car's roll as well; one pipe on the middle does not.
        groupQuaternion = quatEuler(pipes != nil ? -roll : 0, car.yaw + Double.pi, -flip, "YXZ")
        if pipes != nil { groupPosition += flameVIEW_DIR * PIPE_TOWARD }
        let pulse = 1 + 0.1 * sin(clock * 23) + 0.05 * sin(clock * 41)
        groupScale = V3(
            heat * pulse * (1 + SURGE_LEN * state.split) * (1 + GAS_LEN * state.gas) * state.size,
            heat * (2 - pulse) * state.size,
            state.size)
        // Round, so it swells and thins across the car as it does up and down. On the barrels, since
        // the group's Z also carries how far apart they stand.
        barrelWide = heat * (2 - pulse)
        let out = pipes.map { $0.side / state.size } ?? barrelOffset * state.split
        // The pipes' angle is the one on the road, so it is taken back through the group's stretch.
        let splay = pipes.map { atan(tan($0.splay) * groupScale.x / groupScale.z) } ?? barrelSplay * state.split
        barrelZ[0] = -out
        barrelZ[1] = out
        barrelYaw[0] = splay
        barrelYaw[1] = -splay
        barrelVisible[1] = pipes != nil || state.split > 0

        let next = Int((clock / FRAME_TIME).rounded(.down)) % FRAMES
        if next != state.frame {
            frameVisible[state.frame] = false
            twinFrameVisible[(state.frame + 2) % FRAMES] = false
            state.frame = next
        }
        frameVisible[state.frame] = true
        twinFrameVisible[(state.frame + 2) % FRAMES] = true
        opacity = heat
        ink()
    }

    /// The three layers' colors, off the state.
    private func ink() {
        for k in 0..<baseColors.count {
            let ramp = driftColors[k]
            let lo = min(Int(state.tier.rounded(.down)), ramp.count - 1)
            let tierColor = colorLerp(ramp[lo], ramp[min(lo + 1, ramp.count - 1)], state.tier - Double(lo))
            layerColors[k] = colorLerp(colorLerp(baseColors[k], ramp[GAS_TIER], state.gas), tierColor, state.split)
        }
    }

    /// Writes the plume onto the kit's nodes, as the web leaves its group each frame.
    func pose(kit: Kit) {
        guard let group = node ?? kit.node(name) else { return }
        group.visible = groupVisible
        group.setPosition(groupPosition.x, groupPosition.y, groupPosition.z)
        group.quaternion = simd_quatf(ix: Float(groupQuaternion.x), iy: Float(groupQuaternion.y), iz: Float(groupQuaternion.z), r: Float(groupQuaternion.w))
        group.scale = SIMD3(Float(groupScale.x), Float(groupScale.y), Float(groupScale.z))
        for n in 0..<2 {
            guard let barrel = kit.node("loco-flame-barrel-\(n)", under: group) else { continue }
            barrel.position.z = Float(barrelZ[n])
            barrel.setEuler(0, barrelYaw[n], 0)
            barrel.scale.z = Float(barrelWide)
            barrel.visible = barrelVisible[n]
            let shown = n == 0 ? frameVisible : twinFrameVisible
            for f in 0..<FRAMES {
                guard let frame = kit.node("loco-flame-frame-\(f)", under: barrel) else { continue }
                frame.visible = shown[f]
                for k in 0..<baseColors.count {
                    guard let layer = kit.node("loco-flame-layer-\(k)", under: frame) else { continue }
                    // LOOK: material.opacity / material.color, as a multiplier on the baked base colour.
                    layer.opacity = Float(opacity)
                    let c = layerColors[k], b = baseColors[k]
                    layer.tint = SIMD3(Float(b.x > 0 ? c.x / b.x : 1), Float(b.y > 0 ? c.y / b.y : 1), Float(b.z > 0 ? c.z / b.z : 1))
                }
            }
        }
    }
}
