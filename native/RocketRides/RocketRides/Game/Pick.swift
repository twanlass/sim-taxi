import Foundation

// game/pick.js, the fares' part of it. The web raycasts the scene and takes the nearest pickable;
// a fare's tap target there is the invisible billboard quad on its pin's post (geometry/marker.js
// `hit`: PASSENGER_HIT wide, from `bottom` to `top` up the screen, in the screen plane). Under the
// fixed orthographic view a ray is a point on the screen, so the same test is a rectangle test in
// screen coordinates (RIGHT, VIEW_UP), nearest to the camera first.
//
// Approximation, untraced: the web also lets a tap land on the crystal and the kerb disc
// themselves (both sit inside or beside this quad), and orders hits against every other pickable
// in the scene (parcels, the depot, the burger joint). The integrator's picker owns that order;
// this answers "which fare, if any, and how deep".

private let HIT_TOP_BARE = 5.0      // geometry/marker.js: a drop-off pin's quad, with no crystal over it

struct FarePick { let fare: Fare; let kind: String; let depth: Double }

/// The fare under a tap at world point `p` (any point on the tap's ray), or nil. `viewDir` is the
/// direction the camera looks (camera.js VIEW_DIR, unit): the smaller the depth along it, the
/// nearer the camera.
func pickFare(_ fares: FareSystem, at p: SIMD3<Double>, viewDir: SIMD3<Double>) -> FarePick? {
    let right = FareMarkerConsts.RIGHT
    let up = FareConsts.VIEW_UP
    func dot(_ a: SIMD3<Double>, _ b: SIMD3<Double>) -> Double { a.x * b.x + a.y * b.y + a.z * b.z }
    let sx = dot(p, right)
    let sy = dot(p, up)
    var best: FarePick? = nil
    for (slot, kind) in fares.pickables() {
        guard slot.rootVisible, let fare = fares.fareFor(slot: slot.index) else { continue }
        let pin = kind == "passenger" ? slot.passenger : slot.destination
        if !pin.groupVisible { continue }
        let post = pin.groupPosition + pin.postPosition
        let hit = FareConsts.PASSENGER_HIT
        let top = kind == "passenger" ? hit.top : HIT_TOP_BARE
        // The quad is a child of the post group, so the select pop's swell scales it too.
        let k = pin.postScale
        let cx = dot(post, right)
        let cy = dot(post, up)
        if abs(sx - cx) > hit.halfW * k { continue }
        if sy < cy + hit.bottom * k || sy > cy + top * k { continue }
        let depth = dot(post, viewDir)
        if best == nil || depth < best!.depth { best = FarePick(fare: fare, kind: kind, depth: depth) }
    }
    return best
}
