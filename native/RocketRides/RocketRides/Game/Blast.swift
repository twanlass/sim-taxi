import Foundation
import simd

// game/blast.js: the crash detonation. Five pools (the web's InstancedMeshes, by the names the web
// source gives them): `blast-rings` (the ground shock ring), `blast-glows` (the additive ground
// glow), `blast-shards` (tetrahedra in the car's paint), `blast-tyres` (two wheels a blast, bowled
// along the road) and `blast-puffs` (the fireball, the burn's flames and its smoke column).
// State is the web's Float32Arrays, slot for slot.

private let PUFFS_PER_BLAST = 12
private let SHARDS_PER_BLAST = 7
private let TYRES_PER_BLAST = 2
private let MAX_PUFFS = 128
private let MAX_SHARDS = 28
private let MAX_RINGS = 4
private let MAX_TYRES = 8
private let MAX_GLOWS = 4
private let PUFF_LIFE = 0.95
private let PUFF_REACH = 2.8
private let PUFF_RISE = 2.6
private let PUFF_SIZE = 3.2
private let SHARD_LIFE = 1.25
private let SHARD_GRAVITY = 22.0
private let SHARD_SIZE = 0.34
private let SHARD_FLOOR = 0.2
private let TYRE_LIFE = 2.4
private let TYRE_GRAVITY = 22.0
private let TYRE_BOUNCE = 0.5
private let TYRE_DRAG = 0.7
private let TYRE_HOPS = 5
private let TYRE_FADE = 0.3
// How much of the impact's momentum each part keeps (util/carry.js spends it).
private let RING_CARRY = 0.3
private let PUFF_CARRY = 0.42
private let SHARD_CARRY = 0.7
private let TYRE_CARRY = 0.28
private let RING_LIFE = 0.45
private let RING_START = 1.2
private let RING_END = 5.5
private let BLAST_RING_Y = 0.06
private let LAND_RING_END = 4.6
private let LAND_RING_LIFE = 0.38

struct WreckStyle {
    var life: Double, size: Double, reach: Double, rise: Double, lift: Double, squash: Double, hole: Double
    var core: Bool
    var ring: Double, shade: Double, glow: Double
    var burn: Bool
}
let WRECK_STYLES: [String: WreckStyle] = [
    "classic": WreckStyle(life: 1, size: 1, reach: 1, rise: 1, lift: 1, squash: 1, hole: 0, core: true, ring: 1, shade: 0, glow: 0, burn: false),
    "quick": WreckStyle(life: 0.55, size: 0.8, reach: 0.9, rise: 0.6, lift: 1, squash: 1, hole: 0, core: true, ring: 1, shade: 0, glow: 0, burn: false),
    "flat": WreckStyle(life: 0.8, size: 0.85, reach: 1.25, rise: 0.12, lift: 0.3, squash: 0.42, hole: 1.6, core: false, ring: 1.4, shade: 0, glow: 0, burn: false),
    "burn": WreckStyle(life: 0.85, size: 0.95, reach: 1.15, rise: 0.4, lift: 0.5, squash: 0.65, hole: 1.4, core: false, ring: 0, shade: 1, glow: 1, burn: true),
]
let DEFAULT_WRECK_STYLE = "burn"
private let GLOW_FLASH = 13.0
private let GLOW_FLASH_LIFE = 0.7
private let GLOW_BURN = 8.0
private let GLOW_Y = 0.05
private let BURN_LIFE = 2.8
private let BURN_FLAME_EVERY = 0.05
private let BURN_SMOKE_EVERY = 0.13
private let MAX_BURNS = 4

/// createBlast(scene, rng). main.js L2958: `createBlast(scene, makeRng(runSeed + 88))`, then
/// `setStyle(DEFAULT_WRECK_STYLE)`.
final class Blast {
    let rng: Rng

    // LOOK: blast-rings. RingGeometry(0.8, 1, 14) laid flat (rotateX -90deg), unlit, transparent,
    // depthWrite off, DoubleSide in a single pass, renderOrder 4. Colour = instanceColor; alpha =
    // material alpha * aAlpha (per instance).
    let ringMesh = CrashPool("blast-rings", MAX_RINGS)
    // LOOK: blast-glows. PlaneGeometry(1, 1) laid flat, unlit, transparent, depthWrite off,
    // AdditiveBlending, renderOrder 3. Colour = instanceColor (blastGlow). The fragment's alpha is
    // `k * k * aAlpha` with `k = 1 - min(1, length(uv - 0.5) * 2)`: a radial falloff to nothing at
    // the quad's inscribed circle, so the square never shows.
    let glowMesh = CrashPool("blast-glows", MAX_GLOWS)
    // LOOK: blast-shards. TetrahedronGeometry(1, 0), MeshLambertMaterial flatShading, transparent,
    // depthWrite off, casts shadows, renderOrder 5. Colour = instanceColor (the car's paint);
    // alpha *= aAlpha.
    let shardMesh = CrashPool("blast-shards", MAX_SHARDS)
    // LOOK: blast-tyres. wheelGeometry() (geometry/wheels.js, vertex colours), MeshLambertMaterial
    // flatShading, transparent, depthWrite off, casts shadows, renderOrder 5. No instanceColor;
    // alpha *= aAlpha.
    let tyreMesh = CrashPool("blast-tyres", MAX_TYRES)
    // LOOK: blast-puffs. IcosahedronGeometry(0.5, 1), unlit, transparent, depthWrite off,
    // renderOrder 6, in the bloom's emissive set as 'blast' (game/bloom.js markEmissive). Colour =
    // instanceColor (`base`); alpha = aAlpha. The fragment shader (`fireFinish`), with
    // aFire = (lit, heat, underglow) per instance, when aFire.x > 0:
    //   facetN = normalize(cross(dFdx(viewPos), dFdy(viewPos))) with viewPos = -mvPosition.xyz
    //   facing = clamp(facetN.z, 0, 1);  up = dot(facetN, normalize((viewMatrix * (0,1,0,0)).xyz))
    //   flame = base * mix(0.55, 1.2, facing) + (1, 0.86, 0.55) * pow(facing, 5) * 0.5 * aFire.y
    //   soot  = base * (0.7 + 0.6 * max(up, 0)) + (1, 0.4, 0.1) * max(-up, 0) * aFire.z
    //   lit   = mix(soot, flame, smoothstep(0.1, 0.55, aFire.y))
    //   rgb   = mix(base, lit, aFire.x)
    //   rim   = sqrt(max(0, 1 - facing * facing))
    //   alpha *= mix(1, 1 - smoothstep(0.5, 0.97, rim), aFire.x)
    // The default style ('burn') has aFire.x = 1 on every puff.
    let puffMesh = CrashPool("blast-puffs", MAX_PUFFS)

    private let ringColor = CrashPalette.blastRing
    private let glowColor = CrashPalette.blastGlow
    private let RAMP: [(at: Double, c: CV3)] = [
        (0, CrashPalette.blastCore),
        (0.12, CrashPalette.blastGold),
        (0.42, CrashPalette.blastFlame),
        (0.62, CrashPalette.blastFlame),   // the hold: this is what the blast is *seen* as
        (0.82, CrashPalette.blastEmber),
        (1, CrashPalette.blastSmoke),
    ]
    private func rampColor(_ t: Double) -> CV3 {
        for i in 1..<RAMP.count {
            if t > RAMP[i].at && i < RAMP.count - 1 { continue }
            let span = RAMP[i].at - RAMP[i - 1].at
            return CM.lerpColors(RAMP[i - 1].c, RAMP[i].c, min(1, (t - RAMP[i - 1].at) / span))
        }
        return RAMP[RAMP.count - 1].c
    }

    struct Puffs {
        var life = CrF32(MAX_PUFFS), life0 = CrF32(MAX_PUFFS)
        var ox = CrF32(MAX_PUFFS), oy = CrF32(MAX_PUFFS), oz = CrF32(MAX_PUFFS)
        var dx = CrF32(MAX_PUFFS), dz = CrF32(MAX_PUFFS), cx = CrF32(MAX_PUFFS), cz = CrF32(MAX_PUFFS)
        var reach = CrF32(MAX_PUFFS), hole = CrF32(MAX_PUFFS), squash = CrF32(MAX_PUFFS), rise = CrF32(MAX_PUFFS)
        var size = CrF32(MAX_PUFFS), shade = CrF32(MAX_PUFFS), spin = CrF32(MAX_PUFFS), tilt = CrF32(MAX_PUFFS)
        var lit = CrF32(MAX_PUFFS)     // aFire.x: 0 for the older styles' flat fill
        var smoke = CrF32(MAX_PUFFS)   // 1 for the burn's smoke column: grows, then thins out
    }
    struct Shards {
        var life = CrF32(MAX_SHARDS), life0 = CrF32(MAX_SHARDS)
        var ox = CrF32(MAX_SHARDS), oy = CrF32(MAX_SHARDS), oz = CrF32(MAX_SHARDS)
        var vx = CrF32(MAX_SHARDS), vy = CrF32(MAX_SHARDS), vz = CrF32(MAX_SHARDS)
        var cx = CrF32(MAX_SHARDS), cz = CrF32(MAX_SHARDS)
        var wx = CrF32(MAX_SHARDS), wy = CrF32(MAX_SHARDS), wz = CrF32(MAX_SHARDS)
        var long = CrF32(MAX_SHARDS), flat = CrF32(MAX_SHARDS), size = CrF32(MAX_SHARDS)
    }
    struct Rings {
        var life = CrF32(MAX_RINGS), ox = CrF32(MAX_RINGS), oz = CrF32(MAX_RINGS)
        var cx = CrF32(MAX_RINGS), cz = CrF32(MAX_RINGS), end = CrF32(MAX_RINGS)
        var life0 = CrF32(MAX_RINGS), y = CrF32(MAX_RINGS)
    }
    struct Tyres {
        var life = CrF32(MAX_TYRES), life0 = CrF32(MAX_TYRES)
        var ox = CrF32(MAX_TYRES), oz = CrF32(MAX_TYRES), dx = CrF32(MAX_TYRES), dz = CrF32(MAX_TYRES)
        var bearing = CrF32(MAX_TYRES)
        var roll = CrF32(MAX_TYRES)   // ground speed at launch, u/s
        var hop = CrF32(MAX_TYRES)    // vertical speed at launch, u/s
        var lean = CrF32(MAX_TYRES)
    }
    struct Glows {
        var life = CrF32(MAX_GLOWS), life0 = CrF32(MAX_GLOWS)
        var ox = CrF32(MAX_GLOWS), oz = CrF32(MAX_GLOWS), cx = CrF32(MAX_GLOWS), cz = CrF32(MAX_GLOWS)
        var size = CrF32(MAX_GLOWS), seed = CrF32(MAX_GLOWS)
        var follow = [CrNode?](repeating: nil, count: MAX_GLOWS)
    }
    private(set) var puff = Puffs()
    private(set) var shard = Shards()
    private(set) var ring = Rings()
    private(set) var tyre = Tyres()
    private(set) var glow = Glows()

    final class Burn { let object: CrNode; let scale: Double; var age = 0.0; var flame = 0.22; var smoke = 0.12
        init(_ object: CrNode, _ scale: Double) { self.object = object; self.scale = scale } }
    private(set) var burns: [Burn] = []
    private let smokeColor = CrashPalette.burnSmoke
    private let smokeTop = CrashPalette.burnSmokeTop
    private var nextGlow = 0, nextPuff = 0, nextShard = 0, nextRing = 0, nextTyre = 0
    private var style = WRECK_STYLES[DEFAULT_WRECK_STYLE]!
    // One scratch transform for every pool, as the web has: its Euler order sticks at 'YXZ' from
    // the first live tyre on, and the puffs and shards are rotated in whatever order it holds.
    private var dummy = CrDummy()

    init(_ rng: Rng) {
        self.rng = rng
        ringMesh.addAttribute("aAlpha", 1)
        ringMesh.zeroAll()
        for slot in 0..<MAX_RINGS { ringMesh.setColorAt(slot, ringColor) }
        glowMesh.addAttribute("aAlpha", 1)
        glowMesh.zeroAll()
        for slot in 0..<MAX_GLOWS { glowMesh.setColorAt(slot, glowColor) }
        shardMesh.addAttribute("aAlpha", 1)
        shardMesh.zeroAll()
        for slot in 0..<MAX_SHARDS { shardMesh.setColorAt(slot, CrashPalette.white) }
        tyreMesh.addAttribute("aAlpha", 1)
        tyreMesh.zeroAll()
        puffMesh.addAttribute("aAlpha", 1)
        puffMesh.addAttribute("aFire", 3)
        puffMesh.zeroAll()
        for slot in 0..<MAX_PUFFS { puffMesh.setColorAt(slot, CrashPalette.white) }
    }

    /// Every pool, by its name in the web scene.
    func instances() -> [String: InstanceSet] {
        [ringMesh.name: ringMesh.set(), glowMesh.name: glowMesh.set(), shardMesh.name: shardMesh.set(),
         tyreMesh.name: tyreMesh.set(), puffMesh.name: puffMesh.set()]
    }
    var pools: [CrashPool] { [ringMesh, glowMesh, shardMesh, tyreMesh, puffMesh] }

    /// `tint` is the struck paint (linear), or nil for white shards.
    func fire(_ x: Double, _ z: Double, _ tint: CV3? = nil, _ yaw: Double = 0, _ speed: Double = 0) {
        let carry = crashCarrySpeed(speed)
        let fx = cos(-yaw) * carry
        let fz = sin(-yaw) * carry
        if style.ring > 0 { addRing(x, 0, z, fx, fz, RING_END * style.ring, RING_LIFE, ringColor) }
        if style.glow > 0 { addGlow(x, z, fx * PUFF_CARRY, fz * PUFF_CARRY, GLOW_FLASH, GLOW_FLASH_LIFE, nil) }
        for k in 0..<PUFFS_PER_BLAST {
            let slot = nextPuff
            nextPuff = (nextPuff + 1) % MAX_PUFFS
            let angle = Double(k) / Double(PUFFS_PER_BLAST) * Double.pi * 2 + rng.jitter(0.35)
            let core = k == 0 && style.core
            let spread = core ? 0.12 : rng.range(0.55, 1.15)
            puff.life[slot] = PUFF_LIFE * style.life * rng.range(0.6, 1.4)
            puff.life0[slot] = puff.life[slot]
            puff.ox[slot] = x + rng.jitter(0.3)
            puff.oy[slot] = (0.7 + rng.range(0, 0.8)) * style.lift
            puff.oz[slot] = z + rng.jitter(0.3)
            puff.dx[slot] = cos(angle)
            puff.dz[slot] = sin(angle)
            puff.cx[slot] = fx * PUFF_CARRY
            puff.cz[slot] = fz * PUFF_CARRY
            puff.reach[slot] = PUFF_REACH * style.reach * spread
            puff.hole[slot] = style.hole
            puff.squash[slot] = style.squash
            puff.rise[slot] = PUFF_RISE * style.rise * rng.range(0.6, 1.3)
            puff.size[slot] = PUFF_SIZE * style.size * (core ? 1.35 : rng.range(0.7, 1.15))
            puff.shade[slot] = (spread - 0.8) * 0.3 + rng.jitter(0.05)
            puff.spin[slot] = rng.range(0, Double.pi * 2)
            puff.tilt[slot] = rng.range(-1.6, 1.6)
            puff.lit[slot] = style.shade
            puff.smoke[slot] = 0
            puffMesh.extras[0].array[slot] = 1
        }
        for k in 0..<SHARDS_PER_BLAST {
            let slot = nextShard
            nextShard = (nextShard + 1) % MAX_SHARDS
            let angle = Double(k) / Double(SHARDS_PER_BLAST) * Double.pi * 2 + rng.jitter(0.5)
            let out = rng.range(5, 10)
            shard.life[slot] = SHARD_LIFE * rng.range(0.8, 1.15)
            shard.life0[slot] = shard.life[slot]
            shard.ox[slot] = x + rng.jitter(0.3)
            shard.oy[slot] = 0.9 + rng.range(0, 0.5)
            shard.oz[slot] = z + rng.jitter(0.3)
            shard.vx[slot] = cos(angle) * out
            shard.vy[slot] = rng.range(5, 9.5)
            shard.vz[slot] = sin(angle) * out
            shard.cx[slot] = fx * SHARD_CARRY
            shard.cz[slot] = fz * SHARD_CARRY
            shard.wx[slot] = rng.range(-9, 9)
            shard.wy[slot] = rng.range(-9, 9)
            shard.wz[slot] = rng.range(-9, 9)
            shard.long[slot] = rng.range(0.7, 1.9)
            shard.flat[slot] = rng.range(0.35, 1)
            shard.size[slot] = SHARD_SIZE * rng.range(0.7, 1.3)
            shardMesh.extras[0].array[slot] = 1
            shardMesh.setColorAt(slot, tint ?? CrashPalette.white)
        }
        for k in 0..<TYRES_PER_BLAST {
            let slot = nextTyre
            nextTyre = (nextTyre + 1) % MAX_TYRES
            let side = k % 2 != 0 ? 1.0 : -1.0
            let offset = side * rng.range(0.35, 1.15)
            let bearing = -yaw + offset
            tyre.life[slot] = TYRE_LIFE * rng.range(0.85, 1.1)
            tyre.life0[slot] = tyre.life[slot]
            tyre.ox[slot] = x + rng.jitter(0.6)
            tyre.oz[slot] = z + rng.jitter(0.6)
            tyre.dx[slot] = cos(bearing)
            tyre.dz[slot] = sin(bearing)
            tyre.bearing[slot] = bearing
            tyre.roll[slot] = rng.range(7.5, 10) + carry * TYRE_CARRY * cos(offset)
            tyre.hop[slot] = rng.range(6, 8)
            tyre.lean[slot] = rng.jitter(0.14)
            tyreMesh.extras[0].array[slot] = 1
        }
    }

    private func addGlow(_ x: Double, _ z: Double, _ cx: Double, _ cz: Double, _ size: Double, _ life: Double, _ follow: CrNode?) {
        let slot = nextGlow
        nextGlow = (nextGlow + 1) % MAX_GLOWS
        glow.life[slot] = life
        glow.life0[slot] = life
        glow.ox[slot] = x
        glow.oz[slot] = z
        glow.cx[slot] = cx
        glow.cz[slot] = cz
        glow.size[slot] = size
        glow.seed[slot] = rng.range(0, 100)
        glow.follow[slot] = follow
    }

    /// Set a wreck's shell alight: flames and a smoke column off it for BURN_LIFE, and a glow
    /// under it that follows where it slides.
    func burn(_ object: CrNode?, scale: Double = 1) {
        guard style.burn, let object else { return }
        if burns.count >= MAX_BURNS { burns.removeFirst() }
        burns.append(Burn(object, scale))
        let w = object.getWorldPosition()
        addGlow(w.x, w.z, 0, 0, GLOW_BURN * scale, BURN_LIFE, object)
    }
    private func burnStrength(_ age: Double) -> Double {
        if age < 1.1 { return 1 }
        return pow(max(0, 1 - (age - 1.1) / (BURN_LIFE - 1.1)), 0.8)
    }
    private func spawnFlame(_ x: Double, _ z: Double, _ scale: Double, _ strength: Double) {
        let slot = nextPuff
        nextPuff = (nextPuff + 1) % MAX_PUFFS
        let angle = rng.range(0, Double.pi * 2)
        puff.life[slot] = rng.range(0.4, 0.65)
        puff.life0[slot] = puff.life[slot]
        puff.ox[slot] = x + rng.jitter(0.75) * scale
        puff.oy[slot] = 0.75 + rng.range(0, 0.5)
        puff.oz[slot] = z + rng.jitter(0.75) * scale
        puff.dx[slot] = cos(angle)
        puff.dz[slot] = sin(angle)
        puff.cx[slot] = 0
        puff.cz[slot] = 0
        puff.reach[slot] = rng.range(0.15, 0.5)
        puff.hole[slot] = 0
        puff.squash[slot] = 1.5
        puff.rise[slot] = rng.range(1, 1.8) * scale
        puff.size[slot] = rng.range(0.7, 1.15) * scale * (0.5 + 0.5 * strength)
        puff.shade[slot] = rng.range(-0.05, 0.1)
        puff.spin[slot] = rng.range(0, Double.pi * 2)
        puff.tilt[slot] = rng.range(-0.3, 0.3)
        puff.lit[slot] = 1
        puff.smoke[slot] = 0
        puffMesh.extras[0].array[slot] = 1
    }
    private func spawnSmoke(_ x: Double, _ z: Double, _ scale: Double) {
        let slot = nextPuff
        nextPuff = (nextPuff + 1) % MAX_PUFFS
        let angle = rng.range(0, Double.pi * 2)
        puff.life[slot] = rng.range(1.6, 2.2)
        puff.life0[slot] = puff.life[slot]
        puff.ox[slot] = x + rng.jitter(0.5) * scale
        puff.oy[slot] = 1.4 + rng.range(0, 0.4)
        puff.oz[slot] = z + rng.jitter(0.5) * scale
        puff.dx[slot] = cos(angle)
        puff.dz[slot] = sin(angle)
        puff.cx[slot] = 0
        puff.cz[slot] = 0
        puff.reach[slot] = rng.range(0.4, 1.4)
        puff.hole[slot] = 0
        puff.squash[slot] = 1
        puff.rise[slot] = rng.range(5, 7.5) * scale
        puff.size[slot] = rng.range(1.9, 2.7) * scale
        puff.shade[slot] = 0
        puff.spin[slot] = rng.range(0, Double.pi * 2)
        puff.tilt[slot] = rng.range(-1.6, 1.6)
        puff.lit[slot] = 1
        puff.smoke[slot] = 1
        puffMesh.extras[0].array[slot] = 0
    }
    private func updateBurns(_ dt: Double) {
        var k = burns.count - 1
        while k >= 0 {
            let b = burns[k]
            b.age += dt
            if b.age >= BURN_LIFE {
                burns.remove(at: k)
                k -= 1
                continue
            }
            let strength = burnStrength(b.age)
            let w = b.object.getWorldPosition()
            b.flame -= dt
            while b.flame <= 0 {
                b.flame += BURN_FLAME_EVERY / max(0.2, strength)
                spawnFlame(w.x, w.z, b.scale, strength)
            }
            b.smoke -= dt
            while b.smoke <= 0 {
                b.smoke += BURN_SMOKE_EVERY / max(0.35, strength)
                spawnSmoke(w.x, w.z, b.scale)
            }
            k -= 1
        }
    }
    private func updateGlows(_ dt: Double) {
        for slot in 0..<MAX_GLOWS {
            if glow.life[slot] <= 0 { continue }
            glow.life[slot] -= dt
            let age = glow.life0[slot] - max(0, glow.life[slot])
            let t = min(1, age / glow.life0[slot])
            var level: Double
            if let follow = glow.follow[slot] {
                let w = follow.getWorldPosition()
                dummy.position = CV3(w.x, GLOW_Y, w.z)
                let seed = glow.seed[slot]
                let flicker = 0.78 + 0.22 * sin(age * 19 + seed) * sin(age * 7.3 + seed * 1.7)
                level = 0.55 * min(1, age / 0.35) * burnStrength(age) * flicker
            } else {
                let drift = crashCarryTravel(age)
                dummy.position = CV3(glow.ox[slot] + glow.cx[slot] * drift, GLOW_Y, glow.oz[slot] + glow.cz[slot] * drift)
                level = min(1, age / 0.03) * pow(1 - t, 1.6)
            }
            dummy.rotationSet(0, 0, 0)
            dummy.scale = CV3(glow.size[slot], 1, glow.size[slot])
            glowMesh.setMatrixAt(slot, dummy.matrix)
            glowMesh.extras[0].array[slot] = Float(level)
            if glow.life[slot] <= 0 {
                dummy.scale = CV3(0, 0, 0)
                glowMesh.setMatrixAt(slot, dummy.matrix)
                glowMesh.extras[0].array[slot] = 0
                glow.follow[slot] = nil
            }
        }
    }
    private func addRing(_ x: Double, _ y: Double, _ z: Double, _ fx: Double, _ fz: Double, _ end: Double, _ life: Double, _ tint: CV3) {
        ring.life[nextRing] = life
        ring.life0[nextRing] = life
        ring.ox[nextRing] = x
        ring.y[nextRing] = y
        ring.oz[nextRing] = z
        ring.cx[nextRing] = fx * RING_CARRY
        ring.cz[nextRing] = fz * RING_CARRY
        ring.end[nextRing] = end
        ringMesh.setColorAt(nextRing, tint)
        nextRing = (nextRing + 1) % MAX_RINGS
    }
    /// The Big Air landing's ring alone (main.js L3424: `blast.shock(x, z, {y: deck, tint:
    /// PALETTE.landRing, yaw, speed: v})`).
    func shock(_ x: Double, _ z: Double, y: Double = 0, tint: CV3? = nil, yaw: Double = 0, speed: Double = 0) {
        let carry = crashCarrySpeed(speed)
        addRing(x, y, z, cos(-yaw) * carry, sin(-yaw) * carry, LAND_RING_END, LAND_RING_LIFE, tint ?? ringColor)
    }
    private func updatePuffs(_ dt: Double) {
        for slot in 0..<MAX_PUFFS {
            if puff.life[slot] <= 0 { continue }
            puff.life[slot] -= dt
            let age = puff.life0[slot] - max(0, puff.life[slot])
            let t = min(1, age / puff.life0[slot])
            let ease = 1 - pow(1 - t, 2.2)
            let drift = crashCarryTravel(age)
            let out = puff.hole[slot] + puff.reach[slot] * ease
            dummy.position = CV3(
                puff.ox[slot] + puff.dx[slot] * out + puff.cx[slot] * drift,
                puff.oy[slot] + puff.rise[slot] * ease,
                puff.oz[slot] + puff.dz[slot] * out + puff.cz[slot] * drift)
            let smoke = puff.smoke[slot] != 0
            let env = smoke ? 0.3 + 0.7 * t.squareRoot() : min(1, t / 0.18) * pow(min(1, (1 - t) / 0.42), 0.8)
            let squash = puff.squash[slot]
            dummy.rotationSet(squash < 1 ? 0 : puff.tilt[slot] * 0.3, puff.spin[slot] + puff.tilt[slot] * t, 0)
            let s = puff.size[slot] * env
            dummy.scale = CV3(s, s * squash, s)
            puffMesh.setMatrixAt(slot, dummy.matrix)
            let ramp = min(1, max(0, t + puff.shade[slot]))
            if smoke { puffMesh.setColorAt(slot, CM.lerpColors(smokeColor, smokeTop, min(1, t * 1.4))) }
            else { puffMesh.setColorAt(slot, rampColor(ramp)) }
            puffMesh.extras[1].array[slot * 3] = Float(puff.lit[slot])
            puffMesh.extras[1].array[slot * 3 + 1] = Float(smoke ? 0 : 1 - min(1, max(0, (ramp - 0.55) / 0.35)))
            puffMesh.extras[1].array[slot * 3 + 2] = Float(smoke ? 0.7 * max(0, 1 - t * 1.8) : 0.5)
            puffMesh.extras[0].array[slot] = Float(smoke ? 0.75 * min(1, t / 0.12) * min(1, (1 - t) / 0.6) : min(1, (1 - t) / 0.15))
            if puff.life[slot] <= 0 {
                dummy.scale = CV3(0, 0, 0)
                puffMesh.setMatrixAt(slot, dummy.matrix)
                puffMesh.extras[0].array[slot] = 0
            }
        }
    }
    private func updateShards(_ dt: Double) {
        for slot in 0..<MAX_SHARDS {
            if shard.life[slot] <= 0 { continue }
            shard.life[slot] -= dt
            let age = shard.life0[slot] - max(0, shard.life[slot])
            let t = min(1, age / shard.life0[slot])
            let drift = crashCarryTravel(age)
            dummy.position = CV3(
                shard.ox[slot] + shard.vx[slot] * age + shard.cx[slot] * drift,
                max(SHARD_FLOOR, shard.oy[slot] + shard.vy[slot] * age - 0.5 * SHARD_GRAVITY * age * age),
                shard.oz[slot] + shard.vz[slot] * age + shard.cz[slot] * drift)
            dummy.rotationSet(shard.wx[slot] * age, shard.wy[slot] * age, shard.wz[slot] * age)
            let env = min(1, (1 - t) / 0.25)
            let s = shard.size[slot] * env
            dummy.scale = CV3(s * shard.long[slot], s * shard.flat[slot], s)
            shardMesh.setMatrixAt(slot, dummy.matrix)
            shardMesh.extras[0].array[slot] = Float(env)
            if shard.life[slot] <= 0 {
                dummy.scale = CV3(0, 0, 0)
                shardMesh.setMatrixAt(slot, dummy.matrix)
                shardMesh.extras[0].array[slot] = 0
            }
        }
    }
    /// Where tyre `slot` is at `age`: bowled along its bearing against TYRE_DRAG, hopping on a
    /// bounce that halves each time. Returns the position and the ground it has covered.
    func tyreAt(_ slot: Int, _ age: Double) -> (position: CV3, travel: Double) {
        let travel = tyre.roll[slot] / TYRE_DRAG * (1 - exp(-TYRE_DRAG * age))
        var speed = tyre.hop[slot]
        var hopAge = age
        var hopTime = 2 * speed / TYRE_GRAVITY
        var hops = 0
        while hopAge > hopTime && hops < TYRE_HOPS {
            hopAge -= hopTime
            speed *= TYRE_BOUNCE
            hopTime = 2 * speed / TYRE_GRAVITY
            hops += 1
        }
        let floor = WHEEL_R * cos(tyre.lean[slot])
        let rise = hops < TYRE_HOPS ? max(0, speed * hopAge - 0.5 * TYRE_GRAVITY * hopAge * hopAge) : 0
        return (CV3(tyre.ox[slot] + tyre.dx[slot] * travel, floor + rise, tyre.oz[slot] + tyre.dz[slot] * travel), travel)
    }
    private func updateTyres(_ dt: Double) {
        for slot in 0..<MAX_TYRES {
            if tyre.life[slot] <= 0 { continue }
            tyre.life[slot] -= dt
            let age = tyre.life0[slot] - max(0, tyre.life[slot])
            let t = min(1, age / tyre.life0[slot])
            let at = tyreAt(slot, age)
            dummy.position = at.position
            dummy.rotationSet(tyre.lean[slot], -tyre.bearing[slot], at.travel / WHEEL_R, "YXZ")
            dummy.scale = CV3(1, 1, 1)
            tyreMesh.setMatrixAt(slot, dummy.matrix)
            tyreMesh.extras[0].array[slot] = Float(min(1, (1 - t) / TYRE_FADE))
            if tyre.life[slot] <= 0 {
                dummy.scale = CV3(0, 0, 0)
                tyreMesh.setMatrixAt(slot, dummy.matrix)
                tyreMesh.extras[0].array[slot] = 0
            }
        }
    }
    private func updateRings(_ dt: Double) {
        for slot in 0..<MAX_RINGS {
            if ring.life[slot] <= 0 { continue }
            ring.life[slot] -= dt
            let age = ring.life0[slot] - max(0, ring.life[slot])
            let t = min(1, age / ring.life0[slot])
            let spread = RING_START + (ring.end[slot] - RING_START) * (1 - pow(1 - t, 2.6))
            let drift = crashCarryTravel(age)
            dummy.position = CV3(ring.ox[slot] + ring.cx[slot] * drift, ring.y[slot] + BLAST_RING_Y, ring.oz[slot] + ring.cz[slot] * drift)
            dummy.rotationSet(0, 0, 0)
            dummy.scale = CV3(spread, 1, spread)
            ringMesh.setMatrixAt(slot, dummy.matrix)
            ringMesh.extras[0].array[slot] = Float(pow(1 - t, 1.1))
            if ring.life[slot] <= 0 {
                dummy.scale = CV3(0, 0, 0)
                ringMesh.setMatrixAt(slot, dummy.matrix)
                ringMesh.extras[0].array[slot] = 0
            }
        }
    }
    func update(_ dt: Double) {
        updateBurns(dt)
        updateGlows(dt)
        updatePuffs(dt)
        updateShards(dt)
        updateTyres(dt)
        updateRings(dt)
    }
    func active() -> Int {
        var live = 0
        for slot in 0..<MAX_PUFFS where puff.life[slot] > 0 { live += 1 }
        for slot in 0..<MAX_SHARDS where shard.life[slot] > 0 { live += 1 }
        for slot in 0..<MAX_TYRES where tyre.life[slot] > 0 { live += 1 }
        for slot in 0..<MAX_RINGS where ring.life[slot] > 0 { live += 1 }
        for slot in 0..<MAX_GLOWS where glow.life[slot] > 0 { live += 1 }
        return live + burns.count
    }
    /// Whether the style wants game/dust.js's smoke collar round the blast (the burn does not).
    func wantsCollar() -> Bool { !style.burn }
    private(set) var styleName = DEFAULT_WRECK_STYLE
    func setStyle(_ name: String) {
        styleName = WRECK_STYLES[name] != nil ? name : DEFAULT_WRECK_STYLE
        style = WRECK_STYLES[name] ?? WRECK_STYLES[DEFAULT_WRECK_STYLE]!
    }
}
