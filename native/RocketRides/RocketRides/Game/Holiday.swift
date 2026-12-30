import Foundation

// util/shot.js `getHoliday` and `HOLIDAY_MONTHS`: whether this load is dressed for the holidays —
// the fir where the statue stands, the lights on the rooflines, the frozen rink and its skaters,
// Santa as a rider and the taxi's Santa hat. By the device's month, December and January, in Story
// and Arcade alike and whatever the weather; the snow keeps its own day (Story's Sunday, an Arcade
// spell). Tyler, 2026-12-21: "enable all the Christmas stuff when the month is December and January".
//
// So there are four cities (dry, dry + holiday, snow + holiday, snow alone), and the kit carries the
// three that are not the bake (tools/kit.mjs `cityVariants`): `Holiday.cityVariant` names the one a
// run stands in.

/// `HOLIDAY_MONTHS`, as `Calendar`'s months (1 = January; the web's are 0-based: [11, 0]).
let HOLIDAY_MONTHS: Set<Int> = [12, 1]

enum Holiday {
    /// `getHoliday()`: `-holiday on|off` decides (`?holiday=`), then `-snow` dresses (`?snow`, so a
    /// snow preview looks the way it always has), then the stills aids stay undressed (shot mode's
    /// rule, so a still does not change with the calendar), then the Xmas mode row in Settings (`xmas`; nil is
    /// nobody's choice), then the device's month in local time.
    /// Read once per weather (`Game.makeWeather`), as the web reads it once per load.
    static func season(xmas: Bool? = nil, now: Date = Date(), calendar: Calendar = .current, defaults: UserDefaults = .standard) -> Bool {
        if let raw = defaults.object(forKey: "holiday") {
            if let s = raw as? String { return !["off", "0", "false", "no"].contains(s.lowercased()) }
            return defaults.bool(forKey: "holiday")
        }
        if defaults.object(forKey: "snow") != nil { return true }
        if ["station", "still", "steps", "pickup", "drive"].contains(where: { defaults.object(forKey: $0) != nil }) { return false }
        return xmas ?? byDate(now: now, calendar: calendar)
    }

    /// util/shot.js `holidayByDate`: what the calendar alone says, the Xmas mode row's own default.
    static func byDate(now: Date = Date(), calendar: Calendar = .current) -> Bool {
        HOLIDAY_MONTHS.contains(calendar.component(.month, from: now))
    }

    /// util/shot.js `holidayForced`: a launch argument decides, over the row.
    static func forced(defaults: UserDefaults = .standard) -> Bool {
        defaults.object(forKey: "holiday") != nil || defaults.object(forKey: "snow") != nil
    }

    /// Whether the city on screen is dressed (main.js `holiday`), for the row's "(next run)". Set by `Game.makeWeather`.
    static var built = false

    /// The kit's city for a run (tools/kit.mjs `cityVariants`): nil for the bake's own dry city.
    static func cityVariant(holiday: Bool, snowDay: Bool) -> String? {
        switch (snowDay, holiday) {
        case (true, true): return "snowday"
        case (false, true): return "holiday"
        case (true, false): return "snowonly"
        case (false, false): return nil
        }
    }

    /// Every kit group that stands in a city (its draws are standing, for the snow's cover).
    static let variantGroups: Set<String> = ["snowday", "holiday", "snowonly", "holiday-dressing"]
}
