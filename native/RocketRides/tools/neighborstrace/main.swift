import Foundation

// The native half of tools/neighborstrace.mjs: the same runs, as raw doubles.
PEOPLE_CLASSIC = false
var now = 0.0
BlockBody.clock = { now }
let args = CommandLine.arguments
let DT = 1.0 / 60
let data = URL(fileURLWithPath: args[1])
let fares = try! JSONSerialization.jsonObject(with: Data(contentsOf: data.appendingPathComponent("fares.json"))) as! [String: Any]
let f = fares["field"] as! [String: Any]
func d(_ v: Any?) -> Double { (v as! NSNumber).doubleValue }
Sightline.setHeightField(SightField(
    x0: d(f["x0"]), z0: d(f["z0"]), nx: Int(d(f["nx"])), nz: Int(d(f["nz"])), cell: d(f["cell"]),
    heights: Data(base64Encoded: f["heights"] as! String)!.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }))
let city = try! PeopleState.load(data.appendingPathComponent("people.json")).neighbors!

var out: [Double] = []
for run in args[3].split(separator: ",").map({ Int($0)! }) {
    let watch = TaxiWatch()
    now = 0
    let neighbors = Neighbors(rng: Rng(run + 941), city: city, watch: watch)
    let riders = city.blocks.filter { $0.built }.map { XZ(x: $0.x1 - 0.6, z: $0.z1 - 0.6) }
    neighbors.ridersAt = { riders }
    neighbors.dancingAt = { jsHypot($0 - 10, $1 - 10) < 9 }
    let start = neighbors.people.map { XZ(x: $0.x, z: $0.z) }
    out.append(Double(start.count))
    for f in 0..<2400 {
        now = Double(f) * DT
        let k = f / 120
        let at = start[(k * 7) % start.count]
        let along = -12 + Double(f % 120) * 0.2, a = Double(k) * 1.3
        watch.update(DT, (at.x + cos(a) * along, at.z - sin(a) * along, a), 0)
        neighbors.update(DT)
        for p in neighbors.people { out.append(p.x); out.append(p.z); out.append(p.yaw) }
        if f % 40 != 0 { continue }
        let g = neighbors.geometry()
        for i in stride(from: 0, to: g.positions.count / 3, by: 97) { for c in 0..<3 { out.append(Double(g.positions[i * 3 + c])) } }
    }
}
try! out.withUnsafeBytes { try Data($0).write(to: URL(fileURLWithPath: args[2])) }
