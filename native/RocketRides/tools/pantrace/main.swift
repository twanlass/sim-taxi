import Foundation
import simd

// The Swift side of tools/pantrace.mjs: the same scripted fingers and stand-in taxi, through
// Game/MapPan.swift (`DragPan`, `MapCamera`), Game/Camera.swift, Game/Boost.swift and
// Game/TaxiFlash.swift. See that file's header; the frame here is its frame, step for step.

let VW = 852.0, VH = 393.0
let DT = 1.0 / 60
let aspectRatio = VW / VH
let landscapeFit = VH / (2 * PLAY_ZOOM * PHONE_PX_PER_UNIT)

let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let scripts = try JSONSerialization.jsonObject(with: data) as! [[String: Any]]
var out = ""

func num(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? 0 }

for script in scripts {
    let name = script["name"] as! String
    let start = script["start"] as! [String: Any]
    let controller = CityCamera(aspect: aspectRatio, zoom: PLAY_ZOOM, target: XZ(x: 0, z: 0), fit: { landscapeFit * (1 / QUARTER_VIEW.zoom) })
    var taxi = (x: num(start["x"]), z: num(start["z"]), yaw: num(start["yaw"]), v: 0.0)
    controller.cutTo(taxi.x, taxi.z, PLAY_ZOOM, 0, aspectRatio)
    let boost = Boost()
    let flash = TaxiFlash()
    var turn = 0.0, carry = false, staged = false, crashed = false, gameOver = false
    var pedal: String? = nil
    let home = MapCamera(controller: controller, clientHeight: { VH }, aspect: { aspectRatio },
                         taxi: { XZ(x: taxi.x, z: taxi.z) }, flashTaxi: { flash.flash() })
    let steps = script["steps"] as! [[String: Any]]
    let frames = Int((num(script["seconds"]) * 60).rounded())
    var k = 0
    var fNow = 0
    var talkerUntil = -1
    for f in 0..<frames {
        while k < steps.count && Int(num(steps[k]["f"])) == f {
            let s = steps[k]; k += 1
            if s["v"] != nil { taxi.v = num(s["v"]) }
            if s["turn"] != nil { turn = num(s["turn"]) }
            if let b = s["carry"] as? Bool { carry = b }
            if let b = s["staged"] as? Bool { staged = b }
            if let b = s["crashed"] as? Bool { crashed = b }
            if let b = s["gameOver"] as? Bool { gameOver = b }
            if s.keys.contains("pedal") {
                let p = s["pedal"] as? String
                if p != pedal {
                    if pedal == "gas" { boost.release() }
                    pedal = p
                    if p == "gas" { _ = boost.press() }
                }
            }
            if s["reset"] as? Bool == true { home.reset(); flash.off() }
            if let a = s["arrow"] as? [NSNumber] { home.lookAtMark(a[0].doubleValue, a[1].doubleValue) }
            if let a = s["talker"] as? [NSNumber] {
                talkerUntil = f + Int((a[2].doubleValue * 60).rounded())
                if !gameOver { _ = home.lookAtTalker(XZ(x: a[0].doubleValue, z: a[1].doubleValue), stillUp: { fNow < talkerUntil }) }
            }
            let pick = s["pick"] as? Bool == true
            func p(_ key: String) -> (id: Int, x: Double, y: Double, primary: Bool)? {
                guard let o = s[key] as? [String: Any] else { return nil }
                return (Int(num(o["id"])), num(o["x"]), num(o["y"]), o["primary"] as? Bool ?? true)
            }
            if let d = p("down") { home.fingerDown(id: d.id, primary: d.primary, x: d.x, y: d.y) }
            if let m = p("move") { home.fingerMove(id: m.id, primary: m.primary, x: m.x, y: m.y) }
            if let u = p("up") {
                if home.fingerUp(id: u.id, x: u.x, y: u.y), pick { home.rideHomeAfterPick() }
                home.settle()
            }
        }
        fNow = f
        boost.update(DT)
        boost.state.fuel = BOOST_DURATION
        taxi.yaw += turn * DT
        taxi.x += cos(taxi.yaw) * taxi.v * DT
        taxi.z -= sin(taxi.yaw) * taxi.v * DT

        var fr = MapCamera.Frame()
        fr.taxiX = taxi.x; fr.taxiZ = taxi.z; fr.taxiYaw = taxi.yaw; fr.taxiV = taxi.v
        fr.cruise = boostCruise()
        fr.boosting = boost.isActive(); fr.engaged = boost.isEngaged(); fr.heldSeconds = boost.heldSeconds()
        fr.carry = carry; fr.freeActive = !staged; fr.crashed = crashed; fr.gameOver = gameOver
        home.frame(DT, aspectRatio, fr, upper: { false }, tutorial: { false })
        flash.update(DT)

        let t = controller.state.target
        out += "{\"s\":\"\(name)\",\"f\":\(f),\"x\":\(t.x),\"z\":\(t.z),\"zoom\":\(controller.state.zoom),\"punch\":\(controller.state.punch)"
        out += ",\"taken\":\(home.takenOver),\"idle\":\(home.cameraIdle),\"fingers\":\(home.fingersOnMap),\"gliding\":\(controller.isGliding)"
        out += ",\"panned\":\(home.pan.didPan()),\"flash\":\(flash.level),\"taxi\":[\(taxi.x),\(taxi.z)]}\n"
    }
}
FileHandle.standardOutput.write(out.data(using: .utf8)!)
