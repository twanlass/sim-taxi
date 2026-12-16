import Foundation
import simd

// The Swift side of tools/cliptrace.mjs: the same city, the same four asks of each picker, the same
// two and a half loops of each clip, through Game/MoveClip.swift. See that file's header.

indirect enum J {
    case n(Double), i(Int), s(String), b(Bool), null, a([J]), o([(String, J)])
    func write(_ out: inout String) {
        switch self {
        case .n(let v): out += v.isFinite ? "\(v)" : (v > 0 ? "1e308" : "-1e308")
        case .i(let v): out += String(v)
        case .s(let v): out += "\"\(v)\""
        case .b(let v): out += v ? "true" : "false"
        case .null: out += "null"
        case .a(let v):
            out += "["
            for (k, x) in v.enumerated() { if k > 0 { out += "," }; x.write(&out) }
            out += "]"
        case .o(let v):
            out += "{"
            for (k, x) in v.enumerated() { if k > 0 { out += "," }; out += "\"\(x.0)\":"; x.1.write(&out) }
            out += "}"
        }
    }
}
var buffer = ""
func emit(_ row: [(String, J)]) { J.o(row).write(&buffer); buffer += "\n" }
func nums(_ v: [Double]) -> J { .a(v.map { .n($0) }) }

let args = CommandLine.arguments
let net = try RoadNet.load(URL(fileURLWithPath: args[1]))
cityNet = net
try FareCity.load(URL(fileURLWithPath: args[2]))
let book = try ReelBook.load(URL(fileURLWithPath: args[3]))

let CARD = (w: 284.0, h: 159.75)
let visible = { (x: Double, z: Double) in Sightline.sightlineClear(x, 0.4, z) }

func place(_ p: ClipPlace?) -> J {
    guard let p else { return .null }
    return .o([("centre", nums([p.centre.x, p.centre.z])), ("forward", nums([p.forward.x, p.forward.z])),
               ("right", nums([p.right.x, p.right.z])), ("offset", p.offset.map { .n($0) } ?? .null), ("score", .n(p.score))])
}

let scatter: [XZ] = {
    let rng = Rng(5)
    var cars: [XZ] = []
    for _ in 0..<40 {
        let lane = net.lanes[Int((rng.next() * Double(net.lanes.count)).rounded(.down))]
        let p = lane.path.at(rng.next() * lane.length)
        cars.append(p)
    }
    return cars
}()

var empty: [String: ClipPlace] = [:]
let moves = ["drift", "uturn", "overtake"]
for move in moves {
    let player = book.player(move)!
    let base = ClipSite(network: net, cars: [], visible: visible)
    let a = pickClipPlace(move, base, book, player)
    empty[move] = a
    emit([("move", .s(move)), ("ask", .s("empty")), ("place", place(a))])
    var parked = base; parked.cars = a.map { [$0.centre] } ?? []
    emit([("move", .s(move)), ("ask", .s("parked")), ("place", place(pickClipPlace(move, parked, book, player)))])
    var scattered = base; scattered.cars = scatter
    emit([("move", .s(move)), ("ask", .s("scatter")), ("place", place(pickClipPlace(move, scattered, book, player)))])
    var shut = Set<String>()
    if let a {
        for l in net.lanes {
            let m = l.path.at(l.length / 2)
            if jsHypot(m.x - a.centre.x, m.z - a.centre.z) < 30 { shut.insert(l.id) }
        }
    }
    var closed = base; closed.closed = { shut.contains($0) }
    emit([("move", .s(move)), ("ask", .s("closed")), ("place", place(pickClipPlace(move, closed, book, player)))])
}

for move in moves {
    guard let at = empty[move] else { continue }
    let player = book.player(move)!
    let clip = MoveClipRun(player: player, place: at, book: book)
    let ppu = clip.ppu(cardW: CARD.w, cardH: CARD.h)
    emit([("move", .s(move)), ("run", nums([clip.run.cx, clip.run.cy, clip.run.w, clip.run.h])),
          ("camBase", nums([clip.camBase.x, clip.camBase.y, clip.camBase.z])), ("ppu", .n(ppu)), ("loop", .n(player.loop))])
    var steps: [Double] = Array(repeating: 1.0 / 60, count: Int((player.loop * 2.5 * 60).rounded(.up)))
    for k in 0..<90 { steps.append([0.021, 0.007, 0.0333, 0.05][k % 4]) }
    for (f, dt) in steps.enumerated() {
        let wrapped = clip.advance(dt)
        let p = clip.pose()
        let lead = clip.lead()
        let s = clip.layRubber()
        let eye = clip.eye
        let roof = clip.roof(cardW: CARD.w, cardH: CARD.h)
        emit([("move", .s(move)), ("f", .i(f)), ("t", .n(clip.t)), ("wrapped", .b(wrapped)),
              ("car", nums([clip.car.x, p.y, clip.car.z, p.roll, clip.car.yaw, p.pitch, p.wheel, p.brake, p.flame])),
              ("lead", lead.map { nums([$0.x, $0.z, $0.yaw, $0.brake]) } ?? .null),
              ("cam", nums([eye.x, eye.y, eye.z])), ("alpha", .n(clip.alpha)), ("roof", nums([roof.x, roof.y])),
              ("skids", .a(s.skids.map { nums([$0.x, $0.z, $0.yaw, $0.strength]) })),
              ("bursts", .a(s.bursts.map { nums([$0.x, $0.y, $0.z, $0.yaw]) }))])
    }
}
// The repair card's clip (Game/RepairClip.swift): the script, the framing, the clock.
if args.count > 4, let site = try OpeningData.load(URL(fileURLWithPath: args[4])).garage, let clip = RepairClipRun(site: site) {
    let sc = clip.script
    emit([("move", .s("repair")), ("frames", .i(sc.frames.count)), ("step", .n(sc.step)), ("loop", .n(sc.loop))])
    for (n, fr) in sc.frames.enumerated() {
        emit([("move", .s("repair")), ("n", .i(n)), ("car", nums([fr.x, fr.z, fr.yaw, fr.lift, fr.pitch, fr.v])), ("phase", .s(fr.phase)),
              ("lamps", nums([fr.brake, fr.signal])), ("door", .n(fr.door)), ("work", .b(fr.work)), ("repaired", .b(fr.repaired))])
    }
    emit([("move", .s("repair")), ("run", nums([clip.run.cx, clip.run.cy, clip.run.w, clip.run.h])),
          ("cam", nums([clip.eye.x, clip.eye.y, clip.eye.z])), ("ppu", .n(clip.ppu(cardW: CARD.w, cardH: CARD.h)))])
    var steps: [Double] = Array(repeating: 1.0 / 60, count: Int((sc.loop * 2.5 * 60).rounded(.up)))
    for k in 0..<90 { steps.append([0.021, 0.007, 0.0333, 0.05][k % 4]) }
    for (f, dt) in steps.enumerated() {
        let wrapped = clip.advance(dt)
        emit([("move", .s("repair")), ("f", .i(f)), ("t", .n(clip.t)), ("wrapped", .b(wrapped)),
              ("frame", .i(min(sc.frames.count - 1, Int((clip.t / sc.step).rounded(.down))))), ("alpha", .n(clip.alpha))])
    }
}
FileHandle.standardOutput.write(buffer.data(using: .utf8)!)
