import Foundation

// game/shiftclock.js and the rules of game/shiftmeter.js: the alarm clock a shift's last ten seconds
// turn into, and what the timer is showing before that. The clock is a
// flipbook (assets/hud/shiftclock.webp, tools/shiftclock.mjs); this is where each cell of it is and the
// pose for a number of seconds left, and UI/ShiftMeterView.swift draws it.

enum ShiftMeter {
    /// `-shiftclock classic` (`?shiftclock=classic`): the notched bar with the mini taxi.
    static let on = UserDefaults.standard.string(forKey: "shiftclock") != "classic"
    /// When a shift still short of its quota warns. About one drop-off's drive at Loco.
    static let WARN_SECS = 20.0
    /// How long the number shakes before the clock bursts out of it.
    static let LOOSEN_SECS = 0.45
    /// The strip in points, and the checkers' size before they are fitted between the ticks.
    static let TRACK_W = 164.0
    static let SQUARE = 8.0

    enum Mood { case none, calm, warn, alarm, made }
    /// `left` nil is no timer.
    static func mood(_ left: Double?, _ done: Int, _ quota: Int) -> Mood {
        guard let left else { return .none }
        if done >= quota { return .made }
        return left <= ShiftClock.ALARM_SECS ? .alarm : left <= WARN_SECS ? .warn : .calm
    }
    /// `clockUp`: the 3D clock stands in for the number, every shift's last seconds, quota in or not.
    static func clockUp(_ left: Double?) -> Bool { left.map { $0 <= ShiftClock.ALARM_SECS } ?? false }
    /// `looseness`: how far the number has shaken loose, 0 to 1, just before the clock takes its place.
    static func looseness(_ left: Double) -> Double {
        clockUp(left) ? 0 : max(0, 1 - (left - ShiftClock.ALARM_SECS) / LOOSEN_SECS)
    }
    /// A checker's width: whole pairs between two ticks, so every fare's stretch of the strip looks the same.
    static func checkerWidth(_ quota: Int) -> Double {
        let fare = TRACK_W / Double(max(1, quota))
        return fare / (2 * max(1, (fare / SQUARE / 2).rounded()))
    }
}

enum ShiftClock {
    /// Seconds left at which the number turns into the clock.
    static let ALARM_SECS = 10.0
    /// ...and at which the rattle goes from most of each second to all of it.
    static let FRANTIC_SECS = 5.0

    // `CLOCK_SHEET`. Lengths are the model's own units: the case is `BODY_A` and `BODY_B`, half its width and height.
    static let CELL = 288, COLS = 8
    /// What a cell covers, and what its middle is above the case's.
    static let UNITS = 3.8, LIFT = 0.14
    static let PITCH = 0.12, FACE_Z = 0.43, REST = -0.42
    static let SWAY = 0.3, SWAY_FRAMES = 9, SPIN_FRAMES = 16
    static let BELL_X = 0.64, BELL_Y = 0.93, COIL_Y = 0.85, COIL_UP = 1.0
    /// `BODY`: the case's outline, a retro rounded rectangle: half its width and height, and how square.
    static let BODY_A = 1.24, BODY_B = 0.92, BODY_N = 3.3
    /// From the dial's middle to `inset` in from the case's edge, in the direction `a` clockwise from 12.
    static func reach(_ a: Double, _ inset: Double) -> Double {
        let across = pow(abs(sin(a) / (BODY_A - inset)), BODY_N)
        let up = pow(abs(cos(a) / (BODY_B - inset)), BODY_N)
        return pow(across + up, -1 / BODY_N)
    }
    /// The cells, in order: the sway with the hammer on either bell, the spin, then the pieces.
    static let SPIN = SWAY_FRAMES * 2
    static let CASE = SPIN + SPIN_FRAMES
    static let BELL_L = CASE + 1, BELL_R = CASE + 2, COIL = CASE + 3
    static let FRAMES = CASE + 4

    /// The clock's box in the HUD's points, which leaves room for the burst and the bells; points to a
    /// model unit; and how long the burst's rays last.
    static let BOX = 280.0, PX = 23.5, BURST_SECS = 0.45

    /// `clockDrop`: how far below the number's middle the clock's sits. It hangs from the top of the screen,
    /// so the bigger it is the lower it goes, and the bells stay on it.
    static func drop(_ scale: Double) -> Double { PX * (0.62 + 1.62 * (scale - 1)) }

    struct Pose {
        var roll = 0.0, x = 0.0, y = 0.0, scale = 1.0, yaw = REST, spin = 0.0
        /// The bell the hammer is on, -1 or 1.
        var buzz = 0.0
        /// Seconds since it sprang open; 0 while it is whole.
        var open = 0.0
    }

    /// The pose with `left` seconds to go, or `over` seconds after the buzzer.
    static func pose(_ left: Double, over: Double = 0, still: Bool = false) -> Pose {
        if still { return Pose(scale: 1.14, buzz: 1) }
        if left <= 0 {
            let fall = 1 - exp(-6 * over)
            return Pose(roll: -0.157 * fall, y: 12 * fall, scale: 1 + 0.35 * exp(-5 * over), open: max(1e-3, over))
        }
        let w = left * 2 * .pi
        let p = left.rounded(.up) - left
        var pose = Pose()
        var sway = 1.0
        if left > FRANTIC_SECS {
            // Rattles for the first two thirds of each second, then a breath.
            let e = p < 0.62 ? 1 : 0.15
            pose.roll = 0.14 * e * sin(w * 9)
            pose.x = 1.6 * e * sin(w * 7.3)
            pose.y = -3.2 * e * abs(sin(w * 4.5))
            pose.scale = 1.14
            sway = e
        } else {
            pose.roll = 0.21 * sin(w * 10)
            pose.x = 3.4 * sin(w * 6.1)
            pose.y = -6.4 * abs(sin(w * 4))
            pose.scale = 1.28 + 0.1 * exp(-6 * p)
        }
        // In: out of nothing in a tenth of a second, held at a size that catches the eye, then dropped into place.
        let age = max(0, ALARM_SECS - left)
        let held = age - 0.55
        let big = held < 0 ? 1.75 : 1 + 0.75 * exp(-9 * held) * cos(held * 11)
        pose.scale *= max(0.05, (1 - exp(-14 * age)) * big)
        pose.yaw = REST + SWAY * sway * sin(w * 3.7)
        pose.spin = -2 * .pi * exp(-10 * age)
        pose.buzz = sin(w * 11) < 0 ? -1 : 1
        return pose
    }

    /// The cell that shows a whole clock in `pose`, and the yaw it was shot at.
    static func frame(_ pose: Pose) -> (index: Int, yaw: Double) {
        if pose.spin < -SWAY {
            let i = Int((-pose.spin / (2 * .pi) * Double(SPIN_FRAMES)).rounded()) % SPIN_FRAMES
            return (SPIN + i, REST - Double(i) / Double(SPIN_FRAMES) * 2 * .pi)
        }
        let f = max(0, min(1, (pose.yaw - (REST - SWAY)) / (2 * SWAY)))
        let i = Int((f * Double(SWAY_FRAMES - 1)).rounded())
        return (2 * i + (pose.buzz > 0 ? 1 : 0), REST - SWAY + 2 * SWAY * Double(i) / Double(SWAY_FRAMES - 1))
    }

    /// A point on the clock's face to the picture: `[a, b, c, d, tx, ty]`, y down, in model units. The
    /// sheet's camera is orthographic, so a turned face is exactly this of a flat one.
    static func faceMatrix(_ yaw: Double) -> [Double] {
        [cos(yaw), -sin(yaw) * sin(PITCH), 0, cos(PITCH), FACE_Z * sin(yaw), FACE_Z * cos(yaw) * sin(PITCH)]
    }
}
