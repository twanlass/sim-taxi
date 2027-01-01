import Foundation

// util/haptics.js, and the tables of ios/SimTaxi/HapticsBridge.swift and ComboHaptics.swift: which
// events there are, and what each one feels like, as data. No UIKit or CoreHaptics here, so the
// tables build and are checked in a Mac tool; Haptics.swift turns them into generators and patterns.
//
// Sending a *name* rather than a duration and an intensity is the load-bearing choice:
// `UIImpactFeedbackGenerator` styles are calibrated per device generation by Apple, so naming the
// event lets the phone pick the transient that is actually right on it.
//
// The events divide into three kinds, and the division is the whole design:
//
// **The player did something**, and the buzz is the control answering the hand. These fire under a
// thumb that is already touching the glass, so they are sharp and short, and they are all gated on
// the input being *accepted*: `pick`, `grab`, `snap`, `brake`, `loco`.
//
// **The world did something**, and the buzz is news. These arrive on a frame the player was not
// necessarily touching anything, so they carry the weight instead of the timing: `parcel-in`,
// `burger`, `bump`, `scrape`, `dry`, `parcel-out`.
//
// **The combo moments**: neither a control answering nor plain news, but a *move* with a shape in
// time, played as a Core Haptics pattern rather than a single knock: `drift`, `drift-kick`,
// `uturn`, `overtake`, `perfect`, `perfect-lost`.
//
// **Everything since** (Tyler, 2027-01-01: "Lots of new stuff that probably needs some feedback") has an event of its
// own rather than a borrowed one. Before it a mailbox, a fence and a hydrant all answered with `drift-kick`, half a
// second of acceleration, and the eight shop parts with `bump`; the wreck, every landing and the whole garage had nothing.
// - the fare: `fare-in`, `fare-out`, `fare-lost`
// - the road: `land`, `land-big`, `wreck`, `bust`, `crush`, `smash`, `knock`, `hydrant`
// - warnings: `tick`, `heart`
// - the shop parts: `charge`, `jet`, `eject`, `magnet`, `punch`, `siren`, `oil`, `honk`
// - the garage: `card`, `fit`, `fit-light`, `refuse`, `buy`, `tear`, `burst`, `rattle`

/// The events `tap` answers. A typo is a trap here rather than silence on the phone, which is the
/// worst possible failure for a feature whose only symptom is a feeling.
let HAPTIC_EVENTS: Set<String> = Set(HAPTIC_KNOCKS.keys).union(COMBO_HAPTICS.keys)

/// Seconds before the same event is felt again. For the ones that come in a burst (a fence is smashed a few boards
/// at a time, a wrecked truck rolls a dozen boxes at the bumper): on top of each other they are one long buzz.
let HAPTIC_GAPS: [String: Double] = ["smash": 0.12, "knock": 0.1, "scrape": 0.1, "crush": 0.1, "fit": 0.08, "fit-light": 0.05, "tear": 0.04]

/// One knock: a `UIImpactFeedbackGenerator` style at an intensity (nil is the style's own), or a
/// `UINotificationFeedbackGenerator` pattern.
enum HapticKnock: Equatable {
    case light(Double?), medium(Double?), heavy(Double?), rigid(Double?), soft(Double?)
    case success, error
}

/// What each plain event gets, and why (the reasons are HapticsBridge.swift's).
let HAPTIC_KNOCKS: [String: HapticKnock] = [
    // A tap that was accepted and re-aimed the taxi. Light: it confirms an instruction.
    "pick": .light(nil),
    // A press taking hold of the route band. `.soft` is the most cushioned transient UIKit offers:
    // not a mechanism engaging, something with give yielding under a thumb. It has to be told apart
    // from `pick` by feel alone.
    "grab": .soft(nil),
    // The dragged route re-planning through a new junction: a detent, at reduced intensity because
    // this one repeats. At full strength a run of rigid knocks stops reading as detents and starts
    // reading as a rattle.
    "snap": .rigid(0.55),
    // The brake going down. `.rigid` is the hardest, shortest transient UIKit offers and the one
    // that reads as a mechanism engaging rather than as an impact. The pedal should have a detent.
    "brake": .rigid(nil),
    // Loco Mode engaging. Heavy: it fires against a thumb that is already pressed down and holding
    // still, where a light transient is genuinely hard to feel.
    "loco": .heavy(nil),
    // A package collected. Medium: something landed in the car, more than a confirmation, less
    // than the delivery it is only the first half of.
    "parcel-in": .medium(nil),
    // An order handed through the drive-through window: the smallest reward in the game, a paper
    // bag through a window.
    "burger": .soft(nil),
    // The taxi hitting something hard. The one event here that is an actual impact, so it gets the
    // impact transient, and it has to be felt through a thumb busy steering.
    "bump": .heavy(nil),
    // A glancing touch on a wall. The same knock as `bump`, well under it.
    "scrape": .heavy(0.45),
    // The Loco tank running out under a held pill: a deflation, not a hit.
    "dry": .soft(0.8),
    // Delivered. `.success` is a three-part pattern rather than a single knock, which is what makes
    // it read as a *completion*.
    "parcel-out": .success,
    // **Things on the road.** Something small off the bumper: a crate, a cone, a box. The lightest hit there is.
    "knock": .rigid(0.6),
    // The alarm clock, once a second for a short shift's last ten. Dry and even: it repeats.
    "tick": .rigid(0.7),
    // **The garage.** A card under the thumb: dealt, sent round, turned over, put on.
    "card": .light(0.8),
    // The pack's foil going, a little at a time: a run of detents, like `snap`, so well under full.
    "tear": .rigid(0.45),
    // The smaller weights a part lands with: one wheel of four, the bounce after the drop.
    "fit-light": .rigid(0.5),
]

/// The knock a combo falls back to on a phone with no Core Haptics, so it is still felt.
func comboFallback(_ event: String) -> HapticKnock {
    switch event {
    case "perfect": return .success
    case "perfect-lost": return .error
    case "overtake": return .medium(nil)
    case "fare-in", "fare-out", "charge", "magnet", "oil", "honk", "siren", "fit", "buy", "burst", "rattle": return .medium(nil)
    case "fare-lost", "heart", "refuse", "land": return .soft(nil)
    default: return .heavy(nil)
    }
}

/// A single transient: one click or knock.
struct HapticTick: Equatable { var at: Double, intensity: Double, sharpness: Double }
/// A continuous buzz, shaped by whatever curves the pattern puts over it.
struct HapticHum: Equatable { var at: Double, duration: Double, intensity: Double, sharpness: Double }
/// An envelope over the whole pattern. Intensity control *multiplies* (0...1); sharpness control
/// *adds* (-1...1).
struct HapticCurve: Equatable {
    enum Control { case intensity, sharpness }
    var control: Control
    var points: [(time: Double, value: Double)]
    static func == (a: HapticCurve, b: HapticCurve) -> Bool {
        a.control == b.control && a.points.count == b.points.count
            && zip(a.points, b.points).allSatisfy { $0.time == $1.time && $0.value == $1.value }
    }
}
struct HapticPattern: Equatable {
    var ticks: [HapticTick] = []
    var hums: [HapticHum] = []
    var curves: [HapticCurve] = []
}

/// The patterns: the combos' (ComboHaptics.swift), and everything since that has a shape in time. **The envelopes are timed off the game's own constants**,
/// so changing those is a reason to revisit these: the kick against `DRIFT_EXIT`'s 0.6s, the spin
/// against `SPIN_TIME` 0.76s, the Perfect Run's three beats against the label's pop.
///
/// Intensity is 0...1. Sharpness is 0...1 too and is the axis that matters most here: low reads as
/// a dull rumble or thud, high as a crisp click. Every pattern is distinguishable from the others
/// on sharpness and rhythm alone, which is the test that matters: the player is mid-drive.
let COMBO_HAPTICS: [String: HapticPattern] = {
    var out: [String: HapticPattern] = [:]

    // The drift: a tyre skipping across the road (Tyler, 2026-11-29: "some quick pulses like a tire
    // skidding across a surface"). A train of crisp, quick transients about 37ms apart, a little
    // uneven, opening on one harder bite as the tyres let go and easing off towards the end. 0.48s
    // long, which is `FREE_DRIFT_BUZZ`: free driving fires it again on that period for as long as
    // the slide lasts, so it ends at ~0.55 intensity rather than 0 and the seam between two plays
    // is one more pulse rather than a gap.
    let skid: [Double] = [0, 0.036, 0.075, 0.11, 0.148, 0.186, 0.222, 0.261, 0.299, 0.335, 0.374, 0.41, 0.447]
    var drift = HapticPattern()
    for (k, t) in skid.enumerated() {
        let n = Double(k)
        let bite = k == 0 ? 1.0 : (k % 2 == 0 ? 0.78 : 0.6) - 0.018 * n
        drift.ticks.append(HapticTick(at: t, intensity: bite, sharpness: k == 0 ? 0.6 : 0.82))
    }
    out["drift"] = drift

    // The exit kick: a heavy, dull thump (the rear tyres finding grip), then a surge that *rises in
    // pitch* as it fades, which is how acceleration feels in the hand.
    out["drift-kick"] = HapticPattern(
        ticks: [HapticTick(at: 0, intensity: 1, sharpness: 0.3)],
        hums: [HapticHum(at: 0.03, duration: 0.55, intensity: 0.9, sharpness: 0.2)],
        curves: [HapticCurve(control: .intensity, points: [(0, 1), (0.35, 0.55), (0.58, 0)]),
                 HapticCurve(control: .sharpness, points: [(0, 0), (0.55, 0.6)])])

    // The bootleg U-turn: a low rumble carries the whole spin; on top of it, tyre chirps that bunch
    // up through the middle of the arc and spread out again, so the rhythm *goes round*, and then
    // one sharp catch where the spin flicks out onto the far lane.
    let chirps: [Double] = [0, 0.09, 0.17, 0.24, 0.31, 0.38, 0.46, 0.55]
    var uturn = HapticPattern(hums: [HapticHum(at: 0, duration: 0.7, intensity: 0.75, sharpness: 0.12)])
    for (k, t) in chirps.enumerated() {
        let n = Double(k)
        uturn.ticks.append(HapticTick(at: t, intensity: 0.9 - 0.06 * n, sharpness: 0.45 + 0.03 * n))
    }
    uturn.ticks.append(HapticTick(at: 0.72, intensity: 1, sharpness: 1))
    // The rumble fades under the chirps, then the curve jumps back to full for the catch: an
    // intensity curve multiplies transients too, so letting it end at 0 would silence it.
    uturn.curves = [HapticCurve(control: .intensity, points: [(0, 1), (0.5, 0.7), (0.69, 0.15), (0.71, 1)])]
    out["uturn"] = uturn

    // The overtake: light and quick, because it can fire several times a minute. A whoosh that
    // swells and passes, sharpness sweeping up through it. No knock at all: nothing was hit.
    out["overtake"] = HapticPattern(
        hums: [HapticHum(at: 0, duration: 0.32, intensity: 0.55, sharpness: 0.15)],
        curves: [HapticCurve(control: .intensity, points: [(0, 0), (0.12, 1), (0.32, 0)]),
                 HapticCurve(control: .sharpness, points: [(0, 0), (0.3, 0.6)])])

    // The combo paid at the drop-off: three rising clicks, quicker and brighter each time, then a
    // short bright shimmer. The one pattern here that is a *reward*, so it is the one that climbs.
    out["perfect"] = HapticPattern(
        ticks: [HapticTick(at: 0, intensity: 0.55, sharpness: 0.4),
                HapticTick(at: 0.09, intensity: 0.75, sharpness: 0.6),
                HapticTick(at: 0.16, intensity: 1, sharpness: 0.9)],
        hums: [HapticHum(at: 0.17, duration: 0.28, intensity: 0.5, sharpness: 1)],
        curves: [HapticCurve(control: .intensity, points: [(0.17, 1), (0.45, 0)])])

    // The combo lost to a bump: two dull thuds, the second weaker and lower. A falling interval,
    // the opposite of `perfect`'s climb, and the only pattern with no sharpness in it at all.
    out["perfect-lost"] = HapticPattern(
        ticks: [HapticTick(at: 0, intensity: 0.9, sharpness: 0.15),
                HapticTick(at: 0.13, intensity: 0.55, sharpness: 0.02)])

    // A pattern written as rows: ticks (at, intensity, sharpness), hums (at, seconds, intensity, sharpness).
    func add(_ name: String, _ ticks: [(Double, Double, Double)], _ hums: [(Double, Double, Double, Double)] = [],
             fade: [(Double, Double)] = [], pitch: [(Double, Double)] = []) {
        var p = HapticPattern(ticks: ticks.map { HapticTick(at: $0.0, intensity: $0.1, sharpness: $0.2) },
                              hums: hums.map { HapticHum(at: $0.0, duration: $0.1, intensity: $0.2, sharpness: $0.3) })
        if !fade.isEmpty { p.curves.append(HapticCurve(control: .intensity, points: fade.map { (time: $0.0, value: $0.1) })) }
        if !pitch.isEmpty { p.curves.append(HapticCurve(control: .sharpness, points: pitch.map { (time: $0.0, value: $0.1) })) }
        out[name] = p
    }

    // MARK: The fare

    // A door opening and then shutting on them, on the same beats as the two door sounds (BOARD_SECONDS).
    add("fare-in", [(0, 0.45, 0.5), (0.9, 0.75, 0.25)])
    // Paid: two rising clicks, `perfect` without the fanfare, and the door behind them at its sound's 0.7 s.
    add("fare-out", [(0, 0.6, 0.5), (0.1, 0.9, 0.75), (0.7, 0.5, 0.25)])
    // Gone, with no streak to lose: `perfect-lost` at two thirds.
    add("fare-lost", [(0, 0.6, 0.2), (0.14, 0.38, 0.05)])

    // MARK: The road

    // Off a kerb or a hump: one thud and the springs giving back.
    add("land", [(0, 0.8, 0.15), (0.09, 0.35, 0.1)])
    // Big Air coming down: the slam, both axles, and a low rumble running out under it.
    add("land-big", [(0, 1, 0.3), (0.06, 0.85, 0.05), (0.2, 0.45, 0.1)], [(0.02, 0.4, 0.8, 0.05)],
        fade: [(0, 1), (0.2, 0.7), (0.42, 0)])
    // The end of the taxi, and the biggest thing here: the hit, a long collapse, and bits of it coming down.
    add("wreck", [(0, 1, 0.7), (0.05, 1, 0.1), (0.24, 0.9, 0.7), (0.37, 0.75, 0.85), (0.55, 0.9, 0.6)], [(0.02, 0.85, 1, 0.1)],
        fade: [(0, 1), (0.35, 0.7), (0.87, 0)])
    // Caught: the ram, and the cuffs going on, click, click.
    add("bust", [(0, 1, 0.2), (0.07, 0.6, 0.05), (0.5, 0.75, 1), (0.63, 0.95, 1)])
    // A car flattened under the taxi: weight first, then the metal giving.
    add("crush", [(0, 1, 0.25), (0.05, 0.8, 0.7), (0.1, 0.6, 0.85), (0.16, 0.45, 0.7)], [(0, 0.28, 0.7, 0.1)],
        fade: [(0, 1), (0.28, 0.1)])
    // Wood, a post box, stone: one crack and the pieces. Short, so a fence of it stays a run of cracks.
    add("smash", [(0, 0.95, 0.75), (0.045, 0.6, 0.95), (0.09, 0.42, 0.75), (0.15, 0.28, 0.9)])
    // The bolts shearing, then the water.
    add("hydrant", [(0, 1, 0.75)], [(0.05, 0.7, 0.5, 0.55)], fade: [(0, 1), (0.15, 0.8), (0.75, 0)])

    // MARK: Warnings

    // The red pulse coming on: two beats PULSE_GAP (0.33 s) apart, as the paint has them. Dull, so it is never a hit.
    add("heart", [(0, 0.85, 0.05), (0.33, 0.6, 0)])

    // MARK: The shop parts

    // The power slide's next step: a ratchet, up.
    add("charge", [(0, 0.5, 0.6), (0.06, 0.85, 0.9)])
    // Loco Mode on the rocket: its heavy knock, and then the thing lights.
    add("jet", [(0, 1, 0.4)], [(0.04, 0.75, 0.9, 0.1)], fade: [(0, 1), (0.45, 0.7), (0.79, 0)], pitch: [(0, 0), (0.7, 0.65)])
    // The seat going: a bang, and someone getting further away.
    add("eject", [(0, 1, 0.5)], [(0.02, 0.45, 0.8, 0.25)], fade: [(0, 1), (0.47, 0)], pitch: [(0, 0), (0.45, 0.65)])
    // A rider onto the magnet: steel on steel, ringing.
    add("magnet", [(0, 0.95, 1)], [(0.01, 0.22, 0.35, 0.9)], fade: [(0, 1), (0.23, 0)])
    // The glove landing: soft leather with a lot behind it, and the spring.
    add("punch", [(0, 1, 0.05), (0.06, 0.5, 0.6)])
    // Two turns of a siren, by pitch alone.
    add("siren", [], [(0, 1, 0.6, 0.35)], fade: [(0, 1), (0.8, 1), (1, 0)], pitch: [(0, -0.3), (0.25, 0.5), (0.5, -0.3), (0.75, 0.5), (1, -0.3)])
    // The plate flipping up, then glug, glug, glug.
    add("oil", [(0, 0.6, 0.6), (0.14, 0.5, 0.05), (0.27, 0.55, 0.05), (0.39, 0.4, 0.05)], [(0.05, 0.4, 0.3, 0)], fade: [(0, 1), (0.45, 0.4)])
    // Honk honk.
    add("honk", [], [(0, 0.09, 0.8, 0.5), (0.15, 0.16, 0.95, 0.45)])

    // MARK: The garage

    // A part landing on the car: the weight, and the catch going home.
    add("fit", [(0, 0.9, 0.35), (0.05, 0.45, 0.95)])
    // Not enough money: the card shakes its head. The one refusal with a feel of its own, and a dull one,
    // so that it cannot pass for the click of a thing accepted.
    add("refuse", [(0, 0.6, 0.1), (0.09, 0.6, 0.1), (0.18, 0.4, 0.05)])
    // Ka-ching. Over before the first card lands on the car (`GarageRoom.LANDS`, 0.2 s).
    add("buy", [(0, 0.6, 0.6), (0.07, 0.9, 0.9)], [(0.08, 0.14, 0.35, 1)], fade: [(0, 1), (0.22, 0)])
    // The pack giving way, and the cards out of it.
    add("burst", [(0, 1, 0.6), (0.12, 0.5, 0.8), (0.18, 0.5, 0.9)], [(0.02, 0.45, 0.6, 0.7)], fade: [(0, 1), (0.47, 0)])
    // The repair's fight in a cloud, a fifth of a second of it: the room fires it again for as long as it goes on.
    add("rattle", [(0, 0.7, 0.5), (0.06, 0.45, 0.8), (0.13, 0.8, 0.25)])

    return out
}()
