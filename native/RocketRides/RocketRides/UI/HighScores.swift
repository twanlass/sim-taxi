// src/game/highscores.js: the local table, five rows ranked by cash, and the initials the player
// last entered. Same keys and the same JSON as the web's localStorage. Foundation only.
import Foundation

enum HighScores {
    static let KEY = "simtaxi.scores.v1"
    /// Story's table, kept apart from Arcade's.
    static let SHIFT_TABLE = "simtaxi.scores.shift.v1"
    static let NAME_KEY = "simtaxi.initials"
    static let MAX_ENTRIES = 5
    static let NAME_LENGTH = 3
    static let DEFAULT_NAME = "AAA"

    struct Entry: Equatable, Identifiable {
        var id: String
        var name: String
        var cash: Int
        var fares: Int
        var seconds: Int
        /// Stored but not shown: the one fact that tells two similar runs apart.
        var shift: String
        var at: Double
    }

    private static var nextId = 0
    private static func makeId(_ at: Double) -> String {
        defer { nextId += 1 }
        return String(Int(at), radix: 36) + "-" + String(nextId, radix: 36)
    }
    private static func now() -> Double { (Date().timeIntervalSince1970 * 1000).rounded(.down) }

    private static func sanitise(_ raw: Any?) -> Entry? {
        guard let raw = raw as? [String: Any] else { return nil }
        func count(_ v: Any?) -> Int? {
            guard let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
            return max(0, Int((n.doubleValue + 0.5).rounded(.down)))
        }
        guard let cash = count(raw["cash"]), let fares = count(raw["fares"]), let seconds = count(raw["seconds"]) else { return nil }
        let name = normaliseName(raw["name"] as? String)
        return Entry(
            id: (raw["id"] as? String).map { String($0.prefix(32)) } ?? makeId(now()),
            name: name.isEmpty ? DEFAULT_NAME : name,
            cash: cash, fares: fares, seconds: seconds,
            shift: (raw["shift"] as? String).map { String($0.prefix(24)) } ?? "",
            at: (raw["at"] as? NSNumber).map(\.doubleValue).flatMap { $0.isFinite ? $0 : nil } ?? 0)
    }

    static func scoreOf(_ entry: Entry) -> Int { entry.cash }

    /// `Array.sort` is stable: equal scores keep their order.
    private static func ranked(_ list: [Entry]) -> [Entry] {
        list.enumerated().sorted { a, b in
            scoreOf(a.element) != scoreOf(b.element) ? scoreOf(a.element) > scoreOf(b.element) : a.offset < b.offset
        }.map(\.element)
    }

    static func normaliseName(_ raw: String?) -> String {
        guard let raw else { return "" }
        let kept = raw.uppercased().unicodeScalars.filter { ("A"..."Z").contains($0) || ("0"..."9").contains($0) }
        return String(String(String.UnicodeScalarView(kept)).prefix(NAME_LENGTH))
    }

    static func loadScores(_ store: KeyValueStore? = DefaultsStore.shared, _ table: String = KEY) -> [Entry] {
        guard let text = store?.getItem(table), let data = text.data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let list = parsed["entries"] as? [Any] else { return [] }
        return Array(ranked(list.compactMap(sanitise)).prefix(MAX_ENTRIES))
    }

    private static func saveScores(_ entries: [Entry], _ store: KeyValueStore?, _ table: String) {
        let rows: [[String: Any]] = entries.map {
            ["id": $0.id, "name": $0.name, "cash": $0.cash, "fares": $0.fares, "seconds": $0.seconds, "shift": $0.shift, "at": $0.at]
        }
        guard let data = try? JSONSerialization.data(withJSONObject: ["v": 1, "entries": rows] as [String: Any]),
              let text = String(data: data, encoding: .utf8) else { return }
        store?.setItem(table, text)
    }

    static func lastName(_ store: KeyValueStore? = DefaultsStore.shared) -> String {
        normaliseName(store?.getItem(NAME_KEY) ?? "")
    }

    struct Recorded {
        /// 1-based place on the table, or nil when the run missed it.
        var rank: Int?
        var id: String?
        var entries: [Entry]
        /// Name the run that was just recorded; answers the table as it now stands.
        var setName: (String) -> [Entry]
    }

    static func recordRun(cash: Int, fares: Int, seconds: Int, shift: String = "",
                          _ store: KeyValueStore? = DefaultsStore.shared, _ table: String = KEY) -> Recorded {
        let at = now()
        let last = lastName(store)
        let entry = sanitise(["id": makeId(at), "name": last.isEmpty ? DEFAULT_NAME : last, "cash": cash, "fares": fares,
                              "seconds": seconds, "shift": shift, "at": at] as [String: Any])
        let existing = loadScores(store, table)
        let missed = Recorded(rank: nil, id: nil, entries: existing, setName: { _ in existing })
        guard let entry else { return missed }
        let rankedRows = Array(ranked(existing + [entry]).prefix(MAX_ENTRIES))
        guard let index = rankedRows.firstIndex(where: { $0.id == entry.id }) else { return missed }
        saveScores(rankedRows, store, table)
        return Recorded(rank: index + 1, id: entry.id, entries: rankedRows, setName: { raw in
            // Re-reads rather than trusting the array above. An empty commit falls back to whatever is
            // currently on the row, not to what the entry opened with.
            var current = loadScores(store, table)
            let row = current.firstIndex { $0.id == entry.id }
            let typed = normaliseName(raw)
            let name = !typed.isEmpty ? typed : (row.map { current[$0].name } ?? entry.name)
            store?.setItem(NAME_KEY, name)
            guard let row else { return current }
            current[row].name = name
            saveScores(current, store, table)
            return current
        })
    }

    static func clearScores(_ store: KeyValueStore? = DefaultsStore.shared, _ table: String = KEY) {
        store?.removeItem(table)
    }
}
