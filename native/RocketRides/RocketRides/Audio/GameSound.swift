import Foundation

// The game's sound, wired: main.js's sfx calls for what the app runs today (docs/native.md, slice 6).
// `Game` knows nothing of audio (the Mac trace tools compile Game/ without Audio/), so this hangs off
// its hooks: `onTick` for the per-step frame (L9603-9614), `onTaxiFx` for the trail's sounds and
// buzzes (L7375-7682) and the fare events (L9941-10060).
final class GameSound {
    let sound: AppAudio
    private weak var game: Game?

    init?(game: Game) {
        guard let sound = AppAudio() else { return nil }
        self.sound = sound
        self.game = game
        sound.goOnAir()                         // Play (L8531): the station and the dash radio start
        game.onTick = { [weak self] dt in self?.frame(dt) }
        game.onTaxiFx = { [weak self] e in self?.sound.taxiFx(e) }
    }

    /// main.js L9460 and L9603-9614.
    private func frame(_ dt: Double) {
        guard let game else { return }
        let taxi = game.traffic.taxi
        sound.openDashIfDue(openingBusy: game.openingBusy)
        var f = GameAudio.Frame()
        f.taxi = SfxTaxi(v: taxi.v, crashed: taxi.crashed, air: taxi.hopFrom != nil,
                         signalHand: taxi.signalHand.flatMap { $0 == .straight ? nil : $0.rawValue }, boost: taxi.boost)
        f.taxiX = taxi.x
        f.taxiZ = taxi.z
        f.top = boostCruise()
        f.holding = game.boost.isEngaged() && !game.boost.isCoolingDown()
        f.over = game.fares?.state.gameOver ?? false
        f.sirens = game.traffic.cars.filter { $0.siren && !$0.crashed }.map { (x: $0.x, z: $0.z) }
        f.city.openingPhase = game.opening?.phase()
        // LOOK: the ambient beds' places (works, court, gulls, the L, rain) and the city's one-shots
        // (flocks, bridge, flyover, chopper) are read off systems not yet handed to the sound.
        sound.frame(dt, f)
    }

    /// The fare loop's sounds (main.js L9953 board, L9999 delivered).
    func fareEvent(_ e: FareEvent) {
        switch e.type {
        case "pickup": sound.event(.board)
        case "delivered": sound.event(.delivered)
        default: break
        }
    }

    /// Play again (L8943).
    func newRun() { sound.newRun() }
}
