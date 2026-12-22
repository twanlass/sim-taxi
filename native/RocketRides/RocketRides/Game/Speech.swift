import Foundation

// The part of game/speech.js that the mode modules talk to: a speech bubble that types a line out.
// The bubble itself (layout, the dock, the typewriter, the markup in a line such as `{cash}`) is the
// UI's; the tutorial, the backstory and the New Move card only need these calls, and their ports are
// written against this protocol so they can run under a trace with a scripted bubble.

protocol SpeechBubble: AnyObject {
    func isOpen() -> Bool
    /// Still typing the line out.
    func isTyping() -> Bool
    /// `show(title, line, at, media, { tag })`. `at` (where the pointer touches) is the caller's to
    /// give the view; `tag` false is a tip about a HUD control rather than someone in the city.
    func show(_ title: String, _ line: String, tag: Bool)
    func hide()
    /// Finish the line, or dismiss a finished one (which calls the owner's `onDismiss`). False if
    /// there was nothing up to answer.
    @discardableResult func tap() -> Bool
    /// Type the rest of the line over `seconds`, the length of a voice reading it out.
    func pace(_ seconds: Double)
    func update(_ dt: Double)
    /// speech.js `show`'s `perch`, for the next `show`: stand the card on the talker rather than
    /// docking it with a tag. Only the tutorial's bubble draws it; the others ignore it.
    func perch(_ on: Bool)
}

extension SpeechBubble {
    func perch(_ on: Bool) {}
}
