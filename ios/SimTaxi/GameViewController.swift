import UIKit
import WebKit

/// Hosts the game's `WKWebView` and owns everything the web layer cannot do for itself.
///
/// The controlling idea: **the shell adds capability, it does not adjust layout.** `index.html` and
/// `src/util/viewport.js` already solve notches, home indicators, rotation and cold-start viewport
/// settling, and they solve them against measurements taken on real hardware (the comments in both
/// files record the numbers). So the web view is pinned to the window's full bounds and left alone.
/// Anything UIKit does to "help" here — a safe-area inset, an automatic content inset, a scroll
/// view that bounces — fights code that is already correct and better tested.
final class GameViewController: UIViewController {

    /// The scheme the bundled build is served on. Any string works as long as it is not a scheme
    /// WebKit already handles (`http`, `https`, `file`, `about`, `data`…), which it refuses to let
    /// an app override.
    private static let scheme = "simtaxi"
    private static let startURL = URL(string: "\(scheme)://app/index.html")!

    /// `PALETTE.splashVoid` from `src/palette.js`: black, as is the `background_color` in the web
    /// manifest, `LaunchScreen.storyboard` and the page itself until the city has drawn
    /// (`html.booting` in `index.html`). A cold start goes launch screen, web view, page, startup
    /// screen (`src/game/splash.js`), and every one of those hand-offs has to be the same colour or
    /// it flashes. It used to be the sky's `#DCEDF7` throughout, which made the whole load a pale
    /// blue screen.
    private static let backdrop = UIColor.black

    private var webView: WKWebView!

    /// Held here because `WKUserContentController` is the only other thing retaining it, and that
    /// is owned by the configuration rather than by us. See `HapticsBridge.swift` for why it is a
    /// standalone object and not an extension on this class.
    private let haptics = HapticsBridge()

    /// The Drive panel's Copy (`src/game/drivetune.js`): the page is served off `simtaxi://`, which
    /// WebKit does not count as a secure context, so `navigator.clipboard` is not there to call.
    private let clipboard = ClipboardBridge()

    /// The phone's thermal state, for the resolution governor (`src/util/thermal.js`). Release too:
    /// it is how a shipped build steps down before the GPU throttles rather than after.
    private let thermal = ThermalBridge()

    #if DEBUG
    /// `?perf` captures, written into the app's container for `tools/ios-perf.mjs pull`.
    private let perf = PerfBridge()
    #endif

    /// The page to load. In a DEBUG build a launch argument can add a query string —
    /// `xcrun devicectl device process launch … com.twanlass.rocketrides --query "perf&hitch"`, which
    /// is what `tools/ios-perf.mjs launch` sends — because the app otherwise has no way to take a URL
    /// parameter, and every diagnostic in the game (`?perf`, `?hitch`, `?diag`, `?bench`) is one.
    /// Release ignores it, so a shipped build always opens the plain game.
    private static var launchURL: URL {
        #if DEBUG
        let args = ProcessInfo.processInfo.arguments
        if let at = args.firstIndex(of: "--query"), at + 1 < args.count {
            let query = args[at + 1].trimmingCharacters(in: CharacterSet(charactersIn: "?"))
            // `--query park`: load nothing. The app is frontmost, so the idle timer stays off and the
            // phone stays awake and unlocked, but there is no game drawing to heat it. This is how
            // `tools/ios-perfloop.mjs` cools the phone between runs on a phone whose Auto-Lock cannot
            // be set to Never: killing the app to cool let it lock after 5 minutes, and every launch
            // after that failed with "Locked".
            if query == "park" { return URL(string: "about:blank")! }
            if !query.isEmpty, let url = URL(string: "\(startURL.absoluteString)?\(query)") { return url }
        }
        #endif
        return startURL
    }

    /// Game Center: sign-in, the Arcade score and Apple's leaderboard screen. Held for the same
    /// reason as `haptics`; it holds this controller and the web view back weakly.
    private let gameCenter = GameCenterBridge()

    /// Which way up the game wants the phone: portrait, or landscape for Joystick mode. See
    /// `OrientationBridge` at the foot of this file.
    private let orientationBridge = OrientationBridge()

    override func loadView() {
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(BundleSchemeHandler(), forURLScheme: Self.scheme)

        // The game is silent today (there is no audio anywhere in `src/`), but these are the two
        // settings that decide whether it *can* make a sound later, and getting them wrong shows up
        // as "audio works in Safari, not in the app". Inline playback stops iOS taking media
        // fullscreen; the empty `mediaTypesRequiringUserActionForPlayback` lifts the gesture
        // requirement, which a game needs because its sounds are triggered by simulation events
        // rather than by the tap that happens to precede them.
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []

        // **The native flag, injected before any of the page's own script runs.**
        // `.atDocumentStart` matters: `index.html`'s inline error handler reads `window.__native`
        // as it evaluates, and it evaluates ahead of the module bundle precisely so it can catch a
        // context-creation failure. See `src/util/platform.js` for why this is a runtime global
        // rather than a build-time constant — the short version is that it keeps one `dist/`
        // shipping to both the web and the App Store.
        // The version and build ride along for the title menu's foot (`nativeVersion()` in
        // platform.js), read from Info.plist so they are whatever Xcode Cloud stamped on this
        // archive. JSON-encoded rather than interpolated, so no value can break out of the script.
        let info = Bundle.main.infoDictionary ?? [:]
        let version: [String: String] = [
            "version": info["CFBundleShortVersionString"] as? String ?? "",
            "build": info["CFBundleVersion"] as? String ?? "",
        ]
        let versionJSON = (try? JSONSerialization.data(withJSONObject: version))
            .flatMap { String(data: $0, encoding: .utf8) } ?? "null"
        let flag = WKUserScript(
            source: "window.__native = true; window.__nativeVersion = \(versionJSON);",
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        )
        config.userContentController.addUserScript(flag)

        // **Haptics**, the one capability here that the web build cannot fake: `navigator.vibrate`
        // has never shipped in Safari, so on the open web this game has no route to the Taptic
        // Engine at all. `src/util/haptics.js` posts an event name to this handler and no-ops
        // everywhere else.
        config.userContentController.add(haptics, name: HapticsBridge.name)
        #if DEBUG
        config.userContentController.add(perf, name: PerfBridge.name)
        #endif
        config.userContentController.add(gameCenter, name: GameCenterBridge.name)
        config.userContentController.add(orientationBridge, name: OrientationBridge.name)
        config.userContentController.add(clipboard, name: ClipboardBridge.name)
        config.userContentController.add(thermal, name: ThermalBridge.name)

        webView = WKWebView(frame: .zero, configuration: config)
        gameCenter.host = self
        orientationBridge.host = self
        gameCenter.webView = webView

        // Not a document. Every one of these turns off a browser affordance that reads as a bug in
        // a game: rubber-banding the whole city when a drag runs past the edge of the screen,
        // scrolling a viewport that is already exactly one screen tall, and pinch-zooming a fixed
        // 3/4 camera that has no zoom. `contentInsetAdjustmentBehavior = .never` is the one that
        // matters most — the default insets the content by the safe area, which would double up on
        // the `env(safe-area-inset-*)` padding the CSS already applies and push the HUD inward
        // twice.
        webView.scrollView.bounces = false
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.scrollView.pinchGestureRecognizer?.isEnabled = false
        webView.isOpaque = true
        webView.backgroundColor = Self.backdrop
        webView.scrollView.backgroundColor = Self.backdrop
        webView.allowsBackForwardNavigationGestures = false

        // Safari Web Inspector against the running app — Develop ▸ <device> ▸ Rocket Rides. This is the
        // only realistic way to debug the game on device: it gives the console `?diag` prints to,
        // the network pane that shows what the scheme handler served, and a storage inspector for
        // the `localStorage` question. DEBUG only, so a shipped build is not inspectable.
        #if DEBUG
        if #available(iOS 16.4, *) { webView.isInspectable = true }
        #endif

        view = webView
    }

    override func viewDidLoad() {
        super.viewDidLoad()

        // **Keep the screen awake.** There is no wake-lock code anywhere in `src/` — the Web
        // Wake Lock API is not available in WKWebView, so the web build simply cannot do this and
        // the screen dims mid-run. A fare has a 60-second clock and a player who is thinking rather
        // than tapping is still playing, so the idle timer's "no input means idle" assumption is
        // just wrong for this game. Set for the app's lifetime rather than per-run: iOS clears it
        // automatically whenever the app is not frontmost, which is exactly the scope wanted, and
        // it saves plumbing a run-state signal across the bridge for something the OS already does.
        UIApplication.shared.isIdleTimerDisabled = true

        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(pauseGame),
                           name: UIApplication.willResignActiveNotification, object: nil)

        webView.load(URLRequest(url: Self.launchURL))
    }

    /// Game Center sign-in starts once the controller is on screen, because the first thing it may
    /// do is present Apple's sign-in sheet, and a controller not yet in a window cannot present.
    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        gameCenter.start()
    }

    /// Pause the run when the app stops being frontmost — a call, a notification pulled into a full
    /// screen, the app switcher.
    ///
    /// Without this, a fare's clock keeps draining behind whatever took the screen and the player
    /// comes back to a run they lost while not looking at it. WebKit stops firing
    /// `requestAnimationFrame` in the background, but the fare clocks are budgeted in *wall* time
    /// and `frame()` reconciles against it on the next tick, so the deadline is gone regardless.
    ///
    /// Driven through `window.__taxi`, the hook `docs/architecture.md` documents, rather than a new
    /// message channel: `pause` is already exposed there and `setPaused` is already the supported
    /// way to move it, including all the things a pause has to get right (releasing a held boost,
    /// clamping the frame delta on resume). Every hop is optional-chained because this can fire
    /// before the bundle has evaluated, and because `pause` is deliberately `null` in shot mode.
    @objc private func pauseGame() {
        webView.evaluateJavaScript("window.__taxi?.pause?.setPaused?.(true)", completionHandler: nil)
    }

    // MARK: - Chrome

    /// No status bar. The game draws edge to edge and the HUD keeps its own clearance from the
    /// hardware via the `--safe-*` custom properties in `index.html`. Paired with
    /// `UIViewControllerBasedStatusBarAppearance = false` in Info.plist so this is honoured.
    override var prefersStatusBarHidden: Bool { true }

    /// Defer the home-indicator gesture on first touch. The bottom of the screen is where the Loco
    /// Mode pill and the brake live — both are *hold* controls, and a thumb that rests there is
    /// exactly the gesture iOS reads as a swipe home. Deferring means the first swipe reveals the
    /// indicator instead of backgrounding a run in progress.
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { .bottom }

    /// Landscape, either way round (Tyler, 2026-12-06: "default and lock the game to landscape
    /// mode"), which puts the stick under the left thumb and the pedals under the right like a
    /// controller. The app launches that way; the page can still ask for portrait through
    /// `OrientationBridge` under `?orient=classic` with Joystick mode off, which is the only thing
    /// the portrait entry in Info.plist is still there for. Turning the phone mid-run within the
    /// chosen pair is fine; across it is not, since that slides the HUD out from under the thumbs.
    /// Upside-down is left out, as iOS does for Face ID phones.
    ///
    /// iPhone only (`TARGETED_DEVICE_FAMILY = 1`), so there is no iPad branch: on an iPad the app
    /// runs in iPhone compatibility mode, where the idiom reads `.phone` anyway.
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        orientationBridge.mask
    }
}

/// Answers `window.webkit.messageHandlers.orientation.postMessage("landscape" | "portrait")` from
/// `src/util/orientation.js`. In this file rather than its own so the Xcode project needs no new
/// entry. A separate object for the same reason as `HapticsBridge`: the content controller retains
/// its handlers, so the controller is held weakly here.
final class OrientationBridge: NSObject, WKScriptMessageHandler {
    static let name = "orientation"

    weak var host: UIViewController?
    private(set) var mask: UIInterfaceOrientationMask = .landscape

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let next: UIInterfaceOrientationMask = (message.body as? String) == "landscape" ? .landscape : .portrait
        guard next != mask else { return }
        mask = next
        guard let host else { return }
        if #available(iOS 16.0, *) {
            host.setNeedsUpdateOfSupportedInterfaceOrientations()
            host.view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: next)) { _ in }
        } else {
            let want: UIInterfaceOrientation = next == .landscape ? .landscapeRight : .portrait
            UIDevice.current.setValue(want.rawValue, forKey: "orientation")
            UIViewController.attemptRotationToDeviceOrientation()
        }
    }
}

/// Answers `window.webkit.messageHandlers.clipboard.postMessage("<text>")` from the Drive panel's
/// Copy (`src/game/drivetune.js`) by putting the text on the pasteboard. In this file for the same
/// reason as `OrientationBridge`: the Xcode project needs no new entry.
final class ClipboardBridge: NSObject, WKScriptMessageHandler {
    static let name = "clipboard"

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let text = message.body as? String else { return }
        UIPasteboard.general.string = text
    }
}

/// Answers `window.webkit.messageHandlers.thermal.postMessage("subscribe")` from
/// `src/util/thermal.js` by calling `window.__thermal("nominal" | "fair" | "serious" | "critical")`
/// at once and again on every `thermalStateDidChangeNotification`. No web API exposes the thermal
/// state, and it is the one early warning there is: an iPhone 16 Pro held 60 fps until the state
/// reached serious and then fell to 35-45, so the governor (`src/game/governor.js`) steps the
/// resolution down at fair to put that off. The `?perf` capture notes each state from the same
/// subscription. In this file for the same reason as `OrientationBridge`.
final class ThermalBridge: NSObject, WKScriptMessageHandler {
    static let name = "thermal"

    /// The page that subscribed. A reload subscribes again and replaces it.
    private weak var listener: WKWebView?
    private var observer: NSObjectProtocol?

    deinit {
        if let observer { NotificationCenter.default.removeObserver(observer) }
    }

    private static var stateName: String {
        switch ProcessInfo.processInfo.thermalState {
        case .nominal: return "nominal"
        case .fair: return "fair"
        case .serious: return "serious"
        case .critical: return "critical"
        @unknown default: return "unknown"
        }
    }

    /// The notification arrives on whatever thread changed the state; the web view wants the main one.
    private func tell() {
        let name = Self.stateName
        DispatchQueue.main.async { [weak self] in
            self?.listener?.evaluateJavaScript("window.__thermal?.('\(name)')", completionHandler: nil)
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard (message.body as? String) == "subscribe" else { return }
        listener = message.webView
        if observer == nil {
            observer = NotificationCenter.default.addObserver(
                forName: ProcessInfo.thermalStateDidChangeNotification, object: nil, queue: nil
            ) { [weak self] _ in self?.tell() }
        }
        tell()
    }
}
