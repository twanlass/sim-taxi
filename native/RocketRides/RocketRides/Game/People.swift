import Foundation
import simd

// geometry/people.js: who the people are, and what they are built out of.
//
// A **look** is a build and its colours: `PEOPLE_CAST` holds the named ones, `dealLook(rng)` makes a
// stranger out of the same parts, and `look.geometry` turns either into one mesh whose every vertex
// belongs wholly to one bone. BlockPerson.swift owns the bones and how they move, PeopleSkins.swift
// puts the vertices on them for the renderer.
//
// Built here and not baked: a deck of fifty strangers is dealt off the run seed, so the kit cannot
// know who will be in it. Units are the figure's own, before `PERSON_SCALE`.

/// Skeleton order, one length for everybody.
enum BlockBone: Int, CaseIterable {
    case pelvis, trunk, head, legL, legR, shinL, shinR, footL, footR
    case armL, armR, foreL, foreR, handL, handR, eyeL, eyeR
    case skirt, tail, gadgetA, gadgetB, prop
}

/// Ankle to sole.
let BLOCK_ANKLE = 0.2

/// palette.js `PEOPLE`, and the Santa colours beside it.
enum PeoplePalette {
    static let skin = ["#F5CDB0", "#EEC39E", "#E2A982", "#D9A47C", "#B9825A", "#A8714A", "#84543A", "#6B4430", "#523324"]
    static let deepSkinFrom = 5
    static let hair = ["#1C1614", "#241713", "#4A2C1C", "#8A4A22", "#D1622B", "#D9B26A", "#D5D2CD"]
    static let top = ["#1F9C8F", "#C23B30", "#F2EFE6", "#A24A78", "#EA6A2C", "#2B3A63", "#6F9B7C", "#E98A9C", "#3F6FB0", "#24232B", "#8A6BB0"]
    static let legs = ["#2F3140", "#39465C", "#5A4A6E", "#4A5A8A", "#C7A16B", "#59534E", "#3F6FB0"]
    static let suit = ["#2B3A63", "#4A4D57", "#6A4A3A", "#2D6F73"]
    static let shoe = ["#F3EFE6", "#5B3A22", "#221D1C", "#C0392B", "#3F6FB0"]
    static let hijab = ["#3A6EA5", "#A24A78", "#2F7A63", "#C98A3A", "#3B3A4A"]
    static let turban = ["#E07B2A", "#B83A4A", "#2F7A8C", "#6B5BA8"]
    static let mohawk = ["#E0468A", "#3FB6A8", "#8A6BB0", "#EA6A2C"]
    static let ink = "#120E0C"
    static let soleDark = "#17120F"
    static let solePale = "#CFC7B8"
    static let lip = "#8D4A3A"
    static let trim = "#F2EFE6"
    static let packFlap = "#B5362B"
    static let turbanPin = "#C9661D"
    static let earring = "#F0B428"
    static let bead = "#B98A3E"
    static let hat = "#F5B81F"
    static let hatRidge = "#FFD257"
    static let band = "#F7F4E6"
    static let chefHat = "#FBF8F1"
    static let button = "#F2E6D8"
    static let santaFur = "#F4F1EA", santaRed = "#C8202A", santaBelt = "#1C1A1A", santaSack = "#8A5A2E"
    static let heads: [String: String] = [
        "tvCase": "#D9652B", "tvFrame": "#3A2418", "tvKnob": "#F6E6C8", "tvScreen": "#C5EAD6", "tvAerial": "#B9B3A8", "pot": "#C8643A",
        "potRim": "#D9754A", "cactus": "#4F9A57", "cactusRib": "#3C7F49", "spine": "#FFF6D8", "petal": "#F0569A", "pollen": "#FFD23E",
        "toaster": "#8FC7C4", "toasterTrim": "#3B4A52", "slot": "#1F1A18", "crust": "#B9752F", "bread": "#F0CF95", "light": "#E8A81F",
        "lightFace": "#23262B", "red": "#FF4A36", "redOff": "#57211C", "amberOff": "#57461A", "green": "#4FE08A", "greenOff": "#1D4A30",
    ]
}

/// How a body carries itself: a round person's run sways, a tall one's lopes.
struct PersonMove { var bounce = 1.0, lean = 0.18, sway = 1.2, lift = 1.0, hop = 1.0 }

/// One person. A class, so a look is itself wherever it is handed on: its mesh is built once and kept
/// as long as the look is, and `setLook` can tell a new face from the one already worn.
/// `style` is the web's `do` (the hair, or what is on it).
final class PersonLook {
    var skin: String, hair: String?, top: String, legs: String, shoe: String
    var style: String?, object: String?
    var leg: Double, torso: Double, arm: Double, w: Double, d: Double
    var hip: Double?, waist: Double?, belly: Double, bow: Double, stoop: Double
    var headSize: Double, limb: Double, thigh: Double?
    var dress: String?, skirtLength: Double?, maxi: Bool
    var beard: String?, tash: String?, glasses: String?, check: String?, stripe: String?, rugby: Bool
    var pack: String?, vest: String?, apron: String?, shirt: String?, tie: String?, lapel: String?, belt: String?
    var cap: String?, mask: String?, sack: String?, sackSize: Double
    var buttons: Bool, neckline: Bool, bareArms: Bool
    /// The standard build's own (`standardLook`).
    var hat: String?, earmuffs: String?, shorts: Bool
    var upper: Double?, shoulderX: Double?, shoulderY: Double?, hipX: Double?
    var move: PersonMove

    init(skin: String, hair: String? = nil, top: String, legs: String, shoe: String,
         style: String? = nil, object: String? = nil,
         leg: Double, torso: Double, arm: Double, w: Double, d: Double,
         hip: Double? = nil, waist: Double? = nil, belly: Double = 0, bow: Double = 0.12, stoop: Double = 0,
         headSize: Double = 0.58, limb: Double, thigh: Double? = nil,
         dress: String? = nil, skirtLength: Double? = nil, maxi: Bool = false,
         beard: String? = nil, tash: String? = nil, glasses: String? = nil, check: String? = nil,
         stripe: String? = nil, rugby: Bool = false, pack: String? = nil, vest: String? = nil,
         apron: String? = nil, shirt: String? = nil, tie: String? = nil, lapel: String? = nil, belt: String? = nil,
         cap: String? = nil, mask: String? = nil, sack: String? = nil, sackSize: Double = 1,
         buttons: Bool = false, neckline: Bool = false, bareArms: Bool = false,
         hat: String? = nil, earmuffs: String? = nil, shorts: Bool = false,
         upper: Double? = nil, shoulderX: Double? = nil, shoulderY: Double? = nil, hipX: Double? = nil,
         move: PersonMove = PersonMove()) {
        self.skin = skin; self.hair = hair; self.top = top; self.legs = legs; self.shoe = shoe
        self.style = style; self.object = object
        self.leg = leg; self.torso = torso; self.arm = arm; self.w = w; self.d = d
        self.hip = hip; self.waist = waist; self.belly = belly; self.bow = bow; self.stoop = stoop
        self.headSize = headSize; self.limb = limb; self.thigh = thigh
        self.dress = dress; self.skirtLength = skirtLength; self.maxi = maxi
        self.beard = beard; self.tash = tash; self.glasses = glasses; self.check = check
        self.stripe = stripe; self.rugby = rugby; self.pack = pack; self.vest = vest
        self.apron = apron; self.shirt = shirt; self.tie = tie; self.lapel = lapel; self.belt = belt
        self.cap = cap; self.mask = mask; self.sack = sack; self.sackSize = sackSize
        self.buttons = buttons; self.neckline = neckline; self.bareArms = bareArms
        self.hat = hat; self.earmuffs = earmuffs; self.shorts = shorts
        self.upper = upper; self.shoulderX = shoulderX; self.shoulderY = shoulderY; self.hipX = hipX
        self.move = move
    }

    func copy() -> PersonLook {
        PersonLook(skin: skin, hair: hair, top: top, legs: legs, shoe: shoe, style: style, object: object,
                   leg: leg, torso: torso, arm: arm, w: w, d: d, hip: hip, waist: waist, belly: belly, bow: bow,
                   stoop: stoop, headSize: headSize, limb: limb, thigh: thigh, dress: dress, skirtLength: skirtLength,
                   maxi: maxi, beard: beard, tash: tash, glasses: glasses, check: check, stripe: stripe, rugby: rugby,
                   pack: pack, vest: vest, apron: apron, shirt: shirt, tie: tie, lapel: lapel, belt: belt, cap: cap,
                   mask: mask, sack: sack, sackSize: sackSize, buttons: buttons, neckline: neckline, bareArms: bareArms,
                   hat: hat, earmuffs: earmuffs, shorts: shorts, upper: upper, shoulderX: shoulderX,
                   shoulderY: shoulderY, hipX: hipX, move: move)
    }

    /// `peopleGeometry(look)`.
    private(set) lazy var geometry: PersonGeometry = buildPerson(self)
    /// `lookDims(look)`.
    private(set) lazy var dims: PersonDims = PersonDims(self)
}

/// `CAST`, in the web's own order: a stranger's build is picked off this list by number.
let PEOPLE_CAST: [(id: String, look: PersonLook)] = [
    ("tall", PersonLook(skin: "#6B4430", hair: "#1C1614", top: "#1F9C8F", legs: "#2F3140", shoe: "#F3EFE6",
        style: "flat", leg: 1.4, torso: 1.2, arm: 1.2, w: 0.78, d: 0.46, headSize: 0.54, limb: 0.24,
        move: PersonMove(bounce: 0.8, lean: 0.24, sway: 0.7))),
    ("big", PersonLook(skin: "#EFC09C", hair: "#8A4A22", top: "#C23B30", legs: "#39465C", shoe: "#5B3A22",
        style: "short", leg: 1.12, torso: 1.4, arm: 1.22, w: 1.42, d: 0.82, headSize: 0.62, limb: 0.38,
        beard: "#8A4A22", check: "#7D211C", move: PersonMove(bounce: 1.2, lean: 0.14, sway: 1.9, hop: 0.5))),
    ("round", PersonLook(skin: "#A8714A", hair: "#1D1917", top: "#F2EFE6", legs: "#5A4A6E", shoe: "#221D1C",
        style: "bald", leg: 0.78, torso: 1.12, arm: 0.92, w: 1.16, d: 0.86, belly: 0.3, bow: 0.4, headSize: 0.6,
        limb: 0.31, tash: "#1D1917", tie: "#D9482F", move: PersonMove(bounce: 1.5, lean: 0.04, sway: 2.6,
        hop: 0.55))),
    ("long", PersonLook(skin: "#B67A52", hair: "#241713", top: "#D4562F", legs: "#B67A52", shoe: "#2B3A63",
        style: "long", leg: 1.18, torso: 1.08, arm: 1, w: 0.78, d: 0.46, hip: 1, headSize: 0.58, limb: 0.21,
        dress: "#D4562F", bareArms: true, move: PersonMove(lean: 0.2, sway: 1.5, lift: 0.5))),
    ("hijab", PersonLook(skin: "#D9A47C", hair: "#3A6EA5", top: "#E9E2D3", legs: "#E9E2D3", shoe: "#7A4A34",
        style: "hijab", leg: 1.2, torso: 1.1, arm: 1, w: 0.84, d: 0.52, hip: 0.96, headSize: 0.58, limb: 0.24,
        dress: "#E9E2D3", maxi: true, move: PersonMove(bounce: 0.6, lean: 0.16, sway: 0.8, lift: 0.5, hop: 0.8))),
    ("gran", PersonLook(skin: "#EEC39E", hair: "#D5D2CD", top: "#A24A78", legs: "#EEC39E", shoe: "#4A3030",
        style: "bun", leg: 0.72, torso: 0.92, arm: 0.82, w: 0.86, d: 0.56, hip: 0.98, stoop: 0.24, headSize: 0.58,
        limb: 0.23, dress: "#5D6470", skirtLength: 0.72, glasses: "#8A2F3C", buttons: true,
        move: PersonMove(bounce: 0.6, lean: 0.24, sway: 1.7, lift: 0.5, hop: 0.45))),
    ("afro", PersonLook(skin: "#84543A", hair: "#231815", top: "#EA6A2C", legs: "#3F6FB0", shoe: "#F7F3EA",
        style: "afro", leg: 1.12, torso: 1.08, arm: 1, w: 0.86, d: 0.54, hip: 1.22, waist: 0.72, headSize: 0.56,
        limb: 0.24, thigh: 0.4, neckline: true, bareArms: true, move: PersonMove(bounce: 1.2, lean: 0.14,
        sway: 2.3))),
    ("turban", PersonLook(skin: "#B9825A", hair: "#E07B2A", top: "#2B3A63", legs: "#2B3A63", shoe: "#2A1C16",
        style: "turban", leg: 1.22, torso: 1.22, arm: 1.08, w: 1, d: 0.56, headSize: 0.58, limb: 0.28,
        beard: "#2A211D", shirt: "#F2EFE6", tie: "#E07B2A", move: PersonMove(lean: 0.2, sway: 1, hop: 0.9))),
    ("kid", PersonLook(skin: "#F5CDB0", hair: "#D1622B", top: "#F7F3EA", legs: "#4A5A8A", shoe: "#3F6FB0",
        style: "mop", leg: 0.62, torso: 0.78, arm: 0.72, w: 0.68, d: 0.44, headSize: 0.6, limb: 0.21, check: "#3F8F5B",
        rugby: true, pack: "#E0483A", move: PersonMove(bounce: 1.6, lean: 0.26, hop: 1.35))),
    ("suit", PersonLook(skin: "#E2A982", hair: "#2A1B18", top: "#3D4F7C", legs: "#3D4F7C", shoe: "#1F1B1C",
        style: "pony", leg: 1.32, torso: 1.08, arm: 1.05, w: 0.84, d: 0.48, hip: 0.86, headSize: 0.56, limb: 0.22,
        shirt: "#F2EFE6", lapel: "#2F3D63", move: PersonMove(bounce: 0.7, lean: 0.2, sway: 1.1, hop: 0.8))),
    ("locs", PersonLook(skin: "#5D3A29", hair: "#1F1613", top: "#E8523F", legs: "#C7A16B", shoe: "#F3EFE6",
        style: "locs", leg: 1.32, torso: 1.16, arm: 1.1, w: 0.94, d: 0.52, headSize: 0.58, limb: 0.27,
        stripe: "#F6E3BD", move: PersonMove(bounce: 1.3, lean: 0.12, sway: 1.8, hop: 1.15))),
    ("hood", PersonLook(skin: "#F0C4A0", hair: "#3A2A22", top: "#6F9B7C", legs: "#2F3140", shoe: "#E8523F",
        style: "hood", leg: 1.16, torso: 1.2, arm: 1.06, w: 0.92, d: 0.56, stoop: 0.1, headSize: 0.56, limb: 0.3,
        move: PersonMove(bounce: 1.1, lean: 0.1, sway: 1.6, hop: 0.8))),
    ("builder", PersonLook(skin: "#A9704B", hair: "#241A16", top: "#4B5A6B", legs: "#5A4A3A", shoe: "#C08A44",
        style: "hardhat", leg: 1.1, torso: 1.22, arm: 1.08, w: 1.12, d: 0.62, headSize: 0.58, limb: 0.31,
        vest: "#F07A26", move: PersonMove(sway: 1.5, hop: 0.7))),
    ("mohawk", PersonLook(skin: "#F2CBB0", hair: "#E0468A", top: "#24232B", legs: "#4C5E8C", shoe: "#24232B",
        style: "mohawk", leg: 1.36, torso: 1.06, arm: 1.12, w: 0.74, d: 0.44, headSize: 0.56, limb: 0.2,
        stripe: "#E0468A", move: PersonMove(bounce: 1.3, lean: 0.3, hop: 1.2))),
    ("grandpa", PersonLook(skin: "#D8A27C", hair: "#DEDAD3", top: "#9A7B4F", legs: "#59534E", shoe: "#3A2A22",
        style: "cap", leg: 0.92, torso: 1.12, arm: 0.98, w: 0.92, d: 0.6, belly: 0.1, stoop: 0.3, headSize: 0.6,
        limb: 0.26, tash: "#DEDAD3", shirt: "#F2EFE6", cap: "#7A6A4C", move: PersonMove(bounce: 0.5, lean: 0.2,
        sway: 1.4, hop: 0.35))),
    ("expecting", PersonLook(skin: "#F1C9A5", hair: "#17141A", top: "#E98A9C", legs: "#46506B", shoe: "#F3EFE6",
        style: "bob", leg: 1.06, torso: 1.08, arm: 1, w: 0.82, d: 0.5, hip: 0.96, belly: 0.4, headSize: 0.57,
        limb: 0.23, move: PersonMove(bounce: 0.6, lean: 0, sway: 2.2, hop: 0.35))),
    ("chef", PersonLook(skin: "#7A4C34", hair: "#1B1512", top: "#FBF8F1", legs: "#6D7683", shoe: "#24232B",
        style: "chef", leg: 0.98, torso: 1.2, arm: 1, w: 1.12, d: 0.72, belly: 0.2, headSize: 0.6, limb: 0.31,
        apron: "#D9482F", move: PersonMove(bounce: 1.3, lean: 0.08, sway: 2.1, hop: 0.6))),
]
func castLook(_ id: String) -> PersonLook { PEOPLE_CAST.first { $0.id == id }!.look }

/// `OBJECT_HEADS`: people with something else for a head.
enum ObjectHeads {
    static let tv = PersonLook(skin: "#F2EFE6", top: "#2D6F73", legs: "#2D6F73", shoe: "#2A1A14", object: "tv",
        leg: 1.18, torso: 1.12, arm: 1.08, w: 0.9, d: 0.52, limb: 0.26, shirt: "#F2EFE6", tie: "#EA6A2C",
        move: PersonMove(bounce: 0.8, lean: 0.14, sway: 0.9, hop: 0.8))
    static let cactus = PersonLook(skin: "#4F9A57", top: "#C9A04A", legs: "#C9A04A", shoe: "#7A4326", object: "cactus",
        leg: 0.92, torso: 1.12, arm: 0.95, w: 1, d: 0.7, belly: 0.18, limb: 0.29, shirt: "#F2EFE6", tie: "#3D7D4C",
        move: PersonMove(lean: 0.06, sway: 2, hop: 0.6))
    static let toaster = PersonLook(skin: "#E7B48E", top: "#F2EFE6", legs: "#4A5A8A", shoe: "#E0483A",
        object: "toaster", leg: 1.02, torso: 1.02, arm: 0.98, w: 0.86, d: 0.54, limb: 0.25, check: "#E48A9A",
        move: PersonMove(bounce: 1.5, lean: 0.16, sway: 1.5, hop: 1.1))
    static let light = PersonLook(skin: "#A8714A", top: "#4B5A6B", legs: "#2F3140", shoe: "#5B3A22", object: "light",
        leg: 1.1, torso: 1.1, arm: 1.08, w: 0.94, d: 0.52, limb: 0.27, vest: "#9CC23A", move: PersonMove(bounce: 0.8,
        lean: 0.12, sway: 0.8, hop: 0.7))
    static func named(_ kind: String) -> PersonLook { ["tv": tv, "cactus": cactus, "toaster": toaster, "light": light][kind]! }
}

let ROBBER_LOOK = PersonLook(skin: "#E2A982", hair: "#1D1917", top: "#2B2E38", legs: "#23242C", shoe: "#17181C",
    style: "robber", leg: 1.1, torso: 1.16, arm: 1.04, w: 0.98, d: 0.56, headSize: 0.6, limb: 0.27, cap: "#23232A",
    mask: "#1A1A1E", sack: "#DDD6C0", sackSize: 1, move: PersonMove(lean: 0.26))
let SANTA_LOOK = PersonLook(skin: "#EEC39E", hair: "#F4F1EA", top: "#C8202A", legs: "#C8202A", shoe: "#1C1A1A",
    style: "santa", leg: 0.94, torso: 1.24, arm: 1.04, w: 1.24, d: 0.84, belly: 0.26, headSize: 0.62, limb: 0.33,
    beard: "#F4F1EA", belt: "#1C1A1A", sack: "#8A5A2E", sackSize: 1.35, move: PersonMove(bounce: 1.2, lean: 0.06,
    sway: 2))

/// `CREW` (game/roadwork.js): who is on shift, one broad and one tall, both in the site's own vest and hat.
let ROADWORK_CREW: [PersonLook] = {
    let builder = castLook("builder")
    let broad = builder.copy(), tall = castLook("tall").copy()
    tall.style = "hardhat"; tall.top = builder.top; tall.shoe = builder.shoe
    for l in [broad, tall] { l.vest = "#FF7A33"; l.hat = "#F0ECE0" }   // PALETTE.hiVis, PALETTE.hardHat
    return [broad, tall]
}()

/// `standardLook`: a look on the build everything that has to put a hand on a ball or a foot on a deck
/// is measured against, so `handAt`, `dribblePose`, `footAt` and the skaters' stances stay true.
func standardLook(body: String, legs: String, hair: String, hat: String? = nil, hatKind: String = "hardhat",
                  hairdo: String? = nil, skirt: Bool = false, earmuffs: String? = nil, shorts: Bool = false,
                  tone: Int = 0) -> PersonLook {
    let P = PeoplePalette.self
    let own = hairdo.map { ["long": "long", "ponytail": "pony"][$0] ?? $0 } ?? ["short", "flat", "mop"][tone % 3]
    return PersonLook(skin: P.skin[(tone * 4 + 2) % P.skin.count], hair: hair, top: body, legs: legs, shoe: P.shoe[tone % P.shoe.count],
                      style: hat != nil ? hatKind : own,
                      leg: 0.95, torso: 1.31, arm: 0.88, w: 1.1, d: 0.56, headSize: 0.58, limb: 0.28,
                      dress: skirt ? body : nil, skirtLength: 0.34, cap: hat, hat: hat, earmuffs: earmuffs, shorts: shorts,
                      upper: 0.5, shoulderX: 0.72, shoulderY: 1.1, hipX: 0.26)
}

/// `dealLook`: somebody new, out of the same parts. `object` forces an object head. The draws come in
/// the web's order, unused ones included.
func dealLook(_ rng: Rng, object: String? = nil) -> PersonLook {
    let P = PeoplePalette.self
    let base = rng.pick(PEOPLE_CAST).look
    let tone = rng.int(0, P.skin.count - 1)
    let look = base.copy()
    look.skin = P.skin[tone]
    let bareLegs = base.legs == base.skin
    let oneCloth = base.legs == base.top
    if bareLegs { look.legs = look.skin }
    else if oneCloth && !look.maxi { look.top = rng.pick(P.suit); look.legs = look.top }
    else if !look.maxi { look.legs = rng.pick(P.legs) }
    if look.lapel != nil { look.lapel = castLook("suit").lapel }
    if !oneCloth {
        look.top = rng.pick(P.top)
        if base.dress == base.top { look.dress = look.top }
    }
    if look.check != nil { look.check = rng.pick(P.top.filter { $0 != look.top }) }
    if look.stripe != nil { look.stripe = rng.pick(P.top.filter { $0 != look.top }) }
    look.shoe = rng.pick(P.shoe)
    let hair = tone >= P.deepSkinFrom ? rng.pick(Array(P.hair[0..<2])) : rng.pick(P.hair)
    let cloth = ["hijab": rng.pick(P.hijab), "turban": rng.pick(P.turban), "mohawk": rng.pick(P.mohawk)]
    look.hair = look.style.flatMap { cloth[$0] } ?? hair
    // Beards go with the hair on the head, except under a turban, where that colour is the cloth.
    if look.beard != nil { look.beard = hair }
    if look.tash != nil { look.tash = hair }
    look.leg *= rng.range(0.94, 1.04)
    look.torso *= rng.range(0.97, 1.03)
    guard let object else { return look }
    look.object = object; look.style = nil; look.beard = nil; look.tash = nil; look.glasses = nil; look.pack = nil; look.stoop = 0
    if object == "cactus" {
        look.skin = ObjectHeads.cactus.skin
        if bareLegs { look.legs = look.skin }
    }
    // The traffic light is the tallest head by a third; on a tall body it reaches the marker overhead.
    if object == "light" { look.leg = min(look.leg, 1.1) }
    return look
}

/// `createLookDeck`: a pack of strangers handed out one at a time, dealt again from the top when it
/// runs dry. One in `strange` has an object head (0: none).
final class LookDeck {
    let looks: [PersonLook]
    private var at = 0
    init(_ rng: Rng, _ size: Int, strange: Int = 25) {
        let STRANGE = ["cactus", "light"]
        var deck = (0..<size).map { i in
            dealLook(rng, object: strange > 0 && i % strange == strange - 1 ? STRANGE[(i / strange) % STRANGE.count] : nil)
        }
        var i = deck.count - 1
        while i > 0 { deck.swapAt(i, rng.int(0, i)); i -= 1 }
        looks = deck
    }
    func next() -> PersonLook { defer { at += 1 }; return looks[at % looks.count] }
}

// MARK: where the joints are

struct EyePlace { var x: Double, y: Double, z: Double, dx = 0.0, w = 0.085, h = 0.21 }

struct PersonDims {
    let leg: Double, hipY: Double, thigh: Double, shin: Double, hipX: Double
    let torso: Double, shoulderX: Double, shoulderY: Double, upper: Double, fore: Double, hand: Double
    let headY: Double, headHeight: Double, bow: Double, stoop: Double, front: Double
    /// Half width and depth of a skirt at the waist and at the hem.
    let skirtLength: Double, skirtTop: SIMD2<Double>, skirtHem: SIMD2<Double>, legHalf: Double
    let eyes: EyePlace
    /// Hair that hangs and swings: where it is tied on, from the middle of the head.
    let tail: (y: Double, z: Double)?

    init(_ S: PersonLook) {
        let L = S.leg + BLOCK_ANKLE
        let head = S.object.map { PERSON_HEADS[$0]! }
        let H = S.headSize
        headHeight = head?.height ?? H * 1.06
        leg = S.leg; hipY = L; thigh = L / 2; shin = L / 2 - BLOCK_ANKLE
        hipX = S.hipX ?? (S.hip ?? S.w) * 0.26
        torso = S.torso
        shoulderX = S.shoulderX ?? S.w / 2 + S.limb * 0.48
        shoulderY = S.shoulderY ?? S.torso * 0.84
        upper = S.upper ?? S.arm / 2
        fore = S.arm - upper
        hand = max(0.25, S.limb * 1.05)
        headY = headHeight / 2 + 0.03
        bow = S.bow; stoop = S.stoop
        front = S.belly + max(0, S.d - 0.55)
        skirtLength = S.dress != nil ? S.leg * (S.maxi ? 0.86 : S.skirtLength ?? 0.46) : 0
        let w = hipWidth(S)
        skirtTop = SIMD2(w * 0.495, S.d / 2)
        skirtHem = SIMD2(w * (S.maxi ? 0.56 : 0.65), S.d * (S.maxi ? 0.66 : 0.8))
        legHalf = (S.thigh ?? S.limb * 1.28) / 2
        eyes = head?.eyes ?? EyePlace(x: H * 0.2, y: 0.055, z: H * 0.495)
        switch S.style {
        case "pony": tail = (H * 0.53 - 0.06, -H * 0.72)
        case "long": tail = (-H * 0.32, -H * 0.5)
        default: tail = nil
        }
    }
}

private func hipWidth(_ S: PersonLook) -> Double { S.hip ?? S.w * 0.9 }

// MARK: the boxes

/// A person's mesh: every vertex wholly on one bone. `spans` is where each bone's run of vertices
/// starts and stops, which is what the skinning loop walks.
struct PersonGeometry {
    var positions: [SIMD3<Float>] = [], normals: [SIMD3<Float>] = []
    var colors: [Float] = [], bones: [UInt8] = [], indices: [UInt32] = []
    var spans: [(bone: Int, from: Int, to: Int)] = []
}

/// Below this a rounded corner is under a tenth of a pixel, and a plain box is a quarter the triangles.
private let SOFT_FROM = 0.13

/// Collects boxes into one indexed mesh, 24 vertices each: three to a corner, one on each face it
/// touches, carrying that face's normal. Soft, each is pulled in from its face's edges and the gaps are
/// bridged by chamfers that shade from one normal to the next: a rounded edge for 44 triangles.
private struct Builder {
    var g = PersonGeometry()

    /// `size` is [w, h, d], or [w, h, d, topW, topD] for a box whose top is another size. `turn` is Euler XYZ.
    mutating func box(_ bone: BlockBone, _ size: [Double], _ hex: String, _ pos: T3Vec = T3Vec(0, 0, 0),
                      _ turn: T3Vec = T3Vec(0, 0, 0), _ round: Double = 0.07) {
        let w = size[0], h = size[1], d = size[2]
        let tw = size.count > 3 ? size[3] : w, td = size.count > 4 ? size[4] : d
        let thin = min(w, h, d, tw, td)
        let r = thin >= SOFT_FROM ? min(round, thin * 0.28) : 0
        let base = UInt32(g.positions.count)
        let q = T3Quat(euler: turn), m = T3Mat4(position: pos, quaternion: q, scale: T3Vec(1, 1, 1))
        let o = T3Mat4(position: T3Vec(0, 0, 0), quaternion: q, scale: T3Vec(1, 1, 1))
        let c = personColor(hex)
        for corner in 0..<8 {
            let sx: Double = corner & 1 != 0 ? 1 : -1
            let sy: Double = corner & 2 != 0 ? 1 : -1
            let sz: Double = corner & 4 != 0 ? 1 : -1
            let hx = (sy > 0 ? tw : w) / 2
            let hz = (sy > 0 ? td : d) / 2
            for face in 0..<3 {
                let v = t3Apply(T3Vec(sx * (face == 0 ? hx : hx - r), sy * (face == 1 ? h / 2 : h / 2 - r),
                                      sz * (face == 2 ? hz : hz - r)), m)
                let n = face == 0 ? T3Vec(sx, (w - tw) / (2 * h), 0) : face == 1 ? T3Vec(0, sy, 0) : T3Vec(0, (d - td) / (2 * h), sz)
                let t = t3Apply(t3SetLength(n, 1), o)
                g.positions.append(SIMD3(Float(v.x), Float(v.y), Float(v.z)))
                g.normals.append(SIMD3(Float(t.x), Float(t.y), Float(t.z)))
                g.colors.append(Float(c.x)); g.colors.append(Float(c.y)); g.colors.append(Float(c.z))
                g.bones.append(UInt8(bone.rawValue))
            }
        }
        for i in r > 0 ? BOX_TRIS.soft : BOX_TRIS.hard { g.indices.append(base + i) }
        let to = g.positions.count
        if let last = g.spans.last, last.bone == bone.rawValue { g.spans[g.spans.count - 1].to = to }
        else { g.spans.append((bone.rawValue, Int(base), to)) }
    }
}

/// The triangles of a box, worked out once on a unit cube and wound to face outwards.
private let BOX_TRIS: (hard: [UInt32], soft: [UInt32]) = {
    func id(_ s: [Int], _ face: Int) -> Int { ((s[0] > 0 ? 1 : 0) | (s[1] > 0 ? 2 : 0) | (s[2] > 0 ? 4 : 0)) * 3 + face }
    func place(_ i: Int) -> [Double] {
        let corner = i / 3
        let s: [Double] = [corner & 1 != 0 ? 1 : -1, corner & 2 != 0 ? 1 : -1, corner & 4 != 0 ? 1 : -1]
        return (0..<3).map { s[$0] * ($0 == i % 3 ? 1 : 0.8) }
    }
    func facing(_ a: Int, _ b: Int, _ c: Int) -> [Int] {
        let A = place(a), B = place(b), D = place(c)
        let u = (0..<3).map { B[$0] - A[$0] }, w = (0..<3).map { D[$0] - A[$0] }
        let cross = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
        // The box is convex about the origin, so outwards is away from it.
        var sum = 0.0
        for i in 0..<3 { sum += cross[i] * (A[i] + B[i] + D[i]) }
        return sum > 0 ? [a, b, c] : [a, c, b]
    }
    func quad(_ a: Int, _ b: Int, _ c: Int, _ d: Int) -> [Int] { facing(a, b, c) + facing(a, c, d) }
    func pick(_ axis: Int, _ s: Int, _ t: Int, _ u: Int) -> [Int] { axis == 0 ? [s, t, u] : axis == 1 ? [u, s, t] : [t, u, s] }
    var faces: [Int] = []
    for axis in 0..<3 {
        for s in [-1, 1] {
            let p = { (t: Int, u: Int) in id(pick(axis, s, t, u), axis) }
            faces += quad(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1))
        }
    }
    var soft = faces
    for axis in 0..<3 {
        let f1 = (axis + 1) % 3, f2 = (axis + 2) % 3
        for t in [-1, 1] {
            for u in [-1, 1] {
                let p = { (s: Int, face: Int) in id(pick(axis, s, t, u), face) }
                soft += quad(p(-1, f1), p(1, f1), p(1, f2), p(-1, f2))
            }
        }
    }
    for sx in [-1, 1] { for sy in [-1, 1] { for sz in [-1, 1] {
        soft += facing(id([sx, sy, sz], 0), id([sx, sy, sz], 1), id([sx, sy, sz], 2))
    } } }
    return (faces.map { UInt32($0) }, soft.map { UInt32($0) })
}()

// MARK: a person

private let SIDES: [Double] = [1, -1]

private func buildPerson(_ S: PersonLook) -> PersonGeometry {
    var B = Builder()
    let D = S.dims
    trunk(&B, S, D)
    limbs(&B, S, D)
    if let object = S.object {
        for p in PERSON_HEADS[object]!.parts {
            B.box(p.bone, p.size, p.hex, p.bone == .head ? p.pos + T3Vec(0, D.headY, 0) : p.pos, p.turn, p.round)
        }
        B.box(.head, [0.26, 0.26, 0.26], S.skin, T3Vec(0, -0.02, 0))
    } else {
        head(&B, S, D)
    }
    // Tall, dark, and each on its own bone so it can shut.
    for eye in [BlockBone.eyeL, .eyeR] { B.box(eye, [D.eyes.w, D.eyes.h, 0.05], PeoplePalette.ink) }
    if let sack = S.sack {
        // Hung under the left hand; the bone it is on is kept plumb.
        let k = S.sackSize
        B.box(.prop, [0.54 * k, 0.52 * k, 0.48 * k], sack, T3Vec(0, -0.32 * k, 0.04), T3Vec(0, 0, 0), 0.12)
        B.box(.prop, [0.2 * k, 0.18 * k, 0.2 * k], sack, T3Vec(0, -0.03, 0.04))
    }
    return B.g
}

/// Chest, belly, hips, skirt, and everything worn on them. The trunk's bone is at the hips.
private func trunk(_ B: inout Builder, _ S: PersonLook, _ D: PersonDims) {
    let W = S.w, T = S.torso, belly = S.belly
    let y0 = 0.12
    let h = T - y0
    let front = S.d / 2
    let hw = hipWidth(S)
    func add(_ size: [Double], _ hex: String, _ x: Double, _ y: Double, _ z: Double, _ turn: T3Vec = T3Vec(0, 0, 0), _ round: Double = 0.07) {
        B.box(.trunk, size, hex, T3Vec(x, y, z), turn, round)
    }

    B.box(.pelvis, [hw, S.maxi ? 0.35 : 0.3, S.d * 0.97], S.dress ?? S.legs, T3Vec(0, 0.06, belly * 0.25))
    if let waist = S.waist {
        add([waist, h * 0.66, S.d * 0.84, W, S.d], S.top, 0, y0 + h * 0.67, 0)
        add([hw * 0.9, h * 0.36, S.d * 0.95, waist, S.d * 0.84], S.top, 0, y0 + h * 0.17, 0)
    } else {
        add([W, h, S.d], S.top, 0, y0 + h / 2, 0)
    }
    if belly != 0 { add([W * 1.02, h * 0.62, S.d + belly], S.top, 0, y0 + h * 0.31, belly * 0.42, T3Vec(0, 0, 0), 0.16) }
    if let check = S.check {
        let rows = S.rugby ? [0.2, 0.46, 0.72] : [0.16, 0.42, 0.68, 0.9]
        for k in rows { add([W + 0.02, h * (S.rugby ? 0.13 : 0.07), S.d + 0.02], check, 0, y0 + h * k, 0) }
        // Uprights 0.01 further out than the rows they cross.
        if !S.rugby { for x in [-0.34, 0, 0.34] { add([0.07, h * 0.96, S.d + 0.04], check, x * W, y0 + h / 2, 0) } }
    }
    if let shirt = S.shirt {
        add([0.3, h * 0.55, 0.05], shirt, 0, y0 + h * 0.7, front + 0.005)
        if let tie = S.tie { add([0.1, h * 0.46, 0.05], tie, 0, y0 + h * 0.72, front + 0.03) }
    } else if let tie = S.tie {
        add([0.15, h * 0.42, 0.05], tie, 0, y0 + h * 0.76, front + 0.02)
        add([0.17, h * 0.42, 0.05], tie, 0, y0 + h * 0.42, front + belly * 0.92 + 0.02)
    }
    if let pack = S.pack {
        add([W * 0.86, h * 0.8, 0.32], pack, 0, y0 + h * 0.52, -front - 0.15)
        add([W * 0.6, h * 0.3, 0.1], PeoplePalette.packFlap, 0, y0 + h * 0.34, -front - 0.33)
        for s in SIDES { add([0.1, h * 0.7, 0.04], pack, s * W * 0.32, y0 + h * 0.6, front + 0.015) }
    }
    if let vest = S.vest {
        add([W + 0.03, h * 0.88, S.d + 0.03], vest, 0, y0 + h * 0.46, 0)
        add([0.16, h * 0.84, 0.05], S.top, 0, y0 + h * 0.46, front + 0.01)
        for k in [0.26, 0.56] { add([W + 0.06, 0.1, S.d + 0.09], PeoplePalette.band, 0, y0 + h * k, 0) }
    }
    if let apron = S.apron { add([W * 0.74, h * 0.66, 0.05], apron, 0, y0 + h * 0.4, front + belly * 0.92 + 0.02) }
    if let lapel = S.lapel { for s in SIDES { add([0.13, h * 0.56, 0.05], lapel, s * 0.14, y0 + h * 0.7, front + 0.03, T3Vec(0, 0, -s * 0.24)) } }
    if let stripe = S.stripe { add([W + 0.02, h * 0.18, S.d + 0.02], stripe, 0, y0 + h * 0.58, 0) }
    if S.buttons { add([0.05, h * 0.86, 0.03], PeoplePalette.button, 0, y0 + h * 0.5, front + 0.01) }
    if S.neckline { add([0.34, 0.1, 0.05], S.skin, 0, T - 0.08, front + 0.005) }
    if let belt = S.belt {
        add([W + 0.05, 0.17, S.d + belly + 0.05], belt, 0, y0 + h * 0.2, belly * 0.42)
        add([0.18, h * 0.9, S.d + 0.03], PeoplePalette.santaFur, 0, y0 + h * 0.5, 0)
    }
    if S.style == "hijab" { add([W * 0.98, 0.34, S.d * 1.12, S.headSize * 0.8, S.headSize * 0.8], S.hair!, 0, T - 0.05, 0) }

    if let dress = S.dress {
        let L = D.skirtLength
        B.box(.skirt, [D.skirtHem.x * 2, L, D.skirtHem.y * 2, D.skirtTop.x * 2, D.skirtTop.y * 2], dress, T3Vec(0, -L / 2 + 0.02, 0))
    }
}

private func limbs(_ B: inout Builder, _ S: PersonLook, _ D: PersonDims) {
    let arm = S.limb
    let thigh = S.thigh ?? arm * 1.28
    let bare = S.legs == S.skin
    let LAP = 0.06
    let none = T3Vec(0, 0, 0)
    for side in [-1.0, 1.0] {
        let R = side > 0
        let sleeve = S.rugby ? S.check ?? S.top : S.top
        let fore = S.bareArms || S.shorts ? S.skin : S.top
        let calf = S.shorts ? S.skin : S.legs
        B.box(R ? .armR : .armL, [arm, D.upper + LAP, arm], sleeve, T3Vec(0, -D.upper / 2, 0), none, 0.05)
        B.box(R ? .foreR : .foreL, [arm * 0.9, D.fore + LAP, arm * 0.9], fore, T3Vec(0, -D.fore / 2, 0), none, 0.05)
        B.box(R ? .legR : .legL, [thigh, D.thigh + LAP, thigh * 1.02], S.legs, T3Vec(0, -D.thigh / 2, 0), none, 0.05)
        B.box(R ? .shinR : .shinL, [thigh * (bare ? 0.86 : 0.9), D.shin + LAP, thigh * (bare ? 0.86 : 0.9)], calf, T3Vec(0, -D.shin / 2, 0), none, 0.05)
        // A mitten with a thumb on the inside.
        let g = D.hand, hand: BlockBone = R ? .handR : .handL
        B.box(hand, [g, g * 1.12, g * 0.72], S.skin, T3Vec(0, -g * 0.42, 0))
        B.box(hand, [g * 0.32, g * 0.62, g * 0.36], S.skin, T3Vec(-side * g * 0.58, -g * 0.22, g * 0.1), T3Vec(0, 0, -side * 0.5))
        // A shoe, longer in front of the ankle than behind, on a sole that is nearly always dark.
        let f = max(0.29, thigh * 1.05), foot: BlockBone = R ? .footR : .footL
        let pale = S.shoe == PeoplePalette.shoe[0]
        B.box(foot, [f, 0.2, f * 1.75], S.shoe, T3Vec(0, -0.09, f * 0.36))
        B.box(foot, [f * 1.05, 0.06, f * 1.82], pale ? PeoplePalette.solePale : PeoplePalette.soleDark, T3Vec(0, -0.17, f * 0.36))
    }
}

/// The head's bone is the neck; everything here is measured from the middle of the head above it.
private func head(_ B: inout Builder, _ S: PersonLook, _ D: PersonDims) {
    let P = PeoplePalette.self
    let H = S.headSize
    let hh = H * 1.06
    let top = hh / 2
    let hair = S.hair ?? "#FFFFFF"
    let none = T3Vec(0, 0, 0)
    func add(_ size: [Double], _ hex: String, _ x: Double = 0, _ y: Double = 0, _ z: Double = 0, _ turn: T3Vec = T3Vec(0, 0, 0), _ round: Double = 0.07) {
        B.box(.head, size, hex, T3Vec(x, y + D.headY, z), turn, round)
    }
    func slab(_ w: Double, _ y: Double, _ thick: Double = 0.2) { add([H * w, thick, H * w], hair, 0, y, 0) }
    func back(_ tall: Double, _ deep: Double, _ y: Double, _ z: Double, _ hex: String, _ w: Double = 1.08) { add([H * w, hh * tall, H * deep], hex, 0, y, z) }

    add([H, hh, H * 0.98], S.skin)
    add([H * 0.42, 0.22, H * 0.42], S.style == "hijab" ? hair : S.skin, 0, -top - 0.05, 0)

    switch S.style {
    case "flat":
        slab(1.08, top + 0.1, 0.34)
    case "short":
        slab(1.1, top + 0.04)
        back(0.5, 0.4, top - hh * 0.22, -H * 0.36, hair, 1.12)
    case "bald":
        for s in SIDES { add([0.09, hh * 0.3, H * 0.6], hair, s * H * 0.51, 0.02, -H * 0.18) }
        add([H * 0.96, hh * 0.3, 0.09], hair, 0, 0.02, -H * 0.5)
    case "long":
        slab(1.12, top + 0.03)
        add([H * 1.09, hh * 0.95, 0.16], hair, 0, 0.03, -H * 0.5)
        for s in SIDES { add([0.12, hh, H * 0.62], hair, s * H * 0.52, -0.02, -H * 0.2) }
        add([H * 0.62, 0.1, 0.08], hair, H * 0.17, top - 0.035, H * 0.51)
        B.box(.tail, [H * 1.12, 0.86, 0.17], hair, T3Vec(0, -0.38, 0))
    case "pony":
        slab(1.1, top + 0.03)
        back(0.6, 0.4, top - hh * 0.26, -H * 0.35, hair)
        add([0.26, 0.26, 0.24], hair, 0, top - 0.02, -H * 0.62)
        B.box(.tail, [0.2, 0.7, 0.18], hair, T3Vec(0, -0.34, 0))
    case "bun":
        slab(1.1, top + 0.03)
        back(0.55, 0.42, top - hh * 0.25, -H * 0.34, hair)
        add([0.32, 0.28, 0.32], hair, 0, top + 0.24, -0.12)
    case "afro":
        add([H * 1.9, hh * 1.15, H * 1.62], hair, 0, top * 0.92, -H * 0.36, none, 0.2)
        add([H * 1.6, hh * 0.42, H * 0.7], hair, 0, top + 0.1, H * 0.12, none, 0.12)
        for s in SIDES { add([0.05, 0.17, 0.17], P.earring, s * (H * 0.5 + 0.03), -0.2, 0.1) }
    case "mop":
        slab(1.14, top + 0.05, 0.26)
        back(0.5, 0.5, top - hh * 0.2, -H * 0.32, hair, 1.12)
        for (x, a) in [(-0.3, 0.2), (0, -0.1), (0.28, 0.25)] { add([H * 0.32, 0.2, 0.1], hair, x * H, top - 0.06, H * 0.53, T3Vec(0, 0, a)) }
        add([0.16, 0.2, 0.16], hair, 0.05, top + 0.24, -0.05, T3Vec(0.2, 0, 0.4))
    case "hijab":
        add([H * 1.18, hh * 0.24, H * 1.18], hair, 0, top + 0.03, 0)
        back(1.2, 0.66, -0.02, -H * 0.28, hair, 1.17)
        for s in SIDES { add([0.14, hh * 1.14, H * 1.14], hair, s * H * 0.53, -0.03, 0) }
        add([H * 1.16, 0.18, H * 1.16], hair, 0, -top - 0.01, 0)
    case "turban":
        add([H * 1.2, 0.2, H * 1.2], hair, 0, top - 0.01, 0, T3Vec(0.06, 0, 0.09))
        add([H * 1.26, 0.2, H * 1.24], hair, 0, top + 0.13, -0.01, T3Vec(0.02, 0, -0.1))
        add([H * 1.06, 0.2, H * 1.06], hair, 0, top + 0.27, -0.03, T3Vec(0, 0, 0.07))
        add([H * 0.2, 0.3, 0.07], P.turbanPin, 0, top + 0.12, H * 0.62)
    case "locs":
        slab(1.12, top + 0.04, 0.22)
        for i in 0..<9 {
            let a = -2 + Double(i) / 2, k = Double(i % 3)
            add([0.13, 0.62 + k * 0.1, 0.13], i % 4 == 1 ? P.bead : hair, sin(a) * H * 0.55, -0.02 - k * 0.05, -cos(a) * H * 0.55)
        }
    case "mohawk":
        for n in 0..<5 {
            let i = Double(n)
            add([0.13, 0.42 - abs(i - 1.6) * 0.06, 0.17], hair, 0, top + 0.17 - max(0, i - 3) * 0.16, H * (0.4 - i * 0.24), T3Vec((i - 1.5) * -0.22, 0, 0))
        }
    case "bob":
        slab(1.14, top + 0.03)
        back(0.86, 0.52, 0, -H * 0.33, hair, 1.13)
        for s in SIDES { add([0.12, hh * 0.84, H * 0.98], hair, s * H * 0.54, 0, -0.06) }
        add([H * 1.1, 0.12, 0.09], hair, 0, top - 0.03, H * 0.53)
    case "hood":
        add([H * 1.22, hh * 0.24, H * 1.12], S.top, 0, top + 0.05, -0.05)
        back(1.1, 0.5, 0.02, -H * 0.4, S.top, 1.21)
        for s in SIDES {
            add([0.13, hh * 1.05, H * 0.95], S.top, s * H * 0.55, 0, -0.07)
            add([0.13, 0.28, 0.28], P.trim, s * (H * 0.55 + 0.1), 0.02, 0.02)
        }
        add([H * 1.36, 0.08, 0.13], P.trim, 0, top + 0.21, 0.02)
    case "hardhat":
        let hat = S.hat ?? P.hat
        add([H * 1.2, 0.26, H * 1.24], hat, 0, top + 0.06, 0, none, 0.1)
        add([H * 1.3, 0.06, H * 1.6], hat, 0, top - 0.04, H * 0.1)
        add([0.14, 0.1, H * 1.1], S.hat ?? P.hatRidge, 0, top + 0.21, 0)
        back(0.4, 0.3, 0.04, -H * 0.38, hair, 1.06)
    case "cap":
        let cap = S.cap ?? "#FFFFFF"
        add([H * 1.18, 0.16, H * 1.2], cap, 0, top + 0.03, -0.03, T3Vec(0.05, 0, 0))
        add([H * 1.02, 0.06, 0.3], cap, 0, top - 0.02, H * 0.66, T3Vec(0.12, 0, 0))
        back(0.42, 0.3, 0.03, -H * 0.38, hair, 1.06)
    case "chef":
        add([H * 1.1, 0.24, H * 1.1], P.chefHat, 0, top + 0.06, 0)
        add([H * 1.36, 0.34, H * 1.36], P.chefHat, 0.02, top + 0.32, -0.02, T3Vec(0, 0, 0.08), 0.14)
        back(0.4, 0.3, 0, -H * 0.38, hair, 1.06)
    case "robber":
        add([H * 1.1, 0.19, H * 1.08], S.mask!, 0, 0.055, 0)
        add([H * 1.16, 0.3, H * 1.16], S.cap!, 0, top + 0.03, 0, none, 0.1)
    case "santa":
        add([H * 1.24, 0.15, H * 1.24], P.santaFur, 0, top + 0.02, 0)
        add([H * 1.02, 0.34, H * 1.02, H * 0.7, H * 0.7], P.santaRed, 0, top + 0.24, -0.02)
        add([H * 0.62, 0.28, H * 0.62, H * 0.34, H * 0.34], P.santaRed, 0.02, top + 0.48, -0.1, T3Vec(-0.4, 0, -0.2))
        add([0.2, 0.2, 0.2], P.santaFur, 0.08, top + 0.6, -0.24)
    default: break
    }

    if let beard = S.beard {
        add([H * 1.06, hh * (S.style == "turban" ? 0.5 : 0.42), H * 0.55], beard, 0, -hh * 0.36, H * 0.29)
        add([H * 0.36, 0.05, 0.05], P.lip, 0, -hh * 0.27, H * 0.565)
    }
    if let tash = S.tash { add([H * 0.6, 0.11, 0.1], tash, 0, -hh * 0.2, H * 0.51) }
    if let glasses = S.glasses {
        let z = H * 0.53
        for s in SIDES {
            for y in [0.18, -0.08] { add([0.26, 0.04, 0.04], glasses, s * 0.14, y, z) }
            add([0.04, 0.25, 0.035], glasses, s * 0.255, 0.05, z)
        }
    }
    if let muffs = S.earmuffs {
        add([H * 1.24, 0.08, 0.13], muffs, 0, top + 0.19, 0.02)
        for s in SIDES {
            add([0.06, 0.4, 0.13], muffs, s * H * 0.62, top, 0.02)
            add([0.17, 0.3, 0.3], muffs, s * H * 0.62, 0, 0.02)
        }
    }
}

/// What an object-head wears. `height` places the neck under it, `eyes` the eyes on it, and the parts
/// on the gadget bones are the ones that move: `a` and `b` say where they are pinned (from the middle
/// of the head), BlockPerson.swift what they do.
struct PersonHead {
    struct Part { var bone: BlockBone, size: [Double], hex: String, pos = T3Vec(0, 0, 0), turn = T3Vec(0, 0, 0), round = 0.07 }
    let height: Double, eyes: EyePlace, a: T3Vec, b: T3Vec
    let parts: [Part]
}

let PERSON_HEADS: [String: PersonHead] = {
    var parts: [PersonHead.Part] = []
    func add(_ bone: BlockBone, _ size: [Double], _ color: String, _ x: Double = 0, _ y: Double = 0, _ z: Double = 0,
             _ turn: T3Vec = T3Vec(0, 0, 0), _ round: Double = 0.07) {
        parts.append(.init(bone: bone, size: size, hex: PeoplePalette.heads[color] ?? color, pos: T3Vec(x, y, z), turn: turn, round: round))
    }
    func taken() -> [PersonHead.Part] { defer { parts = [] }; return parts }
    let none = T3Vec(0, 0, 0)
    var out: [String: PersonHead] = [:]

    add(.head, [1.12, 0.84, 0.7], "tvCase", 0, 0, 0, none, 0.1)
    add(.head, [0.82, 0.68, 0.06], "tvFrame", -0.1, 0, 0.345)
    add(.head, [0.72, 0.58, 0.05], "tvScreen", -0.1, 0, 0.365)
    for y in [0.2, 0.04] { add(.head, [0.1, 0.1, 0.08], "tvKnob", 0.43, y, 0.37) }
    for y in [-0.14, -0.21] { add(.head, [0.12, 0.03, 0.04], "tvFrame", 0.43, y, 0.355) }
    add(.head, [0.34, 0.08, 0.24], "tvFrame", 0, 0.45, -0.05)
    for g in [BlockBone.gadgetA, .gadgetB] {
        add(g, [0.055, 0.56, 0.055], "tvAerial", 0, 0.28, 0)
        add(g, [0.13, 0.13, 0.13], "tvCase", 0, 0.58, 0)
    }
    out["tv"] = PersonHead(height: 0.84, eyes: EyePlace(x: 0.15, y: 0.02, z: 0.392, dx: -0.1),
                           a: T3Vec(0.07, 0.46, -0.05), b: T3Vec(-0.07, 0.46, -0.05), parts: taken())

    add(.head, [0.52, 0.34, 0.5, 0.66, 0.62], "pot", 0, -0.28, 0)
    add(.head, [0.74, 0.12, 0.7], "potRim", 0, -0.11, 0)
    add(.head, [0.5, 0.98, 0.5], "cactus", 0, 0.37, 0, none, 0.1)
    for x in [-0.25, 0.25] { for z in [-0.12, 0.12] { add(.head, [0.05, 0.76, 0.07], "cactusRib", x, 0.37, z) } }
    add(.head, [0.3, 0.19, 0.2], "cactus", 0.36, 0.3, 0)
    add(.head, [0.19, 0.46, 0.21], "cactus", 0.47, 0.46, 0)
    add(.head, [0.26, 0.18, 0.2], "cactus", -0.34, 0.16, 0)
    add(.head, [0.18, 0.36, 0.21], "cactus", -0.43, 0.29, 0)
    for (x, y) in [(-0.17, 0.62), (0.17, 0.66), (-0.02, 0.72), (0.17, 0.04), (-0.17, 0.08)] { add(.head, [0.04, 0.04, 0.12], "spine", x, y, 0.22) }
    add(.gadgetA, [0.14, 0.12, 0.14], "pollen", 0, 0.09, 0)
    for (x, z) in [(1.0, 0.0), (-1, 0), (0, 1), (0, -1)] {
        add(.gadgetA, [x != 0 ? 0.22 : 0.18, 0.08, z != 0 ? 0.22 : 0.18], "petal", x * 0.16, 0.05, z * 0.16, T3Vec(z * -0.35, 0, x * 0.35))
    }
    out["cactus"] = PersonHead(height: 0.9, eyes: EyePlace(x: 0.12, y: 0.28, z: 0.26), a: T3Vec(0.05, 0.87, 0.05), b: none, parts: taken())

    add(.head, [1.1, 0.72, 0.64], "toaster", 0, 0.02, 0, none, 0.14)
    add(.head, [1.14, 0.1, 0.68], "toasterTrim", 0, -0.35, 0)
    for z in [0.12, -0.12] { add(.head, [0.78, 0.05, 0.13], "slot", 0, 0.37, z) }
    add(.head, [0.05, 0.4, 0.09], "toasterTrim", 0.55, 0.04, 0)
    add(.head, [0.13, 0.08, 0.2], PeoplePalette.trim, 0.6, 0.14, 0)
    for g in [BlockBone.gadgetA, .gadgetB] {
        add(g, [0.6, 0.56, 0.09], "crust")
        add(g, [0.48, 0.44, 0.11], "bread")
    }
    out["toaster"] = PersonHead(height: 0.78, eyes: EyePlace(x: 0.2, y: 0.04, z: 0.325), a: T3Vec(0, 0.28, 0.12), b: T3Vec(0, 0.28, -0.12), parts: taken())

    // The two lamps that come on. Each swells out over its own dark one.
    add(.head, [0.56, 1.24, 0.42], "light", 0, 0, 0, none, 0.08)
    add(.head, [0.46, 1.14, 0.06], "lightFace", 0, 0, 0.2)
    for (y, off) in [(0.37, "redOff"), (0, "amberOff"), (-0.37, "greenOff")] {
        add(.head, [0.31, 0.3, 0.06], off, 0, y, 0.225)
        add(.head, [0.42, 0.05, 0.24], "light", 0, y + 0.18, 0.3)
        for s in SIDES { add(.head, [0.04, 0.2, 0.18], "light", s * 0.2, y + 0.09, 0.27) }
    }
    add(.gadgetA, [0.32, 0.31, 0.07], "red")
    add(.gadgetB, [0.32, 0.31, 0.07], "green")
    out["light"] = PersonHead(height: 1.22, eyes: EyePlace(x: 0.095, y: -0.37, z: 0.29, w: 0.065, h: 0.16), a: T3Vec(0, 0.37, 0.24), b: T3Vec(0, -0.37, 0.24), parts: taken())
    return out
}()
