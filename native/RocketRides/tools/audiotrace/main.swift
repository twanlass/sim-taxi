import Foundation

// The Swift side of tools/audiotrace.mjs: the same scripted run through Audio/Sfx.swift on a bare
// clock (no AVFoundation in this tool at all), writing the same lines the web's stubbed Web Audio
// writes. And the governor's steps for scripted frame times and thermal states.
//   tools/audiotrace/build.sh
//   build/audio/audiotrace sfx script.json ../../assets/audio/mix.json > native.jsonl
//   build/audio/audiotrace governor governor.json > gnative.jsonl
// `node tools/audiotrace.mjs --all` (repo root) does the lot and diffs.

func json(_ v: Any?) -> String {
    switch v {
    case nil: return "null"
    case let b as Bool: return b ? "true" : "false"
    case let i as Int: return String(i)
    case let d as Double: return d.isFinite ? "\(d)" : "null"
    case let s as String: return "\"\(s)\""
    case let a as [Any?]: return "[" + a.map(json).joined(separator: ",") + "]"
    default: return "\"?\""
    }
}

final class Lines: SfxTracer {
    var out: [String] = []
    func line(_ time: Double, _ items: [Any?]) { out.append(json([time] + items)) }
}

func runSfx(_ scriptPath: String, _ mixPath: String) throws {
    let script = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: scriptPath))) as! [String: Any]
    let durations = script["durations"] as! [String: Double]
    let steps = script["steps"] as! [[String: Any]]
    let lines = Lines()
    let clock = SfxClock()
    var ctx: SfxContext!
    var sfx: Sfx!
    var voices: [String: SfxVoice?] = [:]
    // The web's `localStorage`, empty at the start as the stub's is.
    final class Memory: SfxStore {
        var items: [String: String] = [:]
        func getItem(_ key: String) -> String? { items[key] }
        func setItem(_ key: String, _ value: String) { items[key] = value }
    }
    let store = Memory()
    func num(_ v: Any?) -> Double? { (v as? NSNumber)?.doubleValue }
    func place(_ v: Any?) -> SfxPlace? {
        guard let d = v as? [String: Any] else { return nil }
        return SfxPlace(d: num(d["d"]), pan: num(d["pan"]), level: num(d["level"]))
    }
    func log(_ items: [Any?]) { lines.line(clock.currentTime, items) }

    for (n, step) in steps.enumerated() {
        let op = step["op"] as! String
        log(["op", n, op])
        switch op {
        case "create":
            ctx = SfxContext(backend: clock, tracer: lines)
            clock.ctx = ctx
            let rng = Rng(Int(num(step["seed"])!))
            sfx = Sfx(ctx: ctx, mix: SfxMix.load(try Data(contentsOf: URL(fileURLWithPath: mixPath))),
                      random: rng.next,
                      decode: { name in durations[name].map { SfxBuffer(name: name, duration: $0) } },
                      store: store,
                      menuMusic: step["menuMusic"] as! Bool, menuSongs: step["menuSongs"] as! Bool,
                      radioFade: step["radioFade"] as! Bool, radioSwell: step["radioSwell"] as! Bool)
            sfx.start()
        case "frame":
            let t = step["taxi"] as! [String: Any]
            let o = step["o"] as! [String: Any]
            let taxi = SfxTaxi(v: num(t["v"])!, crashed: t["crashed"] as! Bool, air: !(t["hopFrom"] is NSNull) && t["hopFrom"] != nil,
                               signalHand: t["signalHand"] as? String, boost: t["boost"] as! Bool)
            var f = SfxFrame()
            f.cruise = num(o["cruise"])!; f.top = num(o["top"])!
            f.holding = o["holding"] as! Bool; f.over = o["over"] as! Bool
            f.menu = o["menu"] as! Bool; f.city = o["city"] as! Bool
            f.siren = num(o["siren"])!; f.rotor = num(o["rotor"])!
            for (key, value) in o["ambient"] as! [String: Any] { f.ambient[key] = place(value) }
            sfx.update(num(step["dt"])!, taxi, f)
        case "advance": clock.advance(num(step["dt"])!)
        case "play":
            let o = step["opts"] as! [String: Any]
            let opts = SfxPlayOptions(gain: num(o["gain"]) ?? 1, rate: num(o["rate"]) ?? 1, delay: num(o["delay"]) ?? 0,
                                      at: place(o["at"]), steered: o["steered"] as? Bool ?? false)
            let voice = sfx.play(step["name"] as! String, opts)
            if let name = step["as"] as? String { voices[name] = voice }
            log(["ret", voice?.file])
        case "steer": sfx.steer(voices[step["voice"] as! String] ?? nil, step["name"] as! String, place(step["at"])!)
        case "release": sfx.release(voices[step["voice"] as! String] ?? nil, num(step["tau"])!)
        case "locoOn": sfx.locoOn()
        case "locoOff": sfx.locoOff()
        case "still": sfx.still()
        case "hold": sfx.hold(step["on"] as! Bool)
        case "setMuted": sfx.setMuted(step["on"] as! Bool)
        case "toggleMuted": log(["ret", sfx.toggleMuted()])
        case "setVolumes": sfx.setVolumes(effects: num(step["effects"]), music: num(step["music"]))
        case "duckMusic": sfx.duckMusic(step["on"] as! Bool)
        case "fadeOutMusic": if let s = num(step["seconds"]) { sfx.fadeOutMusic(s) } else { sfx.fadeOutMusic() }
        case "newRun": sfx.newRun(dash: step["dash"] as! Bool)
        case "offAir": sfx.offAir()
        case "goOnAir": sfx.goOnAir(dash: step["dash"] as! Bool)
        case "openDash": sfx.openDash()
        case "sample":
            let s = sfx.state
            log(["state", s.muted, s.effects, s.music, s.ducked, s.musicOut, s.dashRadio, s.dashSongAt, s.ready,
                 s.loaded, s.total, s.held, sfx.dashMusicSeconds(), s.radio.map { [$0.track, $0.at] as [Any?] } as [Any?]])
            let now = clock.currentTime
            for p in ctx.params where p.lively(now) { log(["val", p.pid, p.valueAt(now)]) }
        default: fatalError("unknown step: \(op)")
        }
    }
    FileHandle.standardOutput.write((lines.out.joined(separator: "\n") + "\n").data(using: .utf8)!)
}

func runGovernor(_ scriptPath: String) throws {
    let script = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: scriptPath))) as! [String: Any]
    var out: [String] = []
    for (n, c) in (script["cases"] as! [[String: Any]]).enumerated() {
        let dpr = (c["dpr"] as! NSNumber).doubleValue, cap = (c["cap"] as! NSNumber).doubleValue
        let target = (c["target"] as! NSNumber).doubleValue
        var ratio = min(dpr, cap)
        let gov = Governor(setPixelRatio: { r in ratio = r; out.append(json(["set", n, r])) },
                           getPixelRatio: { ratio }, devicePixelRatio: { dpr }, pixelRatioCap: { cap },
                           enabled: c["enabled"] as! Bool, lowCapSteps: c["lowCapSteps"] as! Bool,
                           thermal: c["thermal"] as! Bool, targetMs: { 1000 / target },
                           onChange: { why in out.append(json(["change", n, why])) })
        for (i, e) in (c["events"] as! [[String: Any]]).enumerated() {
            if let heat = e["heat"] as? String { gov.heat(heat) }
            else if e["reset"] != nil { gov.reset() }
            else { gov.frame((e["t"] as! NSNumber).doubleValue, e["active"] as! Bool) }
            if i % 50 == 0 { out.append(json(["ratio", n, i, gov.ratio()])) }
        }
        out.append(json(["end", n, gov.ratio()]))
    }
    FileHandle.standardOutput.write((out.joined(separator: "\n") + "\n").data(using: .utf8)!)
}

let args = CommandLine.arguments
if args.count >= 4, args[1] == "sfx" { try runSfx(args[2], args[3]) }
else if args.count >= 3, args[1] == "governor" { try runGovernor(args[2]) }
else if args.count >= 2, args[1] == "haptics" {
    // The event names, and what each is answered with, for checking against src/util/haptics.js.
    for name in HAPTIC_EVENTS.sorted() {
        if let p = COMBO_HAPTICS[name] {
            print(json([name, "pattern", p.ticks.count, p.hums.count, p.curves.count,
                        (p.ticks.map { $0.at } + p.hums.map { $0.at + $0.duration }).max() ?? 0]))
        } else {
            print(json([name, "knock", "\(HAPTIC_KNOCKS[name]!)"]))
        }
    }
}
else { print("usage: audiotrace sfx <script.json> <mix.json> | audiotrace governor <governor.json> | audiotrace haptics") }
