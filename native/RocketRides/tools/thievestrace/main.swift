import Foundation

// Fare Thieves (Game/ThievesMatch.swift) played headless: robots in every seat, whole rounds, two to four
// cabs, on the app's own baked city. The checks of the web's tools/thieves.mjs, line for line.
//
//   tools/thievestrace/build.sh && build/thieves/thievestrace [--rounds 6]

let args = CommandLine.arguments
let ROUNDS = args.firstIndex(of: "--rounds").map { Int(args[$0 + 1])! } ?? 1
let DT = 1.0 / 60
let ASPECT = 16.0 / 9
let net = try RoadNet.load(URL(fileURLWithPath: "Data/sim.json"))
cityNet = net
try FareCity.load(URL(fileURLWithPath: "Data/fares.json"))
let city = ThievesCity(try GameData.load(URL(fileURLWithPath: "Data/game.json")))
let ways = ThievesWays(net)
let spots = thievesSpots(net)

var results: [Bool] = []
func check(_ name: String, _ pass: Bool, _ detail: String = "") {
    results.append(pass)
    print("\(pass ? "ok  " : "FAIL")  \(name)\(detail.isEmpty ? "" : " — \(detail)")")
}
func f1(_ v: Double) -> String { String(format: "%.1f", v) }

func build(_ seed: Int, _ count: Int, _ seats: [(ThievesCab, Double) -> ThievesInput]? = nil) -> (ThievesMatch, Traffic) {
    let traffic = Traffic(net: net, rng: Rng(seed + 44), count: 10, maxCars: 10, truckChance: 0.1, minTrucks: 0, classicChance: 0)
    final class Box { weak var match: ThievesMatch? }
    let box = Box()
    let bots = (0..<count).map { k -> (ThievesCab, Double) -> ThievesInput in
        let bot = ThievesBot(match: { box.match }, ways: ways, rng: Rng(seed + 700 + k))
        return { bot.drive($0, $1) }
    }
    let match = ThievesMatch(traffic: traffic, net: net, rng: Rng(seed + 90), seats: seats ?? bots, spots: spots, city: city)!
    box.match = match
    match.reset()
    return (match, traffic)
}

check("there are places for riders to stand", spots.count >= 12, "\(spots.count)")

// `--solo <keen,keen,...> [--late <s>]`: how a phone's player fares against that many robots, by the cash. The stand-in for
// a thumb is a robot that never lets off the gas and whose hands are a quarter of a second behind its eyes.
if let i = args.firstIndex(of: "--solo") {
    let late = args.firstIndex(of: "--late").map { Double(args[$0 + 1])! } ?? 0
    let keens = args[i + 1].split(separator: ",").map { Double($0)! }
    var (wins, robbed, mine, best, lead) = (0, 0, 0, 0, 0)
    for n in 0..<ROUNDS {
        final class Box { weak var match: ThievesMatch? }
        let box = Box(), seed = n * 13 + 5
        var seats: [(ThievesCab, Double) -> ThievesInput] = []
        let me = ThievesBot(match: { box.match }, ways: ways, rng: Rng(seed + 1), keen: 1)
        var hands: [ThievesInput] = []
        seats.append { cab, dt in
            var now = me.drive(cab, dt)
            now.loco = now.gas || now.loco
            hands.append(now)
            return hands.count > 15 ? hands.removeFirst() : ThievesInput()
        }
        for (k, keen) in keens.enumerated() {
            let bot = ThievesBot(match: { box.match }, ways: ways, rng: Rng(seed + 700 + k), keen: keen, late: late)
            seats.append { bot.drive($0, $1) }
        }
        let (match, _) = build(seed, keens.count + 1, seats)
        box.match = match
        while match.phase != .over {
            match.update(DT)
            for e in match.drain() { if case let .steal(_, v, _, _, _, _) = e, v.index == 0 { robbed += 1 } }
        }
        if match.standing()[0].index == 0 { wins += 1 }
        mine += match.cabs[0].cash
        best += match.cabs.dropFirst().map(\.cash).max()!
        lead += match.cabs[0].steals
    }
    let r = Double(ROUNDS)
    print("solo against \(keens), \(late) s late: won \(wins) of \(ROUNDS); $\(f1(Double(mine) / r)) against the best robot's $\(f1(Double(best) / r)); a round: robbed \(f1(Double(robbed) / r)), stole \(f1(Double(lead) / r))")
    exit(0)
}

for count in [2, 3, 4] {
    var (allThief, allVictim, allOther) = (0, 0, 0)
    for n in 0..<ROUNDS {
        let (match, traffic) = build([11, 23, 7, 29, 1, 16][n % 6], count)
        var framing = ThievesFraming()
        var (thief, victim, other) = (0, 0, 0)
        var (pickup, steal, deliver, ram, bump) = (0, 0, 0, 0, 0)
        var (lost, inWall, bad, paid) = (0, 0, 0, 0)
        var (widest, tightest) = (0.0, Double.infinity)
        var by: [Int: ThievesCab] = [:]
        framing.snap(ThievesFraming.points(match.cabs, match.goals()), ASPECT)
        var k = 0.0
        while k < (ThievesK.ROUND_SECONDS + 4) / DT && match.phase != .over {
            k += 1
            match.update(DT)
            for e in match.drain() {
                switch e {
                case .ram: ram += 1
                case .bump: bump += 1
                case let .steal(t, _, r, _, _, _): steal += 1; by[r.id] = t
                case let .pickup(cab, r, back):
                    pickup += 1
                    if let t = by.removeValue(forKey: r.id) { if back { victim += 1 } else if cab === t { thief += 1 } else { other += 1 } }
                case let .deliver(_, _, fare, _, _): deliver += 1; paid += fare
                default: break
                }
            }
            framing.update(DT, ThievesFraming.points(match.cabs, match.goals()), ASPECT)
            widest = max(widest, framing.view.zoom); tightest = min(tightest, framing.view.zoom)
            for cab in match.cabs {
                if !(cab.car.x + cab.car.z + cab.car.v).isFinite { bad += 1 }
                if !ThievesFraming.holds(framing.view, cab.car.x, cab.car.z, ASPECT) { lost += 1 }
                if cab.drive.collider.distance(cab.car.x, cab.car.z) < 0 { inWall += 1 }
                if let r = cab.rider, r.holder !== cab { bad += 1 }
            }
        }
        allThief += thief; allVictim += victim; allOther += other
        let cash = match.cabs.map { "$\($0.cash)" }.joined(separator: " ")
        check("\(count) cabs play a whole round", match.phase == .over && bad == 0 && deliver >= 3 && pickup >= deliver,
              "\(deliver) delivered, \(steal) stolen, \(ram) rams, \(bump) bumps; \(cash)")
        check("\(count) cabs: every fare paid is on somebody's card", paid == match.cabs.reduce(0) { $0 + $1.cash })
        check("\(count) cabs: no cab ever leaves the frame or goes under the cards", lost == 0, "\(lost) frames, zoom \(f1(tightest)) to \(f1(widest))")
        check("\(count) cabs: no cab ends up inside a wall", inWall == 0, "\(inWall) frames")
        let before = traffic.cars.count
        match.leave()
        check("\(count) cabs: the guests leave the road afterwards", traffic.cars.count == before - (count - 1), "\(before) to \(traffic.cars.count)")
    }
    print("      loose riders went to the thief \(allThief), the fumbler \(allVictim), a third \(allOther)")
}

// The steal's own rule, staged: a cab driven into a carrier's side.
do {
    struct Hit { var stolen = false, early = false, reachable = false; var fare = 0; var flew: Double? }
    func hit(_ vThief: Double, _ vOwn: Double, _ seed: Int = 11, held: Double = 9) -> Hit {
        let still: (ThievesCab, Double) -> ThievesInput = { _, _ in ThievesInput() }
        let (match, _) = build(seed, 2, [still, still])
        while match.phase != .play { match.update(DT) }
        let victim = match.cabs[0], thief = match.cabs[1], rider = match.riders[0]
        rider.state = .ride; rider.t = held; rider.holder = victim; victim.rider = rider
        let yaw = victim.car.yaw
        // Nose to tail in the carrier's own lane, the thief behind.
        thief.drive.place(x: victim.car.x - cos(yaw) * 4.2, z: victim.car.z + sin(yaw) * 4.2, yaw: yaw, v: vThief)
        victim.car.v = vOwn
        _ = match.drain()
        var out = Hit()
        var from = XZ(x: 0, z: 0)
        for _ in 0..<240 where out.flew == nil {
            match.update(DT)
            for e in match.drain() {
                if case .steal = e { out.stolen = true; from = XZ(x: rider.x, z: rider.z) }
                if case .pickup = e, rider.bounces == 0 { out.early = true }
            }
            if out.stolen && rider.state != .air { out.flew = hypot(rider.x - from.x, rider.z - from.z) }
        }
        out.reachable = victim.drive.collider.distance(rider.x, rider.z) > 1
        out.fare = rider.fare
        return out
    }
    let hard = hit(16, 0)
    check("a ram pops the rider out, worth more", hard.stolen && hard.fare == 30, "$\(hard.fare)")
    let soft = [1, 7, 11, 23].map { hit(4, 0, $0) }
    let loco = [1, 7, 11, 23].map { hit(24, -8, $0) }
    let mean = { (runs: [Hit]) in runs.reduce(0) { $0 + ($1.flew ?? 0) } / Double(runs.count) }
    check("the harder the hit, the farther the fumble", mean(loco) > mean(soft) + 3,
          "\(f1(mean(soft))) units off a tap, \(f1(mean(loco))) head on at Loco")
    check("nobody has them before the first bounce, and they come down where a cab can go",
          (soft + loco).allSatisfy { $0.stolen && !$0.early && $0.reachable && $0.flew != nil })
    check("a carrier who does the hitting loses them too", hit(0, -18).stolen)
    check("not in the moment after they got in", !hit(16, 0, 11, held: 0).stolen)
    // The solo game's gas: flames and the whole of its top speed, for as long as it is held.
    let (match, _) = build(11, 2, [{ _, _ in ThievesInput(loco: true) }, { _, _ in ThievesInput() }])
    while match.phase != .play { match.update(DT) }
    var lit = 0, top = 0.0
    for _ in 0..<300 { match.update(DT); lit += match.cabs[0].burning ? 1 : 0; top = max(top, match.cabs[0].car.v) }
    check("the gas burns for as long as it is held", lit == 300 && top > 20, "\(lit) of 300 frames, \(f1(top)) u/s")
}

// The camera: tight when they are together, wide when they are not.
do {
    let near = ThievesFraming.frame([XZ(x: 0, z: 0), XZ(x: 8, z: 0)], ASPECT)
    let far = ThievesFraming.frame([XZ(x: -56, z: 60), XZ(x: 56, z: -60)], ASPECT)
    check("two cabs side by side get the closest view", near.zoom == ThievesFraming.ZOOM_NEAR, f1(near.zoom))
    check("opposite corners of the island fit on one screen", far.zoom < ThievesFraming.ZOOM_FAR
        && ThievesFraming.holds(far, -56, 60, ASPECT) && ThievesFraming.holds(far, 56, -60, ASPECT), f1(far.zoom))
}

let failed = results.filter { !$0 }.count
print("\n\(results.count - failed)/\(results.count) checks passed")
exit(failed == 0 ? 0 : 1)
