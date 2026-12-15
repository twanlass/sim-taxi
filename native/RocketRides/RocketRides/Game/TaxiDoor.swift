import Foundation

// game/taxidoor.js: the taxi's rear door for a rider climbing in. It swings open as the figure
// reaches the flank (OPEN_FROM..OPEN_TO of the boarding run), then slams behind them with a small
// rebound. The side is the one the fare loop latched (`fare.boardingSide`), so the door and the
// figure going through it always agree.

private let OPEN_FROM = 0.4
private let OPEN_TO = 0.68
private let OPEN_ANGLE = 1.15
private let CLOSE_TIME = 0.16
private let REBOUND = 0.12
private let REBOUND_TIME = 0.12

final class TaxiDoor {
    /// `traffic.setTaxiDoor(side, angle)` on the web: which flank (-1 / 1) and how far open, radians.
    private let setDoor: (Double, Double) -> Void
    private var fare: Fare? = nil
    private(set) var side = 0.0
    private(set) var angle = 0.0
    private var closing = -1.0
    private var closeFrom = 0.0
    init(setDoor: @escaping (Double, Double) -> Void) { self.setDoor = setDoor }

    /// `boarding` is main.js's `fares.state.fares.find((f) => f.boarding !== undefined)`.
    func update(_ dt: Double, _ boarding: Fare?) {
        if let boarding, let at = boarding.boarding {
            let p = at / BOARD_SECONDS
            if boarding !== fare {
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
