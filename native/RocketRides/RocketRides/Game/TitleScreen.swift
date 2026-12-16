// src/game/titlescreen.js: the title's numbers and its backdrop, the part of the screen that is not
// a view. The menu itself is UI/TitleView.swift; the camera rung that reads `pan` is main.js's
// (Game/TitleCam.swift), so the camera list stays the one place the framing is decided.
//
// The backdrop (Tyler, 2026-10-22): one slow slide along screen-right across the middle of the city,
// there and back. Along screen-right because that is the one direction the whole frame moves through
// at once (the picture travels sideways under the menu rather than up into it), and because the
// intro story's shot past the garage slides that way too, so the two read as the same camera.
// Through the origin it crosses the river once on the way, bridges and boats included.
// `?titlecam=reel` and `?titlecam=classic` are not ported; `?backdrop` is not either (BACKDROP is
// off on the default path, so `panAt` here is its SLIDE_REACH / PAN_ZOOM branch).
import Foundation

enum TitleScreen {
    /// `CREDITS`. The third field names a mark to set after the name: only Claude's, which is also
    /// a button (UI/CreditEggView.swift).
    static let CREDITS: [(role: String, name: String, mark: String?)] = [
        ("Game design", "Tyler, Nia, and Isla Wanlass", nil),
        ("Art direction", "Tyler Wanlass", nil),
        ("Music + sound design", "Nicolás J. Infantas Jamett", nil),
        ("Programming", "Claude", "claude"),
    ]
    /// `go()` and `play()`'s fades: the menu (or the whole screen) out over 260 ms, ease-in.
    static let LEAVE_MS = 260.0

    /// Seconds for the slide there and back.
    static let SLIDE_PERIOD = 160.0
    /// How far either side of the middle the slide reaches, in world units along screen-right. 32 puts
    /// the far ends at ±22.6 on each axis, under half of either half-span (52.5 × 64.5), so the frame
    /// stays over buildings rather than running out into the fog. Peak speed is 2π · 32 / 160 = 1.26
    /// units a second, under a centimetre of screen a second on a phone.
    static let SLIDE_REACH = 32.0
    /// Where on the cosine the slide starts: 0.7 of the reach left of the middle, already moving at
    /// 0.71 of its peak. Not at an end, where a cosine is at rest: the menu would fade in over a still
    /// frame and the pan would read as starting late.
    static let SLIDE_PHASE = acos(0.7)
    /// How tight the backdrop is framed: the frustum's half-height, against PLAY_ZOOM's 52. Close
    /// enough that the traffic reads as cars doing things rather than as a map, far enough that a
    /// block or two is always in frame round the menu.
    static let PAN_ZOOM = 34.0

    /// Where the slide is at `t` seconds. A cosine, so the turn at each end is a long ease rather
    /// than a stop: at 160 s a lap, the slowest stretch either side of a turn lasts the better part of
    /// a minute and no one sitting on the menu sees it reverse.
    static func panAt(_ t: Double) -> (x: Double, z: Double, zoom: Double) {
        let along = -SLIDE_REACH * cos(SLIDE_PHASE + (t / SLIDE_PERIOD) * Double.pi * 2)
        return (CAM_RIGHT.x * along, CAM_RIGHT.z * along, PAN_ZOOM)
    }

    /// `INTRO`, the way in (Tyler, 2026-10-22): the city is there, sharp, the moment the black lifts,
    /// and the menu fades in over it, starting `menuAt` in and taking `menu`, ease-out. The default
    /// (`'fade'`) sets neither the blur nor the veil (`?titleintro=blur`, not ported: `veil`, `focusAt`
    /// and `focus` are that version's). Reduced motion skips it; Play during it ends it (`endIntro`),
    /// which puts the menu straight up before the screen's own fade takes it away.
    enum INTRO {
        static let veil = 0.6
        static let menuAt = 0.25
        static let menu = 0.6
        static let focusAt = 0.75
        static let focus = 2.4
    }

    /// The menu's opacity `elapsed` seconds into the intro: `opacity var(--intro-menu) ease-out
    /// var(--intro-menu-at)` (index.html `.title-intro-go`). The ease is CSS `ease-out`, (0, 0, 0.58, 1).
    static func introMenuOpacity(_ elapsed: Double, ease: (Double) -> Double) -> Double {
        ease(min(1, max(0, (elapsed - INTRO.menuAt) / INTRO.menu)))
    }
    /// How long `playIntro` keeps its classes on: `lead + max(menuAt + menu, 0)` and the 50 ms after.
    static let INTRO_LENGTH = INTRO.menuAt + INTRO.menu + 0.05

    /// `createTitleScreen`'s drift clock: `pan(dt)` advances it and says where the camera wants to be,
    /// `reopen()` (Quit, back to the title) starts it again from 0.
    final class Pan {
        private(set) var clock = 0.0
        func pan(_ dt: Double) -> (x: Double, z: Double, zoom: Double) {
            clock += dt
            return TitleScreen.panAt(clock)
        }
        func reopen() { clock = 0 }
    }
}
