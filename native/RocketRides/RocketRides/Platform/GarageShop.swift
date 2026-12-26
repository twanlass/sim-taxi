#if os(iOS)
import UIKit
import WebKit

/// The garage's room: the web's `/garage/` page (src/garage/shop.js) over the game, for the length of a
/// visit. The port of game/garageshop.js, with a web view where the web has a frame.
///
/// The page is `Data/garage.html`, one file with its script, styles and pictures inside it
/// (`node tools/garagebundle.mjs`), which also carries the few lines that talk to this class. It is
/// served over a scheme of its own because its settings travel in the URL's query and the page needs an
/// origin to have storage.
///
/// Built for each visit and thrown away after, as the web does on a phone: the city's own graphics are
/// what has to stay. The build starts as the taxi turns in (`warm`), behind the game.
@MainActor final class GarageShop: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKURLSchemeHandler {
    // garageshop.js: how long the black may last before the visit is given up on, the fade off whatever is
    // behind, and how long a room is kept for a visit that never came to it.
    private static let LOAD_MAX = 20.0, FADE = 0.32, UNUSED_MAX = 30.0
    private static let SCHEME = "rocketgarage"

    private weak var window: UIWindow?
    private var web: WKWebView?
    private var ready = false
    private var visit: (ShopVisit, ShopTill)?
    private var shown = false           // the room has been told who came in
    private var timer: Timer?
    private var began = 0.0

    init(window: UIWindow) { self.window = window }

    /// Start building the room, unseen. Safe to call at any time.
    func warm() {
        guard web == nil, let window else { return }
        began = CACurrentMediaTime()
        ready = false
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(self, forURLScheme: GarageShop.SCHEME)
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "garage")
        config.preferences.isTextInteractionEnabled = false
        let view = WKWebView(frame: window.bounds, configuration: config)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.isOpaque = false
        view.backgroundColor = .black
        view.scrollView.backgroundColor = .black
        view.scrollView.isScrollEnabled = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.pinchGestureRecognizer?.isEnabled = false
        view.navigationDelegate = self
        view.accessibilityElementsHidden = true
        #if DEBUG
        if #available(iOS 16.4, *) { view.isInspectable = true }
        #endif
        // Under the game rather than hidden: a web view that is not showing does not get to draw.
        window.insertSubview(view, at: 0)
        web = view
        let ratio = min(window.screen.scale, 2)
        view.load(URLRequest(url: URL(string: "\(GarageShop.SCHEME)://shop/?renderer=classic&holiday=off&host=1&ratio=\(ratio)")!))
        wait(GarageShop.UNUSED_MAX) { [weak self] in self?.drop() }
    }

    /// Go in. The view covers the game in one step and is black until the room is lit.
    func open(_ who: ShopVisit, _ till: ShopTill) {
        guard visit == nil else { return }
        warm()
        guard let web, let window else { till.onFail(); return }
        visit = (who, till)
        shown = false
        web.accessibilityElementsHidden = false
        window.bringSubviewToFront(web)
        wait(GarageShop.LOAD_MAX) { [weak self] in self?.close { $0.onFail() } }
        if ready { enter() }
    }

    private func enter() {
        guard let web, let window, let (who, _) = visit, !shown else { return }
        shown = true
        timer?.invalidate()
        var object = who.object()
        let s = window.safeAreaInsets
        object["safe"] = ["top": s.top, "right": s.right, "bottom": s.bottom, "left": s.left]
        guard let data = try? JSONSerialization.data(withJSONObject: object), let json = String(data: data, encoding: .utf8) else {
            close { $0.onFail() }
            return
        }
        web.evaluateJavaScript("openShop(\(json)); null") { [weak self] _, error in
            guard let error else { return }
            print("[garage] would not open: \(error)")
            self?.close { $0.onFail() }
        }
    }

    /// Back to the game, which carries on under the view as it fades.
    private func close(_ then: (ShopTill) -> Void) {
        guard let (_, till) = visit else { return }
        visit = nil
        timer?.invalidate()
        then(till)
        guard let view = web else { return }
        letGo(view)
        view.isUserInteractionEnabled = false
        UIView.animate(withDuration: GarageShop.FADE, delay: 0, options: .curveEaseOut, animations: { view.alpha = 0 },
                       completion: { _ in view.removeFromSuperview() })
    }
    private func drop() {
        guard visit == nil, let view = web else { return }
        letGo(view)
        view.removeFromSuperview()
    }
    /// The configuration holds its message handler, so the page has to be parted from this class by hand.
    private func letGo(_ view: WKWebView) {
        timer?.invalidate()
        view.configuration.userContentController.removeAllScriptMessageHandlers()
        view.navigationDelegate = nil
        web = nil
        ready = false
    }
    private func wait(_ seconds: Double, _ then: @escaping () -> Void) {
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { _ in then() }
    }
    /// The page is gone. A visit already under way ends as if the player had left: what is paid for is on the taxi.
    private func lost(_ why: String) {
        print("[garage] \(why)")
        if visit == nil { drop() } else if shown { close { $0.onLeave() } } else { close { $0.onFail() } }
    }

    // MARK: The page's side

    /// `{ kind: 'ready' | 'failed' | 'lost' | 'pay' | 'roll' | 'leave' }` (tools/garagebundle.mjs).
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        let body = message.body as? [String: Any] ?? [:]
        var answer: Any?
        switch body["kind"] as? String {
        case "ready":
            ready = true
            print(String(format: "[garage] built in %.0f ms", (CACurrentMediaTime() - began) * 1000))
            if visit != nil { enter() }
        case "pay": visit?.1.onPay(body["ids"] as? [String] ?? [])
        case "roll": answer = (visit?.1.onReroll(body["price"] as? Double ?? 0)).map { ShopVisit.object($0) }
        case "leave": close { $0.onLeave() }
        case let kind: lost("the page says \(kind ?? "nothing"): \(body["why"] ?? "")")
        }
        replyHandler(answer, nil)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { lost("the page's process was ended") }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        lost("did not load: \(error)")
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.path.isEmpty || url.path == "/",
              let file = Bundle.main.url(forResource: "garage", withExtension: "html"), let data = try? Data(contentsOf: file),
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                                             headerFields: ["Content-Type": "text/html; charset=utf-8", "Content-Length": "\(data.count)"]) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        task.didReceive(response)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
#endif
