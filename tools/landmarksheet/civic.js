// Mock models, not in the game: four civic buildings built to docs/landmarks.md, for tools/landmarksheet/stage.js.
// Each is one lot (about 6.2 wide in x by 9 deep in z, centred on the origin) with its front on +X, the long
// face the camera sees. The colours are inline because these are mocks; they move to the palette on promotion.
import { MAT } from '/src/city/procmat.js';
import { B, F, CY, S, INK } from '/src/lab/riverbend/structures.js';

const BRICK = '#B5402F', CREAM = '#EFE8D6', SLATE = '#5A5F66', DOOR = '#D8503A';
const STONE = '#D8D2C2', PLINTH = '#8E8A80', NAVY = '#22386B', LAMP = '#4F93FF', PAD = '#3C4048', RING = '#E8B93A';
const WHITE = '#F2F0EA', GLASS = '#4E8FA6', ROOF = '#9AA3A8', CROSS = '#D9433B', CANOPY = '#2F8F86';
const WATER = '#5FB7C9', FOAM = '#C9ECF0', PAVE = '#D9CDB4';

export const CIVIC = {
  // Fire station: red brick, two big engine doors, a hose tower.
  fire: () => { const bx = -0.5, xf = bx + 2.6; return [
    B(5.2, 4.3, 6.4, bx, 0, 1.2, BRICK, 0, MAT.BRICK), B(5.4, 0.3, 6.6, bx, 4.3, 1.2, CREAM), B(4.8, 0.12, 6.0, bx, 4.6, 1.2, SLATE),
    ...[-0.4, 2.8].flatMap((z) => [B(0.12, 2.8, 2.8, xf + 0.03, 0, z, CREAM), B(0.12, 2.5, 2.3, xf + 0.1, 0, z, DOOR), B(0.1, 0.5, 1.9, xf + 0.16, 1.5, z, INK)]),
    B(0.1, 0.3, 6.5, xf + 0.03, 2.95, 1.2, CREAM), ...[-0.9, 1.2, 3.3].map((z) => B(0.1, 0.8, 1.1, xf + 0.05, 3.3, z, INK)),
    // The hose tower stands on the front corner, where the camera sees all of it.
    B(2.0, 7.0, 2.0, xf - 1.0, 0, -3.3, BRICK, 0, MAT.BRICK), B(2.15, 0.3, 2.15, xf - 1.0, 5.5, -3.3, CREAM),
    B(0.1, 1.0, 1.1, xf + 0.03, 5.9, -3.3, INK), B(1.1, 1.0, 0.1, xf - 1.0, 5.9, -2.27, INK), B(0.1, 1.9, 1.0, xf + 0.03, 0, -3.3, INK),
    F(0.01, 2.6, 1.8, xf - 1.0, 7.0, -3.3, SLATE, MAT.SEAM),
    B(1.2, 2.0, 0.1, bx, 0, 4.43, INK), ...[-1.4, 1.4].map((x) => B(1.1, 0.8, 0.1, bx + x, 3.3, 4.43, INK)),
  ]; },
  // Police station: a stone precinct with a navy band, a portico between two blue globe lamps, a helipad.
  police: () => { const bx = -0.7, xf = bx + 2.4; return [
    B(4.8, 4.3, 7.8, bx, 0, 0, STONE, 0, MAT.ASHLAR), B(4.95, 0.5, 7.95, bx, 0, 0, PLINTH), B(5.0, 0.55, 8.0, bx, 4.3, 0, NAVY), B(4.5, 0.1, 7.5, bx, 4.85, 0, ROOF),
    CY(1.75, 1.75, 0.08, bx, 4.95, -1.4, RING, 24), CY(1.5, 1.5, 0.14, bx, 4.95, -1.4, PAD, 24),
    B(1.1, 2.7, 2.8, xf + 0.55, 0, 0, STONE, 0, MAT.ASHLAR), B(1.25, 0.45, 3.0, xf + 0.55, 2.7, 0, NAVY), B(0.1, 2.0, 1.5, xf + 1.13, 0, 0, INK),
    B(0.7, 0.2, 3.2, xf + 1.4, 0, 0, PLINTH),
    ...[-2.0, 2.0].flatMap((z) => [CY(0.09, 0.09, 1.7, xf + 1.3, 0, z, INK, 8), S(0.55, xf + 1.3, 2.15, z, LAMP)]),
    ...[-2.75, 2.75].map((z) => B(0.1, 1.3, 1.1, xf + 0.05, 1.0, z, INK)), ...[-2.75, 0, 2.75].map((z) => B(0.1, 1.0, 1.1, xf + 0.05, 3.0, z, INK)),
    ...[-1.4, 0, 1.4].flatMap((x) => [B(1.0, 1.3, 0.1, bx + x, 1.0, 3.95, INK), B(1.0, 1.0, 0.1, bx + x, 3.0, 3.95, INK)]),
  ]; },
  // Hospital: a white slab with ribbon windows, a red cross on the roof, an ambulance canopy.
  hospital: () => { const bx = -0.8, xf = bx + 2.3; return [
    B(4.6, 5.2, 8.0, bx, 0, 0, WHITE, 0, MAT.STUCCO), B(4.2, 0.12, 7.6, bx, 5.2, 0, ROOF),
    ...[1.9, 3.6].flatMap((y) => [B(0.1, 0.8, 7.2, xf + 0.05, y, 0, GLASS), B(3.8, 0.8, 0.1, bx, y, 4.05, GLASS)]),
    B(0.1, 1.5, 0.1, xf, 0, 0, WHITE),
    B(1.8, 1.3, 2.0, bx - 0.9, 5.2, -2.4, WHITE, 0, MAT.STUCCO),
    B(0.4, 2.4, 0.8, bx + 1.2, 5.3, 2.0, CROSS), B(0.4, 0.8, 2.4, bx + 1.2, 6.1, 2.0, CROSS),
    B(0.1, 1.5, 3.0, xf + 0.05, 0, 0, INK),
    B(1.9, 0.28, 4.0, xf + 0.95, 1.55, 0, CANOPY), ...[-1.7, 1.7].map((z) => CY(0.12, 0.12, 1.55, xf + 1.7, 0, z, ROOF, 8)),
  ]; },
  // Center fountain: a round basin, two bowls on a stem, one jet. A plaza, so it has no walls to hide the taxi.
  fountain: () => [
    CY(4.6, 4.6, 0.06, 0, 0, 0, PAVE, 32),
    CY(3.3, 3.4, 0.6, 0, 0, 0, STONE, 24), CY(2.95, 2.95, 0.66, 0, 0, 0, WATER, 24), CY(1.3, 1.3, 0.7, 0, 0, 0, FOAM, 20),
    CY(0.45, 0.65, 1.7, 0, 0.6, 0, STONE, 12), CY(1.6, 0.45, 0.5, 0, 2.3, 0, STONE, 18), CY(1.42, 1.42, 0.08, 0, 2.78, 0, WATER, 18),
    CY(0.28, 0.38, 1.0, 0, 2.8, 0, STONE, 10), CY(0.85, 0.28, 0.32, 0, 3.8, 0, STONE, 14), CY(0.72, 0.72, 0.06, 0, 4.1, 0, WATER, 14),
    CY(0.06, 0.2, 1.4, 0, 4.1, 0, FOAM, 8),
  ],
};
