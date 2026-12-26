// A shift missed by a few feet (index.html `#near-miss`; the rules are Game/NearMiss.swift): two lines at
// the foot of the slow motion, between the stick and the pedals, since the car and the ring have the
// middle. Under the iris.
import SwiftUI

struct NearMissView: View {
    /// How far short, or nil when there is nothing to say (or the iris is on its way over it).
    var feet: Int?
    var layout: HUDLayout
    @State private var shown: Int?

    var body: some View {
        let vw = layout.size.width, vh = layout.size.height
        let still = UIAccessibility.isReduceMotionEnabled
        let size = min(84, max(36, min(0.10 * vw, 0.17 * vh)))
        VStack(spacing: 8) {
            Text("So close!").font(.game(size, 700)).tracking(-0.01 * size).foregroundColor(.white)
            Text("\(shown ?? 0) ft short").font(.game(min(34, max(20, min(0.05 * vw, 0.08 * vh))), 700))
                .foregroundColor(Color(hex: UIPalette.taxiBody))
        }
        .lineLimit(1)
        .shadow(color: Color(rgb: 10, 20, 40, 0.75), radius: 7, y: 3)
        .scaleEffect(feet == nil && shown == nil && !still ? 0.8 : 1)
        .opacity(feet == nil ? 0 : 1)
        // In on the overshoot once the slow motion has been seen; out quickly, under the iris.
        .animation(feet == nil ? .cssEase(0.2) : .timingCurve(0.34, 1.56, 0.64, 1, duration: 0.4).delay(NearBeats.words / 1000), value: feet)
        .padding(.bottom, layout.ctlBottom + 6 + (vw > vh ? 0 : HUDLayout.GAS_D + 14))
        .frame(width: vw, height: vh, alignment: .bottom)
        .allowsHitTesting(false)
        .accessibilityHidden(feet == nil)
        .onChange(of: feet) { f in if let f { shown = f } }
    }
}
