import Foundation

// The Swift side of tools/ambienttrace.mjs: each ported effect run through the same scripted
// scenario as the web module, written in the same shape (docs/native.md, the ambient slice).
//   tools/ambienttrace/build.sh [Module ...] && build/ambient/ambienttrace <dir> [module ...]
// <dir> holds the web's `<module>.web.jsonl` (and `<module>.in.json` when the scenario hands the
// Swift side its inputs); this writes `<module>.native.jsonl` beside them. Scenarios are the
// `trace<Module>` functions in the `<Module>Trace.swift` files here; build.sh writes the registry.

let traceArgs = CommandLine.arguments
let traceDir = traceArgs.count > 1 ? traceArgs[1] : "build/ambient"
let wanted = Set(traceArgs.dropFirst(2))
for (name, run) in traceScenarios where wanted.isEmpty || wanted.contains(name) {
    let out = TraceOut(module: name, dir: traceDir)
    run(out)
    out.close()
    FileHandle.standardError.write("\(name): \(out.samples) samples\n".data(using: .utf8)!)
}
