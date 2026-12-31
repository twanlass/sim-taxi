// Space Grotesk, the game's one face (src/fonts.css, `--game-font` in index.html). The web ships it
// as a variable woff2 (wght 300–700); Fonts/SpaceGrotesk.ttf is the latin subset of that file
// unpacked to TrueType (fontTools: `TTFont(woff2).flavor = None`), registered here at first use so
// no Info.plist `UIAppFonts` entry is needed. The CSS asks for 800 and 900 in places; the face
// stops at 700, so the browser draws Bold there and so does this.
import SwiftUI
import UIKit
import CoreText

enum GameFont {
    static let family = "Space Grotesk"
    /// The variable file names itself after its default instance (name ID 1 is "Space Grotesk
    /// Light"), so the face is found by its PostScript name and the weight is set on the axis.
    static let postScript = "SpaceGrotesk-Light"
    private static let wghtAxis = 0x77676874   // 'wght'
    private static var registered = false
    private static var cache: [String: UIFont] = [:]

    static func register() {
        guard !registered else { return }
        registered = true
        guard let url = Bundle.main.url(forResource: "SpaceGrotesk", withExtension: "ttf") else {
            print("[ui] SpaceGrotesk.ttf is not in the bundle: falling back to the system face")
            return
        }
        var error: Unmanaged<CFError>?
        if !CTFontManagerRegisterFontsForURL(url as CFURL, .process, &error) {
            print("[ui] font registration failed: \(String(describing: error?.takeRetainedValue()))")
        }
    }

    /// `weight` is the CSS number (300–900); `tabular` is `font-variant-numeric: tabular-nums`.
    static func ui(_ size: CGFloat, _ weight: CGFloat = 700, tabular: Bool = false) -> UIFont {
        register()
        let w = min(700, max(300, weight))
        let key = "\(size)-\(w)-\(tabular)"
        if let hit = cache[key] { return hit }
        var attrs: [UIFontDescriptor.AttributeName: Any] = [
            .name: postScript,
            UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String): [wghtAxis: w],
        ]
        if tabular {
            attrs[.featureSettings] = [[
                UIFontDescriptor.FeatureKey.type: kNumberSpacingType,
                UIFontDescriptor.FeatureKey.selector: kMonospacedNumbersSelector,
            ]]
        }
        var font = UIFont(descriptor: UIFontDescriptor(fontAttributes: attrs), size: size)
        if !font.fontName.hasPrefix("SpaceGrotesk") {
            // The face is missing: the web's own fallback is the system face.
            let sys: UIFont.Weight = w >= 700 ? .bold : w >= 600 ? .semibold : w >= 500 ? .medium : .regular
            font = tabular ? .monospacedDigitSystemFont(ofSize: size, weight: sys) : .systemFont(ofSize: size, weight: sys)
        }
        cache[key] = font
        return font
    }
}

extension Font {
    static func game(_ size: CGFloat, _ weight: CGFloat = 700, tabular: Bool = false) -> Font {
        Font(GameFont.ui(size, weight, tabular: tabular))
    }
}

extension Color {
    /// 0xRRGGBB with an alpha.
    init(hex: UInt32, _ alpha: Double = 1) {
        self.init(.sRGB, red: Double((hex >> 16) & 0xff) / 255, green: Double((hex >> 8) & 0xff) / 255,
                  blue: Double(hex & 0xff) / 255, opacity: alpha)
    }
    init(rgb r: Double, _ g: Double, _ b: Double, _ a: Double = 1) {
        self.init(.sRGB, red: r / 255, green: g / 255, blue: b / 255, opacity: a)
    }
}

extension UIColor {
    convenience init(hex: UInt32, _ alpha: CGFloat = 1) {
        self.init(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
                  blue: CGFloat(hex & 0xff) / 255, alpha: alpha)
    }
}

/// The colours the UI names (src/palette.js and index.html).
enum UIPalette {
    static let itemPhoto: UInt32 = 0xB9B29C   // itemPagePhoto; the rest of the page is `Press` (NewsprintViews.swift)
    static let itemFace: UInt32 = 0x1C3350, itemRim: UInt32 = 0xFFF6DC, itemHot: UInt32 = 0xFFC21A, itemEdge: UInt32 = 0xA86A00   // itemSlotFace, itemSlotRim, itemSlotHot, itemSlotEdge
    static let taxiBody: UInt32 = 0xF5C130
    static let taxiTrim: UInt32 = 0x2B2B30
    static let ink: UInt32 = 0x121318          // shiftBarInk, shiftBarNotch, the text outlines
    static let shiftStartTrack: UInt32 = 0x5A5D68   // the bar's track on the shift start screen's black
    static let shiftMeterOff: UInt32 = 0x5A5D68, shiftMeterOffDark: UInt32 = 0x3B3E49   // the fares still to make
    static let shiftMeterLateDark: UInt32 = 0xC93A2E   // ...blinking, with `alarm`
    static let shiftClockWedge: UInt32 = 0xFFA092, shiftClockWedgeMade: UInt32 = 0x9BE8AE   // ...once the quota is in
    static let loadTrack: UInt32 = 0x2A2A2E
    static let loadFill: UInt32 = 0xF5C130
    static let billInk: UInt32 = 0x1F6B3F
    static let earn: UInt32 = 0x6BE08A         // .earning, money-bump
    static let charge: UInt32 = 0xFF7A6B       // .earning.is-charge, money-charge
    static let alarm: UInt32 = 0xFF5A4A        // strikes, the low shift clock, heatSeen
    static let heatHidden: UInt32 = 0x7FD3FF
    static let spookOrb: UInt32 = 0xB68CFF     // the heat's label while the cops run from the taxi
    static let combo: UInt32 = 0xB27CFF        // .earning.run-combo
    static let stolen: UInt32 = 0x3FE9FF
    static let made: UInt32 = 0x6BE36B         // #day-goal.is-made
    static let farePointer: UInt32 = 0x3ECF5A
    static let thievesGrey: UInt32 = 0xB9BEC9  // Fare Thieves' small print and empty seats
    static let veil = Color(rgb: 6, 14, 22, 0.72)   // #pause-veil, #new-move
}

/// CSS `cubic-bezier(...)` curves the stylesheet uses by name here.
extension Animation {
    /// `cubic-bezier(0.22, 1, 0.36, 1)`: the stylesheet's "rise".
    static func rise(_ seconds: Double) -> Animation { .timingCurve(0.22, 1, 0.36, 1, duration: seconds) }
    /// `cubic-bezier(0.34, 1.56, 0.64, 1)`: the overshoot pop.
    static func pop(_ seconds: Double) -> Animation { .timingCurve(0.34, 1.56, 0.64, 1, duration: seconds) }
    /// CSS `ease`.
    static func cssEase(_ seconds: Double) -> Animation { .timingCurve(0.25, 0.1, 0.25, 1, duration: seconds) }
    static func cssEaseIn(_ seconds: Double) -> Animation { .timingCurve(0.42, 0, 1, 1, duration: seconds) }
    static func cssEaseOut(_ seconds: Double) -> Animation { .timingCurve(0, 0, 0.58, 1, duration: seconds) }
    static func cssEaseInOut(_ seconds: Double) -> Animation { .timingCurve(0.42, 0, 0.58, 1, duration: seconds) }
}

