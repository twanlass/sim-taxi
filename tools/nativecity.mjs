/**
 * The city the native app ships, by its seed. Every tool that writes or checks the app's data takes
 * its default from here, so the bakes and the traces are always of one city. The app says the same
 * number itself (`Game.citySeed`), and its trace harnesses each repeat it.
 *
 * The app has the one city where the web rolls a new one each load, so it has to be one with a Y and
 * a V in it (city/yjunction.js): one seed in 70. 71624, shot mode's, has only a Y, and was the app's
 * until the port of the two.
 */
export const NATIVE_CITY = 296;
