import Foundation

/// `-soundscript "gas:1-3.5,brake:4.5-5.7,horn:7,race,robber"`: a test aid with no web equivalent,
/// for comparing the app's `-soundlog` against the web's for the same beats (the web's side presses
/// the same keys through CDP). Times are seconds of game clock once the opening has handed over.
///   - `gas:a-b` / `brake:a-b`: the pedal held from a to b (`Game.setPedal`, as the buttons do);
///   - `horn:t`: a tap on the taxi at t;
///   - `race`: "Yep" to the street racer whenever it offers (`raceReply(0)`, twice: ask, then take it);
///   - `robber`: the robber's line tapped away as soon as it is up.
/// Stepped from `GameSound.display()`; it only does what a thumb could.
final class SoundScript {
    private enum Step { case hold(String, Double, Double), horn(Double) }
    private var steps: [Step] = []
    private var race = false
    private var robber = false
    private var start: Double?
    private var held: String?
    private var honked = Set<Int>()
    private var nextAsk = 0.0

    init?(_ spec: String?) {
        guard let spec, !spec.isEmpty else { return nil }
        for part in spec.split(separator: ",") {
            let kv = part.split(separator: ":")
            switch kv[0] {
            case "race": race = true
            case "robber": robber = true
            case "horn": if kv.count > 1, let t = Double(kv[1]) { steps.append(.horn(t)) }
            case "gas", "brake":
                let r = kv.count > 1 ? kv[1].split(separator: "-").compactMap { Double($0) } : []
                if r.count == 2 { steps.append(.hold(String(kv[0]), r[0], r[1])) }
            default: print("[soundscript] unknown step \(part)")
            }
        }
    }

    func step(_ game: Game) {
        guard let flow = game.flow, !flow.parked(), !game.openingBusy, !game.paused else { return }
        let now = game.timers.now / 1000
        if start == nil { start = now }
        let t = now - start!
        var want: String?
        for (k, s) in steps.enumerated() {
            switch s {
            case .hold(let p, let a, let b): if t >= a && t < b { want = p }
            case .horn(let at):
                if t >= at && !honked.contains(k) {
                    honked.insert(k)
                    let taxi = game.traffic.taxi
                    print("[soundscript] t=\(String(format: "%.2f", now)) horn")
                    _ = game.tap(game.camera.project(SIMD3(taxi.x, 0.9, taxi.z)))
                }
            }
        }
        // A thumb still down presses again if the game let go of the pedal under it (the race's
        // staging releases the controls; main.js `resumeAfterBump` re-presses the same way).
        if want == "gas" && held == "gas" && !game.boost.state.held { game.setPedal(nil); held = nil }
        if want != held {
            print("[soundscript] t=\(String(format: "%.2f", now)) \(want ?? "release")")
            held = want
            game.setPedal(want)
        }
        if let story = game.story {
            if robber && story.robberLineOpen {
                print("[soundscript] t=\(String(format: "%.2f", now)) robber line tapped")
                story.closeRobberLine()
            }
            if race, let r = story.race, r.offering(), now >= nextAsk {
                nextAsk = now + 0.25
                print("[soundscript] t=\(String(format: "%.2f", now)) race yep")
                story.raceReply(0)
            }
        }
    }
}
