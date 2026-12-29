"""Top-down map plans for the big city, drawn from signature drives outward. Drawings only.
Units are game units: a block is 12, a street 8, so a grid pitch is 20. The island today is ~100 x 134."""
import math, random, sys
from shapely.geometry import Polygon, LineString, Point, MultiLineString, box
from shapely.ops import unary_union, split
from shapely import affinity
from PIL import Image, ImageDraw, ImageFont

SS = 2  # supersample
PX = 7 * SS  # pixels a unit
PAD = 14
HOOD = {
    'oldtown': ('Old Town', '#c9a36b'), 'mision': ('La Misión', '#e07a4a'), 'campus': ('Campus', '#a8574a'),
    'chinatown': ('Chinatown', '#3f9a78'), 'harbor': ('Harbor', '#6f93ad'), 'uptown': ('Uptown', '#e6dcc6'),
    'boardwalk': ('Boardwalk', '#f2b6ae'), 'industrial': ('Industrial', '#8d8f8c'), 'downtown': ('Downtown', '#b7bcc6'),
    'park': ('Park', '#7fae5a'),
}
ROAD = '#4d5054'; WATER = '#4a9ab8'; SAND = '#dcc994'; FOG = '#dfe9ee'; BIG = '#f2c230'
F = lambda s: ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', s * SS)
FB = lambda s: ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', s * SS)


def smooth(pts, it=4):
    for _ in range(it):
        new = [pts[0]]
        for a, b in zip(pts, pts[1:]):
            new += [(a[0] * .75 + b[0] * .25, a[1] * .75 + b[1] * .25), (a[0] * .25 + b[0] * .75, a[1] * .25 + b[1] * .75)]
        pts = new + [pts[-1]]
    return pts


def arc(cx, cz, r, a0, a1, n=48):
    return [(cx + r * math.cos(math.radians(a0 + (a1 - a0) * k / n)), cz + r * math.sin(math.radians(a0 + (a1 - a0) * k / n))) for k in range(n + 1)]


def grid(region, angle, pitch=20, origin=None, rng=None, wobble=0, drop=0):
    """Street centre lines of a grid at `angle` clipped to `region`. `wobble` bends them, `drop` deletes segments."""
    if region.is_empty: return []
    ox, oz = origin or region.centroid.coords[0]
    minx, minz, maxx, maxz = region.bounds; R = math.hypot(maxx - minx, maxz - minz)
    out = []
    for fam in (0, 90):
        a = math.radians(angle + fam); dx, dz = math.cos(a), math.sin(a)
        n = int(R / pitch) + 2
        for k in range(-n, n + 1):
            px, pz = ox - dz * k * pitch, oz + dx * k * pitch
            if wobble and rng:
                pts = []
                for t in range(-n, n + 1):
                    j = rng.uniform(-wobble, wobble)
                    pts.append((px + dx * t * pitch - dz * j, pz + dz * t * pitch + dx * j))
                line = LineString(smooth(pts, 2))
            else:
                line = LineString([(px - dx * R, pz - dz * R), (px + dx * R, pz + dz * R)])
            g = line.intersection(region)
            for seg in (g.geoms if hasattr(g, 'geoms') else [g]):
                if seg.is_empty or seg.geom_type != 'LineString' or seg.length < pitch * 0.6: continue
                if drop and rng:
                    # cut the run into block-long pieces and lose a few, which makes T junctions and long blocks
                    m = max(1, round(seg.length / pitch))
                    for i in range(m):
                        if rng.random() < drop: continue
                        a0, a1 = seg.interpolate(i / m, normalized=True), seg.interpolate((i + 1) / m, normalized=True)
                        out.append(LineString([a0.coords[0], a1.coords[0]]))
                else:
                    out.append(seg)
    return out


class Plan:
    def __init__(self, name, sub, land, seed=1):
        self.name, self.sub, self.land = name, sub, land
        self.water = []; self.sand = []; self.streets = []; self.drives = []; self.regions = []; self.notes = []; self.bridges = []
        self.rng = random.Random(seed); self.parks = []; self.rounds = []

    def region(self, poly, hood, **kw):
        poly = poly.intersection(self.land)
        for w in self.water: poly = poly.difference(w.buffer(5))
        self.regions.append((poly, hood))
        if kw.get('angle') is not None:
            for l in grid(poly, kw['angle'], kw.get('pitch', 20), kw.get('origin'), self.rng, kw.get('wobble', 0), kw.get('drop', 0)): self.streets.append((l, kw.get('width', 8)))
        return poly

    def drive(self, pts, label, new_work, width=10, bridge=False):
        l = LineString(pts).intersection(self.land.buffer(-1.5))
        if hasattr(l, 'geoms'): l = max(l.geoms, key=lambda g: g.length)
        self.drives.append((l, label, new_work, width))

    def render(self, path):
        minx, minz, maxx, maxz = self.land.bounds
        W = int((maxx - minx + 2 * PAD) * PX); legend_h = (150 + 30 * len(self.drives)) * SS
        H = int((maxz - minz + 2 * PAD) * PX) + legend_h
        im = Image.new('RGB', (W, H), FOG); d = ImageDraw.Draw(im)
        T = lambda p: ((p[0] - minx + PAD) * PX, (p[1] - minz + PAD) * PX + 70 * SS)
        def fill(g, col, outline=None):
            for p in (g.geoms if hasattr(g, 'geoms') else [g]):
                if p.is_empty or p.geom_type != 'Polygon': continue
                d.polygon([T(c) for c in p.exterior.coords], fill=col, outline=outline)
        def stroke(ls, col, w):
            for l in (ls.geoms if hasattr(ls, 'geoms') else [ls]):
                if l.is_empty: continue
                pts = [T(c) for c in l.coords]; d.line(pts, fill=col, width=int(w * PX), joint='curve')
                r = w * PX / 2
                for x, y in (pts[0], pts[-1]): d.ellipse([x - r, y - r, x + r, y + r], fill=col)
        water = unary_union(self.water) if self.water else Polygon()
        roads = unary_union([(s[0].buffer(s[1] / 2) if isinstance(s, tuple) else s.buffer(4)) for s in self.streets] + [l.buffer(w / 2) for l, _, _, w in self.drives] + [c.buffer(3) for c in self.rounds])
        fill(self.land, ROAD)
        ground = self.land.difference(roads).difference(water.buffer(2.5))
        for poly, hood in self.regions:
            g = poly.intersection(ground).buffer(-0.6)
            for p in (g.geoms if hasattr(g, 'geoms') else [g]):
                if p.is_empty or p.area < 14: continue
                col = HOOD[hood][1]
                if p.area < 26: col = HOOD['park'][1]
                fill(p, col)
        for p in self.parks: fill(p.intersection(self.land).difference(roads).buffer(-0.6), HOOD['park'][1])
        fill(water.intersection(self.land.buffer(6)), WATER)
        for s in self.sand: fill(s, SAND); fill(s.buffer(-2.5), HOOD['park'][1])
        for b, w in self.bridges: stroke(b, '#8b8f96', w + 1.5); stroke(b, ROAD, w - 1)
        for l, _, _, w in self.drives: stroke(l.difference(water.buffer(0.1)) if False else l, BIG, 1.6)
        for c in self.rounds: fill(c.buffer(-3.2), HOOD['park'][1])
        # numbered tags on the drives
        for k, (l, label, new, w) in enumerate(self.drives):
            x, y = T(l.interpolate(0.5, normalized=True).coords[0]); r = 13 * SS
            d.ellipse([x - r, y - r, x + r, y + r], fill='#14181e', outline=BIG, width=2 * SS)
            t = str(k + 1); d.text((x - d.textlength(t, font=FB(15)) / 2, y - 9 * SS), t, font=FB(15), fill='#ffffff')
        # hood names
        seen = {}
        for poly, hood in self.regions:
            if poly.is_empty or hood in seen: continue
            seen[hood] = 1; c = poly.representative_point(); x, y = T((c.x, c.y)); t = HOOD[hood][0]; tw = d.textlength(t, font=FB(13))
            d.rounded_rectangle([x - tw / 2 - 6 * SS, y - 10 * SS, x + tw / 2 + 6 * SS, y + 10 * SS], 6 * SS, fill='#ffffffd0')
            d.text((x - tw / 2, y - 8 * SS), t, font=FB(13), fill='#14181e')
        # the island today, for scale
        ix, iz = maxx - 104, maxz - 4
        d.text((20 * SS, 14 * SS), self.name, font=FB(30), fill='#14181e'); d.text((20 * SS, 50 * SS), self.sub, font=F(15), fill='#4a5058')
        y0 = H - legend_h + 16 * SS
        d.text((20 * SS, y0), 'Signature drives', font=FB(18), fill='#14181e'); y0 += 32 * SS
        for k, (l, label, new, w) in enumerate(self.drives):
            d.ellipse([20 * SS, y0, 44 * SS, y0 + 24 * SS], fill='#14181e'); t = str(k + 1)
            d.text((32 * SS - d.textlength(t, font=FB(13)) / 2, y0 + 4 * SS), t, font=FB(13), fill='#ffffff')
            d.text((54 * SS, y0 + 2 * SS), label, font=F(15), fill='#14181e')
            tw = d.textlength(label, font=F(15))
            tag, col = (('new driving work', '#b5432f') if new else ('works with today\'s driving', '#2f7d5b'))
            d.text((54 * SS + tw + 14 * SS, y0 + 2 * SS), tag, font=FB(13), fill=col)
            y0 += 30 * SS
        for n in self.notes:
            d.text((20 * SS, y0 + 6 * SS), n, font=F(14), fill='#4a5058'); y0 += 24 * SS
        # scale box: today's island
        cx, cz = (minx + maxx) / 2, (minz + maxz) / 2; a, b = T((cx - 50, cz - 67)), T((cx + 50, cz + 67))
        for i in range(0, int(b[0] - a[0]), 28 * SS):
            d.line([a[0] + i, a[1], a[0] + i + 14 * SS, a[1]], fill='#ffffff', width=2 * SS); d.line([a[0] + i, b[1], a[0] + i + 14 * SS, b[1]], fill='#ffffff', width=2 * SS)
        for i in range(0, int(b[1] - a[1]), 28 * SS):
            d.line([a[0], a[1] + i, a[0], a[1] + i + 14 * SS], fill='#ffffff', width=2 * SS); d.line([b[0], a[1] + i, b[0], a[1] + i + 14 * SS], fill='#ffffff', width=2 * SS)
        d.text((a[0] + 6 * SS, a[1] + 4 * SS), "today's island", font=FB(12), fill='#ffffff')
        im = im.resize((W // SS, H // SS), Image.LANCZOS); im.save(path); return im


def ribbon(pts, width):
    ls = LineString(pts); n = 160; L, R = [], []
    for k in range(n + 1):
        t = k / n; p = ls.interpolate(t, normalized=True); q = ls.interpolate(min(1, t + .01), normalized=True); o = ls.interpolate(max(0, t - .01), normalized=True)
        dx, dz = q.x - o.x, q.y - o.y; m = math.hypot(dx, dz) or 1; w = (width(t) if callable(width) else width) / 2
        L.append((p.x - dz / m * w, p.y + dx / m * w)); R.append((p.x + dz / m * w, p.y - dx / m * w))
    return Polygon(L + R[::-1]).buffer(0)


def bankline(pts, width, sgn, out):
    """A line `out` beyond one bank of a `ribbon` river: sgn -1 is the north bank (smaller z), +1 the south."""
    ls = LineString(pts); n = 160; line = []
    for k in range(6, n - 5):
        t = k / n; p = ls.interpolate(t, normalized=True); q = ls.interpolate(min(1, t + .01), normalized=True); o = ls.interpolate(max(0, t - .01), normalized=True)
        dx, dz = q.x - o.x, q.y - o.y; m = math.hypot(dx, dz) or 1; w = width(t) / 2 + out
        line.append((p.x - dz / m * w * sgn, p.y + dx / m * w * sgn))
    return smooth(line[::5], 2)


def offset(pts, dist):
    ls = LineString(pts); o = ls.parallel_offset(abs(dist), 'left' if dist > 0 else 'right', join_style=1)
    if o.geom_type == 'MultiLineString': o = max(o.geoms, key=lambda g: g.length)
    return list(o.coords)


def side(land, line_pts, which):
    """The part of `land` on one side of a line that crosses it."""
    parts = split(land, LineString(line_pts)); best = None
    for p in parts.geoms:
        c = p.representative_point(); ls = LineString(line_pts); pr = ls.project(c); a = ls.interpolate(pr); b = ls.interpolate(min(ls.length, pr + 1))
        cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
        if (cross > 0) == (which > 0): best = p if best is None else best.union(p)
    return best or Polygon()


def blob(cx, cz, rx, rz, seed, n=40, rough=0.08):
    r = random.Random(seed); pts = []
    for k in range(n):
        a = 2 * math.pi * k / n; f = 1 + rough * math.sin(3 * a + r.random() * 6) + rough * 0.6 * math.sin(5 * a + r.random() * 6)
        pts.append((cx + rx * f * math.cos(a), cz + rz * f * math.sin(a)))
    return Polygon(smooth(pts + [pts[0]], 2))


# ---------------------------------------------------------------- plan A
def plan_a():
    land = blob(125, 90, 128, 92, 3)
    p = Plan('A. River Bend', 'Two grids at different angles meet at a diagonal avenue. The river curves, and a drive follows it. About 2.5x the island.', land, 11)
    rc = smooth([(-10, 104), (45, 88), (95, 104), (150, 92), (205, 74), (262, 84)])
    river = ribbon(rc, lambda t: 16 + 20 * math.exp(-((t - 0.5) / 0.1) ** 2)); p.water.append(river)
    p.sand.append(affinity.rotate(affinity.scale(Point(126, 97).buffer(1), 17, 5.5), -6))
    north = side(land, [(-40, rc[0][1])] + rc + [(300, rc[-1][1])], -1); south = side(land, [(-40, rc[0][1])] + rc + [(300, rc[-1][1])], 1)
    seam = [(96, -20), (128, 60), (140, 96)]
    nw = side(north, seam + [(150, 200)], 1); ne = side(north, [(96, -30)] + seam + [(150, 200)], -1)
    old = Point(122, 122).buffer(34).intersection(south)
    p.region(nw.intersection(box(-50, -50, 70, 300)), 'industrial', angle=0, origin=(8, 10), drop=0.12)
    p.region(nw.difference(box(-50, -50, 70, 300)), 'campus', angle=0, origin=(8, 10), drop=0.08)
    p.region(ne.intersection(box(0, -50, 400, 42)), 'uptown', angle=22, origin=(150, 20), drop=0.06)
    p.region(ne.difference(box(0, -50, 400, 42)), 'chinatown', angle=22, origin=(150, 20), drop=0.1)
    p.region(old, 'oldtown', angle=8, pitch=15, origin=(122, 122), wobble=2.6, drop=0.14, width=5)
    rest = south.difference(old.buffer(2))
    p.region(rest.intersection(box(-50, 0, 122, 300)), 'mision', angle=-12, origin=(60, 140), drop=0.1)
    p.region(rest.intersection(box(122, 0, 400, 300)), 'harbor', angle=14, origin=(190, 130), drop=0.1)
    p.parks.append(Point(40, 52).buffer(15)); p.parks.append(Point(196, 142).buffer(11))
    p.drive(offset(rc, -15)[6:-6], 'Riverside Drive, north bank: one long S-curve beside the riverwalk', True, 9)
    p.drive(offset(rc, 15)[6:-6], 'South Bank Road: the same curve mirrored, lawn on the water side', True, 9)
    p.drive(smooth(seam[:2] + [(131, 70)]), 'The Diagonal: an avenue down the seam of the two grids, a Y or V junction at every cross street', False, 10)
    p.drive(arc(125, 250, 118, 228, 312), 'Mission Sweep: a quarter-mile constant-radius bend, built for holding a drift', True, 10)
    wide = [(131, 70), (128, 96), (124, 122)]; p.bridges.append((LineString(wide), 14)); p.drive(wide, 'The wide bridge over the sandbar: four lanes, slip ramps one block over', False, 12)
    for x in (52, 196):
        c = LineString(rc).interpolate(LineString(rc).project(Point(x, 90))); b = [(c.x - 2, c.y - 22), (c.x + 2, c.y + 22)]
        p.bridges.append((LineString(b), 8)); p.streets.append(LineString(b))
    p.drive([(c.x - 2, c.y - 22), (c.x + 2, c.y + 22)], 'Arched bridges at both ends (Big Air), the east one a drawbridge (Mega Air)', False, 8)
    p.rounds.append(Point(131, 66).buffer(9).exterior)
    p.notes = ['No hills: every jump comes from a bridge or a ramp truck. Old Town is crooked lanes on a 15 pitch, so its streets are short and tight.',
               'Neighborhood borders are the river, the Diagonal and the Sweep, so no border is a straight grid line.']
    return p


def plan_d():
    land = blob(125, 90, 128, 92, 3)
    p = Plan('D. River Bend with a Loop', "A's angled grids and curving river, with C's lap laid over them. About 2.5x the island.", land, 11)
    rc = smooth([(-10, 104), (45, 88), (95, 104), (150, 92), (205, 74), (262, 84)])
    river = ribbon(rc, lambda t: 16 + 20 * math.exp(-((t - 0.5) / 0.1) ** 2)); p.water.append(river)
    p.sand.append(affinity.rotate(affinity.scale(Point(126, 97).buffer(1), 17, 5.5), -6))
    north = side(land, [(-40, rc[0][1])] + rc + [(300, rc[-1][1])], -1); south = side(land, [(-40, rc[0][1])] + rc + [(300, rc[-1][1])], 1)
    seam = [(96, -20), (128, 60), (140, 96)]
    nw = side(north, seam + [(150, 200)], 1); ne = side(north, [(96, -30)] + seam + [(150, 200)], -1)
    old = Point(122, 122).buffer(34).intersection(south)
    p.region(nw.intersection(box(-50, -50, 70, 300)), 'industrial', angle=0, origin=(8, 10), drop=0.12)
    p.region(nw.difference(box(-50, -50, 70, 300)), 'campus', angle=0, origin=(8, 10), drop=0.08)
    p.region(ne.intersection(box(0, -50, 400, 42)), 'uptown', angle=22, origin=(150, 20), drop=0.06)
    p.region(ne.difference(box(0, -50, 400, 42)), 'chinatown', angle=22, origin=(150, 20), drop=0.1)
    p.region(old, 'oldtown', angle=8, pitch=15, origin=(122, 122), wobble=2.6, drop=0.14, width=5)
    rest = south.difference(old.buffer(2))
    p.region(rest.intersection(box(-50, 0, 122, 300)), 'mision', angle=-12, origin=(60, 140), drop=0.1)
    p.region(rest.intersection(box(122, 0, 400, 300)), 'harbor', angle=14, origin=(190, 130), drop=0.1)
    p.parks.append(Point(40, 52).buffer(15)); p.parks.append(Point(196, 142).buffer(11))
    wid = lambda t: 16 + 20 * math.exp(-((t - 0.5) / 0.1) ** 2)
    p.drive(bankline(rc, wid, -1, 8), 'Riverside Drive, north bank: one long S-curve beside the riverwalk', True, 9)
    p.drive(bankline(rc, wid, 1, 8), 'South Bank Road: the same curve mirrored, lawn on the water side', True, 9)
    p.drive(smooth(seam[:2] + [(131, 70)]), 'The Diagonal: an avenue down the seam of the two grids, a Y or V junction at every cross street', False, 10)
    loop = blob(126, 94, 84, 60, 4, rough=0.03); lp = list(loop.exterior.coords)
    p.drive(lp, 'The Loop: one lap through five neighborhoods, sweeping bends, a bridge jump on each side', True, 10)
    for g in LineString(lp).intersection(river.buffer(6)).geoms: p.bridges.append((g, 9))
    wide = [(131, 70), (128, 96), (124, 122)]; p.bridges.append((LineString(wide), 14)); p.drive(wide, 'The wide bridge over the sandbar: four lanes, slip ramps one block over', False, 12)
    p.rounds.append(Point(131, 66).buffer(9).exterior)
    p.notes = ['No hills: jumps come from the three bridges and ramp trucks. The Loop crosses both river drives and the Diagonal, so there are many ways round.',
               'Borders are the river and the Diagonal. The lap is about 460 units, around 14 seconds flat out.']
    return p


# ---------------------------------------------------------------- plan B
def plan_b():
    land = blob(120, 92, 122, 96, 8)
    p = Plan('B. The Wheel', 'Five avenues run out from a plaza to a ring boulevard. Blocks between them are wedges. About 2.5x the island.', land, 5)
    rc = smooth([(-10, 150), (50, 160), (110, 148), (170, 158), (250, 140)])
    river = ribbon(rc, lambda t: 16 + 16 * math.exp(-((t - 0.5) / 0.1) ** 2)); p.water.append(river)
    p.sand.append(Polygon(smooth([(104, 150), (116, 146), (132, 149), (124, 154), (110, 154), (104, 150)], 2)))
    line = [(-40, 150)] + rc + [(300, 140)]
    north = side(land, line, -1); south = side(land, line, 1)
    C = (120, 72); spokes = [-90, -18, 54, 126, 198]; hoods = ['uptown', 'chinatown', 'oldtown', 'campus', 'industrial']
    ring = Point(C).buffer(58)
    for k, a in enumerate(spokes):
        a1 = spokes[(k + 1) % 5] + (360 if k == 4 else 0); mid = (a + a1) / 2
        wedge = Polygon([C] + [(C[0] + 400 * math.cos(math.radians(a + (a1 - a) * i / 12)), C[1] + 400 * math.sin(math.radians(a + (a1 - a) * i / 12))) for i in range(13)])
        w = wedge.intersection(north)
        inner = w.intersection(ring); outer = w.difference(ring.buffer(1))
        p.region(inner, 'downtown' if k in (0, 4) else hoods[k], angle=mid, origin=C, drop=0.05, **({'wobble': 2.5, 'pitch': 15, 'width': 5} if k == 2 else {}))
        p.region(outer, hoods[k], angle=mid + (0 if k != 2 else 0), origin=C, drop=0.12, wobble=2.5 if hoods[k] == 'oldtown' else 0, pitch=15 if hoods[k] == 'oldtown' else 20, width=5 if hoods[k] == 'oldtown' else 8)
    p.region(south.intersection(box(-50, 0, 120, 400)), 'mision', angle=-8, origin=(60, 180), drop=0.08)
    p.region(south.intersection(box(120, 0, 400, 400)), 'harbor', angle=8, origin=(180, 180), drop=0.08)
    ringline = [pt for pt in ring.exterior.coords]
    rl = LineString(ringline).intersection(north.buffer(-3))
    rl = max(rl.geoms, key=lambda g: g.length) if hasattr(rl, 'geoms') else rl
    p.drive(list(rl.coords), 'The Ring: a boulevard you can lap, one steady bend all the way round', True, 10)
    for k, a in enumerate(spokes):
        e = (C[0] + 130 * math.cos(math.radians(a)), C[1] + 130 * math.sin(math.radians(a)))
        s = LineString([(C[0] + 10 * math.cos(math.radians(a)), C[1] + 10 * math.sin(math.radians(a))), e]).intersection(land.buffer(-2))
        if k in (2, 3):
            s2 = LineString([C, (C[0] + 170 * math.cos(math.radians(a)), C[1] + 170 * math.sin(math.radians(a)))]).intersection(land.buffer(-2))
            br = s2.intersection(river.buffer(7)); p.bridges.append((br, 12 if k == 2 else 8)); s = LineString([s.coords[0], s2.coords[-1]])
        if k == 0: p.drive(list(s.coords), 'Five avenues: straight runs that end in the plaza, wedge corners and V junctions where they meet the grids', False, 9)
        else: p.streets.append(s)
    p.rounds.append(Point(C).buffer(11).exterior)
    p.drive(arc(C[0], C[1], 11, 0, 360, 40), 'The plaza roundabout: five exits, a landmark in the middle', True, 7)
    p.drive(offset(rc, -14)[8:-8], 'River Road: a gentle curve along the north bank with the riverwalk', True, 9)
    br = [g for g, w in p.bridges if w == 12][0]
    p.drive(list(br.coords), 'Two avenues carry on over the river as bridges, one wide and one arched', False, 12)
    p.notes = ['No hills. A roundabout and a ring are both new for the Joystick lane assist, which today knows right angles plus the Y and V.',
               'Each wedge is a neighborhood, so borders are the avenues. Downtown towers sit inside the ring.']
    return p


# ---------------------------------------------------------------- plan C
def plan_c():
    land = blob(100, 80, 104, 84, 21)
    p = Plan('C. The Loop', 'A smaller city, about 1.8x the island, wrapped round one parkway that crosses the river twice.', land, 9)
    rc = smooth([(-10, 70), (40, 86), (100, 78), (160, 88), (215, 72)])
    river = ribbon(rc, lambda t: 15 + 18 * math.exp(-((t - 0.5) / 0.09) ** 2)); p.water.append(river)
    p.sand.append(Polygon(smooth([(88, 80), (100, 75), (114, 78), (108, 83), (94, 84), (88, 80)], 2)))
    line = [(-40, 70)] + rc + [(300, 72)]
    north = side(land, line, -1); south = side(land, line, 1)
    loop = blob(100, 80, 62, 50, 4, rough=0.035); lp = list(loop.exterior.coords)
    old = Point(100, 100).buffer(26).intersection(south)
    p.region(north.intersection(loop).intersection(box(-50, -50, 100, 300)), 'downtown', angle=0, origin=(100, 40), drop=0.05)
    p.region(north.intersection(loop).intersection(box(100, -50, 400, 300)), 'chinatown', angle=0, origin=(100, 40), drop=0.1)
    p.region(old, 'oldtown', angle=10, pitch=15, origin=(100, 100), wobble=2.6, drop=0.14, width=5)
    p.region(south.intersection(loop).difference(old.buffer(2)), 'mision', angle=-10, origin=(100, 120), drop=0.1)
    out = land.difference(loop.buffer(2))
    p.region(out.intersection(north).intersection(box(-50, -50, 100, 300)), 'industrial', angle=-28, origin=(30, 30), drop=0.1)
    p.region(out.intersection(north).intersection(box(100, -50, 400, 300)), 'uptown', angle=28, origin=(170, 30), drop=0.08)
    p.region(out.intersection(south).intersection(box(-50, -50, 100, 300)), 'campus', angle=24, origin=(30, 130), drop=0.1)
    p.region(out.intersection(south).intersection(box(100, -50, 400, 300)), 'harbor', angle=-24, origin=(170, 130), drop=0.1)
    p.drive(lp, 'The Loop: a parkway lap of about 350 units, all sweeping bends, with a bridge jump on each side', True, 10)
    for g in (LineString(lp).intersection(river.buffer(6)).geoms):
        p.bridges.append((g, 9))
    wide = [(100, 52), (101, 78), (100, 104)]; p.bridges.append((LineString(wide), 14))
    p.drive(wide, 'The wide bridge: the straight cut across the middle, over the sandbar', False, 12)
    p.drive([(100, 30), (100, 52)], 'Main Street: downtown straight into the bridge, the one long straight on the map', False, 9)
    for a, b, lab in (((38, 32), (4, 6), None), ((162, 32), (198, 4), None), ((40, 128), (8, 152), None), ((160, 128), (194, 154), 'Four spurs leave the Loop at a slant, so every outer neighborhood starts with a Y junction')):
        if lab: p.drive([a, b], lab, False, 8)
        else: p.streets.append(LineString([a, b]))
    p.parks.append(Point(100, 24).buffer(9))
    p.notes = ['No hills. The lap gives two bridge jumps and can be driven either way, so fares can be planned round it.',
               'Outer grids are turned about 25 degrees to the Loop, so nothing lines up across it and the middle never reads as one grid.']
    return p


if __name__ == '__main__':
    out = sys.argv[1]
    for key, fn in (('a-river-bend', plan_a), ('b-the-wheel', plan_b), ('c-the-loop', plan_c), ('d-river-bend-loop', plan_d)):
        fn().render(f'{out}/{key}.png'); print(key)
