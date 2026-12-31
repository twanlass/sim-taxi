import Foundation

// game/shiftstart.js: the start of a timed shift, the bookend of Game/ShiftDone.swift. The game fades
// to black and stops, says how many fares the shift needs and how long there is, with the shift bar big
// underneath; then the bar shrinks up into its place in the HUD as the street comes back. The clock and
// the rules are here, the drawing is UI/ShiftStartView.swift.

/// The beats, in wall-clock ms: down to black, the title landing, the count, reading it, the flight.
enum ShiftStartBeats {
    static let down = 300.0, title = 250.0, count = 450.0, read = 1000.0, fly = 650.0
    static let blackAt = down
    static let countAt = blackAt + title
    static let readAt = countAt + count
    static let flyAt = readAt + read
    static let total = flyAt + fly
}

private func clamp01(_ v: Double) -> Double { max(0, min(1, v)) }
/// The sim's time scale `ms` in: 1, down to a stop by black, and up again as the bar flies.
func shiftStartScale(_ ms: Double) -> Double {
    ms < ShiftStartBeats.flyAt ? clamp01(1 - ms / ShiftStartBeats.down) : clamp01((ms - ShiftStartBeats.flyAt) / ShiftStartBeats.fly)
}
/// Fares counted in of `quota`, one at a time through the count, a notch each.
func shiftStartCount(_ ms: Double, _ quota: Int) -> Int {
    Int((Double(quota) * clamp01((ms - ShiftStartBeats.countAt) / ShiftStartBeats.count)).rounded(.up))
}
/// The words are gone in the flight's first third, so the bar never crosses them.
func shiftStartWords(_ ms: Double) -> Double { 1 - clamp01((ms - ShiftStartBeats.flyAt) / (ShiftStartBeats.fly * 0.35)) }
/// How far up the bar has flown: 0 in the middle, 1 in its slot, easing at both ends.
func shiftStartFlight(_ ms: Double) -> Double {
    let t = clamp01((ms - ShiftStartBeats.flyAt) / ShiftStartBeats.fly)
    return t < 0.5 ? 4 * pow(t, 3) : 1 - pow(2 - 2 * t, 3) / 2
}

final class ShiftStart {
    /// What the screen shows: `quota` fares in `seconds`, `ms` into the beats.
    struct Card: Equatable {
        var shift: Int
        var quota: Int
        var seconds: Int
        var ms = 0.0
    }
    /// Never in a still, which would be a still of a black screen.
    static let stills = ["still", "steps", "pickup", "drive"].contains { UserDefaults.standard.object(forKey: $0) != nil }
    /// `-shiftstart classic` (`?shiftstart=classic`): the compact "Shift 3" caption over live play.
    static let on = !stills && UserDefaults.standard.string(forKey: "shiftstart") != "classic"
    /// `-firstride classic` (`?firstride=classic`): every run opens on an untimed ride.
    static let firstRideClassic = UserDefaults.standard.string(forKey: "firstride") == "classic"
    /// A new player's shift 1 starts on a drop-off, and its payout gets this long before the black.
    static let FIRST_WAIT = 1100.0

    private(set) var card: Card?

    func show(shift: Int, quota: Int, seconds: Int) { card = Card(shift: shift, quota: quota, seconds: seconds) }
    /// Wall time, handed over by the frame loop, so the beats hold under the pause.
    func step(_ ms: Double) {
        guard var c = card else { return }
        c.ms += ms
        card = c.ms >= ShiftStartBeats.total ? nil : c
    }
    /// A tap once the numbers have landed goes straight to the flight.
    func skip() {
        guard let c = card, c.ms >= ShiftStartBeats.readAt, c.ms < ShiftStartBeats.flyAt else { return }
        card?.ms = ShiftStartBeats.flyAt
    }
    /// Still being read: up, and not yet on its way off.
    var waiting: Bool { card.map { $0.ms < ShiftStartBeats.flyAt } ?? false }
    /// The sim's time scale under it; 1 when it is not up.
    func scale() -> Double { card.map { shiftStartScale($0.ms) } ?? 1 }
    func reset() { card = nil }
}

/// main.js `beginFirstShift` and `updateShiftStart`.
extension Game {
    /// Shift 1 starts the moment the taxi is the player's, and its first rider counts. The untimed ride
    /// with its "Hey! Taxi!" is for a player who has never finished one.
    func beginFirstShift() {
        guard let flow, firstShiftDue,
              !flow.fareLoopHeld(openingRunning: openingBusy, wipeCovering: wipeCovering()) else { return }
        shell?.skipRider()
        waves.begin()
        firstShiftCued = flow.ownShiftStart
        flow.cueShift()
    }
    /// This run opens on shift 1, and has not got to it yet.
    private var firstShiftDue: Bool {
        guard let flow, let fares else { return false }
        return flow.wavesOn() && waves.timed && !waves.begun() && flow.runBegun && !ShiftStart.stills
            && !ShiftStart.firstRideClassic && !fares.state.gameOver && (rideFlag.get() || scoredBefore)
    }
    /// main.js `firstShiftComing`: from Play until shift 1's strips land. The controls came up at the vignette's
    /// handover, a second or so before the strips stopped the taxi dead; they stay hidden and dead across it
    /// (Tyler, 2026-12-30: "disable controls until after shift screen is shown").
    var firstShiftComing: Bool { ShiftStrips.on && ShiftStart.on && (firstShiftCued || firstShiftDue) }

    /// The flow's `.shiftStart`: the bar has seen a shift begin.
    func cueShiftStart() {
        let newcomer = waves.state.wave == waves.start && (fares?.state.delivered ?? 0) > 0
        shiftStartDue = timers.now + (newcomer ? ShiftStart.FIRST_WAIT : 0)
    }

    /// Every live step: the screen of a shift that has begun, once the taxi is down on the road.
    func updateShiftStart() {
        guard let due = shiftStartDue else { return }
        let taxi = traffic.taxi
        if crash?.extraLife.waiting == true { return }
        if taxi.crashed || fares?.state.gameOver ?? false { shiftStartDue = nil; firstShiftCued = false; return }
        // None of the wait comes out of the shift.
        waves.rewind()
        // Out of the garage: once the street has faded in, however long the black was held for it.
        if shiftAtDoor && wipeCovering() { shiftStartDue = timers.now + Game.DOOR_WAIT; return }
        if timers.now < due || taxi.hopFrom != nil || (taxi.staged && !shiftAtDoor) { return }
        shiftStartDue = nil
        firstShiftCued = false
        let wave = waves.state.wave, seconds = Int(shiftClockFor(wave))
        if ShiftStrips.on { shiftStrips.show(StripNews(kind: .next, shift: wave, first: wave == waves.start, need: waves.quota(), seconds: seconds, fresh: Fresh.of(wave))) }
        else { shiftStart.show(shift: wave, quota: waves.quota(), seconds: seconds) }
        // A new player has heard it already, on the untimed ride before this.
        if wave == waves.start && (fares?.state.delivered ?? 0) == 0 { shell?.hail.callOut() }
    }

    func resetShiftStart() {
        shiftStart.reset()
        shiftStartDue = nil
        firstShiftCued = false
        shell?.hail.reset()
        shiftAtDoor = false
    }

    /// The cut's fade in (`Wipe.IN_MS`), which the screen waits out: a tap counts from then too.
    private static let DOOR_WAIT = 300.0
    /// main.js `leaveForShift`: Exit, behind its black, with something bought. The next shift's screen comes up
    /// over the shut door once the street has faded in, and the door waits for it to go. Its clock is held
    /// until the taxi is the player's (`holdFareClocks`).
    func leaveForShift() -> Bool {
        guard ShiftStart.on, let flow, flow.ownShiftStart, offDuty?.callBreak(0) == true else { return false }
        flow.dropShiftCue()
        shiftAtDoor = true
        shiftStartDue = timers.now + Game.DOOR_WAIT
        onSound?(.haptic("perfect"))
        return true
    }
    /// From Exit until that screen is sent off.
    var shiftHoldsDoor: Bool {
        shiftAtDoor && (shiftStartDue != nil || shiftStart.waiting || shiftStrips.isUp(.next) && shiftStrips.card?.leaving == false)
    }
}
