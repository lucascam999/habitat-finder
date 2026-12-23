# Habitat Finder

A personal field web app for finding herps (frogs, nocturnal snakes, geckos, dusk lizards) at night, starting around Wahroonga, Sydney.

Live app: https://lucascam999.github.io/habitat-finder/ (once GitHub Pages is switched on).

## Layout

| Folder | What is in it |
|---|---|
| `index.html`, `src/` | App logic and UI. Plain ES modules, no build step. |
| `data/` | Spots, species, subareas and access records. Data only, no logic. |
| `schemas/` | JSON schemas every data record is checked against when the app loads. |
| `tests/unit/` | Node tests: validator, schemas, cross-file rules, house style. |
| `tests/e2e/` | Headless Chromium tests of the real app. Fail on any console error. |
| `tests/fixtures/` | Made-up test data (good, broken, corrupt). Never real spots. |

## How data is checked

1. Each file must be `{ "schemaVersion": 1, "<name>": [ ... ] }`.
2. Each record is checked on its own against `schemas/<name>.schema.json`. A bad record is skipped and listed in a "data issues" box, so one bad key never blanks a tab.
3. Cross-file rules then run. A spot is skipped if:
   - its access record or subarea is missing,
   - a target species is missing,
   - a diurnal species is listed as a night target (diurnal species are allowed in the dusk group only),
   - a target sits in the wrong animal group,
   - its park bans night walk-ins and the spot is not a road cruise.

## Can the walk really be done?

`build.py` draws a route; it does not prove a person can walk it. `scripts/feasibility/check.py` lays every route over a second map (OpenStreetMap) and measures what is under it: main roads, streets, gaps with no track, how far the parking pin is from a road, any gap between the car and the start, turnarounds on a road, and whether a cruise has a public car park. Limits are in `src/feasibility.js`. `tests/unit/feasibility.test.js` fails when a spot breaks one, or when its route or parking changed after its last check.

After adding or changing a spot, run `python3 -I scripts/feasibility/check.py <spotId>`. Fix what it finds. Only add a `reviewed` reason to `data/feasibility.json` when a source or an aerial photo settles it, and take the spot out if nothing does.

## Recce notes

Parking, roads, gates and notes Lucas adds from the app (`src/recce-ui.js`) are saved on his phone, then sent as a GitHub issue. `.github/workflows/recce.yml` checks issues by the repository owner and writes them to `data/recce.json`. They are never confirmed: they show apart from checked data and change no access rule, gate time or score.

## Running it

```sh
npm install
npm run serve            # http://127.0.0.1:4173
npm test                 # unit tests, then browser tests
```

The browser tests download Playwright's Chromium on first use (`npx playwright install chromium`). To use a Chromium you already have instead, set `CHROME_PATH=/path/to/chromium`.

Every push and pull request runs the full suite on GitHub Actions. A push to `main` that passes is deployed to GitHub Pages.

## Online backup of walk logs

- Private Firebase database (Firestore, Sydney). `src/backup-config.js` names the project; while it is empty the backup is hidden.
- `src/backup-core.js` decides what syncs, `src/backup.js` does it, `scripts/backup/firestore.rules` is the access control (paste into the Firebase console after any change).
- `scripts/backup/read.mjs` lets a Claude session read the walks with a read-only key in `HF_BACKUP_READER`. Never run it in GitHub Actions or save its output in this public repo.
- `tests/emulator/run.sh` tests the sync and the rules against Google's local emulator (not part of `npm test`).
