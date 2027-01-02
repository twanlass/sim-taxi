import SwiftUI
import UIKit
#if os(iOS)
import CoreMotion
#endif

/// The garage's deck of cards on the screen: what `GarageDeck` says after each of its ticks, in layers, and
/// the one finger handed back to it. The look is game/garagecards.js' and packopening.js' CSS.
///
/// Every card is a picture painted once per wording and then only moved, so a frame of this is transforms.
struct GarageMenuHost: UIViewRepresentable {
    let deck: GarageDeck
    func makeUIView(context: Context) -> GarageMenuView { GarageMenuView(deck) }
    func updateUIView(_ view: GarageMenuView, context: Context) {}
}

private enum Ink {
    static let paper = UIColor(hex: 0xF3E4BD), card = UIColor(hex: 0xFBF7EE), ink = UIColor(hex: 0x1D2F57), soft = UIColor(hex: 0x3B4F7C)
    static let red = UIColor(hex: 0xD92D20), redInk = UIColor(hex: 0xB3200F), taxi = UIColor(hex: 0xF7BD1C)
    static let useful = UIColor(hex: 0x3B6FCC), fun = UIColor(hex: 0x9156CC), repair = UIColor(hex: 0xE5A03A)
    static let hit = UIColor(hex: 0xFF8A78), dim = UIColor(hex: 0x12151D), light = UIColor(hex: 0xFFF3C4)
    static let shade = UIColor(hex: 0x0A1526)
    /// `FOIL` in packopening.js.
    static let foil = [0xE5342A, 0xF7BD1C, 0xFFFFFF, 0xCFD6E0, 0x1D2433, 0xFF8A3C].map { UIColor(hex: UInt32($0)).cgColor }
    /// Round the pack's sticker and the back of a Mystery Card.
    static let hologram = [0xFF2F9E, 0xFFB400, 0xC6F500, 0x00D98B, 0x00B4FF, 0x7A4DFF, 0xFF2F9E, 0xFFB400, 0x2BE88F, 0x00B4FF, 0xA63DFF, 0xFF2F9E]
        .map { UIColor(hex: UInt32($0)).cgColor }
    static func of(_ id: String) -> UIColor { id == REPAIR_ID ? repair : partOf(id)?.kind == "fun" ? fun : useful }
}

/// An item alone, for its slot (UI/HUDView.swift).
func itemPicture(_ id: String) -> UIImage? { CardArt.picture(id, "item") }

/// The pictures of the cards.
private enum CardArt {
    /// Room round a card for its tag.
    static let MARGIN: CGFloat = 24
    private static var pictures: [String: UIImage] = [:]
    /// tools/shopcards.mjs' picture of a part, or tools/itempictures.mjs' of an item, out of `garage/`.
    static func picture(_ id: String, _ kind: String = "card", _ type: String = "webp") -> UIImage? {
        let name = "\(kind)-\(id)"
        if let hit = pictures[name] { return hit }
        let file = Bundle.main.resourceURL?.appendingPathComponent("garage/\(name).\(type)")
        let image = file.flatMap { UIImage(contentsOfFile: $0.path) }
        if image == nil { print("[garage] no picture of \(name)") }
        pictures[name] = image
        return image
    }
    static func paint(_ size: CGSize, _ scale: CGFloat, _ draw: (CGContext) -> Void) -> CGImage? {
        let f = UIGraphicsImageRendererFormat()
        f.scale = scale
        f.opaque = false
        return UIGraphicsImageRenderer(size: size, format: f).image { draw($0.cgContext) }.cgImage
    }
    /// One line, centered on `x`, in a CSS line box `line` tall from `top`.
    static func text(_ s: String, _ size: CGFloat, _ color: UIColor, x: CGFloat, top: CGFloat, line: CGFloat,
                     weight: CGFloat = 700, tracking: CGFloat = 0, stroke: CGFloat = 0) {
        let font = GameFont.ui(size, weight)
        var look: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: color, .kern: tracking]
        let w = (s as NSString).size(withAttributes: look).width
        let at = CGPoint(x: x - (w - tracking) / 2, y: top + (line - font.lineHeight) / 2)
        if stroke > 0, let c = UIGraphicsGetCurrentContext() {
            // The outline first and the letter over it, with round corners.
            c.saveGState()
            c.setLineJoin(.round)
            var under = look
            under[.strokeColor] = UIColor.white
            under[.strokeWidth] = stroke / size * 100
            (s as NSString).draw(at: at, withAttributes: under)
            c.restoreGState()
        }
        look[.foregroundColor] = color
        (s as NSString).draw(at: at, withAttributes: look)
    }
    static let ROUND: CGFloat = 21
    private static func frame(_ c: CGContext) {
        Ink.card.setFill()
        UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: GarageDeck.CARD.w, height: GarageDeck.CARD.h), cornerRadius: ROUND).fill()
    }
    private static func card(_ scale: CGFloat, _ draw: @escaping (CGContext) -> Void) -> CGImage? {
        paint(CGSize(width: GarageDeck.CARD.w + 2 * MARGIN, height: GarageDeck.CARD.h + 2 * MARGIN), scale) { c in
            c.translateBy(x: MARGIN, y: MARGIN)
            frame(c)
            draw(c)
        }
    }
    static func front(_ row: GarageRow, _ price: String?, poor: Bool, _ scale: CGFloat) -> CGImage? {
        card(scale) { c in
            let mid = GarageDeck.CARD.w / 2
            let art = CGRect(x: 9, y: 9, width: 240, height: 240)
            c.saveGState()
            UIBezierPath(roundedRect: art, cornerRadius: 15).addClip()
            Ink.of(row.id).setFill()
            c.fill(art)
            // Newspaper dots, and the part already in its place on the square (tools/shopcards.mjs).
            picture("dots", "card", "png")?.draw(in: art)
            picture(row.id)?.draw(in: art)
            c.restoreGState()
            if let warn = row.warn {
                let w = (warn as NSString).size(withAttributes: [.font: GameFont.ui(21, 700)]).width + 24
                Ink.paper.setFill()
                UIBezierPath(roundedRect: CGRect(x: mid - w / 2, y: art.maxY - 40, width: w, height: 32), cornerRadius: 8).fill()
                text(warn, 21, Ink.redInk, x: mid, top: art.maxY - 40, line: 32)
            }
            text(row.name, 30, Ink.ink, x: mid, top: 257, line: 34, tracking: -0.5)
            for (i, line) in row.does.enumerated() {
                text(line.trimmingCharacters(in: .whitespaces), 20, Ink.soft, x: mid, top: 293 + CGFloat(i) * 26, line: 26, weight: 500)
            }
            // The price tag, hung off the corner of the picture. One that was given has none.
            guard let price else { return }
            c.translateBy(x: 141 + 66, y: 18 + 31)
            c.rotate(by: 4 * .pi / 180)
            c.translateBy(x: -66, y: -31)
            let tag = UIBezierPath()
            tag.move(to: CGPoint(x: 30, y: 4))
            tag.addArc(withCenter: CGPoint(x: 122, y: 9), radius: 5, startAngle: -.pi / 2, endAngle: 0, clockwise: true)
            tag.addArc(withCenter: CGPoint(x: 122, y: 52), radius: 5, startAngle: 0, endAngle: .pi / 2, clockwise: true)
            tag.addLine(to: CGPoint(x: 30, y: 57))
            tag.addLine(to: CGPoint(x: 6, y: 30.5))
            tag.close()
            c.saveGState()
            c.setShadow(offset: CGSize(width: 0, height: 3 * scale), blur: 1 * scale, color: Ink.shade.withAlphaComponent(0.3).cgColor)
            UIColor.white.setFill()
            tag.fill()
            c.restoreGState()
            tag.lineWidth = 4
            Ink.ink.setStroke()
            tag.stroke()
            Ink.ink.setFill()
            UIBezierPath(ovalIn: CGRect(x: 19.8, y: 25.3, width: 10.4, height: 10.4)).fill()
            text(price, 36, poor ? Ink.red : Ink.ink, x: 78, top: 0, line: 61, tracking: -1)
        }
    }
    static func back(_ scale: CGFloat) -> CGImage? {
        card(scale) { _ in
            let panel = UIBezierPath(roundedRect: CGRect(x: 9, y: 9, width: GarageDeck.CARD.w - 18, height: GarageDeck.CARD.h - 18), cornerRadius: 15)
            if GarageDeck.FOIL_BACK {
                // A hole for `FoilBack` to show through.
                panel.fill(with: .clear, alpha: 1)
                return
            }
            Ink.ink.setFill()
            panel.fill()
            text("?", 150, Ink.taxi, x: GarageDeck.CARD.w / 2, top: 9, line: GarageDeck.CARD.h - 18)
        }
    }
}

/// The hologram on the back of a Mystery Card (game/cardback.js): the sticker's gradients on sheets big enough to cover
/// the panel however they are turned, so that a turn of the phone only moves layers and nothing is painted again.
private final class FoilBack {
    static let PANEL = CGSize(width: 240, height: 316)
    let layer = plain(FoilBack.PANEL)
    private let hues = CAGradientLayer(), rays = CAGradientLayer(), glare = CAGradientLayer()

    init(_ scale: CGFloat) {
        let P = FoilBack.PANEL
        // A point past the panel all round, under the cream edge: a layer's own clip is not smooth on a tilted card.
        layer.bounds = CGRect(origin: .zero, size: P).insetBy(dx: -1, dy: -1)
        layer.cornerRadius = 16
        layer.masksToBounds = true
        for (g, x, y) in [(hues, 108, 174), (rays, 72, 79)] as [(CAGradientLayer, CGFloat, CGFloat)] {
            let r = ceil(hypot(max(x, P.width - x), max(y, P.height - y)))
            g.type = .conic
            g.bounds.size = CGSize(width: 2 * r, height: 2 * r)
            g.position = CGPoint(x: x, y: y)
            g.startPoint = CGPoint(x: 0.5, y: 0.5)
            g.endPoint = CGPoint(x: 0.5, y: 0)
        }
        hues.colors = Ink.hologram
        // Its type spelled out: straight into `colors`, an `[Any]?`, this makes 18 arrays of three, and no rays are drawn.
        let ray: [CGColor] = [0.34, 0, 0].map { UIColor(white: 1, alpha: $0).cgColor }
        rays.colors = (0..<18).flatMap { _ -> [CGColor] in ray }
        rays.locations = (0..<18).flatMap { i in [0, 0.35, 0.98].map { NSNumber(value: (Double(i) + $0) / 18) } }
        // CSS' 115 degrees across a band three panels wide, as a level gradient on a sheet that is itself turned.
        glare.bounds.size = CGSize(width: 786, height: 900)
        glare.startPoint = CGPoint(x: 0, y: 0.5)
        glare.endPoint = CGPoint(x: 1, y: 0.5)
        glare.colors = [0, 0.9, 0.2, 0].map { UIColor(white: 1, alpha: $0).cgColor }
        glare.locations = [0.38, 0.49, 0.54, 0.62]
        glare.setAffineTransform(CGAffineTransform(rotationAngle: 25 * .pi / 180))
        let print = plain(P, CardArt.paint(P, scale) { c in
            UIColor(white: 1, alpha: 0.2).setStroke()
            c.setLineWidth(1.4)
            for i in 0..<52 {
                let r = CGFloat(i) * 6 + 0.7
                c.strokeEllipse(in: CGRect(x: 168 - r, y: 252.8 - r, width: 2 * r, height: 2 * r))
            }
            UIColor.white.setStroke()
            let frame = UIBezierPath(roundedRect: CGRect(origin: .zero, size: P).insetBy(dx: 11.5, dy: 11.5), cornerRadius: 7.5)
            frame.lineWidth = 3
            frame.stroke()
            CardArt.text("?", 150, Ink.ink, x: P.width / 2, top: 0, line: P.height, stroke: 14)
        })
        for l in [hues, rays, glare, print] as [CALayer] { layer.addSublayer(l) }
    }
    func aim(_ turn: Double, _ across: Double) {
        hues.setAffineTransform(CGAffineTransform(rotationAngle: turn * .pi / 180))
        rays.setAffineTransform(CGAffineTransform(rotationAngle: turn * -2 * .pi / 180))
        glare.position = CGPoint(x: 360 - 480 * across, y: FoilBack.PANEL.height / 2)
    }
}

/// A layer that never animates by itself, laid out from its top left.
private func plain(_ size: CGSize = .zero, _ image: CGImage? = nil) -> CALayer {
    let l = CALayer()
    l.anchorPoint = .zero
    l.bounds = CGRect(origin: .zero, size: size)
    l.contents = image
    return l
}
private func depth(_ far: CGFloat) -> CATransform3D {
    var t = CATransform3DIdentity
    t.m34 = -1 / far
    return t
}

/// The card a gas stop deals on its way to the item slot (game/gascard.js): `GasCard` says where, this draws it.
struct GasCardView: View {
    @ObservedObject var live: GasCardLive
    var body: some View { GasCardLayers(pose: live.pose).allowsHitTesting(false).accessibilityHidden(true) }
}
private struct GasCardLayers: UIViewRepresentable {
    let pose: GasCard.Pose?
    func makeUIView(context: Context) -> GasCardSheet { GasCardSheet() }
    func updateUIView(_ view: GasCardSheet, context: Context) { view.show(pose) }
}
private final class GasCardSheet: UIView {
    /// Painted the first time one is dealt and kept: it is the same card every time.
    private var made: (root: CALayer, front: CALayer, back: CALayer, foil: FoilBack?)?
    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        backgroundColor = .clear
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    private func make() -> (root: CALayer, front: CALayer, back: CALayer, foil: FoilBack?) {
        // Never drawn past half its size on a phone, so this is already sharper than the screen.
        let scale: CGFloat = 2
        let size = CGSize(width: GarageDeck.CARD.w + 2 * CardArt.MARGIN, height: GarageDeck.CARD.h + 2 * CardArt.MARGIN)
        let part = partOf(GasCard.ID)
        let row = GarageRow(id: GasCard.ID, name: part?.name ?? "", does: part?.does ?? [], price: nil)
        let root = CALayer(), back = plain(size)
        root.bounds.size = size
        let front = plain(size, CardArt.front(row, nil, poor: false, scale))
        var foil: FoilBack?
        if GarageDeck.FOIL_BACK {
            let f = FoilBack(scale)
            f.layer.position = CGPoint(x: CardArt.MARGIN + 8, y: CardArt.MARGIN + 8)
            back.addSublayer(f.layer)
            foil = f
        }
        back.addSublayer(plain(size, CardArt.back(scale)))
        root.addSublayer(back)
        root.addSublayer(front)
        layer.addSublayer(root)
        return (root, front, back, foil)
    }
    func show(_ pose: GasCard.Pose?) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        guard let pose else { made?.root.isHidden = true; return }
        let card = made ?? make()
        made = card
        card.root.isHidden = false
        card.front.isHidden = pose.flip < 0
        card.back.isHidden = pose.flip >= 0
        if pose.flip < 0 { card.foil?.aim(pose.shine.x, pose.shine.y) }
        card.root.position = CGPoint(x: pose.x, y: pose.y)
        card.root.setAffineTransform(CGAffineTransform(rotationAngle: CGFloat(pose.r * .pi / 180))
            .scaledBy(x: CGFloat(pose.s * max(0.02, abs(pose.flip))), y: CGFloat(pose.s)))
    }
}

/// A card's layers: its front, and its back while it has one to show.
private class CardNode {
    let card: DeckCard
    let root = CALayer()
    init(_ card: DeckCard) { self.card = card }
    func show(_ deck: GarageDeck, _ scale: CGFloat) {
        root.position = CGPoint(x: card.x + (deck.refused === card ? jerk(deck.clock - deck.shook.card) : 0), y: card.y)
        root.zPosition = CGFloat(card.z)
        root.setAffineTransform(CGAffineTransform(rotationAngle: card.r * .pi / 180).scaledBy(x: max(0.01, card.s), y: max(0.01, card.s)))
    }
}
private final class PartNode: CardNode {
    private let front = CALayer(), back = CALayer(), under = CALayer()
    private var painted: (GarageRow, CGFloat, Bool)?, foil: FoilBack?
    override init(_ card: DeckCard) {
        super.init(card)
        let size = CGSize(width: GarageDeck.CARD.w + 2 * CardArt.MARGIN, height: GarageDeck.CARD.h + 2 * CardArt.MARGIN)
        for l in [back, front] {
            l.bounds.size = size
            root.addSublayer(l)
        }
        under.frame = CGRect(x: CardArt.MARGIN, y: CardArt.MARGIN, width: GarageDeck.CARD.w, height: GarageDeck.CARD.h)
        under.cornerRadius = CardArt.ROUND
        under.backgroundColor = Ink.ink.cgColor
        under.opacity = 0
        front.addSublayer(under)
    }
    override func show(_ deck: GarageDeck, _ scale: CGFloat) {
        super.show(deck, scale)
        let poor = deck.missing(card) > 0
        if painted == nil || painted!.0 != card.row || painted!.1 != scale || painted!.2 != poor {
            painted = (card.row, scale, poor)
            front.contents = CardArt.front(card.row, deck.priceText(card.row), poor: poor, scale)
        }
        under.opacity += (Float(card.shade) - under.opacity) * 0.2
        let a = (1 - card.flip) * .pi
        front.isHidden = a > .pi / 2
        back.isHidden = !front.isHidden
        if card.flip == 1 {
            front.transform = CATransform3DIdentity
            if foil != nil { back.sublayers = nil }
            foil = nil
            return
        }
        if !GarageDeck.FOIL_BACK, back.contents == nil { back.contents = CardArt.back(scale) }
        if GarageDeck.FOIL_BACK {
            if foil == nil {
                let f = FoilBack(scale)
                f.layer.position = CGPoint(x: CardArt.MARGIN + 8, y: CardArt.MARGIN + 8)
                back.addSublayer(f.layer)
                back.addSublayer(plain(back.bounds.size, CardArt.back(scale)))
                foil = f
            }
            let (turn, across) = deck.shineBack(card)
            foil?.aim(turn, across)
        }
        let lift = 1 + sin(card.flip * .pi) * 0.16
        front.transform = CATransform3DScale(CATransform3DRotate(depth(1400), -a, 0, 1, 0), lift, lift, 1)
        back.transform = CATransform3DScale(CATransform3DRotate(depth(1400), .pi - a, 0, 1, 0), lift, lift, 1)
    }
}
/// The pack: its picture in the three pieces it comes apart into, the light inside, and the sticker.
private final class PackNode: CardNode {
    private static let SIZE = CGSize(width: PackOpening.W, height: PackOpening.H)
    private let pack = CALayer(), shadow = plain(), glow = CAGradientLayer(), strip: CALayer, off: CALayer, body: CALayer
    private let stripCut = CAShapeLayer(), offCut = CAShapeLayer(), bodyCut = CAShapeLayer()
    private let sheen = plain(PackNode.SIZE), streak = CAGradientLayer(), finger = CAShapeLayer()
    private let holo = CAGradientLayer(), rays = CAGradientLayer(), glare = CAGradientLayer(), price = plain(CGSize(width: 124, height: 124))
    private var painted: (GarageRow, CGFloat, Bool)?

    override init(_ card: DeckCard) {
        let image = CardArt.picture("pack")?.cgImage, size = PackNode.SIZE
        strip = plain(size, image)
        off = plain(size, image)
        body = plain(size, image)
        super.init(card)
        pack.bounds.size = size
        root.addSublayer(pack)
        shadow.shadowPath = CGPath(rect: CGRect(x: 5, y: 6, width: size.width - 10, height: size.height - 6), transform: nil)
        shadow.shadowColor = Ink.shade.cgColor
        shadow.shadowOffset = CGSize(width: 0, height: 6)
        shadow.shadowRadius = 0
        shadow.shadowOpacity = 0.3

        // Brightest at the slit, and wider the further it gets from it.
        glow.anchorPoint = CGPoint(x: 0.5, y: 1)
        glow.bounds.size = CGSize(width: 408, height: 244)
        glow.startPoint = CGPoint(x: 0.5, y: 1)
        glow.endPoint = CGPoint(x: 0.5, y: 0)
        glow.colors = [UIColor(hex: 0xFFFBE6), UIColor(hex: 0xFFD84D), UIColor(hex: 0xFFB400, 0)].map { $0.cgColor }
        glow.locations = [0, 0.3, 1]
        let fan = CAShapeLayer(), wedge = CGMutablePath()
        wedge.addLines(between: [CGPoint(x: 54, y: 244), CGPoint(x: 354, y: 244), CGPoint(x: 408, y: 0), CGPoint(x: 0, y: 0)])
        wedge.closeSubpath()
        fan.path = wedge
        glow.mask = fan

        bodyCut.path = PackNode.teeth(0, size.width, above: false)
        sheen.mask = plain(size, image)
        streak.bounds.size = CGSize(width: 120, height: 680)
        streak.startPoint = CGPoint(x: 0, y: 0.5)
        streak.endPoint = CGPoint(x: 1, y: 0.5)
        streak.colors = [UIColor(white: 1, alpha: 0), UIColor(white: 1, alpha: 0.55), UIColor(hex: 0x7FE3FF, 0.35),
                         UIColor(hex: 0xFF8BE0, 0.24), UIColor(white: 1, alpha: 0)].map { $0.cgColor }
        streak.locations = [0, 0.45, 0.62, 0.78, 1]
        sheen.addSublayer(streak)
        finger.path = CGPath(ellipseIn: CGRect(x: -27, y: -27, width: 54, height: 54), transform: nil)
        finger.fillColor = UIColor.white.cgColor
        finger.strokeColor = Ink.ink.cgColor
        finger.lineWidth = 6
        for l in [shadow, glow, strip, off, body, finger] { pack.addSublayer(l) }
        sticker()
        body.addSublayer(sheen)
    }
    /// The price, on a holographic seal with a scalloped edge.
    private func sticker() {
        let side: CGFloat = 124
        let seal = CALayer()
        seal.bounds.size = CGSize(width: side, height: side)
        seal.position = CGPoint(x: PackOpening.W - 10 - side / 2, y: PackOpening.H - 66 - side / 2)
        seal.setAffineTransform(CGAffineTransform(rotationAngle: -9 * .pi / 180))
        let foil = plain(CGSize(width: side, height: side))
        for g in [holo, rays, glare] {
            g.frame = foil.bounds
            foil.addSublayer(g)
        }
        holo.type = .conic
        holo.startPoint = CGPoint(x: 0.45, y: 0.55)
        holo.colors = Ink.hologram
        rays.type = .conic
        rays.startPoint = CGPoint(x: 0.3, y: 0.25)
        rays.colors = (0..<18).flatMap { _ in [UIColor(white: 1, alpha: 0.42).cgColor, UIColor(white: 1, alpha: 0).cgColor, UIColor(white: 1, alpha: 0).cgColor] }
        rays.locations = (0..<18).flatMap { i in [0, 0.35, 0.98].map { NSNumber(value: (Double(i) + $0) / 18) } }
        glare.colors = [0, 0.95, 0.2, 0].map { UIColor(white: 1, alpha: $0).cgColor }
        let edge = CGMutablePath()
        edge.addLines(between: (0..<72).map { i in
            let a = CGFloat(i) / 72 * 2 * .pi, r = (0.475 + 0.025 * cos(a * 18)) * side
            return CGPoint(x: side / 2 + r * cos(a), y: side / 2 + r * sin(a))
        })
        edge.closeSubpath()
        let cut = CAShapeLayer()
        cut.path = edge
        foil.mask = cut
        let ring = CAShapeLayer()
        ring.path = CGPath(ellipseIn: CGRect(x: 10.5, y: 10.5, width: side - 21, height: side - 21), transform: nil)
        ring.fillColor = nil
        ring.strokeColor = UIColor.white.cgColor
        ring.lineWidth = 3
        foil.addSublayer(ring)
        seal.addSublayer(foil)
        seal.addSublayer(price)
        body.addSublayer(seal)
    }
    /// The foil between two x over the tear, or under it: with the toothed edge it comes apart along.
    private static func teeth(_ x0: CGFloat, _ x1: CGFloat, above: Bool) -> CGPath {
        let p = CGMutablePath(), far: CGFloat = above ? 0 : PackOpening.H
        var low = [CGPoint(x: x0, y: far)]
        var i = Int((x0 / 10).rounded(.down))
        while CGFloat(i) * 10 <= x1 + 10 {
            low.append(CGPoint(x: min(x1, max(x0, CGFloat(i) * 10)), y: PackOpening.CUT + (i % 2 == 0 ? -PackOpening.TOOTH : PackOpening.TOOTH)))
            i += 1
        }
        low.append(CGPoint(x: x1, y: far))
        p.addLines(between: low)
        p.closeSubpath()
        return p
    }
    override func show(_ deck: GarageDeck, _ scale: CGFloat) {
        super.show(deck, scale)
        let poor = deck.missing(card) > 0
        if painted == nil || painted!.0 != card.row || painted!.1 != scale || painted!.2 != poor {
            painted = (card.row, scale, poor)
            price.contents = CardArt.paint(price.bounds.size, scale) { _ in
                CardArt.text(deck.usd(self.card.row.price ?? 0), 50, poor ? Ink.red : Ink.ink, x: 62, top: 0, line: 124, tracking: -2, stroke: 8)
            }
        }
        let (tip, across) = deck.shine(card)
        func aim(_ g: CAGradientLayer, _ degrees: Double) {
            let a = degrees * .pi / 180
            g.endPoint = CGPoint(x: g.startPoint.x + CGFloat(sin(a)) * 0.5, y: g.startPoint.y - CGFloat(cos(a)) * 0.5)
        }
        aim(holo, tip)
        aim(rays, tip * -2)
        let slide = CGFloat(across)
        glare.startPoint = CGPoint(x: slide * 1.2 + 0.2, y: slide * 0.5 + 0.35)
        glare.endPoint = CGPoint(x: slide * 1.2 + 0.8, y: slide * 0.5 + 0.65)

        let show = deck.show.flatMap { $0.pack === card && $0.showing ? $0 : nil }
        let no = CGFloat(jerk(deck.clock - deck.shook.pack))
        sheen.isHidden = show == nil
        let torn = (show?.cut ?? 0) > 0.004
        glow.isHidden = !torn
        strip.isHidden = !torn
        off.isHidden = !torn
        shadow.isHidden = torn
        body.mask = torn ? bodyCut : nil
        finger.isHidden = show?.hint != true || deck.byPad   // the button is named under it instead
        guard let show else {
            pack.transform = CATransform3DMakeTranslation(no, 0, 0)
            return
        }
        var t = CATransform3DTranslate(depth(1240), show.jolt.x, show.jolt.y, 0)
        t = CATransform3DRotate(t, show.tilt.x * .pi / 180, 1, 0, 0)
        pack.transform = CATransform3DRotate(t, show.tilt.y * .pi / 180, 0, 1, 0)
        streak.position = CGPoint(x: 130 + show.tilt.y * 14, y: 220)
        streak.setAffineTransform(CGAffineTransform(rotationAngle: 18 * .pi / 180))
        if show.hint {
            let u = (show.t / 1.5).truncatingRemainder(dividingBy: 1)
            finger.position = CGPoint(x: PackOpening.W * u * u * (3 - 2 * u), y: PackOpening.CUT)
            finger.opacity = Float(min(1, u / 0.15, (1 - u) / 0.25))
        }
        guard torn else { return }
        // Whole until it is torn: two pieces of one picture edge to edge show the seam.
        let W = CGFloat(PackOpening.W), x = CGFloat(show.dir > 0 ? show.cut : 1 - show.cut) * W, right = show.dir > 0
        stripCut.path = right ? PackNode.teeth(x, W, above: true) : PackNode.teeth(0, x, above: true)
        offCut.path = right ? PackNode.teeth(0, x, above: true) : PackNode.teeth(x, W, above: true)
        strip.mask = stripCut
        off.mask = offCut
        off.setAffineTransform(CGAffineTransform(translationX: x + show.dir * show.fly * 380, y: PackOpening.CUT - show.fly * 520 + show.fly * show.fly * 340)
            .rotated(by: show.dir * (show.cut * 34 + show.fly * 330) * .pi / 180).translatedBy(x: -x, y: -PackOpening.CUT))
        glow.opacity = Float(show.glow)
        glow.position = CGPoint(x: (right ? 0 : x) + show.cut * W / 2, y: 72)
        glow.setAffineTransform(CGAffineTransform(scaleX: max(0.001, show.cut), y: 0.25 + show.cut * 0.9 + sin(show.t / 0.06) * 0.05))
    }
}

/// `gc-shake`: no, sideways, `t` seconds in.
private func jerk(_ t: Double) -> Double {
    let u = t / GarageDeck.SHAKE
    let keys = [(0.0, 0.0), (0.2, 9.0), (0.45, -7.0), (0.7, 4.0), (1.0, 0.0)]
    for (a, b) in zip(keys, keys.dropFirst()) where u >= a.0 && u < b.0 { return a.1 + (b.1 - a.1) * (u - a.0) / (b.0 - a.0) }
    return 0
}

final class GarageMenuView: UIView {
    private let deck: GarageDeck
    private let stage = plain(), ring = CAShapeLayer(), dim = plain(), flash = plain(), label = plain()
    private let cash = UILabel(), exit = UIButton(type: .custom), pay = UIButton(type: .custom), scrap = UIImageView()
    private var nodes: [CardNode] = [], bits: [CALayer] = []
    private var plan: GarageDeck.Plan?, said = "", footed = CGPoint.zero, money = "", paying = "", payLit = false, exitLit = false
    private var payShort = false
    private var touch: UITouch?
    private lazy var spoken = DeckElement(self, deck)
    /// Round the card a controller is on, from behind it.
    private let lit = CAShapeLayer()
    #if os(tvOS)
    /// Read from across a room: the counter and Exit bigger than the phone's, and what the buttons do.
    private static let BIG: CGFloat = 1.6
    private let hint = UILabel()
    private var hinted = ""
    #else
    private static let BIG: CGFloat = 1
    #endif

    init(_ deck: GarageDeck) {
        self.deck = deck
        super.init(frame: .zero)
        layer.addSublayer(stage)
        ring.fillColor = nil
        ring.lineWidth = 5
        dim.backgroundColor = Ink.dim.cgColor
        flash.backgroundColor = Ink.light.cgColor
        for (l, z) in [(ring as CALayer, 1), (dim, 600), (label, 745), (flash, 750)] {
            l.zPosition = CGFloat(z)
            l.opacity = 0
            stage.addSublayer(l)
        }
        lit.path = CGPath(roundedRect: CGRect(x: -GarageDeck.CARD.w / 2 - 9, y: -GarageDeck.CARD.h / 2 - 9, width: GarageDeck.CARD.w + 18, height: GarageDeck.CARD.h + 18),
                          cornerWidth: 32, cornerHeight: 32, transform: nil)
        lit.fillColor = Ink.taxi.cgColor
        lit.isHidden = true
        stage.addSublayer(lit)
        cash.font = GameFont.ui(HUDLayout.HUD_COUNT_SIZE * GarageMenuView.BIG, 700, tabular: true)
        cash.textColor = .white
        name(exit: .white)
        exit.contentEdgeInsets = UIEdgeInsets(top: 0, left: 14, bottom: 0, right: 14)
        for v in [cash, exit] as [UIView] { shade(v, 0.25, 2, 1) }
        if GarageDeck.BUY_PAPER {
            scrap.isUserInteractionEnabled = false
            scrap.layer.shadowColor = UIColor.black.cgColor
            scrap.layer.shadowOpacity = 0.42
            scrap.layer.shadowRadius = 3
            scrap.layer.shadowOffset = CGSize(width: 0, height: 3)
            pay.insertSubview(scrap, at: 0)
        } else {
            pay.titleLabel?.font = GameFont.ui(24, 700)
            pay.contentEdgeInsets = UIEdgeInsets(top: 0, left: 16, bottom: 0, right: 16)
            pay.layer.cornerRadius = 14
            pay.layer.borderWidth = 2.5
            pay.layer.borderColor = Ink.ink.cgColor
            shade(pay, 0.35, 4, 0)
        }
        exit.addAction(UIAction { [weak deck] _ in deck?.exit() }, for: .touchUpInside)
        pay.addAction(UIAction { [weak deck] _ in deck?.pay() }, for: .touchUpInside)
        for v in [cash, exit, pay] as [UIView] { addSubview(v) }
        #if os(tvOS)
        isUserInteractionEnabled = false   // or tvOS's own focus lands on Exit
        hint.textAlignment = .center
        shade(hint, 0.35, 2, 1)
        addSubview(hint)
        #endif
        accessibilityElements = [cash, spoken, pay, exit]
        deck.onFrame = { [weak self] in self?.draw() }
        deck.insets = { [weak self] in
            let s = self?.window?.safeAreaInsets ?? .zero
            return (Double(s.top), Double(s.right), Double(s.bottom), Double(s.left))
        }
    }
    required init?(coder: NSCoder) { fatalError() }

    #if os(iOS)
    // The phone turning in the hand, for as long as the deck is on the screen. Reading it needs no permission.
    private let motion = CMMotionManager()
    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil, motion.isDeviceMotionAvailable else {
            motion.stopDeviceMotionUpdates()
            deck.turning = { (0, 0) }
            return
        }
        motion.deviceMotionUpdateInterval = 1 / 60
        motion.startDeviceMotionUpdates()
        deck.turning = { [weak self] in
            guard let self, let rate = self.motion.deviceMotion?.rotationRate else { return (0, 0) }
            let turn: Double
            switch self.window?.windowScene?.interfaceOrientation {
            case .landscapeRight: turn = 90
            case .portraitUpsideDown: turn = 180
            case .landscapeLeft: turn = 270
            default: turn = 0
            }
            return GarageDeck.onScreen(rate.x, rate.y, turn)
        }
    }
    #endif

    private func name(exit ink: UIColor) {
        let line: [NSAttributedString.Key: Any] = [.font: GameFont.ui(20 * GarageMenuView.BIG, 700), .foregroundColor: ink, .underlineStyle: NSUnderlineStyle.thick.rawValue]
        exit.setAttributedTitle(NSAttributedString(string: "Exit", attributes: line), for: .normal)
    }
    private func shade(_ v: UIView, _ much: Float, _ down: CGFloat, _ blur: CGFloat) {
        v.layer.shadowColor = Ink.shade.cgColor
        v.layer.shadowOpacity = much
        v.layer.shadowOffset = CGSize(width: 0, height: down)
        v.layer.shadowRadius = blur
    }

    /// Enough pixels for a card at the size it is shown, a whole number so that a turn of the phone repaints little.
    private var scale: CGFloat { max(1, min(deck.byPad ? 3 : 4, (GarageDeck.TOP * 1.06 * deck.plan.k * (window?.screen.scale ?? 3)).rounded(.up))) }

    private func lay(_ p: GarageDeck.Plan) {
        plan = p
        stage.bounds.size = CGSize(width: p.W, height: p.H)
        stage.setAffineTransform(CGAffineTransform(scaleX: p.k, y: p.k))
        for l in [dim, flash] { l.bounds.size = stage.bounds.size }
        ring.path = CGPath(ellipseIn: CGRect(x: -p.ringW + 2.5, y: -p.ringH + 2.5, width: p.ringW * 2 - 5, height: p.ringH * 2 - 5), transform: nil)
        ring.position = CGPoint(x: p.taxiX, y: p.ringY)
        paying = ""
        said = ""
    }
    private func draw() {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        defer { CATransaction.commit() }
        let p = deck.plan, scale = self.scale
        if plan != p { lay(p) }

        nodes.removeAll { n in
            if deck.things.contains(where: { $0 === n.card }) { return false }
            n.root.removeFromSuperlayer()
            return true
        }
        for c in deck.things {
            let n = nodes.first { $0.card === c } ?? {
                let n = c.pack ? PackNode(c) : PartNode(c)
                nodes.append(n)
                stage.addSublayer(n.root)
                return n
            }()
            n.show(deck, scale)
        }

        let at = deck.padSpot, busy = deck.show?.busy == true
        let on: DeckCard?
        switch at {
        case .deck: on = busy || deck.isAway ? nil : deck.deck.first.flatMap { $0.under ? nil : $0 }
        case .pick(let i): on = busy || deck.isAway ? nil : deck.picks[i]
        default: on = nil
        }
        lit.isHidden = on == nil
        if let on {
            // A small card gets the same width of edge as the big one, and the pack's picture is another shape.
            let grow = on.pack ? 1 : 1 + 0.03 * (GarageDeck.TOP / max(0.1, on.s) - 1)
            let shape = (w: on.size.w / GarageDeck.CARD.w, h: on.size.h / GarageDeck.CARD.h)
            lit.position = CGPoint(x: on.x, y: on.y)
            lit.zPosition = CGFloat(on.z) - 0.5
            lit.setAffineTransform(CGAffineTransform(rotationAngle: on.r * .pi / 180).scaledBy(x: max(0.01, on.s * grow * shape.w), y: max(0.01, on.s * grow * shape.h)))
        }

        ring.opacity = Float(deck.ring)
        ring.strokeColor = deck.near ? Ink.taxi.cgColor : UIColor.white.cgColor
        ring.fillColor = deck.near ? Ink.taxi.withAlphaComponent(0.16).cgColor : nil
        ring.lineDashPattern = deck.near ? nil : [10, 8]

        // The counter and Exit where the run has its money and its pause button.
        let safe = window?.safeAreaInsets ?? .zero
        let text = deck.usd(deck.cash)
        cash.textColor = deck.counting || deck.cashNo ? Ink.hit : .white
        if text != money {
            money = text
            cash.attributedText = NSAttributedString(string: text, attributes: [.kern: HUDLayout.HUD_COUNT_SIZE * 0.05 * GarageMenuView.BIG])
            cash.sizeToFit()
        }
        let row = 13 + safe.top + HUDLayout.HUD_ROW / 2
        cash.center = CGPoint(x: HUDLayout.HUD_SIDE + safe.left + cash.bounds.width / 2 + jerk(deck.clock - deck.shook.cash), y: row)
        if exit.bounds.isEmpty { exit.bounds.size = CGSize(width: exit.intrinsicContentSize.width, height: 44) }
        exit.center = CGPoint(x: bounds.width - HUDLayout.HUD_SIDE - safe.right + 14 - exit.bounds.width / 2, y: row)
        for v in [cash, exit, pay] as [UIView] { v.alpha = deck.bar }
        if at != nil, exitLit != (at == .exit) {
            exitLit = at == .exit
            name(exit: exitLit ? Ink.taxi : .white)
        }

        pay.isHidden = deck.picks.isEmpty
        // By controller it is yellow only while it is the one lit, as a menu's row is.
        if !pay.isHidden, deck.payText != paying || payLit != (at == .pay) || payShort != deck.short {
            payShort = deck.short
            paying = deck.payText
            payLit = at == .pay
            pay.transform = .identity
            if GarageDeck.BUY_PAPER {
                // The Shop button's scrap, as long as its words need; red words when the cash won't cover it.
                let S = GarageDeck.SCRAP
                let words = NSAttributedString(string: paying.uppercased(), attributes: [
                    .font: Press.font(.headline, 35), .kern: 1,
                    .foregroundColor: UIColor(Color(hex: deck.short ? Press.red : Press.ink))])
                pay.setAttributedTitle(words, for: .normal)
                pay.accessibilityLabel = paying
                let w = max(S.w, ceil(words.size().width) + 2 * S.pad), b = TornPaper.BLEED
                pay.bounds.size = CGSize(width: w, height: S.h)
                scrap.image = TornPaper.sheet(w, S.h, at == nil || payLit ? Press.yellow : Press.paper, 21, dots: true, dotsFrom: 0, k: 2)
                scrap.frame = pay.bounds.insetBy(dx: -b, dy: -b)
            } else {
                pay.setTitle(paying, for: .normal)
                pay.setTitleColor(deck.short ? Ink.redInk : Ink.ink, for: .normal)
                pay.backgroundColor = (at == nil ? !deck.short : payLit) ? Ink.taxi : Ink.paper
                pay.bounds.size = CGSize(width: max(146, pay.intrinsicContentSize.width), height: 72)
                pay.layer.shadowPath = CGPath(roundedRect: pay.bounds, cornerWidth: 14, cornerHeight: 14, transform: nil)
            }
            deck.payWidth = pay.bounds.width
        }
        let press = GarageDeck.BUY_PAPER && pay.isHighlighted ? 0.95 : 1
        pay.transform = CGAffineTransform(scaleX: p.k * press, y: p.k * press).rotated(by: GarageDeck.BUY_PAPER ? -2 * .pi / 180 : 0)
        let up = GarageDeck.BUY_PAPER ? GarageDeck.SCRAP.up + GarageDeck.SCRAP.h / 2 : 36
        pay.center = CGPoint(x: (p.W - p.right - pay.bounds.width / 2 + jerk(deck.clock - deck.shook.pay)) * p.k, y: (p.H - p.bottom - up) * p.k)

        dim.opacity = Float(deck.show?.dim ?? 0)
        flash.opacity = Float(deck.show?.flash ?? 0)
        foot(p)
        scraps(deck.show?.bits ?? [])
        #if os(tvOS)
        tell(p, busy)
        #endif
    }
    #if os(tvOS)
    /// What the buttons do where the controller is, by the names on the pad in hand: under the deck, or under
    /// the pack while it is being opened.
    private func tell(_ p: GarageDeck.Plan, _ busy: Bool) {
        var says: [(Gamepad.Face, String)] = []
        if let show = deck.show, busy {
            switch show.phase {
            case .rising, .tear: says = [(.confirm, "Open"), (.back, "Put it back")]
            case .reveal: says = [(.confirm, "Flip")]
            default: break
            }
        } else {
            switch deck.padSpot {
            case .deck: says = [(.confirm, deck.deck.first?.pack == true ? "Open" : "Try it on")]
            case .pick: says = [(.confirm, "Take off")]
            case .pay: says = [(.confirm, "Buy")]
            case .exit: says = [(.confirm, "Leave")]
            default: break
            }
            says.append((.back, deck.picks.isEmpty ? "Leave" : "Take off"))
            if deck.padSpot == .pick(0) || says[0].1 == says[says.count - 1].1 { says.removeLast() }
        }
        let size = 11.5 * p.k, font = GameFont.ui(size, 700)
        let key = "\(Int(size)) \(says.map { "\(Gamepad.shared.sign($0.0)) \($0.1)" })"
        if key != hinted {
            hinted = key
            let line = NSMutableAttributedString()
            for (i, s) in says.enumerated() {
                if i > 0 { line.append(NSAttributedString(string: "      ")) }
                switch Gamepad.shared.sign(s.0) {
                case .text(let t): line.append(NSAttributedString(string: t, attributes: [.foregroundColor: Ink.taxi]))
                case .symbol(let n):
                    let a = NSTextAttachment()
                    a.image = UIImage(systemName: n, withConfiguration: UIImage.SymbolConfiguration(font: font))?.withTintColor(Ink.taxi, renderingMode: .alwaysOriginal)
                    line.append(NSAttributedString(attachment: a))
                case .none: break
                }
                line.append(NSAttributedString(string: "  " + s.1))
            }
            line.addAttribute(.font, value: font, range: NSRange(location: 0, length: line.length))
            hint.textColor = .white
            hint.attributedText = line
            hint.sizeToFit()
        }
        hint.alpha = busy ? deck.show?.labelAlpha ?? 0 : deck.bar
        hint.center = CGPoint(x: (busy ? p.W / 2 : p.deckX) * p.k, y: (busy ? p.H - 30 : p.H - 42) * p.k)
    }
    #endif
    /// The shift strips' own line (`TapLine`) under the pack, where and as big as it is on their screens.
    private func foot(_ p: GarageDeck.Plan) {
        guard let show = deck.show, !deck.byPad else { label.opacity = 0; return }
        let s = PressStage(bounds.size), pulse = TapLine.pulse(show.t * 1000), pad: CGFloat = 12
        // Where the strips have it, unless the pack or the cards reach down that far, as they do on a squarer screen.
        let top = max(s.origin.y + (s.h - TapLine.FOOT - TapLine.LINE) * s.k, (show.low + 5) * p.k)
        let at = CGPoint(x: bounds.width / 2 / p.k, y: (top + TapLine.LINE / 2 * s.k) / p.k)
        if show.label != said || at != footed {
            said = show.label
            footed = at
            // Painted at the size it is seen, with room round it for the shadow, then laid in the cards' own units.
            let size = CGSize(width: 260 * s.k, height: (TapLine.LINE + pad * 2) * s.k)
            label.contents = CardArt.paint(size, scale) { c in
                c.setShadow(offset: CGSize(width: 0, height: s.k * scale), blur: 3 * s.k * scale, color: UIColor.black.withAlphaComponent(0.9).cgColor)
                CardArt.text(show.label, TapLine.SIZE * s.k, .white, x: size.width / 2, top: pad * s.k, line: TapLine.LINE * s.k, weight: 600)
            }
            label.bounds.size = CGSize(width: size.width / p.k, height: size.height / p.k)
            label.position = CGPoint(x: at.x - label.bounds.width / 2, y: at.y - label.bounds.height / 2)
            label.shadowColor = UIColor.white.cgColor
            label.shadowOffset = .zero
        }
        label.opacity = Float(show.labelAlpha * TapLine.alpha(pulse))
        label.shadowOpacity = Float(0.6 * pulse)
        label.shadowRadius = 7 * s.k / p.k * pulse
    }
    private func scraps(_ all: [PackOpening.Bit]) {
        while bits.count < all.count {
            let l = CALayer()
            l.zPosition = 760
            stage.addSublayer(l)
            bits.append(l)
        }
        for (i, l) in bits.enumerated() {
            l.isHidden = i >= all.count
            if l.isHidden { continue }
            let b = all[i]
            l.backgroundColor = Ink.foil[b.foil]
            l.bounds.size = CGSize(width: b.w, height: b.h)
            l.position = CGPoint(x: b.x, y: b.y)
            l.opacity = Float(min(1, b.life * 3))
            l.setAffineTransform(CGAffineTransform(rotationAngle: b.r).scaledBy(x: 1, y: cos(b.r * 1.7)))
        }
        if all.isEmpty && !bits.isEmpty {
            bits.forEach { $0.removeFromSuperlayer() }
            bits = []
        }
    }

    // MARK: The finger

    #if os(iOS)
    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard touch == nil, let t = touches.first else { return }
        touch = t
        let p = t.location(in: self)
        deck.down(p.x, p.y, at: t.timestamp)
    }
    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let touch, touches.contains(touch) else { return }
        for t in event?.coalescedTouches(for: touch) ?? [touch] {
            let p = t.location(in: self)
            deck.move(p.x, p.y, at: t.timestamp)
        }
    }
    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) { end(touches, true) }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { end(touches, false) }
    private func end(_ touches: Set<UITouch>, _ lifted: Bool) {
        guard let t = touch, touches.contains(t) else { return }
        touch = nil
        let p = t.location(in: self)
        deck.up(p.x, p.y, at: t.timestamp, lifted: lifted)
    }
    #endif
}

/// The deck for VoiceOver: swipe up or down for the next card, double tap to put it on.
private final class DeckElement: UIAccessibilityElement {
    private let deck: GarageDeck
    init(_ view: UIView, _ deck: GarageDeck) {
        self.deck = deck
        super.init(accessibilityContainer: view)
        accessibilityTraits = [.button, .adjustable]
    }
    override var accessibilityFrameInContainerSpace: CGRect {
        get {
            let p = deck.plan
            return CGRect(x: (p.deckX - 92) * p.k, y: (p.deckY - 129) * p.k, width: 184 * p.k, height: 258 * p.k)
        }
        set {}
    }
    override var accessibilityLabel: String? {
        get {
            if let show = deck.show, show.busy { return show.label }
            guard let r = deck.deck.first?.row else { return nil }
            return ([r.name, deck.priceText(r)] + [r.does.joined(separator: " ")] + (r.warn.map { [$0] } ?? [])).joined(separator: ", ")
        }
        set {}
    }
    override func accessibilityActivate() -> Bool {
        if let show = deck.show, show.busy { show.advance() } else { deck.apply() }
        return true
    }
    override func accessibilityIncrement() { if deck.show?.busy != true { deck.next() } }
    override func accessibilityDecrement() { if let last = deck.picks.last, deck.show?.busy != true { deck.takeOff(last) } }
}
