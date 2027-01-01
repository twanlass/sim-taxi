import Foundation
import simd

// main.js's part of the highlight reel (`reelOn`): the spotter fed off the game, the shelf on the
// crash replay's tape, and when the reel plays, in the run-end card's frame (UI/RunEndView.swift) or
// over the whole screen (UI/ReelView.swift). `-reel classic` is `?reel=classic`: no reel, the card
// has only the still in it. `-reelshare classic` is `?reelshare=classic`: no Share button on it.
//
// The crash replay needs only the taxi and the traffic on its tape: everything else stands where the
// crash left it. A clip is played minutes later, so the drawbridge, the boats, the L and the riders
// are on it as well (`tapeRoots`), as is all of the taxi that is not in the damage rig (its wheels,
// doors, lamps and whoever is aboard). Those are the kit's own nodes, which `Game.pose` writes from
// the game every frame, so the tape never writes to them: what it wants them to be is kept beside
// each (`KitTapeNode.worn`), put on just before the kit resolves its matrices and taken off again
// just after (`wear`, `takeOff`).

/// A kit node on the tape.
final class KitTapeNode: TapeNode {
    typealias Pose = (position: SIMD3<Float>, quaternion: simd_quatf, scale: SIMD3<Float>, visible: Bool)
    let node: KitNode
    let tapeIsRoot: Bool
    fileprivate var worn: Pose?
    init(_ node: KitNode, root: Bool) { self.node = node; tapeIsRoot = root }
    fileprivate var pose: Pose {
        get { (node.position, node.quaternion, node.scale, node.visible) }
        set { node.position = newValue.position; node.quaternion = newValue.quaternion; node.scale = newValue.scale; node.visible = newValue.visible }
    }
    private func put(_ change: (inout Pose) -> Void) { var p = worn ?? pose; change(&p); worn = p }
    var tapePosition: CV3 {
        get { CV3(Double(node.position.x), Double(node.position.y), Double(node.position.z)) }
        set { put { $0.position = SIMD3(Float(newValue.x), Float(newValue.y), Float(newValue.z)) } }
    }
    var tapeQuaternion: CQ {
        get { let v = node.quaternion.vector; return CQ(Double(v.x), Double(v.y), Double(v.z), Double(v.w)) }
        set { put { $0.quaternion = simd_quatf(ix: Float(newValue.x), iy: Float(newValue.y), iz: Float(newValue.z), r: Float(newValue.w)) } }
    }
    var tapeScale: CV3 {
        get { CV3(Double(node.scale.x), Double(node.scale.y), Double(node.scale.z)) }
        set { put { $0.scale = SIMD3(Float(newValue.x), Float(newValue.y), Float(newValue.z)) } }
    }
    var tapeVisible: Bool {
        get { node.visible }
        set { put { $0.visible = newValue } }
    }
}

final class ReelWire {
    /// main.js `REEL_DELAY`: the still opens ~0.7 s into the card and takes 0.72 s, which leaves it a
    /// second to be looked at.
    static let DELAY = 2400.0
    /// `STILL_ASPECT`: the little frame's.
    static let ASPECT = 1.6
    /// The front page's photo (UI/FrontPageView.swift): 280 x 148, and down at 0.9 s, which leaves the still
    /// in it the same second.
    static let PAPER_ASPECT = 800.0 / 424.0
    static let PAPER_DELAY = 1900.0
    /// The video a lap is shared as (UI/ReelShare.swift): upright, and stepped at its own rate.
    static let SHARE_ASPECT = 1080.0 / 1920.0
    static let SHARE_FPS = 30.0
    /// A lap is being drawn as that video: the reel stands still but for `filmStep`.
    private(set) var filming = false
    /// Playing on the front page rather than the card.
    private(set) var onPaper = false
    /// The rider's own marks under their slot: what is on the board, not in the picture.
    private static let MARKS: Set<String> = ["fareMarker", "fareDestination", "destination", "targetRing"]

    private unowned let game: Game
    private unowned let crash: CrashWire
    private let kit: Kit?
    let shelf: Shelf
    let spotter: Spotter
    private var reel: HighlightReel!
    private var reelAt: Double? = nil       // when the reel takes the frame over from the still
    /// Over the whole screen, rather than in the card.
    private(set) var full = false
    /// A cut opened on this move; nil is the still of the ending showing through (UI/GameBridge.swift).
    var onCut: ((Moment?) -> Void)?

    private var wrappers: [Int: KitTapeNode] = [:]
    private lazy var slots: [KitNode] = (0..<(MAX_FARES + RACE_SPARE_SLOTS)).compactMap { kit?.node("fareSlot\($0)") }
    private lazy var standing: [KitNode] = ["drawbridge", "boats", "ltrain", "flatbed-deck"].compactMap { kit?.node($0) } + slots
    private lazy var taxi: KitNode? = kit?.node("taxi")
    private lazy var boats: Int? = kit?.node("boats")?.index
    /// The taxi is standing in what the tape says it wore.
    private var dressed = false
    private var hidden: [KitNode] = []
    private var takenOff: [(KitTapeNode, KitTapeNode.Pose)] = []
    private var unhidden: [(KitNode, Bool)] = []

    /// Nil under `-reel classic`.
    init?(game: Game, crash: CrashWire, kit: Kit?) {
        if UserDefaults.standard.string(forKey: "reel") == "classic" { return nil }
        self.game = game; self.crash = crash; self.kit = kit
        let shelf = Shelf(crash.tape)
        self.shelf = shelf
        spotter = Spotter(onMoment: { shelf.add($0) }, onClaim: { shelf.claim($0) })
        var h = HighlightReel.Hooks()
        h.aspect = { [unowned self, unowned game] in self.filming ? ReelWire.SHARE_ASPECT : self.full ? game.aspect : self.onPaper ? ReelWire.PAPER_ASPECT : ReelWire.ASPECT }
        h.hide = { [unowned crash] in crash.cloudsNode.map { [$0] } ?? [] }
        game.fx?.airTrails?.keeps = { shelf.clips().map { ($0.from, $0.to) } }
        h.onFrame = { [unowned game] t, view in game.fx?.airTrails?.draw(t, view) }
        h.onCut = { [unowned self] m, _ in self.onCut?(m) }
        // In the card the still shows between laps; with none, or over the whole screen, straight on.
        h.endHold = { [unowned self, unowned crash] in self.full || crash.still == nil && !self.onPaper ? 0 : END_HOLD }
        // The L is not in the height field the sightlines march through, and its deck runs the length
        // of the city: is the line from here to the camera cut by it, truss and all?
        h.blocked = { [unowned game] x, y, z, dir in
            guard let plan = game.ltrain?.plan else { return false }
            return stride(from: LTrainK.DECK_UNDERSIDE, to: LTrainK.DECK_TOP + 3, by: 0.75).contains { up in
                if up < y { return false }
                let k = (up - y) / dir.y
                return plan.nearest(x + dir.x * k, z + dir.z * k).d < LTrainK.DECK_HALF_W + 0.6
            }
        }
        h.heightAt = Sightline.heightAt
        h.thrown = { [unowned crash] in crash.ejection.active() ? crash.ejection.root.position : nil }
        reel = HighlightReel(tape: crash.tape, shelf: shelf, controller: game.camera, wreckage: crash.wreckage, taxiGroup: crash.taxiGroup,
                    scrub: [crash.ejection, crash.windshield, crash.struckGlass], hooks: h)
    }

    // MARK: - The run

    /// The cops after the taxi just now, or nil: a getaway's fleet, or a patrol giving chase.
    private func copsChasing() -> [Car]? {
        guard let story = game.story else { return nil }
        if story.getaway() { return game.traffic.policeCars.filter { !$0.crashed } }
        let cops = story.patrols.compactMap { $0.state.phase == "chase" ? $0.state.cop : nil }
        return cops.isEmpty ? nil : cops
    }
    /// After the tape's sample, so a move's own peak is on it by the time it is spotted.
    func tick() {
        let over = game.fares?.state.gameOver ?? false
        let taxi = game.traffic.taxi
        let push = game.freeDrive?.debug.push
        spotter.update(crash.simClock, taxi, game.traffic.cars,
                       live: (game.flow?.runBegun ?? false) && !over && !taxi.staged && !taxi.crashed
                           && !(game.opening?.visiting() ?? false) && !(game.errands?.lotHoldsTaxi() ?? false),
                       stick: push.map { atan2($0.dy, $0.dx) }, cops: copsChasing())
        if !over || shelf.pending() { shelf.update(crash.simClock) }
    }
    /// A rider was dropped off. The shift's clock goes with it only when this one counted toward its quota.
    func dropped(_ fare: Fare) {
        var clock: Double? = nil
        if let w = game.flow?.wavesForFares(), w.timed, w.breakLeft(game.fares?.state.elapsed ?? 0) <= 0, w.state.cleared <= w.quota() {
            clock = w.state.shiftLeft
        }
        spotter.dropped(crash.simClock, fare.value, clock: clock)
    }

    // MARK: - The card

    /// The run-end card is going up: whatever was still being copied off the tape, finished. True if
    /// the run left anything to show.
    func prepare(paper: Bool = false) -> Bool {
        onPaper = paper
        shelf.flush(crash.simClock)
        let any = !shelf.clips().isEmpty || shelf.pending()
        reelAt = any && !Game.reducedMotion() ? game.timers.now + (paper ? ReelWire.PAPER_DELAY : ReelWire.DELAY) : nil
        if any { print("[reel] \(shelf.clips().map { "\($0.label) \($0.value)" }.joined(separator: ", ")); \(shelf.bytes() / 1024) KB") }
        return any
    }
    private func start() {
        if reel.active() { return }
        reelAt = nil
        shelf.finish(crash.simClock)
        if shelf.clips().isEmpty { return }
        crash.store = game.liveVehicles()
        bare()
        hidden = slots.flatMap { s in kit?.children(of: s).filter { ReelWire.MARKS.contains($0.name) } ?? [] }
        for name in ["parcel-board", "parcel-flight", "route-line"] + (0..<16).map({ "squawk-note-\($0)" })
            + (0..<5).map({ "squawk-ring-\($0)" }) + (0..<16).map({ "paparazzi-flash-\($0)" }) {
            hidden += kit?.all(name) ?? []
        }
        reel.start()
    }
    /// One step of wall time. True while the reel holds the frame: nothing in the world steps.
    func frame(_ wallDt: Double) -> Bool {
        if let at = reelAt, game.timers.now >= at { start() }
        guard reel.active() else { return false }
        if filming { return true }
        reel.update(wallDt)
        crash.drawGuestWrecks()
        return true
    }
    var active: Bool { reel.active() }
    /// A cut is on, rather than the closing still.
    var showing: Bool { reel.showing() }

    /// The little frame was tapped: from the top, over the whole screen. False if there is nothing to show.
    func open() -> Bool {
        if full { return false }
        start()
        if !reel.active() { return false }
        full = true
        reel.rewind()
        crash.drawGuestWrecks()
        return true
    }
    func close() {
        if !full { return }
        full = false
        reel.redraw()
        crash.drawGuestWrecks()
    }
    // MARK: - The video (main.js `reelShare`)

    /// A lap from the top, at the video's shape. Its length in seconds, or nil with nothing to film.
    func filmBegin() -> Double? {
        if filming { return nil }
        start()
        guard reel.active() else { return nil }
        filming = true
        reel.rewind()
        crash.drawGuestWrecks()
        return reel.seconds()
    }
    /// The frame standing has been drawn: on by one of the video's. False once the lap is over.
    func filmStep() -> Bool {
        guard filming, reel.showing() else { return false }
        reel.update(1 / ReelWire.SHARE_FPS)
        crash.drawGuestWrecks()
        return reel.showing()
    }
    /// The frame goes back to whoever had it.
    func filmEnd() {
        guard filming else { return }
        filming = false
        if reel.active() { reel.rewind(); crash.drawGuestWrecks() }
    }

    /// Give the world back: something else wants it, or the run is being put away.
    func stop() {
        reelAt = nil
        full = false
        filming = false
        guard reel.active() else { return }
        reel.stop()
        crash.drawGuestWrecks()
        onCut?(nil)
    }
    func reset() {
        stop()
        shelf.reset()
        spotter.reset()
    }

    // MARK: - The kit on the tape

    private func wrap(_ n: KitNode, root: Bool) -> KitTapeNode {
        if let w = wrappers[n.index] { return w }
        let w = KitTapeNode(n, root: root)
        wrappers[n.index] = w
        return w
    }
    /// The kit's nodes the tape samples, each root first. What is under a hidden node is left out: a
    /// clip that hides it has no use for them. Asked every sample, since boats come and go.
    func tapeRoots() -> [TapeNode] {
        guard let kit else { return [] }
        var out: [TapeNode] = []
        func walk(_ n: KitNode, root: Bool, skip: (KitNode) -> Bool) {
            out.append(wrap(n, root: root))
            if !n.visible { return }
            // A boat launched since a clip was taken is not in it.
            for c in kit.children(of: n) where !skip(c) { walk(c, root: n.index == boats, skip: skip) }
        }
        for n in standing { walk(n, root: true) { $0.parent == n.index && ReelWire.MARKS.contains($0.name) } }
        // The taxi's group and its damage rig are the wreckage's stand-ins, on the tape already.
        func under(_ n: KitNode) {
            for c in kit.children(of: n) where !c.name.hasPrefix("ghost") {
                let rigged = crash.riggedNodes.contains(c.index)
                if !rigged { out.append(wrap(c, root: false)) }
                if c.visible { under(c) }
            }
        }
        if let taxi { under(taxi) }
        return out
    }
    /// A replay is about to start: nothing worn from the last one.
    func bare() { for w in wrappers.values { w.worn = nil } }
    /// `Game.pose`, just before the kit resolves its matrices: what the tape is showing, over what the
    /// game posed.
    func wear() {
        guard reel.active() || crash.replaying else {
            if dressed { dressed = false; game.taxiMesh?.parts.stockWheels() }
            return
        }
        for w in wrappers.values {
            guard let p = w.worn else { continue }
            takenOff.append((w, w.pose))
            w.pose = p
        }
        dressed = true
        game.taxiMesh?.parts.stockWheels()
        if !reel.active() { return }
        for n in hidden { unhidden.append((n, n.visible)); n.visible = false }
    }
    /// ...and just after.
    func takeOff() {
        for (n, was) in unhidden.reversed() { n.visible = was }
        for (w, p) in takenOff { w.pose = p }
        unhidden.removeAll(keepingCapacity: true)
        takenOff.removeAll(keepingCapacity: true)
    }
}
