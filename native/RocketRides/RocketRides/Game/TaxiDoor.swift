import Foundation

// game/taxidoor.js: the rear door's swing while a rider boards. Open over the middle of the
// boarding, pulled shut from wherever it was, with a small rebound off the latch.

private let OPEN_FROM = 0.4
private let OPEN_TO = 0.68
private let OPEN_ANGLE = 1.15
private let CLOSE_TIME = 0.16
private let REBOUND = 0.12
private let REBOUND_TIME = 0.12

final class TaxiDoor {
    /// geometry/taxi.js `setDoor(side, angle)` (sim/traffic.js `setTaxiDoor`): which flank's rear
    /// door (1 or -1) and its hinge angle, radians.
    let setDoor: (Double, Double) -> Void
    private var fare: Fare? = nil
    private(set) var side = 0.0
    private(set) var angle = 0.0
    private var closing = -1.0
    private var closeFrom = 0.0

    init(setDoor: @escaping (Double, Double) -> Void) { self.setDoor = setDoor }

    /// `boarding`: the fare with `boarding !== undefined`, or nil (main.js L9643).
    func update(_ dt: Double, _ boarding: Fare?) {
        if let boarding, let at = boarding.boarding {
            let p = at / BOARD_SECONDS
            if boarding !== fare {
                // Not yet at the door: finish closing behind the last rider first.
                if p < OPEN_FROM {
                    tick(dt)
                    return
                }
                fare = boarding
                side = boarding.boardingSide ?? 1
                closing = -1
            }
            let u = min(1, (p - OPEN_FROM) / (OPEN_TO - OPEN_FROM))
            angle = OPEN_ANGLE * (1 - (1 - u) * (1 - u))
            setDoor(side, angle)
            return
        }
        tick(dt)
    }
    private func tick(_ dt: Double) {
        if fare == nil { return }
        if closing < 0 {
            closing = 0
            closeFrom = angle
        }
        closing += dt
        if closing < CLOSE_TIME {
            let u = closing / CLOSE_TIME
            angle = closeFrom * (1 - u * u)
        } else if closing < CLOSE_TIME + REBOUND_TIME {
            angle = REBOUND * sin(Double.pi * (closing - CLOSE_TIME) / REBOUND_TIME)
        } else {
            fare = nil
            angle = 0
        }
        setDoor(side, angle)
    }
}
