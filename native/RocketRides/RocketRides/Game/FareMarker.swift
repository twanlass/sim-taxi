import Foundation

// game/faremarker.js: the crystal over a rider's head (a pie of eight slices that drains with the
// fare's clock) and the disc on the kerb under them. One marker per slot, pooled. This file is the
// animation state: where the crystal is, its bob, the level-change kick, the slice knock, the
// select pop, the refusal shake, the hand-off flight to the taxi's roof and the step back behind
// the fare in the car. `pose(kit:)` in FaresPose.swift writes it to the kit's nodes; what the web
// does in a shader or a material (the fill, the colour, the emissive levels) is kept as a value
// here and marked `// LOOK:`.

/// geometry/diamond.js and questionmark.js: what the marker needs of them.
enum Diamond {
    static var DIAMOND_HALF_H = 0.8381569981575012   // `tippedHalfHeight()`, from Data/fares.json
    static var MARKER_CLEARANCE = 0.8
    static let BOUNCE_HEIGHT = 0.45
    static let BOUNCE_RATE = 3.4
    static func bounceOffset(_ t: Double) -> Double { abs(sin(t * BOUNCE_RATE)) * BOUNCE_HEIGHT }
    static let KICK_TIME = 0.36
    static let KICK_SCALE = 0.1
    static let KICK_HOP = 0.55
    static func kickEnvelope(_ t: Double) -> Double {
        if !(t >= 0) || t >= KICK_TIME { return 0 }
        return sin(Double.pi * pow(t / KICK_TIME, 0.65))
    }
    static let PIE_SLICES = 8
    static let EMISSIVE = 0.35
    static let HIGHLIGHT_EMISSIVE = 1.05
    private static let PIE_STARTER_SLIVER = 1.0 / 16
    /// What the pie draws for a fill: whole slices, except the last one, which drains smoothly.
    static func pieShown(_ fill: Double) -> Double {
        let whole = (fill * Double(PIE_SLICES) - 1e-6).rounded(.up) / Double(PIE_SLICES)
        return min(whole <= 1 / Double(PIE_SLICES) ? fill : whole, 1 - PIE_STARTER_SLIVER)
    }
    static var ROCK_ANGLE = 0.45     // radians either side, ~26°
    static var ROCK_RATE = 1.6       // radians of phase per second, ~4s a full swing
}

enum FareMarkerConsts {
    static var LIFT: Double { Diamond.DIAMOND_HALF_H + 4.7 + Diamond.MARKER_CLEARANCE }
    static var MARKER_BASE: Double { LIFT - Diamond.DIAMOND_HALF_H }
    static var CRYSTAL_TOP: Double { LIFT + Diamond.DIAMOND_HALF_H + Diamond.BOUNCE_HEIGHT }
    /// camera.js RIGHT and BILLBOARD, as three computes them (Data/fares.json).
    static var RIGHT = SIMD3<Double>(0.7071067811865475, 0, -0.7071067811865475)
    static var BILLBOARD = SIMD4<Double>(-0.26274799551257033, 0.3668812028914574, 0.10883378322765176, 0.8857295758003116)
}
private let TRANSFER_TIME = 0.65
private let TRANSFER_ARC = 1.6
private let PULSE_BELOW_S = 5.0
private let PULSE_HZ = 3.5
private let PULSE_AMPLITUDE = 0.15
private let SLICE_KNOCK = [0, 0.24, 0.17, 0.12, 0.08, 0.08, 0.08, 0.08]
func sliceKnockScale(_ left: Int) -> Double { left >= 0 && left < SLICE_KNOCK.count ? SLICE_KNOCK[left] : 0 }
private func slicesIn(_ fraction: Double) -> Int { max(0, Int((fraction * Double(Diamond.PIE_SLICES) - 1e-6).rounded(.up))) }
private let BACKGROUND_GLOW = 0.0
private let BACKGROUND_SCALE = 0.75   // of the crystal's size, fully backgrounded
private let BACKGROUND_EASE = 0.3
private let REFUSE_TIME = 0.34
private let REFUSE_HZ = 8.5
private let REFUSE_AMPLITUDE = 0.55

final class FareMarker {
    let phase: Double
    // --- what the web holds on its meshes -----------------------------------------------------
    /// The marker's group: the crystal's anchor (over the kerb, then over the taxi).
    var groupVisible = false
    var groupPosition = SIMD3<Double>(0, 0, 0)
    /// farepointers.js's edge pie grows or shrinks the whole marker on the frame edge (`group.scale`).
    var groupScale = 1.0
    /// How see-through the mark is for its rider's distance while it rides the edge, 0 solid.
    private(set) var fade = 0.0
    /// The crystal, local to the group.
    var meshVisible = true
    var meshPosition = SIMD3<Double>(0, 0, 0)
    var meshScale = 1.0
    /// The VIP's question mark, shown in the crystal's place.
    var mysteryVisible = false
    var mysteryPosition = SIMD3<Double>(0, 0, 0)
    var mysteryScale = 1.0
    var mysteryQuaternion = FareMarkerConsts.BILLBOARD
    /// A special rider's glyph (Game/RiderGlyph.swift), in the same place and pose as the question
    /// mark, or nil; and the fixed hue it and the disc wear, which locks both off the urgency scale.
    private(set) var glyph: String? = nil
    private var fixedHue: String? = nil
    /// The glyph is an ordinary rider's single head: its hue is fixed too, but gives way to a claim.
    private var plain = false
    /// The disc on the kerb.
    let ring: TargetRing
    // LOOK: material state. `color` is the crystal's colour and emissive (one hue at two strengths);
    // `fill` drives the pie's `uFill = (1 - pieShown(fill)) * 2π`; `highlight` 0..1 lerps
    // emissiveIntensity EMISSIVE..HIGHLIGHT_EMISSIVE on the crystal and the question mark;
    // `emissiveScale` is `setEmissiveScale` on the crystal group and the ring (the bloom's share).
    private(set) var color: String
    private(set) var fill = 1.0
    private(set) var highlight = 0.0
    private(set) var emissiveScale = 1.0
    var uFill: Double { (1 - Diamond.pieShown(fill)) * 2 * Double.pi }

    private var anchor = SIMD3<Double>(0, 0, 0)
    private var from = SIMD3<Double>(0, 0, 0)
    /// The edge pie's offset off the anchor (farepointers.js `edgePie`, faremarker.js `shift`):
    /// zero whenever the rider is in view, and always zero once they are aboard.
    private var shift = SIMD3<Double>(0, 0, 0)
    private var level = URGENCY_SEGMENTS
    private var vipMarked = false
    private var claimed = false
    private var kickAt: Double? = nil
    private var kickPending = false
    private var popAt: Double? = nil
    private var popPending = false
    private var transferAt: Double? = nil
    private var transferPending = false
    private var refuseAt: Double? = nil
    private var refusePending = false
    private var slices: Int? = Diamond.PIE_SLICES
    private var knockAt: Double? = nil
    private var knockPending = false
    private var knockScale = 0.0
    private var knocks = 0
    private var bg = 0.0
    private var bgTarget = 0.0
    private var lastElapsed: Double? = nil

    init(phase: Double = 0) {
        self.phase = phase
        color = fareColor(URGENCY_SEGMENTS)
        ring = TargetRing(fareColor(URGENCY_SEGMENTS))
        ring.visible = false
    }

    private func poseMystery(_ elapsed: Double) {
        if !mysteryVisible && glyph == nil { return }
        mysteryPosition = meshPosition
        mysteryScale = meshScale
        func times(_ a: SIMD4<Double>, _ b: SIMD4<Double>) -> SIMD4<Double> {
            SIMD4(a.x * b.w + a.w * b.x + a.y * b.z - a.z * b.y,
                  a.y * b.w + a.w * b.y + a.z * b.x - a.x * b.z,
                  a.z * b.w + a.w * b.z + a.x * b.y - a.y * b.x,
                  a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z)
        }
        if glyph != nil {
            // The step-back stills it, as it does the bob.
            let still = 1 - bg
            let at = (elapsed + phase) * RiderGlyph.TURN_RATE
            let trail = sin(at - RiderGlyph.TURN_TRAIL) * still
            let yaw = sin(at) * RiderGlyph.TURN_ANGLE * still / 2, roll = -trail * RiderGlyph.TURN_LEAN / 2
            // BILLBOARD * rotZ(roll) * rotY(yaw), the web's Euler 'ZYX'.
            mysteryQuaternion = times(FareMarkerConsts.BILLBOARD,
                                      times(SIMD4(0, 0, sin(roll), cos(roll)), SIMD4(0, sin(yaw), 0, cos(yaw))))
            mysteryPosition += FareMarkerConsts.RIGHT * (trail * RiderGlyph.TURN_SWAY)
            return
        }
        // rock.setFromAxisAngle(WORLD_Y, a); quaternion = rock * BILLBOARD
        let half = sin((elapsed + phase) * Diamond.ROCK_RATE) * Diamond.ROCK_ANGLE / 2
        let a = SIMD4<Double>(0, sin(half), 0, cos(half))
        mysteryQuaternion = times(a, FareMarkerConsts.BILLBOARD)
    }
    /// How far off its resting height the mark hangs: a glyph floats, the pie and the question mark bounce.
    private func hover(_ t: Double) -> Double { glyph != nil ? RiderGlyph.float(t) : Diamond.bounceOffset(t) }
    private func applyBackground() {
        ring.setAway(bg)
        emissiveScale = 1 + (BACKGROUND_GLOW - 1) * bg
    }
    private func setDiamondFill(_ fraction: Double) { fill = max(0, min(1, fraction)) }

    func setUrgency(_ next: Int) {
        if next == level { return }
        level = next
        if vipMarked || fixedHue != nil { return }
        let colour = fareColor(next)
        if !claimed {
            color = colour
            ring.setColor(colour)
        }
        kickPending = true
    }
    func setFill(_ fraction: Double) {
        if vipMarked || fixedHue != nil { return }
        setDiamondFill(fraction)
        let now = slicesIn(fraction)
        // SLICE_PULSE is on by default (the pie); prefers-reduced-motion is the OS's to answer.
        if let s = slices, now < s, now > 0, !FareMarker.reducedMotion() {
            knockPending = true
            knockScale = sliceKnockScale(now)
            knocks += 1
        }
        slices = now
    }
    /// `window.matchMedia('(prefers-reduced-motion: reduce)')`: the app sets this from UIAccessibility.
    static var reducedMotion: () -> Bool = { false }

    func ringLeaving() -> Bool { ring.isLeaving() }
    /// A robo-taxi has (or no longer has) this rider locked: the disc and the pie go cyan.
    func setClaimed(_ on: Bool) {
        if on == claimed || vipMarked || (fixedHue != nil && !plain) { return }
        claimed = on
        let colour = on ? UrgencyPalette.roboGlow : fixedHue ?? fareColor(level)
        ring.setColor(colour)
        color = colour
    }
    func settleRing() { ring.settle() }
    func isVip() -> Bool { vipMarked }
    func getFill() -> Double { fill }
    /// Whether anything stands over the rider: false for the bank's, who waits under the HUD's "!".
    func hasIcon() -> Bool { meshVisible || mysteryVisible || glyph != nil }
    func isKicking() -> Bool { kickPending || kickAt != nil }
    func isKnocking() -> Bool { knockPending || knockAt != nil }
    /// Slices left on the pie, and how many knocks it has given (the off-screen arrow reads both).
    func slicesLeft() -> Int { slices ?? Diamond.PIE_SLICES }
    func knockCount() -> Int { knocks }
    func isPopping() -> Bool { popPending || popAt != nil }
    /// The player has just picked this fare: swell and settle back. Scale only, deliberately.
    func pop() { popPending = true }
    func isTransferring() -> Bool { transferPending || transferAt != nil }
    /// Step this fare's mark back behind the one in the car, or bring it forward again. A state,
    /// pushed every frame by the fare loop.
    func setBackgrounded(_ on: Bool) { bgTarget = on ? 1 : 0 }
    func getBackgrounded() -> Double { bg }
    /// The player tapped this rider while carrying someone: shake the crystal.
    func refuse() { refusePending = true }

    /// Show the marker over a rider who has just appeared, at their kerb corner. Pooled, so every
    /// animation a previous fare left running is cleared here.
    func showAt(_ nextLevel: Int, _ x: Double, _ z: Double, _ vip: Bool = false, _ backgrounded: Bool = false, _ quest: Bool = false, _ special: SpecialMark? = nil) {
        level = nextLevel
        vipMarked = vip
        claimed = false
        fixedHue = special?.colour
        plain = special?.plain ?? false
        glyph = special?.glyph
        let openColour = fixedHue ?? fareColor(nextLevel, vip)
        color = openColour
        ring.setColor(openColour)
        meshVisible = !vip && !quest && glyph == nil
        mysteryVisible = vip
        setDiamondFill(1)
        kickAt = nil
        kickPending = false
        slices = nil
        knockAt = nil
        knockPending = false
        popAt = nil
        popPending = false
        highlight = 0
        transferAt = nil
        transferPending = false
        refuseAt = nil
        refusePending = false
        bgTarget = backgrounded ? 1 : 0
        bg = bgTarget
        applyBackground()
        lastElapsed = nil
        anchor = SIMD3(x, FareMarkerConsts.LIFT, z)
        shift = .zero
        groupScale = 1
        fade = 0
        groupPosition = anchor
        ring.position = SIMD3(x, FareConsts.KERB_H + RING_Y, z)
        ring.appear()
        meshScale = 1 + (BACKGROUND_SCALE - 1) * bg
        meshPosition = SIMD3(0, hover(phase) * (1 - bg), 0)
        poseMystery(0)
        groupVisible = true
    }
    /// The crystal's resting point over its corner, before any edge shift.
    func anchorPoint() -> SIMD3<Double> { anchor }
    /// faremarker.js `setShift`: slide the crystal off its anchor (the edge pie), applied at once as
    /// well as on every `update`; ignored mid-transfer.
    func setShift(_ offset: SIMD3<Double>, scale: Double = 1, fade: Double = 0) {
        if transferAt != nil || transferPending { return }
        self.fade = fade
        shift = offset
        groupScale = scale
        groupPosition = anchor + shift
    }

    /// The rider is in: fly to wherever `update` is aiming from now on.
    func beginTransfer() {
        transferPending = true
        shift = .zero
        groupScale = 1
        fade = 0
        if !mysteryVisible && glyph == nil { meshVisible = true }
        ring.vanish()
    }
    func hide() {
        groupVisible = false
        shift = .zero
        groupScale = 1
        fade = 0
        refuseAt = nil
        refusePending = false
        lastElapsed = nil
        ring.hideNow()
        transferAt = nil
        transferPending = false
    }
    /// - Parameters:
    ///   - elapsed: sim time, which every animation here is a function of
    ///   - target: what to hover over: nil while the rider waits (their kerb corner), the taxi once aboard
    ///   - secondsLeft: on the fare's clock, for the panic pulse
    ///   - headroom: the taxi's, while it is a beach ball five units tall (Game/Airbag.swift)
    func update(_ elapsed: Double, _ target: XZ? = nil, _ secondsLeft: Double = .infinity, headroom: Double = 0) {
        if !groupVisible { return }
        let dt = lastElapsed == nil ? 0 : max(0, elapsed - lastElapsed!)
        lastElapsed = elapsed
        if bg != bgTarget {
            let step = dt / BACKGROUND_EASE
            bg = bgTarget > bg ? min(bgTarget, bg + step) : max(bgTarget, bg - step)
        }
        applyBackground()
        if ring.visible { ring.update(elapsed) }
        if let target { anchor = SIMD3(target.x, FareMarkerConsts.LIFT + headroom, target.z) }
        if transferPending {
            from = groupPosition
            transferAt = elapsed
            transferPending = false
        }
        if let at = transferAt {
            let t = min(1, (elapsed - at) / TRANSFER_TIME)
            let eased = 1 - pow(1 - t, 3)
            // lerpVectors: v1 + (v2 - v1) * alpha, per component
            groupPosition = SIMD3(from.x + (anchor.x - from.x) * eased, from.y + (anchor.y - from.y) * eased, from.z + (anchor.z - from.z) * eased)
            groupPosition.y += sin(eased * Double.pi) * TRANSFER_ARC
            if t >= 1 { transferAt = nil }
        } else {
            groupPosition = anchor + shift
        }
        if kickPending {
            kickAt = elapsed
            kickPending = false
        }
        var kick = 0.0
        if let at = kickAt {
            let since = elapsed - at
            if since >= Diamond.KICK_TIME { kickAt = nil } else { kick = Diamond.kickEnvelope(since) }
        }
        if knockPending {
            knockAt = elapsed
            knockPending = false
        }
        var knock = 0.0
        if let at = knockAt {
            let since = elapsed - at
            if since >= Diamond.KICK_TIME { knockAt = nil } else { knock = Diamond.kickEnvelope(since) * knockScale }
        }
        if popPending {
            popAt = elapsed
            popPending = false
        }
        var pop = 0.0
        var glow = 0.0
        if let at = popAt {
            let since = elapsed - at
            if since >= POP_TIME { popAt = nil }
            else {
                pop = popEnvelope(since)
                glow = popHighlight(since)
            }
        }
        highlight = glow
        if refusePending {
            refuseAt = elapsed
            refusePending = false
        }
        var shake = 0.0
        if let at = refuseAt {
            let since = elapsed - at
            if since >= REFUSE_TIME { refuseAt = nil }
            else { shake = sin(since * REFUSE_HZ * Double.pi * 2) * REFUSE_AMPLITUDE * (1 - since / REFUSE_TIME) }
        }
        let pulse = secondsLeft <= PULSE_BELOW_S ? PULSE_AMPLITUDE * (0.5 + 0.5 * sin(elapsed * PULSE_HZ * Double.pi * 2)) : 0
        meshPosition = SIMD3(
            FareMarkerConsts.RIGHT.x * shake,
            hover(elapsed + phase) * (1 - bg) + kick * Diamond.KICK_HOP,
            FareMarkerConsts.RIGHT.z * shake)
        let knockOrKick = max(kick * Diamond.KICK_SCALE, knock)
        meshScale = (1 + knockOrKick + pulse + pop * POP_SCALE_DIAMOND) * (1 + (BACKGROUND_SCALE - 1) * bg)
        poseMystery(elapsed)
    }
}
