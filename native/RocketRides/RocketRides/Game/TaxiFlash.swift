import Foundation

// main.js `flashTaxi()` and the frame loop's `taxiFlashAge` block (L1691, L10230): the taxi's
// flourish, on the select pop's own envelope (game/selectpop.js `popHighlight`), so a package
// landing in the car, or a tap on the car, reads as the same kind of acknowledgement a tapped rider
// gets. `level` is what `traffic.setTaxiHighlight` is handed (0...0.944), and `TaxiMesh.setHighlight`
// turns it into the white emissive lift geometry/taxi.js puts on the car.
//
// The web fires it from four places: a package collected (the courier's `'pickup'`), a tap on the
// taxi (with the horn), and the two camera rides home (`panToTaxi`'s landing, and the peek after an
// edge arrow's pick, `rideHomeAfterPick`). The app has the first two; the camera's return and the
// arrow's look-out are not ported, and whoever ports them calls `flash()` where main.js does.
//
// Sim time, as the web's: `dt` is the frame's, after the slow motion.
final class TaxiFlash {
    /// Seconds since the flash, or nil when none is running.
    private(set) var age: Double? = nil
    /// This frame's highlight, 0 at rest.
    private(set) var level = 0.0

    /// `flashTaxi()`: (re)start the flourish from its first frame.
    func flash() { age = 0 }

    /// The run reset (L8864): `setTaxiHighlight(0)`, `taxiFlashAge = null`.
    func off() { level = 0; age = nil }

    /// L10230-10238: written every frame while it runs, so the frame it retires is the one that puts
    /// the car back. `popHighlight` is already clamped at zero on the way out.
    func update(_ dt: Double) {
        guard let a = age else { return }
        if a >= POP_TIME {
            level = 0
            age = nil
        } else {
            level = popHighlight(a)
            age = a + dt
        }
    }
}
