import Foundation

// game/days.js: the week. Friday to Monday, the days before the robo-taxis arrive.
//
// Each day is one shift with its own length, an earnings target, a floor under the difficulty
// curve, and the events it allows. Clear the target and the next day unlocks; miss it and the day
// starts over. This module owns the table and the save; the fare loop still owns the clock.

struct Day {
    var key: String
    var name: String
    var seconds: Double
    var target: Double
    var floor: Double
    var bank: String          // 'on' the usual odds, 'off' no bank rider, 'force' the robbery, guaranteed
    var race: Bool
    var robo: Bool
    var snow: Bool = false
}

/// The save: `{"day":n,"bank":n,"weeks":n}` under `simtaxi.days`.
struct WeekSave: Equatable {
    var day: Int
    var bank: Double
    var weeks: Int
}

enum Days {
    static let DAYS: [Day] = [
        Day(key: "fri", name: "Friday", seconds: 150, target: 150, floor: 0, bank: "off", race: false, robo: false),
        Day(key: "sat", name: "Saturday", seconds: 150, target: 250, floor: 0.15, bank: "off", race: true, robo: false),
        // The bank's closed on a Sunday. And it snows (Tyler, 2026-11-25).
        Day(key: "sun", name: "Sunday", seconds: 150, target: 300, floor: 0.3, bank: "off", race: true, robo: false, snow: true),
        // The robbery, guaranteed; the robo-taxis roll out at Monday's buzzer (not built yet).
        Day(key: "mon", name: "Monday", seconds: 150, target: 400, floor: 0.4, bank: "force", race: true, robo: false),
    ]

    static let STORE_KEY = "simtaxi.days"
    /// The title's last pick, 'story' or 'arcade'. main.js writes it; `snowDayAtBoot` reads it.
    static let MODE_KEY = "simtaxi.mode"

    /// Which mode the app boots into. Arcade, the shifts, is the game (Tyler, 2026-12-25: "just the play
    /// menu option since we're cutting story mode"). Launching with `-story classic` is the title's
    /// Story and Arcade as they were (the web's `?story=classic`), booting into the last pick.
    static let storyKept = UserDefaults.standard.string(forKey: "story") == "classic"
    static func modeAtBoot(_ store: Store?) -> String {
        if !storyKept { return "arcade" }
        return store?.getItem(MODE_KEY) == "arcade" ? "arcade" : "story"
    }

    static func dayByKey(_ key: String?) -> Int { DAYS.firstIndex { $0.key == key } ?? -1 }

    private static func read(_ store: Store?) -> WeekSave {
        // `JSON.parse(store?.getItem(STORE_KEY) ?? 'null')`; a throw is a fresh week.
        guard let raw = JS.parse(store?.getItem(STORE_KEY) ?? "null") else { return WeekSave(day: 0, bank: 0, weeks: 0) }
        let day = raw["day"].integer.map { Int(min(max($0, 0), Double(DAYS.count - 1))) } ?? 0
        let bank = raw["bank"].finiteNumber.map { max(0, $0) } ?? 0
        // APPROX: a stored `weeks` past Int's range would trap; the web keeps it as a double.
        return WeekSave(day: day, bank: bank, weeks: raw["weeks"].integer.map { Int($0) } ?? 0)
    }

    private static func write(_ store: Store?, _ save: WeekSave) {
        store?.setItem(STORE_KEY, JS.stringify(.object([
            JSMember(key: "day", value: .number(Double(save.day))),
            JSMember(key: "bank", value: .number(save.bank)),
            JSMember(key: "weeks", value: .number(Double(save.weeks))),
        ])))
    }

    /// The save: which day is next (an index into DAYS), the cash banked, and weeks finished.
    static func loadWeek(_ store: Store?) -> WeekSave { read(store) }

    /// A day made its target: bank the cash and move on. Clearing the last day counts a week and
    /// leaves the save on that day, so it can be played again.
    @discardableResult
    static func clearDay(_ store: Store?, _ dayIndex: Int, _ earned: Double) -> WeekSave {
        var save = read(store)
        save.bank += max(0, earned)
        if dayIndex >= DAYS.count - 1 { save.weeks += 1; save.day = DAYS.count - 1 }
        else { save.day = dayIndex + 1 }
        write(store, save)
        return save
    }

    /// Whether the run this page load plays is a day that snows: Story (not Arcade), on the stored
    /// day. Mirrors main.js's `planDay`, and exists because the snow is decided before main.js runs.
    /// The URL's `?day`/`?days`/`?shift` are not ported (default path: no params), so `search` is gone.
    static func snowDayAtBoot(_ store: Store?) -> Bool {
        if modeAtBoot(store) == "arcade" { return false }
        let index = read(store).day
        return DAYS.indices.contains(index) && DAYS[index].snow
    }

    /// Spend up to `amount` of what is banked; answers what came out.
    static func spendBank(_ store: Store?, _ amount: Double) -> Double {
        var save = read(store)
        let taken = min(save.bank, max(0, amount))
        if taken > 0 { save.bank -= taken; write(store, save) }
        return taken
    }
    static func resetWeek(_ store: Store?) { store?.removeItem(STORE_KEY) }

    /// Whether `money` clears `target`. A null target (the plain shift) always does.
    static func madeTarget(_ money: Double, _ target: Double?) -> Bool { target == nil || money >= target! }
}
