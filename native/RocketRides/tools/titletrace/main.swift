import Foundation
import simd

// The Swift side of tools/titletrace.mjs: the same city, the same script, the same lines. See that
// file's header for what is traced. main.js's glue is Game/TitleCam.swift here, so this file only
// drives it: `holding` stands in for `title.holding()` (RunFlow's `parked()`, traced by modestrace).
//   tools/titletrace/build.sh && build/title/titletrace Data/sim.json Data/opening.json > build/title/title-native.jsonl

indirect enum J {
    case n(Double), s(String), b(Bool), o([(String, J)])
    func write(_ out: inout String) {
        switch self {
        case .n(let x):
            if x == x.rounded() && abs(x) < 1e15 { out += String(Int(x)) } else { out += "\(x)" }
        case .s(let v): out += "\"\(v)\""
        case .b(let v): out += v ? "true" : "false"
        case .o(let v):
            out += "{"
            for (k, x) in v.enumerated() { if k > 0 { out += "," }; out += "\"\(x.0)\":"; x.1.write(&out) }
            out += "}"
        }
    }
}
var buffer = ""
func emit(_ row: [(String, J)]) {
    J.o(row).write(&buffer)
    buffer += "\n"
}

let args = CommandLine.arguments
let net = try RoadNet.load(URL(fileURLWithPath: args.count > 1 ? args[1] : "Data/sim.json"))
cityNet = net
let data = try OpeningData.load(URL(fileURLWithPath: args.count > 2 ? args[2] : "Data/opening.json"))
let seed = 71624
let run = seed
let VW = 874.0
let VH = 402.0
let site = data.garage!

let dt = 1.0 / 60
let aspect = { VW / VH }
let traffic = Traffic(net: net, rng: Rng(run + 44), count: 24, maxCars: 24, truckChance: TRUCK_CHANCE, minTrucks: 1, classicChance: CLASSIC_CHANCE)
let taxi = traffic.taxi
let controller = CityCamera(aspect: aspect(), zoom: PLAY_ZOOM, target: XZ(x: 0, z: 0))
let titleCam = TitleCam()
var holding = true

var opening: Opening! = nil
func stageOpening() {
    opening = Opening(site: site, setDoor: { _ in }, taxi: taxi, cars: { traffic.cars }, controller: controller,
                      aspect: aspect, playZoom: PLAY_ZOOM, restFraming: { XZ(x: taxi.x, z: taxi.z) },
                      isBlocked: { holding })
}
stageOpening()

// The rest of the camera list (main.js L9800 on), as far as this script reaches.
func cameraList() {
    if titleCam.frame(dt, aspect(), holding: holding, opening: opening, controller: controller) { return }
    if opening.holdsCamera() { opening.frameCamera(dt) }
    else { controller.followXZ(taxi.x, taxi.z, dt, 3.2, aspect()) }
}

var f = 0
var name = ""
func step(_ force: Bool) {
    opening.update(dt)
    traffic.update(dt)
    cameraList()
    f += 1
    if !force && f % 6 != 0 { return }
    let s = controller.state
    let p = controller.position
    emit([("s", .s(name)), ("f", .n(Double(f))), ("holding", .b(holding)), ("story", .b(titleCam.storyCam != nil)),
          ("phase", .s(opening.phase())), ("clock", .n(titleCam.title.clock)),
          ("cam", .o([("x", .n(s.target.x)), ("z", .n(s.target.z)), ("zoom", .n(s.zoom))])),
          ("pos", .o([("x", .n(p.x)), ("y", .n(p.y)), ("z", .n(p.z))]))])
}
// `rerun({ toTitle: true })`'s camera half, in RunFlow's order: stageOpening, offAir, titleReopen.
func toTitle() {
    stageOpening()
    holding = true
    titleCam.backToTitle()
    titleCam.title.reopen()
}
func titleFor(_ seconds: Double) {
    var k = Int((seconds * 60).rounded())
    while k > 0 { step(f < 60); k -= 1 }
}
func easeToDoor() {
    var after = 0
    var k = 0
    while k < 60 * 20 && after < 30 {
        step(true)
        if opening.phase() != "approach" && opening.phase() != "wait" { after += 1 }
        k += 1
    }
}
struct Scene { let name: String; let at: Double; let story: Double?; let reduced: Bool }
let SCRIPT = [
    Scene(name: "slide", at: 170, story: nil, reduced: false),
    Scene(name: "play5", at: 5, story: nil, reduced: false),
    Scene(name: "play97", at: 97, story: nil, reduced: false),
    Scene(name: "story", at: 20, story: 8, reduced: false),
    Scene(name: "still", at: 12, story: 2, reduced: true),
]
for sc in SCRIPT {
    if sc.name != "slide" { toTitle() }
    name = sc.name
    f = 0
    titleFor(sc.at)
    if let story = sc.story {
        // titlePick: `.startBackstory` (the title still holds), then the last tap's `backstoryDone`:
        // go() and `.storyCamOff`.
        titleCam.startBackstory(controller, hasOpening: true, reducedMotion: sc.reduced)
        var k = Int((story * 60).rounded())
        while k > 0 { step(true); k -= 1 }
        holding = false
        titleCam.storyOff()
    } else {
        holding = false
    }
    easeToDoor()
}
FileHandle.standardOutput.write(buffer.data(using: .utf8)!)
