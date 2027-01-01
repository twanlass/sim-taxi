import Foundation

// Not a web file: Game/SmashPay.swift (main.js's glue round the street's smashes) on the game's own
// meter, tank, camera and dust. Built on first use, by the first smash's hook (Game.buildStreetLife
// and the street props' wiring); the shell's `landCombo` is looked up per smash, so the order the
// shell and the street life are built in does not matter.
extension Game {
    func makeSmashPay() -> SmashPay {
        SmashPay(hooks: SmashPay.Hooks(
            gameOver: { [unowned self] in self.fares?.state.gameOver ?? false },
            elapsed: { [unowned self] in self.fares?.state.elapsed ?? 0 },
            landCombo: { [unowned self] key in self.shell?.landCombo(key) },
            smashed: { [unowned self] kind, gap in self.shell?.smashed(kind, gap: gap) },
            // energybits.js into the bottomless tank: no bits, `onArrive` on the next turn of the
            // timers (`delay: 0`), which `Game.tick` advances before anything else.
            flyEnergy: { [unowned self] amount in
                _ = self.timers.setTimeout({ [weak self] in self?.boost.topUp(amount) }, 0)
            },
            kickShake: { [unowned self] amp in self.camera.kickShake(amp) },
            dust: { [unowned self] x, z, yaw, count, power in self.fx?.dust.burst(x, z, yaw, count, power) },
            taxiYaw: { [unowned self] in self.traffic.taxi.yaw }))
    }
}

// `-smash <s>`, a test aid with no web equivalent (the web's nearest is `__taxi.streetProps` and a
// steady hand): `s` seconds into free driving, the taxi is set down on the road beside the nearest
// standing post box or cart and that prop is knocked over as if the taxi had hit it at 12 u/s
// (`StreetProps.smash`), so the whole hook runs — the dust, the shake, the crash and the buzz, and
// with a job on (`-pickup 1`) the half step and its word off the roof. Prints a `[smash]` line with
// the meter before and after.
private var smashAidAt: Double? = {
    let d = UserDefaults.standard
    return d.object(forKey: "smash") != nil ? max(0, d.double(forKey: "smash")) : nil
}()
private var smashAidClock = 0.0
private var smashAidDone = false

extension Game {
    func smashAid(_ dt: Double) {
        guard let at = smashAidAt, !smashAidDone, flow?.runBegun ?? false, !openingBusy,
              freeDrive?.active() ?? false, let sp = streetProps else { return }
        smashAidClock += dt
        if smashAidClock < at { return }
        let taxi = traffic.taxi
        let standing = sp.props.filter { $0.state == "standing" && $0.plan.lane != nil }
        guard let prop = standing.min(by: { hypot($0.x - taxi.x, $0.z - taxi.z) < hypot($1.x - taxi.x, $1.z - taxi.z) }),
              let s = prop.plan.s, let lane = prop.plan.lane.flatMap({ cityNet?.laneById[$0] }) else { return }
        smashAidDone = true
        let p = lane.path.at(s)
        let t = lane.path.tangentAt(s)
        let yaw = atan2(-t.z, t.x)
        freeDrive?.place(x: p.x, z: p.z, yaw: yaw, v: 0)
        let before = combo.state.mult
        sp.smash(prop, StreetPropsTaxi(x: p.x, z: p.z, yaw: yaw, v: 12))
        print("[smash] -smash: \(prop.kind) at \(String(format: "%.2f,%.2f", prop.x, prop.z)); meter \(formatMult(before)) -> \(formatMult(combo.state.mult)), job \(fares?.job() != nil)")
    }
}

// `-taxiat "@x,z,yaw[,v]"`, a stills aid with no web twin (the web's nearest is setting
// `__taxi.traffic.taxi` by hand in the console): on the first frame of free driving the taxi is set
// down at (x, z) heading `yaw` at `v` u/s, so `-drive` and `-steps` can take it somewhere a run would
// not have reached by then: round the Y, through the flatiron's square. Prints a `[taxiat]` line.
private var taxiAtAid: [Double]? = {
    guard let s = UserDefaults.standard.string(forKey: "taxiat") else { return nil }
    // A leading "@" so a negative x does not read as a launch key (`-taxiat "@-26,-48,0"`).
    let v = s.drop(while: { $0 == "@" }).split(separator: ",").compactMap { Double($0) }
    return v.count >= 3 ? v : nil
}()
private var taxiAtDone = false

extension Game {
    func taxiAtAidStep() {
        // Not gated on `flow.runBegun`: `-steps` runs before the run goes on air.
        guard let a = taxiAtAid, !taxiAtDone, !openingBusy, freeDrive?.active() ?? false else { return }
        taxiAtDone = true
        freeDrive?.place(x: a[0], z: a[1], yaw: a[2], v: a.count > 3 ? a[3] : 0)
        print("[taxiat] taxi at \(a[0]),\(a[1]) yaw \(a[2]) v \(a.count > 3 ? a[3] : 0)")
    }
}
