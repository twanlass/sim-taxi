import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { color } from '../palette.js';
import { FINISH, hash01, propMaterial, setFinish, unlitMaterial } from '../util/geo.js';
import { lettering } from '../geometry/lettering.js';
import { edgeLots } from './grid.js';

// AUTO MATE's depot: the nose of one of its own cars, lifted off the ground like a hood, with a ramp going down under it
// to where the fleet is kept. Put on the map by hand (`EDGE_LOTS`, city/blockswaps.js),
// past the north ring road (Tyler, 2027-01-01, of four mockups on PR #1204: "Let's go w/ the Hood option (A)").
//
// About the middle of its lot, y 0 on the pavement, with the mouth on +X; +X and +Z are the two sides the camera sees.
//
// The ramp is real: the lot's `pit` is cut out of the pavement, its kerb and the asphalt under them (city/ground.js), and
// it goes down from the street's own level at the kerb line (Tyler, 2027-01-01: "cut the ramp into the street / curb"). Its
// walls start at the street too: above that the cut kerb is the wall, and a second one there would be on its plane. It does not rise with the city's entrance as the building does, or there would be
// a hole with sky in it until the building landed.

const V = (p) => new THREE.Vector3(...p);
/**
 * How far down the ramp is, from the street, where the hole over it stops, and how much further along it runs under the
 * ground. A sightline drops 0.92 for each unit it goes back, and so meets the deck 5.2 past the hole: inside `RUN_ON`, so
 * nobody sees an end. The deck is 4.8 down by then, and the fog of war paints all that is under 5 white (`FLOOR_Y`, game/edgefog.js),
 * which is why the ramp is no steeper.
 */
const DEPTH = 3.2;
const RUN_ON = 5.4;
/** How far round the hole the ground keeps the sun off the deck. */
const SHADE = 10;

const mix = (a, b, t) => color(a).clone().lerp(color(b), Math.min(1, Math.max(0, t)));

/** Painted one colour, or by `(x, y) => Color`. */
function paint(g, how, keep) {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (!keep.includes(k)) n.deleteAttribute(k);
  const at = n.attributes.position;
  const rgb = new Float32Array(at.count * 3);
  const flat = typeof how === 'string' ? color(how) : null;
  for (let i = 0; i < at.count; i++) (flat ?? how(at.getX(i), at.getY(i))).toArray(rgb, i * 3);
  n.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
  return n;
}
const solid = (g, col, finish) => setFinish(paint(g, col, ['position', 'normal']), finish);
const lit = (g, col) => paint(g, col, ['position']);

const hull = (pts, col, finish = FINISH.MATTE) => solid(new ConvexGeometry(pts.map(V)), col, finish);
/** A plate: the polygon, and the same one moved by `off`. */
const plate = (pts, off, col, finish) => hull([...pts, ...pts.map((p) => p.map((v, i) => v + off[i]))], col, finish);

/** A light tube from `a` to `b`. */
function tube(a, b, t, col = 'roboGlow') {
  const run = V(b).sub(V(a));
  const g = new THREE.BoxGeometry(run.length() + t * 0.8, t, t);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), run.clone().normalize()));
  return lit(g.translate(...V(a).addScaledVector(run, 0.5).toArray()), col);
}

/** Quads `[a, b, c, d]`, wound to face `out` whichever way round they are written. */
function quads(list, out) {
  const pos = [];
  for (const q of list) {
    const [a, b, c, d] = q.map(V);
    const up = c.clone().sub(a).cross(d.clone().sub(b)).dot(V(out)) >= 0;
    for (const v of up ? [a, b, c, a, c, d] : [a, c, b, a, d, c]) pos.push(...v.toArray());
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * The ramp, with y 0 on the street: from `x0` at the kerb line down past `x1`, where the hole over it stops, `hw` to each
 * side: `{ floor, glow, soft }`, where `glow` blooms.
 *
 * It has no end wall: it runs on under the lot until it is out of sight in the ground (Tyler, 2027-01-01: "theres a little wall here - can we remove and have the ramp dissaaper into the ground").
 */
function rampParts(x0, x1, hw) {
  const full = (x0 - x1 + RUN_ON) / (x0 - x1);
  const on = (u, y, z) => [x0 + (x1 - x0) * u, -DEPTH * u + y, z];
  const steps = 14;
  const wall = (z) => Array.from({ length: steps }, (_, i) => [on((i / steps) * full, 0, z), on(((i + 1) / steps) * full, 0, z)])
    .map(([a, b]) => [[a[0], 0, z], [b[0], 0, z], b, a]);
  // Dark at the street and lit from below.
  const deep = (x, y) => mix('roboDepotDark', 'roboDepotLight', (-y / DEPTH) ** 1.5);
  const soft = [-1, 1].map((s) => lit(quads(wall(s * hw), [0, 0, -s]), deep));
  const glow = [-1, 1].map((s) => tube(on(0, 0.06, s * (hw - 0.07)), on(full, 0.06, s * (hw - 0.07)), 0.13));
  for (let u = 0.25 / 6; u < full; u += 1 / 6) glow.push(tube(on(u, 0.05, 0), on(u + 0.35 / 6, 0.05, 0), 0.14, 'roboLit'));
  const floor = solid(quads([[on(0, 0, -hw), on(full, 0, -hw), on(full, 0, hw), on(0, 0, hw)]], [0, 1, 0]), 'roboDepotDeck', FINISH.MATTE);
  return { floor, glow, soft };
}

/** The building: `{ shell, glow, soft }`. */
function hoodParts() {
  const peak = [4.1, 5.4, 0];
  const tail = [-6.7, 1.7, 0];
  const shell = [];
  const glow = [];
  for (const s of [-1, 1]) {
    const eave = [2.5, 3.7, s * 5.3];
    const heel = [-6.7, 0.7, s * 4];
    shell.push(
      plate([peak, eave, heel], [0, -0.5, 0], 'roboShell', FINISH.PAINT),
      plate([peak, heel, tail], [0, -0.5, 0], 'roboShell', FINISH.PAINT),
      // The flank: black glass under the white down to the ground, and the white leg at its front.
      plate([[2.1, 3.3, s * 5], [0.9, 0, s * 5], [-6.6, 0, s * 3.95], [-6.6, 0.4, s * 3.95]], [0, 0, -s * 0.3], 'roboPane', FINISH.WINDOW),
      plate([[2.5, 3.5, s * 5.2], [1.7, 3.3, s * 5.2], [0.4, 0, s * 5.15], [1.5, 0, s * 5.15]], [0, 0, -s * 0.5], 'roboShell', FINISH.PAINT),
    );
    glow.push(tube([0.5, 0.25, s * 5.06], [-6.5, 0.25, s * 4.05], 0.12), tube([2.54, 3.45, s * 5.3], [4.16, 5.15, 0], 0.2));
  }
  glow.push(tube([2.5, 3.45, 5.3], [1.55, 0.05, 5.25], 0.16));
  shell.push(plate([[-6.7, 0.7, 4], [-6.7, 0.7, -4], [-6.7, 0, 4], [-6.7, 0, -4]], [0.4, 0, 0], 'roboInk', FINISH.MATTE));
  // The black canopy down its spine, standing off the white.
  shell.push(hull([[3.0, 5.1, 0], ...[-1, 1].flatMap((s) => [[2.3, 4.55, s * 1.5], [-5.6, 1.5, s * 1.9], [-0.6, 4.75, s * 0.75], [-3.4, 3.7, s * 0.7]])],
    'roboPane', FINISH.WINDOW));

  // The company's swept fin, as on the cars, with its name on the side the camera sees.
  const [len, h, t, sweep] = [5.2, 1.7, 0.5, 1.7 * 0.62];
  const [fx, fy] = [-2.6, 4.1];
  const blade = new ConvexGeometry([-1, 1].flatMap((e) => [[len / 2, 0, e * t * 0.3], [len / 2 - sweep, h, (e * t) / 2],
    [-len / 2, h, (e * t) / 2], [-len / 2 + sweep * 0.6, 0, (e * t) / 2]]).map(V));
  const word = lettering('AUTO MATE', h * 0.56, len - sweep * 2).translate(fx - sweep * 0.1, fy + h * 0.5, t / 2 + 0.05);
  const soft = [lit(blade.translate(fx, fy, 0), 'roboGlow'), lit(word, 'roboInk')];
  shell.push(solid(new THREE.BoxGeometry(0.5, 1.2, 0.3).translate(fx, 4, 0), 'roboInk', FINISH.MATTE));
  return { shell, glow, soft };
}

/**
 * The underside of the street round the hole, which only the sun sees. The ground is one sheet facing up, and the shadow map
 * draws the faces turned away from the light, so it shades nothing under it and the buried deck lay in full daylight.
 */
function groundShade(x0, x1, hw) {
  const s = new THREE.Shape([[x1 - SHADE, -hw - SHADE], [x0, -hw - SHADE], [x0, hw + SHADE], [x1 - SHADE, hw + SHADE]].map((p) => new THREE.Vector2(...p)));
  // A hair of it is left along the kerb line, or the hole would be on the outline.
  s.holes.push(new THREE.Path([[x1, -hw], [x0 - 0.01, -hw], [x0 - 0.01, hw], [x1, hw]].map((p) => new THREE.Vector2(...p))));
  const g = new THREE.ShapeGeometry(s).rotateX(Math.PI / 2).translate(0, -0.06, 0);
  const out = new THREE.Mesh(g, propMaterial());
  out.name = 'robo-depot-ground-shade';
  out.castShadow = true;
  return out;
}

function mesh(name, parts, material) {
  const geo = mergeGeometries(parts, false);
  parts.forEach((g) => g.dispose());
  const out = new THREE.Mesh(geo, material(geo));
  out.name = `robo-depot-${name}`;
  return out;
}
const unlit = () => unlitMaterial({ vertexColors: true });

/** The depot, its building's foot at `y`, or null on a city without one. */
export function createRoboDepot({ y }) {
  const lot = edgeLots().find((l) => l.builds.some((b) => b.structure === 'robodepot'));
  if (!lot) return null;
  const at = lot.builds.find((b) => b.structure === 'robodepot');
  const { pit } = lot;
  const group = new THREE.Group();
  group.name = 'robo-depot';
  group.position.set(at.x, 0, at.z);

  const [x0, x1] = [pit.x1 - at.x, pit.x0 - at.x];
  const ramp = rampParts(x0, x1, (pit.z1 - pit.z0) / 2);
  const floor = mesh('ramp', [ramp.floor], () => propMaterial());
  floor.receiveShadow = true;
  const rampGlow = mesh('ramp-lamps', ramp.glow, unlit);
  group.add(groundShade(x0, x1, (pit.z1 - pit.z0) / 2), floor, rampGlow, mesh('ramp-walls', ramp.soft, unlit));

  const hood = hoodParts();
  const house = new THREE.Group();
  house.position.y = y;
  const shell = mesh('shell', hood.shell, (geometry) => propMaterial({ gloss: { geometry, floor: -20 }, smooth: true }));
  shell.castShadow = true;
  shell.receiveShadow = true;
  const glow = mesh('lamps', hood.glow, unlit);
  house.add(shell, glow, mesh('sign', hood.soft, unlit));
  group.add(house);

  return {
    group, shell,
    /** What blooms, and as what. */
    glow: [[glow, 'window'], [rampGlow, 'window']],
    occluders: [floor, shell],
    entryObject: { object: house, x: at.x, z: at.z, rand: hash01(at.x, at.z) },
    /** What the taxi is kept out of beside the building: the open end of the ramp. */
    /** The way a car takes down it (game/roborun.js): the kerb line, the middle, each lane's offset, and the deck's height at a world x. */
    drive: {
      kerbX: pit.x1, z: at.z, laneZ: 1.9,
      heightAt: (x) => Math.min(0, ((x - pit.x1) * DEPTH) / (x0 - x1)),
    },
    box: { cx: (pit.x0 + pit.x1) / 2, cz: (pit.z0 + pit.z1) / 2, hx: (pit.x1 - pit.x0) / 2, hz: (pit.z1 - pit.z0) / 2 },
  };
}
