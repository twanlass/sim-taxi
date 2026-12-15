import Foundation

// game/highscores.js: the local high-score table. Five runs, three initials, kept in the store.
//
// Everything here degrades to "no table" rather than throwing: a run must never be lost, or a
// game-over screen fail to appear, over a saved score. Game Center's board is a separate thing
// (GameCenterLink.swift); this table is the one the run-end card shows.

struct ScoreEntry: Equatable {
    var id: String
    var name: String
    var cash: Double
    var fares: Double
    var seconds: Double
    /// Stored but not shown: the one fact that tells two otherwise-similar runs apart.
    var shift: String
    var at: Double
}

/// What `recordRun` answers. `rank` is 1-based, nil when the run did not place.
struct RecordResult {
    var rank: Int?
    var id: String?
    var entries: [ScoreEntry]
    /// Name the run that was just recorded; answers the table as it now stands.
    var setName: (String) -> [ScoreEntry]
}

enum HighScores {
    typealias Entry = ScoreEntry
    typealias Recorded = RecordResult
    static let KEY = "simtaxi.scores.v1"
    /// A timed shift's table. A shift ranks cash earned inside a fixed five minutes; the survival
    /// run it replaced ranks cash earned for as long as the player lasted. Different games.
    static let SHIFT_TABLE = "simtaxi.scores.shift.v1"
    static let NAME_KEY = "simtaxi.initials"
    static let MAX_ENTRIES = 5
    static let NAME_LENGTH = 3
    static let DEFAULT_NAME = "AAA"

    /// `Date.now()`, ms. Swapped by a trace.
    static var now: () -> Double = { (Date().timeIntervalSince1970 * 1000).rounded(.down) }
    /// `globalThis.localStorage`: the default every call falls back to.
    static var defaultStore: () -> Store? = { Progress.pageStore }

    static var nextId = 0
    private static func makeId(_ at: Double) -> String {
        defer { nextId += 1 }
        return "\(JS.base36(at))-\(String(nextId, radix: 36))"
    }

    /// A stored row, checked. Anything that is not a finite count is dropped: a hand-edited or
    /// half-written save must not put a NaN at the top of the board.
    private static func sanitise(_ raw: JSValue) -> ScoreEntry? {
        guard raw.isObject else { return nil }
        func count(_ v: JSValue) -> Double? { v.finiteNumber.map { max(0, jsRoundHS($0)) } }
        guard let cash = count(raw["cash"]), let fares = count(raw["fares"]), let seconds = count(raw["seconds"]) else { return nil }
        let name = normaliseName(raw["name"].stringValue)
        return ScoreEntry(
            // APPROX: `slice` counts UTF-16 units; this counts characters. The ids the game makes are ASCII.
            id: raw["id"].stringValue.map { String($0.prefix(32)) } ?? makeId(now()),
            name: name.isEmpty ? DEFAULT_NAME : name,
            cash: cash, fares: fares, seconds: seconds,
            shift: raw["shift"].stringValue.map { String($0.prefix(24)) } ?? "",
            at: raw["at"].finiteNumber ?? 0)
    }
    private static func jsRoundHS(_ x: Double) -> Double { (x + 0.5).rounded(.down) }

    /// The number the table ranks on. One place, so the sort, the tie rule and the board's last
    /// column cannot drift apart.
    static func scoreOf(_ entry: ScoreEntry) -> Double { entry.cash }

    /// Best first, by cash alone. JS's sort is stable, so a tie keeps the order the list arrived
    /// in: the earlier run stays above the later one that only matched it.
    private static func sorted(_ list: [ScoreEntry]) -> [ScoreEntry] {
        list.enumerated().sorted { a, b in
            let d = scoreOf(b.element) - scoreOf(a.element)
            return d != 0 ? d < 0 : a.offset < b.offset
        }.map { $0.element }
    }

    /// Up to three of A-Z and 0-9, upper-cased. Empty when nothing usable was typed.
    static func normaliseName(_ raw: String?) -> String {
        guard let raw else { return "" }
        return String(raw.uppercased().unicodeScalars.filter { ("A"..."Z").contains($0) || ("0"..."9").contains($0) }.prefix(NAME_LENGTH).map(Character.init))
    }

    static func loadScores(_ store: Store? = defaultStore(), _ table: String = KEY) -> [ScoreEntry] {
        guard let text = store?.getItem(table), !text.isEmpty else { return [] }
        guard let parsed = JS.parse(text) else { return [] }
        guard let list = parsed["entries"].arrayValue else { return [] }
        return Array(sorted(list.compactMap(sanitise)).prefix(MAX_ENTRIES))
    }

    static func entryJSON(_ e: ScoreEntry) -> JSValue {
        .object([
            JSMember(key: "id", value: .string(e.id)), JSMember(key: "name", value: .string(e.name)),
            JSMember(key: "cash", value: .number(e.cash)), JSMember(key: "fares", value: .number(e.fares)),
            JSMember(key: "seconds", value: .number(e.seconds)), JSMember(key: "shift", value: .string(e.shift)),
            JSMember(key: "at", value: .number(e.at)),
        ])
    }

    @discardableResult
    private static func saveScores(_ entries: [ScoreEntry], _ store: Store?, _ table: String = KEY) -> Bool {
        guard let store else { return true }      // `store?.setItem` on null does nothing and still answers true
        store.setItem(table, JS.stringify(.object([
            JSMember(key: "v", value: .number(1)), JSMember(key: "entries", value: .array(entries.map(entryJSON))),
        ])))
        return true
    }

    /// The initials last entered, for pre-filling the next entry.
    static func lastName(_ store: Store? = defaultStore()) -> String { normaliseName(store?.getItem(NAME_KEY) ?? "") }

    private static func rememberName(_ name: String, _ store: Store?) { store?.setItem(NAME_KEY, name) }

    /// Offer a finished run to the table. The entry is written straight away under the last-used
    /// initials, so closing the tab on the entry screen still keeps the score.
    static func recordRun(cash: Double, fares: Double, seconds: Double, shift: String = "",
                          _ store: Store? = defaultStore(), _ table: String = KEY) -> RecordResult {
        let at = now()
        let last = lastName(store)
        let candidate = sanitise(.object([
            JSMember(key: "id", value: .string(makeId(at))),
            JSMember(key: "name", value: .string(last.isEmpty ? DEFAULT_NAME : last)),
            JSMember(key: "cash", value: .number(cash)), JSMember(key: "fares", value: .number(fares)),
            JSMember(key: "seconds", value: .number(seconds)), JSMember(key: "shift", value: .string(shift)),
            JSMember(key: "at", value: .number(at)),
        ]))
        let existing = loadScores(store, table)
        let missed = RecordResult(rank: nil, id: nil, entries: existing, setName: { _ in existing })
        guard let entry = candidate else { return missed }

        let ranked = Array(sorted(existing + [entry]).prefix(MAX_ENTRIES))
        guard let index = ranked.firstIndex(where: { $0.id == entry.id }) else { return missed }

        saveScores(ranked, store, table)
        return RecordResult(rank: index + 1, id: entry.id, entries: ranked, setName: { raw in
            // Re-reads rather than trusting the array above, so another writer in between is not
            // clobbered. An empty commit falls back to whatever is *currently* on the row.
            var current = loadScores(store, table)
            let at = current.firstIndex { $0.id == entry.id }
            let typed = normaliseName(raw)
            let name = !typed.isEmpty ? typed : (at.map { current[$0].name }.flatMap { $0.isEmpty ? nil : $0 } ?? entry.name)
            rememberName(name, store)
            guard let at else { return current }
            current[at].name = name
            saveScores(current, store, table)
            return current
        })
    }

    /// Wipe the table. For the test hook; nothing in the UI calls this.
    static func clearScores(_ store: Store? = defaultStore(), _ table: String = KEY) { store?.removeItem(table) }
}
