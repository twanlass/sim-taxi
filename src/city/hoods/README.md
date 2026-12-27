# The metro's neighbourhood kits

`?city=metro` (10 × 11 blocks, 100 land, city/grid.js `METRO`) is carved into neighbourhoods. Each
neighbourhood's look is one module here: `src/city/hoods/<hood>.js`. A kit is **bench-first**: it
builds whole blocks to the workshop's landmark contract, so every piece can be looked at on the
bench (`/workshop/?model=<id>`, `node tools/hoodshot.mjs --ids <id>`) before the city places it.

## The contract

```js
export const HOOD = {
  id: 'chinatown',            // the palette section and file name
  label: 'Chinatown',
  // What an ordinary block in this hood is. Each takes the place of the tower generator on one
  // block and must look different from seed to seed (rng) so twelve of them are a street, not a stamp.
  // Several distinct LOOKS are wanted (Tyler: "build several neighborhood options"): name them.
  fillers: [{ id: 'chinatown-shophouses', label: 'Chinatown: shophouse row', create }, ...],
  // One-per-city set pieces: a whole block each.
  landmarks: [{ id: 'chinatown-gate', label: 'Chinatown: paifang gate', create, glow? }, ...],
  // Optional street dressing the city lays along this hood's streets (lantern strings, palms):
  // dress({ blocks, rng }) -> { group, update? }. blocks are this hood's block records.
  dress,
};
export const LANDMARKS = [...HOOD.fillers, ...HOOD.landmarks];   // what the workshop bench lists
```

`create(block, rng)` returns `{ group, update?(dt) }`, exactly like `createMovieTheater`
(city/movietheater.js, the template to copy) and the gas station. `block.bounds` is the kerb-to-kerb
platform `{ x0, x1, z0, z1, cx, cz }`, 13.5 across; the pavement is already there (block platform at
`KERB_H + 0.01`), so build from `LOT_Y` up (city/roadside.js `LOT_Y`, `PAINT_Y`, `box`, `span`,
`wordParts`). A filler should leave the outer ~0.9 of the platform as walkable pavement.

## Rules (all from CLAUDE.md; these are the ones a kit trips on)

- A kit's colours live beside it in `src/city/hoods/<hood>.colors.js` (`COLORS`), read through the
  kit's own `c('name')`; shared colours still come from `color('name')` in `src/palette.js`. Never
  inline a hex. (Seven kits were written at once, and one shared file would have lost edits; the
  `hood:<id>` markers in palette.js are where they fold in if they ever should.)
- Every tree is `treeParts` (city/props.js) merged into a `propMaterial({ smooth: true })` mesh.
- Water is the shared water shader (city/riverwater.js `patchStillWater`), never a blue disc.
- No two coplanar overlapping faces: stand parts proud by 0.01+. `node tools/zfight.mjs --model <id>`
  must be clean for every id you add.
- Geometry we create has smooth normals, not faceted, except deliberate sharp box corners.
- Only +X and +Z faces are ever seen (fixed camera from +X+Z, 33° up): put signs, doors and detail
  there. Tall things hide what is up-screen (−X −Z) of them; keep set pieces under ~10 units
  unless height is the point, and keep fillers mostly 3 to 7.
- Size against the camera: 1 world unit ≈ 7.7 px at play zoom. A 0.1 detail is invisible; a sign
  letter wants ≥ 0.5 tall. The taxi is 4 long, a person 1.7 tall.
- Merge static parts into few meshes (one solid mesh + one glow mesh is ideal); every mesh is a
  draw call on a phone. Stamp merged static geometry with `stampEntry` like movietheater.js does.
- Roofs differ visibly from walls. No cartoony white gloss. Gritty-city warmth, not toy-town.
- Anything moving (a turning sign, a ferris wheel) is its own mesh updated in `update(dt)`, and a
  moving `InstancedMesh` sets `frustumCulled = false`.
- Lights: no new `PointLight`s. Glow is an unlit mesh (`unlitMaterial`) the bloom picks up via `glow`.
- Do not edit files outside your kit module, your palette section and `docs/hoods/<hood>.md`.

## How the city places a kit (city/hoods/index.js)

Plugging a kit in is two lines in `index.js`: `import { HOOD as chinatown } from './chinatown.js';`
and its name in the `KITS` array. Until then the hood gets the placeholder kit.

- `HOOD.id` picks the blocks: city/layout.js (`reserveKitBlocks`) marks each hood's free blocks
  `type: 'hood'` with `block.kit = { hood, slot: 'landmark' | 'filler', index }`.
- `HOOD.landmarks[index % length].create(block, rng)` builds landmark slot `index` (up to 4 a hood,
  spread apart). `HOOD.fillers` are mixed by block position; `?hoodlook=<hood>:<filler id>` pins one.
- `HOOD.dress({ blocks, rng })` is called once with every block record of the hood (all types).
- A piece's `glow(built)` returns `[mesh, kind]` pairs for the bloom, as `LANDMARK.glow` does.
- From what `create` returns: `group` (required) and `update(dt)`. `meshes`, `entryObjects` and
  `entrySite` are used if given (city/movietheater.js gives all three) and worked out if not: a
  mesh whose world matrix is the identity is static (an occluder, a free-drive solid over 1.2 tall,
  stamped for the entrance wave), anything else is a mover and is driven through. **So an animated
  mesh must carry a transform of its own**, a pivot at its own position, not vertices baked in
  world space and rotated about the origin.
- Every non-transparent mesh is set to cast and receive shadows.
