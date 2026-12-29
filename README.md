# Herp Finder

A personal field web app for finding herps (frogs, nocturnal snakes, geckos, day reptiles) by day or night, starting around Wahroonga, Sydney.

Live app: https://lucascam999.github.io/habitat-finder/ (once GitHub Pages is switched on).

## Layout

| Folder | What is in it |
|---|---|
| `index.html`, `src/` | App logic and UI. Plain ES modules, no build step. |
| `records/` | One small file per spot for its details, route, checks and local records, and one per subarea and access record. Add and change spots here. |
| `data/` | Species, habitat and the rest. Data only, no logic. `spots.json`, `routes.json`, `access.json`, `subareas.json`, `feasibility.json`, `spot-habitat.json` and `local-records.json` are joined from `records/` and are not in git. The app starts with `routes-light.json`, also made there: every route without its line, climb and stop notes, which come from `records/routes/<id>.json` when a spot is opened (`src/route-lines.js`). |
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
   - a diurnal species is listed as a night target (diurnal species are allowed in the day group, id `dusk`, only),
   - a target sits in the wrong animal group,
   - its park bans night walk-ins and the spot is not a road cruise.

## Can the walk really be done?

`build.py` draws a route; it does not prove a person can walk it. `scripts/feasibility/check.py` lays every route over a second map (OpenStreetMap) and measures what is under it: main roads, streets, gaps with no track, how far the parking pin is from a road, any gap between the car and the start, turnarounds on a road, how much of the walk runs beside houses (`houses.py`: at most a third, with real bush within 300 m of the start), whether anything touches a no-entry water catchment or goes into a declared Aboriginal Place (`protected.py`; a public track that leads to or past a site is fine), and whether a cruise has a public car park. Limits are in `src/feasibility.js`. `tests/unit/feasibility.test.js` fails when a spot breaks one, or when its route or parking changed after its last check.

After adding or changing a spot, run `python3 -I scripts/feasibility/check.py <spotId>`. Fix what it finds. Add a `reviewed` reason to `records/feasibility/<spotId>.json` when a source or an aerial photo settles it. Otherwise say it on the page in the spot's `cautions`. Only too little real bush, or being closed right now, keeps a walk out (`CLAUDE.md`).

## Spot upkeep

`.github/workflows/upkeep.yml` rechecks every live spot each Wednesday morning, Sydney time, with no AI. `scripts/upkeep/tracks.py` lays each walk and drive over the newest OpenStreetMap release and compares it with the spot's last full check: nothing mapped there any more, a track that has shifted, one now closed to walkers or cars, a new main road, or a parking pin that is no longer by a road. `links.mjs` asks every source page, one a second per site, obeying robots.txt and leaving alone any site that refuses. A page must be gone two weeks running before it is listed. `report.mjs` writes the list to the `upkeep` branch. It never changes a spot. The limits are in `core.mjs` and are judgement calls. Overture deletes old map releases, so every script here asks for the newest one (`scripts/overture.py`).

## Edit spot details

Called "recce" in the code. People add parking, roads, gates, notes and "Confirm spot" ticks from the app (`src/recce-ui.js`, `src/confirm-ui.js`). Edits save with their account and show to them at once. `src/spot-edits.js` sends each one to `/edits` in the database; Lucas approves or rejects it on Me, and approved ones go into one public record, `/public/spotEdits`, that every phone reads. They are never confirmed: they show apart from checked data and change no access rule, gate time, warning or score. The database rules hold a placeholder for the approver, so copy them with the `#setup` address > Copy database rules, never from the file.

## Running it

```sh
npm install
npm run serve            # http://127.0.0.1:4173
npm test                 # unit tests, then browser tests
```

The browser tests download Playwright's Chromium on first use (`npx playwright install chromium`). To use a Chromium you already have instead, set `CHROME_PATH=/path/to/chromium`.

Every push and pull request runs the full suite on GitHub Actions. A push to `main` that passes is deployed to GitHub Pages.

## Accounts and online backup

- Looking around needs no account. Recording walks does. Private Firebase database (Firestore, Sydney); `src/backup-config.js` names the project, and while it is empty accounts are hidden and walks stay on the phone.
- `src/account-data.js` says what on a phone belongs to a person and moves it aside or clears it. `clearPersonal()` is the one place that clears an account off a phone. A new storage key counts as personal and not backed up until it is listed there, so log out keeps it rather than dropping it.
- Owner-only setup tools (database rules, reader key) show only at `#setup` for the owner. Never link to them from the app, and keep setup words out of every screen. Extra filters and sorting fold behind one button (`src/fold.js`).
- `src/backup-core.js` decides what syncs, `src/backup.js` does it, `scripts/backup/firestore.rules` is the access control (after any change, Lucas copies it from the #setup address and pastes it into the Firebase console). Targets, saved spots, the iNaturalist username and recce notes are one record, `versions/profile`.
- `scripts/scorecard/` checks in the background whether the chances come true (`docs/research/scorecard.md`, results on the `scorecard` branch).
- `scripts/backup/read.mjs` lets a Claude session read the walks with a read-only key in `HF_BACKUP_READER`. Never run it in GitHub Actions or save its output in this public repo.
- `tests/fake-firebase.js` stands in for Firebase in `npm test`. `tests/emulator/run.sh` tests the sync and the real rules against Google's local emulator (not part of `npm test`).
- `src/home.js` tells a new phone from one already in use, `src/welcome.js` asks where trips start, `src/help.js` is the question mark page.
