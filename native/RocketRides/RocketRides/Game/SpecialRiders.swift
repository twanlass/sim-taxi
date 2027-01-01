import Foundation

// game/specialriders.js: the special riders, who ask for a different way of driving and wear a glyph
// (Game/RiderGlyph.swift) where an ordinary rider wears the pie.
//
//   group   2 or 3 friends on one kerb. One stop pays 1.5x or 3x (`partyMult`), each counts toward the shift's quota.
//   thrill  shouts a move and keeps the drop-off to themselves until it lands, then tips double.
//   celeb   two black cars of photographers come after the taxi (Game/Paparazzi.swift); lose them
//           and they tip half as much again on top of the fare.
//
// Arcade's timed shifts only, in the shifts the plan gives them (Game/Waves.swift `ShiftPlan`), never two
// on the board, never the same kind twice running and all three before one comes round again, off a stream of their own so handing them out moves nobody else's spawn.
// `-special group|thrill|celeb` forces a kind from shift 1 (the web's `?special=`), and `-special off`
// or `-specialriders classic` turns them off.

enum SpecialKind: String, CaseIterable { case group, thrill, celeb }

let SPECIAL_FROM_SHIFT = ShiftPlan.firstShift(.vips)
/// Seconds into a shift before its special rider may turn up.
let SPECIAL_AFTER = 15.0
/// Special riders shift `n` hands out at most (`ShiftPlan`): the next only once the last is off the board.
func perShift(_ shift: Int) -> Int { ShiftPlan.planned(.vips, shift) }

/// palette.js `specialGroup2`, `specialGroup3`, `specialThrill`, `specialCeleb`, `paparazziBody`, `paparazziFlash`.
enum SpecialPalette {
    static let group2 = "#1DBE94", group3 = "#3D7BFF", thrill = "#FF3D9A", celeb = "#FFB020", pay = "#FFFFFF"
    static let paparazziBody = "#1C1E23", paparazziFlash = "#F2F6FF"
}

/// The mark over a special rider: which glyph, and the fixed hue it and their disc wear. `plain` is one
/// a robo-taxi can be after, whose hue gives way to its claim: an ordinary rider's head, or a group's.
struct SpecialMark: Equatable { let glyph: String; let colour: String; var plain = false }
/// `PLAIN_MARK`: an ordinary rider in a timed shift, where nobody has a clock for a pie to tell. It
/// wears the fresh clock's green. `-riderpin classic` keeps the pie.
let PLAIN_MARK = SpecialMark(glyph: "group1", colour: fareColor(URGENCY_SEGMENTS), plain: true)
let PLAIN_HEADS = UserDefaults.standard.string(forKey: "riderpin") != "classic"
func markOf(_ fare: Fare) -> SpecialMark? {
    switch fare.special {
    case .group: return SpecialMark(glyph: "group\(fare.party)", colour: fare.party > 2 ? SpecialPalette.group3 : SpecialPalette.group2, plain: true)
    case .thrill: return SpecialMark(glyph: "thrill", colour: SpecialPalette.thrill)
    case .celeb: return SpecialMark(glyph: "celeb", colour: SpecialPalette.celeb)
    case nil: return nil
    }
}

let PARTY_SIZES = [2, 3]
/// How far a friend stands from the leader, along one of the corner's two kerbs.
let PARTY_SPACING = 1.8
/// What a group's stop pays as a multiple of the trip's price (specialriders.js `partyMult`).
/// `-grouppay classic` is a fare a seat, paid in one lump sum.
let GROUP_PAY_CLASSIC = UserDefaults.standard.string(forKey: "grouppay") == "classic"
func partyMult(_ party: Int) -> Double { GROUP_PAY_CLASSIC ? Double(party) : [2: 1.5, 3: 3][party] ?? Double(party) }
func partyPay(_ value: Double, _ party: Int) -> Double { (value * partyMult(party)).rounded() }

/// A move a thrill seeker asks for: the keys that satisfy it, what they shout, how many it takes, and
/// whether it is only asked for while the taxi wears the Chromies.
struct ThrillMove { let key: String; let ask: String; let accepts: [String]; var need = 1; var chromies = false }
/// How many things a thrill seeker wants smashed (ShellWire `smashed` says what counts).
let THRILL_SMASHES = 3
let THRILL_MOVES = [
    ThrillMove(key: "drift", ask: "Drift for me!", accepts: ["drift"], chromies: true),
    ThrillMove(key: "launch", ask: "Show me a Big Air!", accepts: ["launch", "megaair"]),
    ThrillMove(key: "smash", ask: "Smash \(THRILL_SMASHES) things!", accepts: ["smash"], need: THRILL_SMASHES),
]
/// The tip for landing it, as a multiple of the trip's price.
let THRILL_TIP = 2.0
/// Seconds aboard before they give up and name the drop-off anyway, untipped.
let THRILL_PATIENCE = 40.0
/// The celebrity's tip for losing the photographers, as a share of the fare.
let CELEB_TIP = 1.5

/// The spawn policy: `createSpecialRiders`.
final class SpecialRiders {
    struct State { var shift = 0, given = 0; var last: SpecialKind? = nil; var dealt: [SpecialKind] = [] }
    private(set) var state = State()
    private let rng: Rng
    private let forced: SpecialKind?
    private let off: Bool

    static let arg = UserDefaults.standard.string(forKey: "special")
    static let argForced = arg.flatMap(SpecialKind.init(rawValue:))
    static let argOff = arg == "off" || UserDefaults.standard.string(forKey: "specialriders") == "classic"

    init(rng: Rng, forced: SpecialKind? = SpecialRiders.argForced, off: Bool = SpecialRiders.argOff) {
        self.rng = rng; self.forced = forced; self.off = off
    }
    /// The kind this spawn should be, or nil. `first` is the run's tutorial fare.
    func draw(wave: Waves?, first: Bool, board: [Fare]) -> SpecialKind? {
        guard !off, !first, let wave, wave.timed, let left = wave.state.shiftLeft else { return nil }
        if board.contains(where: { $0.special != nil }) { return nil }
        let shift = wave.state.wave
        if shift != state.shift { state.shift = shift; state.given = 0; state.dealt = [] }
        if forced == nil {
            if state.given >= perShift(shift) { return nil }
            if shiftClockFor(shift) - left < SPECIAL_AFTER { return nil }
        }
        let other = SpecialKind.allCases.filter { $0 != state.last }
        let fresh = other.filter { !state.dealt.contains($0) }
        let kind = forced ?? rng.pick(fresh.isEmpty ? other : fresh)
        state.dealt.append(kind)
        state.given += 1
        state.last = kind
        return kind
    }
    func partySize() -> Int { rng.pick(PARTY_SIZES) }
    func thrillMove(chromies: Bool) -> ThrillMove { rng.pick(THRILL_MOVES.filter { chromies || !$0.chromies }) }
    func reset() { state = State() }
}

/// Seconds between one of a group and the next out of a rammed robo-taxi.
private let SPILL_GAP = 0.16

/// The leader's friends on one fare slot (`createParty`): up to two more figures under the pin's
/// post. Each plays the leader's own pose with its offset along the kerb taken out, so a friend runs
/// to the same door from where they stand. FaresPose.swift draws them on copies of the slot's figure.
final class FareParty {
    final class Friend {
        let figure = FarePerson()
        var visible = false
        var dx = 0.0, dz = 0.0
    }
    private(set) var friends: [Friend] = []
    private(set) var count = 0
    private var out: ArraySlice<Friend> { friends.prefix(count) }
    /// Who each of them is.
    var looks: [PersonLook] { out.compactMap { $0.figure.lookNow } }

    /// `n` friends at a kerb corner; `sx`, `sz` are the signs of its offset from the junction. The
    /// first steps along one kerb, the second along the other. `look` says who each of them is; left
    /// out, they are who they were.
    func show(_ n: Int, _ sx: Double, _ sz: Double, _ look: (() -> PersonLook)? = nil) {
        while friends.count < n { friends.append(Friend()) }
        count = n
        for (k, f) in friends.enumerated() {
            f.visible = k < n
            if !f.visible { continue }
            f.dx = k == 0 ? sx * PARTY_SPACING : 0
            f.dz = k == 0 ? 0 : sz * PARTY_SPACING
            if let look { f.figure.setLook(look()) }
            f.figure.rest()
            f.figure.setLuggage(nil)
        }
    }
    func hide() {
        count = 0
        for f in friends { f.visible = false; f.figure.rest() }
    }
    func wave(_ elapsed: Double) { for (k, f) in out.enumerated() { f.figure.wave(elapsed + 0.37 * Double(k + 1)) } }
    func highlight(_ glow: Double) { for f in out { f.figure.highlight(glow) } }
    func board(_ t: Double, _ rx: Double, _ rz: Double, _ ix: Double, _ iz: Double) {
        for f in out { f.figure.board(t, rx - f.dx, rz - f.dz, ix - f.dx, iz - f.dz) }
    }
    func exit(_ t: Double, _ dx: Double, _ dz: Double) { for f in out { f.figure.exit(t, dx - f.dx, dz - f.dz) } }
    /// Knocked out of a robo-taxi with the leader (Game/SpillRun.swift), one popping out after the next.
    func spill(_ t: Double, _ dx: Double, _ dz: Double) {
        for (k, f) in out.enumerated() {
            let at = t - SPILL_GAP * Double(k + 1)
            f.visible = at > 0
            if at > 0 { poseSpill(f.figure, at, dx - f.dx, dz - f.dz) }
        }
    }
    /// Seconds until the last of them is on the kerb.
    func spillSeconds(_ dx: Double, _ dz: Double) -> Double {
        out.enumerated().reduce(0) { max($0, SPILL_GAP * Double($1.offset + 1) + spillRunSeconds(dx - $1.element.dx, dz - $1.element.dz)) }
    }
    func rest() { for f in friends { f.figure.rest() } }
}
