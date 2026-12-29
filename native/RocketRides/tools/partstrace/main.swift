import Foundation
import simd

// The Swift side of tools/partstrace.mjs: the same scenarios, the same scripted driver, written in the same
// shape. See that file's header for what each line holds.
//   tools/partstrace/build.sh && build/parts/partstrace Data/sim.json Data/fares.json partstrace-flex.json all -people classic > partstrace-native.jsonl

// --- a small JSON writer (key order is the web's, though the diff does not need it) -------------
indirect enum J {
    case n(Double), i(Int), s(String), b(Bool), null, a([J]), o([(String, J)])
    func write(_ out: inout String) {
        switch self {
        case .n(let v):
            if v == v.rounded() && abs(v) < 1e15 { out += String(Int(v)) } else { out += "\(v)" }
        case .i(let v): out += String(v)
        case .s(let v):
            out += "\""
            for ch in v.unicodeScalars {
                switch ch {
                case "\"": out += "\\\""
                case "\\": out += "\\\\"
                default: out.unicodeScalars.append(ch)
                }
            }
            out += "\""
        case .b(let v): out += v ? "true" : "false"
        case .null: out += "null"
        case .a(let v):
            out += "["
            for (k, x) in v.enumerated() { if k > 0 { out += "," }; x.write(&out) }
            out += "]"
        case .o(let v):
            out += "{"
            for (k, x) in v.enumerated() { if k > 0 { out += "," }; out += "\"\(x.0)\":"; x.1.write(&out) }
            out += "}"
        }
    }
}
/// The web's `r`: nil is null, a non-finite number its JS name, the rest rounded to 1e-9.
func r(_ x: Double?) -> J {
    guard let x else { return .null }
    if x.isNaN { return .s("NaN") }
    if x.isInfinite { return .s(x > 0 ? "Infinity" : "-Infinity") }
    let v = jsRound(x * 1e9) / 1e9
    return .n(v == 0 ? 0 : v)
}
func b(_ x: Bool?) -> J { x == nil ? .null : .b(x!) }
func i(_ x: Int?) -> J { x == nil ? .null : .i(x!) }
func s(_ x: String?) -> J { x == nil ? .null : .s(x!) }
func ints(_ x: [Int]?) -> J { x == nil ? .null : .a(x!.map { .i($0) }) }
func v3(_ p: SIMD3<Double>) -> J { .a([r(p.x), r(p.y), r(p.z)]) }
/// A quaternion and its negative are the same turn.
func quat(_ q: Q4) -> [J] {
    let lead = [q.w, q.x, q.y, q.z].first { abs($0) > 1e-6 } ?? 1
    return [q.x, q.y, q.z, q.w].map { r($0 * jsSign(lead)) }
}
func xyz(_ p: V3) -> [J] { [r(p.x), r(p.y), r(p.z)] }
var buffer = ""
func emit(_ row: [(String, J)]) {
    J.o(row).write(&buffer)
    buffer += "\n"
}

let args = CommandLine.arguments
let net = try RoadNet.load(URL(fileURLWithPath: args.count > 1 ? args[1] : "Data/sim.json"))
cityNet = net
try FareCity.load(URL(fileURLWithPath: args.count > 2 ? args[2] : "Data/fares.json"))
let only = args.count > 4 && args[4] != "all" ? args[4] : nil
struct Tube: Decodable { let positions: [Float], normals: [Float] }
let tubes = try JSONDecoder().decode([String: Tube].self, from: Data(contentsOf: URL(fileURLWithPath: args.count > 3 ? args[3] : "partstrace-flex.json")))
let coil = gloveCoil(tubes["coil"]!.positions, tubes["coil"]!.normals)
let seatTube = seatCoil(tubes["seat"]!.positions, tubes["seat"]!.normals)
let neckTube = gooseNeckTube(tubes["neck"]!.positions, tubes["neck"]!.normals)
let earTubes = ["ear-left", "ear-right"].map { dogEarStrap(tubes[$0]!.positions, tubes[$0]!.normals) }
let tongueTube = dogTongueStrap(tubes["tongue"]!.positions, tubes["tongue"]!.normals)
let crestHair = Crest(positions: tubes["crest"]!.positions, normals: tubes["crest"]!.normals)
let tasselTube = tasselStrap(tubes["tassel"]!.positions, tubes["tassel"]!.normals)
func points(_ laid: (positions: [Float], normals: [Float])) -> J {
    var out: [J] = []
    for k in stride(from: 5, to: laid.positions.count / 3, by: 211) {
        for c in 0..<3 { out.append(r(Double(laid.positions[k * 3 + c]))) }
        for c in 0..<2 { out.append(r(Double(laid.normals[k * 3 + c]))) }
    }
    return .a(out)
}
func drawnAt(_ p: V3, _ q: Q4, _ s: V3) -> [J] { xyz(p) + quat(q) + xyz(s) }

let DT = 1.0 / 60
struct Scenario {
    var name: String, parts: [String: Int], run: Int, hop: Double, seconds: Double
    var chased = false, slide = false
    var crash: Double? = nil, reset: Double? = nil
}
let SCENARIOS = [
    Scenario(name: "glove", parts: ["glove": 1], run: 11, hop: 0.9, seconds: 150),
    Scenario(name: "glove-fast", parts: ["glove": 1, "bar": 1], run: 12, hop: 0.6, seconds: 150, reset: 70),
    Scenario(name: "magnet", parts: ["magnet": 1], run: 13, hop: 0.7, seconds: 150, crash: 100),
    Scenario(name: "eject", parts: ["eject": 1], run: 14, hop: 0.7, seconds: 150, crash: 110),
    Scenario(name: "jet", parts: ["engine": 1, "jet": 1], run: 19, hop: 0.7, seconds: 60, crash: 40, reset: 50),
    Scenario(name: "both", parts: ["goose": 1, "eject": 1], run: 15, hop: 0.8, seconds: 150, reset: 90),
    Scenario(name: "goose", parts: ["goose": 1], run: 16, hop: 1.1, seconds: 150, chased: true, crash: 60),
    Scenario(name: "oil", parts: ["oil": 1], run: 19, hop: 1.1, seconds: 150, crash: 60, reset: 110),
    Scenario(name: "disco", parts: ["disco": 1], run: 17, hop: 1.2, seconds: 120, slide: true),
    Scenario(name: "paint", parts: ["paint": 1], run: 19, hop: 0.9, seconds: 150, reset: 100),
    Scenario(name: "all", parts: ["glove": 1, "bar": 1, "magnet": 1, "goose": 1, "disco": 1], run: 18, hop: 0.7, seconds: 150,
             chased: true, slide: true),
    Scenario(name: "dog", parts: ["dog": 1, "bar": 1], run: 19, hop: 0.8, seconds: 90, crash: 50, reset: 70),
    Scenario(name: "dog-seat", parts: ["dog": 1, "eject": 1, "engine": 1], run: 20, hop: 0.9, seconds: 60),
    Scenario(name: "mohawk", parts: ["mohawk": 1], run: 21, hop: 0.8, seconds: 60, reset: 40),
    Scenario(name: "mohawk-seat", parts: ["mohawk": 1, "eject": 1], run: 22, hop: 0.9, seconds: 60),
    Scenario(name: "fez", parts: ["fez": 1], run: 23, hop: 0.8, seconds: 60, reset: 40),
    Scenario(name: "sombrero", parts: ["sombrero": 1], run: 23, hop: 0.8, seconds: 60, reset: 40),
    Scenario(name: "fez-seat", parts: ["fez": 1, "eject": 1], run: 22, hop: 0.9, seconds: 60),
]
final class Heli { var x = 0.0, y = 18.0, z = 0.0, left = 0.0 }

func play(_ sc: Scenario) {
    let traffic = Traffic(net: net, rng: Rng(sc.run + 44), count: 24, maxCars: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
    let taxi = traffic.taxi
    // The web's drawn taxi stands at the origin until the first frame poses it.
    var group: (position: V3, quaternion: Q4) = (V3(0, 0, 0), identityQ)
    let rig = PartsRig { group }
    rig.fitted = sc.parts
    var ev: [J] = []
    var loud = false                                // something other than a trickle of sparks since the last line
    func say(_ what: String, _ rest: [J] = []) {
        ev.append(.a([.s(what)] + rest))
        if !["sparks", "puff", "scrape"].contains(what) { loud = true }
    }
    func who(_ c: Car) -> J { .i(traffic.cars.firstIndex { $0 === c }!) }

    let magnet = Magnet(taxi: taxi, rig: rig) { rig.has("magnet") }
    let ejector = Ejector(taxi: taxi, rig: rig, fitted: { rig.has("eject") }, heightAt: Sightline.heightAt)
    let jet = Jet(taxi: taxi, rig: rig) { rig.has("jet") }
    var options = FareSystem.Options()
    options.rating = true
    options.quest = { true }
    options.race = { true }
    options.magnet = magnet
    options.ejector = ejector
    options.dancingAt = dancingAt
    options.beatRng = Rng(sc.run + 57)
    options.luggageRng = Rng(sc.run + 58)
    let fares = FareSystem(Rng(sc.run + 55), options)
    fares.setSteered(true)
    let glove = Glove(cars: { traffic.cars }, taxi: taxi, fitted: { rig.has("glove") }, height: { group.position.y }, room: tossRoom, ground: tossGround)
    let heli = Heli()
    let chasers = traffic.cars.enumerated().filter { $0.element !== taxi && $0.offset % 5 == 0 }.map(\.element)
    var posed: GoosePose? = nil
    let goose = Goose(taxi: taxi, fitted: { rig.has("goose") }, riders: { fares.waitingAll().map { kerbFor($0) } },
                      chasers: { sc.chased ? chasers : [] },
                      flyer: { sc.chased ? Goose.Flyer(x: heli.x, y: heli.y, z: heli.z, stunned: heli.left > 0, stun: { heli.left = $0 }) : nil },
                      pose: { posed = $0; rig.goose = $0 })
    let oil = OilSlick(cars: { traffic.cars }, taxi: taxi, fitted: { rig.has("oil") },
                       road: { x, z in Sightline.heightAt(x, z) < 0.05 && abs(deckHeightAt(x, z).y) < 0.02 && !overRiver(x, z) },
                       room: tossRoom, pose: { rig.oil = $0 })
    let puddles = OilPuddles()
    let squawk = Squawk()
    let disco = Disco(taxi: taxi, rig: rig) { rig.has("disco") }
    let dog = Dog(taxi: taxi, height: { group.position.y }, fitted: { rig.has("dog") }, pose: { rig.dog = $0 })
    let slobber = Slobber()
    let mohawk = Mohawk(taxi: taxi, height: { group.position.y }, fitted: { rig.has("mohawk") }, pose: { rig.crest = $0 })
    let fez = Fez(taxi: taxi, height: { group.position.y }, fitted: { rig.has("fez") }, pose: { rig.tassel = $0 })
    let bobbles = BobbleRide(taxi: taxi, height: { group.position.y }, fitted: { rig.has("sombrero") }, way: { rig.crestWay }, pose: { rig.bobbles = $0 })
    let trail = PaintTrail(rng: Rng(sc.run + 877))
    let slide = SlideSparks(throwing: { t in say("sparks", [r(t.x), r(t.y), r(t.z), .i(t.count)]) }, onStep: { say("step") })
    let dice = Rng(sc.run + 61)
    mathRandom = { dice.next() }

    glove.onPunch.append { p in say("punch", [who(p.other), r(p.closing), r(p.x), r(p.z), r(p.nx), r(p.nz)]) }
    glove.tumble.onLand.append { c, v in say("land", [who(c), r(v)]) }
    glove.tumble.onScrape.append { c, v in say("scrape", [who(c), r(v.x), r(v.z)]) }
    glove.tumble.onWall.append { c, v, p in say("wall", [who(c), r(v), r(p.x), r(p.z)]) }
    glove.tumble.onBowl.append { c, v, p in say("bowl", [who(c), r(v), r(p.x), r(p.z), r(p.nx), r(p.nz)]) }
    magnet.onSnap.append { say("snap", xyz($0)) }
    ejector.onSit.append { say("sit", xyz($0)) }
    ejector.onLaunch.append { say("launch", xyz($0)) }
    ejector.onPuff.append { say("puff", xyz($0)) }
    ejector.onLand.append { p, building in say("in", xyz(p) + [.b(building)]) }
    goose.onHonk.append { say("honk") }
    goose.onSquawk.append { say("squawk") }
    goose.onStun.append { c in say("stun", [c.map(who) ?? .null]) }

    oil.onFire.append { say("oil", []) }
    oil.onSpent.append { say("spent", []) }
    oil.onSpin.append { c, v in say("spin", [who(c), r(v)]) }
    oil.onStop.append { say("stop", [who($0)]) }
    oil.onHit.append { c, p, other in say("hit", [who(c), r(p.x), r(p.z), other.map(who) ?? .null]) }

    func poseTaxi(_ d: Int, _ gi: Int, _ gj: Int, _ back: Double) {
        placeCar(taxi, d, gi, gj, back)
        let e = entryPoint(d, gi, gj)
        taxi.x = e.x - (isXAxis(d) ? dirSign(d) * back : 0)
        taxi.z = e.z - (isXAxis(d) ? 0 : dirSign(d) * back)
        taxi.yaw = dirYaw(d)
    }
    var hopT = 0.0
    poseTaxi(0, 1, 1, 6)
    let frames = Int(jsRound(sc.seconds / DT))
    for n in 0..<frames {
        let t = Double(n) * DT
        taxi.crashed = sc.crash.map { t >= $0 && t < $0 + 3 } ?? false
        let phase = jsFmod(t, 6)
        taxi.slideCharging = sc.slide && phase < 4
        taxi.slideLevel = min(3, Int(phase.rounded(.down)))
        taxi.kickCharge = taxi.slideLevel
        if sc.slide && n % 360 == 240 { slide.fire(taxi) }
        if let at = sc.reset, n == Int(jsRound(at / DT)) {
            fares.reset(); glove.reset(); magnet.reset(); ejector.reset(); jet.reset(); goose.reset(); squawk.reset(); oil.reset(); disco.reset(); dog.reset(); slobber.reset(); mohawk.reset(); fez.reset(); bobbles.reset(); trail.reset()
            say("reset")
        }
        if n % 90 == 45 { oil.fire() }
        traffic.update(DT)
        let job = fares.carrying() ?? fares.directed() ?? fares.waitingAll().first
        if let job, !job.directed { _ = fares.markDirected(job, pop: false) }
        hopT += DT
        var d = taxi.d
        var on = (i: taxi.i, j: taxi.j)
        if hopT >= sc.hop {
            hopT -= sc.hop
            if let target = job?.target, let way = findRoute(planOrigin(taxi), (target.i, target.j)), !way.isEmpty,
               let next = nextIntersection(way[0], taxi.i, taxi.j) {
                d = way[0]
                on = next
            }
        }
        poseTaxi(d, on.i, on.j, max(1, 14 - 13 * (hopT / sc.hop)))
        taxi.v = 13 / sc.hop
        let hop = pow(max(0, sin(t * 1.3)), 12) * 0.8
        group.position = V3(taxi.x, hop + 0.03 * sin(t * 9), taxi.z)
        group.quaternion = quatEuler(0.05 * sin(t * 2.1), taxi.yaw + 0.1 * sin(t * 3.3), 0.04 * sin(t * 4.7), "YXZ")
        heli.x = taxi.x + 15 * cos(t * 0.4)
        heli.z = taxi.z + 15 * sin(t * 0.4)
        heli.left = max(0, heli.left - DT)

        _ = glove.update(DT)
        rig.gloveOut = glove.stretch
        rig.hang = glove.hang
        for e in fares.update(DT, taxi) { say("fare", [.s(e.type), i(e.fare?.slot.index)]) }
        magnet.update(DT)
        ejector.update(DT)
        goose.update(DT)
        if goose.loud {
            let bill = rig.gooseBill()
            squawk.update(DT, from: (bill.at, bill.way, V3(cos(taxi.yaw) * taxi.v, 0, -sin(taxi.yaw) * taxi.v)))
        } else { squawk.update(DT) }
        oil.update(DT)
        puddles.update(oil.slicks)
        disco.update(DT)
        if rig.has("dog") {
            let (v, drift) = (taxi.v, taxi.drift)
            taxi.v = 24 * max(0, sin(t * 0.7))
            taxi.drift = jsFmod(t, 7) > 5 ? Drift(phase: "", lane: "", v: 0) : nil
            dog.update(DT)
            slobber.update(DT, from: rig.drool(taxi, dog.push))
            taxi.v = v
            taxi.drift = drift
        }
        if rig.has("mohawk") || rig.has("fez") || rig.has("sombrero") {
            let v = taxi.v
            taxi.v = 24 * max(0, sin(t * 0.7))
            mohawk.update(DT)
            fez.update(DT)
            bobbles.update(DT)
            taxi.v = v
        }
        taxi.boost = rig.has("paint") && jsFmod(t, 8) < 4
        if rig.has("paint") { trail.update(DT, taxi, on: true, up: hop * 2, floor: 0.04, shift: Int((t / 45).rounded(.down)), held: jsFmod(t, 45) < 1) }
        slide.update(taxi, DT, true)
        jet.update(DT, phase > 2 && phase < 4.5)

        if n % 4 != 0 && !loud { continue }
        var row: [(String, J)] = [("name", .s(sc.name)), ("n", .i(n)), ("ev", .a(ev)), ("taxi", .a([r(taxi.x), r(taxi.z), r(taxi.yaw)]))]
        ev = []
        loud = false
        row.append(("cars", .a(traffic.cars.enumerated().filter { _, c in c !== taxi && (c.toss != nil || c.gloved || c.stun > 0 || c.knock != nil) }.map { k, c in
            .a([.i(k), r(c.x), r(c.z), r(c.yaw), r(c.v), r(c.stun), .b(c.gloved), r(c.joltRoll),
                c.toss.map { t in .a([r(t.x), r(t.y), r(t.z)] + (t.q.map { quat($0) } ?? [])) } ?? .null])
        })))
        let turned = group.quaternion
        if rig.has("glove") {
            let h = glove.hang
            let g = rig.placeGlove()
            row.append(("glove", .o([
                ("out", r(glove.stretch)), ("hang", .a([r(h.sway), r(h.nod), r(h.push), r(h.aim), r(h.cock)])),
                ("fist", .a(xyz(rig.toWorld(g.fist + V3(GLOVE.mountX, GLOVE.y, 0))) + quat(multiplyQuaternions(turned, g.turn)))),
                ("coil", points(coil.laid(g.coil, deep: g.deep))),
            ])))
        }
        if rig.has("magnet") {
            row.append(("magnet", .o([
                ("rock", .a(quat(rig.magnetTurn) + xyz(rig.magnetScale))),
                ("zap", magnet.zap.map { .a([.i($0.shape), r($0.scale.x)]) } ?? .null),
                ("beam", magnet.beam.map { .a([.i($0.shape)] + drawnAt($0.position, $0.quaternion, $0.scale)) } ?? .null),
            ])))
        }
        if rig.has("eject") {
            let seat = rig.placeSeat(), chair = rig.seatToWorld(V3(0, 0, 0))
            var air: [J] = []
            if let laid = ejector.stream {
                for k in stride(from: 3, to: laid.count / 3, by: 37) { for c in 0..<3 { air.append(r(Double(laid[k * 3 + c]))) } }
            }
            row.append(("eject", .o([
                ("seat", .a(xyz(chair.at) + quat(chair.turn))), ("coil", points(seatTube.laid(seat.coil, deep: seat.deep))),
                ("flame", ejector.flame?.scale.map { .a(xyz($0)) } ?? .null),
                ("blast", ejector.blast.wide > 0 ? .a([r(ejector.blast.wide), r(ejector.blast.tall), r(ejector.blast.wide)]) : .null),
                ("air", .a(air)),
            ])))
        }
        if rig.has("jet") {
            let at = rig.placeJet(), fire = rig.jet.flame
            row.append(("jet", .o([
                ("at", .a(xyz(rig.toWorld(at.position)) + quat(multiplyQuaternions(turned, at.turn)))), ("lit", .i(fire.n)),
                ("size", fire.n < 0 ? .null : .a([r(fire.long), r(fire.wide), r(fire.wide)])),
            ])))
        }
        if rig.has("goose") {
            let head = rig.gooseHead()
            let bird = quatEuler(0, rig.goose.yaw, 0)
            let at = applyQuaternion((head.position + V3(GOOSE.neckX, GOOSE.neckY, 0)) * GOOSE.size, bird) + rig.gooseRoot
            let bend = rig.gooseNeck()
            var out: [J] = []
            for (k, s) in (squawk.notes + squawk.rings).enumerated() where s.visible { out.append(.a([.i(k)] + drawnAt(s.p, s.quaternion, s.scale))) }
            row.append(("goose", .o([
                ("pose", posed.map { .a([r($0.yaw), r($0.pitch), r($0.neck), r($0.jaw), r($0.level), r($0.head)]) } ?? .null),
                ("head", .a(xyz(rig.toWorld(at)) + quat(multiplyQuaternions(multiplyQuaternions(turned, bird), quatEuler(0, 0, head.look))))),
                ("neck", points(neckTube.laid(bend.curve, wide: bend.wide))), ("loud", .a(out)),
            ])))
        }
        if rig.has("oil") {
            let at = rig.placeOil()
            var out: [J] = []
            if let g = puddles.geometries()[OilPuddles.name] {
                for k in stride(from: 5, to: g.alphas.count, by: 211) {
                    out += [r(Double(g.positions[k * 3])), r(Double(g.positions[k * 3 + 2]))]
                    for c in 0..<3 { out.append(r(Double(g.colors[k * 3 + c]))) }
                    out.append(r(Double(g.alphas[k])))
                }
            }
            row.append(("oil", .o([
                ("can", r(at.can)), ("stream", at.stream.map(v3) ?? .null), ("round", r(taxi.oilYaw)),
                ("slicks", .a(oil.slicks.map { s in .a([.i(s.points.count), r(s.length), r(s.age), r(s.seed), r(s.points[0].x), r(s.points[0].z)]) })),
                ("drawn", .a(out)),
            ])))
        }
        if rig.has("paint") {
            var inAir: [J] = []
            for k in 0..<trail.set.count {
                let m = trail.set.matrices[(k * 16)..<(k * 16 + 16)].map { Double($0) }
                let wide = (m[0] * m[0] + m[1] * m[1] + m[2] * m[2]).squareRoot()
                if wide > 1e-4 { inAir.append(.a([.i(k), r(m[12]), r(m[13]), r(m[14]), r(wide)])) }
            }
            let c = trail.color
            var paint: [(String, J)] = [("ink", .a(xyz(c))), ("air", .a(inAir))]
            if n % 60 == 0 {
                var sum = [0, 0]
                trail.data.withUnsafeBufferPointer { p in
                    for k in p.indices where p[k] != 0 {
                        let b = Int(p[k])
                        sum[0] += b
                        sum[1] = (sum[1] + b * ((k % 65521) + 1)) % 1000003
                    }
                }
                paint.append(("map", .a(sum.map { .i($0) })))
            }
            row.append(("paint", .o(paint)))
        }
        if rig.has("disco") {
            var list: [J] = []
            if disco.shown {
                for (k, s) in disco.stars.stars.enumerated() where s.scale > 1e-4 { list.append(.a([.i(k)] + xyz(s.position) + [r(s.scale)])) }
            }
            row.append(("disco", .o([("spin", r(rig.discoSpin)), ("stars", .a(list)),
                                     ("floor", .a([-12.0, 0, 12].map { .b(dancingAt(taxi.x + $0, taxi.z + $0)) }))])))
        }
        if rig.has("dog") {
            let laid = zip(earTubes, rig.dogEars()).map { points($0.laid($1)) }
            row.append(("dog", .a(laid + [rig.dogTongue().map { points(tongueTube.laid($0)) } ?? .null])))
            row.append(("slobber", .a(slobber.shown.map { .a(drawnAt($0.p, $0.q, $0.s) + [.n($0.a)]) })))
        }
        if rig.has("mohawk") { row.append(("mohawk", points(crestHair.bent(rig.crest, way: rig.crestWay)))) }
        if rig.has("sombrero") { row.append(("balls", .a(rig.bobbles.map(r)))) }
        if rig.has("fez") { row.append(("fez", points(tasselTube.laid(tasselCurve(rig.tassel, way: rig.crestWay))))) }
        if sc.slide { row.append(("slide", .a(slide.flares.map { $0.visible ? .a(xyz($0.scale)) : .null }))) }
        row.append(("figs", .a(fares.slots.filter { $0.passenger.groupVisible }.map { slot in
            let p = slot.passenger
            let st = p.standing!
            var out: [J] = [.i(slot.index)] + xyz(p.groupPosition) + xyz(st.position)
            out += quat(st.quaternion) + [r(st.scale), r(st.depth)]
            for limb in [st.chest, st.legL, st.legR, st.armL, st.armR, st.shinL, st.shinR, st.foreL, st.foreR] { out += xyz(limb) }
            return .a(out)
        })))
        emit(row)
    }
}
for sc in SCENARIOS where only == nil || only == sc.name { play(sc) }
FileHandle.standardOutput.write(buffer.data(using: .utf8)!)
