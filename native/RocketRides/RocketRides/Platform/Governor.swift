import Foundation

// game/governor.js and util/thermal.js.
//
// The resolution governor: steps the render scale down when frames start slipping, and back up
// once there is room again. "Pixel ratio" is the web's word; in the app it is the drawable's scale
// (`-scale`, points to pixels), and the two mean the same number.
//
// **Below Regular's own cap when hot (2026-12-05).** Regular draws at 1.7x, which is under the 2x
// floor below, so a cap under 2 steps to 0.875 and 0.75 of itself: 1.7 → 1.49 → 1.28. A phone perf
// round in the landscape Joystick view measured the frame as GPU-bound and fill-bound (3x drew in
// 31-36 ms where 1.7x held vsync), so pixels are the lever that moves live. Ultra keeps the 2x floor.
//
// **Ahead of the throttle (2026-12-05).** `heat()` turns the phone's thermal state into a *floor on
// the step*: fair holds at least the first step down, serious the second, critical the cheapest. An
// iPhone 16 Pro held 60 fps in every measured run until the state reached serious, 70-100 s in, and
// then fell to 35-45; a run that stayed fair averaged 56 fps against 46-48 for runs that went
// serious. So the point of stepping at fair is to shed heat *before* the frames slip, which the
// frame-time half can never do. Going hotter applies on the next judgement window; cooling has to
// hold for `HEAT_HOLD` before the floor lifts, because iOS can flick between nominal and fair and
// every flick would otherwise be two drawable reallocations.
//
// **The iPhone's Ultra is 2x, with one step to 1.75x** (2026-12-30, RenderQuality.swift `PHONE_ULTRA`):
// taken on late frames, or at serious heat. Fair leaves it at 2x (`easyAtFair`): the phone reaches fair
// in its first minutes, and 2x is what a player has been looking at from there on. The rest of this
// header is what the web does, and `-scale3x 1`.
//
// **Ultra never goes below 2x** (`MIN_RATIO`). Its floor was 1, and on a warm iPhone it walked
// Ultra's 3x down to 1.5x, softer than Regular's 2x. Ultra steps 3 → 2.625 → 2.25 → 2.
//
// Why it exists is a measurement, not a hunch. `?bench` on an iPhone (2026-10-10): the cool
// baseline held 59.4 fps with 1.3% of frames late on 3.1 ms of CPU; the same baseline four minutes
// later, on a warm phone, was 52 fps with **16.6%** late and 7.2 ms of CPU. Nothing in the scene
// had changed. The phone had throttled.
//
// **It is slow on purpose, in both directions.** A ratio change reallocates the drawable and every
// target behind it, which is itself a hitch, so a governor that hunts would cause the thing it is
// there to remove. Down needs a whole window of late frames; up needs half a minute of clean ones,
// and a step up that slips straight back doubles the wait before the next try.
//
// **What it cannot see.** The display caps the frame rate, so a phone holding 60 reports the same
// interval at 30% GPU load as at 95%: the governor reacts to throttling, it does not anticipate
// it. That is also why it never climbs *above* the cap.
//
// Pure logic: frame times and thermal states in, `setPixelRatio` calls out. tools/audiotrace diffs
// its steps against the web's for scripted runs.

final class Governor {
    /// Multipliers on the cap, cheapest last. Never below `MIN_RATIO`, or the cap if that is lower.
    private static let STEPS = [1, 0.875, 0.75, 0.625, 0.5]
    private static let MIN_RATIO = 2.0
    /// A cap under `MIN_RATIO` (Regular's 1.7x) may step this far below itself.
    static let LOW_CAP_FLOOR = 0.75
    /// Seconds per judgement window.
    private static let WINDOW = 2.0
    /// A frame this many vsyncs long is late.
    private static let LATE_VSYNCS = 1.5
    static let VSYNC_MS = 1000.0 / 60
    /// Late fraction over one window that steps down. Above the cool baseline's 1.3%, under the hot one's 16.6%.
    private static let DOWN_AT = 0.08
    /// Late fraction a window has to stay under to count toward stepping up.
    private static let CLEAN_BELOW = 0.02
    /// Seconds of clean windows before trying a step up, and its ceiling after repeated failures.
    private static let UP_AFTER = 30.0
    private static let UP_AFTER_MAX = 240.0
    /// Seconds after any change in which a slip counts as that change failing.
    private static let PROBATION = 10.0
    /// Step each thermal state holds at least, before the floor clamps it. Critical takes the cheapest.
    private static let HEAT_STEP: [String: Double] = ["nominal": 0, "fair": 1, "serious": 2, "critical": .infinity]
    /// Seconds a cooler thermal state has to hold before the floor it set lifts.
    private static let HEAT_HOLD = 60.0
    /// An interval this long is the app having been away, not load. Not counted. It was 250 ms at
    /// first, and that made a device that is *uniformly* slow invisible: a soak at ~1 fps never
    /// stepped down once, because every one of its frames was a "stall".
    private static let STALL_MS = 2000.0

    private let setPixelRatio: (Double) -> Void
    private let getPixelRatio: () -> Double
    /// The screen's own scale (`UIScreen.nativeScale`; the web's `devicePixelRatio`).
    private let devicePixelRatio: () -> Double
    /// The look's cap (`budget.pixelRatioCap`): 1.7 on Regular, 3 on Ultra (2 on an iPhone).
    private let pixelRatioCap: () -> Double
    private let enabled: Bool
    private let onChange: (String) -> Void
    // `?govfloor=classic`: a cap under 2x is its own floor, as before 2026-12-05.
    private let lowCapSteps: Bool
    // The floor's share of a cap under 2x: `LOW_CAP_FLOOR`, the 2017 Apple TV's own, or the iPhone's Ultra's,
    // whose cap of exactly 2 it is for as well.
    private let lowCapFloor: () -> Double
    // Fair heat holds no step down (the iPhone's Ultra).
    private let easyAtFair: () -> Bool
    // `?thermalgov=classic`: ignore the phone's thermal state, as before 2026-12-05.
    private let thermal: Bool
    // The interval a frame is meant to take: one vsync, or two under the 30 fps cap. A capped frame
    // judged against 60 would read as late every time. (main.js: `1000 / min(60, frameRateCap())`.)
    private let targetMs: () -> Double

    // The step frame times asked for, and the step heat asks for; the ratio is the cheaper of the two.
    private(set) var level = 0
    private(set) var heatLevel = 0
    // The step the latest thermal state wants, and since when the phone has been cooler than `heatLevel`.
    private var heatWant = 0
    private var coolSince = 0.0
    private var heatName = "nominal"
    private var frames = 0
    private var late = 0
    private var windowStart = 0.0
    private var last = 0.0
    private var cleanFor = 0.0
    private var upAfter = Governor.UP_AFTER
    private var changedAt = -Double.infinity
    private var steppedUpAt = -Double.infinity

    init(setPixelRatio: @escaping (Double) -> Void, getPixelRatio: @escaping () -> Double,
         devicePixelRatio: @escaping () -> Double, pixelRatioCap: @escaping () -> Double,
         enabled: Bool = true, lowCapSteps: Bool = true, lowCapFloor: @escaping () -> Double = { Governor.LOW_CAP_FLOOR },
         easyAtFair: @escaping () -> Bool = { false },
         thermal: Bool = true,
         targetMs: @escaping () -> Double = { Governor.VSYNC_MS },
         onChange: @escaping (String) -> Void = { _ in }) {
        self.setPixelRatio = setPixelRatio
        self.getPixelRatio = getPixelRatio
        self.devicePixelRatio = devicePixelRatio
        self.pixelRatioCap = pixelRatioCap
        self.enabled = enabled
        self.lowCapSteps = lowCapSteps
        self.lowCapFloor = lowCapFloor
        self.easyAtFair = easyAtFair
        self.thermal = thermal
        self.targetMs = targetMs
        self.onChange = onChange
    }

    private func cap() -> Double { min(devicePixelRatio(), pixelRatioCap()) }
    private func floor() -> Double {
        cap() >= Governor.MIN_RATIO && !easyAtFair() ? Governor.MIN_RATIO : lowCapSteps ? cap() * lowCapFloor() : cap()
    }
    private func ratioAt(_ l: Int) -> Double { max(floor(), cap() * Governor.STEPS[l]) }
    // The cheapest step that still lowers the ratio: on a cap of 1 there is nowhere to go at all.
    private func floorLevel() -> Int {
        var l = 0
        while l + 1 < Governor.STEPS.count && ratioAt(l + 1) < ratioAt(l) { l += 1 }
        return l
    }
    private func current() -> Int { min(floorLevel(), max(level, heatFloor())) }
    /// The step heat holds at least.
    private func heatFloor() -> Int { easyAtFair() && heatLevel == 1 ? 0 : heatLevel }

    private func apply(_ next: Int, _ now: Double, _ why: String) {
        let was = current()
        level = next
        changedAt = now
        cleanFor = 0
        if current() == was { return }
        setPixelRatio(ratioAt(current()))
        onChange("governor: dpr \(Governor.toFixed2(ratioAt(current()))) (\(why))")
    }

    // Once per judgement window, from live frames only: a step while paused would resize the
    // drawable under the paused still, which nothing redraws.
    private func applyHeat(_ now: Double) {
        if heatWant > heatLevel { coolSince = 0 } else if heatWant < heatLevel {
            if coolSince == 0 { coolSince = now }
            if now - coolSince < Governor.HEAT_HOLD * 1000 { return }
        } else { return }
        let was = current()
        heatLevel = heatWant
        coolSince = 0
        if current() == was { return }
        changedAt = now
        cleanFor = 0
        setPixelRatio(ratioAt(current()))
        onChange("governor: dpr \(Governor.toFixed2(ratioAt(current()))) (thermal \(heatName))")
    }

    /// The ratio it is holding now.
    func ratio() -> Double { ratioAt(current()) }

    /// The phone's thermal state (`nominal`, `fair`, `serious`, `critical`), from `ThermalSource`.
    /// Recorded here and acted on at the next judgement window of live play. Unknown names are ignored.
    func heat(_ state: String) {
        guard enabled, thermal, let step = Governor.HEAT_STEP[state] else { return }
        let want = Int(min(step, Double(Governor.STEPS.count - 1)))
        // The hold is measured at the state it lifts to: serious, then fair for 30 s, then nominal,
        // waits a full `HEAT_HOLD` of nominal rather than lifting on fair's clock.
        if want != heatWant { coolSince = 0 }
        heatName = state
        heatWant = want
    }

    /// Back to the top step, and judge afresh. For when the player picks a Resolution in Settings:
    /// they are choosing a look, and should see that look rather than whatever step a warm phone had
    /// been pushed down to under the old one. The thermal floor stays: the phone is no cooler for
    /// having changed a setting.
    func reset() {
        level = 0
        cleanFor = 0
        frames = 0
        late = 0
        windowStart = 0
    }

    /// Once per drawn frame, with a wall-clock time in ms. `active` false (paused, a card up, a run
    /// over) drops the frame from the count: those frames are cheap and would read as headroom.
    func frame(_ now: Double, _ active: Bool = true) {
        let dt = last != 0 ? now - last : 0
        last = now
        if !enabled || !active || dt == 0 || dt > Governor.STALL_MS { return }
        if windowStart == 0 { windowStart = now }
        frames += 1
        if dt >= Governor.LATE_VSYNCS * targetMs() { late += 1 }
        if now - windowStart < Governor.WINDOW * 1000 { return }

        let share = Double(late) / Double(frames)
        frames = 0
        late = 0
        windowStart = now

        // Ratio raised or the cap lowered under it: follow, and judge from there.
        if abs(getPixelRatio() - ratioAt(current())) > 1e-6 { setPixelRatio(ratioAt(current())) }

        applyHeat(now)

        if share >= Governor.DOWN_AT {
            if now - steppedUpAt < Governor.PROBATION * 1000 { upAfter = min(Governor.UP_AFTER_MAX, upAfter * 2) }
            // From where the ratio actually is: slipping while heat holds step 2 goes to step 3.
            if current() < floorLevel() && now - changedAt > Governor.WINDOW * 1000 {
                apply(current() + 1, now, "\(Int((share * 100 + 0.5).rounded(.down)))% late")
            }
            cleanFor = 0
            return
        }
        cleanFor = share < Governor.CLEAN_BELOW ? cleanFor + Governor.WINDOW : 0
        // A clean run under a heat floor is the floor working, not room to climb into: wait for it to lift.
        if level > heatFloor() && cleanFor >= upAfter {
            steppedUpAt = now
            apply(level - 1, now, "clean for \(Int(upAfter))s")
        }
    }

    /// `Number.prototype.toFixed(2)`: the exact value rounded half up, where `%.2f` rounds an exact
    /// tie to even (Ultra's first step is 2.625, which is one).
    private static func toFixed2(_ x: Double) -> String {
        // printf's digits are the double's exact expansion, so the third decimal alone decides.
        let digits = Array(String(format: "%.30f", x))
        guard let dot = digits.firstIndex(of: "."), dot + 3 < digits.count else { return String(format: "%.2f", x) }
        var n = (Int(String(digits[..<dot])) ?? 0) * 100 + (Int(String(digits[(dot + 1)...(dot + 2)])) ?? 0)
        if let third = digits[dot + 3].wholeNumberValue, third >= 5 { n += 1 }
        return "\(n / 100).\(n % 100 < 10 ? "0" : "")\(n % 100)"
    }
}

// MARK: - util/thermal.js

/// The phone's thermal state: `nominal`, `fair`, `serious` or `critical` (`ProcessInfo.thermalState`),
/// told to every listener now and again on every change. On the web the shell's `ThermalBridge`
/// posts it into the page; here it is read where it lives.
///
/// Two listeners on the web: the governor, which steps the resolution down at fair to shed heat
/// before the phone throttles, and the `?perf` capture, which notes each state.
final class ThermalSource {
    static let shared = ThermalSource()

    private var listeners: [Int: (String) -> Void] = [:]
    private var nextToken = 0
    private var observer: NSObjectProtocol?

    static func name(_ state: ProcessInfo.ThermalState) -> String {
        switch state {
        case .nominal: return "nominal"
        case .fair: return "fair"
        case .serious: return "serious"
        case .critical: return "critical"
        @unknown default: return "nominal"
        }
    }

    /// The latest state.
    func thermalState() -> String { ThermalSource.name(ProcessInfo.processInfo.thermalState) }

    /// Calls `fn(state)` now, and on every change (on the main queue). Returns an unsubscribe.
    @discardableResult
    func onThermal(_ fn: @escaping (String) -> Void) -> () -> Void {
        let token = nextToken
        nextToken += 1
        listeners[token] = fn
        fn(thermalState())
        if observer == nil {
            observer = NotificationCenter.default.addObserver(
                forName: ProcessInfo.thermalStateDidChangeNotification, object: nil, queue: .main
            ) { [weak self] _ in
                guard let self else { return }
                let state = self.thermalState()
                for (_, listener) in self.listeners.sorted(by: { $0.key < $1.key }) { listener(state) }
            }
        }
        return { [weak self] in self?.listeners[token] = nil }
    }
}
