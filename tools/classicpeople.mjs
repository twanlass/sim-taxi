// Imported before anything else by the tools that bake for the native app and hold the two up against
// each other. The kit keeps the people `?people=classic` has, because the app makes its block people in
// code and wants the old figures only for `-people classic` (docs/native.md); a trace compares the old
// figure unless it is told `PEOPLE=block`, on both sides. An import rather than a
// line in the tool, because the figure is chosen as geometry/person.js loads.
process.env.PEOPLE ??= 'classic';
