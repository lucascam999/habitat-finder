// The light copy of the routes that the app loads at the start
// (data/routes-light.json, made by sync.mjs and not in git). It leaves out what
// only an open spot shows: walk lines, height profiles, stop notes and sources.
// The app fetches records/routes/<id>.json for those when the spot is opened
// (src/route-lines.js). Cruise lines stay, because Today joins them into a drive.

/** [south, west, north, east] of a line. */
function boxOf(path) {
  const lats = path.map((p) => p[0]);
  const lngs = path.map((p) => p[1]);
  return [Math.min(...lats), Math.min(...lngs), Math.max(...lats), Math.max(...lngs)];
}

function slimOption({ path, profile, stops, accessLeg, ...rest }) {
  const leg = accessLeg && { ...accessLeg };
  delete leg?.path;
  const cruise = rest.mode === 'cruise';
  return {
    ...rest,
    ...(leg ? { accessLeg: leg } : {}),
    ...(cruise ? { path } : { box: boxOf(path) }),
    // Scores' reasons count stops by kind.
    ...(stops ? { stops: cruise ? stops : stops.map((s) => ({ kind: s.kind })) } : {})
  };
}

/** One route without its heavy parts. A record with no `sources` is a light one. */
export function slimRoute({ sources, afterGate, ...rest }) {
  const gate = afterGate && { ...afterGate };
  delete gate?.path;
  delete gate?.sources;
  return { ...rest, options: rest.options.map(slimOption), ...(gate ? { afterGate: gate } : {}) };
}

/** The light file's text, from the text of data/routes.json. */
export function slimRoutes(text) {
  const file = JSON.parse(text);
  return `${JSON.stringify({ ...file, routes: file.routes.map(slimRoute) })}\n`;
}
