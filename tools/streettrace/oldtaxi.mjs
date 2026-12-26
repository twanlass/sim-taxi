/**
 * Imported first by tools/streettrace.mjs: the app still wears the taxi from before the garage's street
 * body (#984), whose back door sits 0.1 further back, so the web side wears it too. Delete this when the street
 * body is ported.
 */
globalThis.location ??= { search: '?taxibody=classic' };
