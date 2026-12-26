// Where everything pinned sits: index.html's custom properties (`--hud-*`, `--ctl-*`, `--gas-d`…)
// worked out for one screen size and its safe-area insets. CSS px are points. Default path only:
// `body.landscape-lock.steer-stick.controls-glass.hud-dock`.
import CoreGraphics

struct HUDLayout: Equatable {
    var size: CGSize
    /// `--safe-top/right/bottom/left`.
    var safe: Speech.Insets

    static func == (a: HUDLayout, b: HUDLayout) -> Bool { a.size == b.size && a.safe == b.safe }

    static let HUD_COUNT_SIZE: CGFloat = 34
    static let HUD_ROW: CGFloat = 41
    static let HUD_SIDE: CGFloat = 26
    static let GAS_D: CGFloat = 100
    static let BRAKE_D: CGFloat = 66
    static let PAUSE_W: CGFloat = 42
    static let CARGO_D: CGFloat = 42
    /// `--stick-d`, `.stick-knob`'s width, and `#stick::before { inset: -24px }`.
    static let STICK_D: CGFloat = 116
    static let KNOB_D: CGFloat = 54
    static let STICK_REACH: CGFloat = 24
    /// `body.stick-lands #stick::before { inset: -48px }`: a stick that lands under the thumb.
    static let STICK_LANDS_REACH: CGFloat = 48
    /// `#stick-zone`: 45vw by 70vh from the bottom left corner, where such a stick's thumb can land.
    static let STICK_ZONE_W: CGFloat = 0.45
    static let STICK_ZONE_H: CGFloat = 0.7
    /// `--pedal-reach`, `--pedal-deadband`, and `--pedal-gap` under `body.controls-glass`.
    static let PEDAL_REACH = 20.0
    static let PEDAL_DEADBAND = 8.0
    static let PEDAL_GAP = 12.0

    /// Where a *press* may start: the button's `::before` (index.html), its box grown by the reach
    /// on the three outer sides and by `(gap - deadband) / 2` on the side that faces the other pedal.
    /// `facing` is -1 when the neighbour is to the left (the Loco pill), +1 to the right (the brake).
    static func pressRect(_ r: PedalRect, facing: Int) -> PedalRect {
        let inner = (PEDAL_GAP - PEDAL_DEADBAND) / 2
        return PedalRect(left: r.left - (facing < 0 ? inner : PEDAL_REACH), right: r.right + (facing > 0 ? inner : PEDAL_REACH),
                         top: r.top - PEDAL_REACH, bottom: r.bottom + PEDAL_REACH)
    }

    var hudTop: CGFloat { 13 + safe.top }
    var hudLeft: CGFloat { HUDLayout.HUD_SIDE + safe.left }
    var hudRight: CGFloat { size.width - HUDLayout.HUD_SIDE - safe.right }
    /// `--ctl-inset: (26px + safe-bottom) / 2`; `--ctl-bottom` is the same.
    var ctlInset: CGFloat { (26 + safe.bottom) / 2 }
    var ctlBottom: CGFloat { ctlInset }
    var ctlLeft: CGFloat { max(ctlInset, safe.left) }
    var ctlRight: CGFloat { max(ctlInset, safe.right) }
    /// `body.steer-stick { --gas-left: 100% - ctl-right - gas-d - 24px }`.
    var gasLeft: CGFloat { size.width - ctlRight - HUDLayout.GAS_D - 24 }

    var boost: CGRect {
        CGRect(x: gasLeft, y: size.height - ctlBottom - HUDLayout.GAS_D, width: HUDLayout.GAS_D, height: HUDLayout.GAS_D)
    }
    var brake: CGRect {
        let d = HUDLayout.BRAKE_D
        return CGRect(x: gasLeft - HUDLayout.PEDAL_GAP - d, y: size.height - ctlBottom - (HUDLayout.GAS_D - d) / 2 - d, width: d, height: d)
    }
    var stick: CGRect {
        let d = HUDLayout.STICK_D
        return CGRect(x: ctlLeft, y: size.height - ctlBottom - (HUDLayout.GAS_D - d) / 2 - d, width: d, height: d)
    }
    var stickZone: CGRect {
        let h = size.height * HUDLayout.STICK_ZONE_H
        return CGRect(x: 0, y: size.height - h, width: size.width * HUDLayout.STICK_ZONE_W, height: h)
    }
    var pause: CGRect {
        CGRect(x: size.width - HUDLayout.HUD_SIDE - safe.right - HUDLayout.PAUSE_W, y: hudTop + (HUDLayout.HUD_ROW - HUDLayout.PAUSE_W) / 2,
               width: HUDLayout.PAUSE_W, height: HUDLayout.PAUSE_W)
    }
    /// `body.steer-stick #cargo-dock`: over the brake, 14 above the Loco pill's top.
    var cargoDock: CGRect {
        let d = HUDLayout.CARGO_D
        return CGRect(x: gasLeft - HUDLayout.PEDAL_GAP - HUDLayout.BRAKE_D + (HUDLayout.BRAKE_D - d) / 2,
                      y: size.height - ctlBottom - HUDLayout.GAS_D - 14 - d, width: d, height: d)
    }
}

extension CGRect {
    var mid: CGPoint { CGPoint(x: midX, y: midY) }
    var zone: PedalRect { PedalRect(left: minX, right: maxX, top: minY, bottom: maxY) }
}
