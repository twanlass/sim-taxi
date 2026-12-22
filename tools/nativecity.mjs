/**
 * Import this first in every tool that writes or checks the native app's data. It leaves the Y
 * and V intersections (src/city/yjunction.js) out of the city they build: the port has neither yet, so a re-bake
 * with one in would ship its ground under roads, kerbs and lots that Swift still lays square. The
 * tools that open the game in a browser say the same as `&yjunction=classic`.
 *
 * Porting them is what deletes this file.
 */
process.env.YJUNCTION ??= 'classic';
