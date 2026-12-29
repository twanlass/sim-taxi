import Foundation
import simd

// Scenarios for tools/storytrace/effects.mjs, line for line: the banknotes (CashTrail), the cop
// cars' ground wash (CopLights) and the two frame glows (SirenGlow, RobberyGlow).

private let EFX_DT = 1.0 / 60
private func efxWithin(_ n: Int, _ a: Int, _ b: Int) -> Bool { n >= a && n < b }

/// A car as the scenarios script it: `{ x, z, yaw, v, crashed }` for the trail, `{ x, z, crashed,
/// siren, skin, chase }` for the wash.
private final class EfxCar: CashTrailCar, CopLightsCar {
    var x = 0.0, z = 0.0, yaw = 0.0, v = 0.0
    var crashed = false
    var siren = true
    var skin = false
    var chase = 0.0
    var wearsSkin: Bool { skin }
    init(x: Double = 0, z: Double = 0, yaw: Double = 0, v: Double = 0) { self.x = x; self.z = z; self.yaw = yaw; self.v = v }
}

/// effects.mjs `phoneCamera()`: the phone's frame and the play camera as main.js builds them, in
/// free driving.
private final class EfxPhone {
    var w = 852.0, h = 393.0
    var aspect: Double { w / h }
    private(set) var controller: CityCamera! = nil
    init() {
        controller = CityCamera(aspect: w / h, zoom: PLAY_ZOOM, target: XZ(x: 0, z: 0),
                                fit: { [unowned self] in (self.h / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT)) * (1 / QUARTER_VIEW.zoom) })
        controller.update(aspect)
    }
    func viewport() -> (width: Double, height: Double) { (w, h) }
    func project(_ p: SIMD3<Double>) -> SIMD2<Double> {
        let v = controller.project(p)
        return SIMD2((v.x * 0.5 + 0.5) * w, (-v.y * 0.5 + 0.5) * h)
    }
}

/// The style values the web reads back with `el.props[k] ?? null`.
private func efxStyle(_ style: [String: String], _ keys: [String]) -> J { .a(keys.map { J.str(style[$0]) }) }

let effectsScenarios: [String: Scenario] = [
    // The banknotes: a getaway's worth of holds, presses, a bridge deck, a stalled frame, a wreck,
    // then the bank job's cut (a sack on its own clock), run until the road is clean again.
    "cashtrail": { ctx in
        let rng = Rng(Int(ctx.run + 211))
        let trail = CashTrail(rng)
        let car = EfxCar(x: 0, z: 0, yaw: 0, v: 8)
        let sack = EfxCar(x: -30, z: 12, yaw: atan2(0.3, 1), v: 5)
        let KICKS = [30, 300, 306, 312, 318, 324, 330, 336, 342, 348, 760, 885]
        func out(_ n: Int) {
            let bricks = trail.bundleState()
            let sets = trail.instances()
            ctx.emit([
                ("n", J.num(n)),
                ("names", .a([.s("cashtrail-notes"), .s("cashtrail-bundles")])),
                ("live", J.num(trail.live())),
                ("bundles", J.num(trail.bundles())),
                ("bundleState", J.f32(bricks.flatMap { [Double($0.y), Double($0.floor), $0.landed ? 1 : 0] })),
                ("noteRest", J.f32(trail.noteRest().map { Double($0) })),
                ("notes", J.instances(sets["cashtrail-notes"])),
                ("bricks", J.instances(sets["cashtrail-bundles"])),
            ])
        }
        for n in 0..<1850 {
            let dn = Double(n)
            car.yaw = n < 240 ? 0 : n < 330 ? ((dn - 240) / 90) * (Double.pi / 2) : n < 600 ? Double.pi / 2 : Double.pi / 2 + 0.6 * sin((dn - 600) * 0.02)
            car.v = n < 30 ? 8 : n < 400 ? 22.1 : n < 700 ? 34 : 14 + 6 * sin(dn * 0.01)
            car.x += cos(car.yaw) * car.v * EFX_DT
            car.z += -sin(car.yaw) * car.v * EFX_DT
            car.crashed = efxWithin(n, 880, 900)
            let y = TAXI_TAILPIPE_HEIGHT + (efxWithin(n, 420, 520) ? 1.5 : 0)
            let on = efxWithin(n, 30, 260) || efxWithin(n, 300, 700) || efxWithin(n, 760, 900)
            let kicked = KICKS.contains(n)
            if kicked { trail.kick(car, y, CashTrail.TRAIL_SCALE) }
            if n == 100 { trail.kick(nil, y) }
            var step = n == 500 ? 0.5 : n == 640 ? 1.0 / 30 : EFX_DT
            if efxWithin(n, 1000, 1120) {
                // The bank job's cut (game/bankjob.js): one kick as the robber sets off, a feed off
                // the sack for as long as they run, on the cut's own scaled clock.
                step = EFX_DT * (n < 1040 ? 1 : 0.25)
                sack.x += 0.05
                if n == 1000 { trail.kick(sack, TAXI_TAILPIPE_HEIGHT) }
                trail.feed(step, n < 1090, sack, TAXI_TAILPIPE_HEIGHT)
            } else {
                trail.feed(step, on, n == 650 ? nil : car, y, CashTrail.TRAIL_SCALE)
            }
            trail.update(step)
            if n % ctx.every == 0 || kicked || n == 1000 { out(n) }
        }
        ctx.emit([("rng", J.num(rng.next()))])
    },

    // The ground wash: five cop cars round a moving taxi, sirens, chases, a wreck, a skin, a stand-down.
    // V8's own sin/cos (JSMath): the four-way tie at n 540-560 is a tie only if the positions match bit for bit.
    "coplights": { ctx in
        let off = CopLights(enabled: false)
        off.update([], XZ(x: 0, z: 0), 0)
        ctx.emit([("off", .o([("lit", J.num(off.state.lit)), ("hunting", .b(off.state.hunting)), ("lamps", J.num(off.lights.count))]))])
        let lights = CopLights()
        let cars = (0..<5).map { _ in EfxCar() }
        var taxi = XZ(x: 0, z: 0)
        var time = 0.0
        for n in 0..<600 {
            let dn = Double(n)
            time += EFX_DT
            taxi.x = 10 * jsSin(dn * 0.01)
            taxi.z = dn * 0.05 - 15
            for (k, car) in cars.enumerated() {
                let dk = Double(k)
                car.x = 30 * jsCos(dn * 0.013 + dk * 1.3) + dk * 4 - 8
                car.z = 25 * jsSin(dn * 0.017 + dk * 0.9)
                car.siren = true
            }
            cars[0].chase = efxWithin(n, 100, 300) ? 1.5 : 0
            cars[1].siren = !efxWithin(n, 150, 250)
            cars[2].crashed = n >= 350
            cars[3].skin = efxWithin(n, 200, 400)
            cars[4].chase = n >= 420 ? 0.2 : 0
            if efxWithin(n, 480, 520) { for car in cars { car.siren = false } }
            if efxWithin(n, 540, 560) {
                // Four cars the same distance off: the sort is stable, so the first two in the list win.
                cars[0].x = taxi.x + 5; cars[0].z = taxi.z
                cars[1].x = taxi.x - 5; cars[1].z = taxi.z
                cars[3].x = taxi.x; cars[3].z = taxi.z + 5
                cars[4].x = taxi.x; cars[4].z = taxi.z - 5
            }
            lights.update(n < 20 ? [] : n >= 580 ? Array(cars.prefix(1)) : cars, taxi, time)
            ctx.emit([
                ("n", J.num(n)),
                ("lit", J.num(lights.state.lit)),
                ("hunting", .b(lights.state.hunting)),
                ("names", .a((0..<lights.lights.count).map { k in .a([.s("coplight-red-\(k)"), .s("coplight-blue-\(k)")]) })),
                ("lamps", .a(lights.lights.map { l in
                    J.nums([l.redPosition.x, l.redPosition.y, l.redPosition.z, l.redIntensity,
                            l.bluePosition.x, l.bluePosition.y, l.bluePosition.z, l.blueIntensity])
                })),
            ])
        }
    },

    // The off-screen police wash: a cruiser spiralling in and out of frame round a moving taxi.
    "sirenglow": { ctx in
        let phone = EfxPhone()
        let controller = phone.controller!
        let glow = SirenGlow(camera: controller, viewport: phone.viewport)
        var police = SirenGlowCruiser(lit: false, chasing: false, flash: 0, fade: 1, position: .zero)
        var taxi = XZ(x: 0, z: 0)
        for n in 0..<900 {
            let dn = Double(n)
            taxi.x = 20 * sin(dn * 0.004)
            taxi.z = 15 * cos(dn * 0.003) - 15
            controller.followXZ(taxi.x, taxi.z, EFX_DT, 3.2, phone.aspect)
            let r = 15 + 140 * (0.5 - 0.5 * cos(dn * 0.011))
            let a = dn * 0.02
            police.position = SIMD3(taxi.x + r * cos(a), 0.04, taxi.z + r * sin(a))
            police.flash += EFX_DT
            police.lit = n >= 30 && !efxWithin(n, 400, 460)
            police.chasing = efxWithin(n, 200, 400) || n >= 650
            // The fade (a cruiser dissolving on at the map edge, then `fade` unset) while it is off screen on patrol.
            police.fade = efxWithin(n, 100, 160) ? (dn - 100) / 60 : efxWithin(n, 160, 200) ? nil : 1
            let cop: SirenGlowCruiser? = efxWithin(n, 700, 720) ? nil : police
            let cab: XZ? = efxWithin(n, 730, 735) ? nil : taxi
            glow.update(cop, cab)
            let at = phone.project(police.position)
            let wash: SirenGlow.Wash? = cop != nil && cab != nil
                ? SirenGlow.sirenWash(police, at.x, at.y, phone.w, phone.h, jsHypot(taxi.x - police.position.x, taxi.z - police.position.z))
                : nil
            ctx.emit([
                ("n", J.num(n)),
                ("at", J.nums([at.x, at.y])),
                ("hidden", .b(!glow.visible)),
                ("wash", wash.map { J.nums([$0.x, $0.y, $0.radius, $0.red, $0.blue]) } ?? .null),
                ("style", efxStyle(glow.style, ["--siren-x", "--siren-y", "--siren-r", "--siren-red", "--siren-blue"])),
            ])
        }
    },

    // The getaway's frame glow: the envelope up and down on wall time, the strobe on sim time.
    "robberyglow": { ctx in
        var size = (w: 852.0, h: 393.0)
        let glow = RobberyGlow(viewport: { (size.w, size.h) })
        var time = 0.0
        var level = 0.0
        for n in 0..<700 {
            let wallDt = n == 250 ? 0.1 : n % 7 == 3 ? 1.0 / 30 : EFX_DT
            time += efxWithin(n, 300, 360) ? wallDt * 0.18 : wallDt
            let active = efxWithin(n, 20, 200) || efxWithin(n, 230, 236) || efxWithin(n, 400, 520)
            if n == 450 { size = (393, 852) }
            if n == 480 { size = (932, 430) }
            glow.update(wallDt, active, time)
            level = RobberyGlow.stepLevel(level, active, wallDt)
            let wash = RobberyGlow.frameWash(level, time)
            ctx.emit([
                ("n", J.num(n)),
                ("hidden", .b(!glow.visible)),
                ("level", J.num(level)),
                ("wash", J.nums([wash.a.red, wash.a.blue, wash.b.red, wash.b.blue])),
                ("style", efxStyle(glow.style, ["--rob-w", "--rob-a", "--rob-b", "--rob-a2", "--rob-b2"])),
            ])
        }
    },
]
