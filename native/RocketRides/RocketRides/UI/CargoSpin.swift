// The bare load of `-cargochip classic`; the default is UI/LoadDiscs.swift, which takes its frames from here too.
//
// game/cargochip.js's turn: the load aboard turning once every 20 s (SPIN_MS) and bobbing, a live
// 42px WebGL render on the web. Here it is that render baked: `tools/uiassets.mjs` reads the chip's
// own canvas at 72 moments of one turn into a sheet per kind (`cargo-spin`, `-food`, `-donut`), and
// this plays it on wall time from the moment the load came aboard, cross-fading each frame into the
// next so a 5° step reads as a turn rather than a tick.
//
// Why a sheet and not a tiny live render: the chip is the same few hundred triangles at the same
// three-quarter view under the same afternoon light every time, and the renderer has no second
// scene or camera to put them in. Baked, it costs two image draws a frame and no GPU pass, no new
// pipeline and nothing to compile, and the pixels are the web's own. What it gives up: the web
// re-lights the chip with the city's sun every frame (the ⚙️ panel's day/night cycle), and its
// fly-in carries the world copy's extra spin in and eases it away (`spin`); both are the bake's
// fixed afternoon and the idle turn here. Reduce Motion parks it on frame 0, square, as on the web.
import SwiftUI
import UIKit

enum CargoSpin {
    static let FRAMES = 72
    static let COLS = 12
    static let SPIN = 20.0          // cargochip.js SPIN_MS, in seconds

    /// The sheet for a kind, cut into its frames once.
    private static var cache: [String: [UIImage]] = [:]
    static func frames(_ kind: String?, sheet: String = "cargo-spin") -> [UIImage]? {
        let name = kind == "food" || kind == "donut" ? "\(sheet)-\(kind!)" : sheet
        if let hit = cache[name] { return hit }
        guard let sheet = UIImage(named: name), let cg = sheet.cgImage else { return nil }
        let rows = (FRAMES + COLS - 1) / COLS
        let w = cg.width / COLS, h = cg.height / rows
        var out: [UIImage] = []
        for f in 0..<FRAMES {
            guard let cut = cg.cropping(to: CGRect(x: (f % COLS) * w, y: (f / COLS) * h, width: w, height: h)) else { return nil }
            out.append(UIImage(cgImage: cut, scale: sheet.scale, orientation: .up))
        }
        cache[name] = out
        return out
    }
}

/// The turning chip, or nil-equivalent `fallback` when the sheet is missing.
struct CargoSpinView<Fallback: View>: View {
    var kind: String?
    /// When the load came aboard: the turn is measured from here, so it opens square.
    var since: Date
    @ViewBuilder var fallback: () -> Fallback

    var body: some View {
        if let frames = CargoSpin.frames(kind) {
            if UIAccessibility.isReduceMotionEnabled || UserDefaults.standard.bool(forKey: "reducedmotion") {
                Image(uiImage: frames[0]).resizable()
            } else {
                // 30 Hz is plenty for a turn this slow: a frame lasts 0.28 s.
                TimelineView(.periodic(from: since, by: 1.0 / 30)) { ctx in
                    let u = max(0, ctx.date.timeIntervalSince(since)) / CargoSpin.SPIN * Double(CargoSpin.FRAMES)
                    let f = Int(u.rounded(.down))
                    let k = u - Double(f)
                    ZStack {
                        Image(uiImage: frames[f % CargoSpin.FRAMES]).resizable()
                        Image(uiImage: frames[(f + 1) % CargoSpin.FRAMES]).resizable().opacity(k)
                    }
                }
            }
        } else {
            fallback()
        }
    }
}
