import Foundation

// game/headlines.js: what The Daily Fare says about a run. A headline is a joke, never a plain fact, and
// the small line over it says what happened in the past tense; the numbers in a joke are the run's own.

/// How a run of timed shifts ended, for the front page (UI/FrontPageView.swift).
struct RunNews: Equatable {
    enum Ending: Equatable { case missed(need: Int, got: Int), wrecked, busted }
    var kicker = ""
    var headline: String
    var line: String

    /// This many short or fewer is close; more is a lot.
    static let CLOSE = 2
    private static let WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"]
    /// A number as a newspaper sets it: in words up to twelve.
    static func inWords(_ n: Int) -> String { WORDS.indices.contains(n) ? WORDS[n] : "\(n)" }
    static func sentence(_ s: String) -> String { s.prefix(1).uppercased() + s.dropFirst() }

    /// The four a shift missed by a lot takes in turn. `n` is how many riders short: three or more.
    static let MISSED: [(Int) -> (headline: String, line: String)] = [
        { ("CITY DISCOVERS WALKING", "\(sentence(inWords($0))) stranded riders report it is free.") },
        { _ in ("BUS HAS BEST DAY EVER", "Driver thanks “whoever was in that taxi.”") },
        { _ in ("MAN WALKS, BEATS TAXI", "He stopped for lunch on the way.") },
        { ("\($0) GROW OLD AT CURB", "“I had plans,” says rider, now 83.") },
    ]

    /// `record`: the run beat every one before it, which is the news however it ended. `turn` counts the
    /// bad misses so far, for whose joke is next.
    static func of(_ ending: Ending, record: Bool = false, cash: Int = 0, shift: Int = 1, turn: Int = 0) -> RunNews {
        if record { return RunNews(kicker: "You set a new record", headline: "NEW RECORD: $\(cash)", line: "Nobody in this city has made more.") }
        switch ending {
        case .busted: return RunNews(kicker: "You got busted", headline: "CABBIE CUFFED!", line: "Police recover $\(cash) in fares.")
        case .wrecked: return RunNews(kicker: "You wrecked your ride", headline: "TAXI TOTALED!", line: "The cab was not available for comment.")
        case .missed(let need, let got):
            let short = need - got
            if short > CLOSE {
                let joke = MISSED[turn % MISSED.count](short)
                return RunNews(kicker: "You missed by a lot", headline: joke.headline, line: joke.line)
            }
            // No small line: the headline says it.
            return RunNews(headline: "SO CLOSE! \(short) \(short == 1 ? "RIDER" : "RIDERS") SHORT",
                           line: "Shift \(shift) needed \(inWords(need)) \(need == 1 ? "rider" : "riders"). \(got > 0 ? sentence(inWords(got)) : "Nobody") got there.")
        }
    }

    /// `-frontpage classic` (`?frontpage=classic`): every run ends on the card on black.
    static let on = UserDefaults.standard.string(forKey: "frontpage") != "classic"
    /// Whose turn it is of the jokes a badly missed shift rotates, from one visit to the next.
    static func nextTurn() -> Int {
        let key = "simTaxi.missedHeadline", turn = max(0, UserDefaults.standard.integer(forKey: key))
        UserDefaults.standard.set(turn + 1, forKey: key)
        return turn
    }
}
