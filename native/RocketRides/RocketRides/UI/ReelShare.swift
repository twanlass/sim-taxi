// src/game/reelshare.js: sharing the highlight reel (Tyler, 2026-12-29: "I'd love to explore a share feature
// so players can save their reel to social… probs needs a lil rocket rides watermark to bring folks to the
// game"). One lap of it drawn again as an upright video with the game's name in the corner, handed to the
// share sheet. `-reelshare classic` is `?reelshare=classic`: the reel with no Share button.
//
// The reel is drawn by the game rather than filmed, so nothing is captured off the screen: `ReelWire.filmStep`
// moves it a thirtieth of a second at a time however fast the phone is, the renderer draws each frame into a
// texture of the video's own size (`Renderer.film`), and AVAssetWriter encodes them. Nothing is uploaded: what
// leaves the phone is what the player sends from their own share sheet.
//
// One tap here, where the web needs two: the sheet does not have to be opened inside a tap.
//
// The Apple TV has no share sheet: `on` is false there and nothing below `#if os(iOS)` exists.
import SwiftUI
import UIKit
#if os(iOS)
import AVFoundation
import CoreVideo
#endif

final class ReelShare: ObservableObject {
    static let shared = ReelShare()
    /// What TikTok, Reels and Shorts show full screen.
    static let W = 1080, H = 1920
    /// The last picture held, dimmed, with the name across it: seconds, and how long it takes to come up.
    static let CARD_HOLD = 1.3, CARD_IN = 0.25
    static let SITE = "rocketrides.gg"

    #if os(iOS)
    static let on = UserDefaults.standard.string(forKey: "reelshare") != "classic" && UserDefaults.standard.string(forKey: "reel") != "classic"
    #else
    static let on = false
    #endif

    enum State: Equatable { case idle, filming(Double), failed }
    @Published private(set) var state = State.idle
    weak var game: Game?

    /// A lap is being drawn: the screen is not.
    var busy: Bool { phase != .none }

    private enum Phase { case none, draw, inFlight, delivered }
    private var phase = Phase.none

    #if os(iOS)
    private var film: Film?
    private var job = 0             // counts the films; an older one's frames see it move and are dropped
    private var url: URL?           // this run's, kept: asked for again it is there at once

    /// The Share button.
    func begin() {
        guard ReelShare.on, phase == .none else { return }
        if let url { present(url); return }
        guard let reels = game?.crash?.reels, let seconds = reels.filmBegin() else { return }
        let total = max(1, Int(((seconds + ReelShare.CARD_HOLD) * ReelWire.SHARE_FPS).rounded()))
        guard let film = Film(total: total) else { reels.filmEnd(); state = .failed; return }
        job += 1
        self.film = film
        phase = .draw
        state = .filming(0)
    }

    /// Before the game's frame: the reel on by one of the video's, once the last one drawn is in it.
    func step(_ game: Game) {
        guard phase != .none, let film else { return }
        guard let reels = game.crash?.reels, reels.filming else { cancel(); return }      // the reel was put away under it
        guard phase == .delivered else { return }
        if film.failed { cancel(); state = .failed; return }
        if reels.filmStep() { phase = .draw; return }
        // The lap is over: the game has its frame back, and the card and the file are finished behind it.
        reels.filmEnd()
        phase = .none
        self.film = nil
        let mine = job
        film.finish { [weak self] url in
            guard let self, mine == self.job else { return }
            guard let url else { self.state = .failed; return }
            self.url = url
            self.state = .idle
            self.present(url)
        }
    }

    /// In place of the screen's frame.
    func draw(_ renderer: Renderer) {
        guard phase == .draw, let film else { return }
        let mine = job
        let taken = renderer.film(width: ReelShare.W, height: ReelShare.H) { [weak self] rows in
            film.add(rows)
            let k = film.progress
            DispatchQueue.main.async {
                guard let self, mine == self.job, self.phase == .inFlight else { return }
                self.phase = .delivered
                self.state = .filming(k)
            }
        }
        if taken { phase = .inFlight }
    }

    /// The ✕ on the panel, or the reel put away under it.
    func cancel() {
        job += 1
        film?.cancel()
        film = nil
        phase = .none
        state = .idle
        game?.crash?.reels?.filmEnd()
    }

    /// A new run: last run's video is not this one's.
    func reset() {
        cancel()
        if let url { try? FileManager.default.removeItem(at: url) }
        url = nil
    }

    func dismissFailure() { if state == .failed { state = .idle } }

    private func present(_ url: URL) {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first(where: { $0.activationState == .foregroundActive }),
              var top = (scene.windows.first { $0.isKeyWindow } ?? scene.windows.first)?.rootViewController else { return }
        while let next = top.presentedViewController { top = next }
        // The file alone: with a text or a link beside it some apps take that and leave the video.
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        // An iPad shows it as a popover, and will not without somewhere to point.
        sheet.popoverPresentationController?.sourceView = top.view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 1, height: 1)
        sheet.popoverPresentationController?.permittedArrowDirections = []
        top.present(sheet, animated: true)
    }
    #else
    func begin() {}
    func step(_ game: Game) {}
    func draw(_ renderer: Renderer) {}
    func cancel() {}
    func reset() {}
    func dismissFailure() {}
    #endif
}

#if os(iOS)
/// The game's name, two lines and the address, as reelshare.js `mark`: `size` px a line, with room round it
/// for the shadow. `anchor` is the left end (or the middle, `centred`) of the address's baseline in the image.
private struct Mark {
    let image: CGImage
    let anchor: CGPoint
    init?(size: CGFloat, centred: Bool) {
        let big = GameFont.ui(size, 700), small = GameFont.ui(size * 0.58, 700)
        let shadow = NSShadow()
        // Read over snow and night alike: an edge, not a box.
        shadow.shadowColor = UIColor(white: 0, alpha: 0.55)
        shadow.shadowBlurRadius = size * 0.35
        shadow.shadowOffset = CGSize(width: 0, height: size * 0.05)
        func text(_ s: String, _ font: UIFont, _ colour: UIColor) -> NSAttributedString {
            NSAttributedString(string: s, attributes: [.font: font, .foregroundColor: colour, .shadow: shadow])
        }
        let lines: [(NSAttributedString, UIFont, CGFloat)] = [
            (text("ROCKET", big, .white), big, size * 1.72),
            (text("RIDES", big, .white), big, size * 0.82),
            (text(ReelShare.SITE, small, UIColor(Color(hex: Press.yellow))), small, 0),
        ]
        let pad = ceil(size * 0.6)
        let wide = lines.map { $0.0.size().width }.max() ?? 0
        let w = ceil(wide + pad * 2), h = ceil(size * 1.72 + big.ascender + pad * 2)
        let base = h - pad
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        let drawn = UIGraphicsImageRenderer(size: CGSize(width: w, height: h), format: format).image { _ in
            for (line, font, up) in lines {
                let x = centred ? (w - line.size().width) / 2 : pad
                line.draw(at: CGPoint(x: x, y: base - up - font.ascender))
            }
        }
        guard let image = drawn.cgImage else { return nil }
        self.image = image
        anchor = CGPoint(x: centred ? w / 2 : pad, y: base)
    }
    /// Into a frame `h` tall, its anchor at (`x`, `y`) measured from the frame's top left.
    func draw(_ c: CGContext, _ x: CGFloat, _ y: CGFloat, frame h: CGFloat) {
        let iw = CGFloat(image.width), ih = CGFloat(image.height)
        c.draw(image, in: CGRect(x: x - anchor.x, y: h - (y - anchor.y) - ih, width: iw, height: ih))
    }
}

/// The file being written. Made and finished on the main thread; `add` is Metal's thread, one frame at a
/// time: the next is not drawn until this one is in (`ReelShare.step`).
private final class Film {
    private let writer: AVAssetWriter
    private let input: AVAssetWriterInput
    private let adaptor: AVAssetWriterInputPixelBufferAdaptor
    private let corner: Mark, name: Mark
    private let total: Int
    private let lock = NSLock()
    private var count = 0
    private var last: CVPixelBuffer?
    private var stopped = false
    private(set) var failed = false
    var progress: Double { lock.lock(); defer { lock.unlock() }; return min(1, Double(count) / Double(total)) }

    init?(total: Int) {
        let w = ReelShare.W, h = ReelShare.H
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("rocket-rides.mp4")
        try? FileManager.default.removeItem(at: url)
        guard let writer = try? AVAssetWriter(outputURL: url, fileType: .mp4),
              let corner = Mark(size: CGFloat(w) * 0.062, centred: false), let name = Mark(size: CGFloat(w) * 0.17, centred: true) else { return nil }
        // H.264: it is the one every app takes.
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: w, AVVideoHeightKey: h,
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 12_000_000, AVVideoExpectedSourceFrameRateKey: Int(ReelWire.SHARE_FPS),
                                              AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel] as [String: Any],
        ] as [String: Any])
        input.expectsMediaDataInRealTime = false
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: w, kCVPixelBufferHeightKey as String: h,
        ] as [String: Any])
        guard writer.canAdd(input) else { return nil }
        writer.add(input)
        writer.shouldOptimizeForNetworkUse = true
        guard writer.startWriting() else { return nil }
        writer.startSession(atSourceTime: .zero)
        self.writer = writer; self.input = input; self.adaptor = adaptor
        self.corner = corner; self.name = name; self.total = total
    }

    /// A buffer from the pool with `paint` run over its pixels, appended as the next frame.
    private func push(_ paint: (UnsafeMutableRawPointer, Int, CGContext) -> Void) {
        lock.lock(); let dead = stopped || failed; let n = count; lock.unlock()
        if dead { return }
        var made: CVPixelBuffer?
        guard let pool = adaptor.pixelBufferPool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &made) == kCVReturnSuccess, let buffer = made else { fail(); return }
        CVPixelBufferLockBaseAddress(buffer, [])
        let w = ReelShare.W, h = ReelShare.H, stride = CVPixelBufferGetBytesPerRow(buffer)
        let info = CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
        guard let base = CVPixelBufferGetBaseAddress(buffer),
              let c = CGContext(data: base, width: w, height: h, bitsPerComponent: 8, bytesPerRow: stride,
                                space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: info) else {
            CVPixelBufferUnlockBaseAddress(buffer, []); fail(); return
        }
        paint(base, stride, c)
        CVPixelBufferUnlockBaseAddress(buffer, [])
        // The encoder takes them as fast as it likes, which is not always as fast as they are drawn.
        var waited = 0
        while !input.isReadyForMoreMediaData && waited < 2000 { usleep(1000); waited += 1 }
        guard input.isReadyForMoreMediaData,
              adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(n), timescale: CMTimeScale(ReelWire.SHARE_FPS))) else { fail(); return }
        lock.lock(); count = n + 1; last = buffer; lock.unlock()
    }
    private func fail() { lock.lock(); failed = true; lock.unlock() }

    /// One frame of the lap: the city, and the name in the corner.
    func add(_ rows: UnsafeRawPointer?) {
        guard let rows else { fail(); return }
        let w = ReelShare.W, h = ReelShare.H
        push { base, stride, c in
            for y in 0..<h { memcpy(base + y * stride, rows + y * w * 4, w * 4) }
            // Clear of what TikTok and Reels lay over a video: the caption along the bottom, the buttons on the right.
            corner.draw(c, CGFloat(w) * 0.06, CGFloat(h) * 0.12, frame: CGFloat(h))
        }
    }

    /// The closing card over the last picture, then the file. `done` on the main thread, nil if it failed.
    func finish(_ done: @escaping (URL?) -> Void) {
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            let w = CGFloat(ReelShare.W), h = CGFloat(ReelShare.H)
            lock.lock(); let still = last; lock.unlock()
            if let still {
                let frames = Int((ReelShare.CARD_HOLD * ReelWire.SHARE_FPS).rounded())
                for i in 1...max(1, frames) {
                    let k = CGFloat(min(1, Double(i) / (ReelShare.CARD_IN * ReelWire.SHARE_FPS)))
                    push { base, stride, c in
                        CVPixelBufferLockBaseAddress(still, .readOnly)
                        if let from = CVPixelBufferGetBaseAddress(still) {
                            let rows = min(stride, CVPixelBufferGetBytesPerRow(still))
                            for y in 0..<ReelShare.H { memcpy(base + y * stride, from + y * CVPixelBufferGetBytesPerRow(still), rows) }
                        }
                        CVPixelBufferUnlockBaseAddress(still, .readOnly)
                        c.setAlpha(k)
                        c.setFillColor(UIColor(white: 0, alpha: 0.55).cgColor)
                        c.fill(CGRect(x: 0, y: 0, width: w, height: h))
                        name.draw(c, w / 2, h * 0.53 + (1 - k) * h * 0.02, frame: h)
                    }
                }
            }
            lock.lock(); let dead = stopped || failed || count == 0; lock.unlock()
            if dead {
                writer.cancelWriting()
                DispatchQueue.main.async { done(nil) }
                return
            }
            input.markAsFinished()
            writer.finishWriting { [self] in
                let url = writer.status == .completed ? writer.outputURL : nil
                DispatchQueue.main.async { done(url) }
            }
        }
    }

    func cancel() {
        lock.lock(); let was = stopped; stopped = true; lock.unlock()
        if !was { DispatchQueue.global(qos: .utility).async { [writer] in writer.cancelWriting() } }
    }
}
#endif

/// `.reel-share`: the yellow button. On the front page's photo, `printed` is the page's scale.
struct ReelShareButton: View {
    var printed: CGFloat? = nil

    var body: some View {
        let k = printed ?? 1, paper = printed != nil
        HStack(spacing: (paper ? 4 : 6) * k) {
            Image(systemName: "square.and.arrow.up").font(.system(size: (paper ? 13 : 15) * k, weight: .bold))
            Text("Share").font(.game((paper ? 14 : 16) * k, 700))
        }
        .foregroundColor(Color(hex: paper ? Press.ink : 0x111111))
        .padding(.leading, (paper ? 8 : 14) * k)
        .padding(.trailing, (paper ? 11 : 18) * k)
        .frame(height: (paper ? 30 : 44) * k)
        .background(RoundedRectangle(cornerRadius: paper ? 4 * k : 22, style: .continuous).fill(Color(hex: Press.yellow)))
        .contentShape(Rectangle())
        // Everything under it is a tap target of its own.
        .onTapGesture { ReelShare.shared.begin() }
        .accessibilityElement()
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel("Share your highlights")
        .accessibilityAction { ReelShare.shared.begin() }
    }
}

/// `#reel-share`: over everything while the video is made. The ✕ stops it.
struct ReelSharePanel: View {
    @ObservedObject var share: ReelShare
    var layout: HUDLayout

    var body: some View {
        if share.state != .idle {
            ZStack {
                Color(hex: 0x080A0E, 0.93)
                VStack(spacing: 14) {
                    Text(share.state == .failed ? "Couldn't make the video on this device." : "Making your video")
                        .font(.game(20, 700))
                        .foregroundColor(.white)
                        .multilineTextAlignment(.center)
                    if case .filming(let k) = share.state {
                        ZStack(alignment: .leading) {
                            Capsule().fill(Color.white.opacity(0.2))
                            Capsule().fill(Color(hex: Press.yellow)).frame(width: 220 * CGFloat(k))
                        }
                        .frame(width: 220, height: 6)
                    }
                }
                Image(systemName: "xmark")
                    .font(.system(size: 22, weight: .bold))
                    .foregroundColor(.white)
                    .frame(width: 48, height: 48)
                    .contentShape(Rectangle())
                    .onTapGesture { if share.state == .failed { share.dismissFailure() } else { share.cancel() } }
                    .accessibilityAddTraits(.isButton)
                    .accessibilityLabel("Close")
                    .padding(.trailing, 16 + layout.safe.right)
                    .padding(.top, 14 + layout.safe.top)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topTrailing)
            }
            .frame(width: layout.size.width, height: layout.size.height)
            // Nothing behind it hears a tap.
            .contentShape(Rectangle())
            .onTapGesture { share.dismissFailure() }
        }
    }
}
