import Foundation

// Fare Thieves' shared camera (src/thieves/framing.js). Tyler, 2026-12-26: "maybe the camera can zoom and
// frame the cabs when come closer together on screen?" One picture for everybody: tight on a chase, the
// whole island when the cabs are at opposite ends of it, and never a cab out of frame.
//
// The view never turns, so "what fits" is a rectangle on the screen plane: every point is measured on the
// camera's two ground axes, and the frame is the box round them.

struct ThievesFraming {
    /// Half-heights of the frame, in world units. The game's own play zoom is 52.
    static let ZOOM_NEAR = 25.0
    static let ZOOM_FAR = 72.0
    /// Room round the outermost cabs, screen units.
    static let PAD = 9.0
    /// The strip the score cards cover, as a share of the frame's half-height: the cards keep their size on
    /// screen however far out the camera is.
    static let CARDS = 0.32
    /// Seconds of travel counted as part of a cab, so the frame opens up ahead of it.
    static let LEAD = 0.55
    /// A rider or a drop-off this near a cab is part of the scene; further off it is a tag on the edge.
    static let GOAL_REACH = 34.0
    // Out faster than in: a cab must never leave the frame, and a quick push in reads as a lurch.
    static let RATE_OUT = 4.5
    static let RATE_IN = 1.3
    static let RATE_PAN = 3.6

    struct View { var x = 0.0, z = 0.0, zoom = ThievesFraming.ZOOM_FAR }
    private(set) var view = View()

    private static func across(_ x: Double, _ z: Double) -> Double { x * CAM_RIGHT.x + z * CAM_RIGHT.z }
    private static func upward(_ x: Double, _ z: Double) -> Double { (x * CAM_UP.x + z * CAM_UP.z) * VIEW_DIR.y }

    /// The ground point the camera should stand over, and the half-height that fits `points`.
    static func frame(_ points: [XZ], _ aspect: Double) -> View {
        var x0 = Double.infinity, x1 = -Double.infinity, y0 = Double.infinity, y1 = -Double.infinity
        for p in points {
            let sx = across(p.x, p.z), sy = upward(p.x, p.z)
            x0 = min(x0, sx); x1 = max(x1, sx)
            y0 = min(y0, sy); y1 = max(y1, sy)
        }
        let zoom = min(ZOOM_FAR, max(ZOOM_NEAR, (y1 - y0 + PAD * 2) / (2 - CARDS), ((x1 - x0) / 2 + PAD) / aspect))
        let cx = (x0 + x1) / 2
        let cy = ((y0 + y1) / 2 + (zoom * CARDS) / 2) / VIEW_DIR.y
        return View(x: CAM_RIGHT.x * cx + CAM_UP.x * cy, z: CAM_RIGHT.z * cx + CAM_UP.z * cy, zoom: zoom)
    }

    /// What the frame is made of: the cabs with a lead on each, and any goal near enough to one.
    static func points(_ cabs: [ThievesCab], _ goals: [XZ]) -> [XZ] {
        var out: [XZ] = []
        for c in cabs {
            let v = c.drive.velocity()
            out.append(XZ(x: c.car.x, z: c.car.z))
            out.append(XZ(x: c.car.x + v.x * LEAD, z: c.car.z + v.z * LEAD))
        }
        for g in goals where cabs.contains(where: { hypot($0.car.x - g.x, $0.car.z - g.z) < GOAL_REACH }) { out.append(g) }
        return out
    }

    /// Whether a ground point is in the frame, and clear of the cards.
    static func holds(_ view: View, _ x: Double, _ z: Double, _ aspect: Double) -> Bool {
        let up = upward(x - view.x, z - view.z)
        return abs(across(x - view.x, z - view.z)) <= view.zoom * aspect && up >= -view.zoom && up <= view.zoom * (1 - CARDS)
    }

    // One player on a phone: the picture is theirs, and the rest of the table is arrows on its edge. Everybody in
    // one frame would draw a cab 12 points long there. The solo game's own Joystick view is 15 on the same screen;
    // this stands back from it by about the room a robot needs to be seen coming.
    static let FOLLOW_ZOOM = 20.0
    static let FOLLOW_FAST = 24.0
    static let FOLLOW_CARDS = 0.2

    /// Over one cab, ahead of it the faster it goes.
    static func follow(_ cab: ThievesCab) -> View {
        let v = cab.drive.velocity(), fast = min(1, hypot(v.x, v.z) / ThievesK.LOCO_V)
        let zoom = FOLLOW_ZOOM + (FOLLOW_FAST - FOLLOW_ZOOM) * fast
        let up = zoom * FOLLOW_CARDS / 2 / VIEW_DIR.y
        return View(x: cab.car.x + v.x * LEAD + CAM_UP.x * up, z: cab.car.z + v.z * LEAD + CAM_UP.z * up, zoom: zoom)
    }

    mutating func snap(_ points: [XZ], _ aspect: Double) { view = ThievesFraming.frame(points, aspect) }
    mutating func snap(to want: View) { view = want }
    mutating func update(_ dt: Double, _ points: [XZ], _ aspect: Double) { update(dt, to: ThievesFraming.frame(points, aspect)) }
    mutating func update(_ dt: Double, to want: View) {
        let pan = 1 - exp(-dt * ThievesFraming.RATE_PAN)
        view.x += (want.x - view.x) * pan
        view.z += (want.z - view.z) * pan
        view.zoom += (want.zoom - view.zoom) * (1 - exp(-dt * (want.zoom > view.zoom ? ThievesFraming.RATE_OUT : ThievesFraming.RATE_IN)))
    }
}
