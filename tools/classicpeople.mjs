// Imported before anything else by the tools that hold the web game up against the native port: the
// app still draws and poses the people `?people=classic` has (docs/native.md). An import rather than a
// line in the tool, because the figure is chosen as geometry/person.js loads.
process.env.PEOPLE = 'classic';
