import Foundation

// The Swift side of tools/trace.mjs: the same seeded run through Sim/, written in the same shape.
//   tools/simtrace/build.sh && build/simtrace Data/sim.json [seconds] [every] > trace-native.jsonl

let args = CommandLine.arguments
let net = try RoadNet.load(URL(fileURLWithPath: args.count > 1 ? args[1] : "Data/sim.json"))
cityNet = net
let seconds = args.count > 2 ? Double(args[2])! : 120
let every = args.count > 3 ? Int(args[3])! : 30
let seed = 71624
let traffic = Traffic(net: net, rng: Rng(seed + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
func r(_ x: Double) -> String {
    let v = jsRound(x * 1e9) / 1e9
    if v == 0 { return "0" }
    if v == v.rounded() && abs(v) < 1e15 { return String(Int(v)) }
    return "\(v)"
}
let frames = Int(jsRound(seconds * 60))
var out = ""
for frame in 0...frames {
    if frame % every == 0 {
        let cars = traffic.cars.map { c in
            "{\"at\":\"\(c.state == "turn" ? c.turn!.id : c.lane.id)\",\"truck\":\(c.isTruck),\"s\":\(r(c.s)),\"u\":\(r(c.turnT)),\"v\":\(r(c.v)),\"x\":\(r(c.x)),\"z\":\(r(c.z)),\"yaw\":\(r(c.yaw))}"
        }
        out += "{\"frame\":\(frame),\"cars\":[\(cars.joined(separator: ","))]}\n"
    }
    traffic.update(1.0 / 60)
}
FileHandle.standardOutput.write(out.data(using: .utf8)!)
// A fourth argument: where to write every vehicle mesh's instances at the last frame.
if args.count > 4 {
    let rig = try Rig.load(URL(fileURLWithPath: args[1]))
    var json: [String: Any] = [:]
    for (name, set) in traffic.vehicleInstances(rig: rig) {
        json[name] = ["count": set.count, "matrices": set.matrices.prefix(set.count * 16).map { Double($0) },
                      "colors": set.colors.prefix(set.count * 3).map { Double($0) }]
    }
    try JSONSerialization.data(withJSONObject: json).write(to: URL(fileURLWithPath: args[4]))
}
