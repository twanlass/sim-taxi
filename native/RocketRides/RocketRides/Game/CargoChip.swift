import Foundation
import simd

// game/cargochip.js: the HUD's picture of the load aboard (a 42 pt chip in the cargo dock). The
// web renders a second small scene into it; here it is the model: whether it shows, which load,
// its turn and bob, and the fly-in it makes from where the world's box faded out. Wall-clock time
// (it turns through a pause), handed in as `now` in milliseconds.

private let SIZE = 42.0
private let SPIN_MS = 2e4
private let BOB_MS = 4600.0
private let FLY_MS = 460.0
private let DRIFT_FRACTION = 0.26
private let CHIP_DRIFT_MAX = 120.0
private let START_SCALE = 0.45

final class CargoChip {
    struct Rect { var left: Double; var top: Double; var width: Double; var height: Double }
    /// The fly-in: from `translate(ox, oy) scale(START_SCALE)`, opacity 0, to its home at scale 1;
    /// opacity reaches 1 at 45%; `duration` ms on cubic-bezier(0.22, 1.12, 0.36, 1).
    struct Flight { var ox: Double; var oy: Double; var startScale = START_SCALE; var opaqueAt = 0.45; var duration = FLY_MS; var at: Double }

    /// The chip's box in viewport points (`getBoundingClientRect`), and whether the dock has
    /// wrapped it off its row (`away`: the chip is hidden by layout, so it cannot fly).
    var home: () -> (rect: Rect, away: Bool) = { (Rect(left: 0, top: 0, width: 0, height: 0), false) }
    var reducedMotion: () -> Bool = { false }
    let size = SIZE
    /// The picture's framing: an orthographic camera of half-height `fit`, looking at
    /// (0, centreY, 0) from 20 units along (-VIEW_DIR.x, VIEW_DIR.y, VIEW_DIR.z).
    let fit: Double
    let centreY: Double
    let view: SIMD3<Double>
    private let BOB: Double

    /// `is-on`.
    private(set) var carrying = false
    /// `is-flying`.
    private(set) var flying = false
    private(set) var kind = CARGO_KINDS[0]
    private(set) var flight: Flight? = nil
    /// The load's pose in the chip, written by `render`.
    private(set) var rotationY = 0.0
    private(set) var positionY = 0.0
    private var carryAt = 0.0
    private var spin: (from: Double, at: Double)? = nil

    init(data: OpeningData = .shared) {
        fit = 1.15 * data.CARGO_SCALE
        centreY = data.CARGO_CENTRE_Y
        view = SIMD3(-data.VIEW_DIR.x, data.VIEW_DIR.y, data.VIEW_DIR.z)
        BOB = 0.03 * data.CARGO_SCALE
    }

    /// Show or hide the chip outright, with no flight (a delivery puts it down).
    func setCarrying(_ on: Bool, _ kind: String? = nil, now: Double) {
        if let kind, CARGO_KINDS.contains(kind) { self.kind = kind }
        if on == carrying { return }
        carrying = on
        carryAt = now
        if !on {
            spin = nil
            flight = nil
            rotationY = 0
            positionY = 0
            flying = false
        }
    }
    /// Bring the load in from (x, y), viewport points: where the world's copy was when it faded out
    /// (the `loaded` event's point, projected). `yaw`: the facing it had spun to.
    func flyIn(x: Double, y: Double, yaw: Double = 0, kind: String? = nil, now: Double) {
        if let kind, CARGO_KINDS.contains(kind) { self.kind = kind }
        if carrying { return }
        carrying = true
        carryAt = now
        flight = nil
        let (home, away) = self.home()
        let canFly = home.width > 0 && !away && x.isFinite && y.isFinite && !reducedMotion()
        flying = canFly
        if !canFly { return }
        let dx = x - (home.left + home.width / 2)
        let dy = y - (home.top + home.height / 2)
        let h = hypot(dx, dy)
        let reach = min(DRIFT_FRACTION, CHIP_DRIFT_MAX / (h != 0 ? h : 1))
        flight = Flight(ox: dx * reach, oy: dy * reach, at: now)
        let QUARTER = Double.pi / 2
        let settled = -yaw - jsRound(-yaw / QUARTER) * QUARTER
        spin = (settled, now)
    }
    /// main.js L10303, every frame.
    func render(now: Double) {
        if !carrying { return }
        if let f = flight, now - f.at >= f.duration {
            // The web's `flight.onfinish`.
            flying = false
            spin = nil
            flight = nil
        }
        if reducedMotion() {
            rotationY = 0
            positionY = 0
        } else {
            let t = now - carryAt
            rotationY = t / SPIN_MS * Double.pi * 2
            positionY = sin(t / BOB_MS * Double.pi * 2) * BOB
        }
        if let spin {
            let t = min(1, (now - spin.at) / FLY_MS)
            rotationY += spin.from * pow(1 - t, 3)
        }
    }
}
