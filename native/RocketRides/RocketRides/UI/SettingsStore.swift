// src/game/settings.js: the player's settings, one JSON object under one key, cleaned on the way in
// and written whole on every change. The web keeps it in localStorage; here the same key and the
// same JSON text live in UserDefaults (`KeyValueStore`), so the two read alike. Foundation only.
// Named GameSettings because Render/ already has a `Settings` (the launch arguments).
import Foundation

/// localStorage's three calls, so the stores port as they are written.
protocol KeyValueStore: AnyObject {
    func getItem(_ key: String) -> String?
    func setItem(_ key: String, _ value: String)
    func removeItem(_ key: String)
}

final class DefaultsStore: KeyValueStore {
    static let shared = DefaultsStore()
    private let defaults: UserDefaults
    init(_ defaults: UserDefaults = .standard) { self.defaults = defaults }
    func getItem(_ key: String) -> String? { defaults.string(forKey: key) }
    func setItem(_ key: String, _ value: String) { defaults.set(value, forKey: key) }
    func removeItem(_ key: String) { defaults.removeObject(forKey: key) }
}

final class MemoryStore: KeyValueStore {
    private var items: [String: String] = [:]
    func getItem(_ key: String) -> String? { items[key] }
    func setItem(_ key: String, _ value: String) { items[key] = value }
    func removeItem(_ key: String) { items[key] = nil }
}

let SETTINGS_KEY = "simTaxi.settings"
/// sfx.js `MUTE_KEY`: the Sound row's switch, '1' when muted.
let MUTE_KEY = "simTaxi.muted"

struct GameSettingsValues: Equatable, Codable {
    var music = 1.0
    var effects = 1.0
    var tips = true
    /// Tell the dispatch backstory on every Play rather than once per device.
    var introAlways = false
    var haptics = true
    /// One of `QUALITIES`. Regular by default: it is the one that keeps a phone cool.
    var quality = "regular"
    /// MSAA. Off by default; takes effect at the next launch.
    var antialias = false
    /// One of `GAME_MODES` (difficulty.js `MODES`).
    var difficulty = "easy"
    /// Joystick mode: free driving on a stick. On by default since 2026-12-06; only a value stored
    /// beside `joystickPicked` is a choice.
    var joystick = true
    var joystickPicked = false
    var driveButton = false
    var fastWeather = false
    var bigCity = false
}

struct GameQuality: Equatable {
    var label: String
    var resolution: Double
    var frameRate: Int
}

/// settings.js `QUALITIES`, in the order the Quality row lists them.
let QUALITIES: [(key: String, value: GameQuality)] = [
    ("ultra", GameQuality(label: "Ultra", resolution: 3, frameRate: 60)),
    ("regular", GameQuality(label: "Regular", resolution: 2, frameRate: 30)),
]
/// difficulty.js `MODES`: the keys and labels the Difficulty row lists (the tuning is the game's).
let GAME_MODES: [(key: String, label: String)] = [("easy", "Easy"), ("regular", "Regular"), ("hard", "Hard")]

func qualityOf(_ values: GameSettingsValues) -> GameQuality {
    (QUALITIES.first { $0.key == values.quality } ?? QUALITIES.first { $0.key == GameSettingsValues().quality }!).value
}

/// `cleanSettings`: anything missing or of the wrong type falls back to its default.
func cleanSettings(_ raw: Any?) -> GameSettingsValues {
    let src = raw as? [String: Any] ?? [:]
    let d = GameSettingsValues()
    func isBool(_ v: Any?) -> Bool? {
        guard let n = v as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return nil }
        return n.boolValue
    }
    func unit(_ v: Any?, _ fallback: Double) -> Double {
        guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return fallback }
        return min(1, max(0, n.doubleValue))
    }
    var out = GameSettingsValues()
    out.music = unit(src["music"], d.music)
    out.effects = unit(src["effects"], d.effects)
    out.tips = isBool(src["tips"]) ?? d.tips
    out.introAlways = isBool(src["introAlways"]) ?? d.introAlways
    out.haptics = isBool(src["haptics"]) ?? d.haptics
    out.antialias = isBool(src["antialias"]) ?? d.antialias
    // A stored `resolution`/`frameRate` from before the toggle is dropped: the toggle starts fresh.
    if let q = src["quality"] as? String, QUALITIES.contains(where: { $0.key == q }) { out.quality = q } else { out.quality = d.quality }
    if let m = src["difficulty"] as? String, GAME_MODES.contains(where: { $0.key == m }) { out.difficulty = m } else { out.difficulty = d.difficulty }
    let picked = isBool(src["joystickPicked"]) == true
    out.joystick = picked ? (isBool(src["joystick"]) ?? d.joystick) : d.joystick
    out.joystickPicked = picked
    out.driveButton = isBool(src["driveButton"]) ?? d.driveButton
    out.fastWeather = isBool(src["fastWeather"]) ?? d.fastWeather
    out.bigCity = isBool(src["bigCity"]) ?? d.bigCity
    return out
}

/// `createSettings`.
final class GameSettings {
    /// The app's one store.
    static let shared = GameSettings()

    private let storage: KeyValueStore?
    private var values: GameSettingsValues
    private let launch: GameSettingsValues
    private var listeners: [(GameSettingsValues) -> Void] = []

    init(storage: KeyValueStore? = DefaultsStore.shared) {
        self.storage = storage
        var parsed: Any?
        if let raw = storage?.getItem(SETTINGS_KEY), let data = raw.data(using: .utf8) {
            parsed = try? JSONSerialization.jsonObject(with: data)
        }
        values = cleanSettings(parsed)
        launch = values
    }

    func get() -> GameSettingsValues { values }
    /// The settings as they stood when the app launched.
    func atLaunch() -> GameSettingsValues { launch }

    /// Change `values` through `edit`, clean it, persist it, and tell whoever is listening.
    @discardableResult
    func set(_ edit: (inout GameSettingsValues) -> Void) -> GameSettingsValues {
        var next = values
        edit(&next)
        if let data = try? JSONEncoder().encode(next), let obj = try? JSONSerialization.jsonObject(with: data) {
            values = cleanSettings(obj)
        }
        if let data = try? JSONEncoder().encode(values), let text = String(data: data, encoding: .utf8) {
            storage?.setItem(SETTINGS_KEY, text)
        }
        for fn in listeners { fn(values) }
        return values
    }

    func onChange(_ fn: @escaping (GameSettingsValues) -> Void) { listeners.append(fn) }

    /// sfx.js `readMuted` / `writeMuted`, the Sound switch.
    func soundOn() -> Bool { storage?.getItem(MUTE_KEY) != "1" }
    func setSound(_ on: Bool) { storage?.setItem(MUTE_KEY, on ? "0" : "1") }
}
