import Foundation

// game/recovery.js: what to do when the GPU takes the context away. On the web that is a
// `webglcontextlost` event; Metal has no such event, so nothing in the native app calls this. The
// decision is kept (it is the whole of the module once the DOM and three are taken out) in case the
// thermal governor or a device-lost path wants the same two-step de-escalation:
//
//   1. First loss: turn it down in place. Pixel ratio and shadow map size are plain properties, and
//      the run survives.
//   2. Second loss: start over in safe mode. By this point the run is going to be lost either way.

struct RenderBudget: Equatable {
    var pixelRatioCap: Double
    var shadowMapSize: Double
    var safe: Bool
}

enum Recovery {
    static let DEGRADED_PIXEL_RATIO = 1.0
    static let DEGRADED_SHADOW_MAP = 1024.0

    enum Action: Equatable {
        /// Budget lowered in place: apply `budget.pixelRatioCap` and rebuild the shadow map at `budget.shadowMapSize`.
        case degraded(notice: String)
        /// Already as low as it goes.
        case alreadySafe(notice: String)
        /// The web reloads with `?safe=1`.
        case reloadSafe(notice: String)
    }

    /// One context loss. `losses` is the module's own count; `budget` is edited in place.
    static func contextLost(budget: inout RenderBudget, losses: inout Int) -> Action {
        losses += 1
        let canDegradeLive = budget.pixelRatioCap > DEGRADED_PIXEL_RATIO || budget.shadowMapSize > DEGRADED_SHADOW_MAP
        if canDegradeLive {
            budget.pixelRatioCap = DEGRADED_PIXEL_RATIO
            budget.shadowMapSize = min(budget.shadowMapSize, DEGRADED_SHADOW_MAP)
            return .degraded(notice: "context lost \u{2014} dropped to dpr \(JS.numberString(budget.pixelRatioCap)), shadows \(JS.numberString(budget.shadowMapSize))")
        }
        if budget.safe { return .alreadySafe(notice: "context lost x\(losses) \u{2014} already in safe mode") }
        return .reloadSafe(notice: "context lost again \u{2014} reloading into safe mode")
    }
}
