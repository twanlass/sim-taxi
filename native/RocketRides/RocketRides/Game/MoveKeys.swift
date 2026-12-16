import Foundation

// The key rows of the New Move cards: driftclip.js, overtakeclip.js and uturnclip.js `clipKeys(t)`
// and their timings. The keys press off the clip's clock (Game/MoveClip.swift), or on NewMove's idle
// loop (`IDLE_KEYS_LOOP`) when a clip cannot be made, as the web's do.
enum MoveKeys {
    // driftclip.js L25-31.
    static let DRIFT_BOOST_ON = 0.5, DRIFT_TAP = 1.2, DRIFT_TAP_LEN = 0.13, DRIFT_KICK_ON = 1.6, DRIFT_KEYS_OFF = 2.7
    static func drift(_ t: Double) -> [String: MoveKeyState] {
        let on = t < DRIFT_KEYS_OFF
        return [
            "boost": .init(lit: on && t >= DRIFT_BOOST_ON, down: t >= DRIFT_BOOST_ON && t < DRIFT_TAP),
            "brake": .init(lit: on && t >= DRIFT_TAP, down: t >= DRIFT_TAP && t < DRIFT_TAP + DRIFT_TAP_LEN),
            "kick": .init(lit: on && t >= DRIFT_KICK_ON, down: on && t >= DRIFT_KICK_ON),
        ]
    }

    // overtakeclip.js L36-40.
    static let OVERTAKE_BLIP_OFF = 1.55, OVERTAKE_BLIP_ON = 1.7, OVERTAKE_KEYS_OFF = 2.5
    static func overtake(_ t: Double) -> [String: MoveKeyState] {
        let on = t < OVERTAKE_KEYS_OFF
        func fill(_ down: Bool, _ a: Double, _ b: Double) -> Double { down ? min(1, max(0, (t - a) / (b - a))) : 0 }
        let boostDown = t < OVERTAKE_BLIP_OFF
        let blipDown = on && t >= OVERTAKE_BLIP_ON
        return [
            "boost": .init(lit: on, down: boostDown, hold: fill(boostDown, 0, OVERTAKE_BLIP_OFF)),
            "blip": .init(lit: blipDown, down: blipDown, hold: fill(blipDown, OVERTAKE_BLIP_ON, OVERTAKE_KEYS_OFF)),
        ]
    }

    // uturnclip.js L31-41.
    static let UTURN_BOOST_ON = 0.5, UTURN_BOOST_OFF = 1.3, UTURN_TAP_1 = 1.4, UTURN_TAP_2 = 1.7, UTURN_TAP_LEN = 0.13, UTURN_KEYS_OFF = 4.2
    static func uturn(_ t: Double) -> [String: MoveKeyState] {
        let on = t < UTURN_KEYS_OFF
        return [
            "boost": .init(lit: on && t >= UTURN_BOOST_ON, down: t >= UTURN_BOOST_ON && t < UTURN_BOOST_OFF),
            "brake1": .init(lit: on && t >= UTURN_TAP_1, down: t >= UTURN_TAP_1 && t < UTURN_TAP_1 + UTURN_TAP_LEN),
            "brake2": .init(lit: on && t >= UTURN_TAP_2, down: t >= UTURN_TAP_2 && t < UTURN_TAP_2 + UTURN_TAP_LEN),
        ]
    }

    /// `LANDS_AT`: when each clip's game would land its combo (driftclip.js: the exit kick; overtakeclip.js:
    /// the blip back on; uturnclip.js: the second tap, which starts the spin).
    static let DRIFT_LANDS_AT = DRIFT_KICK_ON, OVERTAKE_LANDS_AT = OVERTAKE_BLIP_ON, UTURN_LANDS_AT = UTURN_TAP_2

    /// main.js `moves` (L8669), in teaching order, without their clips.
    /// `makeClip(key)` films the move in the city (Game/MoveClipWire.swift); nil, or a clip it cannot
    /// make, leaves the card its keys on NewMove's idle loop.
    static func cards(makeClip: ((String) -> () -> MoveClip?)? = nil) -> [MoveCard] {
        let keys: [String: (Double) -> [String: MoveKeyState]] = ["drift": drift, "overtake": overtake, "uturn": uturn]
        // main.js `combo: { ...comboValue(key), at: LANDS_AT }`: the word and the step the card's
        // meter rolls on, at the clip second the game would land it.
        let lands: [String: Double] = ["drift": DRIFT_LANDS_AT, "overtake": OVERTAKE_LANDS_AT, "uturn": UTURN_LANDS_AT]
        return NewMove.MOVES.map { m in
            let combo = comboValue(m.key).flatMap { v in lands[m.key].map { (label: v.label, step: v.step, at: $0) } }
            return MoveCard(key: m.key, def: m.def, seen: SeenFlag(key: m.def.seenKey), clipKeys: keys[m.key] ?? { _ in [:] },
                            combo: combo, makeClip: makeClip?(m.key) ?? { nil })
        }
    }
}
