# Species coverage

Every frog and reptile recorded around a live spot needs a full profile in Intel. `tests/unit/species-coverage.test.js` checks it with no network.

- `recorded.json`: names with 2 or more Atlas of Living Australia records since 1980, per 20 km square. It covers the 100 km around Sydney and Mount Wilson. Rebuild: `python3 -I scripts/species-coverage/fetch.py`.
- `names.json`: old or lumped names (`alias`) and names that do not live wild here (`leftOut`, with the reason).

If the test fails for a new spot:

1. **Spot outside the checked area**: add a box to `BOXES` in `fetch.py` and run it with `--new`.
2. **A species is named**: write it up (species, profile, activity row, 3 ID photos, range row), or add it to `names.json` as an alias or left out with a reason. Decide from published range first. One stray record is not a population.

Adding a spot inside the checked area next to other spots normally needs nothing.
