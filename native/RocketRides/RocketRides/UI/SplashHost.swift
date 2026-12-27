// The startup screen in the app (docs/native.md, "The startup screen"): what is on screen from the
// first frame SwiftUI presents until the title. boot.js's order, which is the whole point:
//
//   1. The word first. `SplashDirector.launch()` runs in the App's init, before the first body: it
//      reads Data/splash.json (the word, ~0.4 MB), builds the splash's own four pipelines and puts
//      the HUD on `.splash`, so the first layout already holds `SplashMetalView`, whose first
//      display-link tick draws ROCKET RIDES. The launch screen before it is the same black
//      (Info.plist `UILaunchScreen`, the `SplashVoid` colour).
//   2. The game behind it, off the main thread (App.swift `GameView.load`): the city and kit read,
//      every pipeline compiled, the Game built. Its progress drives the load bar (`progress`). The
//      splash's own scene (the taxi and the pools, Data/splashscene.json) is read there too.
//   3. Ready: the game is attached on the main thread and drawn for `WARM_FRAMES` under the word,
//      then the drop (or the quick fade: a tap during the load, or Reduce Motion). The title goes up
//      under the splash as its fade starts, and the splash leaves the tree when the fade is done.
//
// `[launch]` lines time it from the process's own start (docs/native.md, "Reading a cold launch").
import SwiftUI
import UIKit
import Metal
import QuartzCore

/// The process's start, from the kernel (`kinfo_proc.kp_proc.p_starttime`): what a cold launch is
/// measured from, since everything before `main` (dyld, the Swift runtime) is part of it too.
private func processStart() -> Double {
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
    guard sysctl(&mib, 4, &info, &size, nil, 0) == 0 else { return Date().timeIntervalSince1970 }
    let t = info.kp_proc.p_un.__p_starttime
    return Double(t.tv_sec) + Double(t.tv_usec) / 1e6
}

final class SplashDirector: ObservableObject {
    static let shared = SplashDirector()
    /// The splash is in the tree: the Metal view over everything, the bar over it.
    @Published private(set) var covering = false

    private(set) var renderer: SplashRenderer?
    private(set) var player: SplashPlayer?
    /// splash.js `WARM_FRAMES`: the game's frames drawn behind the black before the drop.
    static let WARM_FRAMES = 3

    private let started = processStart()
    private var marks: Set<String> = []
    /// `-splash <t>`: held at timeline time t once the game is ready, for stills (the web's `?splashat`).
    let holdAt: Double? = UserDefaults.standard.string(forKey: "splash").flatMap(Double.init)

    private var ready = false
    private var skipped = false
    private var warm = 0
    private var gameReady = false
    private var onTitle: (() -> Void)?
    private var loadStage = (share: 0.0, from: CACurrentMediaTime())
    weak var view: SplashMetalView?

    /// Seconds since the process started.
    func now() -> Double { Date().timeIntervalSince1970 - started }

    /// One `[launch]` line, once per mark.
    func mark(_ what: String, _ detail: String = "") {
        guard !marks.contains(what) else { return }
        marks.insert(what)
        let line = String(format: "[launch] %@ at %.3f s", what, now()) + (detail.isEmpty ? "" : " (\(detail))")
        // NSLog: on a device this is the unified log (Console, `idevicesyslog`), as well as stderr.
        NSLog("%@", line)
    }

    /// Whether this launch opens on the splash at all: not for a still, a preview, a run launched
    /// straight into play (`-play`, `-steps`: main.js's `?title=off`), or `-splash off`.
    static func wanted() -> Bool {
        let d = UserDefaults.standard
        if d.string(forKey: "splash") == "off" || d.string(forKey: "uipreview") != nil || d.bool(forKey: "frozen") { return false }
        if d.string(forKey: "splash").flatMap(Double.init) != nil { return true }
        return d.string(forKey: "still") == nil && d.object(forKey: "play") == nil && d.integer(forKey: "steps") == 0
    }

    /// The App's init: the word, before anything else loads.
    func launch() {
        mark("app init")
        guard SplashDirector.wanted(), let device = MTLCreateSystemDefaultDevice(),
              let url = Bundle.main.url(forResource: "splash", withExtension: "json") else { return }
        do {
            let data = try SplashData.load(url)
            renderer = try SplashRenderer(device: device, data: data)
            let size = UIScreen.main.bounds.size
            let p = SplashPlayer(data: data, aspect: Double(max(size.width, size.height) / max(1, min(size.width, size.height))))
            p.sound = SplashSound()
            player = p
        } catch {
            print("[launch] splash failed to load: \(error)")
            return
        }
        covering = true
        GameUI.shared.model.screen = .splash
        loadStage = (0, CACurrentMediaTime())
        GameUI.shared.model.loadCaption = LoadBar.CITY_LINE
        mark("splash ready")
    }

    // MARK: - The load

    /// The loader's progress (any thread): `step` is Renderer's ("city", "compile") or the game's
    /// ("game", "attached"); `fraction` how far through it.
    func progress(_ step: String, _ fraction: Double) {
        DispatchQueue.main.async { [self] in
            guard covering else { return }
            let m = GameUI.shared.model
            switch step {
            case "city":
                mark("city read")
                loadStage = (LoadBar.CITY_SHARE, CACurrentMediaTime())
                m.loadCaption = LoadBar.LINK_LINE
            case "compile":
                loadStage = (LoadBar.compileShare(fraction), CACurrentMediaTime())
                m.loadCaption = LoadBar.LINK_LINE
            case "game":
                mark("pipelines compiled")
                loadStage = (LoadBar.warmShare(0), CACurrentMediaTime())
                m.loadCaption = LoadBar.SLICE_LINES[5].1   // "Fuelling the taxi…"
            case "traffic":
                loadStage = (LoadBar.warmShare(0.5), CACurrentMediaTime())
                m.loadCaption = LoadBar.SLICE_LINES[8].1   // "Starting the traffic…"
            default:
                loadStage = (1, CACurrentMediaTime())
            }
        }
    }

    /// The splash's own scene, read on the loader's thread.
    func loadScene() {
        guard let renderer, let player else { return }
        do {
            let ambient = try AmbientData(Bundle.main.url(forResource: "ambient", withExtension: "json")!)
            let pools = SplashPools(ambient: ambient)
            let file = try SplashSceneFile.load(Bundle.main.url(forResource: "splashscene", withExtension: "json")!)
            renderer.attachScene(file, skids: pools.skids, part: player.part)
            DispatchQueue.main.async { player.attach(pools: pools) }
        } catch { print("[launch] splash scene failed to load: \(error)") }
    }

    /// The game is attached (main thread). `title` puts the title up; it runs as the fade starts.
    func gameAttached(title: @escaping () -> Void) {
        gameReady = true
        onTitle = title
        mark("game ready")
        GameUI.shared.model.loadProgress = nil   // the bar fades with the load done
        if !covering { title() }
    }

    /// Whether the game's own frame is worth drawing: not under the opaque splash once it is warm.
    var hidesGame: Bool { covering && warm >= SplashDirector.WARM_FRAMES && (player?.fadeFrom ?? .infinity) == .infinity }

    // MARK: - Frames

    /// One display-link tick of the splash: `dt` real seconds.
    func tick(_ dt: Double) -> SplashDrawState? {
        guard let player else { return nil }
        let m = GameUI.shared.model
        if !gameReady {
            // splash.js's load bar: shown after SHOW_DELAY, creeping toward the next share.
            let since = (CACurrentMediaTime() - loadStage.from) * 1000
            if now() > LoadBar.SHOW_DELAY / 1000 {
                let creep = loadStage.share == 0
                    ? 0.02 + (LoadBar.CITY_SHARE * 0.95 - 0.02) * (1 - pow(1 - min(1, since / LoadBar.CREEP_MS), 3))
                    : loadStage.share
                if m.loadProgress == nil || abs((m.loadProgress ?? 0) - creep) > 0.004 { m.loadProgress = max(m.loadProgress ?? 0, creep) }
            }
            return player.drawState()
        }
        if !ready {
            guard player.sim != nil else { return player.drawState() }
            warm += 1
            if warm < SplashDirector.WARM_FRAMES { return player.drawState() }
            ready = true
            if let t = holdAt {
                if t >= SPLASH_WAIT_START { player.hold(at: t) }
                mark("held", String(format: "t = %.3f", player.clock))
                return player.drawState()
            }
            player.start()
            mark("drop")
            if skipped || Game.reducedMotion() { beginFade(SPLASH_SKIP_FADE) }
            return player.drawState()
        }
        if holdAt != nil { return player.drawState() }
        player.step(dt)
        if player.fadeDue { beginFade(SPLASH_FADE) }
        if player.finished { finish() }
        return player.drawState()
    }

    private func beginFade(_ length: Double) {
        guard let player, player.fadeFrom == .infinity else { return }
        player.beginFade(length)
        mark("fade", length == SPLASH_SKIP_FADE ? "skipped" : "")
        // The title under the fading splash (main.js: the title is up under the splash root).
        onTitle?()
        onTitle = nil
        view?.fade(length)
    }

    private func finish() {
        guard covering else { return }
        (player?.sound as? SplashSound)?.close()
        covering = false
        mark("title")
        player = nil
        renderer = nil
    }

    /// A tap anywhere (splash.js's `pointerdown`): before the game is ready it only asks for the
    /// quick fade later; after, it is the quick fade.
    func tap() {
        guard covering else { return }
        if !ready { skipped = true; return }
        if holdAt != nil { return }
        beginFade(SPLASH_SKIP_FADE)
    }
}

/// The splash's canvas: a CAMetalLayer of its own over the game, driven by its own display link.
final class SplashMetalView: UIView {
    override class var layerClass: AnyClass { CAMetalLayer.self }
    private var metalLayer: CAMetalLayer { layer as! CAMetalLayer }
    private var link: CADisplayLink?
    private var last: CFTimeInterval = 0
    private var firstShown = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        let director = SplashDirector.shared
        director.view = self
        metalLayer.device = director.renderer?.device
        metalLayer.pixelFormat = SplashRenderer.colorFormat
        metalLayer.isOpaque = true
        metalLayer.contentsScale = UIScreen.main.nativeScale
        contentScaleFactor = metalLayer.contentsScale
        backgroundColor = .black
        let link = CADisplayLink(target: self, selector: #selector(step))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 60, preferred: 60)
        link.add(to: .main, forMode: .common)
        self.link = link
    }
    required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        let s = metalLayer.contentsScale
        metalLayer.drawableSize = CGSize(width: (bounds.width * s).rounded(), height: (bounds.height * s).rounded())
        if bounds.height > 0 { SplashDirector.shared.player?.resize(Double(bounds.width / bounds.height)) }
    }

    @objc private func step() {
        guard bounds.width > 0, let link else { return }
        let director = SplashDirector.shared
        let dt = last == 0 ? 1.0 / 60 : link.targetTimestamp - last
        last = link.targetTimestamp
        guard let st = director.tick(dt), let renderer = director.renderer else {
            if !director.covering { link.invalidate(); self.link = nil }
            return
        }
        let first = !firstShown
        let drew = renderer.frame(layer: metalLayer, st, presented: first ? { director.mark("word up", "first splash frame presented") } : nil)
        if drew && first { firstShown = true }
    }

    /// The root's CSS opacity transition, `ease-in` (UIKit's ease-in is the same curve).
    func fade(_ seconds: Double) {
        UIView.animate(withDuration: seconds, delay: 0, options: [.curveEaseIn, .allowUserInteraction]) { self.alpha = 0 }
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) { SplashDirector.shared.tap() }
}

struct SplashHost: UIViewRepresentable {
    func makeUIView(context: Context) -> SplashMetalView { SplashMetalView(frame: .zero) }
    func updateUIView(_ uiView: SplashMetalView, context: Context) {}
}
