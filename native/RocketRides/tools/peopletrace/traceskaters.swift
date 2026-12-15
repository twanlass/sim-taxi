import Foundation

// The skaters' lines of the trace: the same fields, in the same order, as `traceSkater` and
// `traceStyle` in tools/peopletrace.mjs.

func traceStyle(_ i: Int, _ r: SkaterRider) {
    let st = r.style
    let T = st.T
    emit(0, "SY\(i)", [f(T.crouch), f(T.load), f(T.unload), f(T.deep), f(T.pop), f(T.spread), f(T.wide), f(T.bow), f(T.hinge), f(T.elbow),
                       f(st.pop), f(st.passes[0]), f(st.passes[1])] + st.likesOrder.map { f($0) } + [f(st.bail), f(st.phase)])
}

private func xv(_ s: SkaterSpring) -> [String] { [f(s.x), f(s.v)] }

func traceSkater(_ step: Int, _ i: Int, _ r: SkaterRider) {
    emit(step, "S\(i)", [r.mode, r.lane.feature, f(r.v), f(r.u), f(r.s), f(r.E), f(r.psi), f(r.end), f(r.lastEnd), f(r.mid), f(r.midDone),
                         f(r.passes), f(r.t), f(r.dir), f(r.peak), f(r.sep), f(r.grab), f(r.tuck), f(r.pushW), f(r.pushNext), f(r.go),
                         f(r.waitedSince), f(r.cheer), f(r.sparkIn), f(r.bailNext), f(r.dodging), f(r.tiltLead), f(r.flip), f(r.shuv),
                         f(r.slide), f(r.lastHull), f(r.dodgeFrom?.phase)])
    emit(step, "SS\(i)", xv(r.pitch) + xv(r.pOff) + xv(r.yaw) + xv(r.tilt) + xv(r.crouch) + xv(r.lean) + xv(r.twist) + xv(r.swing) + xv(r.spread))
    emit(step, "SC\(i)", r.carve.map { [f($0.from), f($0.to), f($0.done), f($0.len)] } ?? ["null"])
    emit(step, "SP\(i)", r.spot.map { [f($0.side), f($0.v)] } ?? ["null"])
    if let st = r.stall {
        let waitFor: String = st.waitFor.flatMap { w in skaters.riders.firstIndex { $0 === w } }.map { f($0) } ?? "null"
        emit(step, "ST\(i)", [st.kind, f(st.side), f(st.t), f(st.turn), f(st.up), f(st.hold), f(st.back), f(st.reach), f(st.planned),
                              f(st.turned), f(st.asked), f(st.wait), f(st.spot?.side), f(st.spot?.v), waitFor])
    } else { emit(step, "ST\(i)", ["null"]) }
    emit(step, "SA\(i)", r.air.map { [$0.kind, f($0.side), f($0.vy), f($0.T), f($0.t), f($0.y0), f($0.psi0), f($0.by)] } ?? ["null"])
    emit(step, "SH\(i)", r.hop.map { [f($0.u0), f($0.u1), f($0.y0), f($0.y1), f($0.vy), f($0.T), f($0.t), $0.then, $0.trick, f($0.slideBy), f($0.slideFrom)] } ?? ["null"])
    emit(step, "SG\(i)", r.grind.map { [f($0)] } ?? ["null"])
    emit(step, "SK\(i)", r.coping.map { [f($0.side), f($0.t), $0.phase, $0.lane.feature, f($0.from), f($0.to), f($0.speed), f($0.y0), f($0.y),
                                         f($0.psi0), f($0.turn), f($0.offTurn), f($0.psiG)] } ?? ["null"])
    emit(step, "SN\(i)", r.spin.map { [f($0.from), f($0.by), f($0.t), f($0.T), f($0.lift), f($0.lead)] } ?? ["null"])
    if let p = r.push {
        emit(step, "SU\(i)", [p.phase, f(p.E1), f(p.base), f(p.dE), f(p.n), f(p.kick), f(p.t), f(p.plantU), f(Optional(p.foot)), f(p.deck), f(p.w),
                              f(p.out), f(p.planted), f(p.from), f(p.deck0), f(p.w0)])
    } else { emit(step, "SU\(i)", ["null"]) }
    if let ft = r.foot {
        emit(step, "SF\(i)", [ft.phase, f(ft.t), f(Optional(ft.pos)), f(ft.yaw), f(ft.faceYaw), f(ft.look), ft.board, f(ft.side), f(ft.loose),
                              f(ft.cadence), f(ft.target), f(ft.after), f(ft.from), f(ft.to), f(ft.yaw0), f(ft.fromYaw), f(ft.dirU), f(ft.run),
                              f(ft.toGround)])
    } else { emit(step, "SF\(i)", ["null"]) }
    traceDodger(step, "D:S\(i)", r.dodge)
}
