import Foundation

// storytrace <scenario> <out.jsonl> [seed] [run] [every] [k=v ...]
// Scenario tables: one per trace file (CoreTrace, EffectsTrace, SceneTrace, RaceTrace), listed by
// `allScenarioTables()`, which build.sh writes for the set it is building. A scenario added to
// tools/storytrace/*.mjs needs its twin in one of them.
let SCENARIOS: [String: Scenario] = allScenarioTables()
    .reduce(into: [:]) { all, table in all.merge(table) { a, _ in a } }

let argv = CommandLine.arguments
if argv.count < 3 {
    print(SCENARIOS.keys.sorted().joined(separator: "\n"))
    exit(argv.count == 1 ? 0 : 2)
}
guard let scenario = SCENARIOS[argv[1]] else { FileHandle.standardError.write("no scenario \(argv[1])\n".data(using: .utf8)!); exit(2) }
var extra: [String: String] = [:]
for a in argv.dropFirst(6) { let kv = a.split(separator: "=", maxSplits: 1).map(String.init); if kv.count == 2 { extra[kv[0]] = kv[1] } }
let dataDir = URL(fileURLWithPath: ProcessInfo.processInfo.environment["RR_DATA"]
    ?? URL(fileURLWithPath: argv[0]).deletingLastPathComponent().appendingPathComponent("../../Data").standardized.path)
let ctx = TraceCtx(seed: argv.count > 3 ? Double(argv[3])! : 71624, run: argv.count > 4 ? Double(argv[4])! : 7,
                   every: argv.count > 5 ? Int(argv[5])! : 10, args: extra, data: dataDir)
scenario(ctx)
ctx.flush(argv[2])
