import Foundation

// game/pedalzones.js: the bottom row as one control surface. A thumb slides from one pedal onto
// the next without lifting, so what a pedal answers to is a zone grown out from its rectangle, cut
// off half way to its neighbour less a dead band, and kept for `PEDAL_SLOP` past its edge.
// main.js imports `pedalZones` as `growPedalZones` and measures with `--pedal-reach` 20 and
// `--pedal-deadband` 8 (L7155).

/// How far outside its zone a finger still holds the pedal it is on, px.
let PEDAL_SLOP = 16.0

struct PedalRect { var left: Double, right: Double, top: Double, bottom: Double }

/// Each pedal's zone: its rectangle (nil for a pedal not on screen) grown by `reach`, then held
/// back from any neighbour beside or below it to the midline less half the `deadband`.
func pedalZones(_ rects: [PedalRect?], _ reach: Double, _ deadband: Double) -> [PedalRect?] {
    var zones: [PedalRect?] = rects.map { r in
        r.map { PedalRect(left: $0.left - reach, right: $0.right + reach, top: $0.top - reach, bottom: $0.bottom + reach) }
    }
    let live = rects.indices.filter { rects[$0] != nil }
    for a in live {
        for b in live {
            let ra = rects[a]!
            let rb = rects[b]!
            let sideBySide = ra.right <= rb.left && ra.bottom > rb.top && rb.bottom > ra.top
            let stacked = ra.bottom <= rb.top && ra.right > rb.left && rb.right > ra.left
            if sideBySide {
                let mid = (ra.right + rb.left) / 2
                zones[a]!.right = max(ra.right, min(zones[a]!.right, mid - deadband / 2))
                zones[b]!.left = min(rb.left, max(zones[b]!.left, mid + deadband / 2))
            } else if stacked {
                let mid = (ra.bottom + rb.top) / 2
                zones[a]!.bottom = max(ra.bottom, min(zones[a]!.bottom, mid - deadband / 2))
                zones[b]!.top = min(rb.top, max(zones[b]!.top, mid + deadband / 2))
            }
        }
    }
    return zones
}
/// main.js's name for it.
func growPedalZones(_ rects: [PedalRect?], _ reach: Double, _ deadband: Double) -> [PedalRect?] { pedalZones(rects, reach, deadband) }

/// The first zone holding the point, or -1.
func zoneAt(_ zones: [PedalRect?], _ x: Double, _ y: Double) -> Int {
    zones.firstIndex { z in z != nil && x >= z!.left && x <= z!.right && y >= z!.top && y <= z!.bottom } ?? -1
}
func zoneDistance(_ zone: PedalRect, _ x: Double, _ y: Double) -> Double {
    jsHypot(max(zone.left - x, 0, x - zone.right), max(zone.top - y, 0, y - zone.bottom))
}
/// Which pedal a finger that has moved to (`x`, `y`) is on: the zone it is in, else the one it was
/// on if it is still within `PEDAL_SLOP` of it, else none (-1).
func pedalAfterMove(_ zones: [PedalRect?], _ current: Int, _ x: Double, _ y: Double) -> Int {
    let inside = zoneAt(zones, x, y)
    if inside >= 0 { return inside }
    if current >= 0, current < zones.count, let z = zones[current], zoneDistance(z, x, y) <= PEDAL_SLOP { return current }
    return -1
}
