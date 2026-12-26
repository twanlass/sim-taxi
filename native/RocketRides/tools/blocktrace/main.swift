import Foundation
import simd

// The native half of tools/blocktrace.mjs: the same people in the same poses, as raw floats.
PEOPLE_CLASSIC = false
var now = 0.0
BlockBody.clock = { now }

let deck = LookDeck(Rng(60), 50)
var looks = PEOPLE_CAST.map { $0.look } + [ObjectHeads.tv, ObjectHeads.cactus, ObjectHeads.toaster, ObjectHeads.light, ROBBER_LOOK, SANTA_LOOK,
    standardLook(body: "#E4E0D6", legs: "#33363F", hair: "#2E2520", shorts: true, tone: 1),
    standardLook(body: "#4F7BC0", legs: "#3C3A45", hair: "#4A3A2E", hat: "#33333C", hatKind: "cap"),
    standardLook(body: "#E4E0D6", legs: "#33363F", hair: "#2E2520", hairdo: "ponytail", skirt: true, earmuffs: "#FFFFFF", tone: 2)]
for _ in 0..<60 { looks.append(deck.next()) }

var poses: [(Person) -> Void] = []
for i in 0..<6 {
    let t = 0.37 + Double(i) * 0.61, k = (Double(i) + 0.5) / 6
    let list: [(Person) -> Void] = [
        { $0.wave(t) }, { $0.wave(t, 0.6) }, { $0.wave(t, 1) }, { $0.idle(t, 1.1) }, { $0.board(k, 3, 2, 3.5, 1.2) },
        { _ = $0.run(t * 9, 0) }, { _ = $0.run(t * 9, 0.7) },
        { $0.hopIn(k, 1, 2, 2, 2.5) }, { $0.exit(k, -2, 3) }, { $0.bail(k, 4, -3) }, { $0.flee(k, 2, -5) }, { $0.surrender(t, 1, 1) },
        { $0.dribble(k) }, { $0.dribble(k, t * 7) }, { $0.shoot(k) }, { $0.chase(t * 8) }, { $0.watch(t) }, { $0.skate(0.1 * Double(i), k, 0.3) },
        { var r = PersonRide(); r.drop = 0.14; r.lean = 0.2; r.bow = 0.1; r.hinge = 0.3; r.grab = k; $0.ride(r) },
        { $0.iceSkate(t * 3, 0.2) }, { $0.iceTrick("spiral", k) }, { $0.iceTrick("spin", k) }, { $0.iceTrick("jump", k) },
        { _ = $0.walk(t * 5, k, i % 2 != 0 ? 1.0 : -1.0) }, { var s = PersonStand(); s.hold = k; s.cheer = k * 0.5; $0.stand(t, s) },
        { $0.tumble(t, k) }, { $0.dance(t) }, { $0.dive("fly", k) }, { $0.dive("down", k) }, { $0.dive("rise", k) },
        { $0.dangle(t, k) }, { $0.perch(t, k, 1 - k) },
        { $0.loiter("idle", t) }, { $0.loiter("phone", t) }, { $0.loiter("chat", t) }, { $0.loiter("tapping", t) },
        { $0.stroll(t * 1.7, t) }, { $0.sit(t, 0.79, i % 3) }, { $0.rest() },
    ]
    poses += list
}

var out: [Float] = []
let people = looks.map { Person(look: $0) }
for (i, p) in people.enumerated() {
    p.setLuggage(i % 3 == 1 ? "suitcase" : nil, "#AA3322")
    let g = looks[i].geometry
    out.append(Float(g.positions.count)); out.append(Float(g.indices.count))
    out += g.colors
    var sum = 0
    for k in g.indices { sum = (sum * 31 + Int(k)) % 1000003 }
    out.append(Float(sum))
    for (j, pose) in poses.enumerated() {
        now = Double(i) * 0.7 + Double(j) * 0.13
        pose(p)
        var d = DynamicGeometry()
        p.group.updateMatrixWorld()
        let e = p.rig.matrixWorld.e.map { Float($0) }
        p.body!.skin(simd_float4x4(SIMD4(e[0], e[1], e[2], e[3]), SIMD4(e[4], e[5], e[6], e[7]), SIMD4(e[8], e[9], e[10], e[11]), SIMD4(e[12], e[13], e[14], e[15])), into: &d)
        for k in stride(from: 0, to: d.positions.count / 3, by: i < 25 ? 1 : 7) {
            out += d.positions[k * 3..<k * 3 + 3]
            let n = simd_normalize(SIMD3(d.normals[k * 3], d.normals[k * 3 + 1], d.normals[k * 3 + 2]))
            out.append(n.x); out.append(n.y); out.append(n.z)
        }
        let grip = T3Object()
        p.body!.bag(grip)
        let b = (p.rig.matrixWorld * T3Mat4(position: grip.position, quaternion: grip.quaternion, scale: grip.scale)).e
        for c in 0..<4 { for r in 0..<3 { out.append(Float(b[c * 4 + r])) } }
    }
}
try! out.withUnsafeBytes { try Data($0).write(to: URL(fileURLWithPath: CommandLine.arguments[1])) }
