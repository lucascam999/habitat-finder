# Fresh finds beside a walk (27 Dec 2026)

Lucas asked for sightings from the last few days to lift where to go today, slightly. Before this, the last 90 days were shown on spot pages but never changed a score: presence uses all records and separate visits over 5 years (fidelity.js), so nothing here is counted twice. Presence is not touched; a fresh find raises the search rate for that species at that walk (`src/scoring/recent.js`).

## Test

Records: research-grade iNaturalist herp records 2016 to 2026 around 433 spots (cache at /mnt/project-files/research/herps-records-cache.json), public position accurate to 300 m and within 300 m of a walk, obscured records left out.

For every day someone recorded any herp beside a walk (88,743 person-day and species pairs at walks with 10 or more such days), the outcome was whether that person recorded each species known from the walk. Logistic regression with:

- the walk's own rate for that species within 45 days of that day of year, from other years (so busy walks and the season are already in it);
- whether anyone recorded the species at any walk in the previous 1-3, 4-7, 8-14, 15-30, 31-60 or 61-90 days (the species being active around Sydney then);
- whether **someone else** recorded it beside this walk in the same windows.

| Group | Log odds, find in last 30 days | Odds |
|---|---|---|
| Frogs | +0.61 ± 0.10 | x1.8 |
| Day reptiles | +0.37 ± 0.05 | x1.4 |
| Night snakes | -0.05 ± 0.16 | none |
| Geckos | -0.72 ± 0.52 | none (few) |

By window, the effect for frogs, geckos and small skinks was flat from 1 to 30 days (+0.3 to +0.5) and about a third of that at 31 to 90 days. Quiet and busy walks (split at the median number of search days) gave the same lift (+0.29 and +0.30), so it is not just more people looking. Held out: fitted on 2016 to 2022, scored on 2023 to 2026, adding the local term improved the log likelihood by 32 (with 3 terms).

## Rule

- Frogs and day reptiles only; half the fitted log odds (judgement call, as for other fitted ratios): frogs x1.36, day reptiles x1.20 on the search rate.
- Full weight 0 to 30 days, fading to nothing at 60. Records awaiting ID count for half.
- Only records the feed marks `nearWalk` (public position within 300 m of the walk, accurate to 300 m). Threatened and obscured records never carry it, and threatened species are skipped anyway.
- One find or ten gives the same lift, so busy walks gain no more than quiet ones.
- "How this score is worked out" names the species and how long ago.

The regional effect (the species seen anywhere around Sydney in the last few days) was stronger and faded within about two weeks, but season and weather already stand for it in the model, so it is not added.
