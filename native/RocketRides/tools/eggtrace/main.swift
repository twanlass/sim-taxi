import Foundation

// The Swift side of tools/eggtrace.mjs: reads the web's trace for the mark's box, the screen's width
// and the sample times, and writes the same samples from `CreditEgg.pose(at:)`.
let web = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [String: Any]
let mark = web["mark"] as! [String: Double]
let place = CreditEgg.Placement(markX: mark["x"]!, markY: mark["y"]!, markW: mark["w"]!, markH: mark["h"]!,
                                rootWidth: web["rootWidth"] as! Double)
var samples: [[String: Any]] = []
for s in web["samples"] as! [[String: Any]] {
    let t = s["t"] as! Double
    let p = CreditEgg.pose(at: t, place)
    var row: [String: Any] = ["t": t, "layer": p.layer, "flame": p.flame, "rider": p.rider,
                              "claudeX": p.claudeX, "claudeY": p.claudeY, "claudeScale": p.claudeScale, "claudeOpacity": p.claudeOpacity]
    if p.layer { row["taxiX"] = p.taxiX; row["taxiY"] = p.taxiY; row["flameScale"] = p.flameScale }
    samples.append(row)
}
let out = try! JSONSerialization.data(withJSONObject: ["samples": samples])
FileHandle.standardOutput.write(out)
