import Foundation

// The startup screen's run (game/splash.js `createSplash` minus its WebGL): the word standing
// through the load, then once the game is up the drop, the hold and the fade, or a quick fade on a
// tap or under reduced motion. It owns the sim (Game/Splash.swift), the debris and the pools, and
// turns them into a `SplashDrawState` for Render/SplashRenderer.swift. The app's driver is
// UI/SplashHost.swift; tools/macstill drives it too, for stills (`-splash <t>`).

final class SplashPlayer {
    let data: SplashData
    private(set) var logo: SplashLogo
    let debris: Debris
    private(set) var sim: SplashSim?
    private(set) var pools: SplashPools?
    /// Audio/SplashSound.swift in the app; nil in the Mac tools.
    var sound: SplashSoundSink?
    /// The frame's aspect, read every step (a rotation moves the frame under the drop).
    var aspect: Double
    private var wordBase: Double

    /// splash.js's `fadeFrom` / `fadeLength`: the timeline time the fade started at, and how long.
    private(set) var fadeFrom = Double.infinity
    private(set) var fadeLength = SPLASH_FADE

    /// The shop part the taxi comes down in (game/splashparts.js `pickSplashPart`): a random one, never the
    /// last launch's, and only for show. `-splashpart <id>` picks one, `-splashpart classic` is the bare taxi.
    static let LAST_PART = "simTaxi.splashPart"
    static func pickPart(_ store: UserDefaults = .standard) -> String? {
        let ids = PARTS.filter { $0.built && !$0.found }.map { $0.id }
        let asked = store.string(forKey: "splashpart")
        if asked == "classic" { return nil }
        if let asked, ids.contains(asked) { return asked }
        let last = store.string(forKey: LAST_PART)
        let id = ids.filter { $0 != last }.randomElement()
        store.set(id, forKey: LAST_PART)
        return id
    }
    let part = SplashPlayer.pickPart()

    /// The taxi's roof sign (splash.js `poseSign`): put away until `SPLASH_SIGN_POP_AT`, then the
    /// game's pop-up, on the sim's clock so `-splash <t>` lands it where a live run would.
    let sign = RoofSign()
    private var signClock: Double? = nil
    private var signAlong = 0.0

    init(data: SplashData, aspect: Double) {
        self.data = data
        self.aspect = aspect
        wordBase = splashLogoBase(aspect, logoHeight: data.consts.LOGO_HEIGHT)
        logo = SplashLogo(data, base: wordBase)
        debris = Debris(logo)
        sign.setOccupied(true, instant: true)
    }

    /// The sign stepped to the sim's clock, handed the drive's speed so the launch rocks it back.
    private func advanceSign() {
        guard let sim, sim.clock >= 0 else { return }
        let t = sim.clock
        var c = signClock ?? t
        if c < SPLASH_SIGN_POP_AT && t >= SPLASH_SIGN_POP_AT {
            sign.update(SPLASH_SIGN_POP_AT - c, 0)
            sign.setOccupied(false)
            c = SPLASH_SIGN_POP_AT
        }
        signClock = c
        let dt = t - c
        guard dt > 0 else { return }
        let along = sim.pose?.along ?? 0
        sign.update(dt, (along - signAlong) / dt)
        signAlong = along
        signClock = t
    }

    /// The pools and the sim, once the scene behind the word is read (`attachScene`).
    func attach(pools: SplashPools) {
        self.pools = pools
        let s = SplashSim(data: data, debris: debris, pools: pools, sound: sound,
                          sidePipes: part == "jet" ? TAXI_ROCKET_PIPE : part == "engine" ? TAXI_SIDE_PIPES : nil,
                          ride: TaxiFit { [part] in $0 == part }.ride, aspect: { [weak self] in self?.aspect ?? 1 })
        sim = s
    }

    var clock: Double { sim?.clock ?? -1 }
    var started: Bool { (sim?.clock ?? -1) >= 0 }

    /// splash.js `viewport.onChange`: a word still standing moves with the frame.
    func resize(_ newAspect: Double) {
        aspect = newAspect
        guard clock < SPLASH_STAGE_IN else { return }
        let dy = splashLogoBase(newAspect, logoHeight: data.consts.LOGO_HEIGHT) - wordBase
        if dy == 0 { return }
        wordBase += dy
        for k in logo.letters.indices { logo.letters[k].centre.y += dy }
        for i in logo.pieces.indices {
            logo.pieces[i].home.y += dy
            debris.lift(i, dy)
        }
    }

    /// The drop starts: the clock at `WAIT_START`, the word already up (`?splashwait`'s default).
    func start() { sim?.clock = SPLASH_WAIT_START }

    /// One frame of `dt` real seconds (clamped to 1/30 as the web's rAF step is).
    @discardableResult
    func step(_ dt: Double) -> Double {
        guard let sim, sim.clock >= 0 else { return -1 }
        let t = sim.step(min(1.0 / 30, dt))
        advanceSign()
        return t
    }

    /// `-splash <t>`: stepped at a fixed 1/60 to timeline time t, as the web's `?splashat`.
    func hold(at t: Double) {
        start()
        guard let sim else { return }
        while sim.clock < t - 1e-9 { sim.step(1.0 / 60) }
        advanceSign()
    }

    func beginFade(_ length: Double) {
        guard fadeFrom == .infinity else { return }
        fadeFrom = max(0, clock)
        fadeLength = length
        if length == SPLASH_SKIP_FADE { sound?.fadeAll(length) }
    }
    var fadeDue: Bool { clock >= splashFadeAt(aspect) && fadeFrom == .infinity }
    var finished: Bool { clock >= fadeFrom + fadeLength }

    /// What the renderer draws this frame (splash.js `draw`: `pose`, `poseLogo`).
    func drawState() -> SplashDrawState {
        var st = SplashDrawState()
        st.aspect = aspect
        st.pools = pools
        st.sign = sign.out
        let t = clock
        st.clock = t
        guard let sim, t >= 0 else {
            // Standing through the load: every letter at home, whole (the web's first render, the
            // slabs at their homes before any step).
            st.letters = logo.letters.map { .init(pos: $0.centre, quat: $0.quat, scale: 1, visible: true) }
            return st
        }
        st.shakeRight = sim.shakeRight
        st.shakeUp = sim.shakeUp
        st.patch = sim.patch
        if t < SPLASH_STAGE_IN {
            for letter in logo.letters {
                let s = SplashSim.popScale(t, letter: letter.index)
                st.letters.append(.init(pos: letter.centre, quat: letter.quat, scale: max(1e-3, s), visible: s > 0))
            }
        } else {
            st.pieces = debris.state.map { .init(pos: $0.pos, quat: $0.quat, scale: 1, visible: true) }
            for letter in logo.letters {
                let whole = debris.isWhole(letter)
                st.letters.append(.init(pos: letter.centre, quat: letter.quat, scale: 1, visible: whole))
                if whole { for i in letter.pieces { st.pieces[i].visible = false } }
            }
        }
        if t >= SPLASH_STAGE_IN, let p = sim.pose {
            st.pose = p
            let high = min(1, p.y / 12)
            st.shadowOpacity = (1 - high * 0.7) * min(1, (t - SPLASH_STAGE_IN) / 0.15)
        }
        return st
    }
}
