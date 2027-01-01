// deps: Game/PigeonKeeper.swift Game/Birds.swift Game/Obj3.swift Game/Person.swift Game/People.swift Game/BlockMoves.swift Game/BlockPerson.swift Game/PeopleSkins.swift Game/StreetMath.swift
import Foundation
import simd

// tools/ambienttrace/pigeons.mjs, line for line.
func tracePigeons(_ t: TraceOut) {
    let keeper = PigeonKeeper(site: t.ambient.section("pigeons"), rng: Rng(TRACE_RUN + 971))!
    func sample(_ frame: Int) {
        let p = keeper.polePosition, q = keeper.poleQ, r = keeper.ragPosition
        let root = keeper.root, figure = keeper.person.body!
        func world(_ v: T3Vec) -> [Double] { let w = root.position + root.quaternion.apply(v * PERSON_SCALE); return [w.x, w.y, w.z] }
        let skull = keeper.person.chest.position + keeper.person.chest.quaternion.apply(figure.head.position)
        t.emit(frame, state: .o([
            ("flights", .n(Double(keeper.state.flights))),
            ("landings", .n(Double(keeper.state.landings))),
            ("up", .n(keeper.state.up)),
            ("birds", .nums(keeper.birds.flatMap { [$0.x, $0.y, $0.z, $0.yaw, $0.roll, $0.pitch, $0.flap, $0.sweep, $0.size] })),
            ("pole", .nums([p.x, p.y, p.z, q.x, q.y, q.z, q.w])),
            ("rag", .nums([r.x, r.y, r.z, keeper.ragTurn.y, keeper.ragTurn.z])),
            ("hands", .nums(world(figure.wrist(figure.L)) + world(figure.wrist(figure.R)) + world(skull))),
            ("shadow", .n(keeper.castShadow ? 1 : 0)),
        ]))
    }
    sample(-1)
    for frame in 0...21600 {
        let dt = frame == 777 ? 0 : frame == 1234 ? 0.25 : frame % 89 == 0 ? 0.05 : 1.0 / 60
        keeper.update(dt)
        if frame % 30 == 0 { sample(frame) }
    }
}
