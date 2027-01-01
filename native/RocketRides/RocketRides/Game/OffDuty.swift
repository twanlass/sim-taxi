import Foundation
import simd

// main.js's wiring of the off-duty events (docs/native.md, "The off-duty events"): which one this
// break offers (BreakEvents.swift), and the lunch rush's and Santa's frames, their cash, cards and
// marks. The other two events are the story's own bank rider and racer (GameStory.swift), let through
// in a break by `shut`.

/// The letter hunt's word on screen (UI/LetterWordView.swift): which letters are in, and whether that is all of them.
struct LetterWordRow: Equatable {
    var got: [Bool]
    var whole = false
}

final class OffDuty {
    private unowned let game: Game
    let events: BreakEvents
    let lunch: LunchRush?
    let santa: SantaRun?
    let letters: LetterHunt?
    /// The word's row, up from the first letter until a beat after the event (letterword.js `HOLD_WHOLE`, `HOLD_SHORT`).
    private(set) var letterRow: LetterWordRow? = nil
    private var letterRowLeft = 0.0
    /// main.js `eventPaper`: an event's newspaper, held until the clock it would cover has sprung open and gone, and `WIN_BEAT` on a win.
    private struct EventPaper { var title: String, line: String, good: Bool, age = 0.0 }
    private var eventPaper: EventPaper? = nil
    private static let ROW_WHOLE = 2.0, ROW_SHORT = 1.1
    /// How long the snow called in for Santa lasts at least, in seconds: the event and a shift after.
    private static let SNOW_HOLD = 90.0
    /// How long an event's result gets before the shift's screen takes over: its card and its money.
    static let EVENT_BEAT = 2.5
    /// ...and one with a newspaper of its own: out of time the clock springs open, the paper stops the game until a tap,
    /// and the rest is that paper gone before the next shift's lands (main.js `PAPER_BEAT`).
    private static let PAPER_BEAT = BUZZ_SECS + 0.6, WIN_BEAT = 0.9
    /// ...and a delivered robber's starts once they are in a police car, if the player stays to watch; driving off
    /// out of sight starts it there and then. The most it waits, and the most with no car at the corner yet.
    private static let ARREST_WATCH = 14.0, ARREST_START = 8.0
    /// Seconds left of ARREST_WATCH. The break's countdown stands still for them (`errand` in Game.swift).
    private(set) var arrestWatch = 0.0
    /// `-breakend classic` (`?breakend=classic`): what is left of the 20 s runs after an event or a purchase.
    private static let breakEndClassic = UserDefaults.standard.string(forKey: "breakend") == "classic"
    private var eventWasOn = false
    private static let LUNCH_LOOKS = 10
    /// How much of the player's zoom the lunch rush's visit is seen at.
    private static let LUNCH_ZOOM = 0.5
    /// The cut to the drive-through is on its way to black. The offer stands through it, though a cut
    /// holds the street (`blocked`).
    private var lunchCut = false
    /// Where the joint hands its orders out: the pickup window.
    private static func window(_ site: LotSite) -> XZ { XZ(x: site.wallX1, z: site.pickupZ) }
    /// palette.js `presentWraps[0]`: the edge arrow's colour while it points at a present.
    private static let PRESENT_COLOR = UInt32(PRESENT_WRAPS[0])
    /// palette.js `huntLetter`: the arrow's while it points at a letter.
    private static let LETTER_COLOR: UInt32 = 0xFFFFFF

    /// Launch arguments, as the web's `?` toggles: `-breakevents classic` (breaks with the garage and
    /// nothing else), `-lunchrush classic`, `-santaevent classic`, `-letterhunt classic`. `-breakevent race|bank|lunch|santa|letters`
    /// makes every break offer that one, for testing (no web equivalent).
    init(game: Game, lunchPickup: Spot?) {
        self.game = game
        let args = UserDefaults.standard
        func classic(_ name: String) -> Bool { args.string(forKey: name) == "classic" }
        let run = Int(game.runSeed)
        let looks = LookDeck(Rng(run + 7412), OffDuty.LUNCH_LOOKS, strange: 0)
        lunch = classic("lunchrush") ? nil : lunchPickup.map {
            LunchRush(rng: Rng(run + 7411), pickup: $0, window: OpeningData.shared.burger.map(OffDuty.window), look: looks.next,
                      classic: classic("lunchdrive"))
        }
        santa = classic("santaevent") || !(game.weather?.holiday ?? false) ? nil : SantaRun(rng: Rng(run + 7421))
        // Built again when the Xmas mode row turns the season (`Game.turnHoliday`), so last time's sleigh goes.
        game.kit?.node("santa-run")?.visible = santa != nil
        let spots = OpeningData.shared
        letters = classic("letterhunt") || spots.letterStreets.isEmpty ? nil
            : LetterHunt(rng: Rng(run + 7431), streets: spots.letterStreets, bridges: spots.letterBridges)
        let hasLunch = lunch != nil, hasSanta = santa != nil, hasLetters = letters != nil, off = classic("breakevents")
        var names = BreakEvents.EVENTS.filter { ($0 != "lunch" || hasLunch) && ($0 != "santa" || hasSanta) && ($0 != "letters" || hasLetters) }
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
    /// One of the three on a clock has the taxi: the break's countdown holds, and the Shop button stays away.
    func active() -> Bool { (lunch?.active() ?? false) || (santa?.active() ?? false) || (letters?.active() ?? false) }
    /// main.js `offDutyEventOn`: any of the five has the taxi.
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
    func label() -> String? { lunch?.label() ?? santa?.label() ?? letters?.label() }
    func seconds() -> Int? { lunch?.seconds() ?? santa?.seconds() ?? letters?.seconds() }

    /// An event on a clock of its own in the shift bar (shiftpaper.js `timer`): its time, then what it counts.
    func timer() -> EventTimer? { lunch?.timer() ?? santa?.timer() ?? letters?.timer() }

    /// main.js `offDutyPointer`: where the edge arrow points while an event has marks out, and its colour.
    func pointer() -> (at: XZ, color: UInt32)? {
        let taxi = game.traffic.taxi, here = XZ(x: taxi.x, z: taxi.z)
        if let drop = lunch?.nearestDrop(here) {
            return (cornerFor(drop.i, drop.j), UInt32(OpeningData.shared.parcelColor.dropFirst(), radix: 16) ?? 0x22C3D6)
        }
        return santa?.nextMark(here).map { ($0, OffDuty.PRESENT_COLOR) } ?? letters?.nextMark(here).map { ($0, OffDuty.LETTER_COLOR) }
    }
    /// main.js `updateEventMark`: where the events' own "!" stands. Unlike the bank rider's it stays up at
    /// the screen edge: nothing else points at these.
    func mark() -> XZ? {
        if let lunch, lunch.offering() { return lunch.offerAt() }
        return santa?.offerAt() ?? santa?.homeAt() ?? letters?.offerAt()
    }

    /// main.js `offDutyBlocked`: anything that owns the taxi or the run keeps an event from being offered.
    private func blocked(_ fares: FareSystem) -> Bool {
        let held = game.flow?.fareLoopHeld(openingRunning: game.openingBusy, wipeCovering: game.wipeCovering()) ?? false
        let errand = (game.errands?.lotRunActive() ?? false) || (game.errands?.depotRun?.active() ?? false)
        return game.traffic.taxi.staged || (game.story?.getaway() ?? false) || (game.story?.patrolBusy() ?? false)
            || fares.state.gameOver || held || errand || (game.story?.race?.busy() ?? false) || fares.carrying() != nil
    }

    /// main.js `startLunch`: into the drive-through for the lunch rush. The taxi drove up to it, or the
    /// player tapped any part of the offer (the "!", the order under it, the joint), wherever the taxi is.
    /// That tap takes the car in Joystick mode too (Tyler, 2026-12-29). Behind the shop button's cut to
    /// black, pulled in close for the visit; no cut for a taxi that has already turned in.
    @discardableResult func startLunch() -> Bool {
        guard let lunch, lunch.offering(), !lunch.classic, let run = game.errands?.burgerRun, !game.wipeCovering() else { return false }
        let go = { [weak self] in
            guard let self, let run = self.game.errands?.burgerRun else { return }
            self.lunchCut = false
            let taxi = self.game.traffic.taxi, inLot = run.holdsTaxi()
            if self.game.fares?.state.gameOver ?? true || taxi.crashed || (taxi.staged && !inLot) || !lunch.order() { return }
            self.events.take()
            run.express(LUNCH_VISIT)
            if inLot { return }
            let home = self.game.story?.rememberZoom() ?? self.game.camera.state.zoom
            self.game.quarterScale = 1
            self.game.camera.cutTo(run.site.path.at(run.site.stops.last ?? 0).x, run.site.pickupZ, home * OffDuty.LUNCH_ZOOM, self.game.camera.state.yaw, self.game.aspect)
            self.game.cameraTakenOver = false
        }
        if !run.holdsTaxi(), let cutToBlack = game.cutToBlack { lunchCut = true; cutToBlack(go) } else { go() }
        return true
    }
    /// May a tap start it: its "!" and its order answer one.
    func lunchTaps() -> Bool { lunch.map { $0.offering() && !$0.classic } ?? false }
    /// Did a tap land on the order on the joint's corner? The courier's stand-in quad (Errands.swift `hits`).
    func lunchHit(_ p: SIMD3<Double>, _ look: SIMD3<Double>) -> Bool {
        guard lunchTaps(), let offer = lunch?.offer, offer.visible else { return false }
        func dot(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double { a.x * b.x + a.y * b.y + a.z * b.z }
        let right = FareMarkerConsts.RIGHT, up = FareConsts.VIEW_UP, hit = FareConsts.PASSENGER_HIT
        let post = offer.position + offer.postPosition
        let dy = dot(p, up) - dot(post, up)
        return abs(dot(p, right) - dot(post, right)) <= hit.halfW && dy >= hit.bottom && dy <= 5
    }
    /// main.js `lunchHasBoard`: no packages from the offer to the last bag (Tyler, 2026-12-29). One already
    /// aboard waits: its pad comes back when the rush is over.
    func lunchHasBoard() -> Bool { lunch.map { !$0.classic && ($0.offering() || $0.active()) } ?? false }

    /// After the street's modules, before the race (main.js L10867).
    func update(_ dt: Double) {
        guard let fares = game.fares else { return }
        // One event a break: taken, nothing else is offered.
        if events.current() != nil && ((game.story?.race?.active() ?? false) || (game.story?.getaway() ?? false)) { events.take() }
        let taxi = game.traffic.taxi, at = XZ(x: taxi.x, z: taxi.z)
        let taken = fares.occupiedSpots() + (game.errands?.parcels.occupiedSpots() ?? [])
        let over = fares.state.gameOver
        if let lunch {
            let run = game.errands?.burgerRun
            for e in lunch.update(dt, at, open: lunchCut || (events.open("lunch") && !blocked(fares)), taken: taken, over: over,
                                  lot: (run?.holdsTaxi() ?? false, run?.atWindow() ?? false)) { lunchEvent(e, fares) }
            // Nobody else pulls in while it is on offer: the taxi is wanted in there.
            game.errands?.burgerLot?.held = lunchTaps()
        }
        if let santa {
            for e in santa.update(dt, at, open: events.open("santa") && !blocked(fares), taken: taken, over: over) { santaEvent(e, fares) }
        }
        if let letters {
            if letterRowLeft > 0 { letterRowLeft -= dt; if letterRowLeft <= 0 { letterRow = nil } }
            let marks = taken.map { intersectionCentre($0.i, $0.j) }
            for e in letters.update(dt, at, air: airborneHeight(taxi), open: events.open("letters") && !blocked(fares), taken: marks, over: over) {
                letterEvent(e, letters, fares)
            }
        }
        if var paper = eventPaper {
            paper.age += dt
            eventPaper = paper
            if over || (paper.good ? paper.age >= OffDuty.WIN_BEAT : timer()?.spent ?? true) {
                eventPaper = nil
                if !over {
                    if ShiftStrips.on { game.shiftStrips.show(.event(paper.title, paper.line, good: paper.good)) } else { card(String(paper.title.prefix(1)) + paper.title.dropFirst().lowercased(), paper.line) }
                }
            }
        }
        // main.js `endBreakAfterEvent`: one that has just ended ends the break.
        let on = eventOn()
        if eventWasOn && !on && callBreak(eventPaper != nil ? OffDuty.PAPER_BEAT : OffDuty.EVENT_BEAT) { arrestWatch = OffDuty.ARREST_WATCH }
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
    /// The load chip back to a package that was aboard before, or to nothing.
    private func chipOff() { game.onErrandCue?(.cargo(kind: game.errands?.parcels.carrying()?.kind, from: nil)) }

    private func lunchEvent(_ e: LunchRush.Event, _ fares: FareSystem) {
        switch e {
        case .offered: break
        case .reached: startLunch()
        case .loaded(let count):
            haptic("parcel-in")
            game.onErrandCue?(.cargo(kind: "food", from: nil, count: count))
        case .started(let bags):
            events.take()
            card("Lunch rush!", lunch?.classic ?? false ? "\(bags) orders before they go cold" : "Drop off \(bags) orders")
            haptic("parcel-in")
            game.taxiFlash.flash()
            game.onErrandCue?(.cargo(kind: "food", from: nil, count: bags))
        case .delivered(let value, let left):
            pay(value, fares)
            haptic("parcel-out")
            if left > 0 { game.onErrandCue?(.cargo(kind: "food", from: nil, count: left)) }
        case .finished(let cleared, let bonus, let delivered, let cold):
            if bonus > 0 { pay(bonus, fares) }
            eventPaper = EventPaper(title: cleared ? "LUNCH IS SERVED!" : "LUNCH WENT COLD!", line: "\(delivered) of \(delivered + cold) delivered", good: cleared)
            haptic(cleared ? "perfect" : "perfect-lost")
            chipOff()
        case .withdrawn: chipOff()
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
            eventPaper = EventPaper(title: lost == 0 ? "PRESENTS SAVED!" : "SANTA'S GONE!", line: "\(returned) of \(thrown) returned", good: lost == 0)
            haptic(lost == 0 ? "perfect" : "perfect-lost")
        case .withdrawn, .thrown: break
        }
    }

    private func letterEvent(_ e: LetterHunt.Event, _ hunt: LetterHunt, _ fares: FareSystem) {
        switch e {
        case .offered: break
        case .started:
            events.take()
            letterRowLeft = 0
            letterRow = LetterWordRow(got: hunt.state.got)
        case .letter(_, let value, _, _):
            pay(value, fares)
            letterRow?.got = hunt.state.got
            haptic("parcel-in")
            game.taxiFlash.flash()
        case .finished(let got, let of, let whole, let bonus):
            if whole {
                pay(bonus, fares)
                game.onFlow?(.popLabel("\(HUNT_WORD)!"))
            } else { eventPaper = EventPaper(title: "OUT OF TIME!", line: "\(got) of \(of) letters", good: false) }
            letterRow?.whole = whole
            letterRowLeft = whole ? OffDuty.ROW_WHOLE : OffDuty.ROW_SHORT
            haptic(whole ? "perfect" : "perfect-lost")
        case .withdrawn: letterRow = nil
        }
    }

    /// main.js `resetRun` (L9888, L9985).
    func reset() {
        lunch?.reset()
        lunchCut = false
        santa?.reset()
        letters?.reset()
        eventPaper = nil
        letterRow = nil
        letterRowLeft = 0
        events.reset()
    }
    func instances() -> [String: InstanceSet] { santa?.instances() ?? [:] }
    func pose(kit: Kit) {
        lunch?.pose(kit: kit)
        santa?.pose(kit: kit)
        letters?.pose(kit: kit)
    }
}
