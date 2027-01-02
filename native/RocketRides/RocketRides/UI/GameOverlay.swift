// The 2D interface, one SwiftUI tree laid over the Metal view (docs/native.md): the web's DOM HUD,
// controls, menus and cards. It draws `GameUI.shared.model` and reports through
// `GameUI.shared.actions`; with nothing driving the model (`screen == .inert`) it draws nothing and
// takes no touches.
import SwiftUI
import UIKit

/// The UI's two ends, where the app can reach them.
final class GameUI: ObservableObject {
    static let shared = GameUI()
    let model = HUDModel()
    /// Whoever answers the UI. Set it before or after the overlay is up; the tree follows.
    @Published var actions: GameUIActions = NoActions()
    let settings = GameSettings.shared
    /// `-uipreview <state>`: the overlay driven by fake data (UIPreview.swift).
    private(set) var preview: UIPreview?
    /// The title held under the startup screen until its fade (`releaseTitle`, UI/GameBridge.swift).
    var titleHeld = false

    private init() {
        GameFont.register()
        if let state = UserDefaults.standard.string(forKey: "uipreview") {
            let preview = UIPreview(model: model, state: state)
            self.preview = preview
            actions = preview
        }
    }
}

private extension View {
    /// Off the screen while a shift's strips have it (`body.strips-up`). The controls' touches are read by a
    /// layer of their own, so a thumb is still felt.
    func away(_ gone: Bool) -> some View { opacity(gone ? 0 : 1).animation(.cssEase(0.15), value: gone) }
}

struct GameOverlay: View {
    @ObservedObject private var ui = GameUI.shared
    @ObservedObject private var model = GameUI.shared.model
    @StateObject private var controls = ControlsState()
    @ObservedObject private var splash = SplashDirector.shared

    var body: some View {
        GeometryReader { outer in
            let i = outer.safeAreaInsets
            let layout = HUDLayout(
                size: CGSize(width: outer.size.width + i.leading + i.trailing, height: outer.size.height + i.top + i.bottom),
                safe: Speech.Insets(top: i.top, right: i.trailing, bottom: i.bottom, left: i.leading))
            layers(layout)
                .frame(width: layout.size.width, height: layout.size.height)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .ignoresSafeArea()
                .padOnly()
                .onAppear { model.layout = layout; ui.preview?.begin(layout: layout, controls: controls) }
                .onChange(of: layout) { _ in model.layout = layout; ui.preview?.begin(layout: layout, controls: controls) }
        }
    }

    @ViewBuilder private func layers(_ layout: HUDLayout) -> some View {
        let actions = ui.actions
        if model.screen != .inert {
            ZStack {
                // -uibg black: the web's headless reference frames have a black canvas behind the HUD.
                if let bg = ui.preview?.backdrop { bg.allowsHitTesting(false) }
                ZStack {
                    // z-index 8, 16, 17: over the city, under the controls.
                    SirenGlowView(model: model)
                    RobberyGlowView(model: model)
                    HitCueView(live: model.hitCueLive, model: model)
                    FarePointersView(model: model, live: model.pointersLive, layout: layout).away(model.stripsUp)
                    TaxiMarkerView(model: model, live: model.pinsLive)
                    SpotlightView(live: model.spotLive, model: model)
                    // 19, 20: the controls and the top bar.
                    #if os(iOS)
                    ControlsView(model: model, state: controls, layout: layout).away(model.stripsUp)
                    #endif
                    HUDView(model: model, layout: layout, actions: actions).away(model.stripsUp && !model.eventStrips)
                    RideChipView(model: model, layout: layout).away(model.stripsUp)
                    if LoadDiscs.on { LoadDiscsView(model: model, layout: layout).away(model.stripsUp) } else { CargoDock(model: model, layout: layout).away(model.stripsUp) }
                    ItemSlotView(model: model, controls: controls, layout: layout).away(model.stripsUp)
                    #if os(iOS)
                    ControlsTouchLayer(layout: layout, live: controlsLive, shop: model.shopUp ? ShopButton.rect(layout) : nil,
                                       item: model.item.id.flatMap { partOf($0) }?.tap == true && model.item.left == nil ? layout.itemHit : nil,
                                       actions: actions, state: controls)
                        .frame(width: 0, height: 0)
                    #endif
                    // 25 and up: the pops, the talk, the cards.
                    PopsView(model: model, layout: layout)
                    CashSkyView(cash: model.cash)
                    // Shop lies over a "!" or a line and under a question, whose answers take the tap (the web's 20 to
                    // their 18 and 21). Tyler, 2026-12-29, with a race's "!" across the word: "set the shop z-index
                    // higher than the events".
                    ZStack {
                        #if os(iOS)
                        ShopButton(up: model.shopUp, state: controls, layout: layout, actions: actions)
                        #else
                        PadShopButton(up: model.shopUp, layout: layout)
                        #endif
                        if model.inRun || model.screen == .title {
                            ForEach(HUDModel.SpeechChannel.allCases, id: \.self) { channel in
                                SpeechBubbleView(channel: channel, bubble: model.bubbles[channel], anchors: model.anchorLive, layout: layout, actions: actions)
                                    .zIndex(model.bubbles[channel]?.replies.isEmpty == false ? 1 : -1)
                            }
                        }
                    }
                    DayCardView(model: model, layout: layout, actions: actions)
                    if model.titleUp && model.screen != .splash {
                        TitleView(model: model, layout: layout, actions: actions, settings: ui.settings)
                            .transition(.opacity.animation(.cssEaseIn(TitleScreen.LEAVE_MS / 1000)))
                    }
                    if model.screen == .thieves { ThievesView(live: model.thieves, layout: layout) }
                    PauseView(model: model, layout: layout, actions: actions, settings: ui.settings)
                    PauseButton(model: model, layout: layout, actions: actions).away(model.stripsUp && !model.paused)
                    NearMissView(feet: model.nearMissFeet, layout: layout)
                    ShiftDoneView(live: model.shiftDoneLive, paused: model.paused, layout: layout)
                    ShiftStartView(live: model.shiftStartLive, paused: model.paused, layout: layout)
                    ShiftStripsView(live: model.shiftStripsLive, paused: model.paused, layout: layout)
                    ReplayFlashView(model: model)
                    // The front page lies on the city, not on the iris's black.
                    if !model.paperUp { IrisView(live: model.irisLive, layout: layout, actions: actions) }
                    RunEndView(model: model, layout: layout, actions: actions)
                    FrontPageView(model: model, layout: layout, actions: actions)
                    NewMoveView(model: model, layout: layout, actions: actions)
                }
                // The highlight reel over the whole screen (`body.reel-open`): the card and the iris step aside.
                .opacity(model.garage == nil && !model.reelFull ? 1 : 0)
                .allowsHitTesting(model.garage == nil && !model.reelFull)
                .accessibilityHidden(model.garage != nil)
                if let deck = model.garage {
                    GarageMenuHost(deck: deck).accessibilityHidden(model.shopPage != nil)
                    if let part = model.shopPage, let news = ShopPage.ALL[part] { ShopPageView(news: news, layout: layout) { deck.read() }.id(part) }
                }
                if model.reelFull { ReelFullView(layout: layout, actions: actions) }
                ReelSharePanel(share: ReelShare.shared, layout: layout)
                WipeView(model: model)
                // The startup screen over everything (UI/SplashHost.swift), its load bar over that.
                if splash.covering { SplashHost().ignoresSafeArea() }
                SplashView(model: model, layout: layout, overMetal: splash.covering)
            }
        }
    }

    /// main.js `pedalsLive()` as far as the UI can see it: in a run, on screen, nothing over them.
    private var controlsLive: Bool {
        (model.screen == .playing || model.screen == .thieves) && (model.pedalsReady || model.hudReady) && !model.hudAway && !model.replaying
            && model.newMove == nil && !model.wipeCovering && model.garage == nil
    }
}
