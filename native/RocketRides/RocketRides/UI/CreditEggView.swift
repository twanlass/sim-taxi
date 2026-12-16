// src/game/creditegg.js's views: the pixel Claude beside his credit (`ClaudeMark`), and the layer
// the taxi drives across (`CreditEggLayer`, over the whole title screen and clipped to it, as
// `.title-egg`). Both draw `CreditEgg.pose(at:)` off one `CreditEggRun`, whose clock starts at the
// tap; the timings, the grids and the easings are UI/CreditEgg.swift.
//
// The sound is the startup screen's (Audio/SplashSound.swift): the Loco launch as the flame lights
// and the roar as it boosts, faded with the car, at the game's mix, under mute and the effects
// slider (SplashSound is nil when muted or at the slider's bottom). Reduce Motion: the tap does
// nothing, as `stillPlease()` on the web. `-eggat <ms>` holds the run at that time for a still.
import SwiftUI

/// The run's state: when it began and where it was measured from. One per title screen.
final class CreditEggRun: ObservableObject {
    @Published private(set) var started: Date?
    @Published private(set) var place: CreditEgg.Placement?
    /// `-eggat <ms>`: the run held at that time after a tap made by itself, silent.
    let frozen: Double? = UserDefaults.standard.object(forKey: "eggat") != nil ? UserDefaults.standard.double(forKey: "eggat") : nil
    /// The mark's box and the screen's width, in the title screen's coordinates, kept current by the
    /// mark so the tap can measure off them (`claude.getBoundingClientRect()`).
    var markRect: CGRect = .zero
    var rootWidth: Double = 0
    private var sound: SplashSound?
    private var work: [DispatchWorkItem] = []

    var running: Bool { started != nil }

    /// Milliseconds since the tap.
    func elapsed(_ now: Date) -> Double {
        if let frozen { return frozen }
        guard let started else { return -1 }
        return now.timeIntervalSince(started) * 1000
    }

    func pose(_ now: Date) -> CreditEgg.Pose {
        guard let place else { return CreditEgg.Pose() }
        return CreditEgg.pose(at: elapsed(now), place)
    }

    /// The button's click. Ignored mid-run (`button.disabled`) and under reduced motion.
    func tap() {
        if (running && elapsed(Date()) < CreditEgg.BACK) || Game.reducedMotion() || markRect.width <= 0 { return }
        cancel()
        place = CreditEgg.Placement(markX: markRect.minX, markY: markRect.minY, markW: markRect.width, markH: markRect.height, rootWidth: rootWidth)
        started = Date()
        if frozen != nil { return }
        sound = SplashSound()
        let rev = CreditEgg.PULL_UP + CreditEgg.HOP
        at(rev) { [weak self] in self?.sound?.play("locoLaunch", 1) }
        at(rev + CreditEgg.REV) { [weak self] in self?.sound?.play("locoActivate", 1) }
        at(rev + CreditEgg.REV + CreditEgg.BOOST) { [weak self] in self?.sound?.fadeLoco(0.4) }
        at(CreditEgg.BACK) { [weak self] in
            let s = self?.sound
            self?.sound = nil
            DispatchQueue.main.asyncAfter(deadline: .now() + CreditEgg.CLOSE_AFTER / 1000) { s?.close() }
        }
        at(CreditEgg.BACK + CreditEgg.POP) { [weak self] in
            self?.started = nil
            self?.place = nil
            self?.work = []
        }
    }

    /// The credits page is left mid-run: everything stops, Claude back in his spot.
    func cancel() {
        for w in work { w.cancel() }
        work = []
        sound?.fadeAll(0.05)
        sound?.close()
        sound = nil
        if frozen == nil {
            started = nil
            place = nil
        }
    }

    private func at(_ ms: Double, _ fn: @escaping () -> Void) {
        let w = DispatchWorkItem(block: fn)
        work.append(w)
        DispatchQueue.main.asyncAfter(deadline: .now() + ms / 1000, execute: w)
    }
}

/// One character grid at `CELL` points a cell, one path per colour (`pixelSvg`).
struct PixelGrid: View {
    var grid: [String]

    var body: some View {
        let runs = CreditEgg.cells(grid)
        let c = CreditEgg.CELL
        Canvas { ctx, _ in
            for run in runs {
                var path = Path()
                for (x, y) in run.cells { path.addRect(CGRect(x: Double(x) * c, y: Double(y) * c, width: c, height: c)) }
                ctx.fill(path, with: .color(Color(hex: run.colour)))
            }
        }
        .frame(width: Double(grid[0].count) * c, height: Double(grid.count) * c)
    }
}

/// `.title-credit-claude`: the mascot after the name, a button with 6 points of slop round it.
struct ClaudeMark: View {
    @ObservedObject var egg: CreditEggRun

    var body: some View {
        TimelineView(.animation(paused: !egg.running || egg.frozen != nil)) { ctx in
            let p = egg.pose(ctx.date)
            PixelGrid(grid: CreditEgg.CLAUDE)
                .background(GeometryReader { g in
                    Color.clear
                        .onAppear { measured(g.frame(in: .named(CreditEggLayer.SPACE))) }
                        .onChange(of: g.frame(in: .named(CreditEggLayer.SPACE))) { measured($0) }
                })
                // CSS `translate(...) scale(...)` about the centre: the scale, then the move.
                .scaleEffect(p.claudeScale)
                .offset(x: p.claudeX, y: p.claudeY)
                .opacity(p.claudeOpacity)
        }
        .padding(6)
        .contentShape(Rectangle())
        .onTapGesture { egg.tap() }
        .padding(-6)
        .accessibilityLabel("Claude")
        .accessibilityAddTraits(.isButton)
    }

    private func measured(_ r: CGRect) {
        egg.markRect = r
        // `-eggat`: the run starts by itself once the page has laid out.
        if egg.frozen != nil, !egg.running, r.width > 0 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { egg.tap() }
        }
    }
}

/// `.title-egg`: the taxi, its flame and its rider, over the whole screen and clipped to it.
struct CreditEggLayer: View {
    static let SPACE = "title-egg"
    @ObservedObject var egg: CreditEggRun
    var size: CGSize

    var body: some View {
        ZStack(alignment: .topLeading) {
            if egg.running {
                TimelineView(.animation(paused: egg.frozen != nil)) { ctx in
                    let p = egg.pose(ctx.date)
                    if p.layer {
                        ZStack(alignment: .topLeading) {
                            PixelGrid(grid: CreditEgg.FLAME)
                                .scaleEffect(x: p.flameScale, y: 1, anchor: .trailing)
                                .offset(x: CreditEgg.FLAME_LEFT, y: CreditEgg.FLAME_TOP)
                                .opacity(p.flame ? 1 : 0)
                            PixelGrid(grid: CreditEgg.TAXI)
                            PixelGrid(grid: CreditEgg.RIDER).opacity(p.rider ? 1 : 0)
                        }
                        .offset(x: p.taxiX, y: p.taxiY)
                    }
                }
            }
        }
        .frame(width: size.width, height: size.height, alignment: .topLeading)
        .clipped()
        .allowsHitTesting(false)
        .onAppear { egg.rootWidth = size.width }
        .onChange(of: size.width) { egg.rootWidth = $0 }
    }
}
