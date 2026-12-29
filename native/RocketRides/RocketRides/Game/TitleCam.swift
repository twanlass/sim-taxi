// main.js's title rungs: the top of the camera's priority list (L9782-9806) while the title holds,
// the backstory's shot (`storyCam`, `storyFrame`, `startBackstory`'s `atGarage`, L8386-8519) and
// the two flags the run's reset clears (L8941). Ported line for line; traced by tools/titletrace.mjs
// against native/RocketRides/tools/titletrace.
//
// What the title's backdrop does: the camera cuts onto the slide on the first frame the title holds
// (the menu's first frame is the first frame anyone sees), then trails it on a 0.8 ease. Play with
// no story to tell lets go of the title, and the opening's approach (Game/Opening.swift
// `frameCamera`, the next rung down) eases the camera from wherever the slide had it onto the depot
// door, so the whole thing is one continuous shot into the vignette. With the backstory, Play first
// flies the camera from the slide to the story's own slow drift past the door (`STORY_GLIDE`); the
// story's last tap then lets the approach ease in from there. Under reduced motion that flight is a
// cut (on the web it cuts under the wipe; here it cuts in the clear, as the menu has already gone).
// `?titlecam=reel` (the landmark reel) is not ported, so neither is its rung (L9800).
import Foundation

final class TitleCam {
    /// The backstory's shot: a slow slide along screen-right past the garage door, wider than the
    /// door shot Play lands on.
    static let STORY_ZOOM = 24.0
    static let STORY_DRIFT = 0.35   // world units a second along screen-right, at the start
    static let STORY_FROM = -3.0    // where the slide starts, along screen-right of the door
    /// How far the slide goes before it comes to rest. Each line waits for a tap, so the story lasts as
    /// long as the player lets it, and a slide that never stopped walked the door off the left of the
    /// screen (reported 2026-11-25). It decays instead: it leaves at `STORY_DRIFT` and settles
    /// `STORY_TRAVEL` along, 4 units right of the door. The four voiced lines run ~19.5 s of audio,
    /// ~25 s read through with taps, which takes it ~5 units of the way, where the linear slide had
    /// gone 8.75; left alone it is within 0.1 of rest by ~85 s.
    static let STORY_TRAVEL = 7.0
    /// Seconds for the flight from the title's slide down to the story's shot. A blend of the two
    /// moving frames rather than an ease toward the second: the weight runs 0 to 1 on a smootherstep,
    /// so the camera leaves at exactly the slide's own speed and arrives at exactly the story drift's.
    /// An exponential ease (`focusOn`) does its fastest moving on the first frame, which reads as a
    /// lurch out of a shot that was barely moving. The far side of the map from the garage is ~60
    /// units, so 3.5 s peaks near 32 units a second, about the taxi's Loco top speed.
    static let STORY_GLIDE = 3.5

    struct StoryCam {
        var t: Double
        var glide: Bool
        var from: (x: Double, z: Double, zoom: Double)
    }

    let title = TitleScreen.Pan()
    /// The menu standing in the streets (Game/TitleWords.swift): the camera holds on it instead of sliding.
    var words: TitleWords?
    /// Set once the story is up (`startBackstory`), nil otherwise.
    var storyCam: StoryCam? = nil
    /// The camera cuts onto the drift on the first frame the title holds, rather than easing to it
    /// from wherever boot left it: the menu's first frame is the first frame anyone sees.
    var titleFramed = false

    /// main.js `titlePan`.
    private func pan(_ dt: Double, _ aspect: Double, _ controller: CityCamera) -> (x: Double, z: Double, zoom: Double) {
        let slide = title.pan(dt)
        guard let words else { return slide }
        var p = words.frame(title.clock, aspect)
        // The words' frame is a half-height as drawn; the camera's zoom has a phone's landscape fit on top.
        p.zoom /= controller.fit()
        return p
    }

    private func storyFrame(_ dt: Double, _ opening: Opening) -> (x: Double, z: Double, zoom: Double) {
        storyCam!.t += dt
        let door = opening.doorAt()
        let across = TitleCam.STORY_FROM + TitleCam.STORY_TRAVEL
            * (1 - exp(-storyCam!.t * TitleCam.STORY_DRIFT / TitleCam.STORY_TRAVEL))
        return (door.x + CAM_RIGHT.x * across, door.z + CAM_RIGHT.z * across, TitleCam.STORY_ZOOM)
    }

    /// The title's rungs of the camera list (L9782-9806). `holding` is `title?.holding()`
    /// (`RunFlow.parked()`). Answers whether a rung claimed the frame.
    func frame(_ dt: Double, _ aspect: Double, holding: Bool, opening: Opening?, controller: CityCamera) -> Bool {
        guard holding else { return false }
        if storyCam != nil, let opening {
            var p = storyFrame(dt, opening)
            let u = storyCam!.glide ? min(storyCam!.t / TitleCam.STORY_GLIDE, 1) : 1
            if u < 1 {
                // The slide keeps running underneath, followed the way the title branch below follows
                // it (the camera trails the slide by the same 0.8 ease), so the blend leaves at its own speed.
                let pan = pan(dt, aspect, controller)
                let k = 1 - exp(-dt * 0.8)
                storyCam!.from.x += (pan.x - storyCam!.from.x) * k
                storyCam!.from.z += (pan.z - storyCam!.from.z) * k
                storyCam!.from.zoom += (pan.zoom - storyCam!.from.zoom) * k
                let from = storyCam!.from
                let w = u * u * u * (u * (u * 6 - 15) + 10)
                p.x = from.x + (p.x - from.x) * w
                p.z = from.z + (p.z - from.z) * w
                p.zoom = from.zoom + (p.zoom - from.zoom) * w
            }
            controller.cutTo(p.x, p.z, p.zoom, 0, aspect)
            return true
        }
        let p = pan(dt, aspect, controller)
        if words != nil { controller.cutTo(p.x, p.z, p.zoom, 0, aspect) }
        else if titleFramed { controller.focusOn(p.x, p.z, p.zoom, dt, aspect, 0.8) }
        else { controller.cutTo(p.x, p.z, p.zoom, 0, aspect); titleFramed = true }
        return true
    }

    /// `startBackstory`'s camera half (L8386-8399): the camera goes to the garage and drifts there
    /// while dispatch talks, so Play then eases down onto the door from close by. Off the slide it
    /// flies there (`STORY_GLIDE`), one continuous shot (Tyler, 2026-10-22); under reduced motion it
    /// cuts. Only with an opening to frame (`if (opening)`).
    func startBackstory(_ controller: CityCamera, hasOpening: Bool, reducedMotion: Bool) {
        guard hasOpening else { return }
        let s = controller.state
        storyCam = StoryCam(t: 0, glide: !reducedMotion, from: (s.target.x, s.target.z, s.zoom))
    }

    /// `onPlay` (L8461): already beside the garage after the backstory, so the approach eases in from there.
    func storyOff() { storyCam = nil }

    /// `rerun({ toTitle: true })` (L8941): back under the menu, the camera on the title's own drift again.
    func backToTitle() {
        titleFramed = false
        storyCam = nil
    }
}
