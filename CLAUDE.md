# Habitat Finder: repo rules

Read the project brief (habitat-finder-brief.md in project files) before build work.

- No em-dashes anywhere: app copy, data, docs, code comments. `tests/unit/style.test.js` enforces it.
- Australian English.
- Data lives in `data/`, logic in `src/`. Every data record must pass its schema in `schemas/`. Add or change a field by changing the schema first, then the data.
- Spots are one small file per record in `records/<set>/<id>.json` (sets: spots, routes, access, subareas, feasibility, spot-habitat, local-records, recipes). The joined files the app loads (`data/spots.json`, `data/routes.json` and so on, `scripts/routes/recipes.json`) are made from them by `scripts/records/sync.mjs` and are not in git: never commit them. Edit either side, then run `npm run sync` (tests, the server and every script here run it too). Adding a spot must only add files: never edit `_order.json`. Save the routes a build made with `node scripts/records/sync.mjs --add routes <out.json>`. If someone else changed the same record, git shows the clash in that one file.
- Test fixtures in `tests/fixtures/` are made up. Never put a real spot or real access claim there.
- Every claim in `data/` needs a source with a URL and a checked date.
- After every change run `npm test` (unit tests plus headless Chromium). The browser tests fail on any console error. Never call something verified unless the tests actually ran. In the Claude cloud container use `CHROME_PATH=/opt/pw-browsers/chromium npm test`.
- Every new or changed spot must pass `python3 -I scripts/feasibility/check.py <spotId>`: fix the route or parking, never the limits. That includes houses: at most a third of a walk beside them, and real bush within 300 m of the start. It also includes no-entry water catchments and declared Aboriginal Places (`scripts/feasibility/protected.py`): inside either one is out, no exceptions; within 250 m of a Place needs a look and a written reason, without naming it. If it can't be shown to work, leave the spot out.
- Every new or changed spot must also pass `python3 -I scripts/spot-habitat/check.py <cacheDir> <spotId>` and `tests/unit/spot-habitat.test.js` (water and habitat, docs/research/spot-habitat.md). Fix the data, never the limits. Published water tests go in `data/water-tests.json` only after opening the source; otherwise the spot says unknown.
- Every species shown in Intel needs at least 3 ID photos of different views in `data/species-photos.json`, openly licensed and chosen by eye: `scripts/species-photos.py`. No observation links for threatened species.
- A new species also needs a row in `data/species-ranges.json`: `scripts/species-ranges.py`. If no openly licensed photo exists, set `noOpenPhotos` in `data/species.json`.
- Every species recorded around a spot needs a full profile: `tests/unit/species-coverage.test.js`. If a new spot fails it, follow `scripts/species-coverage/README.md`.
- Lookalikes: one record per pair in `data/lookalikes.json`, used by both species pages. Only features a source describes; `named` is true only if a source itself calls the two similar. Say `hard` when a photo can't settle it.
- Hard rules for data (also checked in `src/data.js`): diurnal species are day targets only (group id `dusk`, labelled Day reptiles), never night targets; likelihood is likely, possible or occasional; spot coordinates are area level only; parks that close at night allow no night cruising unless a public road runs through; walks there stay listed as dusk walks with the closing-time warning.
