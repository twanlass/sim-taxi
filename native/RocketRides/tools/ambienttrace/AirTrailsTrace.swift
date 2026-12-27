// deps: Game/AirTrails.swift Game/LocoFlame.swift
import Foundation

// tools/ambienttrace/airtrails.mjs: the wind off the taxi through the flights the web wrote.
func traceAirTrails(_ t: TraceOut) {
    let trails = AirTrails()
    let input = t.input()
    func emit(_ frame: Int) {
        let g = trails.geometry
        t.emit(frame, state: .o([("visible", .b(trails.visible))]),
               buf: trails.visible ? .o([("position", .f32(g.positions)), ("alpha", .f32(g.alphas))]) : .null)
    }
    for (frame, f) in input["frames"].list.enumerated() {
        var car = LocoFlameCar()
        car.x = f["x"].num; car.z = f["z"].num; car.yaw = f["yaw"].num
        car.shownBarrel = f["shownBarrel"].num; car.shownLift = f["shownLift"].num; car.shownPitch = f["shownPitch"].num
        trails.update(f["t"].num, car, up: f["up"].bool, height: f["height"].num)
        emit(frame)
    }
    // The reel, off its own angles.
    for (k, r) in input["reel"].list.enumerated() {
        let v = r["view"].list.map { $0.num }
        trails.draw(r["t"].num, V3(v[0], v[1], v[2]))
        emit(1000 + k)
    }
}
