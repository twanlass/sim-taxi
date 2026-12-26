import Foundation
import simd

// game/farepointers.js: the arrows at the screen edge that point at what is off it. With a rider
// aboard there is one, at the drop-off; otherwise one per waiting rider, each a pin with the
// rider's clock in it as a pie. The web draws DOM elements; this is the model: for each arrow,
// whether it shows, where on the edge, which way it points, its colour, its pie and its knocks.

private let EDGE_MARGIN = 36.0
/// farepointers.js `RIDER_SEEN_INSET`: a waiting rider counts as on screen once their disc is this far inside the frame.
private let RIDER_SEEN_INSET = 16.0
private let PIN_PIE_R = 5.7
private let NUDGE_PHASE_STEP = 1.3 * 0.618
let FARE_POINTER_KNOCK_MS = 360.0
let FARE_POINTER_KNOCK_PEAK_AT = 0.3

/// The pin's pie as an SVG path: `slices` of `total` from twelve o'clock, clockwise.
func pieWedge(_ slices: Int, _ total: Int = Diamond.PIE_SLICES, _ r: Double = PIN_PIE_R) -> String {
    if slices <= 0 { return "" }
    let rs = jsNumber(r)
    if slices >= total { return "M0 \(jsNumber(-r)) A\(rs) \(rs) 0 1 1 0 \(rs) A\(rs) \(rs) 0 1 1 0 \(jsNumber(-r)) Z" }
    let a = Double(slices) / Double(total) * 2 * Double.pi
    let x = String(format: "%.3f", r * sin(a))
    let y = String(format: "%.3f", -r * cos(a))
    return "M0 0 L0 \(jsNumber(-r)) A\(rs) \(rs) 0 \(Double(slices) / Double(total) > 0.5 ? 1 : 0) 1 \(x) \(y) Z"
}

final class FarePointerModel {
    final class Arrow {
        /// Not drawn: the mark is on screen, or the slot is unused.
        fileprivate(set) var hidden = true
        /// The arrow's centre, in viewport points, and the way it points (degrees, screen space,
        /// 0 = right, 90 = down). The pin's face counter-rotates by `-angleDeg` to stay upright.
        fileprivate(set) var px = 0.0, py = 0.0, angleDeg = 0.0
        /// The colour it is painted (the fare's urgency colour), as the fare system gives it.
        fileprivate(set) var painted: String? = nil
        /// `is-dropoff`: the plain arrow. Otherwise `pin`: the teardrop with the pie in it.
        fileprivate(set) var dropoff: Bool? = nil
        fileprivate(set) var pin = false
        /// Slices of the pie left (of PIE_SLICES), -1 before the first paint.
        fileprivate(set) var pie = -1
        /// The mark it points at, on the ground: a tap flies the camera here.
        fileprivate(set) var atX = 0.0, atZ = 0.0
        fileprivate(set) var aimed = false
        fileprivate var marker: FareMarker? = nil
        fileprivate var knocks = 0
        /// Bumped when the crystal under this arrow loses a slice: the arrow swells to `knockPeak`
        /// at FARE_POINTER_KNOCK_PEAK_AT of FARE_POINTER_KNOCK_MS and settles (ease-out).
        fileprivate(set) var knockEvents = 0
        fileprivate(set) var knockPeak = 1.0
        /// `--nudge-delay`: each arrow's idle nudge is out of phase with its neighbours', seconds.
        let nudgeDelay: Double
        init(_ index: Int) { nudgeDelay = -Double(index) * NUDGE_PHASE_STEP }
        var pieSlicePath: String { pieWedge(pie) }
    }

    /// A ground point to normalised device coordinates (three's `Vector3.project(camera)`).
    let project: (SIMD3<Double>) -> SIMD2<Double>
    /// main.js `cornerFor`: the kerb corner a junction's mark stands on.
    let pinLocation: (Int, Int) -> XZ
    var viewport: () -> (w: Double, h: Double)
    var safe: () -> SpeechInsets
    /// main.js `lookAtMark`: a tap on an arrow pans the camera to its mark.
    let onTap: ((Double, Double) -> Void)?
    let tappable: () -> Bool
    let edgeMargin: Double
    private(set) var arrows: [Arrow] = []
    /// `can-tap`: the arrows answer taps.
    private(set) var interactive = false

    init(project: @escaping (SIMD3<Double>) -> SIMD2<Double>, pinLocation: @escaping (Int, Int) -> XZ,
         viewport: @escaping () -> (w: Double, h: Double), safe: @escaping () -> SpeechInsets = { SpeechInsets() },
         onTap: ((Double, Double) -> Void)? = nil, tappable: @escaping () -> Bool = { false }, edgeMargin: Double = EDGE_MARGIN) {
        self.project = project; self.pinLocation = pinLocation; self.viewport = viewport; self.safe = safe
        self.onTap = onTap; self.tappable = tappable; self.edgeMargin = edgeMargin
    }

    private func arrowAt(_ index: Int) -> Arrow {
        while arrows.count <= index { arrows.append(Arrow(arrows.count)) }
        return arrows[index]
    }
    /// A tap on arrow `index` (the web's pointerup, when the finger has not slid TAP_SLOP = 8 px).
    func tap(_ index: Int) {
        guard index < arrows.count else { return }
        let arrow = arrows[index]
        if !interactive || arrow.hidden || !arrow.aimed { return }
        onTap?(arrow.atX, arrow.atZ)
    }

    private func aim(_ arrow: Arrow, _ world: XZ, _ color: String?, _ isDropoff: Bool) -> Bool {
        let (w, h) = viewport()
        let insets = safe()
        let projected = project(SIMD3(world.x, 0.1, world.z))
        let sx = (projected.x * 0.5 + 0.5) * w
        let sy = (-projected.y * 0.5 + 0.5) * h
        let minX = insets.left + edgeMargin
        let maxX = w - insets.right - edgeMargin
        let minY = insets.top + edgeMargin
        let maxY = h - insets.bottom - edgeMargin
        // A waiting rider is measured against the frame, not the band (`RIDER_SEEN_INSET`).
        let seenIn = isDropoff ? edgeMargin : RIDER_SEEN_INSET
        if sx >= insets.left + seenIn && sx <= w - insets.right - seenIn
            && sy >= insets.top + seenIn && sy <= h - insets.bottom - seenIn {
            arrow.hidden = true
            arrow.aimed = false
            return false
        }
        arrow.hidden = false
        arrow.atX = world.x
        arrow.atZ = world.z
        arrow.aimed = true
        if arrow.dropoff != isDropoff {
            arrow.dropoff = isDropoff
            let pin = !isDropoff
            if pin != arrow.pin {
                arrow.pin = pin
                arrow.pie = -1
            }
        }
        if let color, color != arrow.painted { arrow.painted = color }
        // Out along the ray from the middle of the frame to the mark, to the margin's rectangle.
        let cx = w / 2
        let cy = h / 2
        let dx = sx - cx
        let dy = sy - cy
        let reachX = dx > 0 ? maxX - cx : cx - minX
        let reachY = dy > 0 ? maxY - cy : cy - minY
        let scale = min(abs(dx) > 1e-3 ? reachX / abs(dx) : Double.infinity, abs(dy) > 1e-3 ? reachY / abs(dy) : Double.infinity)
        arrow.px = cx + dx * scale
        arrow.py = cy + dy * scale
        arrow.angleDeg = atan2(dy, dx) * 180 / Double.pi
        return true
    }
    private func hide(_ arrow: Arrow) {
        arrow.hidden = true
        arrow.aimed = false
        arrow.marker = nil
    }
    private func followKnocks(_ arrow: Arrow, _ fare: Fare?, _ onScreen: Bool) {
        guard onScreen, let marker = fare?.slot.marker else {
            arrow.marker = nil
            return
        }
        let count = marker.knockCount()
        if arrow.marker === marker && count > arrow.knocks {
            arrow.knockPeak = 1 + sliceKnockScale(marker.slicesLeft())
            arrow.knockEvents += 1
        }
        arrow.marker = marker
        arrow.knocks = count
    }
    private func paintPie(_ arrow: Arrow, _ fare: Fare?) {
        if !arrow.pin { return }
        let left = fare?.slot.marker.slicesLeft() ?? Diamond.PIE_SLICES
        if left == arrow.pie { return }
        arrow.pie = left
    }

    /// main.js L10325: `aboard` = `fares.carrying()`, `waiting` = `gameOver ? [] : fares.waitingAll()`,
    /// `colorOf` = the parcel colour when heading to a parcel, else `fares.colorOf`.
    func update(_ aboard: Fare?, _ waiting: [Fare] = [], _ colorOf: ((Fare) -> String)? = nil) {
        var slot = 0
        let canTap = onTap != nil && tappable()
        if canTap != interactive { interactive = canTap }
        // A thrill seeker who has not named their drop-off yet has no arrow to point, nor a robber still hot.
        if let aboard, aboard.stage == "riding", !aboard.veiled, !aboard.hot {
            let c = pinLocation(aboard.target.i, aboard.target.j)
            let arrow = arrowAt(slot)
            followKnocks(arrow, aboard, aim(arrow, c, colorOf?(aboard), true))
            slot += 1
            for i in slot..<arrows.count { hide(arrows[i]) }
            return
        }
        // Stable, by slot (JS `Array.sort` is).
        let kerb = waiting.enumerated().sorted { ($0.element.slot.index, $0.offset) < ($1.element.slot.index, $1.offset) }.map { $0.element }
        for fare in kerb {
            if fare.stage != "waiting" { continue }
            let c = fare.stand ?? pinLocation(fare.target.i, fare.target.j)
            let arrow = arrowAt(slot)
            let shown = aim(arrow, c, colorOf?(fare), false)
            if shown { paintPie(arrow, fare) }
            followKnocks(arrow, fare, shown)
            slot += 1
        }
        if slot < arrows.count { for i in slot..<arrows.count { hide(arrows[i]) } }
    }
}
