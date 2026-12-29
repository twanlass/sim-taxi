import Foundation
import simd

// main.js's wiring of the off-duty events (docs/native.md, "The off-duty events"): which one this
// break offers (BreakEvents.swift), and the lunch rush's and Santa's frames, their cash, cards and
// marks. The other two events are the story's own bank rider and racer (GameStory.swift), let through
// in a break by `shut`.

final class OffDuty {
    private unowned let game: Game
    let events: BreakEvents
    let lunch: LunchRush?
    let santa: SantaRun?
    /// How long the snow called in for Santa lasts at least, in seconds: the event and a shift after.
    private static let SNOW_HOLD = 90.0
    /// How long an event's result gets before the shift's screen takes over: its card and its money.
    static let EVENT_BEAT = 2.5
    /// ...and a delivered robber's starts once they are in a police car, if the player stays to watch; driving off
    /// out of sight starts it there and then. The most it waits, and the most with no car at the corner yet.
    private static let ARREST_WATCH = 14.0, ARREST_START = 8.0
    /// Seconds left of ARREST_WATCH. The break's countdown stands still for them (`errand` in Game.swift).
    private(set) var arrestWatch = 0.0
    /// `-breakend classic` (`?breakend=classic`): what is left of the 20 s runs after an event or a purchase.
    private static let breakEndClassic = UserDefaults.standard.string(forKey: "breakend") == "classic"
    private var eventWasOn = false
    /// palette.js `presentWraps[0]`: the edge arrow's colour while it points at a present.
    private static let PRESENT_COLOR = UInt32(PRESENT_WRAPS[0])

    /// Launch arguments, as the web's `?` toggles: `-breakevents classic` (breaks with the garage and
    /// nothing else), `-lunchrush classic`, `-santaevent classic`. `-breakevent race|bank|lunch|santa`
    /// makes every break offer that one, for testing (no web equivalent).
    init(game: Game, lunchPickup: Spot?) {
        self.game = game
        let args = UserDefaults.standard
        func classic(_ name: String) -> Bool { args.string(forKey: name) == "classic" }
        let run = Int(game.runSeed)
        lunch = classic("lunchrush") ? nil : lunchPickup.map { LunchRush(rng: Rng(run + 7411), pickup: $0) }
        santa = classic("santaevent") || !(game.weather?.holiday ?? false) ? nil : SantaRun(rng: Rng(run + 7421))
        let hasLunch = lunch != nil, hasSanta = santa != nil, off = classic("breakevents")
        var names = BreakEvents.EVENTS.filter { ($0 != "lunch" || hasLunch) && ($0 != "santa" || hasSanta) }
        if let only = args.string(forKey: "breakevent"), names.contains(only) { names = [only] }
        events = BreakEvents(rng: Rng(run + 7401), names: names,
                             shift: { [unowned game] in game.flow?.waves.state.wave ?? 1 },
                             onBreak: { [unowned game] in
            guard !off, let flow = game.flow, let fares = game.fares, flow.storyOnlyEvents(), flow.wavesOn(), flow.waves.timed else { return false }
            return flow.waves.breakLeft(fares.state.elapsed) > 0
        })
    }

    /// main.js `eventShut(name)`: Arcade has no bank rider and no racer, except in the break that offers them.
    func shut(_ name: String) -> Bool { (game.flow?.storyOnlyEvents() ?? false) && !events.open(name) }
    /// One of the two on a clock has the taxi: the break's countdown holds, and the Shop button stays away.
    func active() -> Bool { (lunch?.active() ?? false) || (santa?.active() ?? false) }
    /// main.js `offDutyEventOn`: any of the four has the taxi.
    func eventOn() -> Bool { (game.story?.getaway() ?? false) || (game.story?.race?.active() ?? false) || active() }
    /// main.js `callBreak`: the break has been used, by an event that is over (won or lost) or by something
    /// bought in the garage, so the next shift starts `after` seconds from now. Nothing else is offered in the beat.
    @discardableResult func callBreak(_ after: Double) -> Bool {
        guard !OffDuty.breakEndClassic, let fares = game.fares, !fares.state.gameOver, let flow = game.flow,
              flow.waves.endBreak(fares.state.elapsed, after) else { return false }
        events.take()
        return true
    }
    /// What an event under way puts on the shift bar in place of the break's countdown.
    func label() -> String? { lunch?.label() ?? santa?.label() }

    /// main.js `offDutyPointer`: where the edge arrow points while an event has marks out, and its colour.
    func pointer() -> (at: XZ, color: UInt32)? {
        let taxi = game.traffic.taxi, here = XZ(x: taxi.x, z: taxi.z)
        if let drop = lunch?.nearestDrop(here) {
            return (cornerFor(drop.i, drop.j), UInt32(OpeningData.shared.parcelColor.dropFirst(), radix: 16) ?? 0x22C3D6)
        }
        return santa?.nextMark(here).map { ($0, OffDuty.PRESENT_COLOR) }
    }
    /// main.js `updateEventMark`: where the events' own "!" stands. Unlike the bank rider's it stays up at
    /// the screen edge: nothing else points at these.
    func mark() -> XZ? {
        if let lunch, lunch.offering() { return lunch.offerAt() }
        return santa?.offerAt() ?? santa?.homeAt()
    }

    /// main.js `offDutyBlocked`: anything that owns the taxi or the run keeps an event from being offered.
    private func blocked(_ fares: FareSystem) -> Bool {
        let held = game.flow?.fareLoopHeld(openingRunning: game.openingBusy, wipeCovering: game.wipeCovering()) ?? false
        let errand = (game.errands?.lotRunActive() ?? false) || (game.errands?.depotRun?.active() ?? false)
        return game.traffic.taxi.staged || (game.story?.getaway() ?? false) || (game.story?.patrolBusy() ?? false)
            || fares.state.gameOver || held || errand || (game.story?.race?.busy() ?? false) || fares.carrying() != nil
    }

    /// After the street's modules, before the race (main.js L10867).
    func update(_ dt: Double) {
        guard let fares = game.fares else { return }
        // One event a break: taken, nothing else is offered.
        if events.current() != nil && ((game.story?.race?.active() ?? false) || (game.story?.getaway() ?? false)) { events.take() }
        let taxi = game.traffic.taxi, at = XZ(x: taxi.x, z: taxi.z)
        let taken = fares.occupiedSpots() + (game.errands?.parcels.occupiedSpots() ?? [])
        let over = fares.state.gameOver
        if let lunch {
            for e in lunch.update(dt, at, open: events.open("lunch") && !blocked(fares), taken: taken, over: over) { lunchEvent(e, fares) }
        }
        if let santa {
            for e in santa.update(dt, at, open: events.open("santa") && !blocked(fares), taken: taken, over: over) { santaEvent(e, fares) }
        }
        // main.js `endBreakAfterEvent`: one that has just ended ends the break.
        let on = eventOn()
        if eventWasOn && !on && callBreak(OffDuty.EVENT_BEAT) { arrestWatch = OffDuty.ARREST_WATCH }
        eventWasOn = on
        let late = arrestWatch < OffDuty.ARREST_WATCH - OffDuty.ARREST_START && game.story?.arrestConverging == true
        arrestWatch = game.story?.arrestInShot == true && !late ? max(0, arrestWatch - dt) : 0
    }

    private func card(_ word: String, _ sub: String) { game.onFlow?(.dayCard(word: word, sub: sub, compact: true)) }
    private func haptic(_ name: String) { game.onSound?(.haptic(name)) }
    private func pay(_ amount: Double, _ fares: FareSystem) {
        fares.credit(amount)
        game.onErrandCue?(.earning(amount))
    }
    private func chip(_ kind: String?) {
        if game.errands?.parcels.carrying() == nil { game.onErrandCue?(.cargo(kind: kind, from: nil)) }
    }

    private func lunchEvent(_ e: LunchRush.Event, _ fares: FareSystem) {
        switch e {
        case .offered: break
        case .started(let bags):
            events.take()
            card("Lunch rush!", "\(bags) orders before they go cold")
            haptic("parcel-in")
            game.taxiFlash.flash()
            chip("food")
        case .delivered(let value, _):
            pay(value, fares)
            haptic("parcel-out")
        case .finished(let cleared, let bonus, let delivered, let cold):
            if bonus > 0 { pay(bonus, fares) }
            card(cleared ? "All delivered!" : "Lunch went cold", cleared ? "Bonus $\(Int(bonus))" : "\(delivered) of \(delivered + cold) delivered")
            haptic(cleared ? "perfect" : "snap")
            chip(nil)
        case .withdrawn: chip(nil)
        }
    }

    private func santaEvent(_ e: SantaRun.Event, _ fares: FareSystem) {
        switch e {
        case .offered:
            // It sweeps in while the break runs.
            if game.flow?.runMode == "arcade" { game.weather?.weatherTurn?.snowIn(OffDuty.SNOW_HOLD) }
        case .started(let presents):
            events.take()
            card("Ho ho ho!", "Bring Santa back his \(presents) presents")
            haptic("perfect")
            game.taxiFlash.flash()
        case .collected:
            haptic("parcel-in")
            game.taxiFlash.flash()
        case .returned(_, let value):
            pay(value, fares)
            game.onFlow?(.popLabel("Ho ho ho!"))
            haptic("perfect")
        case .finished(let returned, let lost, let thrown):
            card(lost == 0 ? "Every present back!" : "Presents", "\(returned) of \(thrown) back · $\(returned * Int(PRESENT_PAY))")
            haptic(lost == 0 ? "perfect" : "snap")
        case .withdrawn, .thrown: break
        }
    }

    /// main.js `resetRun` (L9888, L9985).
    func reset() {
        lunch?.reset()
        santa?.reset()
        events.reset()
    }
    func instances() -> [String: InstanceSet] { santa?.instances() ?? [:] }
    func pose(kit: Kit) {
        lunch?.pose(kit: kit)
        santa?.pose(kit: kit)
    }
}
