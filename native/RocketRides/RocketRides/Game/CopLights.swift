import Foundation
import simd

// game/coplights.js: the red and blue wash a cop car throws across the tarmac and the fronts of the
// buildings it passes, during a bank robbery.
//
// The bar on the roof is not the glow: the instanced pods and the bloom are the lamp looking
// bright, and neither puts colour on the road. This parks real point lights on the cop cars
// traffic publishes (`policeCars`); scene lighting is the game layer's, not sim's.

/// What the wash reads of a cop car (`Car`).
protocol CopLightsCar {
    var x: Double { get }
    var z: Double { get }
    var crashed: Bool { get }
    /// Its bar is actually running: a cop released from a finished robbery keeps its paint and loses its lights.
    var siren: Bool { get }
    var chase: Double { get }
    /// Wearing somebody else's mesh (`car.skin`): the patrol cruiser, which carries its own two lamps.
    var wearsSkin: Bool { get }
}
extension Car: CopLightsCar {
    var wearsSkin: Bool { skin != nil }
}

final class CopLights {
    /// How many cars get a light, out of however many are in livery: two, the nearest to the taxi,
    /// re-picked every frame. A point light is a per-fragment term on every lit material whether or
    /// not a robbery is running, so the count is fixed at construction and small.
    let LIGHTS = 2
    /// Reach and falloff, off the cruiser's own lamps: 34 units is a bit over a block and a half.
    let RANGE = 34.0
    let DECAY = 1.7
    /// Peak intensity (under the cruiser's 90: two at 90 washed the road between them flat purple),
    /// and the floor the other colour holds while it is off (the cruiser's 14/90: a hard strobe
    /// reads as flicker).
    let PEAK = 62.0
    var DIM: Double { PEAK * (14.0 / 90) }
    /// Where the lamp sits above the car's origin, level with the bar it stands in for.
    let LAMP_Y = 2.1 + CHASSIS_LIFT

    /// Each lamp is a pair of three `PointLight`s ('coplight-red-k', 'coplight-blue-k', k = 0, 1),
    /// colour `PALETTE.lightRed` #E24B3C / `PALETTE.sirenBlue` #4D9BFF (linear below), distance RANGE,
    /// decay DECAY, no shadows, on every layer (`countInEveryPass`) and always in the scene: only
    /// `intensity` and `position` change. `StoryWire.pointLights` hands the lit ones to the renderer
    /// (Render/Kit.swift `PointLight`).
    let RED = colorHex(0xE24B3C)
    let BLUE = colorHex(0x4D9BFF)

    struct Lamp {
        var redPosition = SIMD3<Double>(0, 0, 0), bluePosition = SIMD3<Double>(0, 0, 0)
        var redIntensity = 0.0, blueIntensity = 0.0
    }
    struct State { var lit = 0; var hunting = false }

    private(set) var state = State()
    /// The lamps, for the renderer and the tools. Empty when built disabled.
    private(set) var lights: [Lamp] = []

    /// `createCopLights(scene, { enabled })`: main.js L2979, enabled on the default path (`?safe`
    /// builds nothing and leaves `update` a no-op).
    init(enabled: Bool = true) {
        if enabled { lights = [Lamp](repeating: Lamp(), count: LIGHTS) }
    }

    private func dark() {
        for k in lights.indices {
            lights[k].redIntensity = 0
            lights[k].blueIntensity = 0
        }
        state.lit = 0
    }

    /// Park the lamps on the nearest cop cars and strobe them (main.js L10286:
    /// `copLights.update(traffic.policeCars, traffic.taxi, traffic.stats.time)`). `flash` is the sim
    /// clock the bars are driven off, so the wash and the bar under it are the same siren.
    func update(_ cars: [CopLightsCar], _ taxi: XZ, _ flash: Double, fake: Bool? = nil) {
        if lights.isEmpty { return }
        if cars.isEmpty && fake == nil { dark(); return }
        // The taxi's own stick-on light while it runs (FakeSiren.swift) has the first pair, and only the red of it.
        let own = fake == nil ? 0 : 1

        // Nearest first, of the cars whose bar is actually running and that are not the cruiser.
        // (Array.sort is stable: equal distances keep their order in `policeCars`.)
        let near = cars.enumerated()
            .filter { !$0.element.crashed && $0.element.siren && !$0.element.wearsSkin }
            .map { (k: $0.offset, car: $0.element, d: jsHypot($0.element.x - taxi.x, $0.element.z - taxi.z)) }
            .sorted { $0.d != $1.d ? $0.d < $1.d : $0.k < $1.k }
            .prefix(LIGHTS - own)
            .map { $0.car }

        // Per car rather than once for the pass: a chasing cop strobes at the hunting rate and one
        // that is not at the cruising rate, and the wash has to agree with the bar over it.
        let anyChasing = near.contains { $0.chase > 0 }
        for k in lights.indices {
            if k < own {
                lights[k].redPosition = SIMD3(taxi.x, LAMP_Y + 0.6, taxi.z)
                lights[k].redIntensity = fake == true ? PEAK : DIM
                lights[k].blueIntensity = 0
                continue
            }
            guard k - own < near.count else {
                lights[k].redIntensity = 0
                lights[k].blueIntensity = 0
                continue
            }
            let car = near[k - own]
            lights[k].redPosition = SIMD3(car.x, LAMP_Y, car.z)
            lights[k].bluePosition = lights[k].redPosition
            let on = sirenOn(flash, car.chase > 0)
            lights[k].redIntensity = on ? PEAK : DIM
            lights[k].blueIntensity = on ? DIM : PEAK
        }
        state.lit = near.count
        state.hunting = anyChasing
        // A fleet that is entirely stood down leaves `near` empty: no robbery, no wash.
        if near.isEmpty { state.hunting = false }
    }
}
