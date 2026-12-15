// The UI's names for the settings store. The store itself is Game/Settings.swift (settings.js,
// traced by tools/modestrace) and the key-value stores are Game/Progress.swift's; this file only
// keeps the names the SwiftUI screens were written against, so there is one implementation.
import Foundation

typealias KeyValueStore = Store
typealias GameSettingsValues = SettingsValues
typealias GameQuality = Quality

let SETTINGS_KEY = GameSettings.SETTINGS_KEY
let MUTE_KEY = GameSettings.MUTE_KEY
let QUALITIES = GameSettings.QUALITIES
/// difficulty.js `MODES`: the keys and labels the Difficulty row lists (the tuning is the game's).
let GAME_MODES: [(key: String, label: String)] = [("easy", "Easy"), ("regular", "Regular"), ("hard", "Hard")]

func qualityOf(_ values: GameSettingsValues) -> GameQuality { GameSettings.qualityOf(values) }

extension GameSettings {
    /// The app's one settings store, on the device's own defaults.
    static let shared = GameSettings(storage: .given(DefaultsStore.shared))
}
