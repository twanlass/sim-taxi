import Foundation

// game/settings.js: the player's own settings, saved to the store. Two volumes, the tutorial
// switch, the picture quality, and the rows the debug settings add.
//
// Plain data and one event; nothing here knows about the sound or the tutorial. The title screen
// writes to it, and whoever cares subscribes. A store that throws or is missing must never cost the
// player the game, so every read and write falls back to the defaults.
//
// The type is `GameSettings` because the renderer already owns `Settings` (its launch arguments).

struct SettingsValues: Equatable {
    var music = 1.0
    var effects = 1.0
    var tips = true
    // Tell the dispatch backstory on every Play rather than once per device (Backstory.swift).
    var introAlways = false
    // The phone's Taptic Engine.
    var haptics = true
    // One of `QUALITIES`. Regular by default on the web: it is the one that keeps a phone cool. The
    // app's default is Ultra (Render/RenderQuality.swift `useAppDefaults`, Tyler 2026-12-16).
    var quality = "regular"
    // MSAA. Off by default (Tyler, 2026-10-26). Takes effect at the next launch, not live.
    var antialias = false
    // One of Difficulty.MODES. Easy by default: the curve the game shipped with.
    var difficulty = "easy"
    // Joystick mode. On by default since 2026-12-06. Only a value stored beside `joystickPicked`
    // (set by the row) is a choice; the rest start on the new default.
    var joystick = true
    var joystickPicked = false
    // The Drive panel's button, a tuning tool. Off by default.
    var driveButton = false
    // Fast weather: an Arcade run's weather clock at `FAST` times. A debug row, live.
    var fastWeather = false
    // The big city (`?city=big`). Not ported; kept so the saved object round-trips.
    var bigCity = false
    /// Everything at the garage for $1, for testing (a hidden row). Such a run is never ranked.
    var dollarStore = false
    /// How the touch stick is held (one of `STICKS`), or nil for nobody's choice: the first of them.
    var stick: String? = nil
    /// A flick with a slower car ahead is a whole pass (FreeDrive.swift `passAssist`). Live.
    var passAssist = true
    /// Xmas mode: the holiday dressing on or off whatever the month (Holiday.swift), or nil for the calendar's.
    var xmas: Bool? = nil
}

struct Quality: Equatable {
    var label: String
    var resolution: Double
    var frameRate: Double
}

final class GameSettings {
    static let SETTINGS_KEY = "simTaxi.settings"
    /// The web's defaults. A `var` for one reason: the app's Quality default is Ultra, set from
    /// outside before the store is read (Render/RenderQuality.swift `useAppDefaults`); the trace
    /// tools leave it alone, so this module still answers as settings.js does.
    static var DEFAULT_SETTINGS = SettingsValues()

    /// The two picture qualities, each a resolution and a frame rate that go together.
    static let QUALITIES: [(key: String, value: Quality)] = [
        ("ultra", Quality(label: "Ultra", resolution: 3, frameRate: 60)),
        ("regular", Quality(label: "Regular", resolution: 2, frameRate: 30)),
    ]
    /// The difficulty row's legal values: `Object.hasOwn(MODES, x)` in game/difficulty.js.
    static let DIFFICULTIES = ["easy", "regular", "hard"]
    /// The Stick row's: `StickMode`'s names (Joystick.swift), spelled here so the store's trace tools do
    /// without the stick.
    static let STICKS = ["float", "follow", "classic"]

    /// The quality a settings object asks for.
    static func qualityOf(_ values: SettingsValues) -> Quality {
        QUALITIES.first { $0.key == values.quality }?.value ?? QUALITIES.first { $0.key == DEFAULT_SETTINGS.quality }!.value
    }

    private static func unit(_ v: JSValue, _ fallback: Double) -> Double {
        if case .number(let n) = v, n.isFinite { return min(1, max(0, n)) }
        return fallback
    }

    /// A stored blob, checked field by field. Anything missing or mistyped takes its default.
    static func cleanSettings(_ raw: JSValue?) -> SettingsValues {
        let src: JSValue = (raw?.isObject ?? false) ? raw! : .object([])
        let d = DEFAULT_SETTINGS
        let picked = src["joystickPicked"].boolValue == true
        return SettingsValues(
            music: unit(src["music"], d.music),
            effects: unit(src["effects"], d.effects),
            tips: src["tips"].boolValue ?? d.tips,
            introAlways: src["introAlways"].boolValue ?? d.introAlways,
            haptics: src["haptics"].boolValue ?? d.haptics,
            // A stored `resolution`/`frameRate` from before the toggle is dropped: the toggle starts fresh.
            quality: src["quality"].stringValue.flatMap { q in QUALITIES.contains { $0.key == q } ? q : nil } ?? d.quality,
            antialias: src["antialias"].boolValue ?? d.antialias,
            difficulty: src["difficulty"].stringValue.flatMap { DIFFICULTIES.contains($0) ? $0 : nil } ?? d.difficulty,
            joystick: picked ? (src["joystick"].boolValue ?? d.joystick) : d.joystick,
            joystickPicked: picked,
            driveButton: src["driveButton"].boolValue ?? d.driveButton,
            fastWeather: src["fastWeather"].boolValue ?? d.fastWeather,
            bigCity: src["bigCity"].boolValue ?? d.bigCity,
            dollarStore: src["dollarStore"].boolValue ?? d.dollarStore,
            stick: src["stick"].stringValue.flatMap { STICKS.contains($0) ? $0 : nil } ?? d.stick,
            passAssist: src["passAssist"].boolValue ?? d.passAssist,
            xmas: src["xmas"].boolValue ?? d.xmas)
    }

    /// The saved object, in `cleanSettings`'s key order (what `JSON.stringify(values)` writes).
    static func toJSON(_ v: SettingsValues) -> JSValue {
        .object([
            JSMember(key: "music", value: .number(v.music)), JSMember(key: "effects", value: .number(v.effects)),
            JSMember(key: "tips", value: .bool(v.tips)), JSMember(key: "introAlways", value: .bool(v.introAlways)),
            JSMember(key: "haptics", value: .bool(v.haptics)), JSMember(key: "antialias", value: .bool(v.antialias)),
            JSMember(key: "quality", value: .string(v.quality)), JSMember(key: "difficulty", value: .string(v.difficulty)),
            JSMember(key: "joystick", value: .bool(v.joystick)), JSMember(key: "joystickPicked", value: .bool(v.joystickPicked)),
            JSMember(key: "driveButton", value: .bool(v.driveButton)), JSMember(key: "fastWeather", value: .bool(v.fastWeather)),
            JSMember(key: "bigCity", value: .bool(v.bigCity)), JSMember(key: "dollarStore", value: .bool(v.dollarStore)),
            JSMember(key: "stick", value: v.stick.map { .string($0) } ?? .null),
            JSMember(key: "passAssist", value: .bool(v.passAssist)),
            JSMember(key: "xmas", value: v.xmas.map { .bool($0) } ?? .null),
        ])
    }

    private let storage: StoreArg
    private var values: SettingsValues
    private let launch: SettingsValues
    private var listeners: [(id: Int, fn: (SettingsValues) -> Void)] = []
    private var nextListener = 0

    /// `createSettings({ storage })`.
    init(storage: StoreArg = .page) {
        self.storage = storage
        let store: Store? = { if case .given(let s) = storage { return s }; return Progress.pageStore }()
        if let raw = store?.getItem(GameSettings.SETTINGS_KEY), !raw.isEmpty {
            // A blob that does not parse is a throw on the web: the defaults.
            values = JS.parse(raw).map { GameSettings.cleanSettings($0) } ?? GameSettings.cleanSettings(nil)
        } else {
            values = GameSettings.cleanSettings(nil)
        }
        // What the page booted with: for a row that only takes effect at the next launch.
        launch = values
    }
    private func store() -> Store? { if case .given(let s) = storage { return s }; return Progress.pageStore }

    func get() -> SettingsValues { values }
    /// The settings as they stood when the app launched.
    func atLaunch() -> SettingsValues { launch }

    /// Merge a change, clean it, persist it, and tell whoever is listening. The web merges a
    /// partial object; here the caller edits a copy. It goes back through `cleanSettings`, so the
    /// same rules hold (a `joystick` set without `joystickPicked` does not stick).
    @discardableResult
    func set(_ change: (inout SettingsValues) -> Void) -> SettingsValues {
        var next = values
        change(&next)
        values = GameSettings.cleanSettings(GameSettings.toJSON(next))
        store()?.setItem(GameSettings.SETTINGS_KEY, JS.stringify(GameSettings.toJSON(values)))
        for l in listeners { l.fn(values) }
        return values
    }

    /// sfx.js `readMuted` / `writeMuted`: the Sound row's switch, its own key ('1' when muted).
    static let MUTE_KEY = "simTaxi.muted"
    func soundOn() -> Bool { store()?.getItem(GameSettings.MUTE_KEY) != "1" }
    func setSound(_ on: Bool) { store()?.setItem(GameSettings.MUTE_KEY, on ? "0" : "1") }

    /// The Ink row (Render/Ink.swift): a key of its own, from before the web's blob had an `ink`.
    static let INK_KEY = "simTaxi.ink"
    func inkLook() -> String? { store()?.getItem(GameSettings.INK_KEY) }
    func setInkLook(_ key: String) { store()?.setItem(GameSettings.INK_KEY, key) }

    /// The Drop-off path row (Game/RouteLine.swift `DropPath`): a key of its own, as Ink's is.
    // `simTaxi.dropPath` until the torn paper: a phone that had stepped the row would never have shown the new default.
    static let DROP_PATH_KEY = "simTaxi.pathStyle"
    func dropPath() -> String? { store()?.getItem(GameSettings.DROP_PATH_KEY) }
    func setDropPath(_ key: String) { store()?.setItem(GameSettings.DROP_PATH_KEY, key) }

    #if os(tvOS)
    /// The TV's Scanlines row: a key of its own, since the web's settings blob has no such row.
    static let SCANLINES_KEY = "simTaxi.scanlines"
    func scanlines() -> Bool { store()?.getItem(GameSettings.SCANLINES_KEY) != "0" }
    func setScanlines(_ on: Bool) { store()?.setItem(GameSettings.SCANLINES_KEY, on ? "1" : "0") }

    /// The TV's Camera row: how much of the city it frames against the old view (Game/Game.swift
    /// `tvFit`). Far is that view; Close, a fifth nearer, is the default (Tyler, 2026-12-22).
    static let CAMERA_KEY = "simTaxi.camera"
    static let TV_CAMERAS: [(key: String, label: String, fit: Double)] = [
        ("far", "Far", 1), ("close", "Close", 0.8), ("closest", "Closest", 0.65),
    ]
    func tvCamera() -> String {
        let saved = store()?.getItem(GameSettings.CAMERA_KEY)
        return GameSettings.TV_CAMERAS.first { $0.key == saved }?.key ?? "close"
    }
    func setTVCamera(_ key: String) { store()?.setItem(GameSettings.CAMERA_KEY, key) }
    func tvFit() -> Double { let key = tvCamera(); return GameSettings.TV_CAMERAS.first { $0.key == key }!.fit }
    #endif

    @discardableResult
    func onChange(_ fn: @escaping (SettingsValues) -> Void) -> () -> Void {
        let id = nextListener
        nextListener += 1
        listeners.append((id, fn))
        return { [weak self] in self?.listeners.removeAll { $0.id == id } }
    }
}

extension GameSettings {
    /// The app's one settings store, on the device's own defaults (Game/Progress.swift
    /// `DefaultsStore`). Here rather than in UI/ so the Mac trace tools can compile Game/ alone.
    static let shared = GameSettings(storage: .given(DefaultsStore.shared))
}
