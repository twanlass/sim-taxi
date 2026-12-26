import Foundation

// The roadworks crew as drawn (game/roadwork.js `buildWorkers`): each worker is a
// geometry/person.js figure, `createPerson({ body: PALETTE.hiVis, hat: PALETTE.hardHat,
// pickable: null })`, whose rig the zone poses with `idle` while the taxi is away and `flee` once
// it comes down the closed lane (Roadwork.updateWorkers). The figure's meshes are the kit's
// `roadwork-specimen-worker` (tools/kit.mjs builds it for the bake: the hi-vis and the hard hat are
// baked into the torso's vertex colours, so no other figure in the kit can be tinted into one);
// Roadwork clones it per worker slot and hands this the clone.

/// PALETTE.hiVis (palette.js): the jacket and arms. Only the Santa kit's tints are worked out from
/// it (Person.init); the meshes wear it baked.
let ROADWORK_HI_VIS = "#FF7A33"

final class RoadworkFigure: RoadworkPerson {
    let person: Person
    private var rig: T3Rig?

    /// - Parameters:
    ///   - n: which of the zone's workers this is. They are two people (`ROADWORK_CREW`).
    ///   - holder: the worker's holder node (a clone of `roadwork-specimen-worker`), or nil
    ///     (no kit, or a kit baked before the specimen): then the rig is posed and drawn nowhere.
    init(_ n: Int, kit: Kit?, holder: KitNode?) {
        person = Person(body: ROADWORK_HI_VIS, look: ROADWORK_CREW[n % ROADWORK_CREW.count])
        guard let kit, let holder, let node = kit.node("person", under: holder) else { return }
        let rig = T3Rig(kit: kit)
        rig.bind(person.group, to: node)
        self.rig = rig
    }

    func idle(_ t: Double, _ phase: Double) { person.idle(t, phase) }
    func flee(_ t: Double, _ dx: Double, _ dz: Double) { person.flee(t, dx, dz) }

    /// The web's setAlpha writes `opacity` on every material of the figure (`worker.mats`), and
    /// three draws the lot opaque again at 1: the kit node's opacity says both.
    func draw(_ opacity: Double) {
        person.setOpacity(opacity)
        rig?.write()
    }
}
