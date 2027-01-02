// The native app's entry (docs/native.md). Draws a station (the city bake plus a frozen frame's
// movers) with the ambient traffic running in the Swift sim over it (slice 2), or as one still with
// -still. Started from native/MetalSpike/SpikeApp.swift.
import SwiftUI
import UIKit
import QuartzCore

@main
struct RocketRidesApp: App {
    /// The startup screen's word before anything else (UI/SplashHost.swift): read and ready before
    /// SwiftUI's first layout, so the first frame it presents already has ROCKET RIDES on it.
    init() {
        // The app's Quality default (Ultra: 60 fps at the screen's scale) before anything reads the
        // store, and `-quality` saved as a tap would (Render/RenderQuality.swift).
        RenderQuality.useAppDefaults(store: DefaultsStore.shared)
        RenderQuality.applyLaunchPick(GameSettings.shared)
        SplashDirector.shared.launch()
    }

    var body: some Scene {
        WindowGroup {
            ZStack {
                GameHost().ignoresSafeArea()
                GameOverlay()   // the 2D interface (UI/GameOverlay.swift)
            }
                .hidesStatusBar()
                .persistentSystemOverlays(.hidden)
                // The stick and the pedals sit on the bottom edge, where iOS holds a touch back while it
                // decides whether it is a swipe home. The web shell defers it too
                // (ios/SimTaxi/GameViewController.swift `preferredScreenEdgesDeferringSystemGestures`).
                #if os(iOS)
                .defersSystemGestures(on: .bottom)
                #endif
        }
    }
}

struct GameHost: UIViewRepresentable {
    func makeUIView(context: Context) -> GameView { GameView(frame: .zero) }
    func updateUIView(_ uiView: GameView, context: Context) {}
}

/// A CAMetalLayer driven by a CADisplayLink at the requested rate, with a one-line overlay of the
/// stats the renderer logs once a second.
final class GameView: UIView {
    override class var layerClass: AnyClass { CAMetalLayer.self }
    private var metalLayer: CAMetalLayer { layer as! CAMetalLayer }
    private var renderer: Renderer?
    private var settings: Settings!
    private var link: CADisplayLink?
    private var timer: Timer?
    private let label = UILabel()
    private var seconds = 0
    private var logURL: URL?
    private var game: Game?
    private var lastStep: CFTimeInterval = 0
    // The Quality row, the governor and the drawable (docs/native.md, "Quality, antialiasing and the
    // governor"). `cap` is main.js's `budget.pixelRatioCap`: the row's resolution, or `-scale`'s pin.
    private var nativeScale: CGFloat = 3
    private var cap = 3.0
    private var ratio = 3.0
    private var fpsCap = 60
    private var governor: Governor?
    private var lastQuality = ""
    private var loggedBounds = CGSize.zero

    override init(frame: CGRect) {
        super.init(frame: frame)
        setvbuf(stdout, nil, _IONBF, 0)
        // The web's localStorage: the week, the mode, the scores, the flags (Game/Progress.swift).
        Progress.pageStore = DefaultsStore.shared
        let native = UIScreen.main.nativeScale
        settings = Settings.fromArguments(nativeScale: native)
        nativeScale = native
        let picked = GameSettings.shared.get()
        #if os(tvOS)
        // `-lite 1` too, so a simulator can run this TV's pacing; no other device passes it.
        slowTV = MTLCreateSystemDefaultDevice().map(Renderer.isLite) ?? false || UserDefaults.standard.bool(forKey: "lite")
        #endif
        cap = settings.scalePinned ? Double(settings.scale) : resolution(picked)
        ratio = min(Double(native), cap)
        fpsCap = settings.fpsPinned ? settings.fps : frameRate(picked)
        // Before the load leaves the main thread: `mathRandom` is replaced here, and the startup screen
        // draws from it on this thread. A pinned launch keeps the stream it is declared with.
        let run = RunSeed.pick(city: Game.citySeed)
        if !run.pinned { seedMathRandom(run.seed) }
        print("[native] run seed \(run.seed)")                 // the same run again: -run <this>
        guard let device = MTLCreateSystemDefaultDevice() else { return }
        // -still: one frame written and out, synchronously, as the stills tools expect.
        if let still = settings.still {
            install(GameView.build(device: device, settings: settings, runSeed: run.seed, progress: nil))
            renderer?.writeStill(to: still)
            exit(0)
        }
        // Everything else loads off the main thread, behind the startup screen's word (boot.js's
        // order: the word first, then the game's import). Before this ran here, synchronously inside
        // SwiftUI's first layout, and a cold launch showed nothing at all until the city was read and
        // every pipeline compiled (docs/native.md, "The startup screen").
        let settings = self.settings!
        let splash = SplashDirector.shared
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            splash.mark("load start")
            let built = GameView.build(device: device, settings: settings, runSeed: run.seed, progress: splash.progress)
            splash.loadScene()
            DispatchQueue.main.async { self?.install(built) }
        }
        setUpLayer(device: device, native: native)
        #if os(tvOS)
        // A launch that skips the startup screen (`-play`) had nothing up while a cold cache
        // compiled: two minutes of white on the 2017 Apple TV, which reads as a hang.
        if !splash.covering {
            backgroundColor = .black
            waiting.text = LoadBar.LINK_LINE
            waiting.font = .systemFont(ofSize: 38, weight: .medium)
            waiting.textColor = .white
            waiting.sizeToFit()
            waiting.center = CGPoint(x: UIScreen.main.bounds.midX, y: UIScreen.main.bounds.midY)
            addSubview(waiting)
        }
        #endif
    }
    private let waiting = UILabel()
    private var drifted = false

    #if os(tvOS)
    override func didMoveToWindow() {
        super.didMoveToWindow()
        // After SwiftUI has finished putting its own root in.
        DispatchQueue.main.async { [weak self] in if let window = self?.window { PadRoot.install(in: window) } }
    }
    #endif

    /// What loads off the main thread: the renderer (the city and kit read, every pipeline compiled)
    /// and the game, with the steps a launch argument asks for. Touches no view.
    private static func build(device: MTLDevice, settings: Settings, runSeed: UInt32, progress: ((String, Double) -> Void)?) -> (Renderer?, Game?) {
        let renderer: Renderer
        do { renderer = try Renderer(device: device, settings: settings, progress: progress) } catch { print("[native] load failed: \(error)"); return (nil, nil) }
        progress?("game", 0)
        // -frozen 1: the kit as it was baked, from the bake's own camera (the look's parity still).
        guard (settings.live || renderer.kit != nil) && !UserDefaults.standard.bool(forKey: "frozen") else { return (renderer, nil) }
        do {
            let game = try Game(kit: renderer.kit, runSeed: runSeed)
            game.bake = { [unowned renderer] in renderer.bakedMesh($0) }
            progress?("traffic", 0)
            game.fastWeatherSetting = { GameSettings.shared.get().fastWeather }
            dollarStore = { GameSettings.shared.get().dollarStore }
            game.traffic.warmup(UserDefaults.standard.double(forKey: "warmup"))
            // -steps <n>: that many fixed steps before the first frame (a still of a run under way).
            // -drive "dx,dy": a thumb held on the stick at that push, with the gas down, for those steps.
            if let d = UserDefaults.standard.string(forKey: "drive")?.split(separator: ",").compactMap({ Double($0) }), d.count == 2 {
                game.stick = StickVector(dx: d[0], dy: d[1], len: (d[0] * d[0] + d[1] * d[1]).squareRoot())
                game.setPedal("gas")
            }
            for _ in 0..<UserDefaults.standard.integer(forKey: "steps") { game.frame(Game.step) }
            game.titleAid()                 // -titleat <t> [-titleplay <p>]: a still of the title's backdrop
            return (renderer, game)
        } catch { print("[native] sim load failed: \(error)"); return (renderer, nil) }
    }

    /// The loaded renderer and game, on the main thread: the last launch arguments, then the UI.
    private func install(_ built: (Renderer?, Game?)) {
        renderer = built.0
        pacePresents()
        waiting.removeFromSuperview()
        // A renderer that failed to load (a pipeline the GPU's compiler gave up on: the 2017 Apple
        // TV's A10X, docs/native.md "tvOS") said so only in the log, and the bar sat on its last
        // caption for good. Say it on screen instead.
        if built.0 == nil {
            GameUI.shared.model.loadCaption = "This device couldn't build the city's graphics."
            return
        }
        renderer?.sharpen = settings.metalFX ? 0 : Float(RenderQuality.sharpen(cap: min(Double(nativeScale), cap)))
        game = built.1
        guard let game else { return }
        if UserDefaults.standard.bool(forKey: "strike") { game.strikeNow() }
        // -close "zoom[,x,z]": a stills aid, the camera cut onto the taxi (or onto x, z) at that zoom
        // (PLAY_ZOOM is 52; smaller is closer), as the web's `__taxi.controller.cutTo`.
        if let c = UserDefaults.standard.string(forKey: "close")?.split(separator: ",").compactMap({ Double($0) }), let zoom = c.first, zoom > 0 {
            let t = game.traffic.taxi
            game.camera.cutTo(c.count == 3 ? c[1] : t.x, c.count == 3 ? c[2] : t.z, zoom, 0, game.aspect)
        }
        // -door "side,angle": the taxi's rear door held open (+1 right flank, -1 left), as the web's
        // `__taxi.traffic.setTaxiDoor(side, angle)`, for a still of the door against the web's.
        if let d = UserDefaults.standard.string(forKey: "door")?.split(separator: ",").compactMap({ Double($0) }), d.count == 2 {
            game.traffic.setTaxiDoor(d[0], d[1])
        }
        game.pose()
        syncRenderer()
        GameUI.shared.attach(game)   // the stick and the pedals drive it (UI/GameBridge.swift)
        #if os(tvOS)
        if !GameSettings.shared.scanlines() { Renderer.crtOn = false }
        Gamepad.shared.start()       // on the Apple TV a controller does instead (Platform/Gamepad.swift)
        #endif
        SplashDirector.shared.gameAttached { GameUI.shared.releaseTitle() }
    }

    private func setUpLayer(device: MTLDevice, native: CGFloat) {
        #if os(iOS)
        isMultipleTouchEnabled = true
        #endif
        #if os(tvOS)
        // No remote is touched while a controller plays, so the TV's screensaver/sleep timer would
        // cut in mid-run (and did, during the first load on a real Apple TV).
        UIApplication.shared.isIdleTimerDisabled = true
        #endif
        metalLayer.device = device
        metalLayer.pixelFormat = Renderer.colorFormat
        metalLayer.framebufferOnly = !settings.metalFX   // the MetalFX output is blitted in
        metalLayer.maximumDrawableCount = 3
        // The layer is the screen's scale; the drawable is `ratio` times its points, and Core
        // Animation stretches it over the layer (contentsGravity .resize), as the OS compositor
        // stretches a canvas whose drawing buffer is under `devicePixelRatio` on the web.
        metalLayer.contentsScale = native
        contentScaleFactor = native
        ClipLayerUIView.scale = settings.metalFX ? native : CGFloat(ratio)   // the New Move clip at the city's own density
        startGovernor()

        label.font = .monospacedSystemFont(ofSize: 11, weight: .medium)
        label.textColor = .white
        label.backgroundColor = UIColor(white: 0, alpha: 0.55)
        label.numberOfLines = 2
        addSubview(label)
        label.isHidden = !UserDefaults.standard.bool(forKey: "hud")   // -hud 1: the timing overlay (docs/native.md)

        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        logURL = docs.appendingPathComponent("perf-\(settings.tag).log")
        try? "".write(to: logURL!, atomically: true, encoding: .utf8)
        log("[native] config \(settings.tag): scale \(settings.scale) metalfx \(settings.metalFX) shadows \(settings.shadows) fps \(fpsCap) " +
            "msaa \(settings.msaa) thermal \(thermalName())")

        let link = CADisplayLink(target: self, selector: #selector(step))
        link.add(to: .main, forMode: .common)
        self.link = link
        paceLink()
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.second() }
    }

    required init?(coder: NSCoder) { fatalError() }

    // MARK: Quality, the frame-rate cap and the governor

    /// The display link at the frame-rate cap. The web skips rAF callbacks to reach 30 (main.js
    /// L9093); the link can simply be asked for 30, which paces evenly on any refresh rate.
    private func paceLink() {
        let r = Float(fpsCap)
        link?.preferredFrameRateRange = CAFrameRateRange(minimum: r, maximum: r, preferred: r)
        pacePresents()
    }

    private func pacePresents() {
        renderer?.holdFor = holdFor
        if holdFor > 0, renderer?.pacer == nil { renderer?.pacer = FramePacer(keep: UserDefaults.standard.bool(forKey: "pacelog"), never: UserDefaults.standard.string(forKey: "pace") == "min") }
    }

    /// The least time a frame stays up, on the 2017 Apple TV's 30: two refreshes, less a margin so a
    /// refresh a hair under 1/60 s still counts. The link alone does not even the picture out: a frame
    /// takes the GPU most of its 33 ms, so some finish just before a refresh and some just after, and
    /// each is shown at the first refresh it can make. 0 leaves presents as they were. It says that frames are
    /// held; where the GPU has time over, `FramePacer` says which refresh each goes up at instead.
    private var holdFor: Double { slowTV && fpsCap <= 30 ? 1 / Double(fpsCap) - 0.004 : 0 }

    /// The Quality row's frame rate, and 30 at most on the 2017 Apple TV. Asked for 60 it drew 29-42:
    /// on a 60 Hz screen each frame was up for one, two or three refreshes, never the same for long,
    /// which looks choppier than its average (docs/native.md, "Even frames"). `-fps 60` brings it back.
    private func frameRate(_ v: SettingsValues) -> Int {
        let fps = RenderQuality.frameRate(v)
        return slowTV ? min(fps, RenderQuality.TV_FPS_LITE) : fps
    }

    /// The Quality row's resolution. The Apple TV renders 1080p at most and lets the compositor take it
    /// to the TV's 4K: a 4K frame is 4x the phone's pixels for a picture seen from across a room
    /// (docs/native.md, "tvOS"). `-scale` still pins it.
    private func resolution(_ v: SettingsValues) -> Double {
        #if os(tvOS)
        return min(RenderQuality.resolution(v), slowTV ? RenderQuality.TV_SCALE_LITE : RenderQuality.TV_SCALE)
        #else
        let r = RenderQuality.resolution(v)
        return RenderQuality.scale3x ? r : min(r, RenderQuality.PHONE_ULTRA)
        #endif
    }
    /// The share of the cap the governor may step down to, for a cap at or under 2 (Platform/Governor.swift).
    private func lowFloor() -> Double {
        if slowTV { return RenderQuality.TV_FLOOR_LITE }
        return capIsPhoneUltra ? RenderQuality.PHONE_ULTRA_FLOOR : Governor.LOW_CAP_FLOOR
    }
    /// Ultra at the iPhone's 2, rather than a `-scale 2` pin.
    private var capIsPhoneUltra: Bool {
        #if os(tvOS)
        return false
        #else
        return !settings.scalePinned && !RenderQuality.scale3x && cap == RenderQuality.PHONE_ULTRA
        #endif
    }
    /// The 2017 Apple TV 4K (`Renderer.isLite`): a lower resolution, and a governor that aims at 30 fps.
    private var slowTV = false
    /// When the run on screen began, on the link's clock (0: none), and how long after it `slowTV`'s
    /// governor starts to count.
    private var runSince: CFTimeInterval = 0
    private static let SETTLE_LITE: CFTimeInterval = 4

    /// main.js L706-731: the governor over the drawable's scale, the phone's thermal state into it,
    /// and the Quality row's resolution and frame rate live from Settings.
    private func startGovernor() {
        let d = UserDefaults.standard
        let native = Double(nativeScale)
        let off = ["off", "0"].contains(d.string(forKey: "governor") ?? "")
        let gov = Governor(
            setPixelRatio: { [weak self] r in self?.setRatio(r) },
            getPixelRatio: { [weak self] in self?.ratio ?? native },
            devicePixelRatio: { native },
            pixelRatioCap: { [weak self] in self?.cap ?? native },
            enabled: !settings.metalFX && !off,
            lowCapSteps: d.string(forKey: "govfloor") != "classic",
            lowCapFloor: { [weak self] in self?.lowFloor() ?? Governor.LOW_CAP_FLOOR },
            // Ultra at 2 has the one step, and keeps it for serious heat: a phone is at fair within minutes.
            easyAtFair: { [weak self] in self?.capIsPhoneUltra ?? false },
            thermal: d.string(forKey: "thermalgov") != "classic",
            targetMs: { [weak self] in
                guard let self else { return Governor.VSYNC_MS }
                return 1000 / (self.slowTV ? RenderQuality.TV_TARGET_LITE : min(60, Double(self.fpsCap)))
            },
            onChange: { [weak self] text in self?.logQuality(text) })
        governor = gov
        // fair holds one step down, serious two, critical the cheapest (Platform/Governor.swift).
        ThermalSource.shared.onThermal { [weak self] state in
            self?.log("[native] thermal \(state)")
            gov.heat(state)
        }
        // The Quality row, live: the cap moves and the governor re-derives its ratio from it (not
        // under `-scale`, which pins it, as `?dpr=` does); the frame rate follows the row unless `-fps`
        // pins it. Antialiasing is the next launch's, as on the web.
        GameSettings.shared.onChange { [weak self] v in
            guard let self else { return }
            let resolution = self.resolution(v)
            let fps = self.settings.fpsPinned ? self.settings.fps : self.frameRate(v)
            var why: [String] = []
            if !self.settings.scalePinned && resolution != self.cap {
                self.cap = resolution
                gov.reset()
                self.setRatio(gov.ratio())
                why.append("cap")
            }
            if fps != self.fpsCap {
                self.fpsCap = fps
                self.paceLink()
                why.append("fps")
            }
            if !why.isEmpty { self.logQuality("settings: \(v.quality) \(why.joined(separator: "+"))") }
        }
    }

    /// Test aids for the heat check and the option table (the simulator has no thumb and no heat):
    /// `-qualityswap <s>` flips the Quality row `s` seconds in, as a tap on it would; `-heat
    /// <state>[,s]` hands the governor that thermal state `s` seconds in (default 5), as
    /// `ProcessInfo.thermalStateDidChangeNotification` would.
    private func qualityAids() {
        let d = UserDefaults.standard
        if d.integer(forKey: "qualityswap") == seconds {
            GameSettings.shared.set { $0.quality = $0.quality == "ultra" ? "regular" : "ultra" }
        }
        if let h = d.string(forKey: "heat")?.split(separator: ","), let state = h.first,
           (h.count > 1 ? Int(h[1]) ?? 5 : 5) == seconds {
            log("[native] -heat \(state)")
            governor?.heat(String(state))
        }
    }

    /// The governor's `renderer.setPixelRatio`: the drawable at `r` pixels per point.
    private func setRatio(_ r: Double) {
        ratio = r
        ClipLayerUIView.scale = CGFloat(r)
        renderer?.sharpen = Float(RenderQuality.sharpen(cap: min(Double(nativeScale), cap)))
        setNeedsLayout()
        layoutIfNeeded()
    }

    /// A `[quality]` line whenever the cap, the ratio, the frame rate or the drawable moves (the
    /// heat check reads these off the phone's console or Documents/perf-<tag>.log).
    private func logQuality(_ why: String) {
        let ds = metalLayer.drawableSize
        let sharpen = settings.metalFX ? 0 : RenderQuality.sharpen(cap: min(Double(nativeScale), cap))
        let line = RenderQuality.line(quality: GameSettings.shared.get().quality, cap: cap, ratio: settings.metalFX ? Double(nativeScale) : ratio,
                                      fps: fpsCap, drawable: (Int(ds.width), Int(ds.height)), samples: settings.msaa, sharpen: sharpen, why: why)
        let key = line.components(separatedBy: " (").first ?? line
        if key == lastQuality { return }
        lastQuality = key
        log(line)
    }

    // The map under the controls (docs/native.md, "The map in the hand"). The stick and the pedals
    // are `ControlsRecognizer`'s (UI/ControlsView.swift), as they are elements over the canvas on
    // the web; every other touch lands here, on the city, and is what the web's canvas listeners
    // make of it: a drag pans the map (game/camera.js `attachDragPan`), a lift that did not slide is
    // a tap on whatever is under it (game/pick.js), and any touch holds the camera's idle return
    // (main.js L5279). The fare pointers on the frame's edge sit over the city and take their own
    // presses (farepointers.js): a tap there rides the camera out to the mark (`lookAtMark`).
    private struct MapTouch {
        var id: Int; var at: CGPoint; var primary: Bool
        var pointer: (id: Int, world: SIMD2<Double>)? = nil
        /// On a talker's tag: the depot line's while it waits at the screen edge, the racer's always.
        var tag: (channel: HUDModel.SpeechChannel, atEdge: Bool)? = nil
    }
    private var mapTouches: [ObjectIdentifier: MapTouch] = [:]

    private func ndc(_ p: CGPoint) -> SIMD2<Double> {
        SIMD2(Double(p.x / bounds.width) * 2 - 1, 1 - Double(p.y / bounds.height) * 2)
    }
    private func controls() -> ControlsRecognizer? {
        window?.gestureRecognizers?.lazy.compactMap { $0 as? ControlsRecognizer }.first
    }
    /// A pointer under the finger, while they take taps: on screen, in a run, the HUD not away.
    private func pointerAt(_ p: CGPoint) -> HUDModel.FarePointer? {
        let m = GameUI.shared.model
        guard m.inRun, !m.replaying, !m.hudAway, !m.gameOver, let layout = m.layout else { return nil }
        return FarePointers.hit(p, m.farePointers, w: layout.size.width, h: layout.size.height, safe: layout.safe, controls: layout.controls, aboard: m.aboardBox(layout))
    }

    /// A talker's tag under the finger, placed as SpeechView draws it, with its `::before { inset:
    /// -12px }` pad: the racer's always (`#race-talk .speech-tag-pin`), the depot line's only while
    /// it waits at the screen edge (`.can-edge-tap`, speech.js `onEdgeTap`).
    private func tagAt(_ p: CGPoint) -> (channel: HUDModel.SpeechChannel, atEdge: Bool)? {
        let m = GameUI.shared.model
        guard let layout = m.layout, !m.gameOver else { return nil }
        for channel in [HUDModel.SpeechChannel.raceTalk, .depotCall, .eventMark] {
            guard let b = m.bubbles[channel], let anchor = m.anchorLive.points[channel] ?? b.anchor else { continue }
            // Only the lunch rush's "!" answers a tap (`#event-mark.can-tap`).
            if channel == .eventMark && !(game?.offDuty?.lunchTaps() ?? false) { continue }
            if Paper.covers(b) {
                // The scrap itself, the "!" or the whole card: there is no tag beside it.
                let hit = Paper.hit(b, at: anchor, beside: m.anchorLive.beside[channel], layout)
                if channel == .depotCall && (hit.onScreen || game?.shell?.depotEdgeTap == nil) { continue }
                if hit.rect.contains(p) { return (channel, !hit.onScreen) }
                continue
            }
            let place = Speech.placeSpeech(tx: anchor.x, ty: anchor.y, Speech.TAG, Speech.TAG, layout.size.width, layout.size.height, layout.safe, tag: true)
            if channel == .depotCall && (place.onScreen || game?.shell?.depotEdgeTap == nil) { continue }
            if CGRect(x: place.left - 12, y: place.top - 12, width: Speech.TAG + 24, height: Speech.TAG + 24).contains(p) {
                return (channel, !place.onScreen)
            }
        }
        return nil
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        if let game, game.skipReplay() { return }    // a tap anywhere skips the crash replay (main.js skipReplay)
        // A tap on the city skips the vignette (main.js skipVignette), and a repair visit unless it
        // lands on a rider or a package.
        if let game, game.skipOpening(at: touches.first.map { ndc($0.location(in: self)) }) { return }
        guard let game, !game.shopOpen else { return }
        let ours = controls()
        // `isPrimary`: the first finger down when no other is (anywhere: a thumb on the stick or a
        // pedal makes a map finger a second touch, and a second touch never pans).
        let others = (event?.allTouches ?? []).filter { !touches.contains($0) && $0.phase != .ended && $0.phase != .cancelled }
        var first = others.isEmpty
        for t in touches.sorted(by: { $0.timestamp < $1.timestamp }) {
            if ours?.owns(t) == true { continue }
            let p = t.location(in: self)
            let id = ObjectIdentifier(t).hashValue
            if let tag = tagAt(p) {
                mapTouches[ObjectIdentifier(t)] = MapTouch(id: id, at: p, primary: first, tag: tag)
            } else if let pointer = pointerAt(p) {
                mapTouches[ObjectIdentifier(t)] = MapTouch(id: id, at: p, primary: first, pointer: (pointer.id, pointer.world))
                if first { GameUI.shared.model.heldPointer = pointer.id }
            } else {
                mapTouches[ObjectIdentifier(t)] = MapTouch(id: id, at: p, primary: first, pointer: nil)
                game.mapCamera.fingerDown(id: id, primary: first, x: Double(p.x), y: Double(p.y))
            }
            first = false
        }
    }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let game else { return }
        for t in touches {
            guard let m = mapTouches[ObjectIdentifier(t)] else { continue }
            let p = t.location(in: self)
            if m.tag != nil { continue }
            if let pointer = m.pointer {
                // The dip lets go the moment the press has slid too far to act (farepointers.js `hold`).
                if hypot(p.x - m.at.x, p.y - m.at.y) > TAP_SLOP, GameUI.shared.model.heldPointer == pointer.id {
                    GameUI.shared.model.heldPointer = nil
                }
            } else {
                game.mapCamera.fingerMove(id: m.id, primary: m.primary, x: Double(p.x), y: Double(p.y))
            }
        }
    }
    private func lifted(_ touches: Set<UITouch>, cancelled: Bool) {
        guard let game else { return }
        for t in touches {
            guard let m = mapTouches.removeValue(forKey: ObjectIdentifier(t)) else { continue }
            let p = t.location(in: self)
            let still = hypot(p.x - m.at.x, p.y - m.at.y)
            if let tag = m.tag {
                // speech.js's edge press: the primary pointer, not slid past TAP_SLOP. The racer's
                // tag is the root's `pointerup` too (main.js L3624) when the edge press is not taken.
                let pressed = !cancelled && m.primary && still <= TAP_SLOP
                if tag.channel == .depotCall {
                    if pressed { _ = game.shell?.depotEdgeTap?() }
                } else if tag.channel == .eventMark {
                    if pressed, game.offDuty?.startLunch() ?? false { game.onSound?(.haptic("pick")) }
                } else if !cancelled {
                    if !(pressed && tag.atEdge && game.story?.raceEdgeTapped() == true) { game.story?.raceTalkTapped() }
                }
                continue
            }
            if let pointer = m.pointer {
                if GameUI.shared.model.heldPointer == pointer.id { GameUI.shared.model.heldPointer = nil }
                // farepointers.js takes the primary pointer's press only, as the map's drag does.
                if !cancelled && m.primary && still <= TAP_SLOP { game.lookAtMark(pointer.world.x, pointer.world.y) }
                if !cancelled && still < 16 { game.shell?.tapped() }
                continue
            }
            let tap = game.mapCamera.fingerUp(id: m.id, x: Double(p.x), y: Double(p.y), cancelled: cancelled)
            // The tutorial answers a tap anywhere (its `click` on window, `shouldIgnoreTap`: not a drag).
            if !cancelled && still < 16 && !game.mapCamera.pan.didPan() { game.shell?.tapped() }
            // pick.js answers the primary finger that lifts where it landed (`tap`); its `click` (iOS
            // sends one for a tap even with a thumb on the gas) answers a second finger the same way.
            let clicked = !m.primary && !cancelled && still <= TAP_SLOP && !game.mapCamera.pan.didPan()
            if tap || clicked { _ = game.tap(ndc(p)) }
            game.mapCamera.settle()
        }
    }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) { lifted(touches, cancelled: false) }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { lifted(touches, cancelled: true) }

    override func layoutSubviews() {
        super.layoutSubviews()
        let s = settings.metalFX ? metalLayer.contentsScale : CGFloat(ratio)
        metalLayer.drawableSize = CGSize(width: (bounds.width * s).rounded(), height: (bounds.height * s).rounded())
        if bounds.size != loggedBounds && bounds.width > 0 { loggedBounds = bounds.size; logQuality("layout") }
        label.frame = CGRect(x: safeAreaInsets.left + 8, y: 8, width: 520, height: 32)
    }

    @objc private func step() {
        guard bounds.width > 0 else { return }
        // Three refreshes behind: draw nothing this once. Before the governor, which must see the longer gap.
        if holdFor > 0, let pacer = renderer?.pacer, pacer.skip() { return }
        // main.js L9103: before the draw, from live frames only (a pause, a run over, the startup
        // screen are cheap and would read as headroom). A step resizes the drawable, which here only
        // means the next `nextDrawable()` is the new size.
        if let governor, let link, !SplashDirector.shared.covering {
            let m = GameUI.shared.model
            // The slow TV's first seconds of a run are pipelines and textures arriving, not load: judged,
            // they stepped it down for the half minute a step up takes (docs/native.md, "Quality").
            if game == nil || m.gameOver { runSince = 0 } else if runSince == 0 { runSince = link.timestamp }
            let settling = slowTV && link.timestamp - runSince < Self.SETTLE_LITE
            governor.frame(link.timestamp * 1000, !m.paused && !m.gameOver && !settling)
        }
        let t0 = CACurrentMediaTime()
        var t1 = t0, t2 = t0, t3 = t0
        game?.garageRoomAid()
        if let game, game.shopOpen, game.garageShot == nil {
            // The screen is on its way to black before the room opens: the last frame stands.
            lastStep = 0
            return
        }
        if let game, let link {
            game.viewSize = SIMD2(Double(bounds.width), Double(bounds.height))
            ReelShare.shared.step(game)                // the reel as a video: on a frame, once the last is in
            var dt = lastStep == 0 ? 0 : link.targetTimestamp - lastStep
            if slowTV {
                // Whole refreshes, as whole sim steps. The link's times wobble by microseconds, enough
                // to run one step on a frame and three on the next: an even picture of uneven movement.
                let n = (dt * 60).rounded()
                if n >= 1 && abs(dt * 60 - n) < 0.1 { dt = n * Game.step }
            }
            renderer?.refresh(at: link.timestamp, every: link.duration)
            game.advance(dt)
            lastStep = link.targetTimestamp
            #if os(tvOS)
            // -padscript: whether the scripted pad started a drift, for a test nobody is watching.
            if game.traffic.taxi.freeDrift != drifted, UserDefaults.standard.string(forKey: "padscript") != nil {
                drifted.toggle()
                print("[pad] drift \(drifted ? "began" : "ended")")
            }
            #endif
            t1 = CACurrentMediaTime()
            ClipStillsAid.step(game)                   // -newmove: a New Move card on demand
            GameUI.shared.feed(game, size: bounds.size)
            t2 = CACurrentMediaTime()
            syncRenderer()
            askForStill(game)
            askForPaper(game)
            t3 = CACurrentMediaTime()
        }
        // Under a shut iris the screen is black: draw nothing. Asking for a drawable there is also
        // what stalled — the black covers the layer, Core Animation stops handing drawables back,
        // and `nextDrawable()` waited out its full second, twice per run end.
        if ReelShare.shared.busy {
            // The highlight reel is being drawn as a video (UI/ReelShare.swift): into its own texture, and
            // nothing to the screen, which is under its panel.
            if let renderer { ReelShare.shared.draw(renderer) }
        } else if let film = game?.clips.film {
            // A New Move card is filming its clip (Game/MoveClip.swift): the city through the clip's
            // camera into the card's own layer, and this layer not presented at all, so it holds its
            // last frame, the city as the card found it (moveclip.js's `#freeze-frame` still). Nothing
            // until SwiftUI has put the card's layer up.
            if let card = ClipLayerUIView.current, card.ready {
                CATransaction.begin()
                CATransaction.setDisableActions(true)
                card.metalLayer.opacity = Float(film.alpha)     // the loop's seam, over the print's white
                CATransaction.commit()
                renderer?.frame(layer: card.metalLayer)
            }
        } else if let reels = game?.crash?.reels, reels.active, !reels.full {
            // The highlight reel in the run-end card (Game/ReelWire.swift): the city into the card's own
            // layer, and nothing into this one, which is behind the blackout. Nothing at all on the still.
            if reels.showing, let card = ReelLayerUIView.current, card.ready { renderer?.frame(layer: card.metalLayer, print: reels.onPaper) }
        } else if (!GameUI.shared.model.irisShut || game?.crash?.reels?.full == true) && !SplashDirector.shared.hidesGame
                    && !(GameUI.shared.model.paperUp && GameUI.shared.model.paperCity != nil && game?.crash?.reels?.full != true) {
            // Under the startup screen's opaque black, once its warm frames are drawn, nothing.
            renderer?.frame(layer: metalLayer)
        }
        noteHitch(t0, t1, t2, t3, CACurrentMediaTime())
    }

    /// A frame whose main-thread time, or gap since the last one (SwiftUI's layout and commit run
    /// between our callbacks), is over 25 ms (the gap: or a frame and a half, if longer): logged with where it went, and what screen was up.
    private var lastStepEnd = 0.0
    private func noteHitch(_ t0: Double, _ t1: Double, _ t2: Double, _ t3: Double, _ t4: Double) {
        defer { lastStepEnd = t4 }
        let outside = lastStepEnd == 0 ? 0 : t0 - lastStepEnd
        let late = max(0.025, 1.5 / Double(fpsCap))   // at 30 the usual gap is itself over 25 ms
        guard t4 - t0 > 0.025 || outside > late else { return }
        log(String(format: "[hitch] t=%.2f game %.1f feed %.1f sync %.1f encode %.1f between %.1f ms screen %@",
                   t0, (t1 - t0) * 1000, (t2 - t1) * 1000, (t3 - t2) * 1000, (t4 - t3) * 1000, outside * 1000,
                   "\(GameUI.shared.model.screen)"))
    }

    /// The run-end still (game/polaroid.js PHOTO.HOLD): on the first frame the iris is down on its
    /// subject, this frame is drawn offscreen and cropped round the circle instead of presented.
    private func askForStill(_ game: Game) {
        guard let renderer, let crash = game.crash, let at = crash.takeStillRequest(), bounds.width > 0 else { return }
        let ds = metalLayer.drawableSize
        let crop = RunEndStill.crop(width: Double(ds.width), height: Double(ds.height),
                                    scale: Double(ds.width / bounds.width), at: at)
        let outW = Int(min(RunEndStill.WIDTH, Double(crop.width)))
        let outH = Int((Double(outW) / RunEndStill.ASPECT).rounded())
        renderer.stillRequest = .init(crop: crop, outW: outW, outH: outH) { [weak crash] image in crash?.still = image }
    }

    /// The front page's two pictures (UI/FrontPageView.swift), off one frame drawn as `askForStill`'s is: the
    /// whole city, to stand behind the page, and the photo, which is the iris's still where the ending had
    /// one and the middle of this frame where it did not.
    private var paperAsked = 0
    private func askForPaper(_ game: Game) {
        let model = GameUI.shared.model
        guard model.paperUp, let id = model.runEnd?.id, id != paperAsked, let renderer, bounds.width > 0 else { return }
        paperAsked = id
        let ds = metalLayer.drawableSize, still = game.crash?.still
        let outW = Int(min(1748, ds.width)), outH = Int((Double(outW) * ds.height / ds.width).rounded())
        renderer.stillRequest = .init(crop: CGRect(origin: .zero, size: ds), outW: outW, outH: outH) { city in
            guard let city, model.runEnd?.id == id else { return }
            model.paperCity = UIImage(cgImage: city)
            // polaroid.js `STILL_CROP`: six tenths of the height, 16:10, off the middle.
            let h = 0.6 * Double(city.height), w = min(Double(city.width), h * RunEndStill.ASPECT)
            let middle = CGRect(x: (Double(city.width) - w) / 2, y: (Double(city.height) - h) / 2, width: w, height: h)
            DispatchQueue.global(qos: .userInitiated).async {
                let photo = (still ?? city.cropping(to: middle)).flatMap(printed).map { UIImage(cgImage: $0) }
                DispatchQueue.main.async { if model.runEnd?.id == id { model.paperPhoto = photo } }
            }
        }
    }

    /// Hands the frame's state to the renderer: the vehicles' instances and the game's camera.
    private func syncRenderer() {
        guard let game, let renderer else { return }
        renderer.instances = game.vehicles()
        renderer.geometries = game.geometries()
        renderer.pointLights = game.pointLights()
        renderer.shared = game.shaderState()
        if let door = game.doorPatch() { renderer.patchPositions("garage-door", door.positions, version: door.version) }
        for m in game.positionPatches(bake: { [unowned renderer] in renderer.bakedPositions($0) }) {
            renderer.patchPositions(m.name, m.now, version: m.version)
        }
        for p in game.taxiPatches(bake: { [unowned renderer] in renderer.bakedMesh($0) }) {
            if let positions = p.positions { renderer.patchPositions(p.name, positions, version: p.version) }
            if let normals = p.normals { renderer.patchNormals(p.name, normals, version: p.version) }
            if let colors = p.colors { renderer.patchColors(p.name, colors, version: p.version) }
        }
        if let film = game.clips.film {
            renderer.camera = film.camera(near: game.camera.near, far: game.camera.far)
            renderer.waterTime = Float(game.waterTime)
            renderer.edgeFogTime = Float(game.edgeFogTime)
            if renderer.weatherOn {
                renderer.weather = game.weatherInputs()
                renderer.pointsHigh = Float(film.card.h)
            }
        } else if renderer.kit != nil {
            let c = game.camera
            // -wide <k>: draw the same frame k times wider, to see the board around the taxi in a still.
            let wide = max(1, UserDefaults.standard.double(forKey: "wide"))
            renderer.camera = (c.viewMatrix, Float(c.halfHeight * wide), Float(c.near), Float(c.far))
            renderer.waterTime = Float(game.waterTime)
            renderer.edgeFogTime = Float(game.edgeFogTime)
            if renderer.weatherOn {
                renderer.weather = game.weatherInputs()
                let reels = game.crash?.reels
                let card = reels?.active == true && reels?.full == false ? ReelLayerUIView.current : nil
                renderer.pointsHigh = Float((card ?? self).bounds.height)
            }
            let taxi = game.traffic.taxi
            ComicInk.step(x: taxi.x, z: taxi.z, loco: taxi.boost && !taxi.boostEasing && !taxi.crashed, clock: game.waterTime)
            renderer.garage = game.garageShot
            if let shot = game.garageShot {
                // Indoors: its own camera and lamp, and none of the city's weather or lamps.
                renderer.camera = (shot.view, shot.halfHeight, shot.near, shot.far)
                renderer.weather = nil
                renderer.pointLights = []
            }
        }
    }

    private var addressesLogged = false
    private func second() {
        guard let renderer else { return }
        seconds += 1
        qualityAids()
        let s = renderer.tick()
        let ds = metalLayer.drawableSize
        let line = String(format: "[native] t=%d fps %.0f held %@ gpu med %.2f ms p95 %.2f ms thermal %@ drawable %dx%d alloc %d MB",
                          seconds, s.fps, s.held, s.median, s.p95, thermalName(), Int(ds.width), Int(ds.height), renderer.device.currentAllocatedSize / 1_000_000)
        log(line)
        if holdFor > 0, let pace = renderer.pacer?.drainSecond() { log(pace) }
        // Whatever kept a frame off the screen this second, and what else can hold the picture.
        if let why = renderer.faults.drainSecond() {
            let m = GameUI.shared.model
            log("[frame] \(why); film \(game?.clips.film != nil) iris shut \(m.irisShut) replaying \(m.replaying) screen \(m.screen) " +
                "allocated \(renderer.device.currentAllocatedSize / 1_000_000) MB")
            if UserDefaults.standard.bool(forKey: "addrlog"), renderer.faults.streak > 0, !addressesLogged { addressesLogged = true; renderer.logAddresses() }
        }
        if UserDefaults.standard.integer(forKey: "addrlog") == seconds { renderer.logAddresses() }   // `-addrlog <s>`
        label.text = String(format: " %@  %.0f fps\n GPU med %.2f p95 %.2f ms  %@", settings.tag, s.fps, s.median, s.p95, thermalName())
        // -grab <s>: at that second, the live frame as the renderer draws it (its MSAA, its pen, the
        // drawable's size) written to Documents/grab-<tag>.png, for a still from the phone itself.
        if let g = UserDefaults.standard.object(forKey: "grab") as? NSNumber ?? (UserDefaults.standard.string(forKey: "grab").flatMap { Int($0) }.map { NSNumber(value: $0) }),
           seconds == g.intValue {
            let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            renderer.writeStill(to: docs.appendingPathComponent("grab-\(settings.tag).png").path, size: (Int(ds.width), Int(ds.height)))
            log("[native] grab-\(settings.tag).png written")
        }
        if settings.duration > 0 && Double(seconds) >= settings.duration {
            let sum = renderer.summary()
            let json = String(data: try! JSONEncoder().encode(sum), encoding: .utf8)!
            if let pacer = renderer.pacer, pacer.keep { print(pacer.rows().joined(separator: "\n")) }
            log("SUMMARY \(settings.tag) \(json) thermal \(thermalName())")
            let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            try? json.write(to: docs.appendingPathComponent("summary-\(settings.tag).json"), atomically: true, encoding: .utf8)
            exit(0)
        }
    }

    private func log(_ line: String) {
        print(line)
        fflush(stdout)
        guard let logURL, let h = try? FileHandle(forWritingTo: logURL) else { return }
        h.seekToEndOfFile()
        h.write((line + "\n").data(using: .utf8)!)
        try? h.close()
    }

    private func thermalName() -> String {
        switch ProcessInfo.processInfo.thermalState {
        case .nominal: return "nominal"
        case .fair: return "fair"
        case .serious: return "serious"
        case .critical: return "critical"
        @unknown default: return "unknown"
        }
    }
}

