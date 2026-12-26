// Storm check (Lucas, 26 Dec 2026: one forecast's storm is not enough, compare
// sources). Three independent weather models are asked for thunder: ECMWF
// (Europe, also the app's main forecast), DWD ICON (Germany) and the UK Met
// Office. Two or more agreeing within an hour means storms are likely and the
// safety limit applies. One alone means possible: said on screen, scores stay.
// Checked against airport reports, docs/research/scoring-model.md "Storm check".
// Pure functions, no DOM.

/** Models that show storms around Sydney. GFS, GEM and Meteo-France almost never do, and MET Norway gives no thunder outside the Nordics, so their silence means nothing. */
export const STORM_MODELS = ['ecmwf_ifs', 'icon_seamless', 'ukmo_seamless'];
export const LIKELY = 2;
/** Weather codes from here up are thunderstorms. */
const THUNDER = 95;
/** The models work on grids of about 10 km, so spots this close share one answer (degrees). */
const CELL = 0.1;

const round = (x) => (Math.round(x / CELL) * CELL).toFixed(1);
export function stormCell(key) {
  const [lat, lng] = key.split(',').map(Number);
  return `${round(lat)},${round(lng)}`;
}

/** The storm cells for some grid keys, sorted. */
export const stormCells = (keys) => [...new Set([...keys].map(stormCell))].sort();

/** One request for the thunder codes of every model, for up to 100 cells. */
export function stormUrl(cells, timezone = 'Australia/Sydney') {
  const pts = cells.map((c) => c.split(','));
  const p = new URLSearchParams({
    latitude: pts.map((x) => x[0]).join(','),
    longitude: pts.map((x) => x[1]).join(','),
    hourly: 'weather_code',
    models: STORM_MODELS.join(','),
    timezone,
    forecast_days: '7'
  });
  return `https://api.open-meteo.com/v1/forecast?${p}`;
}

/**
 * How many models have thunder within an hour of each hour, by time label.
 * An hour fewer than two models cover is left out: nothing to compare.
 * @returns {Map<string, number>}
 */
export function stormVotes(body) {
  const out = new Map();
  const time = body?.hourly?.time ?? [];
  const codes = STORM_MODELS.map((m) => body?.hourly?.[`weather_code_${m}`]).filter(Array.isArray);
  time.forEach((t, i) => {
    const known = codes.filter((c) => Number.isFinite(c[i]));
    if (known.length >= LIKELY) out.set(t, known.filter((c) => [i - 1, i, i + 1].some((j) => c[j] >= THUNDER)).length);
  });
  return out;
}

/** Add storm_votes to a forecast, in step with its own hours (null where there is nothing to compare). */
export function withStorms(om, votes) {
  if (!votes?.size) return om;
  return { ...om, hourly: { ...om.hourly, storm_votes: om.hourly.time.map((t) => votes.get(t) ?? null) } };
}

/** Add each cell's answer to the forecasts inside it. `answers` is cell -> response. */
export function addStorms(byKey, answers) {
  const votes = new Map(Object.entries(answers).map(([c, body]) => [c, stormVotes(body)]));
  return Object.fromEntries(Object.entries(byKey).map(([k, om]) => [k, withStorms(om, votes.get(stormCell(k)))]));
}

/**
 * Storms in one hour of a forecast: 2 likely, 1 possible, 0 none. With nothing
 * to compare (the second request failed) the main forecast's own thunder
 * counts as likely, the careful way round.
 */
export function stormLevel(om, i) {
  const votes = om.hourly.storm_votes?.[i];
  const own = om.hourly.weather_code[i] >= THUNDER;
  if (!Number.isFinite(votes)) return own ? 2 : 0;
  // The main forecast is read at the spot itself, so it can show thunder its cell's answer lacks.
  return votes >= LIKELY ? 2 : Math.max(votes, own ? 1 : 0);
}
