import Foundation

// game/sightline.js: can the camera see a mark on the ground?
//
// The view never rotates and the projection is orthographic, so what hides what is a fact about
// the city: settled once, as a height field of everything permanent, and asked by the boards when
// they place a marker (`cornerSeen` in Fares.swift). A height field and not a raycast for a
// measured reason: 324 rays through the merged city is 527 ms. Its rasterisation rounds occluders
// *up*, so its only possible error is losing a junction rather than hiding a marker.
//
// `buildHeightField` rasterises built meshes, which the port does not have: the field is baked by
// tools/farestate.mjs from the running game (Data/fares.json) and installed with `setHeightField`.

private let CELL = 0.5
private let START_OFFSET = 0.5
// VIEW_DIR as three computes it (`new Vector3(1, 0.92, 1).normalize()` multiplies by 1/length),
// so the march below steps through the same doubles the web's does.
private let VIEW_INV = 1 / (1.0 * 1.0 + 0.92 * 0.92 + 1.0 * 1.0).squareRoot()
private let VIEW_X = 1.0 * VIEW_INV
private let VIEW_Y = 0.92 * VIEW_INV
private let VIEW_Z = 1.0 * VIEW_INV
private let RISE = VIEW_Y / VIEW_X

struct HeightField {
    let x0: Double, z0: Double
    let nx: Int, nz: Int
    let cell: Double
    let heights: [Float]        // `ci * nz + cj`: rows along x, columns along z
}

enum Sightline {
    /// city/buildings.js SKYLINE_CEILING (set from Data/fares.json): a ray above it has cleared the city.
    static var CEILING = 20.5
    private(set) static var field: HeightField? = nil
    static func setHeightField(_ f: HeightField?) { field = f }
    static func clearCityOccluders() { field = nil }

    static func fieldHeight(_ f: HeightField?, _ x: Double, _ z: Double) -> Double {
        guard let f else { return 0 }
        let ci = Int(((x - f.x0) / f.cell).rounded(.down))
        let cj = Int(((z - f.z0) / f.cell).rounded(.down))
        if ci < 0 || cj < 0 || ci >= f.nx || cj >= f.nz { return 0 }
        return Double(f.heights[ci * f.nz + cj])
    }
    static func heightAt(_ x: Double, _ z: Double) -> Double { fieldHeight(field, x, z) }

    /// Is the straight line on the ground from a to b clear of anything taller than `y`?
    static func groundLineClear(_ ax: Double, _ az: Double, _ bx: Double, _ bz: Double, _ y: Double) -> Bool {
        if field == nil { return true }
        let len = hypot(bx - ax, bz - az)
        let steps = Int((len / (CELL / 2)).rounded(.up))
        var k = 1
        while k < steps {
            let u = Double(k) / Double(steps)
            if heightAt(ax + (bx - ax) * u, az + (bz - az) * u) > y { return false }
            k += 1
        }
        return true
    }

    /// March from the point toward the camera through the field's cells; clear when the ray leaves
    /// the field or climbs over the ceiling before any cell stands above it.
    static func sightlineClear(_ x: Double, _ y: Double, _ z: Double) -> Bool {
        guard let field else { return true }
        let cx = x + VIEW_X * START_OFFSET
        let cz = z + VIEW_Z * START_OFFSET
        let cy = y + VIEW_Y * START_OFFSET
        let x0 = field.x0, z0 = field.z0, nx = field.nx, nz = field.nz
        var ci = Int(((cx - x0) / CELL).rounded(.down))
        var cj = Int(((cz - z0) / CELL).rounded(.down))
        var tx = x0 + Double(ci + 1) * CELL - cx
        var tz = z0 + Double(cj + 1) * CELL - cz
        var travelled = 0.0
        for _ in 0..<512 {
            let advance = min(tx, tz)
            travelled += advance
            tx -= advance
            tz -= advance
            if tx <= 1e-9 { ci += 1; tx = CELL }
            if tz <= 1e-9 { cj += 1; tz = CELL }
            if ci >= nx || cj >= nz { return true }
            let rayY = cy + travelled * RISE
            if rayY > CEILING { return true }
            if ci < 0 || cj < 0 { continue }
            if Double(field.heights[ci * nz + cj]) > rayY { return false }
        }
        return true
    }
}
