# Do the chances come true? (28 Dec 2026)

An ongoing check that runs by itself in the background, with no AI. The app shows only the saved chances, in "How did we go?"; the verdicts below stay off screen. It reports; it never changes a score.

## What runs

| When | What | Where |
|---|---|---|
| Every afternoon | `save.mjs` saves the chance of every species at every spot, tonight and by day tomorrow, before the outcome is known | `predictions/` on the `scorecard` branch |
| Mondays | `judge.mjs` compares days at least 10 days old with the iNaturalist finds beside our walks | `README.md` and `scorecard.json` on that branch |
| By hand | `look-back.mjs` scores the last 80 days again with the app as it is now | `past.md` and `past.json` on that branch |

The scripts are in `scripts/scorecard/`, run by `.github/workflows/scorecard.yml`. Finds come from `data/sightings.json`: a public position within 300 m of a walk, never an obscured record or a threatened species. A find made before the chances were saved is not counted. One person on one evening at one walk is one outing.

## What each source can and can't show

- **iNaturalist** holds what people chose to post. Nobody posts "looked and found nothing". So it can test the order of the chances, but **never the percentage**. A species can look too low only because people like posting it (snakes), or too high because it is usually heard and not photographed (froglets).
- **Logged walks are not used here.** They have known hours, so in principle they could test the percentage, but there are only a handful, by one person. Nothing found can mean a call nobody could name, a FrogID answer still to come, or an animal walked past. Lucas, 28 Dec 2026: judging a score on what was not found would take hundreds of people's walks over many years. Until then the percentages are untested, and the app calls them estimates.

## The three questions

1. **Right species for the walk?** Among everything the app lists there that day, where did the found species sit? 50 out of 100 is luck. The same is worked out for the simplest guess, "whatever is commonest everywhere" (`usual`), to see whether knowing the walk adds anything.
2. **Right nights?** Where did the night of the find sit among the 15 nights either side at that same walk? Each night counts by how many people were out, from other wildlife posted within 60 km.
3. **Right walks?** Finds at the third of walks the app rates highest against the third it rates lowest, for the same amount of other wildlife posted within 1 km.

Then per species: finds against how many there would have been, had finds in its group followed the app's order.

## When it gives a verdict

Ranges come from drawing whole dates (or walks) again, because finds on one night are not independent. No verdict is given on fewer than 15 dates for a group, or for a species on fewer than 8 finds (or expected finds) and 4 people. Species use a 99% range, since many are tried at once. These cut-offs are judgement calls.

## Limits

- The look back is weaker than chances saved beforehand. The finds being tested are taken out of the records behind the scores, but the season and weather curves were fitted on ten years that include those days, and spots were chosen knowing some of the finds.
- Many finds are posted by a few keen people, and a few walks have most of them.
- Chances are compared without the safety limits: those keep people home, they don't hide animals.
