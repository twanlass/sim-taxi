import Foundation

// game/shiftdone.js: the end of a timed shift. The game fades to black and stops, "Shift complete"
// comes in with the fares and the money counting up fast, and it fades back to the street; then a
// Shop button stands at the bottom centre for the rest of the break. The clock and the rules are
// here, the drawing is UI/ShiftDoneView.swift. By default the screen is the green strips instead
// (Game/ShiftStrips.swift); the button and the garage are the same.

/// The beats, in wall-clock ms: down to black, the title landing, the count, reading it, back up.
enum ShiftBeats {
    static let down = 350.0, title = 300.0, count = 650.0, read = 900.0, up = 450.0
    static let blackAt = down
    static let countAt = blackAt + title
    static let upAt = countAt + count + read
    static let total = upAt + up
}

private func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
/// The sim's time scale `ms` after the buzzer: 1, down to a stop by black, and up again after it.
func shiftDoneScale(_ ms: Double) -> Double {
    ms < ShiftBeats.upAt ? clamp01(1 - ms / ShiftBeats.down) : clamp01((ms - ShiftBeats.upAt) / ShiftBeats.up)
}
/// How much of the count is on screen: fast, then settling onto the number.
func shiftDoneCount(_ ms: Double) -> Double { 1 - pow(1 - clamp01((ms - ShiftBeats.countAt) / ShiftBeats.count), 3) }

final class ShiftDone {
    /// What the screen shows: the shift's drop-offs and its dollars, `ms` into the beats.
    struct Card: Equatable {
        var fares: Int
        var earned: Int
        var ms = 0.0
    }
    /// `-shiftdone classic` (`?shiftdone=classic`): the compact card and no Shop button.
    static let on = UserDefaults.standard.string(forKey: "shiftdone") != "classic"

    private(set) var card: Card?

    func show(fares: Int, earned: Int) { card = Card(fares: fares, earned: earned) }
    /// Wall time, handed over by the frame loop, so the beats hold under the pause.
    func step(_ ms: Double) {
        guard var c = card else { return }
        c.ms += ms
        card = c.ms >= ShiftBeats.total ? nil : c
    }
    /// The sim's time scale under it; 1 when it is not up.
    func scale() -> Double { card.map { shiftDoneScale($0.ms) } ?? 1 }
    func reset() { card = nil }
}

/// main.js `showShiftDone`, `shopOffered`, `updateShiftDone` and `jumpToShop`.
extension Game {
    /// A timed shift is made: to black, and what it came to.
    func showShiftDone() {
        guard ShiftDone.on, let fares else { return }
        // Spent at the garage was still earned (`invested`).
        let total = fares.state.money + fares.state.invested
        let earned = Int(max(0, total - shiftEarnedFrom)), shift = waves.state.wave - 1
        if ShiftStrips.on {
            shiftStrips.show(StripNews(kind: .done, shift: shift, need: waves.quotaOf(shift), got: waves.state.last, earned: earned))
        } else { shiftDone.show(fares: waves.state.last, earned: earned) }
        shiftEarnedFrom = total
    }

    /// May the Shop button be up: off duty, with the taxi the player's own and the garage free.
    func shopOffered() -> Bool {
        guard ShiftDone.on, let fares, let flow, let errands, errands.depotRun != nil,
              garageMenu != nil, shopStock != nil, garageRoom != nil else { return false }
        let taxi = traffic.taxi
        return opening?.phase() == "done" && flow.wavesOn() && waves.breakLeft(fares.state.elapsed) > 0
            && !waves.closing(fares.state.elapsed)
            && shopVisited != waves.state.wave && !fares.state.gameOver && !taxi.crashed && !taxi.staged
            && !(story?.getaway() ?? false) && !(story?.race?.busy() ?? false) && !(story?.raceAsking() ?? false)
            && !(offDuty?.active() ?? false)
    }

    /// The Shop button's press: `updateShop` takes it on the next step it is safe to.
    func pressShop() { shopDue = true }

    func resetShiftDone() {
        shiftDone.reset()
        shopUp = false
        shopDue = false
        shopVisited = 0
        shiftEarnedFrom = 0
    }

    /// Every live step: the Shop button up (once the street is back) or down, and the jump once it is
    /// pressed. In mid air it waits for the landing.
    func updateShop() {
        // `-shiftclear <s>`, a test aid: the first shift to start is `s` seconds long with its quota in, and
        // $400 in the till, so its end and the shop can be had without driving a shift.
        if !shiftCleared, waves.begun(), let fares, waves.state.shiftLeft! < shiftClockFor(waves.state.wave) - 1 {
            shiftCleared = true
            let s = UserDefaults.standard.double(forKey: "shiftclear")
            if s > 0 { waves.state.shiftLeft = s; waves.state.cleared = waves.quota(); fares.state.money += 400 }
        }
        let offered = shopOffered()
        shopUp = offered && shiftDone.card == nil && !shiftStrips.isUp(.done)
        guard shopDue else { return }
        if !offered { shopDue = false } else if traffic.taxi.hopFrom == nil { shopDue = false; jumpToShop() }
    }

    /// `-shopride classic` (`?shopride=classic`): the button goes through black into the room, without the drive in.
    private static let shopRide = UserDefaults.standard.string(forKey: "shopride") != "classic"

    /// Through black from wherever the taxi is to it driving in at the garage door (`Opening.ride`), through
    /// black again into the room, then out of its door as after any visit.
    private func jumpToShop() {
        // A press while something else is fading is swallowed: `cutToBlack` would run it at once, in sight.
        guard !wipeCovering() else { return }
        let go = { [weak self] in
            // The city ran on under the fade: a wreck in it, or the shift starting, is where the player is now.
            guard let self, self.shopOffered(), let run = self.errands?.depotRun else { return }
            // A trip there by tap is overtaken by this one.
            run.abandon()
            run.arm(true)
            run.arrive(0, "near")
            // The joystick's wider frame eases off (`updateCamera`); under a cut it is gone at once.
            self.quarterScale = 1
            let inside: () -> Void = { [weak self] in self?.opening?.goInside() }
            if !Game.shopRide { inside() } else {
                self.opening?.ride { [weak self] in
                    if let cutToBlack = self?.cutToBlack { cutToBlack(inside) } else { inside() }
                }
            }
        }
        if let cutToBlack { cutToBlack(go) } else { go() }
    }
}
