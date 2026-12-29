"""Plan D as data for the 3D stage: land, river, pavement blocks with a building rectangle each, roads' centre lines."""
import json, math, random, sys
sys.argv = ['x']
import plans
from shapely.geometry import Polygon, LineString, Point, box, MultiPolygon
from shapely.ops import unary_union
from shapely import affinity

kws = []
orig = plans.Plan.region
def region(self, poly, hood, **kw):
    out = orig(self, poly, hood, **kw); kws.append((out, hood, kw)); return out
plans.Plan.region = region
p = plans.plan_d()
CX, CZ = 125, 90
river = unary_union(p.water)
land = p.land
roads = []
# A grid street that runs alongside a drive within a block's depth only doubles it: those go, and the
# pavement between them becomes one deeper block fronting the drive.
near_drive = unary_union([l.buffer(w / 2 + 6.5) for l, _, _, w in p.drives])
kept = 0; kept_lines = []
for l, w in p.streets:
    if l.intersection(near_drive).length > 0.55 * l.length: continue
    kept += 1; kept_lines.append(l)
    roads.append(l.buffer(w / 2, cap_style=2))
print('streets kept', kept, 'of', len(p.streets))
for l, label, new, w in p.drives: roads.append(l.buffer(w / 2 - 0.5, cap_style=1))
# ---- The traffic network. The map is the drawing; this is the part of it traffic can use. Every
# drive and every kept street is noded where they cross and cut into junction-to-junction runs that
# keep the drawn line. Nothing is ever moved to make a junction work: a street that would make a
# junction the road baker cannot build (two arms closer than 35 degrees, or two junction boxes with
# no lane left between them) is left out of the network instead. It is still asphalt, and the taxi
# still drives it; ambient traffic just does not.
from shapely.ops import linemerge, substring
from collections import Counter as _C
def _meet(l, others, by=11.0):
    # A grid street's centre line stops at its neighbourhood's seam, which is the *edge* of the road
    # it meets there. Carry each end on to that road's centre line, where there is one within reach.
    c = list(l.coords)
    def ext(p0, p1):
        dx, dz = p1[0] - p0[0], p1[1] - p0[1]; n = math.hypot(dx, dz) or 1
        ray = LineString([(p1[0] + dx / n * 0.2, p1[1] + dz / n * 0.2), (p1[0] + dx / n * by, p1[1] + dz / n * by)])
        hit = ray.intersection(others)
        if hit.is_empty or ray.distance(river) < 1: return []
        t = min(ray.project(q) for q in ([hit] if hit.geom_type == 'Point' else [Point(v) for g in getattr(hit, 'geoms', [hit]) for v in g.coords]))
        q = ray.interpolate(t + 0.05); return [(q.x, q.y)]
    return LineString(ext(c[1], c[0])[::-1] + c + ext(c[-2], c[-1]))
_all = list(kept_lines) + [l for l, _, _, _ in p.drives]
_met = [_meet(l, unary_union([o for o in _all if o is not l])) for l in kept_lines]
# SIDE_STREETS: the plan's grid streets are drawn per neighbourhood and mostly stop at a seam
# without meeting anything (54 of 129 runs are dead ends, and what is left crosses at angles the
# baker cannot box), so for now the network is the drives alone: the Loop, both river roads and
# the two road bridges. Flip this once the plan's streets are drawn to connect.
SIDE_STREETS = False
runs = linemerge(unary_union((_met if SIDE_STREETS else []) + [l for l, _, _, _ in p.drives]))
runs = [g for g in (runs.geoms if hasattr(runs, 'geoms') else [runs]) if g.length > 0.5]
_drv = unary_union([l for l, _, _, _ in p.drives])
L = [{'g': g, 'drive': _drv.distance(g.interpolate(0.5, normalized=True)) < 0.6} for g in runs]
SNAP = 6.0
def _key(q): return (round(q[0] / SNAP), round(q[1] / SNAP))
def _ends(l): return l['g'].coords[0], l['g'].coords[-1]
def _near(q, r): return math.hypot(q[0] - r[0], q[1] - r[1]) < SNAP
def _nodes():
    pts = []                                     # [x, z, [(link index, end)]]
    for k, l in enumerate(L):
        for e, q in enumerate(_ends(l)):
            for n in pts:
                if _near(q, n): n[2].append((k, e)); break
            else: pts.append([q[0], q[1], [(k, e)]])
    return pts
def _dir(l, e):
    g = l['g']; d0 = min(8.0, g.length / 2)
    q0 = g.coords[0] if e == 0 else g.coords[-1]
    q1 = g.interpolate(d0 if e == 0 else g.length - d0)
    return math.atan2(q1.y - q0[1], q1.x - q0[0])
def _box(arms):
    # how far a junction's box reaches down its arms: the sharper its tightest corner, the longer
    if len(arms) < 3: return 4.5
    a = sorted(_dir(L[k], e) for k, e in arms)
    gap = min((a[(i + 1) % len(a)] - a[i]) % (2 * math.pi) for i in range(len(a)))
    return max(4.6, 5.4 / max(0.25, math.tan(gap / 2)) + 0.5)
why = _C()
for _round in range(600):
    N_ = _nodes(); hit = None
    for n in N_:                                  # a dead end: nothing for a car to do there
        if len(n[2]) == 1: hit = n[2][0][0]; why['dead end'] += 1; break
    if hit is None:
        for n in N_:                              # a through-point: the two runs are one road
            if len(n[2]) == 2 and n[2][0][0] != n[2][1][0]:
                (k1, e1), (k2, e2) = n[2]
                c1 = list(L[k1]['g'].coords); c2 = list(L[k2]['g'].coords)
                if e1 == 0: c1.reverse()
                if e2 == 1: c2.reverse()
                L[k1] = {'g': LineString(c1 + c2[1:]), 'drive': L[k1]['drive'] and L[k2]['drive']}
                hit = k2; break
    if hit is None:
        for n in N_:                              # two arms too close in angle: the lesser road goes
            arms = sorted(n[2], key=lambda a: _dir(L[a[0]], a[1]))
            for i in range(len(arms) if len(arms) > 2 else 0):
                x, y = arms[i], arms[(i + 1) % len(arms)]
                if (_dir(L[y[0]], y[1]) - _dir(L[x[0]], x[1])) % (2 * math.pi) < math.radians(35):
                    cand = sorted([x, y], key=lambda a: (L[a[0]]['drive'], L[a[0]]['g'].length))
                    if not L[cand[0][0]]['drive']: hit = cand[0][0]; why['acute'] += 1; break
            if hit is not None: break
    if hit is None:
        at = {}
        for n in N_:
            for k, e in n[2]: at[(k, e)] = n
        for k, l in sorted(enumerate(L), key=lambda kl: kl[1]['g'].length):
            na, nb_ = at[(k, 0)], at[(k, 1)]
            if na is nb_ or l['g'].length >= _box(na[2]) + _box(nb_[2]) + 9: continue
            if not l['drive']: hit = k; why['short'] += 1; break
            # a short stretch of a drive between two side streets: one of the side streets goes
            sides = [a for n in (na, nb_) for a in n[2] if not L[a[0]]['drive']]
            if sides: hit = min(sides, key=lambda a: L[a[0]]['g'].length)[0]; why['crowded a drive'] += 1; break
    if hit is None: break
    L.pop(hit)
# keep the biggest connected piece
N_ = _nodes(); par = list(range(len(N_)))
def _f(i):
    while par[i] != i: par[i] = par[par[i]]; i = par[i]
    return i
where = {a: i for i, n in enumerate(N_) for a in n[2]}
for k in range(len(L)): par[_f(where[(k, 0)])] = _f(where[(k, 1)])
size = _C(_f(where[(k, 0)]) for k in range(len(L)))
main = size.most_common(1)[0][0]
nnodes = {}; nedges = []; via = 0; STEP = 22.0
def _nid(i):
    n = N_[i]; cx = sum((L[k]['g'].coords[0] if e == 0 else L[k]['g'].coords[-1])[0] for k, e in n[2]) / len(n[2]); cz = sum((L[k]['g'].coords[0] if e == 0 else L[k]['g'].coords[-1])[1] for k, e in n[2]) / len(n[2])
    nnodes[f'j{i}'] = {'id': f'j{i}', 'x': round(cx - CX, 2), 'z': round(cz - CZ, 2)}
    return f'j{i}'
for k, l in enumerate(L):
    if _f(where[(k, 0)]) != main: continue
    g = l['g']; n = max(1, int(g.length // STEP))
    if where[(k, 0)] == where[(k, 1)]: n = max(n, 3)       # a loop back to its own junction
    chain = [_nid(where[(k, 0)])]
    for i in range(1, n):
        q = g.interpolate(i / n, normalized=True); via += 1
        nnodes[f'v{via}'] = {'id': f'v{via}', 'x': round(q.x - CX, 2), 'z': round(q.y - CZ, 2)}; chain.append(f'v{via}')
    chain.append(_nid(where[(k, 1)]))
    nedges += [{'a': x, 'b': y, 'drive': l['drive']} for x, y in zip(chain, chain[1:])]
netdata = {'nodes': list(nnodes.values()), 'edges': nedges}
print('net: runs', len(runs), 'kept', sum(1 for k in range(len(L)) if _f(where[(k, 0)]) == main), 'left out', dict(why), '|', len(nnodes), 'nodes', len(nedges), 'edges, junctions', sum(1 for q in nnodes if q[0] == 'j'))
for r in p.rounds: roads.append(Polygon(r).buffer(4).difference(Polygon(r).buffer(-4)))
road = unary_union(roads)
rnd = random.Random(5)
def polys(g):
    if g.is_empty: return []
    return [q for q in (g.geoms if hasattr(g, 'geoms') else [g]) if q.geom_type == 'Polygon']
def ring(poly): return [[round(x - CX, 2), round(z - CZ, 2)] for x, z in poly.exterior.coords[:-1]]
blocks = []; lots = []; units = []; dbg = [0, 0, 0]
parks = unary_union(p.parks)
for poly, hood, kw in kws:
    ang = kw.get('angle', 0); pitch = kw.get('pitch', 20); width = kw.get('width', 8)
    g = poly.difference(road).intersection(land.buffer(-2.5)).difference(river.buffer(9.5))
    others = unary_union([q for q, h, _ in kws if h != hood])
    pave = []
    for b in polys(g):
        for b in polys(b.buffer(-0.6).buffer(0.6, join_style=1)):
            if b.area < 7: continue
            pave.append(b); c = b.centroid
            blocks.append({'hood': hood, 'poly': ring(b), 'park': bool(parks.intersection(b).area > 0.5 * b.area)})
    pv = unary_union([q for q in pave if parks.intersection(q).area <= 0.5 * q.area]) if pave else Polygon()
    if pv.is_empty: continue
    # One building lot per grid cell: the cell's square, shrunk until it stands on pavement.
    ox, oz = kw.get('origin') or poly.centroid.coords[0]
    a = math.radians(ang); ux, uz = math.cos(a), math.sin(a)
    minx, minz, maxx, maxz = poly.bounds; n = int(math.hypot(maxx - minx, maxz - minz) / pitch) + 2
    side = pitch - width
    def add(cx, cz, h):
        near = others.distance(Point(cx, cz)) if not others.is_empty else 99
        mix = min((q.distance(Point(cx, cz)), hh) for q, hh, _ in kws if hh != hood)[1] if near < 14 else None
        lots.append({'hood': hood, 'angle': ang, 'c': [round(cx - CX, 2), round(cz - CZ, 2)], 'h': round(h, 2), 'mix': mix})
    for i in range(-n, n + 1):
        for j in range(-n, n + 1):
            cx = ox + ux * (i + .5) * pitch - uz * (j + .5) * pitch; cz = oz + uz * (i + .5) * pitch + ux * (j + .5) * pitch
            if not pv.buffer(3).contains(Point(cx, cz)): continue
            for scale in (1, .88, .76, .64, .52):
                h = side * scale / 2 - 0.3
                r = affinity.rotate(box(cx - h, cz - h, cx + h, cz + h), ang, origin=(cx, cz))
                if pv.contains(r): break
            else: continue
            add(cx, cz, h)
    # Every pavement a full lot did not land on is packed with single buildings on a 3.7 grid in the
    # neighbourhood's own frame, each facing the nearest edge of its pavement, the middle left open.
    for b in pave:
        if parks.intersection(b).area > 0.5 * b.area: continue
        c = b.centroid; loc = affinity.rotate(b, -ang, origin=(c.x, c.y)); inner = loc.buffer(-0.35)
        for l in lots:
            lp = Point(l['c'][0] + CX, l['c'][1] + CZ)
            if b.contains(lp):
                lq = affinity.rotate(lp, -ang, origin=(c.x, c.y)); inner = inner.difference(box(lq.x - 7, lq.y - 7, lq.x + 7, lq.y + 7))
        x0, z0, x1, z1 = loc.bounds; S = 3.7
        got = []
        zz = z0 + 2.05
        while zz < z1 - 2:
            xx = x0 + 2.05
            while xx < x1 - 2:
                if all(max(abs(xx - gx), abs(zz - gz)) >= S for gx, gz in got) and inner.contains(box(xx - 1.7, zz - 1.7, xx + 1.7, zz + 1.7)): got.append((xx, zz))
                xx += 0.45
            zz += 0.45
        sx = 4.0
        for ux_, uz_ in got:
            if True:
                # Which way out: the nearest point of the pavement's edge, snapped to the frame's four ways.
                q = loc.exterior.interpolate(loc.exterior.project(Point(ux_, uz_))); dx, dz = q.x - ux_, q.y - uz_
                dist = math.hypot(dx, dz)
                if dist > S * 1.3: dbg[2] += 1; continue                     # the courtyard
                face = (0 if dz > 0 else 2) if abs(dz) >= abs(dx) else (1 if dx > 0 else 3)
                w = affinity.rotate(Point(ux_, uz_), ang, origin=(c.x, c.y))
                near = others.distance(w) if not others.is_empty else 99
                mix = min((q2.distance(w), hh) for q2, hh, _ in kws if hh != hood)[1] if near < 14 else None
                units.append({'hood': hood, 'angle': ang, 'c': [round(w.x - CX, 2), round(w.y - CZ, 2)], 'face': face, 'mix': mix, 'w': round(min(sx, 4.4) - 0.3, 2)})
lots = [l for l in lots if l['h'] >= 5]
# The riverside strips and anything else that is land but neither block nor road: left as the slab.
def line(l): return [[round(x - CX, 2), round(z - CZ, 2)] for x, z in l.coords]
pv_all = unary_union([Polygon([(x + CX, z + CZ) for x, z in b['poly']]) for b in blocks])
trees = []
for l, label, new, w in p.drives:
    for sgn in (-1, 1):
        try: o = l.parallel_offset(w / 2 + 1.4, 'left' if sgn > 0 else 'right', join_style=1)
        except Exception: continue
        for g in (o.geoms if hasattr(o, 'geoms') else [o]):
            d = 3
            while d < g.length:
                q = g.interpolate(d); d += 7.5
                if pv_all.buffer(-0.7).contains(q) and all(Point(t[0] + CX, t[1] + CZ).distance(q) > 4 for t in trees): trees.append([round(q.x - CX, 2), round(q.y - CZ, 2), 0])
lotpolys = unary_union([Point(u['c'][0] + CX, u['c'][1] + CZ).buffer(2.4) for u in units] + [affinity.rotate(box(l['c'][0] + CX - l['h'], l['c'][1] + CZ - l['h'], l['c'][0] + CX + l['h'], l['c'][1] + CZ + l['h']), l['angle'], origin=(l['c'][0] + CX, l['c'][1] + CZ)) for l in lots])
free = pv_all.buffer(-1).difference(lotpolys.buffer(0.8))
minx, minz, maxx, maxz = land.bounds
for k in range(2600):
    q = Point(rnd.uniform(minx, maxx), rnd.uniform(minz, maxz))
    if not free.contains(q): continue
    inpark = parks.contains(q) and not any(Point(u['c'][0] + CX, u['c'][1] + CZ).distance(q) < 6 for u in units)
    if not inpark and rnd.random() < 0.45: continue
    if all(Point(t[0] + CX, t[1] + CZ).distance(q) > (3 if inpark else 4.2) for t in trees): trees.append([round(q.x - CX, 2), round(q.y - CZ, 2), 1 if inpark else 0])
spots = []
for l, label, new, w in p.drives:
    for f in (0.12, 0.37, 0.62, 0.87):
        a0 = l.interpolate(f, normalized=True); a1 = l.interpolate(min(1, f + 0.005), normalized=True)
        yaw = math.atan2(-(a1.y - a0.y), a1.x - a0.x); off = w / 4
        spots.append([round(a0.x - CX + math.sin(yaw) * off, 2), round(a0.y - CZ + math.cos(yaw) * off, 2), round(yaw, 3), label[:24]])
walks = []
bridge_roads = unary_union([g.buffer(w / 2 + 0.6) for g, w in p.bridges] + [l.buffer(w / 2) for l, _, _, w in p.drives])
for q in polys(river.buffer(9.5).difference(river).intersection(land).difference(bridge_roads)):
    for q in polys(q.buffer(-0.5).buffer(0.5)):
        if q.area < 12: continue
        c = q.representative_point(); hood = min((r.distance(c), h) for r, h, _ in kws)[1]
        walks.append({'poly': ring(q.simplify(0.15)), 'lawn': hood in ('mision', 'harbor', 'oldtown')})
        o = q.buffer(-1.6)
        for g in polys(o):
            L = g.exterior; d = 2
            while d < L.length:
                t = L.interpolate(d); d += 8
                if river.distance(t) > 4 and all(Point(u[0] + CX, u[1] + CZ).distance(t) > 5 for u in trees): trees.append([round(t.x - CX, 2), round(t.y - CZ, 2), 0])
data = {
    'land': ring(land.simplify(0.3)),
    'river': [ring(q.simplify(0.2)) for q in polys(river.intersection(land.buffer(30)))],
    'riverFull': [ring(q.simplify(0.2)) for q in polys(river)],
    'sand': [ring(q) for q in p.sand], 'ground': [ring(q.simplify(0.25)) for q in polys(land.difference(river))], 'trees': trees, 'spots': spots,
    'blocks': blocks, 'lots': lots, 'net': netdata, 'walks': walks, 'units': units,
    'drives': [{'pts': line(l), 'w': w, 'label': label} for l, label, new, w in p.drives],
    'bridges': [{'pts': line(g), 'w': w} for g, w in p.bridges],
    'rounds': [[round(Polygon(r).centroid.x - CX, 2), round(Polygon(r).centroid.y - CZ, 2)] for r in p.rounds],
    'parks': [ring(q) for q in p.parks],
}
json.dump(data, open('' + __import__('os').path.join(__import__('os').path.dirname(__import__('os').path.abspath(__file__)), '..', '..', 'src', 'lab', 'riverbend', 'plan.json') + '', 'w'))
from collections import Counter
print(len(units), 'units', len(blocks), 'pavements', len(lots), 'lots', Counter(l['hood'] for l in lots), Counter(l['h'] for l in lots).most_common(6), sum(1 for l in lots if l['mix']), 'mixed')
print('land', round(land.area), 'road', round(road.intersection(land).area), 'river', round(river.intersection(land).area), 'streets', len(p.streets), 'regions', [(h, round(q.area)) for q, h, _ in kws])
print('pave area', round(sum(Polygon([(x, z) for x, z in b['poly']]).area for b in blocks)))
ar = sorted(round(Polygon(b['poly']).area) for b in blocks); print('areas', ar)
print('dbg', dbg)
