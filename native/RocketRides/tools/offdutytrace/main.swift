import Foundation
import simd

// The Swift side of tools/offdutytrace.mjs: the same seeds, the same straight-line pilot, through
// Game/BreakEvents.swift, LunchRush.swift, SantaRun.swift, LetterHunt.swift and Weather.swift's `snowIn`, written in
// the same shape. See that file's header for the run and the commands.

indirect enum J {
    case n(Double), i(Int), s(String), b(Bool), null, a([J]), o([(String, J)])
    func write(_ out: inout String) {
        switch self {
        case .n(let v): out += v.isFinite ? "\(v)" : (v > 0 ? "1e308" : "-1e308")
        case .i(let v): out += String(v)
        case .s(let v): out += "\"\(v)\""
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
var buffer = ""
var f = 0
func emit(_ row: [(String, J)]) {
    J.o([("f", .i(f))] + row).write(&buffer)
    buffer += "\n"
}
func v(_ p: SIMD3<Double>) -> J { .a([.n(p.x), .n(p.y), .n(p.z)]) }
func xz(_ p: XZ?) -> J { p.map { .a([.n($0.x), .n($0.z)]) } ?? .null }
func spotJ(_ s: Spot?) -> J { s.map { .a([.i($0.i), .i($0.j)]) } ?? .null }
func str(_ s: String?) -> J { s.map { .s($0) } ?? .null }

let args = CommandLine.arguments
cityNet = try RoadNet.load(URL(fileURLWithPath: args[1]))
try FareCity.load(URL(fileURLWithPath: args[2]))

let CITY_SEED = 296
let pickup = try OpeningData.load(URL(fileURLWithPath: args[3])).foodPickups["food"]!
let dt = 1.0 / 60
let EVERY = 6
let PILOT_SPEED = 13.0

// --- Which event ------------------------------------------------------------------------------------
for seed in [1, 296, 7401, 90210] {
    for names in [["race", "bank", "lunch", "santa", "letters"], ["race", "bank"], ["bank"]] {
        var shift = 1
        var on = false
        let be = BreakEvents(rng: Rng(seed), names: names, shift: { shift }, onBreak: { on })
        var out: [String] = []
        for _ in 0..<3 {
            for s in 1...7 {
                shift = s
                on = shift > 1
                let now = be.current()
                let open = now.map { be.open($0) } ?? false
                if shift % 2 == 0 { be.take() }
                out.append("\(now ?? "-")/\(open)/\(now.map { be.open($0) } ?? false)")
                on = false
                out.append(be.current() ?? "null")
            }
            be.reset()
        }
        emit([("seed", .i(seed)), ("names", .i(names.count)), ("out", .s(out.joined(separator: " ")))])
    }
}

// --- One event's run -----------------------------------------------------------------------------------
struct Plan { var frames: Int, once = 0, take = true, idle = false, over = -1 }
let PLANS = [Plan(frames: 5400, once: 2400), Plan(frames: 4200, once: 1500, idle: true),
             Plan(frames: 300, once: 200, take: false), Plan(frames: 1500, once: 1400, idle: true, over: 1450)]
let TAKEN = [Spot(i: 1, j: 1), Spot(i: 4, j: 3)]

func drive(_ plan: Plan, _ taxi: inout XZ, active: () -> Bool, offer: () -> XZ?, aim: (XZ) -> XZ?, step: (XZ, Bool, Bool) -> Bool, shot: (XZ) -> Void) {
    for k in 0..<plan.frames {
        if let to = active() ? (plan.idle ? nil : aim(taxi)) : plan.take ? offer() : nil {
            let dx = to.x - taxi.x, dz = to.z - taxi.z
            let d = jsHypot(dx, dz)
            let go = min(d, PILOT_SPEED * dt)
            if d > 1e-6 { taxi.x += (dx / d) * go; taxi.z += (dz / d) * go }
        }
        let any = step(taxi, k < plan.frames - 200 && k < plan.once, plan.over == k)
        if any || k % EVERY == 0 { shot(taxi) }
        f += 1
    }
}
func pinJ(_ p: ParcelPin) -> J {
    .o([("up", .b(p.visible)), ("at", v(p.position)), ("post", v(p.postPosition)), ("scale", .n(p.ring.scale))])
}
func evJ(_ t: String, _ a: Double = 0, _ b: Int = 0) -> J { .a([.s(t), .n(a), .i(b)]) }

for seed in [CITY_SEED, 11, 4242] {
    let lunch = LunchRush(rng: Rng(seed + 7411), pickup: pickup)
    var taxi = XZ(x: 3, z: -9)
    var log: [J] = []
    // The drive-through, as far as the event sees it: four seconds in the lot, at the window from the second one on.
    var visit: Double? = nil
    for plan in PLANS {
        drive(plan, &taxi, active: { lunch.active() }, offer: { lunch.offering() ? lunch.offerAt() : nil },
              aim: { lunch.nearestDrop($0).map { cornerFor($0.i, $0.j) } },
              step: { at, open, over in
                  if visit != nil { visit! += dt }
                  if !lunch.ordering() { visit = nil }
                  let lot = (holds: visit.map { $0 < 4 } ?? false, window: visit.map { $0 > 1 } ?? false)
                  var reached = false
                  log = lunch.update(dt, at, open: open, taken: TAKEN, over: over, lot: lot).map { e in
                      switch e {
                      case .reached: reached = true; return evJ("reached")
                      case .loaded(let count): return evJ("loaded", Double(count))
                      case .offered: return evJ("offered")
                      case .withdrawn: return evJ("withdrawn")
                      case .started(let bags): return evJ("started", Double(bags))
                      case .delivered(let value, let left): return evJ("delivered", value, left)
                      case .finished(_, let bonus, _, let cold): return evJ("finished", bonus, cold)
                      }
                  }
                  if reached && lunch.order() { visit = 0 }
                  return !log.isEmpty
              },
              shot: { at in
                  let s = lunch.state
                  emit([("lunch", .s(s.phase)), ("clock", .n(s.clock)), ("done", .i(s.delivered)), ("drops", .a(s.drops.map { spotJ($0.spot) })),
                        ("label", str(lunch.label())), ("taxi", xz(at)), ("pins", .a(([lunch.offer] + lunch.pads.map(\.pin)).map(pinJ))),
                        ("bags", .a(lunch.pads.map { p in p.bag.visible ? .a([.n(p.bag.at.x), .n(p.bag.at.y), .n(p.bag.at.z), .n(p.bag.turn), .n(p.bag.scale)]) : J.null })),
                        ("leaving", .i(s.leaving.count)), ("events", .a(log))])
              })
        if plan.over >= 0 { lunch.reset() }
    }

    let santa = SantaRun(rng: Rng(seed + 7421))
    var taxi2 = XZ(x: 3, z: -9)
    for plan in PLANS {
        drive(plan, &taxi2, active: { santa.active() }, offer: { santa.offerAt() }, aim: { santa.nextMark($0) },
              step: { at, open, over in
                  log = santa.update(dt, at, open: open, taken: TAKEN, over: over).map { e in
                      switch e {
                      case .offered: return evJ("offered")
                      case .withdrawn: return evJ("withdrawn")
                      case .started(let n): return evJ("started", Double(n))
                      case .thrown(let left): return evJ("thrown", Double(left))
                      case .collected(let held, _, _): return evJ("collected", Double(held))
                      case .returned(let count, let value): return evJ("returned", value, count)
                      case .finished(let returned, let lost, _): return evJ("finished", Double(returned), lost)
                      }
                  }
                  return !log.isEmpty
              },
              shot: { at in
                  let s = santa.state
                  emit([("santa", .s(s.phase)), ("clock", .n(s.clock)), ("held", .i(s.held)), ("got", .i(s.collected)), ("back", .i(s.returned)),
                        ("thrown", .i(s.thrown)), ("label", str(santa.label())), ("spot", spotJ(s.spot)), ("home", spotJ(s.home)),
                        ("mark", xz(santa.nextMark(at))), ("taxi", xz(at)),
                        ("sleigh", santa.sleighUp ? .a([.n(santa.sleigh.x), .n(santa.sleigh.y), .n(santa.sleigh.z), .n(s.yaw)]) : .null),
                        ("pins", .a([pinJ(santa.offer), pinJ(santa.home)])),
                        ("paper", .a(santa.paper.matrices.map { .n((Double($0) * 1e4 + 0.5).rounded(.down)) })), ("events", .a(log))])
              })
        if plan.over >= 0 { santa.reset() }
    }

    let hunt = LetterHunt(rng: Rng(seed + 7431), streets: OpeningData.shared.letterStreets, bridges: OpeningData.shared.letterBridges)
    var taxi3 = XZ(x: 3, z: -9)
    let marks = TAKEN.map { intersectionCentre($0.i, $0.j) }
    for plan in PLANS {
        drive(plan, &taxi3, active: { hunt.active() }, offer: { hunt.offerAt() }, aim: { hunt.nextMark($0) },
              step: { at, open, over in
                  log = hunt.update(dt, at, air: f % 240 < 120 ? 2 : 0, open: open, taken: marks, over: over).map { e in
                      switch e {
                      case .offered: return evJ("offered")
                      case .withdrawn(let got): return evJ("withdrawn", 0, got)
                      case .started(let secs): return evJ("started", secs)
                      case .letter(_, let value, let left, _): return evJ("letter", value, left)
                      case .finished(let got, _, _, let bonus): return evJ("finished", bonus, got)
                      }
                  }
                  return !log.isEmpty
              },
              shot: { at in
                  let s = hunt.state
                  emit([("hunt", .s(s.phase)), ("clock", .n(s.clock)), ("got", .a(s.got.map { .i($0 ? 1 : 0) })), ("label", str(hunt.label())), ("taxi", xz(at)),
                        ("letters", .a(hunt.letters.map { l in l.shown ? .a([.n(l.at.x), .n(l.at.y), .n(l.at.z), .n(l.yaw), .n(l.scale)]) : J.null })),
                        ("events", .a(log))])
              })
        if plan.over >= 0 { hunt.reset() }
    }

    for kind in ["sun", "squall", "snow"] {
        let rng = Rng(seed + 5)
        let turn = WeatherTurn(pick: { rng.next() }, kind: kind)
        turn.begin()
        for k in 0..<9000 {
            if k == 900 { turn.snowIn(90) }
            if k == 4000 { turn.snowIn() }
            if k == 8000 { turn.reset() }
            turn.update(dt)
            let s = turn.state
            if k % 60 == 0 {
                emit([("weather", .s(s.kind)), ("until", .n(s.until)), ("snow", .n(s.snow)), ("depth", .n(s.depth)), ("rush", .b(s.rush)),
                      ("closed", .b(s.closed)), ("front", .a([.n(s.front.x), .n(s.front.z)]))])
            }
            f += 1
        }
    }
}
print(buffer, terminator: "")
