import Foundation

// game/locostash.js: the Loco Mode tuning, remembered between loads. A tuning tool's save (the web's
// debug panel writes it); the game reads it once at boot and lays it over the shipped numbers.

enum LocoStash {
    static let KEY = "simtaxi.loco.v1"
    static let KEYS = ["kick", "speed", "accel", "overdriveSpeed", "overdriveAccel", "brake",
                       "sway", "swayWave", "chop", "chopWave", "fade"]
    // The two that may honestly be zero: an amplitude of none. Every other is a rate or a length.
    static let ZEROABLE: Set<String> = ["sway", "chop"]

    /// The usable part of a stored tuning, in `KEYS` order, or nil when there is none.
    static func sanitise(_ raw: JSValue?) -> [(key: String, value: Double)]? {
        guard let raw, raw.isObject else { return nil }
        var out: [(key: String, value: Double)] = []
        for key in KEYS {
            let v = raw[key]
            let value = v == .undefined ? Double.nan : v.toNumber
            if !value.isFinite { continue }
            if value > 0 || (value == 0 && ZEROABLE.contains(key)) { out.append((key, value)) }
        }
        return out.isEmpty ? nil : out
    }

    static func toJSON(_ tuning: [(key: String, value: Double)]) -> JSValue {
        .object(tuning.map { JSMember(key: $0.key, value: .number($0.value)) })
    }

    static func loadLocoTuning(_ store: Store? = Progress.pageStore) -> [(key: String, value: Double)]? {
        guard let text = store?.getItem(KEY), !text.isEmpty else { return nil }
        guard let parsed = JS.parse(text) else { return nil }
        return sanitise(parsed)
    }

    @discardableResult
    static func saveLocoTuning(_ tuning: JSValue, _ store: Store? = Progress.pageStore) -> Bool {
        guard let clean = sanitise(tuning) else { return false }
        store?.setItem(KEY, JS.stringify(toJSON(clean)))
        return true
    }

    @discardableResult
    static func clearLocoTuning(_ store: Store? = Progress.pageStore) -> Bool {
        store?.removeItem(KEY)
        return true
    }
}
