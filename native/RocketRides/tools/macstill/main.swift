import Foundation
import Metal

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
let renderer = try Renderer(device: device, settings: settings)
let game = try Game(kit: renderer.kit)
game.fastWeatherSetting = { GameSettings.shared.get().fastWeather }
game.traffic.warmup(UserDefaults.standard.double(forKey: "warmup"))
for _ in 0..<UserDefaults.standard.integer(forKey: "steps") { game.tick(Game.step) }
if UserDefaults.standard.bool(forKey: "strike") { game.strikeNow() }
// -close "zoom[,x,z]", as App.swift reads it: the camera cut onto the taxi (or onto x, z).
if let cl = UserDefaults.standard.string(forKey: "close")?.split(separator: ",").compactMap({ Double($0) }), let zoom = cl.first, zoom > 0 {
    let t = game.traffic.taxi
    game.camera.cutTo(cl.count == 3 ? cl[1] : t.x, cl.count == 3 ? cl[2] : t.z, zoom, 0, game.aspect)
}
// -weld <level>: the depot's weld glow held at that level (game/repairfx.js `setGlow`), as the web's
// `repair-glow-pool`/`-gap` with `material.opacity` pinned by hand, for a still of the two quads.
if let w = UserDefaults.standard.string(forKey: "weld").flatMap(Double.init), let r = game.fx?.repairFx {
    for n in [r.pool, r.gap] { n.opacity = w; n.visible = w > 0.01 }
}
game.pose()
renderer.instances = game.vehicles()
renderer.geometries = game.geometries()
renderer.pointLights = game.pointLights()
if let door = game.doorPatch() { renderer.patchPositions("garage-door", door.positions, version: door.version) }
let c = game.camera
let wide = max(1, UserDefaults.standard.double(forKey: "wide"))
renderer.camera = (c.viewMatrix, Float(c.halfHeight * wide), Float(c.near), Float(c.far))
renderer.waterTime = Float(game.waterTime)
renderer.edgeFogTime = Float(game.edgeFogTime)
if renderer.weatherOn {
    renderer.weather = game.weatherInputs()
    renderer.pointsHigh = Float(game.viewSize.y)
}
renderer.writeStill(to: settings.still ?? "still.png")
