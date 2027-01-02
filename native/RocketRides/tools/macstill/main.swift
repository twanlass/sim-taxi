import Foundation
import Metal
import QuartzCore

// The game drawn as one still on the Mac's own GPU, with no simulator: the renderer, the game and
// the kit as the app builds them (App.swift `GameView.init` and `syncRenderer`), then `-still`.
// The same launch arguments as the app, e.g.
//   build/macstill/still -still /tmp/rain.png -play story -steps 300 -weather rain
// For looking at a change while another session owns the simulator. It is not a parity tool: the
// stills tools (tools/stills.sh, cycle.sh) are, and they run in the simulator.
setvbuf(stdout, nil, _IONBF, 0)
Progress.pageStore = DefaultsStore.shared
let settings = Settings.fromArguments(nativeScale: 3)
guard let device = MTLCreateSystemDefaultDevice() else { print("no Metal device"); exit(1) }
// -splash <t>: the startup screen held at timeline time t (docs/native.md, "The startup screen"),
// drawn by its own renderer at -stillw x -stillh (default 1704 x 786, the web's 852 x 393 at dpr 2).
if let at = UserDefaults.standard.string(forKey: "splash").flatMap(Double.init) {
    let w = settings.stillSize?.0 ?? 1704, h = settings.stillSize?.1 ?? 786
    let data = try SplashData.load(Bundle.main.url(forResource: "splash", withExtension: "json")!)
    let splash = try SplashRenderer(device: device, data: data)
    let player = SplashPlayer(data: data, aspect: Double(w) / Double(h))
    let ambient = try AmbientData(Bundle.main.url(forResource: "ambient", withExtension: "json")!)
    let pools = SplashPools(ambient: ambient)
    splash.attachScene(try SplashSceneFile.load(Bundle.main.url(forResource: "splashscene", withExtension: "json")!), skids: pools.skids, part: player.part)
    player.attach(pools: pools)
    // Before WAIT_START (0, say): the word standing through the load, before the drop has a clock.
    if at >= SPLASH_WAIT_START { player.hold(at: at) }
    print("[splash] held at \(player.clock)")
    splash.writeStill(to: settings.still ?? "splash.png", width: w, height: h, player.drawState())
    exit(0)
}
let renderer = try Renderer(device: device, settings: settings)
// -station <dir>: the station's frozen frame alone, its own camera and movers, as tools/stills.sh
// draws it in the simulator (no game, so nothing poses over it): the parity stills on the Mac's GPU,
// for when another session owns the simulator.
if settings.station != nil {
    // -livepen <points high>: the frame drawn as the live app draws it at that many points high
    // (the rim line's pen held in points, Renderer.WEB_PHONE_RATIO), instead of the web's texels.
    let lp = UserDefaults.standard.double(forKey: "livepen")
    if lp > 0 { renderer.pointsHigh = Float(lp) }
    renderer.writeStill(to: settings.still ?? "still.png")
    exit(0)
}
// The city's seed unless `-run` says otherwise: a still has to come out the same twice.
let game = try Game(kit: renderer.kit, runSeed: UserDefaults.standard.object(forKey: "run") == nil ? Game.citySeed : RunSeed.pick(city: Game.citySeed).seed)
// The graveyard's baked meshes bound before the steps, so a smash in them is written (App.swift binds on its first frame).
_ = game.positionPatches(bake: { renderer.bakedPositions($0) })
game.fastWeatherSetting = { GameSettings.shared.get().fastWeather }
game.traffic.warmup(UserDefaults.standard.double(forKey: "warmup"))
// -drive "dx,dy", as App.swift reads it: a thumb on the stick with the gas down, for those steps.
if let d = UserDefaults.standard.string(forKey: "drive")?.split(separator: ",").compactMap({ Double($0) }), d.count == 2 {
    game.stick = StickVector(dx: d[0], dy: d[1], len: (d[0] * d[0] + d[1] * d[1]).squareRoot())
    game.setPedal("gas")
}
func numbersOf(_ key: String) -> [Double] {
    UserDefaults.standard.string(forKey: key)?.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) } ?? []
}
// -viaframe 1: the steps go through `frame` (the run flow, the crash replay, the slow motion), as
// the app's own -steps do, rather than straight to `tick`.
func feed() {
    renderer.instances = game.vehicles()
    renderer.geometries = game.geometries()
    renderer.pointLights = game.pointLights()
    renderer.shared = game.shaderState()
    if let door = game.doorPatch() { renderer.patchPositions("garage-door", door.positions, version: door.version) }
    for m in game.positionPatches(bake: { renderer.bakedPositions($0) }) { renderer.patchPositions(m.name, m.now, version: m.version) }
    // What the garage's parts bend and repaint: the mirror ball's tiles, the coils, the ears.
    for p in game.taxiPatches(bake: { renderer.bakedMesh($0) }) {
        if let positions = p.positions { renderer.patchPositions(p.name, positions, version: p.version) }
        if let normals = p.normals { renderer.patchNormals(p.name, normals, version: p.version) }
        if let colors = p.colors { renderer.patchColors(p.name, colors, version: p.version) }
    }
    let c = game.camera
    let wide = max(1, UserDefaults.standard.double(forKey: "wide"))
    renderer.camera = (c.viewMatrix, Float(c.halfHeight * wide), Float(c.near), Float(c.far))
    renderer.waterTime = Float(game.waterTime)
    renderer.edgeFogTime = Float(game.edgeFogTime)
    if renderer.weatherOn {
        renderer.weather = game.weatherInputs()
        renderer.pointsHigh = Float(game.viewSize.y)
    }
    renderer.garage = game.garageShot
    if let shot = game.garageShot {
        // Indoors, as App.swift has it: its own camera and lamp, none of the city's weather or lamps.
        renderer.camera = (shot.view, shot.halfHeight, shot.near, shot.far)
        renderer.weather = nil
        renderer.pointLights = []
    }
}
let viaFrame = UserDefaults.standard.bool(forKey: "viaframe")
// -replayat "shot,u": with -viaframe, stop as soon as the crash replay is on that cut (0-2) at `u`
// seconds of sim time from the impact or later (negative is the approach), for a still of a cut.
let replayAt = numbersOf("replayat")
// -raceyes <s>: with -race 1, the racer's offer is taken (the tag tapped, then "Yep"), the taxi
// readies at the line, and the steps stop `s` seconds into the race, for a still of the racer's
// plume and its route band (the player's thumb never touches the stick, so the taxi stays put).
let raceYes = UserDefaults.standard.string(forKey: "raceyes").flatMap(Double.init)
var racingFor = 0.0
var racePhase = ""
// -flyover <s>: the ambient plane launched that many seconds before the last step (shot.js
// `flyoverAt`), for a still of it over the city with its streamers.
let stepCount = UserDefaults.standard.integer(forKey: "steps")
let flyoverStep = UserDefaults.standard.object(forKey: "flyover") != nil
    ? stepCount - Int(UserDefaults.standard.double(forKey: "flyover") / Game.step) : -1
// -soak <n>: every nth step is drawn too, at 960x540, with the taxi driven full gas round the ring
// road (`-ring cw|ccw`), for running under Metal's shader validation (MTL_SHADER_VALIDATION=1) and
// `-checkdraws 1`: what the GPU reads over a run, not over one frame.
let soakEvery = UserDefaults.standard.integer(forKey: "soak")
var corner = 0
let ringCorners: [XZ] = {
    let x = HALF_SPAN_X, z = HALF_SPAN_Z
    let c = [XZ(x: x, z: -z), XZ(x: x, z: z), XZ(x: -x, z: z), XZ(x: -x, z: -z)]
    return UserDefaults.standard.string(forKey: "ring") == "ccw" ? c.reversed() : c
}()
let soakLayer: CAMetalLayer = {
    let l = CAMetalLayer()
    l.device = device; l.pixelFormat = Renderer.colorFormat; l.framebufferOnly = true
    l.drawableSize = CGSize(width: 960, height: 540)
    return l
}()
let cardLayer: CAMetalLayer = {
    let l = CAMetalLayer()
    l.device = MTLCreateSystemDefaultDevice(); l.pixelFormat = Renderer.colorFormat; l.framebufferOnly = false
    l.drawableSize = CGSize(width: 480, height: 270)
    return l
}()
var runs = 1, overFor = 0, filming = 0, films = 0
func soak(_ i: Int) {
    // A run over: a couple of seconds into the card, the next run (the wipe's black does this).
    if game.flow?.runEndCard != nil {
        overFor += 1
        if overFor == 120 {
            overFor = 0; runs += 1
            game.perform(game.flow!.resetRun(toTitle: false, paused: false))
            print("[soak] run \(runs) at step \(i)")
        }
    }
    let t = game.traffic.taxi, to = ringCorners[corner % 4]
    if hypot(to.x - t.x, to.z - t.z) < 14 { corner += 1 }
    let a = game.camera.project(SIMD3(t.x, 0, t.z)), b = game.camera.project(SIMD3(to.x, 0, to.z))
    let dx = (b.x - a.x) * game.aspect, dy = -(b.y - a.y), l = max(1e-6, hypot(dx, dy))
    game.stick = StickVector(dx: dx / l, dy: dy / l, len: 1)
    if i % 60 == 0 { game.setPedal("gas") }
    if i % 240 == 200 { game.setPedal("brake") }
    guard i % soakEvery == 0 else { return }
    // -soakmoves 1: a New Move card after each run, filmed into a layer of its own (App.swift `step`).
    if filming > 0 { filming -= 1; if filming == 0 { game.newMove?.close(); print("[soak] card closed at step \(i)") } }
    if UserDefaults.standard.bool(forKey: "soakmoves"), i % 900 == 600 - 600 % soakEvery, game.flow?.runEndCard == nil {
        let key = ["drift", "uturn", "overtake"][i / 900 % 3]
        if let card = MoveKeys.cards(makeClip: game.makeMoveClip).first(where: { $0.key == key }) { _ = game.newMove?.open(card); filming = 240 / soakEvery }
        print("[soak] card \(key) at step \(i)")
    }
    game.pose()
    feed()
    if let film = game.clips.film {
        let c = film.camera(near: game.camera.near, far: game.camera.far)
        renderer.camera = c
        renderer.pointsHigh = Float(film.card.h)
        renderer.frame(layer: cardLayer)
        films += 1
        if films % 40 == 1 { print("[soak] filming at step \(i)") }
        return
    }
    if let crash = game.crash, let at = crash.takeStillRequest() {
        let crop = RunEndStill.crop(width: 960, height: 540, scale: 960 / game.viewSize.x, at: at)
        renderer.stillRequest = .init(crop: crop, outW: 320, outH: 200) { crash.still = $0 }
        print("[soak] still at step \(i)")
    }
    renderer.frame(layer: soakLayer)
    RunLoop.main.run(until: Date())
    if i % 600 == 0 { print("[soak] step \(i) run \(runs) taxi \(Int(t.x)), \(Int(t.z)) v \(Int(t.v)) over \(game.fares?.state.gameOver ?? false)") }
}
let stillBefore = UserDefaults.standard.integer(forKey: "before")
// -garageroom 1: stood in the garage (App.swift reads it too), wearing what `-parts` names.
if UserDefaults.standard.bool(forKey: "garageroom") {
    game.garageMenu = GarageDeck()
    game.garageRoomAid()
}
for i in 0..<stepCount {
    if i == flyoverStep { game.fx?.flyover.launch() }
    if let wait = raceYes, let story = game.story, let race = story.race {
        if race.state.phase != racePhase { racePhase = race.state.phase; print("[macstill] race: \(racePhase)") }
        // The wipe is the shell's (UI/StoryBridge.swift): here it closes at once.
        for c in story.takeCues() { if case .wipe(_, let atBlack) = c { atBlack() } }
        if race.offering() { story.raceReply(0) }
        if race.state.phase == "ready" { story.raceTalkTapped() }
        // -raceburn 1: the gas goes down through the count, and the steps stop `s` seconds into it:
        // the burnout's smoke, rubber and shiver (main.js `raceBurnout`).
        if UserDefaults.standard.bool(forKey: "raceburn"), race.state.phase == "countdown" {
            game.setPedal("gas")
            racingFor += Game.step
            if racingFor >= wait { print("[macstill] burning out \(racingFor) s"); break }
        }
        if race.state.phase == "racing" {
            racingFor += Game.step
            if racingFor >= wait { print("[macstill] racing \(racingFor) s"); break }
        }
    }
    if game.shopOpen { game.advance(Game.step) } else if viaFrame { game.frame(Game.step) } else { game.tick(Game.step) }
    if soakEvery > 0 { soak(i) }
    // -before <n>: a still of the frame n steps earlier first (<still>.before.png). With
    // `-mirrorevery 2` the last still then wears that frame's mirror, as every second frame would.
    if stillBefore > 0, i == stepCount - 1 - stillBefore, let path = settings.still {
        game.pose(); feed(); renderer.writeStill(to: path + ".before.png")
    }
    if replayAt.count == 2, let p = game.crash?.replay.progress(), p.shot == Int(replayAt[0]), p.u >= replayAt[1] {
        print("[macstill] replay: cut \(p.shot) at u \(p.u)")
        break
    }
}
game.titleAid()   // -titleat <t> [-titleplay <p>]: the title's slide, and Play's ease onto the door
if UserDefaults.standard.bool(forKey: "strike") { game.strikeNow() }
// -close "zoom[,x,z]", as App.swift reads it: the camera cut onto the taxi (or onto x, z).
if let cl = UserDefaults.standard.string(forKey: "close")?.split(separator: ",").compactMap({ Double($0) }), let zoom = cl.first, zoom > 0 {
    let t = game.traffic.taxi
    print("[native] close: taxi at \(t.x), \(t.z)")
    game.camera.cutTo(cl.count == 3 ? cl[1] : t.x, cl.count == 3 ? cl[2] : t.z, zoom, 0, game.aspect)
}
// -weld <level>: the depot's weld glow held at that level (game/repairfx.js `setGlow`), as the web's
// `repair-glow-pool`/`-gap` with `material.opacity` pinned by hand, for a still of the two quads.
if let w = UserDefaults.standard.string(forKey: "weld").flatMap(Double.init), let r = game.fx?.repairFx {
    for n in [r.pool, r.gap] { n.opacity = w; n.visible = w > 0.01 }
}
// -ltrain "x,z": a train parked at cruise where the line passes (x, z), as shot mode's
// `ltrain.settle(target)`; its fade points and beams as the last tick left them, then re-run for it.
// A value that starts with a minus is read by UserDefaults as the next flag: lead with a space
// (`-ltrain " -11.25,-22"`), which is trimmed here.
func numbers(_ key: String) -> [Double] {
    UserDefaults.standard.string(forKey: key)?.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) } ?? []
}
// -lfade "x,z": one more point the deck thins over, after the board's own (the web's twin: wrap
// `__taxi.ltrain.setFadePoints` to append it).
let lfade = numbers("lfade")
if let l = game.ltrain {
    let at = numbers("ltrain")
    if at.count == 2 {
        l.settle(XZ(x: at[0], z: at[1]))
        print("[macstill] ltrain settled at \(l.plan.world(l.state.x))")
    }
    if at.count == 2 || lfade.count == 2 {
        l.setFadePoints(game.ltrainFadePoints() + (lfade.count == 2 ? [(lfade[0], lfade[1], nil)] : []))
        let w = l.plan.world(l.state.x)
        l.setBeams(max(runningLightsAt(w.x, w.z), game.darkNow))
    }
}
// -steamtime <s>: the manhole steam's clock (`uniforms.uSteamTime.value` on the web).
if let t = UserDefaults.standard.string(forKey: "steamtime").flatMap(Double.init) { game.fx?.manholeSteam?.time = t }
// -swaykick "x,z,dirX,dirZ,strength,age": a tree kicked `age` seconds ago (`__taxi.treeSway.kick`, then
// `update(age)`), for a still of the sway.
let kick = numbers("swaykick")
if kick.count == 6, let sway = game.fx?.treeSway {
    sway.kick(kick[0], kick[1], kick[2], kick[3], kick[4])
    sway.update(kick[5])
}
game.pose()
feed()
// -quality <ultra|regular>: the frame as that Quality row would size and finish it on a phone
// (Render/RenderQuality.swift): `-points WxH` (default 874x402, an iPhone 17 Pro held landscape)
// times the row's scale on a 3x screen, with Regular's sharpen; `-msaa 1` for the Antialiasing row.
// Prints the `[quality]` line the app logs. Without it, `-stillw`/`-stillh` as before.
if let q = UserDefaults.standard.string(forKey: "quality") {
    var v = GameSettings.cleanSettings(nil)
    v.quality = q
    let pts = (UserDefaults.standard.string(forKey: "points") ?? "874x402").split(separator: "x").compactMap { Double($0) }
    let cap = RenderQuality.resolution(v), ratio = min(3, cap)
    let size = (Int((pts[0] * ratio).rounded()), Int((pts[1] * ratio).rounded()))
    renderer.sharpen = Float(RenderQuality.sharpen(cap: ratio))
    print(RenderQuality.line(quality: v.quality, cap: cap, ratio: ratio, fps: RenderQuality.frameRate(v), drawable: size,
                             samples: settings.msaa, sharpen: Double(renderer.sharpen), why: "macstill"))
    renderer.writeStill(to: settings.still ?? "still.png", size: size)
} else {
    renderer.writeStill(to: settings.still ?? "still.png")
}
