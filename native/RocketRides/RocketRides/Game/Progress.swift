import Foundation

// game/progress.js: what the player has been shown, what they have earned, and demo mode.
// One kind of flag for each, so every part of the game asks the same way.
//
// The web keeps all of it in localStorage (and demo mode's rotation in sessionStorage). Here that
// is a `Store`: the same keys, the same string values, so a save reads the same on both sides.

/// `localStorage`'s three calls. A nil `Store?` is the web's "no storage" (private mode, a throw).
protocol Store: AnyObject {
    func getItem(_ key: String) -> String?
    func setItem(_ key: String, _ value: String)
    func removeItem(_ key: String)
}

/// A store that lives as long as the object does: traces, and the tab's `sessionStorage`.
final class MemoryStore: Store {
    private(set) var keys: [String] = []          // insertion order, as localStorage enumerates
    private var values: [String: String] = [:]
    init() {}
    func getItem(_ key: String) -> String? { values[key] }
    func setItem(_ key: String, _ value: String) {
        if values[key] == nil { keys.append(key) }
        values[key] = value
    }
    func removeItem(_ key: String) {
        if values.removeValue(forKey: key) != nil { keys.removeAll { $0 == key } }
    }
}

/// The app's store: `UserDefaults`, under the web's own key names.
final class DefaultsStore: Store {
    static let shared = DefaultsStore()
    private let defaults: UserDefaults
    init(_ defaults: UserDefaults = .standard) { self.defaults = defaults }
    func getItem(_ key: String) -> String? { defaults.string(forKey: key) }
    func setItem(_ key: String, _ value: String) { defaults.set(value, forKey: key) }
    func removeItem(_ key: String) { defaults.removeObject(forKey: key) }
}

/// The web's `storage` option: left out (`undefined`, the page's own store) or handed in, null included.
enum StoreArg {
    case page
    case given(Store?)
}

enum Progress {
    static let DEMO_KEY = "simTaxi.demo"
    /// Whether Settings shows the Demo mode rows: "1" shown, "0" hidden, unset follows demo mode.
    static let DEMO_ROW_KEY = "simTaxi.demo.row"
    /// Where demo mode's rotation has got to, in sessionStorage: one tab, across its reloads.
    static let DEMO_TURN_KEY = "simTaxi.demo.turn"

    /// `window.localStorage`. The app sets this once at launch (`DefaultsStore.shared`).
    static var pageStore: Store? = nil
    /// `window.sessionStorage`: lives as long as the process, as the web's lives as long as the tab.
    static var sessionStore: Store? = MemoryStore()

    private static var shared: Demo? = nil
    /// The page's own demo mode, shared by every flag that is not handed a storage of its own.
    static func demoMode() -> Demo {
        if shared == nil { shared = Demo() }
        return shared!
    }
    /// For a trace that swaps `pageStore`: forget the shared demo mode built on the old one.
    static func forgetShared() { shared = nil }
}

/// `createDemo`. Demo mode: the game played to an audience. Nothing shown in it is remembered, and
/// everything earnable is open. On by `?demo` or by the Settings switch; `?demo=off` forces it off.
/// The native app has no URL, so `param` (the web's `?demo` value) is nil unless a launch argument
/// supplies one.
final class Demo {
    private let storage: StoreArg
    private let session: StoreArg
    private let forcedValue: Bool?
    private var saved: Bool
    private var isRevealed: Bool
    private var listeners: [(id: Int, fn: (Bool) -> Void)] = []
    private var nextListener = 0

    init(storage: StoreArg = .page, session: StoreArg = .page, param: String? = nil, hasParam: Bool = false) {
        self.storage = storage
        self.session = session
        // `param === null ? null : param !== 'off'`. A bare `?demo` is the empty string: on.
        forcedValue = (hasParam || param != nil) ? (param ?? "") != "off" : nil
        let store: Store? = { if case .given(let s) = storage { return s }; return Progress.pageStore }()
        saved = store?.getItem(Progress.DEMO_KEY) == "1"
        // The rows show once a `?demo` link has been opened here, and stay until they are hidden.
        let row = store?.getItem(Progress.DEMO_ROW_KEY)
        isRevealed = row == "1" || (row != "0" && (forcedValue != nil || saved))
    }

    private func store() -> Store? { if case .given(let s) = storage { return s }; return Progress.pageStore }
    private func sess() -> Store? { if case .given(let s) = session { return s }; return Progress.sessionStore }

    func on() -> Bool { forcedValue ?? saved }
    /// True when the URL decides, and the Settings switch would be overruled.
    func forced() -> Bool { forcedValue != nil }
    func set(_ on: Bool) {
        saved = on
        store()?.setItem(Progress.DEMO_KEY, saved ? "1" : "0")
        for l in listeners { l.fn(forcedValue ?? saved) }
    }
    func revealed() -> Bool { isRevealed }
    func reveal() {
        isRevealed = true
        store()?.setItem(Progress.DEMO_ROW_KEY, "1")
    }
    /// Hide the rows again. Demo mode itself stays as it is.
    func conceal() {
        isRevealed = false
        store()?.setItem(Progress.DEMO_ROW_KEY, "0")
    }
    @discardableResult
    func onChange(_ fn: @escaping (Bool) -> Void) -> () -> Void {
        let id = nextListener
        nextListener += 1
        listeners.append((id, fn))
        return { [weak self] in self?.listeners.removeAll { $0.id == id } }
    }
    /// The next of `items` for this run to show, rotating across runs in this tab: the one after the
    /// one the last run took. Demo mode needs it for anything shown one-at-a-time in order (the New
    /// Move cards): with every flag unseen, "the first unseen" is the same card every run.
    func rotate<T>(_ items: [T], _ slot: String = "card") -> T? {
        if items.isEmpty { return nil }
        let key = "\(Progress.DEMO_TURN_KEY).\(slot)"
        let raw = sess()?.getItem(key)
        // `Number(raw)`, then `Number.isInteger(last) && last >= 0`.
        let last = raw == nil ? -1 : JSValue.string(raw!).toNumber
        let next = (last.isFinite && last.rounded(.down) == last && last >= 0) ? Int(last + 1) % items.count : 0
        sess()?.setItem(key, String(next))
        return items[next]
    }
}

/// `createSeenFlag`: "has the player been shown this?" True once `set()`, for good. In demo mode it
/// starts false every page load and is set in memory only, so a card shows once a run, every run.
final class SeenFlag {
    private let storage: StoreArg
    private let key: String
    private let demo: Demo?
    private var seen: Bool
    private var shadow = false

    init(storage: StoreArg = .page, key: String, demo: Demo? = nil) {
        self.storage = storage
        self.key = key
        self.demo = demo
        let store: Store? = { if case .given(let s) = storage { return s }; return Progress.pageStore }()
        seen = store?.getItem(key) == "1"
    }
    // An explicit storage (a tool, a test) has no demo mode unless it is handed one.
    private func mode() -> Demo? {
        if let demo { return demo }
        if case .page = storage { return Progress.demoMode() }
        return nil
    }
    private func store() -> Store? { if case .given(let s) = storage { return s }; return Progress.pageStore }

    func get() -> Bool { mode()?.on() == true ? shadow : seen }
    func set() {
        if mode()?.on() == true { shadow = true; return }
        seen = true
        store()?.setItem(key, "1")
    }
}

/// `createUnlockFlag`: "has the player earned this?" True once `set()`, for good, and always true in
/// demo mode, which also keeps `set()` from writing.
final class UnlockFlag {
    private let storage: StoreArg
    private let key: String
    private let demo: Demo?
    private var earned: Bool

    init(storage: StoreArg = .page, key: String, demo: Demo? = nil) {
        self.storage = storage
        self.key = key
        self.demo = demo
        let store: Store? = { if case .given(let s) = storage { return s }; return Progress.pageStore }()
        earned = store?.getItem(key) == "1"
    }
    private func mode() -> Demo? {
        if let demo { return demo }
        if case .page = storage { return Progress.demoMode() }
        return nil
    }
    private func store() -> Store? { if case .given(let s) = storage { return s }; return Progress.pageStore }

    func get() -> Bool { mode()?.on() == true || earned }
    func set() {
        if mode()?.on() == true { return }
        earned = true
        store()?.setItem(key, "1")
    }
}
