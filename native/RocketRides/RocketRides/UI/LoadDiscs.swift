// src/game/loaddiscs.js: what is in the back, the package or the food, each in a disc of its own beside the rider's
// (UI/RidePortrait.swift) and drawn as they are: the disc in the color its drop-off wears, the black line, a top that
// clears the disc's edge, the same way in and out. One disc is one thing to drop off, and the last in the row is the one
// that goes.
//
// A load does the same slow turn every time, so its picture is the web's own, baked: `tools/uiassets.mjs --only discs`
// draws 72 frames of one turn, outline and all. The hop, the bob and the crop are here. `-cargochip classic` is the bare
// 42 pt load (UI/CargoSpin.swift).
import QuartzCore
import SwiftUI
import UIKit

enum LoadDiscs {
    static let on = UserDefaults.standard.string(forKey: "cargochip") != "classic"
    static let BOX = RidePortrait.DISC + RidePortrait.BORDER * 2, GAP: CGFloat = 8
    /// `STEP`, `BOB_MS`, `BOB_PX`, and a frame's height in points (the sheet holds a load at rest and no more).
    static let STEP = 0.7, BOB = 4.6, BOB_PT = 0.8, FRAME_TALL: CGFloat = 70
    static let WIDE = RidePortrait.DISC + RidePortrait.SIDE * 2
    static var still: Bool { UIAccessibility.isReduceMotionEnabled || UserDefaults.standard.bool(forKey: "reducedmotion") }

    struct Load: Identifiable, Equatable {
        var id: Int
        var kind: String
        /// The way it was facing as it came in.
        var yaw = 0.0
        var since: Double
        var leftAt: Double? = nil
        /// Where it slides in from, in points off its place.
        var from: CGSize? = nil
    }

    /// `want`: `count` of `kind` aboard. More come up at the end of the row, and the last ones get out.
    static func want(_ loads: inout [Load], _ kind: String?, _ count: Int, now: Double, yaw: Double = 0, from: CGSize? = nil) {
        var have = loads.filter { $0.leftAt == nil && $0.kind == kind }.count
        for i in loads.indices.reversed() where loads[i].leftAt == nil {
            if loads[i].kind != kind { loads[i].leftAt = now } else if have > count { loads[i].leftAt = now; have -= 1 }
        }
        guard let kind else { return }
        while have < count {
            loads.append(Load(id: (loads.map(\.id).max() ?? 0) + 1, kind: kind, yaw: yaw, since: now, from: from))
            have += 1
        }
    }
    /// Those whose outro is over.
    static func gone(_ load: Load, now: Double) -> Bool { load.leftAt.map { still || now - $0 >= RidePortrait.EXIT } ?? false }

    /// `space`: the row from `x` on the stick's line, closed up when it would not clear the brake.
    static func slots(_ count: Int, from x: CGFloat, midY: CGFloat, until: CGFloat) -> [CGRect] {
        let gap = count > 1 ? min(GAP, (until - 12 - x - CGFloat(count) * BOX) / CGFloat(count - 1)) : GAP
        return (0..<count).map { CGRect(x: x + CGFloat($0) * (BOX + gap), y: midY - BOX / 2, width: BOX, height: BOX) }
    }
}

/// `#cargo-dock` with the discs in it.
struct LoadDiscsView: View {
    @ObservedObject var model: HUDModel
    var layout: HUDLayout

    var body: some View {
        let shown = model.hudReady && !model.hudAway && !model.replaying && !model.gameOver
        let slots = model.loadSlots(layout)
        ZStack {
            ForEach(Array(model.loads.enumerated()), id: \.element.id) { k, load in
                LoadDisc(load: load, turn: load.yaw + Double(k) * LoadDiscs.STEP)
                    .modifier(LoadFlight(from: load.from))
                    .position(slots[k].mid)
                    // Over to the rider's place as they get out, and out of it as one gets in.
                    .animation(.easeOut(duration: 0.3), value: slots[k])
            }
        }
        .opacity(shown ? 1 : 0)
        .animation(.easeOut(duration: 0.16), value: shown)
        .allowsHitTesting(false)
        .accessibilityElement()
        .accessibilityLabel(model.loads.count > 1 ? "\(model.loads.count) food orders aboard" : model.loads.first?.kind == "parcel" ? "Package aboard" : "Food order aboard")
        .accessibilityHidden(model.loads.isEmpty)
    }
}

/// `slideIn` for one that has somewhere to come from, and the rider's pop (`item-in`) for one that has not.
private struct LoadFlight: ViewModifier {
    var from: CGSize?
    @State private var p = 0.0
    func body(content: Content) -> some View {
        Group {
            if let from {
                content.modifier(CargoFlightEffect(p: p, ox: from.width, oy: from.height))
            } else {
                content.scaleEffect(0.3 + 0.7 * p).opacity(min(1, p * 2))
            }
        }
        .onAppear {
            if LoadDiscs.still { p = 1; return }
            if from != nil, UserDefaults.standard.object(forKey: "cargoflyat") != nil { p = UserDefaults.standard.double(forKey: "cargoflyat"); return }
            withAnimation(from != nil ? .timingCurve(0.22, 1.12, 0.36, 1, duration: CargoFlightEffect.FLY_MS / 1000) : .pop(0.4)) { p = 1 }
        }
    }
}

private struct LoadDisc: View {
    var load: LoadDiscs.Load
    var turn: Double
    private static let color = Color(hex: UInt32(OpeningData.shared.parcelColor.dropFirst(), radix: 16) ?? 0x22C3D6)

    var body: some View {
        // 30 Hz for the turn, and every frame for a hop.
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: LoadDiscs.still)) { _ in
            let now = CACurrentMediaTime(), t = now - load.since
            if load.leftAt == nil && t > RidePortrait.ENTER + 0.2 {
                picture(now)
            } else {
                TimelineView(.animation) { _ in picture(CACurrentMediaTime()) }
            }
        }
        .frame(width: LoadDiscs.BOX, height: LoadDiscs.BOX)
    }

    private func picture(_ now: Double) -> some View {
        let still = LoadDiscs.still, t = max(0, now - load.since), hop = Double(RidePortrait.DISC + RidePortrait.RISE), b = RidePortrait.BORDER
        let up = still || load.from != nil ? 1 : blockOver(t / RidePortrait.ENTER)
        let out = still ? nil : load.leftAt.map { now - $0 }
        let lift = out.map(RidePortrait.exitLift) ?? 0
        let bob = still ? 0 : sin(t / LoadDiscs.BOB * 2 * .pi) * LoadDiscs.BOB_PT
        let turns = turn / (2 * .pi) + (still ? 0 : t / CargoSpin.SPIN)
        return ZStack(alignment: .bottom) {
            Circle().fill(.black).frame(width: LoadDiscs.BOX, height: LoadDiscs.BOX)
                .shadow(color: Color(rgb: 20, 40, 55, 0.65), radius: 3, x: 0, y: 2)
            Circle().fill(Self.color).frame(width: RidePortrait.DISC, height: RidePortrait.DISC).padding(.bottom, b)
            frame((turns - turns.rounded(.down)) * Double(CargoSpin.FRAMES))
                .frame(width: LoadDiscs.WIDE, height: LoadDiscs.FRAME_TALL)
                .offset(y: -CGFloat(bob + (up - 1 + lift) * hop))
                .frame(width: LoadDiscs.WIDE, height: RidePortrait.TALL, alignment: .bottom)
                .clipShape(DiscCrop(lift: CGFloat(max(0, lift) * hop)))
                .padding(.bottom, b)
        }
        .frame(width: LoadDiscs.BOX, height: LoadDiscs.BOX, alignment: .bottom)
        .scaleEffect(max(0.001, out.map(RidePortrait.exitDisc) ?? 1))
    }
    /// The turn `u` frames in: the frame it is on, and the next one coming up over it.
    @ViewBuilder private func frame(_ u: Double) -> some View {
        if let frames = CargoSpin.frames(load.kind, sheet: "load-disc") {
            let f = Int(u)
            ZStack {
                Image(uiImage: frames[f % CargoSpin.FRAMES]).resizable()
                Image(uiImage: frames[(f + 1) % CargoSpin.FRAMES]).resizable().opacity(u - Double(f))
            }
        }
    }
}
