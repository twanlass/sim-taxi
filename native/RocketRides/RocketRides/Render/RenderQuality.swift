import Foundation

// The Settings sheet's Quality and Antialiasing rows, made into what the drawable, the display link
// and the renderer do: main.js L405-517 (`resolutionOf`, the budget's `pixelRatioCap`, the sharpen)
// and L9081 (`frameRateCap`), on game/settings.js `QUALITIES`. docs/native.md, "Quality,
// antialiasing and the governor".
//
// | Row            | Cap (pixels per point)              | Frame rate | Sharpen | Governor's floor |
// |----------------|-------------------------------------|------------|---------|------------------|
// | Ultra, iPhone  | 2 (`PHONE_ULTRA`)                   | 60         | off     | 1.75             |
// | Ultra, `-scale3x 1` | 3, never above the screen's own | 60        | off     | 2                |
// | Regular        | 1.7 (`RENDER_SCALE`, util/shot.js)  | 30         | 0.5     | 1.7 × 0.75       |
// | Antialiasing   | 4x MSAA in the main pass, next launch; no occlusion target (so no AO, bloom, CRT) |
//
// **The app's default is Ultra, where the web's is Regular** (Tyler, 2026-12-16). Regular is a
// 30 fps cap and a 1.7x canvas; the app shipped at 60 fps and the screen's full scale, and stays
// there until a heat check on the phone decides otherwise. `useAppDefaults()` moves the default
// before anything reads the store. The settings module itself (Game/Settings.swift) keeps the web's
// default, because tools/modestrace diffs it against settings.js; the app changes it from outside.
enum RenderQuality {
    /// util/shot.js `RENDER_SCALE`: Regular draws at 1.7x rather than its 2, with a sharpen.
    static let RENDER_SCALE = 1.7
    /// util/shot.js `SHARPEN`: the sharpen's strength while the cap is under 2.
    static let SHARPEN = 0.5
    /// The app's own default row (the web's is `regular`).
    static let APP_DEFAULT = "ultra"
    /// Set once this build has moved a saved Quality onto the app's default (below).
    static let MOVED_KEY = "simTaxi.nativeQuality"

    /// The app's default Quality, before the store is first read; and, once per install, a saved
    /// Quality moved onto it. Until this build the row did nothing in the app (the app drew at 60 and
    /// the screen's scale whatever it said), and the settings object is saved whole on any change,
    /// so a stored `regular` is almost always the web's default written down by a volume slider,
    /// not a choice. Without the move, a tester who had ever touched a slider would come up at 30.
    static func useAppDefaults(store: Store?) {
        GameSettings.DEFAULT_SETTINGS.quality = APP_DEFAULT
        guard let store, store.getItem(MOVED_KEY) == nil else { return }
        store.setItem(MOVED_KEY, "1")
        guard let raw = store.getItem(GameSettings.SETTINGS_KEY), let blob = JS.parse(raw), blob.isObject else { return }
        var v = GameSettings.cleanSettings(blob)
        guard v.quality != APP_DEFAULT else { return }
        v.quality = APP_DEFAULT
        store.setItem(GameSettings.SETTINGS_KEY, JS.stringify(GameSettings.toJSON(v)))
    }

    /// main.js `resolutionOf`: the row's resolution, with Regular's 2 drawn at the render scale.
    /// The Apple TV's render scale cap, pixels per point: its UI is 1920x1080 points at a native
    /// scale of 2 on a 4K set, and 1 renders 1080p for the compositor to upscale.
    static let TV_SCALE = 1.0
    /// The 2017 Apple TV 4K's (`Renderer.isLite`): 1440x810. Its busiest view, downtown with the river
    /// in frame, costs 16 ms of geometry and shadow before a pixel, and about 26 ms a megapixel on top.
    static let TV_SCALE_LITE = 0.75
    /// How far under that its governor may step: once, to 1260x709, which holds 30 fps downtown in the
    /// dry. A second step to 1080x608 was tried for rain there and bought nothing: 26-28 fps on both.
    static let TV_FLOOR_LITE = 0.875
    /// The frame rate it draws at. A 60 Hz screen shows 60, 30 or 20 evenly and nothing between; this
    /// GPU makes 30 (docs/native.md, "Even frames").
    static let TV_FPS_LITE = 30
    /// The frame rate that governor holds. It cannot reach 60, and judged against 60 it would sit on
    /// its floor for good; 32 rather than 30 so a 50 ms frame counts as late.
    static let TV_TARGET_LITE = 32.0

    /// Ultra on an iPhone starts at 2 pixels a point rather than the screen's 3, and never climbs above
    /// it (Tyler, 2026-12-30). The governor had every run at 2 within a couple of minutes anyway, and at
    /// 3 the phone's GPU was busy all of every frame: 22 ms to draw one where 2 takes 12 (iPhone 16 Pro).
    /// `-scale3x 1` is the old 3.
    static let PHONE_ULTRA = 2.0
    /// How far under that the governor may step, as a share: 1.75 pixels a point, 23% fewer pixels and
    /// still sharper than Regular's 1.7. One step: the next would be 1.5, softer than Regular.
    static let PHONE_ULTRA_FLOOR = 0.875
    static let scale3x = UserDefaults.standard.integer(forKey: "scale3x") != 0

    static func resolution(_ v: SettingsValues) -> Double {
        let q = GameSettings.qualityOf(v)
        let regular = GameSettings.QUALITIES.first { $0.key == "regular" }!.value
        return q.resolution == regular.resolution ? RENDER_SCALE : q.resolution
    }

    /// main.js `frameRateCap`: the row's frame rate.
    static func frameRate(_ v: SettingsValues) -> Int { Int(GameSettings.qualityOf(v).frameRate) }

    /// main.js `sharpenOn`: the sharpen runs while the cap is under 2 (Regular's 1.7x). `-sharpen
    /// <0..1|off>` sets the strength, as `?sharpen=` does.
    static func sharpen(cap: Double) -> Double {
        guard cap < 2 else { return 0 }
        let d = UserDefaults.standard
        guard let raw = d.string(forKey: "sharpen") else { return SHARPEN }
        if raw == "off" || raw == "0" { return 0 }
        return Double(raw).map { min(1, max(0, $0)) } ?? SHARPEN
    }

    /// `-quality <ultra|regular>`: the row picked before the first frame and saved, as a tap on it
    /// would; `-antialias 0|1` the same for the Antialiasing row, which (as a tap) takes effect at the
    /// next launch. Test aids: the simulator has no thumb.
    static func applyLaunchPick(_ settings: GameSettings) {
        let d = UserDefaults.standard
        if let q = d.string(forKey: "quality"), GameSettings.QUALITIES.contains(where: { $0.key == q }) {
            settings.set { $0.quality = q }
        }
        if d.object(forKey: "antialias") != nil {
            let on = d.bool(forKey: "antialias")
            settings.set { $0.antialias = on }
        }
    }

    /// The `[quality]` line: what the drawable, the display link and the main pass are doing now.
    static func line(quality: String, cap: Double, ratio: Double, fps: Int, drawable: (Int, Int), samples: Int,
                     sharpen: Double, why: String) -> String {
        String(format: "[quality] %@ cap %.2f ratio %.3f fps %d drawable %dx%d msaa %d sharpen %.2f (%@)",
               quality, cap, ratio, fps, drawable.0, drawable.1, samples, sharpen, why)
    }
}
