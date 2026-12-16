// The native app's entry (docs/native.md). Draws a station (the city bake plus a frozen frame's
// movers) with the ambient traffic running in the Swift sim over it (slice 2), or as one still with
// -still. Started from native/MetalSpike/SpikeApp.swift.
import SwiftUI
import UIKit
import QuartzCore

@main
struct RocketRidesApp: App {
    var body: some Scene {
        WindowGroup {
            ZStack {
                GameHost().ignoresSafeArea()
                GameOverlay()   // the 2D interface (UI/GameOverlay.swift)
            }
                .statusBarHidden(true)
                .persistentSystemOverlays(.hidden)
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

    override init(frame: CGRect) {
        super.init(frame: frame)
        setvbuf(stdout, nil, _IONBF, 0)
        // The web's localStorage: the week, the mode, the scores, the flags (Game/Progress.swift).
        Progress.pageStore = DefaultsStore.shared
        let native = UIScreen.main.nativeScale
        settings = Settings.fromArguments(nativeScale: native)
        guard let device = MTLCreateSystemDefaultDevice() else { return }
        do { renderer = try Renderer(device: device, settings: settings) } catch { print("[native] load failed: \(error)"); return }
        // -frozen 1: the kit as it was baked, from the bake's own camera (the look's parity still).
        if (settings.live || renderer?.kit != nil) && !UserDefaults.standard.bool(forKey: "frozen") {
            do {
                game = try Game(kit: renderer?.kit)
                game!.fastWeatherSetting = { GameSettings.shared.get().fastWeather }
                game!.traffic.warmup(UserDefaults.standard.double(forKey: "warmup"))
                // -steps <n>: that many fixed steps before the first frame (a still of a run under way).
                // -drive "dx,dy": a thumb held on the stick at that push, with the gas down, for those steps.
                if let d = UserDefaults.standard.string(forKey: "drive")?.split(separator: ",").compactMap({ Double($0) }), d.count == 2 {
                    game!.stick = StickVector(dx: d[0], dy: d[1], len: (d[0] * d[0] + d[1] * d[1]).squareRoot())
                    game!.setPedal("gas")
                }
                for _ in 0..<UserDefaults.standard.integer(forKey: "steps") { game!.frame(Game.step) }
                if UserDefaults.standard.bool(forKey: "strike") { game!.strikeNow() }
                // -close "zoom[,x,z]": a stills aid, the camera cut onto the taxi (or onto x, z) at that zoom
                // (PLAY_ZOOM is 52; smaller is closer), as the web's `__taxi.controller.cutTo`.
                if let c = UserDefaults.standard.string(forKey: "close")?.split(separator: ",").compactMap({ Double($0) }), let zoom = c.first, zoom > 0 {
                    let t = game!.traffic.taxi
                    game!.camera.cutTo(c.count == 3 ? c[1] : t.x, c.count == 3 ? c[2] : t.z, zoom, 0, game!.aspect)
                }
                // -door "side,angle": the taxi's rear door held open (+1 right flank, -1 left), as the web's
                // `__taxi.traffic.setTaxiDoor(side, angle)`, for a still of the door against the web's.
                if let d = UserDefaults.standard.string(forKey: "door")?.split(separator: ",").compactMap({ Double($0) }), d.count == 2 {
                    game!.traffic.setTaxiDoor(d[0], d[1])
                }
                game!.pose()
                syncRenderer()
                GameUI.shared.attach(game!)   // the stick and the pedals drive it (UI/GameBridge.swift)
            } catch { print("[native] sim load failed: \(error)") }
        }

        if let still = settings.still {
            renderer?.writeStill(to: still)
            exit(0)
        }

        isMultipleTouchEnabled = true
        metalLayer.device = device
        metalLayer.pixelFormat = Renderer.colorFormat
        metalLayer.framebufferOnly = !settings.metalFX   // the MetalFX output is blitted in
        metalLayer.maximumDrawableCount = 3
        metalLayer.contentsScale = settings.metalFX ? native : settings.scale
        contentScaleFactor = metalLayer.contentsScale
        ClipLayerUIView.scale = metalLayer.contentsScale   // the New Move clip at the city's own density

        label.font = .monospacedSystemFont(ofSize: 11, weight: .medium)
        label.textColor = .white
        label.backgroundColor = UIColor(white: 0, alpha: 0.55)
        label.numberOfLines = 2
        addSubview(label)
        label.isHidden = !UserDefaults.standard.bool(forKey: "hud")   // -hud 1: the timing overlay (docs/native.md)

        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        logURL = docs.appendingPathComponent("perf-\(settings.tag).log")
        try? "".write(to: logURL!, atomically: true, encoding: .utf8)
        log("[native] config \(settings.tag): scale \(settings.scale) metalfx \(settings.metalFX) shadows \(settings.shadows) fps \(settings.fps) " +
            "thermal \(thermalName())")

        let link = CADisplayLink(target: self, selector: #selector(step))
        let r = Float(settings.fps)
        link.preferredFrameRateRange = CAFrameRateRange(minimum: r, maximum: r, preferred: r)
        link.add(to: .main, forMode: .common)
        self.link = link
        timer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in self?.second() }
    }

    required init?(coder: NSCoder) { fatalError() }

    // The interim controls, until the HUD's own stick and pedals land (docs/native.md): a thumb
    // anywhere on the left half is the stick, centred where it came down; the right half is the
    // pedals, gas on its right and brake on its left, and a thumb can slide between the two.
    private var stickTouch: UITouch?
    private var stickCentre = CGPoint.zero
    private var pedalTouch: UITouch?
    /// A touch that came down on a fare: a tap, if it lifts close to where it landed.
    private var tapTouch: (touch: UITouch, at: CGPoint)?
    /// Where every touch came down: one that lifts close by is a tap, which the tutorial answers
    /// wherever it lands (its `click` listener on window, main.js L5571 `shouldIgnoreTap`).
    private var touchStarts: [ObjectIdentifier: CGPoint] = [:]

    private func ndc(_ p: CGPoint) -> SIMD2<Double> {
        SIMD2(Double(p.x / bounds.width) * 2 - 1, 1 - Double(p.y / bounds.height) * 2)
    }

    private func readTouches() {
        guard let game else { return }
        if let t = stickTouch {
            let p = t.location(in: self)
            let dx = Double(p.x - stickCentre.x), dy = Double(p.y - stickCentre.y)
            game.stick = StickVector(dx: dx, dy: dy, len: (dx * dx + dy * dy).squareRoot())
        } else { game.stick = nil }
        if let t = pedalTouch {
            game.setPedal(t.location(in: self).x > bounds.width * 0.78 ? "gas" : "brake")
        } else { game.setPedal(nil) }
    }
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        if let game, game.skipReplay() { return }    // a tap anywhere skips the crash replay (main.js skipReplay)
        // A tap on the city skips the vignette (main.js skipVignette), and a repair visit unless it
        // lands on a rider or a package.
        if let game, game.skipOpening(at: touches.first.map { ndc($0.location(in: self)) }) { return }
        for t in touches {
            let p = t.location(in: self)
            touchStarts[ObjectIdentifier(t)] = p
            // A rider's or a package's tap target wins over the controls under it (game/pick.js
            // answers first on the web).
            if tapTouch == nil, let game, game.isJobTap(ndc(p)) {
                tapTouch = (t, p)
                continue
            }
            if p.x < bounds.width * 0.5 { if stickTouch == nil { stickTouch = t; stickCentre = p } }
            else if pedalTouch == nil { pedalTouch = t }
        }
        readTouches()
    }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) { readTouches() }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        for t in touches {
            if let at = touchStarts.removeValue(forKey: ObjectIdentifier(t)) {
                let p = t.location(in: self)
                if hypot(p.x - at.x, p.y - at.y) < 16 { game?.shell?.tapped() }
            }
            if let tap = tapTouch, t === tap.touch {
                let p = t.location(in: self)
                if hypot(p.x - tap.at.x, p.y - tap.at.y) < 16 { _ = game?.tap(ndc(p)) }
                tapTouch = nil
            }
            if t === stickTouch {
                // A touch the stick had that never left its spot is a tap on whatever building is
                // under it (the depot, the burger joint, the gas station): on the web the picker
                // answers any tap the stick did not swipe.
                let at = stickCentre
                if hypot(t.location(in: self).x - at.x, t.location(in: self).y - at.y) < 16 {
                    _ = game?.tap(ndc(t.location(in: self)), buildingsOnly: true)
                }
                stickTouch = nil
            }
            if t === pedalTouch { pedalTouch = nil }
        }
        readTouches()
    }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { touchesEnded(touches, with: event) }

    override func layoutSubviews() {
        super.layoutSubviews()
        let s = metalLayer.contentsScale
        metalLayer.drawableSize = CGSize(width: (bounds.width * s).rounded(), height: (bounds.height * s).rounded())
        label.frame = CGRect(x: safeAreaInsets.left + 8, y: 8, width: 520, height: 32)
    }

    @objc private func step() {
        guard bounds.width > 0 else { return }
        let t0 = CACurrentMediaTime()
        var t1 = t0, t2 = t0, t3 = t0
        if let game, let link {
            game.viewSize = SIMD2(Double(bounds.width), Double(bounds.height))
            game.advance(lastStep == 0 ? 0 : link.targetTimestamp - lastStep)
            lastStep = link.targetTimestamp
            t1 = CACurrentMediaTime()
            ClipStillsAid.step(game)                   // -newmove: a New Move card on demand
            GameUI.shared.feed(game, size: bounds.size)
            t2 = CACurrentMediaTime()
            syncRenderer()
            t3 = CACurrentMediaTime()
        }
        // Under a shut iris the screen is black: draw nothing. Asking for a drawable there is also
        // what stalled — the black covers the layer, Core Animation stops handing drawables back,
        // and `nextDrawable()` waited out its full second, twice per run end.
        if let film = game?.clips.film {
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
        } else if !GameUI.shared.model.irisShut { renderer?.frame(layer: metalLayer) }
        noteHitch(t0, t1, t2, t3, CACurrentMediaTime())
    }

    /// A frame whose main-thread time, or gap since the last one (SwiftUI's layout and commit run
    /// between our callbacks), is over 25 ms: logged with where it went, and what screen was up.
    private var lastStepEnd = 0.0
    private func noteHitch(_ t0: Double, _ t1: Double, _ t2: Double, _ t3: Double, _ t4: Double) {
        defer { lastStepEnd = t4 }
        let outside = lastStepEnd == 0 ? 0 : t0 - lastStepEnd
        guard t4 - t0 > 0.025 || outside > 0.025 else { return }
        log(String(format: "[hitch] t=%.2f game %.1f feed %.1f sync %.1f encode %.1f between %.1f ms screen %@",
                   t0, (t1 - t0) * 1000, (t2 - t1) * 1000, (t3 - t2) * 1000, (t4 - t3) * 1000, outside * 1000,
                   "\(GameUI.shared.model.screen)"))
    }

    /// Hands the frame's state to the renderer: the vehicles' instances and the game's camera.
    private func syncRenderer() {
        guard let game, let renderer else { return }
        renderer.instances = game.vehicles()
        renderer.geometries = game.geometries()
        renderer.pointLights = game.pointLights()
        renderer.shared = game.shaderState()
        if let door = game.doorPatch() { renderer.patchPositions("garage-door", door.positions, version: door.version) }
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
                renderer.pointsHigh = Float(bounds.height)
            }
        }
    }

    private func second() {
        guard let renderer else { return }
        seconds += 1
        let s = renderer.tick()
        let ds = metalLayer.drawableSize
        let line = String(format: "[native] t=%d fps %.0f gpu med %.2f ms p95 %.2f ms thermal %@ drawable %dx%d",
                          seconds, s.fps, s.median, s.p95, thermalName(), Int(ds.width), Int(ds.height))
        log(line)
        label.text = String(format: " %@  %.0f fps\n GPU med %.2f p95 %.2f ms  %@", settings.tag, s.fps, s.median, s.p95, thermalName())
        if settings.duration > 0 && Double(seconds) >= settings.duration {
            let sum = renderer.summary()
            let json = String(data: try! JSONEncoder().encode(sum), encoding: .utf8)!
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

