import Foundation

// The burger hat (shop part `burger`): game/burgerhat.js and main.js `tickBurgerHat`. Bought at the burger drive-through's
// window, it lands on the roof as the taxi gets out from under the awning. It does nothing, and the garage never sells it.

private let FALL = 0.34, HIGH = 2.6, BOUNCE = 0.3, BOUNCES = 0.26
/// How near the lot's way out the taxi is when it drops: clear of the awning.
private let HAT_CLEAR = 2.2
/// How far over its place the hat is, `t` seconds after it was let go: down, one bounce, and still.
func hatDrop(_ t: Double) -> Double {
    if t < FALL { return HIGH * (1 - (t / FALL) * (t / FALL)) }
    let k = (t - FALL) / BOUNCES
    return k < 1 ? BOUNCE * 4 * k * (1 - k) : 0
}

final class BurgerHat {
    private var due = false
    private var fall = FALL + BOUNCES
    /// How far over the roof it is drawn.
    private(set) var up = 0.0
    /// It has been paid for.
    func bought() { due = true }
    /// `inLot`: the lot still has the taxi. `toExit`: how far it is from the lot's way out. True on the frame the hat goes on.
    func update(_ dt: Double, inLot: Bool, toExit: Double) -> Bool {
        var on = false
        if due {
            if inLot && toExit > HAT_CLEAR { return false }
            due = false
            fall = 0
            on = true
        } else if fall >= FALL + BOUNCES { return false } else { fall += dt }
        up = hatDrop(fall)
        return on
    }
    func reset() { due = false; fall = FALL + BOUNCES; up = 0 }
}
