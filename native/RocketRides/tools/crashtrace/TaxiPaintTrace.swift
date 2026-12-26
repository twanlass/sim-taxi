// deps: Game/TaxiParts.swift Game/TaxiDamageRig.swift Game/CarDamage.swift
import Foundation

// tools/crashtrace/taxipaint.mjs, line for line, over the mesh it hands on.
func traceTaxiPaint(_ t: TraceOut) {
    let baked = t.input()["meshes"].list.map { m in
        (name: m["name"].string, mesh: BakedMesh(positions: m["positions"].list.map { Float($0.num) },
                                                 normals: m["normals"].list.map { Float($0.num) },
                                                 colors: m["colors"].list.map { Float($0.num) }))
    }
    let coats = baked.map { b in
        let at = TaxiPartsRig.PAINTED.first { $0.name == b.name }!
        return Chameleon.coat(b.mesh, x: at.x, y: at.y)
    }
    let paint = Chameleon()
    var yaw = -7.0
    for frame in 0..<120 {
        if frame == 5 { paint.set(true) }
        if frame == 100 { paint.set(false) }
        yaw += frame % 3 != 0 ? 0.02 : 0.31
        paint.update(yaw)
        if frame % 4 == 0 || frame == 5 {
            var out: [Double] = []
            for (b, coat) in zip(baked, coats) {
                let c = paint.paint(coat, over: b.mesh.colors)
                for i in stride(from: 0, to: c.count / 3, by: 97) { for k in 0..<3 { out.append(Double(c[i * 3 + k])) } }
            }
            t.emit(frame, state: .o([("yaw", .n(yaw))]), buf: .o([("colors", .nums(out))]))
        }
    }
}
