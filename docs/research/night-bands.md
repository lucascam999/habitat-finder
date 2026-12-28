# Go colours: night bands (22 Dec 2026)

Lucas wants the colour on every number to say whether a night is worth going out, backed by evidence. The number stays the chance of a find (where); the colour says when.

## Method

`scripts/fit-night-bands.mjs`:

1. Every Sydney evening from 2016 (Open-Meteo historical weather at 33.75 S 151.1 E) runs through the app's own model: night quality = season x weather (activity x detection, guild curves included), 0 on a safety veto.
2. Each group and each species gets the percentiles of its night quality over nights before 2023 (`data/night-bands.json`). The app places tonight among them.
3. Bands: Don't bother under the 20th percentile, Poor 20 to 40, Fair 40 to 70, Good 70 to 90, Definitely go from 90 ("better than 9 in 10 nights"). Safety vetoes are always Don't bother.
4. Overall colour for a spot: its species' percentiles weighted by worth x best-night chance (the site score's own weights), so it follows Unseen only, Targets only and each spot's mix.

## Check on held-out nights (2023 to 2026)

iNaturalist research-grade and needs-ID records timed 7pm to midnight, per 100 other night observations that evening (people out looking). Results in `docs/research/night-bands-check.json`. Ratio to Fair nights:

| Band | Snakes | Geckos | Frogs |
|---|---|---|---|
| Don't bother | 0.2 | 0.27 | 0.2 |
| Poor | 0.4 | 0.45 | 0.59 |
| Fair | 1 | 1 | 1 |
| Good | 1.8 | 1.27 | 0.88 |
| Definitely go | 3.8 | 2.0 | 1.12 |
| Safety veto nights | 2.0 | 1.27 | 0.71 |

- Snakes and geckos: strong and in order. Definitely go nights had 3.8x (snakes) and 2x (geckos) the records of Fair nights, and 19x and 7x those of Don't bother nights.
- Frogs: the bottom two bands hold up (0.2 and 0.6), but Good and Definitely go barely beat Fair. Frog colours separate bad nights from OK ones well, good from great only weakly.
- Safety veto nights still had snake records (warm stormy nights); the veto is for safety, not because animals hide.

Refitted 28 Dec 2026 after FrogID went into the frog curves ([`frogid-data.md`](frogid-data.md)): frogs 0.23, 0.77, 1, 0.89, 1.15, and 0.91 on veto nights. The table above is the first fit; the newest is always in `night-bands-check.json`.

## Limits

- The weather curves were fitted on all years (inat-sydney-weather-fit), so the held-out check covers the cut points, not the curves. It is not fully independent.
- One weather point stands for all of Sydney.
- Species bands use the same model; 65 of 141 species have under 20 records, so their season is mostly their group's (shown in the app as borrowed). Species-level checks are next in the overnight research run.
- Percentile cut points (20, 40, 70, 90) are a choice; the check above is what backs them.
