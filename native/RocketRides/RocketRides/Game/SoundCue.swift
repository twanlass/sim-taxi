import Foundation

/// What the game asks of the ear and the hand, at the main.js line that asks it: `sfx.play`,
/// `sfx.locoOn` and `haptic(name)` beside the pedals, the picker, the street's smashes, the story
/// and the run flow. `Game/` has no audio and no UIKit (the Mac trace tools compile it alone), so it
/// names the moment on `Game.onSound` and Audio/GameSound.swift plays it, through `GameAudio.Event`
/// where main.js pairs a sound with a buzz. Nothing here feeds back into the game: a cue is fired
/// and forgotten, so the traces are the same with the sound on, off or absent.
enum SoundCue {
    /// A bare `haptic(name)`: the run flow's `perfect`/`perfect-lost`, the story's beats, a fare tap.
    case haptic(String)
    /// A tap on the taxi honks it (L4951). No haptic: it is not an order.
    case horn
    /// `kickLocoMode` (L6831): the frame `boost.press()` answered true.
    case loco(crashed: Bool)
    /// The brake pedal going down (`holdBrake`, L6992-7030), at the taxi's speed then.
    case brakePedal(v: Double)
    /// A drift kick, a spin's kick, the race's rocket start (L9549, L9579, L3772): `drift-kick` and the whoosh.
    case kick
    /// A patrol lighting up (`onSpotted`, L2136): `pick`, and the chirp from the cruiser.
    case copSpotted(x: Double, z: Double)
    /// The ram that ends the run in a bust (`bustByPolice`, L4425).
    case bustRam
    /// Something starts going round on the oil (main.js `copSquealAt`), heard from the taxi.
    case copSkid(x: Double, z: Double)
    /// The cab door shutting behind the robber as the getaway starts (L9220).
    case robberDoorSlam
    /// The bank job's cut (bankjob.js `play`, main.js L2992): a door, the bystander's shout.
    case play(String, x: Double?, z: Double?, gain: Double = 1)
    /// The race's fishtail is TaxiFx's own; the losing racer's skid as it pulls up (L3812).
    case raceSkid(x: Double, z: Double)
    /// Through the roadworks' trestle (L3383-3391): `stunt` is the Stuntman's buzz (not on the way out).
    case roadworkSmash(stunt: Bool)
    /// Over the roadworks' rubble (L3400).
    case roadworkBump(amp: Double)
    /// A post box or a hot-dog cart (L3408).
    case propSmash(cart: Bool)
    /// ...and one coming down again after its flight (`streetProps.onLand`).
    case propLand(Double)
    /// A fire hydrant off at its bolts: haptic `drift-kick` and the crash, pitched up to a casting going.
    case hydrantSmash
    /// Through a wooden fence, `boards` of it at once: haptic `drift-kick` and the crash, pitched up.
    case fenceSmash(boards: Int)
    /// A ramp truck's cone off the taxi's bumper (main.js `rampTrucks.onKnock`).
    case coneKnock(v: Double)
    /// The flatbed's load through the taxi (L3521); a spilled box punted by it (L3539).
    case flatbedSmash, boxPunt
    /// A drawbridge gate arm the taxi snapped (main.js `onSnap`).
    case armSnap
    /// Through the graveyard wall (main.js `smashGraveWall`), `into` u/s straight in: the crash and the bump, haptic `bump`.
    case graveSmash(into: Double)
    /// A headstone or the statue knocked over (main.js `knockGraveMarkers`): haptic `drift-kick`.
    case graveKnock(statue: Bool)
    /// A frame the world is frozen for: the robber's line, the bank job's cut, the racer's question (L9193-9214).
    case still
}
