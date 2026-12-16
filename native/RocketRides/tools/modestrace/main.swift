import Foundation

// The native half of the modes parity check: the same scripted sequences as tools/modestrace.mjs,
// printing the same lines. See that file for the format and how to diff.

var traceLines: [String] = []
func n(_ x: Double) -> String { JS.numberString(x) }
func n(_ x: Int) -> String { String(x) }
func b(_ x: Bool) -> String { x ? "true" : "false" }
func o(_ x: String?) -> String { x ?? "null" }
func out(_ tag: String, _ fields: [(String, String)] = []) {
    traceLines.append(([tag] + fields.map { "\($0.0)=\($0.1)" }).joined(separator: "\t"))
}

/// The scripted bubble: the same one tools/modestrace.mjs swaps in for game/speech.js.
final class StubBubble: SpeechBubble {
    var log: [String] = []
    let typing: Bool
    var onDismiss: () -> Void = {}
    private var open = false
    private var left = 0.0
    init(typing: Bool) { self.typing = typing }
    func isOpen() -> Bool { open }
    func isTyping() -> Bool { open && left > 0 }
    func show(_ title: String, _ line: String, tag: Bool) {
        log.append("show|\(title)|\(line)|\(tag)")
        open = true
        left = typing ? Double(line.utf16.count) * 0.026 : 0
    }
    func hide() { if open { log.append("hide") }; open = false }
    @discardableResult func tap() -> Bool {
        if !typing || !open { return false }
        if left > 0 { left = 0; return true }
        onDismiss()
        return true
    }
    func pace(_ seconds: Double) { log.append("pace|\(n(seconds))"); left = max(left, seconds) }
    func update(_ dt: Double) { if open { left = max(0, left - dt) } }
    func drain() -> [String] { defer { log = [] }; return log }
}

// =============================================================================================
// A. The pure modules
// =============================================================================================
do { // days
    let store = MemoryStore()
    func week(_ tag: String) {
        let w = Days.loadWeek(store)
        out(tag, [("day", n(w.day)), ("bank", n(w.bank)), ("weeks", n(w.weeks)), ("raw", o(store.getItem("simtaxi.days"))), ("snow", b(Days.snowDayAtBoot(store)))])
    }
    week("days.fresh")
    for (index, earned) in [(0, 180.0), (1, 260), (2, -40), (3, 455.5), (3, 400), (1, 300)] {
        let s = Days.clearDay(store, index, earned)
        out("days.clear", [("index", n(index)), ("earned", n(earned)), ("day", n(s.day)), ("bank", n(s.bank)), ("weeks", n(s.weeks))])
        week("days.week")
    }
    for raw in ["{\"day\":7,\"bank\":-5,\"weeks\":\"x\"}", "not json", "{\"day\":1.5,\"bank\":\"9\"}", "{\"day\":2}", "[1,2]", "null", "{\"day\":-3,\"bank\":12.25,\"weeks\":4}", ""] {
        store.setItem("simtaxi.days", raw)
        week("days.corrupt")
    }
    store.setItem("simtaxi.days", "{\"day\":2,\"bank\":0,\"weeks\":0}")
    store.setItem("simtaxi.mode", "arcade")
    week("days.arcade")
    store.setItem("simtaxi.mode", "story")
    week("days.story")
    Days.resetWeek(store)
    week("days.reset")
    out("days.none", [("day", n(Days.loadWeek(nil).day)), ("cleared", n(Days.clearDay(nil, 0, 50).day)), ("snow", b(Days.snowDayAtBoot(nil)))])
    out("days.target", [("a", b(Days.madeTarget(150, 150))), ("b", b(Days.madeTarget(149, 150))), ("c", b(Days.madeTarget(0, nil)))])
    out("days.keys", [("fri", n(Days.dayByKey("fri"))), ("mon", n(Days.dayByKey("mon"))), ("none", n(Days.dayByKey("tue"))), ("nul", n(Days.dayByKey(nil)))])
    for d in Days.DAYS {
        out("days.day", [("key", d.key), ("name", d.name), ("seconds", n(d.seconds)), ("target", n(d.target)), ("floor", n(d.floor)),
                         ("bank", d.bank), ("race", b(d.race)), ("robo", b(d.robo))] + (d.snow ? [("snow", "true")] : []))
    }
}

do { // progress
    let storage = MemoryStore()
    let sess = MemoryStore()
    let flag = SeenFlag(storage: .given(storage), key: "k.seen")
    out("seen", [("get", b(flag.get()))])
    flag.set()
    out("seen", [("get", b(flag.get())), ("raw", o(storage.getItem("k.seen"))), ("again", b(SeenFlag(storage: .given(storage), key: "k.seen").get()))])
    let demo = Demo(storage: .given(storage), session: .given(sess))
    var heard: [String] = []
    let off = demo.onChange { heard.append(b($0)) }
    out("demo", [("on", b(demo.on())), ("forced", b(demo.forced())), ("revealed", b(demo.revealed()))])
    demo.set(true)
    out("demo", [("on", b(demo.on())), ("raw", o(storage.getItem("simTaxi.demo"))), ("revealed", b(demo.revealed())), ("heard", heard.joined(separator: ","))])
    let shy = SeenFlag(storage: .given(storage), key: "k.shy", demo: demo)
    shy.set()
    out("seen.demo", [("get", b(shy.get())), ("raw", o(storage.getItem("k.shy")))])
    let earned = UnlockFlag(storage: .given(storage), key: "k.earn", demo: demo)
    out("unlock.demo", [("get", b(earned.get()))])
    earned.set()
    out("unlock.demo", [("get", b(earned.get())), ("raw", o(storage.getItem("k.earn")))])
    demo.set(false)
    off()
    demo.set(false)
    out("demo", [("on", b(demo.on())), ("raw", o(storage.getItem("simTaxi.demo"))), ("heard", heard.joined(separator: ",")), ("shy", b(shy.get())), ("earned", b(earned.get()))])
    earned.set()
    out("unlock", [("get", b(earned.get())), ("raw", o(storage.getItem("k.earn")))])
    demo.reveal()
    out("demo.row", [("revealed", b(demo.revealed())), ("raw", o(storage.getItem("simTaxi.demo.row")))])
    demo.conceal()
    out("demo.row", [("revealed", b(demo.revealed())), ("raw", o(storage.getItem("simTaxi.demo.row")))])
    for _ in 0..<5 { out("demo.rotate", [("item", o(demo.rotate(["a", "b", "c"]))), ("raw", o(sess.getItem("simTaxi.demo.turn.card")))]) }
    out("demo.rotate", [("item", o(demo.rotate(["a", "b"], "move"))), ("empty", o(demo.rotate([String](), "move"))), ("raw", o(sess.getItem("simTaxi.demo.turn.move")))])
    sess.setItem("simTaxi.demo.turn.card", "junk")
    out("demo.rotate", [("item", o(demo.rotate(["a", "b", "c"])))])
    for (search, param) in [("?demo", ""), ("?demo=off", "off"), ("?demo=1", "1")] {
        let d = Demo(storage: .given(storage), session: .given(sess), param: param, hasParam: true)
        out("demo.url", [("search", search), ("on", b(d.on())), ("forced", b(d.forced())), ("revealed", b(d.revealed()))])
    }
    storage.setItem("simTaxi.demo", "1")
    let again = Demo(storage: .given(storage), session: .given(sess))
    out("demo.saved", [("on", b(again.on())), ("revealed", b(again.revealed()))])
    storage.removeItem("simTaxi.demo.row")
    out("demo.saved", [("revealed", b(Demo(storage: .given(storage), session: .given(sess)).revealed()))])
    let none = SeenFlag(storage: .given(nil), key: "x")
    none.set()
    out("seen.nostore", [("get", b(none.get()))])
}

do { // highscores
    var clock = 1765700000000.0
    HighScores.now = { clock += 1000; return clock }
    let store = MemoryStore()
    func rows(_ list: [ScoreEntry]) -> String {
        list.map { "\($0.id)/\($0.name)/\(n($0.cash))/\(n($0.fares))/\(n($0.seconds))/\($0.shift)/\(n($0.at))" }.joined(separator: " ")
    }
    @discardableResult
    func record(_ cash: Double, _ fares: Double, _ seconds: Double, _ shift: String = "", _ table: String = HighScores.KEY) -> RecordResult {
        let r = HighScores.recordRun(cash: cash, fares: fares, seconds: seconds, shift: shift, store, table)
        out("scores.record", [("cash", n(cash)), ("rank", r.rank.map(n) ?? "null"), ("id", o(r.id)), ("entries", rows(r.entries))])
        return r
    }
    out("scores.empty", [("n", n(HighScores.loadScores(store).count)), ("last", HighScores.lastName(store))])
    let first = record(100, 4, 91.4, "Busy")
    out("scores.name", [("entries", rows(first.setName("tw"))), ("last", HighScores.lastName(store))])
    let tie = record(100, 5, 80)
    record(250, 9, 200.5, "Rush Hour")
    record(50, 1, 30)
    record(60.6, 2, 40)
    record(70, 2, 44)
    let missed = record(10, 1, 9)
    out("scores.missed", [("entries", rows(missed.setName("zzz"))), ("last", HighScores.lastName(store))])
    out("scores.name", [("entries", rows(tie.setName(""))), ("last", HighScores.lastName(store))])
    out("scores.name", [("entries", rows(tie.setName("zz!9x"))), ("last", HighScores.lastName(store))])
    out("scores.name", [("entries", rows(tie.setName("  "))), ("last", HighScores.lastName(store))])
    out("scores.raw", [("raw", o(store.getItem("simtaxi.scores.v1")))])
    record(100, 1, 1)
    record(.nan, 1, 1)
    record(-5, 1.5, 2.5, "", HighScores.SHIFT_TABLE)
    record(0, 0, 0, "", HighScores.SHIFT_TABLE)
    out("scores.raw", [("raw", o(store.getItem(HighScores.SHIFT_TABLE)))])
    for raw in ["{bad", "{\"v\":1}", "{\"v\":1,\"entries\":\"x\"}", "[]",
                "{\"v\":1,\"entries\":[{\"cash\":5,\"fares\":1,\"seconds\":2},{\"cash\":\"5\",\"fares\":1,\"seconds\":2},null,7,{\"id\":\"abc\",\"name\":\"q-r\",\"cash\":9.5,\"fares\":2,\"seconds\":3,\"shift\":7,\"at\":\"x\"},{\"id\":\"t1\",\"name\":\"\",\"cash\":9.5,\"fares\":2.5,\"seconds\":-3,\"at\":12},{\"id\":\"t2\",\"name\":\"lowercase\",\"cash\":10,\"fares\":0,\"seconds\":0,\"shift\":\"A very long shift name indeed, too long\"}]}"] {
        store.setItem("simtaxi.scores.v1", raw)
        out("scores.load", [("entries", rows(HighScores.loadScores(store)))])
    }
    HighScores.clearScores(store)
    out("scores.cleared", [("n", n(HighScores.loadScores(store).count)), ("raw", o(store.getItem("simtaxi.scores.v1")))])
    let none = HighScores.recordRun(cash: 5, fares: 1, seconds: 1, nil)
    out("scores.nostore", [("rank", none.rank.map(n) ?? "null"), ("n", n(none.entries.count)), ("named", rows(none.setName("abc")))])
    for raw: String? in ["abc", "a b", "ab1cd", "", "!!", "é9z", nil] { out("scores.norm", [("name", HighScores.normaliseName(raw))]) }
}

do { // settings
    let storage = MemoryStore()
    let s = GameSettings(storage: .given(storage))
    var heard = 0
    let off = s.onChange { _ in heard += 1 }
    func json(_ v: SettingsValues) -> String { JS.stringify(GameSettings.toJSON(v)) }
    out("settings", [("get", json(s.get())), ("raw", o(storage.getItem("simTaxi.settings")))])
    let partials: [(inout SettingsValues) -> Void] = [
        { $0.music = 0.5 }, { $0.joystick = false }, { $0.joystick = false; $0.joystickPicked = true }, { $0.quality = "ultra" },
        { $0.quality = "bogus" }, { $0.music = 7; $0.effects = -1 }, { $0.difficulty = "hard"; $0.tips = false }, { $0.difficulty = "nope" }, { $0.music = .nan },
    ]
    for partial in partials {
        let got = s.set(partial)
        let q = GameSettings.qualityOf(got)
        out("settings.set", [("got", json(got)), ("raw", o(storage.getItem("simTaxi.settings"))), ("q", "\(q.label)/\(n(q.resolution))/\(n(q.frameRate))"), ("heard", n(heard))])
    }
    off()
    s.set { $0.haptics = false }
    out("settings.launch", [("launch", json(s.atLaunch())), ("heard", n(heard))])
    for raw in ["{\"music\":\"loud\",\"effects\":0.25,\"tips\":\"yes\",\"quality\":\"ultra\",\"difficulty\":\"hard\",\"joystick\":false,\"comboHaptics\":false}",
                "{bad json", "[]", "{\"joystick\":false,\"joystickPicked\":true,\"bigCity\":true,\"music\":0,\"effects\":1e-7}", "null", "7", ""] {
        storage.setItem("simTaxi.settings", raw)
        out("settings.load", [("get", json(GameSettings(storage: .given(storage)).get()))])
    }
    out("settings.nostore", [("get", json(GameSettings(storage: .given(nil)).set { $0.music = 0.25 }))])
}

do { // locostash
    let store = MemoryStore()
    func loaded(_ s: Store?) -> String { LocoStash.loadLocoTuning(s).map { JS.stringify(LocoStash.toJSON($0)) } ?? "null" }
    func save(_ json: String) {
        let ok = LocoStash.saveLocoTuning(JS.parse(json)!, store)
        out("loco.save", [("ok", b(ok)), ("raw", o(store.getItem("simtaxi.loco.v1"))), ("load", loaded(store))])
    }
    save("{\"kick\":1.2,\"sway\":0,\"chop\":-1,\"speed\":\"2\",\"junk\":5,\"brake\":0,\"fade\":0.35}")
    save("{}")
    save("{\"sway\":0}")
    save("{\"overdriveSpeed\":true,\"accel\":null,\"chopWave\":\" 4.5 \",\"swayWave\":\"x\"}")
    save("7")
    for raw in ["garbage", "{\"kick\":null,\"sway\":\"0\",\"fade\":true}", "[]", ""] {
        store.setItem("simtaxi.loco.v1", raw)
        out("loco.load", [("load", loaded(store))])
    }
    out("loco.clear", [("ok", b(LocoStash.clearLocoTuning(store))), ("raw", o(store.getItem("simtaxi.loco.v1"))), ("none", loaded(nil))])
}

do { // rideshare
    let share = RideShare()
    func say(_ what: String) {
        out("share", [("what", what), ("share", n(share.state.share)), ("pulls", n(share.state.pulls)), ("fleet", n(share.fleet())), ("gap", n(share.spawnGap()))])
    }
    say("start")
    let steps: [Double?] = [1, 1, 2.5, nil, nil, nil, nil, nil, nil, 0.5, 4, 4, 4, 4, nil]
    for step in steps {
        if let step { share.youDelivered(step); say(n(step)) } else { share.roboDelivered(); say("r") }
    }
    share.reset()
    say("reset")
    for v in [-1, 0, 0.39, 0.4, 0.7, 1, 2] { out("share.fn", [("v", n(v)), ("fleet", n(fleetFor(v))), ("gap", n(spawnGapFor(v)))]) }
}

final class TraceShell: GameCenterShell {
    var posted: [String] = []
    func hello() -> Bool { posted.append("{\"type\":\"hello\"}"); return true }
    func submit(score: Int) -> Bool { posted.append("{\"type\":\"submit\",\"score\":\(score)}"); return true }
    func show() -> Bool { posted.append("{\"type\":\"show\"}"); return true }
}
do { // gamecenter
    let shell = TraceShell()
    let gc = GameCenterLink(shell: shell)
    out("gc", [("early", b(gc.submitArcadeScore(50))), ("ready", b(gc.gameCenterReady()))])
    var heard: [String] = []
    gc.onGameCenterChange { heard.append(b($0)) }
    gc.initGameCenter()
    out("gc", [("posted", shell.posted.joined(separator: " ")), ("ready", b(gc.gameCenterReady())), ("show", b(gc.showGameCenterBoard()))])
    gc.setState(true)
    gc.setState(true)
    for cash in [123.9, 0, -5, 0.99, .nan, 4000] { out("gc.submit", [("cash", n(cash)), ("sent", b(gc.submitArcadeScore(cash)))]) }
    out("gc", [("show", b(gc.showGameCenterBoard())), ("posted", shell.posted.joined(separator: " ")), ("heard", heard.joined(separator: ","))])
    gc.setState(false)
    out("gc", [("ready", b(gc.gameCenterReady())), ("sent", b(gc.submitArcadeScore(10))), ("show", b(gc.showGameCenterBoard())), ("heard", heard.joined(separator: ","))])
}

do { // recovery
    for start in [RenderBudget(pixelRatioCap: 2, shadowMapSize: 2048, safe: false), RenderBudget(pixelRatioCap: 1, shadowMapSize: 4096, safe: true), RenderBudget(pixelRatioCap: 1, shadowMapSize: 512, safe: true)] {
        var budget = start
        var losses = 0
        for _ in 0..<3 {
            let action = Recovery.contextLost(budget: &budget, losses: &losses)
            var notice = "", reload = false
            switch action {
            case .degraded(let t): notice = t
            case .alreadySafe(let t): notice = t
            case .reloadSafe(let t): notice = t; reload = true
            }
            out("recovery", [("notice", notice), ("dpr", n(budget.pixelRatioCap)), ("shadows", n(budget.shadowMapSize)), ("reload", b(reload))])
        }
    }
}

// =============================================================================================
// B. The screens
// =============================================================================================
do { // shiftbar
    let bar = ShiftBar()
    func say() {
        out("shiftbar", [("label", bar.label), ("brk", b(bar.isBreak)), ("aria", bar.accessibilityLabel),
                         ("notches", bar.notchPcts.map { "\(n($0))%" }.joined(separator: ",")),
                         ("pct", "\(n(bar.pct))%"), ("hops", n(bar.hops)), ("snaps", n(bar.snaps))])
    }
    for (shift, done, quota, brk) in [(1, 0, 3, 0), (1, 1, 3, 0), (1, 1, 3, 0), (1, 2, 3, 0), (2, 3, 3, 20), (2, 3, 3, 19), (2, 0, 4, 0),
                                      (2, 1, 4, 0), (2, 9, 4, 0), (7, 3, 8, 0), (1, 0, 0, 0), (1, 0, 1, 0)] {
        bar.set(shift: shift, done: done, quota: quota, breakSecs: brk)
        say()
    }
    bar.reset()
    bar.set(shift: 1, done: 0, quota: 3)
    say()
}

do { // daycard
    let timers = Timers()
    var done = 0
    func say(_ card: DayCard) {
        out("daycard", [("t", n(timers.now)), ("up", b(card.phase != .removed)), ("out", b(card.phase != .up)), ("compact", b(card.compact)),
                        ("word", card.name), ("sub", o(card.sub)), ("done", n(done))])
    }
    let a = DayCard(timers: timers, name: "Friday", done: { done += 1 })
    for t in [0.0, 1000, 1879, 1880, 2299, 2300, 5000] { timers.advance(to: t); say(a) }
    let c2 = DayCard(timers: timers, name: "Shift 2", done: { done += 1 }, sub: "4 riders", compact: true)
    timers.advance(to: 5500)
    c2.close()
    c2.close()
    for t in [5500.0, 5919, 5920, 8000] { timers.advance(to: t); say(c2) }
    let c3 = DayCard(timers: timers, name: "Sunday", sub: "Snow Day")
    say(c3)
    c3.close()
    say(c3)
}

do { // backstory
    Progress.pageStore = MemoryStore()
    Progress.forgetShared()
    Backstory.forgetSeen()
    let page = Progress.pageStore!
    out("backstory.wants", [("once", b(Backstory.wantsBackstory())), ("always", b(Backstory.wantsBackstory("always"))), ("classic", b(Backstory.wantsBackstory("classic"))),
                            ("mode", Backstory.backstoryMode()), ("modeAlways", Backstory.backstoryMode(always: true)), ("floor", n(Backstory.storyDockFloor(393)))])
    var now = 0.0
    let seconds: [Double?] = [2.0, 4.5, nil, 5.0]
    let speak: (Int) -> BackstoryVoice? = { i in
        guard let secs = seconds[i], !(i == 0 && now < 300) else { return nil }
        let until = now + secs * 1000
        out("backstory.voice", [("t", n(now)), ("line", n(i))])
        return BackstoryVoice(seconds: secs, stop: { out("backstory.hush", [("t", n(now)), ("line", n(i))]) }, ended: { now >= until })
    }
    let bubble = StubBubble(typing: true)
    var finished = false
    let story = Backstory(bubble: bubble, done: { finished = true; out("backstory.done", [("t", n(now))]) }, speak: speak, now: now)
    bubble.onDismiss = { story.next() }
    func flush() { for s in bubble.drain() { out("backstory.bubble", [("t", n(now)), ("what", s)]) } }
    flush()
    let taps: Set<Double> = [1000, 1500, 12000, 19000, 19050, 26000, 26100, 26200]
    var t = 50.0
    while t <= 27000 && !finished {
        now = t
        if taps.contains(t) { bubble.tap(); out("backstory.tap", [("t", n(t))]) }
        let events = story.tick(now: now)
        flush()
        for e in events {
            if case .punch = e { out("backstory.punch", [("t", n(t))]) }
            if case .nudge = e { out("backstory.nudge", [("t", n(t))]) }
        }
        t += 50
    }
    out("backstory.wants", [("once", b(Backstory.wantsBackstory())), ("always", b(Backstory.wantsBackstory("always"))), ("seen", o(page.getItem("simTaxi.backstorySeen")))])
    now = 0
    let bubble2 = StubBubble(typing: true)
    let again = Backstory(bubble: bubble2, done: { out("backstory.done", [("t", n(now))]) }, lines: ["One.", "Two."], now: now)
    for s in bubble2.drain() { out("backstory.bubble", [("t", n(now)), ("what", s)]) }
    now = 100
    again.tick(now: now)
    again.finish()
    again.finish()
    for s in bubble2.drain() { out("backstory.bubble", [("t", n(now)), ("what", s)]) }
}

final class TraceCamera: TutorialCamera {
    var log: [String] = []
    var glide = 0.0
    var targetXZ: (x: Double, z: Double) { (1, 2) }
    func glideTo(_ x: Double, _ z: Double) { log.append("glideTo|\(n(x))|\(n(z))"); glide = 0.6 }
    func isGliding() -> Bool { glide > 0 }
    func followXZ(_ x: Double, _ z: Double, _ dt: Double, _ rate: Double, _ aspect: Double) { log.append("follow|\(n(x))|\(n(z))|\(n(rate))|\(n(aspect))") }
    func updateGlide(_ dt: Double, _ aspect: Double) -> Bool { glide = max(0, glide - dt); return glide > 0 }
}
struct TutorialScript {
    var frames: Int
    var taps: [Int] = []
    var narrow = false
    var fareAt = 0.5
    var dispatchAt = Double.infinity, deliverAt = Double.infinity, boostAt = Double.infinity, overAt = Double.infinity
    var blockFrom = Double.infinity, blockTo = Double.infinity, quietFrom = Double.infinity, quietTo = Double.infinity
    var releaseAt = -1, stopAt = -1
}
do { // tutorial
    func run(_ name: String, _ script: TutorialScript) {
        var time = 0.0
        var taxi = (x: 3.0, z: -4.0)
        let controller = TraceCamera()
        var running: [Bool] = []
        let bubble = StubBubble(typing: true)
        var hooks = Tutorial.Hooks(
            aspect: { 2.17 }, isNarrow: { script.narrow }, taxi: { taxi },
            project: { x, y, z in (400 + x * 7.7 - z * 3.1, 200 - y * 5 + z * 2.2) }, pixelsPerUnit: { 7.7 },
            waitingFareLocation: { time >= script.fareAt ? (20, -10) : nil },
            isDispatched: { time >= script.dispatchAt })
        hooks.hasDelivered = { time >= script.deliverAt }
        hooks.boostHeld = { time >= script.boostAt }
        hooks.isOver = { time >= script.overAt }
        hooks.isBlocked = { time >= script.blockFrom && time < script.blockTo }
        hooks.isQuiet = { time >= script.quietFrom && time < script.quietTo }
        hooks.onRunning = { running.append($0) }
        let tut = Tutorial(controller: controller, bubble: bubble, hooks: hooks)
        bubble.onDismiss = { tut.dismiss() }
        var last = ""
        func say(_ frame: Int) {
            let now = "\(tut.state.step)|\(tut.coachOpen)|\(tut.spotlightOn)|\(tut.coachBoost)|\(tut.holdsCamera())"
            for s in bubble.drain() { out("tutorial.\(name).bubble", [("frame", n(frame)), ("what", s)]) }
            for s in controller.log { if !s.hasPrefix("follow") || frame % 4 == 0 { out("tutorial.\(name).cam", [("frame", n(frame)), ("what", s)]) } }
            controller.log = []
            for s in running { out("tutorial.\(name).running", [("frame", n(frame)), ("on", b(s))]) }
            running = []
            if now != last || frame % 40 == 0 {
                last = now
                out("tutorial.\(name)", [("frame", n(frame)), ("state", now), ("sx", tut.spotlight.sx), ("sy", tut.spotlight.sy), ("r0", tut.spotlight.r0), ("r1", tut.spotlight.r1)])
            }
        }
        say(0)
        let dt = 0.05
        for frame in 1...script.frames {
            time = Double(frame) * dt
            taxi = (3 + time * 1.37, -4 + time * 0.61)
            if script.taps.contains(frame) { tut.tap() }
            if script.releaseAt == frame { tut.releaseCamera() }
            if script.stopAt == frame { tut.stop() }
            tut.update(dt)
            if tut.holdsCamera() { _ = tut.frameCamera(dt) }
            say(frame)
        }
    }
    run("full", TutorialScript(frames: 1500, taps: [10, 40, 41, 200, 520], deliverAt: 6, quietFrom: 30, quietTo: 33))
    run("dispatched", TutorialScript(frames: 120, narrow: true, dispatchAt: 1.0, deliverAt: 1.5, boostAt: 5))
    run("over", TutorialScript(frames: 30, overAt: 0.5))
    run("stopped", TutorialScript(frames: 60, releaseAt: 12, stopAt: 25))
    run("blocked", TutorialScript(frames: 200, taps: [20, 150], fareAt: 4, deliverAt: 0, boostAt: 9.5, blockFrom: 0.1, blockTo: 2))
}

final class TraceClip: MoveClip {
    var time = 0.0
    let loop: Double
    let now: () -> Double
    init(loop: Double, now: @escaping () -> Double) { self.loop = loop; self.now = now }
    func update(_ dt: Double) { time = fmod(time + dt, loop) }
    func restart() { time = 0 }
    func dispose() { out("newmove.dispose", [("t", n(now()))]) }
    func taxiAt() -> (x: Double, y: Double)? { (0.4, 0.6) }
    var held: Bool { false }
}
do { // newmove
    for (key, m) in NewMove.MOVES {
        out("newmove.move", [("key", key), ("seenKey", m.seenKey), ("after", n(m.after)), ("line", m.line),
                             ("keys", m.keys.map { "\($0.name):\($0.id)" }.joined(separator: ",")), ("holds", b(m.holds))])
    }
    out("newmove.repair", [("seenKey", NewMove.REPAIR.seenKey), ("title", o(NewMove.REPAIR.title)), ("line", NewMove.REPAIR.line),
                           ("delay", n(NewMove.SHOW_DELAY)), ("after", n(NewMove.AFTER_DELIVERED))])
    let timers = Timers()
    var closes = 0
    let bubble = StubBubble(typing: false)
    let card = NewMove(timers: timers, bubble: bubble, onClose: { closes += 1 }, format: formatMult,
                       tier: { max(0, min(4, Int($0.rounded(.down)) - 1)) })
    func clipKeys(_ times: [(String, Double)]) -> (Double) -> [String: MoveKeyState] {
        { t in Dictionary(uniqueKeysWithValues: times.map { ($0.0, MoveKeyState(lit: t >= $0.1, down: t >= $0.1 && t < $0.1 + 0.4, hold: min(1, max(0, (t - $0.1) / 0.8)))) }) }
    }
    let store = MemoryStore()
    func seen(_ k: String) -> SeenFlag { SeenFlag(storage: .given(store), key: k) }
    let defs = Dictionary(uniqueKeysWithValues: NewMove.MOVES.map { ($0.key, $0.def) })
    let drift = MoveCard(key: "drift", def: defs["drift"]!, seen: seen("d"), clipKeys: clipKeys([("boost", 0.3), ("brake", 0.9), ("kick", 1.1)]),
                         combo: ("Drift", 0.5, 1.2), makeClip: { TraceClip(loop: 3, now: { timers.now }) })
    let overtake = MoveCard(key: "overtake", def: defs["overtake"]!, seen: seen("o"), clipKeys: clipKeys([("boost", 0.2), ("blip", 1.5)]),
                            combo: ("Overtake", 1.25, 2.0), makeClip: { nil })
    let repair = MoveCard(key: "repair", def: NewMove.REPAIR, seen: seen("r"), clipKeys: { _ in [:] }, makeClip: { TraceClip(loop: 4, now: { timers.now }) })
    func say(_ tag: String) {
        let keys = card.keys.map { "\($0.isLit ? 1 : 0)\($0.isPressed ? 1 : 0)\($0.isNext ? 1 : 0)\($0.isDown ? 1 : 0)/\($0.presses)" }
        out(tag, [("t", n(timers.now)), ("open", b(card.isOpen())), ("move", o(card.move()?.def.line)), ("keys", keys.joined(separator: " ")), ("clip", b(card.showsClip)),
                  ("meter", b(card.combo.on)), ("num", card.combo.on ? card.combo.text : "null"), ("flame", card.combo.on ? n(card.combo.flameSize) : "null"),
                  ("flares", n(card.combo.rolls)), ("word", o(card.combo.word)), ("closes", n(closes))])
    }
    func play(_ name: String, _ move: MoveCard, _ frames: Int, _ taps: [Int]) {
        out("newmove.open", [("name", name), ("ok", b(card.open(move))), ("again", b(card.open(move)))])
        for s in bubble.drain() { out("newmove.bubble", [("t", n(timers.now)), ("what", s)]) }
        say("newmove.\(name)")
        for frame in 1...frames {
            timers.advance(by: 100)
            if taps.contains(frame) { card.tap() }
            out("newmove.update", [("drew", b(card.update(0.1)))])
            say("newmove.\(name)")
        }
        for s in bubble.drain() { out("newmove.bubble", [("t", n(timers.now)), ("what", s)]) }
    }
    timers.advance(to: 1000)
    play("drift", drift, 45, [2, 40])
    play("overtake", overtake, 30, [1, 30])
    play("repair", repair, 6, [5])
    out("newmove.closed", [("drew", b(card.update(0.1))), ("open", b(card.isOpen())), ("closes", n(closes))])
}

do { // runend
    func entries(_ count: Int) -> [ScoreEntry] {
        (0..<count).map { ScoreEntry(id: "e\($0)", name: "AAA", cash: 500 - 100 * Double($0), fares: 3, seconds: 60, shift: "", at: 0) }
    }
    let stats = [
        RunEndStat(label: "Cash", value: 345, format: { "$\(n($0))" }),
        RunEndStat(label: "Max combo", value: 25, format: { formatMult(max(1, $0 / 10)) }, reveal: .type),
        RunEndStat(label: "Rides", value: 12, format: { n($0) }, reveal: .type),
    ]
    struct Script {
        var scores: (entries: [ScoreEntry], rank: Int?, id: String?, name: String)? = nil
        var taps: [Double] = []
        var commitAt: Double? = nil
        var typed = "tw"
        var until: Double
        var finaleHolds: Double? = nil
        var closeAt: Double? = nil
        var sample = false
        var reduced = false
    }
    func run(_ name: String, _ s: Script) {
        let timers = Timers()
        let tag = "runend.\(name)"
        var finaleDone: (() -> Void)? = nil
        let scores = s.scores.map { sc in
            RunEndScores(entries: sc.entries, rank: sc.rank, id: sc.id, name: sc.name, onName: { typed in
                sc.entries.map { e in
                    var e = e
                    if e.id == sc.id { let nn = HighScores.normaliseName(typed); if !nn.isEmpty { e.name = nn } }
                    return e
                }
            })
        }
        let card = RunEnd(timers: timers, title: "Day Cleared!", reason: "$345 against a $250 target. Sunday is next.", stats: stats, scores: scores,
                          onRetry: {}, finale: { done in if s.finaleHolds == nil { return false }; finaleDone = done; return true },
                          retryLabel: "Play Sunday", still: s.reduced)
        out(tag, [("title", card.title), ("reason", card.reason), ("labels", card.stats.map { $0.label }.joined(separator: "|")), ("fit", "true")])
        var seen = 0
        func step() {
            let fresh = card.log[seen...].map { $0.what }.sorted()
            seen = card.log.count
            for what in fresh { out("\(tag).ev", [("t", n(timers.now)), ("what", what)]) }
        }
        step()
        var t = 10.0
        while t <= s.until {
            timers.advance(to: t)
            step()
            if s.taps.contains(t) { out("\(tag).tap", [("t", n(t))]); card.pointerDown(); step() }
            if s.commitAt == t { if card.screen == .entry { card.commitName(s.typed) }; step() }
            if let at = s.finaleHolds, let done = finaleDone, t == at { done(); finaleDone = nil; step() }
            if s.closeAt == t { card.close(); out("\(tag).closed", [("t", n(t)), ("hidden", b(card.closed))]) }
            if s.sample && t >= 400 && t <= 3300 && t.truncatingRemainder(dividingBy: 100) == 0 {
                var fields = [("t", n(t))]
                for i in 0..<3 {
                    let d = card.statDisplay(i, now: t)
                    fields.append(("text\(i)", d.text))
                    fields.append(("shown\(i)", n(d.visible)))
                }
                out("\(tag).stat", fields)
            }
            t += 10
        }
    }
    run("ranked", Script(scores: (entries(4), 2, "e1", "ab"), taps: [3000, 3400, 4000, 9000, 9300], commitAt: 6000, until: 9500, sample: true))
    run("first", Script(scores: (entries(1), 1, "e0", ""), taps: [3600], commitAt: 4000, typed: "", until: 6000))
    run("skips", Script(scores: (entries(5), nil, nil, "zz"), taps: [600, 700, 1100, 1500, 1600, 2500, 2600], until: 3000, finaleHolds: 2000))
    run("unranked", Script(taps: [3400, 3500, 3600], until: 4000))
    run("still", Script(scores: (entries(3), 3, "e2", "q"), taps: [20, 60], commitAt: 40, until: 100, reduced: true))
    run("closed", Script(scores: (entries(2), 1, "e0", ""), taps: [3600, 5000], until: 6000, closeAt: 3700))
}

runFlowTrace()

print(traceLines.joined(separator: "\n"))
