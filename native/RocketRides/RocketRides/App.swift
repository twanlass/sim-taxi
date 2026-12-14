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
            GameHost()
                .ignoresSafeArea()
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
        let native = UIScreen.main.nativeScale
        settings = Settings.fromArguments(nativeScale: native)
        guard let device = MTLCreateSystemDefaultDevice() else { return }
        do { renderer = try Renderer(device: device, settings: settings) } catch { print("[native] load failed: \(error)"); return }
        if settings.live {
            do {
                game = try Game()
                game!.traffic.warmup(UserDefaults.standard.double(forKey: "warmup"))
                renderer?.instances = game!.vehicles()
            } catch { print("[native] sim load failed: \(error.localizedDescription)") }
        }

        if renderer?.kit != nil {
            let cam = CityCamera(aspect: 852.0 / 393, zoom: PLAY_ZOOM, fit: { 393.0 / 844 / QUARTER_VIEW.zoom })
            let d = UserDefaults.standard
            cam.cutTo(d.double(forKey: "camx"), d.double(forKey: "camz"), PLAY_ZOOM, 0, 852.0 / 393)
            renderer?.camera = (cam.viewMatrix, Float(cam.halfHeight), 1, 1400)
        }
        if let still = settings.still {
            renderer?.writeStill(to: still)
            exit(0)
        }

        metalLayer.device = device
        metalLayer.pixelFormat = Renderer.colorFormat
        metalLayer.framebufferOnly = !settings.metalFX   // the MetalFX output is blitted in
        metalLayer.maximumDrawableCount = 3
        metalLayer.contentsScale = settings.metalFX ? native : settings.scale
        contentScaleFactor = metalLayer.contentsScale

        label.font = .monospacedSystemFont(ofSize: 11, weight: .medium)
        label.textColor = .white
        label.backgroundColor = UIColor(white: 0, alpha: 0.55)
        label.numberOfLines = 2
        addSubview(label)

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

    override func layoutSubviews() {
        super.layoutSubviews()
        let s = metalLayer.contentsScale
        metalLayer.drawableSize = CGSize(width: (bounds.width * s).rounded(), height: (bounds.height * s).rounded())
        label.frame = CGRect(x: safeAreaInsets.left + 8, y: 8, width: 520, height: 32)
    }

    @objc private func step() {
        guard bounds.width > 0 else { return }
        if let game, let link {
            game.advance(lastStep == 0 ? 0 : link.targetTimestamp - lastStep)
            lastStep = link.targetTimestamp
            renderer?.instances = game.vehicles()
        }
        renderer?.frame(layer: metalLayer)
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

/// The simulation the app runs: the baked network (Data/sim.json) and the traffic on it, stepped at
/// the web's fixed 1/60 whatever the display does, so a run is the run `tools/trace.mjs` traces.
final class Game {
    let net: RoadNet
    let rig: Rig
    let traffic: Traffic
    private var pending = 0.0
    static let step = 1.0 / 60

    init() throws {
        guard let url = Bundle.main.url(forResource: "sim", withExtension: "json") else {
            throw NSError(domain: "RocketRides", code: 3, userInfo: [NSLocalizedDescriptionKey: "sim.json is not in the bundle: run tools/simstate.mjs"])
        }
        net = try RoadNet.load(url)
        cityNet = net
        rig = try Rig.load(url)
        // The game's own run at shot mode's seed: the city is 71624 and the traffic draws from run + 44.
        traffic = Traffic(net: net, rng: Rng(71624 + 44), count: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
    }

    /// Real time in, whole sim steps out; a long hitch is not caught up on.
    func advance(_ seconds: Double) {
        pending = min(pending + max(0, seconds), 0.25)
        while pending >= Game.step - 1e-9 {
            traffic.update(Game.step)
            pending -= Game.step
        }
    }

    func vehicles() -> [String: InstanceSet] { traffic.vehicleInstances(rig: rig) }
}
