import Foundation

// native/RocketRides/tools/streettrace: one module of the street's life run through the scenario
// the web side wrote, printing the same lines (tools/streettrace.mjs).
//   tools/streettrace/build.sh <module>
//   build/street/<module>/trace build/street/<module>/scenario.json Data/sim.json Data/street.json build/street/<module>/native.txt

let args = CommandLine.arguments
guard args.count >= 5 else {
    FileHandle.standardError.write("usage: trace scenario.json sim.json street.json out.txt\n".data(using: .utf8)!)
    exit(2)
}
let scenarioData = try Data(contentsOf: URL(fileURLWithPath: args[1]))
let scenario = (try JSONSerialization.jsonObject(with: scenarioData)) as! [String: Any]
struct ScenarioNodes: Decodable { let nodes: [KitNodeData]? }
let net = try RoadNet.load(URL(fileURLWithPath: args[2]))
cityNet = net
let ctx = TraceContext(scenario: scenario, street: try StreetJSON.load(URL(fileURLWithPath: args[3])), net: net,
                       kit: Kit(try JSONDecoder().decode(ScenarioNodes.self, from: scenarioData).nodes ?? []),
                       trace: TraceOut(), simPath: args[2])
traceMain(ctx)
try ctx.trace.write(args[4])
