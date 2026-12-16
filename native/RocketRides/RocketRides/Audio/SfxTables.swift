import Foundation

// game/sfx.js, the tables: which files there are, what the game calls each sound, which are beds,
// which are heard from somewhere, the mix tree, the radio's running order and the dash radio's
// numbers. Same names, same values, same order (the order is load-bearing: nodes are made by
// walking these, and the trace compares node for node).
//
// The files are the web's own, `assets/audio/*.m4a`, shipped in the bundle as a folder reference
// (`audio/`) rather than copied into the native tree: a re-delivery lands in both builds at once.

/// The designer's files, keyed by the designer's own names so a re-delivery drops straight in.
let SFX_FILES: [String] = [
    "01_ENG_idle_loop",
    "02_IMPACT_bump_A", "02_IMPACT_bump_B", "02_IMPACT_bump_C",
    "03_ENG_accel_A", "03_ENG_accel_B", "03_ENG_accel_C", "03_ENG_accel_D", "03_ENG_accel_E",
    "04_ENG_brake_A", "04_ENG_brake_B", "04_ENG_brake_C",
    "05_LOCO_activate_A", "05_LOCO_activate_B", "05_LOCO_activate_C",
    "06_LOCO_engine_loop",
    "07_LOCO_launch_A", "07_LOCO_launch_B", "07_LOCO_launch_C",
    "08_LOCO_brake_hard_A", "08_LOCO_brake_hard_B", "08_LOCO_brake_hard_C",
    "09_LOCO_skid_turn_A", "09_LOCO_skid_turn_B", "09_LOCO_skid_turn_C",
    "10_DOOR_open_A", "10_DOOR_open_B", "10_DOOR_open_C",
    "11_DOOR_close_A", "11_DOOR_close_B", "11_DOOR_close_C",
    "12_IMPACT_crash_A", "12_IMPACT_crash_B", "12_IMPACT_crash_C",
    "13_JUMP_takeoff_A", "13_JUMP_takeoff_B", "13_JUMP_takeoff_C",
    "14_JUMP_land_A", "14_JUMP_land_B", "14_JUMP_land_C",
    "15_SIGNAL_turn",
    "17_BURGER_drive_through",
    "18_HORN_honk",
    // Block 2 (Nicolás, October 2026, the final delivery): the city around the taxi rather than the
    // taxi. Its numbering restarts at 16 on the designer's own sheet, so 16-18 here are not the
    // burger and horn above; the names differ, which is all the table cares about.
    "16_SCN_spawn_A", "16_SCN_spawn_B", "16_SCN_spawn_C",
    "17_SCN_gate",
    "18_SCN_bridge",
    "19_AMB_city_loop_B_ST",
    "20_AMB_construction_loop_MONO",
    "21_SCN_birds_soft_A", "21_SCN_birds_soft_B", "21_SCN_birds_soft_C",
    "21_SCN_birds_strong_A", "21_SCN_birds_strong_B", "21_SCN_birds_strong_C",
    "22_AIR_plane",
    "23_AIR_heli",
    "24_NPC_angry_A", "24_NPC_angry_B", "24_NPC_angry_C", "24_NPC_angry_D", "24_NPC_angry_E", "24_NPC_angry_F",
    "25_NPC_siren_loop",
    "29_AMB_seagulls_loop_MONO",
    "30_AMB_rain_loop_MONO", "30_AMB_rain_loop_ST",
    "31_AMB_basketball_loop_MONO",
    "32_NPC_chirp_long_A", "32_NPC_chirp_long_B", "32_NPC_chirp_short_A", "32_NPC_chirp_short_B",
    "VO_dispatch_1", "VO_dispatch_2", "VO_dispatch_3", "VO_dispatch_4",
    // Tyler's recording of an elevated train going by (October 2026), its steady middle cut to a loop.
    "LTRAIN_AMB_pass_loop_MONO",
]
let SFX_FILE_SET = Set(SFX_FILES)

/// What the game calls each sound, and the takes it draws from. The designer delivers most one-shots
/// as lettered variants mixed level with each other and meant to be picked **one per trigger**, so a
/// door or a skid heard twice in a row is not the same recording twice (`pickTake`). A bed has one
/// file, since a loop cannot change take mid-cycle. In sfx.js's key order.
let SFX_SOUND_LIST: [(key: String, files: [String])] = [
    ("idle", ["01_ENG_idle_loop"]),
    ("bump", ["02_IMPACT_bump_A", "02_IMPACT_bump_B", "02_IMPACT_bump_C"]),
    ("accel", ["03_ENG_accel_A", "03_ENG_accel_B", "03_ENG_accel_C", "03_ENG_accel_D", "03_ENG_accel_E"]),
    ("brake", ["04_ENG_brake_A", "04_ENG_brake_B", "04_ENG_brake_C"]),
    ("locoActivate", ["05_LOCO_activate_A", "05_LOCO_activate_B", "05_LOCO_activate_C"]),
    ("locoLoop", ["06_LOCO_engine_loop"]),
    ("locoLaunch", ["07_LOCO_launch_A", "07_LOCO_launch_B", "07_LOCO_launch_C"]),
    ("locoBrake", ["08_LOCO_brake_hard_A", "08_LOCO_brake_hard_B", "08_LOCO_brake_hard_C"]),
    ("skid", ["09_LOCO_skid_turn_A", "09_LOCO_skid_turn_B", "09_LOCO_skid_turn_C"]),
    // The same takes for a chasing cop's squeal. A key of its own, not a second call to `skid`: it
    // wants its own level and its own `minGap`, or four cops cornering would spend the taxi's gap.
    ("copSkid", ["09_LOCO_skid_turn_A", "09_LOCO_skid_turn_B", "09_LOCO_skid_turn_C"]),
    ("doorOpen", ["10_DOOR_open_A", "10_DOOR_open_B", "10_DOOR_open_C"]),
    ("doorClose", ["11_DOOR_close_A", "11_DOOR_close_B", "11_DOOR_close_C"]),
    ("crash", ["12_IMPACT_crash_A", "12_IMPACT_crash_B", "12_IMPACT_crash_C"]),
    ("takeoff", ["13_JUMP_takeoff_A", "13_JUMP_takeoff_B", "13_JUMP_takeoff_C"]),
    ("land", ["14_JUMP_land_A", "14_JUMP_land_B", "14_JUMP_land_C"]),
    ("signal", ["15_SIGNAL_turn"]),
    // The siren is the one bed that is not the taxi: it is the cop coming after it.
    ("siren", ["25_NPC_siren_loop"]),
    ("driveThru", ["17_BURGER_drive_through"]),
    ("horn", ["18_HORN_honk"]),
    // Block 2: the city. Most of these are PLACED (below), heard from where they happen.
    ("spawn", ["16_SCN_spawn_A", "16_SCN_spawn_B", "16_SCN_spawn_C"]),
    ("gate", ["17_SCN_gate"]),
    ("bridge", ["18_SCN_bridge"]),
    ("city", ["19_AMB_city_loop_B_ST"]),
    ("construction", ["20_AMB_construction_loop_MONO"]),
    // Two intensities, three takes each: the strong set is the flock scattering, the soft set the
    // last of it settling.
    ("birdsUp", ["21_SCN_birds_strong_A", "21_SCN_birds_strong_B", "21_SCN_birds_strong_C"]),
    ("birdsDown", ["21_SCN_birds_soft_A", "21_SCN_birds_soft_B", "21_SCN_birds_soft_C"]),
    ("plane", ["22_AIR_plane"]),
    ("heli", ["23_AIR_heli"]),
    ("angry", ["24_NPC_angry_A", "24_NPC_angry_B", "24_NPC_angry_C", "24_NPC_angry_D", "24_NPC_angry_E",
               "24_NPC_angry_F"]),
    ("seagulls", ["29_AMB_seagulls_loop_MONO"]),
    ("rain", ["30_AMB_rain_loop_ST", "30_AMB_rain_loop_MONO"]),
    ("court", ["31_AMB_basketball_loop_MONO"]),
    // Two short and two long, all four drawn at random.
    ("chirp", ["32_NPC_chirp_short_A", "32_NPC_chirp_short_B", "32_NPC_chirp_long_A", "32_NPC_chirp_long_B"]),
    // The backstory read out (game/backstory.js): one sound a line, not four takes of one.
    ("dispatch1", ["VO_dispatch_1"]),
    ("dispatch2", ["VO_dispatch_2"]),
    ("dispatch3", ["VO_dispatch_3"]),
    ("dispatch4", ["VO_dispatch_4"]),
    // The L train going by: Tyler's recording, looped, heard from the middle of the train.
    ("ltrain", ["LTRAIN_AMB_pass_loop_MONO"]),
]
let SOUNDS: [String: [String]] = Dictionary(uniqueKeysWithValues: SFX_SOUND_LIST.map { ($0.key, $0.files) })

/// Sounds whose files are **alternatives under audition**, not takes: one plays at a time, the one
/// `mix.sounds[key].pick` names.
let PICKED: Set<String> = ["rain"]

/// Sounds heard **from somewhere**: `mix.place[key]` is the falloff (full inside `near` world units
/// of the listener, silent past `far`), and each is panned by where it sits across the screen.
let PLACED_LIST = ["gate", "bridge", "construction", "birdsUp", "birdsDown", "plane",
                   "heli", "angry", "seagulls", "court", "chirp", "ltrain"]
let PLACED = Set(PLACED_LIST)

/// What `play()` accepts: the one-shots. A typo traps here rather than going silent.
let SFX_EVENT_LIST = ["bump", "accel", "brake", "locoActivate", "locoLaunch",
                      "locoBrake", "skid", "copSkid", "doorOpen", "doorClose", "crash", "takeoff", "land", "driveThru",
                      "horn", "spawn", "gate", "bridge", "birdsUp", "birdsDown", "plane", "heli", "angry", "chirp",
                      "dispatch1", "dispatch2", "dispatch3", "dispatch4"]
let SFX_EVENTS = Set(SFX_EVENT_LIST)

/// The beds: steered by `update()`, never fired.
let LOOPS: Set<String> = ["idle", "locoLoop", "signal", "siren", "city", "construction",
                          "seagulls", "rain", "court", "ltrain"]

/// The ambient beds, Block 2's loops. Each runs silent from boot and `update()` sets its level from
/// `opts.ambient[key]` every frame: nothing starts one, so nothing can leave one running.
let AMBIENT = ["city", "construction", "seagulls", "rain", "court", "ltrain"]

/// The mix groups: every sound in exactly one, each group a gain node between its voices and its
/// bus. In the order the web's panel shows them, which is the order their nodes are made in.
let GROUPS: [(key: String, bus: String, sounds: [String])] = [
    ("engine", "player", ["idle", "accel", "brake", "locoActivate", "locoLoop", "locoLaunch", "locoBrake", "skid"]),
    ("taxi", "player", ["doorOpen", "doorClose", "signal", "horn"]),
    ("impacts", "player", ["bump", "crash", "takeoff", "land"]),
    ("events", "world", ["spawn", "gate", "bridge", "birdsUp", "birdsDown", "plane", "heli", "driveThru"]),
    ("ambience", "world", AMBIENT),
    ("people", "world", ["angry"]),
    ("police", "world", ["siren", "copSkid", "chirp"]),
    ("dispatch", "player", ["dispatch1", "dispatch2", "dispatch3", "dispatch4"]),
]
/// Which group a sound is in, by sound, in `Object.entries(GROUP_OF)` order.
let GROUP_OF_LIST: [(sound: String, group: String)] = GROUPS.flatMap { g in g.sounds.map { ($0, g.key) } }
let GROUP_OF: [String: String] = Dictionary(uniqueKeysWithValues: GROUP_OF_LIST.map { ($0.sound, $0.group) })

// The buses above the groups:
//
//     Master ─┬─ Music ── the radio's tracks
//             └─ SFX ──┬─ Player ── Engine & Loco, Taxi, Impacts, Dispatch
//                      └─ World ─── City events, Ambience, People, Police
//
// Their faders are mix.json's: `buses.<key>.gain` for Master, Player and World; SFX is `master`
// (it was the whole effects level before there was a Master above it) and Music is `music.master`.

/// The buses with a `buses.<key>` fader of their own in mix.json.
let OWN_FADER = ["master", "player", "world"]

// The loops' true lengths, by file, from the masters (afinfo). A decoder that does not trim AAC's
// priming hands back a buffer that long *plus* the pad, and looping the whole buffer would put 44ms
// of silence in every cycle. See `loopWindow`. (AVAudioFile trims the priming, so on the phone the
// window starts at 0; the guard stays because it is the web's, and costs nothing.)
let LOOP_SECONDS: [String: Double] = [
    "01_ENG_idle_loop": 4, "06_LOCO_engine_loop": 8, "15_SIGNAL_turn": 4.53125,
    "25_NPC_siren_loop": 8.6875, "19_AMB_city_loop_B_ST": 21,
    "20_AMB_construction_loop_MONO": 21, "29_AMB_seagulls_loop_MONO": 21,
    "30_AMB_rain_loop_MONO": 21, "30_AMB_rain_loop_ST": 21, "31_AMB_basketball_loop_MONO": 21,
    "LTRAIN_AMB_pass_loop_MONO": 7.5,
]
/// How far across the stereo field a placed sound may sit: never hard into one ear.
let PAN_WIDTH = 0.7

/// The drive-through speaker's true length (ffprobe on the master). The taxi's visit is timed to it.
let DRIVE_THRU_SECONDS = 9.25
/// ...and the quiet after it, before the lot lets the taxi go.
let DRIVE_THRU_TAIL = 2.0

/// How far the radio drops while something has to be heard over it: the drive-through speaker.
/// The radio sits at -24 LUFS at full slider; -12 dB puts it at about -36, behind the speaker and
/// still playing.
let MUSIC_DUCK = 0.25
// How long the radio takes to fade out as the game-over screen appears (`?musicfade=classic`).
let MUSIC_FADE_OUT = 1.5
// The default: the song plays on under the stats and fades once "Tap to continue" comes up.
let MUSIC_FADE_AT_HINT = 2.5

/// The dash radio. From Play the station is heard the way it would be from inside the taxi (a cheap
/// AM set through one tired door speaker) and opens out into the full mix as the car rolls out of
/// its garage. See sfx.js for the reasoning behind each number; they are the web's.
struct SfxDashNumbers {
    let lowCut = 700.0, highCut = 2000.0, peakHz = 1400.0, peakDb = 8.0, Q = 4.0
    let drive = 4.0, steps = 32.0, crushLevel = 0.11, staticLevel = 0.5
    let open = 3.0, staticOut = 0.5, music = 4.0, carLevel = 0.5, swell = 1.4
}
let DASH = SfxDashNumbers()
let DASH_OPEN_LOW = 10.0

/// The station talks over the music, the way a DJ does. Talk into a song: the song starts `under`
/// seconds into the voice at `duck` of its level and rises to full over the voice's last `rise`
/// seconds. Talk over a song's end: the voice starts `over` seconds before the song ends, and the
/// song dips to `duck` over `dip` seconds under it.
let RADIO_FADE = (under: 1.0, over: 2.0, duck: 0.5, rise: 1.0, dip: 0.4)
// Where the opening songs of the last session are remembered, so the next one opens on another.
let OPENERS_KEY = "simTaxi.openingSongs"
// The police helicopter's synthesised rotor: its blade-pass rate in Hz, and its level at full presence.
let ROTOR_CHOP = 11.0
let ROTOR_GAIN = 0.16
let AAC_PRIMING = 2112.0 / 48000.0
// sfx.js `MUTE_KEY`. UI/SettingsStore.swift has the same key as `MUTE_KEY`; this one is named apart
// so the audio files still build on their own (tools/audiotrace, tools/audiorender).
let SFX_MUTE_KEY = "simTaxi.muted"

private func dB(_ d: Double) -> Double { pow(10, d / 20) }

/// The station: songs, and between them an ad break every `adEvery` songs (the tee-up, one ad at
/// random, the sting back) and the station ID every `idEvery`. `seconds` is each master's true
/// length, which is what the next track is scheduled against. `gain` levels the tracks against each
/// other and sits them under the taxi.
enum RADIO {
    static let intro = "MUSIC_radio_intro"
    static let songs = ["26_MUS_rolling", "27_MUS_upbeat", "28_MUS_hiphop", "33_MUS_indiepop"]
    static let ads = ["RADIO_ad_earls", "RADIO_ad_le_barge", "RADIO_ad_loco_juice"]
    static let breakIn = "RADIO_break_in"
    static let breakOut = "RADIO_break_out"
    static let stationId = "RADIO_station_id"
    static let adEvery = 2
    static let idEvery = 3
    static let seconds: [String: Double] = [
        "MUSIC_radio_intro": 6.34775,
        "26_MUS_rolling": 45, "27_MUS_upbeat": 49.5714375, "28_MUS_hiphop": 40.6299375,
        "33_MUS_indiepop": 49.133875,
        "RADIO_ad_earls": 9.4, "RADIO_ad_le_barge": 14.528, "RADIO_ad_loco_juice": 13.24,
        "RADIO_break_in": 3.474271, "RADIO_break_out": 4.284063, "RADIO_station_id": 4.362438,
    ]
    static let gain: [String: Double] = [
        "MUSIC_radio_intro": dB(-6.1),
        // ebur128 off the masters: -18.3, -17.8, -18.2 and -18.1 LUFS, true peak -3 to -3.9.
        "26_MUS_rolling": dB(-5.7), "27_MUS_upbeat": dB(-6.2), "28_MUS_hiphop": dB(-5.8),
        "33_MUS_indiepop": dB(-5.9),
        "RADIO_ad_earls": dB(-9.4), "RADIO_ad_le_barge": dB(-3.8), "RADIO_ad_loco_juice": dB(-13),
        "RADIO_break_in": dB(-3), "RADIO_break_out": dB(-8.5), "RADIO_station_id": dB(-8),
    ]
    /// Every file the radio can play, in the order the web's panel lists them.
    static let all = [intro] + songs + ads + [breakIn, breakOut, stationId]
}

/// What the station puts between the `n`th song (counting from 1) and the next: `"ad"` for an ad
/// break, `"id"` for the station ID, in the order they play.
func radioBetween(_ n: Int) -> [String] {
    var out: [String] = []
    if n % RADIO.adEvery == 0 { out.append("ad") }
    if n % RADIO.idEvery == 0 { out.append("id") }
    return out
}

// `monitorPass` (the ⚙️ panel's mute and solo) is not ported: the panel is a debug tool. Every node
// passes, which is what the function answers with nothing muted or soloed.

/// Where a loop's real audio sits inside the decoded buffer. Trimmed or not, the tail is the tail,
/// so a buffer longer than the master by roughly the priming pad has it at the front.
func loopWindow(_ buffer: SfxBuffer, _ seconds: Double) -> (start: Double, end: Double) {
    let extra = buffer.duration - seconds
    let start = extra > AAC_PRIMING * 0.5 ? min(AAC_PRIMING, extra) : 0
    return (start, min(buffer.duration, start + seconds))
}
