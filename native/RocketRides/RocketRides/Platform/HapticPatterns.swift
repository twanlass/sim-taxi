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

/// The events `tap` answers. A typo is a trap here rather than silence on the phone, which is the
/// worst possible failure for a feature whose only symptom is a feeling.
let HAPTIC_EVENTS: Set<String> = ["pick", "grab", "snap", "brake", "loco", "parcel-in", "parcel-out",
                                  "burger", "bump", "scrape", "dry",
                                  "drift", "drift-kick", "uturn", "overtake", "perfect", "perfect-lost"]

/// The combo moments, which have patterns (`COMBO_HAPTICS`).
let COMBO_HAPTIC_EVENTS: Set<String> = ["drift", "drift-kick", "uturn", "overtake", "perfect", "perfect-lost"]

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
]

/// The knock a combo falls back to on a phone with no Core Haptics, so it is still felt.
func comboFallback(_ event: String) -> HapticKnock {
    switch event {
    case "perfect": return .success
    case "perfect-lost": return .error
    case "overtake": return .medium(nil)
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

/// The combo patterns (ComboHaptics.swift). **The envelopes are timed off the game's own constants**,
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

    return out
}()
