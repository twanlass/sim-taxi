// deps: Game/Signs.swift
import Foundation

// tools/ambienttrace/signs.mjs, line for line.
func traceSigns(_ t: TraceOut) {
    let site = t.ambient.section("signs")
    let graveyard = Graveyard(site["graveyard"])!
    let garage = Garage(site["garage"], depotNeon: t.ambient.color("depotNeon"))!
    let burger = BurgerJoint(site["burger"])!
    let vet = VetClinic(site["vet"])!
    func door(_ frame: Int) -> Double {
        let f = Double(frame % 7200)
        if f < 1800 { return 0 }
        if f < 1920 { return (f - 1800) / 120 }
        if f < 2400 { return 1 }
        if f < 2520 { return 1 - (f - 2400) / 120 }
        return 0
    }
    func sample(_ frame: Int) {
        t.emit(frame, state: .o([
            ("burger", .q4(quatEuler(0, burger.signYaw, 0))),
            ("vet", .o([("head", .q4(quatEuler(0, 0, vet.headRoll))), ("tongue", .n(vet.tongueScaleY))])),
            ("garage", .o([
                ("pivot", .q4(quatEuler(0, garage.signYaw, 0))),
                ("lamp", .n(garage.lampLevel)),
                ("bloom", .n(garage.lampLit ? 1 : 0)),
            ])),
            ("graveyard", .o([
                ("puffs", .a(graveyard.positions.map { .v3($0) })),
                ("names", .a(graveyard.puffs.indices.map { .s("graveyard-mist-puff-\($0)") })),
                ("opacity", .n(graveyard.opacity)),
            ])),
        ]), buf: .o([("neon", .f32(garage.neonColors))]))
    }
    sample(-1)
    for frame in 0...14400 {
        let dt = frame % 113 == 0 ? 0.05 : 1.0 / 60
        let dark = abs((Double(frame % 2400) / 1200) - 1)
        garage.setDoor(door(frame))
        burger.update(dt, SIGN_SPIN)
        vet.update(dt)
        garage.update(dt)
        graveyard.update(dt, dark)
        if frame % 30 == 0 { sample(frame) }
    }
}
