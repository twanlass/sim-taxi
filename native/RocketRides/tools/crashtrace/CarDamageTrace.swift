// deps: Game/CarDamage.swift Game/TaxiDamage.swift Game/TaxiDamageRig.swift
import Foundation

// tools/crashtrace/cardamage.mjs, line for line, on Data/sim.json's network.
func traceCarDamage(_ t: TraceOut) {
    let DT = 1.0 / 60
    let simPath = ProcessInfo.processInfo.environment["SIM_JSON"] ?? "Data/sim.json"
    let net = try! RoadNet.load(URL(fileURLWithPath: simPath))
    cityNet = net
    // The rig carries the paints `bodyColor` answers with.
    let traffic = Traffic(net: net, rng: Rng(TRACE_SEED + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE,
                          rig: try! Rig.load(URL(fileURLWithPath: simPath)))
    for _ in 0..<120 { traffic.update(DT) }
    var calls: [J] = []
    var fx = CrashFx()
    fx.sparksBurst = { x, y, z, yaw, count, speed, _, _ in calls.append(.a([.n(x), .n(y), .n(z), .n(yaw), .i(count), .n(speed)])) }
    let rng = Rng(TRACE_RUN + 137)
    let damage = CarDamage(traffic: traffic, fx: fx, roadY: ROAD_Y, rng: { rng.next() })
    // bumps(cars), as the web's.
    let CORNERS: [(Double, Double)] = [(1.4, 0.8), (1.4, -0.8), (-1.4, 0.8), (-1.4, -0.8), (0.2, 0.9), (-0.1, -0.9)]
    var plan: [Int: (car: Int, corner: (Double, Double), closing: Double)] = [:]
    do {
        let cars = traffic.cars
        let ok = cars.indices.filter { !cars[$0].isTaxi && !cars[$0].guest && cars[$0].skin == nil && !cars[$0].police }
        let truck = cars.firstIndex { $0.isTruck } ?? -1
        var n = 0
        var frame = 20
        while frame < 1500 {
            let m = n % 5 == 4 ? n - 1 : n
            let car = frame == 390 && truck >= 0 ? truck : ok[((m % ok.count) + ok.count) % ok.count]
            plan[frame] = (car, CORNERS[n % CORNERS.count], n % 7 == 3 ? 21 : 4 + Double(n % 5) * 2)
            n += 1
            frame += 37
        }
    }
    var hitCars = Set<Int>()
    for frame in 0...1600 {
        let b = plan[frame]
        if let b {
            let car = traffic.cars[b.car]
            let (lx, lz) = b.corner
            let c = cos(car.yaw), s = sin(car.yaw)
            damage.hit(car, car.x + lx * c + lz * s, car.z - lx * s + lz * c, closing: b.closing)
            hitCars.insert(b.car)
        }
        if frame == 1550 { damage.reset() }
        traffic.update(DT)
        damage.update(frame % 40 < 4 ? DT * 0.3 : DT)
        if frame % 4 == 0 || b != nil {
            let rigs: [J] = hitCars.sorted().map { k in
                let car = traffic.cars[k]
                guard let rig = damage.rigOf(car) else { return .o([("car", .i(k)), ("rig", .null), ("wear", .i(car.wear != nil ? 1 : 0))]) }
                func lid(_ l: DamageLid?) -> J { l.map { .nums([$0.angle, $0.v, $0.roadIn, $0.rest]) } ?? .null }
                let lamps: [(String, J)] = rig.lamps.keys.sorted().map { ($0, .nums([rig.lamps[$0]!.angle, rig.lamps[$0]!.v, rig.lamps[$0]!.roadIn])) }
                let bumper: J = rig.wear.bumper.map { .o([("end", .n($0.end)), ("side", .n($0.side)), ("lift", .n($0.lift))]) } ?? .null
                let wearLamps: [(String, J)] = rig.wear.lamps.keys.sorted().map { ($0, .n(rig.wear.lamps[$0]!)) }
                return .o([("car", .i(k)), ("slot", .i(rig.slot)), ("hits", .i(rig.hits)), ("phase", .n(rig.phase)),
                           ("worst", .nums([rig.worst.end, rig.worst.side])), ("sparkIn", .n(rig.sparkIn)),
                           ("hood", lid(rig.hood)), ("boot", lid(rig.boot)), ("lamps", .o(lamps)), ("bumper", bumper),
                           ("wearLamps", .o(wearLamps)), ("matrix", .nums(rig.wear.matrix))])
            }
            var pools: [(String, J)] = []
            for m in damage.meshes { pools.append((m.name, tracePool(m.set()))) }
            t.emit(frame, state: .o([("active", .i(damage.active())), ("rigs", .a(rigs)), ("calls", .a(calls))]), buf: .o(pools))
            calls = []
        }
    }
}
